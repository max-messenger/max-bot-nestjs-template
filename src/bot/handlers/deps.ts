import { TodoService } from '../../todo/todo.service'
import { Keyboards } from '../keyboards'

export const BOT_LIST_DEPS = Symbol('BOT_LIST_DEPS')

/** Общие зависимости хендлеров, работающих со списком задач. */
export interface TodoListDeps {
  todoService: TodoService
  keyboards: Keyboards
}
