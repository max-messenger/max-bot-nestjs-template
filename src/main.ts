import 'reflect-metadata'
import { ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { ConfigService } from '@nestjs/config'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Logger } from 'nestjs-pino'
import type { AppSettings } from './config/app.settings'
import { BotService } from './bot/bot.service'
import { applyMigrations } from './infra/prisma/migrate'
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

  app.enableShutdownHooks()

  const config = app.get(ConfigService)
  const settings = config.getOrThrow<AppSettings>('app')

  await app.listen(settings.port)
  logger.log(`HTTP API запущен: http://localhost:${settings.port} (${settings.nodeEnv})`)
}

void bootstrap()
