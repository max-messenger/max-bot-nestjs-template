# Архитектура приложения

Один процесс NestJS обслуживает два входящих потока: HTTP API `/v1/*` и
апдейты MAX-бота (long polling или webhook). Оба потока используют общие
доменные сервисы и инфраструктуру.

## Слои

```text
main.ts
  └─ AppModule
       ├─ AppConfigModule   (env-валидация, типизированный конфиг)
       ├─ LoggerModule      (nestjs-pino)
       ├─ InfraModule       (@Global: prisma, redis, kafka)
       ├─ RateLimitModule   (middleware на /v1/*)
       ├─ AuthModule        (JwtAuthGuard глобально)
       ├─ <домен>Module     (controller → service → repository)
       ├─ BotModule         (BotService + хендлеры)
       └─ HealthModule      (/healthz, /metrics)
```

Правила:

- **Направление зависимостей:** controller → service → repository → infra.
  Repository не знает про HTTP и бота, service не знает про Express.
- **Контроллер** отвечает только за транспорт: DTO, коды ответов, вызов сервиса.
  Бизнес-логика — в сервисе.
- **Репозиторий** инкапсулирует доступ к данным (Prisma, Redis). В запросах
  всегда фиксируется владелец данных (`userId`).
- **Общий доменный сервис** используется и ботом, и API — не дублируйте логику
  в хендлерах бота.
- **Инфраструктурные провайдеры** живут в `src/infra/*` и экспортируются
  глобальным `InfraModule`; доменные модули не создают свои подключения.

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

- `main.ts`: миграции → webhook-middleware (до body-parser) → `enableShutdownHooks`
  → `listen`.
- Провайдеры с ресурсами реализуют `OnModuleInit` / `OnModuleDestroy`
  (`PrismaService`, `RedisService`, `KafkaService`, `BotService`).
- Fire-and-forget работа (аналитика) не должна ронять обработку: ошибки
  логируются, промис обязательно «приземляется» (`void ... .catch(...)`).
