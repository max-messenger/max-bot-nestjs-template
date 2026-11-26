# Наблюдаемость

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

Эндпоинт `GET /metrics` (`src/health/metrics.controller.ts`) отдаёт глобальный
реестр `@prometheus-io/client`:

- стандартные `process_*` и `nodejs_*` (`collectDefaultMetrics`);
- `bot_updates_total{update_type}` — апдейты бота;
- `rate_limiter_actions_total`, `rate_limiter_exceed_total`,
  `rate_limiter_fails_total`, `rate_limiter_action_duration_seconds`.

Новая метрика:

1. создайте `Counter`/`Histogram` с `registers: [register]` в отдельном
   провайдере (пример — `BotMetrics`);
2. инжектите провайдер туда, где происходит событие;
3. опишите метрику в [docs/api.md](../docs/api.md) или в этом файле.

Не создавайте метрику с динамическим именем: имя и набор label'ов фиксированы,
значения label'ов — ограниченный набор (не userId, не requestId).

## Health-check

`GET /healthz` (`src/health/health.controller.ts`):

- `database` — `PrismaHealthIndicator.pingCheck`;
- `redis` — `PING` через `RedisService`;
- ответ 200 со `status: "ok"` либо 503 с деталями по упавшему компоненту.

Kafka в health-check не участвует: её недоступность не мешает обслуживать
запросы (аналитика отключается).

`/healthz` и `/metrics` помечены `@Public()` и не лимитируются.

## Dev-стек

| Компонент | Роль |
|---|---|
| Prometheus (:9090) | скрейп `host.docker.internal:8080/metrics` каждую секунду |
| Grafana (:3000) | дашборды, анонимный Admin |
| Tempo (:3200, OTLP :4317) | приём трейсов; экспорт из приложения пока не подключён |
| Redpanda Console (:19081) | просмотр событий Kafka |

Prometheus получает `host.docker.internal` через `extra_hosts`
(`host-gateway`), поэтому работает и на Linux.

Экспорт трейсов: чтобы подключить OTLP, добавьте OpenTelemetry SDK, настройте
`OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317` и обновите раздел README.

## Алерты (рекомендации)

- `rate_limiter_fails_total` растёт → проблемы с Redis (лимитёр в fail-open);
- `rate_limiter_exceed_total` резко растёт → атака или слишком строгий лимит;
- `/healthz` != 200 → недоступны Postgres/Redis;
- рост `bot_updates_total` без роста активности → цикл апдейтов/ретраи SDK.
