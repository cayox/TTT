import { useEffect, useState } from 'react'
import { ArchiveIcon, ArrowCounterClockwiseIcon, PlusIcon, StarIcon, TrashIcon } from '@phosphor-icons/react'
import { Badge, Button, ColorPicker, DurationField, IconButton, Input, Modal, ProjectDot, cx } from '../../components/ui'
import { resolveDefault, useTracker } from '../../lib/tracker'
import { errorText, useToast } from '../../lib/toast'
import { monthLabel } from '../../lib/dates'
import { PROJECT_COLORS } from '../../../../shared/types'
import type { Project, ProjectColor } from '../../../../shared/types'
import { formatDurationLong } from '../../../../shared/format'
import { addMonths, endHours, hoursInMonth, monthOf, normalizeChanges, resumeHours, type HoursChange } from '../../../../shared/hours'
import { MonthlyHoursField } from './hours'
import { Section } from './parts'
import { canDelete, withoutProject } from './projects'
import type { SettingsProps } from './useSettingsData'

/** Longest project name, as in the welcome tour. */
const MAX_NAME = 40

function ProjectRow({
  project,
  isDefault,
  used,
  hours,
  onHours,
  onMakeDefault,
  onArchived,
  onRestored,
  onRemoved,
  onRemoveFailed
}: {
  project: Project
  isDefault: boolean
  /** Sessions on this project; null while unknown. */
  used: number | null
  /** Monthly hours over time; only active projects show them. */
  hours?: HoursChange[]
  onHours?: (next: HoursChange[]) => void
  onMakeDefault: () => void
  /** After archiving: ends its monthly hours; returns what the toast says about them, and an extra action such as moving them. */
  onArchived?: () => { note: string; extra: { label: string; onClick: () => void } | null } | null
  /** After restoring (or undoing the archive): its monthly hours go on. */
  onRestored?: () => void
  onRemoved?: () => void
  /** Deleting was refused: the session counts may be out of date. */
  onRemoveFailed?: () => void
}) {
  const [name, setName] = useState(project.name)
  const [picking, setPicking] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const toast = useToast()
  useEffect(() => {
    setName(project.name)
  }, [project.name])
  const call = async (fn: () => Promise<unknown>, fail: string): Promise<boolean> => {
    try {
      await fn()
      return true
    } catch (e) {
      toast.error(fail, { description: errorText(e) })
      return false
    }
  }
  const update = async (patch: Partial<Omit<Project, 'id'>>): Promise<boolean> =>
    call(async () => window.api['projects:update'](project.id, patch), `Couldn't update ${project.name}`)
  const archive = async (): Promise<void> => {
    if (await update({ archived: true })) {
      const res = onArchived?.()
      const extra = res?.extra ?? null
      toast.success(`${project.name} archived`, {
        id: `project-${project.id}`,
        description: res ? `Hidden from pickers. ${res.note}` : 'Hidden from pickers. Its sessions keep the project.',
        duration: extra ? null : undefined,
        actions: [{ label: 'Undo', onClick: () => void update({ archived: false }).then((ok) => ok && onRestored?.()) }, ...(extra ? [extra] : [])]
      })
    }
  }
  const restore = async (): Promise<void> => {
    if (await update({ archived: false })) {
      onRestored?.()
      toast.success(`${project.name} restored`, { id: `project-${project.id}` })
    }
  }
  // Only a project nothing refers to can be deleted, and it is gone for good, so this asks first instead of offering Undo.
  const remove = async (): Promise<void> => {
    setConfirming(false)
    const n = project.name
    try {
      await window.api['projects:remove'](project.id)
    } catch (e) {
      // Sessions or monthly hours turned up after all (the counts were out of date): it can still be archived.
      onRemoveFailed?.()
      toast.error(`Couldn't delete ${n}`, {
        id: `project-${project.id}`,
        description: errorText(e),
        actions: isDefault ? undefined : [{ label: 'Archive instead', onClick: () => void archive() }]
      })
      return
    }
    onRemoved?.()
    toast.success(`${n} deleted`, { id: `project-${project.id}` })
  }
  const commitName = (): void => {
    const n = name.trim().slice(0, MAX_NAME)
    if (n && n !== project.name)
      void update({ name: n }).then((ok) => (ok ? toast.success(`Renamed to ${n}`, { id: `project-${project.id}` }) : setName(project.name)))
    else setName(project.name)
  }
  const deletable = canDelete(used, hours)
  return (
    <div className={cx('flex flex-col gap-2.5 px-4 py-2.5', project.archived && 'opacity-60')}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={`Change color of ${project.name}`}
          aria-expanded={picking}
          onClick={() => setPicking((v) => !v)}
          className="no-drag grid size-6 shrink-0 place-items-center rounded-md transition-colors hover:bg-sunken"
        >
          <ProjectDot color={project.color} className="size-3" />
        </button>
        <input
          aria-label="Project name"
          value={name}
          maxLength={MAX_NAME}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setName(project.name)
          }}
          className="no-drag h-7 min-w-0 flex-1 rounded-md bg-transparent px-1.5 text-[13px] font-medium outline-none transition-colors hover:bg-sunken focus:bg-sunken focus:ring-2 focus:ring-accent/25"
        />
        <span className="tnum hidden w-24 shrink-0 text-right text-xs text-faint sm:block">
          {used === null ? '' : used ? `${used} ${used === 1 ? 'session' : 'sessions'}` : 'Unused'}
        </span>
        {onHours && <MonthlyHoursField project={project} changes={hours} onChange={onHours} />}
        <div className="flex w-[11.5rem] shrink-0 items-center justify-end gap-1">
          {project.archived ? (
            <Button size="sm" variant="ghost" icon={<ArrowCounterClockwiseIcon size={13} />} onClick={() => void restore()}>
              Restore
            </Button>
          ) : (
            <>
              {isDefault ? (
                <Badge tone="accent">Default</Badge>
              ) : (
                <IconButton size="sm" label={`Make ${project.name} the default`} onClick={onMakeDefault}>
                  <StarIcon size={14} />
                </IconButton>
              )}
              {deletable ? (
                <IconButton size="sm" label={`Delete ${project.name}`} disabled={isDefault} onClick={() => setConfirming(true)}>
                  <TrashIcon size={14} />
                </IconButton>
              ) : (
                <IconButton size="sm" label={`Archive ${project.name}`} disabled={isDefault} onClick={() => void archive()}>
                  <ArchiveIcon size={14} />
                </IconButton>
              )}
            </>
          )}
        </div>
      </div>
      {picking && (
        <div className="pl-9">
          <ColorPicker
            label={`Color of ${project.name}`}
            colors={PROJECT_COLORS}
            value={project.color}
            // A click picks and closes; arrow keys keep the picker open to go on choosing.
            onChange={(c, via) => {
              void update({ color: c })
              if (via === 'pointer') setPicking(false)
            }}
          />
        </div>
      )}
      <Modal
        open={confirming}
        title={`Delete ${project.name}?`}
        onClose={() => setConfirming(false)}
        className="max-w-sm"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" icon={<TrashIcon size={13} />} onClick={() => void remove()}>
              Delete
            </Button>
          </>
        }
      >
        <p className="pb-3 text-[13px] text-muted">It has no sessions and no monthly hours, so nothing else changes. Deleting cannot be undone.</p>
      </Modal>
    </div>
  )
}

