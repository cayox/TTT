import type { DB } from './index'
import {
  DEFAULT_SCHEDULE,
  PROJECT_COLORS,
  type DayOverride,
  type Project,
  type ProjectColor,
  type Schedule,
  type Session,
  type SessionSource,
  type Settings
} from '@shared/types'
import { MAX_SESSION_MS, SLACK_MS, SessionError, overrideProblem } from '@shared/validate'
import { sessionProblemUpTo } from '@shared/data'
import { cleanPatch, readSettings } from '@shared/settings'
import { migrateMonthlyHours } from '@shared/hours'

/** Settings keys of the monthly hours before they became per project. */
export const LEGACY_HOURS = ['monthlyHoursMin', 'monthlyHoursByProject', 'projectMonthlyMin']

interface SessionRow {
  id: number
  start_ts: number
  end_ts: number | null
  source: string
  note: string
  project_id: number | null
}

const toSession = (r: SessionRow): Session => ({
  id: r.id,
  startTs: r.start_ts,
  endTs: r.end_ts,
  source: r.source as SessionSource,
  note: r.note,
  projectId: r.project_id
})

interface ProjectRow {
  id: number
  name: string
  color: string
  archived: number
}
const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  color: (PROJECT_COLORS as readonly string[]).includes(r.color) ? (r.color as ProjectColor) : 'brass',
  archived: !!r.archived
})

/**
 * Runs a session write and turns a refusal by the schema (its CHECKs and the one-running-session
 * index, see migration 6) into a SessionError. The checks before each write should already catch
 * everything; this keeps a raw SQLite message from reaching the user if one slips through.
 */
function guarded<T>(write: () => T): T {
  try {
    return write()
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code
    if (typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT')) {
      throw new SessionError(
        code === 'SQLITE_CONSTRAINT_UNIQUE' ? 'Another session is already running' : 'That session cannot be saved: its times or source are not valid'
      )
    }
    throw e
  }
}

