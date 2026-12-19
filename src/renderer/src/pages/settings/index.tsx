import { useState } from 'react'
import { ClockIcon, DatabaseIcon, FolderSimpleIcon, SlidersHorizontalIcon, WifiHighIcon } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { Page, cx } from '../../components/ui'
import { ErrorScreen } from '../../components/ErrorBoundary'
import { getStoredTheme, useTheme } from '../../lib/theme'
import { SETTINGS_PANE_KEY } from '../../lib/nav'
import { DataPane } from './DataPane'
import { GeneralPane } from './GeneralPane'
import { ProjectsPane } from './ProjectsPane'
import { TrackingPane } from './TrackingPane'
import { WorkPane } from './WorkPane'
import { useSettingsData } from './useSettingsData'

type PaneId = 'work' | 'projects' | 'auto' | 'general' | 'data'
const PANES: { id: PaneId; label: string; icon: Icon }[] = [
  { id: 'work', label: 'Work time', icon: ClockIcon },
  { id: 'projects', label: 'Projects', icon: FolderSimpleIcon },
  { id: 'auto', label: 'Tracking', icon: WifiHighIcon },
  { id: 'general', label: 'General', icon: SlidersHorizontalIcon },
  { id: 'data', label: 'Data & export', icon: DatabaseIcon }
]

function storedPane(): PaneId {
  try {
    const v = localStorage.getItem(SETTINGS_PANE_KEY)
    if (PANES.some((p) => p.id === v)) return v as PaneId
  } catch {
    /* ignore */
  }
  return 'work'
}

/** Settings, one pane at a time. Each pane lives in its own file; loading and saving are in useSettingsData. */
export function SettingsPage() {
  const [pane, setPaneState] = useState<PaneId>(storedPane)
  const { theme, setTheme } = useTheme()
  // The saved theme wins over the one this window remembers (e.g. after an import).
  const data = useSettingsData((s) => s.theme !== getStoredTheme() && setTheme(s.theme))
  const { state } = data

  const setPane = (id: PaneId): void => {
    setPaneState(id)
    try {
      localStorage.setItem(SETTINGS_PANE_KEY, id)
    } catch {
      /* ignore */
    }
  }

  if (state.status === 'error') return <ErrorScreen title="Couldn't load your settings" message={state.message} action="Try again" onAction={data.retry} />

  if (state.status === 'loading') {
    return (
      <div className="mx-auto flex max-w-4xl animate-pulse flex-col gap-6 px-8 pb-12 pt-8" aria-busy="true">
        <div className="h-9 w-40 rounded-md bg-sunken" />
        <div className="grid grid-cols-[180px_1fr] gap-10">
          <div className="h-36 rounded-lg bg-sunken" />
          <div className="h-80 rounded-xl bg-sunken" />
        </div>
      </div>
    )
  }

  const props = { settings: state.settings, patch: data.patch, patchFrom: data.patchFrom, patchHours: data.patchHours }
  return (
    <Page title="Settings" width="lg">
      <div className="grid grid-cols-[180px_minmax(0,1fr)] items-start gap-10">
        <nav aria-label="Settings sections" className="sticky top-6 flex flex-col gap-0.5">
          {PANES.map(({ id, label, icon: I }) => {
            const on = id === pane
            return (
              <button
                key={id}
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => setPane(id)}
                className={cx(
                  'no-drag flex h-8 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors duration-150',
                  on ? 'bg-sunken font-medium text-fg' : 'text-muted hover:bg-sunken/60 hover:text-fg'
                )}
              >
                <I size={15} weight={on ? 'fill' : 'regular'} className={on ? 'text-accent' : undefined} />
                {label}
              </button>
            )
          })}
        </nav>
        <div key={pane} className="rise flex min-w-0 flex-col gap-8">
          {pane === 'work' && <WorkPane {...props} schedule={state.schedule} saveSchedule={data.saveSchedule} />}
          {pane === 'projects' && <ProjectsPane {...props} />}
          {pane === 'auto' && <TrackingPane {...props} />}
          {pane === 'general' && <GeneralPane {...props} theme={theme} setTheme={setTheme} />}
          {pane === 'data' && <DataPane {...props} />}
        </div>
      </div>
    </Page>
  )
}
