import { Module } from '@nestjs/common'
import { QueueMetrics } from './queue.metrics'
import { QueueService } from './queue.service'

/**
 * Очередь на Redis Streams (порт `pkg/queue` Go-сервиса).
 * Соединение — из RedisModule (`RedisService`), второе не создаётся.
 */
@Module({
  providers: [QueueMetrics, QueueService],
  exports: [QueueService],
})
export class QueueModule {}
