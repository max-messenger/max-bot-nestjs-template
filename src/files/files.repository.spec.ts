import { PrismaService } from '../infra/prisma/prisma.service'
import type { File } from '../generated/prisma/client'
import { FilesRepository } from './files.repository'

describe('FilesRepository', () => {
  let repository: FilesRepository
  const prismaMock = {
    file: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      deleteMany: jest.fn(),
    },
  }

  beforeEach(() => {
    jest.clearAllMocks()
    repository = new FilesRepository(prismaMock as unknown as PrismaService)
  })

  const file = (overrides: Partial<File> = {}): File =>
    ({
      id: 42,
      userId: 7,
      objectKey: 'files/7/1e5b4b8e-0000-4000-8000-000000000000.pdf',
      fileName: 'отчёт.pdf',
      contentType: 'application/pdf',
      size: 1024,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    }) as File

  describe('create', () => {
    it('пишет владельца и метаданные объекта', async () => {
      prismaMock.file.create.mockResolvedValue(file())

      await repository.create(7, {
        objectKey: 'files/7/key.pdf',
        fileName: 'отчёт.pdf',
        contentType: 'application/pdf',
        size: 1024,
      })

      expect(prismaMock.file.create).toHaveBeenCalledWith({
        data: {
          userId: 7,
          objectKey: 'files/7/key.pdf',
          fileName: 'отчёт.pdf',
          contentType: 'application/pdf',
          size: 1024,
        },
      })
    })
  })

  describe('выборки ограничены владельцем', () => {
    it('findById ищет по (id, userId)', async () => {
      prismaMock.file.findFirst.mockResolvedValue(file())

      await repository.findById(7, 42)

      expect(prismaMock.file.findFirst).toHaveBeenCalledWith({ where: { id: 42, userId: 7 } })
    })

    it('count и listPage фильтруют по userId', async () => {
      prismaMock.file.count.mockResolvedValue(1)
      prismaMock.file.findMany.mockResolvedValue([file()])

      await repository.count(7)
      await repository.listPage(7, { skip: 20, take: 20 })

      expect(prismaMock.file.count).toHaveBeenCalledWith({ where: { userId: 7 } })
      expect(prismaMock.file.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: 7 }, skip: 20, take: 20 }),
      )
    })

    it('listPage сортирует новые файлы первыми', async () => {
      prismaMock.file.findMany.mockResolvedValue([])

      await repository.listPage(7, { skip: 0, take: 20 })

      expect(prismaMock.file.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
      )
    })
  })

  describe('delete', () => {
    it('удаляет одним запросом по (id, userId)', async () => {
      prismaMock.file.deleteMany.mockResolvedValue({ count: 1 })

      await expect(repository.delete(7, 42)).resolves.toBe(true)
      expect(prismaMock.file.deleteMany).toHaveBeenCalledWith({ where: { id: 42, userId: 7 } })
    })

    it('возвращает false, если файл чужой или его нет', async () => {
      prismaMock.file.deleteMany.mockResolvedValue({ count: 0 })

      await expect(repository.delete(7, 42)).resolves.toBe(false)
    })
  })
})
