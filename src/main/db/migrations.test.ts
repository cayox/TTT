import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DbOpenError, SCHEMA_VERSION, isBranchV7, migrate, openDb } from './index'
import { BRANCH_V7, BURNT_V7, migrations } from './migrations'
import { createRepos } from './repos'
import { backup } from './backup'
import { checkDbFile, latestGoodBackup, restoreFile } from './restore'

/** The migration that added the CHECK constraints (user_version 5 -> 6). */
const CHECKS = 5

/** A database as 0.6 left it: every migration before the constraints. */
const atV5 = (file = ':memory:'): Database.Database => {
  const db = new Database(file)
  db.pragma('foreign_keys = ON')
  for (let v = 0; v < CHECKS; v++) db.exec(migrations[v])
  db.pragma(`user_version = ${CHECKS}`)
  return db
}

/**
 * A version 5 database that already has version 6's tables, CHECKs and unique index: the state of
 * the author's database after a build of an unreleased branch was undone by hand (schedule
 * rebuilt, history dropped, user_version set back to 5, the constraints kept).
 */
const v5WithChecks = (file = ':memory:'): Database.Database => {
  const db = new Database(file)
  db.pragma('foreign_keys = ON')
  for (let v = 0; v <= CHECKS; v++) db.exec(migrations[v])
  db.pragma(`user_version = ${CHECKS}`)
  return db
}

/** The unreleased branch's migration 7, as it ran on the author's Mac (fixture, not app code). */
const BRANCH_V7_SQL = `
  CREATE TABLE schedule_versions (
    effective_from TEXT NOT NULL CHECK (length(effective_from) = 10 AND date(effective_from) IS effective_from),
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    expected_minutes INTEGER NOT NULL CHECK (expected_minutes BETWEEN 0 AND 1440),
    PRIMARY KEY (effective_from, weekday)
  );
  WITH d(w, m) AS (VALUES (0, 480), (1, 480), (2, 480), (3, 480), (4, 480), (5, 0), (6, 0))
  INSERT INTO schedule_versions (effective_from, weekday, expected_minutes)
    SELECT '0000-01-01', d.w, COALESCE((SELECT s.expected_minutes FROM schedule s WHERE s.weekday = d.w), d.m) FROM d;
  DROP TABLE schedule;
  `

/** A database of that branch at user_version 7, with sessions, a day off and a schedule history. */
const branchV7 = (file = ':memory:'): Database.Database => {
  const db = new Database(file)
  db.pragma('foreign_keys = ON')
  for (let v = 0; v <= CHECKS; v++) db.exec(migrations[v])
  const sch = db.prepare('INSERT INTO schedule (weekday, expected_minutes) VALUES (?, ?)')
  for (let w = 0; w < 7; w++) sch.run(w, w < 5 ? 480 : 0)
  db.exec(BRANCH_V7_SQL)
  db.pragma(`user_version = ${BRANCH_V7}`)
  // Later versions: from December 4 days of 7:48, then Friday changed again in January.
  const ver = db.prepare('INSERT INTO schedule_versions (effective_from, weekday, expected_minutes) VALUES (?, ?, ?)')
  for (let w = 0; w < 7; w++) ver.run('2026-12-01', w, w < 4 ? 468 : 0)
  ver.run('2027-01-01', 4, 240)
  db.prepare("INSERT INTO sessions (id, start_ts, end_ts, source, note, project_id) VALUES (12, 1000, 5000, 'wifi', 'kept', 1)").run()
  db.prepare("INSERT INTO day_overrides (date, kind, expected_minutes) VALUES ('2026-12-24', 'holiday', NULL)").run()
  return db
}

const tables = (db: Database.Database): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((r) => r.name)
const scheduleRows = (db: Database.Database): unknown[] => db.prepare('SELECT weekday AS w, expected_minutes AS m FROM schedule ORDER BY weekday').all()

