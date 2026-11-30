import type { ActionResponse, Message } from '@maxhub/max-bot-api/types'
import type { Api } from '@maxhub/max-bot-api'

/** Минимальная структура reply-extra: тестам важен только факт attachments. */
export interface SendExtraLike {
  attachments?: unknown[]
}

/** Минимальная структура edit-extra: текст правки и клавиатура. */
export interface EditExtraLike {
  text?: string
  attachments?: unknown[]
}

/** Перехваченный вызов отправки сообщения (ctx.reply → Api.sendMessageToChat). */
export interface SentCall {
  chatId: number
  text: string
  extra: SendExtraLike | undefined
}

/** Перехваченный вызов правки сообщения (ctx.editMessage → Api.editMessage). */
export interface EditCall {
  messageId: string
  extra: EditExtraLike | undefined
}

/** Перехваченный вызов подтверждения inline-кнопки (answerOnCallback). */
export interface CallbackAnswerCall {
  callbackId: string
}

/**
 * Шпион вместо Api-клиента MAX: ничего не отправляет по сети,
 * а запоминает все исходящие вызовы — хендлеры проверяются по факту
 * того, что они попытались отправить пользователю.
 *
 * Методы соответствуют подмножеству Api, которое реально используют
 * Context-методы хендлеров (reply/editMessage/answerOnCallback);
 * extra описан минимальными структурными типами, т.к. полные типы
 * SDK не экспортируются из публичных entrypoints пакета.
 */
export class ClientSpy {
  private readonly sent: SentCall[] = []
  private readonly edits: EditCall[] = []
  private readonly answers: CallbackAnswerCall[] = []

  /** Подстановка в Context вместо Api (частичная реализация). */
  asApi(): Api {
    return this as unknown as Api
  }

  sendMessageToChat(chatId: number, text: string, extra?: SendExtraLike): Promise<Message> {
    this.sent.push({ chatId, text, extra })

    // Mid генерируется как в реальном API — уникальный и предсказуемый
    return Promise.resolve({ body: { mid: `spy-mid-${this.sent.length}`, seq: 0, text } } as Message)
  }

  editMessage(messageId: string, extra?: EditExtraLike): Promise<ActionResponse> {
    this.edits.push({ messageId, extra })
    return Promise.resolve({ success: true } as ActionResponse)
  }

  answerOnCallback(callbackId: string): Promise<ActionResponse> {
    this.answers.push({ callbackId })
    return Promise.resolve({ success: true } as ActionResponse)
  }

  /** Все перехваченные отправки (копия, чтобы тест не мутировал журнал). */
  sentCalls(): SentCall[] {
    return [...this.sent]
  }

  editCalls(): EditCall[] {
    return [...this.edits]
  }

  callbackAnswers(): CallbackAnswerCall[] {
    return [...this.answers]
  }

  /** Последний отправленный текст или undefined, если ничего не отправлено. */
  lastSentText(): string | undefined {
    return this.sent.at(-1)?.text
  }
}
