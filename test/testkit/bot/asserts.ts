import type { ClientSpy } from './client-spy'

/**
 * Хелперы-утверждения для ClientSpy: типовые проверки одного вызова,
 * чтобы спеки читались как сценарии, а не как разбор журналов.
 */

/** Ровно один вызов отправки с ожидаемым текстом. */
export function expectSingleReply(spy: ClientSpy, text: string): void {
  const calls = spy.sentCalls()

  expect(calls).toHaveLength(1)
  expect(calls[0]?.text).toBe(text)
}

/** Последний отправленный текст (после серии сообщений). */
export function expectLastSentText(spy: ClientSpy, text: string): void {
  expect(spy.lastSentText()).toBe(text)
}

/** Текст последней правки сообщения. */
export function expectLastEditText(spy: ClientSpy, text: string): void {
  const last = spy.editCalls().at(-1)

  expect(last?.extra?.text).toBe(text)
}
