import { describe, expect, it } from 'vitest'
import { exclusiveParts, union, unionLength } from './intervals'

const parts = (list: { a: number; b: number; id: string }[]) => exclusiveParts(list).map(({ item, ms }) => [item.id, ms])

describe('exclusiveParts', () => {
  it('gives each interval the time no earlier one covers, in start order', () => {
    // 9–12 and 11–13: the hour both cover goes to the one that started first.
    expect(
      parts([
        { a: 11, b: 13, id: 'later' },
        { a: 9, b: 12, id: 'first' }
      ])
    ).toEqual([
      ['first', 3],
      ['later', 1]
    ])
  })
  it('gives nothing to one inside another, and adds up to the union', () => {
    const list = [
      { a: 0, b: 10, id: 'A' },
      { a: 2, b: 5, id: 'B' },
      { a: 4, b: 12, id: 'C' },
      { a: 20, b: 25, id: 'D' }
    ]
    expect(parts(list)).toEqual([
      ['A', 10],
      ['B', 0],
      ['C', 2],
      ['D', 5]
    ])
    expect(exclusiveParts(list).reduce((n, x) => n + x.ms, 0)).toBe(unionLength(list))
    expect(union(list)).toEqual([
      { a: 0, b: 12 },
      { a: 20, b: 25 }
    ])
  })
  it('keeps the given order for equal starts, and an empty interval counts nothing', () => {
    expect(
      parts([
        { a: 5, b: 8, id: 'x' },
        { a: 5, b: 9, id: 'y' },
        { a: 7, b: 7, id: 'empty' }
      ])
    ).toEqual([
      ['x', 3],
      ['y', 1],
      ['empty', 0]
    ])
    expect(exclusiveParts([])).toEqual([])
  })
})