/** The projects, their monthly hours this month, and adding, archiving or deleting them. */
export function ProjectsPane({ settings, patch, patchFrom, patchHours }: SettingsProps) {
  const { projects } = useTracker()
  /** Sessions per project; null until known, and then nothing can be deleted. */
  const [usage, setUsage] = useState<Record<number, number> | null>(null)
  const [usageTick, setUsageTick] = useState(0)
  const [draft, setDraft] = useState('')
  const [draftHours, setDraftHours] = useState<number | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const toast = useToast()
  useEffect(() => {
    let live = true
    window.api['projects:usage']().then(
      (u) => live && setUsage(u),
      (e: unknown) => live && toast.error("Couldn't count the sessions per project", { id: 'project-usage', description: errorText(e) })
    )
    return () => {
      live = false
    }
  }, [projects, usageTick, toast])
  const usedBy = (id: number): number | null => (usage ? (usage[id] ?? 0) : null)
  const active = projects.filter((p) => !p.archived)
  const archived = projects.filter((p) => p.archived)
  const defaultId = resolveDefault(projects, settings)
  const month = monthOf(Date.now())
  const nextMonth = addMonths(month, 1)
  const nextColor = (): ProjectColor =>
    PROJECT_COLORS.find((c) => !active.some((p) => p.color === c)) ?? PROJECT_COLORS[projects.length % PROJECT_COLORS.length]
  const add = async (): Promise<void> => {
    const n = draft.trim().slice(0, MAX_NAME)
    if (!n || draftHours === null) return
    try {
      const p = await window.api['projects:add']({ name: n, color: nextColor() })
      // Monthly hours are required, so a new project comes with its own, from this month on.
      void patchHours((h) => ({ ...h, [String(p.id)]: [{ from: month, min: draftHours }] }))
      setDraft('')
      setDraftHours(null)
    } catch (e) {
      toast.error(`Couldn't add ${n}`, { description: errorText(e) })
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a Record lookup: a project may have no hours entry at runtime
  const restored = (id: number) => () => void patchHours((h) => (h[String(id)] ? { ...h, [String(id)]: resumeHours(h[String(id)], nextMonth) } : h))
  // A deleted project leaves nothing behind: its (zero) hours and any network or place pointing to it go too.
  const removed = (id: number) => () =>
    void patchFrom((s) => {
      const { [String(id)]: _gone, ...projectHours } = s.projectHours
      const ssidProjects = withoutProject(s.ssidProjects, id)
      return { projectHours, ...(ssidProjects ? { ssidProjects } : {}) }
    })
  return (
    <Section
      title="Projects"
      description="Every session belongs to a project, and every project has its monthly hours. New sessions use the default (starred) unless you pick another one in the top bar or on Today."
    >
      {active.map((p) => (
        <ProjectRow
          key={p.id}
          project={p}
          isDefault={p.id === defaultId}
          used={usedBy(p.id)}
          hours={settings.projectHours[String(p.id)]}
          onHours={(next) => void patchHours((h) => ({ ...h, [String(p.id)]: next }))}
          onMakeDefault={() => void patch({ defaultProjectId: p.id })}
          onRemoved={removed(p.id)}
          onRemoveFailed={() => setUsageTick((n) => n + 1)}
          onRestored={restored(p.id)}
          onArchived={() => {
            // Its hours end with this month; the months so far keep them.
            const min = hoursInMonth(settings.projectHours[String(p.id)], month)
            if (!min) return null
            void patchHours((h) => ({ ...h, [String(p.id)]: endHours(h[String(p.id)], nextMonth) }))
            const target = active.find((x) => x.id === defaultId && x.id !== p.id)
            return {
              note: `Its monthly hours end after ${monthLabel(month)}.`,
              // Hours from the contract may carry on with another project: offer them to the default one.
              extra: target
                ? {
                    label: `Move ${formatDurationLong(min)} to ${target.name}`,
                    onClick: () =>
                      void patchHours((h) => ({
                        ...h,
                        [String(target.id)]: normalizeChanges([
                          ...(h[String(target.id)] ?? []),
                          { from: nextMonth, min: hoursInMonth(h[String(target.id)], nextMonth) + min }
                        ])
                      }))
                  }
                : null
            }
          }}
        />
      ))}
      <form
        className="flex items-center gap-2 px-4 py-3"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <div className="w-56">
          <Input aria-label="New project name" placeholder="New project" maxLength={MAX_NAME} value={draft} onChange={(e) => setDraft(e.target.value)} />
        </div>
        <DurationField ariaLabel="Monthly hours of the new project (hours:minutes)" value={draftHours} step={60} max={744 * 60} onChange={setDraftHours} />
        <span className="text-xs text-muted">a month</span>
        <Button
          type="submit"
          size="sm"
          icon={<PlusIcon size={13} />}
          disabled={!draft.trim() || draftHours === null}
          title={draft.trim() && draftHours === null ? 'Set the monthly hours first (0 is fine)' : undefined}
        >
          Add project
        </Button>
        {archived.length > 0 && (
          <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Hide' : 'Show'} archived ({archived.length})
          </Button>
        )}
      </form>
      {showArchived &&
        archived.map((p) => (
          <ProjectRow
            key={p.id}
            project={p}
            isDefault={false}
            used={usedBy(p.id)}
            onMakeDefault={() => {
              /* ignore: archived projects cannot be made the default */
            }}
            onRestored={restored(p.id)}
          />
        ))}
    </Section>
  )
}
