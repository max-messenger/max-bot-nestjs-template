import { Test, type TestingModule } from '@nestjs/testing'
import { AppConfigModule } from '../../src/config/config.module'
import { RedisModule } from '../../src/infra/redis/redis.module'
import { RedisService } from '../../src/infra/redis/redis.service'
import { BOT_STATES, type BotState, BotStateStore } from '../../src/bot/state/bot-state.store'
import { useIsolatedRedisDb } from './setup'

/**
 * Интеграционные тесты BotStateStore: реальный Redis (dev-инфраструктура,
 * изолированная db 1). Уникальные user_id + явная чистка ключей в setup —
 * тесты не зависят от порядка запуска и внешних данных.
 */
useIsolatedRedisDb()

describe('BotStateStore (integration)', () => {
  let moduleRef: TestingModule
  let store: BotStateStore
  let redis: RedisService

  const userId = 903_000_001

  /** Уникальный пользователь, чтобы ключи разных тестов не пересекались. */
  const uniqueUser = (): number => 903_000_000 + Math.floor(Math.random() * 1_000_000)

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, RedisModule],
      providers: [BotStateStore],
    }).compile()

    store = moduleRef.get(BotStateStore)
    redis = moduleRef.get(RedisService)

    await redis.client.del(`bot:state:${userId}`)
  })

  afterAll(async () => {
    await redis.client.del(`bot:state:${userId}`)
    await moduleRef.close()
  })

  it('set → get: состояние сохраняется и читается', async () => {
    const user = uniqueUser()

    await store.set(user, BOT_STATES.awaitingAddText)

    expect(await store.get(user)).toBe(BOT_STATES.awaitingAddText)
    await store.clear(user)
  })

  it('get: неизвестный пользователь → null', async () => {
    expect(await store.get(uniqueUser())).toBeNull()
  })

  it('set: перезаписывает прежнее состояние (SET)', async () => {
    const user = uniqueUser()

    await store.set(user, BOT_STATES.awaitingAddText)
    await store.set(user, 'other_state' as BotState)

    expect(await store.get(user)).toBe('other_state')
    await store.clear(user)
  })

  it('pop: читает и удаляет состояние (GETDEL) — одноразовость FSM', async () => {
    const user = uniqueUser()

    await store.set(user, BOT_STATES.awaitingAddText)

    expect(await store.pop(user)).toBe(BOT_STATES.awaitingAddText)
    expect(await store.pop(user)).toBeNull()
  })

  it('clear: удаляет состояние', async () => {
    await store.set(userId, BOT_STATES.awaitingAddText)

    await store.clear(userId)

    expect(await store.get(userId)).toBeNull()
  })

  it('set: ключ живёт ограниченное время (PX)', async () => {
    const user = uniqueUser()

    await store.set(user, BOT_STATES.awaitingAddText)

    // TTL в миллисекундах: положительный и разумный (не больше суток).
    const ttl = await redis.client.pttl(`bot:state:${user}`)

    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(24 * 60 * 60 * 1000)
    await store.clear(user)
  })
})
