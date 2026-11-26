import { HttpStatus } from '@nestjs/common'
import { timingSafeEqual } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import type { Logger } from 'nestjs-pino'

/** Заголовок, которым MAX подписывает каждый webhook-запрос. */
export const BOT_API_SECRET_HEADER = 'x-max-bot-api-secret'

export type WebhookHandler = (req: Request, res: Response) => void
export type WebhookMiddleware = (req: Request, res: Response, next: NextFunction) => void

export interface WebhookMiddlewareOptions {
  /** Путь webhook-эндпоинта (WEBHOOK_PATH, например '/bot/webhook'). */
  hookPath: string
  /** Секрет (WEBHOOK_SECRET); пустая строка — проверка отключена. */
  secret: string
  /** SDK-колбэк; undefined, пока бот не инициализирован. */
  getHandler: () => WebhookHandler | undefined
  /** Логгер для отклонённых запросов. */
  logger: Pick<Logger, 'warn'>
}

/**
 * Timing-safe проверка секрета из заголовка X-Max-Bot-Api-Secret
 * (аналог проверки внутри @maxhub/max-bot-api).
 */
export function isWebhookSecretValid(headerValue: unknown, secret: string): boolean {
  if (!secret) {
    return true
  }
  if (typeof headerValue !== 'string' || headerValue.length === 0) {
    return false
  }
  const received = Buffer.from(headerValue)
  const expected = Buffer.from(secret)
  if (received.length !== expected.length) {
    return false
  }
  return timingSafeEqual(received, expected)
}

/**
 * Совпадает ли путь запроса с путём webhook-эндпоинта.
 * Помимо точного совпадения допускается суффикс-матчинг: за прокси
 * без стрипания префикса req.url может прийти как `/gateway/bot/webhook`.
 */
export function isWebhookPathMatch(requestPath: string, hookPath: string): boolean {
  return requestPath === hookPath || requestPath.endsWith(hookPath)
}

function makeErrorBody(code: string, message: string, path: string) {
  return {
    error: { code, message, path, timestamp: new Date().toISOString() },
  }
}

/**
 * Express-мiddleware webhook-эндпоинта бота.
 *
 * Регистрируется в main.ts ДО body-parser Nest: SDK-колбэк читает
 * raw body из стрима (поэтому это middleware, а не контроллер).
 *
 * - не POST или чужой путь → next() (запрос идёт дальше по приложению);
 * - SDK-колбэк ещё не создан → 503;
 * - неверный/отсутствующий секрет → 401 в едином формате ошибок приложения;
 * - иначе запрос делегируется в bot.webhookCallback() из SDK.
 */
export function createWebhookMiddleware(options: WebhookMiddlewareOptions): WebhookMiddleware {
  const { hookPath, secret, getHandler, logger } = options

  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'POST' || !isWebhookPathMatch(req.url, hookPath)) {
      next()
      return
    }

    const handler = getHandler()
    if (!handler) {
      res
        .status(HttpStatus.SERVICE_UNAVAILABLE)
        .json(makeErrorBody('ServiceUnavailable', 'Бот ещё не инициализирован', req.url))
      return
    }

    if (!isWebhookSecretValid(req.headers[BOT_API_SECRET_HEADER], secret)) {
      logger.warn(`Webhook отклонён: неверный ${BOT_API_SECRET_HEADER} (path=${req.url}, ip=${req.ip ?? 'unknown'})`)
      res
        .status(HttpStatus.UNAUTHORIZED)
        .json(makeErrorBody('Unauthorized', 'Неверный секрет webhook', req.url))
      return
    }

    // Прокси мог не стрипнуть префикс (req.url = '/gateway/bot/webhook') —
    // приводим путь к ожидаемому, внутри SDK-колбэка путь сверяется
    // строгим равенством.
    req.url = hookPath
    handler(req, res)
  }
}
