import { Injectable } from '@nestjs/common'
import { Counter, Histogram, register } from '@prometheus-io/client'
import { DEFAULT_HISTOGRAM_BUCKETS, errorLabel } from '../../common/metrics/metrics.utils'

/**
 * Действие над объектом: метка `action` в метриках.
 * Набор совпадает с Go-сервисом (`internal/app/clients/s3`): upload, download,
 * delete. Подпись presigned URL запросов не делает, поэтому не измеряется.
 */
export type S3Action = 'upload' | 'download' | 'delete'

/**
 * Метрики S3: имена и наборы меток совпадают с Go-сервисом
 * (`internal/app/clients/s3/metrics.go`), дашборды переносятся без правок.
 *
 * `error` — строки `"true"`/`"false"`, а не текст ошибки: иначе кардинальность
 * метрики растёт от каждого уникального сообщения SDK.
 */
@Injectable()
export class S3Metrics {
  readonly requestsTotal: Counter<'action' | 'error'>
  readonly requestDuration: Histogram<'action'>

  constructor() {
    this.requestsTotal = new Counter({
      name: 's3_requests_total',
      help: 'Количество запросов к S3',
      labelNames: ['action', 'error'] as const,
      registers: [register],
    })
    this.requestDuration = new Histogram({
      name: 's3_request_duration_seconds',
      help: 'Длительность запросов к S3',
      labelNames: ['action'] as const,
      buckets: DEFAULT_HISTOGRAM_BUCKETS,
      registers: [register],
    })
  }

  /** Учитывает один запрос: счётчик с признаком ошибки и гистограмму. */
  observe(action: S3Action, durationSeconds: number, error?: unknown): void {
    this.requestsTotal.inc({ action, error: errorLabel(error) })
    this.requestDuration.observe({ action }, durationSeconds)
  }
}
