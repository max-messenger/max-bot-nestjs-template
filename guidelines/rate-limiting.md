# Rate limiting

## Схема

Лимитёр работает на `/v1/*` как Nest-middleware (`RateLimitModule`) и использует
token bucket в Redis — лимит общий для всех инстансов за балансировщиком.

```text
запрос /v1/* ──► normalizeApiPath ──► action (routes или 'api')
                        │
                        ▼
            RateLimiterService.consume(action, clientIp, rate, burst)
                        │
             Redis EVAL (token bucket)
                        │
        allowed? ──нет──► 429 + Retry-After
             │да
             ▼
            next()
```

## Правила

| Action | Пути | Переменные |
|---|---|---|
| `auth:login` | `POST /v1/auth/login` | `RATE_LIMIT_AUTH_RPS`, `RATE_LIMIT_AUTH_BURST` |
| `auth:refresh` | `POST /v1/auth/refresh` | то же |
| `auth:logout` | `POST /v1/auth/logout` | то же |
| `api` | остальные `/v1/*` | `RATE_LIMIT_API_RPS`, `RATE_LIMIT_API_BURST` |

- `burst` по умолчанию равен `rate`;
- `RATE_LIMIT_DISABLED=true` выключает лимитёр целиком;
- `/bot/webhook` не лимитируется приложением (при необходимости — на шлюзе);
- `/healthz`, `/metrics`, `/info` вынесены на системный порт (`SYSTEM_PORT`)
  и в лимитёр не попадают;
- CORS-preflight (`OPTIONS`) пропускается.

## Нормализация пути

`normalizeApiPath`:

- отбрасывает query и фрагмент;
- приводит к нижнему регистру и убирает хвостовые слэши;
- отрезает всё до сегмента `/v1`, поэтому префикс шлюза
  (`/gateway/api/back/v1/auth/login`) не обходит строгий лимит.

Если добавляете новый строгий бакет — добавьте путь в `rateLimit.routes`
(`src/config/app.settings.ts`) и правило в `rateLimit.rules`.

## Алгоритм

`token-bucket.script.ts` — один `EVAL`:

1. читает `tokens` и `last_refill`;
2. пополняет бакет пропорционально прошедшему времени (`rate` токенов/сек);
3. списывает 1 токен, если хватает;
4. выставляет TTL = время полного наполнения + 1с;
5. возвращает `[allowed, remaining, retryAfterSeconds]`.

Скрипт регистрируется через `defineCommand`, ioredis кэширует SHA и сам
перезагружает скрипт при `NOSCRIPT`.

## Fail-open

При недоступности Redis (`status !== 'ready'`, таймаут 200 мс, ошибка EVAL)
запрос пропускается, инкрементится `rate_limiter_fails_total`, в лог пишется
warning. Лимитёр не должен останавливать API из-за проблем Redis.

## Ответ

```json
{
  "error": {
    "code": "TooManyRequestsException",
    "message": "Rate limit exceeded. Retry after 2s",
    "path": "/v1/auth/login",
    "timestamp": "2026-01-01T00:00:00.000Z"
  }
}
```

Заголовок `Retry-After` содержит число секунд.

## Метрики

| Метрика | Тип | Смысл |
|---|---|---|
| `rate_limiter_actions_total` | counter | проверок по action |
| `rate_limiter_exceed_total` | counter | превышений лимита |
| `rate_limiter_fails_total` | counter | fail-open срабатываний |
| `rate_limiter_action_duration_seconds` | histogram | длительность проверки |

## Тесты

- `rate-limit.middleware.spec.ts` — нормализация пути и выбор action;
- `rate-limiter.service.spec.ts` — решения лимитера и fail-open;
- юнит-тесты не требуют Redis: мокается `RedisService`.
