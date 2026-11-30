import type { Consumer, EachBatchPayload, Kafka, KafkaMessage } from 'kafkajs'
import type { AppSettings, KafkaConsumerSettings, TypedConfigService } from '../../config/app.settings'
import type { KafkaMetrics } from './kafka.metrics'
import { KafkaConsumerService, type KafkaIncomingMessage } from './kafka-consumer.service'

/** Настройки консьюмера для тестов: минимальные задержки ретраев. */
function consumerSettings(overrides: Partial<KafkaConsumerSettings> = {}): KafkaConsumerSettings {
  return {
    groupId: 'test-group',
    disabled: false,
    offsetReset: 'latest',
    handlerTimeoutMs: 0,
    retryMaxAttempts: 3,
    retryInitialMs: 1,
    retryMaxMs: 2,
    ackOnError: true,
    maxPollRecords: 2,
    ...overrides,
  }
}

interface TestContext {
  service: KafkaConsumerService
  consumer: {
    on: jest.Mock
    connect: jest.Mock
    subscribe: jest.Mock
    run: jest.Mock
    stop: jest.Mock
    disconnect: jest.Mock
  }
  kafka: { consumer: jest.Mock }
  metrics: { pollInc: jest.Mock; observe: jest.Mock }
  /** eachBatch-обработчик, переданный в consumer.run(). */
  eachBatch: () => (payload: EachBatchPayload) => Promise<void>
}

function makeContext(overrides: Partial<KafkaConsumerSettings> = {}): TestContext {
  const consumer = {
    on: jest.fn(),
    connect: jest.fn(async () => undefined),
    subscribe: jest.fn(async () => undefined),
    run: jest.fn(),
    stop: jest.fn(async () => undefined),
    disconnect: jest.fn(async () => undefined),
  }

  const kafka = { consumer: jest.fn(() => consumer as unknown as Consumer) }

  const config = {
    get: (path: string) =>
      path === 'app.kafka'
        ? ({ name: 'test-service', consumer: consumerSettings(overrides) } as AppSettings['kafka'])
        : 1_000,
  } as unknown as TypedConfigService

  const metrics = { pollInc: jest.fn(), observe: jest.fn() }

  const service = new KafkaConsumerService(kafka as unknown as Kafka, config, {
    consumerGroupPollTotal: { inc: metrics.pollInc },
    consumerGroupHandle: { observe: metrics.observe },
  } as unknown as KafkaMetrics)

  let eachBatch: ((payload: EachBatchPayload) => Promise<void>) | undefined
  consumer.run.mockImplementation(async (options: { eachBatch?: (payload: EachBatchPayload) => Promise<void> }) => {
    eachBatch = options.eachBatch
  })

  return {
    service,
    consumer,
    kafka,
    metrics,
    eachBatch: () => {
      if (!eachBatch) {
        throw new Error('eachBatch не зарегистрирован: сначала вызовите start()')
      }

      return eachBatch
    },
  }
}

function makeMessage(offset: string, value: unknown = { event: 'bot_update' }): KafkaMessage {
  return {
    offset,
    timestamp: '1700000000000',
    key: Buffer.from('key'),
    value: Buffer.from(JSON.stringify(value)),
    headers: { 'x-trace': 'trace-1' },
    attributes: 0,
  } as unknown as KafkaMessage
}

function makeBatch(topic: string, messages: KafkaMessage[], partition = 0): EachBatchPayload {
  return { batch: { topic, partition, messages } } as unknown as EachBatchPayload
}

