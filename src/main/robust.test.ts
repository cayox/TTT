import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAwayWatcher, type AwayDeps } from './away'
import { currentStretch, dueReminders, restReminder } from './coach'
import { parseTttUrl } from './url'
import { openDb } from './db'
import { createRepos } from './db/repos'
import { backup, dailyBackup, integrity, KEEP_DAILY, listBackups, prune } from './db/backup'
import { DEFAULT_SETTINGS, type Session } from '@shared/types'

const M = 60000
const H = 60 * M

function away(over: Partial<AwayDeps> & { session?: Session | null } = {}) {
  let now = 10 * H
  let idle = 0
  let cur: Session | null = over.session === undefined ? { id: 1, startTs: 8 * H, endTs: null, source: 'manual', note: '', projectId: 3 } : over.session
  const calls: string[] = []
  const deps: AwayDeps = {
    now: () => now,
    idleSeconds: () => idle,
    current: () => cur,
    idleMinutes: () => 15,
    maxSessionHours: () => 12,
    ask: vi.fn(async () => Promise.resolve('dropContinue' as const)),
    stopAt: (ts) => {
      calls.push(`stop@${ts / M}`)
      if (cur) cur = { ...cur, endTs: ts }
    },
    resumeAt: (ts) => void calls.push(`resume@${ts / M}`),
    onForgotten: (e) => void calls.push(`forgotten:${e.kind}`),
    ...over
  }
  const w = createAwayWatcher(deps)
  return {
    w,
    deps,
    calls,
    set: (n: number, i: number) => {
      now = n
      idle = i
    },
    stopped: () => cur?.endTs
  }
}

describe('away watcher', () => {
  it('asks once you are back after being idle, and removes the time on request', async () => {
    const a = away()
    a.set(12 * H, 20 * 60) // idle since 11:40
    a.w.tick()
    expect(a.deps.ask).not.toHaveBeenCalled()
    a.set(12 * H + 30 * M, 5) // back at 12:29:55
    a.w.tick()
    await vi.waitFor(() => expect(a.calls).toEqual([`stop@${11 * 60 + 40}`, `resume@${12 * 60 + 30 - 5 / 60}`]))
    expect(a.deps.ask).toHaveBeenCalledWith(expect.objectContaining({ from: 11 * H + 40 * M }))
  })
  it('ignores short absences', () => {
    const a = away()
    a.set(12 * H, 5 * 60)
    a.w.tick()
    a.set(12 * H + M, 0)
    a.w.tick()
    expect(a.deps.ask).not.toHaveBeenCalled()
  })
  it('treats sleep as away, but forgets a short nap', async () => {
    const a = away()
    a.w.suspended(11 * H)
    a.set(11 * H + 5 * M, 0)
    a.w.resumed()
    a.w.tick()
    expect(a.deps.ask).not.toHaveBeenCalled()
    a.w.suspended(12 * H)
    a.set(13 * H, 0)
    a.w.resumed()
    a.w.tick()
    await vi.waitFor(() => expect(a.deps.ask).toHaveBeenCalledWith(expect.objectContaining({ from: 12 * H })))
  })
  it('keeps the time when you say it was work', async () => {
    const a = away({ ask: vi.fn(async () => Promise.resolve('keep' as const)) })
    a.set(12 * H, 20 * 60)
    a.w.tick()
    a.set(12 * H + 30 * M, 0)
    a.w.tick()
    await vi.waitFor(() => expect(a.deps.ask).toHaveBeenCalled())
    expect(a.calls).toEqual([])
  })
  it('stops a forgotten session at the last input when you are away', () => {
    const a = away()
    a.set(20 * H + M, 2 * 3600) // 12 h after start, idle for 2 h
    a.w.tick()
    expect(a.calls).toEqual([`stop@${18 * 60 + 1}`, 'forgotten:stopped'])
  })
  it('with asking off, ends a session forgotten overnight when the Mac went to sleep', () => {
    // Started at 8:00, asleep from 12:00 until 7:00 the next morning (23 h of session by then).
    const a = away({ idleMinutes: () => 0 })
    a.w.suspended(12 * H)
    a.set(31 * H, 0)
    a.w.resumed()
    a.w.tick()
    expect(a.deps.ask).not.toHaveBeenCalled()
    expect(a.calls).toEqual([`stop@${12 * 60}`, 'forgotten:stopped'])
    expect(a.stopped()).toBe(12 * H)
  })
  it('with asking off, leaves shorter sleeps alone', () => {
    // A 20 min nap is forgotten on waking; a 2 h sleep in a session under 12 h is not asked about either.
    const a = away({ idleMinutes: () => 0 })
    a.w.suspended(10 * H)
    a.set(10 * H + 20 * M, 0)
    a.w.resumed()
    expect(a.w.away).toBeNull()
    a.w.suspended(11 * H)
    a.set(13 * H, 0)
    a.w.resumed()
    a.w.tick()
    expect(a.calls).toEqual([])
    expect(a.w.away).toBeNull()
  })
  it('only warns about a long session while you are at the Mac, once', () => {
    const a = away()
    a.set(20 * H + M, 10)
    a.w.tick()
    a.set(20 * H + 2 * M, 10)
    a.w.tick()
    expect(a.calls).toEqual(['forgotten:long'])
  })
})

