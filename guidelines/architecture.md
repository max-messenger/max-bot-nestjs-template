# Архитектура приложения

Один процесс NestJS обслуживает три входящих потока: HTTP API `/v1/*`,
обновления бота MAX (long polling или webhook) и служебный контур на отдельном
порту (`/healthz`, `/metrics`, `/info`). Потоки используют общие доменные
сервисы и инфраструктуру. Если задан `GRPC_ADDR`, приложение становится
гибридным: дополнительно поднимается gRPC-сервер (стандартный
`grpc.health.v1.Health`).

## Слои

```text
main.ts
  ├─ AppModule                         (публичный API, PORT)
  │    ├─ AppConfigModule   (env-валидация, типизированный конфиг)
  │    ├─ LoggerModule      (nestjs-pino)
  │    ├─ InfraModule       (@Global: prisma, redis, kafka, s3, grpc)
  │    ├─ HttpMetricsModule (middleware: RPS/латентность)
  │    ├─ RateLimitModule   (middleware на /v1/*)
  │    ├─ AuthModule        (JwtAuthGuard глобально)
  │    ├─ <домен>Module     (controller → service → repository)
  │    └─ BotModule         (BotService + обработчики)
  └─ SystemModule                      (служебный контур, SYSTEM_PORT)
       ├─ HealthController  (/healthz)
       ├─ MetricsController (/metrics)
       └─ InfoController    (/info)
```

Правила:

- **Направление зависимостей:** controller → service → repository → infra.
  Repository не знает про HTTP и бота, service не знает про Express.
- **Контроллер** отвечает только за транспорт: DTO, коды ответов, вызов сервиса.
  Бизнес-логика — в сервисе.
- **Репозиторий** инкапсулирует доступ к данным (Prisma, Redis). В запросах
  всегда фиксируется владелец данных (`userId`).
- **Общий доменный сервис** используется и ботом, и API — не дублируйте логику
  в обработчиках бота.
- **Инфраструктурные провайдеры** живут в `src/infra/*` и экспортируются
  глобальным `InfraModule`; доменные модули не создают свои подключения.
- **Системный контур** (`src/system/*`) не импортируется в `AppModule` и не
  владеет соединениями: он получает только пробы здоровья (`SystemHealthChecks`)
  и метаданные сборки, поэтому служебные эндпоинты физически недоступны на
  публичном порту.

## Dependency Injection

- Провайдеры объявляются в `providers` модуля и внедряются через конструктор.
- Глобальные зависимости (`ConfigService`, `RedisService`, `PrismaService`)
  доступны благодаря `@Global()` на `InfraModule` и `isGlobal: true` у
  `ConfigModule`.
- Конфиг внедряется типизированно:

```ts
constructor(@Inject(ConfigService) private readonly config: TypedConfigService) {}

const settings = this.config.get('app.bot', { infer: true })
```

- Значения по умолчанию задаются в `src/config/app.settings.ts` и Joi-схеме,
  а не в конструкторах. Обязательные переменные валидируются при старте.
- Токены-символы (например, `BOT_HANDLERS`) используют `@Inject(...)`.

## Обработка ошибок

- Ожидаемые бизнес-ошибки — доменные классы из `src/common/errors/domain-errors.ts`:
  `NotFoundError` → 404, `InvalidInputError` → 400.
- Технические ошибки пробрасываются как есть (в 500) и логируются с трейсом;
  клиенту не отдаётся внутренний текст (см. `AllExceptionsFilter`).
- Формат ответа единый: `{ error: { code, message, path, timestamp } }`.
  Фильтр зарегистрирован через `APP_FILTER`, поэтому работает и в e2e-тестах.
- `HttpException` (включая ошибки `ValidationPipe`) сохраняет свой статус,
  текст сообщения нормализуется (массив сообщений склеивается через `; `).

## Валидация входа

- Глобальный `ValidationPipe` с `whitelist: true, transform: true`:
  лишние поля отбрасываются, `@Type(() => Number)` приводит типы.
- DTO — классы с `class-validator` в `dto/` рядом с контроллером.
- `init_data` валидируется отдельно (`src/auth/init-data/`) — это не DTO,
  а криптографическая проверка подписи.

## Асинхронность и жизненный цикл

- `main.ts`: миграции → webhook-middleware (до body-parser) → `listen` →
  системный контур → фоновые потребители (Kafka, очередь) → подписка на
  `SIGTERM`/`SIGINT`.
- Остановка — единая последовательность `ShutdownManager`
  (`src/common/shutdown/shutdown.manager.ts`): очередь → Kafka → bgtasker →
  служебный контур → основной контекст (`app.close()`) → сброс спанов OTel.
  `SHUTDOWN_TIMEOUT_MS` — бюджет на всю последовательность, а не на шаг: шаг
  получает остаток бюджета (минимум 1000 мс), чтобы суммарная остановка
  укладывалась в `terminationGracePeriodSeconds` (по умолчанию в k8s — 30 с).
- Провайдеры с ресурсами реализуют `OnModuleInit` / `OnModuleDestroy`
  (`PrismaService`, `RedisService`, `KafkaService`, `S3Service`, `BotService`).
- Fire-and-forget работа (аналитика, фоновые задачи) не должна ронять обработку:
  ошибки логируются, промис обязательно «приземляется» (`void ... .catch(...)`).
