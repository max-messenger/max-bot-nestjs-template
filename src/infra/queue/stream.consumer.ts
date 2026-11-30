import { randomUUID } from 'node:crypto'
import type { LoggerService } from '@nestjs/common'
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'
import { errorLabel } from '../../common/metrics/metrics.utils'
import { sleep } from '../../common/utils/sleep'
import { withTimeout } from '../../common/utils/with-timeout'
import { duplicateRedisClient, type RedisClient } from '../redis/redis.client'
import type { QueueSettings } from './queue.config'
import { queueStreamKey } from './queue.config'
import type { QueueMetrics } from './queue.metrics'
import { extractTraceContext, type StreamEntryFields } from './stream.carrier'

/** Сообщение очереди, каким его видит хендлер. */
export interface QueueMessage {
  id: string
  stream: string
  /** Тело: сериализацию/десериализацию payload делает домен. */
  payload: Buffer
  /** Время публикации (восстановлено из ID стрима). */
  timestamp: Date
}

/** Контекст вызова хендлера. */
export interface QueueHandlerContext {
  /** Отменяется по таймауту хендлера, при потере владения и при остановке консьюмера. */
  signal: AbortSignal
}

export type QueueHandler = (message: QueueMessage, ctx: QueueHandlerContext) => Promise<void> | void

export interface StreamConsumerOptions {
  stream: string
  settings: QueueSettings
  /** Префикс имён стримов (`QUEUE_PREFIX`). */
  prefix?: string
  /** Основное соединение Redis: XGROUP/XADD и Lua-скрипты ack/renew. */
  owner: RedisClient
  handler: QueueHandler
  metrics: QueueMetrics
  logger: LoggerService
  /** Сколько ждать завершения активных хендлеров при остановке. */
  shutdownTimeoutMs: number
}

interface StreamEntry {
  id: string
  fields: StreamEntryFields
}

interface PendingScan {
  cursor: string
  nextReclaimAt: number
}

/**
 * Семафор на `concurrency` обработчиков.
 *
 * Слоты занимаются ДО чтения из стрима (как `reserve` в Go-реализации):
 * иначе забранные, но ещё не обработанные сообщения «висят» локально и после
 * `reclaimIdleMs` уходят на повторную обработку другому инстансу.
 */
class Semaphore {
  private free: number
  private closed = false
  private readonly waiters: Array<(acquired: boolean) => void> = []

  constructor(size: number) {
    this.free = size
  }

  /** Ждёт свободный слот; `false` — семафор закрыт (остановка). */
  async acquire(): Promise<boolean> {
    if (this.closed) {
      return false
    }

    if (this.free > 0) {
      this.free--

      return true
    }

    return new Promise<boolean>((resolve) => this.waiters.push(resolve))
  }

  /** Пробует занять слот без ожидания. */
  tryAcquire(): boolean {
    if (this.closed || this.free === 0) {
      return false
    }

    this.free--

    return true
  }

  release(): void {
    const waiter = this.waiters.shift()

    if (waiter) {
      // Слот сразу переходит ожидающему: счётчик не «прыгает».
      waiter(true)

      return
    }

    this.free++
  }

  close(): void {
    this.closed = true

    for (const waiter of this.waiters.splice(0)) {
      waiter(false)
    }
  }
}

/**
 * Консьюмер одного стрима (consumer group): читает сообщения, вызывает хендлер
 * и подтверждает их по выбранному `ackMode`.
 *
 * Повторяет `pkg/queue/consumer.go` + `handler.go` Go-сервиса:
 * - `XREADGROUP BLOCK` идёт по отдельному (дублированному) соединению: блокировка
 *   держит соединение и не должна мешать XACK/XADD основного клиента;
 * - раз в `reclaimIntervalMs` выполняется `XAUTOCLAIM`: сообщения «упавших»
 *   консьюмеров возвращаются в работу (at-least-once);
 * - пока хендлер работает, heartbeat раз в `reclaimIdleMs / 3` продлевает
 *   владение; потеря владения отменяет хендлер и сообщение не подтверждается;
 * - остановка отменяет активные хендлеры (в Go при shutdown отменяется их
 *   контекст): иначе хендлер без таймаута не дал бы консьюмеру остановиться;
 * - ошибка хендлера при `ackMode = on_success` оставляет сообщение в PEL —
 *   оно будет перехвачено по XAUTOCLAIM (ретраи — политика хендлера).
 */
