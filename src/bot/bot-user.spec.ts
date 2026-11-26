import type { Context } from '@maxhub/max-bot-api'
import { getContextUser } from './bot-user'

/** Минимальный Context: тестам нужен только update. */
function makeCtx(update: unknown): Context {
  return { update } as unknown as Context
}

describe('getContextUser', () => {
  const sender = { user_id: 42, name: 'Test', first_name: 'Test', username: 'test', is_bot: false }

  it('message_created без message → undefined, без throw (регрессия: SDK-геттер ctx.user падает)', () => {
    expect(() => getContextUser(makeCtx({ update_type: 'message_created' }))).not.toThrow()
    expect(getContextUser(makeCtx({ update_type: 'message_created' }))).toBeUndefined()
  })

  it('пустой апдейт → undefined', () => {
    expect(getContextUser(makeCtx({}))).toBeUndefined()
  })

  it('bot_started: update.user', () => {
    expect(getContextUser(makeCtx({ update_type: 'bot_started', user: sender }))).toEqual(sender)
  })

  it('message_created: update.message.sender', () => {
    expect(
      getContextUser(makeCtx({ update_type: 'message_created', message: { sender } })),
    ).toEqual(sender)
  })

  it('message_callback: update.callback.user', () => {
    expect(getContextUser(makeCtx({ update_type: 'message_callback', callback: { user: sender } }))).toEqual(sender)
  })

  it('sender без user_id → undefined', () => {
    expect(
      getContextUser(makeCtx({ update_type: 'message_created', message: { sender: { name: 'no-id' } } })),
    ).toBeUndefined()
  })

  it('user в чужем update_type всё равно распознаётся (защитный fallback)', () => {
    expect(getContextUser(makeCtx({ update_type: 'message_created', user: sender }))).toEqual(sender)
  })
})
