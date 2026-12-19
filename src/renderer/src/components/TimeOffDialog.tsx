import { useEffect, useState } from 'react'
import { Button, Input, Modal, Segmented } from './ui'
import { errorText, useToast } from '../lib/toast'
import { dayShort } from '../lib/dates'
import { timeOffProblem, workdaysInRange } from '../lib/days'
import { KIND_NAMES } from '../../../shared/report'
import type { DayKind, DayOverride, Schedule } from '../../../shared/types'

/** Custom days need their own hours, so a stretch only offers the plain kinds. */
const KINDS: DayKind[] = ['vacation', 'sick', 'holiday']

/**
 * Marks a stretch of days off at once (a two-week vacation, say), past or ahead. Days the weekly
 * schedule has off are skipped. All days are saved together, and one Undo puts back whatever each
 * day had before.
 */
export function TimeOffDialog({
  open,
  onClose,
  initialDate,
  schedule,
  onChanged
}: {
  open: boolean
  onClose: () => void
  /** The first and last day the form starts with. */
  initialDate: string
  schedule: Schedule
  onChanged: () => Promise<void>
}) {
  const toast = useToast()
  const [from, setFrom] = useState(initialDate)
  const [to, setTo] = useState(initialDate)
  const [kind, setKind] = useState<DayKind>('vacation')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  useEffect(() => {
    if (!open) return
    setFrom(initialDate)
    setTo(initialDate)
    setTried(false)
  }, [open, initialDate])

  const problem = timeOffProblem(from, to, schedule)
  const days = problem ? [] : workdaysInRange(from, to, schedule)
  const badTo = tried && !!problem && !!from && !!to

  const submit = async (): Promise<void> => {
    setTried(true)
    if (problem) {
      toast.warning("Can't mark these days", { id: 'time-off', description: `${problem}.` })
      return
    }
    if (busy) return
    setBusy(true)
    let before: DayOverride[]
    try {
      before = await window.api['overrides:list'](days[0], days[days.length - 1])
      await window.api['overrides:apply']({ set: days.map((date) => ({ date, kind, expectedMinutes: null })), remove: [] })
    } catch (e) {
      toast.error("Couldn't mark the days", { id: 'time-off', description: errorText(e) })
      setBusy(false)
      return
    }
    await onChanged().catch(() => {
      /* ignore: best effort refresh */
    })
    setBusy(false)
    onClose()
    const kept = before.filter((o) => days.includes(o.date))
    const undo = async (): Promise<void> => {
      try {
        await window.api['overrides:apply']({ set: kept, remove: days.filter((d) => !kept.some((o) => o.date === d)) })
        toast.info('Time off removed', { id: 'time-off' })
      } catch (e) {
        toast.error("Couldn't undo", { id: 'time-off', description: errorText(e) })
      }
      await onChanged().catch(() => {
        /* ignore: best effort refresh */
      })
    }
    toast.success(`${days.length} ${days.length === 1 ? 'day' : 'days'} marked as ${KIND_NAMES[kind].toLowerCase()}`, {
      id: 'time-off',
      description: days.length > 1 ? `${dayShort(days[0])} to ${dayShort(days[days.length - 1])}` : dayShort(days[0]),
      actions: [{ label: 'Undo', onClick: () => void undo() }]
    })
  }

  return (
    <Modal
      open={open}
      title="Add time off"
      description="Marks every workday from the first to the last day. Days your weekly schedule has off are skipped."
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto text-xs text-muted" aria-live="polite">
            {!problem && `${days.length} ${days.length === 1 ? 'workday' : 'workdays'}`}
          </span>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Marking…' : 'Mark days'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4 pb-4 pt-1"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="flex flex-wrap gap-3">
          <div className="w-[9rem]">
            <Input type="date" label="First day" value={from} onChange={(e) => setFrom(e.target.value)} className="[color-scheme:inherit]" />
          </div>
          <div className="w-[9rem]">
            <Input
              type="date"
              label="Last day"
              value={to}
              min={from || undefined}
              invalid={badTo}
              onChange={(e) => setTo(e.target.value)}
              className="[color-scheme:inherit]"
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted">Mark as</span>
          <Segmented<DayKind> label="Mark as" options={KINDS.map((k) => ({ value: k, label: KIND_NAMES[k] }))} value={kind} onChange={setKind} />
        </div>
        {/* Enter in a date field submits. */}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
