import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { TypedConfigService } from '../../config/app.settings'
import { BgRunner, type BgTaskFunc } from './bg-runner'
import { type BgTaskSettings, resolveBgTaskSettings } from './bgtasker.config'
import { BgTaskerMetrics } from './bgtasker.metrics'

/**
 * Пул фоновых задач (порт `pkg/bgtasker`): fire-and-forget работа, которая не
 * должна задерживать HTTP-ответ или обработку апдейта.
 *
 * Пулы создаются лениво по имени: `run('analytics', fn)` — свой набор воркеров
 * и буфер. По умолчанию переполненный буфер **отбрасывает** задачу с
 * error-логом (`drop`); для задач, которые нельзя терять, пул переводится в
 * режим `block` (постановщик ждёт места) — см. [guidelines/bgtasker.md].
 */
@Injectable()
export class BgTaskerService implements OnModuleDestroy {
  private readonly logger = new Logger(BgTaskerService.name)
  private readonly defaults: BgTaskSettings
  private readonly shutdownTimeoutMs: number
  private readonly runners = new Map<string, BgRunner>()

  constructor(
    @Inject(ConfigService) config: TypedConfigService,
    private readonly metrics: BgTaskerMetrics,
  ) {
    const settings = config.get('app.bgTasker', { infer: true })

    this.defaults = settings.defaults
    this.shutdownTimeoutMs = config.get('app.shutdown.timeoutMs', { infer: true })
  }

  /**
   * Ставит задачу в пул `name`. `overrides` задают настройки пула при его
   * создании (дальше они не меняются).
   */
  async run(name: string, task: BgTaskFunc, overrides: Partial<BgTaskSettings> = {}): Promise<void> {
    const runner = this.runner(name, overrides)

    await runner.run(task)
  }

  /** Сколько задач ждёт воркеров (диагностика; то же значение — в метрике). */
  queueSize(name: string): number {
    return this.runners.get(name)?.size ?? 0
  }

  async stop(): Promise<void> {
    await Promise.all([...this.runners.values()].map((runner) => runner.stop()))
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop()
  }

  private runner(name: string, overrides: Partial<BgTaskSettings>): BgRunner {
    const existing = this.runners.get(name)

    if (existing) {
      return existing
    }

    const runner = new BgRunner({
      name,
      settings: resolveBgTaskSettings(this.defaults, overrides),
      metrics: this.metrics,
      logger: new Logger(`BgTasker:${name}`),
      shutdownTimeoutMs: this.shutdownTimeoutMs,
    })

    this.runners.set(name, runner)

    return runner
  }
}
