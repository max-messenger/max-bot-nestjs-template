import { Controller, Get, Inject } from '@nestjs/common'
import { Public } from '../auth/guards/public.decorator'
import { BUILD_INFO, type BuildInfo } from './build-info'

/** Ответ /info: метаданные сборки + состояние процесса. */
export interface ServiceInfo extends BuildInfo {
  nodeVersion: string
  uptimeSeconds: number
}

/**
 * GET /info — что именно запущено: версия, коммит, ветка, время сборки.
 * Живёт на системном порту рядом с /healthz и /metrics.
 */
@Controller()
export class InfoController {
  constructor(@Inject(BUILD_INFO) private readonly build: BuildInfo) {}

  @Public()
  @Get('info')
  info(): ServiceInfo {
    return {
      ...this.build,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
    }
  }
}
