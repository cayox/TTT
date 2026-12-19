import { addDays, dateKey, dayBalance, projectTotals, startOfDay, workedMinutesByDay, type CountSettings, type Targets } from './time'
import type { Session } from './types'

/**
 * Monthly hours from a work contract with flextime (Gleitzeit): the month's total is what counts,
 * spread over the days however you like. "Pace" is the share of the monthly hours due so far,
 * distributed like the weekly schedule (see makeTargets), so being ahead or behind it is this
 * month's flextime.
 */
export interface MonthHours {
  /** 'YYYY-MM' */
  month: string
  /** Hours due this month, in minutes: the project hours, less days off that are not credited. */
  contractMin: number
  /** Counted so far (credited days count as their expected time). */
  countedMin: number
  remainingMin: number
  /** Scheduled workdays from today to month end, today included. */
  workdaysLeft: number
  /** What each remaining workday needs to average to finish the month. */
  perWorkdayMin: number
  /** Counted minus pace, for the days before today. */
  flexBeforeTodayMin: number
  /** Counted today, and today's share of the monthly hours. Flextime now = before + max(0, today - share). */
  todayCountedMin: number
  todayShareMin: number
  /** Per project with monthly hours. Counted is actual time on the project. */
  projects: { projectId: number; contractMin: number; countedMin: number }[]
  /** Scheduled workdays before today this month. */
  workdaysPassed: number
  /**
   * At the pace of this month's workdays so far: the day the monthly hours will be done, or null
   * when they are done already, there is no pace yet, or the pace does not get there this month.
   */
  projectedFinish: string | null
  /** At that pace, how much would be missing at month end (0 when it gets there). */
  projectedShortMin: number
}

/** Walks the remaining workdays at the average pace so far. */
function projection(days: { date: string; countedMin: number; expectedMin: number }[], today: string, contractMin: number, countedMin: number) {
  const past = days.filter((x) => x.date < today && x.expectedMin > 0)
  const pace = past.length ? past.reduce((a, x) => a + x.countedMin, 0) / past.length : 0
  let left = contractMin - countedMin
  if (left <= 0 || pace <= 0) return { workdaysPassed: past.length, projectedFinish: null, projectedShortMin: 0 }
  for (const x of days) {
    if (x.date < today || x.expectedMin <= 0) continue
    left -= x.date === today ? Math.max(0, pace - x.countedMin) : pace
    if (left <= 0) return { workdaysPassed: past.length, projectedFinish: x.date, projectedShortMin: 0 }
  }
  return { workdaysPassed: past.length, projectedFinish: null, projectedShortMin: left }
}

export interface MonthTotal {
  month: string
  countedMin: number
  /** The month's target from the monthly hours (the whole month, also while it is running). */
  targetMin: number
}

const pad = (n: number): string => String(n).padStart(2, '0')
const monthStart = (y: number, m: number): string => dateKey(new Date(y, m, 1).getTime())

interface Input {
  sessions: Session[]
  targets: Targets
  settings: CountSettings
  now: number
}

/** Counted and target minutes per day for one month, only counting days up to today. */
function monthDays(o: Input, y: number, m: number, worked: Record<string, number>) {
  const today = dateKey(o.now)
  const first = monthStart(y, m)
  const next = monthStart(y, m + 1)
  const days: { date: string; countedMin: number; expectedMin: number }[] = []
  for (let d = first; d < next; d = addDays(d, 1)) {
    const t = o.targets(d)
    days.push({ date: d, countedMin: d <= today ? dayBalance(d, worked[d] ?? 0, t).workedMin : 0, expectedMin: t.expectedMin })
  }
  return days
}

