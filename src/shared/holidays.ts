import type { DayOverride } from './types'

/**
 * German public holidays, computed offline for any year.
 *
 * Regional rules (Bundesländer):
 * - Heilige Drei Könige (6 Jan): BW, BY, ST
 * - Internationaler Frauentag (8 Mar): BE (since 2019), MV (since 2023)
 * - Ostersonntag, Pfingstsonntag: BB, HE (Sundays, but they matter for Sunday/holiday work)
 * - Fronleichnam: BW, BY, HE, NW, RP, SL
 * - Augsburger Friedensfest (8 Aug): only the city of Augsburg (region BY-AUGSBURG)
 * - Mariä Himmelfahrt (15 Aug): SL, and Augsburg (BY-AUGSBURG)
 * - Weltkindertag (20 Sep): TH (since 2019)
 * - Reformationstag (31 Oct): BB, MV, SN, ST, TH; HB, HH, NI, SH since 2018; everywhere in 2017
 * - Allerheiligen (1 Nov): BW, BY, NW, RP, SL
 * - Buß- und Bettag (Wednesday before 23 Nov): SN; everywhere before 1995
 * - Tag der Befreiung (8 May): BE in 2020 and 2025 only
 *
 * Not included, because they only apply in some municipalities: Fronleichnam in parts of SN and
 * TH, and Mariä Himmelfahrt in the mostly Catholic municipalities of Bavaria. Plain BY therefore
 * leaves out 15 Aug; BY-AUGSBURG is Bavaria as the city of Augsburg has it (8 and 15 Aug).
 */
export const HOLIDAY_REGIONS = [
  { value: 'BW', label: 'Baden-Württemberg' },
  { value: 'BY', label: 'Bayern' },
  { value: 'BY-AUGSBURG', label: 'Bayern (Augsburg)' },
  { value: 'BE', label: 'Berlin' },
  { value: 'BB', label: 'Brandenburg' },
  { value: 'HB', label: 'Bremen' },
  { value: 'HH', label: 'Hamburg' },
  { value: 'HE', label: 'Hessen' },
  { value: 'MV', label: 'Mecklenburg-Vorpommern' },
  { value: 'NI', label: 'Niedersachsen' },
  { value: 'NW', label: 'Nordrhein-Westfalen' },
  { value: 'RP', label: 'Rheinland-Pfalz' },
  { value: 'SL', label: 'Saarland' },
  { value: 'SN', label: 'Sachsen' },
  { value: 'ST', label: 'Sachsen-Anhalt' },
  { value: 'SH', label: 'Schleswig-Holstein' },
  { value: 'TH', label: 'Thüringen' }
] as const

export type HolidayRegion = (typeof HOLIDAY_REGIONS)[number]['value']

export const isHolidayRegion = (v: unknown): v is HolidayRegion => HOLIDAY_REGIONS.some((r) => r.value === v)

export interface Holiday {
  /** Local 'YYYY-MM-DD'. */
  date: string
  name: string
}

const pad = (n: number): string => String(n).padStart(2, '0')
const ymd = (y: number, m: number, d: number): string => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/** Easter Sunday (Gregorian), by the anonymous Gregorian algorithm (Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return ymd(year, month, day)
}

const plus = (date: string, n: number): string => {
  const [y, m, d] = date.split('-').map(Number)
  return ymd(y, m, d + n)
}

/** Buß- und Bettag: the last Wednesday before 23 November. */
function repentanceDay(year: number): string {
  const nov22 = new Date(Date.UTC(year, 10, 22)).getUTCDay() // 0 = Sunday
  return ymd(year, 11, 22 - ((nov22 - 3 + 7) % 7))
}

const has = (region: HolidayRegion, list: HolidayRegion[]): boolean => list.includes(region)

