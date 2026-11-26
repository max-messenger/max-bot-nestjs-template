import { Injectable, Logger } from '@nestjs/common'
import { RedisService } from '../../infra/redis/redis.service'
import { RateLimitMetrics } from './rate-limit.metrics'
import { TOKEN_BUCKET_SCRIPT } from './token-bucket.script'

/**
 * Таймаут обращения к Redis. Обязателен: в RedisService настроен
 * `maxRetriesPerRequest: null` с бесконечными ретраями, и без таймаута
 * запрос завис бы при недоступном Redis.
 */
const REDIS_TIMEOUT_MS = 200

export interface RateLimitDecision {
  allowed: boolean
  /** Сколько запросов ещё доступно (токенов в бакете). */
  remaining: number
  /** Через сколько секунд обновится лимит (для заголовка Retry-After). */
  retryAfterSeconds: number
}

/**
 * Token bucket в Redis (см. token-bucket.script.ts): плавный лимит
 * `rate` токенов/сек с ёмкостью `burst`, общий для всех инстансов за
 * балансировщиком.
 *
 * Ключ бакета — `ratelimit:<action>:<client>`. Пополнение, списание и TTL
 * выполняются атомарно в одном Lua-скрипте (EVALSHA через defineCommand —
 * ioredis сам кеширует SHA и перезагружает скрипт при NOSCRIPT).
 *
 * Fail-open: при недоступности Redis запрос пропускается (лимитёр
 * не должен останавливать API), в лог пишется warning.
 */
@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger(RateLimiterService.name)

  constructor(
    private readonly redis: RedisService,
    private readonly metrics: RateLimitMetrics,
  ) {
    this.redis.client.defineCommand('tokenBucket', {
      numberOfKeys: 1,
      lua: TOKEN_BUCKET_SCRIPT,
    })
  }

  /**
   * Фиксирует один запрос клиента в бакете `action` и решает,
   * проходит ли он лимит `rate` (токенов/сек) с ёмкостью `burst`.
   */
  async consume(action: string, client: string, rate: number, burst: number): Promise<RateLimitDecision> {
    const startedAt = Date.now()
    this.metrics.actionsTotal.inc({ action })

    const redis = this.redis.client

    // Fail-open: Redis не готов — не отправляем команды в offline-очередь.
    if (redis.status !== 'ready') {
      this.metrics.failsTotal.inc({ action })
      this.logger.warn(`Rate limit пропущен: Redis не готов (status=${redis.status})`)
      return { allowed: true, remaining: burst, retryAfterSeconds: 1 }
    }

    const redisKey = `ratelimit:${action}:${client}`
    // Секунды с дробной частью (мс-точность) для плавного пополнения бакета.
    const now = Date.now() / 1000

    try {
      const timeout = new Promise<never>((_, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Redis не ответил за ${REDIS_TIMEOUT_MS}ms`)),
          REDIS_TIMEOUT_MS,
        )
        timer.unref?.()
      })

      // tokenBucket возвращает [allowed, remaining, retryAfterSeconds].
      const [allowed, remaining, retryAfterSeconds] = await Promise.race([
        redis.tokenBucket(redisKey, String(rate), String(burst), String(now), '1'),
        timeout,
      ])

      if (allowed !== 1) {
        this.metrics.exceedTotal.inc({ action })
      }

      return {
        allowed: allowed === 1,
        remaining: Number(remaining),
        retryAfterSeconds: Number(retryAfterSeconds),
      }
    } catch (error) {
      this.metrics.failsTotal.inc({ action })
      this.logger.warn(
        `Rate limit пропущен (fail-open): ${error instanceof Error ? error.message : String(error)}`,
      )
      return { allowed: true, remaining: burst, retryAfterSeconds: 1 }
    } finally {
      this.metrics.duration.observe({ action }, (Date.now() - startedAt) / 1000)
    }
  }
}
