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
- **Домен-пример** (todo-list): эндпоинты, команды бота, состояния диалога (FSM) в Redis, inline-клавиатуры.
<!-- example:end -->
- **REST API** (`/v1/*`): авторизация мини-приложения MAX по `init_data` → JWT-пара,
  refresh-токены с возможностью отзыва, лимиты на токены и корзины токенов в Redis.
- **Инфраструктура**: Prisma 7 + PostgreSQL, Redis (standalone / Sentinel), Kafka,
  health-check, метрики Prometheus, структурные логи pino.
- **Dev-стенд** в Docker Compose: Postgres, pgAdmin, Redis, Redis Insight, Redpanda
  (Kafka) + Console, Tempo, Prometheus, Grafana.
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

Опция `--strip-example` удаляет демонстрационный домен todo (модуль `src/todo`, обработчики бота, клавиатуры, FSM-состояния, e2e-сценарии) и оставляет каркас:

```bash
./create.sh %имя_сервиса% --strip-example
```

После генерации скрипт печатает дальнейшие шаги (`cp .env.example .env`, `npm ci`, `make generate`, `make dev_env_up`, `make migrate-up`, `make start-dev`).
<!-- template:end -->

## Структура проекта

```text
%имя_сервиса%
├── src
│   ├── main.ts                  # bootstrap: pino, CORS, ValidationPipe, webhook, listen
│   ├── app.module.ts            # корневой модуль + глобальный exception-фильтр
│   ├── config                   # Joi-валидация env, типизированный ConfigService
│   ├── logger                   # nestjs-pino (структурные логи + request-id)
│   ├── infra                    # prisma, redis, kafka (ленивые подключения)
│   ├── auth                     # init_data-валидация, JWT, guard, refresh-сторы
│   ├── bot                      # BotService, handlers/, метрики
│   ├── health                   # /healthz, /metrics
│   └── common                   # пагинация, rate limiting, ошибки, exception-фильтр
├── prisma
│   ├── schema.prisma            # схема БД
│   └── migrations               # SQL-миграции (применяются при старте приложения)
├── test                         # e2e-смоук (healthz, metrics, 401 на приватных эндпоинтах)
├── config
│   └── dockercompose            # конфиги Prometheus / Grafana / Tempo
├── docker-compose.yaml          # dev-инфраструктура
├── Dockerfile                   # production-образ (multi-stage)
├── Makefile                     # короткие команды для типовых задач
├── docs                         # описание HTTP API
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
make dev_env_up             # postgres, redis, redpanda, tempo, prometheus, grafana
make generate               # prisma generate
make migrate-up             # применить миграции
make start-dev              # http://localhost:8080
```

**Как проверить**:

`curl http://localhost:8080/healthz` → `{"status":"ok",...}`.

## Dev-инфраструктура

| Сервис | URL | Примечание |
|---|---|---|
| Grafana | http://localhost:3000 | анонимный Admin |
| Prometheus | http://localhost:9090 | сбор метрик с `host.docker.internal:8080/metrics` |
| Tempo | http://localhost:3200 | приём OTLP на `:4317` |
| Redpanda Console | http://localhost:19081 | Kafka UI |
| Redis Insight | http://localhost:5540 | подключение к `redis:6379` |
| pgAdmin | http://localhost:8091 | `admin@admin.com` / `admin` (только dev) |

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
│  /healthz (ping PG + Redis) · /metrics · pino-логи           │
└──────────────────────────┬───────────────────────────────────┘
                           │ scrape /metrics
              Prometheus (:9090) → Grafana (:3000)
