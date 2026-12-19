import { describe, expect, it } from 'vitest'
import {
  addDays,
  dateKey,
  dayBalance,
  makeTargets,
  rangeStats,
  scheduledMinutesForDay,
  splitSessionsByDay,
  projectTotals,
  startOfDay,
  totalBalance,
  liveBalance,
  pendingToday,
  runningBalance,
  weekdayIndex,
  weeklyTotals,
  workByDay,
  workedMinutesByDay,
  shifts,
  shiftsByDay,
  deductionsByDay,
  fromFirstSession
} from './time'
import { breakDeduction, checkBreaks } from './breaks'
import { formatClock, formatDelta, formatDuration, formatDurationLong } from './format'
import { DEFAULT_SCHEDULE, DEFAULT_SETTINGS, type DayOverride, type Session } from './types'

const t = (y: number, m: number, d: number, h = 0, mi = 0): number => new Date(y, m - 1, d, h, mi).getTime()
const sess = (start: number, end: number | null, id = 1): Session => ({ id, startTs: start, endTs: end, source: 'manual', note: '', projectId: null })
const S = DEFAULT_SETTINGS
/** Targets straight from the schedule (no monthly hours). */
const sched = (overrides: DayOverride[] = []) => makeTargets({ schedule: DEFAULT_SCHEDULE, overrides, settings: S, monthlyMin: 0 })

describe('date helpers', () => {
  it('dateKey / startOfDay / addDays / weekday', () => {
    expect(dateKey(t(2026, 1, 5, 23, 59))).toBe('2026-01-05')
    expect(startOfDay(t(2026, 1, 5, 13))).toBe(t(2026, 1, 5))
    expect(startOfDay('2026-01-05')).toBe(t(2026, 1, 5))
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(weekdayIndex('2026-09-14')).toBe(0) // Monday
    expect(weekdayIndex('2026-09-20')).toBe(6)
  })
  it('addDays across DST change', () => {
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29')
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26')
  })
})

describe('sessions', () => {
  it('splits midnight-crossing sessions', () => {
    const segs = splitSessionsByDay([sess(t(2026, 9, 14, 22), t(2026, 9, 15, 2))], t(2026, 9, 16))
    expect(segs.map((s) => s.date)).toEqual(['2026-09-14', '2026-09-15'])
    expect(workedMinutesByDay([sess(t(2026, 9, 14, 22), t(2026, 9, 15, 2))], 0)).toEqual({
      '2026-09-14': 120,
      '2026-09-15': 120
    })
  })
  it('open session counts until now', () => {
    expect(workedMinutesByDay([sess(t(2026, 9, 14, 9), null)], t(2026, 9, 14, 10, 30))).toEqual({ '2026-09-14': 90 })
  })
  it('spans multiple days and ignores empty', () => {
    const w = workedMinutesByDay([sess(t(2026, 9, 14, 12), t(2026, 9, 17, 12)), sess(5, 5, 2)], 0)
    expect(w['2026-09-15']).toBe(1440)
    expect(Object.keys(w)).toHaveLength(4)
  })
  it('DST day has 23 hours in local time (when zone observes DST)', () => {
    // Whole-day span of the local day; DST-independent assertion using real day length
    const day = '2026-03-29'
    const len = (startOfDay(addDays(day, 1)) - startOfDay(day)) / 60000
    const w = workedMinutesByDay([sess(startOfDay(day), startOfDay(addDays(day, 1)))], 0)
    expect(w[day]).toBe(len)
    expect(Object.keys(w)).toEqual([day])
  })
  it('empty', () => {
    expect(workedMinutesByDay([], 0)).toEqual({})
  })
})

