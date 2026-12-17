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
