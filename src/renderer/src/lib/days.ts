import { addDays, weekdayIndex } from '../../../shared/time'
import type { Schedule } from '../../../shared/types'

/** Longest stretch "Add time off" accepts, so a typo in the year cannot write thousands of days. */
export const MAX_RANGE_DAYS = 366

/** How many calendar days from..to spans, both included; 0 for a malformed date or a range backwards. */
export function daysSpanned(from: string, to: string): number {
  const ok = /^\d{4}-\d{2}-\d{2}$/
  if (!ok.test(from) || !ok.test(to) || to < from) return 0
  // 'YYYY-MM-DD' parses as UTC midnight, so the difference is whole days.
  return Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1
}

/**
 * Every date from `from` through `to` (both included) the weekly schedule expects work on, so a
 * stretch of time off skips weekends. [] for a malformed date, a range backwards or one longer
 * than MAX_RANGE_DAYS.
 */
export function workdaysInRange(from: string, to: string, schedule: Schedule): string[] {
  const n = daysSpanned(from, to)
  if (n === 0 || n > MAX_RANGE_DAYS) return []
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) if ((schedule[weekdayIndex(d)] ?? 0) > 0) out.push(d)
  return out
}

/** Why a stretch of time off cannot be marked, or null when it can. */
export function timeOffProblem(from: string, to: string, schedule: Schedule): string | null {
  if (!from || !to) return 'Pick the first and the last day'
  if (to < from) return 'The last day is before the first'
  if (daysSpanned(from, to) > MAX_RANGE_DAYS) return `Pick at most ${MAX_RANGE_DAYS} days`
  if (workdaysInRange(from, to, schedule).length === 0) return 'There are no workdays in this range'
  return null
}
