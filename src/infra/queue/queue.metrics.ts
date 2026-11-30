import { Injectable } from '@nestjs/common'
import { Counter, Histogram, register } from '@prometheus-io/client'

/**
 * Метрики очереди на Redis Streams. Имена и метки совпадают с Go-сервисом
 * (`pkg/queue/metrics.go`), поэтому дашборды применимы без правок. Исключение —
 * наборы бакетов гистограмм: они свои (лаг измеряется до 15 минут), иначе
 * `prometheus.DefBuckets` с верхней границей 10 с срезал бы квантили лага.
 *
 * `error` — `"true"`/`"false"`, `operation` — что именно сломалось
 * (`read`, `reclaim`, `ack`, `renew`, `decode`, `handler`).
 */
@Injectable()
export class QueueMetrics {
  readonly publishedTotal: Counter<'stream' | 'error'>
  readonly processedTotal: Counter<'stream' | 'group' | 'error'>
  readonly errorsTotal: Counter<'stream' | 'group' | 'operation'>
  readonly reclaimedTotal: Counter<'stream' | 'group'>
  readonly handlerDuration: Histogram<'stream' | 'group'>
  readonly messageLag: Histogram<'stream' | 'group'>

  constructor() {
    this.publishedTotal = new Counter({
      name: 'redis_queue_published_total',
      help: 'Попытки публикации в стрим',
      labelNames: ['stream', 'error'] as const,
      registers: [register],
    })
    this.processedTotal = new Counter({
      name: 'redis_queue_processed_total',
      help: 'Вызовы хендлера по результату',
      labelNames: ['stream', 'group', 'error'] as const,
      registers: [register],
    })
    this.errorsTotal = new Counter({
      name: 'redis_queue_errors_total',
      help: 'Ошибки консьюмера по операции',
      labelNames: ['stream', 'group', 'operation'] as const,
      registers: [register],
    })
    this.reclaimedTotal = new Counter({
      name: 'redis_queue_reclaimed_total',
      help: 'Сообщения, переданные на повторную обработку (XAUTOCLAIM)',
      labelNames: ['stream', 'group'] as const,
      registers: [register],
    })
    this.handlerDuration = new Histogram({
      name: 'redis_queue_handler_duration_seconds',
      help: 'Длительность выполнения хендлера',
      labelNames: ['stream', 'group'] as const,
      buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 2.5, 5, 10, 30],
      registers: [register],
    })
    this.messageLag = new Histogram({
      name: 'redis_queue_message_lag_seconds',
      help: 'Возраст сообщения к началу обработки',
      labelNames: ['stream', 'group'] as const,
      buckets: [0.01, 0.1, 0.5, 1, 5, 10, 30, 60, 300, 900],
      registers: [register],
    })
  }
}
