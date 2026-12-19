import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  ShareMenu: vi.fn(),
  app: { getPath: () => '/tmp' },
  clipboard: { writeText: vi.fn() },
  dialog: {},
  shell: {}
}))

import { createExporter } from './index'
import { openDb } from '../db'
import { createRepos } from '../db/repos'
import { makeTargets } from '@shared/time'
import { createTargets } from '../targets'

const at = (d: number, h: number, m = 0): number => new Date(2026, 8, d, h, m).getTime() // September 2026

describe('timesheet text with rounded times', () => {
  it('moves the balance by the same rounded times as "This month"', () => {
    const r = createRepos(openDb(':memory:'))
    // 1 September is the first day ever tracked, so the balance at month end is this month's alone.
    for (const d of [1, 2, 3]) r.sessions.add({ startTs: at(d, 8, 20), endTs: at(d, 16, 5), source: 'manual' })
    r.settings.set({ exportRoundMin: 30 })
    const exporter = createExporter(r, () => {
      const overrides = r.overrides.list('2026-01-01', '2026-12-31')
      return {
        first: r.sessions.firstStart(),
        overrides,
        targets: makeTargets({ schedule: r.schedule.get(), overrides, settings: r.settings.get(), monthlyMin: 0 }),
        sessions: r.sessions.list(0, Date.now())
      }
    })
    const text = exporter.copyText(2026, 8)
    const thisMonth = /\*This month:\* (\S+)/.exec(text)![1]
    const balance = /\*Balance:\* (\S+)/.exec(text)![1]
    // 08:20–16:05 is 7:45 exactly but 08:30–16:00 = 7:30 on the sheet; Balance must not use the exact 7:45.
    expect(balance).toBe(thisMonth)
    expect(text).toContain('_Times rounded to 30 minutes._')
  })
})

describe('timesheet balance of a past month', () => {
  it('counts the last day of the month in full', () => {
    const r = createRepos(openDb(':memory:'))
    // Tuesday 29 September 8 h (0), Wednesday 30 September only 4 h (−4:00): the month is over, so it counts.
    r.sessions.add({ startTs: at(29, 9), endTs: at(29, 17), source: 'manual' })
    r.sessions.add({ startTs: at(30, 9), endTs: at(30, 13), source: 'manual' })
    const exporter = createExporter(r, () => {
      const overrides = r.overrides.list('2026-01-01', '2026-12-31')
      return {
        first: r.sessions.firstStart(),
        overrides,
        targets: makeTargets({ schedule: r.schedule.get(), overrides, settings: r.settings.get(), monthlyMin: 0 }),
        sessions: r.sessions.list(0, Date.now())
      }
    })
    const text = exporter.copyText(2026, 8)
    // The balance starts with the first session (the 29th); without the fix the 30th would read as in progress (0:00).
    expect(text).toContain('*Balance:* −4:00')
  })
})

describe('timesheet with a night shift and break deduction', () => {
  for (const exportRoundMin of [0, 15])
    it(`agrees with the balance${exportRoundMin ? ' with rounded times' : ''}`, () => {
      const r = createRepos(openDb(':memory:'))
      // From 1 September on, so the balance at month end is this month's alone.
      r.sessions.add({ startTs: at(1, 9), endTs: at(1, 17), source: 'manual' })
      r.sessions.add({ startTs: at(15, 21, 52), endTs: at(16, 6, 7), source: 'manual' })
      r.sessions.add({ startTs: at(30, 22, 3), endTs: new Date(2026, 9, 1, 5, 58).getTime(), source: 'manual' })
      r.settings.set({ deductBreaks: true, exportRoundMin })
      const exporter = createExporter(r, () => {
        const overrides = r.overrides.list('2026-01-01', '2026-12-31')
        return {
          first: r.sessions.firstStart(),
          overrides,
          targets: makeTargets({ schedule: r.schedule.get(), overrides, settings: r.settings.get(), monthlyMin: 0 }),
          sessions: r.sessions.list(0, Date.now())
        }
      })
      const text = exporter.copyText(2026, 8)
      const thisMonth = /\*This month:\* (\S+)/.exec(text)![1]
      expect(/\*Balance:\* (\S+)/.exec(text)![1]).toBe(thisMonth)
      // Each night loses its 30 min on the day it began: 2:08 (2:15 rounded) and 1:57 (2:00) less 0:30.
      expect(text).toContain(exportRoundMin ? 'Tue 15  21:45–00:00   1:45' : 'Tue 15  21:52–00:00   1:38')
      expect(text).toContain(exportRoundMin ? 'Wed 16  00:00–06:00   6:00' : 'Wed 16  00:00–06:07   6:07')
      expect(text).toContain(exportRoundMin ? 'Wed 30  22:00–00:00   1:30' : 'Wed 30  22:03–00:00   1:27')
    })
})

