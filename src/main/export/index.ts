import { BrowserWindow, ShareMenu, app, clipboard, dialog, shell } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Repos } from '../db/repos'
import { addDays, dateKey, startOfDay, totalBalance, type Targets } from '@shared/time'
import { buildMonthReport, whatsappText, type MonthReport } from '@shared/report'
import { holidayChecker, withHolidays } from '@shared/holidays'
import { csvStyle, reportCsv, reportDailyCsv, reportIcs } from '@shared/data'
import { timesheetHtml } from './timesheet'

const pad = (n: number): string => String(n).padStart(2, '0')

export function createExporter(
  r: Repos,
  statsInput: () => {
    first: number | null
    overrides: ReturnType<Repos['overrides']['list']>
    targets: Targets
    sessions: ReturnType<Repos['sessions']['list']>
  }
) {
  /**
   * The file the last export saved, whatever kind: the PDF, a CSV, a calendar file or the JSON
   * export from Settings. "Open", "Show in Finder" and "Share" in the toast right after an export act
   * on it, so every save sets it.
   */
  let lastSaved: string | null = null

  function report(year: number, month: number): MonthReport {
    const now = Date.now()
    const first = `${year}-${pad(month + 1)}-01`
    const next = dateKey(new Date(year, month + 1, 1).getTime())
    const settings = r.settings.get()
    const all = statsInput()
    // Balance as of the end of this month (or now, for the current month).
    const asOf = Math.min(now, startOfDay(next) - 1)
    // Today follows the running balance rule; the last day of a past month counts in full.
    const balanceAtEnd = settings.startingBalance + totalBalance(all.sessions, all.targets, settings, asOf, all.first, asOf === now)
    const input = {
      year,
      month,
      // A week either side: shifts across the month's edges are judged whole (see buildMonthReport).
      sessions: r.sessions.list(startOfDay(addDays(first, -7)), startOfDay(addDays(next, 7))),
      targets: all.targets,
      // Public holidays (settings.holidayRegion) show and count like days marked as holidays.
      overrides: withHolidays(r.overrides.list(first, addDays(next, -1)), settings.holidayRegion, first, addDays(next, -1)),
      isHoliday: holidayChecker(settings.holidayRegion),
      schedule: r.schedule.get(),
      settings,
      projects: r.projects.list(),
      balanceAtEnd,
      now
    }
    const rep = buildMonthReport(input)
    if (rep.roundMin <= 1) return rep
    // The balance comes from exact times; add what rounding changed this month, so it agrees with
    // "This month" on the sheet. Earlier months stay exact (the footer says so).
    const exact = buildMonthReport({ ...input, settings: { ...settings, exportRoundMin: 0 } })
    return { ...rep, balanceAtEnd: balanceAtEnd + rep.deltaMin - exact.deltaMin }
  }

  async function pdf(parent: BrowserWindow | null, year: number, month: number): Promise<string | null> {
    const rep = report(year, month)
    const opts = {
      title: 'Export timesheet',
      defaultPath: join(app.getPath('documents'), `Timesheet ${year}-${pad(month + 1)}${rep.name ? ` ${rep.name}` : ''}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    }
    const res = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return null

    // Render in a throwaway hidden window; no preload, no scripts needed.
    const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } })
    try {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(timesheetHtml(rep))}`)
      const data = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true })
      await writeFile(res.filePath, data)
    } catch (e) {
      console.error('[export] PDF failed', e)
      throw e
    } finally {
      win.destroy()
    }
    lastSaved = res.filePath
    return res.filePath
  }

  /** Saves text through a save dialog; returns the path, or null when cancelled. */
  async function saveText(parent: BrowserWindow | null, title: string, name: string, ext: string, text: string): Promise<string | null> {
    const opts = { title, defaultPath: join(app.getPath('documents'), name), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }
    const res = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return null
    await writeFile(res.filePath, text, 'utf8')
    lastSaved = res.filePath
    return res.filePath
  }
  const base = (year: number, month: number, name: string): string => `Timesheet ${year}-${pad(month + 1)}${name ? ` ${name}` : ''}`

  return {
    pdf,
    async csv(parent: BrowserWindow | null, year: number, month: number): Promise<string | null> {
      const rep = report(year, month)
      // A BOM so Excel reads umlauts in project names and notes correctly.
      const text = `\ufeff${reportCsv(rep, csvStyle(r.settings.get().csvFormat))}`
      return saveText(parent, 'Export sessions as CSV', `${base(year, month, rep.name)}.csv`, 'csv', text)
    },
    /** One row per day with the timesheet's numbers. */
    async csvDaily(parent: BrowserWindow | null, year: number, month: number): Promise<string | null> {
      const rep = report(year, month)
      const text = `\ufeff${reportDailyCsv(rep, csvStyle(r.settings.get().csvFormat))}`
      return saveText(parent, 'Export days as CSV', `${base(year, month, rep.name)} days.csv`, 'csv', text)
    },
    /** The CSV text of the days, for tests and the clipboard. */
    dailyCsvText: (year: number, month: number): string => reportDailyCsv(report(year, month), csvStyle(r.settings.get().csvFormat)),
    async ics(parent: BrowserWindow | null, year: number, month: number): Promise<string | null> {
      const rep = report(year, month)
      return saveText(parent, 'Export to calendar', `${base(year, month, rep.name)}.ics`, 'ics', reportIcs(rep))
    },
    saveText,
    copyText(year: number, month: number): string {
      const text = whatsappText(report(year, month))
      void clipboard.writeText(text)
      return text
    },
    async openWhatsapp(year: number, month: number): Promise<boolean> {
      const text = whatsappText(report(year, month))
      try {
        await shell.openExternal(`whatsapp://send?text=${encodeURIComponent(text)}`)
        return true
      } catch {
        return false
      }
    },
    openLast: (): void => void (lastSaved && shell.openPath(lastSaved)),
    revealLast: (): void => {
      if (lastSaved) shell.showItemInFolder(lastSaved)
    },
    /** macOS share sheet with the last saved file (usually the timesheet PDF), e.g. to send it through WhatsApp, Mail or AirDrop. */
    shareLast(win: BrowserWindow | null): void {
      if (!lastSaved || !win) return
      new ShareMenu({ filePaths: [lastSaved] }).popup({ window: win })
    }
  }
}
