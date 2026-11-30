import { Inject, Injectable, Logger } from '@nestjs/common'
import type { Bot } from '@maxhub/max-bot-api'
import { getContextUser } from '../bot-user'
import { BOT_LIST_DEPS } from './deps'
import { ackCallback, editTodoList, replyTodoError, type TodoListDeps } from './todo-list.helper'
import type { Handler } from './types'

/**
 * Удаление задачи по inline-кнопке.
 * Payload кнопки: `todo:delete:<taskId>:<page>`.
 */
@Injectable()
export class DeleteHandler implements Handler {
  private readonly logger = new Logger(DeleteHandler.name)

  constructor(@Inject(BOT_LIST_DEPS) private readonly listDeps: TodoListDeps) {}

  register(bot: Bot): void {
    bot.action(/^todo:delete:(\d+):(\d+)$/, async (ctx) => {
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

      const [, todoId, page] = match

      try {
        await this.listDeps.todoService.delete(user.user_id, Number(todoId))
        this.logger.log(`Задача удалена: userId=${user.user_id}, todoId=${todoId}`)
        await editTodoList(ctx, this.listDeps, Number(page), this.logger)
      } catch (error) {
        await replyTodoError(ctx, error, this.logger)
      }
    })

    this.logger.log('DeleteHandler зарегистрирован')
  }
}
