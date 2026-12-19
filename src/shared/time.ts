import type { DayOverride, Schedule, Session, Settings } from './types'
import { exclusiveParts, union, type Interval } from './intervals'
import { BREAK_MIN_CHUNK, breakDeduction, checkBreaks } from './breaks'

/** What decides how a day's time counts. */
export type CountSettings = Pick<Settings, 'creditKinds'> & { deductBreaks?: boolean }

export type Range = '7d' | '30d' | '90d' | '1y' | 'all'

export interface DaySegment {
  date: string
  startTs: number
  endTs: number
}

export interface DayStat {
  date: string
  workedMin: number
  expectedMin: number
  deltaMin: number
  credited: boolean
}

export interface RangeStats {
  days: DayStat[]
  totalWorked: number
  totalExpected: number
  /** By the running balance rule (see runningBalance): totalWorked - totalExpected + todayPendingMin. */
  balance: number
  /** Today's target still to go, left out of the balance until it is met or the day is over. */
  todayPendingMin: number
  avgWorkedPerWorkday: number
  overtimeDays: number
  undertimeDays: number
  bestDay: DayStat | null
  longestStreak: number
}

export interface WeekTotal {
  weekStart: string
  workedMin: number
  expectedMin: number
  deltaMin: number
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Local 'YYYY-MM-DD' for an epoch ms. */
export function dateKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function parseDate(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number)
  return [y, m - 1, d]
}

/** Epoch ms of local midnight of the day containing ts (or of a 'YYYY-MM-DD'). */
export function startOfDay(tsOrDate: number | string): number {
  if (typeof tsOrDate === 'string') {
    const [y, m, d] = parseDate(tsOrDate)
    return new Date(y, m, d).getTime()
  }
  const d = new Date(tsOrDate)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** Calendar-day arithmetic (DST safe). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = parseDate(date)
  return dateKey(new Date(y, m, d + n).getTime())
}

/** Monday = 0 … Sunday = 6. */
export function weekdayIndex(date: string): number {
  const [y, m, d] = parseDate(date)
  return (new Date(y, m, d).getDay() + 6) % 7
}

/** Split sessions at local midnights. Open sessions run until `now`. */
export function splitSessionsByDay(sessions: Session[], now: number): DaySegment[] {
  const out: DaySegment[] = []
  for (const s of sessions) {
    const end = s.endTs ?? now
    if (end <= s.startTs) continue
    let cur = s.startTs
    let date = dateKey(cur)
    while (cur < end) {
      const next = startOfDay(addDays(date, 1))
      const segEnd = Math.min(end, next)
      out.push({ date, startTs: cur, endTs: segEnd })
      cur = segEnd
      date = addDays(date, 1)
    }
  }
  return out
}

/** Each day's work as a union of intervals, so time covered by two overlapping sessions counts once. */
export function workByDay(sessions: Session[], now: number): Record<string, Interval[]> {
  const raw: Record<string, Interval[]> = {}
  for (const seg of splitSessionsByDay(sessions, now)) (raw[seg.date] ??= []).push({ a: seg.startTs, b: seg.endTs })
  const out: Record<string, Interval[]> = {}
  for (const k of Object.keys(raw)) out[k] = union(raw[k])
  return out
}

/** A gap this long or longer ends a shift that already ran past midnight. */
export const SHIFT_GAP_MIN = 3 * 60

/** One stretch of work judged as a whole by the break rules, attributed to the day it started. */
export interface Shift {
  /** Local 'YYYY-MM-DD' the shift started on. */
  date: string
  /** Union of its work, not clipped at midnight. */
  work: Interval[]
}

/**
 * Work grouped into shifts for the break rules (ArbZG §3/§4). Everything starting on one calendar
 * day is that day's shift. Work running on past midnight stays in the shift it started in: work
 * after midnight joins when it follows with a gap shorter than a break (BREAK_MIN_CHUNK, so it is
 * continuous), or, once the shift has crossed midnight, while the gaps stay under SHIFT_GAP_MIN.
 * So a night shift 22:00–06:00 is judged as one 8 h shift on the day it began. Work that stays
 * within its day is grouped exactly by calendar day. `spans` are sessions or any start/end pairs.
 */
