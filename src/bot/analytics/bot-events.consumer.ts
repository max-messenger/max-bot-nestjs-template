import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { TypedConfigService } from '../../config/app.settings'
import { KafkaConsumerService, type KafkaIncomingMessage } from '../../infra/kafka/kafka-consumer.service'

/**
 * Пример подписчика Kafka: читает события аналитики, которые `BotService`
 * отправляет в `KAFKA_ANALYTIC_TOPIC`, и пишет их в debug-лог.
 *
 * Показывает минимальный путь «подписка → старт → хендлер». В реальном сервисе
 * вместо логирования — бизнес-логика (запись в БД, агрегаты, уведомления);
 * хендлер должен быть идемпотентным: доставка at-least-once, после рестарта
 * консьюмера сообщение может прийти повторно.
 */
@Injectable()
export class BotEventsConsumer implements OnModuleInit {
  private readonly logger = new Logger(BotEventsConsumer.name)
  private readonly topic: string

  constructor(
    @Inject(ConfigService) config: TypedConfigService,
    private readonly consumer: KafkaConsumerService,
  ) {
    this.topic = config.get('app.kafka.analyticTopic', { infer: true })
  }

  onModuleInit(): void {
    // Подписка синхронная, соединение откроет KafkaConsumerService.start()
    // в main.ts — после миграций, чтобы хендлеры работали с готовой БД.
    this.consumer.subscribe(this.topic, (message) => this.handle(message))
  }

  /** Хендлер: разбирает событие и логирует его тип. */
  private handle(message: KafkaIncomingMessage): void {
    if (!message.value) {
      return
    }

    try {
      const event = JSON.parse(message.value) as {
        event?: string
        update_type?: string
        user_id?: number | null
      }

      this.logger.debug(
        `Событие из Kafka: ${event.event ?? 'unknown'} (update_type=${event.update_type ?? '-'}, ` +
          `user_id=${event.user_id ?? '-'})`,
      )
    } catch (error) {
      // Битое сообщение не ретраим: повтор не исправит payload, а партиция
      // встанет. Ошибка остаётся в логах; надёжнее — DLQ-топик.
      this.logger.warn(
        `Kafka: пропущено нечитаемое событие ${message.topic}[${message.partition}]@${message.offset}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}
