import { Menu, type MenuItemConstructorOptions } from 'electron'

/**
 * The application menu: the app menu, Edit (so copy, paste and ⌘Z work in text fields and for
 * toasts) and Window. Reload and the developer tools are only there in development; Electron's
 * default menu would offer them in the packaged app too.
 */
export function appMenuTemplate(o: { dev: boolean; openSettings: () => void }): MenuItemConstructorOptions[] {
  return [
    {
      label: 'TTT',
      submenu: [
        { role: 'about', label: 'About TTT' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Command+,', click: o.openSettings },
        { type: 'separator' },
        { role: 'hide', label: 'Hide TTT' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit TTT' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'Window',
      role: 'window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { role: 'close' },
        ...(o.dev ? ([{ type: 'separator' }, { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]) : [])
      ]
    }
  ]
}

export function setAppMenu(o: { dev: boolean; openSettings: () => void }): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(o)))
}
