import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { TypedConfigService } from '../../config/app.settings'
import { createRedisClient, type RedisClient } from './redis.client'

/**
 * Обёртка над ioredis с поддержкой трёх топологий:
 * - REDIS_CLUSTER=true → Redis Cluster (REDIS_URL = список seed-нод через
 *   запятую, чтение с реплик — REDIS_CLUSTER_SCALE_READS);
 * - REDIS_MASTER_NAME задан → подключение через Sentinel
 *   (REDIS_URL = список адресов нод через запятую, REDIS_USER/REDIS_PASS —
 *   авторизация, REDIS_PASS также используется для sentinel-нод);
 * - иначе → обычное подключение по REDIS_URL;
 * - REDIS_KEY_PREFIX прозрачно применяется ко всем ключам
 *   (FSM-состояния бота, refresh-токены).
 *
 * Конфигурацию топологии проверяет `createRedisClient` (redis.client.ts):
 * несовместимые режимы падают здесь, на старте приложения.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name)
  readonly client: RedisClient

  constructor(@Inject(ConfigService) config: TypedConfigService) {
    const redis = config.get('app.redis', { infer: true })
    const { client, mode } = createRedisClient(redis)

    this.client = client

    const prefix = `префикс ключей: «${redis.keyPrefix ?? '<нет>'}»`

    if (mode === 'cluster') {
      this.logger.log(`Redis Cluster: seed-нод ${redis.url.split(',').length}, чтение: ${redis.clusterScaleReads}, ${prefix}`)
    } else if (mode === 'sentinel') {
      this.logger.log(`Redis Sentinel: мастер «${redis.masterName}», нод: ${redis.url.split(',').length}, ${prefix}`)
    } else {
      this.logger.log(`Redis standalone: ${redis.url}, ${prefix}`)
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
