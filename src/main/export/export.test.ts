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
