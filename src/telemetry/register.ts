/**
 * Инициализация OpenTelemetry — preload-модуль.
 *
 * Загружается ДО приложения:
 *   node --require ./dist/telemetry/register.js dist/main.js
 * (см. scripts start/start:prod/start:dev и CMD в Dockerfile).
 *
 * Почему отдельный entry, а не импорт в main.ts: инструментации подменяют
 * модули (http, express, pg, ioredis, kafkajs, pino) на этапе их загрузки.
 * Если SDK поднять после `require('@nestjs/core')`, часть библиотек уже
 * загружена и спаны по ним не появятся.
 */
import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc'
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis'
import { KafkaJsInstrumentation } from '@opentelemetry/instrumentation-kafkajs'
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core'
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg'
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler } from '@opentelemetry/sdk-trace'
import {
  ATTR_DEPLOYMENT_ENVIRONMENT_NAME,
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions'
import { resolveTelemetryConfig } from './telemetry.config'

const config = resolveTelemetryConfig(process.env)

let sdk: NodeSDK | undefined

if (config.enabled) {
  if (process.env.OTEL_DEBUG === 'true') {
    diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.INFO)
  }

  sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: config.serviceName,
      [ATTR_SERVICE_VERSION]: config.serviceVersion,
      [ATTR_DEPLOYMENT_ENVIRONMENT_NAME]: process.env.NODE_ENV ?? 'development',
    }),
    // ParentBased + ratio: внешний трейс (заголовок traceparent) сохраняется
    // целиком, собственные трейсы сэмплируются с заданной долей.
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(config.samplerArg) }),
    spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter({ url: config.endpoint }) })],
    // Tempo принимает только OTLP-трассы (4317). Если оставить эти опции
    // незаданными, NodeSDK дополнительно поднимет OTLP-экспортёры метрик и
    // логов на 4318: экспорт уходит в никуда, а их shutdown ретраится и не
    // завершается — шаг «телеметрия OTel» съедал весь бюджет остановки (10 с).
    // Пустые списки отключают эти пайплайны (см. create-from-env в sdk-node);
    // метрики отдаёт Prometheus, логи — stdout.
    metricReaders: [],
    logRecordProcessors: [],
    instrumentations: [
      // /metrics скрейпит Prometheus раз в секунду — спаны по нему только шумят.
      // /healthz остаётся инструментированным: по нему проверяется сквозная
      // доставка спанов в Tempo.
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request) => (request.url ?? '').startsWith('/metrics'),
      }),
      new ExpressInstrumentation(),
      new NestInstrumentation(),
      // trace_id/span_id/trace_flags добавляются в каждую запись pino.
      new PinoInstrumentation(),
      new PgInstrumentation(),
      new IORedisInstrumentation(),
      new KafkaJsInstrumentation(),
    ],
  })

  try {
    sdk.start()
  } catch (error) {
    // Коллектор может быть недоступен: приложение обязано работать и без трасс.
    console.error('OTel: не удалось запустить SDK, трассировка отключена', error)
    sdk = undefined
  }
}

/**
 * Останавливает SDK и сбрасывает буфер спанов.
 * Вызывается из main.ts последним шагом graceful shutdown.
 */
export async function shutdownTelemetry(): Promise<void> {
  const current = sdk

  if (!current) {
    return
  }

  sdk = undefined

  try {
    await current.shutdown()
  } catch (error) {
    console.error('OTel: ошибка при остановке SDK', error)
  }
}
