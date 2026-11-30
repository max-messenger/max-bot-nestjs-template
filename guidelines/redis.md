# Redis

## Подключение

`RedisService` (`src/infra/redis/redis.service.ts`) — единая точка доступа:

- **standalone (dev):** `REDIS_URL=redis://host:6379/0`;
- **Sentinel (прод):** задан `REDIS_MASTER_NAME`, `REDIS_URL` — список адресов
  нод через запятую (`redis://host1:26379,redis://host2:26379`);
  `REDIS_PASS` используется и для нод Sentinel;
- **Cluster (прод):** `REDIS_CLUSTER=true`, `REDIS_URL` — seed-ноды кластера
  (`redis://host1:7000,redis://host2:7000`); чтение с реплик включается
  `REDIS_CLUSTER_SCALE_READS=all` (по умолчанию `master`). Режимы Sentinel и
  Cluster взаимоисключающие: с обоими флагами приложение не стартует;
- `REDIS_USER` / `REDIS_PASS` — авторизация;
- `REDIS_KEY_PREFIX` применяется прозрачно ко всем ключам (изоляция сред в общем
  инстансе);
- `maxRetriesPerRequest: null` + `retryStrategy` — клиент переподключается сам.

Режим выбирает `resolveRedisClientMode` (`src/infra/redis/redis.client.ts`),
тип клиента — `RedisClient = Redis | Cluster`. Код работает с обоими режимами
одинаково: `ioredis.Cluster` наследует `Commander`, поэтому вызовы команд и
`defineCommand`-скрипты применимы без ветвлений — в кластере они маршрутизуются
по первому ключу (все ключи одной операции держите в одной hash-группе).

Клиент доступен как `redis.client` (`ioredis`).

## Ключи

| Префикс | Назначение | TTL |
|---|---|---|
| `auth:refresh:<userId>` | refresh-токен пользователя | `REFRESH_TOKEN_TTL` (30d) |
| `ratelimit:<action>:<client>` | token bucket лимитёра | вычисляется скриптом |
| `lock:<key>` | распределённая блокировка (`RedisLockService`) | `LOCK_TTL_MS` (10s) |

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

## Распределённые блокировки

`RedisLockService` (`src/infra/redis/redis-lock.service.ts`) — взаимное
исключение между инстансами (повторяет `pkg/locker` Go-сервиса):

- взятие — атомарный `SET lock:<key> <token> PX <ttl> NX`;
- снятие — Lua-скрипт `release-lock.script.ts`: удаляет ключ только если в нём
  наш токен (иначе можно снять чужую блокировку после истечения своей по TTL);
- TTL — страховка от вечного лока: инстанс упал → через `LOCK_TTL_MS` лок
  освобождается сам;
- ошибки Redis пробрасываются (**fail-closed**): без гарантии исключения
  критическую секцию выполнять нельзя.

```ts
// Одна попытка: null — ключ занят.
const handle = await this.locks.tryLock(`order:${id}`)

// С ожиданием: LockNotAcquiredError, если попытки исчерпаны.
await this.locks.lock(`order:${id}`, { ttlMs: 5_000, retries: 20 })

// Самый частый вариант: снять лок в finally, даже если внутри ошибка.
await this.locks.withLock(`order:${id}`, async () => {
  await this.recompute(id)
})
```

| Переменная | Default | Описание |
|---|---|---|
| `LOCK_TTL_MS` | `10000` | TTL блокировки |
| `LOCK_RETRIES` | `10` | попыток взять лок в `lock()`/`withLock()` |
| `LOCK_DELAY_MS` | `200` | пауза между попытками |

Ограничения: это не Redlock. При фейловере Redis или долгой критической секции
(дольше TTL) возможны два владельца — критическая секция должна быть
идемпотентной, а TTL — заведомо больше времени работы.

## Тесты

- Юнит-тесты не требуют Redis: мокайте `RedisService` (объект с `client`).
- E2E требуют запущенного Redis (`make dev_env_up`): `/healthz` пингует его.
- Для локальной проверки ключей удобен Redis Insight (http://localhost:5540).

## Границы

- Не храните в Redis большие объекты: это кэш/состояние, а не БД.
- Не используйте `KEYS *` в проде — только `SCAN`.
- Секреты (refresh-токены) хранятся как есть; доступ к Redis должен быть
  ограничен сетью.
