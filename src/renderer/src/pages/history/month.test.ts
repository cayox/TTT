import { describe, expect, it } from 'vitest'
import { calendarRows, groupWeeks, monthDays, moveDay, weekOf } from './month'

// September 2026 starts on a Tuesday and has 30 days.
describe('monthDays', () => {
  it('lists the days up to today, newest first, with their balance', () => {
    const days = monthDays('2026-09-01', '2026-09-30', '2026-09-03', { '2026-09-02': 500 }, { '2026-09-02': { expectedMin: 480, credited: false } })
    expect(days.map((d) => d.date)).toEqual(['2026-09-03', '2026-09-02', '2026-09-01'])
    expect(days[1]).toMatchObject({ workedMin: 500, expectedMin: 480, deltaMin: 20 })
    expect(days[0]).toMatchObject({ workedMin: 0, expectedMin: 0 })
  })
})

describe('groupWeeks', () => {
  const days = monthDays('2026-09-01', '2026-09-30', '2026-09-08', {}, {})
  it('groups by Monday weeks', () => {
    const weeks = groupWeeks(days, 0, '2026-09-08')
    expect(weeks.map((w) => w.weekStart)).toEqual(['2026-09-07', '2026-08-31'])
    expect(weeks[0].days.map((d) => d.date)).toEqual(['2026-09-08', '2026-09-07'])
    expect(weeks[1].days).toHaveLength(6)
  })
  it('groups by Sunday weeks', () => {
    const weeks = groupWeeks(days, 6, '2026-09-08')
    expect(weeks.map((w) => w.weekStart)).toEqual(['2026-09-06', '2026-08-30'])
  })
  it('totals each week', () => {
    const d = monthDays(
      '2026-09-07',
      '2026-09-08',
      '2026-09-30',
      { '2026-09-07': 60, '2026-09-08': 30 },
      { '2026-09-07': { expectedMin: 480, credited: false } }
    )
    expect(groupWeeks(d, 0, '2026-09-30')[0]).toMatchObject({ worked: 90, expected: 480, delta: -390 })
  })
  it('counts today in the week only once its target is met', () => {
    const targets = { '2026-09-07': { expectedMin: 480, credited: false }, '2026-09-08': { expectedMin: 480, credited: false } }
    // Monday 60 of 480 (−420); Tuesday is today with 30 of 480 so far: left out, not −450.
    const d = monthDays('2026-09-07', '2026-09-08', '2026-09-08', { '2026-09-07': 60, '2026-09-08': 30 }, targets)
    expect(groupWeeks(d, 0, '2026-09-08')[0]).toMatchObject({ worked: 90, expected: 960, delta: -420 })
    const over = monthDays('2026-09-07', '2026-09-08', '2026-09-08', { '2026-09-07': 60, '2026-09-08': 500 }, targets)
    expect(groupWeeks(over, 0, '2026-09-08')[0].delta).toBe(-420 + 20)
  })
  it('finds the week start', () => {
    expect(weekOf('2026-09-06', 0)).toBe('2026-08-31')
    expect(weekOf('2026-09-06', 6)).toBe('2026-09-06')
  })
})

describe('calendarRows', () => {
  it('pads to whole weeks', () => {
    const rows = calendarRows(2026, 8, 0)
    expect(rows).toHaveLength(5)
    expect(rows[0]).toEqual([null, '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06'])
    expect(rows[4]).toEqual(['2026-09-28', '2026-09-29', '2026-09-30', null, null, null, null])
    expect(rows.every((r) => r.length === 7)).toBe(true)
  })
  it('starts on Sunday when asked', () => {
    expect(calendarRows(2026, 8, 6)[0].slice(0, 3)).toEqual([null, null, '2026-09-01'])
  })
})

describe('moveDay', () => {
  const f = '2026-09-01'
  const l = '2026-09-20'
  it('moves by day and week', () => {
    expect(moveDay('2026-09-10', 'ArrowRight', f, l, 0)).toBe('2026-09-11')
    expect(moveDay('2026-09-10', 'ArrowLeft', f, l, 0)).toBe('2026-09-09')
    expect(moveDay('2026-09-10', 'ArrowDown', f, l, 0)).toBe('2026-09-17')
    expect(moveDay('2026-09-10', 'ArrowUp', f, l, 0)).toBe('2026-09-03')
  })
  it('stops at the edges', () => {
    expect(moveDay('2026-09-01', 'ArrowLeft', f, l, 0)).toBeNull()
    expect(moveDay('2026-09-18', 'ArrowDown', f, l, 0)).toBeNull()
    expect(moveDay('2026-09-20', 'ArrowRight', f, l, 0)).toBeNull()
  })
  it('jumps to the ends of the week within the month', () => {
    expect(moveDay('2026-09-10', 'Home', f, l, 0)).toBe('2026-09-07')
    expect(moveDay('2026-09-10', 'End', f, l, 0)).toBe('2026-09-13')
    expect(moveDay('2026-09-02', 'Home', f, l, 0)).toBe('2026-09-01')
    expect(moveDay('2026-09-17', 'End', f, l, 0)).toBe('2026-09-20')
  })
  it('ignores other keys', () => {
    expect(moveDay('2026-09-10', 'Enter', f, l, 0)).toBeNull()
  })
})
