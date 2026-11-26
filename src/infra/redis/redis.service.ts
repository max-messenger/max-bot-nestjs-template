import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import Redis from 'ioredis'
import type { TypedConfigService } from '../../config/app.settings'
import { parseRedisAddrs } from '../../config/app.settings'

/**
 * Обёртка над ioredis с поддержкой прода (Redis Sentinel) и dev (один инстанс):
 * - REDIS_MASTER_NAME задан → подключение через Sentinel
 *   (REDIS_URL = список адресов нод через запятую, REDIS_USER/REDIS_PASS —
 *   авторизация, REDIS_PASS также используется для sentinel-нод);
 * - иначе → обычное подключение по REDIS_URL;
 * - REDIS_KEY_PREFIX прозрачно применяется ко всем ключам
 *   (FSM-состояния бота, refresh-токены).
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name)
  readonly client: Redis

  constructor(@Inject(ConfigService) config: TypedConfigService) {
    const redis = config.get('app.redis', { infer: true })

    const common = {
      maxRetriesPerRequest: null,
      retryStrategy: (times: number) => Math.min(times * 500, 10_000),
      username: redis.user,
      password: redis.pass,
      keyPrefix: redis.keyPrefix,
    }

    if (redis.masterName) {
      const sentinels = parseRedisAddrs(redis.url)

      this.client = new Redis({
        ...common,
        sentinels,
        name: redis.masterName,
        // Sentinel-ноды в проде закрыты той же авторизацией
        sentinelPassword: redis.pass,
      })

      this.logger.log(
        `Redis Sentinel: мастер «${redis.masterName}», нод: ${sentinels.length}, ` +
          `префикс ключей: «${redis.keyPrefix ?? '<нет>'}»`,
      )
    } else {
      this.client = new Redis(redis.url, common)

      this.logger.log(`Redis standalone: ${redis.url}, префикс ключей: «${redis.keyPrefix ?? '<нет>'}»`)
    }

    this.client.on('error', (error) => {
      this.logger.error(`Redis error: ${error.message}`)
    })
    this.client.on('connect', () => {
      this.logger.debug('Redis подключён')
    })
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit().catch(() => this.client.disconnect())
  }
}
