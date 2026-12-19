import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS, EVENT_DATA_REPLACED, EVENT_NAVIGATE, EVENT_PROJECTS_CHANGED, EVENT_SESSIONS_CHANGED, EVENT_UPDATE_CHANGED, type Api } from '@shared/ipc'
import type { UpdateState } from '@shared/types'

const api = Object.fromEntries(CHANNELS.map((ch) => [ch, async (...args: unknown[]): Promise<unknown> => ipcRenderer.invoke(ch, ...args)])) as unknown as Api

contextBridge.exposeInMainWorld('api', api)

/**
 * A ttt://open link can arrive while the page is still starting, before React subscribes; main
 * sends it once the page has loaded, and the last one is kept here until someone listens.
 */
let pendingPage: string | null = null
const navListeners = new Set<(page: string) => void>()
ipcRenderer.on(EVENT_NAVIGATE, (_e, page: unknown) => {
  if (typeof page !== 'string') return
  if (navListeners.size) for (const cb of navListeners) cb(page)
  else pendingPage = page
})

contextBridge.exposeInMainWorld('events', {
  onSessionsChanged: (cb: () => void) => {
    const h = (): void => cb()
    ipcRenderer.on(EVENT_SESSIONS_CHANGED, h)
    return () => void ipcRenderer.removeListener(EVENT_SESSIONS_CHANGED, h)
  },
  onProjectsChanged: (cb: () => void) => {
    const h = (): void => cb()
    ipcRenderer.on(EVENT_PROJECTS_CHANGED, h)
    return () => void ipcRenderer.removeListener(EVENT_PROJECTS_CHANGED, h)
  },
  onDataReplaced: (cb: () => void) => {
    const h = (): void => cb()
    ipcRenderer.on(EVENT_DATA_REPLACED, h)
    return () => void ipcRenderer.removeListener(EVENT_DATA_REPLACED, h)
  },
  onNavigate: (cb: (page: string) => void) => {
    navListeners.add(cb)
    if (pendingPage !== null) {
      const page = pendingPage
      pendingPage = null
      // After the subscriber has finished setting up, as a live event would be.
      setTimeout(() => cb(page), 0)
    }
    return () => void navListeners.delete(cb)
  },
  onUpdateChanged: (cb: (state: UpdateState) => void) => {
    const h = (_e: unknown, state: UpdateState): void => cb(state)
    ipcRenderer.on(EVENT_UPDATE_CHANGED, h)
    return () => void ipcRenderer.removeListener(EVENT_UPDATE_CHANGED, h)
  }
})