```

- **2 входящих потока, 1 процесс:** обновления бота приходят из Bot API MAX (long polling или webhook), запросы REST API — от мини-приложения. Оба потока сходятся в доменных сервисах — бот и API видят одни и те же данные.
- **Авторизация мини-приложения:** клиент MAX подписывает `init_data`, приложение проверяет HMAC-подпись и выдаёт пару JWT (access `15m` + refresh `30d`). Далее клиент ходит с `Authorization: Bearer <access_token>`, по истечении — `POST /v1/auth/refresh`. Refresh-токен одноразовый и хранится в Redis.
- **Redis** хранит состояния диалога с ботом (TTL) и refresh-токены для отзыва.
- **Kafka** получает события аналитики в fire-and-forget режиме: если брокер недоступен, приложение продолжает работать (или `KAFKA_DISABLED=true`).
- **Наблюдаемость:** health-check Postgres/Redis на `/healthz`, метрики Prometheus на `/metrics`, структурные pino-логи. Tempo поднят в dev-стеке, экспорт трейсов из приложения пока не подключён.

## Модули приложения

Дерево `src/` и ответственность модулей:

| Модуль | Ответственность |
|---|---|
| `config` | Joi-схема env (`env.validation.ts`), типизированная секция `app` (`app.settings.ts`) |
| `logger` | `nestjs-pino`, уровень из `LOG_LEVEL`, request-id |
| `infra/prisma` | `PrismaService` (driver adapter `pg`), `applyMigrations()` при старте |
| `infra/redis` | ioredis: standalone или Sentinel, `REDIS_KEY_PREFIX` |
| `infra/kafka` | kafkajs-продюсер, ленивое подключение, отключение при ошибке |
| `auth` | проверка `init_data`, выдача/ротация JWT, глобальный `JwtAuthGuard` |
| `bot` | `BotService` (poll/webhook), обработчики, метрики |
| `health` | `/healthz` (Postgres + Redis), `/metrics` (Prometheus) |
| `common` | пагинация, token-bucket rate limiter, доменные ошибки, exception-фильтр |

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
| GET | `/healthz` | health-check (Postgres + Redis) |
| GET | `/metrics` | метрики Prometheus |
| POST | `/v1/auth/login` | обмен `init_data` → JWT-пара |
| POST | `/v1/auth/refresh` | обновление пары по refresh-токену |
| POST | `/v1/auth/logout` | выход (отзыв refresh) |
| GET | `/v1/auth/me` | текущий пользователь |

**Единый формат ошибок**:

`{ "error": { "code", "message", "path", "timestamp" } }`
(`src/common/filters/all-exceptions.filter.ts`, регистрируется через `APP_FILTER`).

Rate limiting: `/v1/*` защищены token bucket в Redis (`src/common/rate-limit/`): отдельные строгие бакеты у `login`/`refresh`/`logout`, общий бакет `api` у остальных методов. 

Ключ — `ratelimit:<action>:<ip>`, лимит общий для всех инстансов за балансировщиком. При превышении возвращается `429` в едином формате ошибок и заголовок `Retry-After`.

При недоступности Redis лимитёр работает fail-open.

`/healthz`, `/metrics` и webhook-эндпоинт бота не лимитируются.

Метрики лимитёра на `/metrics`:
- `rate_limiter_actions_total`,
- `rate_limiter_exceed_total`,
- `rate_limiter_fails_total`,
- `rate_limiter_action_duration_seconds`.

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
- **Redis**: `REDIS_MASTER_NAME` задан → подключение через Sentinel, иначе — обычный URL. `REDIS_KEY_PREFIX` применяется ко всем ключам приложения.
- **Kafka**: продюсер подключается лениво. При ошибке аналитика отключается до перезапуска и не влияет на обработку обновлений.

## Переменные окружения

| Переменная | Default | Описание |
|---|---|---|
| `NODE_ENV` | `development` | окружение |
| `DEPLOY_ENV` | `local` | источник ответа в `/ping`: `local` \| `stg` \| `prod` |
| `PORT` | `8080` | HTTP-порт (Prometheus в dev-стеке ждёт 8080) |
| `LOG_LEVEL` | `debug` | `debug\|info\|warn\|error` |
| `BOT_TOKEN` | — | токен бота MAX (**обязателен**) |
| `BOT_API_URL` | `https://platform-api2.max.ru` | base URL Bot API (переопределяется для тестового контура) |
| `UPDATE_MODE` | `webhook` | `webhook` (приоритетный) или `poll` (long polling — для локального запуска и тестирования); в `.env.example` — `poll` для локального запуска |
| `WEBHOOK_PATH` | `/bot/webhook` | путь приёма обновлений (дописывается к `WEBHOOK_URL`) |
| `WEBHOOK_SECRET` | — | секрет проверки webhook-запросов, заголовок `X-Max-Bot-Api-Secret` (**обязателен при использовании webhook**) |
| `WEBHOOK_URL` | — | публичный URL webhook-эндпоинта (**обязателен при использовании webhook**) |
| `BOT_STATE_TTL` | `1h` | TTL состояний диалога в Redis (`100ms/60s/15m/1h/30d`) |
| `DATABASE_URL` | — | Postgres (**обязателен**) |
| `REDIS_URL` | — | Redis (**обязателен**): один URL или список Sentinel-нод через запятую |
| `REDIS_MASTER_NAME` | — | имя мастера Redis Sentinel; задано → подключение через Sentinel |
| `REDIS_USER` / `REDIS_PASS` | — | авторизация Redis / Sentinel |
| `REDIS_KEY_PREFIX` | — | префикс всех ключей приложения |
| `JWT_SECRET` | — | подпись access-, refresh-токенов (**обязателен**, ≥ 8 символов) |
| `ACCESS_TOKEN_TTL` | `15m` | TTL access-токена |
| `REFRESH_TOKEN_TTL` | `30d` | TTL refresh-токена |
| `INIT_DATA_MAX_AGE_SECONDS` | `3600` | максимальный возраст `auth_date` в `init_data` (≥ 60) |
| `RATE_LIMIT_DISABLED` | `false` | `true` — выключить rate limiter на `/v1/*` |
| `RATE_LIMIT_AUTH_RPS` | `30` | лимит запросов/сек на `login`/`refresh`/`logout` |
| `RATE_LIMIT_API_RPS` | `100` | лимит запросов/сек на остальные `/v1/*` |
| `RATE_LIMIT_AUTH_BURST` / `RATE_LIMIT_API_BURST` | = RPS | ёмкость бакета (мгновенный пик) |
| `KAFKA_BROKERS` | `localhost:19092` | брокеры |
| `KAFKA_CLIENT_ID` | `max-bot-nestjs-template` | client id продюсера |
| `KAFKA_ANALYTIC_TOPIC` | `bot-events` | топик событий аналитики |
| `KAFKA_DISABLED` | `false` | `true` — работать без Kafka |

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

Пример можно удалить целиком: `src/todo`, обработчики бота, клавиатуры, FSM-стор, e2e-сценарии и соответствующие разделы документации. Останется каркас (auth, инфраструктура, наблюдаемость, `/healthz`, `/metrics`, `/v1/auth/*`).

**Ограничения**:
миграция `todos` и `prisma/schema.prisma` остаются — приложению нужен хотя бы один datasource; удалите модель `Todo` и создайте новую миграцию под свою схему.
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
| `make type-check` | проверка типов `src` и `test` |
| `make build` | сборка (`nest build`) |
| `make docker-build` | сборка production-образа |
| `make start` | запуск собранного приложения |
| `make start-dev` | запуск в watch-режиме |

### npm-скрипты

| Скрипт | Действие |
|---|---|
| `npm run build` / `npm start` / `npm run start:dev` | сборка / запуск / watch-режим |
| `npm run type-check` / `npm run type-check:test` | проверка типов `src` / `src + test` |
| `npm run lint` / `npm run lint:fix` | ESLint / ESLint с автофиксами |
| `npm test` / `npm run test:watch` / `npm run test:cov` | юнит-тесты / watch / coverage |
| `npm run test:e2e` | e2e-тесты |
| `npm run prisma:generate` / `prisma:migrate` / `prisma:deploy` / `prisma:studio` | Prisma CLI |

## Тесты и проверки

- **Юнит-тесты** (`*.spec.ts` рядом с кодом) не требуют инфраструктуры: внешние зависимости подменяются моками.
- **E2E** (`test/app.e2e-spec.ts`) поднимает приложение через `Test.createTestingModule` и требует запущенных Postgres и Redis (`make dev_env_up`, применённые миграции). `BotService` подменяется стабом, чтобы тест не ходил в Bot API.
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
| `e2e` | Postgres + Redis services, `prisma migrate deploy`, `npm run test:e2e` |
| `docker` | `docker build` (без публикации) |

## Docker

```bash
make docker-build                      # docker build -t max-bot-nestjs-template .
docker run --rm -p 8080:8080 --env-file .env max-bot-nestjs-template
```

- Сборка multi-stage: зависимости и Prisma-клиент готовятся в builder-стадии, в runtime попадают только `dist`, `prisma/`, `prisma.config.ts` и production-зависимости.
- `prisma migrate deploy` выполняется при старте (`src/infra/prisma/migrate.ts`); ошибка миграций = отказ старта.
- Процесс работает под пользователем `node` (не root).
- Базовый образ и npm-реестр можно переопределить: `docker build --build-arg NODE_IMAGE=node:24-alpine --build-arg NPM_REGISTRY=https://registry.npmjs.org .`

## Руководства

- [AGENTS.md](AGENTS.md) — соглашения по коду, тестам и проверкам (в том числе для AI-агентов); матрица обязательных проверок.
- [guidelines/README.md](guidelines/README.md) — гайдлайны разработки: архитектура, авторизация, PostgreSQL/Prisma, Redis, Kafka, миграции,
  тестирование, чек-лист.
- [docs/api.md](docs/api.md) — контракт HTTP API: авторизация, форматы запросов, коды ошибок, rate limiting.
- [.agents/skills](.agents/skills) — пошаговые скиллы для типовых задач (новый HTTP-эндпоинт, новый обработчик бота, ревью инвариантов).

## Лицензия

MIT — см. [LICENSE](LICENSE). Вопросы безопасности — [SECURITY.md](SECURITY.md).
