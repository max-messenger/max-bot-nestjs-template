import { Injectable } from '@nestjs/common'
import { PrismaService } from '../infra/prisma/prisma.service'
import type { Todo } from '../generated/prisma/client'

/**
 * Репозиторий todos.
 * Все операции всегда ограничены user_id: пользователь видит только свои задачи.
 */
@Injectable()
export class TodoRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: number, message: string): Promise<Todo> {
    return this.prisma.todo.create({
      data: { userId, message, done: false },
    })
  }

  async list(userId: number): Promise<Todo[]> {
    return this.prisma.todo.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
  }

  /**
   * Страница списка задач (LIMIT/OFFSET).
   * Общее количество передаёт вызывающий (TodoService.count → calcPagination),
   * поэтому COUNT здесь не дублируется.
   */
  async listPage(userId: number, params: { skip: number; take: number }): Promise<Todo[]> {
    return this.prisma.todo.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip: params.skip,
      take: params.take,
    })
  }

  async findById(userId: number, id: number): Promise<Todo | null> {
    return this.prisma.todo.findFirst({ where: { id, userId } })
  }

  async count(userId: number): Promise<number> {
    return this.prisma.todo.count({ where: { userId } })
  }

  async edit(userId: number, id: number, message: string): Promise<Todo | null> {
    // Атомарный апдейт по (id, userId): между проверкой и апдейтом задачу
    // не может удалить другой поток (бот и REST API работают параллельно).
    const updated = await this.prisma.todo.updateMany({
      where: { id, userId },
      data: { message },
    })

    if (updated.count === 0) {
      return null
    }

    return this.findById(userId, id)
  }

  async delete(userId: number, id: number): Promise<boolean> {
    // Один атомарный запрос вместо findById → delete (без гонки).
    const deleted = await this.prisma.todo.deleteMany({ where: { id, userId } })

    return deleted.count > 0
  }

  async setDone(userId: number, id: number, done: boolean): Promise<Todo | null> {
    const updated = await this.prisma.todo.updateMany({
      where: { id, userId },
      data: { done },
    })

    if (updated.count === 0) {
      return null
    }

    return this.findById(userId, id)
  }
}
