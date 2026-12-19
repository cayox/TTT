import { Menu, Tray, type MenuItemConstructorOptions } from 'electron'
import type { Project, Session } from '@shared/types'
import { trayIcon } from './icon'
import { formatClock, formatDelta } from '@shared/format'

export interface TrayDeps {
  current: () => Session | null
  todayMs: () => number
  /** Today's expected minutes; 0 on days off. */
  todayExpectedMin: () => number
  /** The balance as Today shows it, in minutes. */
  balanceMin: () => number
  toggle: () => void
  /** Planned clock-out time of the running session, epoch ms; null = none. */
  plannedStop: () => number | null
  projects: () => Project[]
  /** Start on a project, or move the running session to it. */
  startOn: (projectId: number) => void
  open: () => void
  /** Opens the window on Settings. */
  openSettings: () => void
  quit: () => void
}

/** What the menu shows; the menu is rebuilt only when this changes. */
export interface TrayState {
  running: boolean
  projectId: number | null
  projects: Project[]
  /** Planned clock-out while running, epoch ms; null = none. */
  plannedStop: number | null
  todayMs: number
  expectedMin: number
  balanceMin: number
}

export function trayMenu(s: TrayState, d: Pick<TrayDeps, 'toggle' | 'startOn' | 'open' | 'openSettings' | 'quit'>): MenuItemConstructorOptions[] {
  const curName = s.running ? s.projects.find((p) => p.id === s.projectId)?.name : undefined
  const today = `Today: ${fmtHM(s.todayMs)}${s.expectedMin > 0 ? ` of ${fmtHM(s.expectedMin * 60000)}` : ''}`
  return [
    { label: s.running ? `Pause${curName ? ` (${curName})` : ''}` : 'Start', click: d.toggle },
    {
      label: s.running ? 'Switch project' : 'Start on',
      enabled: s.projects.length > 0,
      submenu: s.projects.map((p) => ({
        label: p.name,
        type: 'radio' as const,
        checked: s.running && p.id === s.projectId,
        click: () => d.startOn(p.id)
      }))
    },
    ...(s.plannedStop !== null ? [{ label: `Clocking out at ${formatClock(s.plannedStop)}`, enabled: false }] : []),
    { label: today, enabled: false },
    { label: `Balance: ${formatDelta(s.balanceMin)}`, enabled: false },
    { type: 'separator' },
    { label: 'Open TTT', click: d.open },
    { label: 'Settings…', accelerator: 'Command+,', click: d.openSettings },
    { type: 'separator' },
    { label: 'Quit TTT', accelerator: 'Command+Q', click: d.quit }
  ]
}

export function fmtHM(ms: number): string {
  const m = Math.floor(ms / 60000)
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
}

/**
 * When the tray next needs a look: while running, just after today's total reaches its next full
 * minute (the title shows minutes); otherwise once a minute, so the total resets after midnight.
 */
export function nextTickIn(running: boolean, todayMs: number): number {
  if (!running) return 60000
  return Math.min(60000, Math.max(1000, 60000 - (todayMs % 60000) + 50))
}

export function createTray(d: TrayDeps): { refresh: () => void; destroy: () => void } {
  const tray = new Tray(trayIcon({ progress: 0, running: false }))
  tray.setToolTip('TTT')
  let timer: NodeJS.Timeout | null = null
  let glyph = ''
  let title: string | null = null
  let menuKey = ''
  let failing = false

  /** Redraws only what changed: rebuilding the menu while it is open would close it under the pointer. */
  const update = (): number => {
    const cur = d.current()
    const running = !!cur
    const ms = d.todayMs()
    const projects = d.projects().filter((p) => !p.archived)
    const expected = d.todayExpectedMin()
    // Quantized so the icon is only redrawn when the arc visibly moves.
    const progress = expected > 0 ? Math.min(1, Math.floor((ms / (expected * 60000)) * 72) / 72) : 0
    const key = `${progress}:${running}`
    if (key !== glyph) (tray.setImage(trayIcon({ progress, running })), (glyph = key))
    const nextTitle = running || ms > 0 ? ` ${fmtHM(ms)}` : ''
    if (nextTitle !== title) (tray.setTitle(nextTitle, { fontType: 'monospacedDigit' }), (title = nextTitle))
    const state: TrayState = {
      running,
      projectId: cur?.projectId ?? null,
      projects,
      plannedStop: running ? d.plannedStop() : null,
      // Whole minutes, as shown, so the menu is not rebuilt every second.
      todayMs: Math.floor(ms / 60000) * 60000,
      expectedMin: expected,
      balanceMin: Math.round(d.balanceMin())
    }
    const nextMenu = JSON.stringify({ ...state, projects: projects.map((p) => [p.id, p.name]) })
    if (nextMenu !== menuKey) {
      menuKey = nextMenu
      tray.setContextMenu(Menu.buildFromTemplate(trayMenu(state, d)))
    }
    return nextTickIn(running, ms)
  }

  const refresh = (): void => {
    if (timer) (clearTimeout(timer), (timer = null))
    let wait = 60000
    try {
      wait = update()
      failing = false
    } catch (e) {
      // Say it once, not every minute: the next tick tries again (e.g. after the database is back).
      if (!failing) console.error('[tray] refresh failed', e)
      failing = true
    }
    timer = setTimeout(refresh, wait)
  }
  // No click handler: a left click opens the menu, which is the only thing the icon should do.
  refresh()
  return {
    refresh,
    destroy: () => {
      if (timer) (clearTimeout(timer), (timer = null))
      tray.destroy()
    }
  }
}
