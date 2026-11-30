import { type MiddlewareConsumer, Module, type NestModule, RequestMethod } from '@nestjs/common'
import { RateLimiterService } from './rate-limiter.service'
import { RateLimitMetrics } from './rate-limit.metrics'
import { RateLimitMiddleware } from './rate-limit.middleware'

/**
 * Rate limiting API /v1/* (token bucket в Redis, общее для всех инстансов):
 * - строгий лимит на публичные auth-ручки login/refresh/logout;
 * - общий лимит на остальные /v1/*;
 * - при недоступности Redis — fail-open (запрос проходит, warning в лог).
 *
 * Ответ при превышении — 429 в едином формате ошибок + Retry-After.
 * Webhook бота не лимитируется, а /healthz, /metrics и /info живут на отдельном
 * системном порту (SYSTEM_PORT) вне этого middleware.
 */
@Module({
  providers: [RateLimiterService, RateLimitMetrics],
  exports: [RateLimiterService],
})
export class RateLimitModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Синтаксис path-to-regexp 8 (Express 5): именованный wildcard.
    consumer
      .apply(RateLimitMiddleware)
      .forRoutes({ path: 'v1/{*path}', method: RequestMethod.ALL })
  }
}