export function shifts(spans: { startTs: number; endTs: number | null }[], now: number): Shift[] {
  const u = union(spans.map((s) => ({ a: s.startTs, b: s.endTs ?? now })).filter((x) => x.b > x.a))
  const out: Shift[] = []
  for (const x of u) {
    const cur = out[out.length - 1]
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- out is empty on the first pass, so cur is undefined
    if (cur) {
      const end = cur.work[cur.work.length - 1].b
      const gap = (x.a - end) / 60000
      const crossed = end > startOfDay(addDays(cur.date, 1))
      if (dateKey(x.a) === cur.date || gap < BREAK_MIN_CHUNK || (crossed && gap < SHIFT_GAP_MIN)) {
        cur.work.push({ a: x.a, b: x.b })
        continue
      }
    }
    out.push({ date: dateKey(x.a), work: [{ a: x.a, b: x.b }] })
  }
  return out
}

/** Each shift's work by the day it started (see shifts): what the break rules look at. */
export function shiftsByDay(spans: { startTs: number; endTs: number | null }[], now: number): Record<string, Interval[]> {
  const out: Record<string, Interval[]> = {}
  for (const sh of shifts(spans, now)) out[sh.date] = sh.work
  return out
}

/**
 * Missed legal breaks to take off, per local date (exact minutes). Judged per shift (see shifts)
 * and taken off the day the shift started; whatever that day is too short for comes off the next
 * days of the shift. `perDay` is the time worked per day (minutes, exact) it is taken from. For
 * work that stays within its day this is breakDeduction of that day's work.
 */
export function deductionsByDay(spans: { startTs: number; endTs: number | null }[], now: number, perDay: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const sh of shifts(spans, now)) {
    const c = checkBreaks(sh.work)
    let left = breakDeduction(c.workedMin, c.breakMin)
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Record lookup: a day missing from perDay is undefined at runtime
    for (let d = sh.date; left > 0 && perDay[d] !== undefined; d = addDays(d, 1)) {
      const take = Math.min(left, perDay[d] - (out[d] ?? 0))
      if (take > 0) ((out[d] = (out[d] ?? 0) + take), (left -= take))
    }
  }
  return out
}

/** Exact minutes worked per local date, split at midnight, overlaps once. */
export function rawMinutesByDay(sessions: Session[], now: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, work] of Object.entries(workByDay(sessions, now))) out[k] = work.reduce((a, x) => a + (x.b - x.a), 0) / 60000
  return out
}

/**
 * Minutes worked per local date (rounded to whole minutes per day), split at midnight. Overlaps
 * count once; with deductBreaks a missed legal break is taken off, judged per shift (see
 * deductionsByDay), so a night shift past midnight is judged as a whole.
 */
export function workedMinutesByDay(sessions: Session[], now: number, opts?: { deductBreaks?: boolean }): Record<string, number> {
  const raw = rawMinutesByDay(sessions, now)
  const ded = opts?.deductBreaks ? deductionsByDay(sessions, now, raw) : {}
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw)) out[k] = Math.round(v - (ded[k] ?? 0))
  return out
}

/**
 * Minutes the weekly schedule plans for a day, with day overrides applied.
 * - override.expectedMinutes (non-null) replaces the weekly schedule value
 * - override without expectedMinutes: kind credited => schedule value, else 0
 * - `credited` is true when override.kind is in settings.creditKinds; the caller
 *   then counts worked = max(actual, expected).
 */
export function scheduledMinutesForDay(
  date: string,
  schedule: Schedule,
  override: DayOverride | undefined | null,
  settings: Pick<Settings, 'creditKinds'>
): DayTarget {
  const base = schedule[weekdayIndex(date)] ?? 0
  if (!override) return { expectedMin: base, credited: false }
  const credited = settings.creditKinds.includes(override.kind)
  if (override.expectedMinutes != null) return { expectedMin: override.expectedMinutes, credited }
  return { expectedMin: credited ? base : 0, credited }
}

/** What a day expects, and whether it is a credited day off. */
export interface DayTarget {
  expectedMin: number
  credited: boolean
}

/** Target for any local date ('YYYY-MM-DD'). */
export type Targets = (date: string) => DayTarget

const daysInMonth = (date: string): number => {
  const [y, m] = parseDate(date)
  return new Date(y, m + 1, 0).getDate()
}

/** Splits `total` whole minutes over `weights` in proportion, in whole minutes that add up exactly (largest remainder). */
function apportion(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) return weights.map(() => 0)
  const whole = Math.round(total)
  const exact = weights.map((w) => (whole * w) / sum)
  const out = exact.map(Math.floor)
  let left = whole - out.reduce((a, b) => a + b, 0)
  const order = exact.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((x, y) => y.frac - x.frac || x.i - y.i)
  for (const { i } of order) {
    if (left <= 0) break
    if (weights[i] > 0) (out[i]++, left--)
  }
  return out
}

