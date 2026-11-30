import type { LoggerService } from '@nestjs/common'
import type { RedisClient } from '../redis/redis.client'
import type { QueueSettings } from './queue.config'
import { DEFAULT_QUEUE_SETTINGS } from './queue.config'
import type { QueueMetrics } from './queue.metrics'
import { decodeMessage, parseStreamReply, StreamConsumer, type QueueHandler } from './stream.consumer'

const STREAM_KEY = 'queue-test-stream'
const ENTRY_ID = '1700000000000-0'

/** Настройки с минимальными таймаутами, чтобы тесты не ждали. */
function settings(overrides: Partial<QueueSettings> = {}): QueueSettings {
  return {
    ...DEFAULT_QUEUE_SETTINGS,
    group: 'test-group',
    concurrency: 1,
    batchSize: 1,
    blockTimeoutMs: 1,
    reclaimIntervalMs: 600_000,
    reclaimIdleMs: 60_000,
    ...overrides,
  }
}

/** Дожидается условия: цикл консьюмера асинхронный. */
async function waitFor(assertion: () => void, timeoutMs = 1_500): Promise<void> {
  const deadline = Date.now() + timeoutMs

  for (;;) {
    try {
      assertion()

      return
    } catch (error) {
      if (Date.now() > deadline) {
        throw error
      }

      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }
}

interface TestContext {
  consumer: StreamConsumer
  owner: { xgroup: jest.Mock; queueOwnership: jest.Mock; duplicate: jest.Mock }
  reader: {
    on: jest.Mock
    xreadgroup: jest.Mock
    xautoclaim: jest.Mock
    quit: jest.Mock
    disconnect: jest.Mock
  }
  metrics: Record<string, { inc: jest.Mock; observe: jest.Mock }>
  calls: string[]
}

function makeContext(handler: QueueHandler, overrides: Partial<QueueSettings> = {}): TestContext {
  const calls: string[] = []

  const reader = {
    on: jest.fn(),
    xreadgroup: jest.fn(),
    xautoclaim: jest.fn(async () => ['0-0', [], []]),
    quit: jest.fn(async () => 'OK'),
    disconnect: jest.fn(),
  }

  const owner = {
    xgroup: jest.fn(async () => 'OK'),
    queueOwnership: jest.fn(async () => 1),
    duplicate: jest.fn(() => reader),
  }

  const metric = (): { inc: jest.Mock; observe: jest.Mock } => ({ inc: jest.fn(), observe: jest.fn() })
  const metrics = {
    publishedTotal: metric(),
    processedTotal: metric(),
    errorsTotal: metric(),
    reclaimedTotal: metric(),
    handlerDuration: metric(),
    messageLag: metric(),
  }

  const logger = {
    log: jest.fn((message: string) => void calls.push(`log:${message}`)),
    warn: jest.fn((message: string) => void calls.push(`warn:${message}`)),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
    fatal: jest.fn(),
  } as unknown as LoggerService

  const consumer = new StreamConsumer({
    stream: 'test-stream',
    settings: settings(overrides),
    prefix: 'queue-test',
    owner: owner as unknown as RedisClient,
    handler,
    metrics: metrics as unknown as QueueMetrics,
    logger,
    shutdownTimeoutMs: 500,
  })

  return { consumer, owner, reader, metrics, calls }
}

/** Один раз отдаёт сообщение, дальше — пустые ответы (как блокирующее чтение). */
function readOnce(reader: TestContext['reader'], fields: string[] = ['payload', '{"n":1}']): void {
  let reads = 0

  reader.xreadgroup.mockImplementation(async () => {
    reads++

    if (reads === 1) {
      return [[STREAM_KEY, [[ENTRY_ID, fields]]]]
    }

    await new Promise((resolve) => setTimeout(resolve, 5))

    return null
  })
}

describe('StreamConsumer', () => {
  it('создаёт группу, читает сообщение и подтверждает его после успешного хендлера', async () => {
    const handled: string[] = []
    const ctx = makeContext((message) => {
      handled.push(message.payload.toString('utf8'))
      ctx.calls.push('handler')
    })
    readOnce(ctx.reader)
    ctx.owner.queueOwnership.mockImplementation(async () => {
      ctx.calls.push('ack')

      return 1
    })

    await ctx.consumer.start()
    await waitFor(() => expect(ctx.calls).toContain('ack'))
    await ctx.consumer.stop()

    expect(ctx.owner.xgroup).toHaveBeenCalledWith(
      'CREATE',
      'queue-test:test-stream',
      'test-group',
      '0',
      'MKSTREAM',
    )
    expect(handled).toEqual(['{"n":1}'])
    // ack идёт после хендлера — режим on_success.
    expect(ctx.calls.indexOf('handler')).toBeLessThan(ctx.calls.indexOf('ack'))
    expect(ctx.metrics.processedTotal.inc).toHaveBeenCalledWith({
      stream: 'test-stream',
      group: 'test-group',
      error: 'false',
    })
    expect(ctx.metrics.messageLag.observe).toHaveBeenCalled()
  })

  it('BUSYGROUP при создании группы не считается ошибкой', async () => {
    const ctx = makeContext(jest.fn())
    ctx.owner.xgroup.mockRejectedValueOnce(new Error('BUSYGROUP Consumer Group name already exists'))
    readOnce(ctx.reader)

    await expect(ctx.consumer.start()).resolves.toBeUndefined()
    await ctx.consumer.stop()
  })

  it('прочие ошибки создания группы пробрасываются', async () => {
    const ctx = makeContext(jest.fn())
    ctx.owner.xgroup.mockRejectedValueOnce(new Error('ERR no such key'))

    await expect(ctx.consumer.start()).rejects.toThrow('no such key')
  })

  it('ошибка хендлера при on_success: сообщение не подтверждается, ошибка в метрике', async () => {
    const ctx = makeContext(async () => {
      throw new Error('домен упал')
    })
    readOnce(ctx.reader)

    await ctx.consumer.start()
    await waitFor(() =>
      expect(ctx.metrics.errorsTotal.inc).toHaveBeenCalledWith({
        stream: 'test-stream',
        group: 'test-group',
        operation: 'handler',
      }),
    )
    await ctx.consumer.stop()

    expect(ctx.owner.queueOwnership).not.toHaveBeenCalled()
    expect(ctx.metrics.processedTotal.inc).toHaveBeenCalledWith(expect.objectContaining({ error: 'true' }))
  })

  it('ackMode=before_handle: XACK до хендлера, heartbeat не запускается', async () => {
    const ctx = makeContext(
      async () => {
        ctx.calls.push('handler')
      },
      { ackMode: 'before_handle' },
    )
    ctx.owner.queueOwnership.mockImplementation(async () => {
      ctx.calls.push('ack')

      return 1
    })
    readOnce(ctx.reader)

    await ctx.consumer.start()
    await waitFor(() => expect(ctx.calls).toContain('handler'))
    await ctx.consumer.stop()

    expect(ctx.calls.indexOf('ack')).toBeLessThan(ctx.calls.indexOf('handler'))
    expect(ctx.owner.queueOwnership).toHaveBeenCalledWith(
      'queue-test:test-stream',
      'test-group',
      expect.any(String),
      ENTRY_ID,
      'ack',
    )
  })

  it('ackMode=after_handle: сообщение подтверждается и при ошибке хендлера', async () => {
    const ctx = makeContext(
      async () => {
        throw new Error('домен упал')
      },
      { ackMode: 'after_handle' },
    )
    readOnce(ctx.reader)

    await ctx.consumer.start()
    await waitFor(() => expect(ctx.owner.queueOwnership).toHaveBeenCalled())
    await ctx.consumer.stop()

    expect(ctx.owner.queueOwnership).toHaveBeenCalledWith(
      'queue-test:test-stream',
      'test-group',
      expect.any(String),
      ENTRY_ID,
      'ack',
    )
  })

  it('сообщение без payload не теряется: ноль вызовов хендлера, ошибка decode', async () => {
    const handler = jest.fn()
    const ctx = makeContext(handler)
    readOnce(ctx.reader, ['other', 'value'])

    await ctx.consumer.start()
    await waitFor(() =>
      expect(ctx.metrics.errorsTotal.inc).toHaveBeenCalledWith(expect.objectContaining({ operation: 'decode' })),
    )
    await ctx.consumer.stop()

    expect(handler).not.toHaveBeenCalled()
    expect(ctx.owner.queueOwnership).not.toHaveBeenCalled()
  })

  it('XAUTOCLAIM возвращает «зависшие» сообщения на повторную обработку', async () => {
    const handler = jest.fn()
    const ctx = makeContext(handler, { reclaimIntervalMs: 1 })
    ctx.reader.xautoclaim.mockResolvedValueOnce(['0-0', [[ENTRY_ID, ['payload', 'retry']]], []])
    ctx.reader.xreadgroup.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))

      return null
    })

    await ctx.consumer.start()
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1))
    await ctx.consumer.stop()

    expect(ctx.metrics.reclaimedTotal.inc).toHaveBeenCalledWith({ stream: 'test-stream', group: 'test-group' }, 1)
  })

  it('потеря владения отменяет хендлер и не подтверждает сообщение', async () => {
    const ctx = makeContext(
      (_message, handlerCtx) =>
        new Promise<void>((resolve) => {
          handlerCtx.signal.addEventListener('abort', () => resolve(), { once: true })
        }),
      { reclaimIdleMs: 9 },
    )
    ctx.owner.queueOwnership.mockResolvedValue(0)
    readOnce(ctx.reader)

    await ctx.consumer.start()
    await waitFor(() =>
      expect(ctx.metrics.errorsTotal.inc).toHaveBeenCalledWith(expect.objectContaining({ operation: 'renew' })),
    )
    await ctx.consumer.stop()

    expect(ctx.owner.queueOwnership).toHaveBeenCalledWith(
      'queue-test:test-stream',
      'test-group',
      expect.any(String),
      ENTRY_ID,
      'renew',
    )
  })

  it('stop() отменяет активные хендлеры и не подтверждает сообщение', async () => {
    let handled = false
    const ctx = makeContext(
      (_message, handlerCtx) => {
        handled = true

        return new Promise<void>((_resolve, reject) => {
          handlerCtx.signal.addEventListener('abort', () => reject(handlerCtx.signal.reason), { once: true })
        })
      },
      { handlerTimeoutMs: 0 },
    )
    readOnce(ctx.reader)

    await ctx.consumer.start()
    await waitFor(() => expect(handled).toBe(true))
    await ctx.consumer.stop()

    expect(ctx.calls).toContain('log:Очередь test-stream: отменено активных хендлеров: 1')
    expect(ctx.owner.queueOwnership).not.toHaveBeenCalledWith(
      STREAM_KEY,
      'test-group',
      expect.any(String),
      ENTRY_ID,
      'ack',
    )
    expect(ctx.metrics.errorsTotal.inc).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'handler' }),
    )
  })

  it('stop() закрывает читающее соединение и не запускает цикл повторно', async () => {
    const ctx = makeContext(jest.fn())
    ctx.reader.xreadgroup.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))

      return null
    })

    await ctx.consumer.start()
    await ctx.consumer.stop()
    await ctx.consumer.stop()

    expect(ctx.reader.quit).toHaveBeenCalledTimes(1)
  })
})

