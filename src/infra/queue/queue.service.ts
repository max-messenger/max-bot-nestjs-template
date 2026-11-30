import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'
import type { TypedConfigService } from '../../config/app.settings'
import { errorLabel } from '../../common/metrics/metrics.utils'
import { RedisService } from '../redis/redis.service'
import { QUEUE_OWNERSHIP_SCRIPT } from './ownership.script'
import { type QueueConfig, type QueueSettings, queueStreamKey, resolveQueueSettings } from './queue.config'
import { QueueMetrics } from './queue.metrics'
import { injectTraceContext } from './stream.carrier'
import { type QueueHandler, StreamConsumer } from './stream.consumer'

/**
 * Очередь на Redis Streams: публикация сообщений и consumer group на стрим.
 *
 * Порт `pkg/queue` Go-сервиса. Соединение не своё: используется общий
 * `RedisService` (блокирующие чтения идут по `duplicate()`, который создаёт
 * консьюмер — второе подключение к Redis «с нуля» не открывается).
 *
 * Жизненный цикл как у Kafka-консьюмера: подписки регистрируют модули домена,
 * `start()` вызывается из `main.ts` после миграций, `stop()` — по SIGTERM.
 * `REDIS_KEY_PREFIX` применяется к именам стримов автоматически (ioredis),
 * `QUEUE_PREFIX` — дополнительный префикс приложения.
 */
@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name)
  private readonly config: QueueConfig
  private readonly shutdownTimeoutMs: number
  private readonly consumers = new Map<string, StreamConsumer>()
  private readonly tracer = trace.getTracer('queue')

  private started = false

  constructor(
    @Inject(ConfigService) config: TypedConfigService,
    private readonly redis: RedisService,
    private readonly metrics: QueueMetrics,
  ) {
    this.config = config.get('app.queue', { infer: true })
    this.shutdownTimeoutMs = config.get('app.shutdown.timeoutMs', { infer: true })

    // Lua-скрипт регистрируем на основном клиенте: дубликат для блокирующих
    // чтений custom-команды не наследует, а ack/renew блокировку не держат.
    this.redis.client.defineCommand('queueOwnership', { numberOfKeys: 1, lua: QUEUE_OWNERSHIP_SCRIPT })
  }

  /**
   * Регистрирует подписчика на стрим (до `start()`).
   * `overrides` переопределяют defaults для конкретного стрима.
   */
  subscribe(stream: string, handler: QueueHandler, overrides: Partial<QueueSettings> = {}): void {
    if (this.started) {
      throw new Error(`Очередь: нельзя подписаться на «${stream}» после старта консьюмеров`)
    }

    if (this.consumers.has(stream)) {
      throw new Error(`Очередь: стрим «${stream}» уже подписан`)
    }

    const settings = resolveQueueSettings(this.config.defaults, overrides)

    this.consumers.set(
      stream,
      new StreamConsumer({
        stream,
        settings,
        prefix: this.config.prefix,
        owner: this.redis.client,
        handler,
        metrics: this.metrics,
        logger: new Logger(`Queue:${stream}`),
        shutdownTimeoutMs: this.shutdownTimeoutMs,
      }),
    )
  }

  /**
   * Публикует payload в стрим и возвращает ID записи.
   * Ошибка Redis пробрасывается: вызывающий решает, повторять или нет.
   */
  async publish(stream: string, payload: string | Buffer): Promise<string> {
    const span = this.tracer.startSpan('queue.publish', {
      kind: SpanKind.PRODUCER,
      attributes: {
        'messaging.system': 'redis',
        'messaging.destination.name': stream,
        'messaging.operation.name': 'publish',
        'messaging.operation.type': 'send',
        'messaging.message.body.size': Buffer.byteLength(payload),
      },
    })

    const fields = injectTraceContext({ payload: typeof payload === 'string' ? payload : payload.toString('utf8') })
    const args = Object.entries(fields).flatMap(([field, value]) => [field, value])

    try {
      const id = await this.redis.client.xadd(queueStreamKey(this.config.prefix, stream), '*', ...args)

      if (!id) {
        throw new Error('XADD не вернул ID записи')
      }

      this.metrics.publishedTotal.inc({ stream, error: errorLabel() })
      span.setAttribute('messaging.message.id', id)

      return id
    } catch (error) {
      this.metrics.publishedTotal.inc({ stream, error: errorLabel(error) })
      span.recordException(error instanceof Error ? error : new Error(String(error)))
      span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) })

      throw new Error(
        `Публикация в стрим «${stream}»: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    } finally {
      span.end()
    }
  }

  /**
   * Создаёт группы и запускает чтение по всем подпискам.
   * Ошибка одного стрима не мешает остальным: причина пишется в лог.
   */
  async start(): Promise<void> {
    if (this.started) {
      return
    }

    this.started = true

    if (this.consumers.size === 0) {
      this.logger.debug('Очередь: подписок нет, старт не требуется')

      return
    }

    for (const consumer of this.consumers.values()) {
      try {
        await consumer.start()
      } catch (error) {
        this.logger.error(
          `Очередь: консьюмер не запущен: ${error instanceof Error ? error.message : String(error)}`,
          error instanceof Error ? error.stack : undefined,
        )
      }
    }
  }

  /** Останавливает все консьюмеры (параллельно, каждый — со своим таймаутом). */
  async stop(): Promise<void> {
    await Promise.all([...this.consumers.values()].map((consumer) => consumer.stop()))
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop()
  }
}
