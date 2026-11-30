import { Controller, Get, Res } from '@nestjs/common'
import { collectDefaultMetrics, register } from '@prometheus-io/client'
import type { Response } from 'express'
import { Public } from '../auth/guards/public.decorator'

/** Имя одной из default-метрик: признак, что collectDefaultMetrics уже вызван. */
const PROCESS_METRIC = 'process_cpu_user_seconds_total'

/**
 * Экспорт Prometheus-метрик (системный порт).
 * Counter'ы из @prometheus-io/client регистрируются в глобальном реестре
 * (см. bot-metrics.ts, rate-limit.metrics.ts, http-metrics.ts) и отдаются здесь.
 */
@Controller()
export class MetricsController {
  constructor() {
    // Реестр prom-client глобальный на процесс, а приложение может быть
    // создано несколько раз (основной контекст + системный, e2e-тесты):
    // повторный collectDefaultMetrics бросил бы ошибку о дубликате метрики.
    if (!register.getSingleMetric(PROCESS_METRIC)) {
      collectDefaultMetrics()
    }
  }

  @Public()
  @Get('metrics')
  async metrics(@Res() response: Response): Promise<void> {
    response.setHeader('Content-Type', register.contentType)
    response.send(await register.metrics())
  }
}
