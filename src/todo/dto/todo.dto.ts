import { Type } from 'class-transformer'
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator'

/** POST /v1/todos/list */
export class ListTodosDto {
  /** Номер страницы (1-based). По умолчанию 1. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number
}

/** POST /v1/todos/create */
export class CreateTodoDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  message!: string
}

/** PUT /v1/todos/edit */
export class EditTodoDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id!: number

  @IsNotEmpty()
  @MaxLength(4096)
  message!: string
}

/** POST /v1/todos/delete */
export class DeleteTodoDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id!: number
}

/** POST /v1/todos/toggle */
export class ToggleTodoDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id!: number

  /**
   * Целевое состояние. Если не задано — статус инвертируется
   */
  @IsOptional()
  @IsBoolean()
  done?: boolean
}

/** Ответ API: todo-задача. */
export interface TodoDto {
  id: number
  user_id: number
  message: string
  done: boolean
  created_at: string
}
