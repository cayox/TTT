import Database from 'better-sqlite3'
import { closeSync, copyFileSync, existsSync, fsyncSync, linkSync, openSync, renameSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import { SCHEMA_VERSION, isBranchV7 } from './index'
import { integrity, listBackups, type BackupFile } from './backup'

const SIDECARS = ['-wal', '-shm', '-journal']

const removeQuietly = (file: string): void => {
  try {
    unlinkSync(file)
  } catch {
    /* not there */
  }
}

/** Flushes a file (or a directory entry) to disk, so a crash right after cannot leave it half written. */
function flush(path: string): void {
  let fd: number | null = null
  try {
    fd = openSync(path, 'r')
    fsyncSync(fd)
  } catch {
    /* some file systems refuse fsync on directories; the rename is still atomic */
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/** Whether a database file opens, passes SQLite's quick_check and is not from a newer TTT. Never changes the file. */
export function checkDbFile(file: string): { ok: boolean; detail: string } {
  let db: Database.Database | null = null
  try {
    db = new Database(file, { readonly: true, fileMustExist: true })
    const version = db.pragma('user_version', { simple: true }) as number
    // The old branch's version 7 is fine: it is turned back into version 6 when opened.
    if (version > SCHEMA_VERSION && !isBranchV7(db)) return { ok: false, detail: `it is from a newer version of TTT (database version ${version})` }
    const { ok, detail } = integrity(db)
    return { ok, detail }
  } catch (e) {
    return { ok: false, detail: String((e as { message?: unknown } | null)?.message ?? e) }
  } finally {
    db?.close()
  }
}

/** The newest backup that passes checkDbFile, or null when none does. */
export function latestGoodBackup(dir: string): BackupFile | null {
  return listBackups(dir).find((b) => checkDbFile(b.path).ok) ?? null
}

/**
 * Copies a backup next to the live database and checks the copy, without touching the live file.
 * Returns the staged file for swapInRestore; throws a readable error when the backup is not usable.
 */
export function stageRestore(backupFile: string, dbFile: string): string {
  const staged = `${dbFile}.restoring`
  for (const f of [staged, ...SIDECARS.map((x) => staged + x)]) removeQuietly(f)
  copyFileSync(backupFile, staged)
  const check = checkDbFile(staged)
  if (!check.ok) {
    for (const f of [staged, ...SIDECARS.map((x) => staged + x)]) removeQuietly(f)
    throw new Error(`That backup cannot be restored: ${check.detail.slice(0, 200)}`)
  }
  flush(staged)
  return staged
}

const pad = (n: number): string => String(n).padStart(2, '0')
const stamp = (ts: number): string => {
  const d = new Date(ts)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/**
 * Puts a staged backup in place of the live database, which must be closed. The replaced file is
 * kept as `<db>.replaced-<time>` (with its -wal, which may hold its newest changes), and the
 * staged file is renamed over the live one, so at no point is there a missing or half-copied
 * database. Returns where the replaced file was kept, or null when there was none.
 */
export function swapInRestore(staged: string, dbFile: string, now = Date.now()): string | null {
  let kept: string | null = null
  if (existsSync(dbFile)) {
    kept = `${dbFile}.replaced-${stamp(now)}`
    try {
      linkSync(dbFile, kept)
    } catch {
      copyFileSync(dbFile, kept)
    }
    // A -wal belongs to the old file: left in place, SQLite would replay it onto the restored one.
    if (existsSync(`${dbFile}-wal`)) renameSync(`${dbFile}-wal`, `${kept}-wal`)
  }
  for (const x of SIDECARS) removeQuietly(dbFile + x)
  renameSync(staged, dbFile)
  flush(dirname(dbFile))
  return kept
}

/** stageRestore + swapInRestore, for a database that is already closed. Returns where the replaced file was kept. */
export function restoreFile(backupFile: string, dbFile: string, now = Date.now()): string | null {
  return swapInRestore(stageRestore(backupFile, dbFile), dbFile, now)
}
