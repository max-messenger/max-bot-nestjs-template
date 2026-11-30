import type { LoggerService } from '@nestjs/common'
import { withTimeout } from '../utils/with-timeout'

/** Шаг остановки: что гасим и как. */
export interface ShutdownStep {
  name: string
  stop: () => Promise<void> | void
}

/**
 * Минимальное окно шага. Дренаж фоновых сервисов может съесть весь бюджет, но
 * `app.close()` не должен получить нулевой таймаут: закрытие соединений важнее
 * строгого соблюдения дедлайна.
 */
const MIN_STEP_TIMEOUT_MS = 1_000

/**
 * Единая последовательность graceful shutdown.
 *
 * Зачем отдельный класс: у приложения несколько фоновых потребителей и два
 * HTTP-сервера, и порядок остановки важен — сначала перестаём брать новую
 * работу (очередь, Kafka, bgtasker), потом закрываем служебный контур, потом
 * основной Nest-контекст (Prisma/Redis/Kafka-продюсер), последним — сброс
 * буфера спанов. Nest `enableShutdownHooks` этот порядок не гарантирует и
 * закрывает контекст параллельно с нашими обработчиками SIGTERM.
 *
 * Шаги выполняются в порядке регистрации. `SHUTDOWN_TIMEOUT_MS` — бюджет на всю
 * остановку (в Go-сервисе fx даёт один общий таймаут на `Stop`), поэтому шаги
 * делят его остаток: иначе фиксированный таймаут на шаг давал бы до минуты на
 * шесть шагов и SIGKILL от k8s раньше, чем приложение договорится само.
 * Ошибка или таймаут шага не блокируют остальные.
 */
export class ShutdownManager {
  private readonly steps: ShutdownStep[] = []
  private running?: Promise<void>

  constructor(
    private readonly timeoutMs: number,
    private readonly logger: LoggerService,
    /** Минимальное окно шага; параметр нужен тестам. */
    private readonly minStepTimeoutMs: number = MIN_STEP_TIMEOUT_MS,
  ) {}

  register(name: string, stop: () => Promise<void> | void): void {
    this.steps.push({ name, stop })
  }

  /** Идемпотентно: повторный вызов возвращает тот же промис. */
  async shutdown(): Promise<void> {
    this.running ??= this.run()

    return this.running
  }

  private async run(): Promise<void> {
    const startedAt = Date.now()
    const deadline = startedAt + this.timeoutMs

    this.logger.log(`Остановка приложения: шагов ${this.steps.length}, бюджет ${this.timeoutMs}мс`)

    for (const step of this.steps) {
      const stepStartedAt = Date.now()
      const remaining = deadline - stepStartedAt

      if (remaining <= 0) {
        this.logger.warn(
          `Бюджет остановки исчерпан: шаг «${step.name}» получает минимальное окно ${this.minStepTimeoutMs}мс`,
        )
      }

      const window = Math.max(remaining, this.minStepTimeoutMs)

      try {
        const timedOut = await withTimeout(Promise.resolve(step.stop()), window)

        if (timedOut) {
          this.logger.warn(`Шаг остановки «${step.name}» не уложился в ${window}мс`)
        } else {
          this.logger.log(
            `Остановлено: ${step.name} (${Date.now() - stepStartedAt}мс, осталось ${Math.max(0, deadline - Date.now())}мс)`,
          )
        }
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error))

        this.logger.error(`Ошибка шага остановки «${step.name}»: ${failure.message}`, failure.stack)
      }
    }

    this.logger.log(`Остановка завершена за ${Date.now() - startedAt}мс`)
  }
}