/** The public holidays of a year in a region, sorted by date. Two on one day share a row. */
export function publicHolidays(year: number, region: HolidayRegion): Holiday[] {
  const e = easterSunday(year)
  const by = region === 'BY-AUGSBURG' ? 'BY' : region
  const out: Holiday[] = []
  const add = (date: string, name: string, when = true): void => {
    if (when) out.push({ date, name })
  }

  add(ymd(year, 1, 1), 'Neujahr')
  add(ymd(year, 1, 6), 'Heilige Drei Könige', has(by, ['BW', 'BY', 'ST']))
  add(ymd(year, 3, 8), 'Internationaler Frauentag', (region === 'BE' && year >= 2019) || (region === 'MV' && year >= 2023))
  add(plus(e, -2), 'Karfreitag')
  add(e, 'Ostersonntag', has(region, ['BB', 'HE']))
  add(plus(e, 1), 'Ostermontag')
  add(ymd(year, 5, 1), 'Tag der Arbeit')
  add(ymd(year, 5, 8), 'Tag der Befreiung', region === 'BE' && (year === 2020 || year === 2025))
  add(plus(e, 39), 'Christi Himmelfahrt')
  add(plus(e, 49), 'Pfingstsonntag', has(region, ['BB', 'HE']))
  add(plus(e, 50), 'Pfingstmontag')
  add(plus(e, 60), 'Fronleichnam', has(by, ['BW', 'BY', 'HE', 'NW', 'RP', 'SL']))
  add(ymd(year, 8, 8), 'Augsburger Friedensfest', region === 'BY-AUGSBURG')
  add(ymd(year, 8, 15), 'Mariä Himmelfahrt', has(region, ['SL', 'BY-AUGSBURG']))
  add(ymd(year, 9, 20), 'Weltkindertag', region === 'TH' && year >= 2019)
  add(ymd(year, 10, 3), 'Tag der Deutschen Einheit', year >= 1990)
  add(
    ymd(year, 10, 31),
    'Reformationstag',
    year === 2017 || has(region, ['BB', 'MV', 'SN', 'ST', 'TH']) || (year >= 2018 && has(region, ['HB', 'HH', 'NI', 'SH']))
  )
  add(ymd(year, 11, 1), 'Allerheiligen', has(by, ['BW', 'BY', 'NW', 'RP', 'SL']))
  add(repentanceDay(year), 'Buß- und Bettag', region === 'SN' || year < 1995)
  add(ymd(year, 12, 25), '1. Weihnachtstag')
  add(ymd(year, 12, 26), '2. Weihnachtstag')

  const byDate = new Map<string, string[]>()
  for (const h of out) byDate.set(h.date, [...(byDate.get(h.date) ?? []), h.name])
  return [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, names]) => ({ date, name: names.join(' / ') }))
}

/** Holidays between two dates (inclusive), as a date -> name map. */
export function holidaysBetween(region: HolidayRegion | null, from: string, to: string): Map<string, string> {
  const out = new Map<string, string>()
  if (!region || from > to) return out
  const y0 = Math.max(1970, Number(from.slice(0, 4)))
  const y1 = Math.min(9999, Number(to.slice(0, 4)))
  for (let y = y0; y <= y1; y++) for (const h of publicHolidays(y, region)) if (h.date >= from && h.date <= to) out.set(h.date, h.name)
  return out
}

/**
 * The day markers with the region's public holidays added as 'holiday' days, so a holiday counts
 * exactly like a holiday the user marked (credited or not, per creditKinds). A marker the user set
 * on that date always wins: marking a holiday as 'custom' with the scheduled minutes turns it back
 * into a normal workday. Sorted by date.
 */
export function withHolidays(overrides: DayOverride[], region: HolidayRegion | null, from: string, to: string): DayOverride[] {
  if (!region) return overrides
  const taken = new Set(overrides.map((o) => o.date))
  const extra: DayOverride[] = []
  for (const date of holidaysBetween(region, from, to).keys()) if (!taken.has(date)) extra.push({ date, kind: 'holiday', expectedMinutes: null })
  return extra.length ? [...overrides, ...extra].sort((a, b) => (a.date < b.date ? -1 : 1)) : overrides
}

/** A quick check for many dates: whether `date` is a public holiday in `region` (never without one). */
export function holidayChecker(region: HolidayRegion | null): (date: string) => boolean {
  if (!region) return () => false
  const years = new Map<string, Set<string>>()
  return (date) => {
    const y = date.slice(0, 4)
    let set = years.get(y)
    if (!set) years.set(y, (set = new Set(publicHolidays(Number(y), region).map((h) => h.date))))
    return set.has(date)
  }
}
