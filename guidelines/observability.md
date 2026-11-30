# Наблюдаемость

## Два порта

Приложение поднимает два HTTP-сервера в одном процессе:

| Порт | Переменная | Что отдаёт |
|---|---|---|
| 8080 (по умолчанию) | `PORT` | публичный API: `/v1/*`, `/bot/webhook` |
| 8082 (по умолчанию) | `SYSTEM_PORT` | служебный контур: `/healthz`, `/metrics`, `/info` |

Системный контур — отдельный Nest-контекст (`src/system/system.server.ts`),
который создаётся после основного. Он не импортируется в `AppModule`, не создаёт
соединений с Postgres/Redis/Kafka, не поднимает Bot и не применяет миграции:
ему передаются только функции-пробы (`SystemHealthChecks`) и метаданные сборки.
Поэтому служебные эндпоинты нельзя случайно опубликовать вместе с API — их
открывает отдельный порт (в проде — ClusterIP/внутренний listener).

Оба сервера закрываются по `SIGTERM`/`SIGINT` через общий `ShutdownManager`
(`src/common/shutdown/shutdown.manager.ts`): шаги выполняются последовательно,
`SHUTDOWN_TIMEOUT_MS` — общий бюджет на всю остановку (как один таймаут fx в
Go-сервисе), поэтому каждый шаг получает остаток бюджета, но не меньше 1000 мс;
ошибка шага не блокирует остальные.
`app.enableShutdownHooks()` намеренно не используется — он закрывает контекст
параллельно с обработчиком сигнала, и Redis/Postgres могли бы исчезнуть под
работающими хендлерами очереди.

## Логи

`nestjs-pino` (`src/logger/logger.module.ts`):

- уровень — `LOG_LEVEL` (`debug|info|warn|error`);
- `development` → `pino-pretty` (одна строка на запись), `production` → JSON;
- каждому HTTP-запросу присваивается `X-Request-Id` (входящий заголовок
  переиспользуется, иначе генерируется UUID) и возвращается в ответе;
- `authorization` и `cookie` вырезаются из логов (`redact`);
- авто-логи запросов игнорируют `/metrics` и `/healthz`.

Правила:

- используйте структурный логгер (`Logger` из `@nestjs/common` или `nestjs-pino`),
  а не `console`;
- не логируйте токены, `init_data`, секреты, тела приватных запросов;
- сообщение — короткое и стабильное (по нему ищут), детали — в контексте;
- в обработчиках ошибок логируйте стек (`error.stack`), клиенту его не отдавайте.

## Метрики

`GET /metrics` (`src/system/metrics.controller.ts`) на системном порту отдаёт
глобальный реестр `@prometheus-io/client`:

- стандартные `process_*` и `nodejs_*` (`collectDefaultMetrics`);
- `http_requests_total{method,pattern,status}` и
  `http_request_duration_seconds{method,pattern}` — все HTTP-запросы публичного API
  (`src/common/metrics/http-metrics.middleware.ts`); `pattern` — шаблон маршрута
  (`/v1/orders/:id`), ненайденные пути помечаются `unmatched`. Имена совпадают
  с Go-сервисом (`pkg/http/middlewares/metrics.go`), поэтому его дашборды
  Grafana (`by (pattern)`) применимы без правок;
- `bot_updates_total{update_type}` — апдейты бота (метрики нет в Go-сервисе);
- `rate_limiter_actions_total`, `rate_limiter_exceed_total`,
  `rate_limiter_fails_total`, `rate_limiter_action_duration_seconds` — имена без
  префикса `shared_` (в Go-сервисе `shared_rate_limiter_*`), дашборды берут
  метрики по суффиксу;
- `kafka_pool_producer_send_count_total{name,topic,error}`,
  `kafka_consumer_group_poll_total{name,group,topic,partition,is_full}`,
  `kafka_consumer_group_duration_seconds{name,group,topic,error}` — Kafka
  (см. [kafka.md](kafka.md)); `error` — `"true"`/`"false"`, как в Go-сервисе;
- `redis_queue_published_total`, `redis_queue_processed_total`,
  `redis_queue_errors_total`, `redis_queue_reclaimed_total`,
  `redis_queue_handler_duration_seconds`, `redis_queue_message_lag_seconds` —
  очередь на Redis Streams (см. [queue.md](queue.md));
