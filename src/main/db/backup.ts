import { mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { DB } from './index'
import type { BackupEntry } from '@shared/types'

/**
 * Backups kept per kind; older ones of the same kind are deleted. Each kind has its own count, so
 * ten manual backups never push out the copy made before a database upgrade.
 */
export const KEEP_DAILY = 14
export const KEEP_OTHER = 10

/** Label of the copy made before a restore; it is listed as manual but pruned on its own. */
export const BEFORE_RESTORE = 'before-restore'

export interface BackupFile extends BackupEntry {
  path: string
}

const pad = (n: number): string => String(n).padStart(2, '0')
const stamp = (ts: number): string => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const time = (ts: number): string => {
  const d = new Date(ts)
  return `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function kindOf(name: string): BackupFile['kind'] | null {
  if (!name.endsWith('.db')) return null
  if (name.startsWith('daily-')) return 'daily'
  if (name.startsWith('migration-')) return 'migration'
  if (name.startsWith('manual-')) return 'manual'
  if (name.startsWith('import-')) return 'import'
  return null
}

/** Copies the live database into `file` as one consistent snapshot (works with WAL, no lock held afterwards). */
export function snapshot(db: DB, file: string): void {
  db.prepare('VACUUM INTO ?').run(file)
}

export function listBackups(dir: string): BackupFile[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const out: BackupFile[] = []
  for (const name of names) {
    const kind = kindOf(name)
    if (!kind) continue
    try {
      const st = statSync(join(dir, name))
      out.push({ name, path: join(dir, name), at: st.mtimeMs, size: st.size, kind })
    } catch {
      /* vanished */
    }
  }
  return out.sort((a, b) => b.at - a.at)
}

/** A label as it appears in a file name. */
const safeLabel = (label: string): string => label.replace(/[^a-z0-9]+/gi, '_')

/** Which pruning pool a backup belongs to: its kind, with the copies before a restore apart from manual ones. */
const poolOf = (b: BackupFile): string => (b.name.endsWith(`-${safeLabel(BEFORE_RESTORE)}.db`) ? 'restore' : b.kind)

/** A backup is written under this suffix and renamed when complete, so a failed one never takes a backup's name. */
const PARTIAL = '.tmp'

const removeQuietly = (file: string): void => {
  try {
    unlinkSync(file)
  } catch {
    /* not there */
  }
}

/** Deletes the oldest backups beyond the limit of each kind, and what a failed backup left behind. */
export function prune(dir: string): void {
  // Backups are written one at a time by the one TTT, so any partial file here is from one that failed.
  try {
    for (const name of readdirSync(dir)) if (name.endsWith(`.db${PARTIAL}`)) removeQuietly(join(dir, name))
  } catch {
    /* no folder, nothing to clean */
  }
  const pools = new Map<string, BackupFile[]>()
  for (const b of listBackups(dir)) pools.set(poolOf(b), [...(pools.get(poolOf(b)) ?? []), b])
  const drop = [...pools.entries()].flatMap(([pool, list]) => list.slice(pool === 'daily' ? KEEP_DAILY : KEEP_OTHER))
  for (const b of drop) removeQuietly(b.path)
}

/** Writes a backup of the given kind and prunes old ones. Returns its path. */
export function backup(db: DB, dir: string, kind: BackupFile['kind'], now = Date.now(), label = ''): string {
  mkdirSync(dir, { recursive: true })
  const name = kind === 'daily' ? `daily-${stamp(now)}.db` : `${kind}-${stamp(now)}-${time(now)}${label ? `-${safeLabel(label)}` : ''}.db`
  const file = join(dir, name)
  // Written under a temporary name: a backup that fails halfway (a full disk) must not be listed,
  // restored from, or keep today's daily backup from being made again.
  const partial = file + PARTIAL
  removeQuietly(partial) // VACUUM INTO refuses to overwrite.
  try {
    snapshot(db, partial)
    renameSync(partial, file)
  } catch (e) {
    removeQuietly(partial)
    throw e
  }
  prune(dir)
  return file
}

/** Makes today's daily backup unless it exists already. Returns its path, or null when there was nothing to do. */
export function dailyBackup(db: DB, dir: string, now = Date.now()): string | null {
  if (listBackups(dir).some((b) => b.kind === 'daily' && b.name === `daily-${stamp(now)}.db`)) return null
  return backup(db, dir, 'daily', now)
}

/**
 * Whether an error from SQLite means the file itself is damaged or not a database. Everything else
 * (no permission, locked, read-only, a disk I/O error) says nothing about the data: restoring a
 * backup over it would only swap a healthy database for an older one.
 */
export function isCorruption(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code
  return typeof code === 'string' && (code === 'SQLITE_NOTADB' || code.startsWith('SQLITE_CORRUPT'))
}

/**
 * 'ok' when SQLite finds nothing wrong, else its first complaints. damaged is true only when the
 * check found problems (or SQLite reported corruption); a check that could not run is not ok, but not damaged either.
 */
export function integrity(db: DB): { ok: boolean; detail: string; damaged: boolean } {
  try {
    const rows = db.pragma('quick_check') as { quick_check: string }[]
    const detail = rows.map((r) => r.quick_check).join('; ')
    return { ok: detail === 'ok', detail, damaged: detail !== 'ok' }
  } catch (e) {
    return {
      ok: false,
      detail: String((e as { message?: unknown }).message ?? e),
      damaged: isCorruption(e)
    }
  }
}
