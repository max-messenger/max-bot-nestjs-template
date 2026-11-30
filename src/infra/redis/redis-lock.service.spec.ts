import type { AppSettings, TypedConfigService } from '../../config/app.settings'
import { LockNotAcquiredError, RedisLockService } from './redis-lock.service'
import type { RedisService } from './redis.service'

interface TestContext {
  service: RedisLockService
  set: jest.Mock
  releaseLock: jest.Mock
  defineCommand: jest.Mock
}

function makeContext(overrides: Partial<AppSettings['lock']> = {}): TestContext {
  const set = jest.fn()
  const releaseLock = jest.fn()
  const defineCommand = jest.fn()

  const config = {
    get: () => ({ ttlMs: 1_000, retries: 3, delayMs: 10, ...overrides }),
  } as unknown as TypedConfigService

  const redis = { client: { set, releaseLock, defineCommand } } as unknown as RedisService

  return { service: new RedisLockService(config, redis), set, releaseLock, defineCommand }
}

describe('RedisLockService', () => {
  it('регистрирует Lua-скрипт снятия блокировки', () => {
    const ctx = makeContext()

    expect(ctx.defineCommand).toHaveBeenCalledWith('releaseLock', expect.objectContaining({ numberOfKeys: 1 }))
  })

  it('tryLock берёт блокировку через SET NX PX и снимает её своим токеном', async () => {
    const ctx = makeContext()
    ctx.set.mockResolvedValue('OK')
    ctx.releaseLock.mockResolvedValue(1)

    const handle = await ctx.service.tryLock('order:42')

    expect(ctx.set).toHaveBeenCalledWith('lock:order:42', expect.any(String), 'PX', 1_000, 'NX')
    expect(handle?.key).toBe('order:42')
    expect(handle?.token).toBe(ctx.set.mock.calls[0][1] as string)
    await expect(handle?.release()).resolves.toBe(true)
    expect(ctx.releaseLock).toHaveBeenCalledWith('lock:order:42', handle?.token)
  })

  it('tryLock возвращает null, если ключ занят', async () => {
    const ctx = makeContext()
    ctx.set.mockResolvedValue(null)

    await expect(ctx.service.tryLock('order:42')).resolves.toBeNull()
    expect(ctx.releaseLock).not.toHaveBeenCalled()
  })

  it('release возвращает false, если блокировка уже не наша (истекла по TTL)', async () => {
    const ctx = makeContext()
    ctx.set.mockResolvedValue('OK')
    ctx.releaseLock.mockResolvedValue(0)

    const handle = await ctx.service.tryLock('order:42')

    await expect(handle?.release()).resolves.toBe(false)
  })

  it('lock повторяет попытки и берёт блокировку со второй попытки', async () => {
    const ctx = makeContext()
    ctx.set.mockResolvedValueOnce(null).mockResolvedValueOnce('OK')

    const handle = await ctx.service.lock('order:42')

    expect(ctx.set).toHaveBeenCalledTimes(2)
    expect(handle.key).toBe('order:42')
  })

  it('lock бросает LockNotAcquiredError, когда попытки исчерпаны', async () => {
    const ctx = makeContext({ retries: 2 })
    ctx.set.mockResolvedValue(null)

    await expect(ctx.service.lock('order:42')).rejects.toBeInstanceOf(LockNotAcquiredError)
    expect(ctx.set).toHaveBeenCalledTimes(2)
  })

  it('withLock отпускает блокировку даже при ошибке в критической секции', async () => {
    const ctx = makeContext()
    ctx.set.mockResolvedValue('OK')
    ctx.releaseLock.mockResolvedValue(1)

    await expect(
      ctx.service.withLock('order:42', async () => {
        throw new Error('сбой внутри секции')
      }),
    ).rejects.toThrow('сбой внутри секции')

    expect(ctx.releaseLock).toHaveBeenCalledTimes(1)
  })

  it('ошибка Redis пробрасывается: без гарантии блокировки секция не выполняется', async () => {
    const ctx = makeContext()
    ctx.set.mockRejectedValue(new Error('Redis недоступен'))
    const fn = jest.fn()

    await expect(ctx.service.withLock('order:42', fn)).rejects.toThrow('Redis недоступен')
    expect(fn).not.toHaveBeenCalled()
  })
})
