import { type INestApplication, type LoggerService } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { BuildInfo } from '../config/app.settings'
import { PrismaService } from '../infra/prisma/prisma.service'
import { RedisService } from '../infra/redis/redis.service'
import type { GrpcClientsService } from '../infra/grpc/grpc-clients.service'
import { SystemModule } from './system.module'
import type { SystemHealthChecks } from './system-health-checks'

export interface SystemServerOptions {
  /** Инстансы основного контекста — используются только внутри проб здоровья. */
  prisma: PrismaService
  redis: RedisService
  /** Владелец gRPC-каналов основного контекста; отсутствует, если gRPC выключен. */
  grpcClients?: Pick<GrpcClientsService, 'names' | 'pingAll'>
  buildInfo: BuildInfo
  /** Порт системного контура; 0 — свободный порт (e2e-тесты). */
  port: number
  logger?: LoggerService
}

/**
 * Пробы здоровья: `SELECT 1` в Postgres, `PING` в Redis и health-check
 * внешних gRPC-сервисов (`grpc.health.v1.Health/Check`).
 * Замыкают инстансы основного контекста — системный контур их не закрывает.
 */
export function createSystemHealthChecks(
  prisma: PrismaService,
  redis: RedisService,
  grpcClients?: Pick<GrpcClientsService, 'names' | 'pingAll'>,
): SystemHealthChecks {
  const checks: SystemHealthChecks = {
    checkDatabase: async () => {
      await prisma.$queryRawUnsafe('SELECT 1')
    },
    checkRedis: async () => {
      await redis.client.ping()
    },
  }

  // Без настроенных клиентов проба не имеет смысла: /healthz не должен
  // отчитываться о зависимости, которой нет в конфигурации.
  if (grpcClients && grpcClients.names.length > 0) {
    checks.checkGrpcClients = () => grpcClients.pingAll()
  }

  return checks
}

/**
 * Поднимает HTTP-сервер системного контура (/healthz, /metrics, /info).
 *
 * Отдельный Nest-контекст в том же процессе: соединений с Postgres/Redis/Kafka
 * и экземпляра Bot здесь нет, миграции не применяются. Закрывать нужно явно —
 * `await server.close()`: в main.ts это шаг остановки «системный контур».
 */
export async function startSystemServer(options: SystemServerOptions): Promise<INestApplication> {
  const app = await NestFactory.create(
    SystemModule.forRoot({
      checks: createSystemHealthChecks(options.prisma, options.redis, options.grpcClients),
      buildInfo: options.buildInfo,
    }),
    { logger: options.logger ?? false },
  )

  await app.listen(options.port)

  return app
}
