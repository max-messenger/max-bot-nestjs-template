import { Injectable } from '@nestjs/common'
import { Counter, Histogram, register } from '@prometheus-io/client'

/**
 * Метрики HTTP-слоя (глобальный реестр @prometheus-io/client,
 * экспортируются на /metrics системного порта).
 *
 * `pattern` — шаблон маршрута (`/v1/orders/:id`), а не реальный URL:
 * иначе кардинальность метрики растёт от каждого id в пути.
 *
 * Имя меток и метрик совпадает с Go-сервисом (`pkg/http/middlewares/metrics.go`):
 * дашборды Grafana из него строятся на `by (pattern)` и работают без правок.
 */
@Injectable()
export class HttpMetrics {
  readonly requestsTotal: Counter<'method' | 'pattern' | 'status'>
  readonly requestDuration: Histogram<'method' | 'pattern'>

  constructor() {
    this.requestsTotal = new Counter({
      name: 'http_requests_total',
      help: 'Количество HTTP-запросов по методу, маршруту и коду ответа',
      labelNames: ['method', 'pattern', 'status'] as const,
      registers: [register],
    })
    this.requestDuration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'Длительность обработки HTTP-запроса в секундах',
      labelNames: ['method', 'pattern'] as const,
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [register],
    })
  }

  observe(method: string, pattern: string, status: number, seconds: number): void {
    this.requestsTotal.inc({ method, pattern, status: String(status) })
    this.requestDuration.observe({ method, pattern }, seconds)
  }
}
