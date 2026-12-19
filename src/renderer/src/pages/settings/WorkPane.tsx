import { useState } from 'react'
import { DurationField, Segmented, Toggle } from '../../components/ui'
import { WeekEditor } from '../../components/WeekEditor'
import { HolidayRegionPicker } from '../../components/Holidays'
import { useTracker } from '../../lib/tracker'
import { monthLabel } from '../../lib/dates'
import { TIME_STEPS } from '../../../../shared/types'
import type { DayKind, Schedule } from '../../../../shared/types'
import type { TrackRounding } from '../../../../shared/slots'
import { formatDurationLong } from '../../../../shared/format'
import { monthOf, monthlyMinutes } from '../../../../shared/hours'
import { ProjectHoursRow } from './hours'
import { Row, Section } from './parts'
import type { SettingsProps } from './useSettingsData'

const CREDIT: { kind: DayKind; label: string }[] = [
  { kind: 'vacation', label: 'Vacation' },
  { kind: 'sick', label: 'Sick days' },
  { kind: 'holiday', label: 'Public holidays' }
]

/** What each rounding does, for the interval given in words. */
const ROUNDING_TEXT: Record<TrackRounding, (step: string) => string> = {
  off: () => 'When you start and stop, by hand or automatically, the exact minute is kept.',
  nearest: (step) => `When you start and stop, by hand or automatically, the time is rounded to the nearest ${step} of the interval above.`,
  up: (step) =>
    `When you start and stop, by hand or automatically, the time is rounded up to the next ${step} of the interval above. A stop can then lie a little ahead of now.`,
  down: (step) => `When you start and stop, by hand or automatically, the time is rounded down to the previous ${step} of the interval above.`
}

