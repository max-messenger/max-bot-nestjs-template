import { Body, Controller, HttpCode, HttpStatus, Post, Put } from '@nestjs/common'
import { CurrentUser } from '../auth/guards/current-user.decorator'
import type { AuthUser } from '../auth/refresh-token.store'
import type { PaginatedResult } from '../common/pagination/pagination'
import {
  CreateTodoDto,
  DeleteTodoDto,
  EditTodoDto,
  ListTodosDto,
  type TodoDto,
  ToggleTodoDto,
} from './dto/todo.dto'
import { TodoService } from './todo.service'

/**
 * REST API todo-листа:
 *
 *   POST /v1/todos/list    — страница списка задач пользователя
 *   POST /v1/todos/create  — создание задачи
 *   PUT  /v1/todos/edit    — редактирование текста задачи
 *   POST /v1/todos/delete  — удаление задачи
 *   POST /v1/todos/toggle  — переключение статуса задачи
 *
 * Все маршруты под глобальным JwtAuthGuard (user_id берётся из access-токена).
 */
@Controller('v1/todos')
export class TodoController {
  constructor(private readonly todoService: TodoService) {}

  @Post('list')
  @HttpCode(HttpStatus.OK)
  list(@CurrentUser() user: AuthUser, @Body() dto: ListTodosDto): Promise<PaginatedResult<TodoDto>> {
    return this.todoService.list(user.userId, dto.page ?? 1)
  }

  @Post('create')
  @HttpCode(HttpStatus.OK)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTodoDto): Promise<TodoDto> {
    return this.todoService.create(user.userId, dto.message)
  }

  @Put('edit')
  @HttpCode(HttpStatus.OK)
  edit(@CurrentUser() user: AuthUser, @Body() dto: EditTodoDto): Promise<TodoDto> {
    return this.todoService.edit(user.userId, dto.id, dto.message)
  }

  @Post('delete')
  @HttpCode(HttpStatus.OK)
  async delete(@CurrentUser() user: AuthUser, @Body() dto: DeleteTodoDto): Promise<{ ok: true }> {
    await this.todoService.delete(user.userId, dto.id)

    return { ok: true }
  }

  @Post('toggle')
  @HttpCode(HttpStatus.OK)
  toggle(@CurrentUser() user: AuthUser, @Body() dto: ToggleTodoDto): Promise<TodoDto> {
    return this.todoService.toggle(user.userId, dto.id, dto.done)
  }
}
