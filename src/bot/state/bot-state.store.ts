import { Inject, Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { TypedConfigService } from '../../config/app.settings'
import { parseTtlMs } from '../../config/app.settings'
import { RedisService } from '../../infra/redis/redis.service'

/**
 * Состояния FSM диалога.
 */
export const BOT_STATES = {
  /** Ожидание текста новой задачи после `/add` без аргумента. */
  awaitingAddText: 'awaiting_add_text',
} as const

export type BotState = (typeof BOT_STATES)[keyof typeof BOT_STATES]

const STATE_KEY_PREFIX = 'bot:state'
/** Время жизни состояния: если пользователь не ответил — диалог сбрасывается. */
const DEFAULT_STATE_TTL = '1h'

/**
 * Хранилище FSM-состояния диалога в Redis (аналог staterepo: SET + GETDEL).
 */
@Injectable()
export class BotStateStore {
  private readonly ttlMs: number

  constructor(
    private readonly redis: RedisService,
    @Inject(ConfigService) config: TypedConfigService,
  ) {
    this.ttlMs = parseTtlMs(config.get('app.bot.stateTtl', { infer: true }) ?? DEFAULT_STATE_TTL)
  }

  private key(userId: number): string {
    return `${STATE_KEY_PREFIX}:${userId}`
  }

  async set(userId: number, state: BotState): Promise<void> {
    await this.redis.client.set(this.key(userId), state, 'PX', this.ttlMs)
  }

  /** Достаёт и тут же удаляет состояние. */
  async pop(userId: number): Promise<BotState | null> {
    const value = await this.redis.client.getdel(this.key(userId))
    return (value as BotState | null) ?? null
  }

  async get(userId: number): Promise<BotState | null> {
    const value = await this.redis.client.get(this.key(userId))
    return (value as BotState | null) ?? null
  }

  async clear(userId: number): Promise<void> {
    await this.redis.client.del(this.key(userId))
  }
}
