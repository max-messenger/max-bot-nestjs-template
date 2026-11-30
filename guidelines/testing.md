# Тестирование

Четыре уровня: юнит-тесты, unit-тесты бота (testkit), интеграционные
(репозитории и сторы на реальных Postgres/Redis) и e2e.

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

## Тестирование бота (testkit)

Testkit — `test/testkit/bot/`, домено-агностичен и остаётся в сгенерированном
сервисе:

| Компонент | Роль |
|---|---|
| `FakeBot` | наследник настоящего `Composer` SDK: хендлеры регистрируются через те же `bot.command`/`bot.on`, `dispatchUpdate()` прогоняет апдейт через цепочку как webhook |
| `UpdateBuilder` | собирает апдейты MAX (`messageCreated`, `botStarted`, `messageCallback`) с user/chat/text |
| `ClientSpy` | подмена `Api`: перехватывает `reply`/`editMessage`/`answerOnCallback` без сети |
| `asserts.ts` | хелперы `expectSingleReply` / `expectLastSentText` / `expectLastEditText` |

Схема теста: зарегистрировать хендлер на `FakeBot`, диспатчить апдейт из
`UpdateBuilder`, проверить исходящие сообщения в `ClientSpy`. Семантика
триггеров (трим, RegExp-группы, `ctx.match`) — настоящая, из SDK, поэтому
тест ловит ровно те совпадения команд, что и прод.

Правила:

- `BotService` в e2e подменяется стабом (см. ниже), сетевых вызовов быть не должно;
- чистые helper-функции (например, `renderList`) тестируются напрямую —
  testkit нужен там, где важна регистрация/диспетчеризация.

## Интеграционные тесты

`test/integration/*.integration-spec.ts`, конфиг `test/jest-integration.json`,
запуск последовательно (`--runInBand`), чтобы TRUNCATE-ы suite не перебивали
друг друга:

```bash
make dev_env_up
make migrate-up
make test-integration
```

Что проверяют (на реальных Postgres и Redis):

- SQL-запросы репозиториев: выборки по владельцу, порядок, LIMIT/OFFSET,
  атомарные update/delete, уникальные ключи;
- Redis-сторы: SET/GET/GETDEL-семантика (одноразовость), TTL, перезапись.

Изоляция:

- таблицы `todos`/`files` чистятся `TRUNCATE ... RESTART IDENTITY` в
  `beforeEach` (как в Go-эталоне) — данные в БД из `DATABASE_URL` не живут,
  используйте dev-окружение;
- Redis-сторы работают в отдельной db (`redis://localhost:6379/1`) и
  с уникальными user_id, чтобы не задевать dev-данные и e2e (db 0).

## E2E

`test/app.e2e-spec.ts`, конфиг `test/jest-e2e.json`:

```bash
make dev_env_up
make migrate-up
make test-e2e
```

Что проверяется в смоук-тестах и e2e-спеках (общая часть — остаётся в
сгенерированном сервисе):

| Сценарий | Ожидание |
|---|---|
| `GET /healthz` (системный порт) | 200, Postgres и Redis живы (алиас `/health`) |
| `GET /metrics` (системный порт) | 200, Prometheus-формат + `http_requests_total` |
| `GET /info` (системный порт) | 200, версия/коммит сборки |
| `GET /healthz`, `/metrics`, `/info` на публичном порту | 404 |
| служебные пути в `/metrics` | не попадают в `http_requests_total` |
| `GET /v1/auth/me` без токена | 401 в едином формате ошибки |
| OpenAPI: структура/покрытие/анти-дрейф | `docs/openapi.json` валиден и совпадает с кодом |
<!-- example:start -->
| `POST /v1/todos/list` без токена | 401 |
| `POST /v1/files/upload` → `list` → `:id/url` → `:id` → `DELETE` | файл в S3, имя в UTF-8, заголовки скачивания, 204 при удалении |
| `GET /v1/files/:id` чужого файла | 404 (владелец — `user_id` из токена) |
| upload запрещённого MIME и пустого файла | 400 |
| объект удалён из S3 в обход сервиса | 404 на скачивание |

`test/files.e2e-spec.ts` (пример S3) идёт в реальный RustFS: нужен созданный
бакет `S3_BUCKET` (в dev его создаёт `s3-init`, в CI — шаг workflow).
<!-- example:end -->

Правила:

- e2e не ходит во внешние системы: `BotService` заменяется на
  `{ webhookMiddleware: (req, res, next) => next() }`;
- `test/openapi.e2e-spec.ts` поднимает контекст без инфраструктуры
  (стабы `BotService`/`PrismaService`/`RedisService`) — для схемы важны
  только контроллеры и DTO; в сгенерированном (strip) сервисе артефакта
  нет, анти-дрейф пропускается, структурные проверки остаются;
- системный контур поднимается в тесте через `startSystemServer({ port: 0 })` —
  сервер получает свободный порт, запросы идут через `systemApp.getHttpServer()`;
- тестовые данные создаются и удаляются тестом;
- тест не зависит от порядка запуска и предыдущих прогонов.

## Что мокать

| Зависимость | В юнит-тестах | В интеграционных | В e2e |
|---|---|---|---|
| Postgres | мок репозитория/Prisma | реальный (TRUNCATE) | реальный (сервис CI) |
| Redis | мок `RedisService.client` | реальный (db 1) | реальный (сервис CI) |
| Kafka | мок `KafkaService` | не участвует | реальный или `KAFKA_DISABLED=true` |
| S3 | мок `S3Service` | не участвует (репозитории без S3) | реальный (RustFS в CI) или стаб `S3Service` |
| Bot API | testkit (`FakeBot`/`ClientSpy`) | не участвует | стаб `BotService` |
| Время (`auth_date`) | параметр `now` в `validateInitData` | — | — |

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
