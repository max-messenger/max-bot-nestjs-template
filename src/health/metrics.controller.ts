import { Controller, Get, Res } from '@nestjs/common'
import { collectDefaultMetrics, register } from '@prometheus-io/client'
import type { Response } from 'express'
import { Public } from '../auth/guards/public.decorator'

/**
 * Экспорт Prometheus-метрик.
 * Counter'ы из @prometheus-io/client регистрируются в глобальном реестре
 * (см. bot-metrics.ts, rate-limit.metrics.ts) и отдаются здесь одним ответом.
 */
@Controller()
export class MetricsController {
  constructor() {
    // Стандартные nodejs_/process_ метрики — глобальный реестр, один раз на процесс
    collectDefaultMetrics()
  }
  @Public()
  @Get('metrics')
  async metrics(@Res() response: Response): Promise<void> {
    response.setHeader('Content-Type', register.contentType)
    response.send(await register.metrics())
  }
}