describe('constraints migration (v6)', () => {
  it('repairs rows that would break the new rules, then migrates', () => {
    const db = atV5()
    const ins = db.prepare('INSERT INTO sessions (id, start_ts, end_ts, source, note, project_id) VALUES (?, ?, ?, ?, ?, ?)')
    ins.run(1, 1000, 5000, 'manual', 'fine', 1)
    ins.run(2, 6000, 6000, 'manual', 'zero', 1) // zero length
    ins.run(3, 9000, 7000, 'wifi', 'backwards', 1) // ends before it starts
    ins.run(4, 10000, null, 'manual', 'older running', 1)
    ins.run(5, 20000, null, 'bogus', 'newest running', 1)
    // Inserted without the FK in the way, as an old build might have left it.
    db.pragma('foreign_keys = OFF')
    ins.run(7, 30000, 40000, 'manual', 'dangling project', 99)
    db.pragma('foreign_keys = ON')
    const sch = db.prepare('INSERT INTO schedule (weekday, expected_minutes) VALUES (?, ?)')
    sch.run(0, 480)
    sch.run(1, 2000)
    sch.run(2, -5)
    sch.run(7, 60)
    const ov = db.prepare('INSERT INTO day_overrides (date, kind, expected_minutes) VALUES (?, ?, ?)')
    ov.run('2026-11-03', 'sick', null)
    ov.run('2026-11-04', 'custom', 5000)
    ov.run('2026-11-05', 'party', null)
    ov.run('2026-02-30', 'vacation', null)
    ov.run('20.11.2026', 'vacation', null)

    migrate(db)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    const rows = db.prepare('SELECT id, start_ts AS a, end_ts AS b, source FROM sessions ORDER BY id').all()
    expect(rows).toEqual([
      { id: 1, a: 1000, b: 5000, source: 'manual' },
      { id: 2, a: 6000, b: 7000, source: 'manual' },
      { id: 3, a: 9000, b: 10000, source: 'wifi' },
      { id: 4, a: 10000, b: 20000, source: 'manual' },
      { id: 5, a: 20000, b: null, source: 'manual' },
      { id: 7, a: 30000, b: 40000, source: 'manual' }
    ])
    expect(db.prepare('SELECT project_id AS p FROM sessions WHERE id = 7').get()).toEqual({ p: null })
    expect(scheduleRows(db)).toEqual([
      { w: 0, m: 480 },
      { w: 1, m: 1440 },
      { w: 2, m: 0 }
    ])
    expect(db.prepare('SELECT date, kind, expected_minutes AS m FROM day_overrides ORDER BY date').all()).toEqual([
      { date: '2026-11-03', kind: 'sick', m: null },
      { date: '2026-11-04', kind: 'custom', m: 1440 }
    ])
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
  })

  it('keeps ids, indexes, the AUTOINCREMENT high-water mark and the project foreign key', () => {
    const db = atV5()
    db.prepare("INSERT INTO sessions (id, start_ts, end_ts, source, note, project_id) VALUES (40, 1, 2, 'manual', '', 1)").run()
    db.prepare('DELETE FROM sessions WHERE id = 40').run()
    db.prepare("INSERT INTO sessions (id, start_ts, end_ts, source, note, project_id) VALUES (3, 1, 2, 'manual', '', 1)").run()
    migrate(db)
    const idx = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sessions'").all() as { name: string }[]).map((r) => r.name)
    expect(idx).toEqual(expect.arrayContaining(['idx_sessions_start', 'idx_sessions_project', 'idx_sessions_one_running']))
    const info = db.prepare("INSERT INTO sessions (start_ts, end_ts, source, note) VALUES (5, 6, 'manual', '')").run()
    expect(Number(info.lastInsertRowid)).toBe(41)
    db.prepare('DELETE FROM projects WHERE id = 1').run()
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE project_id IS NOT NULL').get()).toEqual({ n: 0 })
  })

  it('works on an empty database', () => {
    const db = atV5()
    db.prepare('DELETE FROM sqlite_sequence').run()
    migrate(db)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
  })

  it('enforces the rules from now on', () => {
    const db = openDb(':memory:')
    const add = (a: number, b: number | null, source = 'manual'): unknown =>
      db.prepare('INSERT INTO sessions (start_ts, end_ts, source, note) VALUES (?, ?, ?, ?)').run(a, b, source, '')
    expect(() => add(10, 10)).toThrow(/CHECK/)
    expect(() => add(10, 5)).toThrow(/CHECK/)
    expect(() => add(10, 20, 'calendar')).toThrow(/CHECK/)
    add(10, null)
    expect(() => add(30, null)).toThrow(/UNIQUE/)
    add(30, 40) // a finished one is fine
    const ov = (date: string, kind: string, m: number | null): unknown =>
      db.prepare('INSERT INTO day_overrides (date, kind, expected_minutes) VALUES (?, ?, ?)').run(date, kind, m)
    ov('2030-01-01', 'holiday', null) // future days off are fine
    ov('2028-02-29', 'custom', 240)
    expect(() => ov('2027-02-29', 'sick', null)).toThrow(/CHECK/)
    expect(() => ov('2026-1-1', 'sick', null)).toThrow(/CHECK/)
    expect(() => ov('2026-11-20', 'party', null)).toThrow(/CHECK/)
    expect(() => ov('2026-11-21', 'custom', 1441)).toThrow(/CHECK/)
    const sch = (w: number, m: number): unknown => db.prepare('INSERT OR REPLACE INTO schedule (weekday, expected_minutes) VALUES (?, ?)').run(w, m)
    sch(6, 1440)
    sch(0, 468)
    expect(() => sch(7, 60)).toThrow(/CHECK/)
    expect(() => sch(-1, 60)).toThrow(/CHECK/)
    expect(() => sch(0, 1441)).toThrow(/CHECK/)
    expect(() => sch(0, -1)).toThrow(/CHECK/)
  })

  it('leaves the repos working', () => {
    const r = createRepos(openDb(':memory:'))
    r.schedule.set([480, 480, 480, 480, 480, 0, 0])
    r.overrides.set({ date: '2026-12-24', kind: 'holiday', expectedMinutes: null })
    r.sessions.start('manual', 1000)
    expect(r.sessions.stop(61000)?.endTs).toBe(61000)
  })

  it('runs cleanly on a version 5 database that already has the CHECKs and the unique index', () => {
    const db = v5WithChecks()
    const ins = db.prepare('INSERT INTO sessions (id, start_ts, end_ts, source, note, project_id) VALUES (?, ?, ?, ?, ?, ?)')
    ins.run(1, 1000, 5000, 'manual', 'one', 1)
    ins.run(9, 6000, 8000, 'wifi', 'two', 1)
    ins.run(30, 10000, null, 'manual', 'running', 1)
    db.prepare('DELETE FROM sessions WHERE id = 30').run()
    ins.run(31, 10000, null, 'manual', 'running', 1)
    for (let w = 0; w < 7; w++) db.prepare('INSERT INTO schedule (weekday, expected_minutes) VALUES (?, ?)').run(w, w < 5 ? 468 : 0)
    db.prepare("INSERT INTO day_overrides (date, kind, expected_minutes) VALUES ('2026-12-24', 'holiday', NULL), ('2026-12-28', 'custom', 240)").run()
    db.prepare("INSERT INTO settings (key, value) VALUES ('weekStart', '\"monday\"')").run()
    const before = db.prepare('SELECT * FROM sessions ORDER BY id').all()

    migrate(db)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(db.prepare('SELECT * FROM sessions ORDER BY id').all()).toEqual(before)
    expect(scheduleRows(db)).toEqual([0, 1, 2, 3, 4, 5, 6].map((w) => ({ w, m: w < 5 ? 468 : 0 })))
    expect(db.prepare('SELECT date, kind, expected_minutes AS m FROM day_overrides ORDER BY date').all()).toEqual([
      { date: '2026-12-24', kind: 'holiday', m: null },
      { date: '2026-12-28', kind: 'custom', m: 240 }
    ])
    expect(db.prepare("SELECT value FROM settings WHERE key = 'weekStart'").get()).toEqual({ value: '"monday"' })
    // The high-water mark survives a second rebuild: a new session gets 32, not 31 or 10.
    const info = db.prepare("INSERT INTO sessions (start_ts, end_ts, source, note) VALUES (100, 200, 'manual', '')").run()
    expect(Number(info.lastInsertRowid)).toBe(32)
    const idx = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sessions'").all() as { name: string }[]).map((r) => r.name)
    expect(idx.sort()).toEqual(['idx_sessions_one_running', 'idx_sessions_project', 'idx_sessions_start'])
    expect(tables(db)).not.toContain('sessions_new')
    expect(() => db.prepare("INSERT INTO sessions (start_ts, end_ts, source, note) VALUES (300, NULL, 'manual', '')").run()).toThrow(/UNIQUE/)
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
  })

  it('upgrades such a file through openDb with a backup first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ttt-v5checks-'))
    try {
      const file = join(dir, 'ttt.db')
      const db = v5WithChecks(file)
      db.prepare("INSERT INTO sessions (start_ts, end_ts, source, note, project_id) VALUES (1000, 2000, 'manual', 'real', 1)").run()
      db.close()
      const opened = openDb(file, { backupDir: join(dir, 'backups') })
      expect(opened.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
      expect(
        createRepos(opened)
          .sessions.list(0, 10000)
          .map((s) => s.note)
      ).toEqual(['real'])
      opened.close()
      expect(readdirSync(join(dir, 'backups'))).toEqual([expect.stringMatching(/^migration-.*-v5\.db$/)])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('version 7 is burnt', () => {
  it('stays free until a version 8 exists, and then is the no-op', () => {
    // When adding the next migration: append BURNT_V7 first, then the real one (see migrations.ts).
    if (migrations.length > BRANCH_V7 - 1) expect(migrations[BRANCH_V7 - 1]).toBe(BURNT_V7)
    else expect(SCHEMA_VERSION).toBe(BRANCH_V7 - 1)
    expect(SCHEMA_VERSION).toBe(migrations.length)
  })
})

describe('the unreleased branch at version 7', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ttt-v7-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('is recognized by its tables, not by its number alone', () => {
    expect(isBranchV7(branchV7())).toBe(true)
    const other = openDb(':memory:')
    other.pragma(`user_version = ${BRANCH_V7}`)
    expect(isBranchV7(other)).toBe(false)
    expect(isBranchV7(openDb(':memory:'))).toBe(false)
  })

  it('migrates back to version 6, each weekday taking its newest version', () => {
    const db = branchV7()
    migrate(db)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(tables(db)).toContain('schedule')
    expect(tables(db)).not.toContain('schedule_versions')
    expect(scheduleRows(db)).toEqual([
      { w: 0, m: 468 },
      { w: 1, m: 468 },
      { w: 2, m: 468 },
      { w: 3, m: 468 },
      { w: 4, m: 240 },
      { w: 5, m: 0 },
      { w: 6, m: 0 }
    ])
    const r = createRepos(db)
    expect(r.schedule.get()).toEqual([468, 468, 468, 468, 240, 0, 0])
    expect(r.sessions.list(0, 10000)).toEqual([{ id: 12, startTs: 1000, endTs: 5000, source: 'wifi', note: 'kept', projectId: 1 }])
    expect(r.overrides.list('2026-01-01', '2026-12-31')).toEqual([{ date: '2026-12-24', kind: 'holiday', expectedMinutes: null }])
    // The rebuilt schedule has version 6's checks.
    expect(() => db.prepare('INSERT OR REPLACE INTO schedule (weekday, expected_minutes) VALUES (7, 1)').run()).toThrow(/CHECK/)
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
    // Running it again changes nothing.
    migrate(db)
    expect(r.schedule.get()).toEqual([468, 468, 468, 468, 240, 0, 0])
  })

  it('leaves a weekday without any version to the default', () => {
    const db = branchV7()
    db.prepare('DELETE FROM schedule_versions WHERE weekday = 2').run()
    migrate(db)
    expect(createRepos(db).schedule.get()).toEqual([468, 468, 480, 468, 240, 0, 0])
  })

  it('opens through openDb after a safety copy that keeps the version 7 file as it was', () => {
    const file = join(dir, 'ttt.db')
    branchV7(file).close()
    const db = openDb(file, { backupDir: join(dir, 'backups') })
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(createRepos(db).schedule.get()).toEqual([468, 468, 468, 468, 240, 0, 0])
    db.close()
    const names = readdirSync(join(dir, 'backups'))
    expect(names).toEqual([expect.stringMatching(/^migration-.*-v7_schedule_history\.db$/)])
    const copy = new Database(join(dir, 'backups', names[0]), { readonly: true })
    expect(copy.pragma('user_version', { simple: true })).toBe(7)
    expect(tables(copy)).toContain('schedule_versions')
    copy.close()
  })

  it('does not convert when the safety copy cannot be made', () => {
    const file = join(dir, 'ttt.db')
    branchV7(file).close()
    const notADir = join(dir, 'backups')
    writeFileSync(notADir, 'not a folder')
    expect(() => openDb(file, { backupDir: notADir })).toThrow(DbOpenError)
    const raw = new Database(file, { readonly: true })
    expect(raw.pragma('user_version', { simple: true })).toBe(7)
    expect(tables(raw)).toContain('schedule_versions')
    raw.close()
  })

  it('rolls back completely when the conversion fails', () => {
    const db = branchV7()
    // A weekday of 2.5 passes the filter but cannot be an INTEGER PRIMARY KEY, so the conversion fails halfway.
    db.pragma('ignore_check_constraints = ON')
    db.prepare("INSERT INTO schedule_versions (effective_from, weekday, expected_minutes) VALUES ('2026-12-01', 2.5, 60)").run()
    db.pragma('ignore_check_constraints = OFF')
    expect(() => migrate(db)).toThrow()
    expect(db.pragma('user_version', { simple: true })).toBe(7)
    expect(tables(db)).toContain('schedule_versions')
    expect(tables(db)).not.toContain('schedule')
  })

  it('counts as a usable backup and restores into a database TTT opens', () => {
    const b = join(dir, 'backups')
    mkdirSync(b)
    const old = branchV7(join(dir, 'old.db'))
    backup(old, b, 'daily', new Date(2026, 11, 10, 9).getTime())
    old.close()
    const daily = readdirSync(b)[0]
    expect(checkDbFile(join(b, daily))).toEqual({ ok: true, detail: 'ok' })
    expect(latestGoodBackup(b)?.name).toBe(daily)

    const live = join(dir, 'ttt.db')
    openDb(live).close()
    restoreFile(join(b, daily), live)
    const db = openDb(live, { backupDir: b })
    expect(createRepos(db).schedule.get()).toEqual([468, 468, 468, 468, 240, 0, 0])
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    db.close()
  })

  it('still refuses any other version 7 as coming from a newer TTT', () => {
    const file = join(dir, 'ttt.db')
    const db = openDb(file)
    db.pragma(`user_version = ${BRANCH_V7}`)
    db.close()
    expect(() => openDb(file)).toThrow(/newer version of TTT/)
    expect(checkDbFile(file).ok).toBe(false)
  })
})
