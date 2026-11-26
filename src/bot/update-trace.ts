/** Максимальная длина текста/payload в логе — чтобы не раздувать логи. */
const MAX_TEXT_LENGTH = 50

export interface UpdateUser {
  user_id: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RawUpdate = any

function truncate(value: string): string {
  return value.length > MAX_TEXT_LENGTH ? `${value.slice(0, MAX_TEXT_LENGTH)}…` : value
}

export function formatUpdateTrace(update: RawUpdate, user: UpdateUser | undefined, chatId: number | undefined): string {
  const parts = [`type=${update?.update_type ?? 'unknown'}`, `user_id=${user?.user_id ?? '—'}`, `chat_id=${chatId ?? '—'}`]

  if (update?.update_type === 'message_created' && update.message?.body?.text) {
    parts.push(`text="${truncate(String(update.message.body.text))}"`)
  }

  if (update?.update_type === 'message_callback' && update.callback?.payload) {
    parts.push(`callback="${truncate(String(update.callback.payload))}"`)
  }

  return parts.join(', ')
}
