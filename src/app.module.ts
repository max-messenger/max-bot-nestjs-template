import { Module } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import { AppConfigModule } from './config/config.module'
import { LoggerModule } from './logger/logger.module'
import { InfraModule } from './infra/infra.module'
import { AuthModule } from './auth/auth.module'
import { TodoModule } from './todo/todo.module'
import { BotModule } from './bot/bot.module'
import { HealthModule } from './health/health.module'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'
import { RateLimitModule } from './common/rate-limit/rate-limit.module'

/**
 * Корневой модуль приложения: один сервис = REST API /v1/* + MAX-бот.
 *
 * Exception-фильтр регистрируется через APP_FILTER, а не в main.ts,
 * чтобы единый формат ошибок применялся в любом окружении (вкл. e2e-тесты).
 *
 * RateLimitModule подключает middleware на /v1/*: 429 в том же едином
 * формате (фильтр выше) + Retry-After.
 */
@Module({
  imports: [
    AppConfigModule,
    LoggerModule,
    InfraModule,
    RateLimitModule,
    AuthModule,
    TodoModule,
    BotModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
