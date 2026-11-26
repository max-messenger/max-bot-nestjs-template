import { registerAs } from '@nestjs/config'
import type { ConfigService } from '@nestjs/config'

export type UpdateMode = 'poll' | 'webhook'

/** Адрес Redis/Sentinel-ноды без схемы. */
export interface RedisAddr {
  host: string
  port: number
}

/** Правило лимита: rate — токенов/сек, burst — ёмкость бакета (мгновенный пик). */
export interface RateLimitRule {
  rate: number
  burst?: number
}

export interface AppSettings {
  nodeEnv: 'development' | 'production' | 'test'
  port: number
  logLevel: string
  /** Откуда отвечает бот: local (по умолчанию) / stg / prod. */
  deployEnv: 'local' | 'stg' | 'prod'
  /**
   * Максимальный возраст auth_date в init_data (секунды).
   * Рекомендация MAX — 1 час (https://dev.max.ru/docs/webapps/bridge).
   */
  initDataMaxAgeSeconds: number
  bot: {
    token: string
    apiUrl?: string
    updateMode: UpdateMode
    webhookPath: string
    webhookSecret: string
    /** Публичный URL (домен [+ базовый путь]) webhook-эндпоинта. */
    webhookUrl?: string
    /** Время жизни FSM-состояния диалога (например, '1h'). */
    stateTtl: string
  }
  database: {
    url: string
  }
  redis: {
    /** Один URL или список адресов Sentinel-нод через запятую. */
    url: string
    user?: string
    pass?: string
    /** Задан → подключение через Redis Sentinel. */
    masterName?: string
    keyPrefix?: string
  }
  jwt: {
    secret: string
    accessTokenTtl: string
    refreshTokenTtl: string
  }
  rateLimit: {
    /** Полностью выключить лимитёр (нагрузочные тесты). */
    disabled: boolean
    /** action → правило лимита (rate токенов/сек + опциональный burst). */
    rules: Record<string, RateLimitRule>
    /** Нормализованный путь /v1/* → action (остальное /v1/* → 'api'). */
    routes: Record<string, string>
  }
  kafka: {
    brokers: string[]
    clientId: string
    analyticTopic: string
    disabled: boolean
  }
}

/**
 * Типизированный ConfigService с namespace `app`:
 * пути включают префикс — `config.get('app.bot.token')`.
 */
export type TypedConfigService = ConfigService<{ app: AppSettings }, true>

/**
 * Типизированная секция конфигурации приложения.
 * Инжектируется через `TypedConfigService`.
 */
