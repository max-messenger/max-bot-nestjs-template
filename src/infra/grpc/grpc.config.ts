import { join } from 'node:path'
import type { GrpcOptions } from '@nestjs/microservices'
import { Transport } from '@nestjs/microservices'

/**
 * gRPC-инфраструктура: конфигурация сервера и внешних клиентов.
 *
 * Повторяет Go-сервис (`pkg/server/grpc.go` + `pkg/connections/grpccli`):
 * сервер поднимается опционально (пустой GRPC_ADDR — выключен, как nil-конфиг),
 * health-сервис реализует стандартный grpc.health.v1, клиенты создаются
 * лениво на один канал на процесс.
 */

// Парсер GRPC_CLIENTS живёт рядом с остальными env-парсерами (app.settings.ts),
// реэкспорт — чтобы домен импортировал gRPC-вещи из одного модуля.
export { parseGrpcClientTargets } from '../../config/app.settings'

/** Путь к health.proto: src/proto в тестах, dist/proto после сборки. */
export const HEALTH_PROTO_PATH = join(__dirname, '..', '..', 'proto', 'grpc', 'health', 'v1', 'health.proto')

/** Пакет и сервис стандартного health-протокола gRPC. */
export const HEALTH_PROTO_PACKAGE = 'grpc.health.v1'
export const HEALTH_SERVICE_NAME = `${HEALTH_PROTO_PACKAGE}.Health`

/**
 * Значение `HealthCheckResponse.ServingStatus.SERVING` из health.proto.
 * Клиент и сервер сравнивают числовой код: так его видят и proto-loader,
 * и любой gRPC-клиент на другом языке.
 */
export const HEALTH_SERVING = 1

/** Ответ `grpc.health.v1.Health/Check`. */
export interface GrpcHealthCheckResponse {
  status: number
}

/** Настройки gRPC-сервера (часть секции `app.grpc`). */
export interface GrpcServerSettings {
  /** Адрес вида `0.0.0.0:9000`; пусто → сервер не поднимается. */
  addr: string
  /**
   * Сколько ждать завершения активных вызовов при остановке, мс.
   * По истечении — принудительное закрытие (forceShutdown).
   */
  gracePeriodMs: number
}

/**
 * Опции микросервиса для `app.connectMicroservice`.
 * `undefined` — gRPC-сервер выключен: приложение работает как чистый HTTP API.
 */
export function buildGrpcServerOptions(settings: GrpcServerSettings): GrpcOptions | undefined {
  const addr = settings.addr.trim()

  if (!addr) {
    return undefined
  }

  return {
    transport: Transport.GRPC,
    options: {
      url: addr,
      // Массивы: к стандартному health.proto домен добавляет свои контракты.
      package: [HEALTH_PROTO_PACKAGE],
      protoPath: [HEALTH_PROTO_PATH],
      // Остановка: сначала tryShutdown (активным вызовам даётся gracePeriod),
      // затем forceShutdown — тот же порядок, что drain + Stop в Go-сервисе.
      gracefulShutdown: true,
      gracePeriod: settings.gracePeriodMs,
      loader: {
        keepCase: false,
        longs: String,
        defaults: false,
        oneofs: true,
      },
    },
  }
}
