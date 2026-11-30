import { Module } from '@nestjs/common'
import { GrpcHealthController } from './grpc-health.controller'
import { GrpcClientsService } from './grpc-clients.service'
import { GrpcMetrics } from './grpc.metrics'

/**
 * gRPC: health-сервис (grpc.health.v1) и клиенты внешних сервисов.
 *
 * Модуль экспортируется из InfraModule: у приложения ровно один владелец
 * каналов к внешним gRPC-сервисам (GrpcClientsService) — по аналогии с
 * PrismaService/RedisService. Домен не создаёт свои клиенты.
 *
 * gRPC-сервер подключается в main.ts (`connectGrpcServer`), а не здесь:
 * сервер — часть транспорта приложения, а не провайдер.
 */
@Module({
  controllers: [GrpcHealthController],
  providers: [GrpcMetrics, GrpcClientsService],
  exports: [GrpcMetrics, GrpcClientsService],
})
export class GrpcModule {}
