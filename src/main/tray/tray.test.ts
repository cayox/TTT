import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ Menu: {}, Tray: class {} }))
vi.mock('./icon', () => ({ trayIcon: () => null }))
const { fmtHM, nextTickIn, trayMenu } = await import('./index')

describe('tray timing', () => {
  it('wakes just after the next full minute of today while running', () => {
    expect(nextTickIn(true, 5 * 60000 + 59000)).toBe(1050)
    expect(nextTickIn(true, 5 * 60000)).toBe(60000)
    expect(nextTickIn(true, 5 * 60000 + 59990)).toBe(1000)
  })
  it('checks once a minute when idle', () => {
    expect(nextTickIn(false, 123456)).toBe(60000)
  })
  it('formats hours and minutes', () => {
    expect(fmtHM(0)).toBe('0:00')
    expect(fmtHM(61 * 60000 + 59000)).toBe('1:01')
  })
})

describe('tray menu', () => {
  const deps = { toggle: vi.fn(), startOn: vi.fn(), open: vi.fn(), openSettings: vi.fn(), quit: vi.fn() }
  const acme = { id: 1, name: 'Acme', color: 'brass' as const, archived: false }
  const state = { running: true, projectId: 1, projects: [acme], plannedStop: null, todayMs: 125 * 60000, expectedMin: 480, balanceMin: -95 }
  it('shows today, the balance, Settings and Quit with their shortcuts', () => {
    const items = trayMenu(state, deps)
    expect(items.map((i) => i.label ?? i.type)).toEqual([
      'Pause (Acme)',
      'Switch project',
      'Today: 2:05 of 8:00',
      'Balance: −1:35',
      'separator',
      'Open TTT',
      'Settings…',
      'separator',
      'Quit TTT'
    ])
    expect(items.find((i) => i.label === 'Settings…')?.accelerator).toBe('Command+,')
    expect(items.find((i) => i.label === 'Quit TTT')?.accelerator).toBe('Command+Q')
    ;(items.find((i) => i.label === 'Settings…')!.click as () => void)()
    expect(deps.openSettings).toHaveBeenCalledOnce()
  })
  it('shows a planned clock-out and a positive balance', () => {
    const at = new Date(2026, 8, 1, 17, 30).getTime()
    const labels = trayMenu({ ...state, running: false, plannedStop: at, balanceMin: 90 }, deps).map((i) => i.label)
    expect(labels).toContain('Start')
    expect(labels).toContain('Clocking out at 17:30')
    expect(labels).toContain('Balance: +1:30')
  })
})