export class StreamConsumer {
  private readonly key: string
  private readonly stream: string
  private readonly settings: QueueSettings
  private readonly consumerName = randomUUID()
  private readonly semaphore: Semaphore
  private readonly logger: LoggerService
  private readonly tracer = trace.getTracer('queue')

  private reader?: RedisClient
  private running = false
  private loop?: Promise<void>
  /** Активные хендлеры: stop() дожидается их завершения. */
  private readonly inFlight = new Set<Promise<void>>()
  /** Отменяторы активных хендлеров: stop() прерывает их, как отмена ctx в Go. */
  private readonly activeAborts = new Set<AbortController>()

  constructor(private readonly options: StreamConsumerOptions) {
    this.stream = options.stream
    this.settings = options.settings
    this.logger = options.logger
    this.key = queueStreamKey(options.prefix, options.stream)
    this.semaphore = new Semaphore(options.settings.concurrency)
  }

  /** Создаёт consumer group (если её нет) и запускает цикл чтения. */
  async start(): Promise<void> {
    if (this.running) {
      return
    }

    await this.createGroup()

    this.reader = duplicateRedisClient(this.options.owner)
    this.reader.on('error', (error: Error) => {
      this.logger.warn(`Очередь ${this.stream}: ошибка соединения для чтения: ${error.message}`)
    })

    this.running = true
    this.loop = this.consumeLoop()

    this.logger.log(
      `Очередь ${this.stream}: консьюмер ${this.consumerName} запущен ` +
        `(группа ${this.settings.group}, concurrency ${this.settings.concurrency})`,
    )
  }

  /**
   * Останавливает чтение, отменяет активные хендлеры, дожидается их завершения
   * (не дольше `shutdownTimeoutMs`) и закрывает читающее соединение.
   */
  async stop(): Promise<void> {
    if (!this.running) {
      return
    }

    this.running = false
    this.semaphore.close()

    const cancelled = this.cancelHandlers()

    if (cancelled > 0) {
      this.logger.log(`Очередь ${this.stream}: отменено активных хендлеров: ${cancelled}`)
    }

    const drained = (async (): Promise<void> => {
      await this.loop?.catch(() => undefined)
      await Promise.allSettled([...this.inFlight])
    })()

    const timedOut = await withTimeout(drained, this.options.shutdownTimeoutMs)

    if (timedOut) {
      this.logger.warn(
        `Очередь ${this.stream}: хендлеры не завершились за ${this.options.shutdownTimeoutMs}мс, ` +
          'неподтверждённые сообщения будут перехвачены по XAUTOCLAIM',
      )
    }

    const reader = this.reader
    this.reader = undefined

    if (reader) {
      await reader.quit().catch(() => reader.disconnect())
    }

    this.logger.log(`Очередь ${this.stream}: консьюмер остановлен`)
  }

  /**
   * Отменяет активные хендлеры. Отменённое сообщение не подтверждается: его
   * заберёт другой консьюмер группы по XAUTOCLAIM.
   */
  private cancelHandlers(): number {
    let cancelled = 0

    for (const controller of this.activeAborts) {
      if (!controller.signal.aborted) {
        controller.abort(new Error(`остановка консьюмера ${this.stream}`))
        cancelled++
      }
    }

    return cancelled
  }

