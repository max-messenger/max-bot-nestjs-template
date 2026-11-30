import type { LoggerService } from '@nestjs/common'
import { type Context, SpanKind, trace, context as otelContext } from '@opentelemetry/api'
import { withTimeout } from '../../common/utils/with-timeout'
import type { BgTaskSettings } from './bgtasker.config'
import type { BgTaskerMetrics } from './bgtasker.metrics'

/**
 * Фоновая задача. `signal` отменяется по таймауту `workerTimeoutMs`; при
 * остановке пула задачи доигрываются, а сигнал не отменяется — как в Go, где
 * задача получает `context.WithoutCancel`.
 */
export type BgTaskFunc = (signal: AbortSignal) => Promise<void> | void

interface QueuedTask {
  task: BgTaskFunc
  /**
   * OTel-контекст момента постановки. Задача выполняется в нём, иначе спан
   * теряет родителя: воркер забирает задачу из очереди уже без контекста
   * вызывающего.
   */
  parentContext: Context
}

/**
 * Очередь задач с ограниченной ёмкостью (аналог буферизованного канала в Go).
 *
 * `push` в режиме `drop` не ждёт (нет места — задача отброшена), в режиме
 * `block` ждёт освобождения места. `shift` ждёт задачу и возвращает `undefined`,
 * когда очередь закрыта и опустела — воркеры после этого завершаются.
 */
class TaskQueue {
  private readonly items: QueuedTask[] = []
  private readonly taskWaiters: Array<(item: QueuedTask | undefined) => void> = []
  private readonly spaceWaiters: Array<() => void> = []
  private closed = false

  constructor(private readonly capacity: number) {}

  get size(): number {
    return this.items.length
  }

  /** `false` — задача отброшена (буфер полон или пул остановлен). */
  async push(item: QueuedTask, mode: 'drop' | 'block'): Promise<boolean> {
    while (!this.closed && this.items.length >= this.capacity) {
      if (mode === 'drop') {
        return false
      }

      await new Promise<void>((resolve) => this.spaceWaiters.push(resolve))
    }

    if (this.closed) {
      return false
    }

    const waiter = this.taskWaiters.shift()

    if (waiter) {
      // Сразу отдаём задачу ожидающему воркеру: без лишнего такта очереди.
      waiter(item)

      return true
    }

    this.items.push(item)

    return true
  }

  /** Задача или `undefined`, если очередь закрыта и пуста. */
  async shift(): Promise<QueuedTask | undefined> {
    const item = this.items.shift()

    if (item) {
      const spaceWaiter = this.spaceWaiters.shift()

      if (spaceWaiter) {
        spaceWaiter()
      }

      return item
    }

    if (this.closed) {
      return undefined
    }

    return new Promise<QueuedTask | undefined>((resolve) => this.taskWaiters.push(resolve))
  }

  close(): void {
    this.closed = true

    for (const waiter of this.taskWaiters.splice(0)) {
      waiter(undefined)
    }

    for (const waiter of this.spaceWaiters.splice(0)) {
      waiter()
    }
  }
}

export interface BgRunnerOptions {
  name: string
  settings: BgTaskSettings
  metrics: BgTaskerMetrics
  logger: LoggerService
  /** Сколько ждать завершения задач при остановке. */
  shutdownTimeoutMs: number
}

/**
 * Пул воркеров для одного имени задач (аналог `Runner` из `pkg/bgtasker`).
 *
 * Воркеры стартуют лениво при первой задаче: пул, которым не пользуются, не
 * держит ресурсов. Остановка закрывает очередь, доигрывает уже взятые задачи
 * и ждёт воркеров не дольше `shutdownTimeoutMs`.
 */
export class BgRunner {
  private readonly name: string
  private readonly settings: BgTaskSettings
  private readonly queue: TaskQueue
  private readonly logger: LoggerService
  private readonly tracer = trace.getTracer('bgtasker')
  private readonly workers: Promise<void>[] = []

  private started = false
  private stopped = false

