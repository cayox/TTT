import { describe, expect, it } from 'vitest'
import { openDb } from './db'
import { createRepos } from './db/repos'
import { createTargets } from './targets'
import { totalBalance } from '@shared/time'

const at = (d: number, h: number): number => new Date(2026, 0, d, h).getTime() // January 2026

function setup() {
  const r = createRepos(openDb(':memory:'))
  // Monday 5 and Wednesday 7 January worked in full; Tuesday 6 (Heilige Drei Könige in BW) not.
  r.sessions.add({ startTs: at(5, 9), endTs: at(5, 17), source: 'manual' })
  r.sessions.add({ startTs: at(7, 9), endTs: at(7, 17), source: 'manual' })
  const now = at(7, 18)
  const t = createTargets(r, () => now)
  const balance = (): number => {
    const i = t.statsInput()
    return totalBalance(i.sessions, i.targets, r.settings.get(), now, i.first)
  }
  return { r, t, balance }
}

describe('public holidays in targets and balance', () => {
  it('are off by default: a holiday without a marker is a normal workday', () => {
    const { t, balance } = setup()
    expect(t.targetsFor('2026-01-06', '2026-01-06')('2026-01-06')).toEqual({ expectedMin: 480, credited: false })
    expect(t.daysOff('2026-01-01', '2026-01-31')).toEqual([])
    expect(balance()).toBe(-480)
  })
  it('count like a marked holiday once a region is chosen', () => {
    const { r, t, balance } = setup()
    r.settings.set({ holidayRegion: 'BW' })
    expect(t.targetsFor('2026-01-06', '2026-01-06')('2026-01-06')).toEqual({ expectedMin: 480, credited: true })
    expect(t.daysOff('2026-01-01', '2026-01-31').map((o) => o.date)).toEqual(['2026-01-01', '2026-01-06'])
    expect(balance()).toBe(0)
    // Hamburg has no holiday on 6 January.
    r.settings.set({ holidayRegion: 'HH' })
    expect(balance()).toBe(-480)
  })
  it('follow creditKinds like a marked holiday', () => {
    const { r, t, balance } = setup()
    r.settings.set({ holidayRegion: 'BW', creditKinds: ['vacation', 'sick'] })
    // Not credited: a day off without a target, so nothing is owed and nothing credited.
    expect(t.targetsFor('2026-01-06', '2026-01-06')('2026-01-06')).toEqual({ expectedMin: 0, credited: false })
    expect(balance()).toBe(0)
  })
  it('give way to a marker of your own', () => {
    const { r, t, balance } = setup()
    r.settings.set({ holidayRegion: 'BW' })
    r.overrides.set({ date: '2026-01-06', kind: 'custom', expectedMinutes: 480 })
    expect(t.targetsFor('2026-01-06', '2026-01-06')('2026-01-06')).toEqual({ expectedMin: 480, credited: false })
    expect(balance()).toBe(-480)
    // The marker is all the database holds; the holiday is never written to it.
    expect(r.overrides.list('2026-01-01', '2026-01-31')).toEqual([{ date: '2026-01-06', kind: 'custom', expectedMinutes: 480 }])
  })
})

describe('days before the first session', () => {
  it('expect nothing, in every view that asks for targets', () => {
    const { t } = setup()
    // Friday 2 January lies before the first session on Monday 5th.
    expect(t.targetsFor('2026-01-02', '2026-01-02')('2026-01-02')).toEqual({ expectedMin: 0, credited: false })
    expect(t.statsInput().targets('2026-01-02')).toEqual({ expectedMin: 0, credited: false })
    expect(t.targetsFor('2026-01-05', '2026-01-05')('2026-01-05')).toEqual({ expectedMin: 480, credited: false })
  })
})
