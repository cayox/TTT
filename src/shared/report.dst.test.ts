// Daylight saving time only shows in a zone that has it: run this file in Berlin, whatever the machine's zone.
const previousTZ = process.env.TZ
process.env.TZ = 'Europe/Berlin'

import { afterAll, describe, expect, it } from 'vitest'
import { buildMonthReport } from './report'
import { makeTargets, workedMinutesByDay } from './time'
import { formatClock } from './format'
import { DEFAULT_SETTINGS, type Session } from './types'

afterAll(() => {
  if (previousTZ === undefined) delete process.env.TZ
  else process.env.TZ = previousTZ
})

const schedule = [480, 480, 480, 480, 480, 0, 0]
const s = (id: number, startTs: number, endTs: number | null): Session => ({ id, startTs, endTs, source: 'manual', note: '', projectId: null })
const utc = (m: number, d: number, h: number, mi = 0): number => Date.UTC(2026, m, d, h, mi)
const report = (month: number, sessions: Session[], settings: Partial<typeof DEFAULT_SETTINGS> = {}) =>
  buildMonthReport({
    year: 2026,
    month,
    sessions,
    targets: makeTargets({ schedule, overrides: [], settings: DEFAULT_SETTINGS, monthlyMin: 0 }),
    overrides: [],
    schedule,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    projects: [],
    balanceAtEnd: 0,
    now: utc(11, 1, 12)
  })

describe('timesheet on DST days (Europe/Berlin)', () => {
  it('counts the 25-hour day by its real length', () => {
    // Saturday 24 October 22:00 CEST to Sunday 25th 06:00 CET: 9 hours, 7 of them on the 25th.
    const r = report(9, [s(1, utc(9, 24, 20), utc(9, 25, 5))])
    expect([r.days[23].trackedMin, r.days[24].trackedMin]).toEqual([120, 420])
    expect(r.days[24].segments[0]).toMatchObject({ startTs: utc(9, 24, 22), endTs: utc(9, 25, 5) })
  })
  it('counts the 23-hour day by its real length', () => {
    // Saturday 28 March 22:00 CET to Sunday 29th 06:00 CEST: 7 hours, 5 of them on the 29th.
    const r = report(2, [s(1, utc(2, 28, 21), utc(2, 29, 4))])
    expect([r.days[27].trackedMin, r.days[28].trackedMin]).toEqual([120, 300])
  })
  it('takes the night shift’s missed break off the day it began, like the balance', () => {
    const sessions = [s(1, utc(9, 24, 20), utc(9, 25, 5))]
    const r = report(9, sessions, { deductBreaks: true })
    // 9 h without a break: 30 min off Saturday.
    expect([r.days[23].countedMin, r.days[24].countedMin]).toEqual([90, 420])
    const app = workedMinutesByDay(sessions, utc(11, 1, 12), { deductBreaks: true })
    expect([app['2026-10-24'], app['2026-10-25']]).toEqual([90, 420])
  })
  it('rounds to local quarter hours in the hour that happens twice', () => {
    // 02:10 CEST to 02:50 CET (100 min) rounds to 02:15 CEST – 02:45 CET: 90 min.
    const r = report(9, [s(1, utc(9, 25, 0, 10), utc(9, 25, 1, 50))], { exportRoundMin: 15 })
    const seg = r.days[24].segments[0]
    expect([seg.startTs, seg.endTs]).toEqual([utc(9, 25, 0, 15), utc(9, 25, 1, 45)])
    expect([formatClock(seg.startTs), formatClock(seg.endTs)]).toEqual(['02:15', '02:45'])
    expect(r.days[24].trackedMin).toBe(90)
  })
})
