import { randomUUID } from 'node:crypto'
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { ConfigService } from '@nestjs/config'
import type { TypedConfigService } from '../config/app.settings'
import {
  type AccessClaims,
  type AuthUser,
  JWT_CLAIM_CHAT_ID,
  JWT_CLAIM_FIRST_NAME,
  JWT_CLAIM_LAST_NAME,
  JWT_CLAIM_TOKEN_TYPE,
  JWT_CLAIM_USER_ID,
  JWT_CLAIM_USER_NAME,
  JWT_TYPE_ACCESS,
  JWT_TYPE_REFRESH,
  RefreshTokenStore,
  type TokenPair,
} from './refresh-token.store'
import { validateInitData, type InitDataPayload } from './init-data/init-data.validator'

/**
 * Аутентификация через валидацию MAX initData:
 * - login: проверяет подпись init_data и выдаёт JWT-пару (access + refresh);
 * - refresh: ротация пары, одноразовый refresh (хранится в Redis);
 * - logout: удаляет refresh из Redis.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly jwt: JwtService,
    private readonly refreshStore: RefreshTokenStore,
    @Inject(ConfigService) private readonly config: TypedConfigService,
  ) {}

  async login(initData: string): Promise<{ tokens: TokenPair; user: AuthUser }> {
    const payload: InitDataPayload = validateInitData(
      initData,
      this.config.get('app.bot.token', { infer: true }),
      { maxAgeSeconds: this.config.get('app.initDataMaxAgeSeconds', { infer: true }) },
    )

    const user: AuthUser = {
      userId: payload.user.id,
      chatId: payload.chatId,
      // В шаблоне username = first_name (исторический контракт ответа login/me).
      username: payload.user.first_name,
      firstName: payload.user.first_name,
      lastName: payload.user.last_name ?? null,
    }

    const tokens = await this.generateTokenPair(user)

    // Ротация: старый refresh (если был) перезаписывается.
    await this.refreshStore.store(user.userId, tokens.refresh_token)

    return { tokens, user }
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    const claims = await this.verify(refreshToken, JWT_TYPE_REFRESH)
    const user: AuthUser = {
      userId: claims.userId,
      chatId: claims.chatId,
      username: claims.username,
      firstName: claims.firstName,
      lastName: claims.lastName,
    }

    const valid = await this.refreshStore.consume(user.userId, refreshToken)

    if (!valid) {
      throw new UnauthorizedException('Refresh-токен отозван или неизвестен')
    }

    const tokens = await this.generateTokenPair(user)
    await this.refreshStore.store(user.userId, tokens.refresh_token)

    return tokens
  }

  async logout(refreshToken: string): Promise<void> {
    const claims = await this.verify(refreshToken, JWT_TYPE_REFRESH)
    await this.refreshStore.delete(claims.userId)
  }

  /** Проверяет access-токен и возвращает claims (используется JwtAuthGuard). */
  async verifyAccessToken(token: string): Promise<AccessClaims> {
    return this.verify(token, JWT_TYPE_ACCESS)
  }

  private async verify(token: string, expectedType: string): Promise<AccessClaims> {
    let payload: Record<string, unknown>

    try {
      payload = await this.jwt.verifyAsync(token)
    } catch {
      throw new UnauthorizedException('Токен недействителен или истёк')
    }

    if (payload[JWT_CLAIM_TOKEN_TYPE] !== expectedType) {
      throw new UnauthorizedException(`Ожидался токен типа ${expectedType}`)
    }

    return {
      userId: Number(payload[JWT_CLAIM_USER_ID]),
      chatId: payload[JWT_CLAIM_CHAT_ID] == null ? null : Number(payload[JWT_CLAIM_CHAT_ID]),
      username: String(payload[JWT_CLAIM_USER_NAME] ?? ''),
      // В токенах, выпущенных до появления first_name, имя лежало в user_name.
      firstName: String(payload[JWT_CLAIM_FIRST_NAME] ?? payload[JWT_CLAIM_USER_NAME] ?? ''),
      lastName: payload[JWT_CLAIM_LAST_NAME] == null ? null : String(payload[JWT_CLAIM_LAST_NAME]),
    }
  }

  private async generateTokenPair(user: AuthUser): Promise<TokenPair> {
    const base = {
      [JWT_CLAIM_USER_ID]: user.userId,
      [JWT_CLAIM_CHAT_ID]: user.chatId,
      [JWT_CLAIM_USER_NAME]: user.username,
      [JWT_CLAIM_FIRST_NAME]: user.firstName,
      [JWT_CLAIM_LAST_NAME]: user.lastName,
    }

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(
        { ...base, [JWT_CLAIM_TOKEN_TYPE]: JWT_TYPE_ACCESS },
        { expiresIn: this.config.get('app.jwt.accessTokenTtl', { infer: true }) },
      ),
      this.jwt.signAsync(
        // jti делает refresh-токен уникальным: без него у двух выпусков в одну
        // секунду payload (включая iat) совпадает, ротация возвращает тот же
        // токен и прежний refresh остаётся валидным.
        { ...base, [JWT_CLAIM_TOKEN_TYPE]: JWT_TYPE_REFRESH, jti: randomUUID() },
        { expiresIn: this.config.get('app.jwt.refreshTokenTtl', { infer: true }) },
      ),
    ])

    return { access_token: accessToken, refresh_token: refreshToken, token_type: 'Bearer' }
  }
}
