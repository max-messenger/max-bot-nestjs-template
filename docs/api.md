# HTTP API

Базовый URL публичного API: `http://localhost:8080` (порт задаётся `PORT`).

Служебный контур находится на отдельном порту `SYSTEM_PORT` (по умолчанию
`8082`), на публичном он **недоступен**: `GET /healthz`, `GET /metrics`, `GET /info`.

## OpenAPI (Swagger)

Контракт API описан декораторами `@nestjs/swagger` прямо в контроллерах и DTO.

- **Swagger UI** — `http://localhost:8080/docs`, поднимается только в dev
  (`NODE_ENV=development`), в проде UI не публикуется.
- **Артефакт** — `make docs` → `docs/openapi.json` (генерируется
  `src/scripts/generate-openapi.ts` из скомпилированного `dist` без
  инфраструктуры). Используйте его для кодогенерации клиентов и ревью контракта.
- **Анти-дрейф**: `test/openapi.e2e-spec.ts` сверяет артефакт с регенерацией
  из кода, проверяет структуру и покрытие маршрутов. Изменили API —
  запустите `make docs` и закоммитьте обновлённый артефакт.
- Ответные DTO — классы-проекции с `@ApiProperty` (CLI-плагин
  `@nestjs/swagger` в `nest-cli.json` выводит метаданные, но для
  jest-генерации нужны явные декораторы). Generic-пагинация разворачивается
  в конкретные классы (`PaginatedTodoDto` и т.п.).

## Аутентификация

Приватные эндпоинты требуют заголовок `Authorization: Bearer <access_token>`.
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

| Метод | Назначение | Доступ |
|---|---|---|
| `POST /v1/auth/login` | обмен `init_data` на JWT-пару | публичная |
| `POST /v1/auth/refresh` | ротация пары по refresh-токену | публичная |
| `POST /v1/auth/logout` | отзыв refresh-токена, `204` | публичная |
| `GET /v1/auth/me` | текущий пользователь из access-токена | JWT |

Служебные эндпоинты (порт `SYSTEM_PORT`, наружу не публикуются):

| Метод | Назначение |
|---|---|
| `GET /healthz` | health-check (Postgres, Redis и внешние gRPC-сервисы); алиас — `GET /health` |
| `GET /metrics` | метрики Prometheus |
| `GET /info` | версия, коммит, ветка, время сборки, uptime |

Набор эндпоинтов совпадает с Go-сервисом, а формы ответов — нет (это осознанное
расхождение: потребители — k8s-пробы и человек, а не парсер Go-сервиса).

`GET /healthz` отвечает в формате `@nestjs/terminus` — индикаторы `database` и
`redis` (плюс `grpc`, если задан `GRPC_CLIENTS`), `503` при падении любой пробы:

```json
{
  "status": "ok",
  "info": { "database": { "status": "up" }, "redis": { "status": "up" } },
  "error": {},
  "details": { "database": { "status": "up" }, "redis": { "status": "up" } }
}
```

Формат `/info` — ниже.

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
    "message": "Передайте токен в заголовке Authorization",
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
| `503` | недоступна внешняя зависимость (`UpstreamUnavailableError`), например S3 |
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

`GET /metrics` (порт `SYSTEM_PORT`, Prometheus text format):

| Метрика | Тип | Описание |
|---|---|---|
| `http_requests_total{method,pattern,status}` | counter | HTTP-запросы API |
| `http_request_duration_seconds{method,pattern}` | histogram | длительность запросов |
| `bot_updates_total{update_type}` | counter | обновления бота |
| `rate_limiter_actions_total{action}` | counter | проверки лимитёра |
| `rate_limiter_exceed_total{action}` | counter | превышения лимита |
| `rate_limiter_fails_total{action}` | counter | fail-open срабатывания |
| `rate_limiter_action_duration_seconds` | histogram | длительность проверки |
| `kafka_pool_producer_send_count_total{name,topic,error}` | counter | отправленные в Kafka события |
| `kafka_consumer_group_poll_total{name,group,topic,partition,is_full}` | counter | сообщения из Kafka |
| `kafka_consumer_group_duration_seconds{name,group,topic,error}` | histogram | обработка сообщения |
| `redis_queue_published_total{stream,error}` | counter | публикации в стрим |
| `redis_queue_processed_total{stream,group,error}` | counter | обработка задач очереди |
| `redis_queue_errors_total{stream,group,operation}` | counter | ошибки Consumer |
| `redis_queue_reclaimed_total{stream,group}` | counter | перехваченные (XAUTOCLAIM) сообщения |
| `redis_queue_handler_duration_seconds{stream,group}` | histogram | длительность обработчика |
| `redis_queue_message_lag_seconds{stream,group}` | histogram | возраст задачи к началу обработки |
| `bg_tasker_queue_size{name}` | gauge | сколько фоновых задач ждёт воркеров |
| `bg_tasker_task_duration_seconds{action}` | histogram | длительность фоновой задачи |
| `s3_requests_total{action,error}` | counter | запросы к S3 (`upload`/`download`/`delete`) |
| `s3_request_duration_seconds{action}` | histogram | длительность запросов к S3 |
| `process_*`, `nodejs_*` | — | стандартные метрики Node.js |

