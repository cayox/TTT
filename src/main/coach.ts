import { checkBreaks, requiredBreak, BREAK_MIN_CHUNK, MAX_DAY_MIN, MAX_STRETCH_MIN, MIN_REST_MIN, type WorkSpan } from '@shared/breaks'
import { union, type Interval } from '@shared/intervals'
import { formatClock, formatDurationLong } from '@shared/format'

/** Break reminders also go out this long before the 6 h and 9 h thresholds and the 10 h limit, so there is time to act. */
export const PRE_WARN_MIN = 15

export type ReminderKind = 'target' | 'breaks'

export interface Reminder {
  /** Sent at most once a day per key. */
  key: string
  kind: ReminderKind
  title: string
  body: string
}

/** Minutes of work since the last break of 15 min or more (0 when not working). */
export function currentStretch(work: Interval[], now: number): number {
  const u = union(work)
  if (!u.length || u[u.length - 1].b < now - 60000) return 0
  let start = u[u.length - 1].a
  for (let i = u.length - 2; i >= 0; i--) {
    if ((start - u[i].b) / 60000 >= BREAK_MIN_CHUNK) break
    start = u[i].a
  }
  return (now - start) / 60000
}

/**
 * Reminders that apply right now, given today's work (running session up to now included).
 * The caller sends each key once a day.
 */
export function dueReminders(o: {
  now: number
  work: Interval[]
  running: boolean
  expectedMin: number
  credited: boolean
  breakRules: boolean
  countedMin?: number
}): Reminder[] {
  if (!o.running) return []
  const out: Reminder[] = []
  const c = checkBreaks(o.work)
  const counted = o.countedMin ?? c.workedMin
  if (o.expectedMin > 0 && !o.credited && counted >= o.expectedMin)
    out.push({
      key: 'target',
      kind: 'target',
      title: "Today's hours are done",
      body: `${formatDurationLong(counted)} worked. Anything from now on is overtime.`
    })
  if (!o.breakRules) return out
  const stretch = currentStretch(o.work, o.now)
  const stretchDue = stretch >= MAX_STRETCH_MIN - PRE_WARN_MIN && c.breakMin < 30
  if (stretchDue)
    out.push({
      key: 'stretch',
      kind: 'breaks',
      title: 'Break due soon',
      body: `${formatDurationLong(stretch)} without a break. The law allows at most 6 hours in a row.`
    })
  // A heads-up in the 15 min before 6 h and 9 h of work while the break those hours need is still
  // missing. Before 6 h the stretch reminder says this already when no break counted yet.
  for (const at of [6 * 60, 9 * 60]) {
    const need = requiredBreak(at + 1)
    if (c.workedMin < at - PRE_WARN_MIN || c.workedMin >= at || c.breakMin >= need || (need === 30 && stretchDue)) continue
    const left = Math.max(1, Math.ceil(at - c.workedMin))
    out.push({
      key: `b${need}soon`,
      kind: 'breaks',
      title: `Break due in ${left} minutes`,
      body: `At ${at / 60} hours of work, ${need} minutes of breaks are required. You have had ${Math.round(c.breakMin)} so far.`
    })
  }
  if (c.workedMin >= 6 * 60 && c.breakMin < 30)
    out.push({
      key: 'b30',
      kind: 'breaks',
      title: 'Time for a break',
      body: `After 6 hours of work, 30 minutes of breaks are required. You have had ${Math.round(c.breakMin)} so far.`
    })
  if (c.workedMin >= 9 * 60 && c.breakMin < 45)
    out.push({
      key: 'b45',
      kind: 'breaks',
      title: 'Another break is due',
      body: `After 9 hours of work, 45 minutes of breaks are required. You have had ${Math.round(c.breakMin)} so far.`
    })
  if (c.workedMin >= MAX_DAY_MIN - PRE_WARN_MIN)
    out.push({ key: 'max', kind: 'breaks', title: 'Almost 10 hours today', body: 'Ten hours of work a day is the legal maximum. Time to wrap up.' })
  return out
}

/**
 * §5 rest period: the running session started less than 11 h after the previous working day ended.
 * Only the day's first start counts (resuming after lunch is not a new day): the session right
 * before it must have started on an earlier day. `sessions` are the ones before `running`.
 */
export function restReminder(running: WorkSpan, sessions: WorkSpan[], minRestMin = MIN_REST_MIN): Reminder | null {
  let prev: WorkSpan | null = null
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- prev is only ever set to a span whose end time is known
  for (const s of sessions) if (s.endTs !== null && s.endTs <= running.startTs && (!prev || s.endTs > prev.endTs!)) prev = s
  if (prev?.endTs == null) return null
  const startDay = new Date(running.startTs).setHours(0, 0, 0, 0)
  if (prev.startTs >= startDay) return null
  const restMin = (running.startTs - prev.endTs) / 60000
  if (restMin >= minRestMin) return null
  const ended = new Date(prev.endTs).setHours(0, 0, 0, 0) < startDay ? 'yesterday' : `at ${formatClock(prev.endTs)}`
  return {
    key: 'rest',
    kind: 'breaks',
    title: 'Rest period too short',
    body: `Only ${formatDurationLong(restMin)} since you stopped ${ended}. The law asks for ${minRestMin / 60} hours of rest between working days.`
  }
}
