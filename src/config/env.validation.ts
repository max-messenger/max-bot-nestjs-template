import Joi from 'joi'

/**
 * TTL в формате, который понимает parseTtlMs (`30d`, `15m`, `60s`, `100ms`
 * или число миллисекунд). Валидируем на старте: иначе мусор в env всплывает
 * уже на первом запросе (Redis TTL, подпись JWT).
 */
const ttl = (defaultValue: string): Joi.StringSchema =>
  Joi.string()
    .pattern(/^\d+\s*(ms|[smhd])?$/)
    .message('{#label} должен быть TTL: 100ms, 60s, 15m, 1h, 30d или число миллисекунд')
    .default(defaultValue)

/**
 * Joi-схема валидации переменных окружения.
 * Приложение не стартует, если окружение не проходит валидацию.
 */
export const envValidationSchema = Joi.object({
  // --- App ---
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  PORT: Joi.number().port().default(8080),
  // Порт системного контура (health/metrics/info). Не должен совпадать с PORT:
  // два HTTP-сервера в одном процессе не смогут занять один и тот же порт.
  SYSTEM_PORT: Joi.number().port().default(8082).invalid(Joi.ref('PORT')),
  LOG_LEVEL: Joi.string().valid('debug', 'info', 'warn', 'error').default('debug'),
  // Откуда отвечает бот (для /ping): local — по умолчанию, стенд/prod задают явно
  DEPLOY_ENV: Joi.string().valid('local', 'stg', 'prod').default('local'),

  // --- Bot (MAX) ---
  BOT_TOKEN: Joi.string().required(),
  BOT_API_URL: Joi.string().uri().allow('').optional(),
  // Режим получения апдейтов; webhook — приоритетный (прод), poll — для локальной разработки
  UPDATE_MODE: Joi.string().valid('poll', 'webhook').default('webhook'),
  WEBHOOK_PATH: Joi.string().pattern(/^\//).default('/bot/webhook'),
  // Секрет проверки входящих webhook-запросов (заголовок X-Max-Bot-Api-Secret);
  // обязателен в режиме webhook
  WEBHOOK_SECRET: Joi.alternatives().conditional('UPDATE_MODE', {
    is: 'webhook',
    then: Joi.string().min(1).required(),
    otherwise: Joi.string().allow('').default(''),
  }),
  // Публичный URL (домен [+ базовый путь]) webhook-эндпоинта; обязателен в режиме webhook
  WEBHOOK_URL: Joi.alternatives().conditional('UPDATE_MODE', {
    is: 'webhook',
    then: Joi.string().uri().required(),
    otherwise: Joi.string().allow('').default(''),
  }),
  // TTL состояний диалога бота в Redis
  BOT_STATE_TTL: ttl('1h'),

  // --- Database ---
  DATABASE_URL: Joi.string().required(),

  // --- Redis ---
  // Один URL (redis://host:6379/0), список адресов Sentinel-нод через запятую
  // (redis://host1:26379,redis://host2:26379) при заданном REDIS_MASTER_NAME
  // либо список seed-нод кластера (redis://host1:7000,redis://host2:7000)
  // при REDIS_CLUSTER=true
  REDIS_URL: Joi.string().required(),
  // true — подключение к Redis Cluster (REDIS_URL — список seed-нод).
  // Топология определяется по этой переменной, как режимы UniversalClient
  // в Go-сервисе; несовместима с REDIS_MASTER_NAME.
  REDIS_CLUSTER: Joi.boolean().falsy('false', '0').truthy('true', '1').default(false),
  // Чтение с реплик кластера: master (по умолчанию, как read_only=false
  // в Go-сервисе) или all
  REDIS_CLUSTER_SCALE_READS: Joi.string().valid('master', 'all').default('master'),
  // Имя мастера Redis Sentinel; задано → подключение через Sentinel (прод).
  // Взаимоисключающе с REDIS_CLUSTER: кластер не использует Sentinel.
  REDIS_MASTER_NAME: Joi.string()
    .allow('')
    .default('')
    .when('REDIS_CLUSTER', {
      is: true,
      then: Joi.string()
        .valid('')
        .messages({ 'any.only': 'REDIS_MASTER_NAME несовместим с REDIS_CLUSTER=true (Sentinel и Cluster)' }),
    }),
  // Авторизация (прод): BasicAuth к Redis / Sentinel / нодам кластера
  REDIS_USER: Joi.string().allow('').default(''),
  REDIS_PASS: Joi.string().allow('').default(''),
  // Префикс всех ключей приложения (изоляция сред в общем инстансе)
  REDIS_KEY_PREFIX: Joi.string().allow('').default(''),

  // --- Распределённые блокировки (RedisLockService) ---
  // TTL блокировки, мс: страховка от вечного лока при падении инстанса
  LOCK_TTL_MS: Joi.number().integer().min(100).default(10000),
  // Попыток взять блокировку и пауза между ними
  LOCK_RETRIES: Joi.number().integer().min(1).default(10),
  LOCK_DELAY_MS: Joi.number().integer().min(10).default(200),

  // --- JWT ---
  JWT_SECRET: Joi.string().min(8).required(),
  ACCESS_TOKEN_TTL: ttl('15m'),
  REFRESH_TOKEN_TTL: ttl('30d'),

  // --- Rate limit (/v1/*, token bucket в Redis) ---
  // true — полностью выключить лимитёр (например, для нагрузочных тестов)
  RATE_LIMIT_DISABLED: Joi.boolean().falsy('false', '0').truthy('true', '1').default(false),
  // Лимит (токенов/сек) с одного клиента на публичные auth-ручки
  // (login/refresh/logout — отдельный счётчик на каждую)
  RATE_LIMIT_AUTH_RPS: Joi.number().integer().min(1).default(30),
  // Лимит (токенов/сек) с одного клиента на остальные /v1/*
  RATE_LIMIT_API_RPS: Joi.number().integer().min(1).default(100),
  // Ёмкость бакета (мгновенный пик). По умолчанию = RPS.
  RATE_LIMIT_AUTH_BURST: Joi.number().integer().min(1).optional(),
  RATE_LIMIT_API_BURST: Joi.number().integer().min(1).optional(),

  // --- Mini app auth ---
  // Максимальный возраст auth_date в init_data (секунды).
  // Рекомендация MAX — 1 час; значения меньше минуты нереалистичны.
  INIT_DATA_MAX_AGE_SECONDS: Joi.number().integer().min(60).default(3600),

  // --- S3 (объектное хранилище; dev — RustFS из docker-compose) ---
  // Endpoint S3 API, который видит приложение (из docker-compose: http://s3:9000)
  S3_ENDPOINT: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .default('http://localhost:9000'),
  // Отдельный endpoint для подписи presigned URL, если клиент обращается
  // снаружи (приложение в docker/за прокси). Пусто → S3_ENDPOINT.
  S3_PUBLIC_ENDPOINT: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .allow('')
    .default(''),
  S3_REGION: Joi.string().default('us-east-1'),
  // Имя бакета: правила S3 (строчные, 3..63, без подчёркиваний)
  S3_BUCKET: Joi.string()
    .pattern(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
    .default('maxbot-files'),
  S3_ACCESS_KEY: Joi.string().min(1).required(),
  S3_SECRET_KEY: Joi.string().min(1).required(),
  // path-style адресация: обязательна для RustFS/MinIO и локальных S3,
  // иначе имя бакета уходит в hostname и DNS не резолвится
  S3_FORCE_PATH_STYLE: Joi.boolean().falsy('false', '0').truthy('true', '1').default(true),
  // TTL ссылки на скачивание, сек (S3 ограничивает 7 днями)
  S3_PRESIGN_TTL_SECONDS: Joi.number().integer().min(1).max(604800).default(300),
  // Лимит размера загружаемого файла, МБ
  S3_MAX_FILE_SIZE_MB: Joi.number().integer().min(1).max(100).default(10),
  // Разрешённые MIME-типы загрузки через запятую
  S3_ALLOWED_MIME_TYPES: Joi.string().default('image/jpeg,image/png,image/webp,application/pdf,text/plain'),
  // Таймаут одного запроса к S3, мс (зависший S3 не держит HTTP-запрос вечно)
  S3_REQUEST_TIMEOUT_MS: Joi.number().integer().min(100).default(5000),

  // --- gRPC ---
  // Адрес gRPC-сервера (host:port). Пусто → сервер не поднимается:
  // приложение работает как чистый HTTP API (аналог nil-конфига в Go-сервисе).
  GRPC_ADDR: Joi.string()
    .allow('')
    .default('')
    .pattern(/^[^:\s]+:\d{1,5}$/)
    .messages({ 'string.pattern.base': 'GRPC_ADDR должен быть в формате host:port (например, 0.0.0.0:9000)' }),
  // Сколько ждать завершения активных вызовов при остановке, мс
  // (tryShutdown → forceShutdown в @nestjs/microservices).
  GRPC_GRACE_PERIOD_MS: Joi.number().integer().min(0).default(5000),
  // Таймаут health-check внешнего клиента, мс
  GRPC_CLIENT_TIMEOUT_MS: Joi.number().integer().min(100).default(1000),
  // Внешние gRPC-сервисы: name=host:port через запятую
  // (orders=orders-api:9000,payments=payments-api:9000). Пусто — клиентов нет.
  GRPC_CLIENTS: Joi.string().allow('').default(''),

  // --- Kafka ---
  KAFKA_BROKERS: Joi.string().default('localhost:19092'),
  KAFKA_CLIENT_ID: Joi.string().default('max-bot-nestjs-template'),
  KAFKA_ANALYTIC_TOPIC: Joi.string().default('bot-events'),
  KAFKA_DISABLED: Joi.boolean().falsy('false', '0').truthy('true', '1').default(false),

  // --- Kafka consumer group (фоновые подписки; см. guidelines/kafka.md) ---
  // id группы консьюмера; пусто → <KAFKA_CLIENT_ID>-group
  KAFKA_GROUP_ID: Joi.string().allow('').default(''),
  // true — не подключать консьюмер (API и бот работают без брокера)
  KAFKA_CONSUMER_DISABLED: Joi.boolean().falsy('false', '0').truthy('true', '1').default(false),
  // С чего читать топик без сохранённого offset
  KAFKA_OFFSET_RESET: Joi.string().valid('earliest', 'latest').default('latest'),
  // Таймаут обработки одного сообщения; 0 — без таймаута
  KAFKA_HANDLER_TIMEOUT_MS: Joi.number().integer().min(0).default(0),
  // Ретраи хендлера: число попыток и экспоненциальная задержка между ними
  KAFKA_RETRY_MAX_ATTEMPTS: Joi.number().integer().min(1).default(3),
  KAFKA_RETRY_INITIAL_MS: Joi.number().integer().min(1).default(200),
  KAFKA_RETRY_MAX_MS: Joi.number().integer().min(1).default(5000),
  // Коммитить сообщение с ошибкой обработки (true — как в Go-сервисе:
  // «отравленное» сообщение не блокирует партицию)
  KAFKA_ACK_ON_ERROR: Joi.boolean().falsy('false', '0').truthy('true', '1').default(true),
  // Размер батча, при котором он считается полным (label is_full в метрике опроса)
  KAFKA_MAX_POLL_RECORDS: Joi.number().integer().min(1).default(100),

  // --- Graceful shutdown ---
  // Бюджет на всю последовательность остановки при SIGTERM (очередь, Kafka,
  // bgtasker, служебный контур, app.close(), сброс спанов). Должен быть меньше
  // terminationGracePeriodSeconds в k8s, иначе под получит SIGKILL.
  SHUTDOWN_TIMEOUT_MS: Joi.number().integer().min(100).default(10000),

  // --- Очередь на Redis Streams (порт pkg/queue из Go-сервиса) ---
  // Префикс имён стримов (поверх REDIS_KEY_PREFIX)
  QUEUE_PREFIX: Joi.string().allow('').default(''),
  // Consumer group по умолчанию
  QUEUE_GROUP: Joi.string().default('workers'),
  // Момент XACK: on_success | before_handle | after_handle
  QUEUE_ACK_MODE: Joi.string().valid('on_success', 'before_handle', 'after_handle').default('on_success'),
  // Параллельных хендлеров и размер пачки чтения (0 — равен concurrency)
  QUEUE_CONCURRENCY: Joi.number().integer().min(1).default(1),
  QUEUE_BATCH_SIZE: Joi.number().integer().min(0).default(0),
  // Ожидание новых сообщений в XREADGROUP BLOCK, мс
  QUEUE_BLOCK_TIMEOUT_MS: Joi.number().integer().min(1).default(1000),
  // Таймаут хендлера, мс; 0 — без таймаута
  QUEUE_HANDLER_TIMEOUT_MS: Joi.number().integer().min(0).default(0),
  // Скан pending-списка и «простой» сообщения до перехвата другим консьюмером, мс
  QUEUE_RECLAIM_INTERVAL_MS: Joi.number().integer().min(1).default(10000),
  QUEUE_RECLAIM_IDLE_MS: Joi.number().integer().min(3).default(60000),
  // ID создания группы: 0 — с начала стрима, $ — только новые сообщения
  QUEUE_START_ID: Joi.string().default('0'),

  // --- Пул фоновых задач (BgTaskerService, порт pkg/bgtasker) ---
  // drop — отбрасывать задачу при полном буфере, block — ждать места
  BG_TASKER_RUNNER_TYPE: Joi.string().valid('drop', 'block').default('drop'),
  // Сколько задач выполняется параллельно (на имя пула)
  BG_TASKER_WORKERS: Joi.number().integer().min(1).default(8),
  // Ёмкость очереди пула
  BG_TASKER_BUFFER_SIZE: Joi.number().integer().min(1).default(1024),
  // Таймаут одной фоновой задачи, мс
  BG_TASKER_WORKER_TIMEOUT_MS: Joi.number().integer().min(1).default(2000),

  // --- Metrics ---
  // true — не считать HTTP-метрики (например, на нагрузочных тестах)
  HTTP_METRICS_DISABLED: Joi.boolean().falsy('false', '0').truthy('true', '1').default(false),

  // --- Tracing (OpenTelemetry → OTLP/Tempo) ---
  // true — отправлять спаны в коллектор; false — трассировка выключена целиком
  OTEL_ENABLED: Joi.boolean().falsy('false', '0').truthy('true', '1').default(false),
  // OTLP/gRPC endpoint коллектора: локально http://localhost:4317,
  // из docker-compose приложения — http://tempo:4317
  OTEL_EXPORTER_OTLP_ENDPOINT: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .default('http://localhost:4317'),
  // Доля сэмплируемых трейсов, 0..1 (1 — сэмплировать всё)
  OTEL_TRACES_SAMPLER_ARG: Joi.number().min(0).max(1).default(0.1),
  // Имя сервиса в спанах (по умолчанию совпадает с именем шаблона)
  OTEL_SERVICE_NAME: Joi.string().default('max-bot-nestjs-template'),
  // true — debug-логи OTel SDK. Читается preload-ом (src/telemetry/register.ts
  // до создания Nest-контекста), поэтому в app.settings не выносится.
  OTEL_DEBUG: Joi.boolean().falsy('false', '0', '').truthy('true', '1').default(false),

  // --- Build info (заполняется build-args Docker; отдаётся на GET /info) ---
  // Значения не влияют на работоспособность, поэтому валидация мягкая.
  APP_VERSION: Joi.string().allow('').default('dev'),
  GIT_SHA: Joi.string().allow('').default('unknown'),
  GIT_BRANCH: Joi.string().allow('').default('unknown'),
  BUILD_TIME: Joi.string().allow('').default('unknown'),
})