describe('coach', () => {
  const at = (h: number, m = 0): number => h * H + m * M
  it('measures the current stretch since the last real break', () => {
    const work = [
      { a: at(8), b: at(10) },
      { a: at(10, 5), b: at(12) },
      { a: at(12, 30), b: at(14) }
    ]
    expect(currentStretch(work, at(14))).toBe(90)
    expect(currentStretch(work, at(16))).toBe(0) // not working right now
  })
  it('reminds about the target and due breaks', () => {
    const keys = (work: { a: number; b: number }[], now: number) =>
      dueReminders({ now, work, running: true, expectedMin: 480, credited: false, breakRules: true }).map((r) => r.key)
    expect(keys([{ a: at(8), b: at(13, 50) }], at(13, 50))).toEqual(['stretch'])
    expect(keys([{ a: at(8), b: at(14, 5) }], at(14, 5))).toEqual(['stretch', 'b30'])
    expect(
      keys(
        [
          { a: at(8), b: at(12) },
          { a: at(12, 30), b: at(17) }
        ],
        at(17)
      )
    ).toEqual(['target'])
    expect(dueReminders({ now: at(17), work: [{ a: at(8), b: at(17) }], running: false, expectedMin: 480, credited: false, breakRules: true })).toEqual([])
  })
  it('warns 15 min before 6 h and 9 h while the required break is missing', () => {
    const keys = (work: { a: number; b: number }[], now: number) =>
      dueReminders({ now, work, running: true, expectedMin: 0, credited: false, breakRules: true }).map((r) => r.key)
    // 20 min break: counts, but is not the 30 min that 6 h need.
    const w30 = (end: number) => [
      { a: at(8), b: at(11) },
      { a: at(11, 20), b: end }
    ]
    expect(keys(w30(at(14, 0)), at(14, 0))).toEqual([]) // 5:40 worked
    expect(keys(w30(at(14, 10)), at(14, 10))).toEqual(['b30soon']) // 5:50
    expect(dueReminders({ now: at(14, 10), work: w30(at(14, 10)), running: true, expectedMin: 0, credited: false, breakRules: true })[0].title).toBe(
      'Break due in 10 minutes'
    )
    expect(keys(w30(at(14, 25)), at(14, 25))).toEqual(['b30']) // 6:05: the at-threshold one
    // No counted break at all: the stretch reminder covers the heads-up.
    expect(keys([{ a: at(8), b: at(13, 50) }], at(13, 50))).toEqual(['stretch'])
    // 30 min taken: none before 6 h; 8:50 worked with only 30 min: heads-up for 45.
    const w45 = (end: number) => [
      { a: at(7), b: at(11) },
      { a: at(11, 30), b: end }
    ]
    expect(keys(w45(at(16, 20)), at(16, 20))).toEqual(['b45soon'])
    expect(keys(w45(at(16, 35)), at(16, 35))).toEqual(['b45'])
    // 45 min taken: nothing due before 9 h.
    expect(
      keys(
        [
          { a: at(7), b: at(11) },
          { a: at(11, 45), b: at(16, 35) }
        ],
        at(16, 35)
      )
    ).toEqual([])
    // 15 min before the 10 h limit (9:45 worked, breaks done).
    const w10 = (end: number) => [
      { a: at(7), b: at(11) },
      { a: at(11, 45), b: end }
    ]
    expect(keys(w10(at(17, 25)), at(17, 25))).toEqual([])
    expect(keys(w10(at(17, 30)), at(17, 30))).toEqual(['max'])
  })
  it('flags a start less than 11 h after the previous working day ended', () => {
    // Local times: the rule depends on local days.
    const day = new Date(2026, 10, 3).getTime()
    const lt = (h: number): number => day + h * H
    const run = (startTs: number) => ({ startTs, endTs: null })
    const yesterday = { startTs: lt(-24 + 14), endTs: lt(-24 + 22) }
    const r = restReminder(run(lt(7)), [yesterday])
    expect(r?.key).toBe('rest')
    expect(r?.body).toMatch(/^Only 9 ?h.* since you stopped yesterday\. The law asks for 11 hours of rest between working days\.$/)
    expect(restReminder(run(lt(9)), [yesterday])).toBeNull() // exactly 11 h
    // Resuming after lunch is not a new day.
    expect(restReminder(run(lt(13)), [yesterday, { startTs: lt(7), endTs: lt(12) }])).toBeNull()
    // A late shift past midnight: stopped at 2:00 today.
    const r2 = restReminder(run(lt(8)), [{ startTs: lt(-24 + 20), endTs: lt(2) }])
    expect(r2?.body).toMatch(/^Only 6 ?h.* since you stopped at /)
    expect(restReminder(run(lt(8)), [])).toBeNull()
  })
})

