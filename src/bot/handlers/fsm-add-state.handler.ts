import { Inject, Injectable, Logger } from '@nestjs/common'
import type { Bot } from '@maxhub/max-bot-api'
import { getContextUser } from '../bot-user'
import { BOT_STATES, BotStateStore } from '../state/bot-state.store'
import { BOT_LIST_DEPS } from './deps'
import { replyTodoError, sendTodoList, type TodoListDeps } from './todo-list.helper'
import type { Handler } from './types'

/**
 * FSM-обработчик: перехватывает обычные сообщения, когда диалог
 * находится в состоянии `awaitingAddText`.
 *
 * Регистрируется первым: состояние одноразовое (GETDEL) —
 * текст задачи превращается в новую задачу; любая команда
 * (/...) сбрасывает состояние и обрабатывается обычными хендлерами.
 */
@Injectable()
export class FsmAddStateHandler implements Handler {
  private readonly logger = new Logger(FsmAddStateHandler.name)

  constructor(
    @Inject(BOT_LIST_DEPS) private readonly listDeps: TodoListDeps,
    private readonly stateStore: BotStateStore,
  ) {}

  register(bot: Bot): void {
    bot.on('message_created', async (ctx, next) => {
      const user = getContextUser(ctx)

      if (!user) {
        return next()
      }

      const state = await this.stateStore.get(user.user_id)

      if (!state) {
        return next()
      }

      const text = ctx.message?.body?.text?.trim() ?? ''

      // Команда — отменяем ожидание текста и пропускаем в обычную обработку.
      if (!text || text.startsWith('/')) {
        await this.stateStore.clear(user.user_id)
        return next()
      }

      if (state === BOT_STATES.awaitingAddText) {
        await this.stateStore.clear(user.user_id)

        try {
          const todo = await this.listDeps.todoService.create(user.user_id, text)
          await ctx.reply(`✅ Вы добавили задачу № ${todo.id}`)
          await sendTodoList(ctx, this.listDeps)
        } catch (error) {
          await replyTodoError(ctx, error, this.logger)
        }

        return
      }

      return next()
    })

    this.logger.log('FsmAddStateHandler зарегистрирован')
  }
}
