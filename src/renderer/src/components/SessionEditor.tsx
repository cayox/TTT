import { useState } from 'react'
import { Button, Input, ProjectSelect, TimeField } from './ui'
import { useTracker } from '../lib/tracker'
import { useToast } from '../lib/toast'
import { dateKey } from '../../../shared/time'
import { formatClock } from '../../../shared/format'
import { draftProblem, fieldTs } from '../lib/sessionTimes'
import type { Session } from '../../../shared/types'

export interface SessionDraft {
  startTs: number
  /** Left out for a session that was running when the editor opened and still is: its end is not touched. */
  endTs?: number
  note: string
  projectId: number | null
}

/** Inline add/edit form: start and end date + time, project and note. Running sessions only edit the start. */
export function SessionEditor({
  date,
  initial,
  onSave,
  onCancel,
  compact
}: {
  /** Default date for a new session. */
  date: string
  initial?: Session
  onSave: (draft: SessionDraft) => Promise<void>
  onCancel: () => void
  /** Hide the note field (quick edit on Today). */
  compact?: boolean
}) {
  const { projects, nextProjectId, settings } = useTracker()
  const step = settings?.timeStep ?? 15
  // Whether the session was running is decided once, when the editor opens. If it stops meanwhile
  // (Wi-Fi, a planned clock-out), the end fields take its real end below; the defaults they hold
  // while it runs never become its end, and Save never sends it back to running.
  const [wasRunning] = useState(() => !!initial && initial.endTs === null)
  const running = wasRunning && initial?.endTs === null
  const [projectId, setProjectId] = useState<number | null>(initial ? initial.projectId : nextProjectId)
  const [startDate, setStartDate] = useState(initial ? dateKey(initial.startTs) : date)
  const [start, setStart] = useState(initial ? formatClock(initial.startTs) : '09:00')
  const [endDate, setEndDate] = useState(initial?.endTs ? dateKey(initial.endTs) : date)
  const [end, setEnd] = useState(initial?.endTs ? formatClock(initial.endTs) : '17:00')
  const [note, setNote] = useState(initial?.note ?? '')
  const [seenEnd, setSeenEnd] = useState(initial?.endTs ?? null)
  if ((initial?.endTs ?? null) !== seenEnd) {
    const e = initial?.endTs ?? null
    setSeenEnd(e)
    if (e !== null) {
      setEndDate(dateKey(e))
      setEnd(formatClock(e))
    }
  }
  const [busy, setBusy] = useState(false)

  const toast = useToast()
  const [tried, setTried] = useState(false)
  const now = Date.now()
  const a = fieldTs(initial?.startTs, startDate, start)
  const b = running ? null : fieldTs(initial?.endTs, endDate, end)
  // Which side is wrong drives the red borders; the message itself goes to a toast on Save.
  const error = draftProblem(a, b, now, initial?.endTs != null ? initial.endTs - initial.startTs : 0)
  const badStart = tried && !!error && error.field !== 'end'
  const badEnd = tried && !!error && error.field !== 'start'

  const save = async (): Promise<void> => {
    setTried(true)
    if (error) {
      toast.warning("Can't save this session", {
        id: 'session-editor',
        description: error.field === 'both' ? `${error.text}. Check the start and end dates.` : `${error.text}.`
      })
      return
    }
    setBusy(true)
    try {
      await onSave(b === null ? { startTs: a, note, projectId } : { startTs: a, endTs: b, note, projectId })
      toast.dismiss('session-editor')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-line bg-sunken p-3"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel()
      }}
    >
      <div className="flex flex-wrap items-start gap-3">
        <fieldset className="m-0 flex items-end gap-1.5 border-0 p-0">
          <div className="w-[8.5rem]">
            <Input
              type="date"
              label="Start"
              invalid={badStart}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="[color-scheme:inherit]"
            />
          </div>
          <div className="w-[5.5rem]">
            <TimeField ariaLabel="Start time" invalid={badStart} value={start} onChange={setStart} step={step} />
          </div>
        </fieldset>
        {running ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted">End</span>
            <span className="flex h-8 items-center text-[13px] text-over">Still running</span>
          </div>
        ) : (
          <fieldset className="m-0 flex items-end gap-1.5 border-0 p-0">
            <div className="w-[8.5rem]">
              <Input type="date" label="End" invalid={badEnd} value={endDate} onChange={(e) => setEndDate(e.target.value)} className="[color-scheme:inherit]" />
            </div>
            <div className="w-[5.5rem]">
              <TimeField ariaLabel="End time" invalid={badEnd} value={end} onChange={setEnd} step={step} />
            </div>
          </fieldset>
        )}
        <div className="w-44">
          <ProjectSelect label="Project" projects={projects} value={projectId} onChange={setProjectId} />
        </div>
        {!compact && (
          <div className="min-w-40 flex-1">
            <Input label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
          </div>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          Save
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        {!error && b !== null && <span className="tnum ml-auto text-xs text-faint">{formatLen(b - a)}</span>}
      </div>
    </form>
  )
}

const formatLen = (ms: number): string => {
  const m = Math.round(ms / 60000)
  return `${Math.floor(m / 60)}h ${m % 60}m`
}
