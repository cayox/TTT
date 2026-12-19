import Database from 'better-sqlite3'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DbOpenError, SCHEMA_VERSION, openDb, openUnmigrated, upgradeDb } from './index'
import { integrity, isCorruption } from './backup'
import type { DB } from './index'
import { migrations } from './migrations'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ttt-open-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** A database file at schema version `v`, closed. */
function oldDb(file: string, v: number): void {
  const db = new Database(file)
  for (let i = 0; i < v; i++) db.exec(migrations[i])
  db.pragma(`user_version = ${v}`)
  db.close()
}
const versionOf = (file: string): number => {
  const db = new Database(file, { readonly: true })
  const v = db.pragma('user_version', { simple: true }) as number
  db.close()
  return v
}
const failure = (f: () => unknown): DbOpenError => {
  try {
    f()
  } catch (e) {
    expect(e).toBeInstanceOf(DbOpenError)
    return e as DbOpenError
  }
  throw new Error('did not throw')
}

describe('openDb', () => {
  it('refuses a database from a newer TTT and leaves it alone', () => {
    const file = join(dir, 'ttt.db')
    oldDb(file, SCHEMA_VERSION)
    const db = new Database(file)
    db.pragma(`user_version = ${SCHEMA_VERSION + 1}`)
    db.close()
    const e = failure(() => openDb(file, { backupDir: join(dir, 'backups') }))
    expect(e.kind).toBe('newer')
    expect(e.message).toMatch(/newer version of TTT/)
    expect(versionOf(file)).toBe(SCHEMA_VERSION + 1)
    // The handle was closed: nothing left over, and the file can be opened again.
    expect(readdirSync(dir).sort()).toEqual(['ttt.db'])
  })
  it('reports a file that is not a database as damaged', () => {
    const file = join(dir, 'ttt.db')
    writeFileSync(file, 'this is not a database, just some text '.repeat(40))
    const e = failure(() => openDb(file))
    expect(e.kind).toBe('damaged')
    expect(e.message).toMatch(/cannot be read/)
  })
  it('reports a file that cannot be opened as unreadable, not damaged', () => {
    // A directory in place of the file: SQLite cannot open it (SQLITE_CANTOPEN), like a missing permission.
    const e = failure(() => openDb(dir))
    expect(e.kind).toBe('unreadable')
  })
  it('reports a failed migration and leaves the schema as it was', () => {
    const file = join(dir, 'ttt.db')
    oldDb(file, 2)
    const raw = new Database(file)
    raw.exec('DROP TABLE sessions') // migration 3 alters sessions
    raw.close()
    const e = failure(() => openDb(file))
    expect(e.kind).toBe('migration')
    expect(versionOf(file)).toBe(2)
  })
  it('does not migrate when the safety copy cannot be made', () => {
    const file = join(dir, 'ttt.db')
    oldDb(file, 2)
    const notADir = join(dir, 'backups')
    writeFileSync(notADir, 'a file where the backup folder should be')
    const e = failure(() => openDb(file, { backupDir: notADir }))
    expect(e.kind).toBe('migration')
    expect(e.message).toMatch(/safety copy/)
    expect(versionOf(file)).toBe(2)
  })
  it('backs up before migrating', () => {
    const file = join(dir, 'ttt.db')
    oldDb(file, 2)
    openDb(file, { backupDir: join(dir, 'backups') }).close()
    expect(versionOf(file)).toBe(SCHEMA_VERSION)
    expect(readdirSync(join(dir, 'backups'))).toEqual([expect.stringMatching(/^migration-.*-v2\.db$/)])
  })
})

describe('openUnmigrated', () => {
  it('lets the caller check the database before it is migrated', () => {
    const file = join(dir, 'ttt.db')
    oldDb(file, 2)
    const db = openUnmigrated(file)
    expect(integrity(db).ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBe(2)
    upgradeDb(db, file)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    db.close()
  })
})

describe('integrity', () => {
  const fake = (pragma: () => unknown): DB => ({ pragma }) as unknown as DB
  const sqliteError = (code: string, message: string): Error => Object.assign(new Error(message), { code })
  it('calls problems the check finds damage', () => {
    const h = integrity(fake(() => [{ quick_check: '*** in database main ***' }, { quick_check: 'Page 5: btreeInitPage() returns error code 11' }]))
    expect(h).toMatchObject({ ok: false, damaged: true })
  })
  it('does not call a check that could not run damage', () => {
    for (const code of ['SQLITE_IOERR', 'SQLITE_BUSY', 'SQLITE_CANTOPEN', 'SQLITE_READONLY'])
      expect(
        integrity(
          fake(() => {
            throw sqliteError(code, 'disk I/O error')
          })
        )
      ).toMatchObject({ ok: false, damaged: false, detail: 'disk I/O error' })
  })
  it('calls corruption reported by SQLite damage', () => {
    expect(
      integrity(
        fake(() => {
          throw sqliteError('SQLITE_CORRUPT', 'database disk image is malformed')
        })
      ).damaged
    ).toBe(true)
    expect(isCorruption(sqliteError('SQLITE_NOTADB', 'file is not a database'))).toBe(true)
    expect(isCorruption(sqliteError('SQLITE_CORRUPT_INDEX', 'x'))).toBe(true)
    expect(isCorruption(new Error('no code'))).toBe(false)
  })
})