/** Weekly schedule, monthly hours, balance, breaks and how times are entered. */
export function WorkPane({ settings, patch, patchHours, schedule, saveSchedule }: SettingsProps & { schedule: Schedule; saveSchedule: (s: Schedule) => void }) {
  const { projects } = useTracker()
  // Direction is kept locally too: a 0:00 balance has no sign to remember "Undertime" by.
  const [underPicked, setUnderPicked] = useState(false)
  const balanceDir = settings.startingBalance < 0 || (settings.startingBalance === 0 && underPicked) ? 'under' : 'over'

  const activeProjects = projects.filter((p) => !p.archived)
  // Archived projects stay listed while they have hours, so when they ended can be corrected.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Record lookup: the key may be missing at runtime
  const hoursProjects = [...activeProjects, ...projects.filter((p) => p.archived && settings.projectHours[String(p.id)]?.length)]
  const projectHoursTotal = monthlyMinutes(
    settings.projectHours,
    monthOf(Date.now()),
    projects.map((p) => p.id)
  )

  const toggleCredit = async (k: DayKind, on: boolean) =>
    patch({ creditKinds: on ? [...new Set([...settings.creditKinds, k])] : settings.creditKinds.filter((x) => x !== k) })

  return (
    <>
      <Section
        title="Weekly schedule"
        description="Which days you work and how long, relative to each other. Each month your monthly hours are spread over the days this way, so the daily targets, the finish time on Today and the menu bar ring follow it. Drag the bars or use the arrow keys."
      >
        <div className="px-4 pb-4 pt-4">
          <WeekEditor
            schedule={schedule}
            onChange={saveSchedule}
            weekStart={settings.weekStart}
            onWeekStart={async (w) => patch({ weekStart: w })}
            height={128}
          />
        </div>
      </Section>

      <Section
        title="Monthly hours"
        description="The hours your contract sets per month, for each project (0 h is fine). Together they are your target: each month they are spread over its workdays like the weekly schedule, and your balance, History, Stats and timesheets count against them. When your hours change, add the change from that month in the history, so earlier months keep their hours."
      >
        {hoursProjects.map((p) => (
          <ProjectHoursRow
            key={p.id}
            project={p}
            changes={settings.projectHours[String(p.id)]}
            onChange={async (next) => patchHours((h) => ({ ...h, [String(p.id)]: next }))}
          />
        ))}
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-[13px] text-muted">Total in {monthLabel(monthOf(Date.now()))}</span>
          <span className="tnum text-[13px] font-medium">{formatDurationLong(projectHoursTotal)}</span>
        </div>
      </Section>

      <Section title="Balance" description="How your overtime balance is counted.">
        <Row title="Carried over" description="Overtime or undertime from before you started tracking. It is added to your running balance.">
          <div className="flex items-center gap-2">
            <Segmented
              size="sm"
              label="Carried over balance direction"
              value={balanceDir}
              onChange={(v) => {
                setUnderPicked(v === 'under')
                if (settings.startingBalance) void patch({ startingBalance: (v === 'under' ? -1 : 1) * Math.abs(settings.startingBalance) })
              }}
              options={[
                { value: 'over', label: 'Overtime' },
                { value: 'under', label: 'Undertime' }
              ]}
            />
            <DurationField
              ariaLabel="Carried over balance (hours:minutes)"
              value={Math.abs(settings.startingBalance)}
              max={9999 * 60}
              onChange={async (m) => patch({ startingBalance: (balanceDir === 'under' ? -1 : 1) * m })}
            />
          </div>
        </Row>
        <div className="px-4 py-3.5">
          <div className="text-[13px] font-medium">Days off that count as worked</div>
          <p className="mt-0.5 max-w-[56ch] text-xs text-muted">
            Credited days count as your expected hours, so they never leave a deficit. Mark days off in History.
          </p>
          <div className="mt-3 flex flex-col gap-3">
            {CREDIT.map((c) => (
              <Toggle key={c.kind} checked={settings.creditKinds.includes(c.kind)} onChange={async (v) => toggleCredit(c.kind, v)} label={c.label} />
            ))}
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-[13px] font-medium">Public holidays</div>
          <p className="mt-0.5 mb-3 max-w-[56ch] text-xs text-muted">
            {settings.holidayRegion
              ? 'These days count like days you mark as a holiday, and automatic tracking does not start on them. To work one as a normal day, mark it as Custom with your usual hours in History.'
              : 'Off: only the days you mark in History count as holidays. Pick your state to have its public holidays count on their own.'}
          </p>
          <HolidayRegionPicker value={settings.holidayRegion} onChange={async (v) => patch({ holidayRegion: v })} />
        </div>
      </Section>

      <Section
        title="Breaks"
        description="The German Working Hours Act (ArbZG) asks for 30 minutes of breaks after 6 hours of work and 45 after 9, in pieces of at least 15 minutes, and allows at most 10 hours a day."
      >
        <div className="px-4 py-3.5">
          <Toggle
            checked={settings.breakRules}
            onChange={async (v) => patch({ breakRules: v })}
            label="Watch the break rules"
            description="Reminds you when a break or the 10 h limit is near and when a day starts with less than 11 h of rest, plans the break into the finish time on Today, and flags days that miss the rules or have Sunday work in History and on timesheets."
          />
        </div>
        <div className="px-4 py-3.5">
          <Toggle
            checked={settings.deductBreaks}
            onChange={async (v) => patch({ deductBreaks: v })}
            label="Deduct missed breaks"
            description="Takes a missed break off the counted time, as most payroll systems do. 6 h 20 min without a break counts as 6 h. A night shift past midnight counts as one shift, its break taken off the day it began."
          />
        </div>
      </Section>

      <Section
        title="Time entry"
        description="How times are picked when you add or edit a session or set when you clock out, and how the times you start and stop at are recorded."
      >
        <Row
          title="Interval"
          description={
            settings.timeStep === 1
              ? 'Any minute can be entered.'
              : `Times snap to ${settings.timeStep}-minute steps, like 08:00, 08:${String(settings.timeStep).padStart(2, '0')} and so on.`
          }
        >
          <Segmented
            size="sm"
            label="Time interval"
            value={String(settings.timeStep)}
            onChange={async (v) => patch({ timeStep: Number(v) })}
            options={TIME_STEPS.map((n) => ({ value: String(n), label: n === 1 ? 'Any' : `${n} min` }))}
          />
        </Row>
        <Row
          title="Round tracked times"
          description={ROUNDING_TEXT[settings.trackRounding](settings.timeStep === 1 ? 'minute' : `${settings.timeStep} minutes`)}
        >
          <Segmented<TrackRounding>
            size="sm"
            label="Round tracked times"
            value={settings.trackRounding}
            onChange={async (v) => patch({ trackRounding: v })}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'nearest', label: 'Nearest' },
              { value: 'up', label: 'Up' },
              { value: 'down', label: 'Down' }
            ]}
          />
        </Row>
      </Section>
    </>
  )
}
