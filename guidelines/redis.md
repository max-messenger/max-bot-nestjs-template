# Redis

## Подключение

`RedisService` (`src/infra/redis/redis.service.ts`) — единая точка доступа:

- **standalone (dev):** `REDIS_URL=redis://host:6379/0`;
- **Sentinel (прод):** задан `REDIS_MASTER_NAME`, `REDIS_URL` — список адресов
  нод через запятую (`redis://host1:26379,redis://host2:26379`);
  `REDIS_PASS` используется и для нод Sentinel;
- `REDIS_USER` / `REDIS_PASS` — авторизация;
- `REDIS_KEY_PREFIX` применяется прозрачно ко всем ключам (изоляция сред в общем
  инстансе);
- `maxRetriesPerRequest: null` + `retryStrategy` — клиент переподключается сам.

Клиент доступен как `redis.client` (`ioredis`).

## Ключи

| Префикс | Назначение | TTL |
|---|---|---|
| `auth:refresh:<userId>` | refresh-токен пользователя | `REFRESH_TOKEN_TTL` (30d) |
| `ratelimit:<action>:<client>` | token bucket лимитёра | вычисляется скриптом |

<!-- example:start -->
Пример домена добавляет ключ `bot:state:<userId>` — состояние диалога бота
с TTL `BOT_STATE_TTL` (1h).
<!-- example:end -->

При добавлении ключей:

- используйте осмысленный префикс `<домен>:<сущность>`;
- всегда задавайте TTL, если данные не вечные;
- помните, что `REDIS_KEY_PREFIX` добавляется автоматически — не дублируйте его
  в коде.

## Паттерны

- **Одноразовое чтение** — `GETDEL` (`getdel`): состояние/токен нельзя
  использовать дважды.
- **Атомарность** — сложные операции оформляйте Lua-скриптом через
  `defineCommand` (пример — `src/common/rate-limit/token-bucket.script.ts`),
  а не серией команд.
- **Fail-open для лимитёра** — недоступность Redis не должна останавливать API
  (см. [rate-limiting.md](rate-limiting.md)).
- **Fail-closed для авторизации** — если refresh-токен нельзя проверить,
  запрос должен завершиться 401, а не пройти.

## Тесты

- Юнит-тесты не требуют Redis: мокайте `RedisService` (объект с `client`).
- E2E требуют запущенного Redis (`make dev_env_up`): `/healthz` пингует его.
- Для локальной проверки ключей удобен Redis Insight (http://localhost:5540).

## Границы

- Не храните в Redis большие объекты: это кэш/состояние, а не БД.
- Не используйте `KEYS *` в проде — только `SCAN`.
- Секреты (refresh-токены) хранятся как есть; доступ к Redis должен быть
  ограничен сетью.
