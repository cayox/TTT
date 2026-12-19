import { describe, expect, it } from 'vitest'
import { buildMonthReport, whatsappText } from './report'
import { reportCsv, reportIcs, sessionsCsv } from './data'
import { formatDelta, formatDuration } from './format'
import { workedMinutesByDay } from './time'
import { DEFAULT_SETTINGS, type Session } from './types'
import { makeTargets } from './time'

const t = (d: number, h: number, mi = 0): number => new Date(2026, 8, d, h, mi).getTime() // September 2026
const s = (id: number, a: number, b: number | null, projectId: number | null = 1, note = ''): Session => ({
  id,
  startTs: a,
  endTs: b,
  source: 'manual',
  note,
  projectId
})
const projects = [
  { id: 1, name: 'General', color: 'brass' as const, archived: false },
  { id: 2, name: 'Client B', color: 'sage' as const, archived: false }
]
const schedule = [480, 480, 480, 480, 480, 0, 0]

const overrides = [{ date: '2026-09-03', kind: 'vacation' as const, expectedMinutes: null }]

function build(sessions: Session[], now = t(19, 18), monthlyMin = 0) {
  return buildMonthReport({
    year: 2026,
    month: 8,
    sessions,
    targets: makeTargets({ schedule, overrides, settings: DEFAULT_SETTINGS, monthlyMin }),
    overrides,
    settings: { ...DEFAULT_SETTINGS, exportName: ' Nico Päller ' },
    projects,
    balanceAtEnd: 75,
    now
  })
}

describe('buildMonthReport', () => {
  it('lists every day, splits overnight sessions and marks future days', () => {
    const r = build([s(1, t(1, 9), t(1, 17, 30)), s(2, t(2, 22), t(3, 1), 2)])
    expect(r.days).toHaveLength(30)
    expect(r.title).toBe('September 2026')
    expect(r.name).toBe('Nico Päller')
    const [d1, d2, d3] = r.days
    expect(d1).toMatchObject({ trackedMin: 510, expectedMin: 480, deltaMin: 30 })
    expect(d2.segments).toHaveLength(1)
    expect(d2.trackedMin).toBe(120)
    expect(d3).toMatchObject({ kind: 'vacation', credited: true, trackedMin: 60, countedMin: 480, deltaMin: 0 })
    expect(r.days[19]).toMatchObject({ date: '2026-09-20', future: true, expectedMin: 0 })
    expect(r.byProject).toEqual([
      { name: 'General', color: 'brass', minutes: 510 },
      { name: 'Client B', color: 'sage', minutes: 180 }
    ])
  })
})

describe('buildMonthReport ArbZG flags', () => {
  const sessions = [s(1, t(1, 13), t(1, 22)), s(2, t(2, 7), t(2, 15)), s(3, t(6, 12), t(6, 14)), s(4, t(5, 21), t(6, 1))]
  const report = (breakRules: boolean, isHoliday?: (d: string) => boolean) =>
    buildMonthReport({
      year: 2026,
      month: 8,
      sessions,
      targets: makeTargets({ schedule, overrides: [], settings: DEFAULT_SETTINGS, monthlyMin: 0 }),
      overrides: [],
      settings: { ...DEFAULT_SETTINGS, exportName: '', breakRules },
      projects,
      balanceAtEnd: 0,
      now: t(19, 18),
      isHoliday
    })
  it('flags short rest periods and Sunday work with the rules on', () => {
    const r = report(true)
    // 22:00 to 7:00 is 9 h of rest.
    expect(r.days[1].restIssue).toBe('Only 9:00 h rest before')
    expect(r.days.filter((d) => d.restIssue).map((d) => d.date)).toEqual(['2026-09-02'])
    // Sunday the 6th: from the Saturday shift past midnight and 12–14 (exactly 11 h of rest after it).
    expect(r.days[5]).toMatchObject({ date: '2026-09-06', restDayWork: 'sunday' })
    expect(r).toMatchObject({ restIssues: 1, restDayWork: 1 })
    expect(report(true, (d) => d === '2026-09-02').days[1].restDayWork).toBe('holiday')
  })
  it('flags nothing with the rules off', () => {
    const r = report(false)
    expect(r).toMatchObject({ restIssues: 0, restDayWork: 0 })
    expect(r.days.every((d) => d.restIssue === null && d.restDayWork === null)).toBe(true)
  })
})

