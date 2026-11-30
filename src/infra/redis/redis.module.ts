import { Global, Module } from '@nestjs/common'
import { RedisLockService } from './redis-lock.service'
import { RedisService } from './redis.service'

/**
 * Redis: соединение (RedisService) и распределённые блокировки (RedisLockService).
 * Модуль глобальный: клиент один на процесс, второе подключение запрещено.
 */
@Global()
@Module({
  providers: [RedisService, RedisLockService],
  exports: [RedisService, RedisLockService],
})
export class RedisModule {}

