import { Logger } from '@nestjs/common'
import type { TypedConfigService } from '../../config/app.settings'
import {
  KafkaConsumerService,
  type KafkaIncomingMessage,
  type KafkaMessageHandler,
} from '../../infra/kafka/kafka-consumer.service'
import { BotEventsConsumer } from './bot-events.consumer'

function makeConsumer(): { subscribe: jest.Mock; topic: () => string; handler: () => KafkaMessageHandler } {
  const subscribe = jest.fn()

  return {
    subscribe,
    topic: () => subscribe.mock.calls[0][0] as string,
    handler: () => subscribe.mock.calls[0][1] as KafkaMessageHandler,
  }
}

function makeMessage(value: string | null): KafkaIncomingMessage {
  return {
    topic: 'bot-events',
    partition: 0,
    offset: '42',
    timestamp: '1700000000000',
    key: null,
    value,
    raw: value ? Buffer.from(value) : null,
    headers: {},
  }
}

describe('BotEventsConsumer', () => {
  const config = {
    get: (path: string) => (path === 'app.kafka.analyticTopic' ? 'bot-events' : undefined),
  } as unknown as TypedConfigService

  it('подписывается на топик аналитики при инициализации модуля', () => {
    const consumer = makeConsumer()

    new BotEventsConsumer(config, consumer as unknown as KafkaConsumerService).onModuleInit()

    expect(consumer.subscribe).toHaveBeenCalledTimes(1)
    expect(consumer.topic()).toBe('bot-events')
  })

  it('логирует событие и не падает на битом JSON', () => {
    const consumer = makeConsumer()
    const debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const service = new BotEventsConsumer(config, consumer as unknown as KafkaConsumerService)
    service.onModuleInit()

    const handler = consumer.handler()

    expect(() =>
      handler(makeMessage('{"event":"bot_update","update_type":"message_created"}'), {
        signal: new AbortController().signal,
        attempt: 1,
      }),
    ).not.toThrow()
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('bot_update'))

    // Битое сообщение не ретраится (иначе партиция встанет) — только warning.
    expect(() => handler(makeMessage('{не json'), { signal: new AbortController().signal, attempt: 1 })).not.toThrow()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('пропущено нечитаемое событие'))

    debug.mockRestore()
    warn.mockRestore()
  })

  it('сообщение без тела пропускается', () => {
    const consumer = makeConsumer()
    const debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const service = new BotEventsConsumer(config, consumer as unknown as KafkaConsumerService)
    service.onModuleInit()

    consumer.handler()(makeMessage(null), { signal: new AbortController().signal, attempt: 1 })

    expect(debug).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()

    debug.mockRestore()
    warn.mockRestore()
  })
})
