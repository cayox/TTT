import type { DayOverride } from '@shared/types'

export interface DayOffDeps {
  overrides: { list: (fromDate: string, toDate: string) => DayOverride[] }
  /** Public holidays from the holiday calendar, when one is set. A 'holiday' day marker counts on its own. */
  isHoliday?: (date: string) => boolean
}

/** Day marker kinds that are not workdays; 'custom' only changes the expected hours. */
const OFF_KINDS: ReadonlySet<DayOverride['kind']> = new Set(['vacation', 'sick', 'holiday'])

/**
 * Whether a local 'YYYY-MM-DD' is a day off, so automatic tracking does not start on it. Weekends
 * are not days off here: working on one is up to you; only a day you marked as off (or a public
 * holiday) is never started automatically.
 */
export const isDayOff =
  (d: DayOffDeps) =>
  (date: string): boolean => {
    const ov = d.overrides.list(date, date)[0]
    // A marker of your own wins: a public holiday marked 'custom' is a workday.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- [0] is undefined when there is no override
    if (ov) return OFF_KINDS.has(ov.kind)
    return d.isHoliday?.(date) ?? false
  }
