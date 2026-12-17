/**
 * Dates as the UI shows them. The UI is English, so these never go through the system locale:
 * a German Mac would otherwise print "Donnerstag, 17. September" next to English labels.
 * Day before month throughout ("Thu, 17 Sep"), times in 24 hours.
 */
import { formatClock } from '../../../shared/format'
import { dateKey, weekdayIndex } from '../../../shared/time'

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3))
/** Monday first, like weekdayIndex. */
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const WEEKDAYS_SHORT = WEEKDAYS.map((d) => d.slice(0, 3))

/** 'YYYY-MM-DD' -> [year, 0-based month, day]. */
function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number)
  return [y, m - 1, d]
}

/** A 'YYYY-MM-DD' date, or the local day of an epoch ms. */
const asDate = (d: string | number): string => (typeof d === 'number' ? dateKey(d) : d)

/** "Thu" */
export const weekdayShort = (d: string | number): string => WEEKDAYS_SHORT[weekdayIndex(asDate(d))]

/** "17 Sep" */
export function dayMonth(d: string | number): string {
  const [, m, day] = parts(asDate(d))
  return `${day} ${MONTHS_SHORT[m]}`
}

/** "Thu, 17 Sep" */
export const dayShort = (d: string | number): string => `${weekdayShort(d)}, ${dayMonth(d)}`

/** "Thursday, 17 September" */
export function dayLong(d: string | number): string {
  const date = asDate(d)
  const [, m, day] = parts(date)
  return `${WEEKDAYS[weekdayIndex(date)]}, ${day} ${MONTHS[m]}`
}

/** "17 September 2026" */
export function dateLong(d: string | number): string {
  const [y, m, day] = parts(asDate(d))
  return `${day} ${MONTHS[m]} ${y}`
}

/** "17 Sep 2026, 14:05" */
export function dateTime(ts: number): string {
  const [y, m, day] = parts(dateKey(ts))
  return `${day} ${MONTHS_SHORT[m]} ${y}, ${formatClock(ts)}`
}

/** "April 2026", from a year and a 0-based month. */
export const monthYear = (y: number, m: number): string => `${MONTHS[m]} ${y}`

/** "April 2026", from 'YYYY-MM'. */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return monthYear(y, m - 1)
}

/** "April", from an epoch ms. */
export const monthName = (ts: number): string => MONTHS[new Date(ts).getMonth()]

/** "Apr", from 'YYYY-MM'. */
export const monthShort = (month: string): string => MONTHS_SHORT[Number(month.slice(5, 7)) - 1]

/**
 * A date from the changelog or a release ('YYYY-MM-DD' or a full ISO timestamp) as "17 September 2026";
 * '' when missing or unreadable.
 */
export function releaseDate(iso: string | null | undefined): string {
  if (!iso) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return dateLong(iso)
  const t = new Date(iso).getTime()
  return Number.isNaN(t) ? '' : dateLong(t)
}
