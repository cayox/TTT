import { describe, expect, it } from 'vitest'
import {
  endHours,
  flexNow,
  hoursInMonth,
  migrateMonthlyHours,
  monthHours,
  monthTotals,
  monthlyHoursFor,
  monthlyMinutes,
  moveChange,
  normalizeChanges,
  projectsWithoutHours,
  resumeHours,
  setHoursAt,
  type HoursChange
} from './hours'
import { fromFirstSession, makeTargets } from './time'
import { DEFAULT_SETTINGS, type Session } from './types'

// September 2026 starts on a Tuesday: 22 weekdays.
const t = (d: number, h: number, m = 8): number => new Date(2026, m, d, h).getTime()
const s = (id: number, a: number, b: number | null, projectId = 1): Session => ({ id, startTs: a, endTs: b, source: 'manual', note: '', projectId })
const overrides = [{ date: '2026-09-03', kind: 'vacation' as const, expectedMinutes: null }]
const schedule = [480, 480, 480, 480, 480, 0, 0]
/** monthHours input for monthly hours of `monthlyMin`, all on project 1 unless split. */
const base = (monthlyMin: number, projectMin: Record<string, number> = { '1': monthlyMin }) => ({
  targets: makeTargets({ schedule, overrides, settings: DEFAULT_SETTINGS, monthlyMin }),
  settings: DEFAULT_SETTINGS,
  projectMin
})

describe('monthHours', () => {
  it('counts worked and credited time, and spreads the rest over remaining workdays', () => {
    const h = monthHours({ ...base(160 * 60), sessions: [s(1, t(1, 9), t(1, 17)), s(2, t(2, 9), t(2, 13))], now: t(19, 18) })
    // 160 h over 22 workdays: the credited vacation day counts as its share.
    const share = base(160 * 60).targets('2026-09-03').expectedMin
    expect(share).toBe(437)
    expect(h).toMatchObject({ month: '2026-09', contractMin: 9600, workdaysLeft: 8, countedMin: 480 + 240 + share })
    expect(h.perWorkdayMin).toBe((9600 - 720 - share) / 8)
  })
  it('measures flextime against the schedule-shaped pace', () => {
    // Contract equals the schedule, so each workday's share is 8h. Days 1-2 worked 12h, day 3 credited 8h, 11 more workdays before the 19th.
    const h = monthHours({ ...base(22 * 480), sessions: [s(1, t(1, 9), t(1, 17)), s(2, t(2, 9), t(2, 13))], now: t(19, 18) })
    expect(h.flexBeforeTodayMin).toBeCloseTo(1200 - 14 * 480)
    expect(h.todayShareMin).toBe(0) // Saturday
  })
  it('does not count a day in progress as behind', () => {
    const h = monthHours({ ...base(22 * 480), sessions: [s(1, t(21, 9), t(21, 12))], now: t(21, 12) })
    expect(h.todayCountedMin).toBe(180)
    expect(h.todayShareMin).toBe(480)
    expect(flexNow(h, 180)).toBe(h.flexBeforeTodayMin)
    expect(flexNow(h, 540)).toBe(h.flexBeforeTodayMin + 60)
  })
  it('splits by project and totals the project hours', () => {
    const h = monthHours({
      ...base(120 * 60, { '1': 80 * 60, '2': 40 * 60, '3': 0 }),
      sessions: [s(1, t(1, 9), t(1, 17), 1), s(2, t(2, 9), t(2, 11), 2)],
      now: t(19, 18)
    })
    expect(h.contractMin).toBe(120 * 60)
    expect(h.projects).toEqual([
      { projectId: 1, contractMin: 4800, countedMin: 480 },
      { projectId: 2, contractMin: 2400, countedMin: 120 }
    ])
  })
})

describe('monthHours through the month', () => {
  // 160 h in September (22 workdays, 437 min for the first eight, 436 after), the vacation on the 3rd credited.
  it('on the first day: nothing behind yet, every workday still ahead', () => {
    const h = monthHours({ ...base(160 * 60), sessions: [s(1, t(1, 9), t(1, 11))], now: t(1, 11) })
    expect(h).toMatchObject({ contractMin: 9600, countedMin: 120, flexBeforeTodayMin: 0, todayCountedMin: 120, todayShareMin: 437 })
    expect(h).toMatchObject({ workdaysLeft: 22, workdaysPassed: 0, projectedFinish: null, projectedShortMin: 0 })
    expect(h.perWorkdayMin).toBe((9600 - 120) / 22)
  })
  it('on the last day: one workday left, the rest of the month behind', () => {
    // Every workday 8 h, but the 30th only 2 h so far.
    const days = Array.from({ length: 29 }, (_, i) => i + 1).filter((d) => new Date(2026, 8, d).getDay() % 6 !== 0 && d !== 3)
    const sessions = [...days.map((d, i) => s(i + 1, t(d, 9), t(d, 17))), s(99, t(30, 9), t(30, 11))]
    const h = monthHours({ ...base(160 * 60), sessions, now: t(30, 11) })
    expect(days).toHaveLength(20)
    expect(h.countedMin).toBe(20 * 480 + 437 + 120)
    expect(h).toMatchObject({ workdaysLeft: 1, workdaysPassed: 21, todayShareMin: 436, todayCountedMin: 120 })
    // Ahead before today: 20 × 480 + 437 counted against 9600 − 436 due.
    expect(h.flexBeforeTodayMin).toBe(20 * 480 + 437 - (9600 - 436))
    expect(h.remainingMin).toBe(0)
    expect(h.perWorkdayMin).toBe(0)
  })
  it('on a Saturday: no share today, the workdays left start on Monday', () => {
    const h = monthHours({ ...base(160 * 60), sessions: [s(1, t(19, 10), t(19, 12))], now: t(19, 12) })
    expect(h).toMatchObject({ todayShareMin: 0, todayCountedMin: 120, workdaysLeft: 8, workdaysPassed: 14 })
    // Weekend work counts toward the month: flexNow adds all of it.
    expect(flexNow(h, 120)).toBe(h.flexBeforeTodayMin + 120)
  })
})

