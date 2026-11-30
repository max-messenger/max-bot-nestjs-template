import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { File } from '../generated/prisma/client'
import { calcPagination, type PaginatedResult } from '../common/pagination/pagination'
import { InvalidInputError, NotFoundError } from '../common/errors/domain-errors'
import type { TypedConfigService } from '../config/app.settings'
import { S3Service, type S3Object } from '../infra/s3/s3.service'
import { type FileDto, type PresignedUrlDto, type UploadedFile } from './dto/file.dto'
import { FILES_PAGE_SIZE } from './files.constants'
import { FilesRepository } from './files.repository'
import { buildObjectKey } from './files.utils'

export type { FileDto }

/** Файл вместе с потоком содержимого — для отдачи через StreamableFile. */
export interface FileDownload {
  file: File
  object: S3Object
}

export function toDto(file: File): FileDto {
  return {
    id: file.id,
    user_id: file.userId,
    file_name: file.fileName,
    content_type: file.contentType,
    size: file.size,
    created_at: file.createdAt.toISOString(),
  }
}

/**
 * Бизнес-логика файлов: метаданные — в Postgres, содержимое — в S3.
 *
 * Правила:
 * - владелец файла — user_id из access-токена, чужие файлы не видны (404);
 * - MIME-тип и размер проверяются до записи в S3 (лимит размера дополнительно
 *   ограничен multer'ом — 413);
 * - если запись в БД не удалась, загруженный объект удаляется: в хранилище не
 *   остаётся «сирот», на которые нет метаданных.
 */
@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name)
  private readonly maxFileSizeBytes: number
  private readonly allowedMimeTypes: Set<string>

  constructor(
    private readonly repository: FilesRepository,
    private readonly s3: S3Service,
    @Inject(ConfigService) config: TypedConfigService,
  ) {
    const settings = config.get('app.s3', { infer: true })
    this.maxFileSizeBytes = settings.maxFileSizeMb * 1024 * 1024
    this.allowedMimeTypes = new Set(settings.allowedMimeTypes)
  }

  /** Загружает файл: проверка → S3 → запись в БД (с компенсацией). */
  async upload(userId: number, file?: UploadedFile): Promise<FileDto> {
    if (!file || !file.buffer || file.size === 0) {
      throw new InvalidInputError('Выберите файл')
    }

    if (file.size > this.maxFileSizeBytes) {
      throw new InvalidInputError(`Файл больше ${Math.floor(this.maxFileSizeBytes / 1024 / 1024)} МБ`)
    }

    const contentType = normalizeContentType(file.mimetype)

    if (!this.allowedMimeTypes.has(contentType)) {
      throw new InvalidInputError(`Недопустимый тип файла: ${contentType || 'не указан'}`)
    }

    const objectKey = buildObjectKey(userId, file.originalname)
    await this.s3.putObject(objectKey, file.buffer, contentType)

    try {
      const saved = await this.repository.create(userId, {
        objectKey,
        fileName: file.originalname,
        contentType,
        size: file.size,
      })

      this.logger.log(`Файл загружен: userId=${userId}, fileId=${saved.id}, size=${saved.size}`)

      return toDto(saved)
    } catch (error) {
      // Компенсация: без метаданных объект недостижим через API — удаляем.
      await this.deleteOrphan(objectKey)
      throw error
    }
  }

  /** Страница списка файлов пользователя (новые первыми). */
  async list(userId: number, requestedPage = 1): Promise<PaginatedResult<FileDto>> {
    const total = await this.repository.count(userId)
    const pagination = calcPagination(total, requestedPage, FILES_PAGE_SIZE)
    const items = await this.repository.listPage(userId, pagination)

    return {
      items: items.map(toDto),
      page: pagination.page,
      page_count: pagination.pageCount,
      total,
    }
  }

  /**
   * Файл для скачивания потоком. Объекта нет в бакете (метаданные остались
   * после ручной чистки) — для клиента это то же «файл не найден».
   */
  async download(userId: number, id: number): Promise<FileDownload> {
    const file = await this.findOwned(userId, id)
    const object = await this.s3.getObject(file.objectKey)

    if (!object) {
      throw new NotFoundError(`Файл № ${id} не найден`)
    }

    // Обрыв потока уже после отправки заголовков: ответ оборвётся, ошибку
    // нужно хотя бы залогировать (метрика S3 её не увидит).
    object.body.on('error', (error: unknown) => {
      this.logger.error(
        `Поток файла #${id} прерван: ${error instanceof Error ? error.message : String(error)}`,
      )
    })

    return { file, object }
  }

  /** Временная ссылка на скачивание (S3 presigned GET). */
  async presign(userId: number, id: number): Promise<PresignedUrlDto> {
    const file = await this.findOwned(userId, id)
    const { url, expiresAt } = await this.s3.presignGet(file.objectKey)

    return { url, expires_at: expiresAt.toISOString() }
  }

  /** Удаляет файл: сначала объект в S3, затем метаданные. */
  async delete(userId: number, id: number): Promise<void> {
    const file = await this.repository.findById(userId, id)

    if (!file) {
      throw new NotFoundError(`Файл № ${id} не найден`)
    }

    await this.s3.deleteObject(file.objectKey)
    await this.repository.delete(userId, id)
    this.logger.log(`Файл удалён: userId=${userId}, fileId=${id}`)
  }

  private async findOwned(userId: number, id: number): Promise<File> {
    const file = await this.repository.findById(userId, id)

    if (!file) {
      throw new NotFoundError(`Файл № ${id} не найден`)
    }

    return file
  }

  /** Удаление объекта после неудачной записи в БД (не маскирует исходную ошибку). */
  private async deleteOrphan(objectKey: string): Promise<void> {
    try {
      await this.s3.deleteObject(objectKey)
    } catch (error) {
      this.logger.error(
        `Не удалось удалить объект-сироту: key=${objectKey} — ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
  }
}

/**
 * MIME-тип без параметров (`text/plain; charset=utf-8` → `text/plain`),
 * в нижнем регистре: браузеры присылают разные варианты одного типа.
 */
function normalizeContentType(mimeType: string): string {
  return (mimeType.split(';')[0] ?? '').trim().toLowerCase()
}