describe('разбор записей стрима', () => {
  it('parseStreamReply разбирает вложенный ответ XREADGROUP', () => {
    const entries = parseStreamReply([[STREAM_KEY, [[ENTRY_ID, ['payload', 'x', 'traceparent', 't']]]]])

    expect(entries).toEqual([{ id: ENTRY_ID, fields: { payload: 'x', traceparent: 't' } }])
  })

  it('parseStreamReply понимает объектную форму полей', () => {
    const entries = parseStreamReply([[STREAM_KEY, [[ENTRY_ID, { payload: 'y' }]]]])

    expect(entries[0].fields).toEqual({ payload: 'y' })
  })

  it('parseStreamReply возвращает пустой список для null (таймаут BLOCK)', () => {
    expect(parseStreamReply(null)).toEqual([])
  })

  it('decodeMessage восстанавливает payload и время публикации', () => {
    const message = decodeMessage('test-stream', { id: ENTRY_ID, fields: { payload: '{"a":1}' } })

    expect(message.payload.toString('utf8')).toBe('{"a":1}')
    expect(message.timestamp.getTime()).toBe(1_700_000_000_000)
  })

  it('decodeMessage падает без payload', () => {
    expect(() => decodeMessage('test-stream', { id: ENTRY_ID, fields: {} })).toThrow('без поля payload')
  })
})

