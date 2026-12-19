import { describe, expect, it } from 'vitest'
import { clockOutLabel, clockOutTs, draftProblem, fieldTs, tsFor } from './sessionTimes'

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

describe('fieldTs', () => {
  const end = at(17, 16, 42) + 27000 // 16:42:27
  it('keeps the exact time while the fields show it', () => {
    expect(fieldTs(end, '2026-09-17', '16:42')).toBe(end)
  })
  it('takes the fields once they say something else', () => {
    expect(fieldTs(end, '2026-09-17', '16:45')).toBe(at(17, 16, 45))
    expect(fieldTs(end, '2026-09-18', '16:42')).toBe(at(18, 16, 42))
    expect(fieldTs(null, '2026-09-17', '16:42')).toBe(at(17, 16, 42))
    expect(fieldTs(undefined, '2026-09-17', '')).toBeNaN()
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
  it('reads a time before midnight as yesterday once midnight has passed', () => {
    // Started 16th 20:00, now 17th 00:30: 23:00 is 16th 23:00 (was read as 17th 23:00 and refused as over 24 h).
    expect(clockOutTs('23:00', at(16, 20), at(17, 0, 30))).toBe(at(16, 23))
    expect(clockOutTs('20:01', at(16, 20), at(17, 0, 30))).toBe(at(16, 20, 1))
    // Today's reading still wins while it is within 24 hours of the start.
    expect(clockOutTs('18:00', at(16, 20), at(17, 0, 30))).toBe(at(17, 18))
    expect(clockOutTs('20:00', at(16, 20), at(17, 0, 30))).toBe(at(17, 20))
    // Not before the start: 19:00 yesterday is before 20:00, and today it is 23 h after it.
    expect(clockOutTs('19:00', at(16, 20), at(17, 0, 30))).toBe(at(17, 19))
  })
  it('never reads yesterday for a session that started today', () => {
    expect(clockOutTs('23:00', at(17, 0, 10), at(17, 0, 30))).toBe(at(17, 23))
  })
  it('allows up to 24 hours, and nothing for a time it cannot read', () => {
    expect(clockOutTs('08:00', at(17, 9), at(17, 12))).toBe(at(18, 8))
    expect(clockOutTs('09:00', at(17, 9), at(17, 12))).toBe(at(18, 9))
    expect(clockOutTs('', at(17, 9), at(17, 12))).toBeNaN()
  })
})

describe('clockOutLabel', () => {
  it('names the time the session ends at, also one already past', () => {
    // Was "Clock out now", while the session ended at 11:00.
    expect(clockOutLabel(at(17, 11), at(17, 12))).toBe('Clock out at 11:00')
    expect(clockOutLabel(at(17, 17), at(17, 12))).toBe('Clock out at 17:00')
    expect(clockOutLabel(at(18, 6), at(17, 23))).toBe('Clock out tomorrow at 06:00')
    expect(clockOutLabel(at(16, 23), at(17, 0, 30))).toBe('Clock out yesterday at 23:00')
    expect(clockOutLabel(NaN, at(17, 12))).toBe('Clock out')
  })
})

describe('draftProblem', () => {
  it('lets a session already longer than 24 hours keep its length or get shorter, not longer', () => {
    const h = 3_600_000
    const end = Date.UTC(2026, 0, 10, 12)
    const later = end + 48 * h
    expect(draftProblem(end - 40 * h, end, later)?.field).toBe('both')
    expect(draftProblem(end - 40 * h, end, later, 40 * h)).toBeUndefined()
    expect(draftProblem(end - 30 * h, end, later, 40 * h)).toBeUndefined()
    expect(draftProblem(end - 41 * h, end, later, 40 * h)?.field).toBe('both')
  })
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
