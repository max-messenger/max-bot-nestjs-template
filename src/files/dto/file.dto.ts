import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, Min } from 'class-validator'

/** POST /v1/files/list */
export class ListFilesDto {
  /** Номер страницы (1-based). По умолчанию 1. */
  @ApiPropertyOptional({ type: Number, minimum: 1, description: 'Номер страницы (1-based)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number
}

/**
 * Файл, который multer (FileInterceptor) кладёт в request.file.
 * Свой интерфейс вместо полного `Express.Multer.File`: нужны только эти поля,
 * а @types/multer в проекте не подключён.
 */
export interface UploadedFile {
  originalname: string
  mimetype: string
  size: number
  buffer: Buffer
}

/**
 * Ответ API: метаданные файла (содержимое живёт в S3).
 * Класс, чтобы @nestjs/swagger выводил схему ответа (см. todo.dto.ts).
 */
export class FileDto {
  @ApiProperty({ example: 7, description: 'Идентификатор файла' })
  id!: number

  @ApiProperty({ example: 999_000_001, description: 'Идентификатор владельца (user_id из токена)' })
  user_id!: number

  @ApiProperty({ example: 'отчёт.pdf' })
  file_name!: string

  @ApiProperty({ example: 'application/pdf' })
  content_type!: string

  @ApiProperty({ example: 2048, description: 'Размер в байтах' })
  size!: number

  @ApiProperty({ example: '2026-01-01T12:00:00.000Z', description: 'Момент загрузки (ISO 8601)' })
  created_at!: string
}

/**
 * Ответ API: страница списка файлов.
 * Развёрнутая проекция PaginatedResult<FileDto>: generic-типы в OpenAPI не выводятся.
 */
export class PaginatedFileDto {
  @ApiProperty({ type: [FileDto] })
  items!: FileDto[]

  @ApiProperty({ example: 1, minimum: 1, description: 'Текущая страница (1-based)' })
  page!: number

  @ApiProperty({ example: 3, minimum: 1, description: 'Всего страниц (>= 1)' })
  page_count!: number

  @ApiProperty({ example: 12, description: 'Общее количество файлов' })
  total!: number
}

/**
 * Ответ API: подписанная ссылка на скачивание.
 * Класс для вывода схемы ответа в OpenAPI (см. todo.dto.ts).
 */
export class PresignedUrlDto {
  @ApiProperty({ example: 'https://s3.example.com/bucket/...', description: 'Временная ссылка' })
  url!: string

  /** Момент истечения ссылки (ISO 8601). */
  @ApiProperty({ example: '2026-01-01T12:10:00.000Z' })
  expires_at!: string
}
