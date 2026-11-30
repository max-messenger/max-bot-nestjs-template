import { Module, type FactoryProvider } from '@nestjs/common'
import { TodoModule, TodoService } from '../todo'
import { BotEventsConsumer } from './analytics/bot-events.consumer'
import { BotMetrics } from './bot-metrics'
import { BotService } from './bot.service'
import { Keyboards } from './keyboards'
import { BotStateStore } from './state/bot-state.store'
import { BOT_HANDLER_CLASSES } from './handlers'
import { BOT_LIST_DEPS } from './handlers/deps'
import { BOT_HANDLERS, type Handler } from './handlers/types'

const listDepsProvider: FactoryProvider = {
  provide: BOT_LIST_DEPS,
  useFactory: (todoService: TodoService, keyboards: Keyboards) => ({ todoService, keyboards }),
  inject: [TodoService, Keyboards],
}

const handlersProvider: FactoryProvider = {
  provide: BOT_HANDLERS,
  useFactory: (...handlers: Handler[]) => handlers,
  inject: BOT_HANDLER_CLASSES,
}

/**
 * Модуль бота MAX: хендлеры, клавиатуры, FSM-стор и жизненный цикл Bot.
 *
 * BotEventsConsumer — пример подписчика Kafka (consumer group): подписка
 * регистрируется здесь, чтение стартует из main.ts после миграций.
 */
@Module({
  imports: [TodoModule],
  providers: [
    Keyboards,
    BotStateStore,
    BotMetrics,
    ...BOT_HANDLER_CLASSES,
    listDepsProvider,
    handlersProvider,
    BotEventsConsumer,
    BotService,
  ],
  exports: [BotService],
})
export class BotModule {}
