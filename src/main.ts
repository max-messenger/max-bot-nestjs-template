import 'reflect-metadata'
import { ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { ConfigService } from '@nestjs/config'
import { SwaggerModule } from '@nestjs/swagger'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Logger } from 'nestjs-pino'
import type { AppSettings } from './config/app.settings'
import { BotService } from './bot/bot.service'
import { ShutdownManager } from './common/shutdown/shutdown.manager'
import { PrismaService } from './infra/prisma/prisma.service'
import { RedisService } from './infra/redis/redis.service'
import { applyMigrations } from './infra/prisma/migrate'
import { BgTaskerService } from './infra/bgtasker/bg-tasker.service'
import { KafkaConsumerService } from './infra/kafka/kafka-consumer.service'
import { QueueService } from './infra/queue/queue.service'
import { startSystemServer } from './system/system.server'
import { shutdownTelemetry } from './telemetry/register'
import { buildOpenApiDocument, SWAGGER_PATH } from './openapi'
import { connectGrpcServer, startGrpcServer, stopGrpcServer } from './infra/grpc/grpc.bootstrap'
import { GrpcClientsService } from './infra/grpc/grpc-clients.service'
import { AppModule } from './app.module'

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true })

  const logger = app.get(Logger)
  app.useLogger(logger)

  // CORS для локальной разработки мини-аппа (localhost:3000 → localhost:8080).
  // API защищён JWT; в проде мини-апп ходит через домен Max (same-origin).
  app.enableCors()

  // Валидация тел запросов по DTO (class-validator). transform нужен для @Type(() => Number);
  // whitelist отбрасывает поля, не описанные в DTO.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))

  logger.log('Применение миграций БД...')
  try {
    await applyMigrations()
    logger.log('Миграции БД применены')
  } catch (error) {
    logger.error(
      'Миграции БД не применены — приложение не стартует',
      error instanceof Error ? error.stack : String(error),
    )
    // Даём буферу сброситься.
    await new Promise((resolve) => setTimeout(resolve, 200))
    // Закрываем соединения (prisma/redis/kafka)
    await Promise.race([app.close(), new Promise((resolve) => setTimeout(resolve, 3_000))])
    process.exit(1)
  }

  // Webhook-обработчик бота: обязательно ДО body-parser —
  // либа читает raw body из стрима.
  const botService = app.get(BotService)
  app.use(botService.webhookMiddleware)

  const config = app.get(ConfigService)
  const settings = config.getOrThrow<AppSettings>('app')

  // gRPC-сервер подключается до listen: Nest инициализирует микросервисы
  // вместе с приложением. Пустой GRPC_ADDR — gRPC выключен (только HTTP).
  const grpcEnabled = connectGrpcServer(app, settings.grpc)

  // Swagger UI (/docs) — только в dev: в проде контракт отдаётся артефактом
  // docs/openapi.json (make docs), а живой UI на публичном порту не нужен.
  if (settings.nodeEnv === 'development') {
    SwaggerModule.setup(SWAGGER_PATH, app, buildOpenApiDocument(app, settings.build.version))
    logger.log(`Swagger UI: http://localhost:${settings.port}/${SWAGGER_PATH}`)
  }

  await app.listen(settings.port)
  logger.log(`HTTP API запущен: http://localhost:${settings.port} (${settings.nodeEnv})`)

  // gRPC-сервер: принимает трафик, поэтому его ошибка фатальна (в отличие от Kafka).
  if (grpcEnabled) {
    await startGrpcServer(app, logger)
    // Триммим: buildGrpcServerOptions режет пробелы, лог должен совпадать с реальностью.
    logger.log(`gRPC API запущен на ${settings.grpc.addr.trim()}`)
  }

  // Системный контур (health/metrics/info) — отдельный порт и Nest-контекст.
  // Соединения с Postgres/Redis переиспользуются: инстансы передаём в SystemModule.
  const systemServer = await startSystemServer({
    prisma: app.get(PrismaService),
    redis: app.get(RedisService),
    grpcClients: app.get(GrpcClientsService),
    buildInfo: settings.build,
    port: settings.systemPort,
    logger,
  })
  logger.log(`Системный контур: http://localhost:${settings.systemPort} (/healthz, /metrics, /info)`)

  // Kafka-консьюмер: подписки регистрируют модули домена.
  // Стартуем после миграций и HTTP: недоступность брокера не должна мешать
  // обслуживать запросы — Kafka здесь некритичная инфраструктура.
  const kafkaConsumer = app.get(KafkaConsumerService)
  try {
    await kafkaConsumer.start()
  } catch (error) {
    logger.error(
      `Kafka-консьюмер не запущен (сервис продолжает работать): ${
        error instanceof Error ? error.message : String(error)
      }`,
      error instanceof Error ? error.stack : undefined,
    )
  }

  // Очередь на Redis Streams: тоже после миграций (хендлеры работают с БД).
  // Ошибки по отдельным стримам логирует сам сервис — публикация продолжает работать.
  const queue = app.get(QueueService)
  await queue.start()

  const bgTasker = app.get(BgTaskerService)

  // Graceful shutdown: единая последовательность и общий бюджет на всю остановку
  // (SHUTDOWN_TIMEOUT_MS): каждый шаг получает остаток бюджета, но не меньше
  // 1000 мс. enableShutdownHooks здесь не используется — он закрывает контекст
  // параллельно с обработчиком сигнала, и Redis мог бы исчезнуть под ещё
  // работающими хендлерами очереди.
  //
  // Порядок важен: сначала перестаём брать новую работу, потом закрываем
  // служебный контур, затем основной контекст (Prisma/Redis/Kafka-продюсер),
  // последним — сброс буфера спанов.
  const shutdown = new ShutdownManager(settings.shutdown.timeoutMs, logger)
  shutdown.register('очередь', () => queue.stop())
  shutdown.register('kafka-консьюмер', () => kafkaConsumer.stop())
  shutdown.register('фоновые задачи', () => bgTasker.stop())
  shutdown.register('gRPC-сервер', () => (grpcEnabled ? stopGrpcServer(app, logger) : undefined))
  shutdown.register('системный контур', () => systemServer.close())
  shutdown.register('основной контекст', () => app.close())
  shutdown.register('телеметрия OTel', () => shutdownTelemetry())

  const onSignal = (signal: NodeJS.Signals): void => {
    logger.log(`Получен ${signal}: останавливаемся`)
    void shutdown.shutdown().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error(
          `Остановка завершилась с ошибкой: ${error instanceof Error ? error.message : String(error)}`,
          error instanceof Error ? error.stack : undefined,
        )
        process.exit(1)
      },
    )
  }

  process.once('SIGTERM', onSignal)
  process.once('SIGINT', onSignal)
}

void bootstrap()
