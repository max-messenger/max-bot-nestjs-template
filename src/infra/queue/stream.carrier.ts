import { context, propagation, type Context, type TextMapGetter, type TextMapSetter } from '@opentelemetry/api'

/**
 * Переносит контекст трассировки рядом с payload в полях stream-записи
 * (`payload`, `traceparent`, `tracestate`), как `streamCarrier` в Go-сервисе.
 *
 * Без этого спаны консьюмера были бы корневыми: связь «запрос → задача»
 * терялась бы в очереди.
 */
export interface StreamEntryFields {
  [field: string]: string
}

const getter: TextMapGetter<StreamEntryFields> = {
  keys: (carrier) => Object.keys(carrier),
  get: (carrier, key) => carrier[key],
}

const setter: TextMapSetter<StreamEntryFields> = {
  set: (carrier, key, value) => {
    carrier[key] = value
  },
}

/** Добавляет поля текущего контекста (traceparent/tracestate/baggage) в запись. */
export function injectTraceContext(fields: StreamEntryFields): StreamEntryFields {
  propagation.inject(context.active(), fields, setter)

  return fields
}

/** Восстанавливает контекст из полей записи (нет traceparent → корневой спан). */
export function extractTraceContext(fields: StreamEntryFields): Context {
  return propagation.extract(context.active(), fields, getter)
}