/**
 * Daily targets from the monthly hours. Each month's hours are spread over its days the way the
 * weekly schedule is, in whole minutes that add up to the monthly hours exactly. Days off keep
 * their meaning: credited ones count as their share, others expect nothing, and a custom day
 * expects exactly its own minutes. With no workdays in the schedule, every calendar day carries
 * the same share. `monthlyMin` is the monthly hours, or a function giving them per 'YYYY-MM'
 * when they change over time (see monthlyHoursFor). A plain 0, or null from the function for a
 * month, = the schedule as is (no monthly hours set yet in that month).
 * `overrides` must include the dates asked about.
 */
export function makeTargets(o: {
  schedule: Schedule
  overrides: DayOverride[]
  settings: Pick<Settings, 'creditKinds'>
  monthlyMin: number | ((month: string) => number | null)
}): Targets {
  const monthly = o.monthlyMin
  const forMonth = (month: string): number | null => (typeof monthly === 'number' ? monthly : monthly(month))
  const ov = new Map(o.overrides.map((x) => [x.date, x]))
  const plainWeek = o.schedule.reduce((a, b) => a + b, 0)
  /** Per month: each day's share of the monthly hours, or null when the schedule applies as is. */
  const months = new Map<string, number[] | null>()
  /** Each day's share of the month, from the plain schedule (days off do not move hours around). */
  const shares = (date: string): number[] | null => {
    const key = date.slice(0, 7)
    const cached = months.get(key)
    if (cached !== undefined) return cached
    const total = monthly === 0 ? null : forMonth(key)
    const n = daysInMonth(date)
    const weights = Array.from({ length: n }, (_, i) => (plainWeek > 0 ? (o.schedule[weekdayIndex(`${key}-${pad(i + 1)}`)] ?? 0) : 1))
    const out = total === null ? null : apportion(total, weights)
    months.set(key, out)
    return out
  }
  return (date) => {
    const x = ov.get(date)
    const t = scheduledMinutesForDay(date, o.schedule, x, o.settings)
    const month = shares(date)
    // A custom day expects exactly what was entered for it.
    if (month === null || x?.expectedMinutes != null) return t
    return { expectedMin: !x || t.credited ? (month[Number(date.slice(8)) - 1] ?? 0) : 0, credited: t.credited }
  }
}

/** A day that expects nothing and is no day off. */
export const NO_TARGET: DayTarget = { expectedMin: 0, credited: false }

/**
 * Targets that start with the first session, the rule of the running balance: a day before it
 * expects nothing, since TTT was not tracking yet (the starting balance carries what came before).
 * So Stats, History, the timesheet and the monthly hours count the first month from that day on,
 * and its earlier days never read as missed. Without any session yet, today is the first day.
 */
export function fromFirstSession(targets: Targets, firstStartTs: number | null, now: number): Targets {
  const first = dateKey(firstStartTs ?? now)
  return (date) => (date < first ? NO_TARGET : targets(date))
}

export function dayBalance(date: string, actualWorkedMin: number, target: DayTarget): DayStat {
  const { expectedMin, credited } = target
  const workedMin = credited ? Math.max(actualWorkedMin, expectedMin) : actualWorkedMin
  return { date, workedMin, expectedMin, deltaMin: workedMin - expectedMin, credited }
}

/**
 * The running balance rule: past days count with their full balance, today only once its target
 * is met. Before that, today adds nothing, so a day in progress never reads as a deficit (the same
 * rule as flexNow for the monthly flextime). Days after today count nothing.
 */
export function runningBalance(days: Pick<DayStat, 'date' | 'deltaMin'>[], today: string): number {
  let sum = 0
  for (const d of days) {
    if (d.date < today) sum += d.deltaMin
    else if (d.date === today) sum += Math.max(0, d.deltaMin)
  }
  return sum
}

/** What today still needs to reach its target, which runningBalance leaves out (0 once it is met). */
export function pendingToday(days: Pick<DayStat, 'date' | 'deltaMin'>[], today: string): number {
  const d = days.find((x) => x.date === today)
  return d ? Math.max(0, -d.deltaMin) : 0
}

/**
 * The running balance as it moves with a running session: a balance fetched together with today's
 * day balance at that time, brought up to today's day balance now. Same rule as runningBalance.
 */
export function liveBalance(fetchedBalance: number, fetchedTodayDelta: number, liveTodayDelta: number): number {
  return fetchedBalance - Math.max(0, fetchedTodayDelta) + Math.max(0, liveTodayDelta)
}

function rangeDays(range: Range): number | null {
  return { '7d': 7, '30d': 30, '90d': 90, '1y': 365, all: null }[range]
}

