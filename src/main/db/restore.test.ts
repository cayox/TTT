import Database from 'better-sqlite3'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION, openDb } from './index'
import { backup } from './backup'
import { checkDbFile, latestGoodBackup, restoreFile, stageRestore } from './restore'

let dir: string
let dbFile: string
let backupDir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ttt-restore-'))
  dbFile = join(dir, 'ttt.db')
  backupDir = join(dir, 'backups')
  mkdirSync(backupDir)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const notes = (file: string): string[] => {
  const db = new Database(file, { readonly: true })
  const out = (db.prepare('SELECT note FROM sessions ORDER BY id').all() as { note: string }[]).map((r) => r.note)
  db.close()
  return out
}
const addSession = (db: Database.Database, note: string): void =>
  void db.prepare("INSERT INTO sessions (start_ts, end_ts, source, note) VALUES (1, 2, 'manual', ?)").run(note)

describe('restore', () => {
  it('puts the backup in place and keeps the replaced database', () => {
    const db = openDb(dbFile)
    addSession(db, 'in backup')
    const b = backup(db, backupDir, 'manual', new Date(2026, 0, 1, 9).getTime())
    addSession(db, 'after backup')
    db.close()
    const kept = restoreFile(b, dbFile, new Date(2026, 0, 2, 10, 0, 0).getTime())
    expect(kept).toBe(`${dbFile}.replaced-20260102-100000`)
    expect(notes(dbFile)).toEqual(['in backup'])
    expect(notes(kept!)).toEqual(['in backup', 'after backup'])
    expect(readdirSync(dir).some((n) => n.includes('.restoring'))).toBe(false)
  })
  it('keeps changes that were only in the -wal of the replaced database', () => {
    const db = openDb(dbFile)
    addSession(db, 'in backup')
    const b = backup(db, backupDir, 'manual')
    db.pragma('wal_autocheckpoint = 0')
    addSession(db, 'only in wal')
    // Copy the files as they are while open, like after a crash: the main file lacks the last change.
    const crashed = join(dir, 'crashed')
    mkdirSync(crashed)
    for (const x of ['', '-wal']) writeFileSync(join(crashed, `ttt.db${x}`), readFileSync(dbFile + x))
    db.close()
    const file = join(crashed, 'ttt.db')
    const kept = restoreFile(b, file)
    expect(existsSync(`${kept}-wal`)).toBe(true)
    expect(existsSync(`${file}-wal`)).toBe(false)
    expect(notes(file)).toEqual(['in backup'])
    expect(notes(kept!)).toEqual(['in backup', 'only in wal'])
  })
  it('refuses a backup that is damaged and leaves the live database alone', () => {
    const db = openDb(dbFile)
    addSession(db, 'live')
    db.close()
    const bad = join(backupDir, 'manual-2026-01-01-090000.db')
    writeFileSync(bad, 'not a database at all '.repeat(100))
    expect(checkDbFile(bad).ok).toBe(false)
    expect(() => stageRestore(bad, dbFile)).toThrow(/cannot be restored/)
    expect(notes(dbFile)).toEqual(['live'])
    expect(readdirSync(dir).some((n) => n.includes('.restoring') || n.includes('.replaced'))).toBe(false)
  })
  it('refuses a backup from a newer TTT', () => {
    const db = openDb(dbFile)
    const b = backup(db, backupDir, 'manual')
    db.close()
    const raw = new Database(b)
    raw.pragma(`user_version = ${SCHEMA_VERSION + 1}`)
    raw.close()
    expect(checkDbFile(b)).toMatchObject({ ok: false, detail: expect.stringMatching(/newer/) as string })
  })
  it('prefers the newest backup that passes the check', () => {
    const db = openDb(dbFile)
    const good = backup(db, backupDir, 'daily', new Date(2026, 0, 1).getTime())
    db.close()
    const bad = join(backupDir, 'daily-2026-01-02.db')
    writeFileSync(bad, 'garbage '.repeat(200))
    utimesSync(good, new Date(2026, 0, 1), new Date(2026, 0, 1))
    utimesSync(bad, new Date(2026, 0, 2), new Date(2026, 0, 2))
    expect(latestGoodBackup(backupDir)?.path).toBe(good)
  })
})
