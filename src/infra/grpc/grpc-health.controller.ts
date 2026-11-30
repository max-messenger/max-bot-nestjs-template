import { Controller } from '@nestjs/common'
import { GrpcMethod } from '@nestjs/microservices'
import { HEALTH_SERVING, type GrpcHealthCheckResponse } from './grpc.config'

/**
 * Стандартный gRPC Health Checking Protocol (`grpc.health.v1.Health/Check`).
 *
 * Контроллер не имеет HTTP-маршрутов: при подключении gRPC-сервера Nest
 * регистрирует его только как обработчик микросервиса, публичный API
 * (`/v1/*`) не меняется.
 *
 * Статус постоянный SERVING: если процесс отвечает на RPC, он жив; состояние
 * зависимостей (Postgres/Redis/внешние клиенты) отдаёт HTTP-проба /healthz
 * системного контура — health-протокол для этого не предназначен.
 * `Watch` не реализован (статус не меняется за время жизни процесса):
 * клиент получает UNIMPLEMENTED, k8s grpc-проба использует Check.
 */
@Controller()
export class GrpcHealthController {
  @GrpcMethod('Health', 'Check')
  check(): GrpcHealthCheckResponse {
    return { status: HEALTH_SERVING }
  }
}
