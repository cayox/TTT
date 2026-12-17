import { useCallback, useEffect, useMemo, useState } from 'react'
import type { UpdateState } from '../../../shared/types'
import { errorText, useToast } from './toast'

/** The updater's state, kept in step with the main process. Every action reports its own failure in a toast. */
export function useUpdates(): {
  state: UpdateState | null
  check: () => Promise<void>
  download: () => Promise<void>
  install: () => Promise<void>
  skip: (version: string) => Promise<void>
  dismiss: () => Promise<void>
} {
  const [state, setState] = useState<UpdateState | null>(null)
  const toast = useToast()
  useEffect(() => {
    let live = true
    window.api['update:state']().then(
      (s) => live && setState(s),
      () => undefined
    )
    const off = window.events.onUpdateChanged((s) => live && setState(s))
    return () => {
      live = false
      off()
    }
  }, [])
  // Every call returns the new state, so the UI does not have to wait for the pushed event.
  const call = useCallback(
    async (fn: () => Promise<UpdateState | void>, fail: string) => {
      try {
        const s = await fn()
        if (s) setState(s)
      } catch (e) {
        toast.error(fail, { id: 'update', description: errorText(e) })
      }
    },
    [toast]
  )
  return useMemo(
    () => ({
      state,
      check: () => call(() => window.api['update:check'](), "Couldn't check for updates"),
      download: () => call(() => window.api['update:download'](), "Couldn't download the update"),
      install: () => call(() => window.api['update:install'](), "Couldn't install the update"),
      skip: (version: string) => call(() => window.api['update:skip'](version), "Couldn't skip this version"),
      dismiss: () => call(() => window.api['update:dismiss'](), "Couldn't put the update away")
    }),
    [state, call]
  )
}
