import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { InvalidInputError, NotFoundError, UpstreamUnavailableError } from '../errors/domain-errors'

interface ErrorBody {
  error: {
    code: string
    message: string
    path: string
    timestamp: string
  }
}

/**
 * Глобальный exception-фильтр:
 * приводит любой ответ с ошибкой к единому формату
 * `{ error: { code, message, path, timestamp } }`.
 *
 * Доменные ошибки (NotFoundError / InvalidInputError) маппятся в 404 / 400,
 * UpstreamUnavailableError — в 503, HttpException (в т.ч. ValidationError)
 * пробрасываются со своим статусом, всё остальное — 500.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp()
    const response = ctx.getResponse<Response>()
    const request = ctx.getRequest<Request>()

    const { status, body } = this.normalize(exception, request.originalUrl)

    if (status >= 500) {
      this.logger.error(
        `Необработанная ошибка: ${body.error.message}`,
        exception instanceof Error ? exception.stack : undefined,
      )
    } else if (status >= 400) {
      // 4xx (валидация DTO, 401, 429) не шумят в error, но должны быть видны в логах
      const cause = exception instanceof Error ? exception.constructor.name : typeof exception
      this.logger.warn(
        `HTTP ${status} ${request.method} ${request.originalUrl}: ${cause} — ${body.error.message}`,
      )
    }

    if (!response.headersSent) {
      response.status(status).json(body)
    }
  }

  private normalize(exception: unknown, path: string): { status: number; body: ErrorBody } {
    const make = (code: string, message: string, status: number): { status: number; body: ErrorBody } => ({
      status,
      body: {
        error: {
          code,
          message,
          path,
          timestamp: new Date().toISOString(),
        },
      },
    })

    if (exception instanceof NotFoundError) {
      return make(exception.code, exception.message, HttpStatus.NOT_FOUND)
    }

    if (exception instanceof InvalidInputError) {
      return make(exception.code, exception.message, HttpStatus.BAD_REQUEST)
    }

    if (exception instanceof UpstreamUnavailableError) {
      return make(exception.code, exception.message, HttpStatus.SERVICE_UNAVAILABLE)
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus()
      const payload = exception.getResponse()
      const message =
        typeof payload === 'string'
          ? payload
          : Array.isArray((payload as { message?: string[] }).message)
            ? (payload as { message: string[] }).message.join('; ')
            : ((payload as { message?: string }).message ?? exception.message)

      return make(exception.name, message, status)
    }

    const message = exception instanceof Error ? exception.message : String(exception)
    return make('INTERNAL_ERROR', message, HttpStatus.INTERNAL_SERVER_ERROR)
  }
}
