import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator'

/** POST /v1/todos/list */
export class ListTodosDto {
  /** Номер страницы (1-based). По умолчанию 1. */
  @ApiPropertyOptional({ type: Number, minimum: 1, description: 'Номер страницы (1-based)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number
}

/** POST /v1/todos/create */
export class CreateTodoDto {
  @ApiProperty({ type: String, maxLength: 4096, example: 'купить молоко' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  message!: string
}

/** PUT /v1/todos/edit */
export class EditTodoDto {
  @ApiProperty({ type: Number, minimum: 1, example: 42 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id!: number

  @ApiProperty({ type: String, maxLength: 4096, example: 'купить молоко и хлеб' })
  @IsNotEmpty()
  @MaxLength(4096)
  message!: string
}

/** POST /v1/todos/delete */
export class DeleteTodoDto {
  @ApiProperty({ type: Number, minimum: 1, example: 42 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id!: number
}

/** POST /v1/todos/toggle */
export class ToggleTodoDto {
  @ApiProperty({ type: Number, minimum: 1, example: 42 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id!: number

  /**
   * Целевое состояние. Если не задано — статус инвертируется
   */
  @ApiPropertyOptional({ type: Boolean, example: true, description: 'Целевое состояние; иначе инвертируется' })
  @IsOptional()
  @IsBoolean()
  done?: boolean
}

/**
 * Ответ API: todo-задача.
 *
 * Класс (не интерфейс), чтобы @nestjs/swagger выводил схему ответа:
 * CLI-плагин и @ApiProperty ниже работают только с классами.
 */
export class TodoDto {
  @ApiProperty({ example: 42, description: 'Идентификатор задачи' })
  id!: number

  @ApiProperty({ example: 999_000_001, description: 'Идентификатор владельца (user_id из токена)' })
  user_id!: number

  @ApiProperty({ example: 'купить молоко' })
  message!: string

  @ApiProperty({ example: false })
  done!: boolean

  @ApiProperty({ example: '2026-01-01T12:00:00.000Z', description: 'Момент создания (ISO 8601)' })
  created_at!: string
}

/**
 * Ответ API: страница списка задач.
 * Развёрнутая проекция PaginatedResult<TodoDto>: generic-типы в OpenAPI не выводятся.
 */
export class PaginatedTodoDto {
  @ApiProperty({ type: [TodoDto] })
  items!: TodoDto[]

  @ApiProperty({ example: 1, minimum: 1, description: 'Текущая страница (1-based)' })
  page!: number

  @ApiProperty({ example: 3, minimum: 1, description: 'Всего страниц (>= 1)' })
  page_count!: number

  @ApiProperty({ example: 12, description: 'Общее количество задач' })
  total!: number
}
