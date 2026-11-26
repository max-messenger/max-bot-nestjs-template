import { TODO_PAGE_SIZE } from '../../todo/todo.constants'
import { renderList } from './todo-list.helper'

interface Item {
  message: string
  done: boolean
}

/** Собирает пагинированный результат, как его отдаёт TodoService.list. */
function page(items: Item[], current: number, pageCount: number, total: number) {
  return { items, page: current, page_count: pageCount, total }
}

function todo(message: string, done = false): Item {
  return { message, done }
}

describe('renderList', () => {
  it('пустой список: подсказка про /add, без нумерации', () => {
    const text = renderList(page([], 1, 1, 0))

    expect(text).toContain('📭 Список задач пуст')
    expect(text).toContain('/add')
    expect(text).not.toContain('📄 Страница')
  })

  it('одна страница: сквозная нумерация со статусами и без футера', () => {
    const text = renderList(page([todo('купить молоко'), todo('позвонить маме', true)], 1, 1, 2))

    expect(text).toBe('📋 Ваши задачи:\n\n1. ⬜ купить молоко\n2. ✅ позвонить маме')
  })

  it('неполная последняя страница: нумерация продолжается, а не начинается с 1', () => {
    const total = TODO_PAGE_SIZE + 2
    const text = renderList(page([todo('задача 7'), todo('задача 8')], 2, 2, total))

    expect(text).toContain(`${TODO_PAGE_SIZE + 1}. ⬜ задача 7`)
    expect(text).toContain(`${TODO_PAGE_SIZE + 2}. ⬜ задача 8`)
    expect(text).not.toContain('1. ⬜ задача 7')
    expect(text).toContain(`📄 Страница 2 из 2 · всего ${total}`)
  })

  it('первая страница многостраничного списка: нумерация с 1 и футер', () => {
    const items = Array.from({ length: TODO_PAGE_SIZE }, (_, index) => todo(`задача ${index + 1}`))
    const text = renderList(page(items, 1, 3, 12))

    expect(text).toContain(`1. ⬜ задача 1`)
    expect(text).toContain(`${TODO_PAGE_SIZE}. ⬜ задача ${TODO_PAGE_SIZE}`)
    expect(text).toContain('📄 Страница 1 из 3 · всего 12')
  })
})
