import { type MiddlewareConsumer, Module, type NestModule, RequestMethod } from '@nestjs/common'
import { HttpMetrics } from './http-metrics'
import { HttpMetricsMiddleware } from './http-metrics.middleware'

/**
 * HTTP-метрики (RPS, латентность, коды ответа) для всех маршрутов приложения.
 *
 * Метрики отдаются на /metrics системного порта (systemPort), см. SystemModule.
 */
@Module({
  providers: [HttpMetrics],
  exports: [HttpMetrics],
})
export class HttpMetricsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Синтаксис path-to-regexp 8 (Express 5): именованный wildcard.
    consumer.apply(HttpMetricsMiddleware).forRoutes({ path: '{*path}', method: RequestMethod.ALL })
  }
}
