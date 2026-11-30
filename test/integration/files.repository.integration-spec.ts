import type { TestingModule } from '@nestjs/testing'
import type { PrismaService } from '../../src/infra/prisma/prisma.service'
import type { File } from '../../src/generated/prisma/client'
import type { CreateFileData } from '../../src/files/files.repository'
import { FilesRepository } from '../../src/files/files.repository'
import { createPrismaIntegrationModule, truncateDomainTables } from './setup'

/**
 * Интеграционные тесты FilesRepository: реальный Postgres (dev-инфраструктура).
 * S3 не участвует — репозиторий работает только с метаданными.
 * object_key глобально уникален, поэтому генерируется на каждый файл.
 */
describe('FilesRepository (integration)', () => {
  let moduleRef: TestingModule
  let repository: FilesRepository
  let prisma: PrismaService

  const USER = 911
  const OTHER_USER = 912

  /** Уникальные метаданные: object_key обязателен к уникальности в таблице. */
  const makeFileData = (user: number, name: string): CreateFileData => ({
    objectKey: `files/${user}/${name}`,
    fileName: name,
    contentType: 'application/pdf',
    size: 2048,
  })

  const fileData = makeFileData(USER, 'report.pdf')

  beforeAll(async () => {
    ;({ moduleRef, prisma } = await createPrismaIntegrationModule([FilesRepository]))
    repository = moduleRef.get(FilesRepository)
  })

  beforeEach(async () => {
    await truncateDomainTables(prisma)
  })

  afterAll(async () => {
    await moduleRef.close()
  })

  it('create: сохраняет метаданные файла', async () => {
    const file = await repository.create(USER, fileData)

    expect(file.id).toBeGreaterThan(0)
    expect(file.userId).toBe(USER)
    expect(file.objectKey).toBe(fileData.objectKey)
    expect(file.fileName).toBe('report.pdf')
    expect(file.contentType).toBe('application/pdf')
    expect(file.size).toBe(2048)
    expect(file.createdAt).toBeInstanceOf(Date)
  })

  it('findById: возвращает свой файл, чужой — не существует', async () => {
    const file = await repository.create(USER, fileData)

    expect(await repository.findById(USER, file.id)).not.toBeNull()
    expect(await repository.findById(OTHER_USER, file.id)).toBeNull()
    expect(await repository.findById(USER, 999_999)).toBeNull()
  })

  it('listPage: новые первыми, страница вырезается LIMIT/OFFSET', async () => {
    for (let i = 1; i <= 4; i++) {
      await repository.create(USER, { ...fileData, objectKey: `files/911/${i}.pdf`, fileName: `${i}.pdf` })
    }

    const page = await repository.listPage(USER, { skip: 1, take: 2 })

    expect(page.map((file: File) => file.fileName)).toEqual(['3.pdf', '2.pdf'])
  })

  it('listPage: не видит чужие файлы', async () => {
    await repository.create(USER, fileData)
    await repository.create(OTHER_USER, makeFileData(OTHER_USER, 'report.pdf'))

    const page = await repository.listPage(USER, { skip: 0, take: 10 })

    expect(page).toHaveLength(1)
    expect(page[0]?.userId).toBe(USER)
  })

  it('count: считает только файлы пользователя', async () => {
    await repository.create(USER, fileData)
    await repository.create(USER, makeFileData(USER, '2.pdf'))
    await repository.create(OTHER_USER, makeFileData(OTHER_USER, 'report.pdf'))

    expect(await repository.count(USER)).toBe(2)
    expect(await repository.count(OTHER_USER)).toBe(1)
  })

  it('delete: атомарное удаление, повтор и чужой файл → false', async () => {
    const file = await repository.create(USER, fileData)

    expect(await repository.delete(USER, file.id)).toBe(true)
    expect(await repository.delete(USER, file.id)).toBe(false)
    expect(await repository.delete(OTHER_USER, file.id)).toBe(false)
  })
})
