import 'ioredis'

/**
 * Lua-скрипт снятия блокировки (EVAL, атомарно).
 *
 * Удаляет ключ только если в нём наш токен: иначе можно снять чужую
 * блокировку, если своя уже истекла по TTL и её успел взять другой инстанс
 * (классическая ошибка «unlock по ключу»).
 *
 * KEYS[1] — ключ блокировки
 * ARGV[1] — токен владельца
 *
 * Возвращает 1, если ключ удалён этим вызовом, иначе 0.
 */
export const RELEASE_LOCK_SCRIPT = `
local key = KEYS[1]
local value = ARGV[1]

if redis.call('get', key) == value then
  return redis.call('del', key)
end

return 0
`

/**
 * Типизация команды `releaseLock`, регистрируемой через `defineCommand`
 * в RedisLockService (defineCommand создаёт метод на инстансе в рантайме).
 *
 * Cluster наследует `defineCommand` от `Commander`, поэтому команда доступна
 * и в кластерном режиме: скрипт маршрутизируется по первому ключу.
 */
declare module 'ioredis' {
  interface Redis {
    releaseLock(key: string, token: string): Promise<number>
  }

  interface Cluster {
    releaseLock(key: string, token: string): Promise<number>
  }
}
