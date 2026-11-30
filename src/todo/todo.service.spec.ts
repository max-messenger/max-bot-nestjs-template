import { TodoRepository } from './todo.repository'
import { TodoService, toDto } from './todo.service'
import type { Todo } from '../generated/prisma/client'

describe('TodoService', () => {
  let service: TodoService
  const repositoryMock = {
    count: jest.fn(),
    listPage: jest.fn(),
    create: jest.fn(),
    edit: jest.fn(),
    delete: jest.fn(),
    findById: jest.fn(),
    setDone: jest.fn(),
  }

  beforeEach(() => {
    jest.clearAllMocks()
    service = new TodoService(repositoryMock as unknown as TodoRepository)
  })

  const todo = (id: number, overrides: Partial<Todo> = {}): Todo =>
    ({
      id,
      userId: 7,
      message: `задача ${id}`,
      done: false,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    }) as Todo

  describe('list', () => {
    it('делает ровно один COUNT и одну выборку страницы', async () => {
      repositoryMock.count.mockResolvedValue(12)
      repositoryMock.listPage.mockResolvedValue([todo(1), todo(2)])

      const result = await service.list(7, 2)

      expect(repositoryMock.count).toHaveBeenCalledTimes(1)
      expect(repositoryMock.listPage).toHaveBeenCalledTimes(1)
      expect(repositoryMock.listPage).toHaveBeenCalledWith(7, {
        page: 2,
        pageCount: 3,
        skip: 5,
        take: 5,
      })
      expect(result).toMatchObject({
        items: [
          { id: 1, message: 'задача 1' },
          { id: 2, message: 'задача 2' },
        ],
        page: 2,
        page_count: 3,
        total: 12,
      })
    })

    it('клампит протухший номер страницы к последней существующей', async () => {
      repositoryMock.count.mockResolvedValue(3)
      repositoryMock.listPage.mockResolvedValue([todo(1)])

      const result = await service.list(7, 99)

      expect(result.page).toBe(1)
      expect(result.page_count).toBe(1)
    })

    it('для пустого списка отдаёт page_count=1 и пустые items', async () => {
      repositoryMock.count.mockResolvedValue(0)
      repositoryMock.listPage.mockResolvedValue([])

      const result = await service.list(7, 1)

      expect(result).toEqual({ items: [], page: 1, page_count: 1, total: 0 })
    })
  })

  describe('toggle', () => {
    it('инвертирует done, когда целевое значение не задано', async () => {
      repositoryMock.findById.mockResolvedValue(todo(5, { done: false }))
      repositoryMock.setDone.mockResolvedValue(todo(5, { done: true }))

      const result = await service.toggle(7, 5)

      expect(repositoryMock.setDone).toHaveBeenCalledWith(7, 5, true)
      expect(result.done).toBe(true)
    })

    it('использует целевое значение, если оно передано', async () => {
      repositoryMock.findById.mockResolvedValue(todo(5, { done: true }))
      repositoryMock.setDone.mockResolvedValue(todo(5, { done: true }))

      await service.toggle(7, 5, true)

      expect(repositoryMock.setDone).toHaveBeenCalledWith(7, 5, true)
    })

    it('бросает NotFoundError для чужой/удалённой задачи', async () => {
      repositoryMock.findById.mockResolvedValue(null)

      await expect(service.toggle(7, 5)).rejects.toThrow('Задача № 5 не найдена')
    })
  })

  describe('edit / delete', () => {
    it('edit: NotFoundError, если репозиторий вернул null', async () => {
      repositoryMock.edit.mockResolvedValue(null)

      await expect(service.edit(7, 5, 'текст')).rejects.toThrow('Задача № 5 не найдена')
    })

    it('delete: NotFoundError, если не удалено', async () => {
      repositoryMock.delete.mockResolvedValue(false)

      await expect(service.delete(7, 5)).rejects.toThrow('Задача № 5 не найдена')
    })
  })

  describe('toDto', () => {
    it('маппит camelCase-модель в snake_case-DTO с ISO-датой', () => {
      const dto = toDto(todo(3, { message: 'текст', done: true }))

      expect(dto).toEqual({
        id: 3,
        user_id: 7,
        message: 'текст',
        done: true,
        created_at: '2026-01-01T00:00:00.000Z',
      })
    })
  })
})