describe('ttt:// links', () => {
  it('parses the supported actions', () => {
    expect(parseTttUrl('ttt://start?project=Acme%20GmbH')).toEqual({ kind: 'start', project: 'Acme GmbH' })
    expect(parseTttUrl('ttt://start')).toEqual({ kind: 'start', project: null })
    expect(parseTttUrl('ttt://pause')).toEqual({ kind: 'pause' })
    expect(parseTttUrl('ttt://toggle')).toEqual({ kind: 'toggle' })
    expect(parseTttUrl('ttt://open?page=history')).toEqual({ kind: 'open', page: 'history' })
    expect(parseTttUrl('ttt://open?page=nope')).toEqual({ kind: 'open', page: null })
    expect(parseTttUrl('https://start')).toBeNull()
    expect(parseTttUrl('ttt://format-disk')).toBeNull()
  })
})

describe('repos validation', () => {
  it('refuses overlapping and backwards sessions', () => {
    const r = createRepos(openDb(':memory:'))
    const now = Date.now()
    const a = r.sessions.add({ startTs: now - 5 * H, endTs: now - 3 * H, source: 'manual' })
    expect(() => r.sessions.add({ startTs: now - 4 * H, endTs: now - 2 * H, source: 'manual' })).toThrow(/overlaps/)
    expect(() => r.sessions.update(a.id, { endTs: now - 6 * H })).toThrow(/after the start/)
    r.sessions.start('manual', now - H)
    expect(() => r.sessions.add({ startTs: now - 30 * M, endTs: null, source: 'manual' })).toThrow(/already running|overlaps/)
    // Changing only the project skips the time checks.
    expect(r.sessions.update(a.id, { note: 'ok' })?.note).toBe('ok')
  })
  it('refuses invalid settings and saves nothing', () => {
    const r = createRepos(openDb(':memory:'))
    expect(() => r.settings.set({ graceMinutes: 5, theme: 'neon' as never })).toThrow(/theme/)
    expect(r.settings.get().graceMinutes).toBe(DEFAULT_SETTINGS.graceMinutes)
    r.settings.set({ idleMinutes: 30 })
    expect(r.settings.get().idleMinutes).toBe(30)
  })
})

describe('backups', () => {
  it('writes a restorable snapshot, one daily per day, and prunes old ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ttt-backup-'))
    const db = openDb(':memory:')
    createRepos(db).projects.add({ name: 'Snap', color: 'teal' })
    const day = new Date(2026, 10, 2).getTime()
    expect(dailyBackup(db, dir, day)).toMatch(/daily-2026-11-02\.db$/)
    expect(dailyBackup(db, dir, day + H)).toBeNull()
    const copy = openDb(join(dir, 'daily-2026-11-02.db'))
    expect(
      createRepos(copy)
        .projects.list()
        .map((p) => p.name)
    ).toContain('Snap')
    expect(integrity(copy).ok).toBe(true)
    copy.close()

    for (let i = 0; i < KEEP_DAILY + 3; i++) {
      const f = join(dir, `daily-2025-01-${String(i + 1).padStart(2, '0')}.db`)
      writeFileSync(f, '')
      utimesSync(f, new Date(2025, 0, i + 1), new Date(2025, 0, i + 1))
    }
    prune(dir)
    expect(listBackups(dir).filter((b) => b.kind === 'daily')).toHaveLength(KEEP_DAILY)
    expect(readdirSync(dir)).toContain('daily-2026-11-02.db')
    expect(backup(db, dir, 'manual', day)).toMatch(/manual-2026-11-02-\d{6}\.db$/)
  })
})
