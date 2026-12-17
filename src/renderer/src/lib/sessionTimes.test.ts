import { describe, expect, it } from 'vitest'
import { clockOutTs, draftProblem, tsFor } from './sessionTimes'

const at = (d: number, h: number, m = 0): number => new Date(2026, 8, d, h, m).getTime()

describe('tsFor', () => {
  it('reads a local date and time', () => {
    expect(tsFor('2026-09-17', '08:30')).toBe(at(17, 8, 30))
    expect(tsFor('2026-09-17', '8:05')).toBe(at(17, 8, 5))
  })
  it('is NaN for missing parts', () => {
    expect(tsFor('', '08:00')).toBeNaN()
    expect(tsFor('2026-09-17', '')).toBeNaN()
  })
})

describe('clockOutTs', () => {
  it('takes a time on today', () => {
    expect(clockOutTs('17:00', at(17, 9), at(17, 12))).toBe(at(17, 17))
    // Already past: clocks out right away at that time.
    expect(clockOutTs('11:00', at(17, 9), at(17, 12))).toBe(at(17, 11))
  })
  it('reads a time before the start as tomorrow (night shift)', () => {
    expect(clockOutTs('06:00', at(17, 22), at(17, 23))).toBe(at(18, 6))
  })
  it('keeps a session started yesterday on today', () => {
    expect(clockOutTs('06:00', at(16, 22), at(17, 1))).toBe(at(17, 6))
  })
  it('allows up to 24 hours, and nothing for a time it cannot read', () => {
    expect(clockOutTs('08:00', at(17, 9), at(17, 12))).toBe(at(18, 8))
    expect(clockOutTs('09:00', at(17, 9), at(17, 12))).toBe(at(18, 9))
    expect(clockOutTs('', at(17, 9), at(17, 12))).toBeNaN()
  })
})

describe('draftProblem', () => {
  const now = at(17, 12)
  it('accepts a sound session', () => {
    expect(draftProblem(at(17, 8), at(17, 11), now)).toBeUndefined()
    expect(draftProblem(at(17, 8), null, now)).toBeUndefined()
  })
  it('blames the start for a start in the future or missing', () => {
    expect(draftProblem(at(17, 13), at(17, 14), now)?.field).toBe('start')
    expect(draftProblem(NaN, at(17, 11), now)?.field).toBe('start')
  })
  it('blames the end for an end before the start, missing or in the future', () => {
    expect(draftProblem(at(17, 10), at(17, 9), now)?.field).toBe('end')
    expect(draftProblem(at(17, 10), NaN, now)?.field).toBe('end')
    expect(draftProblem(at(17, 10), at(17, 15), now)?.field).toBe('end')
  })
  it('blames both for a session over 24 hours', () => {
    const p = draftProblem(at(15, 8), at(16, 9), now)
    expect(p?.field).toBe('both')
    expect(p?.text).toMatch(/24 hours/)
  })
})
