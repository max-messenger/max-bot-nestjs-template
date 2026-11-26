# PostgreSQL и Prisma

## Клиент

`PrismaService` (`src/infra/prisma/prisma.service.ts`) — Nest-провайдер,
наследующий `PrismaClient`:

- Prisma 7 требует driver adapter: используется `@prisma/adapter-pg` (`pg`),
  строка подключения берётся из `app.database.url` (`DATABASE_URL`);
- клиент генерируется в `src/generated/prisma` (в `.gitignore`) и компилируется
  вместе с приложением;
- подключение открывается в `onModuleInit`, закрывается в `onModuleDestroy`;
- `InfraModule` помечен `@Global()`, поэтому `PrismaService` доступен без
  импорта модуля в доменные модули.

Генерация клиента:

```bash
make generate          # prisma generate
npx prisma generate    # то же самое
```

Генерация обязательна после изменения `prisma/schema.prisma` и после `npm ci`
в чистом окружении.

## Схема

```prisma
generator client {
  provider               = "prisma-client"
  output                 = "../src/generated/prisma"
  moduleFormat           = "cjs"
  generatedFileExtension = "ts"
  importFileExtension    = "js"
}

datasource db {
  provider = "postgresql"
}
```

`url` намеренно вынесен в `prisma.config.ts` (требование Prisma 7), поэтому
`prisma generate` работает без `DATABASE_URL` (например, в CI-джобе typecheck).

`importFileExtension = "js"` обязателен: без него сгенерированный клиент
содержит `require("./internal/class.ts")` и падает в рантайме. Dockerfile
дополнительно проверяет `dist` на такие импорты.

## Репозитории

- Репозиторий — `@Injectable()`-класс, инжектит `PrismaService`.
- В каждом запросе фиксируется владелец данных:

```ts
async findById(userId: number, id: number): Promise<Entity | null> {
  return this.prisma.entity.findFirst({ where: { id, userId } })
}
```

- Мутации с проверкой владельца выполняются атомарно через `updateMany` /
  `deleteMany` + `count`, затем повторное чтение. Так нет гонки между
  проверкой и изменением (бот и API работают параллельно).
- Список — `count` + `findMany` с `skip`/`take`; параметры пагинации считает
  `calcPagination` (`src/common/pagination/pagination.ts`), страница клампится.
- Сортировка всегда детерминированная: `[{ createdAt: 'asc' }, { id: 'asc' }]`.

## Транзакции

- Для нескольких записей используйте `prisma.$transaction` (интерактивную или
  batch-форму) и передавайте `tx` в вызовы репозитория.
- Не держите транзакцию открытой на время сетевых вызовов (HTTP, Bot API).

## Типы

- Модели Prisma импортируются из `src/generated/prisma/client`.
- Наружу (API, бот) отдаются DTO, а не Prisma-модели: преобразование — `toDto`.
- Даты в DTO — ISO-строки (`createdAt.toISOString()`).

## Производительность

- Индексы описываются в схеме: `@@index([userId])` под выборку списка
  пользователя (так сделано в модели-примере).
- Не делайте `SELECT *`-эквивалент в цикле: список — один запрос на страницу.
- Проверяйте план запроса для новых фильтров и сортировок.

## Ошибки

- Prisma-ошибки не выходят наружу: транслируйте их в доменные
  (`NotFoundError`, `InvalidInputError`) в сервисе.
- Уникальные ограничения обрабатывайте явно (`P2002`), а не отдавайте 500.
