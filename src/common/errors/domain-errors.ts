import { HttpException, HttpStatus } from '@nestjs/common'

/**
 * Доменная ошибка: сущность не найдена.
 * Транслируется в HTTP 404 exception-фильтром.
 */
export class NotFoundError extends Error {
  readonly code = 'NOT_FOUND'

  constructor(message: string) {
    super(message)
    this.name = 'NotFoundError'
  }
}

/**
 * Доменная ошибка: некорректный ввод (маппится в 400).
 */
export class InvalidInputError extends Error {
  readonly code = 'INVALID_INPUT'

  constructor(message: string) {
    super(message)
    this.name = 'InvalidInputError'
  }
}

/**
 * Превышен лимит запросов (rate limiting) — транслируется в HTTP 429
 * глобальным exception-фильтром в едином формате ошибок.
 */
export class TooManyRequestsException extends HttpException {
  constructor(retryAfterSeconds: number) {
    super(`Rate limit exceeded. Retry after ${retryAfterSeconds}s`, HttpStatus.TOO_MANY_REQUESTS)
    this.name = 'TooManyRequestsException'
  }
}
