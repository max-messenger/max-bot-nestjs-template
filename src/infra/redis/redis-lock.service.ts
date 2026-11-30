import { randomUUID } from 'node:crypto'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { TypedConfigService } from '../../config/app.settings'
import { sleep } from '../../common/utils/sleep'
import { RELEASE_LOCK_SCRIPT } from './release-lock.script'
import { RedisService } from './redis.service'

/** Взятая блокировка: держите её до конца критической секции. */
export interface LockHandle {
  /** Ключ без префикса приложения (например, `order:42`). */
  key: string
  /** Уникальный токен владельца: по нему снимается только своя блокировка. */
  token: string
  /**
   * Снимает блокировку. `true` — сняли мы, `false` — ключ уже истёк по TTL
   * или принадлежит другому инстансу.
   */
  release(): Promise<boolean>
}

export interface LockOptions {
  /** Время жизни блокировки, мс: страховка от вечного лока при падении. */
  ttlMs?: number
  /** Сколько раз пробовать взять блокировку (1 — одна попытка). */
  retries?: number
  /** Пауза между попытками, мс. */
  delayMs?: number
}

/** Блокировку не удалось взять: лок держит другой инстанс. */
export class LockNotAcquiredError extends Error {
  constructor(readonly key: string) {
    super(`Не удалось взять блокировку «${key}» за отведённое число попыток`)
    this.name = 'LockNotAcquiredError'
  }
}

/**
 * Распределённая блокировка в Redis (`SET NX PX` + снятие Lua-скриптом).
 * Повторяет Go-реализацию (`pkg/locker`): один владелец на ключ, TTL как
 * страховка от зависшего инстанса, снятие только своим токеном.
 *
 * Ключ блокировки — `lock:<key>` (префикс `REDIS_KEY_PREFIX` добавляет ioredis).
 * Ошибки Redis пробрасываются: без гарантии взаимного исключения выполнять
 * критическую секцию нельзя (fail-closed, в отличие от rate limiter).
 *
 * Ограничение: это не Redlock. При фейловере Redis возможна потеря
 * блокировки — для задач, где нужна строгая гарантия, используйте
 * идемпотентную обработку или блокировку в БД.
 */
@Injectable()
export class RedisLockService {
  private readonly logger = new Logger(RedisLockService.name)
  private readonly defaults: Required<LockOptions>

  constructor(
    @Inject(ConfigService) config: TypedConfigService,
    private readonly redis: RedisService,
  ) {
    const lock = config.get('app.lock', { infer: true })

    this.defaults = { ttlMs: lock.ttlMs, retries: lock.retries, delayMs: lock.delayMs }

    this.redis.client.defineCommand('releaseLock', { numberOfKeys: 1, lua: RELEASE_LOCK_SCRIPT })
  }

  /**
   * Одна попытка взять блокировку.
   * `null` — ключ занят (без исключения: вызывающий сам решает, что делать).
   */
  async tryLock(key: string, options: LockOptions = {}): Promise<LockHandle | null> {
    const ttlMs = options.ttlMs ?? this.defaults.ttlMs
    const token = randomUUID()

    // 'PX' + 'NX' в одном SET: атомарно и без гонки между EXISTS и SET.
    const result = await this.redis.client.set(this.redisKey(key), token, 'PX', ttlMs, 'NX')

    return result === 'OK' ? this.handle(key, token) : null
  }

  /**
   * Берёт блокировку, повторяя попытки с паузой.
   * Бросает `LockNotAcquiredError`, если все попытки исчерпаны.
   */
  async lock(key: string, options: LockOptions = {}): Promise<LockHandle> {
    const retries = Math.max(1, options.retries ?? this.defaults.retries)
    const delayMs = options.delayMs ?? this.defaults.delayMs

    for (let attempt = 1; attempt <= retries; attempt++) {
      const handle = await this.tryLock(key, options)

      if (handle) {
        return handle
      }

      if (attempt < retries) {
        await sleep(delayMs)
      }
    }

    this.logger.warn(`Блокировка «${key}» не взята за ${retries} попыток`)
    throw new LockNotAcquiredError(key)
  }

  /**
   * Выполняет `fn` под блокировкой и отпускает её в `finally`:
   * ошибка внутри критической секции не оставляет вечный лок.
   */
  async withLock<T>(key: string, fn: () => Promise<T>, options: LockOptions = {}): Promise<T> {
    const handle = await this.lock(key, options)

    try {
      return await fn()
    } finally {
      const released = await handle.release().catch((error: unknown) => {
        // Ошибка снятия не должна затирать ошибку критической секции.
        this.logger.warn(
          `Блокировка «${key}» не снята: ${error instanceof Error ? error.message : String(error)}`,
        )
        return false
      })

      if (!released) {
        this.logger.debug(`Блокировка «${key}» уже не наша: истекла по TTL`)
      }
    }
  }

  private handle(key: string, token: string): LockHandle {
    return {
      key,
      token,
      release: async () => {
        const deleted = await this.redis.client.releaseLock(this.redisKey(key), token)

        return deleted === 1
      },
    }
  }

  private redisKey(key: string): string {
    return `lock:${key}`
  }
}
