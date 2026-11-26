import { Inject, Injectable, type NestMiddleware } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { NextFunction, Request, Response } from 'express'
import type { TypedConfigService } from '../../config/app.settings'
import { TooManyRequestsException } from '../errors/domain-errors'
import { RateLimiterService } from './rate-limiter.service'

/**
 * Действие (бакет) по умолчанию для всех /v1/*, не перечисленных в
 * конфиге `rateLimit.routes`.
 */
const DEFAULT_ACTION = 'api'

/**
 * Нормализует путь запроса: без query/фрагмента, в нижнем регистре,
 * без хвостовых слэшей — иначе `/v1/auth/login/` или `/V1/Auth/Login`
 * обходили бы строгий лимит. Возвращает путь от сегмента `/v1`
 * (шлюз может не срезать свой префикс) или null, если `/v1` нет.
 */
export function normalizeApiPath(rawPath: string): string | null {
  const withoutQuery = rawPath.split('?')[0]?.split('#')[0] ?? rawPath
  const lowercased = withoutQuery.toLowerCase().replace(/\/+$/, '')

  const start = lowercased.indexOf('/v1')

  return start === -1 ? null : lowercased.slice(start)
}

/**
 * Определяет action лимита по пути из конфига `routes`:
 * точное совпадение нормализованного пути → action из `routes`;
 * иначе любой /v1/* → `DEFAULT_ACTION` ('api');
 * null — путь вне /v1 (не лимитируется).
 */
export function resolveRateLimitAction(rawPath: string, routes: Record<string, string>): string | null {
  const path = normalizeApiPath(rawPath)

  if (!path) {
    return null
  }

  return routes[path] ?? DEFAULT_ACTION
}

/**
 * Rate limiting для /v1/*: считает запросы по IP клиента в Redis
 * (см. RateLimiterService) и отвечает 429 в едином формате ошибок
 * при превышении лимита.
 */
@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  constructor(
    private readonly limiter: RateLimiterService,
    @Inject(ConfigService) private readonly config: TypedConfigService,
  ) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const settings = this.config.get('app.rateLimit', { infer: true })

    // Выключен конфигом (например, на нагрузочном стенде).
    if (settings.disabled) {
      return next()
    }

    // CORS-preflight не лимитируется.
    if (req.method === 'OPTIONS') {
      return next()
    }

    const action = resolveRateLimitAction(req.originalUrl ?? req.url, settings.routes)

    if (!action) {
      return next()
    }

    const rule = settings.rules[action]

    // Для action нет правила — не лимитируем.
    if (!rule) {
      return next()
    }

    const client = req.ip || 'unknown'
    const decision = await this.limiter.consume(action, client, rule.rate, rule.burst ?? rule.rate)

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds))
      throw new TooManyRequestsException(decision.retryAfterSeconds)
    }

    return next()
  }
}
