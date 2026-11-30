import type { TypedConfigService } from '../../config/app.settings'
import type { RedisService } from '../redis/redis.service'
import { DEFAULT_QUEUE_SETTINGS, type QueueConfig } from './queue.config'
import type { QueueMetrics } from './queue.metrics'
import { QueueService } from './queue.service'

interface TestContext {
  service: QueueService
  client: { defineCommand: jest.Mock; xadd: jest.Mock }
  inc: jest.Mock
}

function makeContext(queue: Partial<QueueConfig> = {}): TestContext {
  const client = {
    defineCommand: jest.fn(),
    xadd: jest.fn(async () => '1700000000000-0'),
  }

  const config = {
    get: (path: string) => (path === 'app.queue' ? { defaults: DEFAULT_QUEUE_SETTINGS, ...queue } : 1_000),
  } as unknown as TypedConfigService

  const inc = jest.fn()
  const metrics = {
    publishedTotal: { inc },
  }

  return {
    service: new QueueService(config, { client } as unknown as RedisService, metrics as unknown as QueueMetrics),
    client,
    inc,
  }
}

describe('QueueService', () => {
  it('регистрирует Lua-скрипт владения на основном клиенте', () => {
    const ctx = makeContext()

    expect(ctx.client.defineCommand).toHaveBeenCalledWith(
      'queueOwnership',
      expect.objectContaining({ numberOfKeys: 1 }),
    )
  })

  it('publish добавляет префикс к имени стрима и считает метрику', async () => {
    const ctx = makeContext({ prefix: 'queue-test' })

    const id = await ctx.service.publish('emails', '{"to":"user"}')

    expect(id).toBe('1700000000000-0')
    // Первые четыре аргумента XADD фиксированы; дальше идут поля контекста трассировки.
    expect(ctx.client.xadd.mock.calls[0].slice(0, 4)).toEqual([
      'queue-test:emails',
      '*',
      'payload',
      '{"to":"user"}',
    ])
    expect(ctx.inc).toHaveBeenCalledWith({ stream: 'emails', error: 'false' })
  })

  it('ошибка публикации пробрасывается и считается в метрике', async () => {
    const ctx = makeContext()
    ctx.client.xadd.mockRejectedValueOnce(new Error('Redis недоступен'))

    await expect(ctx.service.publish('emails', 'payload')).rejects.toThrow('Публикация в стрим «emails»')
    expect(ctx.inc).toHaveBeenCalledWith({ stream: 'emails', error: 'true' })
  })

  it('повторная подписка на стрим запрещена', () => {
    const ctx = makeContext()
    ctx.service.subscribe('emails', jest.fn())

    expect(() => ctx.service.subscribe('emails', jest.fn())).toThrow('уже подписан')
  })

  it('подписка после старта запрещена', async () => {
    const ctx = makeContext()

    await ctx.service.start()

    expect(() => ctx.service.subscribe('emails', jest.fn())).toThrow('после старта')
  })

  it('некорректные настройки стрима отклоняются при подписке', () => {
    const ctx = makeContext()

    expect(() => ctx.service.subscribe('emails', jest.fn(), { concurrency: 0, batchSize: 0 })).toThrow(
      'положительными',
    )
  })

  it('start() без подписок и stop() — безопасные no-op', async () => {
    const ctx = makeContext()

    await expect(ctx.service.start()).resolves.toBeUndefined()
    await expect(ctx.service.stop()).resolves.toBeUndefined()
  })
})
