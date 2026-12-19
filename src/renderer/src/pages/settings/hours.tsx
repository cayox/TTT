import { useState } from 'react'
import { useToast } from '../../lib/toast'
import { ClockCounterClockwiseIcon, PlusIcon, XIcon } from '@phosphor-icons/react'
import { Badge, Button, DurationField, IconButton, ProjectLabel } from '../../components/ui'
import { monthLabel } from '../../lib/dates'
import type { Project } from '../../../../shared/types'
import { formatDurationLong } from '../../../../shared/format'
import { addMonths, hoursInMonth, monthOf, moveChange, normalizeChanges, setHoursAt, type HoursChange } from '../../../../shared/hours'

/** A project's monthly hours this month. They are required (0 h is fine), so a missing value is called out. */
export function MonthlyHoursField({
  project,
  changes,
  onChange
}: {
  project: Project
  changes: HoursChange[] | undefined
  onChange: (next: HoursChange[]) => void
}) {
  const month = monthOf(Date.now())
  const set = !!changes?.length
  return (
    <div className="flex shrink-0 items-center gap-2">
      {!set && <span className="text-xs font-medium text-under">Required</span>}
      <DurationField
        ariaLabel={`Monthly hours for ${project.name} (hours:minutes)`}
        value={set ? hoursInMonth(changes, month) : null}
        step={60}
        max={744 * 60}
        onChange={(m) => onChange(setHoursAt(changes, month, m))}
      />
    </div>
  )
}

/**
 * A project's monthly hours with their history: the field corrects the hours in effect now, a
 * change sets new hours from a month on, so earlier months keep what was true then.
 */
export function ProjectHoursRow({
  project,
  changes,
  onChange
}: {
  project: Project
  changes: HoursChange[] | undefined
  onChange: (next: HoursChange[]) => void
}) {
  const [open, setOpen] = useState(false)
  const toast = useToast()
  const month = monthOf(Date.now())
  const list = changes ?? []
  const next = list.find((c) => c.from !== null && c.from > month)
  const edit = (i: number, c: Partial<HoursChange>): void => onChange(normalizeChanges(list.map((x, j) => (j === i ? { ...x, ...c } : x))))
  // Only a finished month moves a change (see MonthInput), and never onto another change's month, which would merge the two.
  const moveTo = (i: number, from: string): void => {
    const moved = moveChange(list, i, from)
    if (moved) onChange(moved)
    else toast.error(`${monthLabel(from)} already has a change`, { id: 'hours-month', description: 'Change the hours there, or pick another month.' })
  }
  const addChange = (): void => {
    let from = addMonths(month, 1)
    while (list.some((c) => c.from === from)) from = addMonths(from, 1)
    onChange(normalizeChanges([...list, { from, min: hoursInMonth(list, from) }]))
    setOpen(true)
  }
  let inEffect = -1
  list.forEach((c, i) => {
    if (c.from === null || c.from <= month) inEffect = i
  })
  return (
    <div className="px-4 py-2">
      <div className="flex items-center justify-between gap-4">
        <span className="flex min-w-0 items-center gap-2">
          <ProjectLabel project={project} className="text-[13px]" />
          {project.archived && <Badge>Archived</Badge>}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {next && !open && (
            <span className="text-xs text-muted">
              {formatDurationLong(next.min)} from{' '}
              {/* eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- the find() above only returns changes with a from */}
              {monthLabel(next.from!)}
            </span>
          )}
          {project.archived ? (
            <span className="tnum text-[13px] text-muted">{formatDurationLong(hoursInMonth(list, month))} now</span>
          ) : (
            <MonthlyHoursField project={project} changes={changes} onChange={onChange} />
          )}
          {list.length > 0 && (
            <IconButton
              size="sm"
              label={`${open ? 'Hide' : 'Show'} the history of ${project.name}'s monthly hours`}
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
            >
              <ClockCounterClockwiseIcon size={14} />
            </IconButton>
          )}
        </div>
      </div>
      {open && (
        <ul className="mt-2 flex flex-col gap-1.5 border-l border-line pl-4 ml-2">
          {list.map((c, i) => (
            // Keyed by position: a row's month only changes once it is committed, and then the list is sorted anew.
            <li key={i} className="flex flex-wrap items-center gap-2 text-[13px]">
              {c.from === null ? (
                <span className="w-44 text-muted">From the start</span>
              ) : (
                <label className="flex w-44 items-center gap-1.5 text-muted">
                  From
                  <MonthInput label={`Month these hours of ${project.name} start`} value={c.from} onCommit={(from) => moveTo(i, from)} />
                </label>
              )}
              <DurationField
                ariaLabel={`Monthly hours of ${project.name} ${c.from === null ? 'from the start' : `from ${monthLabel(c.from)}`}`}
                value={c.min}
                step={60}
                max={744 * 60}
                onChange={(m) => edit(i, { min: m })}
              />
              {i === inEffect && <Badge tone="accent">Now</Badge>}
              {list.length > 1 && (
                <IconButton size="sm" label="Remove this change" onClick={() => onChange(list.filter((_, j) => j !== i))}>
                  <XIcon size={12} />
                </IconButton>
              )}
            </li>
          ))}
          <li>
            <Button variant="ghost" size="sm" icon={<PlusIcon size={13} />} onClick={addChange}>
              Hours change from a month on
            </Button>
          </li>
        </ul>
      )}
    </div>
  )
}

/** A month field that keeps what is typed or stepped to itself until Enter or leaving the field. */
function MonthInput({ label, value, onCommit }: { label: string; value: string; onCommit: (month: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (): void => {
    if (draft !== null && draft !== value && /^\d{4}-\d{2}$/.test(draft)) onCommit(draft)
    // Taken or refused, the field shows what is saved.
    setDraft(null)
  }
  return (
    <input
      type="month"
      aria-label={label}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape' && draft !== null) {
          e.stopPropagation()
          setDraft(null)
        }
      }}
      className="no-drag tnum h-7 rounded-md border border-line-strong bg-raised-solid px-1.5 text-[13px] text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
    />
  )
}
