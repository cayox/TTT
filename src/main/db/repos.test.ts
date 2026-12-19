import { beforeEach, describe, expect, it } from 'vitest'
import { openDb } from './index'
import { createRepos, type Repos } from './repos'
import { DEFAULT_SCHEDULE, DEFAULT_SETTINGS } from '@shared/types'
import { SessionError } from '@shared/validate'

let r: Repos
beforeEach(() => {
  r = createRepos(openDb(':memory:'))
})

describe('sessions', () => {
  it('start/stop/current', () => {
    expect(r.sessions.current()).toBeNull()
    const s = r.sessions.start('manual', 1000)
    expect(r.sessions.start('wifi', 2000).id).toBe(s.id)
    expect(r.sessions.current()?.endTs).toBeNull()
    expect(r.sessions.stop(5000)).toMatchObject({ startTs: 1000, endTs: 5000 })
    expect(r.sessions.current()).toBeNull()
    expect(r.sessions.stop()).toBeNull()
  })
  it('removes a session that would end at or before its start instead of storing an empty one', () => {
    r.sessions.start('manual', 5000)
    expect(r.sessions.stop(5000)).toBeNull()
    expect(r.sessions.current()).toBeNull()
    expect(r.sessions.list(0, 10000)).toEqual([])
    r.sessions.start('manual', 6000)
    expect(r.sessions.stop(4000)).toBeNull()
    expect(r.sessions.list(0, 10000)).toEqual([])
  })
  it('list overlaps range, add/update/remove/firstStart', () => {
    expect(r.sessions.firstStart()).toBeNull()
    const a = r.sessions.add({ startTs: 100, endTs: 200, source: 'manual', note: 'a' })
    r.sessions.add({ startTs: 300, endTs: 400, source: 'wifi', note: '' })
    r.sessions.add({ startTs: 500, endTs: null, source: 'manual', note: '' })
    expect(r.sessions.list(150, 350).map((s) => s.startTs)).toEqual([100, 300])
    expect(r.sessions.list(450, 600).map((s) => s.startTs)).toEqual([500])
    expect(r.sessions.firstStart()).toBe(100)
    expect(r.sessions.update(a.id, { note: 'x', endTs: 250 })).toMatchObject({ note: 'x', endTs: 250 })
    r.sessions.remove(a.id)
    expect(r.sessions.firstStart()).toBe(300)
  })
})

