import { Module } from '@nestjs/common'
import { BgTaskerService } from './bg-tasker.service'
import { BgTaskerMetrics } from './bgtasker.metrics'

/**
 * Пул фоновых задач (порт `pkg/bgtasker`): воркеры по именам пулов,
 * метрики `bg_tasker_*`, остановка по SIGTERM.
 */
@Module({
  providers: [BgTaskerMetrics, BgTaskerService],
  exports: [BgTaskerService],
})
export class BgTaskerModule {}
