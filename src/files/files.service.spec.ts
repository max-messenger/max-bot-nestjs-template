import { PassThrough } from 'node:stream'
import type { TypedConfigService } from '../config/app.settings'
import type { File } from '../generated/prisma/client'
import { InvalidInputError, NotFoundError } from '../common/errors/domain-errors'
import type { S3Service } from '../infra/s3/s3.service'
import { FilesRepository } from './files.repository'
import { FILES_PAGE_SIZE } from './files.constants'
import { FilesService } from './files.service'

describe('FilesService', () => {
  let service: FilesService
  const repositoryMock = {
    create: jest.fn(),
    listPage: jest.fn(),
    count: jest.fn(),
    findById: jest.fn(),
    delete: jest.fn(),
  }
  const s3Mock = {
    putObject: jest.fn(),
    getObject: jest.fn(),
    deleteObject: jest.fn(),
    presignGet: jest.fn(),
  }
  const configMock = {
    get: jest.fn(() => ({
      maxFileSizeMb: 1,
      allowedMimeTypes: ['image/png', 'application/pdf'],
      presignTtlSeconds: 300,
    })),
  }

  beforeEach(() => {
    jest.clearAllMocks()
    // По умолчанию S3 отвечает успехом: реализации моков между тестами не сбрасываются.
    s3Mock.putObject.mockResolvedValue(undefined)
    s3Mock.deleteObject.mockResolvedValue(undefined)
    service = new FilesService(
      repositoryMock as unknown as FilesRepository,
      s3Mock as unknown as S3Service,
      configMock as unknown as TypedConfigService,
    )
  })

  const file = (overrides: Partial<File> = {}): File =>
    ({
      id: 42,
      userId: 7,
      objectKey: 'files/7/1e5b4b8e-0000-4000-8000-000000000000.png',
      fileName: 'picture.png',
      contentType: 'image/png',
      size: 4,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    }) as File

  const upload = (overrides: Partial<{ originalname: string; mimetype: string; size: number; buffer: Buffer }> = {}) => ({
    originalname: 'picture.png',
    mimetype: 'image/png',
    size: 4,
    buffer: Buffer.from('data'),
    ...overrides,
  })

  describe('upload', () => {
    it('кладёт объект в S3 и возвращает метаданные', async () => {
      repositoryMock.create.mockResolvedValue(file())

      const result = await service.upload(7, upload())

      expect(s3Mock.putObject).toHaveBeenCalledWith(
        expect.stringMatching(/^files\/7\/[0-9a-f-]{36}\.png$/),
        Buffer.from('data'),
        'image/png',
      )
      expect(repositoryMock.create).toHaveBeenCalledWith(7, {
        objectKey: expect.stringMatching(/^files\/7\//),
        fileName: 'picture.png',
        contentType: 'image/png',
        size: 4,
      })
      expect(result).toEqual({
        id: 42,
        user_id: 7,
        file_name: 'picture.png',
        content_type: 'image/png',
        size: 4,
        created_at: '2026-01-01T00:00:00.000Z',
      })
    })

    it('отклоняет пустой файл и файл без multipart-поля', async () => {
      await expect(service.upload(7, undefined)).rejects.toBeInstanceOf(InvalidInputError)
      await expect(service.upload(7, upload({ size: 0, buffer: Buffer.alloc(0) }))).rejects.toBeInstanceOf(
        InvalidInputError,
      )

      expect(s3Mock.putObject).not.toHaveBeenCalled()
    })

    it('отклоняет файл больше лимита (S3_MAX_FILE_SIZE_MB)', async () => {
      await expect(service.upload(7, upload({ size: 2 * 1024 * 1024 }))).rejects.toThrow(/1 МБ/)

      expect(s3Mock.putObject).not.toHaveBeenCalled()
    })

    it('отклоняет MIME-тип вне белого списка', async () => {
      await expect(service.upload(7, upload({ mimetype: 'application/x-msdownload' }))).rejects.toThrow(
        /Недопустимый тип файла/,
      )

      expect(s3Mock.putObject).not.toHaveBeenCalled()
    })

    it('нормализует MIME-тип с параметрами (charset)', async () => {
      repositoryMock.create.mockResolvedValue(file({ contentType: 'image/png' }))

      await service.upload(7, upload({ mimetype: 'IMAGE/PNG; charset=binary' }))

      expect(s3Mock.putObject).toHaveBeenCalledWith(expect.any(String), expect.any(Buffer), 'image/png')
    })

    it('удаляет объект, если запись в БД не удалась (компенсация)', async () => {
      const createError = new Error('database is down')
      repositoryMock.create.mockRejectedValue(createError)

      await expect(service.upload(7, upload())).rejects.toBe(createError)

      expect(s3Mock.deleteObject).toHaveBeenCalledWith(
        expect.stringMatching(/^files\/7\/[0-9a-f-]{36}\.png$/),
      )
    })

    it('не маскирует исходную ошибку БД, даже если компенсация тоже упала', async () => {
      const createError = new Error('database is down')
      repositoryMock.create.mockRejectedValue(createError)
      s3Mock.deleteObject.mockRejectedValue(new Error('s3 is down'))

      await expect(service.upload(7, upload())).rejects.toBe(createError)
    })
  })

  describe('list', () => {
    it('считает страницу по общему количеству и сортирует новые первыми', async () => {
      repositoryMock.count.mockResolvedValue(FILES_PAGE_SIZE + 1)
      repositoryMock.listPage.mockResolvedValue([file()])

      const result = await service.list(7, 2)

      expect(repositoryMock.listPage).toHaveBeenCalledWith(7, expect.objectContaining({ skip: FILES_PAGE_SIZE }))
      expect(result).toMatchObject({ page: 2, page_count: 2, total: FILES_PAGE_SIZE + 1 })
      expect(result.items[0]).toMatchObject({ id: 42, file_name: 'picture.png' })
    })

    it('клампит протухший номер страницы к последней существующей', async () => {
      repositoryMock.count.mockResolvedValue(1)
      repositoryMock.listPage.mockResolvedValue([file()])

      const result = await service.list(7, 99)

      expect(result.page).toBe(1)
      expect(repositoryMock.listPage).toHaveBeenCalledWith(7, expect.objectContaining({ skip: 0 }))
    })
  })

  describe('download', () => {
    it('отдаёт поток объекта вместе с метаданными', async () => {
      const body = new PassThrough()
      repositoryMock.findById.mockResolvedValue(file())
      s3Mock.getObject.mockResolvedValue({ body, contentType: 'image/png', contentLength: 4 })

      const result = await service.download(7, 42)

      expect(s3Mock.getObject).toHaveBeenCalledWith('files/7/1e5b4b8e-0000-4000-8000-000000000000.png')
      expect(result.file.id).toBe(42)
      expect(result.object.body).toBe(body)
    })

    it('для чужого файла — 404 и запрос в S3 не делается', async () => {
      repositoryMock.findById.mockResolvedValue(null)

      await expect(service.download(7, 42)).rejects.toBeInstanceOf(NotFoundError)
      expect(s3Mock.getObject).not.toHaveBeenCalled()
    })

    it('файл есть в БД, но объекта в бакете нет — тоже 404', async () => {
      repositoryMock.findById.mockResolvedValue(file())
      s3Mock.getObject.mockResolvedValue(null)

      await expect(service.download(7, 42)).rejects.toBeInstanceOf(NotFoundError)
    })
  })

  describe('presign', () => {
    it('подписывает ссылку для своего файла', async () => {
      const expiresAt = new Date('2026-01-01T00:05:00Z')
      repositoryMock.findById.mockResolvedValue(file())
      s3Mock.presignGet.mockResolvedValue({ url: 'http://s3/maxbot-files/key?X-Amz-Signature=1', expiresAt })

      await expect(service.presign(7, 42)).resolves.toEqual({
        url: 'http://s3/maxbot-files/key?X-Amz-Signature=1',
        expires_at: '2026-01-01T00:05:00.000Z',
      })
      expect(s3Mock.presignGet).toHaveBeenCalledWith('files/7/1e5b4b8e-0000-4000-8000-000000000000.png')
    })

    it('чужой файл не подписывается', async () => {
      repositoryMock.findById.mockResolvedValue(null)

      await expect(service.presign(7, 42)).rejects.toBeInstanceOf(NotFoundError)
      expect(s3Mock.presignGet).not.toHaveBeenCalled()
    })
  })

  describe('delete', () => {
    it('удаляет объект, затем метаданные', async () => {
      repositoryMock.findById.mockResolvedValue(file())
      repositoryMock.delete.mockResolvedValue(true)

      await service.delete(7, 42)

      expect(s3Mock.deleteObject).toHaveBeenCalledWith('files/7/1e5b4b8e-0000-4000-8000-000000000000.png')
      expect(repositoryMock.delete).toHaveBeenCalledWith(7, 42)
      // Порядок важен: сначала объект, иначе при сбое S3 останется «висячая» запись
      expect(s3Mock.deleteObject.mock.invocationCallOrder[0]).toBeLessThan(
        repositoryMock.delete.mock.invocationCallOrder[0] as number,
      )
    })

    it('чужой файл не удаляется', async () => {
      repositoryMock.findById.mockResolvedValue(null)

      await expect(service.delete(7, 42)).rejects.toBeInstanceOf(NotFoundError)
      expect(s3Mock.deleteObject).not.toHaveBeenCalled()
      expect(repositoryMock.delete).not.toHaveBeenCalled()
    })
  })
})
