import { applyDecorators } from '@nestjs/common'
import { ApiProperty, ApiResponse } from '@nestjs/swagger'

/**
 * Схема единого формата ошибок AllExceptionsFilter
 * (`{ error: { code, message, path, timestamp } }`) для документации OpenAPI.
 */
export class ErrorBodyDto {
  @ApiProperty({ example: 'NOT_FOUND', description: 'Стабильный машинный код ошибки' })
  code!: string

  @ApiProperty({ example: 'Задача № 42 не найдена' })
  message!: string

  @ApiProperty({ example: '/v1/todos/edit' })
  path!: string

  @ApiProperty({ example: '2026-01-01T12:00:00.000Z' })
  timestamp!: string
}

/** Обёртка { error: ... } — фактическое тело ответа при ошибке. */
export class ErrorResponseDto {
  @ApiProperty({ type: ErrorBodyDto })
  error!: ErrorBodyDto
}

/**
 * Декоратор-хелпер: документирует перечисленные коды ошибок
 * в едином формате ErrorResponseDto. 401 проставляется не всегда:
 * публичные ручки (login/refresh) возвращают только бизнес-ошибки.
 */
export function ApiErrorResponses(...statuses: number[]): ReturnType<typeof applyDecorators> {
  return applyDecorators(...statuses.map((status) => ApiResponse({ status, type: ErrorResponseDto })))
}
