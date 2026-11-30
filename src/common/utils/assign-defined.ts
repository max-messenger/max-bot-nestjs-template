/**
 * Копия `target`, в которой поверх лежат только заданные (`!== undefined`)
 * поля `overrides`.
 *
 * Настройки приходят частично (env, вызов на конкретный стрим/пул), а
 * `{ ...target, ...overrides }` затирал бы defaults значениями `undefined`.
 */
export function assignDefined<T extends object>(target: T, overrides: Partial<T> = {}): T {
  const result: T = { ...target }

  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) {
      Object.assign(result, { [key]: value })
    }
  }

  return result
}
