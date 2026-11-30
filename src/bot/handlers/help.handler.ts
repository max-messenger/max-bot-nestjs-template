import { Injectable, Logger } from '@nestjs/common'
import type { Bot } from '@maxhub/max-bot-api'
import type { Handler } from './types'

const HELP_MESSAGE = [
  '🤖 Todo-бот — справка',
  '',
  'Команды:',
  '• /list — показать список задач (листается кнопками ⬅️ ➡️)',
  '• /add текст задачи — добавить задачу одним сообщением',
  '• /add — бот попросит прислать текст задачи',
  '• /ping — проверка связи',
  '• /help — эта справка',
  '',
  'В списке у каждой задачи есть кнопки:',
  '• ✅ Выполнить — отметить задачу сделанной',
  '• ↩️ Вернуть — снять отметку',
  '• 🗑 Удалить — удалить задачу',
].join('\n')

/** Справка (/help). */
@Injectable()
export class HelpHandler implements Handler {
  private readonly logger = new Logger(HelpHandler.name)

  register(bot: Bot): void {
    bot.command('help', async (ctx) => {
      await ctx.reply(HELP_MESSAGE)
    })

    this.logger.log('HelpHandler зарегистрирован')
  }
}
