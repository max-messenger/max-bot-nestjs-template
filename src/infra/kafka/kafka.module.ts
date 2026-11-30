import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { TypedConfigService } from '../../config/app.settings'
import { KafkaConsumerService } from './kafka-consumer.service'
import { KAFKA_CLIENT, createKafkaClient } from './kafka-client.provider'
import { KafkaMetrics } from './kafka.metrics'
import { KafkaService } from './kafka.service'

/**
 * Kafka: один kafkajs-клиент (KAFKA_CLIENT) на процесс, продюсер аналитики
 * и consumer group. Метрики — kafka_pool_* и kafka_consumer_group_*.
 */
@Module({
  providers: [
    KafkaMetrics,
    {
      provide: KAFKA_CLIENT,
      inject: [ConfigService],
      useFactory: (config: TypedConfigService) => createKafkaClient(config.get('app.kafka', { infer: true })),
    },
    KafkaService,
    KafkaConsumerService,
  ],
  exports: [KafkaService, KafkaConsumerService],
})
export class KafkaModule {}

