import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Consumer, EachBatchPayload, IHeaders, Kafka, KafkaMessage } from 'kafkajs'
import type { KafkaConsumerSettings, TypedConfigService } from '../../config/app.settings'
import { sleep } from '../../common/utils/sleep'
import { errorLabel } from '../../common/metrics/metrics.utils'
import { KafkaMetrics } from './kafka.metrics'
import { KAFKA_CLIENT } from './kafka-client.provider'

/** Сообщение, которое получает хендлер. */
export interface KafkaIncomingMessage {
  topic: string
  partition: number
  offset: string
  /** Время записи (мс от epoch, строкой — как отдаёт kafkajs). */
  timestamp: string
  key: string | null
  /** Тело в UTF-8: рабочий формат для JSON-событий. */
  value: string | null
  /** Исходные байты — если payload бинарный. */
  raw: Buffer | null
  headers: IHeaders
}

/** Контекст вызова хендлера. */
export interface KafkaHandlerContext {
  /** Отменяется по таймауту обработки и при остановке консьюмера. */
  signal: AbortSignal
  /** Номер попытки, начиная с 1 (при ошибке хендлер вызывается повторно). */
  attempt: number
}

export type KafkaMessageHandler = (
  message: KafkaIncomingMessage,
  ctx: KafkaHandlerContext,
) => Promise<void> | void

/**
 * Consumer group: чтение топиков и вызов хендлеров-подписчиков.
 *
 * Семантика повторяет Go-реализацию (`pkg/connections/kafka/consumer_group.go`):
 * - подписки регистрируются до `start()`, чтение стартует явно из `main.ts`
 *   (после миграций: хендлеры работают с БД);
 * - ошибка хендлера ретраится с экспоненциальной задержкой и джиттером;
 * - `ackOnError=true` (по умолчанию) — «отравленное» сообщение логируется и
 *   коммитится, партиция не встаёт; `false` — батч не коммитится, kafkajs
 *   перезапускает консьюмер и перечитывает сообщение (at-least-once);
 * - `stop()` дожидается текущего батча, но не дольше `SHUTDOWN_TIMEOUT_MS`.
 *
 * Подключение не критично для API и бота: ошибку `start()` логирует `main.ts`,
 * приложение продолжает обслуживать запросы.
 */
@Injectable()
export class KafkaConsumerService implements OnModuleDestroy {
  private readonly logger = new Logger(KafkaConsumerService.name)
  private readonly settings: KafkaConsumerSettings
  /** Имя пула в метриках (label `name`). */
  private readonly name: string
  private readonly shutdownTimeoutMs: number

  /** topic → хендлер; заполняется синхронно до старта. */
  private readonly handlers = new Map<string, KafkaMessageHandler>()

  private consumer?: Consumer
  private stopping = false

  constructor(
    @Inject(KAFKA_CLIENT) private readonly kafka: Kafka,
    @Inject(ConfigService) config: TypedConfigService,
    private readonly metrics: KafkaMetrics,
  ) {
    const kafkaSettings = config.get('app.kafka', { infer: true })

    this.settings = kafkaSettings.consumer
    this.name = kafkaSettings.name
    this.shutdownTimeoutMs = config.get('app.shutdown.timeoutMs', { infer: true })
  }

  /** Подписка на топик. Вызывается модулями-потребителями до `start()`. */
  subscribe(topic: string, handler: KafkaMessageHandler): void {
    if (this.consumer) {
      throw new Error(`Kafka: нельзя подписаться на «${topic}» после старта консьюмера`)
    }

    if (this.handlers.has(topic)) {
      throw new Error(`Kafka: топик «${topic}» уже подписан`)
    }

    this.handlers.set(topic, handler)
  }


  /**
   * Подключается к брокеру и запускает чтение. Идемпотентно.
   *
   * Вызывается из `main.ts` после миграций; в e2e-тестах не вызывается,
   * поэтому тестам не нужен брокер.
   */
  async start(): Promise<void> {
    if (this.consumer || this.stopping) {
      return
    }

    if (this.settings.disabled) {
      this.logger.warn('Kafka-консьюмер отключён (KAFKA_CONSUMER_DISABLED=true)')
      return
    }

    if (this.handlers.size === 0) {
      this.logger.debug('Kafka-консьюмер: подписок нет, старт не требуется')
      return
    }

    const consumer = this.kafka.consumer({ groupId: this.settings.groupId })

    consumer.on('consumer.crash', (event) => {
      // kafkajs перезапускает консьюмер сам; здесь важен только след в логах.
      this.logger.error(`Kafka: консьюмер перезапускается после ошибки: ${event.payload.error.message}`)
    })

    try {
      await consumer.connect()

      for (const topic of this.handlers.keys()) {
        await consumer.subscribe({ topic, fromBeginning: this.settings.offsetReset === 'earliest' })
      }

      // eachBatchAutoResolve: коммит сообщений батча только после успешного
      // завершения обработчика — при выброшенной ошибке offset не коммитится.
      await consumer.run({
        eachBatchAutoResolve: true,
        eachBatch: (payload) => this.handleBatch(payload),
      })

      this.consumer = consumer
      this.logger.log(
        `Kafka-консьюмер запущен: группа «${this.settings.groupId}», ` +
          `топики: ${[...this.handlers.keys()].join(', ')}`,
      )
    } catch (error) {
      await consumer.disconnect().catch(() => undefined)
      throw error
    }
  }

