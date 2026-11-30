# Бот MAX + REST API — NestJS

<!-- template:start -->
- [Создание сервиса](#создание-сервиса)
<!-- template:end -->
- [Структура проекта](#структура-проекта)
- [Быстрый старт](#быстрый-старт)
- [Dev-инфраструктура](#dev-инфраструктура)
- [Как работает приложение](#как-работает-приложение)
- [Модули приложения](#модули-приложения)
    - [Конфигурация](#конфигурация)
    - [HTTP API](#http-api)
    - [Бот MAX](#бот-max)
    - [Инфраструктура](#инфраструктура)
- [Переменные окружения](#переменные-окружения)
- [Режимы получения обновлений](#режимы-получения-обновлений)
<!-- example:start -->
- [Пример приложения: todo-list](#пример-приложения-todo-list)
<!-- example:end -->
- [Команды](#команды)
    - [Make-таргеты](#make-таргеты)
    - [npm-скрипты](#npm-скрипты)
- [Тесты и проверки](#тесты-и-проверки)
- [Docker](#docker)
- [Руководства](#руководства)
- [Лицензия](#лицензия)

NestJS-сервис: REST API `/v1/*` и бот MAX в одном приложении.

Что внутри:

- **Бот MAX** на [`@maxhub/max-bot-api`](https://www.npmjs.com/package/@maxhub/max-bot-api):
  команды, inline-кнопки, аналитика в Kafka.
<!-- example:start -->
- **Домены-примеры**: todo-list (эндпоинты, команды бота, состояния диалога (FSM) в Redis, inline-клавиатуры) и файлы пользователя в S3 (`src/files`).
<!-- example:end -->
- **REST API** (`/v1/*`): авторизация мини-приложения MAX по `init_data` → JWT-пара,
  refresh-токены с возможностью отзыва, лимиты на токены и корзины токенов в Redis.
- **Инфраструктура**: Prisma 7 + PostgreSQL, Redis (standalone / Sentinel / Cluster), Kafka (продюсер и консьюмер), очередь на Redis Streams, объектное хранилище S3, gRPC-сервер и клиенты, health-check, метрики Prometheus, структурные логи pino, трейсы OpenTelemetry.
- **Dev-стенд** в Docker Compose: Postgres, pgAdmin, Redis, Redis Insight, Redpanda
  (Kafka) + Console, Tempo, Prometheus, Grafana, RustFS (S3).
- **Production-образ**: multi-stage `Dockerfile`, миграции применяются при старте,
  приложение работает под непривилегированным пользователем.

<!-- template:start -->

## Создание сервиса

**Требования**:

Нужны `rsync` и `perl`, для чистки `package.json` — `node`.

**Как создать**:

Чтобы создать сервис из шаблона, выполните команду:

```bash
./create.sh %имя_сервиса%
```

Каталог проекта создастся на одном уровне с каталогом шаблона. Имя нового каталога будет совпадать с именем сервиса.

**Что делает скрипт**:
- копирует проект (без `node_modules`, `dist`, `.git`, `coverage`, служебных файлов IDE);
- переименовывает приложение: имя в kebab-case становится именем каталога и пакета, компактный идентификатор (без дефисов) — префиксом контейнеров, Redis-ключей и Kafka client id;
- удаляет то, что нужно только репозиторию шаблона: `.github/CODEOWNERS`, `create.sh`, раздел «Создание сервиса» здесь и «Repository Scope» в `AGENTS.md`, поля `repository` / `homepage` / `bugs` в `package.json`;
- печатает подсказки, что делать дальше, — не выполняет git-команды.

Опция `--strip-example` удаляет демонстрационные домены — todo (`src/todo` с обработчиками бота, клавиатурами, FSM-состояниями и e2e-сценариями) и файлы (`src/files`, модель `File`, миграция `add_files`, интеграционные тесты) — и оставляет каркас:

```bash
./create.sh %имя_сервиса% --strip-example
```

После генерации скрипт печатает дальнейшие шаги (`cp .env.example .env`, `npm ci`, `make generate`, `make dev_env_up`, `make migrate-up`, `make start-dev`).
<!-- template:end -->

## Структура проекта

```text
%имя_сервиса%
├── src
│   ├── main.ts                  # bootstrap: pino, CORS, миграции, webhook, HTTP, gRPC, фоновые потребители
│   ├── app.module.ts            # корневой модуль + глобальный exception-фильтр
│   ├── openapi.ts               # сборка OpenAPI-документа (Swagger UI + docs/openapi.json)
│   ├── config                   # Joi-валидация env, типизированный ConfigService
│   ├── logger                   # nestjs-pino (структурные логи + request-id)
│   ├── telemetry                # preload OpenTelemetry: OTLP-экспорт, trace_id в логах
│   ├── infra                    # prisma, redis, kafka, queue, bgtasker, s3, grpc
│   ├── auth                     # init_data-валидация, JWT, guard, refresh-сторы
│   ├── bot                      # BotService, handlers/, метрики, пример Kafka-консьюмера
│   ├── system                   # служебный контур на SYSTEM_PORT: /healthz, /metrics, /info
│   ├── todo                     # домен-пример: задачи (REST + бот)
│   ├── files                    # домен-пример: файлы пользователя (S3)
│   ├── proto                    # gRPC-контракты (grpc/health/v1/health.proto)
│   ├── scripts                  # генерация артефакта OpenAPI (npm run docs)
│   ├── generated                # Prisma-клиент (создаётся make generate)
│   └── common                   # пагинация, rate limiting, HTTP-метрики, ошибки, фильтр
├── prisma
│   ├── schema.prisma            # схема БД
│   └── migrations               # SQL-миграции (применяются при старте приложения)
├── test                         # e2e-смоук и интеграционные тесты (healthz/metrics/info, 401, testkit бота)
├── config
│   └── dockercompose            # конфиги Prometheus / Grafana / Tempo
├── docker-compose.yaml          # dev-инфраструктура
├── Dockerfile                   # production-образ (multi-stage)
├── Makefile                     # короткие команды для типовых задач
├── docs                         # описание HTTP API и артефакт OpenAPI
├── guidelines                   # гайдлайны разработки
├── .agents                      # скиллы для AI-агентов (типовые задачи)
├── .github                      # CI и dependabot
├── AGENTS.md                    # соглашения для AI-агентов и контрибьюторов
├── LICENSE                      # лицензия MIT
├── SECURITY.md                  # политика безопасности
└── README.md                    # эта документация
```

## Быстрый старт

Приложение работает **на хосте** (Node.js ≥ 24), инфраструктура — в Docker.

```bash
cp .env.example .env        # заполните BOT_TOKEN и секреты
npm ci
make dev_env_up             # postgres, redis, redpanda, tempo, prometheus, grafana, rustfs (S3)
make generate               # prisma generate
make migrate-up             # применить миграции
make start-dev              # API http://localhost:8080, служебный контур :8082
```

**Как проверить**:

`curl http://localhost:8082/healthz` → `{"status":"ok",...}`, `curl http://localhost:8082/info` — версия и коммит сборки.

## Dev-инфраструктура

| Сервис | URL | Примечание |
|---|---|---|
| Grafana | http://localhost:3000 | анонимный Admin |
| Prometheus | http://localhost:9090 | сбор метрик с `host.docker.internal:8082/metrics` |
| Tempo | http://localhost:3200 | приём OTLP на `:4317` (нужен `OTEL_ENABLED=true`) |
| Redpanda Console | http://localhost:19081 | Kafka UI |
| Redis Insight | http://localhost:5540 | подключение к `redis:6379` |
| pgAdmin | http://localhost:8091 | `admin@admin.com` / `admin` (только dev) |
| S3 (RustFS) | http://localhost:9001 | web-консоль; S3 API — `http://localhost:9000`, бакет `maxbot-files` создаётся автоматически |

Все пароли в `docker-compose.yaml` локальные и не подходят для тестовых стендов и продакшена.

## Как работает приложение

```text
┌──────────────────────────────────────────────────────────────┐
│                  NestJS-приложение (:8080)                   │
│                                                              │
│  BotService ◄── обновления MAX Bot API (poll / webhook)      │
│    └─ обработчики: команды, inline-кнопки, диалоги           │
│         ├─ состояния диалога (TTL) ────────► Redis           │
│         └─ события аналитики ──────────────► Kafka           │
│                                                              │
│  HTTP API (Express):                                         │
│    /v1/auth/* — init_data мини-приложения → JWT-пара         │
│      └─ refresh-токены (TTL) ───────────────► Redis          │
│    /v1/* — бизнес-эндпоинты, только с Bearer-токеном         │
│         └─ доменные модули ──► Prisma ─────► Postgres        │
│                                                              │
│  очередь Redis Streams · фоновые задачи · S3 · gRPC          │
│  pino-логи · HTTP-метрики (RPS, латентность)                 │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│            Служебный контур (:8082, SYSTEM_PORT)             │
│  /healthz (PG + Redis + gRPC) · /metrics · /info             │
└──────────────────────────┬───────────────────────────────────┘
                           │ scrape /metrics
              Prometheus (:9090) → Grafana (:3000)
```

- **2 входящих потока, 1 процесс:** обновления бота приходят из Bot API MAX (long polling или webhook), запросы REST API — от мини-приложения. Оба потока сходятся в доменных сервисах — бот и API видят одни и те же данные.
- **Авторизация мини-приложения:** клиент MAX подписывает `init_data`, приложение проверяет HMAC-подпись и выдаёт пару JWT (access `15m` + refresh `30d`). Далее клиент ходит с `Authorization: Bearer <access_token>`, по истечении — `POST /v1/auth/refresh`. Refresh-токен одноразовый и хранится в Redis.
- **Redis** хранит состояния диалога с ботом (TTL) и refresh-токены для отзыва.
- **Kafka** получает события аналитики в fire-and-forget режиме: если брокер недоступен, приложение продолжает работать (или `KAFKA_DISABLED=true`). Обратное направление — `KafkaConsumerService`: подписки регистрируются модулями, чтение стартует после миграций, ошибка обработчика ретраится с экспоненциальной задержкой (см. [guidelines/kafka.md](guidelines/kafka.md)).
- **Очередь и фоновые задачи:** `QueueService` поверх Redis Streams (consumer group, ack-режимы, reclaim PEL) и `BgTaskerService` — пул воркеров с политикой `drop`/`block` для работы, которую нельзя терять в HTTP-запросе.
- **Наблюдаемость:** служебный контур вынесен на отдельный порт `SYSTEM_PORT` — `/healthz` (Postgres, Redis и внешние gRPC-сервисы), `/metrics`, `/info` — и наружу не публикуется; HTTP-метрики (RPS, латентность, коды) считаются по всем маршрутам API; логи — структурные pino. Трейсы — OpenTelemetry (`src/telemetry/`, preload `--require`): включаются `OTEL_ENABLED=true`, экспортируются по OTLP/gRPC в Tempo, в каждую запись лога добавляются `trace_id`/`span_id`.
- **gRPC:** HTTP остаётся основным транспортом; gRPC-сервер поднимается только при заданном `GRPC_ADDR` и отдаёт стандартный `grpc.health.v1.Health/Check` (k8s-проба). Клиенты внешних сервисов (`GRPC_CLIENTS`) создаются лениво по одному каналу на имя и проверяются в `/healthz`.

## Модули приложения

Дерево `src/` и ответственность модулей:

| Модуль | Ответственность |
|---|---|
| `config` | Joi-схема env (`env.validation.ts`), типизированная секция `app` (`app.settings.ts`) |
| `logger` | `nestjs-pino`, уровень из `LOG_LEVEL`, request-id |
| `infra/prisma` | `PrismaService` (driver adapter `pg`), `applyMigrations()` при старте |
| `infra/redis` | ioredis: standalone, Sentinel или Cluster, `REDIS_KEY_PREFIX`, `RedisLockService` |
| `infra/grpc` | gRPC-сервер (`grpc.health.v1`) и клиенты внешних сервисов (`GRPC_CLIENTS`) |
| `infra/kafka` | kafkajs: продюсер (ленивое подключение) и `KafkaConsumerService` |
| `infra/queue` | Redis Streams: `QueueService` (publish), consumer group, ack-режимы |
| `infra/bgtasker` | пул фоновых задач: воркеры, `drop`/`block`, таймауты |
| `infra/s3` | `S3Service`: объектное хранилище (RustFS/S3), ключи, presigned URL, метрики |
| `auth` | проверка `init_data`, выдача/ротация JWT, глобальный `JwtAuthGuard` |
| `bot` | `BotService` (poll/webhook), обработчики, метрики, пример Kafka-консьюмера |
| `system` | служебный контур на `SYSTEM_PORT`: `/healthz`, `/metrics`, `/info` |
| `common` | пагинация, token-bucket rate limiter, HTTP-метрики, доменные ошибки, exception-фильтр |

### Конфигурация

`AppConfigModule` читает переменные в порядке приоритета: `process.env` → `/etc/configs/config.env` (если смонтирован в контейнере) → `.env`. Валидация — Joi: приложение не стартует, если обязательные переменные не заданы или некорректны.

Типизированный доступ в коде:

```ts
const settings = this.config.get('app.bot', { infer: true })
```

Полный список переменных — в разделе [«Переменные окружения»](#переменные-окружения).

### HTTP API

Все приватные эндпоинты требуют `Authorization: Bearer <access_token>`.
Публичные помечены `@Public()`.

| Метод | Путь | Описание |
|---|---|---|
| POST | `/v1/auth/login` | обмен `init_data` → JWT-пара |
| POST | `/v1/auth/refresh` | обновление пары по refresh-токену |
| POST | `/v1/auth/logout` | выход (отзыв refresh) |
| GET | `/v1/auth/me` | текущий пользователь |

Служебные эндпоинты на `SYSTEM_PORT` (по умолчанию `8082`, наружу не публикуются):

| Метод | Путь | Описание |
|---|---|---|
| GET | `/healthz` | health-check (Postgres, Redis и внешние gRPC-сервисы); алиас — `GET /health` |
| GET | `/metrics` | метрики Prometheus |
| GET | `/info` | версия, коммит, ветка, время сборки, uptime |

Контракт OpenAPI: в dev-режиме интерактивная документация — Swagger UI на `http://localhost:8080/docs` (только при `NODE_ENV=development`). Офлайн-артефакт для кодогенерации и ревью — `make docs` → `docs/openapi.json`; он не должен расходиться с кодом, e2e-тест `test/openapi.e2e-spec.ts` проверяет структуру, покрытие маршрутов и анти-дрейф (изменили API — перегенерируйте артефакт).

**Единый формат ошибок**:

`{ "error": { "code", "message", "path", "timestamp" } }`
(`src/common/filters/all-exceptions.filter.ts`, регистрируется через `APP_FILTER`).

Rate limiting: `/v1/*` защищены token bucket в Redis (`src/common/rate-limit/`): отдельные строгие бакеты у `login`/`refresh`/`logout`, общий бакет `api` у остальных эндпоинтов.

Ключ — `ratelimit:<action>:<ip>`, лимит общий для всех инстансов за балансировщиком. При превышении возвращается `429` в едином формате ошибок и заголовок `Retry-After`.

При недоступности Redis лимитёр работает fail-open.

Webhook-эндпоинт бота не лимитируется; `/healthz`, `/metrics` и `/info` живут на отдельном порту и в лимитёр не попадают.

Метрики на `/metrics` (системный порт):
- `http_requests_total`,
- `http_request_duration_seconds`,
- `rate_limiter_actions_total`,
- `rate_limiter_exceed_total`,
- `rate_limiter_fails_total`,
- `rate_limiter_action_duration_seconds`,
- `bot_updates_total`,
- метрики очереди (`redis_queue_*`) и пула задач (`bg_tasker_*`),
- стандартные `process_*` и `nodejs_*`.

Полный список с метками — в `docs/api.md`.

### Бот MAX

`BotService` создаёт экземпляр `Bot`, регистрирует обработчики из `src/bot/handlers/index.ts` и подписывает middleware наблюдаемости: на каждое обновление записываются метрика Prometheus и событие в Kafka.

Каждый обработчик — провайдер NestJS, который реализует интерфейс `Handler`:

```ts
export interface Handler {
  register(bot: Bot): void
}
```

Новый обработчик достаточно добавить в `BOT_HANDLER_CLASSES`. Обратите внимание, порядок регистрации важен: обработчики, перехватывающие обычные сообщения, должны идти до командных.

<!-- example:start -->
Состояния диалога хранит `BotStateStore` в Redis с TTL (`BOT_STATE_TTL`), клавиатуры собирает `Keyboards`.
<!-- example:end -->

### Инфраструктура

- **Prisma 7**: клиент генерируется в `src/generated/prisma` и компилируется вместе с проектом, поэтому в runtime-образ копируется только `dist`. Миграции применяются в `main.ts` до `app.listen` (`applyMigrations`).
- **Redis**: `REDIS_MASTER_NAME` задан → подключение через Sentinel, `REDIS_CLUSTER=true` → Redis Cluster (`REDIS_URL` — seed-ноды, чтение с реплик по `REDIS_CLUSTER_SCALE_READS`), иначе — обычный URL. `REDIS_KEY_PREFIX` применяется ко всем ключам приложения, `RedisLockService` даёт распределённую блокировку (`LOCK_TTL_MS`, `LOCK_RETRIES`).
- **Kafka**: продюсер подключается лениво. При ошибке аналитика отключается до перезапуска и не влияет на обработку обновлений. `KafkaConsumerService` стартует после миграций и читает подписки, зарегистрированные модулями; ошибка обработчика ретраится с экспоненциальной задержкой (см. [guidelines/kafka.md](guidelines/kafka.md)).
- **gRPC**: сервер поднимается только при заданном `GRPC_ADDR` и отдаёт `grpc.health.v1.Health/Check`; клиенты внешних сервисов (`GRPC_CLIENTS`) создаются лениво по одному каналу на имя и проверяются в `/healthz`. Метрики — `grpc_client_handled_total`, `grpc_client_handling_seconds` (метки как у `grpc_prometheus` + `target`).
- **S3**: `S3Service` — единственный владелец `S3Client`; у каждого запроса свой таймаут, ошибки хранилища транслируются в `503`. Бакет создаётся вне приложения (в dev — контейнером `s3-init`), см. [guidelines/s3.md](guidelines/s3.md).

## Переменные окружения

| Переменная | Default | Описание |
|---|---|---|
| `NODE_ENV` | `development` | окружение |
| `DEPLOY_ENV` | `local` | источник ответа в `/ping`: `local` \| `stg` \| `prod` |
| `PORT` | `8080` | HTTP-порт публичного API |
| `SYSTEM_PORT` | `8082` | порт служебного контура (`/healthz`, `/metrics`, `/info`); Prometheus в dev-стеке скрейпит именно его, не должен совпадать с `PORT` |
| `LOG_LEVEL` | `debug` | `debug\|info\|warn\|error` |
| `BOT_TOKEN` | — | токен бота MAX (**обязателен**) |
| `BOT_API_URL` | `https://platform-api2.max.ru` | base URL Bot API (переопределяется для тестового контура) |
| `UPDATE_MODE` | `webhook` | `webhook` (приоритетный) или `poll` (long polling — для локального запуска и тестирования); в `.env.example` — `poll` для локального запуска |
| `WEBHOOK_PATH` | `/bot/webhook` | путь приёма обновлений (дописывается к `WEBHOOK_URL`) |
| `WEBHOOK_SECRET` | — | секрет проверки webhook-запросов, заголовок `X-Max-Bot-Api-Secret` (**обязателен при использовании webhook**) |
| `WEBHOOK_URL` | — | публичный URL webhook-эндпоинта (**обязателен при использовании webhook**) |
| `BOT_STATE_TTL` | `1h` | TTL состояний диалога в Redis (`100ms/60s/15m/1h/30d`) |
| `DATABASE_URL` | — | Postgres (**обязателен**) |
| `REDIS_URL` | — | Redis (**обязателен**): один URL, список Sentinel-нод или seed-нод кластера через запятую |
| `REDIS_CLUSTER` | `false` | `true` — подключение к Redis Cluster (`REDIS_URL` — seed-ноды); взаимоисключающе с `REDIS_MASTER_NAME` |
| `REDIS_CLUSTER_SCALE_READS` | `master` | чтение с реплик кластера: `master` \| `all` |
| `REDIS_MASTER_NAME` | — | имя мастера Redis Sentinel; задано → подключение через Sentinel |
| `REDIS_USER` / `REDIS_PASS` | — | авторизация Redis / Sentinel |
| `REDIS_KEY_PREFIX` | — | префикс всех ключей приложения |
| `LOCK_TTL_MS` | `10000` | TTL распределённой блокировки (`RedisLockService`) |
| `LOCK_RETRIES` / `LOCK_DELAY_MS` | `10` / `200` | попытки взять лок и пауза между ними |
| `JWT_SECRET` | — | подпись access-, refresh-токенов (**обязателен**, ≥ 8 символов) |
| `ACCESS_TOKEN_TTL` | `15m` | TTL access-токена (`100ms/60s/15m/1h/30d` или число мс) |
| `REFRESH_TOKEN_TTL` | `30d` | TTL refresh-токена (тот же формат) |
| `INIT_DATA_MAX_AGE_SECONDS` | `3600` | максимальный возраст `auth_date` в `init_data` (≥ 60) |
| `RATE_LIMIT_DISABLED` | `false` | `true` — выключить rate limiter на `/v1/*` |
| `RATE_LIMIT_AUTH_RPS` | `30` | лимит запросов/сек на `login`/`refresh`/`logout` |
| `RATE_LIMIT_API_RPS` | `100` | лимит запросов/сек на остальные `/v1/*` |
| `RATE_LIMIT_AUTH_BURST` / `RATE_LIMIT_API_BURST` | = RPS | ёмкость бакета (мгновенный пик) |
| `KAFKA_BROKERS` | `localhost:19092` | брокеры |
| `KAFKA_CLIENT_ID` | `max-bot-nestjs-template` | client id клиента и label `name` в метриках |
| `KAFKA_ANALYTIC_TOPIC` | `bot-events` | топик событий аналитики |
| `KAFKA_DISABLED` | `false` | `true` — работать без Kafka |
| `KAFKA_GROUP_ID` | `<CLIENT_ID>-group` | id consumer group (фоновые подписки) |
| `KAFKA_CONSUMER_DISABLED` | `false` | `true` — не запускать консьюмер |
| `KAFKA_OFFSET_RESET` | `latest` | `earliest`/`latest` для топика без offset |
| `KAFKA_HANDLER_TIMEOUT_MS` | `0` | таймаут обработки сообщения (`0` — без таймаута) |
| `KAFKA_RETRY_MAX_ATTEMPTS` | `3` | попыток обработки при ошибке |
| `KAFKA_RETRY_INITIAL_MS` / `KAFKA_RETRY_MAX_MS` | `200` / `5000` | задержка между попытками |
| `KAFKA_ACK_ON_ERROR` | `true` | коммитить сообщение с ошибкой обработки |
| `KAFKA_MAX_POLL_RECORDS` | `100` | полный батч для label `is_full` |
| `GRPC_ADDR` | — | адрес gRPC-сервера (`0.0.0.0:9000`); пусто → gRPC выключен, только HTTP |
| `GRPC_GRACE_PERIOD_MS` | `5000` | время на завершение активных gRPC-вызовов при остановке |
| `GRPC_CLIENT_TIMEOUT_MS` | `1000` | таймаут health-check внешнего gRPC-клиента |
| `GRPC_CLIENTS` | — | внешние gRPC-сервисы для `/healthz`: `name=host:port` через запятую |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | бюджет на всю последовательность остановки (шаг получает остаток, минимум 1000 мс) |
| `QUEUE_PREFIX` | — | префикс имён стримов очереди |
| `QUEUE_GROUP` | `workers` | consumer group очереди по умолчанию |
| `QUEUE_ACK_MODE` | `on_success` | момент XACK: `on_success` / `after_handle` / `before_handle` |
| `QUEUE_CONCURRENCY` / `QUEUE_BATCH_SIZE` | `1` / `=concurrency` | параллельных обработчиков / пачка чтения |
| `QUEUE_BLOCK_TIMEOUT_MS` | `1000` | ожидание в `XREADGROUP BLOCK` |
| `QUEUE_HANDLER_TIMEOUT_MS` | `0` | таймаут обработчика (`0` — без) |
| `QUEUE_RECLAIM_INTERVAL_MS` / `QUEUE_RECLAIM_IDLE_MS` | `10000` / `60000` | скан PEL / простой до перехвата |
| `QUEUE_START_ID` | `0` | ID создания группы (`$` — только новые) |
| `BG_TASKER_RUNNER_TYPE` | `drop` | `drop` — отбрасывать при полном буфере, `block` — ждать |
| `BG_TASKER_WORKERS` / `BG_TASKER_BUFFER_SIZE` | `8` / `1024` | воркеров на пул / ёмкость буфера |
| `BG_TASKER_WORKER_TIMEOUT_MS` | `2000` | таймаут одной фоновой задачи |
| `S3_ENDPOINT` | `http://localhost:9000` | S3 API, доступный приложению |
| `S3_PUBLIC_ENDPOINT` | = `S3_ENDPOINT` | хост для подписи ссылок, если отличается (приложение в docker, клиент снаружи) |
| `S3_REGION` | `us-east-1` | регион S3 (обязателен SDK) |
| `S3_BUCKET` | `maxbot-files` | бакет (создаётся вне приложения) |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | — | креденшелы S3 (**обязательны**) |
| `S3_FORCE_PATH_STYLE` | `true` | path-style адресация (`endpoint/bucket/key`) вместо виртуальных хостов |
| `S3_PRESIGN_TTL_SECONDS` | `300` | TTL presigned-ссылки (≤ 7 дней) |
| `S3_MAX_FILE_SIZE_MB` | `10` | лимит размера загружаемого файла |
| `S3_ALLOWED_MIME_TYPES` | `image/jpeg,image/png,image/webp,application/pdf,text/plain` | белый список MIME-типов |
| `S3_REQUEST_TIMEOUT_MS` | `5000` | таймаут одного запроса к S3 |
| `HTTP_METRICS_DISABLED` | `false` | `true` — не считать HTTP-метрики (нагрузочные тесты) |
| `APP_VERSION` | `dev` | версия сборки для `/info` (build-arg Docker) |
| `GIT_SHA` / `GIT_BRANCH` | `unknown` | коммит и ветка для `/info` (build-arg Docker) |
| `BUILD_TIME` | `unknown` | время сборки для `/info` (build-arg Docker) |
| `OTEL_ENABLED` | `false` | `true`/`1` — включить экспорт трейсов (OpenTelemetry) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://localhost:4317` | OTLP/gRPC endpoint коллектора (Tempo) |
| `OTEL_TRACES_SAMPLER_ARG` | `0.1` | доля сэмплируемых трейсов, 0..1 (внешний `traceparent` сохраняется) |
| `OTEL_SERVICE_NAME` | `max-bot-nestjs-template` | `service.name` в спанах |
| `OTEL_DEBUG` | `false` | `true` — диагностика OTel SDK в stdout (читается preload-ом `src/telemetry/register.ts`, не через `app.settings`) |

## Режимы получения обновлений

Приложение поддерживает 2 режима получения обновлений: `poll` и `webhook`.

- **`UPDATE_MODE=webhook`** (по умолчанию, приоритетный) — при старте приложение выполняет полный цикл подписки:
  1. `getMyInfo` — проверка, что токен активный и бот доступен;
  2. `getSubscriptions` + `unsubscribe` от **всех** существующих подписок (poll и webhook несовместимы, заодно удаляем подписки, оставшиеся от прошлых развёртываний);
  3. `subscribe` на `<WEBHOOK_URL><WEBHOOK_PATH>` с секретом `WEBHOOK_SECRET` — MAX подписывает каждый запрос заголовком `X-Max-Bot-Api-Secret`.

  Если цикл не удался (нет `WEBHOOK_URL`, сеть или ошибка Bot API) — приложение **не падает**, а автоматически откатывается на long polling.

- **`UPDATE_MODE=poll`** — принудительный long polling Bot API (SDK сам вызывает `getMyInfo` и чистит webhook-подписки). Подходит для локальной разработки без публичного домена.

### Webhook-эндпоинт

Обновления принимает `POST <WEBHOOK_PATH>` (по умолчанию `/bot/webhook`). Это не Nest-контроллер, а express-middleware, зарегистрированный в `main.ts` **до** body-parser: SDK-callback читает raw body из стрима (после парсера стрим уже пуст, поэтому контроллер здесь невозможен — так же устроены все фреймворки для ботов). Логика — `src/bot/webhook.middleware.ts`.

| Ответ | Когда |
|---|---|
| `200 OK` | секрет верен, обновление принято |
| `401` | секрет отсутствует или неверен (единый формат ошибок приложения) |
| `400` | тело — невалидный JSON |
| `503` | бот ещё не инициализирован (ранний запрос при старте) |

Путь сопоставляется по точному совпадению или суффиксу — работает за прокси, который не обрезает префикс (`/gateway/bot/webhook`). Все прочие запросы проходят мимо в роутер Nest.

<!-- example:start -->

## Пример приложения: todo-list

В проекте есть рабочий доменный пример: список задач, доступный и из бота, и из REST API. Он демонстрирует полный срез приложения — от контроллера и репозитория до обработчиков бота, FSM-состояний и inline-клавиатур.

**REST API** (`src/todo/`, все эндпоинты под JWT):

| Метод | Путь | Описание |
|---|---|---|
| POST | `/v1/todos/list` | список задач (пагинация, `page`) |
| POST | `/v1/todos/create` | создать задачу (`message`) |
| PUT | `/v1/todos/edit` | изменить текст (`id`, `message`) |
| POST | `/v1/todos/delete` | удалить (`id`) |
| POST | `/v1/todos/toggle` | переключить `done` (`id`, `done?`) |

**Команды бота** (`src/bot/handlers/`):

| Команда | Поведение |
|---|---|
| `/start` | приветствие и список команд |
| `/help` | справка |
| `/add <текст>` | создать задачу; `/add` без текста — ждём текст следующим сообщением (FSM) |
| `/list` | список задач с пагинацией и кнопками ✅ / ↩️ / 🗑 |
| `/ping` | проверка связи: источник (`DEPLOY_ENV`), hostname, режим обновлений |

Пример можно удалить целиком: `src/todo`, обработчики бота, клавиатуры, FSM-стор, e2e-сценарии и соответствующие разделы документации. Останется каркас (auth, инфраструктура, наблюдаемость, `/healthz`, `/metrics`, `/info`, `/v1/auth/*`).

**Ограничения**:
миграция `todos` и `prisma/schema.prisma` остаются — приложению нужен хотя бы один datasource; удалите модель `Todo` и создайте новую миграцию под свою схему.

### Пример на S3: файлы пользователя

`src/files/` — второй эталонный срез: метаданные файла в Postgres (модель `File`), содержимое — в объектном хранилище (`S3Service`). Все эндпоинты под JWT:

| Метод | Путь | Описание |
|---|---|---|
| POST | `/v1/files/upload` | загрузка (`multipart/form-data`, поле `file`) → метаданные файла |
| POST | `/v1/files/list` | страница списка файлов (`page`), новые первыми |
| GET | `/v1/files/:id` | скачивание потоком (`Content-Disposition: attachment`) |
| GET | `/v1/files/:id/url` | временная presigned-ссылка на скачивание |
| DELETE | `/v1/files/:id` | удаление (сначала объект в S3, затем строка в БД) |

Правила, которые стоит переносить в свои домены: ключ объекта строится как `files/<userId>/<uuid><ext>` (имя клиента в ключ не попадает), владелец — `user_id` из токена, MIME-тип и размер проверяются до загрузки в S3, а при сбое записи в БД загруженный объект удаляется (компенсация). Подробнее — [guidelines/s3.md](guidelines/s3.md).

Пример удаляется вместе с `src/files`, моделью `File` и миграцией `add_files` (это делает `./create.sh --strip-example`); `src/infra/s3` — инфраструктура шаблона и остаётся.
<!-- example:end -->

## Команды

### Make-таргеты

| Таргет | Действие |
|---|---|
| `make dev_env_up` | поднять dev-инфраструктуру |
| `make dev_env_down` | остановить инфраструктуру (контейнеры + volumes) |
| `make env-cleanup` | полная очистка: контейнеры, volumes, сети, dangling-образы |
| `make generate` | сгенерировать Prisma-клиент |
| `make migrate-new name=x` | создать миграцию |
| `make migrate-up` | применить миграции (`prisma migrate deploy`) |
| `make migrate-reset` | пересоздать БД с нуля |
| `make lint` | ESLint с автофиксами |
| `make test` / `make test-e2e` | юнит-тесты / e2e-тесты |
| `make test-integration` | интеграционные тесты репозиториев и сторов (нужны Postgres и Redis) |
| `make docs` | сгенерировать артефакт OpenAPI (`docs/openapi.json`) |
| `make smoke-tracing` | проверить доставку спанов в Tempo (`/healthz` → Tempo API) |
| `make type-check` | проверка типов `src` и `test` |
| `make build` | сборка (`nest build`) |
| `make docker-build` | сборка production-образа |
| `make start` | запуск собранного приложения (с preload OTel-инструментаций) |
| `make start-dev` | запуск в watch-режиме (с preload OTel-инструментаций) |

### npm-скрипты

| Скрипт | Действие |
|---|---|
| `npm run build` / `npm start` / `npm run start:dev` | сборка / запуск / watch-режим |
| `npm run type-check` / `npm run type-check:test` | проверка типов `src` / `src + test` |
| `npm run lint` / `npm run lint:fix` | ESLint / ESLint с автофиксами |
| `npm test` / `npm run test:watch` / `npm run test:cov` | юнит-тесты / watch / coverage |
| `npm run test:e2e` | e2e-тесты |
| `npm run test:integration` | интеграционные тесты репозиториев и сторов |
| `npm run docs` | сгенерировать `docs/openapi.json` |
| `npm run prisma:generate` / `prisma:migrate` / `prisma:deploy` / `prisma:studio` | Prisma CLI |

## Тесты и проверки

- **Юнит-тесты** (`*.spec.ts` рядом с кодом) не требуют инфраструктуры: внешние зависимости подменяются моками. Обработчики бота проверяются через testkit `test/testkit/bot` (`FakeBot` на настоящем `Composer` SDK + `ClientSpy`).
- **Интеграционные** (`test/integration/*.integration-spec.ts`, `make test-integration`) работают с реальными Postgres и Redis из dev-инфраструктуры: таблицы чистятся TRUNCATE, Redis-сторы используют db 1.
- **E2E** (`test/app.e2e-spec.ts`) поднимает приложение через `Test.createTestingModule` и требует запущенных Postgres и Redis (`make dev_env_up`, применённые миграции). `BotService` подменяется стабом, чтобы тест не ходил в Bot API.
- **Контракт OpenAPI** (`test/openapi.e2e-spec.ts`) проверяет структуру документа, покрытие маршрутов и отсутствие дрейфа относительно `docs/openapi.json`.
<!-- example:start -->
- **E2E примера S3** (`test/files.e2e-spec.ts`) пишет в реальный RustFS: нужны запущенный S3 (`make dev_env_up`) и созданный бакет `S3_BUCKET`.
<!-- example:end -->
- Перед коммитом:

```bash
make lint && make type-check && make test
```

CI (`.github/workflows/ci.yml`) повторяет эти шаги и дополнительно собирает
production-образ:

| Job | Что делает |
|---|---|
| `lint-typecheck` | `npm run lint`, `type-check`, `type-check:test` |
| `unit` | `npm test` |
| `e2e` | Postgres + Redis services, `prisma migrate deploy`, `npm run test:integration`, `npm run test:e2e` |
| `docker` | `docker build` (без публикации) |

## Docker

```bash
make docker-build                      # docker build -t max-bot-nestjs-template . (build-args: версия/коммит)
docker run --rm -p 8080:8080 -p 8082:8082 -e NODE_ENV=production \
  --env-file .env max-bot-nestjs-template
```

- Сборка multi-stage: зависимости и Prisma-клиент готовятся в builder-стадии, в runtime попадают только `dist`, `prisma/`, `prisma.config.ts` и production-зависимости.
- `make docker-build` передаёт build-args `APP_VERSION` (из `package.json`), `GIT_SHA`, `GIT_BRANCH`, `BUILD_TIME` — их отдаёт `/info`.
- Публиковать нужно оба порта: `8080` (API) и `8082` (`SYSTEM_PORT`). `HEALTHCHECK` образа опрашивает `http://127.0.0.1:8082/healthz` (`start-period=40s`), поэтому `docker ps` показывает `healthy`/`unhealthy`.
- `CMD` запускает приложение с preload OTel-инструментаций: `node --require ./dist/telemetry/register.js dist/main.js`. Образ задаёт дефолты `OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_TRACES_SAMPLER_ARG`; трассировка включается переменной `OTEL_ENABLED=true`. Дефолтный endpoint указывает на `localhost` — в контейнере переопределите его на адрес коллектора (например, `http://tempo:4317`).
- `--env-file .env` перекрывает `NODE_ENV=production` из образа: локальный `.env` содержит `development`, а `pino-pretty` — devDependency, которой в образе нет. Поэтому при запуске образа добавляйте `-e NODE_ENV=production`, иначе контейнер упадёт на старте с `unable to determine transport target for "pino-pretty"`.
- `prisma migrate deploy` выполняется при старте (`src/infra/prisma/migrate.ts`); ошибка миграций = отказ старта.
- Процесс работает под пользователем `node` (не root).
- Базовый образ и npm-реестр можно переопределить: `docker build --build-arg NODE_IMAGE=node:24-alpine --build-arg NPM_REGISTRY=https://registry.npmjs.org .`

## Руководства

- [AGENTS.md](AGENTS.md) — соглашения по коду, тестам и проверкам (в том числе для AI-агентов); матрица обязательных проверок.
- [guidelines/README.md](guidelines/README.md) — гайдлайны разработки: архитектура, авторизация, PostgreSQL/Prisma, Redis, Kafka,
  gRPC, S3, очередь и фоновые задачи, миграции, тестирование, чек-лист.
- [docs/api.md](docs/api.md) — контракт HTTP API: авторизация, форматы запросов, коды ошибок, rate limiting, служебные эндпоинты.
- [.agents/skills](.agents/skills) — пошаговые скиллы для типовых задач (новый HTTP-эндпоинт, новый обработчик бота, ревью инвариантов).

## Лицензия

MIT — см. [LICENSE](LICENSE). Вопросы безопасности — [SECURITY.md](SECURITY.md).