describe('buildMonthReport break deduction per shift', () => {
  const report = (sessions: Session[], year: number, month: number, exportRoundMin = 0) =>
    buildMonthReport({
      year,
      month,
      sessions,
      targets: makeTargets({ schedule, overrides: [], settings: DEFAULT_SETTINGS, monthlyMin: 0 }),
      overrides: [],
      settings: { ...DEFAULT_SETTINGS, exportName: '', deductBreaks: true, breakRules: true, exportRoundMin },
      projects,
      balanceAtEnd: 0,
      now: new Date(2026, 11, 19, 12).getTime()
    })
  const at = (m: number, d: number, h: number, mi = 0): number => new Date(2026, m, d, h, mi).getTime()
  it("takes a night shift's missed break off the day it began, like the balance", () => {
    // Tuesday 15 September 22:00 to Wednesday 6:00, no break: 30 min off Tuesday (2 h → 1:30).
    const list = [s(1, at(8, 15, 22), at(8, 16, 6)), s(2, at(8, 17, 9), at(8, 17, 15, 30))]
    const r = report(list, 2026, 8)
    expect(r.days[14]).toMatchObject({ trackedMin: 120, deductedMin: 30, countedMin: 90, breakIssue: '30 min break missing' })
    expect(r.days[15]).toMatchObject({ trackedMin: 360, deductedMin: 0, countedMin: 360, breakIssue: null })
    // 6:30 on the 17th without a break: 30 min, but never below 6 h.
    expect(r.days[16]).toMatchObject({ trackedMin: 390, deductedMin: 30, countedMin: 360 })
    const app = workedMinutesByDay(list, 0, { deductBreaks: true })
    for (const d of r.days) expect(d.countedMin).toBe(app[d.date] ?? 0)
  })
  it("judges a shift across the month's end as a whole, in both months", () => {
    // Wednesday 30 September 23:00 to Thursday 1 October 7:00: 8 h, 30 min off the 30th (1 h → 0:30).
    const list = [s(1, at(8, 30, 23), at(9, 1, 7))]
    const sep = report(list, 2026, 8)
    const oct = report(list, 2026, 9)
    expect(sep.days[29]).toMatchObject({ trackedMin: 60, countedMin: 30 })
    expect(oct.days[0]).toMatchObject({ trackedMin: 420, countedMin: 420, deductedMin: 0 })
    const app = workedMinutesByDay(list, 0, { deductBreaks: true })
    expect([sep.days[29].countedMin, oct.days[0].countedMin]).toEqual([app['2026-09-30'], app['2026-10-01']])
  })
  it('judges the rounded times the sheet shows', () => {
    // 21:50–06:10 is 8:20 exact; at 30 min it shows 22:00–06:00. Either way 30 min come off the 15th.
    const list = [s(1, at(8, 15, 21, 50), at(8, 16, 6, 10))]
    const r = report(list, 2026, 8, 30)
    expect(r.days[14]).toMatchObject({ trackedMin: 120, deductedMin: 30, countedMin: 90 })
    expect(r.days[15]).toMatchObject({ trackedMin: 360, countedMin: 360 })
    expect(r.countedMin).toBe(r.days.reduce((a, d) => a + d.countedMin, 0))
  })
})

describe('buildMonthReport today', () => {
  it('leaves today out of +/− until its target is met, like the running balance', () => {
    // Tuesday 15th 8:00 worked (0), Wednesday 16th is today with 3 h of 8 h so far.
    const r = build([s(1, t(15, 9), t(15, 17)), s(2, t(16, 9), t(16, 12))], t(16, 12))
    expect(r.days[14]).toMatchObject({ countedMin: 480, deltaMin: 0, pendingMin: 0 })
    expect(r.days[15]).toMatchObject({ countedMin: 180, expectedMin: 480, deltaMin: 0, pendingMin: 300 })
    expect(r.pendingMin).toBe(300)
    // 1st–14th: 9 workdays of nothing (the 3rd is credited vacation), so −9 × 8 h; today adds nothing yet.
    expect(r.deltaMin).toBe(-9 * 480)
    expect(r.countedMin - r.expectedMin + r.pendingMin).toBe(r.deltaMin)
  })
  it('counts today once the target is met', () => {
    const r = build([s(1, t(16, 8), t(16, 17))], t(16, 17))
    expect(r.days[15]).toMatchObject({ countedMin: 540, deltaMin: 60, pendingMin: 0 })
    expect(r.pendingMin).toBe(0)
  })
})

describe('buildMonthReport with monthly hours', () => {
  it('targets the monthly hours, not the weekly schedule', () => {
    // September 2026 has 22 workdays; the schedule alone would ask for 176 h.
    const r = build([s(1, t(1, 9), t(1, 12))], t(30, 23), 30 * 60)
    expect(r.monthTargetMin).toBe(30 * 60)
    expect(r.expectedMin).toBe(30 * 60)
    expect(r.days[0].expectedMin).toBe(82) // 1800 / 22 = 81.8
    expect(r.days[5].expectedMin).toBe(0) // Sunday
  })
  it('shows the whole month while it is running, the days so far per day', () => {
    const r = build([], t(15, 12), 30 * 60)
    expect(r.monthTargetMin).toBe(30 * 60)
    expect(r.expectedMin).toBe(11 * 82) // the 11 workdays from the 1st to the 15th
  })
})