describe('schedule/overrides/settings', () => {
  it('schedule defaults and set', () => {
    expect(r.schedule.get()).toEqual(DEFAULT_SCHEDULE)
    r.schedule.set([1, 2, 3, 4, 5, 6, 7])
    expect(r.schedule.get()).toEqual([1, 2, 3, 4, 5, 6, 7])
  })
  it('overrides', () => {
    r.overrides.set({ date: '2026-01-02', kind: 'vacation', expectedMinutes: null })
    r.overrides.set({ date: '2026-01-05', kind: 'custom', expectedMinutes: 120 })
    r.overrides.set({ date: '2026-01-02', kind: 'sick', expectedMinutes: null })
    expect(r.overrides.list('2026-01-01', '2026-01-04')).toEqual([{ date: '2026-01-02', kind: 'sick', expectedMinutes: null }])
    r.overrides.remove('2026-01-02')
    expect(r.overrides.list('2026-01-01', '2026-01-31')).toHaveLength(1)
  })
  it('refuses day markers with an impossible date, an unknown kind or minutes out of range', () => {
    expect(() => r.overrides.set({ date: '2026-13-45', kind: 'sick', expectedMinutes: null })).toThrow(/not a date/)
    expect(() => r.overrides.set({ date: '2026-02-30', kind: 'sick', expectedMinutes: null })).toThrow(/not a date/)
    expect(() => r.overrides.set({ date: '2026-02-03', kind: 'party' as 'sick', expectedMinutes: null })).toThrow(/kind/)
    expect(() => r.overrides.set({ date: '2026-02-03', kind: 'custom', expectedMinutes: -600 })).toThrow(/minutes/)
    expect(() => r.overrides.set({ date: '2026-02-03', kind: 'custom', expectedMinutes: 1441 })).toThrow(/minutes/)
    expect(r.overrides.list('0000-01-01', '9999-12-31')).toEqual([])
    r.overrides.set({ date: '2028-02-29', kind: 'custom', expectedMinutes: 0 })
    expect(r.overrides.list('2028-02-29', '2028-02-29')).toHaveLength(1)
  })
  it('applies a stretch of days off in one go, all or nothing', () => {
    r.overrides.set({ date: '2027-03-01', kind: 'custom', expectedMinutes: 240 })
    const days = ['2027-03-01', '2027-03-02', '2027-03-03'].map((date) => ({ date, kind: 'vacation' as const, expectedMinutes: null }))
    r.overrides.apply({ set: days, remove: [] })
    expect(r.overrides.list('2027-03-01', '2027-03-31')).toEqual(days)
    // Undo: the custom day comes back, the others go.
    r.overrides.apply({ set: [{ date: '2027-03-01', kind: 'custom', expectedMinutes: 240 }], remove: ['2027-03-02', '2027-03-03'] })
    expect(r.overrides.list('2027-03-01', '2027-03-31')).toEqual([{ date: '2027-03-01', kind: 'custom', expectedMinutes: 240 }])
    // One bad day refuses the whole batch.
    expect(() =>
      r.overrides.apply({
        set: [
          { date: '2027-03-02', kind: 'sick', expectedMinutes: null },
          { date: '2027-02-30', kind: 'sick', expectedMinutes: null }
        ],
        remove: ['2027-03-01']
      })
    ).toThrow(/2027-02-30/)
    expect(r.overrides.list('2027-03-01', '2027-03-31')).toHaveLength(1)
  })
  it('settings merge', () => {
    expect(r.settings.get()).toEqual(DEFAULT_SETTINGS)
    r.settings.set({ theme: 'dark', workSsids: ['x'] })
    expect(r.settings.get()).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', workSsids: ['x'] })
  })
})

describe('projects', () => {
  it('seeds General and assigns new sessions to the default project', () => {
    const [general] = r.projects.list()
    expect(general).toMatchObject({ name: 'General', color: 'brass', archived: false })
    expect(r.sessions.start('manual', 1000).projectId).toBe(general.id)
    r.sessions.stop(2000)
    const b = r.projects.add({ name: ' Client B ', color: 'sage' })
    expect(b.name).toBe('Client B')
    r.settings.set({ defaultProjectId: b.id })
    expect(r.sessions.start('manual', 3000).projectId).toBe(b.id)
    r.sessions.stop(4000)
    expect(r.sessions.start('manual', 5000, general.id).projectId).toBe(general.id)
  })
  it('falls back when the default is archived and maps SSIDs case-insensitively', () => {
    const [general] = r.projects.list()
    const b = r.projects.add({ name: 'B', color: 'teal' })
    r.settings.set({ defaultProjectId: b.id, ssidProjects: { 'Office-5G': general.id } })
    expect(r.projects.forSsid('office-5g')).toBe(general.id)
    expect(r.projects.forSsid('Cafe')).toBe(b.id)
    r.projects.update(b.id, { archived: true })
    expect(r.projects.defaultId()).toBe(general.id)
    expect(r.projects.list(false).map((p) => p.id)).toEqual([general.id])
  })
  it('usage counts sessions; delete unassigns them', () => {
    const b = r.projects.add({ name: 'B', color: 'plum' })
    const s = r.sessions.add({ startTs: 1, endTs: 2, source: 'manual', projectId: b.id })
    expect(r.projects.usage()[b.id]).toBe(1)
    r.projects.remove(b.id)
    expect(r.sessions.list(0, 10).find((x) => x.id === s.id)?.projectId).toBeNull()
  })
})

