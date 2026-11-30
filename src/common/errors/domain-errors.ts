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
 * Доменная ошибка: внешняя зависимость недоступна (S3, сторонний HTTP).
 * Транслируется в HTTP 503: запрос можно повторить позже, данные целы.
 */
export class UpstreamUnavailableError extends Error {
  readonly code = 'UPSTREAM_UNAVAILABLE'

  constructor(message: string) {
    super(message)
    this.name = 'UpstreamUnavailableError'
  }
}

/**
 * Превышен лимит запросов (rate limiting) — транслируется в HTTP 429
 * глобальным exception-фильтром в едином формате ошибок.
 */
export class TooManyRequestsException extends HttpException {
  constructor(retryAfterSeconds: number) {
    super(`Слишком много запросов — повторите через ${retryAfterSeconds} сек`, HttpStatus.TOO_MANY_REQUESTS)
    this.name = 'TooManyRequestsException'
  }
}
