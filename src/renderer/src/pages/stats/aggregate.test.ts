import { describe, expect, it } from 'vitest'
import type { DayStat } from '../../../../shared/time'
import { chartPoints, granularity, weekdayAverages } from './aggregate'

const day = (date: string, workedMin: number, expectedMin: number, credited = false): DayStat => ({
  date,
  workedMin,
  expectedMin,
  credited,
  deltaMin: workedMin - expectedMin
})

describe('granularity', () => {
  it('picks days, weeks or months by range', () => {
    expect(granularity('7d')).toBe('day')
    expect(granularity('30d')).toBe('day')
    expect(granularity('90d')).toBe('week')
    expect(granularity('1y')).toBe('week')
    expect(granularity('all')).toBe('month')
  })
})

describe('chartPoints', () => {
  const days = [day('2026-09-07', 540, 480), day('2026-09-08', 420, 480)]
  it('gives a point per day in hours, labelled in English', () => {
    expect(chartPoints(days, '7d', false)).toEqual([
      { label: '7 Sep', value: 9, expected: 8 },
      { label: '8 Sep', value: 7, expected: 8 }
    ])
    expect(chartPoints(days, '7d', true).map((p) => p.value)).toEqual([1, -1])
  })
  it('sums weeks from the chosen week start', () => {
    // Sunday 6 to Tuesday 8 September: one week from Sunday, two from Monday.
    const week = [day('2026-09-06', 120, 0), ...days]
    expect(chartPoints(week, '90d', false, 6)).toEqual([{ label: '6 Sep', value: 18, expected: 16 }])
    expect(chartPoints(week, '90d', false)).toEqual([
      { label: '31 Aug', value: 2, expected: 0 },
      { label: '7 Sep', value: 16, expected: 16 }
    ])
  })
  it('sums months', () => {
    const pts = chartPoints([...days, day('2026-10-01', 60, 0)], 'all', false)
    expect(pts).toEqual([
      { label: 'Sep 26', value: 16, expected: 16 },
      { label: 'Oct 26', value: 1, expected: 0 }
    ])
  })
})

describe('weekdayAverages', () => {
  it('averages workdays and days with work, skipping credited and empty days', () => {
    const avg = weekdayAverages([day('2026-09-07', 480, 480), day('2026-09-14', 360, 480), day('2026-09-15', 0, 480, true), day('2026-09-12', 0, 0)])
    expect(avg[0]).toEqual({ label: 'Mon', worked: 420, expected: 480, n: 2 })
    expect(avg[1].n).toBe(0)
    expect(avg[5].n).toBe(0)
  })
})
