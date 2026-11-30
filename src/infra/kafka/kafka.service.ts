import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Kafka, Producer } from 'kafkajs'
import type { TypedConfigService } from '../../config/app.settings'
import { errorLabel } from '../../common/metrics/metrics.utils'
import { KafkaMetrics } from './kafka.metrics'
import { KAFKA_CLIENT } from './kafka-client.provider'

/**
 * Отправка аналитики в Kafka.
 *
 * Отказоустойчивость: если KAFKA_DISABLED=true или брокер недоступен,
 * сервис не роняет приложение, а логирует предупреждение и выключается.
 * Первое подключение — ленивое, при первом событии; kafkajs-клиент общий
 * с консьюмером (провайдер KAFKA_CLIENT).
 */
@Injectable()
export class KafkaService implements OnModuleDestroy {
  private readonly logger = new Logger(KafkaService.name)
  private readonly topic: string
  private readonly brokers: string[]
  private readonly name: string
  private readonly disabled: boolean

  private producer?: Producer
  private connected = false
  private broken = false

  constructor(
    @Inject(KAFKA_CLIENT) private readonly kafka: Kafka,
    @Inject(ConfigService) config: TypedConfigService,
    private readonly metrics: KafkaMetrics,
  ) {
    const settings = config.get('app.kafka', { infer: true })

    this.brokers = settings.brokers
    this.name = settings.name
    this.topic = settings.analyticTopic
    this.disabled = settings.disabled
  }

  /** Отправляет событие аналитики в настроенный топик. */
  async sendEvent(payload: Record<string, unknown>): Promise<void> {
    if (this.disabled || this.broken) {
      return
    }

    try {
      const producer = await this.getProducer()

      await producer.send({
        topic: this.topic,
        messages: [{ value: JSON.stringify({ timestamp: new Date().toISOString(), ...payload }) }],
      })

      this.metrics.producerSendTotal.inc({ name: this.name, topic: this.topic, error: errorLabel() })
    } catch (error) {
      this.metrics.producerSendTotal.inc({ name: this.name, topic: this.topic, error: errorLabel(error) })
      this.broken = true
      this.logger.warn(
        `Kafka недоступна, аналитика отключена до перезапуска: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  private async getProducer(): Promise<Producer> {
    if (this.producer) {
      return this.producer
    }

    this.producer = this.kafka.producer()

    await this.producer.connect()
    this.connected = true
    this.logger.log(`Kafka producer подключён (${this.brokers.join(', ')}), топик: ${this.topic}`)

    return this.producer
  }

  isHealthy(): boolean {
    return this.disabled || this.connected
  }

  async onModuleDestroy(): Promise<void> {
    if (this.producer && this.connected) {
      await this.producer.disconnect().catch(() => undefined)
    }
  }
}

