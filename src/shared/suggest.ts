import { addDays, weekdayIndex, dateKey, startOfDay } from './time'
import type { Session } from './types'

const WEEKS = 8
const HOUR = 3600000

/**
 * The project you usually work on at this time: same weekday, within an hour either side, over the
 * last 8 weeks. Needs at least two different days with that project to count as a habit.
 */
export function suggestProject(sessions: Session[], now: number, activeIds: number[]): number | null {
  const wd = weekdayIndex(dateKey(now))
  const tod = now - startOfDay(now)
  // From the start of that weekday eight weeks back, in calendar days (a day across a DST change is not 24 h).
  const since = startOfDay(addDays(dateKey(now), -WEEKS * 7))
  const minutes = new Map<number, number>()
  const days = new Map<number, Set<string>>()
  for (const s of sessions) {
    if (s.projectId == null || !activeIds.includes(s.projectId) || s.endTs === null || s.startTs < since) continue
    const date = dateKey(s.startTs)
    if (weekdayIndex(date) !== wd || date === dateKey(now)) continue
    const day = startOfDay(s.startTs)
    const a = Math.max(s.startTs, day + tod - HOUR)
    const b = Math.min(s.endTs, day + tod + HOUR)
    if (b <= a) continue
    minutes.set(s.projectId, (minutes.get(s.projectId) ?? 0) + (b - a) / 60000)
    const daySet = days.get(s.projectId) ?? new Set<string>()
    days.set(s.projectId, daySet)
    daySet.add(date)
  }
  let best: number | null = null
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- id comes from minutes, so its entry exists
  for (const [id, m] of minutes) if ((days.get(id)?.size ?? 0) >= 2 && (best === null || m > minutes.get(best)!)) best = id
  return best
}
