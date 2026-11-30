import { Inject, Injectable, type NestMiddleware } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { NextFunction, Request, Response } from 'express'
import type { TypedConfigService } from '../../config/app.settings'
import { HttpMetrics } from './http-metrics'

/**
 * Метка для запросов, не совпавших ни с одним маршрутом Nest (404, OPTIONS
 * для несуществующих путей). Один общий label вместо реального URL —
 * иначе любой сканер раздувает кардинальность метрики.
 */
export const UNMATCHED_ROUTE = 'unmatched'

/**
 * Возвращает шаблон маршрута запроса (`/v1/orders/:id`).
 *
 * Express заполняет `req.route` только после матчинга маршрута, поэтому
 * функцию вызывают по завершении ответа, а не в начале запроса.
 * `req.baseUrl` содержит префикс контроллера (`/v1/orders`), `req.route.path` —
 * хвост (`/:id`).
 */
export function resolveHttpRoute(req: Request): string {
  const routePath = (req.route as { path?: unknown } | undefined)?.path

  if (typeof routePath !== 'string') {
    return UNMATCHED_ROUTE
  }

  const route = `${req.baseUrl ?? ''}${routePath}`.replace(/\/+$/, '')

  // Для запросов без совпавшего маршрута Express оставляет в req.route слой
  // самого middleware (`/{*path}`) — считаем такие запросы ненайденными.
  if (route === '' || route.includes('*')) {
    return route === '' ? '/' : UNMATCHED_ROUTE
  }

  return route
}

/**
 * Считает количество и длительность HTTP-запросов.
 *
 * Метрика пишется по событию `finish`/`close`, а не сразу после вызова
 * хендлера: только к этому моменту известны и маршрут, и итоговый статус.
 */
@Injectable()
export class HttpMetricsMiddleware implements NestMiddleware {
  constructor(
    private readonly metrics: HttpMetrics,
    @Inject(ConfigService) private readonly config: TypedConfigService,
  ) {}

  use(req: Request, res: Response, next: NextFunction): void {
    if (this.config.get('app.metrics.httpDisabled', { infer: true })) {
      return next()
    }

    const startedAt = process.hrtime.bigint()
    // 'close' приходит всегда (в т.ч. при обрыве соединения), 'finish' — при
    // штатном ответе; флаг защищает от двойного учёта.
    let recorded = false

    const record = (): void => {
      if (recorded) {
        return
      }

      recorded = true
      const seconds = Number(process.hrtime.bigint() - startedAt) / 1e9
      this.metrics.observe(req.method, resolveHttpRoute(req), res.statusCode, seconds)
    }

    res.once('finish', record)
    res.once('close', record)

    return next()
  }
}
