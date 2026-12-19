import { useCallback, useMemo } from 'react'
import type { NewSession } from '../../../shared/ipc'
import type { Session } from '../../../shared/types'
import { formatClock } from '../../../shared/format'
import { errorText, useToast } from './toast'
import { useTracker } from './tracker'

/** Session mutations with toast feedback; deletes are immediate and undoable. */
export function useSessionActions(onChanged: () => Promise<void> | void) {
  const toast = useToast()
  const { projectById } = useTracker()

  const run = useCallback(
    async (fn: () => Promise<unknown>, failTitle: string): Promise<boolean> => {
      try {
        await fn()
        await onChanged()
        return true
      } catch (e) {
        toast.error(failTitle, { description: errorText(e) })
        return false
      }
    },
    [onChanged, toast]
  )

  return useMemo(() => {
    const label = (s: { startTs: number; endTs: number | null; projectId?: number | null }): string =>
      `${formatClock(s.startTs)}–${s.endTs ? formatClock(s.endTs) : 'now'}${projectById(s.projectId) ? ` · ${projectById(s.projectId)!.name}` : ''}`

    return {
      async add(d: NewSession): Promise<boolean> {
        const ok = await run(async () => window.api['sessions:add'](d), "Couldn't add the session")
        if (ok) toast.success('Session added', { description: label(d) })
        return ok
      },
      /** With `prev` (the session before the change), the toast offers Undo. */
      async update(id: number, patch: Partial<Omit<Session, 'id'>>, quiet = false, prev?: Session): Promise<boolean> {
        const ok = await run(async () => window.api['sessions:update'](id, patch), "Couldn't save the session")
        if (!ok) return ok
        const back = prev ? (Object.fromEntries(Object.keys(patch).map((k) => [k, prev[k as keyof Session]])) as Partial<Omit<Session, 'id'>>) : null
        const undo = back
          ? [
              {
                label: 'Undo',
                onClick: async () =>
                  void (
                    (await run(async () => window.api['sessions:update'](id, back), "Couldn't undo the change")) &&
                    toast.info('Change undone', { id: `session-${id}` })
                  )
              }
            ]
          : undefined
        if (!quiet) toast.success('Session updated', { id: `session-${id}`, description: prev ? label({ ...prev, ...patch }) : undefined, actions: undo })
        else if (undo) toast.success('Project changed', { id: `session-${id}`, description: projectById(patch.projectId)?.name, actions: undo })
        return ok
      },
      async remove(s: Session): Promise<boolean> {
        const ok = await run(async () => window.api['sessions:remove'](s.id), "Couldn't delete the session")
        if (ok)
          toast.success('Session deleted', {
            description: label(s),
            actions: [
              {
                label: 'Undo',
                onClick: async () => {
                  const back = await run(
                    async () => window.api['sessions:add']({ startTs: s.startTs, endTs: s.endTs, source: s.source, note: s.note, projectId: s.projectId }),
                    "Couldn't restore the session"
                  )
                  if (back) toast.info('Session restored', { description: label(s) })
                }
              }
            ]
          })
        return ok
      }
    }
  }, [run, toast, projectById])
}
