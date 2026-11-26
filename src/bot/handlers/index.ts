import { FsmAddStateHandler } from './fsm-add-state.handler'
import { StartHandler } from './start.handler'
import { HelpHandler } from './help.handler'
import { PingHandler } from './ping.handler'
import { ListHandler } from './list.handler'
import { AddHandler } from './add.handler'
import { ToggleHandler } from './toggle.handler'
import { DeleteHandler } from './delete.handler'
import { PageHandler } from './page.handler'

/**
 * Порядок регистрации важен: FSM-обработчик первым — он перехватывает
 * сообщения в состоянии ожидания текста задачи до командных хендлеров.
 */
export const BOT_HANDLER_CLASSES = [
  FsmAddStateHandler,
  StartHandler,
  HelpHandler,
  PingHandler,
  ListHandler,
  AddHandler,
  ToggleHandler,
  DeleteHandler,
  PageHandler,
]
