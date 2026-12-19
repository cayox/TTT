import { app, BrowserWindow, crashReporter, dialog, globalShortcut, nativeTheme, powerMonitor, shell } from 'electron'
import { readFileSync } from 'node:fs'
import { arch, release, tmpdir } from 'node:os'
import { createTray } from './tray'
import { startupSessionEnd } from './recovery'
import { EVENT_DATA_REPLACED, EVENT_PROJECTS_CHANGED, EVENT_SESSIONS_CHANGED, EVENT_UPDATE_CHANGED } from '@shared/ipc'
import { join } from 'node:path'
import { DbOpenError, openUnmigrated, upgradeDb, type DB } from './db'
import { registerIpc } from './ipc'
import { createRepos } from './db/repos'
import { integrity, listBackups } from './db/backup'
import { latestGoodBackup, restoreFile } from './db/restore'
import { rangeStats, totalBalance, dateKey, startOfDay, projectTotals, addDays, workByDay, workedMinutesByDay, type DayTarget } from '@shared/time'
import { unionLength } from '@shared/intervals'
import { createWifiWatcher } from './wifi/watcher'
import { isDayOff } from './dayOff'
import { getCurrentNetwork } from './wifi/ssid'
import { locate, locationStatus, openLocationSettings, recentFix, registerHelper, requestLocation } from './wifi/location'
import { createExporter } from './export'
import { monthHours, monthOf, monthTotals, projectHoursIn } from '@shared/hours'
import { parseChangelog } from '@shared/changelog'
import { createUpdater } from './update'
import { REPO } from './update/releases'
import { takeInstallOutcome, updateLogFile } from './update/outcome'
import { removeLeftoverDownloads } from './update/leftovers'
import { createDataTools, backupDirFor } from './data'
import { initLog, logFile, logLine, logRepeated, recentLog } from './log'
import { createNotifier } from './notify'
import { createAwayWatcher, type AwayChoice } from './away'
import { dueReminders, restReminder } from './coach'
import { suggestProject } from '@shared/suggest'
import { missingDays } from '@shared/missing'
import { holidayChecker } from '@shared/holidays'
import { roundToStep } from '@shared/slots'
import { parseTttUrl } from './url'
import { guardStartup, launchedHidden } from './startup'
import { createMainWindow } from './window'
import { createTargets } from './targets'
import { setAppMenu } from './menu'
import { cleanPatch } from '@shared/settings'
import { formatClock, formatDuration, formatDurationLong } from '@shared/format'
import type { Session, UpdateState } from '@shared/types'
import type { ChangelogEntry } from '@shared/changelog'

// `npm run dev` keeps its own data, lock and crash dumps in Application Support/TTT-dev: a branch
// with a new migration would otherwise upgrade the real database for good, and a dev build would
// refuse to start (or hand over to) the installed TTT. Before anything reads the path or takes the lock.
if (!app.isPackaged) {
  const devData = join(app.getPath('appData'), 'TTT-dev')
  app.setPath('userData', devData)
  app.setPath('crashDumps', join(devData, 'Crashpad'))
}

// Native crashes (main, renderer, GPU) leave a minidump under ~/Library/Application Support/TTT/Crashpad; nothing is sent anywhere.
crashReporter.start({ uploadToServer: false })

/** The open database, so a failed startup can still close it. */
let openedDb: DB | null = null
let quitting = false
/** Set when startup has finished: until then there are no IPC handlers, so no window may open. */
let started = false
/** ttt:// links that arrived before the app was ready. */
const pendingUrls: string[] = []
let handleUrl: (url: string) => void = (url) => void pendingUrls.push(url)

const mainWindow = createMainWindow({
  preload: join(__dirname, '../preload/index.js'),
  page: join(__dirname, '../renderer/index.html'),
  // Only in development: a packaged app never loads a page named by its environment.
  devUrl: !app.isPackaged ? (process.env.ELECTRON_RENDERER_URL ?? null) : null,
  quitting: () => quitting,
  logPath: logFile
})
const mainWin = (): BrowserWindow | null => mainWindow.get()

function showWindow(page?: 'settings'): void {
  // Startup opens the window when it is done; before that its page would find no handlers.
  if (!started) return
  if (page) mainWindow.navigate(page)
  else mainWindow.show()
}

