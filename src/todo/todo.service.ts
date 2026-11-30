import { Injectable, Logger } from '@nestjs/common'
import { calcPagination, type PaginatedResult } from '../common/pagination/pagination'
import { TODO_PAGE_SIZE } from './todo.constants'
import { NotFoundError } from '../common/errors/domain-errors'
import { TodoRepository } from './todo.repository'
import type { TodoDto } from './dto/todo.dto'
import type { Todo } from '../generated/prisma/client'

export type { TodoDto }

export function toDto(todo: Todo): TodoDto {
  return {
    id: todo.id,
    user_id: todo.userId,
    message: todo.message,
    done: todo.done,
    created_at: todo.createdAt.toISOString(),
  }
}

/**
 * Бизнес-логика todo-листа.
 */
@Injectable()
export class TodoService {
  private readonly logger = new Logger(TodoService.name)

  constructor(private readonly repository: TodoRepository) {}

  /**
   * Страница списка задач пользователя.
   * Страница клампится к границам: после удаления задач «протухший»
   * номер страницы из старой кнопки сдвигается на последнюю существующую.
   */
  async list(userId: number, requestedPage = 1): Promise<PaginatedResult<TodoDto>> {
    const total = await this.repository.count(userId)
    const pagination = calcPagination(total, requestedPage, TODO_PAGE_SIZE)
    const items = await this.repository.listPage(userId, pagination)

    return {
      items: items.map(toDto),
      page: pagination.page,
      page_count: pagination.pageCount,
      total,
    }
  }

  async create(userId: number, message: string): Promise<TodoDto> {
    const todo = await this.repository.create(userId, message)
    this.logger.log(`Задача создана: userId=${userId}, todoId=${todo.id}`)

    return toDto(todo)
  }

  async edit(userId: number, id: number, message: string): Promise<TodoDto> {
    const todo = await this.repository.edit(userId, id, message)

    if (!todo) {
      throw new NotFoundError(`Задача № ${id} не найдена`)
    }

    this.logger.log(`Задача отредактирована: userId=${userId}, todoId=${id}`)

    return toDto(todo)
  }

  async delete(userId: number, id: number): Promise<void> {
    const deleted = await this.repository.delete(userId, id)

    if (!deleted) {
      throw new NotFoundError(`Задача № ${id} не найдена`)
    }

    this.logger.log(`Задача удалена: userId=${userId}, todoId=${id}`)
  }

  /**
   * Переключает статус задачи: инвертирует done
   * (или выставляет целевое значение, если передано).
   */
  async toggle(userId: number, id: number, done?: boolean): Promise<TodoDto> {
    const current = await this.repository.findById(userId, id)

    if (!current) {
      throw new NotFoundError(`Задача № ${id} не найдена`)
    }

    const todo = await this.repository.setDone(userId, id, done ?? !current.done)
    this.logger.log(`Статус задачи переключён: userId=${userId}, todoId=${id}, done=${todo?.done}`)

    return toDto(todo as Todo)
  }
}
