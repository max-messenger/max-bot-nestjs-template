/**
 * Настройки OTel-трассировки.
 *
 * `register.ts` загружается через `node --require` до инициализации Nest, поэтому
 * конфиг читается из `process.env` напрямую: ConfigModule к этому моменту ещё не
 * создан. Те же значения отдаёт `app.telemetry` (см. app.settings.ts), чтобы
 * документация и /info не расходились с реальным рантаймом.
 */
export interface TelemetryConfig {
  /** Приём спанов в коллектор (Tempo). false — трассировка полностью выключена. */
  enabled: boolean
  /** OTLP/gRPC endpoint коллектора; Tempo принимает OTLP на 4317. */
  endpoint: string
  /** Доля сэмплируемых трейсов, 0..1. */
  samplerArg: number
  serviceName: string
  /** Версия сервиса в спанах — берётся из APP_VERSION (build-args Docker). */
  serviceVersion: string
}

export const DEFAULT_OTEL_ENDPOINT = 'http://localhost:4317'
export const DEFAULT_OTEL_SAMPLER_ARG = 0.1
export const DEFAULT_OTEL_SERVICE_NAME = 'max-bot-nestjs-template'
export const DEFAULT_OTEL_SERVICE_VERSION = 'dev'

/** 'true'/'1' — включено; всё остальное (включая отсутствие переменной) — выключено. */
function parseEnabled(value: string | undefined): boolean {
  return value === 'true' || value === '1'
}

/**
 * Доля сэмплирования: вне диапазона 0..1 и нечисловые значения трактуем как
 * дефолт, а не как ошибку — телеметрия не должна ронять приложение.
 */
export function resolveSamplerArg(value: string | undefined): number {
  if (value === undefined || value.trim() === '') {
    return DEFAULT_OTEL_SAMPLER_ARG
  }

  const parsed = Number(value)

  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_OTEL_SAMPLER_ARG
  }

  return Math.min(parsed, 1)
}

/** Собирает конфиг трассировки из окружения (см. .env.example и env.validation.ts). */
export function resolveTelemetryConfig(env: Record<string, string | undefined>): TelemetryConfig {
  return {
    enabled: parseEnabled(env.OTEL_ENABLED),
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || DEFAULT_OTEL_ENDPOINT,
    samplerArg: resolveSamplerArg(env.OTEL_TRACES_SAMPLER_ARG),
    serviceName: env.OTEL_SERVICE_NAME?.trim() || DEFAULT_OTEL_SERVICE_NAME,
    serviceVersion: env.APP_VERSION?.trim() || DEFAULT_OTEL_SERVICE_VERSION,
  }
}
