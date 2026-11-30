import { Injectable } from '@nestjs/common'
import { Gauge, Histogram, register } from '@prometheus-io/client'
import { DEFAULT_HISTOGRAM_BUCKETS } from '../../common/metrics/metrics.utils'

/**
 * Метрики пула фоновых задач. Имена и метки — как в Go-сервисе
 * (`pkg/bgtasker/metrics.go`): `name` — имя пула в очереди, `action` — имя
 * пула в гистограмме (историческое имя метки в Go, сохранено для дашбордов).
 */
@Injectable()
export class BgTaskerMetrics {
  readonly queueSize: Gauge<'name'>
  readonly taskDuration: Histogram<'action'>

  constructor() {
    this.queueSize = new Gauge({
      name: 'bg_tasker_queue_size',
      help: 'Сколько задач ждёт воркеров',
      labelNames: ['name'] as const,
      registers: [register],
    })
    this.taskDuration = new Histogram({
      name: 'bg_tasker_task_duration_seconds',
      help: 'Длительность выполнения фоновой задачи',
      labelNames: ['action'] as const,
      buckets: DEFAULT_HISTOGRAM_BUCKETS,
      registers: [register],
    })
  }
}
