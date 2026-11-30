import { assignDefined } from '../../common/utils/assign-defined'

/**
 * Настройки очереди на Redis Streams (порт `pkg/queue` из Go-сервиса).
 *
 * `ackMode` управляет моментом подтверждения сообщения:
 * - `on_success` — XACK после успешного хендлера (по умолчанию, at-least-once);
 * - `before_handle` — XACK до вызова хендлера (at-most-once, heartbeat не нужен);
 * - `after_handle` — XACK после хендлера независимо от результата.
 */
export type QueueAckMode = 'on_success' | 'before_handle' | 'after_handle'

export const QUEUE_ACK_MODES: readonly QueueAckMode[] = ['on_success', 'before_handle', 'after_handle']

export interface QueueSettings {
  /** Consumer group; один стрим может читать несколько групп. */
  group: string
  ackMode: QueueAckMode
  /** Сколько хендлеров выполняется параллельно в одном процессе. */
  concurrency: number
  /** Сколько сообщений забирать за один XREADGROUP (0/не задано → concurrency). */
  batchSize: number
  /** Сколько ждать новых сообщений в XREADGROUP BLOCK. */
  blockTimeoutMs: number
  /** Таймаут хендлера; 0 — без таймаута. */
  handlerTimeoutMs: number
  /** Как часто сканировать pending-список (XAUTOCLAIM). */
  reclaimIntervalMs: number
  /** Через сколько «простоя» сообщение забирает другой консьюмер группы. */
  reclaimIdleMs: number
  /** ID, с которого создаётся группа: `0` — с начала, `$` — только новые. */
  startId: string
}

export interface QueueConfig {
  /** Префикс имён стримов (`QUEUE_PREFIX`), поверх `REDIS_KEY_PREFIX`. */
  prefix?: string
  defaults: QueueSettings
}

/** Значения по умолчанию — как в Go-реализации (`pkg/queue/config.go`). */
export const DEFAULT_QUEUE_SETTINGS: QueueSettings = {
  group: 'workers',
  ackMode: 'on_success',
  concurrency: 1,
  // 0 — «не задано»: resolveQueueSettings подставит concurrency (как QUEUE_BATCH_SIZE=0 в env).
  batchSize: 0,
  blockTimeoutMs: 1_000,
  handlerTimeoutMs: 0,
  reclaimIntervalMs: 10_000,
  reclaimIdleMs: 60_000,
  startId: '0',
}

/**
 * Склеивает настройки стрима с defaults. `batchSize` не задан → равен
 * `concurrency`: забирать больше, чем можем обработать, нельзя — сообщения
 * «висят» в локальной очереди и истекают по `reclaimIdleMs`.
 */
export function resolveQueueSettings(
  defaults: QueueSettings,
  overrides: Partial<QueueSettings> = {},
): QueueSettings {
  const settings = assignDefined(defaults, overrides)

  if (!settings.batchSize) {
    settings.batchSize = settings.concurrency
  }

  validateQueueSettings(settings)

  return settings
}

/** Проверка инвариантов: консьюмер не должен стартовать с бессмысленными значениями. */
export function validateQueueSettings(settings: QueueSettings): void {
  if (!QUEUE_ACK_MODES.includes(settings.ackMode)) {
    throw new Error(`Некорректный ack_mode «${settings.ackMode}» (ожидается: ${QUEUE_ACK_MODES.join(', ')})`)
  }

  if (settings.concurrency < 1 || settings.batchSize < 1) {
    throw new Error('concurrency и batch_size должны быть положительными')
  }

  if (settings.blockTimeoutMs < 1 || settings.reclaimIntervalMs < 1) {
    throw new Error('block_timeout и reclaim_interval должны быть больше 0')
  }

  if (settings.reclaimIdleMs < 3) {
    throw new Error('reclaim_idle должен быть не меньше 3 мс (от него зависит период heartbeat)')
  }

  if (settings.handlerTimeoutMs < 0) {
    throw new Error('handler_timeout не может быть отрицательным')
  }
}

/** Имя стрима с префиксом приложения: `QUEUE_PREFIX` + `REDIS_KEY_PREFIX`. */
export function queueStreamKey(prefix: string | undefined, stream: string): string {
  return prefix ? `${prefix}:${stream}` : stream
}
