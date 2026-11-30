# MAX-бот

## Жизненный цикл

`BotService` (`src/bot/bot.service.ts`) реализует `OnModuleInit` / `OnModuleDestroy`:

1. создаёт `Bot` из `@maxhub/max-bot-api` (опционально с `BOT_API_URL`);
2. вешает middleware наблюдаемости: метрика `bot_updates_total` + событие
   `bot_update` в Kafka (ошибки аналитики не роняют обработку);
3. отбрасывает некорректные апдейты `message_created` без `message`;
4. регистрирует хендлеры из `BOT_HANDLER_CLASSES`;
5. создаёт webhook-колбэк SDK (всегда — эндпоинт должен отвечать и в poll-режиме);
6. регистрирует команды (`setMyCommands`);
7. `UPDATE_MODE=webhook` → `setupWebhook` (getMyInfo → отписка от всех подписок →
   subscribe), при ошибке — fallback на long polling; `poll` → сразу long polling.

При завершении: `stopPolling()` и `unsubscribe` своей webhook-подписки.

## Хендлеры

Хендлер — провайдер NestJS с интерфейсом `Handler`:

```ts
@Injectable()
export class ExampleHandler implements Handler {
  register(bot: Bot): void {
    bot.command('example', async (ctx) => { ... })
  }
}
```

Правила:

- новый хендлер добавляется в `BOT_HANDLER_CLASSES` (`src/bot/handlers/index.ts`);
- порядок важен: обработчики, перехватывающие обычные сообщения, идут первыми;
- зависимости внедряются через конструктор; общие зависимости хендлеров можно
  передать через токен-провайдер;
- пользователь достаётся через `getContextUser(ctx)` (`src/bot/bot-user.ts`);
- ошибки бизнес-операций оборачиваются и отправляются пользователю
  (helper-функции хендлеров), не пробрасываются в SDK.

<!-- example:start -->
## FSM-состояния

Состояние диалога хранится в Redis отдельным провайдером
(в примере — `BotStateStore`, `src/bot/state/bot-state.store.ts`):

- ключ `bot:state:<userId>` (+ `REDIS_KEY_PREFIX`), TTL `BOT_STATE_TTL`;
- `set` / `get` / `clear` / `pop` (атомарный `GETDEL`);
- состояние одноразовое: обработчик забирает его и удаляет;
- любая команда сбрасывает ожидание текста.

Новое состояние добавляется в `BOT_STATES` и обрабатывается FSM-хендлером
до командных.

## Клавиатуры

`Keyboards` строит inline-клавиатуры. Номер страницы и id сущности зашиваются в
payload кнопки (`<домен>:<действие>:<id>:<page>`), поэтому бот не хранит текущую
страницу — состояние выводится из нажатой кнопки.

Callback-обработчик обязан подтвердить нажатие (`ackCallback`) до тяжёлых
операций, иначе клиент MAX покажет «крутилку».
<!-- example:end -->

## Webhook

- Эндпоинт — express-middleware, а не контроллер: SDK читает raw body,
  поэтому middleware регистрируется в `main.ts` **до** body-parser.
- Проверка секрета `X-Max-Bot-Api-Secret` — timing-safe (`webhook.middleware.ts`).
- Путь матчится точно или суффиксом (работа за прокси без стрипа префикса).
- Коды: 200 — принят, 401 — неверный секрет, 400 — невалидный JSON,
  503 — бот ещё не инициализирован.
- `WEBHOOK_SECRET` обязателен при `UPDATE_MODE=webhook` (Joi-схема не даст
  стартовать без него).

## Тестирование бота

`test/app.e2e-spec.ts` подменяет `BotService` стабом, чтобы не ходить в Bot API.
Юнит-тесты хендлеров пишутся на testkit `test/testkit/bot` (см.
[testing.md](testing.md)): хендлер регистрируется на `FakeBot` (наследник
настоящего `Composer` SDK), апдейт строится `UpdateBuilder` и диспатчится
`dispatchUpdate()`, исходящие сообщения проверяются в `ClientSpy`
(`expectSingleReply`/`expectLastSentText`). Семантика триггеров — продовая,
поэтому тест ловит ровно те совпадения команд, что и рантайм.

- для сценариев с состоянием диалога мокайте соответствующий стор;
- чистые helper-функции хендлеров тестируются напрямую, без testkit.

## Границы

- Не логируйте `init_data`, токены и тексты приватных сообщений целиком.
- Не создавайте второй экземпляр `Bot` и вторую подписку: единственный reader
  апдейтов — `BotService`.
- При добавлении команды обновляйте `BOT_COMMANDS` (меню команд) и справку.