describe('expected / balance', () => {
  const mon = '2026-09-14'
  const sat = '2026-09-19'
  it('schedule and no override', () => {
    expect(scheduledMinutesForDay(mon, DEFAULT_SCHEDULE, null, S).expectedMin).toBe(480)
    expect(scheduledMinutesForDay(sat, DEFAULT_SCHEDULE, undefined, S).expectedMin).toBe(0)
  })
  it('credited vacation: worked = expected, delta 0', () => {
    const d = dayBalance(mon, 0, scheduledMinutesForDay(mon, DEFAULT_SCHEDULE, { date: mon, kind: 'vacation', expectedMinutes: null }, S))
    expect(d).toMatchObject({ workedMin: 480, expectedMin: 480, deltaMin: 0, credited: true })
  })
  it('credited vacation with extra work gives overtime', () => {
    const d = dayBalance(mon, 600, scheduledMinutesForDay(mon, DEFAULT_SCHEDULE, { date: mon, kind: 'holiday', expectedMinutes: null }, S))
    expect(d.deltaMin).toBe(120)
  })
  it('non-credited kind: expected 0', () => {
    const s = { ...S, creditKinds: [] }
    const d = dayBalance(mon, 0, scheduledMinutesForDay(mon, DEFAULT_SCHEDULE, { date: mon, kind: 'sick', expectedMinutes: null }, s))
    expect(d).toMatchObject({ expectedMin: 0, workedMin: 0, deltaMin: 0, credited: false })
  })
  it('custom expectedMinutes replaces', () => {
    const d = dayBalance(mon, 200, scheduledMinutesForDay(mon, DEFAULT_SCHEDULE, { date: mon, kind: 'custom', expectedMinutes: 240 }, S))
    expect(d).toMatchObject({ expectedMin: 240, workedMin: 200, deltaMin: -40 })
  })
})

describe('rangeStats', () => {
  const now = t(2026, 9, 18, 18) // Friday
  const first = t(2026, 9, 14, 9)
  const sessions = [
    sess(t(2026, 9, 14, 9), t(2026, 9, 14, 18), 1), // 540 (+60)
    sess(t(2026, 9, 15, 9), t(2026, 9, 15, 15), 2) // 360 (-120)
  ]
  const overrides = [{ date: '2026-09-16', kind: 'vacation' as const, expectedMinutes: null }]
  it('all: excludes days before first and after today', () => {
    const r = rangeStats('all', sessions, sched(overrides), S, now, first)
    expect(r.days.map((d) => d.date)).toEqual(['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18'])
    expect(r.totalWorked).toBe(540 + 360 + 480)
    expect(r.totalExpected).toBe(5 * 480)
    // Thursday counts in full; Friday (today) has 480 min still to go, which the balance leaves out.
    expect(r.balance).toBe(60 - 120 - 480)
    expect(r.todayPendingMin).toBe(480)
    expect(r.totalWorked - r.totalExpected + r.todayPendingMin).toBe(r.balance)
    expect(r.overtimeDays).toBe(1)
    expect(r.undertimeDays).toBe(3)
    expect(r.bestDay?.date).toBe('2026-09-14')
    expect(r.longestStreak).toBe(3)
    expect(r.avgWorkedPerWorkday).toBe((540 + 360 + 0 + 0) / 4)
    expect(totalBalance(sessions, sched(overrides), S, now, first)).toBe(r.balance)
  })
  it('7d has 7 days ending today', () => {
    const r = rangeStats('7d', sessions, sched(overrides), S, now, t(2026, 9, 1, 9))
    expect(r.days).toHaveLength(7)
    expect(r.days[6].date).toBe('2026-09-18')
    expect(rangeStats('1y', [], sched(), S, now, null).days).toHaveLength(365)
  })
  it('starts no earlier than the first session', () => {
    // First session Tuesday 1 December, now Saturday 19 December, 8 h on weekdays, every workday worked in full.
    const firstSession = t(2026, 12, 1, 9)
    const nowAt = t(2026, 12, 19, 12)
    const worked: Session[] = []
    for (let d = '2026-12-01'; d < '2026-12-19'; d = addDays(d, 1))
      if (weekdayIndex(d) < 5) worked.push(sess(startOfDay(d) + 9 * 3600000, startOfDay(d) + 17 * 3600000, worked.length + 1))
    const r = rangeStats('30d', worked, sched(), S, nowAt, firstSession)
    // 30 days back reach Friday 20 November; before, its 7 weekdays to 30 November each read -8:00.
    expect(r.days[0].date).toBe('2026-12-01')
    expect(r.days).toHaveLength(19)
    expect(r.totalWorked).toBe(14 * 480)
    expect(r.totalExpected).toBe(14 * 480)
    expect(r.balance).toBe(0) // was -56:00
    expect(r.undertimeDays).toBe(0) // was 7
    expect(r.avgWorkedPerWorkday).toBe(480) // was 14 * 480 / 21 = 5:20
    // The same as the all-time balance, and every longer range is the same range.
    expect(totalBalance(worked, sched(), S, nowAt, firstSession)).toBe(0)
    for (const range of ['90d', '1y', 'all'] as const) expect(rangeStats(range, worked, sched(), S, nowAt, firstSession).days).toHaveLength(19)
    // Without a first session known (Today's week), the range is not cut.
    expect(rangeStats('30d', worked, sched(), S, nowAt, null).days).toHaveLength(30)
  })
  it('empty data', () => {
    const r = rangeStats('all', [], sched(), S, now, null)
    expect(r).toMatchObject({ days: [], totalWorked: 0, balance: 0, bestDay: null, longestStreak: 0, avgWorkedPerWorkday: 0 })
  })
  it('weeklyTotals groups by week start', () => {
    const r = rangeStats('all', sessions, sched(), S, t(2026, 9, 21, 12), first)
    const mon = weeklyTotals(r.days, 0)
    expect(mon.map((w) => w.weekStart)).toEqual(['2026-09-14', '2026-09-21'])
    expect(mon[0].workedMin).toBe(900)
    const sun = weeklyTotals(r.days, 6)
    expect(sun.map((w) => w.weekStart)).toEqual(['2026-09-13', '2026-09-20'])
  })
})

