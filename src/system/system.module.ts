import { type DynamicModule, Module, type Provider } from '@nestjs/common'
import { TerminusModule } from '@nestjs/terminus'
import { BUILD_INFO, type BuildInfo } from './build-info'
import { HealthController } from './health.controller'
import { InfoController } from './info.controller'
import { MetricsController } from './metrics.controller'
import { SYSTEM_HEALTH_CHECKS, type SystemHealthChecks } from './system-health-checks'

export interface SystemModuleOptions {
  checks: SystemHealthChecks
  buildInfo: BuildInfo
}

/**
 * Системный контур: /healthz, /metrics, /info на отдельном порту (SYSTEM_PORT).
 *
 * Поднимается вторым Nest-контекстом (см. system.server.ts) и НЕ импортируется
 * в AppModule: публичный API не должен отдавать метрики и health-check.
 *
 * Здесь нет ни одного провайдера, владеющего соединениями: только функции-пробы
 * и метаданные сборки. Поэтому закрытие системного контура не затрагивает
 * Postgres/Redis/Kafka основного приложения.
 */
@Module({})
export class SystemModule {
  static forRoot(options: SystemModuleOptions): DynamicModule {
    const providers: Provider[] = [
      { provide: SYSTEM_HEALTH_CHECKS, useValue: options.checks },
      { provide: BUILD_INFO, useValue: options.buildInfo },
    ]

    return {
      module: SystemModule,
      imports: [TerminusModule],
      controllers: [HealthController, MetricsController, InfoController],
      providers,
    }
  }
}
