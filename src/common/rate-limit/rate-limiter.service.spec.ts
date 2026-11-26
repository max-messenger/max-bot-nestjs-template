import { Logger } from '@nestjs/common'
import { RedisService } from '../../infra/redis/redis.service'
import type { RateLimitMetrics } from './rate-limit.metrics'
import { RateLimiterService } from './rate-limiter.service'

/**
 * Мок RedisService: client — ioredis-подобный объект с командой tokenBucket,
 * регистрируемой через defineCommand (как в конструкторе сервиса).
 */
function makeRedis() {
  const tokenBucket = jest.fn()
  const defineCommand = jest.fn()
  const client = {
    status: 'ready',
    defineCommand,
    tokenBucket,
  }
  return { redis: { client } as unknown as RedisService, client, tokenBucket, defineCommand }
}

/** Мок метрик: сервис только инкрементит счётчики, @prometheus-io/client не поднимаем. */
function makeMetrics(): RateLimitMetrics {
  return {
    actionsTotal: { inc: jest.fn() },
    exceedTotal: { inc: jest.fn() },
    failsTotal: { inc: jest.fn() },
    duration: { observe: jest.fn() },
  } as unknown as RateLimitMetrics
}

describe('RateLimiterService', () => {
  let service: RateLimiterService
  let redis: ReturnType<typeof makeRedis>
  let metrics: RateLimitMetrics

  beforeEach(() => {
    redis = makeRedis()
    metrics = makeMetrics()
    service = new RateLimiterService(redis.redis, metrics)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('регистрирует Lua-команду tokenBucket через defineCommand', () => {
    expect(redis.defineCommand).toHaveBeenCalledWith('tokenBucket', {
      numberOfKeys: 1,
      lua: expect.stringContaining('HMGET'),
    })
  })

  it('пропускает запрос в пределах лимита и возвращает remaining', async () => {
    redis.tokenBucket.mockResolvedValue([1, 4, 0])

    const decision = await service.consume('auth:login', '1.2.3.4', 5, 5)

    expect(decision).toEqual({ allowed: true, remaining: 4, retryAfterSeconds: 0 })
    expect(metrics.exceedTotal.inc).not.toHaveBeenCalled()
  })

  it('блокирует запрос при превышении лимита и считает exceed', async () => {
    redis.tokenBucket.mockResolvedValue([0, 0, 2])

    const decision = await service.consume('auth:login', '1.2.3.4', 2, 2)

    expect(decision.allowed).toBe(false)
    expect(decision.remaining).toBe(0)
    expect(decision.retryAfterSeconds).toBe(2)
    expect(metrics.exceedTotal.inc).toHaveBeenCalledWith({ action: 'auth:login' })
  })

  it('передаёт rate и burst отдельными аргументами (ключ без windowId)', async () => {
    redis.tokenBucket.mockResolvedValue([1, 1, 0])

    await service.consume('auth:login', '1.2.3.4', 2, 5)

    expect(redis.tokenBucket).toHaveBeenCalledWith(
      'ratelimit:auth:login:1.2.3.4',
      '2',
      '5',
      expect.stringMatching(/^\d+(\.\d+)?$/),
      '1',
    )
  })

  it('fail-open: Redis не готов — запрос проходит без обращения к Redis', async () => {
    redis.client.status = 'reconnecting'

    const decision = await service.consume('auth:login', '1.2.3.4', 2, 2)

    expect(decision.allowed).toBe(true)
    expect(redis.tokenBucket).not.toHaveBeenCalled()
    expect(metrics.failsTotal.inc).toHaveBeenCalled()
  })

  it('fail-open: команда tokenBucket отвергается — запрос проходит', async () => {
    redis.tokenBucket.mockRejectedValue(new Error('Connection is closed'))

    const decision = await service.consume('auth:login', '1.2.3.4', 2, 2)

    expect(decision.allowed).toBe(true)
    expect(metrics.failsTotal.inc).toHaveBeenCalled()
  })

  it('fail-open: Redis не отвечает за таймаут — запрос проходит', async () => {
    jest.useFakeTimers()
    redis.tokenBucket.mockImplementation(() => new Promise(() => {}))

    try {
      const pending = service.consume('auth:login', '1.2.3.4', 2, 2)

      await jest.advanceTimersByTimeAsync(201)
      await expect(pending).resolves.toMatchObject({ allowed: true })
      expect(metrics.failsTotal.inc).toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it('считает actionsTotal и duration на каждый запрос', async () => {
    redis.tokenBucket.mockResolvedValue([1, 1, 0])

    await service.consume('auth:login', '1.2.3.4', 2, 2)

    expect(metrics.actionsTotal.inc).toHaveBeenCalledWith({ action: 'auth:login' })
    expect(metrics.duration.observe).toHaveBeenCalledWith({ action: 'auth:login' }, expect.any(Number))
  })
})
