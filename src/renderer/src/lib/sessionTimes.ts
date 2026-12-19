/** Session times as picked in the UI: "HH:MM" fields turned into points in time, and checked. */
import { sessionProblemUpTo } from '../../../shared/data'
import { MAX_SESSION_MS, sessionProblem } from '../../../shared/validate'
import { addDays, dateKey } from '../../../shared/time'
import { formatClock } from '../../../shared/format'

/** Epoch ms of "HH:MM" on a local 'YYYY-MM-DD'; NaN when either is missing or malformed. */
export function tsFor(date: string, hhmm: string): number {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const t = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  if (!d || !t) return NaN
  return new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2])).getTime()
}

/**
 * The time a date and time field pair stands for. A field still showing the session's own time
 * gives that time exactly, seconds included, so saving a note or a project (or an end the session
 * got while its editor was open) does not trim the session to the minute.
 */
export function fieldTs(original: number | null | undefined, date: string, hhmm: string): number {
  return original != null && dateKey(original) === date && formatClock(original) === hhmm ? original : tsFor(date, hhmm)
}

/**
 * When a running session should clock out for a time picked on Today. The time is taken on
 * today's date, unless that lies before the session started: then it means tomorrow (a night
 * shift that started at 22:00 and ends at 06:00). Just after midnight, a time that is too far
 * ahead today means yesterday evening (started 20:00, now 00:30, clocking out at 23:00). The main
 * process schedules any future time. Returns NaN when no reading works, i.e. the session would
 * run longer than a session may.
 */
export function clockOutTs(hhmm: string, startTs: number, now: number): number {
  const today = dateKey(now)
  let at = tsFor(today, hhmm)
  if (at <= startTs) at = tsFor(addDays(today, 1), hhmm)
  else if (at - startTs > MAX_SESSION_MS) {
    const yesterday = tsFor(addDays(today, -1), hhmm)
    if (yesterday > startTs && yesterday <= now) at = yesterday
  }
  return at > startTs && at - startTs <= MAX_SESSION_MS ? at : NaN
}

/**
 * The clock-out button for a time read by clockOutTs: it always names the time the session will
 * end at, also one already past (that ends it right away, but at that time, not now).
 */
export function clockOutLabel(at: number, now: number): string {
  if (Number.isNaN(at)) return 'Clock out'
  const day = dateKey(at) === dateKey(now) ? '' : at > now ? 'tomorrow ' : 'yesterday '
  return `Clock out ${day}at ${formatClock(at)}`
}

/**
 * Why these times cannot be saved, and which side gets the red border; undefined when they are fine.
 * The rules are the shared ones the main process enforces (overlaps are left to it: the editor
 * does not see the other sessions). A stored session that is already longer than 24 hours may keep
 * its length or get shorter, so `originalMs` is the length it had when the editor opened.
 */
export function draftProblem(
  startTs: number,
  endTs: number | null,
  now: number,
  originalMs = 0
): { text: string; field: 'start' | 'end' | 'both' } | undefined {
  const maxMs = Math.max(MAX_SESSION_MS, originalMs)
  const text = sessionProblemUpTo({ startTs, endTs }, [], now, undefined, maxMs)
  if (!text) return undefined
  // A start that is wrong on its own is the start's fault; a session too long is both; the rest is the end.
  if (sessionProblem({ startTs, endTs: null }, [], now)) return { text, field: 'start' }
  if (endTs !== null && endTs - startTs > maxMs) return { text, field: 'both' }
  return { text, field: 'end' }
}
