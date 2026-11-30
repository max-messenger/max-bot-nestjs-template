import type { INestApplication, LoggerService } from '@nestjs/common'
import { buildGrpcServerOptions, type GrpcServerSettings } from './grpc.config'

/**
 * Подключение gRPC-сервера к приложению (hybrid app: HTTP + gRPC).
 *
 * Вызывать ДО `app.listen()`: Nest инициализирует микросервисы вместе с
 * приложением. Возвращает `false`, если GRPC_ADDR пуст — сервер выключен.
 */
export function connectGrpcServer(app: INestApplication, settings: GrpcServerSettings): boolean {
  const options = buildGrpcServerOptions(settings)

  if (!options) {
    return false
  }

  app.connectMicroservice(options)

  return true
}

/**
 * Запуск gRPC-сервера: после `app.listen()`, вместе с остальными фоновыми
 * потребителями, но до регистрации обработчиков сигналов.
 *
 * Ошибка пробрасывается: если gRPC включён явно (GRPC_ADDR задан), а порт
 * недоступен, это ошибка конфигурации/окружения — приложение не должно
 * стартовать «наполовину». В отличие от Kafka, gRPC-сервер принимает трафик.
 */
export async function startGrpcServer(app: INestApplication, logger: LoggerService): Promise<void> {
  await app.startAllMicroservices()
  logger.log('gRPC-сервер запущен (grpc.health.v1.Health/Check)')
}

/**
 * Остановка gRPC-сервера отдельным шагом ShutdownManager — ДО закрытия
 * основного контекста (Prisma/Redis): сервер должен перестать принимать
 * новые вызовы, пока зависимости ещё живы.
 *
 * `ServerGrpc.close()` идемпотентен и выполняет graceful shutdown
 * (tryShutdown → forceShutdown по GRPC_GRACE_PERIOD_MS), поэтому повторный
 * вызов из `app.close()` безопасен.
 */
export async function stopGrpcServer(app: INestApplication, logger: LoggerService): Promise<void> {
  for (const microservice of app.getMicroservices()) {
    await microservice.close()
  }

  logger.log('gRPC-сервер остановлен')
}