  private async createGroup(): Promise<void> {
    try {
      // MKSTREAM: публикация и подписка не должны требовать ручного создания топика.
      await this.options.owner.xgroup('CREATE', this.key, this.settings.group, this.settings.startId, 'MKSTREAM')
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('BUSYGROUP')) {
        return
      }

      throw error
    }
  }

  /** Цикл чтения: занимаем слоты, забираем пачку, раздаём хендлерам. */
  private async consumeLoop(): Promise<void> {
    const scan: PendingScan = { cursor: '0-0', nextReclaimAt: 0 }

    while (this.running) {
      const reserved = await this.reserveSlots()

      if (reserved === 0) {
        return
      }

      let entries: StreamEntry[]

      try {
        entries = await this.fetch(reserved, scan)
      } catch (error) {
        this.releaseSlots(reserved)

        if (!this.running) {
          return
        }

        this.report('read', error)
        await sleep(500)
        continue
      }

      this.releaseSlots(reserved - entries.length)

      if (entries.length === 0) {
        // Страховка от «горячего» цикла: XREADGROUP BLOCK обычно ждёт сам, но
        // прокси/тестовый клиент могут отвечать мгновенно — отдаём event loop.
        await sleep(0)
      }

      for (const entry of entries) {
        this.dispatch(entry)
      }
    }
  }

  /** Занимает до `batchSize` слотов, ожидая только первый (как `reserve` в Go). */
  private async reserveSlots(): Promise<number> {
    if (!(await this.semaphore.acquire())) {
      return 0
    }

    let granted = 1

    while (granted < this.settings.batchSize && this.semaphore.tryAcquire()) {
      granted++
    }

    return granted
  }

  private releaseSlots(count: number): void {
    for (let released = 0; released < count; released++) {
      this.semaphore.release()
    }
  }

  private dispatch(entry: StreamEntry): void {
    const task = this.handle(entry)
      .catch((error: unknown) => this.report('handler', error))
      .finally(() => {
        this.inFlight.delete(task)
        this.semaphore.release()
      })

    this.inFlight.add(task)
  }

  /**
   * Сначала дочитываем pending-список (свой курсор XAUTOCLAIM), затем новые
   * сообщения. Пока курсор не вернулся в начало, повторный скан не запускаем:
   * PEL большого размера нельзя обходить на каждом тике.
   */
  private async fetch(count: number, scan: PendingScan): Promise<StreamEntry[]> {
    if (Date.now() >= scan.nextReclaimAt) {
      let reclaimed: { entries: StreamEntry[]; cursor: string }

      try {
        reclaimed = await this.reclaim(scan.cursor, count)
      } catch (error) {
        scan.nextReclaimAt = Date.now() + this.settings.reclaimIntervalMs
        throw error
      }

      scan.cursor = reclaimed.cursor

      if (reclaimed.cursor === '0-0') {
        scan.nextReclaimAt = Date.now() + this.settings.reclaimIntervalMs
      }

      if (reclaimed.entries.length > 0) {
        return reclaimed.entries
      }
    }

    return this.read(count)
  }

  private async read(count: number): Promise<StreamEntry[]> {
    const reply = await this.requireReader().xreadgroup(
      'GROUP',
      this.settings.group,
      this.consumerName,
      'COUNT',
      count,
      'BLOCK',
      this.settings.blockTimeoutMs,
      'STREAMS',
      this.key,
      '>',
    )

    return parseStreamReply(reply)
  }

  private async reclaim(start: string, count: number): Promise<{ entries: StreamEntry[]; cursor: string }> {
    const reply = (await this.requireReader().xautoclaim(
      this.key,
      this.settings.group,
      this.consumerName,
      this.settings.reclaimIdleMs,
      start,
      'COUNT',
      count,
    )) as [string, unknown, unknown]

    const [cursor, rawEntries] = reply
    const entries = parseEntries(rawEntries)

    if (entries.length > 0) {
      this.options.metrics.reclaimedTotal.inc({ stream: this.stream, group: this.settings.group }, entries.length)
    }

    return { entries, cursor }
  }

  private requireReader(): RedisClient {
    if (!this.reader) {
      throw new Error(`Очередь ${this.stream}: читающее соединение не открыто`)
    }

    return this.reader
  }

  /** Обрабатывает одно сообщение: decode → ack-mode → хендлер → ack. */
  private async handle(entry: StreamEntry): Promise<void> {
    if (!this.running) {
      return
    }

    const span = this.tracer.startSpan(
      'queue.process',
      {
        kind: SpanKind.CONSUMER,
        attributes: {
          'messaging.system': 'redis',
          'messaging.destination.name': this.stream,
          'messaging.operation.name': 'process',
          'messaging.operation.type': 'process',
          'messaging.consumer.group.name': this.settings.group,
          'messaging.client.id': this.consumerName,
          'messaging.message.id': entry.id,
          'queue.ack_mode': this.settings.ackMode,
        },
      },
      extractTraceContext(entry.fields),
    )

    try {
      let message: QueueMessage

      try {
        message = decodeMessage(this.stream, entry)
      } catch (error) {
        // Сообщение без payload остаётся в PEL (как в Go-реализации): оно не
        // теряется, но требует разбора через XPENDING. Ошибка видна в метрике.
        this.report('decode', error)

        return
      }

      if (this.settings.ackMode === 'before_handle') {
        try {
          await this.ownership(entry.id, 'ack')
        } catch (error) {
          this.report('ack', error)

          return
        }
      }

      const { failure, aborted } = await this.execute(message)

      if (failure) {
        span.recordException(failure instanceof Error ? failure : new Error(String(failure)))
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(failure) })
        this.report('handler', new Error(`сообщение ${entry.id}: ${describe(failure)}`))
      }

      // Таймаут/потеря владения/остановка: не подтверждаем — вернётся по XAUTOCLAIM.
      if (aborted) {
        return
      }

      if (this.settings.ackMode === 'after_handle' || (this.settings.ackMode === 'on_success' && !failure)) {
        try {
          await this.ownership(entry.id, 'ack')
        } catch (error) {
          this.report('ack', error)
        }
      }
    } finally {
      span.end()
    }
  }

  /**
   * Вызывает хендлер с таймаутом и heartbeat. Возвращает ошибку и признак
   * отмены: отменённое сообщение не подтверждается, даже если хендлер вернул
   * управление без исключения.
   */
  private async execute(message: QueueMessage): Promise<{ failure?: unknown; aborted: boolean }> {
    const controller = new AbortController()
    const timeoutMs = this.settings.handlerTimeoutMs
    const timer =
      timeoutMs > 0
        ? setTimeout(() => controller.abort(new Error(`таймаут обработки ${timeoutMs}мс`)), timeoutMs)
        : undefined

    timer?.unref?.()
    this.activeAborts.add(controller)

    // Остановка могла начаться между чтением пачки и стартом хендлера.
    if (!this.running) {
      controller.abort(new Error(`остановка консьюмера ${this.stream}`))
    }

    // При before_handle сообщение уже подтверждено: продлевать владение нечего.
    const heartbeat = this.settings.ackMode === 'before_handle' ? undefined : this.heartbeat(message.id, controller)

    this.options.metrics.messageLag.observe(
      { stream: this.stream, group: this.settings.group },
      Math.max(0, Date.now() - message.timestamp.getTime()) / 1000,
    )

    const startedAt = Date.now()
    let failure: unknown

    try {
      await this.options.handler(message, { signal: controller.signal })
    } catch (error) {
      failure = error
    } finally {
      this.activeAborts.delete(controller)

      if (timer) {
        clearTimeout(timer)
      }
    }

    if (!failure && controller.signal.aborted) {
      failure = controller.signal.reason
    }

    heartbeat?.stop()

    this.options.metrics.processedTotal.inc({
      stream: this.stream,
      group: this.settings.group,
      error: errorLabel(failure),
    })
    this.options.metrics.handlerDuration.observe(
      { stream: this.stream, group: this.settings.group },
      (Date.now() - startedAt) / 1000,
    )

    return { failure, aborted: controller.signal.aborted }
  }

  /** Продлевает владение сообщением; потеря владения отменяет хендлер. */
  private heartbeat(id: string, controller: AbortController): { stop: () => void } {
    const period = Math.max(1, Math.floor(this.settings.reclaimIdleMs / 3))
    let timer: NodeJS.Timeout | undefined
    let stopped = false

    const schedule = (): void => {
      timer = setTimeout(() => void tick(), period)
      timer.unref?.()
    }

    const tick = async (): Promise<void> => {
      if (stopped) {
        return
      }

      try {
        await this.ownership(id, 'renew')

        if (!stopped) {
          schedule()
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          this.report('renew', error)
          controller.abort(error)
        }
      }
    }

    schedule()

    return {
      stop: () => {
        stopped = true

        if (timer) {
          clearTimeout(timer)
        }
      },
    }
  }

  private async ownership(id: string, operation: 'ack' | 'renew'): Promise<void> {
    const result = await this.options.owner.queueOwnership(
      this.key,
      this.settings.group,
      this.consumerName,
      id,
      operation,
    )

    if (!result) {
      throw new Error(`владение сообщением ${id} потеряно (владелец сменился)`)
    }
  }

  private report(operation: string, error: unknown): void {
    this.options.metrics.errorsTotal.inc({
      stream: this.stream,
      group: this.settings.group,
      operation,
    })
    this.logger.warn(`Очередь ${this.stream} (группа ${this.settings.group}): ${operation}: ${describe(error)}`)
  }
}

