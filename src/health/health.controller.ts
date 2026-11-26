import { Controller, Get } from '@nestjs/common'
import {
  HealthCheck,
  HealthCheckResult,
  HealthCheckService,
  HealthIndicatorResult,
  HealthIndicatorService,
  PrismaHealthIndicator,
} from '@nestjs/terminus'
import { PrismaService } from '../infra/prisma/prisma.service'
import { RedisService } from '../infra/redis/redis.service'
import { Public } from '../auth/guards/public.decorator'

/**
 * Health-check endpoint (/healthz):
 * проверяет доступность Postgres (Prisma) и Redis (PING).
 */
@Controller()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly healthIndicator: HealthIndicatorService,
    private readonly prismaIndicator: PrismaHealthIndicator,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get('healthz')
  @HealthCheck()
  healthz(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.prismaIndicator.pingCheck('database', this.prisma),
      () => this.checkRedis(),
    ])
  }

  private async checkRedis(): Promise<HealthIndicatorResult> {
    const indicator = this.healthIndicator.check('redis')

    try {
      await this.redis.client.ping()
      return indicator.up()
    } catch (error) {
      return indicator.down({ message: error instanceof Error ? error.message : String(error) })
    }
  }
}
