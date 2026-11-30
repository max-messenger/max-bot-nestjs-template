import { Cluster, Redis } from 'ioredis'
import { createRedisClient, duplicateRedisClient, resolveRedisClientMode, type RedisConnectionConfig } from './redis.client'

/**
 * Конфигурация топологии Redis без живого сервера.
 *
 * ioredis подключается в конструкторе, поэтому во всех проверках используется
 * `lazyConnect`: тест проверяет только то, что фабрика собрала нужный клиент
 * (класс, опции, разбор адресов), а не сетевое взаимодействие.
 */
const base: RedisConnectionConfig = {
  url: 'redis://localhost:6379/0',
  cluster: false,
  clusterScaleReads: 'master',
}

describe('resolveRedisClientMode', () => {
  it('по умолчанию — standalone', () => {
    expect(resolveRedisClientMode({ cluster: false })).toBe('standalone')
  })

  it('REDIS_MASTER_NAME → sentinel', () => {
    expect(resolveRedisClientMode({ cluster: false, masterName: 'mymaster' })).toBe('sentinel')
  })

  it('REDIS_CLUSTER → cluster', () => {
    expect(resolveRedisClientMode({ cluster: true })).toBe('cluster')
  })

  it('cluster + masterName — несовместимая конфигурация, ошибка старта', () => {
    expect(() => resolveRedisClientMode({ cluster: true, masterName: 'mymaster' })).toThrow(/несовместим/)
  })
})

describe('createRedisClient', () => {
  it('standalone: один клиент по URL, префикс ключей и ретраи', () => {
    const { client, mode } = createRedisClient({ ...base, keyPrefix: 'test:' }, { lazyConnect: true })

    try {
      expect(mode).toBe('standalone')
      expect(client).toBeInstanceOf(Redis)

      const options = (client as Redis).options

      expect(options.keyPrefix).toBe('test:')
      expect(options.maxRetriesPerRequest).toBeNull()
      expect(options.retryStrategy?.(2)).toBe(1_000)
    } finally {
      client.disconnect()
    }
  })

  it('sentinel: адреса нод из списка REDIS_URL', () => {
    const { client, mode } = createRedisClient(
      {
        ...base,
        url: 'redis://10.0.0.1:26379,10.0.0.2:26379',
        masterName: 'mymaster',
        pass: 'secret',
      },
      { lazyConnect: true },
    )

    try {
      expect(mode).toBe('sentinel')
      expect(client).toBeInstanceOf(Redis)

      const options = (client as Redis).options

      expect(options.sentinels).toEqual([
        { host: '10.0.0.1', port: 26379 },
        { host: '10.0.0.2', port: 26379 },
      ])
      expect(options.name).toBe('mymaster')
      expect(options.sentinelPassword).toBe('secret')
    } finally {
      client.disconnect()
    }
  })

  it('cluster: seed-ноды, scaleReads и авторизация нод', () => {
    const { client, mode } = createRedisClient(
      {
        ...base,
        url: 'redis://10.0.0.1:7000,redis://10.0.0.2:7000',
        cluster: true,
        clusterScaleReads: 'all',
        keyPrefix: 'test:',
        user: 'app',
        pass: 'secret',
      },
      { lazyConnect: true },
    )

    try {
      expect(mode).toBe('cluster')
      expect(client).toBeInstanceOf(Cluster)

      const options = (client as Cluster).options

      expect(options.scaleReads).toBe('all')
      expect(options.keyPrefix).toBe('test:')
      expect(options.redisOptions).toMatchObject({ username: 'app', password: 'secret', maxRetriesPerRequest: null })
      // Бесконечные ретраи с ограниченной паузой — как у standalone/Sentinel.
      expect(options.clusterRetryStrategy?.(3)).toBe(1_500)
    } finally {
      client.disconnect()
    }
  })

  it('несовместимая конфигурация падает на старте, а не выбирает режим молча', () => {
    expect(() => createRedisClient({ ...base, cluster: true, masterName: 'mymaster' }, { lazyConnect: true })).toThrow(
      /REDIS_CLUSTER=true несовместим с REDIS_MASTER_NAME/,
    )
  })
})

describe('duplicateRedisClient', () => {
  it('копия сохраняет топологию', () => {
    const { client } = createRedisClient(
      { ...base, url: 'redis://10.0.0.1:7000', cluster: true, keyPrefix: 'test:' },
      { lazyConnect: true },
    )
    const copy = duplicateRedisClient(client)

    try {
      expect(copy).toBeInstanceOf(Cluster)
      expect((copy as Cluster).options.keyPrefix).toBe('test:')
    } finally {
      copy.disconnect()
      client.disconnect()
    }
  })
})
