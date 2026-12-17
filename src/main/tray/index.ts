import { Menu, Tray } from 'electron'
import type { Project, Session } from '@shared/types'
import { trayIcon } from './icon'
import { formatClock } from '@shared/format'

export interface TrayDeps {
  current: () => Session | null
  todayMs: () => number
  /** Today's expected minutes; 0 on days off. */
  todayExpectedMin: () => number
  toggle: () => void
  /** Planned clock-out time of the running session, epoch ms; null = none. */
  plannedStop: () => number | null
  projects: () => Project[]
  /** Start on a project, or move the running session to it. */
  startOn: (projectId: number) => void
  open: () => void
  quit: () => void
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
    const curName = projects.find((p) => p.id === cur?.projectId)?.name
    const expected = d.todayExpectedMin()
    // Quantized so the icon is only redrawn when the arc visibly moves.
    const progress = expected > 0 ? Math.min(1, Math.floor((ms / (expected * 60000)) * 72) / 72) : 0
    const key = `${progress}:${running}`
    if (key !== glyph) (tray.setImage(trayIcon({ progress, running })), (glyph = key))
    const nextTitle = running || ms > 0 ? ` ${fmtHM(ms)}` : ''
    if (nextTitle !== title) (tray.setTitle(nextTitle, { fontType: 'monospacedDigit' }), (title = nextTitle))
    const at = running ? d.plannedStop() : null
    const today = `Today: ${fmtHM(ms)}${expected > 0 ? ` of ${fmtHM(expected * 60000)}` : ''}`
    const nextMenu = JSON.stringify([running, cur?.projectId ?? null, curName ?? null, projects.map((p) => [p.id, p.name]), at, today])
    if (nextMenu !== menuKey) {
      menuKey = nextMenu
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: running ? `Pause${curName ? ` (${curName})` : ''}` : 'Start', click: d.toggle },
          {
            label: running ? 'Switch project' : 'Start on',
            enabled: projects.length > 0,
            submenu: projects.map((p) => ({
              label: p.name,
              type: 'radio' as const,
              checked: running && p.id === cur?.projectId,
              click: () => d.startOn(p.id)
            }))
          },
          ...(at !== null ? [{ label: `Clocking out at ${formatClock(at)}`, enabled: false }] : []),
          { label: today, enabled: false },
          { type: 'separator' },
          { label: 'Open TTT', click: d.open },
          { label: 'Quit', click: d.quit }
        ])
      )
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
