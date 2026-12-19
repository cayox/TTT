import Database from 'better-sqlite3'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BEFORE_RESTORE, KEEP_DAILY, KEEP_OTHER, backup, dailyBackup, listBackups } from './backup'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ttt-backup-'))
  db = new Database(':memory:')
  db.exec('CREATE TABLE t (x)')
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const count = (kind: string, label = ''): number => listBackups(dir).filter((b) => b.kind === kind && b.name.includes(label)).length

describe('backup pruning', () => {
  it('keeps each kind on its own, so manual backups never push out the one before an upgrade', () => {
    const t0 = new Date(2026, 0, 1, 9).getTime()
    backup(db, dir, 'migration', t0, 'v4')
    backup(db, dir, 'manual', t0 + 1000, BEFORE_RESTORE)
    backup(db, dir, 'import', t0 + 2000)
    for (let i = 0; i < KEEP_OTHER + 5; i++) backup(db, dir, 'manual', t0 + 10000 + i * 1000)
    for (let i = 0; i < KEEP_DAILY + 3; i++) backup(db, dir, 'daily', t0 + (i + 1) * 864e5)
    expect(count('migration')).toBe(1)
    expect(count('import')).toBe(1)
    expect(count('manual', 'before_restore')).toBe(1)
    expect(count('manual')).toBe(KEEP_OTHER + 1)
    expect(count('daily')).toBe(KEEP_DAILY)
  })
})

describe('a failed backup', () => {
  it('leaves no file under a backup name, so the day is tried again', () => {
    const t0 = new Date(2026, 0, 1, 9).getTime()
    // Writes half a file, then fails, like VACUUM INTO on a full disk.
    const broken = {
      prepare: () => ({
        run: (file: string) => {
          writeFileSync(file, 'half')
          throw new Error('disk full')
        }
      })
    }
    expect(() => dailyBackup(broken as unknown as Database.Database, dir, t0)).toThrow(/disk full/)
    expect(readdirSync(dir)).toEqual([])
    expect(dailyBackup(db, dir, t0)).toMatch(/daily-2026-01-01\.db$/)
    expect(readdirSync(dir)).toEqual(['daily-2026-01-01.db'])
  })
  it('is cleaned up by the next backup', () => {
    writeFileSync(join(dir, 'manual-2026-01-01-090000.db.tmp'), 'left over')
    backup(db, dir, 'manual', new Date(2026, 0, 2, 9).getTime())
    expect(readdirSync(dir)).toEqual(['manual-2026-01-02-090000.db'])
  })
})