describe('running balance rule', () => {
  // Monday to Wednesday, 8 h a day. Monday +60, Tuesday -120; Wednesday is today.
  const first = t(2026, 9, 14, 9)
  const past = [sess(t(2026, 9, 14, 9), t(2026, 9, 14, 18), 1), sess(t(2026, 9, 15, 9), t(2026, 9, 15, 15), 2)]
  const wed = (h: number, mi = 0): number => t(2026, 9, 16, h, mi)
  const balanceAt = (now: number, today: Session[] = []): number => totalBalance([...past, ...today], sched(), S, now, first)

  it('leaves today out while its target is not met', () => {
    // In the morning, nothing tracked: -60, not -540.
    expect(balanceAt(wed(7))).toBe(-60)
    // Working since 9:00, at 12:00 (180 of 480 min): still -60.
    expect(balanceAt(wed(12), [sess(wed(9), null, 3)])).toBe(-60)
    // Exactly at the target: -60. Past it, today adds: 9:00–18:30 is 570 min, +90.
    expect(balanceAt(wed(17), [sess(wed(9), null, 3)])).toBe(-60)
    expect(balanceAt(wed(18, 30), [sess(wed(9), null, 3)])).toBe(-60 + 90)
  })
  it('counts the full deficit once the day is over', () => {
    // Thursday morning: Wednesday's 3 h (-300) now counts.
    expect(totalBalance([...past, sess(wed(9), wed(12), 3)], sched(), S, t(2026, 9, 17, 7), first)).toBe(-60 - 300)
  })
  it('counts the last day in full when it is not in progress', () => {
    expect(totalBalance([...past, sess(wed(9), wed(12), 3)], sched(), S, wed(23, 59), first, false)).toBe(-60 - 300)
    expect(totalBalance([...past, sess(wed(9), wed(12), 3)], sched(), S, wed(23, 59), first)).toBe(-60)
  })
  it('credits a day off today in full', () => {
    const tg = sched([{ date: '2026-09-16', kind: 'vacation', expectedMinutes: null }])
    expect(totalBalance(past, tg, S, wed(7), first)).toBe(-60)
  })
  it('applies to ranges too, with today pending', () => {
    const r = rangeStats('7d', [...past, sess(wed(9), wed(12), 3)], sched(), S, wed(12), first)
    expect(r.totalWorked).toBe(540 + 360 + 180)
    // Seven days back would reach Thursday the 10th, but the range starts with the first session on Monday.
    expect(r.totalExpected).toBe(3 * 480)
    expect(r.todayPendingMin).toBe(300)
    expect(r.balance).toBe(60 - 120)
  })
  it('runningBalance, pendingToday and liveBalance', () => {
    const days = [
      { date: '2026-09-14', deltaMin: 60 },
      { date: '2026-09-15', deltaMin: -120 },
      { date: '2026-09-16', deltaMin: -300 },
      { date: '2026-09-17', deltaMin: -480 }
    ]
    expect(runningBalance(days, '2026-09-16')).toBe(-60)
    expect(pendingToday(days, '2026-09-16')).toBe(300)
    expect(runningBalance(days, '2026-09-18')).toBe(60 - 120 - 300 - 480)
    expect(pendingToday(days, '2026-09-18')).toBe(0)
    // Fetched at -60 with today at -300; now today is at +15: -60 + 15.
    expect(liveBalance(-60, -300, 15)).toBe(-45)
    // Fetched after the target was met (+30 included), now at +45.
    expect(liveBalance(-30, 30, 45)).toBe(-15)
    expect(liveBalance(-60, -300, -200)).toBe(-60)
  })
})

