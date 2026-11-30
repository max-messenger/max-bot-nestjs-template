import { Global, Module } from '@nestjs/common'
import { BgTaskerModule } from './bgtasker/bgtasker.module'
import { GrpcModule } from './grpc/grpc.module'
import { PrismaModule } from './prisma/prisma.module'
import { RedisModule } from './redis/redis.module'
import { KafkaModule } from './kafka/kafka.module'
import { QueueModule } from './queue/queue.module'
import { S3Module } from './s3/s3.module'

/**
 * Инфраструктурный модуль: соединения с внешними системами и фоновые пулы.
 *
 * Владельцы соединений (единственные на процесс): PrismaService, RedisService,
 * KafkaService + KAFKA_CLIENT, QueueService, S3Service, GrpcClientsService.
 */
@Global()
@Module({
  imports: [PrismaModule, RedisModule, KafkaModule, QueueModule, S3Module, GrpcModule, BgTaskerModule],
  exports: [PrismaModule, RedisModule, KafkaModule, QueueModule, S3Module, GrpcModule, BgTaskerModule],
})
export class InfraModule {}


