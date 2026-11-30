import { Composer, Context } from '@maxhub/max-bot-api'
import type { Bot } from '@maxhub/max-bot-api'
import type { Update } from '@maxhub/max-bot-api/types'
import { ClientSpy } from './client-spy'

/**
 * Подставной Bot для юнит-тестов хендлеров.
 *
 * Наследуется от настоящего Composer из SDK: хендлеры регистрируются
 * через тот же bot.command/bot.on/bot.use, и семантика триггеров
 * (трим входа, RegExp-группы, ctx.match) — ровно как в рантайме,
 * без дублирования логики SDK в тестах.
 *
 * dispatchUpdate() играет роль webhook/polling: строит настоящий Context
 * поверх апдейта (Api заменён на ClientSpy) и прогоняет цепочку
 * middleware в порядке регистрации.
 */
export class FakeBot extends Composer<Context> {
  readonly client = new ClientSpy()

  /**
   * Прогоняет апдейт через зарегистрированные хендлеры.
   * Ошибки хендлеров (как и в Bot.handleUpdate) пробрасываются наружу.
   */
  async dispatchUpdate(update: Update): Promise<void> {
    const ctx = new Context(update, this.client.asApi())
    const noopNext = async (): Promise<void> => undefined

    await this.middleware()(ctx, noopNext)
  }

  /**
   * Подстановка туда, где хендлеры/сервисы ждут настоящий Bot.
   * Сигнатура register(bot: Bot) требует Bot; FakeBot совместим по
   * используемому подмножеству (Composer API).
   */
  asBot(): Bot {
    return this as unknown as Bot
  }
}