describe('break deduction per shift', () => {
  const night = sess(t(2026, 9, 14, 22), t(2026, 9, 15, 6))
  it('judges a run past midnight as one shift on the day it began', () => {
    expect(shifts([night], 0)).toEqual([{ date: '2026-09-14', work: [{ a: night.startTs, b: night.endTs }] }])
    expect(checkBreaks(shiftsByDay([night], 0)['2026-09-14']).missingMin).toBe(30)
    expect(shiftsByDay([night], 0)['2026-09-15']).toBeUndefined()
  })
  it('keeps a break after midnight inside the shift', () => {
    const list = [sess(t(2026, 9, 14, 22), t(2026, 9, 15, 2), 1), sess(t(2026, 9, 15, 2, 30), t(2026, 9, 15, 6), 2)]
    const sh = shifts(list, 0)
    expect(sh).toHaveLength(1)
    expect(checkBreaks(sh[0].work)).toMatchObject({ workedMin: 450, breakMin: 30, missingMin: 0 })
    expect(workedMinutesByDay(list, 0, { deductBreaks: true })).toEqual({ '2026-09-14': 120, '2026-09-15': 330 })
  })
  it('starts a new shift after a long gap or on a new day', () => {
    const list = [
      sess(t(2026, 9, 14, 22), t(2026, 9, 15, 1), 1),
      sess(t(2026, 9, 15, 9), t(2026, 9, 15, 17), 2),
      sess(t(2026, 9, 15, 18), t(2026, 9, 15, 19), 3)
    ]
    expect(shifts(list, 0).map((x) => [x.date, x.work.length])).toEqual([
      ['2026-09-14', 1],
      ['2026-09-15', 2]
    ])
    // A day ending 23:50 and a session at 00:20: 30 min apart, before midnight was crossed.
    const two = [sess(t(2026, 9, 14, 16), t(2026, 9, 14, 23, 50), 1), sess(t(2026, 9, 15, 0, 20), t(2026, 9, 15, 1), 2)]
    expect(shifts(two, 0).map((x) => x.date)).toEqual(['2026-09-14', '2026-09-15'])
    // …but 10 min apart is continuous.
    const cont = [sess(t(2026, 9, 14, 16), t(2026, 9, 14, 23, 55), 1), sess(t(2026, 9, 15, 0, 5), t(2026, 9, 15, 1), 2)]
    expect(shifts(cont, 0).map((x) => x.date)).toEqual(['2026-09-14'])
  })
  it('keeps the minutes per calendar day and takes a missed break off the start day first', () => {
    expect(workedMinutesByDay([night], 0)).toEqual({ '2026-09-14': 120, '2026-09-15': 360 })
    // 8 h without a break: 30 min off, all from the 14th (which had 2 h). Per calendar day it was 2 h + 6 h: nothing.
    expect(workedMinutesByDay([night], 0, { deductBreaks: true })).toEqual({ '2026-09-14': 90, '2026-09-15': 360 })
    // 23:50–07:00 (7:10): the 14th has only 10 min, so the other 20 come off the 15th.
    const late = sess(t(2026, 9, 14, 23, 50), t(2026, 9, 15, 7))
    expect(workedMinutesByDay([late], 0, { deductBreaks: true })).toEqual({ '2026-09-14': 0, '2026-09-15': 400 })
    expect(deductionsByDay([late], 0, { '2026-09-14': 10, '2026-09-15': 420 })).toEqual({ '2026-09-14': 10, '2026-09-15': 20 })
    // A 10 h night (20:00–06:00) needs 45 min: never below the 9 h threshold, so 45.
    const long = sess(t(2026, 9, 14, 20), t(2026, 9, 15, 6))
    expect(workedMinutesByDay([long], 0, { deductBreaks: true })).toEqual({ '2026-09-14': 240 - 45, '2026-09-15': 360 })
  })
  it('judges a night shift across the change from summer time by its real length', () => {
    // 22:00 to 06:00 local around 25 October 2026: 9 h where the clocks go back (Europe/Berlin), 8 h in UTC.
    const dst = sess(t(2026, 10, 24, 22), t(2026, 10, 25, 6))
    const total = (dst.endTs! - dst.startTs) / 60000
    expect(workedMinutesByDay([dst], 0, { deductBreaks: true })).toEqual({ '2026-10-24': 120 - 30, '2026-10-25': total - 120 })
  })
  it('counts a running night shift up to now', () => {
    const run = sess(t(2026, 9, 14, 22), null)
    expect(workedMinutesByDay([run], t(2026, 9, 15, 4, 10), { deductBreaks: true })).toEqual({ '2026-09-14': 110, '2026-09-15': 250 })
  })
  it('gives the same minutes as judging each calendar day for work that stays within its day', () => {
    // The per-day rule this replaced, for comparison.
    const perDay = (list: Session[]): Record<string, number> => {
      const out: Record<string, number> = {}
      for (const [k, work] of Object.entries(workByDay(list, 0))) {
        const c = checkBreaks(work)
        out[k] = Math.round(c.workedMin - breakDeduction(c.workedMin, c.breakMin))
      }
      return out
    }
    // A week of ordinary days with and without breaks, overlaps and a long day; 8–17, 7–19, short days.
    const days = [14, 15, 16, 17, 18, 21, 22]
    const list: Session[] = []
    let id = 1
    for (const [i, d] of days.entries()) {
      if (i % 3 === 0) list.push(sess(t(2026, 9, d, 8), t(2026, 9, d, 17), id++))
      if (i % 3 === 1) list.push(sess(t(2026, 9, d, 7), t(2026, 9, d, 12), id++), sess(t(2026, 9, d, 12, 10), t(2026, 9, d, 19), id++))
      if (i % 3 === 2) list.push(sess(t(2026, 9, d, 9), t(2026, 9, d, 13), id++), sess(t(2026, 9, d, 12), t(2026, 9, d, 16, 20), id++))
    }
    list.push(sess(t(2026, 9, 23, 6), t(2026, 9, 23, 23, 40), id++), sess(t(2026, 9, 24, 0, 30), t(2026, 9, 24, 9), id))
    expect(workedMinutesByDay(list, 0, { deductBreaks: true })).toEqual(perDay(list))
    expect(Object.values(workedMinutesByDay(list, 0, { deductBreaks: true }))).toEqual([510, 665, 410, 510, 665, 410, 510, 1015, 480])
  })
})

