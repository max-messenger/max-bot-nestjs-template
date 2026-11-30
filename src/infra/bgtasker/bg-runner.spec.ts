import type { LoggerService } from '@nestjs/common'
import { context as otelContext, trace } from '@opentelemetry/api'
import { InMemorySpanExporter, SimpleSpanProcessor, StackContextManager, TracerProvider } from '@opentelemetry/sdk-trace'
import { BgRunner } from './bg-runner'
import { type BgTaskSettings, DEFAULT_BG_TASK_SETTINGS } from './bgtasker.config'
import type { BgTaskerMetrics } from './bgtasker.metrics'

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })

  return { promise, resolve }
}

interface TestContext {
  runner: BgRunner
  logger: { log: jest.Mock; warn: jest.Mock; error: jest.Mock }
  metrics: { queueSize: { set: jest.Mock }; taskDuration: { observe: jest.Mock } }
}

function makeContext(overrides: Partial<BgTaskSettings> = {}): TestContext {
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() }
  const metrics = { queueSize: { set: jest.fn() }, taskDuration: { observe: jest.fn() } }

  const runner = new BgRunner({
    name: 'test-pool',
    settings: { ...DEFAULT_BG_TASK_SETTINGS, ...overrides },
    metrics: metrics as unknown as BgTaskerMetrics,
    logger: logger as unknown as LoggerService,
    shutdownTimeoutMs: 1_000,
  })

  return { runner, logger, metrics }
}

describe('BgRunner', () => {
  it('выполняет задачу во временном окне и считает метрики', async () => {
    const ctx = makeContext()
    const task = jest.fn()

    await ctx.runner.run(task)
    await new Promise((resolve) => setTimeout(resolve, 20))
    await ctx.runner.stop()

    expect(task).toHaveBeenCalledTimes(1)
    expect(ctx.metrics.taskDuration.observe).toHaveBeenCalledWith({ action: 'test-pool' }, expect.any(Number))
    expect(ctx.metrics.queueSize.set).toHaveBeenCalledWith({ name: 'test-pool' }, expect.any(Number))
  })

  it('drop: задача отбрасывается, когда буфер полон, воркер продолжает работу', async () => {
    const ctx = makeContext({ runnerType: 'drop', workers: 1, bufferSize: 1 })
    const gate = deferred()
    const executed: string[] = []

    await ctx.runner.run(async () => {
      executed.push('first')
      await gate.promise
    })
    // Даём воркеру забрать задачу из очереди, чтобы буфер освободился.
    await new Promise((resolve) => setTimeout(resolve, 10))

    await ctx.runner.run(async () => void executed.push('buffered'))
    await ctx.runner.run(async () => void executed.push('dropped'))

    expect(ctx.logger.error).toHaveBeenCalledWith(expect.stringContaining('буфер заполнен'))

    gate.resolve()
    await ctx.runner.stop()

    expect(executed).toEqual(['first', 'buffered'])
  })

  it('block: постановщик ждёт свободного места', async () => {
    const ctx = makeContext({ runnerType: 'block', workers: 1, bufferSize: 1 })
    const gate = deferred()
    const executed: string[] = []

    await ctx.runner.run(async () => {
      executed.push('first')
      await gate.promise
    })
    await new Promise((resolve) => setTimeout(resolve, 10))

    await ctx.runner.run(async () => void executed.push('buffered'))

    let thirdQueued = false
    const third = ctx.runner.run(async () => void executed.push('third')).then(() => {
      thirdQueued = true
    })

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(thirdQueued).toBe(false)

    gate.resolve()
    await third
    await ctx.runner.stop()

    expect(executed).toEqual(['first', 'buffered', 'third'])
  })

  it('ошибка задачи не останавливает пул', async () => {
    const ctx = makeContext({ workers: 1 })
    const next = jest.fn()

    await ctx.runner.run(async () => {
      throw new Error('сломалось')
    })
    await ctx.runner.run(next)
    await new Promise((resolve) => setTimeout(resolve, 20))
    await ctx.runner.stop()

    expect(next).toHaveBeenCalledTimes(1)
    expect(ctx.logger.warn).toHaveBeenCalledWith(expect.stringContaining('упала'))
  })

  it('задача, не уложившаяся в таймаут, получает signal.aborted', async () => {
    const ctx = makeContext({ workers: 1, workerTimeoutMs: 5 })
    let aborted = false

    await ctx.runner.run(async (signal) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      aborted = signal.aborted
    })
    await ctx.runner.stop()

    expect(aborted).toBe(true)
    expect(ctx.logger.warn).toHaveBeenCalledWith(expect.stringContaining('таймаут'))
  })

  it('stop() доигрывает взятые задачи и отбрасывает новые', async () => {
    const ctx = makeContext({ workers: 1 })
    const gate = deferred()
    const finished: string[] = []

    await ctx.runner.run(async () => {
      await gate.promise
      finished.push('first')
    })

    const stopping = ctx.runner.stop()
    gate.resolve()
    await stopping

    await ctx.runner.run(async () => void finished.push('after-stop'))

    expect(finished).toEqual(['first'])
    expect(ctx.logger.warn).toHaveBeenCalledWith(expect.stringContaining('пул остановлен'))
  })

describe('BgRunner: трассировка', () => {
  it('спан задачи продолжает трассу постановщика задачи', async () => {
    const exporter = new InMemorySpanExporter()
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    })
    // Без context manager `otelContext.active()` всегда корневой: в тестах его
    // никто не регистрирует (в приложении это делает preload телеметрии).
    const contextManager = new StackContextManager()

    contextManager.enable()
    otelContext.setGlobalContextManager(contextManager)
    // Провайдер ставим до создания пула: пул берёт tracer при инициализации.
    trace.setGlobalTracerProvider(provider)

    try {
      const ctx = makeContext()
      const parent = trace.getTracer('test').startSpan('request')

      await otelContext.with(trace.setSpan(otelContext.active(), parent), () => ctx.runner.run(() => undefined))
      await new Promise((resolve) => setTimeout(resolve, 20))
      await ctx.runner.stop()
      parent.end()

      const span = exporter.getFinishedSpans().find((item) => item.name === 'bgtasker.runner.processEvent')

      expect(span).toBeDefined()
      expect(span?.parentSpanContext?.spanId).toBe(parent.spanContext().spanId)
      expect(span?.spanContext().traceId).toBe(parent.spanContext().traceId)
    } finally {
      // Глобальные провайдеры одни на процесс: возвращаем no-op, чтобы
      // остальные тесты файла не наблюдали чужие спаны и контекст.
      trace.disable()
      otelContext.disable()
    }
  })
})

})