/** Progress through the monthly hours for the month containing `now`. projectMin is project id -> monthly minutes. */
export function monthHours(o: Input & { projectMin: Record<string, number> }): MonthHours {
  const d = new Date(o.now)
  const y = d.getFullYear()
  const m = d.getMonth()
  const today = dateKey(o.now)
  const days = monthDays(o, y, m, workedMinutesByDay(o.sessions, o.now, o.settings))

  const contractMin = days.reduce((a, x) => a + x.expectedMin, 0)
  const countedMin = days.reduce((a, x) => a + x.countedMin, 0)

  let workdaysLeft = 0
  let flexBeforeTodayMin = 0
  let todayCountedMin = 0
  let todayShareMin = 0
  for (const x of days) {
    if (x.date < today) flexBeforeTodayMin += x.countedMin - x.expectedMin
    else if (x.date === today) ((todayCountedMin = x.countedMin), (todayShareMin = x.expectedMin))
    if (x.date >= today && x.expectedMin > 0) workdaysLeft++
  }
  const remainingMin = Math.max(0, contractMin - countedMin)

  const from = startOfDay(monthStart(y, m))
  const worked = new Map(projectTotals(o.sessions, from, o.now, o.now).map((t) => [t.projectId, t.minutes]))
  return {
    month: `${y}-${pad(m + 1)}`,
    contractMin,
    countedMin,
    remainingMin,
    workdaysLeft,
    perWorkdayMin: workdaysLeft ? remainingMin / workdaysLeft : remainingMin,
    flexBeforeTodayMin,
    todayCountedMin,
    todayShareMin,
    projects: Object.entries(o.projectMin)
      .filter(([, v]) => v > 0)
      .map(([id, v]) => ({ projectId: Number(id), contractMin: v, countedMin: worked.get(Number(id)) ?? 0 })),
    ...projection(days, today, contractMin, countedMin)
  }
}

/** Flextime right now: today only adds once its share is covered, so a day in progress never reads as behind. */
export function flexNow(h: Pick<MonthHours, 'flexBeforeTodayMin' | 'todayShareMin'>, todayCountedMin: number): number {
  return h.flexBeforeTodayMin + Math.max(0, todayCountedMin - h.todayShareMin)
}

/** A project's monthly hours from a month on: from null = since the start, else 'YYYY-MM'. */
export interface HoursChange {
  from: string | null
  min: number
}

/** Project id -> its hour changes, oldest first. A project without changes has no hours set yet. */
export type ProjectHours = Record<string, HoursChange[]>

/** 'YYYY-MM' of an epoch ms. */
export const monthOf = (ts: number): string => dateKey(ts).slice(0, 7)

/** 'YYYY-MM' n months after `month`. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + n, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

/** Sorted oldest first (from the start first), one change per month (the later one wins). */
export function normalizeChanges(list: HoursChange[]): HoursChange[] {
  const by = new Map<string | null, number>()
  for (const c of list) by.set(c.from, c.min)
  return [...by.entries()]
    .map(([from, min]) => ({ from, min }))
    .sort((a, b) => (a.from === b.from ? 0 : a.from === null ? -1 : b.from === null ? 1 : a.from < b.from ? -1 : 1))
}

/** Monthly hours in effect in `month`; 0 before the first change. */
export function hoursInMonth(changes: HoursChange[] | undefined, month: string): number {
  let v = 0
  for (const c of changes ?? []) if (c.from === null || c.from <= month) v = c.min
  return v
}

/** The month's target: the monthly hours of the given projects (archived ones included: their hours end with a change to 0). */
export function monthlyMinutes(hours: ProjectHours, month: string, projectIds: number[]): number {
  return projectIds.reduce((a, id) => a + hoursInMonth(hours[String(id)], month), 0)
}

/**
 * The monthly hours of the given projects per 'YYYY-MM', for makeTargets: null for a month before
 * any of them has hours (none set yet, or all their changes start later), so the weekly schedule
 * stays the target until monthly hours begin.
 */
export function monthlyHoursFor(hours: ProjectHours, projectIds: number[]): (month: string) => number | null {
  return (month) => {
    const set = projectIds.some((id) => (hours[String(id)] ?? []).some((c) => c.from === null || c.from <= month))
    return set ? monthlyMinutes(hours, month, projectIds) : null
  }
}

/** Whether any of the projects has monthly hours set; until one does, the weekly schedule is the target. */
export function anyHoursSet(hours: ProjectHours, projectIds: number[]): boolean {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Record lookup: undefined for a project with no hours
  return projectIds.some((id) => (hours[String(id)]?.length ?? 0) > 0)
}

/** Active projects whose monthly hours are not set yet (0 h counts as set). Monthly hours are required. */
export function projectsWithoutHours(hours: ProjectHours, activeProjectIds: number[]): number[] {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Record lookup: undefined for a project with no hours
  return activeProjectIds.filter((id) => !(hours[String(id)]?.length ?? 0))
}

