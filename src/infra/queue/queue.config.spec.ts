import {
  DEFAULT_QUEUE_SETTINGS,
  queueStreamKey,
  resolveQueueSettings,
  validateQueueSettings,
} from './queue.config'

/** Валидные настройки: `batchSize: 0` — это «не задано», до нормализации невалидно. */
const VALID = { ...DEFAULT_QUEUE_SETTINGS, batchSize: 1 }

describe('queue.config', () => {
  it('не заданный batchSize наследует concurrency', () => {
    const settings = resolveQueueSettings({ ...DEFAULT_QUEUE_SETTINGS, concurrency: 4, batchSize: 0 })

    expect(settings.batchSize).toBe(4)
  })

  it('переопределения применяются поверх defaults', () => {
    const settings = resolveQueueSettings(DEFAULT_QUEUE_SETTINGS, {
      group: 'emails',
      ackMode: 'after_handle',
      reclaimIdleMs: 1_000,
    })

    expect(settings).toMatchObject({
      group: 'emails',
      ackMode: 'after_handle',
      reclaimIdleMs: 1_000,
      concurrency: DEFAULT_QUEUE_SETTINGS.concurrency,
    })
  })

  it('некорректный ack_mode отклоняется', () => {
    expect(() => validateQueueSettings({ ...VALID, ackMode: 'sometimes' as never })).toThrow('ack_mode')
  })

  it('нулевые таймауты и конкурентость отклоняются', () => {
    expect(() => validateQueueSettings({ ...VALID, concurrency: 0, batchSize: 0 })).toThrow('положительными')
    expect(() => validateQueueSettings({ ...VALID, blockTimeoutMs: 0 })).toThrow('block_timeout')
    expect(() => validateQueueSettings({ ...VALID, reclaimIdleMs: 1 })).toThrow('reclaim_idle')
    expect(() => validateQueueSettings({ ...VALID, handlerTimeoutMs: -1 })).toThrow('handler_timeout')
  })

  it('ключ стрима получает префикс приложения', () => {
    expect(queueStreamKey('maxbot', 'emails')).toBe('maxbot:emails')
    expect(queueStreamKey(undefined, 'emails')).toBe('emails')
    expect(queueStreamKey('', 'emails')).toBe('emails')
  })
})
