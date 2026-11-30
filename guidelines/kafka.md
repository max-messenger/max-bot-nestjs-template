# Kafka

## Назначение

Kafka используется для аналитики: на каждый апдейт бота отправляется событие
`bot_update`. Бизнес-логика от доставки не зависит.

## Настройка

| Переменная | Default | Описание |
|---|---|---|
| `KAFKA_BROKERS` | `localhost:19092` | список брокеров через запятую |
| `KAFKA_CLIENT_ID` | `max-bot-nestjs-template` | client id клиента и label `name` в метриках |
| `KAFKA_ANALYTIC_TOPIC` | `bot-events` | топик событий |
| `KAFKA_DISABLED` | `false` | `true` — не подключаться вовсе |
| `KAFKA_GROUP_ID` | `<KAFKA_CLIENT_ID>-group` | id consumer group |
| `KAFKA_CONSUMER_DISABLED` | `false` | `true` — не запускать консьюмер |
| `KAFKA_OFFSET_RESET` | `latest` | `earliest`/`latest` — без сохранённого offset |
| `KAFKA_HANDLER_TIMEOUT_MS` | `0` | таймаут обработки сообщения; `0` — без таймаута |
| `KAFKA_RETRY_MAX_ATTEMPTS` | `3` | попыток вызова хендлера при ошибке |
| `KAFKA_RETRY_INITIAL_MS` / `KAFKA_RETRY_MAX_MS` | `200` / `5000` | экспоненциальная задержка между попытками |
| `KAFKA_ACK_ON_ERROR` | `true` | коммитить сообщение с ошибкой обработки |
| `KAFKA_MAX_POLL_RECORDS` | `100` | размер батча, при котором он считается полным |

