import { describe, expect, it } from 'vitest'
import { HOLIDAY_REGIONS, easterSunday, holidayChecker, holidaysBetween, publicHolidays, withHolidays, type HolidayRegion } from './holidays'
import { cleanPatch, readSettings } from './settings'

const dates = (year: number, region: HolidayRegion): string[] => publicHolidays(year, region).map((h) => h.date)
const names = (year: number, region: HolidayRegion): string[] => publicHolidays(year, region).map((h) => h.name)

describe('easterSunday', () => {
  it('matches known Easter dates', () => {
    expect(easterSunday(2019)).toBe('2019-04-21')
    expect(easterSunday(2024)).toBe('2024-03-31')
    expect(easterSunday(2025)).toBe('2025-04-20')
    expect(easterSunday(2026)).toBe('2026-04-05')
    expect(easterSunday(2027)).toBe('2027-03-28')
    expect(easterSunday(2000)).toBe('2000-04-23')
    expect(easterSunday(2038)).toBe('2038-04-25') // latest possible
    expect(easterSunday(2285)).toBe('2285-03-22') // earliest possible
  })
})

describe('publicHolidays', () => {
  it('has the nine national holidays everywhere', () => {
    const national = ['2026-01-01', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-14', '2026-05-25', '2026-10-03', '2026-12-25', '2026-12-26']
    for (const r of HOLIDAY_REGIONS) expect(dates(2026, r.value)).toEqual(expect.arrayContaining(national))
    expect(dates(2026, 'HH')).toEqual([
      '2026-01-01',
      '2026-04-03',
      '2026-04-06',
      '2026-05-01',
      '2026-05-14',
      '2026-05-25',
      '2026-10-03',
      '2026-10-31',
      '2026-12-25',
      '2026-12-26'
    ])
  })
  it('moves with Easter (2024, 2025, 2027)', () => {
    expect(dates(2024, 'NI')).toEqual([
      '2024-01-01',
      '2024-03-29',
      '2024-04-01',
      '2024-05-01',
      '2024-05-09',
      '2024-05-20',
      '2024-10-03',
      '2024-10-31',
      '2024-12-25',
      '2024-12-26'
    ])
    expect(dates(2025, 'NW')).toEqual([
      '2025-01-01',
      '2025-04-18',
      '2025-04-21',
      '2025-05-01',
      '2025-05-29',
      '2025-06-09',
      '2025-06-19',
      '2025-10-03',
      '2025-11-01',
      '2025-12-25',
      '2025-12-26'
    ])
    expect(dates(2027, 'BW')).toEqual([
      '2027-01-01',
      '2027-01-06',
      '2027-03-26',
      '2027-03-29',
      '2027-05-01',
      '2027-05-06',
      '2027-05-17',
      '2027-05-27',
      '2027-10-03',
      '2027-11-01',
      '2027-12-25',
      '2027-12-26'
    ])
  })
  it('knows the regional rules', () => {
    const on = (date: string, year: number): HolidayRegion[] => HOLIDAY_REGIONS.map((r) => r.value).filter((r) => dates(year, r).includes(date))
    expect(on('2026-01-06', 2026)).toEqual(['BW', 'BY', 'BY-AUGSBURG', 'ST'])
    expect(on('2026-06-04', 2026)).toEqual(['BW', 'BY', 'BY-AUGSBURG', 'HE', 'NW', 'RP', 'SL']) // Fronleichnam
    expect(on('2026-08-15', 2026)).toEqual(['BY-AUGSBURG', 'SL'])
    expect(on('2026-08-08', 2026)).toEqual(['BY-AUGSBURG'])
    expect(on('2026-09-20', 2026)).toEqual(['TH'])
    expect(on('2026-10-31', 2026)).toEqual(['BB', 'HB', 'HH', 'MV', 'NI', 'SN', 'ST', 'SH', 'TH'])
    expect(on('2026-11-01', 2026)).toEqual(['BW', 'BY', 'BY-AUGSBURG', 'NW', 'RP', 'SL'])
    expect(on('2026-11-18', 2026)).toEqual(['SN']) // Buß- und Bettag
    expect(on('2026-04-05', 2026)).toEqual(['BB', 'HE']) // Ostersonntag
  })
  it('follows when holidays were introduced', () => {
    expect(dates(2018, 'BE')).not.toContain('2018-03-08')
    expect(dates(2019, 'BE')).toContain('2019-03-08')
    expect(dates(2022, 'MV')).not.toContain('2022-03-08')
    expect(dates(2023, 'MV')).toContain('2023-03-08')
    expect(dates(2018, 'TH')).not.toContain('2018-09-20')
    expect(dates(2019, 'TH')).toContain('2019-09-20')
    expect(dates(2017, 'HH')).toContain('2017-10-31')
    expect(dates(2017, 'BY')).toContain('2017-10-31') // the 500th anniversary, everywhere
    expect(dates(2016, 'HH')).not.toContain('2016-10-31')
    expect(dates(2025, 'BE')).toContain('2025-05-08')
    expect(dates(2026, 'BE')).not.toContain('2026-05-08')
  })
  it('finds Buß- und Bettag, the Wednesday before 23 November', () => {
    expect(dates(2023, 'SN')).toContain('2023-11-22')
    expect(dates(2024, 'SN')).toContain('2024-11-20')
    expect(dates(2025, 'SN')).toContain('2025-11-19')
    expect(dates(2027, 'SN')).toContain('2027-11-17')
  })
  it('lists Bavaria and Augsburg', () => {
    expect(names(2026, 'BY')).toEqual([
      'Neujahr',
      'Heilige Drei Könige',
      'Karfreitag',
      'Ostermontag',
      'Tag der Arbeit',
      'Christi Himmelfahrt',
      'Pfingstmontag',
      'Fronleichnam',
      'Tag der Deutschen Einheit',
      'Allerheiligen',
      '1. Weihnachtstag',
      '2. Weihnachtstag'
    ])
    expect(publicHolidays(2026, 'BY-AUGSBURG')).toHaveLength(14)
  })
  it('joins two holidays on one day', () => {
    // 2008: Ascension fell on 1 May.
    expect(publicHolidays(2008, 'HH').find((h) => h.date === '2008-05-01')?.name).toBe('Tag der Arbeit / Christi Himmelfahrt')
  })
})

describe('withHolidays', () => {
  it('adds holidays as holiday days; markers the user set win', () => {
    const own = [{ date: '2026-12-25', kind: 'custom' as const, expectedMinutes: 480 }]
    const out = withHolidays(own, 'HH', '2026-12-01', '2026-12-31')
    expect(out).toEqual([
      { date: '2026-12-25', kind: 'custom', expectedMinutes: 480 },
      { date: '2026-12-26', kind: 'holiday', expectedMinutes: null }
    ])
    expect(withHolidays(own, null, '2026-12-01', '2026-12-31')).toBe(own)
  })
  it('spans years', () => {
    expect([...holidaysBetween('BE', '2026-12-26', '2027-01-01').keys()]).toEqual(['2026-12-26', '2027-01-01'])
  })
})

describe('holidayRegion setting', () => {
  it('accepts null and the state codes only', () => {
    expect(cleanPatch({ holidayRegion: 'BY-AUGSBURG' }).clean).toEqual({ holidayRegion: 'BY-AUGSBURG' })
    expect(cleanPatch({ holidayRegion: null }).clean).toEqual({ holidayRegion: null })
    expect(cleanPatch({ holidayRegion: 'by' }).rejected).toEqual(['holidayRegion'])
    expect(cleanPatch({ holidayRegion: 'XX' }).rejected).toEqual(['holidayRegion'])
  })
})

describe('export settings', () => {
  it('check rounding mode and CSV format', () => {
    expect(cleanPatch({ exportRounding: 'employer', csvFormat: 'semicolon' }).clean).toEqual({ exportRounding: 'employer', csvFormat: 'semicolon' })
    expect(cleanPatch({ exportRounding: 'up', csvFormat: 'tab' }).rejected).toEqual(['exportRounding', 'csvFormat'])
    expect(readSettings({})).toMatchObject({ exportRounding: 'nearest', csvFormat: 'comma', holidayRegion: null })
  })
})

describe('holidayChecker', () => {
  it('answers per date, across years, and never without a region', () => {
    const be = holidayChecker('BE')
    expect(['2026-03-08', '2026-03-09', '2027-03-08', '2025-05-08', '2026-05-08'].map(be)).toEqual([true, false, true, true, false])
    expect(holidayChecker(null)('2026-12-25')).toBe(false)
  })
})
