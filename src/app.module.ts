import { Module } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import { AppConfigModule } from './config/config.module'
import { LoggerModule } from './logger/logger.module'
import { InfraModule } from './infra/infra.module'
import { AuthModule } from './auth/auth.module'
import { TodoModule } from './todo/todo.module'
import { FilesModule } from './files/files.module'
import { BotModule } from './bot/bot.module'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'
import { RateLimitModule } from './common/rate-limit/rate-limit.module'
import { HttpMetricsModule } from './common/metrics/http-metrics.module'

/**
 * Корневой модуль приложения: один сервис = REST API /v1/* + MAX-бот.
 *
 * Exception-фильтр регистрируется через APP_FILTER, а не в main.ts,
 * чтобы единый формат ошибок применялся в любом окружении (вкл. e2e-тесты).
 *
 * RateLimitModule подключает middleware на /v1/*: 429 в том же едином
 * формате (фильтр выше) + Retry-After.
 *
 * HttpMetricsModule считает RPS/латентность по всем маршрутам; метрики
 * отдаются на системном порту (SYSTEM_PORT), см. src/system/system.module.ts.
 */
@Module({
  imports: [
    AppConfigModule,
    LoggerModule,
    InfraModule,
    HttpMetricsModule,
    RateLimitModule,
    AuthModule,
    TodoModule,
    FilesModule,
    BotModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
