// Daylight saving time only shows in a zone that has it: run this file in Berlin, whatever the machine's zone.
const previousTZ = process.env.TZ
process.env.TZ = 'Europe/Berlin'

import { afterAll, describe, expect, it } from 'vitest'
import { addDays, makeTargets, startOfDay, weekdayIndex } from './time'
import { DEFAULT_SETTINGS, type DayOverride } from './types'

afterAll(() => {
  if (previousTZ === undefined) delete process.env.TZ
  else process.env.TZ = previousTZ
})

const months = (year: number): string[] => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
const daysOf = (month: string): string[] => {
  const out: string[] = []
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) out.push(d)
  return out
}

describe('monthly hours add up exactly in every month (Europe/Berlin)', () => {
  it('runs in Berlin, with the DST changes in March and October', () => {
    expect((startOfDay('2026-03-30') - startOfDay('2026-03-29')) / 3600000).toBe(23)
    expect((startOfDay('2026-10-26') - startOfDay('2026-10-25')) / 3600000).toBe(25)
  })
  it('covers months of 20 to 23 workdays', () => {
    const workdays = months(2026).map((m) => daysOf(m).filter((d) => weekdayIndex(d) < 5).length)
    expect(Math.min(...workdays)).toBe(20) // February
    expect(Math.max(...workdays)).toBe(23) // e.g. December
  })
  const schedules = {
    'five 8 h days': [480, 480, 480, 480, 480, 0, 0],
    'uneven days': [600, 450, 450, 300, 210, 0, 0],
    'a Saturday too': [480, 480, 480, 480, 240, 180, 0],
    'no workdays (every day carries a share)': [0, 0, 0, 0, 0, 0, 0]
  }
  for (const [name, schedule] of Object.entries(schedules))
    it(`for ${name}`, () => {
      for (const total of [1, 59, 160 * 60, 173 * 60 + 20, 9999, 744 * 60]) {
        const tg = makeTargets({ schedule, overrides: [], settings: DEFAULT_SETTINGS, monthlyMin: total })
        for (const m of [...months(2026), ...months(2027)]) {
          const shares = daysOf(m).map((d) => tg(d).expectedMin)
          expect(
            shares.reduce((a, b) => a + b, 0),
            `${m}, ${total} min`
          ).toBe(total)
          for (const x of shares) expect(Number.isInteger(x) && x >= 0).toBe(true)
        }
      }
    })
  it('keeps a credited day off at its share, so the month still adds up', () => {
    // Vacation over the October change (Friday 23rd to Tuesday 27th).
    const overrides: DayOverride[] = ['2026-10-23', '2026-10-26', '2026-10-27'].map((date) => ({ date, kind: 'vacation', expectedMinutes: null }))
    const tg = makeTargets({ schedule: schedules['five 8 h days'], overrides, settings: DEFAULT_SETTINGS, monthlyMin: 160 * 60 })
    expect(daysOf('2026-10').reduce((a, d) => a + tg(d).expectedMin, 0)).toBe(160 * 60)
    // 22 workdays: 9600 / 22 = 436.4, the first eight get 437.
    expect(tg('2026-10-23')).toEqual({ expectedMin: 436, credited: true })
    expect(tg('2026-10-25').expectedMin).toBe(0) // the 25-hour Sunday
  })
})
