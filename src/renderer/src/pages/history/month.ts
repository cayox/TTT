/** The month as History lays it out: days newest first, grouped into weeks, and the heatmap's grid. */
import { addDays, dayBalance, runningBalance, weekdayIndex, type DayStat, type DayTarget } from '../../../../shared/time'

export interface WeekGroup {
  /** First day of the week ('YYYY-MM-DD'), which may lie in the previous month. */
  weekStart: string
  /** Newest first. */
  days: DayStat[]
  worked: number
  expected: number
  /** Worked minus expected, today only once its target is met (the running balance rule). */
  delta: number
}

const NO_TARGET: DayTarget = { expectedMin: 0, credited: false }

/** Each day of the month up to today, newest first, with its worked time against its target. */
export function monthDays(first: string, last: string, today: string, worked: Record<string, number>, targets: Record<string, DayTarget>): DayStat[] {
  const days: DayStat[] = []
  for (let d = first; d <= last && d <= today; d = addDays(d, 1)) days.push(dayBalance(d, worked[d] ?? 0, targets[d] ?? NO_TARGET))
  return days.reverse()
}

/** The first day of the week containing date, for a week starting on Monday (0) or Sunday (6). */
export const weekOf = (date: string, weekStart: 0 | 6): string => addDays(date, -((weekdayIndex(date) - weekStart + 7) % 7))

/** Days (in the order given) grouped by week, weeks in order of first appearance, with their totals. */
export function groupWeeks(days: DayStat[], weekStart: 0 | 6, today: string): WeekGroup[] {
  const map = new Map<string, DayStat[]>()
  for (const d of days) {
    const key = weekOf(d.date, weekStart)
    map.set(key, [...(map.get(key) ?? []), d])
  }
  return [...map.entries()].map(([start, ds]) => ({
    weekStart: start,
    days: ds,
    worked: ds.reduce((a, b) => a + b.workedMin, 0),
    expected: ds.reduce((a, b) => a + b.expectedMin, 0),
    delta: runningBalance(ds, today)
  }))
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** The heatmap's rows: seven cells each, null before the 1st and after the last day. m is 0-based. */
export function calendarRows(y: number, m: number, weekStart: 0 | 6): (string | null)[][] {
  const first = `${y}-${pad(m + 1)}-01`
  const lead = (weekdayIndex(first) - weekStart + 7) % 7
  const count = new Date(y, m + 1, 0).getDate()
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: count }, (_, i) => `${y}-${pad(m + 1)}-${pad(i + 1)}`)]
  while (cells.length % 7) cells.push(null)
  const rows: (string | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7))
  return rows
}

/**
 * Where an arrow key moves within the heatmap: a day left or right, a week up or down, Home and
 * End to the ends of the week. Stays within first..last (the days that can be picked); null when
 * the key does not move or would leave them.
 */
export function moveDay(date: string, key: string, first: string, last: string, weekStart: 0 | 6): string | null {
  let to: string
  if (key === 'ArrowLeft') to = addDays(date, -1)
  else if (key === 'ArrowRight') to = addDays(date, 1)
  else if (key === 'ArrowUp') to = addDays(date, -7)
  else if (key === 'ArrowDown') to = addDays(date, 7)
  else if (key === 'Home') to = weekOf(date, weekStart)
  else if (key === 'End') to = addDays(weekOf(date, weekStart), 6)
  else return null
  if (to < first) to = key === 'Home' ? first : ''
  if (to > last) to = key === 'End' ? last : ''
  return to && to !== date ? to : null
}
