import { Injectable } from '@nestjs/common'
import { Counter, register } from '@prometheus-io/client'

/**
 * Метрики бота.
 */
@Injectable()
export class BotMetrics {
  readonly updatesTotal: Counter<'update_type'>

  constructor() {
    this.updatesTotal = new Counter({
      name: 'bot_updates_total',
      help: 'Количество полученных апдейтов бота по типам',
      labelNames: ['update_type'] as const,
      registers: [register],
    })
  }

  incUpdate(updateType: string): void {
    this.updatesTotal.inc({ update_type: updateType })
  }
}
