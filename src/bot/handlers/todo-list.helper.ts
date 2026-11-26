import type { Context } from '@maxhub/max-bot-api'
import { Logger } from '@nestjs/common'
import { NotFoundError } from '../../common/errors/domain-errors'
import type { PaginatedResult } from '../../common/pagination/pagination'
import { TODO_PAGE_SIZE } from '../../todo/todo.constants'
import { getContextUser } from '../bot-user'
import { Keyboards } from '../keyboards'
import type { TodoListDeps } from './deps'

export type { TodoListDeps }

/**
 * Готовит текстовое представление пагинированного списка задач.
 * Нумерация сквозная (продолжается между страницами); страница уже
 * клампнута в TodoService, поэтому устаревший номер из старой кнопки безопасен.
 *
 * Смещение считается по размеру страницы, а не по количеству элементов
 * в текущей странице: последняя страница обычно неполная, и нумерация
 * на ней не должна начинаться заново.
 */
export function renderList(result: PaginatedResult<TodoDtoLike>): string {
  if (result.items.length === 0) {
    return '📭 Список задач пуст.\n\nДобавьте первую командой /add <текст задачи>'
  }

  const offset = (result.page - 1) * TODO_PAGE_SIZE

  const lines = result.items.map((todo, index) => {
    const status = todo.done ? '✅' : '⬜'
    return `${offset + index + 1}. ${status} ${todo.message}`
  })

  const footer =
    result.page_count > 1
      ? `\n\n📄 Страница ${result.page} из ${result.page_count} · всего ${result.total}`
      : ''

  return `📋 Ваши задачи:\n\n${lines.join('\n')}${footer}`
}

interface TodoDtoLike {
  message: string
  done: boolean
}

/** Минимальный интервал между правками одного сообщения (мс). */
const EDIT_THROTTLE_MS = 300

/** Пауза перед повтором неудавшейся правки (мс). */
const EDIT_RETRY_MS = 500

/**
 * Серийная очередь правок + троттлинг (на чат).
 * Быстрые клики подряд не отправляют правки параллельно: каждая следующая
 * правка выполняется не раньше EDIT_THROTTLE_MS после предыдущей,
 * а данные (todos) запрашиваются заново непосредственно перед правкой —
 * в сообщение попадает финальное состояние.
 */
const editChains = new Map<string, Promise<unknown>>()
const lastEditAt = new Map<string, number>()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Выполняет правку через серийную очередь с троттлингом.
 * Ошибки не классифицируем: одна неудача → повтор, вторая → тихий пропуск.
 */
function runThrottledEdit(
  key: string,
  logger: Logger,
  edit: () => Promise<void>,
): Promise<void> {
  const tail = editChains.get(key) ?? Promise.resolve()

  const next = tail.then(async () => {
    const wait = Math.max(EDIT_THROTTLE_MS - (Date.now() - (lastEditAt.get(key) ?? 0)), 0)
    if (wait > 0) {
      await sleep(wait)
    }

    lastEditAt.set(key, Date.now())

    try {
      await edit()
    } catch (firstError) {
      logger.warn(`Правка сообщения не удалась, повтор: key=${key}`, firstError instanceof Error ? firstError.stack : String(firstError))
      await sleep(EDIT_RETRY_MS)

      try {
        await edit()
      } catch (secondError) {
        // Тихо пропускаем: список догонится следующим нажатием кнопки.
        logger.warn(
          `Повторная правка не удалась, пропускаем: key=${key}`,
          secondError instanceof Error ? secondError.stack : String(secondError),
        )
      }
    }
  })

  editChains.set(
    key,
    next.finally(() => {
      // Чистим оба стейта, иначе lastEditAt копит ключ по всем чатам навсегда.
      if (editChains.get(key) === next) {
        editChains.delete(key)
        lastEditAt.delete(key)
      }
    }),
  )

  return next
}

/**
 * Отправляет пользователю список задач **новым сообщением**
 * (используется для /list и /add), начиная со страницы `page`.
 */
export async function sendTodoList(
  ctx: Context,
  deps: TodoListDeps,
  page = 1,
): Promise<void> {
  const user = getContextUser(ctx)

  if (!user) {
    await ctx.reply('⚠️ Не удалось определить пользователя')
    return
  }

  const result = await deps.todoService.list(user.user_id, page)

  await ctx.reply(renderList(result), withKeyboard(deps.keyboards.todoList(result)))
}

/**
 * Обновляет **существующее** сообщение со списком (режим нажатия кнопок).
 * Правки проходят через тройную защиту:
 * серийная очередь с троттлингом (антишторм) → при ошибке один повтор
 * через 500 мс → при повторной ошибке тихий пропуск (без дублей в чат).
 * Данные запрашиваются заново перед самой правкой — коалесцирование кликов.
 */
export async function editTodoList(
  ctx: Context,
  deps: TodoListDeps,
  page: number,
  logger: Logger,
): Promise<void> {
  const user = getContextUser(ctx)

  if (!user) {
    await ctx.reply('⚠️ Не удалось определить пользователя')
    return
  }

  await runThrottledEdit(String(ctx.chatId), logger, async () => {
    const result = await deps.todoService.list(user.user_id, page)
    const keyboard = deps.keyboards.todoList(result)

    await ctx.editMessage({ text: renderList(result), attachments: keyboard ? [keyboard] : undefined })
  })
}

/**
 * Подтверждает нажатие inline-кнопки, чтобы убрать индикатор загрузки.
 * Ошибки игнорируются: подтверждение не влияет на обработку действия.
 */
export async function ackCallback(ctx: Context): Promise<void> {
  try {
    if (ctx.callback?.callback_id) {
      await ctx.answerOnCallback({})
    }
  } catch {
    // не критично
  }
}

/**
 * Преобразует ошибку операции в человекочитаемый ответ пользователю.
 */
export async function replyTodoError(ctx: Context, error: unknown, logger: Logger): Promise<void> {
  if (error instanceof NotFoundError) {
    await ctx.reply(
      '⚠️ Задача не найдена — возможно, она уже удалена. Отправьте /list для актуального списка.',
    )
    return
  }

  logger.error(
    `Ошибка при работе с задачами: ${error instanceof Error ? error.message : String(error)}`,
    error instanceof Error ? error.stack : undefined,
  )
  await ctx.reply('😕 Что-то пошло не так. Попробуйте ещё раз позже.')
}

function withKeyboard(
  keyboard: ReturnType<Keyboards['todoList']>,
): { attachments: NonNullable<ReturnType<Keyboards['todoList']>>[] } | undefined {
  return keyboard ? { attachments: [keyboard] } : undefined
}
