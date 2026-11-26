# Тестирование

Три уровня: юнит-тесты, unit-тесты бота (частный случай юнит-тестов) и e2e.

## Юнит-тесты

- Файл `*.spec.ts` рядом с кодом; Jest + `ts-jest`.
- Внешние зависимости мокаются: БД, Redis, Kafka, Bot API, время.
- Инфраструктура не требуется — `make test` работает на чистой машине.

```bash
make test          # все юнит-тесты
npm run test:cov   # с coverage
```

Приёмы:

- провайдеры Nest тестируются через `Test.createTestingModule({ providers: [...] })`
  с `useValue`-моками;
- чистые функции (пагинация, нормализация пути, TTL) тестируются напрямую;
- для ошибок проверяйте класс и сообщение (`rejects.toThrow(NotFoundError)`);
- не привязывайтесь к деталям реализации (порядку вызовов), проверяйте результат.

## Тестирование бота

- Хендлеры тестируются без реального `Bot`: либо фейковый `bot`, собирающий
  зарегистрированные обработчики, либо вызов чистых helper-функций;
- состояние диалога (если используется) — мок соответствующего стора;
- метрики/аналитика в юнит-тестах отключены (мокаются);
- `BotService` в e2e подменяется стабом (см. ниже), сетевых вызовов быть не должно.

## E2E

`test/app.e2e-spec.ts`, конфиг `test/jest-e2e.json`:

```bash
make dev_env_up
make migrate-up
make test-e2e
```

Что проверяется в примерах:

| Сценарий | Ожидание |
|---|---|
| `GET /healthz` | 200, Postgres и Redis живы |
| `GET /metrics` | 200, Prometheus-формат |
| `GET /v1/auth/me` без токена | 401 в едином формате ошибки |
<!-- example:start -->
| `POST /v1/todos/list` без токена | 401 |
<!-- example:end -->

Правила:

- e2e не ходит во внешние системы: `BotService` заменяется на
  `{ webhookMiddleware: (req, res, next) => next() }`;
- тестовые данные создаются и удаляются тестом;
- тест не зависит от порядка запуска и предыдущих прогонов.

## Что мокать

| Зависимость | В юнит-тестах | В e2e |
|---|---|---|
| Postgres | мок репозитория/Prisma | реальный (сервис CI) |
| Redis | мок `RedisService.client` | реальный (сервис CI) |
| Kafka | мок `KafkaService` | реальный или `KAFKA_DISABLED=true` |
| Bot API | мок SDK/`BotService` | стаб `BotService` |
| Время (`auth_date`) | параметр `now` в `validateInitData` | — |

## Coverage

```bash
npm run test:cov
```

Из покрытия исключён `src/generated/**` (сгенерированный клиент Prisma).
Не гонитесь за 100%: важны ветки с бизнес-логикой и обработкой ошибок.

## Перед коммитом

```bash
make lint && make type-check && make test
```

`make type-check` проверяет `src` и `test` (два прохода `tsc --noEmit`:
`tsconfig.json` и `tsconfig.test.json`).
