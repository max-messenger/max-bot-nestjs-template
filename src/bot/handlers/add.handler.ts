import { Inject, Injectable, Logger } from '@nestjs/common'
import type { Bot } from '@maxhub/max-bot-api'
import { BOT_STATES } from '../state/bot-state.store'
import { BotStateStore } from '../state/bot-state.store'
import { getContextUser } from '../bot-user'
import { BOT_LIST_DEPS } from './deps'
import { replyTodoError, sendTodoList, type TodoListDeps } from './todo-list.helper'
import type { Handler } from './types'

/**
 * /add — добавление задачи.
 * С аргументом (/add <текст>) задача создаётся сразу.
 * Без аргумента бот переводит диалог в FSM-состояние `awaitingAddText`
 * и ждёт текст следующим сообщением (см. FsmAddStateHandler).
 */
@Injectable()
export class AddHandler implements Handler {
  private readonly logger = new Logger(AddHandler.name)

  constructor(
    @Inject(BOT_LIST_DEPS) private readonly listDeps: TodoListDeps,
    private readonly stateStore: BotStateStore,
  ) {}

  register(bot: Bot): void {
    bot.command(/^add(?:\s+([\s\S]+))?$/, async (ctx) => {
      const user = getContextUser(ctx)

      if (!user) {
        await ctx.reply('⚠️ Не получилось определить пользователя')
        return
      }

      const arg = (ctx.match as RegExpExecArray | null)?.[1]?.trim() ?? ''

      if (!arg) {
        await this.stateStore.set(user.user_id, BOT_STATES.awaitingAddText)
        await ctx.reply(
          '📝 Отправьте текст новой задачи одним сообщением.\nЧтобы отменить — отправьте любую команду (например, /list)',
        )
        return
      }

      try {
        const todo = await this.listDeps.todoService.create(user.user_id, arg)
        await ctx.reply(`✅ Вы добавили задачу № ${todo.id}`)
        await sendTodoList(ctx, this.listDeps)
      } catch (error) {
        await replyTodoError(ctx, error, this.logger)
      }
    })

    this.logger.log('AddHandler зарегистрирован')
  }
}