export const appSettings = registerAs('app', (): AppSettings => {
  const env = process.env as Record<string, string | undefined>
  const botApiUrl = env.BOT_API_URL?.trim()

  const authRps = Number(env.RATE_LIMIT_AUTH_RPS ?? 30)
  const apiRps = Number(env.RATE_LIMIT_API_RPS ?? 100)
  const authBurst = Number(env.RATE_LIMIT_AUTH_BURST ?? authRps)
  const apiBurst = Number(env.RATE_LIMIT_API_BURST ?? apiRps)

  return {
    nodeEnv: (env.NODE_ENV as AppSettings['nodeEnv']) ?? 'development',
    port: Number(env.PORT ?? 8080),
    logLevel: env.LOG_LEVEL ?? 'debug',
    deployEnv: (env.DEPLOY_ENV as AppSettings['deployEnv']) ?? 'local',
    initDataMaxAgeSeconds: Number(env.INIT_DATA_MAX_AGE_SECONDS ?? 3600),
    bot: {
      token: env.BOT_TOKEN ?? '',
      apiUrl: botApiUrl ? botApiUrl : undefined,
      updateMode: (env.UPDATE_MODE as UpdateMode) ?? 'webhook',
      webhookPath: env.WEBHOOK_PATH ?? '/bot/webhook',
      webhookSecret: env.WEBHOOK_SECRET ?? '',
      webhookUrl: env.WEBHOOK_URL || undefined,
      stateTtl: env.BOT_STATE_TTL ?? '1h',
    },
    database: {
      url: env.DATABASE_URL ?? '',
    },
    redis: {
      url: env.REDIS_URL ?? '',
      user: env.REDIS_USER || undefined,
      pass: env.REDIS_PASS || undefined,
      masterName: env.REDIS_MASTER_NAME || undefined,
      keyPrefix: env.REDIS_KEY_PREFIX || undefined,
    },
    jwt: {
      secret: env.JWT_SECRET ?? '',
      accessTokenTtl: env.ACCESS_TOKEN_TTL ?? '15m',
      refreshTokenTtl: env.REFRESH_TOKEN_TTL ?? '30d',
    },
    rateLimit: {
      disabled: env.RATE_LIMIT_DISABLED === 'true' || env.RATE_LIMIT_DISABLED === '1',
      rules: {
        'auth:login': { rate: authRps, burst: authBurst },
        'auth:refresh': { rate: authRps, burst: authBurst },
        'auth:logout': { rate: authRps, burst: authBurst },
        api: { rate: apiRps, burst: apiBurst },
      },
      routes: {
        '/v1/auth/login': 'auth:login',
        '/v1/auth/refresh': 'auth:refresh',
        '/v1/auth/logout': 'auth:logout',
      },
    },
    kafka: {
      brokers: (env.KAFKA_BROKERS ?? 'localhost:19092').split(',').map((broker) => broker.trim()),
      clientId: env.KAFKA_CLIENT_ID ?? 'max-bot-nestjs-template',
      analyticTopic: env.KAFKA_ANALYTIC_TOPIC ?? 'bot-events',
      disabled: env.KAFKA_DISABLED === 'true' || env.KAFKA_DISABLED === '1',
    },
  }
})

/**
 * Преобразует строку TTL ('30d', '15m', '60s', '3600000') в миллисекунды.
 * Нужен для Redis TTL (JWT-строки jsonwebtoken понимает сам).
 */
export function parseTtlMs(ttl: string): number {
  const match = /^(\d+)\s*(ms|[smhd])?$/.exec(ttl.trim())

  if (!match) {
    throw new Error(`Некорректный TTL: "${ttl}" (ожидается формат: 30d, 15m, 60s, 100ms или число мс)`)
  }

  const value = Number(match[1])
  const unit = match[2] ?? 'ms'

  switch (unit) {
    case 'ms':
      return value
    case 's':
      return value * 1_000
    case 'm':
      return value * 60_000
    case 'h':
      return value * 3_600_000
    case 'd':
      return value * 86_400_000
    default:
      throw new Error(`Неизвестная единица TTL: "${unit}"`)
  }
}

/**
 * Парсит REDIS_URL в список адресов: одна нода или список Sentinel-нод через запятую.
 * Понимает форматы `redis://host:6379/0`, `redis://user:pass@host:6379` и `host:26379`
 * (возвращает только host/port — авторизация передаётся отдельно).
 */
export function parseRedisAddrs(url: string): RedisAddr[] {
  const parts = url
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

  if (parts.length === 0) {
    throw new Error(`Некорректный адрес Redis: "${url}"`)
  }

  return parts.map((part) => {
    let parsed: URL
    try {
      parsed = new URL(part.includes('://') ? part : `redis://${part}`)
    } catch {
      throw new Error(`Некорректный адрес Redis: "${part}"`)
    }

    if (!parsed.hostname) {
      throw new Error(`Некорректный адрес Redis: "${part}"`)
    }

    return { host: parsed.hostname, port: Number(parsed.port || 6379) }
  })
}

/**
 * Склеивает базовый URL (WEBHOOK_URL: схема + домен [+ базовый путь])
 * с путём приёма апдейтов (WEBHOOK_PATH).
 */
export function joinWebhookUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}
