/**
 * Тесты RegExp-триггера /add: SDK передаёт в триггер команды всю строку
 * после слеша, строковый триггер матчится только на точное совпадение —
 * поэтому для команд с аргументом обязателен RegExp (см. add.handler.ts).
 */
const ADD_COMMAND = /^add(?:\s+([\s\S]+))?$/

/** Повторяет поведение SDK: trigger(command) с тримом входа. */
function runTrigger(text: string): RegExpExecArray | null {
  const command = text.slice(1) // SDK: slice(1) после проверки '/'
  return ADD_COMMAND.exec(command.trim())
}

describe('RegExp-триггер /add', () => {
  it('матчит /add с аргументом, группа = текст задачи', () => {
    const match = runTrigger('/add задача')
    expect(match).not.toBeNull()
    expect(match?.[1]).toBe('задача')
  })

  it('матчит /add с многословным аргументом целиком', () => {
    const match = runTrigger('/add купить молоко, хлеб и сыр')
    expect(match?.[1]).toBe('купить молоко, хлеб и сыр')
  })

  it('матчит bare /add — группа undefined (вход в FSM)', () => {
    const match = runTrigger('/add')
    expect(match).not.toBeNull()
    expect(match?.[1]).toBeUndefined()
  })

  it('матчит /add с хвостовыми пробелами как bare (SDK тримит вход)', () => {
    const match = runTrigger('/add   ')
    expect(match).not.toBeNull()
    expect(match?.[1]?.trim() ?? '').toBe('')
  })

  it('не матчит похожие команды (additional, add@bot)', () => {
    expect(runTrigger('/additional')).toBeNull()
    expect(runTrigger('/add@bot')).toBeNull()
  })
})
