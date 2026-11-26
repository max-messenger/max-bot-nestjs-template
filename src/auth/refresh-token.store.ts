import { Inject, Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { TypedConfigService } from '../config/app.settings'
import { parseTtlMs } from '../config/app.settings'
import { RedisService } from '../infra/redis/redis.service'

const REFRESH_KEY_PREFIX = 'auth:refresh'

/**
 * Хранилище refresh-токенов в Redis.
 * Refresh-токен живёт REFRESH_TOKEN_TTL; при ротации старый заменяется новым.
 */
@Injectable()
export class RefreshTokenStore {
  private readonly ttlMs: number

  constructor(
    private readonly redis: RedisService,
    @Inject(ConfigService) config: TypedConfigService,
  ) {
    this.ttlMs = parseTtlMs(config.get('app.jwt.refreshTokenTtl', { infer: true }))
  }

  private key(userId: number): string {
    return `${REFRESH_KEY_PREFIX}:${userId}`
  }

  /** Сохраняет refresh-токен пользователя (ротация: перезаписывает прежний). */
  async store(userId: number, refreshToken: string): Promise<void> {
    await this.redis.client.set(this.key(userId), refreshToken, 'PX', this.ttlMs)
  }

  /** Возвращает сохранённый refresh-токен или null. */
  async get(userId: number): Promise<string | null> {
    return this.redis.client.get(this.key(userId))
  }

  /**
   * Проверяет, что предъявленный refresh-токен совпадает с сохранённым,
   * и удаляет сохранённый (одноразовость при ротации).
   */
  async consume(userId: number, refreshToken: string): Promise<boolean> {
    const stored = await this.redis.client.getdel(this.key(userId))
    return stored === refreshToken
  }

  /** Удаляет refresh-токен (logout). */
  async delete(userId: number): Promise<void> {
    await this.redis.client.del(this.key(userId))
  }
}

/** Пользователь, закодированный в JWT-claims. */
export interface AuthUser {
  userId: number
  chatId: number | null
  /** Legacy-алиас имени: в шаблоне сюда попадал first_name (сохранено для совместимости). */
  username: string
  /** Имя из init_data (для клиентов, которым нужны отдельные поля). */
  firstName: string
  lastName: string | null
}

/** Пара токенов, отдаваемая клиенту. */
export interface TokenPair {
  access_token: string
  refresh_token: string
  token_type: 'Bearer'
}

/** Claims access-токена. */
export interface AccessClaims {
  userId: number
  chatId: number | null
  username: string
  firstName: string
  lastName: string | null
}

export const JWT_CLAIM_USER_ID = 'user_id'
export const JWT_CLAIM_CHAT_ID = 'chat_id'
export const JWT_CLAIM_USER_NAME = 'user_name'
export const JWT_CLAIM_FIRST_NAME = 'first_name'
export const JWT_CLAIM_LAST_NAME = 'last_name'
export const JWT_CLAIM_TOKEN_TYPE = 'token_type'
export const JWT_TYPE_ACCESS = 'access'
export const JWT_TYPE_REFRESH = 'refresh'
