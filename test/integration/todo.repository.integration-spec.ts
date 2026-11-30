import type { TestingModule } from '@nestjs/testing'
import type { PrismaService } from '../../src/infra/prisma/prisma.service'
import type { Todo } from '../../src/generated/prisma/client'
import { TodoRepository } from '../../src/todo/todo.repository'
import { createPrismaIntegrationModule, truncateDomainTables } from './setup'

/**
 * Интеграционные тесты TodoRepository: реальный Postgres (dev-инфраструктура).
 * Таблица todos чистится перед каждым тестом (TRUNCATE в beforeEach).
 */
describe('TodoRepository (integration)', () => {
  let moduleRef: TestingModule
  let repository: TodoRepository
  let prisma: PrismaService

  const USER = 901
  const OTHER_USER = 902

  beforeAll(async () => {
    ;({ moduleRef, prisma } = await createPrismaIntegrationModule([TodoRepository]))
    repository = moduleRef.get(TodoRepository)
  })

  beforeEach(async () => {
    await truncateDomainTables(prisma)
  })

  afterAll(async () => {
    await moduleRef.close()
  })

  it('create: сохраняет задачу с дефолтами (done=false, timestamps)', async () => {
    const todo = await repository.create(USER, 'test todo')

    expect(todo.id).toBeGreaterThan(0)
    expect(todo.userId).toBe(USER)
    expect(todo.message).toBe('test todo')
    expect(todo.done).toBe(false)
    expect(todo.createdAt).toBeInstanceOf(Date)
  })

  it('list: возвращает задачи по возрастанию (createdAt, id)', async () => {
    await repository.create(USER, 'first')
    await repository.create(USER, 'second')

    const items = await repository.list(USER)

    expect(items.map((todo: Todo) => todo.message)).toEqual(['first', 'second'])
  })

  it('list: не видит чужие задачи', async () => {
    await repository.create(USER, 'mine')
    await repository.create(OTHER_USER, 'alien')

    const items = await repository.list(USER)

    expect(items).toHaveLength(1)
    expect(items[0]?.message).toBe('mine')
  })

  it('listPage: вырезает страницу LIMIT/OFFSET', async () => {
    for (let i = 1; i <= 5; i++) {
      await repository.create(USER, `задача ${i}`)
    }

    // Страница 2 при размере 2 → записи 3 и 4.
    const page = await repository.listPage(USER, { skip: 2, take: 2 })

    expect(page.map((todo: Todo) => todo.message)).toEqual(['задача 3', 'задача 4'])
  })

  it('count: считает только задачи пользователя', async () => {
    await repository.create(USER, 'a')
    await repository.create(USER, 'b')
    await repository.create(OTHER_USER, 'c')

    expect(await repository.count(USER)).toBe(2)
    expect(await repository.count(OTHER_USER)).toBe(1)
  })

  it('findById: чужая задача не найдена (изоляция user_id)', async () => {
    const todo = await repository.create(USER, 'mine')

    expect(await repository.findById(USER, todo.id)).not.toBeNull()
    expect(await repository.findById(OTHER_USER, todo.id)).toBeNull()
  })

  it('edit: обновляет текст атомарно, чужая задача → null', async () => {
    const todo = await repository.create(USER, 'before')

    const updated = await repository.edit(USER, todo.id, 'after')
    expect(updated?.message).toBe('after')

    expect(await repository.edit(OTHER_USER, todo.id, 'hijack')).toBeNull()
    // Чужой апдейт не изменил запись
    expect((await repository.findById(USER, todo.id))?.message).toBe('after')
  })

  it('delete: атомарное удаление, повтор → false', async () => {
    const todo = await repository.create(USER, 'to delete')

    expect(await repository.delete(USER, todo.id)).toBe(true)
    expect(await repository.delete(USER, todo.id)).toBe(false)
    expect(await repository.delete(OTHER_USER, todo.id)).toBe(false)
  })

  it('setDone: меняет статус, чужая задача → null', async () => {
    const todo = await repository.create(USER, 'toggle me')

    const done = await repository.setDone(USER, todo.id, true)
    expect(done?.done).toBe(true)

    expect(await repository.setDone(OTHER_USER, todo.id, false)).toBeNull()
    expect((await repository.findById(USER, todo.id))?.done).toBe(true)
  })
})
