import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Badge, Button, Modal, Segmented, Toggle, cx } from '../../components/ui'
import { OPEN_ONBOARDING } from '../../components/Onboarding'
import { OPEN_UPDATE } from '../../components/UpdateDialog'
import { ChangelogEntryView } from '../../components/Changelog'
import { useUpdates } from '../../lib/updates'
import { dateTime } from '../../lib/dates'
import type { Theme } from '../../lib/theme'
import { compareVersions } from '../../../../shared/version'
import type { ChangelogEntry } from '../../../../shared/changelog'
import { GLOBAL_SHORTCUTS } from '../../../../shared/types'
import type { NotificationSettings } from '../../../../shared/types'
import { releaseNote } from './about'
import { Row, Section } from './parts'
import type { SettingsProps } from './useSettingsData'

const NOTIFY: { key: keyof NotificationSettings; label: string; description: string }[] = [
  { key: 'autoTrack', label: 'Automatic tracking', description: 'When Wi-Fi starts or stops the timer.' },
  { key: 'target', label: "Today's hours done", description: 'When you reach your expected time.' },
  { key: 'breaks', label: 'Breaks', description: 'When a legal break is due or the day gets close to 10 hours.' },
  { key: 'clockOut', label: 'Planned clock-out', description: 'Ten minutes before, and when it happens.' },
  { key: 'forgotten', label: 'Forgotten sessions', description: 'When a session has run for very long.' }
]

/** The bundled changelog, so you can read what changed without leaving the app. */
function WhatsNew({ open, onClose, version }: { open: boolean; onClose: () => void; version: string }) {
  const [entries, setEntries] = useState<ChangelogEntry[] | null>(null)
  useEffect(() => {
    if (!open || entries) return
    window.api['app:changelog']().then(setEntries, () => setEntries([]))
  }, [open, entries])
  return (
    <Modal open={open} title="What's new" description="Every release, newest first." onClose={onClose} className="max-w-xl">
      <div className="flex flex-col gap-5 pb-4 pt-1">
        {entries === null ? (
          <p className="text-[13px] text-muted">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="text-[13px] text-muted">No changelog shipped with this build.</p>
        ) : (
          entries.map((e, i) => (
            <div key={e.version} className={cx(i > 0 && 'border-t border-line pt-4')}>
              <ChangelogEntryView entry={e} current={compareVersions(e.version, version) === 0} />
            </div>
          ))
        )}
      </div>
    </Modal>
  )
}

