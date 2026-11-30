import 'ioredis'

/**
 * Lua-скрипт token bucket для Redis (EVAL).
 *
 * Атомарно в одном EVAL: пополнение токенов + списание + TTL.
 * В отличие от fixed window (INCR за выровненную секунду) даёт плавный
 * лимит `rate` токенов/сек без двойного пика на границе окна.
 *
 * KEYS[1] — ключ бакета (ratelimit:<action>:<client>)
 * ARGV[1] — rate (токенов/сек)
 * ARGV[2] — capacity (ёмкость = лимит, он же разрешённый burst)
 * ARGV[3] — now (секунды, дробная часть = мс-точность)
 * ARGV[4] — requested (токенов за запрос, обычно 1)
 *
 * Возвращает массив { allowed, remaining, retryAfterSeconds }.
 */
export const TOKEN_BUCKET_SCRIPT = `
local key = KEYS[1]
local rate = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local requested = tonumber(ARGV[4])

local info = redis.call('HMGET', key, 'tokens', 'last_refill')
local tokens = tonumber(info[1])
local last_refill = tonumber(info[2])

if tokens == nil then
  tokens = capacity
  last_refill = now
end

local delta = math.max(0, now - last_refill)
local filled = math.min(capacity, tokens + delta * rate)

local allowed = 0
if filled >= requested then
  allowed = 1
  filled = filled - requested
end

redis.call('HMSET', key, 'tokens', filled, 'last_refill', now)
-- TTL = время полного наполнения с нуля + 1с запас: неактивный бакет удаляется сам.
redis.call('PEXPIRE', key, (math.ceil(capacity / rate) + 1) * 1000)

local retry_after = 0
if allowed == 0 then
  retry_after = math.max(1, math.ceil((requested - filled) / rate))
end

return { allowed, math.max(0, math.floor(filled)), retry_after }
`

/**
 * Типизация команды `tokenBucket`, регистрируемой через
 * `redis.defineCommand(...)` в RateLimiterService. defineCommand создаёт
 * метод на инстансе в рантайме, поэтому тип добавляем вручную.
 *
 * Cluster наследует `defineCommand` от `Commander`: скрипт маршрутизируется
 * по первому ключу, лимит работает и в кластерном режиме.
 */
declare module 'ioredis' {
  interface Redis {
    tokenBucket(
      key: string,
      rate: string,
      capacity: string,
      now: string,
      requested: string,
    ): Promise<[number, number, number]>
  }

  interface Cluster {
    tokenBucket(
      key: string,
      rate: string,
      capacity: string,
      now: string,
      requested: string,
    ): Promise<[number, number, number]>
  }
}
