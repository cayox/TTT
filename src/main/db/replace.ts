import type { DB } from './index'
import { LEGACY_HOURS, type Repos } from './repos'
import type { DataDump } from '@shared/data'
import type { ImportResult, Settings } from '@shared/types'
import { cleanImportedSettings } from '@shared/settings'

/** Settings that belong to this Mac, not to the data: an import keeps them as they are. */
const LOCAL: (keyof Settings)[] = ['launchAtLogin', 'autoCheckUpdates', 'skippedUpdate', 'onboarded', 'globalShortcut']

/**
 * Replaces all data with a checked dump (see checkDump), in one transaction: if anything fails,
 * nothing changes. Device-specific settings stay as they are; settings that are not valid keep
 * their defaults and are reported.
 */
export function replaceAll(db: DB, r: Repos, d: DataDump): ImportResult {
  const keep = r.settings.get()
  const stored = d.settings as Record<string, unknown>
  const { clean, rejected } = cleanImportedSettings(stored)
  const local = {
    launchAtLogin: keep.launchAtLogin,
    autoCheckUpdates: keep.autoCheckUpdates,
    skippedUpdate: keep.skippedUpdate,
    onboarded: true,
    globalShortcut: keep.globalShortcut
  }
  db.transaction(() => {
    db.exec('DELETE FROM sessions; DELETE FROM projects; DELETE FROM schedule; DELETE FROM day_overrides; DELETE FROM settings;')
    const p = db.prepare('INSERT INTO projects (id, name, color, archived) VALUES (?, ?, ?, ?)')
    for (const x of d.projects) p.run(x.id, x.name, x.color, x.archived ? 1 : 0)
    const s = db.prepare('INSERT INTO sessions (id, start_ts, end_ts, source, note, project_id) VALUES (?, ?, ?, ?, ?, ?)')
    for (const x of d.sessions) s.run(x.id, x.startTs, x.endTs, x.source, x.note, x.projectId)
    const ov = db.prepare('INSERT INTO day_overrides (date, kind, expected_minutes) VALUES (?, ?, ?)')
    for (const x of d.overrides) ov.run(x.date, x.kind, x.expectedMinutes)
    r.schedule.set(d.schedule)
    r.settings.set({ ...clean, ...local })
    // An export from before monthly hours were per project: keep its old keys so they get upgraded below.
    const legacy = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    for (const k of LEGACY_HOURS) if (stored[k] !== undefined) legacy.run(k, JSON.stringify(stored[k]))
    if (!d.projects.length) db.prepare("INSERT INTO projects (name, color) VALUES ('General', 'brass')").run()
    r.settings.upgradeMonthlyHours()
  })()
  const reported = rejected.filter((k) => !LEGACY_HOURS.includes(k) && !(LOCAL as string[]).includes(k))
  return { sessions: d.sessions.length, projects: d.projects.length, ...(reported.length ? { rejectedSettings: reported } : {}) }
}
