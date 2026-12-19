import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Input, Segmented } from '../../components/ui'
import { errorText, useToast } from '../../lib/toast'
import { dateTime } from '../../lib/dates'
import { EXPORT_ROUNDING } from '../../../../shared/types'
import type { BackupInfo, CsvFormat, ExportRounding } from '../../../../shared/types'
import { Row, Section } from './parts'
import type { SettingsProps } from './useSettingsData'

const KIND_NAME: Record<BackupInfo['backups'][number]['kind'], string> = {
  daily: 'Daily',
  migration: 'Before update',
  manual: 'Manual',
  import: 'Before import'
}
const fmtSize = (b: number): string => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

/** Backups, full export/import and diagnostics. */
export function DataPane({ settings, patch }: SettingsProps) {
  const toast = useToast()
  const [info, setInfo] = useState<BackupInfo | null>(null)
  const [showAll, setShowAll] = useState(false)
  const load = useCallback(() => void window.api['data:backups']().then(setInfo, () => setInfo({ dir: '', backups: [] })), [])
  useEffect(load, [load])
  const run = async <T,>(fn: () => Promise<T>, fail: string): Promise<T | undefined> => {
    try {
      return await fn()
    } catch (e) {
      toast.error(fail, { description: errorText(e) })
      return undefined
    }
  }
  const saved = (title: string, path: string | null | undefined): void => {
    if (path)
      toast.success(title, {
        id: 'data',
        description: path.split('/').pop(),
        actions: [{ label: 'Show in Finder', onClick: () => void window.api['export:revealLast']() }]
      })
  }
  const backups = info?.backups ?? []
  const shown = showAll ? backups : backups.slice(0, 5)
  return (
    <>
      <Section title="Exports" description="Timesheets, CSV and calendar files for a month are in History → Export.">
        <Row title="Name on timesheets" description="Printed on PDF timesheets and at the top of WhatsApp summaries.">
          <div className="w-56">
            <Input
              aria-label="Name on timesheets"
              placeholder="Your name"
              defaultValue={settings.exportName}
              onBlur={(e) => e.target.value.trim() !== settings.exportName && void patch({ exportName: e.target.value.trim() })}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </div>
        </Row>
        <Row
          title="Round times"
          description={
            !settings.exportRoundMin
              ? 'Exports show the exact times.'
              : settings.exportRounding === 'employer'
                ? `Exports round the start up and the end down to ${settings.exportRoundMin} minutes, so a sheet never shows more than you worked. Your balance keeps the exact times.`
                : `Exports show start and end rounded to the nearest ${settings.exportRoundMin} minutes. Your balance keeps the exact times.`
          }
        >
          <Segmented
            size="sm"
            label="Round times on exports"
            value={String(settings.exportRoundMin)}
            onChange={async (v) => patch({ exportRoundMin: Number(v) })}
            options={EXPORT_ROUNDING.map((n) => ({ value: String(n), label: n === 0 ? 'Exact' : `${n} min` }))}
          />
        </Row>
        {settings.exportRoundMin > 0 && (
          <Row title="Rounding direction" description="Some employers want the start rounded up and the end rounded down.">
            <Segmented<ExportRounding>
              size="sm"
              label="Rounding direction on exports"
              value={settings.exportRounding}
              onChange={async (v) => patch({ exportRounding: v })}
              options={[
                { value: 'nearest', label: 'Nearest' },
                { value: 'employer', label: 'Start up, end down' }
              ]}
            />
          </Row>
        )}
        <Row
          title="CSV separator"
          description={
            settings.csvFormat === 'semicolon'
              ? 'Semicolons and decimal commas (3,50), as German Excel expects.'
              : 'Commas and decimal points (3.50), as most spreadsheet apps expect.'
          }
        >
          <Segmented<CsvFormat>
            size="sm"
            label="CSV separator"
            value={settings.csvFormat}
            onChange={async (v) => patch({ csvFormat: v })}
            options={[
              { value: 'comma', label: 'Comma' },
              { value: 'semicolon', label: 'Semicolon' }
            ]}
          />
        </Row>
      </Section>

      <Section title="All your data" description="Everything stays on this Mac. Export it to keep a copy, or to move TTT to another Mac.">
        <Row title="Export" description="JSON holds everything and can be imported again. CSV lists every session for a spreadsheet.">
          <span className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => saved('Data exported', await run(async () => window.api['data:exportJson'](), 'Export failed'))}
            >
              JSON…
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => saved('Sessions exported', await run(async () => window.api['data:exportCsv'](), 'Export failed'))}
            >
              CSV…
            </Button>
          </span>
        </Row>
        <Row title="Import" description="Replaces everything in TTT with a JSON export. Your current data is backed up first.">
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              const res = await run(async () => window.api['data:import'](), "Couldn't import that file")
              if (!res) return
              const skipped = res.rejectedSettings ?? []
              if (skipped.length)
                toast.warning('Data imported, some settings skipped', {
                  description: `These settings in the file were not valid and keep their defaults: ${skipped.join(', ')}.`
                })
              else toast.success('Data imported', { description: 'TTT now shows the imported data.' })
              load()
            }}
          >
            Import JSON…
          </Button>
        </Row>
      </Section>

      <Section
        title="Backups"
        description="TTT backs up its database once a day and keeps two weeks, plus a copy before every database upgrade and before imports or restores."
      >
        {backups.length === 0 ? (
          <p className="px-4 py-3.5 text-xs text-muted">No backups yet. The first one is made today.</p>
        ) : (
          <ul aria-label="Backups" className="divide-y divide-line">
            {shown.map((b) => (
              <li key={b.name} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                <span className="tnum min-w-0 flex-1">{dateTime(b.at)}</span>
                <Badge>{KIND_NAME[b.kind]}</Badge>
                <span className="tnum w-16 text-right text-xs text-faint">{fmtSize(b.size)}</span>
                <Button size="sm" variant="ghost" onClick={() => void run(async () => window.api['data:restore'](b.name), "Couldn't restore the backup")}>
                  Restore…
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              if (await run(async () => window.api['data:backupNow'](), 'Backup failed')) {
                toast.success('Backup saved', { id: 'data' })
                load()
              }
            }}
          >
            Back up now
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void run(async () => window.api['data:openBackups'](), "Couldn't open the backups folder")}>
            Show in Finder
          </Button>
          {backups.length > 5 && (
            <Button size="sm" variant="ghost" className="ml-auto" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer' : `Show all (${backups.length})`}
            </Button>
          )}
        </div>
      </Section>

      <Section
        title="Troubleshooting"
        description="For bug reports on GitHub. Diagnostics list versions, counts and recent errors, never your sessions, notes or network names."
      >
        <Row title="Diagnostics">
          <span className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                const text = await run(async () => window.api['app:diagnostics'](), "Couldn't collect diagnostics")
                if (!text) return
                try {
                  await navigator.clipboard.writeText(text)
                  toast.success('Diagnostics copied', { description: 'Paste them into your GitHub issue.' })
                } catch (e) {
                  toast.error("Couldn't copy", { description: errorText(e) })
                }
              }}
            >
              Copy diagnostics
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void run(async () => window.api['app:revealLog'](), "Couldn't show the log file")}>
              Show log file
            </Button>
          </span>
        </Row>
      </Section>
    </>
  )
}
