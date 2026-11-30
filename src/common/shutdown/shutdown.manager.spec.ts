import type { LoggerService } from '@nestjs/common'
import { ShutdownManager } from './shutdown.manager'

function makeManager(
  timeoutMs = 50,
  minStepTimeoutMs = 5,
): {
  manager: ShutdownManager
  log: jest.Mock
  warn: jest.Mock
  error: jest.Mock
} {
  const log = jest.fn()
  const warn = jest.fn()
  const error = jest.fn()
  const logger = { log, warn, error, debug: jest.fn(), verbose: jest.fn(), fatal: jest.fn() } as unknown as LoggerService

  return { manager: new ShutdownManager(timeoutMs, logger, minStepTimeoutMs), log, warn, error }
}

describe('ShutdownManager', () => {
  it('выполняет шаги в порядке регистрации', async () => {
    const { manager } = makeManager()
    const calls: string[] = []

    manager.register('первый', () => void calls.push('first'))
    manager.register('второй', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      calls.push('second')
    })

    await manager.shutdown()

    expect(calls).toEqual(['first', 'second'])
  })

  it('ошибка шага не останавливает остальные', async () => {
    const { manager, error } = makeManager()
    const after = jest.fn()

    manager.register('падающий', () => {
      throw new Error('не закрылось')
    })
    manager.register('следующий', after)

    await manager.shutdown()

    expect(after).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith(expect.stringContaining('не закрылось'), expect.anything())
  })

  it('шаг, не уложившийся в таймаут, помечается warning-ом', async () => {
    const { manager, warn } = makeManager(10)
    const after = jest.fn()

    manager.register('медленный', () => new Promise<void>((resolve) => setTimeout(resolve, 100)))
    manager.register('следующий', after)

    await manager.shutdown()

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('не уложился'))
    expect(after).toHaveBeenCalledTimes(1)
  })

  it('бюджет общий на все шаги: зависшие шаги не получают полный таймаут каждый', async () => {
    const { manager, warn } = makeManager(20)
    const hang = (): Promise<void> => new Promise<void>(() => undefined)
    const startedAt = Date.now()

    manager.register('очередь', hang)
    manager.register('kafka', hang)
    manager.register('bgtasker', hang)

    await manager.shutdown()

    // 20 мс бюджета + два минимальных окна по 5 мс, а не 3 × 20 мс.
    expect(Date.now() - startedAt).toBeLessThan(200)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Бюджет остановки исчерпан'))
  })

  it('шаг после исчерпания бюджета всё равно вызывается с минимальным окном', async () => {
    // Бюджет 0 взят намеренно: остаток отрицателен уже на первом шаге, поэтому
    // предупреждение о минимальном окне печатается детерминированно. С
    // бюджетом 10 мс исход зависел от границы миллисекунды в таймере (на CI
    // флейкало: остаток 1 мс > 0, и шаг получал обычное окно).
    const { manager, warn } = makeManager(0)
    const closing = jest.fn()

    manager.register('зависший', () => new Promise<void>(() => undefined))
    manager.register('app.close()', closing)

    await manager.shutdown()

    expect(closing).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('минимальное окно 5мс'))
  })

  it('повторный shutdown() не запускает шаги второй раз', async () => {
    const { manager } = makeManager()
    const stop = jest.fn()

    manager.register('единственный', stop)
    await manager.shutdown()
    await manager.shutdown()

    expect(stop).toHaveBeenCalledTimes(1)
  })
})
