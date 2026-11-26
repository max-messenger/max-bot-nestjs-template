import { createHmac } from 'node:crypto'
import { InvalidInitDataError, validateInitData } from './init-data.validator'

const BOT_TOKEN = 'test-bot-token'
const NOW = 1_700_000_000

function sign(initData: string, botToken: string): string {
  const params = new URLSearchParams(initData)
  params.delete('hash')
  const dataCheckString = [...params.keys()]
    .sort()
    .map((key) => `${key}=${params.get(key) ?? ''}`)
    .join('\n')

  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest()
  return createHmac('sha256', secretKey).update(dataCheckString).digest('hex')
}

function makeInitData(fields: Record<string, string>, token = BOT_TOKEN): string {
  const params = new URLSearchParams(fields)
  params.set('hash', sign(params.toString(), token))
  return params.toString()
}

const VALID_FIELDS = {
  auth_date: String(NOW - 60),
  query_id: 'query-123',
  user: JSON.stringify({ id: 42, first_name: 'Test', username: 'test_user' }),
  chat: JSON.stringify({ id: 42, type: 'private' }),
}

describe('validateInitData', () => {
  it('валидная подпись → распарсенный payload', () => {
    const payload = validateInitData(makeInitData(VALID_FIELDS), BOT_TOKEN, { now: () => NOW })

    expect(payload.user.id).toBe(42)
    expect(payload.user.first_name).toBe('Test')
    expect(payload.chatId).toBe(42)
    expect(payload.authDate).toBe(Number(VALID_FIELDS.auth_date))
    expect(payload.queryId).toBe('query-123')
  })

  it('пустая строка → ошибка', () => {
    expect(() => validateInitData('', BOT_TOKEN)).toThrow(InvalidInitDataError)
  })

  it('отсутствует hash → ошибка', () => {
    expect(() => validateInitData('auth_date=1&user={}', BOT_TOKEN)).toThrow(/hash is missing/)
  })

  it('подпись другим токеном → signature mismatch', () => {
    const initData = makeInitData(VALID_FIELDS, 'another-token')
    expect(() => validateInitData(initData, BOT_TOKEN, { now: () => NOW })).toThrow(/signature mismatch/)
  })

  it('тамpering полей после подписи → signature mismatch', () => {
    const signed = new URLSearchParams(makeInitData(VALID_FIELDS))
    signed.set('auth_date', String(NOW)) // подмена после подписи
    expect(() => validateInitData(signed.toString(), BOT_TOKEN, { now: () => NOW })).toThrow(
      /signature mismatch/,
    )
  })

  it('просроченный auth_date (больше 1 часа) → ошибка', () => {
    const initData = makeInitData({ ...VALID_FIELDS, auth_date: String(NOW - 60 * 60 - 1) })
    expect(() => validateInitData(initData, BOT_TOKEN, { now: () => NOW })).toThrow(/auth_date is expired/)
  })

  it('auth_date на границе maxAge (1 час) — валиден', () => {
    const initData = makeInitData({ ...VALID_FIELDS, auth_date: String(NOW - 60 * 60) })
    expect(() => validateInitData(initData, BOT_TOKEN, { now: () => NOW })).not.toThrow()
  })

  it('кастомный maxAgeSeconds: 15 сек назад при лимите 10 сек → ошибка', () => {
    const initData = makeInitData({ ...VALID_FIELDS, auth_date: String(NOW - 15) })
    expect(() => validateInitData(initData, BOT_TOKEN, { now: () => NOW, maxAgeSeconds: 10 })).toThrow(
      /auth_date is expired/,
    )
  })

  it('кастомный maxAgeSeconds: 5 сек назад при лимите 10 сек → валиден', () => {
    const initData = makeInitData({ ...VALID_FIELDS, auth_date: String(NOW - 5) })
    expect(() =>
      validateInitData(initData, BOT_TOKEN, { now: () => NOW, maxAgeSeconds: 10 }),
    ).not.toThrow()
  })

  it('auth_date из будущего в пределах допуска (1 мин) — валиден', () => {
    const initData = makeInitData({ ...VALID_FIELDS, auth_date: String(NOW + 60) })
    expect(() => validateInitData(initData, BOT_TOKEN, { now: () => NOW })).not.toThrow()
  })

  it('auth_date из будущего сверх допуска (6 мин) → ошибка', () => {
    const initData = makeInitData({ ...VALID_FIELDS, auth_date: String(NOW + 6 * 60) })
    expect(() => validateInitData(initData, BOT_TOKEN, { now: () => NOW })).toThrow(
      /auth_date is in the future/,
    )
  })

  it('отсутствует user → ошибка', () => {
    const { user: _user, ...withoutUser } = VALID_FIELDS
    const initData = makeInitData(withoutUser)
    expect(() => validateInitData(initData, BOT_TOKEN, { now: () => NOW })).toThrow(/user is missing/)
  })
})
