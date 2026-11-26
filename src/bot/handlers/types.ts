import type { Bot } from '@maxhub/max-bot-api'

/**
 * Интерфейс обработчика бота: каждый хендлер сам регистрирует
 * свои подписки на события через Composer API библиотеки.
 */
export interface Handler {
  register(bot: Bot): void
}

export const BOT_HANDLERS = Symbol('BOT_HANDLERS')
