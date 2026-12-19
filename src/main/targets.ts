import { monthlyHoursFor } from '@shared/hours'
import { withHolidays } from '@shared/holidays'
import { addDays, dateKey, fromFirstSession, makeTargets, type Targets } from '@shared/time'
import type { DayOverride } from '@shared/types'
import type { Repos } from './db/repos'

/**
 * Targets and the inputs of the balance, read from the database. Public holidays of
 * settings.holidayRegion (none unless a region is chosen) count as days marked 'holiday'; a
 * marker of your own on such a day wins.
 */
export function createTargets(r: Repos, now: () => number = Date.now) {
  /** Daily targets from the monthly hours of the active projects. `overrides` must cover whole months. */
  const targetsWith = (overrides: DayOverride[]): Targets => {
    const settings = r.settings.get()
    // Archived projects count too: their hours end with a change to 0 when they are archived.
    const ids = r.projects.list().map((p) => p.id)
    // null for a month before any monthly hours begin: there the weekly schedule is the target.
    const monthlyMin = monthlyHoursFor(settings.projectHours, ids)
    // Days before the first session expect nothing, like in the running balance (fromFirstSession).
    return fromFirstSession(makeTargets({ schedule: r.schedule.get(), overrides, settings, monthlyMin }), r.sessions.firstStart(), now())
  }
  /** Day markers from..to, public holidays included. */
  const daysOff = (from: string, to: string): DayOverride[] => withHolidays(r.overrides.list(from, to), r.settings.get().holidayRegion, from, to)
  /** Targets for dates from..to, with the days off of every month they touch. */
  const targetsFor = (from: string, to: string): Targets => targetsWith(daysOff(`${from.slice(0, 7)}-01`, `${to.slice(0, 7)}-31`))
  /** Everything the balance needs, from the first session (or 400 days back) on. */
  const statsInput = () => {
    const t = now()
    const first = r.sessions.firstStart()
    // From the start of a month, so every month's target sees all its days off.
    const from = `${dateKey(Math.min(first ?? t, t - 400 * 864e5)).slice(0, 7)}-01`
    // Marked days as far ahead as History goes; public holidays a year beyond that is plenty.
    const overrides = withHolidays(r.overrides.list(from, '9999-12-31'), r.settings.get().holidayRegion, from, addDays(dateKey(t), 800))
    return { first, overrides, targets: targetsWith(overrides), sessions: r.sessions.list(0, t + 864e5) }
  }
  return { targetsWith, daysOff, targetsFor, statsInput }
}