describe('KafkaConsumerService', () => {
  it('без подписок не подключается к брокеру', async () => {
    const ctx = makeContext()

    await ctx.service.start()

    expect(ctx.kafka.consumer).not.toHaveBeenCalled()
  })

  it('подключается, подписывается на топики и запускает чтение', async () => {
    const ctx = makeContext({ offsetReset: 'earliest' })
    ctx.service.subscribe('events', jest.fn())
    ctx.service.subscribe('audit', jest.fn())

    await ctx.service.start()

    expect(ctx.kafka.consumer).toHaveBeenCalledWith({ groupId: 'test-group' })
    expect(ctx.consumer.connect).toHaveBeenCalledTimes(1)
    expect(ctx.consumer.subscribe).toHaveBeenCalledWith({ topic: 'events', fromBeginning: true })
    expect(ctx.consumer.subscribe).toHaveBeenCalledWith({ topic: 'audit', fromBeginning: true })
    expect(ctx.consumer.run).toHaveBeenCalledTimes(1)
  })

  it('KAFKA_CONSUMER_DISABLED=true оставляет консьюмер выключенным', async () => {
    const ctx = makeContext({ disabled: true })
    ctx.service.subscribe('events', jest.fn())

    await ctx.service.start()

    expect(ctx.kafka.consumer).not.toHaveBeenCalled()
  })

  it('ошибка подключения пробрасывается и соединение закрывается', async () => {
    const ctx = makeContext()
    ctx.service.subscribe('events', jest.fn())
    ctx.consumer.connect.mockRejectedValueOnce(new Error('брокер недоступен'))

    await expect(ctx.service.start()).rejects.toThrow('брокер недоступен')
    expect(ctx.consumer.disconnect).toHaveBeenCalled()

    // Повторный старт возможен: неудачная попытка не «залипает».
    await expect(ctx.service.start()).resolves.toBeUndefined()
  })

  it('успешная обработка: хендлер получает сообщение, метрики без ошибки', async () => {
    const ctx = makeContext()
    const received: KafkaIncomingMessage[] = []
    ctx.service.subscribe('events', (message) => {
      received.push(message)
    })
    await ctx.service.start()

    await ctx.eachBatch()(makeBatch('events', [makeMessage('1'), makeMessage('2')]))

    expect(received).toHaveLength(2)
    expect(received[0]).toMatchObject({
      topic: 'events',
      partition: 0,
      offset: '1',
      key: 'key',
      headers: { 'x-trace': 'trace-1' },
    })
    expect(JSON.parse(received[0].value ?? '')).toEqual({ event: 'bot_update' })
    // Батч полный (2 сообщения при лимите 2) — is_full=true.
    expect(ctx.metrics.pollInc).toHaveBeenCalledWith(
      { name: 'test-service', group: 'test-group', topic: 'events', partition: '0', is_full: 'true' },
      2,
    )
    expect(ctx.metrics.observe).toHaveBeenCalledWith(expect.objectContaining({ error: 'false' }), expect.any(Number))
  })

  it('ошибка хендлера ретраится, затем (ackOnError=true) сообщение пропускается', async () => {
    const ctx = makeContext()
    const handler = jest.fn(async () => {
      throw new Error('обработка не удалась')
    })
    ctx.service.subscribe('events', handler)
    await ctx.service.start()

    await expect(ctx.eachBatch()(makeBatch('events', [makeMessage('1')]))).resolves.toBeUndefined()

    expect(handler).toHaveBeenCalledTimes(3)
    expect(ctx.metrics.observe).toHaveBeenCalledWith(expect.objectContaining({ error: 'true' }), expect.any(Number))
  })

  it('ackOnError=false: батч не коммитится — ошибка пробрасывается в kafkajs', async () => {
    const ctx = makeContext({ ackOnError: false, retryMaxAttempts: 1 })
    ctx.service.subscribe('events', async () => {
      throw new Error('обработка не удалась')
    })
    await ctx.service.start()

    await expect(ctx.eachBatch()(makeBatch('events', [makeMessage('1')]))).rejects.toThrow('обработка не удалась')
  })

  it('таймаут обработки отменяет хендлер и считается ошибкой', async () => {
    const ctx = makeContext({ handlerTimeoutMs: 10, retryMaxAttempts: 1 })
    let aborted = false
    ctx.service.subscribe('events', async (_message, handlerCtx) => {
      await new Promise((resolve) => setTimeout(resolve, 40))
      aborted = handlerCtx.signal.aborted
    })
    await ctx.service.start()

    await ctx.eachBatch()(makeBatch('events', [makeMessage('1')]))

    expect(aborted).toBe(true)
    expect(ctx.metrics.observe).toHaveBeenCalledWith(expect.objectContaining({ error: 'true' }), expect.any(Number))
  })

  it('stop() останавливает и отключает консьюмер, повторный вызов безопасен', async () => {
    const ctx = makeContext()
    ctx.service.subscribe('events', jest.fn())
    await ctx.service.start()

    await ctx.service.stop()
    await ctx.service.stop()

    expect(ctx.consumer.stop).toHaveBeenCalledTimes(1)
    expect(ctx.consumer.disconnect).toHaveBeenCalledTimes(1)
  })

  it('подписка после старта и повторная подписка запрещены', async () => {
    const ctx = makeContext()
    ctx.service.subscribe('events', jest.fn())

    expect(() => ctx.service.subscribe('events', jest.fn())).toThrow('уже подписан')

    await ctx.service.start()

    expect(() => ctx.service.subscribe('audit', jest.fn())).toThrow('после старта')
  })

  it('батч по топику без хендлера не роняет консьюмер', async () => {
    const ctx = makeContext()
    ctx.service.subscribe('events', jest.fn())
    await ctx.service.start()

    await expect(ctx.eachBatch()(makeBatch('unknown', [makeMessage('1')]))).resolves.toBeUndefined()
    expect(ctx.metrics.pollInc).not.toHaveBeenCalled()
  })
})