/**
 * Stats for a range ending on the day of `now`. The balance follows the running balance rule
 * (runningBalance) for that day; `days` keep its full stats. dayInProgress false treats that day
 * as finished, e.g. the last day of a past month: then its full balance counts. A range never
 * starts before the day of the first session (when known), so 30 days a week after the first
 * session are that week, not three weeks of missed workdays before it.
 */
export function rangeStats(
  range: Range,
  sessions: Session[],
  targets: Targets,
  settings: CountSettings,
  now: number,
  firstStartTs: number | null,
  dayInProgress = true
): RangeStats {
  const today = dateKey(now)
  const n = rangeDays(range)
  let from: string
  if (n !== null) from = addDays(today, -(n - 1))
  else if (firstStartTs == null)
    from = addDays(today, 1) // empty
  else from = dateKey(firstStartTs)
  if (firstStartTs != null && dateKey(firstStartTs) > from) from = dateKey(firstStartTs)

  const worked = workedMinutesByDay(sessions, now, settings)
  const days: DayStat[] = []
  for (let d = from; d <= today; d = addDays(d, 1)) days.push(dayBalance(d, worked[d] ?? 0, targets(d)))

  let totalWorked = 0
  let totalExpected = 0
  let overtimeDays = 0
  let undertimeDays = 0
  let bestDay: DayStat | null = null
  let streak = 0
  let longestStreak = 0
  let workdayCount = 0
  let workdayWorked = 0
  for (const s of days) {
    totalWorked += s.workedMin
    totalExpected += s.expectedMin
    if (s.deltaMin > 0) overtimeDays++
    if (s.deltaMin < 0) undertimeDays++
    if (s.workedMin > 0 && (!bestDay || s.workedMin > bestDay.workedMin)) bestDay = s
    if (s.workedMin > 0) longestStreak = Math.max(longestStreak, ++streak)
    else streak = 0
    if (!s.credited && (s.expectedMin > 0 || s.workedMin > 0)) {
      workdayCount++
      workdayWorked += s.workedMin
    }
  }
  const inProgress = dayInProgress ? today : addDays(today, 1)
  return {
    days,
    totalWorked,
    totalExpected,
    balance: runningBalance(days, inProgress),
    todayPendingMin: pendingToday(days, inProgress),
    avgWorkedPerWorkday: workdayCount ? workdayWorked / workdayCount : 0,
    overtimeDays,
    undertimeDays,
    bestDay,
    longestStreak
  }
}

/**
 * Running overtime balance (minutes) since the first session, through the day of `now`, by the
 * running balance rule (runningBalance). dayInProgress false counts that day in full (a past month's end).
 */
export function totalBalance(
  sessions: Session[],
  targets: Targets,
  settings: CountSettings,
  now: number,
  firstStartTs: number | null,
  dayInProgress = true
): number {
  return rangeStats('all', sessions, targets, settings, now, firstStartTs, dayInProgress).balance
}

/** Group day stats into weeks. weekStart: 0 = Monday, 6 = Sunday. */
export function weeklyTotals(days: DayStat[], weekStart: 0 | 6 = 0): WeekTotal[] {
  const map = new Map<string, WeekTotal>()
  for (const s of days) {
    const idx = (weekdayIndex(s.date) - weekStart + 7) % 7
    const key = addDays(s.date, -idx)
    const w = map.get(key) ?? { weekStart: key, workedMin: 0, expectedMin: 0, deltaMin: 0 }
    w.workedMin += s.workedMin
    w.expectedMin += s.expectedMin
    w.deltaMin += s.deltaMin
    map.set(key, w)
  }
  return [...map.values()].sort((a, b) => (a.weekStart < b.weekStart ? -1 : 1))
}

export interface ProjectTotal {
  projectId: number | null
  minutes: number
}

/**
 * Minutes per project inside [fromTs, toTs), clipping sessions at the edges. Time covered by two
 * overlapping sessions counts once, for the one that started first, so the totals add up to the
 * time worked. Sorted by minutes, descending.
 */
export function projectTotals(sessions: Session[], fromTs: number, toTs: number, now: number): ProjectTotal[] {
  const acc = new Map<number | null, number>()
  const parts = [...sessions]
    .sort((x, y) => x.startTs - y.startTs)
    .map((s) => ({ a: Math.max(s.startTs, fromTs), b: Math.min(s.endTs ?? now, toTs), projectId: s.projectId }))
    .filter((x) => x.b > x.a)
  for (const { item, ms } of exclusiveParts(parts)) if (ms > 0) acc.set(item.projectId, (acc.get(item.projectId) ?? 0) + ms / 60000)
  return [...acc.entries()].map(([projectId, minutes]) => ({ projectId, minutes })).sort((x, y) => y.minutes - x.minutes)
}
