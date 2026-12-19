import { union, type Interval } from './intervals'

/**
 * Break rules of the German Working Hours Act (ArbZG):
 * - §4: more than 6 h of work needs 30 min of breaks, more than 9 h needs 45 min;
 *   only breaks of at least 15 min count, and no one works more than 6 h in a row without one.
 * - §3: no more than 10 h of work a day.
 * - §5: 11 h of rest between working days (restViolations); §9: Sunday and holiday work (sundayWorkDays).
 */
export const BREAK_MIN_CHUNK = 15
export const MAX_STRETCH_MIN = 6 * 60
export const MAX_DAY_MIN = 10 * 60

/** Break required for this much work, in minutes. */
export function requiredBreak(workedMin: number): number {
  return workedMin > 9 * 60 ? 45 : workedMin > 6 * 60 ? 30 : 0
}

export interface BreakCheck {
  /** Union of the day's work, in minutes. */
  workedMin: number
  /** Gaps of at least 15 min between work, in minutes. */
  breakMin: number
  requiredMin: number
  /** Break still owed for the work done. */
  missingMin: number
  /** Longest run of work without a 15 min break. */
  longestStretchMin: number
  /** Something on this day breaks a rule. */
  violation: boolean
  overMax: boolean
  stretchTooLong: boolean
}

/** Checks one day's work (intervals in epoch ms, already clipped to the day). */
export function checkBreaks(work: Interval[]): BreakCheck {
  const u = union(work)
  const workedMin = u.reduce((a, x) => a + (x.b - x.a), 0) / 60000
  let breakMin = 0
  let stretch = 0
  let longest = 0
  for (let i = 0; i < u.length; i++) {
    if (i > 0) {
      const gap = (u[i].a - u[i - 1].b) / 60000
      if (gap >= BREAK_MIN_CHUNK) ((breakMin += gap), (stretch = 0))
    }
    stretch += (u[i].b - u[i].a) / 60000
    longest = Math.max(longest, stretch)
  }
  const requiredMin = requiredBreak(workedMin)
  const missingMin = Math.max(0, requiredMin - breakMin)
  const overMax = workedMin > MAX_DAY_MIN
  const stretchTooLong = longest > MAX_STRETCH_MIN
  return {
    workedMin,
    breakMin,
    requiredMin,
    missingMin,
    longestStretchMin: longest,
    violation: missingMin > 0.5 || overMax || stretchTooLong,
    overMax,
    stretchTooLong
  }
}

/**
 * Minutes to take off a day so the remaining work and its breaks satisfy §4, the way payroll systems
 * deduct a missed break. Never takes the day below the threshold that made the break necessary
 * (6 h 10 min with no break becomes 6 h, not 5 h 40 min).
 */
export function breakDeduction(workedMin: number, breakMin: number): number {
  const need30 = Math.max(0, 30 - breakMin)
  const need45 = Math.max(0, 45 - breakMin)
  if (workedMin > 9 * 60) return Math.min(need45, Math.max(need30, workedMin - 9 * 60))
  if (workedMin > 6 * 60) return Math.min(need30, workedMin - 6 * 60)
  return 0
}

export interface FinishInput {
  now: number
  /** Today's work as tracked (union of the sessions), in minutes. */
  rawMin: number
  /** Breaks of at least 15 min taken today, in minutes. */
  breakMin: number
  /** Today's counted time: tracked time less a deducted break, before crediting a day off. */
  countedMin: number
  expectedMin: number
  credited: boolean
  /** The break rules (ArbZG) or break deduction are on: either way the day's break has to fit in. */
  breaks: boolean
}

/**
 * When today's target is reached ("Finish around"). Worked out on the time as tracked, since taking
 * the break the full day needs is what keeps a deduction away: the target less the tracked time,
 * plus the break the full day still needs. 5:00 worked of 8:00 with no break means 3:00 more and a
 * 30 min break, not 3:00 and then a deduction of 30 min. When the tracked time covers the target
 * already and only a deduction keeps the counted time short, working on until it is there
 * finishes the day. Null when the target is met, there is none, or the day off is credited.
 */
