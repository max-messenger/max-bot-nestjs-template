import { Test, type TestingModule } from '@nestjs/testing'
import { AppConfigModule } from '../../src/config/config.module'
import { RedisLockService } from '../../src/infra/redis/redis-lock.service'
import { RedisModule } from '../../src/infra/redis/redis.module'
import { RedisService } from '../../src/infra/redis/redis.service'

/**
 * Redis Cluster (кластерный режим `UniversalClient` из Go-сервиса).
 *
 * Нужен живой кластер: REDIS_CLUSTER_SEEDS=redis://localhost:7000,redis://localhost:7001.
 * Без переменной тест пропускается (аналог `t.Skip` в Go-сервисе):
 * dev-инфраструктура из docker-compose поднимает одиночный Redis.
 *
 * Проверяются именно операции сервиса, а не транспорт: PING, ключи с
 * REDIS_KEY_PREFIX, custom-команда releaseLock (Lua через defineCommand) и
 * Redis Streams (XADD/XREADGROUP/XACK) — всё должно маршрутизироваться по слотам.
 */
const seeds = process.env.REDIS_CLUSTER_SEEDS?.trim()
const describeCluster = seeds ? describe : describe.skip

describeCluster('Redis Cluster (integration)', () => {
  let moduleRef: TestingModule
  let redis: RedisService
  let lockService: RedisLockService

  /** Уникальные имена: тест пишет в живой кластер и убирает за собой. */
  const runId = `${Date.now()}-${process.pid}`
  const stream = `cluster-test-${runId}`
  const lockName = `cluster-test-${runId}`
  const group = 'workers'

  beforeAll(async () => {
    process.env.REDIS_CLUSTER = 'true'
    process.env.REDIS_URL = seeds
    process.env.REDIS_KEY_PREFIX = `cluster-test:${runId}:`

    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, RedisModule],
    }).compile()

    redis = moduleRef.get(RedisService)
    lockService = moduleRef.get(RedisLockService)

    // Первая команда заодно поднимает топологию кластера через CLUSTER SLOTS.
    await expect(redis.client.ping()).resolves.toBe('PONG')
  })

  afterAll(async () => {
    if (!redis) {
      return
    }

    // Ключ блокировки — lock:<имя>: убираем за своим прогоном, не чужим.
    await redis.client.del(stream, `lock:${lockName}`).catch(() => undefined)
    await moduleRef.close()
  })

  it('SET/GET применяют префикс ключей', async () => {
    await redis.client.set('cluster-test:value', 'ok')

    expect(await redis.client.get('cluster-test:value')).toBe('ok')
    expect(await redis.client.del('cluster-test:value')).toBe(1)
  })

  it('блокировка: SET NX PX + Lua-снятие работают через кластер', async () => {
    const handle = await lockService.tryLock(lockName, { ttlMs: 5_000 })

    expect(handle).not.toBeNull()
    // Вторая блокировка того же ключа не берётся: ключ уже занят.
    expect(await lockService.tryLock(lockName, { ttlMs: 5_000 })).toBeNull()
    await expect(handle?.release()).resolves.toBe(true)
  })

  it('Redis Streams: XADD → XREADGROUP → XACK', async () => {
    await redis.client.xgroup('CREATE', stream, group, '0', 'MKSTREAM')
    const id = await redis.client.xadd(stream, '*', 'payload', 'hello')

    // В union-типе (Redis | Cluster) XADD возвращает `string | null`:
    // null означает отмену по MAXLEN, без id проверять нечего.
    if (!id) {
      throw new Error('XADD не вернул идентификатор сообщения')
    }

    const reply = (await redis.client.xreadgroup('GROUP', group, 'consumer-1', 'COUNT', 1, 'STREAMS', stream, '>')) as [
      string,
      [string, string[]][],
    ][]

    expect(reply).toHaveLength(1)
    expect(reply[0][1][0][0]).toBe(id)
    await expect(redis.client.xack(stream, group, id)).resolves.toBe(1)
  })
})