  /**
   * Останавливает чтение: дожидается текущего батча (не дольше
   * `SHUTDOWN_TIMEOUT_MS`) и отключается от брокера. Идемпотентно.
   */
  async stop(): Promise<void> {
    const consumer = this.consumer

    if (!consumer) {
      return
    }

    this.stopping = true
    this.consumer = undefined

    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), this.shutdownTimeoutMs)
      timer.unref?.()
    })

    const graceful = (async (): Promise<'done'> => {
      await consumer.stop()
      await consumer.disconnect()
      return 'done'
    })().catch((error: unknown) => {
      this.logger.warn(
        `Kafka: ошибка при остановке консьюмера: ${error instanceof Error ? error.message : String(error)}`,
      )
      return 'done' as const
    })

    const result = await Promise.race([graceful, timeout])

    if (timer) {
      clearTimeout(timer)
    }

    if (result === 'timeout') {
      this.logger.warn(`Kafka: консьюмер не остановился за ${this.shutdownTimeoutMs}ms, обрываем соединение`)
      await consumer.disconnect().catch(() => undefined)
    }

    this.stopping = false
    this.logger.log('Kafka-консьюмер остановлен')
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop()
  }



  /** Обрабатывает батч одного топика последовательно, сообщение за сообщением. */
  private async handleBatch({ batch }: EachBatchPayload): Promise<void> {
    const handler = this.handlers.get(batch.topic)

    if (!handler) {
      // Подписка на топик есть всегда: батч по неизвестному топику — рассинхрон.
      this.logger.warn(`Kafka: нет хендлера для топика «${batch.topic}»`)
      return
    }

    this.metrics.consumerGroupPollTotal.inc(
      {
        name: this.name,
        group: this.settings.groupId,
        topic: batch.topic,
        partition: String(batch.partition),
        is_full: String(batch.messages.length >= this.settings.maxPollRecords),
      },
      batch.messages.length,
    )

    for (const message of batch.messages) {
      if (this.stopping) {
        return
      }

      await this.handleMessage(handler, batch.topic, batch.partition, message)
    }
  }

  private async handleMessage(
    handler: KafkaMessageHandler,
    topic: string,
    partition: number,
    message: KafkaMessage,
  ): Promise<void> {
    const startedAt = Date.now()
    const controller = new AbortController()
    const timer =
      this.settings.handlerTimeoutMs > 0
        ? setTimeout(
            () => controller.abort(new Error(`таймаут обработки ${this.settings.handlerTimeoutMs}ms`)),
            this.settings.handlerTimeoutMs,
          )
        : undefined

    timer?.unref?.()

    let failure: unknown

    try {
      await this.invoke(handler, topic, partition, message, controller.signal)

      // Хендлер мог «проглотить» отмену: сработавший таймаут — всё равно ошибка.
      if (controller.signal.aborted) {
        failure = controller.signal.reason
      }
    } catch (error) {
      failure = error
    } finally {
      if (timer) {
        clearTimeout(timer)
      }
    }

    this.metrics.consumerGroupHandle.observe(
      { name: this.name, group: this.settings.groupId, topic, error: errorLabel(failure) },
      (Date.now() - startedAt) / 1000,
    )

    if (failure) {
      const reason = failure instanceof Error ? failure.message : String(failure)
      this.logger.error(`Kafka: ошибка обработки ${topic}[${partition}]@${message.offset}: ${reason}`)

      // ackOnError=false: пробрасываем — kafkajs не коммитит батч и перечитывает
      // его после перезапуска консьюмера (at-least-once).
      if (!this.settings.ackOnError) {
        throw failure
      }
    }
  }

  /** Вызывает хендлер с ретраями: экспоненциальная задержка + джиттер. */
  private async invoke(
    handler: KafkaMessageHandler,
    topic: string,
    partition: number,
    message: KafkaMessage,
    signal: AbortSignal,
  ): Promise<void> {
    const incoming = toIncomingMessage(topic, partition, message)

    let attempt = 0
    let failure: unknown

    while (attempt < this.settings.retryMaxAttempts && !signal.aborted) {
      attempt += 1

      try {
        await handler(incoming, { signal, attempt })
        return
      } catch (error) {
        failure = error

        if (signal.aborted || attempt >= this.settings.retryMaxAttempts) {
          break
        }

        const delay = this.retryDelay(attempt)
        this.logger.warn(
          `Kafka: ${topic}@${message.offset} попытка ${attempt}/${this.settings.retryMaxAttempts} ` +
            `не удалась (${error instanceof Error ? error.message : String(error)}), повтор через ${delay}ms`,
        )
        await sleep(delay, signal)
      }
    }

    throw failure ?? signal.reason ?? new Error('Kafka: обработка отменена')
  }

  private retryDelay(attempt: number): number {
    const base = Math.min(this.settings.retryInitialMs * 2 ** (attempt - 1), this.settings.retryMaxMs)

    // Джиттер ±50%: при пачке ошибок повторы не приходят синхронно.
    return Math.round(base * (0.5 + Math.random()))
  }
}

/** Приводит запись kafkajs к виду, удобному хендлеру. */
function toIncomingMessage(topic: string, partition: number, message: KafkaMessage): KafkaIncomingMessage {
  const raw = message.value ?? null

  return {
    topic,
    partition,
    offset: message.offset,
    timestamp: message.timestamp,
    key: message.key ? message.key.toString() : null,
    value: raw ? raw.toString('utf8') : null,
    raw,
    headers: message.headers ?? {},
  }
}