describe('the first month', () => {
  // 160 h in September; the first session is on Monday 14th, worked in full through Friday 18th.
  const first = t(14, 9)
  const now = t(19, 18)
  const sessions = [14, 15, 16, 17, 18].map((d, i) => s(i + 1, t(d, 9), t(d, 17)))
  const targets = fromFirstSession(base(160 * 60).targets, first, now)
  it('counts from the first session, like the balance', () => {
    const h = monthHours({ ...base(160 * 60), targets, sessions, now })
    // 9600 / 22 workdays: 437 for the first eight, 436 after. The nine before the 14th (3932) are not due.
    expect(h.contractMin).toBe(9600 - 3932)
    expect(h.countedMin).toBe(5 * 480)
    // Was 2837 - 6112 = -54:35 behind, with the days before the first session as missed.
    expect(h.flexBeforeTodayMin).toBe(5 * 480 - 5 * 436)
    expect(h.workdaysPassed).toBe(5)
  })
  it('counts the hour history from there too', () => {
    const out = monthTotals({ ...base(160 * 60), targets, sessions, now, count: 2 })
    expect(out).toEqual([
      { month: '2026-08', countedMin: 0, targetMin: 0 },
      { month: '2026-09', countedMin: 2400, targetMin: 9600 - 3932 }
    ])
  })
})

describe('monthTotals', () => {
  it('returns the last months oldest first, each against the monthly hours', () => {
    const out = monthTotals({ ...base(30 * 60), sessions: [s(1, t(10, 9, 7), t(10, 17, 7)), s(2, t(1, 9), t(1, 17))], now: t(19, 18), count: 2 })
    expect(out.map((m) => m.month)).toEqual(['2026-08', '2026-09'])
    expect(out[0]).toEqual({ month: '2026-08', countedMin: 480, targetMin: 30 * 60 })
    // September counts the credited vacation day as its share of the 30 h (1800 / 22, rounded up for the first days).
    expect(out[1]).toEqual({ month: '2026-09', countedMin: 480 + 82, targetMin: 30 * 60 })
  })
})

describe('projectsWithoutHours', () => {
  it('lists active projects without hours; 0 h counts as set', () => {
    expect(projectsWithoutHours({ '1': [{ from: null, min: 600 }], '2': [{ from: null, min: 0 }], '9': [] }, [1, 2, 3, 9])).toEqual([3, 9])
  })
})

describe('hours history', () => {
  const h: HoursChange[] = [
    { from: null, min: 1800 },
    { from: '2027-03', min: 2400 }
  ]
  it('uses the hours in effect in each month', () => {
    expect(hoursInMonth(h, '2026-01')).toBe(1800)
    expect(hoursInMonth(h, '2027-02')).toBe(1800)
    expect(hoursInMonth(h, '2027-03')).toBe(2400)
    expect(hoursInMonth([{ from: '2026-12', min: 600 }], '2026-11')).toBe(0) // a new project starts later
  })
  it('sums the projects for a month', () => {
    expect(monthlyMinutes({ '1': h, '2': [{ from: '2027-01', min: 600 }] }, '2027-03', [1, 2])).toBe(3000)
  })
  it('corrects the value in effect, keeping the rest of the history', () => {
    expect(setHoursAt(h, '2026-12', 1500)).toEqual([{ from: null, min: 1500 }, h[1]])
    expect(setHoursAt(h, '2027-05', 2000)).toEqual([h[0], { from: '2027-03', min: 2000 }])
    expect(setHoursAt(undefined, '2026-12', 900)).toEqual([{ from: null, min: 900 }])
    expect(setHoursAt(undefined, '2026-12', 900, '2026-12')).toEqual([{ from: '2026-12', min: 900 }])
  })
  it('ends hours and resumes them', () => {
    const ended = endHours(h, '2027-01')
    expect(ended).toEqual([
      { from: null, min: 1800 },
      { from: '2027-01', min: 0 }
    ])
    expect(resumeHours(ended, '2027-01')).toEqual([{ from: null, min: 1800 }])
  })
  it('carries the hours on when a project is restored in a later month', () => {
    // Archived in December 2026 (hours end from January), restored in March 2027.
    const ended = endHours([{ from: null, min: 1800 }], '2027-01')
    const back = resumeHours(ended, '2027-04')
    expect(back).toEqual([
      { from: null, min: 1800 },
      { from: '2027-01', min: 0 },
      { from: '2027-04', min: 1800 }
    ])
    expect(hoursInMonth(back, '2026-12')).toBe(1800)
    expect(hoursInMonth(back, '2027-02')).toBe(0) // while archived
    expect(hoursInMonth(back, '2027-04')).toBe(1800)
    // A project whose hours never ended stays as it is.
    expect(resumeHours([{ from: null, min: 1800 }], '2027-04')).toEqual([{ from: null, min: 1800 }])
  })
  it('sorts and keeps one change per month', () => {
    expect(
      normalizeChanges([
        { from: '2027-03', min: 1 },
        { from: null, min: 2 },
        { from: '2027-03', min: 3 }
      ])
    ).toEqual([
      { from: null, min: 2 },
      { from: '2027-03', min: 3 }
    ])
  })
})

