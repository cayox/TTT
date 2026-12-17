import { describe, expect, it } from 'vitest'
import { nextIndex } from './keys'

describe('nextIndex', () => {
  it('moves and wraps around', () => {
    expect(nextIndex('ArrowRight', 0, 3)).toBe(1)
    expect(nextIndex('ArrowDown', 2, 3)).toBe(0)
    expect(nextIndex('ArrowLeft', 0, 3)).toBe(2)
    expect(nextIndex('ArrowUp', 1, 3)).toBe(0)
    expect(nextIndex('Home', 2, 3)).toBe(0)
    expect(nextIndex('End', 0, 3)).toBe(2)
  })

  it('ignores other keys and the cross axis', () => {
    expect(nextIndex('a', 0, 3)).toBeNull()
    expect(nextIndex('ArrowRight', 0, 3, 'vertical')).toBeNull()
    expect(nextIndex('ArrowDown', 0, 3, 'horizontal')).toBeNull()
    expect(nextIndex('ArrowRight', 0, 0)).toBeNull()
  })

  it('starts from the first item when none has focus', () => {
    expect(nextIndex('ArrowDown', -1, 4, 'vertical')).toBe(0)
  })
})
