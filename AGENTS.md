# Правила разработки

Документ для контрибьюторов и AI-агентов. Описывает инварианты сервиса,
соглашения по коду и обязательные проверки.

## Skill Routing

- `max-bot-add-http-endpoint` — новый маршрут, контроллер, DTO, валидация.
- `max-bot-add-bot-handler` — команда бота, inline-кнопка, FSM-состояние.
- `max-bot-invariants-review` — read-only ревью изменения на соответствие
  инвариантам сервиса.
- Скиллы лежат в `.agents/skills/<skill-name>/SKILL.md`; имена `max-bot-*`
  зафиксированы конвенцией и не переименовываются.

## Repository Scope

- Код приложения живёт в `src/`, инфраструктурные конфиги — в
  `config/dockercompose/`.
- Документация: начинайте с `guidelines/README.md`; контракт API — `docs/api.md`.
  Если пример в документации расходится с кодом, проверяйте код и Makefile.

<!-- template:start -->
Репозиторий-шаблон (в сгенерированном сервисе этого раздела нет):

- `create.sh` копирует проект, переименовывает приложение (kebab-case имя
  каталога и пакета, компактный идентификатор без дефисов) и удаляет то, что
  нужно только репозиторию шаблона. Скрипт не выполняет git-команды. Перед
  изменением проверьте, что подстановки остаются валидными для любого имени.
- Меняя `create.sh`, маркеры `example:*` / `template:*` или файлы, которые
  переписывает `--strip-example` (`app.module.ts`, `bot/bot.module.ts`,
  `handlers/index.ts`, `start`/`help`-хендлеры, e2e), прогоняйте генерацию
  в `/tmp` в обоих режимах и проверяйте сборку и тесты результата.
<!-- template:end -->

<!-- example:start -->
## Пример приложения (todo)

- Пример предметной области (todo) — рабочий и полный: контроллер, сервис,
  репозиторий, DTO, хендлеры бота, клавиатуры, FSM, e2e. Не упрощайте его и не
  удаляйте «как лишний»: он служит эталоном реализации.
- Компоненты примера: `src/todo/`, `src/bot/handlers/start|help|add|list|toggle|delete|page|fsm-add-state`,
  `src/bot/keyboards.ts`, `src/bot/state/bot-state.store.ts`, модель `Todo` в
  `prisma/schema.prisma`.
- Пример отделён маркерами `example:start` / `example:end` в документации;
  при правках сохраняйте маркеры и не разрывайте пары.
<!-- example:end -->

## Архитектура и DI

- Поток зависимостей: controller → service → repository → infra. Обратные
  зависимости запрещены.
- Бизнес-логика — в сервисах, доступ к данным — в репозиториях, транспорт — в
  контроллерах и хендлерах бота.
- Провайдеры NestJS внедряются через конструктор; глобальные зависимости —
  через `@Global()` `InfraModule` и `isGlobal: true` у `ConfigModule`.
- Конфиг читается типизированно: `config.get('app.<section>', { infer: true })`.
  Дефолты — только в `app.settings.ts` и Joi-схеме.
- Не создавайте вторые подключения к Postgres/Redis/Kafka и второй экземпляр
  `Bot`: единственные владельцы — `PrismaService`, `RedisService`, `KafkaService`,
  `S3Service`, `BotService`.
- Фоновые потребители (`KafkaConsumerService`, `QueueService`, `BgTaskerService`)
  стартуют из `main.ts` после миграций и останавливаются через `ShutdownManager`
  (`src/common/shutdown/`); собственные обработчики `SIGTERM`/`SIGINT` не
  добавляйте — порядок остановки должен быть один.

## Конфигурация

- Новая переменная добавляется в `.env.example`, `src/config/env.validation.ts`
  и `src/config/app.settings.ts` (+ README).
- Обязательные переменные валидируются Joi: приложение не должно стартовать с
  некорректным окружением.
- Секреты в коде и дефолтах не хранятся; `.env` не коммитится.

## Ошибки

- Ожидаемые бизнес-ошибки — `NotFoundError` / `InvalidInputError`
  (`src/common/errors/domain-errors.ts`); технические — обычный `Error`.
- Единый формат ответа обеспечивает `AllExceptionsFilter` (зарегистрирован
  через `APP_FILTER`); не формируйте error-JSON в контроллерах вручную.
- Внешние вызовы (Bot API, сторонние HTTP) оборачивайте таймаутами и
  логируйте без секретов.

## Тесты

- Юнит-тесты (`*.spec.ts`) не зависят от реальных Postgres/Redis/Kafka/S3/Bot
  API: зависимости мокаются. Хендлеры бота — через testkit
  `test/testkit/bot` (`FakeBot` на настоящем `Composer` SDK + `ClientSpy`).
- Интеграционные (`test/integration/*.integration-spec.ts`, `make
  test-integration`) работают с реальными Postgres и Redis из dev-инфраструктуры:
  таблицы чистятся TRUNCATE (данные не живут), Redis-сторы — в db 1.
- E2E (`test/app.e2e-spec.ts`) требуют поднятой инфраструктуры и применённых
  миграций; `BotService` подменяется стабом.
- Контракт OpenAPI (`docs/openapi.json`) регенерируется `make docs` после
  изменения API; анти-дрейф проверяет `test/openapi.e2e-spec.ts`.
<!-- example:start -->
- E2E примера S3 (`test/files.e2e-spec.ts`) пишет в реальный RustFS: нужны
  запущенный S3 (`make dev_env_up`) и созданный бакет `S3_BUCKET`.
<!-- example:end -->
- Новое поведение сопровождается тестом: успешный сценарий + ошибка/граничный
  случай.
- Тесты не должны зависеть от порядка запуска и внешних данных.

## Verification

Перед коммитом обязательны:

```bash
make lint          # ESLint с автофиксами (затем npm run lint без ошибок)
make type-check    # tsc --noEmit для src и test
make test          # юнит-тесты
```

Дополнительно, если изменение затрагивает соответствующую область:

| Изменение | Проверка |
|---|---|
| контроллеры, guard, интеграции | `make test-e2e` (нужна инфраструктура) |
| репозитории, Redis-сторы, схема БД | `make test-integration` (нужна инфраструктура) |
| HTTP API (эндпоинты, DTO) | `make docs`, артефакт `docs/openapi.json` в коммите |
| gRPC-методы, `src/proto/**`, `GRPC_*` | smoke-запуск с `GRPC_ADDR` + вызов `grpc.health.v1.Health/Check` реальным gRPC-клиентом (см. `guidelines/grpc.md`) |
| `docker-compose.yaml` | `docker compose config -q` |
| `Dockerfile`, зависимости | `make docker-build` |
| `prisma/schema.prisma` | `make migrate-new`, `make generate` |

## Стиль кода

- TypeScript strict; `any` не использовать без необходимости.
- Форматирование: 2 пробела, одинарные кавычки, без точек с запятой,
  максимальная длина строки ~120 символов.
- Импорты: сначала встроенные модули Node, затем внешние пакеты, затем
  локальные; типы — через `import type`.
- Публичные функции и нетривиальная логика — с кратким комментарием на русском,
  объясняющим «почему», а не «что».
- Комментарии в коде — по-русски; имена сущностей — по-английски.

## Коммиты

- Атомарные коммиты: одна логическая правка.
- Сообщение в императиве, на русском или английском, но единообразно:
  `add: эндпоинт истории`, `fix: ретраи Kafka`, `docs: раздел про миграции`.
- В коммит не попадают `.env`, `dist`, `coverage`, `src/generated`,
  `node_modules`, локальные IDE-файлы.
