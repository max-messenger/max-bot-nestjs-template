import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Kafka, type Producer } from 'kafkajs'
import type { TypedConfigService } from '../../config/app.settings'

/**
 * Отправка аналитики в Kafka.
 *
 * Отказоустойчивость: если KAFKA_DISABLED=true или брокер недоступен,
 * сервис не роняет приложение, а логирует предупреждение и выключается.
 * Первое подключение — ленивое, при первом событии.
 */
@Injectable()
export class KafkaService implements OnModuleDestroy {
  private readonly logger = new Logger(KafkaService.name)
  private readonly topic: string
  private readonly brokers: string[]
  private readonly clientId: string
  private readonly disabled: boolean

  private producer?: Producer
  private connected = false
  private broken = false

  constructor(@Inject(ConfigService) config: TypedConfigService) {
    this.brokers = config.get('app.kafka.brokers', { infer: true })
    this.clientId = config.get('app.kafka.clientId', { infer: true })
    this.topic = config.get('app.kafka.analyticTopic', { infer: true })
    this.disabled = config.get('app.kafka.disabled', { infer: true })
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
    } catch (error) {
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

    const kafka = new Kafka({ clientId: this.clientId, brokers: this.brokers })
    this.producer = kafka.producer()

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