export function createRepos(db: DB) {
  const getSession = (id: number): Session | null => {
    const r = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined
    return r ? toSession(r) : null
  }

  /**
   * Throws a SessionError when the times would overlap another session, run backwards or lie in the
   * future, or make it longer than maxMs (24 hours, or more for a session TTT already tracked that long).
   */
  const assertValid = (s: { startTs: number; endTs: number | null }, exceptId?: number, maxMs = MAX_SESSION_MS): void => {
    const now = Date.now()
    const others = Number.isFinite(s.startTs) ? sessions.list(s.startTs - 1, (s.endTs ?? now) + 1).filter((o) => o.id !== exceptId) : []
    // A running session elsewhere matters even when it lies outside this window.
    const open = sessions.current()
    if (open && open.id !== exceptId && !others.some((o) => o.id === open.id)) others.push(open)
    // Rounding up puts a start or stop up to one interval ahead of now.
    const st = settings.get()
    const ahead = st.trackRounding === 'off' ? SLACK_MS : Math.max(SLACK_MS, st.timeStep * 60000)
    const problem = sessionProblemUpTo(s, others, now, ahead, maxMs)
    if (problem) throw new SessionError(problem)
  }

  const sessions = {
    current(): Session | null {
      const r = db.prepare('SELECT * FROM sessions WHERE end_ts IS NULL ORDER BY start_ts DESC LIMIT 1').get() as SessionRow | undefined
      return r ? toSession(r) : null
    },
    /** Returns the existing open session if one is already running. projectId undefined = default project. */
    start(source: SessionSource, ts: number = Date.now(), projectId?: number | null): Session {
      const cur = sessions.current()
      if (cur) return cur
      const pid = projectId === undefined ? projects.defaultId() : projectId
      const info = guarded(() =>
        db.prepare("INSERT INTO sessions (start_ts, end_ts, source, note, project_id) VALUES (?, NULL, ?, '', ?)").run(ts, source, pid)
      )
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- the row was just inserted, so it is found
      return getSession(Number(info.lastInsertRowid))!
    },
    /**
     * Ends the running session at ts. A session would be empty when ts is not after its start (a
     * rounded stop on the same slot as the start, or a forgotten one without a heartbeat): it is
     * removed instead, since every stored session must end after it starts, and null is returned.
     */
    stop(ts: number = Date.now()): Session | null {
      const cur = sessions.current()
      if (!cur) return null
      if (!(ts > cur.startTs)) {
        sessions.remove(cur.id)
        return null
      }
      guarded(() => db.prepare('UPDATE sessions SET end_ts = ? WHERE id = ?').run(ts, cur.id))
      return getSession(cur.id)
    },
    list(fromTs: number, toTs: number): Session[] {
      const rows = db
        .prepare('SELECT * FROM sessions WHERE start_ts < ? AND (end_ts IS NULL OR end_ts > ?) ORDER BY start_ts, id')
        .all(toTs, fromTs) as SessionRow[]
      return rows.map(toSession)
    },
    add(s: { startTs: number; endTs: number | null; source: SessionSource; note?: string; projectId?: number | null }): Session {
      assertValid(s)
      const info = guarded(() =>
        db
          .prepare('INSERT INTO sessions (start_ts, end_ts, source, note, project_id) VALUES (?, ?, ?, ?, ?)')
          .run(s.startTs, s.endTs, s.source, s.note ?? '', s.projectId === undefined ? projects.defaultId() : s.projectId)
      )
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- the row was just inserted, so it is found
      return getSession(Number(info.lastInsertRowid))!
    },
    update(id: number, patch: Partial<Omit<Session, 'id'>>): Session | null {
      const cur = getSession(id)
      if (!cur) return null
      const n = { ...cur, ...patch }
      // A session TTT tracked for longer than 24 hours stays editable: it may keep its length or get shorter.
      const length = cur.endTs === null ? 0 : cur.endTs - cur.startTs
      if (n.startTs !== cur.startTs || n.endTs !== cur.endTs) assertValid(n, id, Math.max(MAX_SESSION_MS, length))
      guarded(() =>
        db
          .prepare('UPDATE sessions SET start_ts=?, end_ts=?, source=?, note=?, project_id=? WHERE id=?')
          .run(n.startTs, n.endTs, n.source, n.note, n.projectId, id)
      )
      return getSession(id)
    },
    remove(id: number): void {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    },
    /** Latest end of a finished session; null when there is none. */
    lastEnd(): number | null {
      const r = db.prepare('SELECT MAX(end_ts) AS m FROM sessions WHERE end_ts IS NOT NULL').get() as { m: number | null }
      return r.m
    },
    firstStart(): number | null {
      const r = db.prepare('SELECT MIN(start_ts) AS m FROM sessions').get() as { m: number | null }
      return r.m
    }
  }

  const schedule = {
    get(): Schedule {
      const rows = db.prepare('SELECT weekday, expected_minutes FROM schedule').all() as {
        weekday: number
        expected_minutes: number
      }[]
      if (rows.length === 0) return [...DEFAULT_SCHEDULE]
      const out = [...DEFAULT_SCHEDULE]
      for (const r of rows) if (r.weekday >= 0 && r.weekday < 7) out[r.weekday] = r.expected_minutes
      return out
    },
    set(s: Schedule): void {
      const ins = db.prepare('INSERT OR REPLACE INTO schedule (weekday, expected_minutes) VALUES (?, ?)')
      db.transaction(() => {
        for (let i = 0; i < 7; i++) ins.run(i, s[i] ?? 0)
      })()
    }
  }

  const overrides = {
    list(fromDate: string, toDate: string): DayOverride[] {
      const rows = db.prepare('SELECT * FROM day_overrides WHERE date >= ? AND date <= ? ORDER BY date').all(fromDate, toDate) as {
        date: string
        kind: string
        expected_minutes: number | null
      }[]
      return rows.map((r) => ({
        date: r.date,
        kind: r.kind as DayOverride['kind'],
        expectedMinutes: r.expected_minutes
      }))
    },
    /** Throws when the date is not a real date, the kind is unknown or the minutes are out of range. */
    set(o: DayOverride): void {
      const problem = overrideProblem(o)
      if (problem) throw new Error(problem)
      db.prepare('INSERT OR REPLACE INTO day_overrides (date, kind, expected_minutes) VALUES (?, ?, ?)').run(o.date, o.kind, o.expectedMinutes)
    },
    remove(date: string): void {
      db.prepare('DELETE FROM day_overrides WHERE date = ?').run(date)
    },
    /**
     * Removes the `remove` dates, then saves `set`, in one transaction, e.g. a stretch of time off
     * or putting back what it replaced. Throws before changing anything when a day is not valid.
     */
    apply(o: { set: DayOverride[]; remove: string[] }): void {
      for (const x of o.set) {
        const problem = overrideProblem(x)
        if (problem) throw new Error(`${x.date}: ${problem}`)
      }
      const del = db.prepare('DELETE FROM day_overrides WHERE date = ?')
      const ins = db.prepare('INSERT OR REPLACE INTO day_overrides (date, kind, expected_minutes) VALUES (?, ?, ?)')
      db.transaction(() => {
        for (const d of o.remove) del.run(d)
        for (const x of o.set) ins.run(x.date, x.kind, x.expectedMinutes)
      })()
    }
  }

  const settings = {
    get(): Settings {
      const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]
      const stored: Record<string, unknown> = {}
      const has = db.prepare("SELECT 1 FROM settings WHERE key = 'projectHours'").get()
      if (has) stored.projectHours = true
      for (const r of rows) {
        try {
          stored[r.key] = JSON.parse(r.value)
        } catch {
          /* broken value: the default applies */
        }
      }
      // Anything missing, unknown or out of range falls back to its default.
      return readSettings(stored)
    },
    /** Saves the valid keys of the patch; throws when any key is invalid, saving nothing. */
    set(patch: Partial<Settings>): Settings {
      const { clean, rejected } = cleanPatch(patch)
      if (rejected.length) throw new Error(`Invalid setting${rejected.length > 1 ? 's' : ''}: ${rejected.join(', ')}`)
      const ins = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      db.transaction(() => {
        for (const [k, v] of Object.entries(clean)) ins.run(k, JSON.stringify(v))
      })()
      return settings.get()
    },
    /**
     * Monthly hours used to be one total, per project, or off; now every project has its own, with
     * a history. Turns the old keys into project hours and removes them. Runs at startup and after an import.
     */
    upgradeMonthlyHours(): void {
      const rows = db.prepare(`SELECT key, value FROM settings WHERE key IN (${LEGACY_HOURS.map(() => '?').join(', ')})`).all(...LEGACY_HOURS) as {
        key: string
        value: string
      }[]
      if (!rows.length) return
      const stored: Record<string, unknown> = {}
      const has = db.prepare("SELECT 1 FROM settings WHERE key = 'projectHours'").get()
      if (has) stored.projectHours = true
      for (const row of rows) {
        try {
          stored[row.key] = JSON.parse(row.value)
        } catch {
          /* broken value: treated as off */
        }
      }
      const next = migrateMonthlyHours(
        stored,
        projects.defaultId(),
        projects.list(false).map((p) => p.id)
      )
      db.transaction(() => {
        if (next) db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('projectHours', ?)").run(JSON.stringify(next))
        db.prepare(`DELETE FROM settings WHERE key IN (${LEGACY_HOURS.map(() => '?').join(', ')})`).run(...LEGACY_HOURS)
      })()
    }
  }

  const projects = {
    list(includeArchived = true): Project[] {
      const rows = db.prepare(`SELECT * FROM projects ${includeArchived ? '' : 'WHERE archived = 0'} ORDER BY archived, id`).all() as ProjectRow[]
      return rows.map(toProject)
    },
    get(id: number): Project | null {
      const r = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined
      return r ? toProject(r) : null
    },
    add(p: { name: string; color: ProjectColor }): Project {
      const info = db.prepare('INSERT INTO projects (name, color) VALUES (?, ?)').run(p.name.trim() || 'Untitled', p.color)
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- the row was just inserted, so it is found
      return projects.get(Number(info.lastInsertRowid))!
    },
    update(id: number, patch: Partial<Omit<Project, 'id'>>): Project | null {
      const cur = projects.get(id)
      if (!cur) return null
      const n = { ...cur, ...patch }
      db.prepare('UPDATE projects SET name=?, color=?, archived=? WHERE id=?').run(n.name.trim() || cur.name, n.color, n.archived ? 1 : 0, id)
      return projects.get(id)
    },
    /** Deletes the project; its sessions become unassigned (FK ON DELETE SET NULL). */
    remove(id: number): void {
      db.prepare('DELETE FROM projects WHERE id = ?').run(id)
    },
    /** Session count per project id, to decide between archive and delete. */
    usage(): Record<number, number> {
      const rows = db.prepare('SELECT project_id AS p, COUNT(*) AS n FROM sessions WHERE project_id IS NOT NULL GROUP BY project_id').all() as {
        p: number
        n: number
      }[]
      return Object.fromEntries(rows.map((r) => [r.p, r.n]))
    },
    /** Configured default if it is still active, else the first active project, else null. */
    defaultId(): number | null {
      const want = settings.get().defaultProjectId
      const active = projects.list(false)
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- active[0] is undefined when no project is active
      return active.find((p) => p.id === want)?.id ?? active[0]?.id ?? null
    },
    /** Project for a Wi-Fi started session on this SSID (case-insensitive), falling back to the default. */
    forSsid(ssid: string): number | null {
      const map = settings.get().ssidProjects
      const key = Object.keys(map).find((k) => k.trim().toLowerCase() === ssid.trim().toLowerCase())
      const id = key !== undefined ? map[key] : undefined
      return id !== undefined && projects.get(id)?.archived === false ? id : projects.defaultId()
    }
  }

  return { sessions, schedule, overrides, settings, projects }
}

export type Repos = ReturnType<typeof createRepos>