  constructor(private readonly options: BgRunnerOptions) {
    this.name = options.name
    this.settings = options.settings
    this.logger = options.logger
    this.queue = new TaskQueue(options.settings.bufferSize)
  }

  get size(): number {
    return this.queue.size
  }

  start(): void {
    if (this.started || this.stopped) {
      return
    }

    this.started = true

    for (let index = 0; index < this.settings.workers; index++) {
      this.workers.push(this.workerLoop())
    }

    this.logger.log(
      `Пул фоновых задач «${this.name}» запущен (воркеров: ${this.settings.workers}, ` +
        `буфер: ${this.settings.bufferSize}, режим: ${this.settings.runnerType})`,
    )
  }

  /**
   * Ставит задачу в очередь. В режиме `drop` при переполнении задача
   * отбрасывается (метрика ёмкости покажет затор).
   */
  async run(task: BgTaskFunc): Promise<void> {
    if (this.stopped) {
      this.logger.warn(`Задача для пула «${this.name}» отброшена: пул остановлен`)

      return
    }

    this.start()

    const accepted = await this.queue.push({ task, parentContext: otelContext.active() }, this.settings.runnerType)

    if (!accepted) {
      this.logger.error(
        `Задача для пула «${this.name}» отброшена: буфер заполнен (${this.settings.bufferSize}); ` +
          'увеличьте BG_TASKER_BUFFER_SIZE или перейдите на режим block',
      )
    }

    this.options.metrics.queueSize.set({ name: this.name }, this.queue.size)
  }

  /** Закрывает очередь и ждёт воркеров (не дольше `shutdownTimeoutMs`). */
  async stop(): Promise<void> {
    if (this.stopped) {
      return
    }

    this.stopped = true
    this.queue.close()

    const timedOut = await withTimeout(Promise.allSettled(this.workers), this.options.shutdownTimeoutMs)

    if (timedOut) {
      this.logger.warn(
        `Пул «${this.name}»: задачи не завершились за ${this.options.shutdownTimeoutMs}мс, ` +
          'процесс завершится без них',
      )

      return
    }

    this.logger.log(`Пул фоновых задач «${this.name}» остановлен`)
  }

  /** Цикл воркера: берёт задачи, пока очередь не закрыта и не опустела. */
  private async workerLoop(): Promise<void> {
    for (;;) {
      const item = await this.queue.shift()

      if (!item) {
        return
      }

      await this.process(item)
    }
  }

  /**
   * Выполняет задачу с таймаутом и списком спанов: спан продолжает трассу
   * постановщика задачи (в Go контекст переносится через `context.WithoutCancel`).
   * Ошибка задачи не роняет воркер: пишем warning, очередь продолжает работу.
   */
  private async process(item: QueuedTask): Promise<void> {
    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(new Error(`таймаут фоновой задачи ${this.settings.workerTimeoutMs}мс`)),
      this.settings.workerTimeoutMs,
    )

    timer.unref?.()

    const span = this.tracer.startSpan(
      'bgtasker.runner.processEvent',
      {
        kind: SpanKind.INTERNAL,
        attributes: { 'bg_tasker.name': this.name },
      },
      item.parentContext,
    )

    try {
      await otelContext.with(trace.setSpan(item.parentContext, span), async () => item.task(controller.signal))

      if (controller.signal.aborted) {
        this.logger.warn(`Задача пула «${this.name}» не уложилась в таймаут, но завершилась`)
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)

      if (controller.signal.aborted) {
        this.logger.warn(`Задача пула «${this.name}» прервана: ${reason}`)
      } else {
        this.logger.warn(`Задача пула «${this.name}» упала: ${reason}`)
      }

      span.recordException(error instanceof Error ? error : new Error(reason))
    } finally {
      clearTimeout(timer)
      span.end()

      this.options.metrics.taskDuration.observe({ action: this.name }, (Date.now() - startedAt) / 1000)
      this.options.metrics.queueSize.set({ name: this.name }, this.queue.size)
    }
  }
}

