import { formatUpdateTrace } from './update-trace'

describe('formatUpdateTrace', () => {
  it('message_created с текстом: показывает текст команды', () => {
    const trace = formatUpdateTrace(
      {
        update_type: 'message_created',
        message: { sender: { user_id: 42 }, recipient: { chat_id: 100 }, body: { text: '/add задача' } },
      },
      { user_id: 42 },
      100,
    )
    expect(trace).toBe('type=message_created, user_id=42, chat_id=100, text="/add задача"')
  })

  it('длинный текст обрезается до 50 символов с многоточием', () => {
    const longText = 'а'.repeat(80)
    const trace = formatUpdateTrace(
      { update_type: 'message_created', message: { body: { text: longText } } },
      { user_id: 1 },
      2,
    )
    expect(trace).toContain(`text="${'а'.repeat(50)}…"`)
    expect(trace).not.toContain('а'.repeat(51))
  })

  it('message_callback: показывает payload кнопки', () => {
    const trace = formatUpdateTrace(
      { update_type: 'message_callback', callback: { user_id: 42, payload: 'toggle:3' } },
      { user_id: 42 },
      100,
    )
    expect(trace).toBe('type=message_callback, user_id=42, chat_id=100, callback="toggle:3"')
  })

  it('message_created без текста: без поля text', () => {
    const trace = formatUpdateTrace(
      { update_type: 'message_created', message: { body: {} } },
      { user_id: 42 },
      100,
    )
    expect(trace).toBe('type=message_created, user_id=42, chat_id=100')
  })

  it('прочие типы апдейтов: без текстового поля', () => {
    const trace = formatUpdateTrace({ update_type: 'bot_started', user: { user_id: 42 }, chat_id: 100 }, { user_id: 42 }, 100)
    expect(trace).toBe('type=bot_started, user_id=42, chat_id=100')
  })

  it('некорректный апдейт без message: прочерки, не бросает', () => {
    expect(() => formatUpdateTrace({ update_type: 'message_created' }, undefined, undefined)).not.toThrow()
    expect(formatUpdateTrace({ update_type: 'message_created' }, undefined, undefined)).toBe(
      'type=message_created, user_id=—, chat_id=—',
    )
  })
})
