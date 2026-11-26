# Kafka

## Назначение

Kafka используется для аналитики: на каждый апдейт бота отправляется событие
`bot_update`. Бизнес-логика от доставки не зависит.

## Настройка

| Переменная | Default | Описание |
|---|---|---|
| `KAFKA_BROKERS` | `localhost:19092` | список брокеров через запятую |
| `KAFKA_CLIENT_ID` | `max-bot-nestjs-template` | client id продюсера |
| `KAFKA_ANALYTIC_TOPIC` | `bot-events` | топик событий |
| `KAFKA_DISABLED` | `false` | `true` — не подключаться вовсе |

Dev-брокер — Redpanda в `docker-compose.yaml` (внешний порт `19092`),
UI — Redpanda Console (http://localhost:19081).

## Поведение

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

## Проверка

- `docker compose up -d redpanda console` — брокер и UI;
- события видны в Redpanda Console (топик `bot-events`);
- при остановленном брокере приложение продолжает работать, в логах —
  `Kafka недоступна, аналитика отключена до перезапуска`.

## Границы

- Kafka не используется для очередей заданий: для фоновой обработки добавьте
  отдельный консьюмер и опишите его жизненный цикл.
- Не блокируйте HTTP-ответ или обработку апдейта ожиданием доставки в Kafka.