/** Project id -> its monthly minutes in `month`, for the given projects that have hours set. */
export function projectHoursIn(hours: ProjectHours, projectIds: number[], month: string): Record<string, number> {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Record lookup: undefined for a project with no hours
  return Object.fromEntries(projectIds.filter((id) => hours[String(id)]?.length).map((id) => [String(id), hoursInMonth(hours[String(id)], month)]))
}

/**
 * Sets the hours in effect in `month`, correcting that value where it applies (earlier and later
 * changes stay). Without any change yet, the hours apply from `startFrom` (null = since the start).
 */
export function setHoursAt(changes: HoursChange[] | undefined, month: string, min: number, startFrom: string | null = null): HoursChange[] {
  const list = changes ?? []
  let idx = -1
  list.forEach((c, i) => {
    if (c.from === null || c.from <= month) idx = i
  })
  if (idx === -1) return normalizeChanges([...list, { from: list.length ? month : startFrom, min }])
  return list.map((c, i) => (i === idx ? { ...c, min } : c))
}

/**
 * Moves the change at `index` to start in `month`, keeping the list sorted. Null when another
 * change already starts that month: the two would merge and one of them would be lost.
 */
export function moveChange(changes: HoursChange[], index: number, month: string): HoursChange[] | null {
  if (changes.some((c, i) => i !== index && c.from === month)) return null
  return normalizeChanges(changes.map((c, i) => (i === index ? { ...c, from: month } : c)))
}

/** The hours end: 0 from `from` on, dropping any later changes. */
export function endHours(changes: HoursChange[] | undefined, from: string): HoursChange[] {
  return normalizeChanges([...(changes ?? []).filter((c) => c.from === null || c.from < from), { from, min: 0 }])
}

/**
 * Undoes endHours when a project is restored: the hours it had before the final change to 0 apply
 * again from `month`. When that change has not started yet (restored before it took effect) it is
 * simply dropped; otherwise the months it was archived keep 0 and the hours carry on from `month`.
 */
export function resumeHours(changes: HoursChange[] | undefined, month: string): HoursChange[] {
  const list = changes ?? []
  const last = list[list.length - 1]
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- last is undefined for an empty list
  if (!last || list.length < 2 || last.min !== 0 || last.from === null) return list
  if (last.from >= month) return list.slice(0, -1)
  return normalizeChanges([...list, { from: month, min: list[list.length - 2].min }])
}

/**
 * Monthly hours used to be one total, a map per project, or off; now every project has a history.
 * Given the stored settings, returns the project hours to save, or null when there is nothing to
 * upgrade. Only active projects get hours (archived ones did not count before either):
 * - per project: each project with hours keeps them, since the start
 * - one total: it moves to the default project, the other projects have to be set
 * - off: none set, so every project asks for its hours
 */
export function migrateMonthlyHours(stored: Record<string, unknown>, defaultProjectId: number | null, activeProjectIds: number[]): ProjectHours | null {
  if ('projectHours' in stored) return null
  if (!['monthlyHoursMin', 'monthlyHoursByProject', 'projectMonthlyMin'].some((k) => k in stored)) return null
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, 744 * 60) : 0)
  const out: ProjectHours = {}
  if (stored.monthlyHoursByProject === true) {
    const map = stored.projectMonthlyMin && typeof stored.projectMonthlyMin === 'object' ? (stored.projectMonthlyMin as Record<string, unknown>) : {}
    for (const id of activeProjectIds) if (num(map[String(id)]) > 0) out[String(id)] = [{ from: null, min: num(map[String(id)]) }]
  } else if (num(stored.monthlyHoursMin) > 0 && defaultProjectId !== null) {
    out[String(defaultProjectId)] = [{ from: null, min: num(stored.monthlyHoursMin) }]
  }
  return out
}

/** Counted and target totals for the last `count` months, oldest first, current month last. */
export function monthTotals(o: Input & { count: number }): MonthTotal[] {
  const d = new Date(o.now)
  const worked = workedMinutesByDay(o.sessions, o.now, o.settings)
  const out: MonthTotal[] = []
  for (let i = o.count - 1; i >= 0; i--) {
    const at = new Date(d.getFullYear(), d.getMonth() - i, 1)
    const days = monthDays(o, at.getFullYear(), at.getMonth(), worked)
    out.push({
      month: `${at.getFullYear()}-${pad(at.getMonth() + 1)}`,
      countedMin: days.reduce((a, x) => a + x.countedMin, 0),
      targetMin: days.reduce((a, x) => a + x.expectedMin, 0)
    })
  }
  return out
}
