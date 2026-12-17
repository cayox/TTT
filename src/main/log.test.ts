import { describe, expect, it } from 'vitest'
import { createRepeatFilter } from './log'

describe('repeat filter', () => {
  it('writes the first error, counts repeats and reports them after the window', () => {
    const f = createRepeatFilter(1000)
    expect(f('a', 0)).toBe(0)
    expect(f('a', 100)).toBeNull()
    expect(f('a', 200)).toBeNull()
    expect(f('b', 300)).toBe(0)
    expect(f('a', 1100)).toBe(2)
    expect(f('a', 1200)).toBeNull()
  })
  it('keeps a bounded number of kinds', () => {
    const f = createRepeatFilter(1000, 2)
    f('a', 0)
    f('b', 0)
    f('c', 0)
    // 'a' was forgotten to make room, so it is written again.
    expect(f('a', 10)).toBe(0)
    expect(f('c', 10)).toBeNull()
  })
})
