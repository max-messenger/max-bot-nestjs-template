# HTTP API

Базовый URL: `http://localhost:8080` (порт задаётся `PORT`).

## Аутентификация

Приватные ручки требуют заголовок `Authorization: Bearer <access_token>`.
Access-токен получается в `POST /v1/auth/login` обменом подписанного
`init_data` мини-приложения MAX.

```http
POST /v1/auth/login
Content-Type: application/json

{ "init_data": "<query string из MAX Bridge>" }
```

```json
{
  "data": {
    "access_token": "<access_token>",
    "refresh_token": "<refresh_token>",
    "token_type": "Bearer"
  },
  "user": {
    "userId": 12345,
    "chatId": 12345,
    "username": "Иван",
    "firstName": "Иван",
    "lastName": "Иванов"
  }
}
```

| Ручка | Назначение | Доступ |
|---|---|---|
| `GET /healthz` | health-check (Postgres + Redis) | публичная |
| `GET /metrics` | метрики Prometheus | публичная |
| `POST /v1/auth/login` | обмен `init_data` на JWT-пару | публичная |
| `POST /v1/auth/refresh` | ротация пары по refresh-токену | публичная |
| `POST /v1/auth/logout` | ревокация refresh-токена, `204` | публичная |
| `GET /v1/auth/me` | текущий пользователь из access-токена | JWT |

`POST /v1/auth/refresh` и `POST /v1/auth/logout` ожидают refresh-токен в
заголовке `Authorization: Bearer <refresh_token>`.

### `POST /v1/auth/refresh`

Возвращает новую пару; переданный refresh-токен инвалидируется (ротация).

```json
{
  "data": {
    "access_token": "<access_token>",
    "refresh_token": "<refresh_token>",
    "token_type": "Bearer"
  }
}
```

### `GET /v1/auth/me`

Требует access-токен в `Authorization: Bearer <access_token>`.

```json
{
  "data": {
    "userId": 12345,
    "chatId": 12345,
    "username": "Иван",
    "firstName": "Иван",
    "lastName": "Иванов"
  }
}
```

## Формат ошибок

```json
{
  "error": {
    "code": "UnauthorizedException",
    "message": "Missing bearer token",
    "path": "/v1/auth/me",
    "timestamp": "2026-01-01T00:00:00.000Z"
  }
}
```

| HTTP | Когда |
|---|---|
| `400` | ошибка валидации DTO / неверный `init_data` (`InvalidInputError`) |
| `401` | нет/невалиден токен, refresh отозван |
| `404` | сущность не найдена (`NotFoundError`) |
| `429` | превышен rate limit (заголовок `Retry-After`) |
| `500` | необработанная ошибка (детали только в логах) |

## Rate limiting

`/v1/*` защищены token bucket в Redis:

| Группа | Переменные | По умолчанию |
|---|---|---|
| `login` / `refresh` / `logout` | `RATE_LIMIT_AUTH_RPS`, `RATE_LIMIT_AUTH_BURST` | 30 rps |
| остальные `/v1/*` | `RATE_LIMIT_API_RPS`, `RATE_LIMIT_API_BURST` | 100 rps |

Ключ — `ratelimit:<action>:<ip>`, общий для всех инстансов. При недоступности
Redis лимитёр работает fail-open.

## Метрики

`GET /metrics` (Prometheus text format):

| Метрика | Тип | Описание |
|---|---|---|
| `bot_updates_total{update_type}` | counter | апдейты бота |
| `rate_limiter_actions_total{action}` | counter | проверки лимитёра |
| `rate_limiter_exceed_total{action}` | counter | превышения лимита |
| `rate_limiter_fails_total{action}` | counter | fail-open срабатывания |
| `rate_limiter_action_duration_seconds` | histogram | длительность проверки |
| `process_*`, `nodejs_*` | — | стандартные метрики Node.js |

<!-- example:start -->
## Пример: todo-лист

Все ручки приватные, работают с задачами текущего пользователя.
Тело — JSON, `Content-Type: application/json`.

### `POST /v1/todos/list`

```json
{ "page": 1 }
```

```json
{
  "items": [
    { "id": 1, "user_id": 12345, "message": "Купить молоко", "done": false, "created_at": "2026-01-01T00:00:00.000Z" }
  ],
  "page": 1,
  "page_count": 1,
  "total": 1
}
```

`page` опционален (1-based), клампится к существующим страницам.

### `POST /v1/todos/create`

```json
{ "message": "Купить молоко" }
```

Ответ — созданная задача (`TodoDto`, см. выше). `message`: 1..4096 символов.

### `PUT /v1/todos/edit`

```json
{ "id": 1, "message": "Купить хлеб" }
```

### `POST /v1/todos/delete`

```json
{ "id": 1 }
```

Ответ: `{ "ok": true }`.

### `POST /v1/todos/toggle`

```json
{ "id": 1, "done": true }
```

`done` опционален: без него статус инвертируется.

### Коды

| HTTP | Когда |
|---|---|
| `200` | успех |
| `400` | пустой/слишком длинный текст, `id` не число |
| `404` | задача не найдена или принадлежит другому пользователю |
| `401` | нет access-токена |
<!-- example:end -->