describe('whatsappText', () => {
  it('formats aligned day lines and totals with WhatsApp markup', () => {
    const text = whatsappText(build([s(1, t(1, 9), t(1, 17, 30)), s(2, t(2, 9), t(2, 12), 2)]))
    expect(text).toContain('*Timesheet September 2026*\n_Nico Päller_')
    expect(text).toContain('```\nTue 01  09:00–17:30   8:30   +0:30\nWed 02  09:00–12:00   3:00   −5:00\nThu 03  Vacation      8:00    0:00')
    expect(text).toContain('*Balance:* +1:15')
    expect(text).toContain('*By project*\n• General: 8:30\n• Client B: 3:00')
  })
  it('handles an empty month', () => {
    const text = whatsappText({ ...build([]), days: build([]).days.map((d) => ({ ...d, kind: null })) })
    expect(text).toContain('_Nothing tracked this month._')
    expect(text).not.toContain('By project')
  })
})

describe('report totals', () => {
  // Every weekday of September 2026 (22) with 7:59:30 worked: each row shows 8:00 (rounded per day, like the app).
  const days = [1, 2, 3, 4, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 28, 29, 30]
  const sessions = days.map((d, i) => s(i + 1, t(d, 9), t(d, 9) + (7 * 60 + 59.5) * 60000))
  const r = buildMonthReport({
    year: 2026,
    month: 8,
    sessions,
    targets: makeTargets({ schedule, overrides: [], settings: DEFAULT_SETTINGS, monthlyMin: 0 }),
    overrides: [],
    settings: { ...DEFAULT_SETTINGS, exportName: '' },
    projects,
    balanceAtEnd: 0,
    now: t(30, 23)
  })
  it('adds up what the rows show', () => {
    const shown = r.days.filter((d) => !d.future && (d.expectedMin > 0 || d.countedMin > 0)).map((d) => formatDuration(d.countedMin))
    expect(new Set(shown)).toEqual(new Set(['8:00']))
    expect(formatDuration(r.countedMin)).toBe(`${days.length * 8}:00`)
    expect(r.countedMin).toBe(r.days.reduce((a, d) => a + d.countedMin, 0))
    expect(formatDelta(r.deltaMin)).toBe('0:00')
  })
  it('counts each day like the app does', () => {
    const app = workedMinutesByDay(sessions, t(30, 23))
    for (const d of r.days) expect(d.countedMin).toBe(app[d.date] ?? 0)
  })
})

describe('report by project', () => {
  it('counts time two sessions share once, for the session that started first', () => {
    const r = build([s(1, t(1, 8), t(1, 12), 1), s(2, t(1, 11), t(1, 13), 2)])
    expect(r.days[0].trackedMin).toBe(300)
    expect(r.byProject).toEqual([
      { name: 'General', color: 'brass', minutes: 240 },
      { name: 'Client B', color: 'sage', minutes: 60 }
    ])
  })
})

describe('report exports', () => {
  it('neutralises CSV cells that a spreadsheet would run as a formula', () => {
    const evil = [
      s(1, t(1, 8), t(1, 9), 1, '=HYPERLINK("http://x","y")'),
      s(2, t(1, 10), t(1, 11), 1, '+1'),
      s(3, t(1, 12), t(1, 13), 1, '-2'),
      s(4, t(1, 14), t(1, 15), 1, '@SUM(A1)')
    ]
    const rows = reportCsv(build(evil)).split('\r\n')
    expect(rows[1]).toContain(`"'=HYPERLINK(""http://x"",""y"")"`)
    expect(rows[2].endsWith(",'+1")).toBe(true)
    expect(rows[3].endsWith(",'-2")).toBe(true)
    expect(rows[4].endsWith(",'@SUM(A1)")).toBe(true)
    expect(sessionsCsv(evil, projects, t(1, 16)).split('\r\n')[1]).toContain(`"'=HYPERLINK(`)
    // Numbers stay numbers.
    expect(rows[1]).toContain(',60,')
  })
  it('folds calendar lines at 75 octets without splitting a character', () => {
    const note = 'Überstunden für das Projekt mit sehr langem Namen und noch mehr Text, damit die Zeile lang wird — äöü'.repeat(2)
    const ics = reportIcs(build([s(1, t(1, 8), t(1, 9), 1, note)]))
    const lines = ics.split('\r\n')
    for (const l of lines) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75)
    const unfolded = ics.replace(/\r\n /g, '')
    expect(unfolded).toContain(`DESCRIPTION:${note.replace(/,/g, '\\,')}`)
  })
  it('gives sessions that round to the same times their own calendar ids', () => {
    // Two short sessions that both round to 08:00–08:15.
    const r = buildMonthReport({
      year: 2026,
      month: 8,
      sessions: [s(1, t(1, 8) + 60000, t(1, 8) + 14 * 60000), s(2, t(1, 8) + 2 * 60000, t(1, 8) + 13 * 60000)],
      targets: makeTargets({ schedule, overrides: [], settings: DEFAULT_SETTINGS, monthlyMin: 0 }),
      overrides: [],
      settings: { ...DEFAULT_SETTINGS, exportRoundMin: 15 },
      projects,
      balanceAtEnd: 0,
      now: t(30, 23)
    })
    const uids = reportIcs(r)
      .split('\r\n')
      .filter((l) => l.startsWith('UID:'))
    expect(uids).toHaveLength(2)
    expect(new Set(uids).size).toBe(2)
  })
})
