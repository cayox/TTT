import { app, dialog, shell, type BrowserWindow } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DB } from './db'
import type { Repos } from './db/repos'
import { BEFORE_RESTORE, backup, dailyBackup, listBackups } from './db/backup'
import { replaceAll } from './db/replace'
import { checkDbFile, stageRestore, swapInRestore } from './db/restore'
import type { BackupInfo, ImportResult } from '@shared/types'
import { checkDump, csvStyle, sessionsCsv, type DataDump } from '@shared/data'
import { dateKey } from '@shared/time'

/** Full JSON export/import, CSV of everything, and the backup folder. */
export function createDataTools(o: {
  db: DB
  repos: Repos
  dbFile: string
  backupDir: string
  saveText: (parent: BrowserWindow | null, title: string, name: string, ext: string, text: string) => Promise<string | null>
  /** Called after an import replaced the data, so every view reloads. */
  onReplaced: () => void
}) {
  const r = o.repos

  function dump(): DataDump {
    return {
      app: 'TTT',
      format: 1,
      exportedAt: Date.now(),
      version: app.getVersion(),
      sessions: r.sessions.list(0, Number.MAX_SAFE_INTEGER),
      projects: r.projects.list(),
      schedule: r.schedule.get(),
      overrides: r.overrides.list('0000-01-01', '9999-12-31'),
      settings: r.settings.get()
    }
  }

  return {
    async exportJson(parent: BrowserWindow | null): Promise<string | null> {
      return o.saveText(parent, 'Export all data', `TTT data ${dateKey(Date.now())}.json`, 'json', JSON.stringify(dump(), null, 2))
    },
    async exportCsv(parent: BrowserWindow | null): Promise<string | null> {
      const text = `\uFEFF${sessionsCsv(r.sessions.list(0, Number.MAX_SAFE_INTEGER), r.projects.list(), Date.now(), csvStyle(r.settings.get().csvFormat))}`
      return o.saveText(parent, 'Export all sessions as CSV', `TTT sessions ${dateKey(Date.now())}.csv`, 'csv', text)
    },
    /**
     * Asks for a TTT JSON export, checks all of it, confirms, backs up the current data, then
     * replaces it. Returns false when cancelled; throws a readable error when the file has problems
     * (nothing is imported then). The result lists settings that were not valid (rejectedSettings).
     */
    async importJson(parent: BrowserWindow | null): Promise<false | ImportResult> {
      const opts = { title: 'Import TTT data', properties: ['openFile' as const], filters: [{ name: 'TTT export', extensions: ['json'] }] }
      const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts)
      if (res.canceled || !res.filePaths[0]) return false
      const { dump: d, notes } = checkDump(readFileSync(res.filePaths[0], 'utf8'))
      const ask = {
        type: 'warning' as const,
        message: 'Replace all data with this export?',
        detail: `It has ${d.sessions.length} sessions and ${d.projects.length} projects${d.exportedAt ? `, exported ${new Date(d.exportedAt).toLocaleString()}` : ''}. Everything in TTT now is replaced. A backup of your current data is saved first, so you can go back.${notes.length ? `\n\n${notes.join('\n')}` : ''}`,
        buttons: ['Replace data', 'Cancel'],
        defaultId: 1,
        cancelId: 1
      }
      const { response } = parent ? await dialog.showMessageBox(parent, ask) : await dialog.showMessageBox(ask)
      if (response !== 0) return false
      backup(o.db, o.backupDir, 'import')
      const result = replaceAll(o.db, r, d)
      o.onReplaced()
      return notes.length ? { ...result, notes } : result
    },
    info(): BackupInfo {
      return { dir: o.backupDir, backups: listBackups(o.backupDir).map(({ path: _p, ...b }) => b) }
    },
    backupNow(): string {
      return backup(o.db, o.backupDir, 'manual')
    },
    daily(): void {
      try {
        dailyBackup(o.db, o.backupDir)
      } catch (e) {
        console.error('[backup] daily backup failed', e)
      }
    },
    openFolder(): void {
      void shell.openPath(o.backupDir)
    },
    /**
     * Restores a backup by name: checks it, confirms, backs up the current data, swaps the file
     * and restarts. The replaced database is also kept next to it as `ttt.db.replaced-<time>`.
     * Returns false when cancelled; throws when the backup cannot be used (nothing changes then).
     * Never returns otherwise (the app relaunches).
     */
    async restore(parent: BrowserWindow | null, name: string): Promise<boolean> {
      const b = listBackups(o.backupDir).find((x) => x.name === name)
      if (!b) throw new Error('That backup no longer exists')
      const check = checkDbFile(b.path)
      if (!check.ok) throw new Error(`That backup cannot be restored: ${check.detail.slice(0, 200)}`)
      const ask = {
        type: 'warning' as const,
        message: `Restore the backup from ${new Date(b.at).toLocaleString()}?`,
        detail: 'Everything tracked since then is replaced by the backup. Your current data is backed up first. TTT restarts afterwards.',
        buttons: ['Restore and restart', 'Cancel'],
        defaultId: 1,
        cancelId: 1
      }
      const { response } = parent ? await dialog.showMessageBox(parent, ask) : await dialog.showMessageBox(ask)
      if (response !== 0) return false
      // Copied and checked before the live database closes, so a bad copy changes nothing.
      const staged = stageRestore(b.path, o.dbFile)
      try {
        backup(o.db, o.backupDir, 'manual', Date.now(), BEFORE_RESTORE)
      } catch (e) {
        // The replaced file is kept by swapInRestore anyway.
        console.error('[backup] backup before restore failed', e)
      }
      o.db.close()
      try {
        swapInRestore(staged, o.dbFile)
      } finally {
        // Reopen whatever is in place now: the restored database, or the old one if the swap failed.
        app.relaunch()
        app.exit(0)
      }
      return true
    }
  }
}

/** Where backups live, next to the database. */
export const backupDirFor = (userData: string): string => join(userData, 'backups')
