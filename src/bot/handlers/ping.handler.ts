import { Inject, Injectable, Logger } from '@nestjs/common'
import { hostname } from 'node:os'
import { ConfigService } from '@nestjs/config'
import type { Bot } from '@maxhub/max-bot-api'
import type { TypedConfigService } from '../../config/app.settings'
import type { Handler } from './types'

const DEPLOY_ENV_LABELS: Record<string, string> = {
  local: 'локальная машина',
  stg: 'стенд',
  prod: 'prod',
}

/**
 * Проверка связи (/ping → pong).
 * Ответ содержит источник (стенд или локальная машина), hostname и режим
 * апдейтов — позволяет отличить, откуда реально отвечает бот.
 */
@Injectable()
export class PingHandler implements Handler {
  private readonly logger = new Logger(PingHandler.name)

  constructor(@Inject(ConfigService) private readonly config: TypedConfigService) {}

  register(bot: Bot): void {
    bot.command('ping', async (ctx) => {
      const deployEnv = this.config.get('app.deployEnv', { infer: true })
      const updateMode = this.config.get('app.bot.updateMode', { infer: true })
      const source = DEPLOY_ENV_LABELS[deployEnv] ?? deployEnv

      await ctx.reply(`pong 🏓\nИсточник: ${source} (${hostname()})\nРежим апдейтов: ${updateMode}`)
    })

    this.logger.log('PingHandler зарегистрирован')
  }
}
