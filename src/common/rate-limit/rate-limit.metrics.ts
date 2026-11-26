import { Injectable } from '@nestjs/common'
import { Counter, Histogram, register } from '@prometheus-io/client'

/**
 * Метрики rate limiter (тот же глобальный реестр @prometheus-io/client, что и у
 * остальных метрик, экспортируются на /metrics через MetricsController).
 */
@Injectable()
export class RateLimitMetrics {
  readonly actionsTotal: Counter<'action'>
  readonly exceedTotal: Counter<'action'>
  readonly failsTotal: Counter<'action'>
  readonly duration: Histogram<'action'>

  constructor() {
    this.actionsTotal = new Counter({
      name: 'rate_limiter_actions_total',
      help: 'Запросов через rate limiter по action',
      labelNames: ['action'] as const,
      registers: [register],
    })
    this.exceedTotal = new Counter({
      name: 'rate_limiter_exceed_total',
      help: 'Запросов, отклонённых по лимиту, по action',
      labelNames: ['action'] as const,
      registers: [register],
    })
    this.failsTotal = new Counter({
      name: 'rate_limiter_fails_total',
      help: 'Сбоев Redis (fail-open) по action',
      labelNames: ['action'] as const,
      registers: [register],
    })
    this.duration = new Histogram({
      name: 'rate_limiter_action_duration_seconds',
      help: 'Длительность операции rate limiter по action',
      labelNames: ['action'] as const,
      registers: [register],
    })
  }
}
