import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Project, Session, Settings } from '../../../shared/types'
import { errorText, useToast } from './toast'

/** Fired by the Settings page after a save so the nav status can refresh. */
export const SETTINGS_CHANGED = 'ttt-settings'

interface Tracker {
  current: Session | null
  settings: Settings | null
  /** All projects, archived included (pickers filter them out). */
  projects: Project[]
  projectById: (id: number | null | undefined) => Project | undefined
  /** Project the next Start uses: picked by hand, else your usual one at this time, else the default. */
  nextProjectId: number | null
  /** Your usual project at this weekday and hour, when there is a habit; null otherwise. */
  suggestedProjectId: number | null
  /** Pick the project: moves the running session, or sets the one the next Start uses. */
  chooseProject: (id: number) => Promise<void>
  busy: boolean
  toggle: () => Promise<void>
  /** When the running session is set to clock out, epoch ms; null = not planned. */
  plannedStop: number | null
  /** Clock out at ts: now or earlier ends the session right away, later schedules it. */
  stopAt: (ts: number) => Promise<void>
  cancelPlannedStop: () => Promise<void>
  /** Why the very first load failed; null once anything loaded. Later failures keep the last known state. */
  loadError: string | null
  /** Loads everything again, e.g. from the error screen. */
  reload: () => Promise<void>
}

const Ctx = createContext<Tracker | null>(null)
/** The clock lives in its own context so only what shows a live time re-renders every second. */
const NowCtx = createContext<number | null>(null)

/** Configured default if active, else the first active project (mirrors the main process). */
export function resolveDefault(projects: Project[], settings: Settings | null): number | null {
  const active = projects.filter((p) => !p.archived)
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- active[0] is undefined when no project is active
  return active.find((p) => p.id === settings?.defaultProjectId)?.id ?? active[0]?.id ?? null
}

/** Shared running-session and project state for the top bar, pages and shortcuts. */
export function TrackerProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Session | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [plannedStop, setPlannedStop] = useState<number | null>(null)
  const [picked, setPicked] = useState<number | null>(null)
  const [suggested, setSuggested] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  // The guard against a second press: state only changes with the next render, so two quick
  // presses (a double click, Space and ⌘↩) would both still see busy as false.
  const busyRef = useRef(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const loaded = useRef(false)
  const toast = useToast()

  const refresh = useCallback(async () => {
    try {
      const [c, s, p, ps, sug] = await Promise.all([
        window.api['sessions:current'](),
        window.api['settings:get'](),
        window.api['projects:list'](),
        window.api['sessions:plannedStop'](),
        window.api['sessions:suggest']().catch(() => null)
      ])
      setCurrent(c)
      setSuggested(sug)
      setPlannedStop(ps)
      setSettings(s)
      setProjects(p)
      loaded.current = true
      setLoadError(null)
    } catch (e) {
      // Without a first load there is nothing to show: say why. Later, keep the last known state.
      if (!loaded.current) setLoadError(errorText(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
    const offS = window.events.onSessionsChanged(() => void refresh())
    const offP = window.events.onProjectsChanged(() => void refresh())
    const offD = window.events.onDataReplaced(() => void refresh())
    const on = (): void => void refresh()
    // The usual project depends on the hour, so look again now and then.
    const iv = setInterval(on, 10 * 60000)
    window.addEventListener('focus', on)
    window.addEventListener(SETTINGS_CHANGED, on)
    return () => {
      offS()
      offP()
      offD()
      clearInterval(iv)
      window.removeEventListener('focus', on)
      window.removeEventListener(SETTINGS_CHANGED, on)
    }
  }, [refresh])

  const pickedValid = projects.some((p) => p.id === picked && !p.archived)
  const suggestedValid = projects.some((p) => p.id === suggested && !p.archived)
  const suggestedProjectId = suggestedValid ? suggested : null
  const nextProjectId = pickedValid ? picked : (suggestedProjectId ?? resolveDefault(projects, settings))

  const toggle = useCallback(async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      if (current) await window.api['sessions:stop']()
      else await window.api['sessions:start'](nextProjectId)
      await refresh()
    } catch (e) {
      toast.error(current ? "Couldn't pause tracking" : "Couldn't start tracking", { description: errorText(e) })
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [current, nextProjectId, refresh, toast])

  const stopAt = useCallback(
    async (ts: number) => {
      try {
        await window.api['sessions:stopAt'](ts)
        await refresh()
      } catch (e) {
        toast.error("Couldn't set the clock-out time", { description: errorText(e) })
      }
    },
    [refresh, toast]
  )

  const cancelPlannedStop = useCallback(async () => {
    try {
      await window.api['sessions:cancelPlannedStop']()
      await refresh()
    } catch (e) {
      toast.error("Couldn't cancel the clock-out", { description: errorText(e) })
    }
  }, [refresh, toast])

  const chooseProject = useCallback(
    async (id: number) => {
      setPicked(id)
      if (current && current.projectId !== id) {
        try {
          await window.api['sessions:update'](current.id, { projectId: id })
          await refresh()
        } catch (e) {
          toast.error("Couldn't switch the project", { description: errorText(e) })
        }
      }
    },
    [current, refresh, toast]
  )

  const value = useMemo(() => {
    const byId = new Map(projects.map((p) => [p.id, p]))
    const projectById = (id: number | null | undefined): Project | undefined => (id == null ? undefined : byId.get(id))
    return {
      current,
      settings,
      projects,
      projectById,
      nextProjectId,
      suggestedProjectId,
      chooseProject,
      busy,
      toggle,
      plannedStop,
      stopAt,
      cancelPlannedStop,
      loadError,
      reload: refresh
    }
  }, [current, settings, projects, nextProjectId, suggestedProjectId, chooseProject, busy, toggle, plannedStop, stopAt, cancelPlannedStop, loadError, refresh])
  return (
    <Ctx.Provider value={value}>
      <NowProvider running={!!current}>{children}</NowProvider>
    </Ctx.Provider>
  )
}

/** Every second while a session runs; otherwise every 30 s, so the pages still roll over to a new day. */
function NowProvider({ running, children }: { running: boolean; children: ReactNode }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    setNow(Date.now())
    const iv = setInterval(() => setNow(Date.now()), running ? 1000 : 30000)
    const wake = (): void => setNow(Date.now())
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      clearInterval(iv)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [running])
  return <NowCtx.Provider value={now}>{children}</NowCtx.Provider>
}

/** The current time, ticking every second while a session runs. Only for components that show a live time. */
export function useNow(): number {
  const v = useContext(NowCtx)
  if (v === null) throw new Error('useNow outside TrackerProvider')
  return v
}

export function useTracker(): Tracker {
  const v = useContext(Ctx)
  if (!v) throw new Error('useTracker outside TrackerProvider')
  return v
}