describe('monthly hours upgrade', () => {
  // Old installs stored keys that today's settings no longer accept.
  const raw = (key: string, value: unknown): void => {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
  }
  let db: ReturnType<typeof openDb>
  beforeEach(() => {
    db = openDb(':memory:')
    r = createRepos(db)
  })
  it('moves one total to the default project and drops the old keys', () => {
    const extra = r.projects.add({ name: 'Side', color: 'sage' })
    raw('monthlyHoursMin', 1800)
    raw('monthlyHoursByProject', false)
    raw('projectMonthlyMin', { [String(extra.id)]: 600 })
    r.settings.upgradeMonthlyHours()
    const def = r.projects.defaultId()!
    expect(r.settings.get().projectHours).toEqual({ [String(def)]: [{ from: null, min: 1800 }] })
    expect(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'monthlyHours%'").get()).toEqual({ n: 0 })
  })
  it('keeps hours that were already per project', () => {
    raw('monthlyHoursByProject', true)
    raw('projectMonthlyMin', { '1': 600 })
    r.settings.upgradeMonthlyHours()
    expect(r.settings.get().projectHours).toEqual({ '1': [{ from: null, min: 600 }] })
    expect(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'projectMonthlyMin'").get()).toEqual({ n: 0 })
  })
  it('saves and cleans up a history', () => {
    r.settings.set({
      projectHours: {
        '1': [
          { from: '2027-03', min: 2400 },
          { from: null, min: 1800 }
        ]
      }
    })
    expect(r.settings.get().projectHours['1']).toEqual([
      { from: null, min: 1800 },
      { from: '2027-03', min: 2400 }
    ])
    expect(() => r.settings.set({ projectHours: { '1': [{ from: '2027-13', min: 60 }] } })).toThrow()
  })
})

describe('export settings', () => {
  it('default to nearest rounding and commas, and refuse unknown values', () => {
    expect(r.settings.get()).toMatchObject({ exportRounding: 'nearest', csvFormat: 'comma' })
    r.settings.set({ exportRounding: 'employer', csvFormat: 'semicolon' })
    expect(r.settings.get()).toMatchObject({ exportRounding: 'employer', csvFormat: 'semicolon' })
    expect(() => r.settings.set({ exportRounding: 'up' as never })).toThrow()
    expect(() => r.settings.set({ csvFormat: 'tab' as never })).toThrow()
  })
})

describe('rounded tracking', () => {
  it('accepts a stop up to one interval ahead only while rounding is on', () => {
    const now = Date.now()
    const s = { startTs: now - 3600000, endTs: now + 10 * 60000, source: 'manual' as const }
    expect(() => r.sessions.add(s)).toThrow(/future/)
    r.settings.set({ trackRounding: 'up', timeStep: 15 })
    expect(r.sessions.add(s).endTs).toBe(s.endTs)
    expect(r.sessions.lastEnd()).toBe(s.endTs)
  })
})

describe('the schema constraints (migration 6)', () => {
  it('never reach the user as raw SQLite errors on the paths that could hit them', () => {
    const running = r.sessions.start('manual', 10000)
    // Starting again returns the running session instead of a second one.
    expect(r.sessions.start('wifi', 20000).id).toBe(running.id)
    // A second running session is refused before the unique index sees it.
    expect(() => r.sessions.add({ startTs: 1000, endTs: null, source: 'manual' })).toThrow(SessionError)
    r.sessions.stop(70000)
    const done = r.sessions.add({ startTs: 100000, endTs: 200000, source: 'manual' })
    // Editing a session to end at or before its start is refused, and the row stays as it was.
    expect(() => r.sessions.update(done.id, { endTs: 100000 })).toThrow(/end must be after the start/)
    expect(() => r.sessions.update(done.id, { endTs: 50000 })).toThrow(SessionError)
    expect(r.sessions.list(0, 300000).find((s) => s.id === done.id)?.endTs).toBe(200000)
    // Reopening a finished session while another runs is refused.
    r.sessions.start('manual', 300000)
    expect(() => r.sessions.update(done.id, { endTs: null })).toThrow(/already running/)
  })
  it('turn a write that slips past the checks into a SessionError', () => {
    const s = r.sessions.add({ startTs: 1000, endTs: 2000, source: 'manual' })
    // Only the source changes, so the time checks are skipped and the CHECK constraint answers.
    expect(() => r.sessions.update(s.id, { source: 'calendar' as 'manual' })).toThrow(SessionError)
    expect(r.sessions.list(0, 3000)[0].source).toBe('manual')
  })
})
