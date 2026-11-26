import type { Context } from '@maxhub/max-bot-api'

/**
 * Минимальная структура пользователя из Context библиотеки.
 * Определена локально, чтобы не зависеть от внутренних типов пакета.
 */
export interface BotUser {
  user_id: number
  name: string
  first_name: string
  last_name?: string
  username: string | null
  is_bot: boolean
}

interface SenderLike {
  user_id?: unknown
}

function isSender(value: unknown): value is BotUser {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as SenderLike).user_id === 'number'
  )
}

/**
 * Достаёт пользователя из апдейта, не трогая геттеры Context:
 * SDK-геттеры (ctx.user и др.) бросают исключение на апдейтах
 * без соответствующего тела (например, message_created без message).
 * Здесь читается сырой update защитно — некорректный апдейт
 * возвращает undefined, а не ломает middleware-цепочку.
 */
export function getContextUser(ctx: Context): BotUser | undefined {
  const update = ctx.update as {
    user?: unknown
    callback?: { user?: unknown }
    message?: { sender?: unknown }
  }

  if (isSender(update.user)) {
    return update.user
  }

  if (isSender(update.callback?.user)) {
    return update.callback.user
  }

  if (isSender(update.message?.sender)) {
    return update.message.sender
  }

  return undefined
}