describe('format', () => {
  it('duration', () => {
    expect(formatDuration(485)).toBe('8:05')
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDurationLong(485)).toBe('8h 5m')
  })
  it('delta', () => {
    expect(formatDelta(65)).toBe('+1:05')
    expect(formatDelta(-30)).toBe('−0:30')
    expect(formatDelta(0)).toBe('0:00')
  })
  it('clock', () => {
    expect(formatClock(t(2026, 1, 1, 7, 5))).toBe('07:05')
  })
})

describe('projectTotals', () => {
  const mk = (start: number, end: number | null, projectId: number | null) => ({ ...sess(start, end), projectId })
  const H = 36e5
  it('clips to the window and groups by project', () => {
    const out = projectTotals([mk(0, 2 * H, 1), mk(3 * H, 4 * H, 2), mk(5 * H, null, 1), mk(-H, -H / 2, null)], 0, 10 * H, 6 * H)
    expect(out).toEqual([
      { projectId: 1, minutes: 180 },
      { projectId: 2, minutes: 60 }
    ])
  })
  it('counts time two sessions share once, for the one that started first', () => {
    const out = projectTotals([mk(0, 2 * H, 1), mk(3 * H, 4 * H, 2), mk(5 * H, null, 1), mk(-H, H / 2, null), mk(3.5 * H, 4.5 * H, 1)], 0, 10 * H, 6 * H)
    expect(out).toEqual([
      { projectId: 1, minutes: 90 + 60 + 30 },
      { projectId: 2, minutes: 60 },
      { projectId: null, minutes: 30 }
    ])
    expect(out.reduce((a, x) => a + x.minutes, 0)).toBe(270) // the union: 0–2 h, 3–4.5 h, 5–6 h
  })
})

