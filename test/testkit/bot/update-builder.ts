import type { BotStartedUpdate, MessageCallbackUpdate, MessageCreatedUpdate, Message, User } from '@maxhub/max-bot-api/types'

const DEFAULT_TIMESTAMP = 1_700_000_000_000
const DEFAULT_TEST_USER_NAME = 'test-user'

/**
 * Конструктор апдейтов MAX для юнит-тестов бота.
 *
 * Форма повторяет реальные апдейты Bot API (snake_case, message.recipient.chat_id) —
 * именно их читают SDK-геттеры Context и getContextUser.
 */
export class UpdateBuilder {
  private userId = 1001
  private chatId = 2001
  private text = '/help'
  private timestamp = DEFAULT_TIMESTAMP
  private callbackPayload = ''
  private callbackMessageId = ''

  withUserId(userId: number): this {
    this.userId = userId
    return this
  }

  withChatId(chatId: number): this {
    this.chatId = chatId
    return this
  }

  withText(text: string): this {
    this.text = text
    return this
  }

  withTimestamp(timestamp: number): this {
    this.timestamp = timestamp
    return this
  }

  withCallbackPayload(payload: string): this {
    this.callbackPayload = payload
    return this
  }

  withCallbackMessageId(messageId: string): this {
    this.callbackMessageId = messageId
    return this
  }

  /** message_created: текстовое сообщение от пользователя. */
  messageCreated(): MessageCreatedUpdate {
    return {
      update_type: 'message_created',
      timestamp: this.timestamp,
      message: {
        sender: this.user(),
        recipient: { chat_id: this.chatId, chat_type: 'dialog', user_id: this.userId, post_id: null },
        timestamp: this.timestamp,
        body: { mid: 'mid-1', seq: 1, text: this.text },
      },
    }
  }

  /** bot_started: пользователь запустил бота. */
  botStarted(): BotStartedUpdate {
    return {
      update_type: 'bot_started',
      timestamp: this.timestamp,
      chat_id: this.chatId,
      user: this.user(),
    }
  }

  /** message_callback: нажатие inline-кнопки. */
  messageCallback(): MessageCallbackUpdate {
    const mid = this.callbackMessageId || 'mid-callback-1'

    return {
      update_type: 'message_callback',
      timestamp: this.timestamp,
      callback: {
        timestamp: this.timestamp,
        callback_id: 'cb-1',
        payload: this.callbackPayload,
        user: this.user(),
      },
      message: this.messageShell(mid),
    }
  }

  private user(): User {
    return {
      user_id: this.userId,
      name: DEFAULT_TEST_USER_NAME,
      first_name: DEFAULT_TEST_USER_NAME,
      last_name: undefined,
      username: null,
      is_bot: false,
      last_activity_time: 0,
    }
  }

  private messageShell(mid: string): Message {
    return {
      sender: this.user(),
      recipient: { chat_id: this.chatId, chat_type: 'dialog', user_id: this.userId, post_id: null },
      timestamp: this.timestamp,
      body: { mid, seq: 1, text: null },
    }
  }
}
