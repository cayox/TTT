import Database from 'better-sqlite3'
import { BRANCH_V7, BRANCH_V7_TO_V6, migrations } from './migrations'
import { backup, isCorruption } from './backup'

export type DB = Database.Database

/** The schema version this build writes. A database with a higher user_version comes from a newer TTT. */
export const SCHEMA_VERSION = migrations.length

/**
 * Why the database could not be opened, so the caller can tell the user what to do:
 * - newer: written by a newer TTT; this build does not know its schema and must not write to it
 * - damaged: SQLite says the file is not a database or is corrupt; a backup may help
 * - unreadable: the file cannot be opened or read for another reason (no permission, locked,
 *   read-only, a disk error); the data may well be fine, so restoring a backup is no answer
 * - migration: the upgrade (or the safety copy before it) failed; the file is as it was
 */
export class DbOpenError extends Error {
  constructor(
    readonly kind: 'newer' | 'damaged' | 'unreadable' | 'migration',
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options)
    this.name = 'DbOpenError'
  }
}

const hasTable = (db: DB, name: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)

/**
 * True for a database of the unreleased build that used version 7 for a schedule history (see
 * migrations.ts): user_version 7, a `schedule_versions` table and no `schedule`. Reads only.
 */
export function isBranchV7(db: DB): boolean {
  return db.pragma('user_version', { simple: true }) === BRANCH_V7 && hasTable(db, 'schedule_versions') && !hasTable(db, 'schedule')
}

const reason = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? e)
const unreadable = (e: unknown, message: string): DbOpenError => new DbOpenError(isCorruption(e) ? 'damaged' : 'unreadable', message, { cause: e })
const closeQuietly = (db: DB): void => {
  try {
    db.close()
  } catch {
    /* already closed */
  }
}

/**
 * Opens the database without changing its schema, so the caller can check it (see `integrity`)
 * before anything writes to it. Throws a DbOpenError ('damaged', 'unreadable' or 'newer'), with the handle closed.
 */
export function openUnmigrated(file: string): DB {
  let db: DB
  try {
    db = new Database(file)
  } catch (e) {
    throw unreadable(e, `TTT cannot open its database file (${reason(e)}).`)
  }
  let version: number
  try {
    // The first read is where SQLite notices a file that is not a database.
    version = db.pragma('user_version', { simple: true }) as number
  } catch (e) {
    closeQuietly(db)
    throw unreadable(
      e,
      isCorruption(e)
        ? `TTT's database file cannot be read (${reason(e)}). It may be damaged or not a TTT database.`
        : `TTT's database file cannot be read (${reason(e)}). Nothing was changed.`
    )
  }
  // That old branch's version 7 is turned back into 6 by upgradeDb; it is not from a newer TTT.
  if (version > SCHEMA_VERSION && !isBranchV7(db)) {
    closeQuietly(db)
    throw new DbOpenError(
      'newer',
      `Your data was saved by a newer version of TTT (database version ${version}; this version knows up to ${SCHEMA_VERSION}). Install the latest TTT to open it. Nothing was changed.`
    )
  }
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
  } catch (e) {
    closeQuietly(db)
    throw unreadable(e, `TTT's database file cannot be read (${reason(e)}).`)
  }
  return db
}

/**
 * Brings an open database up to this build's schema. With backupDir, an existing database is
 * copied there first; when that copy fails the upgrade does not run, because it would change the
 * only copy of the data. Throws a DbOpenError ('migration') and closes the handle on failure.
 */
export function upgradeDb(db: DB, file: string, opts: { backupDir?: string } = {}): void {
  const version = db.pragma('user_version', { simple: true }) as number
  const branch = isBranchV7(db)
  if (opts.backupDir && file !== ':memory:' && version > 0 && (version < SCHEMA_VERSION || branch)) {
    try {
      backup(db, opts.backupDir, 'migration', Date.now(), branch ? `v${version}-schedule-history` : `v${version}`)
    } catch (e) {
      closeQuietly(db)
      throw new DbOpenError(
        'migration',
        `TTT needs to upgrade its database but could not save a safety copy first (${reason(e)}). Nothing was changed. Check that the disk has free space, then open TTT again.`,
        { cause: e }
      )
    }
  }
  try {
    migrate(db)
  } catch (e) {
    closeQuietly(db)
    throw new DbOpenError('migration', `TTT could not upgrade its database from version ${version} (${reason(e)}). Nothing was changed.`, { cause: e })
  }
}

/** Opens and migrates the database (openUnmigrated + upgradeDb). Throws a DbOpenError when it cannot. */
export function openDb(file: string, opts: { backupDir?: string } = {}): DB {
  const db = openUnmigrated(file)
  upgradeDb(db, file, opts)
  return db
}

/**
 * Runs the missing migrations in one transaction, so a failure leaves the schema as it was. A
 * database of the old branch's version 7 is first turned back into version 6, in the same
 * transaction, so it is never read as a version 7 of this line.
 */
export function migrate(db: DB): void {
  const branch = isBranchV7(db)
  const current = branch ? BRANCH_V7 - 1 : (db.pragma('user_version', { simple: true }) as number)
  if (current > SCHEMA_VERSION) throw new Error(`database version ${current} is newer than ${SCHEMA_VERSION}`)
  if (current === SCHEMA_VERSION && !branch) return
  db.transaction(() => {
    if (branch) {
      db.exec(BRANCH_V7_TO_V6)
      db.pragma(`user_version = ${BRANCH_V7 - 1}`)
    }
    for (let v = current; v < SCHEMA_VERSION; v++) db.exec(migrations[v])
    db.pragma(`user_version = ${SCHEMA_VERSION}`)
  })()
}
