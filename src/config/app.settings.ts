import { registerAs } from '@nestjs/config'
import type { ConfigService } from '@nestjs/config'
import {
  DEFAULT_BG_TASK_SETTINGS,
  type BgRunnerType,
  type BgTaskSettings,
} from '../infra/bgtasker/bgtasker.config'
import type { QueueConfig } from '../infra/queue/queue.config'
import { DEFAULT_QUEUE_SETTINGS, type QueueAckMode } from '../infra/queue/queue.config'
import type { TelemetryConfig } from '../telemetry/telemetry.config'
import { resolveTelemetryConfig } from '../telemetry/telemetry.config'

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
  /**
   * Порт системного контура: /healthz, /metrics, /info.
   * Отделён от публичного API, чтобы метрики и health-check не торчали наружу.
   */
  systemPort: number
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
    /** Один URL, список адресов Sentinel-нод или seed-нод кластера через запятую. */
    url: string
    user?: string
    pass?: string
    /** Задан → подключение через Redis Sentinel. */
    masterName?: string
    keyPrefix?: string
    /** true → Redis Cluster (REDIS_URL — список seed-нод через запятую). */
    cluster: boolean
    /** Чтение с реплик кластера: master (по умолчанию) или all. */
    clusterScaleReads: 'master' | 'all'
  }
  /** Распределённые блокировки (RedisLockService, `SET NX PX` + Lua-unlock). */
  lock: {
    /** TTL блокировки, мс: страховка от вечного лока при падении инстанса. */
    ttlMs: number
    /** Попыток взять блокировку в `lock()`/`withLock()`. */
    retries: number
    /** Пауза между попытками, мс. */
    delayMs: number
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
  /**
   * Объектное хранилище S3: локально — RustFS из docker-compose, в проде —
   * любой S3-совместимый сервис. Клиент — единственный в S3Service.
   */
  s3: {
    /** Endpoint S3 API, который видит приложение. */
    endpoint: string
    /** Endpoint для подписи presigned URL (клиент снаружи); пусто → endpoint. */
    publicEndpoint: string
    region: string
    bucket: string
    accessKey: string
    secretKey: string
    /** Path-style адресация: обязательна для RustFS/MinIO. */
    forcePathStyle: boolean
    /** TTL presigned-ссылки на скачивание, сек. */
    presignTtlSeconds: number
    /** Лимит размера загружаемого файла, МБ. */
    maxFileSizeMb: number
    /** Разрешённые MIME-типы загрузки. */
    allowedMimeTypes: string[]
    /** Таймаут одного запроса к S3, мс. */
    requestTimeoutMs: number
  }
  /**
   * gRPC: сервер и внешние клиенты. Пустой `addr` — сервер выключен
   * (приложение работает как чистый HTTP API), как nil-конфиг в Go-сервисе.
   */
  grpc: {
    /** Адрес gRPC-сервера (`0.0.0.0:9000`); пусто → не поднимается. */
    addr: string
    /** Время на завершение активных вызовов при остановке, мс. */
    gracePeriodMs: number
    /** Таймаут health-check внешнего клиента, мс. */
    clientConnectTimeoutMs: number
    /** Имя клиента → адрес (`host:port`) из GRPC_CLIENTS. */
    clients: Record<string, string>
  }
  kafka: {
    brokers: string[]
    clientId: string
    /** Имя пула в метриках (label `name`); по умолчанию совпадает с clientId. */
    name: string
    analyticTopic: string
    disabled: boolean
    consumer: KafkaConsumerSettings
  }
  /**
   * Бюджет graceful shutdown на всю последовательность (Kafka, очередь,
   * bgtasker, app.close(), телеметрия): `ShutdownManager` выдаёт каждому шагу
   * остаток бюджета. Тот же таймаут — верхняя граница для отдельных сервисов.
   */
  shutdown: {
    timeoutMs: number
  }
  /** Очередь на Redis Streams (QueueService). */
  queue: QueueConfig
  /** Пул фоновых задач (BgTaskerService). */
  bgTasker: {
    defaults: BgTaskSettings
  }
  metrics: {
    /** Полностью выключить сбор HTTP-метрик (например, для нагрузочных тестов). */
    httpDisabled: boolean
  }
  /**
   * Трассировка OTel. Значения разбирает src/telemetry/telemetry.config.ts —
   * тот же код работает в preload-модуле до инициализации ConfigModule.
   */
  telemetry: TelemetryConfig
  /** Метаданные сборки (build-args Docker), отдаются на GET /info системного порта. */
  build: BuildInfo
}

/** Версия сборки и коммит: нужны, чтобы понять, что именно крутится в проде. */
export interface BuildInfo {
  version: string
  gitSha: string
  branch: string
  buildTime: string
}

