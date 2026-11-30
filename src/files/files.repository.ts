import { Injectable } from '@nestjs/common'
import { PrismaService } from '../infra/prisma/prisma.service'
import type { File } from '../generated/prisma/client'

/** Данные новой записи: ключ и метаданные уже проверены сервисом. */
export interface CreateFileData {
  objectKey: string
  fileName: string
  contentType: string
  size: number
}

/**
 * Репозиторий файлов.
 * Все выборки ограничены user_id: чужой файл для пользователя не существует.
 */
@Injectable()
export class FilesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: number, data: CreateFileData): Promise<File> {
    return this.prisma.file.create({ data: { userId, ...data } })
  }

  /**
   * Страница списка файлов (LIMIT/OFFSET), новые — первыми.
   * Общее количество передаёт вызывающий (FilesService.count → calcPagination),
   * поэтому COUNT здесь не дублируется.
   */
  async listPage(userId: number, params: { skip: number; take: number }): Promise<File[]> {
    return this.prisma.file.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: params.skip,
      take: params.take,
    })
  }

  async count(userId: number): Promise<number> {
    return this.prisma.file.count({ where: { userId } })
  }

  async findById(userId: number, id: number): Promise<File | null> {
    return this.prisma.file.findFirst({ where: { id, userId } })
  }

  async delete(userId: number, id: number): Promise<boolean> {
    const deleted = await this.prisma.file.deleteMany({ where: { id, userId } })

    return deleted.count > 0
  }
}
