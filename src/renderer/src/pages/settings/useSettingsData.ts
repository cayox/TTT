import { useCallback, useEffect, useRef, useState } from 'react'
import { SETTINGS_CHANGED } from '../../lib/tracker'
import { errorText, useToast } from '../../lib/toast'
import type { ProjectHours } from '../../../../shared/hours'
import type { Schedule, Settings } from '../../../../shared/types'
import { pickKeys, revertPatch } from './patch'

/** Saves part of the settings. Shown at once; taken back, with a toast, when saving fails. Resolves to whether it saved. */
export type Patch = (p: Partial<Settings>, failTitle?: string) => Promise<boolean>
/** Like Patch, but built from the latest settings, so quick changes in a row never undo each other. */
export type PatchFrom = (f: (s: Settings) => Partial<Settings>, failTitle?: string) => Promise<boolean>
/** Changes the project hours from the latest settings. */
export type PatchHours = (f: (h: ProjectHours) => ProjectHours) => Promise<boolean>

/** What every pane gets: the loaded settings and the ways to change them. */
export interface SettingsProps {
  settings: Settings
  patch: Patch
  patchFrom: PatchFrom
  patchHours: PatchHours
}

export type LoadState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; settings: Settings; schedule: Schedule }

/**
 * Settings and schedule for the Settings page. Nothing can be saved before they loaded: a page
 * running on defaults would write them over the real values (every other project's hours, the
 * list of networks) with the first change.
 */
export function useSettingsData(onLoad?: (s: Settings) => void) {
  const toast = useToast()
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  /** The settings as last loaded or changed, for changes made from toasts and other late callbacks. */
  const latest = useRef<Settings | null>(null)
  /** The schedule as last saved, to go back to when saving a change fails. */
  const savedSchedule = useRef<Schedule | null>(null)
  const loaded = useRef(onLoad)
  loaded.current = onLoad

  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    Promise.all([window.api['schedule:get'](), window.api['settings:get']()]).then(
      ([schedule, settings]) => {
        if (!live) return
        latest.current = settings
        savedSchedule.current = schedule
        setState({ status: 'ready', settings, schedule })
        loaded.current?.(settings)
      },
      (e: unknown) => live && setState({ status: 'error', message: errorText(e) })
    )
    return () => {
      live = false
    }
  }, [attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  const show = useCallback((settings: Settings): void => setState((s) => (s.status === 'ready' ? { ...s, settings } : s)), [])

  // One reusable "Saved" toast: rapid changes refresh it instead of stacking.
  const flash = useCallback(() => {
    window.dispatchEvent(new Event(SETTINGS_CHANGED))
    toast.success('Settings saved', { id: 'settings-saved', duration: 1800 })
  }, [toast])

  const patch: Patch = useCallback(
    async (p, failTitle = "Couldn't save your settings") => {
      const cur = latest.current
      if (!cur) return false
      const before = pickKeys(cur, p)
      latest.current = { ...cur, ...p }
      show(latest.current)
      try {
        await window.api['settings:set'](p)
        flash()
        return true
      } catch (e) {
        latest.current = revertPatch(latest.current, p, before)
        show(latest.current)
        toast.error(failTitle, { id: 'settings-saved', description: errorText(e) })
        return false
      }
    },
    [flash, show, toast]
  )
  const patchFrom: PatchFrom = useCallback(async (f, failTitle) => (latest.current ? patch(f(latest.current), failTitle) : Promise.resolve(false)), [patch])
  const patchHours: PatchHours = useCallback(async (f) => patchFrom((s) => ({ projectHours: f(s.projectHours) })), [patchFrom])

  // Dragging a bar changes the schedule many times a second; save once it settles.
  const scheduleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveSchedule = useCallback(
    (next: Schedule) => {
      setState((s) => (s.status === 'ready' ? { ...s, schedule: next } : s))
      if (scheduleTimer.current) clearTimeout(scheduleTimer.current)
      scheduleTimer.current = setTimeout(() => {
        window.api['schedule:set'](next).then(
          () => {
            savedSchedule.current = next
            flash()
          },
          (e: unknown) => {
            // Back to what is saved, unless the bars have moved on since.
            const saved = savedSchedule.current
            if (saved) setState((s) => (s.status === 'ready' && s.schedule === next ? { ...s, schedule: saved } : s))
            toast.error("Couldn't save your schedule", { id: 'settings-saved', description: errorText(e) })
          }
        )
      }, 450)
    },
    [flash, toast]
  )

  return { state, retry, patch, patchFrom, patchHours, saveSchedule }
}
