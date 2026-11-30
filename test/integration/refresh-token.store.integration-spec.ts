import { Test, type TestingModule } from '@nestjs/testing'
import { AppConfigModule } from '../../src/config/config.module'
import { RedisModule } from '../../src/infra/redis/redis.module'
import { RedisService } from '../../src/infra/redis/redis.service'
import { RefreshTokenStore } from '../../src/auth/refresh-token.store'
import { useIsolatedRedisDb } from './setup'

/**
 * Интеграционные тесты RefreshTokenStore: реальный Redis (dev-инфраструктура,
 * изолированная db 1). Уникальные user_id + чистка ключей — тесты
 * не зависят от порядка запуска и внешних данных.
 */
useIsolatedRedisDb()

describe('RefreshTokenStore (integration)', () => {
  let moduleRef: TestingModule
  let store: RefreshTokenStore
  let redis: RedisService

  /** Уникальный пользователь, чтобы ключи разных тестов не пересекались. */
  const uniqueUser = (): number => 904_000_000 + Math.floor(Math.random() * 1_000_000)

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, RedisModule],
      providers: [RefreshTokenStore],
    }).compile()

    store = moduleRef.get(RefreshTokenStore)
    redis = moduleRef.get(RedisService)
  })

  afterAll(async () => {
    await moduleRef.close()
  })

  it('store → get: токен сохраняется и читается', async () => {
    const user = uniqueUser()

    await store.store(user, 'refresh-token-1')

    expect(await store.get(user)).toBe('refresh-token-1')
    await store.delete(user)
  })

  it('get: неизвестный пользователь → null', async () => {
    expect(await store.get(uniqueUser())).toBeNull()
  })

  it('store: ротация перезаписывает прежний токен', async () => {
    const user = uniqueUser()

    await store.store(user, 'old-token')
    await store.store(user, 'new-token')

    expect(await store.get(user)).toBe('new-token')
    await store.delete(user)
  })

  it('consume: совпадающий токен → true и одноразовость (GETDEL)', async () => {
    const user = uniqueUser()

    await store.store(user, 'one-time-token')

    expect(await store.consume(user, 'one-time-token')).toBe(true)
    // Токен уже изъят: повторная попытка не проходит
    expect(await store.consume(user, 'one-time-token')).toBe(false)
    expect(await store.get(user)).toBeNull()
  })

  it('consume: несовпадающий токен → false, сохранённый изымается (GETDEL)', async () => {
    const user = uniqueUser()

    await store.store(user, 'right-token')

    // GETDEL удаляет ключ независимо от совпадения: попытку подбора
    // refresh-токена не оставляем — пользователь перелогинивается.
    expect(await store.consume(user, 'wrong-token')).toBe(false)
    expect(await store.get(user)).toBeNull()
  })

  it('delete: logout удаляет токен', async () => {
    const user = uniqueUser()

    await store.store(user, 'to-delete')
    await store.delete(user)

    expect(await store.get(user)).toBeNull()
  })

  it('store: ключ живёт ограниченное время (PX)', async () => {
    const user = uniqueUser()

    await store.store(user, 'ttl-token')

    const ttl = await redis.client.pttl(`auth:refresh:${user}`)

    expect(ttl).toBeGreaterThan(0)
    await store.delete(user)
  })
})