`pattern` — шаблон маршрута (`/v1/orders/:id`), запросы вне маршрутов помечаются
`unmatched`, поэтому кардинальность метрики ограничена. Имена и метки метрик
очереди, bgtasker, Kafka, S3 и HTTP совпадают с Go-сервисом, дашборды Grafana
переносятся без правок. Отличия, которые нужно помнить:

- гистограммы очереди используют свои бакеты (ладж — до 900 с), поэтому
  квантили могут отличаться от Go-сервиса на хвосте распределения;
- у лимитёра имена метрик без префикса `shared_` (`rate_limiter_*`), плюс есть
  `bot_updates_total`, которой в Go-сервисе нет.

## `GET /info`

`GET /info` (порт `SYSTEM_PORT`):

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

<!-- example:start -->
## Пример: todo-list

Все эндпоинты приватные, работают с задачами текущего пользователя.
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

## Пример: файлы пользователя (S3)

`src/files/`: метаданные — в Postgres, содержимое — в объектном хранилище.
Все эндпоинты приватные и работают только с файлами текущего пользователя.
Лимит размера (`S3_MAX_FILE_SIZE_MB`) и белый список типов
(`S3_ALLOWED_MIME_TYPES`) задаются окружением.

### `POST /v1/files/upload`

`multipart/form-data`, одно поле — `file` (имя поля фиксировано).

```text
curl -H "Authorization: Bearer <access_token>" \
     -F "file=@photo.png" http://localhost:8080/v1/files/upload
```

```json
{
  "id": 1,
  "user_id": 12345,
  "file_name": "photo.png",
  "content_type": "image/png",
  "size": 24567,
  "created_at": "2026-01-01T00:00:00.000Z"
}
```

`user_id` — владелец, `file_name` — имя от клиента (в ключ хранилища не
попадает: ключ строится как `files/<user_id>/<uuid><ext>`).

### `POST /v1/files/list`

```json
{ "page": 1 }
```

```json
{
  "items": [
    { "id": 1, "user_id": 12345, "file_name": "photo.png", "content_type": "image/png", "size": 24567, "created_at": "2026-01-01T00:00:00.000Z" }
  ],
  "page": 1,
  "page_count": 1,
  "total": 1
}
```

Новые файлы — первыми; `page` клампится к существующим страницам.

### `GET /v1/files/:id`

Содержимое потоком. Заголовки: `Content-Type` из метаданных,
`Content-Disposition: attachment; filename*=UTF-8''<имя>`,
`X-Content-Type-Options: nosniff`.

### `GET /v1/files/:id/url`

```json
{
  "url": "http://localhost:9000/maxbot-files/files/12345/<uuid>.png?X-Amz-Signature=...",
  "expires_at": "2026-01-01T00:05:00.000Z"
}
```

TTL ссылки — `S3_PRESIGN_TTL_SECONDS`. Ссылка выдаётся только владельцу,
но сама по себе авторизации не требует — не логируйте её.

### `DELETE /v1/files/:id`

`204 No Content`. Сначала удаляется объект в S3, затем запись в БД.

### Коды

| HTTP | Когда |
|---|---|
| `200` | успех (`upload`, `list`, `:id`, `:id/url`) |
| `204` | файл удалён |
| `400` | файл не передан/пуст, тип вне белого списка, размер больше лимита |
| `401` | нет access-токена |
| `404` | файл не найден, чужой или отсутствует в хранилище |
| `413` | тело запроса больше лимита (отсекает multer до чтения в память) |
| `503` | хранилище недоступно (`UPSTREAM_UNAVAILABLE`) |
<!-- example:end -->
