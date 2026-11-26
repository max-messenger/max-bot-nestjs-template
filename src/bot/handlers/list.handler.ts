import { Inject, Injectable, Logger } from '@nestjs/common'
import type { Bot } from '@maxhub/max-bot-api'
import { BOT_LIST_DEPS } from './deps'
import { replyTodoError, sendTodoList, type TodoListDeps } from './todo-list.helper'
import type { Handler } from './types'

/** Показ списка задач с пагинацией (/list). */
@Injectable()
export class ListHandler implements Handler {
  private readonly logger = new Logger(ListHandler.name)

  constructor(@Inject(BOT_LIST_DEPS) private readonly listDeps: TodoListDeps) {}

  register(bot: Bot): void {
    bot.command('list', async (ctx) => {
      try {
        await sendTodoList(ctx, this.listDeps)
      } catch (error) {
        await replyTodoError(ctx, error, this.logger)
      }
    })

    this.logger.log('ListHandler зарегистрирован')
  }
}