// Another TTT is running: it gets the focus (second-instance), and this one leaves at once. Nothing
// else is registered here, above all not start(), which would open the same database a second time.
if (!app.requestSingleInstanceLock()) app.exit(0)
else {
  app.on('second-instance', () => showWindow())
  app.on('before-quit', () => (quitting = true))
  // macOS delivers ttt:// links here, also when the click launched the app.
  app.on('open-url', (e, url) => {
    e.preventDefault()
    handleUrl(url)
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  void app.whenReady().then(async () =>
    guardStartup(start, {
      log: (e) => {
        // A failure before the log existed (or creating it) goes to a log in the temp folder instead.
        if (!logFile()) {
          try {
            initLog(join(tmpdir(), 'TTT-logs'))
          } catch {
            /* the dialog still reports it */
          }
        }
        logLine('fatal', 'startup failed:', e)
      },
      paths: () => ({ log: logFile(), data: app.getPath('userData') }),
      showError: (title, body) => dialog.showErrorBox(title, body),
      exit: (code) => {
        try {
          openedDb?.close()
        } catch {
          /* exiting anyway */
        }
        app.exit(code)
      }
    })
  )
}

async function start(): Promise<void> {
  if (quitting) return
  const userData = app.getPath('userData')
  const logDir = join(userData, 'logs')
  const logPath = initLog(logDir)
  console.info(
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive: getSystemVersion may be missing outside Electron
    `[app] TTT ${app.getVersion()} (${app.isPackaged ? 'packaged' : 'dev'}) starting; Electron ${process.versions.electron}, macOS ${process.getSystemVersion?.() ?? release()}, ${arch()}; crash dumps go to ${app.getPath('crashDumps')}`
  )
  const outcome = takeInstallOutcome(logDir)
  if (outcome) {
    const line = `[update] last install: ${outcome.result}, ${outcome.detail} (details in ${updateLogFile(logDir)})`
    if (outcome.result === 'installed') console.info(line)
    else console.warn(line)
  }
  void removeLeftoverDownloads(app.getPath('temp')).then((n) => n && console.info(`[update] removed ${n} leftover download${n > 1 ? 's' : ''}`))
  // Opened by the login item: start quietly in the menu bar, without a window or Dock icon.
  const hidden = launchedHidden(process.argv, process.platform, () => app.getLoginItemSettings().wasOpenedAtLogin)
  if (hidden) {
    app.dock?.hide()
    console.info('[app] opened at login; starting in the menu bar')
  }
  // Packaged builds get the icon from build/icon.icns; in dev the Dock would show Electron's.
  if (!app.isPackaged) app.dock?.setIcon(join(__dirname, '../../build/icon.png'))
  setAppMenu({ dev: !app.isPackaged, openSettings: () => showWindow('settings') })
  app.setAboutPanelOptions({ applicationName: 'TTT', credits: 'Time Tracking Tool' })
  if (app.isPackaged) app.setAsDefaultProtocolClient('ttt')
  nativeTheme.themeSource = 'system'
  const dbFile = join(userData, 'ttt.db')
  const backupDir = backupDirFor(userData)
  /** Puts a backup in place of the database (kept next to it as ttt.db.replaced-…) and starts TTT again. */
  const restoreAndRelaunch = (backupFile: string): void => {
    const kept = restoreFile(backupFile, dbFile)
    console.warn(`[db] restored ${backupFile}${kept ? `; the replaced database is kept as ${kept}` : ''}`)
    app.relaunch()
    app.exit(0)
  }

  // Opened without upgrading it first: a damaged database must be checked before anything writes to it.
  let db: DB
  try {
    db = openUnmigrated(dbFile)
  } catch (e) {
    // Damaged or not a database at all: offer the newest backup that works. Anything else (no
    // permission, locked, a disk error) is reported by the startup guard: a backup would not help.
    const latest = e instanceof DbOpenError && e.kind === 'damaged' ? latestGoodBackup(backupDir) : null
    if (!latest) throw e
    console.error('[db] cannot open the database:', e)
    const { response } = await dialog.showMessageBox({
      type: 'error',
      message: "TTT's database cannot be read",
      detail: `${(e as Error).message}\n\nThe newest working backup is from ${new Date(latest.at).toLocaleString()}. The unreadable file is kept next to it.`,
      buttons: ['Restore backup', 'Quit'],
      // Enter must never replace the database; restoring takes a deliberate click.
      defaultId: 1,
      cancelId: 1
    })
    if (response === 0) {
      restoreAndRelaunch(latest.path)
      return
    }
    app.quit()
    return
  }
  openedDb = db

  // A damaged database: offer the newest working backup before anything writes to it.
  const health = integrity(db)
  // The check could not run (a disk error, a lock): that says nothing about the data, so no restore is offered.
  if (!health.ok && !health.damaged) throw new Error(`TTT could not check its database (${health.detail}). Nothing was changed.`)
  if (!health.ok) {
    console.error('[db] integrity check failed:', health.detail)
    const latest = latestGoodBackup(backupDir)
    const { response } = await dialog.showMessageBox({
      type: 'error',
      message: "TTT's database looks damaged",
      detail: `SQLite reports: ${health.detail.slice(0, 300)}\n\n${latest ? `The newest working backup is from ${new Date(latest.at).toLocaleString()}. The damaged file is kept next to it.` : 'There is no working backup to restore.'}`,
      buttons: latest ? ['Restore backup', 'Continue anyway', 'Quit'] : ['Continue anyway', 'Quit'],
      // Enter quits and changes nothing: neither the restore nor writing to a damaged file happens by accident.
      defaultId: latest ? 2 : 1,
      cancelId: latest ? 2 : 1
    })
    const choice = latest ? ['restore', 'continue', 'quit'][response] : ['continue', 'quit'][response]
    if (choice === 'quit') {
      db.close()
      app.quit()
      return
    }
    if (choice === 'restore' && latest) {
      db.close()
      restoreAndRelaunch(latest.path)
      return
    }
  }

  // Throws a DbOpenError (database from a newer TTT, no safety copy, failed upgrade) with nothing changed.
  upgradeDb(db, dbFile, { backupDir })
  const r = createRepos(db)

  r.settings.upgradeMonthlyHours()

  /**
   * When tracking starts or stops (by hand or automatically): now, or the given time, rounded to
   * the interval as set. A start never goes back before the last session ended, so they cannot overlap.
   */
  const rounded = (ts: number): number => {
    const s = r.settings.get()
    return roundToStep(ts, s.timeStep, s.trackRounding)
  }
  const startTime = (ts: number = Date.now()): number => Math.max(rounded(ts), r.sessions.lastEnd() ?? -Infinity)
  const stopTime = (ts: number = Date.now()): number => rounded(ts)

  const { daysOff, targetsFor, statsInput } = createTargets(r)
  const meta = {
    get: (k: string): number | null => {
      const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(k) as { value: string } | undefined
      return row ? Number(row.value) : null
    },
    set: (k: string, v: number): void => void db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(k, String(v)),
    del: (k: string): void => void db.prepare('DELETE FROM meta WHERE key = ?').run(k)
  }
  const notify = createNotifier({ enabled: () => r.settings.get().notifications, onClick: () => showWindow() })
  const projectName = (id: number | null | undefined): string | null => (id == null ? null : (r.projects.get(id)?.name ?? null))

  // Auto-tracking by work network or work place: sessions started here go to its project.
  const watcher = createWifiWatcher({
    getNetwork: getCurrentNetwork,
    getLocation: async () => recentFix(),
    getSettings: () => r.settings.get(),
    now: Date.now,
    isRunning: () => !!r.sessions.current(),
    isWifiSession: () => r.sessions.current()?.source === 'wifi',
    learnRouter: (name, routerId) => {
      r.settings.set({ networkRouters: { ...r.settings.get().networkRouters, [name]: routerId } })
    },
    // Kept in meta like the planned stop, so a restart at the office does not start tracking again.
    // Marked as vacation, sick or a holiday: being at work does not start tracking.
    isDayOff: isDayOff({ overrides: r.overrides, isHoliday: (d) => holidayChecker(r.settings.get().holidayRegion)(d) }),
    loadHold: () => meta.get('wifiHold'),
    saveHold: (since) => (since === null ? meta.del('wifiHold') : meta.set('wifiHold', since)),
    lastAlive: () => meta.get('heartbeat'),
    log: (line) => console.info(line),
    onStart: (ssid) => {
      const s = r.sessions.start('wifi', startTime(), r.projects.forSsid(ssid))
      changed()
      const p = projectName(s.projectId)
      notify('autoTrack', 'Tracking started', `At ${ssid}${p ? `, for ${p}` : ''}. Pause any time from the menu bar.`)
    },
    onStop: (leftTs) => {
      const s = r.sessions.stop(stopTime(leftTs))
      changed()
      notify(
        'autoTrack',
        'Tracking stopped',
        `You left work. The session ended at ${formatClock(s?.endTs ?? leftTs)}; ${formatDuration(todayMs() / 60000)} today.`
      )
    }
  })

  // A session left open by the previous run. With a fresh heartbeat TTT was only restarted (an
  // update, a quick quit), so it goes on, also past midnight. Otherwise it ends at the last
  // heartbeat, since the time without TTT is not known to be work (recovery.ts). Either way an
  // ended session is announced. A Wi-Fi session then starts afresh on the first poll if you are
  // still at work.
  const now0 = Date.now()
  const open = r.sessions.current()
  if (open) {
    const ended = startupSessionEnd(open, meta.get('heartbeat'), startOfDay(now0), now0)
    if (ended) {
      // Rounded like any other automatic stop.
      const end = stopTime(ended.end)
      const kept = r.sessions.stop(end)
      console.info(
        `[recovery] ended a ${open.source} session left open since ${new Date(open.startTs).toISOString()} at ${new Date(end).toISOString()} (${ended.reason === 'earlierDay' ? 'from an earlier day' : 'TTT was not running'}${kept ? '' : '; empty, so removed'})`
      )
      const since = `${new Date(open.startTs).toLocaleDateString()} ${formatClock(open.startTs)}`
      if (!kept)
        notify(
          'forgotten',
          'Removed a session left open',
          `It began ${since}, and TTT stopped running before any of it could be counted. Add the time on Today if it was work.`
        )
      else if (ended.reason === 'earlierDay')
        notify(
          'forgotten',
          `Tracking stopped at ${new Date(end).toLocaleDateString()} ${formatClock(end)}`,
          `The session from ${since} was still open when TTT stopped running. The time since was not counted; add it on Today if it was work.`
        )
      else
        notify(
          'forgotten',
          `Tracking stopped at ${formatClock(end)}`,
          `TTT was not running from then until ${formatClock(now0)}, so that time was not counted. Add it on Today if it was work.`
        )
    } else console.info(`[recovery] resuming the running ${open.source} session`)
  }

  // Planned clock-out ("stop at 17:00"), kept in meta so it survives a restart.
  let stopTimer: NodeJS.Timeout | null = null
  let warnTimer: NodeJS.Timeout | null = null
  const clearTimers = (): void => {
    if (stopTimer) (clearTimeout(stopTimer), (stopTimer = null))
    if (warnTimer) (clearTimeout(warnTimer), (warnTimer = null))
  }
  const clearPlannedStop = (): void => {
    clearTimers()
    meta.del('plannedStop')
  }
  /** Ends the running session at ts, and keeps Wi-Fi from starting a new one before you have left. */
  const clockOut = (ts: number = stopTime()) => {
    clearPlannedStop()
    watcher.holdUntilLeave()
    return r.sessions.stop(ts)
  }
  const WARN_BEFORE = 10 * 60000
  const armPlannedStop = (): void => {
    clearTimers()
    const at = meta.get('plannedStop')
    if (at === null) return
    if (!r.sessions.current()) {
      clearPlannedStop()
      return
    }
    const fire = (): void => {
      if (r.sessions.current()) {
        console.info(`[auto] stop: planned clock-out at ${new Date(at).toISOString()}`)
        clockOut(at)
        notify('clockOut', `Clocked out at ${formatClock(at)}`, `${formatDuration(todayMs() / 60000)} today. Have a good evening.`)
      } else clearPlannedStop()
      changed()
    }
    // setTimeout tops out around 24.8 days; a plan is never that far out, but re-check in steps anyway.
    const wait = at - Date.now()
    if (wait <= 0) {
      fire()
      return
    }
    stopTimer = setTimeout(() => (Date.now() >= at ? fire() : armPlannedStop()), Math.min(wait, 3600000))
    if (wait > WARN_BEFORE && wait - WARN_BEFORE <= 3600000)
      warnTimer = setTimeout(() => {
        if (r.sessions.current() && meta.get('plannedStop') === at)
          notify('clockOut', `Clocking out at ${formatClock(at)}`, 'In 10 minutes. Change or cancel it on Today.')
      }, wait - WARN_BEFORE)
  }

  const applyLogin = (): void => {
    if (app.isPackaged && (process.platform === 'darwin' || process.platform === 'win32'))
      app.setLoginItemSettings({ openAtLogin: r.settings.get().launchAtLogin })
  }
  applyLogin()

  /** Today's work, time covered twice counted once. */
  const todayMs = (): number => {
    const now = Date.now()
    const ds = startOfDay(now)
    return unionLength(r.sessions.list(ds, now + 1).map((s) => ({ a: Math.max(s.startTs, ds), b: Math.min(s.endTs ?? now, now) })))
  }
  let hb: NodeJS.Timeout | null = null
  const syncHeartbeat = (): void => {
    const running = !!r.sessions.current()
    if (running && !hb) {
      meta.set('heartbeat', Date.now())
      hb = setInterval(() => {
        try {
          meta.set('heartbeat', Date.now())
        } catch (e) {
          logRepeated('error', '[heartbeat] could not be written', e)
        }
      }, 30000)
    } else if (!running && hb) (clearInterval(hb), (hb = null))
  }
  const suggest = (): number | null => {
    const now = Date.now()
    return suggestProject(
      r.sessions.list(now - 57 * 864e5, now),
      now,
      r.projects.list(false).map((p) => p.id)
    )
  }
  /** projectId undefined = your usual project at this time, else the default. */
  const startManual = (projectId?: number | null) => {
    watcher.markManual()
    clearPlannedStop()
    return r.sessions.start('manual', startTime(), projectId === undefined ? (suggest() ?? undefined) : projectId)
  }
  const toggle = (): Session | null => {
    const res = r.sessions.current() ? clockOut() : startManual()
    changed()
    return res
  }
  const tray = createTray({
    current: () => r.sessions.current(),
    todayMs,
    todayExpectedMin: () => {
      const d = dateKey(Date.now())
      const { expectedMin, credited } = targetsFor(d, d)(d)
      // A credited day off is already complete; there is nothing to fill.
      return credited ? 0 : expectedMin
    },
    balanceMin: () => {
      const i = statsInput()
      const settings = r.settings.get()
      return settings.startingBalance + totalBalance(i.sessions, i.targets, settings, Date.now(), i.first)
    },
    toggle: () => void toggle(),
    plannedStop: () => meta.get('plannedStop'),
    projects: () => r.projects.list(false),
    startOn: (id) => {
      const cur = r.sessions.current()
      if (cur) r.sessions.update(cur.id, { projectId: id })
      else startManual(id)
      changed()
    },
    open: () => showWindow(),
    openSettings: () => showWindow('settings'),
    quit: () => app.quit()
  })
  function broadcast(channel: string, ...args: unknown[]): void {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, ...args)
  }
  function changed(): void {
    if (!r.sessions.current() && meta.get('plannedStop') !== null) clearPlannedStop()
    syncHeartbeat()
    tray.refresh()
    broadcast(EVENT_SESSIONS_CHANGED)
  }
  function projectsChanged(): void {
    tray.refresh()
    broadcast(EVENT_PROJECTS_CHANGED)
  }
  const notifyProjects =
    <A extends unknown[], R>(f: (...a: A) => R) =>
    (...a: A): R => {
      const res = f(...a)
      projectsChanged()
      return res
    }
  const notifyChanged =
    <A extends unknown[], R>(f: (...a: A) => R) =>
    (...a: A): R => {
      const res = f(...a)
      changed()
      return res
    }
  syncHeartbeat()
  armPlannedStop()

  // Time away from the Mac: idle or asleep while a session runs. Asks once you are back.
  const askAway = async ({ from, to }: { from: number; to: number }): Promise<AwayChoice> => {
    const opts = {
      type: 'question' as const,
      message: `You were away from ${formatClock(from)} to ${formatClock(to)}`,
      detail: `${formatDurationLong((to - from) / 60000)} without using your Mac while the timer ran. Was that work?`,
      buttons: ['Keep it as work', 'Remove it, keep tracking', 'Remove it and pause'],
      defaultId: 1,
      cancelId: 0
    }
    app.focus({ steal: true })
    const w = mainWin()
    const res = w?.isVisible() ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
    console.info(
      `[away] asked about ${Math.round((to - from) / 60000)} min away: ${['keep', 'remove and continue', 'remove and pause'][res.response] ?? 'keep'}`
    )
    return (['keep', 'dropContinue', 'dropPause'] as const)[res.response] ?? 'keep'
  }
  const away = createAwayWatcher({
    now: Date.now,
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    current: () => r.sessions.current(),
    idleMinutes: () => r.settings.get().idleMinutes,
    maxSessionHours: () => r.settings.get().maxSessionHours,
    ask: askAway,
    stopAt: (ts, resuming) => {
      // Cutting the time away out of a session that goes on is not a clock-out: a planned stop
      // stays (its timer fires on the resumed session) and auto-tracking is not put on hold.
      // Both are rounded to the interval like a stop by hand or by Wi-Fi.
      if (resuming) return void r.sessions.stop(stopTime(ts))
      clockOut(stopTime(ts))
      changed()
    },
    resumeAt: (ts, like) => {
      try {
        r.sessions.add({ startTs: startTime(ts), endTs: null, source: like.source, note: '', projectId: like.projectId })
      } finally {
        changed()
      }
    },
    onForgotten: (e) => {
      console.info(`[away] forgotten session: ${e.kind === 'stopped' ? `stopped at ${new Date(e.at).toISOString()}` : `running for ${e.hours} h`}`)
      if (e.kind === 'stopped')
        notify(
          'forgotten',
          'Stopped a forgotten session',
          `It had been running since ${formatClock(e.session.startTs)}. It now ends at ${formatClock(stopTime(e.at))}, when you were last at your Mac.`
        )
      else notify('forgotten', `Tracking for ${e.hours} hours`, 'Still working? Pause from the menu bar if you forgot to stop.')
    }
  })
  powerMonitor.on('suspend', () => {
    const cur = r.sessions.current()
    console.info(`[power] sleep${cur ? ` with a ${cur.source} session running` : ''}`)
    // Wi-Fi sessions handle sleep themselves (the watcher ends them at the last sighting).
    if (cur?.source === 'manual') away.suspended(Date.now())
  })
  powerMonitor.on('resume', () => {
    console.info('[power] wake')
    away.resumed()
    // Timers do not run during sleep: a planned clock-out that fell into it is done now, at its time.
    armPlannedStop()
    tray.refresh()
    broadcast(EVENT_SESSIONS_CHANGED)
  })
  const awayTimer = setInterval(() => {
    try {
      away.tick()
    } catch (e) {
      logRepeated('error', '[away] tick failed', e)
    }
  }, 15000)

  // Reminders during the day: hours done, breaks due. Each at most once a day.
  const sent = new Map<string, string>()
  const coachTick = (): void => {
    const cur = r.sessions.current()
    if (!cur) return
    const now = Date.now()
    const today = dateKey(now)
    const settings = r.settings.get()
    // From yesterday on, so a night shift that began then is judged whole for the counted time.
    const sessions = r.sessions.list(startOfDay(now) - 864e5, now + 1)
    const work = workByDay(sessions, now)[today] ?? []
    const { expectedMin, credited } = targetsFor(today, today)(today)
    const countedMin = workedMinutesByDay(sessions, now, settings)[today] ?? 0
    const due = dueReminders({ now, work, running: true, expectedMin, credited, breakRules: settings.breakRules, countedMin })
    // §5: started too soon after the previous working day (checked here, so every way of starting is covered).
    const rest = settings.breakRules ? restReminder(cur, r.sessions.list(cur.startTs - 864e5, cur.startTs)) : null
    if (rest) due.push(rest)
    for (const rem of due) {
      const k = `notified:${rem.key}`
      if (sent.get(k) === today || meta.get(k) === startOfDay(now)) continue
      sent.set(k, today)
      meta.set(k, startOfDay(now))
      notify(rem.kind, rem.title, rem.body)
    }
  }
  const coachTimer = setInterval(() => {
    try {
      coachTick()
    } catch (e) {
      logRepeated('error', '[coach] tick failed', e)
    }
  }, 30000)

  const exporter = createExporter(r, statsInput)
  const data = createDataTools({
    db,
    repos: r,
    dbFile,
    backupDir,
    saveText: exporter.saveText,
    onReplaced: () => {
      clearPlannedStop()
      changed()
      projectsChanged()
      broadcast(EVENT_DATA_REPLACED)
    }
  })
  // One backup a day: at launch, and checked every few hours for Macs that never quit TTT.
  data.daily()
  const backupTimer = setInterval(() => {
    try {
      data.daily()
    } catch (e) {
      logRepeated('error', '[backup] daily backup failed', e)
    }
  }, 3 * 3600000)

  // Start or pause from anywhere.
  let shortcut = ''
  const onShortcut = (): void => {
    const s = toggle()
    const running = !!r.sessions.current()
    const p = projectName(s?.projectId)
    notify('always', running ? 'Tracking started' : 'Paused', running ? (p ? `On ${p}.` : 'Timer is running.') : `${formatDuration(todayMs() / 60000)} today.`)
  }
  /** Moves the shortcut to accel ('' = none). The old one stays until the new one is claimed, so a refused one loses nothing. */
  const applyShortcut = (accel: string): boolean => {
    if (accel === shortcut) return true
    if (accel && !globalShortcut.register(accel, onShortcut)) return false
    if (shortcut) globalShortcut.unregister(shortcut)
    shortcut = accel
    return true
  }
  if (!applyShortcut(r.settings.get().globalShortcut)) console.warn('[shortcut] could not register', r.settings.get().globalShortcut)

  // ttt://start?project=Name, ttt://pause, ttt://toggle, ttt://open?page=history
  // Any web page can offer such a link, and the browser only asks once whether to open TTT, so
  // every start, pause or switch made by a link says so in a notification, also with notifications off.
  const announceUrl = (what: string): void => {
    const running = r.sessions.current()
    const p = projectName(running?.projectId)
    notify(
      'always',
      `${what} by a ttt:// link`,
      running ? `Tracking${p ? ` on ${p}` : ''} since ${formatClock(running.startTs)}.` : `${formatDuration(todayMs() / 60000)} today.`
    )
  }
  const runUrl = (url: string): void => {
    const a = parseTttUrl(url)
    if (!a) {
      console.warn('[url] ignored', url.slice(0, 200))
      return
    }
    console.info(`[url] ${a.kind}`)
    if (a.kind === 'start') {
      const want = a.project?.toLowerCase()
      const p = want ? r.projects.list(false).find((x) => String(x.id) === want || x.name.trim().toLowerCase() === want) : undefined
      const cur = r.sessions.current()
      if (cur && p && cur.projectId !== p.id) {
        r.sessions.update(cur.id, { projectId: p.id })
        announceUrl('Switched project')
      } else if (!cur) {
        startManual(p?.id)
        announceUrl('Started')
      }
    } else if (a.kind === 'pause') {
      if (r.sessions.current()) {
        clockOut()
        announceUrl('Paused')
      }
    } else if (a.kind === 'toggle') {
      toggle()
      announceUrl(r.sessions.current() ? 'Started' : 'Paused')
      return
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the branches above narrow kind to 'open'; kept as an explicit check
    } else if (a.kind === 'open') {
      // The window may not exist or not have loaded yet; it receives the page once it has.
      if (a.page) mainWindow.navigate(a.page)
      else mainWindow.show()
      return
    }
    changed()
  }
  const handleUrlNow = (url: string): void => {
    try {
      runUrl(url)
    } catch (e) {
      console.error('[url] failed', e)
    }
  }

  // Bundled as an extra resource; in dev it is read straight from the repo.
  let changelog: ChangelogEntry[] | null = null
  const readChangelog = (): ChangelogEntry[] => {
    if (changelog) return changelog
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- resourcesPath is undefined outside a packaged app
    const paths = [join(process.resourcesPath ?? '', 'CHANGELOG.md'), join(app.getAppPath(), '../../CHANGELOG.md'), join(process.cwd(), 'CHANGELOG.md')]
    for (const p of paths) {
      try {
        return (changelog = parseChangelog(readFileSync(p, 'utf8')))
      } catch {
        /* try the next one */
      }
    }
    return (changelog = [])
  }

  const updater = createUpdater({
    currentVersion: app.getVersion(),
    tempDir: app.getPath('temp'),
    logDir,
    getSettings: () => r.settings.get(),
    setSettings: (patch) => void r.settings.set(patch),
    onChange: (state: UpdateState) => broadcast(EVENT_UPDATE_CHANGED, state),
    quit: () => app.quit()
  })
  app.on('before-quit', () => {
    console.info('[app] quitting')
    updater.stop()
    clearInterval(awayTimer)
    clearInterval(coachTimer)
    clearInterval(backupTimer)
    globalShortcut.unregisterAll()
  })
  // Last: nothing may touch the database after this. Closing it checkpoints the WAL into ttt.db.
  app.on('will-quit', () => {
    watcher.stop()
    clearTimers()
    tray.destroy()
    try {
      // The last sign of life, so a session still running ends here if TTT stays closed for long (resume.ts).
      if (r.sessions.current()) meta.set('heartbeat', Date.now())
      if (hb) (clearInterval(hb), (hb = null))
      db.close()
      openedDb = null
    } catch (e) {
      console.error('[db] could not close the database', e)
    }
  })

  const diagnostics = (): string => {
    const s = r.settings.get()
    const counts = db.prepare('SELECT COUNT(*) AS n, MIN(start_ts) AS first FROM sessions').get() as { n: number; first: number | null }
    const b = listBackups(backupDir)
    // No session contents, notes, names or network names: only shapes and counts.
    return [
      `TTT ${app.getVersion()} (${app.isPackaged ? 'packaged' : 'dev'})`,
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive: getSystemVersion may be missing outside Electron
      `Electron ${process.versions.electron}, macOS ${process.getSystemVersion?.() ?? release()}, ${arch()}`,
      `Sessions: ${counts.n}${counts.first ? `, since ${dateKey(counts.first)}` : ''}; running: ${r.sessions.current() ? 'yes' : 'no'}`,
      `Projects: ${r.projects.list().length}; work networks: ${s.workSsids.length}; work places: ${s.workPlaces.length}; auto-track: ${s.autoTrack}`,
      `Monthly hours: ${Object.keys(s.projectHours).length} projects set, ${Object.values(s.projectHours).reduce((a, l) => a + l.length, 0)} changes; break rules: ${s.breakRules}; deduct: ${s.deductBreaks}`,
      `Idle ask: ${s.idleMinutes} min; forgotten after: ${s.maxSessionHours} h; shortcut: ${shortcut || 'off'}`,
      `Database: ${integrity(db).detail}; schema v${String(db.pragma('user_version', { simple: true }))}; backups: ${b.length}${b[0] ? `, newest ${new Date(b[0].at).toISOString()}` : ''}`,
      '',
      'Recent log:',
      ...recentLog().slice(-80)
    ].join('\n')
  }

  registerIpc(
    {
      'app:ping': () => 'pong',
      'app:version': () => app.getVersion(),
      'app:changelog': () => readChangelog(),
      'app:diagnostics': () => diagnostics(),
      'app:revealLog': () => shell.showItemInFolder(logPath),
      'sessions:current': () => r.sessions.current(),
      'sessions:start': notifyChanged((projectId) => startManual(projectId)),
      'sessions:stop': notifyChanged(() => clockOut()),
      'sessions:stopAt': notifyChanged((endTs) => {
        const cur = r.sessions.current()
        if (!cur || !Number.isFinite(endTs)) return cur
        if (endTs <= Date.now()) return clockOut(Math.max(endTs, cur.startTs))
        console.info(`[auto] clock-out planned for ${new Date(endTs).toISOString()}`)
        meta.set('plannedStop', endTs)
        armPlannedStop()
        return cur
      }),
      'sessions:plannedStop': () => (r.sessions.current() ? meta.get('plannedStop') : null),
      'sessions:cancelPlannedStop': notifyChanged(() => clearPlannedStop()),
      'sessions:list': (a, b) => r.sessions.list(a, b),
      'sessions:add': notifyChanged((s) => r.sessions.add(s)),
      'sessions:update': notifyChanged((id, patch) => r.sessions.update(id, patch)),
      'sessions:remove': notifyChanged((id) => r.sessions.remove(id)),
      'sessions:suggest': () => suggest(),
      'schedule:get': () => r.schedule.get(),
      'schedule:set': (s) => {
        r.schedule.set(s)
        return r.schedule.get()
      },
      'overrides:list': (a, b) => r.overrides.list(a, b),
      'overrides:set': (o) => r.overrides.set(o),
      'overrides:apply': (o) => r.overrides.apply(o),
      'overrides:remove': (d) => r.overrides.remove(d),
      'projects:list': () => r.projects.list(),
      'projects:add': notifyProjects((p) => r.projects.add(p)),
      'projects:update': notifyProjects((id, patch) => r.projects.update(id, patch)),
      'projects:remove': notifyProjects((id) => {
        // Deleting a project that was ever used would rewrite the past: its sessions and its share of old targets.
        if ((r.projects.usage()[id] ?? 0) > 0) throw new Error('This project has sessions. Archive it instead.')
        if ((r.settings.get().projectHours[String(id)] ?? []).some((c) => c.min > 0)) throw new Error('This project has monthly hours. Archive it instead.')
        r.projects.remove(id)
        changed()
      }),
      'projects:usage': () => r.projects.usage(),
      'wifi:current': async () => getCurrentNetwork(),
      'wifi:locationStatus': async () => locationStatus(),
      'wifi:requestLocation': async () => requestLocation(),
      'wifi:openLocationSettings': () => openLocationSettings(),
      'wifi:location': async () => locate(),
      'export:pdf': async (y, m) => exporter.pdf(mainWin(), y, m),
      'export:copyText': (y, m) => exporter.copyText(y, m),
      'export:openWhatsapp': async (y, m) => exporter.openWhatsapp(y, m),
      'export:csv': async (y, m) => exporter.csv(mainWin(), y, m),
      'export:csvDaily': async (y, m) => exporter.csvDaily(mainWin(), y, m),
      'export:ics': async (y, m) => exporter.ics(mainWin(), y, m),
      'export:openLast': () => exporter.openLast(),
      'export:revealLast': () => exporter.revealLast(),
      'export:shareLast': () => exporter.shareLast(mainWin()),
      'data:exportJson': async () => data.exportJson(mainWin()),
      'data:exportCsv': async () => data.exportCsv(mainWin()),
      'data:import': async () => data.importJson(mainWin()),
      'data:backups': () => data.info(),
      'data:backupNow': () => data.backupNow(),
      'data:openBackups': () => data.openFolder(),
      'data:restore': async (name) => data.restore(mainWin(), name),
      'update:state': () => updater.state(),
      'update:check': async () => updater.check(true),
      'update:download': async () => updater.download(),
      'update:install': async () => updater.install(),
      'update:skip': (version) => updater.skip(version),
      'update:dismiss': () => updater.dismiss(),
      'update:openRelease': (version) => {
        const v = version ?? updater.state().releases[0]?.version
        void shell.openExternal(v ? `https://github.com/${REPO}/releases/tag/v${v}` : `https://github.com/${REPO}/releases`)
      },
      'settings:get': () => r.settings.get(),
      'settings:set': (p) => {
        // Validate first: a shortcut the settings would refuse must never be registered.
        const { rejected } = cleanPatch(p)
        if (rejected.length) throw new Error(`Invalid setting${rejected.length > 1 ? 's' : ''}: ${rejected.join(', ')}`)
        // Then claim the shortcut: when another app holds it, nothing is saved.
        const before = shortcut
        if (p.globalShortcut !== undefined && !applyShortcut(p.globalShortcut))
          throw new Error('That shortcut is already used by another app or by macOS. Pick another one.')
        try {
          const res = r.settings.set(p)
          applyLogin()
          return res
        } catch (e) {
          // Not saved: give the old shortcut back.
          applyShortcut(before)
          throw e
        }
      },
      'stats:range': (range) => {
        const i = statsInput()
        const settings = r.settings.get()
        const st = rangeStats(range, i.sessions, i.targets, settings, Date.now(), i.first)
        // All time includes the carried-over starting balance, matching the running balance.
        return range === 'all' ? { ...st, balance: st.balance + settings.startingBalance } : st
      },
      'stats:month': () => {
        const i = statsInput()
        const settings = r.settings.get()
        // Archived projects no longer count toward the monthly hours.
        const projectMin = projectHoursIn(
          settings.projectHours,
          r.projects.list(false).map((p) => p.id),
          monthOf(Date.now())
        )
        return monthHours({ projectMin, sessions: i.sessions, targets: i.targets, settings, now: Date.now() })
      },
      'stats:months': (count) => {
        const i = statsInput()
        return monthTotals({
          // The argument check (ipc/args.ts) has already refused anything but a whole number.
          count: Math.max(1, Math.min(24, Math.trunc(count))),
          sessions: i.sessions,
          targets: i.targets,
          settings: r.settings.get(),
          now: Date.now()
        })
      },
      'stats:projects': (range) => {
        const i = statsInput()
        const now = Date.now()
        const days = rangeStats(range, i.sessions, i.targets, r.settings.get(), now, i.first).days
        if (!days.length) return []
        return projectTotals(i.sessions, startOfDay(days[0].date), startOfDay(addDays(dateKey(now), 1)), now)
      },
      'stats:balance': () => {
        const i = statsInput()
        const settings = r.settings.get()
        return settings.startingBalance + totalBalance(i.sessions, i.targets, settings, Date.now(), i.first)
      },
      'stats:targets': (from, to) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from || to > addDays(from, 400)) throw new Error('Invalid date range')
        const targets = targetsFor(from, to)
        const out: Record<string, DayTarget> = {}
        for (let d = from; d <= to; d = addDays(d, 1)) out[d] = targets(d)
        return out
      },
      'stats:missing': () => {
        const now = Date.now()
        const today = dateKey(now)
        const first = r.sessions.firstStart()
        if (first === null) return []
        // Only the last few weeks: older gaps are history, not something to fix today.
        const from = [dateKey(first), addDays(today, -42)].sort()[1]
        const sessions = r.sessions.list(startOfDay(from), startOfDay(today))
        return missingDays({
          from,
          today,
          worked: workedMinutesByDay(sessions, now),
          schedule: r.schedule.get(),
          overrides: daysOff(from, today),
          settings: r.settings.get()
        })
      }
    },
    { trusted: (e) => mainWindow.isAppFrame(e) }
  )
  // Register the helper before the first poll, so macOS knows it as an app even right after an update.
  void registerHelper()
    .catch((e: unknown) => console.warn('[location] registering the helper failed', e))
    .finally(() => {
      if (!quitting) watcher.start()
    })
  // A dev build cannot install anything, so it does not look for updates by itself either (Settings still can).
  if (app.isPackaged) updater.start()
  started = true
  // At login the window loads in the background, so opening it from the menu bar is instant.
  if (hidden) mainWindow.ensure()
  else mainWindow.show()
  // Links that came in during startup; the window exists now, so none of them opens a second one.
  handleUrl = handleUrlNow
  for (const u of pendingUrls.splice(0)) handleUrlNow(u)
  app.on('activate', () => showWindow())
  console.info('[app] started')
}