Dev-брокер — Redpanda в `docker-compose.yaml` (внешний порт `19092`),
UI — Redpanda Console (http://localhost:19081).

Продюсер и консьюмер используют один kafkajs-клиент (`KAFKA_CLIENT` в
`kafka.module.ts`): второе `new Kafka()` создало бы лишние соединения.

## Продюсер

`KafkaService` (`src/infra/kafka/kafka.service.ts`):

- подключение ленивое, при первом событии;
- при ошибке отправки продюсер помечается `broken` и аналитика отключается до
  перезапуска (в лог — warning);
- `KAFKA_DISABLED=true` — `sendEvent` сразу возвращает управление;
- `onModuleDestroy` отключает продюсер.

Вызов из `BotService`:

```ts
void this.kafka
  .sendEvent({ event: 'bot_update', update_type: ctx.updateType, user_id: user?.user_id ?? null })
  .catch(() => undefined)
```

Fire-and-forget обязателен: промис «приземляется», ошибка не влияет на обработку
апдейта.

## Consumer group

`KafkaConsumerService` (`src/infra/kafka/kafka-consumer.service.ts`) — чтение
топиков группой. Жизненный цикл разделён на два шага:

1. **Подписка** — синхронно, в `onModuleInit` модуля-потребителя
   (`consumer.subscribe(topic, handler)`); до старта.
2. **Старт** — явно из `main.ts` после миграций: хендлеры работают с БД, читать
   до применения миграций нельзя. Ошибка подключения логируется, приложение
   продолжает обслуживать запросы (Kafka здесь некритичная инфраструктура).

Гарантии и поведение:

- доставка **at-least-once**: offset коммитится после успешной обработки батча;
- ошибка хендлера ретраится `KAFKA_RETRY_MAX_ATTEMPTS` раз с экспоненциальной
  задержкой и джиттером;
- `KAFKA_ACK_ON_ERROR=true` (по умолчанию, как `ackOnError` в Go-сервисе):
  сообщение, которое не удалось обработать, логируется и коммитится — партиция
  не встаёт. `false`: батч не коммитится, kafkajs перезапускает консьюмер и
  перечитывает сообщение (риск «горячего» цикла на «отравленном» сообщении);
- `KAFKA_HANDLER_TIMEOUT_MS` > 0 отменяет обработку через `AbortSignal` в
  контексте хендлера и считается ошибкой, даже если хендлер «проглотил» отмену;
- сообщения внутри партиции обрабатываются последовательно, партиции — параллельно;
- `stop()` (SIGTERM) дожидается текущего батча не дольше `SHUTDOWN_TIMEOUT_MS`
  (это общий бюджет остановки — `ShutdownManager` выдаёт шагу его остаток)
  и отключается от брокера; вызывается в `main.ts` до закрытия соединений с
  БД и Redis (`onModuleDestroy` дублирует вызов — он идемпотентен).

Хендлер идемпотентен по построению: при рестарте сообщение может прийти повторно.

```ts
this.consumer.subscribe('my-topic', async (message, ctx) => {
  const event = JSON.parse(message.value ?? '{}') as MyEvent
  await this.service.apply(event, { attempt: ctx.attempt, signal: ctx.signal })
})
```

## Как добавить консьюмера

1. Создайте провайдер с `OnModuleInit`: в нём `KafkaConsumerService.subscribe()`.
2. Добавьте провайдер в модуль домена.
<!-- example:start -->
   Пример — `BotEventsConsumer` в `src/bot/bot.module.ts`.
<!-- example:end -->
3. Отдельный `KAFKA_GROUP_ID` не нужен: группа задаётся переменной окружения
   одна на сервис. Два разных потребителя в одном процессе делят группу —
   так и задумано (у каждого свой набор топиков).
4. Проверьте: `make test`, затем отправьте событие в топик и посмотрите лог
   хендлера.

<!-- example:start -->
Пример — `src/bot/analytics/bot-events.consumer.ts`: подписывается на
`KAFKA_ANALYTIC_TOPIC` (события, которые отправляет `BotService`) и пишет тип
события в debug-лог. Битый JSON не ретраится (повтор не исправит payload):
предупреждение в лог, сообщение пропускается.
<!-- example:end -->

## Формат события

```json
{
  "timestamp": "2026-01-01T00:00:00.000Z",
  "event": "bot_update",
  "update_type": "message_created",
  "user_id": 12345
}
```

- `timestamp` добавляется автоматически;
- новые поля добавляйте аддитивно, не переименовывайте существующие —
  консьюмеры могут быть внешними;
- не отправляйте персональные данные и тексты сообщений без необходимости.

## Новый топик

1. Добавьте переменную в `.env.example`, Joi-схему и `app.settings.ts`.
2. Расширьте `KafkaService` методом с явным топиком либо создайте отдельный
   сервис-продюсер.
3. Опишите формат события в этом файле и в [docs/api.md](../docs/api.md), если
   событие является частью контракта.

## Метрики

| Метрика | Labels | Смысл |
|---|---|---|
| `kafka_pool_producer_send_count_total` | `name`, `topic`, `error` | отправленные события |
| `kafka_consumer_group_poll_total` | `name`, `group`, `topic`, `partition`, `is_full` | полученные сообщения |
| `kafka_consumer_group_duration_seconds` | `name`, `group`, `topic`, `error` | длительность обработки |

Имена и метки совпадают с Go-сервисом (`pkg/connections/kafka/metrics.go`),
значение `error` — `"true"`/`"false"`. Метрики отдаёт `/metrics` системного
порта. Алерты: рост доли `error="true"` и `poll_total` без роста
`duration_seconds` (консьюмер читает, но не обрабатывает) — повод смотреть логи.

## Проверка

- `docker compose up -d redpanda console` — брокер и UI;
- события видны в Redpanda Console (топик `bot-events`);
- при остановленном брокере приложение продолжает работать, в логах —
  `Kafka недоступна, аналитика отключена до перезапуска`, а `/healthz` остаётся
  `ok` (Kafka в health-check не участвует);
- консьюмер: после отправки события в топик в логах — `Событие из Kafka: ...`;
- метрики — на `http://localhost:8082/metrics`.

## Границы

- Kafka — не очередь заданий: фоновые задачи ставятся через Redis Streams
  (`src/infra/queue`), консьюмер Kafka используется для потоков событий.
- Не блокируйте HTTP-ответ или обработку апдейта ожиданием доставки в Kafka.
- Тяжёлую обработку сообщения не делайте в хендлере дольше
  `KAFKA_HANDLER_TIMEOUT_MS` (по умолчанию таймаута нет — задайте его в проде).
