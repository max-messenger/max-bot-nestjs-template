import { createHmac, timingSafeEqual } from 'node:crypto'
import { InvalidInputError } from '../../common/errors/domain-errors'

/**
 * Пользователь в init_data — Telegram-совместимый формат
 * (id, first_name, ...), именно так его парсирует бэкенд MAX.
 */
export interface InitDataUser {
  id: number
  first_name: string
  last_name?: string
  username: string | null
  language_code?: string
}

/** Результат валидации init_data. */
export interface InitDataPayload {
  user: InitDataUser
  /** ID диалога, если присутствует в init_data. */
  chatId: number | null
  /** Время генерации (unix seconds). */
  authDate: number
  queryId?: string
}

/** Ошибка: init_data отсутствует, повреждён или подпись не совпадает. */
export class InvalidInitDataError extends InvalidInputError {
  constructor(message: string) {
    super(`Invalid init_data: ${message}`)
    this.name = 'InvalidInitDataError'
  }
}

/** Рекомендация MAX — данные init_data считать валидными не дольше 1 часа. */
const AUTH_DATE_MAX_AGE_SECONDS = 60 * 60

/** Допуск на рассинхрон часов для auth_date из будущего. */
const AUTH_DATE_FUTURE_TOLERANCE_SECONDS = 5 * 60

/**
 * Валидирует подпись `init_data` мини-приложения MAX:
 *
 *   secretKey = HMAC_SHA256(key = "WebAppData", data = BOT_TOKEN)
 *   hash      = HMAC_SHA256(key = secretKey, data = "k1=v1\nk2=v2..." отсортированные по ключу)
 *
 * Подпись валидна только если initData подписан тем же токеном,
 * под которым работает бот. Дополнительно проверяется свежесть auth_date.
 */
export function validateInitData(
  initData: string,
  botToken: string,
  options: { maxAgeSeconds?: number; now?: () => number } = {},
): InitDataPayload {
  const maxAgeSeconds = options.maxAgeSeconds ?? AUTH_DATE_MAX_AGE_SECONDS

  if (!initData) {
    throw new InvalidInitDataError('init_data is empty')
  }

  const params = new URLSearchParams(initData)
  const hash = params.get('hash')

  if (!hash) {
    throw new InvalidInitDataError('hash is missing')
  }

  params.delete('hash')

  const keys = [...params.keys()].sort()
  const dataCheckString = keys.map((key) => `${key}=${params.get(key) ?? ''}`).join('\n')

  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest()
  const computed = createHmac('sha256', secretKey).update(dataCheckString).digest('hex')

  const computedBuffer = Buffer.from(computed, 'hex')
  const receivedBuffer = Buffer.from(hash, 'hex')

  if (computedBuffer.length !== receivedBuffer.length || !timingSafeEqual(computedBuffer, receivedBuffer)) {
    throw new InvalidInitDataError('signature mismatch')
  }

  const authDate = Number(params.get('auth_date'))

  if (!Number.isFinite(authDate) || authDate <= 0) {
    throw new InvalidInitDataError('auth_date is missing or invalid')
  }

  const now = options.now?.() ?? Math.floor(Date.now() / 1000)

  if (now - authDate > maxAgeSeconds) {
    throw new InvalidInitDataError('auth_date is expired')
  }

  if (authDate - now > AUTH_DATE_FUTURE_TOLERANCE_SECONDS) {
    throw new InvalidInitDataError('auth_date is in the future')
  }

  const userRaw = params.get('user')

  if (!userRaw) {
    throw new InvalidInitDataError('user is missing')
  }

  let user: InitDataUser

  try {
    user = JSON.parse(userRaw) as InitDataUser
  } catch {
    throw new InvalidInitDataError('user is not valid JSON')
  }

  if (!user || typeof user.id !== 'number') {
    throw new InvalidInitDataError('user.id is missing')
  }

  const chatRaw = params.get('chat')

  let chatId: number | null = null

  if (chatRaw) {
    try {
      const chat = JSON.parse(chatRaw) as { id?: unknown }
      chatId = typeof chat.id === 'number' ? chat.id : null
    } catch {
      chatId = null
    }
  }

  return {
    user,
    chatId,
    authDate,
    queryId: params.get('query_id') ?? undefined,
  }
}
