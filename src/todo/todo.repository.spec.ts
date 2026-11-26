import { PrismaService } from '../infra/prisma/prisma.service'
import { TodoRepository } from './todo.repository'
import type { Todo } from '../generated/prisma/client'

describe('TodoRepository', () => {
  let repository: TodoRepository
  const prismaMock = {
    todo: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
  }

  beforeEach(() => {
    jest.clearAllMocks()
    repository = new TodoRepository(prismaMock as unknown as PrismaService)
  })

  const todo = (overrides: Partial<Todo> = {}): Todo =>
    ({
      id: 42,
      userId: 7,
      message: 'задача',
      done: false,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    }) as Todo

  describe('edit', () => {
    it('апдейтит атомарно по (id, userId) и возвращает обновлённую задачу', async () => {
      prismaMock.todo.updateMany.mockResolvedValue({ count: 1 })
      prismaMock.todo.findFirst.mockResolvedValue(todo({ message: 'новый текст' }))

      const result = await repository.edit(7, 42, 'новый текст')

      expect(prismaMock.todo.updateMany).toHaveBeenCalledWith({
        where: { id: 42, userId: 7 },
        data: { message: 'новый текст' },
      })
      expect(result?.message).toBe('новый текст')
    })

    it('возвращает null, если задача чужая или удалена (count=0), без второго запроса', async () => {
      prismaMock.todo.updateMany.mockResolvedValue({ count: 0 })

      const result = await repository.edit(7, 42, 'новый текст')

      expect(result).toBeNull()
      expect(prismaMock.todo.findFirst).not.toHaveBeenCalled()
    })
  })

  describe('delete', () => {
    it('удаляет одним запросом deleteMany по (id, userId)', async () => {
      prismaMock.todo.deleteMany.mockResolvedValue({ count: 1 })

      await expect(repository.delete(7, 42)).resolves.toBe(true)
      expect(prismaMock.todo.deleteMany).toHaveBeenCalledWith({ where: { id: 42, userId: 7 } })
    })

    it('возвращает false, если задачи нет (count=0)', async () => {
      prismaMock.todo.deleteMany.mockResolvedValue({ count: 0 })

      await expect(repository.delete(7, 42)).resolves.toBe(false)
    })
  })

  describe('setDone', () => {
    it('переключает done атомарно и возвращает обновлённую задачу', async () => {
      prismaMock.todo.updateMany.mockResolvedValue({ count: 1 })
      prismaMock.todo.findFirst.mockResolvedValue(todo({ done: true }))

      const result = await repository.setDone(7, 42, true)

      expect(prismaMock.todo.updateMany).toHaveBeenCalledWith({
        where: { id: 42, userId: 7 },
        data: { done: true },
      })
      expect(result?.done).toBe(true)
    })

    it('возвращает null при count=0', async () => {
      prismaMock.todo.updateMany.mockResolvedValue({ count: 0 })

      await expect(repository.setDone(7, 42, true)).resolves.toBeNull()
    })
  })

  describe('listPage', () => {
    it('возвращает только страницу (COUNT не дублируется)', async () => {
      prismaMock.todo.findMany.mockResolvedValue([todo()])

      const items = await repository.listPage(7, { skip: 10, take: 5 })

      expect(items).toHaveLength(1)
      expect(prismaMock.todo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 5, where: { userId: 7 } }),
      )
      expect(prismaMock.todo.count).not.toHaveBeenCalled()
    })
  })
})