describe('moveChange', () => {
  const list: HoursChange[] = [
    { from: null, min: 160 * 60 },
    { from: '2027-01', min: 120 * 60 },
    { from: '2027-03', min: 100 * 60 }
  ]
  it('moves a change to another month and keeps the list sorted', () => {
    expect(moveChange(list, 2, '2026-12')).toEqual([
      { from: null, min: 160 * 60 },
      { from: '2026-12', min: 100 * 60 },
      { from: '2027-01', min: 120 * 60 }
    ])
  })
  it('refuses a month another change starts in, instead of merging the two', () => {
    expect(moveChange(list, 2, '2027-01')).toBeNull()
    // Its own month is fine.
    expect(moveChange(list, 1, '2027-01')).toEqual(list)
  })
})

describe('migrateMonthlyHours', () => {
  it('moves one total to the default project, since the start', () => {
    expect(migrateMonthlyHours({ monthlyHoursMin: 1800, monthlyHoursByProject: false, projectMonthlyMin: { '2': 600 } }, 1, [1, 2])).toEqual({
      '1': [{ from: null, min: 1800 }]
    })
  })
  it('keeps per-project hours of active projects', () => {
    expect(migrateMonthlyHours({ monthlyHoursByProject: true, projectMonthlyMin: { '1': 600, '2': 0, '3': 300 } }, 1, [1, 2])).toEqual({
      '1': [{ from: null, min: 600 }]
    })
  })
  it('clears hours that were switched off, so every project asks for them', () => {
    expect(migrateMonthlyHours({ monthlyHoursMin: 0, projectMonthlyMin: { '1': 600 } }, 1, [1])).toEqual({})
  })
  it('does nothing once migrated', () => {
    expect(migrateMonthlyHours({ projectHours: {}, monthlyHoursMin: 600 }, 1, [1])).toBeNull()
    expect(migrateMonthlyHours({}, 1, [1])).toBeNull()
  })
})

describe('targets before the first monthly hours', () => {
  // A project with hours from November 2026 on; before that nothing was set.
  const hours = { '1': [{ from: '2026-11', min: 100 * 60 }] }
  const targets = makeTargets({ schedule, overrides: [], settings: DEFAULT_SETTINGS, monthlyMin: monthlyHoursFor(hours, [1]) })
  it('keeps the weekly schedule as the target until a project has hours', () => {
    expect(targets('2026-10-01').expectedMin).toBe(480) // a Thursday
    expect(targets('2026-10-03').expectedMin).toBe(0) // a Saturday
    expect(monthlyHoursFor(hours, [1])('2026-10')).toBeNull()
  })
  it('targets the monthly hours from the first change on', () => {
    // November 2026 has 21 weekdays: 6000 / 21 = 285.7.
    expect(targets('2026-11-02').expectedMin).toBeGreaterThanOrEqual(285)
    expect(targets('2026-11-02').expectedMin).toBeLessThanOrEqual(286)
    expect(monthlyHoursFor(hours, [1])('2026-11')).toBe(6000)
  })
  it('counts 0 h as set: a project with 0 h is a target of 0, not the schedule', () => {
    const zero = makeTargets({ schedule, overrides: [], settings: DEFAULT_SETTINGS, monthlyMin: monthlyHoursFor({ '1': [{ from: null, min: 0 }] }, [1]) })
    expect(zero('2026-10-01').expectedMin).toBe(0)
  })
  it('uses the hours of the projects that have them, even when another starts later', () => {
    const two = { '1': [{ from: null, min: 60 * 60 }], '2': [{ from: '2026-11', min: 40 * 60 }] }
    expect(monthlyHoursFor(two, [1, 2])('2026-10')).toBe(3600)
    expect(monthlyHoursFor(two, [1, 2])('2026-11')).toBe(6000)
    expect(monthlyHoursFor({}, [1, 2])('2026-11')).toBeNull()
  })
})
