import type { AppSettings, TypedConfigService } from '../../config/app.settings'
import { BgTaskerService } from './bg-tasker.service'
import { DEFAULT_BG_TASK_SETTINGS } from './bgtasker.config'
import type { BgTaskerMetrics } from './bgtasker.metrics'

function makeContext(): { service: BgTaskerService; metrics: { queueSize: { set: jest.Mock }; taskDuration: { observe: jest.Mock } } } {
  const settings = {
    defaults: { ...DEFAULT_BG_TASK_SETTINGS, workers: 1, bufferSize: 4, workerTimeoutMs: 1_000 },
  } as AppSettings['bgTasker']

  const config = {
    get: (path: string) => (path === 'app.bgTasker' ? settings : 1_000),
  } as unknown as TypedConfigService

  const metrics = { queueSize: { set: jest.fn() }, taskDuration: { observe: jest.fn() } }

  return {
    service: new BgTaskerService(config, metrics as unknown as BgTaskerMetrics),
    metrics,
  }
}

describe('BgTaskerService', () => {
  it('выполняет задачи в пуле с заданным именем', async () => {
    const ctx = makeContext()
    const task = jest.fn()

    await ctx.service.run('analytics', task)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(task).toHaveBeenCalledTimes(1)
    await ctx.service.stop()
  })

  it('пул создаётся один раз: настройки фиксируются при первом run', async () => {
    const ctx = makeContext()
    const release: Array<() => void> = []
    const blocking = (): Promise<void> =>
      new Promise<void>((resolve) => {
        release.push(resolve)
      })

    await ctx.service.run('analytics', blocking, { workers: 1, bufferSize: 4 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    await ctx.service.run('analytics', blocking, { workers: 99, bufferSize: 999 })
    await new Promise((resolve) => setTimeout(resolve, 10))

    // Второй override проигнорирован: пул уже создан, в буфере вторая задача.
    expect(ctx.service.queueSize('analytics')).toBe(1)

    for (const done of release.splice(0)) {
      done()
    }

    await new Promise((resolve) => setTimeout(resolve, 10))

    for (const done of release.splice(0)) {
      done()
    }

    await ctx.service.stop()
  })

  it('неизвестное имя пула ещё не создано — queueSize = 0', () => {
    const ctx = makeContext()

    expect(ctx.service.queueSize('unknown')).toBe(0)
  })

  it('stop() дожидается активных задач', async () => {
    const ctx = makeContext()
    const finished: string[] = []

    await ctx.service.run('exports', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      finished.push('done')
    })

    await ctx.service.stop()

    expect(finished).toEqual(['done'])
  })
})
