# Очередь (Redis Streams)

Фоновые задачи: публикация сообщений в стрим и обработка consumer group.
Порт `pkg/queue` Go-сервиса — семантика, ack-режимы и метрики совпадают.

Компоненты (`src/infra/queue/`):

| Файл | Роль |
|---|---|
| `queue.service.ts` | публикация (`publish`), регистрация подписок, старт/стоп |
| `stream.consumer.ts` | цикл XREADGROUP/XAUTOCLAIM, ack-режимы, heartbeat, таймаут |
| `ownership.script.ts` | Lua: XACK/XCLAIM только своим консьюмером |
| `stream.carrier.ts` | перенос trace-контекста в полях записи |
| `queue.metrics.ts` | метрики `redis_queue_*` |

## Использование

Подписка регистрируется в модуле домена (до старта), чтение запускает `main.ts`
после миграций:

```ts
@Injectable()
export class EmailQueueRegistrar implements OnModuleInit {
  constructor(private readonly queue: QueueService) {}

  onModuleInit(): void {
    this.queue.subscribe('emails', (message) => this.send(message.payload), { concurrency: 4 })
  }
}
```

Публикация:

```ts
await this.queue.publish('emails', JSON.stringify({ to: 'user', template: 'welcome' }))
```

Payload — строка или `Buffer`: сериализацию и версионирование формата держит домен.
Транспорт читает и пишет запись как UTF-8, поэтому бинарные данные в `Buffer`
повреждаются при чтении — передавайте их base64-строкой.
Вместе с payload в запись попадает `traceparent` — спаны консьюмера связаны
с запросом, который поставил задачу.

## Ack-режимы (`QUEUE_ACK_MODE`)

| Режим | XACK | Когда использовать |
|---|---|---|
| `on_success` (default) | после успешного хендлера | обычные задачи: ошибка → повторная доставка |
| `after_handle` | после хендлера, даже с ошибкой | «хотя бы раз попробовали» — метрики, best-effort |
| `before_handle` | до хендлера | at-most-once: дубли недопустимы, потеря допустима |

При `on_success` сообщение с ошибкой остаётся в PEL и будет перехвачено по
`XAUTOCLAIM` (через `QUEUE_RECLAIM_IDLE_MS` простоя) — возможно, другим
инстансом. Поэтому хендлер должен быть **идемпотентным**.

## Гарантии и механика

- `concurrency` — сколько хендлеров выполняется параллельно в процессе;
  слоты занимаются **до** чтения, поэтому забранные сообщения не «истекают»
  в локальной очереди.
- `XAUTOCLAIM` раз в `QUEUE_RECLAIM_INTERVAL_MS` возвращает в работу сообщения
  упавших инстансов (at-least-once).
- Пока хендлер работает, heartbeat раз в `QUEUE_RECLAIM_IDLE_MS / 3` продлевает
  владение. Потеря владения отменяет хендлер (`signal` в контексте) и сообщение
  не подтверждается — иначе можно было бы подтвердить чужую доставку.
- `QUEUE_HANDLER_TIMEOUT_MS` > 0 ограничивает обработку: по таймауту хендлер
  получает `signal.aborted`, сообщение не подтверждается.
- `stop()` перестаёт брать новые сообщения, отменяет активные хендлеры (как
  отмена контекста при shutdown в Go) и ждёт их не дольше
  `SHUTDOWN_TIMEOUT_MS`; отменённые сообщения не подтверждаются и вернутся по
  `XAUTOCLAIM`. Внешние вызовы в хендлере должны уважать `signal`.
- `XREADGROUP BLOCK` идёт по отдельному соединению (`duplicate()` от общего
  клиента): блокировка держит соединение, а XACK/XADD — нет.
- Ошибка Redis в чтении логируется и повторяется через 500 мс; цикл не падает.

## Ограничения

- Стрим не обрезается (`XDEL`/`MAXLEN` не используются): история растёт. Для
  очереди задач это осознанный выбор (как в Go-реализации) — чистите стрим
  `XTRIM` по расписанию или задайте политику ретенции в Redis.
- Сообщение без поля `payload` не подтверждается (не теряется, но требует
  разбора через `XPENDING`); смотрите `redis_queue_errors_total{operation="decode"}`.
- Это не Kafka: порядок гарантирован в пределах стрима, партиций нет.
  Для потоков событий используйте [Kafka](kafka.md).

## Конфигурация

| Переменная | Default | Описание |
|---|---|---|
| `QUEUE_PREFIX` | — | префикс имён стримов (поверх `REDIS_KEY_PREFIX`) |
| `QUEUE_GROUP` | `workers` | consumer group по умолчанию |
| `QUEUE_ACK_MODE` | `on_success` | `on_success` / `after_handle` / `before_handle` |
| `QUEUE_CONCURRENCY` | `1` | параллельных хендлеров |
| `QUEUE_BATCH_SIZE` | `0` | размер пачки чтения (`0` → `QUEUE_CONCURRENCY`) |
| `QUEUE_BLOCK_TIMEOUT_MS` | `1000` | ожидание в `XREADGROUP BLOCK` |
| `QUEUE_HANDLER_TIMEOUT_MS` | `0` | таймаут хендлера (`0` — без) |
| `QUEUE_RECLAIM_INTERVAL_MS` | `10000` | период скана PEL |
| `QUEUE_RECLAIM_IDLE_MS` | `60000` | «простой» до перехвата сообщения |
| `QUEUE_START_ID` | `0` | с какого ID создавать группу (`$` — только новые) |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | общий бюджет остановки: сколько ждать активные хендлеры (остаток бюджета шага) |

Значения по умолчанию повторяют Go-реализацию (`pkg/queue/config.go`).
Настройки конкретного стрима переопределяются третьим аргументом `subscribe`.

## Метрики

| Метрика | Labels |
|---|---|
| `redis_queue_published_total` | `stream`, `error` |
| `redis_queue_processed_total` | `stream`, `group`, `error` |
| `redis_queue_errors_total` | `stream`, `group`, `operation` (`read`/`reclaim`/`ack`/`renew`/`decode`/`handler`) |
| `redis_queue_reclaimed_total` | `stream`, `group` |
| `redis_queue_handler_duration_seconds` | `stream`, `group` |
| `redis_queue_message_lag_seconds` | `stream`, `group` |

Алерты: растёт `message_lag_seconds` → не хватает консьюмеров;
`errors_total{operation="renew"}` → хендлеры дольше `reclaim_idle`;
`reclaimed_total` растёт → инстансы падают или падают хендлеры.

Имена и метки совпадают с Go-сервисом, бакеты гистограмм — нет: `handler_duration`
размечен до 30 с, `message_lag` — до 900 с (лаг очереди измеряется минутами, а
`prometheus.DefBuckets` обрезал бы его на 10 с). Гистограммы несовместимы с Go по
набору бакетов, поэтому сравнивайте квантили, а не «сырые» серии.

## Проверка

```bash
redis-cli XINFO STREAM emails        # длина стрима и группы
redis-cli XPENDING emails workers    # что висит в PEL
redis-cli XAUTOCLAIM emails workers 0 0-0  # ручной перехват (осторожно)
```

- `make test` — юнит-тесты (`src/infra/queue/*.spec.ts`);
- e2e не требуют очереди: `start()` не вызывается без подписок.
