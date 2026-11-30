import { Controller, Get, Inject } from '@nestjs/common'
import {
  HealthCheck,
  HealthCheckResult,
  HealthCheckService,
  HealthIndicatorResult,
  HealthIndicatorService,
} from '@nestjs/terminus'
import { Public } from '../auth/guards/public.decorator'
import { SYSTEM_HEALTH_CHECKS, type SystemHealthChecks } from './system-health-checks'

/**
 * Health-check endpoint (/healthz системного порта):
 * проверяет доступность Postgres, Redis и внешних gRPC-сервисов.
 *
 * Пробы приходят из основного контекста как функции (SystemHealthChecks):
 * системный контур не владеет соединениями и не может их закрыть.
 */
@Controller()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly healthIndicator: HealthIndicatorService,
    @Inject(SYSTEM_HEALTH_CHECKS) private readonly checks: SystemHealthChecks,
  ) {}

  // `health` — алиас для паритета с Go-сервисом (pkg/server/system.go отдаёт
  // /health); `healthz` оставлен как k8s-конвенция и используется HEALTHCHECK.
  @Public()
  @Get(['healthz', 'health'])
  @HealthCheck()
  healthz(): Promise<HealthCheckResult> {
    const checks = [
      () => this.check('database', this.checks.checkDatabase),
      () => this.check('redis', this.checks.checkRedis),
    ]
    const { checkGrpcClients } = this.checks

    // Внешних gRPC-сервисов может не быть вовсе — тогда и пробы нет,
    // иначе /healthz показывал бы несуществующую зависимость.
    if (checkGrpcClients) {
      checks.push(() => this.check('grpc', checkGrpcClients))
    }

    return this.health.check(checks)
  }

  private async check(name: string, probe: () => Promise<void>): Promise<HealthIndicatorResult> {
    const indicator = this.healthIndicator.check(name)

    try {
      await probe()
      return indicator.up()
    } catch (error) {
      return indicator.down({ message: error instanceof Error ? error.message : String(error) })
    }
  }
}
