/**
 * Ожидание заданного времени.
 *
 * При отмене `signal` промис резолвится досрочно (не реджектится): циклы
 * повторов проверяют `signal.aborted` сами, а отказ от ожидания не считается
 * ошибкой обработки. Таймер не держит event loop (`unref`) — иначе остановка
 * процесса ждала бы окончания паузы.
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }

    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }

    const timer = setTimeout(done, ms)
    timer.unref?.()
    signal?.addEventListener('abort', done, { once: true })
  })
}
