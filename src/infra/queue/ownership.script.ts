import 'ioredis'

/**
 * Lua-скрипт подтверждения/продления владения сообщением (порт `ownershipScript`
 * из `pkg/queue/handler.go`).
 *
 * Проверка владения и XACK/XCLAIM выполняются атомарно: «опоздавший» хендлер
 * (сообщение уже перехвачено другим консьюмером по XAUTOCLAIM) не должен
 * подтвердить чужую доставку.
 *
 * KEYS[1] — ключ стрима
 * ARGV[1] — consumer group
 * ARGV[2] — имя консьюмера
 * ARGV[3] — ID сообщения
 * ARGV[4] — операция: `ack` или `renew`
 *
 * Возвращает 1 при успехе, 0 — если сообщение уже не наше.
 */
export const QUEUE_OWNERSHIP_SCRIPT = `
local pending = redis.call('XPENDING', KEYS[1], ARGV[1], ARGV[3], ARGV[3], 1)
if #pending == 0 or pending[1][2] ~= ARGV[2] then return 0 end
if ARGV[4] == 'ack' then
  return redis.call('XACK', KEYS[1], ARGV[1], ARGV[3])
end
local ids = redis.call('XCLAIM', KEYS[1], ARGV[1], ARGV[2], 0, ARGV[3], 'JUSTID')
return #ids
`

/**
 * Типизация команды, регистрируемой через `defineCommand` в QueueService.
 * Cluster наследует `defineCommand` от `Commander`: скрипт маршрутизируется
 * по первому ключу (стриму), поэтому очередь работает и в кластерном режиме.
 */
declare module 'ioredis' {
  interface Redis {
    queueOwnership(key: string, group: string, consumer: string, id: string, operation: 'ack' | 'renew'): Promise<number>
  }

  interface Cluster {
    queueOwnership(key: string, group: string, consumer: string, id: string, operation: 'ack' | 'renew'): Promise<number>
  }
}