describe('makeTargets', () => {
  // November 2026: Sunday 1st to Monday 30th, 21 workdays.
  const nov = (d: number) => `2026-11-${String(d).padStart(2, '0')}`
  const sum = (tg: ReturnType<typeof makeTargets>) => {
    let total = 0
    for (let d = 1; d <= 30; d++) total += tg(nov(d)).expectedMin
    return total
  }
  it('spreads the monthly hours over the workdays like the schedule', () => {
    const tg = makeTargets({ schedule: DEFAULT_SCHEDULE, overrides: [], settings: S, monthlyMin: 30 * 60 })
    expect(sum(tg)).toBe(30 * 60)
    // 1800 / 21 = 85.7: whole minutes, the remainder going to the first workdays.
    expect(tg(nov(2)).expectedMin).toBe(86)
    expect(tg(nov(30)).expectedMin).toBe(85)
    expect(tg(nov(1)).expectedMin).toBe(0)
  })
  it('weights longer days more', () => {
    const tg = makeTargets({ schedule: [600, 300, 300, 300, 300, 0, 0], overrides: [], settings: S, monthlyMin: 30 * 60 })
    expect(sum(tg)).toBe(30 * 60)
    expect(Math.abs(tg(nov(2)).expectedMin - 2 * tg(nov(3)).expectedMin)).toBeLessThanOrEqual(2)
  })
  it('credits a day off with its share; one not credited expects nothing', () => {
    const ov: DayOverride[] = [
      { date: nov(2), kind: 'vacation', expectedMinutes: null },
      { date: nov(3), kind: 'sick', expectedMinutes: null }
    ]
    const tg = makeTargets({ schedule: DEFAULT_SCHEDULE, overrides: ov, settings: { ...S, creditKinds: ['vacation'] }, monthlyMin: 30 * 60 })
    expect(tg(nov(2))).toEqual({ expectedMin: 86, credited: true })
    expect(tg(nov(3))).toEqual({ expectedMin: 0, credited: false })
    expect(sum(tg)).toBe(1800 - 86)
  })
  it('a custom day expects exactly its minutes', () => {
    const tg = makeTargets({
      schedule: DEFAULT_SCHEDULE,
      overrides: [{ date: nov(7), kind: 'custom', expectedMinutes: 120 }],
      settings: S,
      monthlyMin: 30 * 60
    })
    expect(tg(nov(7)).expectedMin).toBe(120)
  })
  it('without workdays in the schedule, every calendar day carries the same share', () => {
    const tg = makeTargets({ schedule: [0, 0, 0, 0, 0, 0, 0], overrides: [], settings: S, monthlyMin: 30 * 60 })
    expect(tg(nov(1)).expectedMin).toBe(60)
    expect(sum(tg)).toBe(30 * 60)
  })
  it('follows hours that change from one month to the next', () => {
    const tg = makeTargets({ schedule: DEFAULT_SCHEDULE, overrides: [], settings: S, monthlyMin: (m) => (m < '2026-11' ? 21 * 60 : 30 * 60) })
    expect(sum(tg)).toBe(30 * 60)
    expect(tg('2026-10-01').expectedMin).toBe(58) // 22 workdays share 21 h: 57.3, the first ones round up
    // An explicit 0 h month expects nothing, unlike having no hours at all.
    expect(makeTargets({ schedule: DEFAULT_SCHEDULE, overrides: [], settings: S, monthlyMin: () => 0 })(nov(2)).expectedMin).toBe(0)
  })
  it('without monthly hours, the schedule is the target', () => {
    expect(sched()(nov(2)).expectedMin).toBe(480)
  })
  it('the balance runs against the monthly hours', () => {
    // 30 h in November, worked 90 min every workday up to Friday 6th (5 workdays).
    const tg = makeTargets({ schedule: DEFAULT_SCHEDULE, overrides: [], settings: S, monthlyMin: 30 * 60 })
    const sessions = [2, 3, 4, 5, 6].map((d, i) => sess(t(2026, 11, d, 9), t(2026, 11, d, 10, 30), i + 1))
    expect(totalBalance(sessions, tg, S, t(2026, 11, 6, 20), t(2026, 11, 2, 9))).toBe(5 * (90 - 86))
  })
})