- `bg_tasker_queue_size{name}`, `bg_tasker_task_duration_seconds{action}` —
  пул фоновых задач (см. [bgtasker.md](bgtasker.md));
- `s3_requests_total{action,error}`, `s3_request_duration_seconds{action}` —
  запросы к объектному хранилищу (см. [s3.md](s3.md)), `action` ∈
  `upload|download|delete`, `error` — `"true"`/`"false"`;
- `grpc_client_handled_total{target,grpc_type,grpc_service,grpc_method,grpc_code}`,
  `grpc_client_handling_seconds{target,grpc_type,grpc_service,grpc_method}` —
  вызовы внешних gRPC-сервисов (`src/infra/grpc/grpc.metrics.ts`); набор меток
  повторяет `grpc_prometheus` из Go-сервиса плюс `target` — имя клиента из
  `GRPC_CLIENTS`, иначе два сервиса с одинаковыми методами не различить.

Новая метрика:

1. создайте `Counter`/`Histogram` с `registers: [register]` в отдельном
   провайдере (пример — `HttpMetrics`);
2. инжектите провайдер туда, где происходит событие;
3. опишите метрику в [docs/api.md](../docs/api.md) или в этом файле.

Не создавайте метрику с динамическим именем: имя и набор label'ов фиксированы,
значения label'ов — ограниченный набор (не userId, не requestId, не URL с id).
Сбор HTTP-метрик отключается флагом `HTTP_METRICS_DISABLED=true`
(нагрузочные тесты).

## Трассировка (OpenTelemetry)

Экспорт трейсов — `src/telemetry/`, по образцу `pkg/telemetry` в Go-сервисе.

`register.ts` — preload-модуль, он загружается **до** приложения:

```bash
node --require ./dist/telemetry/register.js dist/main.js
```

Такой запуск зашит в `npm start` / `start:prod` / `start:dev`
(`scripts/node-otel.sh`), в `Makefile` и в `CMD` Dockerfile. Почему не импорт в
`main.ts`: инструментации подменяют модули (`http`, `pg`, `ioredis`, `kafkajs`,
`pino`) в момент их загрузки — если SDK поднять после `@nestjs/core`, часть
библиотек уже загружена и спанов по ним не будет.

Конфиг читается из `process.env` напрямую (`telemetry.config.ts`):
ConfigModule на момент preload ещё не создан. Те же значения отдаёт
`app.telemetry`, чтобы `app.settings.ts` и `/info` не расходились с рантаймом.

| Переменная | По умолчанию | Смысл |
|---|---|---|
| `OTEL_ENABLED` | выключено | `true`/`1` включает SDK; иначе preload — no-op |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://localhost:4317` | OTLP/gRPC endpoint коллектора (Tempo) |
| `OTEL_TRACES_SAMPLER_ARG` | `0.1` | доля сэмплируемых трейсов, клампится в 0..1 |
| `OTEL_SERVICE_NAME` | имя сервиса | `service.name` в ресурсе спанов |
| `OTEL_DEBUG` | выключено | `true` → диагностика SDK в stdout |

Сэмплер — `ParentBasedSampler(TraceIdRatioBasedSampler)`: трейс, пришедший
снаружи (`traceparent`), сохраняется целиком независимо от доли, собственные
трейсы сэмплируются с `OTEL_TRACES_SAMPLER_ARG`. Версия сервиса в спанах —
`APP_VERSION` (build-args Docker), локально `dev`; окружение —
`deployment.environment.name` из `NODE_ENV`.

Инструментируется:

- входящие/исходящие HTTP-запросы (`http`), включая `/healthz` — по нему
  проверяется сквозная доставка спанов; `/metrics` игнорируется
  (`ignoreIncomingRequestHook`), иначе скрейп Prometheus раз в секунду даёт шум;
- Postgres (`pg`), Redis (`ioredis`), Kafka (`kafkajs`);
- `pino` — в каждую запись добавляются `trace_id`/`span_id`/`trace_flags`,
  поэтому лог и трейс связываются без отдельной колонки.

