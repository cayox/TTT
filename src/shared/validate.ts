import type { Session } from './types'
import { intersects } from './intervals'
import { formatClock } from './format'

/** Longest a single session may be. */
export const MAX_SESSION_MS = 24 * 3600000
/** Clock drift allowed for "now" (an end time a few seconds ahead is fine). */
export const SLACK_MS = 60000

/** A session that would break the data rules: overlaps, backwards times, the future. Thrown by the repos. */
export class SessionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionError'
  }
}

const when = (ts: number, now: number): string => {
  const d = new Date(ts)
  const sameDay = new Date(now).toDateString() === d.toDateString()
  return sameDay ? formatClock(ts) : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${formatClock(ts)}`
}

/**
 * Why a session with these times cannot be saved, or null when it can.
 * `others` are the existing sessions (the one being edited already left out). `aheadMs` is how far
 * past now a time may lie: more than the clock drift when tracked times are rounded up.
 */
export function sessionProblem(s: { startTs: number; endTs: number | null }, others: Session[], now: number, aheadMs = SLACK_MS): string | null {
  if (!Number.isFinite(s.startTs)) return 'The start time is missing'
  if (s.endTs !== null && !Number.isFinite(s.endTs)) return 'The end time is missing'
  if (s.startTs > now + aheadMs) return 'The start is in the future'
  if (s.endTs !== null) {
    if (s.endTs <= s.startTs) return 'The end must be after the start'
    if (s.endTs > now + aheadMs) return 'The end is in the future'
    if (s.endTs - s.startTs > MAX_SESSION_MS) return 'A session cannot be longer than 24 hours'
  } else if (others.some((o) => o.endTs === null)) return 'Another session is already running'
  const end = s.endTs ?? now
  const clash = others.filter((o) => intersects(s.startTs, end, o.startTs, o.endTs ?? Math.max(now, o.startTs + 1))).sort((x, y) => x.startTs - y.startTs)[0]
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- [0] is undefined when nothing clashes
  if (clash) return `It overlaps the session ${when(clash.startTs, now)}–${clash.endTs ? formatClock(clash.endTs) : 'now'}`
  return null
}

/** Earliest time an imported session may start: anything before is a broken or made-up value. */
export const EARLIEST_TS = Date.UTC(2000, 0, 1)

const DAY_KINDS = ['holiday', 'vacation', 'sick', 'custom']

/** True for a real calendar date written 'YYYY-MM-DD' (2026-02-30 and 2026-13-45 are not). */
export function isCalendarDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const [y, m, d] = v.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  return y >= 1970 && y <= 2200 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

/** Why a day marker cannot be saved, or null when it can. Expected minutes are null (use the schedule) or 0–24 h. */
export function overrideProblem(o: { date: unknown; kind: unknown; expectedMinutes: unknown }): string | null {
  if (!isCalendarDate(o.date)) return `${String(o.date)} is not a date`
  if (!DAY_KINDS.includes(o.kind as string)) return `Unknown kind of day: ${String(o.kind)}`
  const m = o.expectedMinutes
  if (m !== null && !(typeof m === 'number' && Number.isInteger(m) && m >= 0 && m <= 1440)) return 'Expected minutes must be between 0 and 24 hours'
  return null
}
