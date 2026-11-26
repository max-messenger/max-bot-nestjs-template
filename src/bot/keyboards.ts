import { Injectable } from '@nestjs/common'
import { Keyboard } from '@maxhub/max-bot-api'
import { TODO_PAGE_SIZE } from '../todo/todo.constants'
import type { PaginatedResult } from '../common/pagination/pagination'
import type { TodoDto } from '../todo/dto/todo.dto'

type InlineKeyboard = ReturnType<typeof Keyboard.inlineKeyboard>
type InlineButton = ReturnType<typeof Keyboard.button.callback>

/**
 * Строит inline-клавиатуры бота.
 */
@Injectable()
export class Keyboards {
  private readonly pageSize = TODO_PAGE_SIZE

  /**
   * Клавиатура списка задач: по строке кнопок на каждую задачу текущей
   * страницы (toggle статуса + удаление) плюс строка навигации по страницам.
   *
   * Номер страницы зашит в payload кнопок (`todo:toggle:<id>:<page>` и т.д.),
   * поэтому бот остаётся stateless — текущая страница всегда известна
   * из самой нажатой кнопки. Для пустого списка возвращает undefined.
   */
  todoList(result: PaginatedResult<TodoDto>): InlineKeyboard | undefined {
    if (result.items.length === 0) {
      return undefined
    }

    const rows: InlineButton[][] = result.items.map((todo) => [
      Keyboard.button.callback(
        todo.done ? '↩️ Вернуть' : '✅ Выполнить',
        `todo:toggle:${todo.id}:${result.page}`,
      ),
      Keyboard.button.callback('🗑 Удалить', `todo:delete:${todo.id}:${result.page}`),
    ])

    rows.push(this.navRow(result.page, result.page_count))

    return Keyboard.inlineKeyboard(rows)
  }

  /**
   * Строка навигации: ⬅️ назад, 🔄 <текущая>/<всего> (обновляет страницу),
   * ➡️ вперёд. Края скрываются, когда листать некуда.
   */
  private navRow(page: number, pageCount: number): InlineButton[] {
    const row: InlineButton[] = []

    if (page > 1) {
      row.push(Keyboard.button.callback('⬅️', `todo:page:${page - 1}`))
    }

    row.push(Keyboard.button.callback(`🔄 ${page}/${pageCount}`, `todo:page:${page}`))

    if (page < pageCount) {
      row.push(Keyboard.button.callback('➡️', `todo:page:${page + 1}`))
    }

    return row
  }
}
