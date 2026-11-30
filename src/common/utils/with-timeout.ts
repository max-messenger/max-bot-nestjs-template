import { sleep } from './sleep'

/**
 * Ждёт `work` не дольше `timeoutMs`; `true` — работа не уложилась в окно.
 *
 * Нужен на остановке: бросить ожидание, но не отменять саму работу (её
 * добивает процесс). `sleep` внутри `unref`-нут, поэтому незавершённый таймер
 * не держит event loop.
 */
export async function withTimeout(work: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  return Promise.race([work.then(() => false), sleep(timeoutMs).then(() => true)])
}
