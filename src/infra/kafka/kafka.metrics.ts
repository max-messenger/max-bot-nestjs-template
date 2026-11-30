import { Injectable } from '@nestjs/common'
import { Counter, Histogram, register } from '@prometheus-io/client'
import { DEFAULT_HISTOGRAM_BUCKETS, errorLabel } from '../../common/metrics/metrics.utils'

export { errorLabel }

/**
 * Метрики Kafka: имена и наборы меток совпадают с Go-сервисом
 * (`pkg/connections/kafka/metrics.go`), дашборды переносятся без правок.
 *
 * `name` — имя пула (в шаблоне совпадает с `KAFKA_CLIENT_ID`), `group` — id
 * consumer group, `partition`/`is_full` — диагностика опроса партиций.
 */
@Injectable()
export class KafkaMetrics {
  readonly producerSendTotal: Counter<'name' | 'topic' | 'error'>
  readonly consumerGroupPollTotal: Counter<'name' | 'group' | 'topic' | 'partition' | 'is_full'>
  readonly consumerGroupHandle: Histogram<'name' | 'group' | 'topic' | 'error'>

  constructor() {
    this.producerSendTotal = new Counter({
      name: 'kafka_pool_producer_send_count_total',
      help: 'Количество сообщений, отправленных в Kafka',
      labelNames: ['name', 'topic', 'error'] as const,
      registers: [register],
    })
    this.consumerGroupPollTotal = new Counter({
      name: 'kafka_consumer_group_poll_total',
      help: 'Количество сообщений, полученных из партиции',
      labelNames: ['name', 'group', 'topic', 'partition', 'is_full'] as const,
      registers: [register],
    })
    this.consumerGroupHandle = new Histogram({
      name: 'kafka_consumer_group_duration_seconds',
      help: 'Длительность обработки одного сообщения consumer group',
      labelNames: ['name', 'group', 'topic', 'error'] as const,
      buckets: DEFAULT_HISTOGRAM_BUCKETS,
      registers: [register],
    })
  }
}