/** Appearance, version and updates, notifications, shortcuts and links. */
export function GeneralPane({ settings, patch, theme, setTheme }: SettingsProps & { theme: Theme; setTheme: (t: Theme) => void }) {
  const [version, setVersion] = useState('')
  const [whatsNew, setWhatsNew] = useState(false)
  const updates = useUpdates()
  useEffect(() => {
    window.api['app:version']().then(setVersion, () => {
      /* ignore: the version stays blank */
    })
  }, [])
  const about = releaseNote(version)

  const updateState = updates.state
  const available = updateState?.releases.length ? updateState.releases[0] : null
  const checking = updateState?.phase === 'checking'
  const lastCheck = updateState?.lastCheck ? dateTime(updateState.lastCheck) : null

  return (
    <>
      <Section title="App">
        <Row title="Appearance">
          <Segmented
            size="sm"
            label="Theme"
            value={theme}
            onChange={(t) => {
              setTheme(t)
              void patch({ theme: t })
            }}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' }
            ]}
          />
        </Row>
        <div className="px-4 py-3.5">
          <Toggle
            checked={settings.launchAtLogin}
            onChange={async (v) => patch({ launchAtLogin: v })}
            label="Open at login"
            description="Starts quietly in the menu bar."
          />
        </div>
        <Row title="Version" description={about.text}>
          <span className="flex items-center gap-2">
            <span className="tnum text-[13px] text-muted">{version}</span>
            {about.badge && <Badge tone="accent">{about.badge}</Badge>}
          </span>
        </Row>
        <Row
          title="Updates"
          description={
            updateState?.phase === 'ready'
              ? 'An update is downloaded and ready to install.'
              : available
                ? `TTT ${available.version} is available.`
                : updateState?.error && updateState.phase === 'error'
                  ? updateState.error
                  : lastCheck
                    ? `No newer release. Checked ${lastCheck}.`
                    : 'TTT installs updates from its GitHub releases.'
          }
        >
          <span className="flex items-center gap-2">
            {available ? (
              <Button variant="primary" size="sm" onClick={() => window.dispatchEvent(new Event(OPEN_UPDATE))}>
                {updateState?.phase === 'ready' ? 'Install' : 'See what changed'}
              </Button>
            ) : (
              <Button variant="secondary" size="sm" disabled={checking} onClick={() => void updates.check()}>
                {checking ? 'Checking…' : 'Check now'}
              </Button>
            )}
          </span>
        </Row>
        <div className="px-4 py-3.5">
          <Toggle
            checked={settings.autoCheckUpdates}
            onChange={async (v) => patch({ autoCheckUpdates: v })}
            label="Check for updates automatically"
            description="Looks at GitHub a few times a day. Nothing installs without you."
          />
        </div>
        <Row title="What's new" description="The changelog for this version and the ones before it.">
          <Button variant="secondary" size="sm" onClick={() => setWhatsNew(true)}>
            Read changelog
          </Button>
        </Row>
        <Row title="Welcome tour" description="Walk through schedule, projects and automatic tracking again.">
          <Button variant="secondary" size="sm" onClick={() => window.dispatchEvent(new Event(OPEN_ONBOARDING))}>
            Show again
          </Button>
        </Row>
      </Section>
      <Section title="Notifications" description="macOS notifications TTT sends. You can also turn them off for TTT in System Settings → Notifications.">
        {NOTIFY.map((n) => (
          <div key={n.key} className="px-4 py-3">
            <Toggle
              checked={settings.notifications[n.key]}
              onChange={async (v) => patch({ notifications: { ...settings.notifications, [n.key]: v } })}
              label={n.label}
              description={n.description}
            />
          </div>
        ))}
      </Section>
      <Section title="Keyboard shortcuts">
        <Row title="Start or pause from anywhere" description="Works in every app, even with the TTT window closed. A notification confirms each press.">
          <Segmented
            size="sm"
            label="Global shortcut"
            value={settings.globalShortcut}
            onChange={(accel) => void patch({ globalShortcut: accel }, "Couldn't use that shortcut")}
            options={GLOBAL_SHORTCUTS}
          />
        </Row>
        {SHORTCUTS.map(([keys, what]) => (
          <div key={what} className="flex items-center justify-between gap-4 px-4 py-2.5 text-[13px]">
            <span className="text-muted">{what}</span>
            <span className="flex items-center gap-1">{keys}</span>
          </div>
        ))}
      </Section>
      <Section title="Links" description="Open these from Shortcuts, a Focus mode, Raycast or Alfred to control TTT.">
        {LINKS.map(([url, what]) => (
          <div key={url} className="flex items-center justify-between gap-4 px-4 py-2.5 text-[13px]">
            <span className="text-muted">{what}</span>
            <code className="tnum select-all rounded bg-sunken px-1.5 py-0.5 text-xs">{url}</code>
          </div>
        ))}
      </Section>
      <WhatsNew open={whatsNew} onClose={() => setWhatsNew(false)} version={version} />
    </>
  )
}

const SHORTCUTS: [ReactNode, string][] = [
  [
    <>
      <kbd>⌘</kbd>
      <kbd>↩</kbd>
    </>,
    'Start or pause, anywhere'
  ],
  [<kbd>Space</kbd>, 'Start or pause on Today'],
  [
    <>
      <kbd>⌘1</kbd> to <kbd>⌘4</kbd>
    </>,
    'Switch pages'
  ],
  [
    <>
      <kbd>←</kbd>
      <kbd>→</kbd>
    </>,
    'Previous or next month in History'
  ],
  [
    <>
      <kbd>⌘</kbd>
      <kbd>Z</kbd>
    </>,
    'Undo what the newest notification offers to undo'
  ]
]

const LINKS: [string, string][] = [
  ['ttt://start', 'Start on your usual project'],
  ['ttt://start?project=Name', 'Start on a project, or switch to it'],
  ['ttt://pause', 'Pause'],
  ['ttt://toggle', 'Start or pause'],
  ['ttt://open?page=history', 'Open a page (today, history, stats, settings)']
]
