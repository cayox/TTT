import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'

vi.mock('electron', () => ({ Menu: {} }))
const { appMenuTemplate } = await import('./menu')

/** Every role and label in the menu, nested items included. */
const flat = (items: MenuItemConstructorOptions[]): string[] =>
  items.flatMap((i) => [i.role ?? i.label ?? i.type ?? '', ...(Array.isArray(i.submenu) ? flat(i.submenu) : [])])

describe('application menu', () => {
  it('has no reload or developer tools in the packaged app', () => {
    const items = flat(
      appMenuTemplate({
        dev: false,
        openSettings: () => {
          /* not used by this test */
        }
      })
    )
    expect(items).not.toContain('reload')
    expect(items).not.toContain('forceReload')
    expect(items).not.toContain('toggleDevTools')
    expect(items).toEqual(expect.arrayContaining(['editMenu', 'quit', 'close', 'Settings…']))
  })
  it('keeps them in development', () => {
    expect(
      flat(
        appMenuTemplate({
          dev: true,
          openSettings: () => {
            /* not used by this test */
          }
        })
      )
    ).toEqual(expect.arrayContaining(['reload', 'toggleDevTools']))
  })
  it('opens Settings with ⌘,', () => {
    const openSettings = vi.fn()
    const app = appMenuTemplate({ dev: false, openSettings })[0].submenu as MenuItemConstructorOptions[]
    const item = app.find((i) => i.label === 'Settings…')!
    expect(item.accelerator).toBe('Command+,')
    ;(item.click as () => void)()
    expect(openSettings).toHaveBeenCalledOnce()
  })
})