describe('timesheet rounded in the employer’s favour', () => {
  it('moves the balance by the same rounded times and lists the days as CSV', () => {
    const r = createRepos(openDb(':memory:'))
    // From 1 September on, so the balance at month end is this month's alone.
    for (const d of [1, 2, 3]) r.sessions.add({ startTs: at(d, 8, 20), endTs: at(d, 16, 5), source: 'manual' })
    r.overrides.set({ date: '2026-09-04', kind: 'vacation', expectedMinutes: null })
    r.settings.set({ exportRoundMin: 15, exportRounding: 'employer', csvFormat: 'semicolon' })
    const exporter = createExporter(r, () => {
      const overrides = r.overrides.list('2026-01-01', '2026-12-31')
      return {
        first: r.sessions.firstStart(),
        overrides,
        targets: makeTargets({ schedule: r.schedule.get(), overrides, settings: r.settings.get(), monthlyMin: 0 }),
        sessions: r.sessions.list(0, Date.now())
      }
    })
    const text = exporter.copyText(2026, 8)
    // 08:20–16:05 is 7:45 exactly; 08:30–16:00 = 7:30 on the sheet, three times −0:30 = −1:30.
    expect(text).toContain('Tue 01  08:30–16:00   7:30   −0:30')
    expect(text).toContain('_Times rounded to 15 minutes (start up, end down)._')
    expect(/\*This month:\* (\S+)/.exec(text)![1]).toBe(/\*Balance:\* (\S+)/.exec(text)![1])
    const rows = exporter.dailyCsvText(2026, 8).trimEnd().split('\r\n')
    expect(rows[1]).toBe('2026-09-01;Tue;;08:30;16:00;0;450;480;-30;7,50')
    expect(rows[4]).toBe('2026-09-04;Fri;Vacation;;;0;480;480;0;8,00')
    const total = rows[rows.length - 1].split(';')
    expect(total[0]).toBe('Total')
    // The difference column adds up to "This month" on the sheet.
    expect(Number(total[8])).toBe(rows.slice(1, -1).reduce((a, l) => a + Number(l.split(';')[8]), 0))
  })
})

describe('timesheet with public holidays', () => {
  it('shows and credits the region’s holidays like marked ones', () => {
    const r = createRepos(openDb(':memory:'))
    const jan = (d: number, h: number): number => new Date(2026, 0, d, h).getTime()
    // Monday 5 and Wednesday 7 January; Tuesday 6 is Heilige Drei Könige in Baden-Württemberg.
    r.sessions.add({ startTs: jan(5, 9), endTs: jan(5, 17), source: 'manual' })
    r.sessions.add({ startTs: jan(7, 9), endTs: jan(7, 17), source: 'manual' })
    const exporter = createExporter(r, createTargets(r).statsInput)
    const before = exporter.dailyCsvText(2026, 0).split('\r\n')
    expect(before[6]).toBe('2026-01-06,Tue,,,,0,0,480,-480,0.00')
    r.settings.set({ holidayRegion: 'BW' })
    const rows = exporter.dailyCsvText(2026, 0).split('\r\n')
    // New Year's Day is shown, but lies before the first session: nothing is due or credited there.
    expect(rows[1]).toBe('2026-01-01,Thu,Holiday,,,0,0,0,0,0.00')
    expect(rows[6]).toBe('2026-01-06,Tue,Holiday,,,0,480,480,0,8.00')
    expect(exporter.copyText(2026, 0)).toContain('Tue 06  Holiday')
  })
})
