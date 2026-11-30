import { Injectable, Logger } from '@nestjs/common'
import type { Bot } from '@maxhub/max-bot-api'
import type { Handler } from './types'

const START_MESSAGE = [
  '👋 Привет! Я todo-бот — помогаю вести список задач.',
  '',
  'Команды:',
  '• /list — показать задачи по страницам',
  '• /add текст задачи — добавить задачу (или просто /add и пришлите текст)',
  '• /help — справка',
  '• /ping — проверка связи',
].join('\n')

/** Приветствие при старте бота пользователем (/start и кнопка «Начать»). */
@Injectable()
export class StartHandler implements Handler {
  private readonly logger = new Logger(StartHandler.name)

  register(bot: Bot): void {
    bot.command('start', async (ctx) => {
      await ctx.reply(START_MESSAGE)
    })

    bot.on('bot_started', async (ctx) => {
      await ctx.reply(START_MESSAGE)
    })

    this.logger.log('StartHandler зарегистрирован')
  }
}
