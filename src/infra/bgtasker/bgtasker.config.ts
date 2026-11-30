import { assignDefined } from '../../common/utils/assign-defined'

/**
 * Настройки пула фоновых задач (`BgTaskerService`, порт `pkg/bgtasker`).
 *
 * `runnerType`:
 * - `drop` (по умолчанию) — при переполнении буфера задача отбрасывается с
 *   error-логом: API/бот не должны ждать фоновую работу;
 * - `block` — постановщик ждёт свободного места (для задач, которые нельзя терять).
 */
export type BgRunnerType = 'block' | 'drop'

export const BG_RUNNER_TYPES: readonly BgRunnerType[] = ['block', 'drop']

export interface BgTaskSettings {
  runnerType: BgRunnerType
  /** Сколько задач выполняется параллельно (на имя пула). */
  workers: number
  /** Ёмкость очереди: сколько задач ждёт воркеров. */
  bufferSize: number
  /** Таймаут одной задачи (в Go — `async_worker_timeout`). */
  workerTimeoutMs: number
}

/** Значения по умолчанию — как в Go-реализации (`pkg/bgtasker/config.go`). */
export const DEFAULT_BG_TASK_SETTINGS: BgTaskSettings = {
  runnerType: 'drop',
  workers: 8,
  bufferSize: 1_024,
  workerTimeoutMs: 2_000,
}

/** Склеивает переопределения с defaults и проверяет инварианты. */
export function resolveBgTaskSettings(
  defaults: BgTaskSettings,
  overrides: Partial<BgTaskSettings> = {},
): BgTaskSettings {
  const settings = assignDefined(defaults, overrides)

  validateBgTaskSettings(settings)

  return settings
}

export function validateBgTaskSettings(settings: BgTaskSettings): void {
  if (!BG_RUNNER_TYPES.includes(settings.runnerType)) {
    throw new Error(`Некорректный runner_type «${settings.runnerType}» (ожидается: ${BG_RUNNER_TYPES.join(', ')})`)
  }

  if (settings.workers < 1 || settings.bufferSize < 1) {
    throw new Error('worker_count и buffer_size должны быть положительными')
  }

  if (settings.workerTimeoutMs < 1) {
    throw new Error('worker_timeout должен быть больше 0')
  }
}