export function finishPlan(o: FinishInput): { at: number; breakMin: number } | null {
  if (o.credited || o.expectedMin <= 0 || o.countedMin >= o.expectedMin) return null
  const more = o.expectedMin - o.rawMin
  if (more <= 0) return { at: o.now + (o.expectedMin - o.countedMin) * 60000, breakMin: 0 }
  const breakMin = o.breaks ? Math.max(0, requiredBreak(o.expectedMin) - o.breakMin) : 0
  return { at: o.now + (more + breakMin) * 60000, breakMin }
}

/** §5: at least 11 h of rest between one working day's end and the next day's start. */
export const MIN_REST_MIN = 11 * 60

/** Anything with a start and an end; a null end is still running and lasts until `now`. */
export interface WorkSpan {
  startTs: number
  endTs: number | null
}

export interface RestViolation {
  /** The later day (local 'YYYY-MM-DD'), whose start came too soon. */
  date: string
  /** Rest between the two days, in minutes. */
  restMin: number
  /** Previous day's last end and this day's first start, epoch ms. */
  from: number
  to: number
}

const pad2 = (n: number): string => String(n).padStart(2, '0')
// Local copy of time.ts's dateKey: time.ts imports this module, so importing it back would be a cycle.
const dayKey = (ts: number): string => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/**
 * §5 rest periods shorter than minRestMinutes between consecutive working days. A day's work is
 * everything that started on it, so a shift past midnight still ends that day (gaps inside one
 * day are breaks, not rest). Days without work in between simply make the gap longer.
 */
export function restViolations(sessions: WorkSpan[], minRestMinutes = MIN_REST_MIN, now = Date.now()): RestViolation[] {
  const days = new Map<string, { first: number; last: number }>()
  for (const s of sessions) {
    const end = s.endTs ?? now
    if (end <= s.startTs) continue
    const k = dayKey(s.startTs)
    const d = days.get(k)
    if (!d) days.set(k, { first: s.startTs, last: end })
    else ((d.first = Math.min(d.first, s.startTs)), (d.last = Math.max(d.last, end)))
  }
  const sorted = [...days.entries()].sort((a, b) => a[1].first - b[1].first)
  const out: RestViolation[] = []
  for (let i = 1; i < sorted.length; i++) {
    const from = sorted[i - 1][1].last
    const to = sorted[i][1].first
    const restMin = Math.max(0, (to - from) / 60000)
    if (restMin < minRestMinutes) out.push({ date: sorted[i][0], restMin, from, to })
  }
  return out
}

/** Sunday for a local 'YYYY-MM-DD'. */
export function isSunday(date: string): boolean {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).getDay() === 0
}

export interface SundayWork {
  date: string
  /** 'holiday' wins when a public holiday falls on a Sunday. */
  kind: 'sunday' | 'holiday'
  /** Minutes worked on that day. */
  workedMin: number
}

/**
 * §9/§10: days with work on a Sunday or a public holiday (pass isHoliday for holidays). Work is
 * split at local midnight, so an evening shift running into Sunday counts for Sunday too.
 */
export function sundayWorkDays(sessions: WorkSpan[], isHoliday?: (date: string) => boolean, now = Date.now()): SundayWork[] {
  const raw = new Map<string, Interval[]>()
  for (const s of sessions) {
    const end = s.endTs ?? now
    let a = s.startTs
    while (a < end) {
      const d = new Date(a)
      const b = Math.min(end, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime())
      const k = dayKey(a)
      if (isSunday(k) || isHoliday?.(k)) {
        const list = raw.get(k) ?? []
        list.push({ a, b })
        raw.set(k, list)
      }
      a = b
    }
  }
  return [...raw.entries()]
    .map(([date, list]): SundayWork => ({
      date,
      kind: isHoliday?.(date) ? 'holiday' : 'sunday',
      workedMin: union(list).reduce((n, x) => n + (x.b - x.a), 0) / 60000
    }))
    .sort((x, y) => (x.date < y.date ? -1 : 1))
}
