import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BEFORE_RESTORE, KEEP_DAILY, KEEP_OTHER, backup, listBackups } from './backup'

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
