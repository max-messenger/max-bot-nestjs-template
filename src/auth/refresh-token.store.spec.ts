import { RedisService } from '../infra/redis/redis.service'
import { RefreshTokenStore } from './refresh-token.store'

describe('RefreshTokenStore', () => {
  let store: RefreshTokenStore
  const clientMock = {
    set: jest.fn(),
    get: jest.fn(),
    getdel: jest.fn(),
    del: jest.fn(),
  }

  beforeEach(() => {
    jest.clearAllMocks()
    const redis = { client: clientMock } as unknown as RedisService
    const config = {
      get: jest.fn().mockReturnValue('30d'),
    }
    store = new RefreshTokenStore(redis, config as never)
  })

  it('store: пишет ключ auth:refresh:<userId> с TTL в мс', async () => {
    await store.store(7, 'token-1')

    // 30d = 2_592_000_000 мс
    expect(clientMock.set).toHaveBeenCalledWith('auth:refresh:7', 'token-1', 'PX', 2_592_000_000)
  })

  it('get: возвращает сохранённый токен', async () => {
    clientMock.get.mockResolvedValue('token-1')

    await expect(store.get(7)).resolves.toBe('token-1')
    expect(clientMock.get).toHaveBeenCalledWith('auth:refresh:7')
  })

  describe('consume (одноразовость refresh)', () => {
    it('токен совпал → true (и он уже удалён из Redis через getdel)', async () => {
      clientMock.getdel.mockResolvedValue('token-1')

      await expect(store.consume(7, 'token-1')).resolves.toBe(true)
      expect(clientMock.getdel).toHaveBeenCalledWith('auth:refresh:7')
      expect(clientMock.del).not.toHaveBeenCalled()
    })

    it('токен не совпал → false', async () => {
      clientMock.getdel.mockResolvedValue('token-other')

      await expect(store.consume(7, 'token-1')).resolves.toBe(false)
    })

    it('в Redis пусто → false (токен неизвестен/протух)', async () => {
      clientMock.getdel.mockResolvedValue(null)

      await expect(store.consume(7, 'token-1')).resolves.toBe(false)
    })
  })

  it('delete: удаляет ключ (logout)', async () => {
    await store.delete(7)

    expect(clientMock.del).toHaveBeenCalledWith('auth:refresh:7')
  })
})
