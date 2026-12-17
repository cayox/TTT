import { describe, expect, it } from 'vitest'
import { dateLong, dateTime, dayLong, dayMonth, dayShort, monthLabel, monthName, monthShort, monthYear, releaseDate, weekdayShort } from './dates'

describe('dates', () => {
  // 17 September 2026 is a Thursday.
  it('formats days in English, day before month', () => {
    expect(dayShort('2026-09-17')).toBe('Thu, 17 Sep')
    expect(dayLong('2026-09-17')).toBe('Thursday, 17 September')
    expect(dayMonth('2026-09-07')).toBe('7 Sep')
    expect(dateLong('2026-09-17')).toBe('17 September 2026')
    expect(weekdayShort('2026-09-20')).toBe('Sun')
  })

  it('takes epoch ms as the local day', () => {
    const ts = new Date(2026, 8, 17, 23, 59).getTime()
    expect(dayLong(ts)).toBe('Thursday, 17 September')
    expect(dateTime(new Date(2026, 0, 5, 8, 4).getTime())).toBe('5 Jan 2026, 08:04')
    expect(monthName(ts)).toBe('September')
  })

  it('names months', () => {
    expect(monthYear(2026, 3)).toBe('April 2026')
    expect(monthLabel('2026-12')).toBe('December 2026')
    expect(monthShort('2026-02')).toBe('Feb')
  })

  it('reads release dates and ignores junk', () => {
    expect(releaseDate('2026-09-17')).toBe('17 September 2026')
    expect(releaseDate(new Date(2026, 8, 17, 12).toISOString())).toBe('17 September 2026')
    expect(releaseDate(null)).toBe('')
    expect(releaseDate('soon')).toBe('')
  })
})