Ограничение: `@nestjs/core` 12 поставляется как ESM-only, а `require-in-the-middle`
патчит только CommonJS — спаны `nestjs-core`/`express` не создаются. Каркас
трейса при этом полный: серверный HTTP-спан + спаны БД/Redis/Kafka, чего хватает
для поиска медленных запросов.

Флаг `OTEL_ENABLED` не влияет на работоспособность: если коллектор недоступен,
спаны теряются в экспортёре, приложение продолжает работать. Остановка — в
`main.ts`: сначала закрываются оба сервера (с таймаутом), затем
`shutdownTelemetry()` сбрасывает буфер `BatchSpanProcessor`.

Проверка сквозной доставки — `make smoke-tracing` (нужна инфраструктура):

```bash
make smoke-tracing   # healthz → Tempo API, печатает найденные трейсы
```

Таргет ждёт `OTEL_FLUSH_WAIT` секунд (по умолчанию 20): `BatchSpanProcessor`
отправляет спаны раз в 5 с, ещё ~10-15 с Tempo доводит их до поискового
индекса — сразу после запроса `/api/search` обычно пуст.

Вручную: `curl localhost:8082/healthz`, затем
`curl 'localhost:3200/api/search?q={resource.service.name="<имя сервиса>"}'` —
в ответе должен появиться трейс с корневым спаном `GET` и `url.path=/healthz`.

## Health-check

`GET /healthz` (`src/system/health.controller.ts`) на системном порту:

- `database` — `SELECT 1` через `PrismaService`;
- `redis` — `PING` через `RedisService`;
- `grpc` — `grpc.health.v1.Health/Check` всех клиентов из `GRPC_CLIENTS`
  (`GrpcClientsService.pingAll`, таймаут `GRPC_CLIENT_TIMEOUT_MS`); проба
  отсутствует, если внешних клиентов нет;
- ответ 200 со `status: "ok"` либо 503 с деталями по упавшему компоненту.

Пробы выполняются по запросу и замыкают инстансы основного контекста — системный
контур не владеет соединениями и не может их закрыть.

Kafka в health-check не участвует: её недоступность не мешает обслуживать
запросы (аналитика отключается).

Сам gRPC-сервер отдаёт стандартный `grpc.health.v1.Health/Check` со статусом
`SERVING` (для k8s-пробы `grpc_health_probe`): «жив» процесс, а не зависимости —
их состояние отдаёт `/healthz`.

Docker использует эту же пробу: в `Dockerfile` объявлен
`HEALTHCHECK ... wget -q -O /dev/null http://127.0.0.1:8082/healthz` с
`start-period=40s` (миграции + подключение бота при старте). `docker ps`
показывает состояние `healthy`/`unhealthy`, оркестратору этого достаточно для
readiness-проверки контейнера.

## Info

`GET /info` (`src/system/info.controller.ts`) отдаёт, что именно запущено:

```json
{
  "version": "1.0.0",
  "gitSha": "a82a699",
  "branch": "main",
  "buildTime": "2026-01-01T00:00:00Z",
  "nodeVersion": "v24.22.3",
  "uptimeSeconds": 42
}
```

Значения приходят из build-args Docker (`APP_VERSION`, `GIT_SHA`,
`GIT_BRANCH`, `BUILD_TIME`); локально — `dev`/`unknown`. `make docker-build`
подставляет версию из `package.json`, текущий коммит и время сборки.

## Dev-стек

| Компонент | Роль |
|---|---|
| Prometheus (:9090) | скрейп `host.docker.internal:8082/metrics` каждую секунду |
| Grafana (:3000) | дашборды, анонимный Admin |
| Tempo (:3200, OTLP :4317) | приём трейсов; приложение шлёт их при `OTEL_ENABLED=true` |
| Redpanda Console (:19081) | просмотр событий Kafka |

Prometheus получает `host.docker.internal` через `extra_hosts`
(`host-gateway`), поэтому работает и на Linux.

## Алерты (рекомендации)

- `rate_limiter_fails_total` растёт → проблемы с Redis (лимитёр в fail-open);
- `rate_limiter_exceed_total` резко растёт → атака или слишком строгий лимит;
- `/healthz` != 200 → недоступны Postgres/Redis;
- `http_requests_total{status=~"5.."}` растёт → ошибки приложения;
- рост `bot_updates_total` без роста активности → цикл апдейтов/ретраи SDK.