describe('fromFirstSession', () => {
  // 160 h in December 2026 (23 workdays), the first session on Wednesday 9 December.
  const first = t(2026, 12, 9, 9)
  const now = t(2026, 12, 19, 12)
  const monthly = makeTargets({ schedule: DEFAULT_SCHEDULE, overrides: [], settings: S, monthlyMin: 160 * 60 })
  const tg = fromFirstSession(monthly, first, now)
  it('expects nothing before the day of the first session, and the share from it on', () => {
    expect(tg('2026-12-08')).toEqual({ expectedMin: 0, credited: false })
    expect(tg('2026-12-09')).toEqual(monthly('2026-12-09'))
    expect(tg('2027-01-04')).toEqual(monthly('2027-01-04'))
  })
  it('turns the first month into the share of its days from then on', () => {
    let full = 0
    let counted = 0
    for (let d = '2026-12-01'; d <= '2026-12-31'; d = addDays(d, 1)) ((full += monthly(d).expectedMin), (counted += tg(d).expectedMin))
    expect(full).toBe(160 * 60)
    // 1–8 December hold 6 of the 23 workdays: 9600 / 23 = 417.4, so 418 each (the first ones round up).
    expect(counted).toBe(9600 - 6 * 418)
  })
  it('agrees with the all-time balance for a range that starts earlier', () => {
    const worked = [sess(t(2026, 12, 9, 9), t(2026, 12, 9, 17), 1)]
    const sched8 = fromFirstSession(sched(), first, now)
    // Through Friday 18th: Wednesday 9th worked in full, then seven more workdays with nothing tracked.
    expect(rangeStats('30d', worked, sched8, S, now, null).balance).toBe(totalBalance(worked, sched(), S, now, first))
    expect(totalBalance(worked, sched(), S, now, first)).toBe(-7 * 480)
  })
  it('without any session, starts today', () => {
    const none = fromFirstSession(sched(), null, now)
    expect(none('2026-12-18').expectedMin).toBe(0)
    expect(none('2026-12-21').expectedMin).toBe(480)
  })
})
