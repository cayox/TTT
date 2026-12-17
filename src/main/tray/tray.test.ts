import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ Menu: {}, Tray: class {} }))
vi.mock('./icon', () => ({ trayIcon: () => null }))
const { fmtHM, nextTickIn } = await import('./index')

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
