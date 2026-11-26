import { calcPagination } from './pagination'

describe('calcPagination', () => {
  it('первая страница при пустом списке', () => {
    expect(calcPagination(0, 1, 5)).toEqual({ page: 1, pageCount: 1, skip: 0, take: 5 })
  })

  it('середина списка', () => {
    expect(calcPagination(20, 3, 5)).toEqual({ page: 3, pageCount: 4, skip: 10, take: 5 })
  })

  it('клампит запрошенную страницу больше последней (протухшая inline-кнопка)', () => {
    expect(calcPagination(20, 99, 5)).toEqual({ page: 4, pageCount: 4, skip: 15, take: 5 })
  })

  it('клампит page < 1 (нечисловое значение трактуется как 1)', () => {
    expect(calcPagination(20, 0, 5)).toEqual({ page: 1, pageCount: 4, skip: 0, take: 5 })
    expect(calcPagination(20, NaN, 5)).toEqual({ page: 1, pageCount: 4, skip: 0, take: 5 })
  })

  it('последняя неполная страница', () => {
    expect(calcPagination(23, 5, 5)).toEqual({ page: 5, pageCount: 5, skip: 20, take: 5 })
  })
})