/**
 * Настройки Kafka-консьюмера (consumer group).
 *
 * Поведение повторяет Go-реализацию (`pkg/connections/kafka/consumer_group.go`):
 * ошибка хендлера ретраится с экспоненциальной задержкой, затем сообщение
 * коммитится (по умолчанию) либо возвращается в обработку (`ackOnError=false`).
 */
export interface KafkaConsumerSettings {
  /** id группы; пусто → `<clientId>-group`. */
  groupId: string
  /** Полностью выключить консьюмер (dev без брокера). */
  disabled: boolean
  /** С какого места читать топик без сохранённого offset. */
  offsetReset: 'earliest' | 'latest'
  /** Таймаут обработки одного сообщения; 0 — без таймаута. */
  handlerTimeoutMs: number
  /** Сколько раз вызывать хендлер при ошибке (1 — без повторов). */
  retryMaxAttempts: number
  retryInitialMs: number
  retryMaxMs: number
  /** Коммитить сообщение, обработка которого завершилась ошибкой. */
  ackOnError: boolean
  /** Размер батча, при котором он считается полным (label `is_full`). */
  maxPollRecords: number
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
    systemPort: Number(env.SYSTEM_PORT ?? 8082),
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
      cluster: env.REDIS_CLUSTER === 'true' || env.REDIS_CLUSTER === '1',
      clusterScaleReads: (env.REDIS_CLUSTER_SCALE_READS as AppSettings['redis']['clusterScaleReads']) ?? 'master',
    },
    lock: {
      ttlMs: Number(env.LOCK_TTL_MS ?? 10_000),
      retries: Number(env.LOCK_RETRIES ?? 10),
      delayMs: Number(env.LOCK_DELAY_MS ?? 200),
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
    s3: {
      endpoint: env.S3_ENDPOINT ?? 'http://localhost:9000',
      publicEndpoint: env.S3_PUBLIC_ENDPOINT?.trim() ?? '',
      region: env.S3_REGION ?? 'us-east-1',
      bucket: env.S3_BUCKET ?? 'maxbot-files',
      accessKey: env.S3_ACCESS_KEY ?? '',
      secretKey: env.S3_SECRET_KEY ?? '',
      // Значение по умолчанию — true: без path-style RustFS/MinIO недоступны.
      forcePathStyle: env.S3_FORCE_PATH_STYLE !== 'false' && env.S3_FORCE_PATH_STYLE !== '0',
      presignTtlSeconds: Number(env.S3_PRESIGN_TTL_SECONDS ?? 300),
      maxFileSizeMb: Number(env.S3_MAX_FILE_SIZE_MB ?? 10),
      allowedMimeTypes: (env.S3_ALLOWED_MIME_TYPES ?? 'image/jpeg,image/png,image/webp,application/pdf,text/plain')
        .split(',')
        .map((type) => type.trim().toLowerCase())
        .filter(Boolean),
      requestTimeoutMs: Number(env.S3_REQUEST_TIMEOUT_MS ?? 5_000),
    },
    grpc: {
      addr: env.GRPC_ADDR?.trim() ?? '',
      gracePeriodMs: Number(env.GRPC_GRACE_PERIOD_MS ?? 5_000),
      clientConnectTimeoutMs: Number(env.GRPC_CLIENT_TIMEOUT_MS ?? 1_000),
      clients: parseGrpcClientTargets(env.GRPC_CLIENTS),
    },
    kafka: {
      brokers: (env.KAFKA_BROKERS ?? 'localhost:19092').split(',').map((broker) => broker.trim()),
      clientId: env.KAFKA_CLIENT_ID ?? 'max-bot-nestjs-template',
      name: env.KAFKA_CLIENT_ID ?? 'max-bot-nestjs-template',
      analyticTopic: env.KAFKA_ANALYTIC_TOPIC ?? 'bot-events',
      disabled: env.KAFKA_DISABLED === 'true' || env.KAFKA_DISABLED === '1',
      consumer: {
        groupId: env.KAFKA_GROUP_ID || `${env.KAFKA_CLIENT_ID ?? 'max-bot-nestjs-template'}-group`,
        disabled: env.KAFKA_CONSUMER_DISABLED === 'true' || env.KAFKA_CONSUMER_DISABLED === '1',
        offsetReset: (env.KAFKA_OFFSET_RESET as KafkaConsumerSettings['offsetReset']) ?? 'latest',
        handlerTimeoutMs: Number(env.KAFKA_HANDLER_TIMEOUT_MS ?? 0),
        retryMaxAttempts: Number(env.KAFKA_RETRY_MAX_ATTEMPTS ?? 3),
        retryInitialMs: Number(env.KAFKA_RETRY_INITIAL_MS ?? 200),
        retryMaxMs: Number(env.KAFKA_RETRY_MAX_MS ?? 5_000),
        // По умолчанию — как в Go-сервисе (`ackOnError: true`): «отравленное»
        // сообщение не блокирует партицию, факт ошибки виден в метриках/логах.
        ackOnError: env.KAFKA_ACK_ON_ERROR !== 'false' && env.KAFKA_ACK_ON_ERROR !== '0',
        maxPollRecords: Number(env.KAFKA_MAX_POLL_RECORDS ?? 100),
      },
    },
    shutdown: {
      timeoutMs: Number(env.SHUTDOWN_TIMEOUT_MS ?? 10_000),
    },
    queue: {
      prefix: env.QUEUE_PREFIX?.trim() || undefined,
      defaults: {
        ...DEFAULT_QUEUE_SETTINGS,
        group: env.QUEUE_GROUP ?? DEFAULT_QUEUE_SETTINGS.group,
        ackMode: (env.QUEUE_ACK_MODE as QueueAckMode) ?? DEFAULT_QUEUE_SETTINGS.ackMode,
        concurrency: Number(env.QUEUE_CONCURRENCY ?? DEFAULT_QUEUE_SETTINGS.concurrency),
        batchSize: Number(env.QUEUE_BATCH_SIZE ?? 0),
        blockTimeoutMs: Number(env.QUEUE_BLOCK_TIMEOUT_MS ?? DEFAULT_QUEUE_SETTINGS.blockTimeoutMs),
        handlerTimeoutMs: Number(env.QUEUE_HANDLER_TIMEOUT_MS ?? DEFAULT_QUEUE_SETTINGS.handlerTimeoutMs),
        reclaimIntervalMs: Number(env.QUEUE_RECLAIM_INTERVAL_MS ?? DEFAULT_QUEUE_SETTINGS.reclaimIntervalMs),
        reclaimIdleMs: Number(env.QUEUE_RECLAIM_IDLE_MS ?? DEFAULT_QUEUE_SETTINGS.reclaimIdleMs),
        startId: env.QUEUE_START_ID ?? DEFAULT_QUEUE_SETTINGS.startId,
      },
    },
    bgTasker: {
      defaults: {
        ...DEFAULT_BG_TASK_SETTINGS,
        runnerType: (env.BG_TASKER_RUNNER_TYPE as BgRunnerType) ?? DEFAULT_BG_TASK_SETTINGS.runnerType,
        workers: Number(env.BG_TASKER_WORKERS ?? DEFAULT_BG_TASK_SETTINGS.workers),
        bufferSize: Number(env.BG_TASKER_BUFFER_SIZE ?? DEFAULT_BG_TASK_SETTINGS.bufferSize),
        workerTimeoutMs: Number(env.BG_TASKER_WORKER_TIMEOUT_MS ?? DEFAULT_BG_TASK_SETTINGS.workerTimeoutMs),
      },
    },
    metrics: {
      httpDisabled: env.HTTP_METRICS_DISABLED === 'true' || env.HTTP_METRICS_DISABLED === '1',
    },
    telemetry: resolveTelemetryConfig(env),
    build: {
      version: env.APP_VERSION?.trim() || 'dev',
      gitSha: env.GIT_SHA?.trim() || 'unknown',
      branch: env.GIT_BRANCH?.trim() || 'unknown',
      buildTime: env.BUILD_TIME?.trim() || 'unknown',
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
 * Разбирает GRPC_CLIENTS (`orders=orders-api:9000,payments=payments-api:9000`)
 * в карту «имя → адрес». Некорректная запись — ошибка старта: опечатка в env
 * иначе всплывёт только на первом вызове внешнего сервиса.
 */
export function parseGrpcClientTargets(value: string | undefined): Record<string, string> {
  const targets: Record<string, string> = {}

  for (const part of (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)) {
    const separator = part.indexOf('=')
    const name = separator > 0 ? part.slice(0, separator).trim() : ''
    const address = separator > 0 ? part.slice(separator + 1).trim() : ''

    if (!name || !address) {
      throw new Error(`Некорректный GRPC_CLIENTS: «${part}» (ожидается name=host:port)`)
    }

    if (!/^[^:\s]+:\d{1,5}$/.test(address)) {
      throw new Error(`Некорректный адрес gRPC-клиента «${name}»: «${address}» (ожидается host:port)`)
    }

    if (targets[name]) {
      throw new Error(`GRPC_CLIENTS: имя клиента «${name}» задано дважды`)
    }

    targets[name] = address
  }

  return targets
}

/**
 * Склеивает базовый URL (WEBHOOK_URL: схема + домен [+ базовый путь])
 * с путём приёма апдейтов (WEBHOOK_PATH).
 */
export function joinWebhookUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}
