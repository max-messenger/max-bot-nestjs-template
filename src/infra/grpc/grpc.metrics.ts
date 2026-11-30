import { Injectable } from '@nestjs/common'
import { Counter, Histogram, register } from '@prometheus-io/client'
import { DEFAULT_HISTOGRAM_BUCKETS } from '../../common/metrics/metrics.utils'

const HANDLED_LABELS = ['target', 'grpc_type', 'grpc_service', 'grpc_method', 'grpc_code'] as const
const HANDLING_LABELS = ['target', 'grpc_type', 'grpc_service', 'grpc_method'] as const

/**
 * Переиспользует уже зарегистрированную метрику либо создаёт новую.
 *
 * Реестр prom-client глобален на процесс, а Nest-контексты создаются не раз
 * (e2e, повторные бутстрапы): повторная регистрация бросила бы ошибку. Метрика
 * с тем же именем, но чужим набором меток — тоже ошибка, но с понятным текстом,
 * а не молчаливой подменой (поэтому набор меток проверяется явно).
 */
function reuseOrRegister<T>(name: string, expected: readonly string[], create: () => T): T {
  const existing = register.getSingleMetric(name) as T | undefined

  if (!existing) {
    return create()
  }

  // labelNames есть у каждой метрики в рантайме, но не в типах prom-client —
  // узкий каст ради проверки, а не ради использования.
  const actual = (existing as unknown as { labelNames?: unknown }).labelNames

  if (!Array.isArray(actual) || expected.some((label) => !actual.includes(label))) {
    throw new Error(
      `Метрика «${name}» уже зарегистрирована с другим набором меток: ${
        Array.isArray(actual) ? actual.join(', ') : '<нет данных>'
      }`,
    )
  }

  return existing
}

/**
 * Метрики gRPC-клиента: имена и метки совпадают с grpc_prometheus
 * (`pkg/connections/grpccli/metrics.go` в Go-сервисе), дашборды Grafana
 * переносятся без правок.
 *
 * `target` — имя клиента из `GRPC_CLIENTS` (аналог пула в Go-сервисе):
 * в стандартных метках grpc_prometheus его нет, но без него не отличить
 * два внешних сервиса с одинаковыми методами.
 */
@Injectable()
export class GrpcMetrics {
  readonly clientHandledTotal: Counter<'target' | 'grpc_type' | 'grpc_service' | 'grpc_method' | 'grpc_code'>
  readonly clientHandling: Histogram<'target' | 'grpc_type' | 'grpc_service' | 'grpc_method'>

  constructor() {
    this.clientHandledTotal = reuseOrRegister('grpc_client_handled_total', HANDLED_LABELS, () =>
      new Counter({
        name: 'grpc_client_handled_total',
        help: 'Количество завершённых gRPC-вызовов внешних сервисов',
        labelNames: HANDLED_LABELS,
        registers: [register],
      }),
    )

    this.clientHandling = reuseOrRegister('grpc_client_handling_seconds', HANDLING_LABELS, () =>
      new Histogram({
        name: 'grpc_client_handling_seconds',
        help: 'Длительность gRPC-вызова внешнего сервиса',
        labelNames: HANDLING_LABELS,
        buckets: DEFAULT_HISTOGRAM_BUCKETS,
        registers: [register],
      }),
    )
  }
}