/** Приводит ошибку к строке для логов. */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Разбирает список записей стрима: [[id, fields], ...]. */
function parseEntries(raw: unknown): StreamEntry[] {
  if (!Array.isArray(raw)) {
    return []
  }

  const entries: StreamEntry[] = []

  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) {
      continue
    }

    const [id, fields] = item as [string, unknown]
    entries.push({ id, fields: toFields(fields) })
  }

  return entries
}

/** Разбирает ответ XREADGROUP: [[stream, entries], ...]. */
export function parseStreamReply(reply: unknown): StreamEntry[] {
  if (!Array.isArray(reply)) {
    return []
  }

  const entries: StreamEntry[] = []

  for (const streamReply of reply) {
    if (Array.isArray(streamReply) && streamReply.length >= 2) {
      entries.push(...parseEntries(streamReply[1]))
    }
  }

  return entries
}

/** Поля записи: ioredis отдаёт плоский массив [field, value, ...]. */
function toFields(raw: unknown): StreamEntryFields {
  const fields: StreamEntryFields = {}

  if (Array.isArray(raw)) {
    for (let index = 0; index + 1 < raw.length; index += 2) {
      fields[String(raw[index])] = String(raw[index + 1])
    }

    return fields
  }

  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      fields[key] = String(value)
    }
  }

  return fields
}

/** Достаёт payload и время публикации из записи стрима. */
export function decodeMessage(stream: string, entry: StreamEntry): QueueMessage {
  const payload = entry.fields.payload

  if (payload === undefined) {
    throw new Error(`сообщение ${entry.id} без поля payload`)
  }

  const milliseconds = Number(entry.id.split('-')[0])

  if (!Number.isFinite(milliseconds)) {
    throw new Error(`некорректный ID стрима «${entry.id}»`)
  }

  return {
    id: entry.id,
    stream,
    payload: Buffer.from(payload, 'utf8'),
    timestamp: new Date(milliseconds),
  }
}

/** Экспорт для тестов: запись в том виде, в каком её ждёт разбор. */
export type { StreamEntry }

