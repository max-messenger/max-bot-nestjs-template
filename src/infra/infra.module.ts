import { Global, Module } from '@nestjs/common'
import { PrismaModule } from './prisma/prisma.module'
import { RedisModule } from './redis/redis.module'
import { KafkaModule } from './kafka/kafka.module'

/**
 * Инфраструктурный модуль: соединения с внешними системами.
 */
@Global()
@Module({
  imports: [PrismaModule, RedisModule, KafkaModule],
  exports: [PrismaModule, RedisModule, KafkaModule],
})
export class InfraModule {}
