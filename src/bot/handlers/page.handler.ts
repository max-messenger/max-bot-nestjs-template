import { Inject, Injectable, Logger } from '@nestjs/common'
import type { Bot } from '@maxhub/max-bot-api'
import { getContextUser } from '../bot-user'
import { BOT_LIST_DEPS } from './deps'
import { ackCallback, editTodoList, replyTodoError, type TodoListDeps } from './todo-list.helper'
import type { Handler } from './types'

/**
 * Навигация по страницам списка.
 * Payload кнопки: `todo:page:<page>` (⬅️ / 🔄 / ➡️).
 * Номер страницы клампится в TodoService, поэтому «протухшая» кнопка безопасна.
 */
@Injectable()
export class PageHandler implements Handler {
  private readonly logger = new Logger(PageHandler.name)

  constructor(@Inject(BOT_LIST_DEPS) private readonly listDeps: TodoListDeps) {}

  register(bot: Bot): void {
    bot.action(/^todo:page:(\d+)$/, async (ctx) => {
      await ackCallback(ctx)

      const user = getContextUser(ctx)

      if (!user) {
        await ctx.reply('⚠️ Не получилось определить пользователя')
        return
      }

      const match = ctx.match

      if (!match) {
        return
      }

      const [, page] = match

      try {
        await editTodoList(ctx, this.listDeps, Number(page), this.logger)
      } catch (error) {
        await replyTodoError(ctx, error, this.logger)
      }
    })

    this.logger.log('PageHandler зарегистрирован')
  }
}
