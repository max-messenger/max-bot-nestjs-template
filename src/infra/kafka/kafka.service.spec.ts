import type { Producer } from 'kafkajs'
import type { AppSettings, TypedConfigService } from '../../config/app.settings'
import type { KafkaMetrics } from './kafka.metrics'
import { KafkaService } from './kafka.service'

interface TestContext {
  service: KafkaService
  kafka: { producer: jest.Mock }
  producer: { connect: jest.Mock; send: jest.Mock; disconnect: jest.Mock }
  inc: jest.Mock
}

function makeContext(overrides: Partial<AppSettings['kafka']> = {}): TestContext {
  const producer = {
    connect: jest.fn(async () => undefined),
    send: jest.fn(async () => undefined),
    disconnect: jest.fn(async () => undefined),
  }

  const kafka = { producer: jest.fn(() => producer as unknown as Producer) }

  const settings: AppSettings['kafka'] = {
    brokers: ['localhost:19092'],
    clientId: 'test-service',
    name: 'test-service',
    analyticTopic: 'bot-events',
    disabled: false,
    consumer: {} as AppSettings['kafka']['consumer'],
    ...overrides,
  }

  const config = { get: () => settings } as unknown as TypedConfigService
  const inc = jest.fn()

  const service = new KafkaService(kafka as never, config, {
    producerSendTotal: { inc },
  } as unknown as KafkaMetrics)

  return { service, kafka, producer, inc }
}

describe('KafkaService', () => {
  it('шлёт событие и считает метрику без ошибки', async () => {
    const ctx = makeContext()

    await ctx.service.sendEvent({ event: 'bot_update' })

    expect(ctx.producer.connect).toHaveBeenCalledTimes(1)
    expect(ctx.producer.send).toHaveBeenCalledWith({
      topic: 'bot-events',
      messages: [{ value: expect.stringContaining('"event":"bot_update"') }],
    })
    // Подключение переиспользуется: второй вызов не создаёт новый продюсер.
    await ctx.service.sendEvent({ event: 'bot_update' })
    expect(ctx.kafka.producer).toHaveBeenCalledTimes(1)
    expect(ctx.inc).toHaveBeenCalledWith({ name: 'test-service', topic: 'bot-events', error: 'false' })
  })

  it('ошибка отправки отключает аналитику и считается в метрике', async () => {
    const ctx = makeContext()
    ctx.producer.send.mockRejectedValueOnce(new Error('брокер недоступен'))

    await expect(ctx.service.sendEvent({ event: 'bot_update' })).resolves.toBeUndefined()
    // После ошибки отправка не повторяется — «предохранитель» до перезапуска.
    await ctx.service.sendEvent({ event: 'bot_update' })

    expect(ctx.producer.send).toHaveBeenCalledTimes(1)
    expect(ctx.inc).toHaveBeenCalledWith({ name: 'test-service', topic: 'bot-events', error: 'true' })
  })

  it('KAFKA_DISABLED=true не подключается к брокеру', async () => {
    const ctx = makeContext({ disabled: true })

    await ctx.service.sendEvent({ event: 'bot_update' })

    expect(ctx.kafka.producer).not.toHaveBeenCalled()
    expect(ctx.inc).not.toHaveBeenCalled()
    expect(ctx.service.isHealthy()).toBe(true)
  })
})
