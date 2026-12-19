import { app, BrowserWindow, dialog, nativeTheme, session, shell, type IpcMainInvokeEvent } from 'electron'
import { EVENT_NAVIGATE } from '@shared/ipc'
import { ALLOWED_PERMISSIONS, createCrashGuard, externalLink, isAppUrl } from './guards'

export interface MainWindowOpts {
  preload: string
  /** The built renderer page. */
  page: string
  /** Vite's dev server, in development only; null in a packaged build. */
  devUrl: string | null
  /** While false, closing the window only hides it (TTT lives on in the menu bar). */
  quitting: () => boolean
  /** Shown when the page keeps crashing, so the user knows where to look. */
  logPath: () => string | null
}

/**
 * The one app window: created on demand and at most once, locked to its own page, reloaded after a
 * renderer crash (within limits), and able to take a page to show before it has even loaded.
 */
export function createMainWindow(o: MainWindowOpts) {
  let win: BrowserWindow | null = null
  /** A page to show (ttt://open), held until the renderer has loaded and can receive it. */
  let pendingPage: string | null = null
  let loaded = false
  /** Set once the current window has painted; before that, it shows itself (ready-to-show) if asked to. */
  let painted = false
  /** Whether the window should be on screen once it has painted; false while it loads in the background. */
  let wantShow = false
  let askingUnresponsive = false
  /** Set while a hung page is restarted on purpose, so that crash does not count against it. */
  let restarting = false
  const mayReload = createCrashGuard()

  let hardened = false
  /** Deny-by-default for the whole session: no camera, microphone or the like. Needs the app to be ready, so done at the first window. */
  const hardenSession = (): void => {
    if (hardened) return
    hardened = true
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
      const ok = ALLOWED_PERMISSIONS.includes(permission) && isAppUrl(details.requestingUrl, o.devUrl)
      if (!ok) console.warn(`[window] denied permission ${permission}`)
      callback(ok)
    })
    // The synchronous counterpart (navigator.permissions.query, and checks Chromium makes before
    // asking) answers the same way, so no permission reads as granted that a request would refuse.
    const deniedChecks = new Set<string>()
    session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty URL (a blank page) must fall back to the origin too
      const ok = ALLOWED_PERMISSIONS.includes(permission) && isAppUrl(wc?.getURL() || requestingOrigin, o.devUrl)
      if (!ok && !deniedChecks.has(permission)) {
        deniedChecks.add(permission)
        console.warn(`[window] denied permission check ${permission}`)
      }
      return ok
    })
  }

  const deliver = (): void => {
    if (!win || win.isDestroyed() || !loaded || pendingPage === null) return
    win.webContents.send(EVENT_NAVIGATE, pendingPage)
    pendingPage = null
  }

  const create = (): BrowserWindow => {
    hardenSession()
    const w = new BrowserWindow({
      width: 1080,
      height: 720,
      minWidth: 880,
      minHeight: 600,
      show: false,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 18, y: 20 },
      // Matches --bg so there is no flash before the renderer paints.
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1917' : '#e8e4dc',
      // The preload only uses contextBridge and ipcRenderer, which work in the sandbox.
      webPreferences: { preload: o.preload, sandbox: true, contextIsolation: true, webviewTag: false }
    })
    win = w
    loaded = false
    painted = false
    const wc = w.webContents
    w.on('close', (e) => {
      if (!o.quitting()) {
        e.preventDefault()
        w.hide()
      }
    })
    w.on('closed', () => {
      if (win === w) win = null
    })
    w.once('ready-to-show', () => {
      painted = true
      if (wantShow) reveal(w)
    })
    // The Dock icon is only there while the window is; otherwise TTT lives in the menu bar.
    w.on('show', () => void app.dock?.show())
    w.on('hide', () => app.dock?.hide())
    w.on('closed', () => app.dock?.hide())

    // The page never navigates: links to the web open in the browser, anything else goes nowhere.
    wc.on('will-navigate', (e, url) => {
      e.preventDefault()
      const ext = externalLink(url)
      if (ext) void shell.openExternal(ext)
      else console.warn('[window] blocked navigation to', url.slice(0, 200))
    })
    wc.setWindowOpenHandler(({ url }) => {
      const ext = externalLink(url)
      if (ext) void shell.openExternal(ext)
      return { action: 'deny' }
    })
    wc.on('will-attach-webview', (e) => e.preventDefault())

    wc.on('did-start-loading', () => void (loaded = false))
    wc.on('did-finish-load', () => {
      loaded = true
      deliver()
    })
    wc.on('console-message', (e) => {
      if (e.level === 'error') console.error('[renderer]', e.message)
    })
    wc.on('render-process-gone', (_e, d) => {
      console.error('[renderer] gone:', d.reason, `exit code ${d.exitCode}`)
      if (d.reason === 'clean-exit' || w.isDestroyed()) return
      if (restarting) return void (restarting = false)
      if (mayReload(Date.now())) {
        console.info('[renderer] reloading the page')
        wc.reload()
        return
      }
      // Crashing again and again: stop, rather than spin. The menu bar keeps working; Open TTT tries again.
      console.error('[renderer] crashed repeatedly; closing the window')
      w.destroy()
      const log = o.logPath()
      dialog.showErrorBox(
        'TTT’s window keeps crashing',
        `Tracking goes on in the menu bar. Choose Open TTT there to try again.${log ? `\n\nThe log is at ${log}` : ''}`
      )
    })
    const onUnresponsive = async (): Promise<void> => {
      if (askingUnresponsive || w.isDestroyed()) return
      askingUnresponsive = true
      console.warn('[renderer] window unresponsive')
      try {
        const { response } = await dialog.showMessageBox(w, {
          type: 'warning',
          message: 'TTT’s window is not responding',
          detail: 'Tracking goes on in the background. Wait a moment, or reload the window.',
          buttons: ['Wait', 'Reload'],
          defaultId: 0,
          cancelId: 0
        })
        if (response === 1 && !w.isDestroyed()) {
          console.info('[renderer] reloading an unresponsive window')
          restarting = true
          wc.forcefullyCrashRenderer()
          wc.reload()
        }
      } finally {
        askingUnresponsive = false
      }
    }
    w.on('unresponsive', () => void onUnresponsive())
    w.on('responsive', () => console.info('[renderer] window responsive again'))

    if (o.devUrl) void w.loadURL(o.devUrl)
    else void w.loadFile(o.page)
    return w
  }

  /** Brings the window to the front. Without a Dock icon TTT is not the active app, so it has to take focus. */
  const reveal = (w: BrowserWindow): void => {
    app.focus({ steal: true })
    w.show()
    w.focus()
  }

  /** The window, created if there is none (loading in the background until show). Never makes a second one. */
  const ensure = (): BrowserWindow => (win && !win.isDestroyed() ? win : create())

  return {
    get: (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null),
    ensure,
    show(): void {
      wantShow = true
      const w = ensure()
      // A new window shows itself once it is ready to paint.
      if (painted) reveal(w)
    },
    /** Shows the window on a page; works before the page has loaded too. */
    navigate(page: string): void {
      pendingPage = page
      this.show()
      deliver()
    },
    /** Whether an IPC call comes from the main frame of this window, showing the app's own page. */
    isAppFrame(e: IpcMainInvokeEvent): boolean {
      const w = win
      if (!w || w.isDestroyed() || e.sender !== w.webContents) return false
      const frame = e.senderFrame
      return !!frame && frame.parent === null && isAppUrl(frame.url, o.devUrl)
    }
  }
}
