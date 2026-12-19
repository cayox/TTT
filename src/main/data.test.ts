import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { getVersion: () => '0.5.0-test', relaunch: vi.fn(), exit: vi.fn() },
  dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
  shell: { openPath: vi.fn() }
}))
vi.mock('electron', () => electron)

import { createDataTools } from './data'
import { openDb, type DB } from './db'
import { createRepos, type Repos } from './db/repos'
import { backup, listBackups } from './db/backup'
import { replaceAll } from './db/replace'
import type { DataDump } from '@shared/data'
import type { ImportResult, Session } from '@shared/types'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ttt-data-'))
  vi.clearAllMocks()
  electron.dialog.showMessageBox.mockResolvedValue({ response: 0 })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const H = 3600000
/** Midnight a few days ago, so every session lies in the past. */
const day = (n: number): number => {
  const d = new Date(Date.now() - n * 864e5)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** A TTT on a database file of its own, with the data tools wired like in index.ts. */
function setup(name: string) {
  const dbFile = join(dir, `${name}.db`)
  const backupDir = join(dir, `${name}-backups`)
  const db = openDb(dbFile, { backupDir })
  const r = createRepos(db)
  let saved = ''
  const tools = createDataTools({
    db,
    repos: r,
    dbFile,
    backupDir,
    saveText: async (_p, _t, _n, _e, text) => {
      saved = text
      return Promise.resolve('saved')
    },
    onReplaced: vi.fn()
  })
  return { db, r, dbFile, backupDir, tools, exported: () => saved }
}

/** Imports `text` as if it were picked in the open dialog. */
async function importText(tools: ReturnType<typeof setup>['tools'], text: string): Promise<false | ImportResult> {
  const file = join(dir, `import-${Math.random().toString(36).slice(2)}.json`)
  writeFileSync(file, text)
  electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  return tools.importJson(null)
}

/** Everything that an import replaces. */
function snapshot(r: Repos) {
  const { launchAtLogin: _l, autoCheckUpdates: _a, skippedUpdate: _s, onboarded: _o, globalShortcut: _g, ...settings } = r.settings.get()
  return {
    sessions: r.sessions.list(0, Number.MAX_SAFE_INTEGER),
    projects: r.projects.list(),
    schedule: r.schedule.get(),
    overrides: r.overrides.list('0000-01-01', '9999-12-31'),
    settings
  }
}

function fill(r: Repos): void {
  const side = r.projects.add({ name: 'Side, Inc', color: 'teal' })
  r.sessions.add({ startTs: day(3) + 8 * H, endTs: day(3) + 12 * H, source: 'manual', note: 'Plan "Q1"' })
  r.sessions.add({ startTs: day(3) + 13 * H, endTs: day(3) + 17 * H, source: 'wifi', projectId: side.id })
  r.sessions.add({ startTs: day(2) + 9 * H, endTs: day(2) + 10 * H, source: 'manual', note: '=1+1' })
  r.schedule.set([420, 420, 420, 420, 300, 0, 0])
  r.overrides.set({ date: '2026-12-24', kind: 'holiday', expectedMinutes: null })
  r.overrides.set({ date: '2026-12-31', kind: 'custom', expectedMinutes: 240 })
  r.settings.set({
    theme: 'dark',
    exportName: 'N. P.',
    trackRounding: 'nearest',
    exportRounding: 'employer',
    csvFormat: 'semicolon',
    holidayRegion: 'BY-AUGSBURG',
    projectHours: {
      '1': [
        { from: null, min: 9600 },
        { from: '2026-11', min: 8000 }
      ],
      [String(side.id)]: [{ from: '2026-12', min: 600 }]
    }
  })
}

describe('export and import', () => {
  it('round-trips everything through a JSON export', async () => {
    const a = setup('a')
    fill(a.r)
    a.r.sessions.start('manual', Date.now() - H) // running while exported
    await a.tools.exportJson(null)
    const b = setup('b')
    b.r.sessions.add({ startTs: day(5) + 8 * H, endTs: day(5) + 9 * H, source: 'manual' })
    const res = await importText(b.tools, a.exported())
    expect(res).toMatchObject({ sessions: 4, projects: 2 })
    expect((res as ImportResult).rejectedSettings).toBeUndefined()
    expect((res as ImportResult).notes).toEqual([expect.stringMatching(/running when the file was exported/)])
    const want = snapshot(a.r)
    const got = snapshot(b.r)
    // The running session ends at the export time.
    const running = want.sessions.find((s) => s.endTs === null)!
    const ended = got.sessions.find((s) => s.id === running.id)!
    expect(ended.endTs).toBeGreaterThan(running.startTs)
    expect(got).toEqual({ ...want, sessions: want.sessions.map((s) => (s.id === running.id ? { ...s, endTs: ended.endTs } : s)) })
    // The data that was there before is in an import backup.
    expect(listBackups(b.backupDir).map((x) => x.kind)).toContain('import')
  })

  it('round-trips sessions longer than 24 hours, finished or running', async () => {
    // TTT can track this long: "forgotten session" off, or a long sleep kept as work.
    const a = setup('a')
    a.r.sessions.start('manual', day(6) + 8 * H)
    a.r.sessions.stop(day(4) + 18 * H)
    a.r.sessions.start('manual', day(2) + 8 * H) // still running at the export, for more than 24 hours
    await a.tools.exportJson(null)
    const b = setup('b')
    const res = (await importText(b.tools, a.exported())) as ImportResult
    expect(res).toMatchObject({ sessions: 2 })
    const got = snapshot(b.r).sessions
    expect(got[0]).toMatchObject({ startTs: day(6) + 8 * H, endTs: day(4) + 18 * H })
    expect(got[1].startTs).toBe(day(2) + 8 * H)
    expect(got[1].endTs).toBeGreaterThan(day(2) + 32 * H)
    // And it stays editable: a note, a shorter end, but not a longer one.
    const long = got[0]
    expect(b.r.sessions.update(long.id, { note: 'conference' })?.note).toBe('conference')
    expect(b.r.sessions.update(long.id, { endTs: day(4) + 17 * H })?.endTs).toBe(day(4) + 17 * H)
    expect(() => b.r.sessions.update(long.id, { endTs: day(4) + 19 * H })).toThrow(/only be made shorter/)
    // A new session typed in still has the 24-hour limit.
    expect(() => b.r.sessions.add({ startTs: day(9), endTs: day(7), source: 'manual' })).toThrow(/24 hours/)
  })

  it('imports an export from before monthly hours were per project', async () => {
    // As written by 0.4.0: one monthly total, no projectHours.
    const old = {
      app: 'TTT',
      format: 1,
      exportedAt: day(1),
      version: '0.4.0-beta.1',
      sessions: [{ id: 1, startTs: day(3) + 8 * H, endTs: day(3) + 16 * H, source: 'wifi', note: '', projectId: 1 }],
      projects: [{ id: 1, name: 'General', color: 'brass', archived: false }],
      schedule: [480, 480, 480, 480, 480, 0, 0],
      overrides: [],
      settings: { theme: 'light', monthlyHoursMin: 9600, monthlyHoursByProject: false, projectMonthlyMin: {}, defaultProjectId: 1 }
    }
    const b = setup('b')
    const res = await importText(b.tools, JSON.stringify(old))
    expect(res).toMatchObject({ sessions: 1, projects: 1 })
    // The old keys are upgraded, not reported as rejected.
    expect((res as ImportResult).rejectedSettings).toBeUndefined()
    expect(b.r.settings.get().projectHours).toEqual({ '1': [{ from: null, min: 9600 }] })
    expect(b.r.settings.get().theme).toBe('light')
    expect(b.db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'monthlyHours%' OR key = 'projectMonthlyMin'").get()).toEqual({ n: 0 })
  })

  it('reports settings it could not take and keeps the valid monthly hours', async () => {
    const a = setup('a')
    fill(a.r)
    await a.tools.exportJson(null)
    const dump = JSON.parse(a.exported()) as { settings: Record<string, unknown> & { projectHours: Record<string, unknown> } }
    dump.settings.theme = 'purple'
    dump.settings.timeStep = 7
    dump.settings.projectHours['9'] = [{ from: '2026-13', min: 60 }]
    dump.settings.launchAtLogin = 'yes' // belongs to the Mac, not reported
    const b = setup('b')
    const res = (await importText(b.tools, JSON.stringify(dump))) as ImportResult
    expect(res.rejectedSettings?.sort()).toEqual(['projectHours.9', 'theme', 'timeStep'])
    expect(b.r.settings.get().theme).toBe('system')
    expect(b.r.settings.get().projectHours).toEqual(a.r.settings.get().projectHours)
  })

  describe('refuses impossible data as a whole', () => {
    const base = () => ({
      app: 'TTT',
      format: 1,
      exportedAt: day(1),
      version: '0.5.0',
      sessions: [{ id: 1, startTs: day(3) + 8 * H, endTs: day(3) + 12 * H, source: 'manual', note: '', projectId: 1 }] as Partial<Session>[],
      projects: [{ id: 1, name: 'General', color: 'brass', archived: false }],
      schedule: [480, 480, 480, 480, 480, 0, 0],
      overrides: [{ date: '2026-12-24', kind: 'holiday', expectedMinutes: null }] as Record<string, unknown>[],
      settings: { theme: 'dark' }
    })
    const s = (id: number, startTs: number, endTs: number | null): Partial<Session> => ({ id, startTs, endTs, source: 'manual', note: '', projectId: 1 })
    const cases: [string, (d: ReturnType<typeof base>) => void, RegExp][] = [
      ['overlapping sessions', (d) => d.sessions.push(s(2, day(3) + 11 * H, day(3) + 13 * H)), /overlaps session 1/],
      ['a long session over another one', (d) => d.sessions.push(s(2, day(5), day(3) + 9 * H)), /overlaps/],
      ['a running session from 1970', (d) => d.sessions.push(s(2, 1000, null)), /before 2000/],
      ['a start far before the epoch', (d) => d.sessions.push(s(2, -8e15, day(3))), /before 2000/],
      ['a session in the future', (d) => d.sessions.push(s(2, Date.now() + 864e5, Date.now() + 865e5)), /future/],
      ['a running session that starts after the export', (d) => d.sessions.push(s(2, day(1) + H, null)), /starts after the export time/],
      ['an impossible date', (d) => d.overrides.push({ date: '2026-13-45', kind: 'sick', expectedMinutes: null }), /2026-13-45: .*not a date/],
      ['negative expected minutes', (d) => d.overrides.push({ date: '2026-12-01', kind: 'custom', expectedMinutes: -600 }), /expected minutes/],
      ['an unknown kind of day', (d) => d.overrides.push({ date: '2026-12-02', kind: 'party', expectedMinutes: null }), /unknown kind/],
      // The rules the database itself enforces since schema version 6.
      ['a session that ends where it starts', (d) => d.sessions.push(s(2, day(2) + 8 * H, day(2) + 8 * H)), /end must be after the start/],
      ['two running sessions', (d) => d.sessions.push(s(2, day(1) - 2 * H, null), s(3, day(1) - H, null)), /more than one session is running/],
      ['a schedule beyond 24 hours a day', (d) => (d.schedule[0] = 1441), /weekly schedule/]
    ]
    for (const [what, change, message] of cases)
      it(what, async () => {
        const b = setup('b')
        fill(b.r)
        const before = snapshot(b.r)
        const d = base()
        change(d)
        await expect(importText(b.tools, JSON.stringify(d))).rejects.toThrow(message)
        expect(snapshot(b.r)).toEqual(before)
        expect(listBackups(b.backupDir)).toEqual([])
      })
    it('rolls back a replace that the database refuses, even when the checks were skipped', () => {
      const b = setup('b')
      fill(b.r)
      const before = snapshot(b.r)
      const d = base() as unknown as DataDump
      d.sessions.push({ id: 2, startTs: day(2) + 8 * H, endTs: day(2) + 8 * H, source: 'manual', note: '', projectId: 1 })
      expect(() => replaceAll(b.db, b.r, d)).toThrow(/CHECK/)
      expect(snapshot(b.r)).toEqual(before)
    })
    it('names the first few problems and how many more there are', async () => {
      const b = setup('b')
      const d = base()
      for (let i = 0; i < 5; i++) d.overrides.push({ date: `2026-02-3${i}`, kind: 'sick', expectedMinutes: null })
      const err = await importText(b.tools, JSON.stringify(d)).catch((e: unknown) => e)
      expect((err as Error).message).toMatch(
        /^This export cannot be imported: day 2026-02-30: .*; day 2026-02-31: .*; day 2026-02-32: .*, and 2 more\. Nothing was changed\.$/
      )
    })
  })
})

describe('restore', () => {
  it('checks the backup, keeps the current data and swaps the file in', async () => {
    const a = setup('a')
    fill(a.r)
    const b = backup(a.db, a.backupDir, 'manual')
    a.r.sessions.add({ startTs: day(1) + 8 * H, endTs: day(1) + 9 * H, source: 'manual', note: 'after the backup' })
    const before = snapshot(a.r)
    expect(await a.tools.restore(null, b.split('/').pop()!)).toBe(true)
    expect(electron.app.relaunch).toHaveBeenCalled()
    expect(a.db.open).toBe(false)
    // What TTT opens after the relaunch:
    const db: DB = openDb(a.dbFile)
    const restored = snapshot(createRepos(db))
    expect(restored.sessions.map((s) => s.note)).not.toContain('after the backup')
    expect(restored.sessions).toHaveLength(before.sessions.length - 1)
    db.close()
    // The replaced data is kept twice: as a backup before the restore, and as the file itself.
    expect(listBackups(a.backupDir).some((x) => x.name.endsWith('before_restore.db'))).toBe(true)
    const kept = readdirSync(dir).find((n) => n.startsWith('a.db.replaced-'))!
    const old = openDb(join(dir, kept))
    expect(
      createRepos(old)
        .sessions.list(0, Number.MAX_SAFE_INTEGER)
        .map((s) => s.note)
    ).toContain('after the backup')
    old.close()
  })
  it('refuses a damaged backup before asking, and changes nothing', async () => {
    const a = setup('a')
    fill(a.r)
    mkdirSync(a.backupDir, { recursive: true })
    writeFileSync(join(a.backupDir, 'manual-2026-01-01-090000.db'), 'not a database '.repeat(100))
    await expect(a.tools.restore(null, 'manual-2026-01-01-090000.db')).rejects.toThrow(/cannot be restored/)
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(a.db.open).toBe(true)
    expect(a.r.sessions.list(0, Number.MAX_SAFE_INTEGER)).toHaveLength(3)
    expect(existsSync(`${a.dbFile}.restoring`)).toBe(false)
  })
  it('does nothing when cancelled', async () => {
    const a = setup('a')
    const b = backup(a.db, a.backupDir, 'manual')
    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 1 })
    expect(await a.tools.restore(null, b.split('/').pop()!)).toBe(false)
    expect(a.db.open).toBe(true)
    expect(electron.app.relaunch).not.toHaveBeenCalled()
  })
})

describe('CSV export of all sessions', () => {
  it('uses semicolons and decimal commas when set, and keeps the BOM', async () => {
    const a = setup('csv')
    a.r.sessions.add({ startTs: day(3) + 8 * H, endTs: day(3) + 9.5 * H, source: 'manual', note: 'a, b; c' })
    await a.tools.exportCsv(null)
    expect(a.exported().startsWith('\ufeffDate,')).toBe(true)
    expect(a.exported()).toContain(',90,')
    a.r.settings.set({ csvFormat: 'semicolon' })
    await a.tools.exportCsv(null)
    const rows = a.exported().split('\r\n')
    expect(rows[0].startsWith('\ufeffDate;')).toBe(true)
    expect(rows[1]).toContain(';90;')
    expect(rows[1]).toContain('"a, b; c"')
  })
})
