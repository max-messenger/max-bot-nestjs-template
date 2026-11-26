/**
 * Общий контракт пагинированного ответа (API и бот).
 */
export interface PaginatedResult<T> {
  /** Элементы текущей страницы. */
  items: T[]
  /** Текущая страница (1-based, клампится к границам). */
  page: number
  /** Всего страниц (>= 1, даже для пустого списка). */
  page_count: number
  /** Общее количество элементов. */
  total: number
}

/** Вычисленные параметры пагинации для запроса к БД. */
export interface PaginationParams {
  /** Клампнутая страница (1-based). */
  page: number
  /** Всего страниц. */
  pageCount: number
  /** OFFSET для Prisma (skip). */
  skip: number
  /** LIMIT для Prisma (take). */
  take: number
}

/**
 * Считает параметры пагинации по общему количеству элементов:
 * клампит страницу (page < 1 → 1, page > pageCount → pageCount)
 * и возвращает skip/take для Prisma-запроса.
 *
 * Страница клампится до запроса в БД, поэтому «протухший» номер страницы
 * из старой inline-кнопки (после удаления задач) автоматически
 * сдвигается на последнюю существующую.
 */
export function calcPagination(total: number, requestedPage: number, pageSize: number): PaginationParams {
  const pageCount = Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
  const requested = Math.trunc(requestedPage) || 1
  const page = Math.min(Math.max(1, requested), pageCount)

  return {
    page,
    pageCount,
    skip: (page - 1) * pageSize,
    take: pageSize,
  }
}
