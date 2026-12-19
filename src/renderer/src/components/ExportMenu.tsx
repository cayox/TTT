import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { CalendarPlusIcon, CaretDownIcon, CopyIcon, ExportIcon, FileCsvIcon, FilePdfIcon, WhatsappLogoIcon } from '@phosphor-icons/react'
import { Button } from './ui'
import { errorText, useToast } from '../lib/toast'
import { nextIndex } from '../lib/keys'

function Item({ icon, title, hint, onClick, disabled }: { icon: ReactNode; title: string; hint: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      disabled={disabled}
      onClick={onClick}
      className="no-drag flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-sunken focus-visible:bg-sunken disabled:opacity-45"
    >
      <span className="mt-0.5 text-accent">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </button>
  )
}

/**
 * Export the given month: signable PDF, or a WhatsApp-ready summary. A menu in the ARIA sense:
 * focus moves to the first item, arrow keys move between items, Escape returns to the button.
 */
export function ExportMenu({ year, month, label }: { year: number; month: number; label: string }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const items = (): HTMLElement[] => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])]

  useEffect(() => {
    if (!open) return
    items()[0]?.focus()
    const onDown = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  const close = (refocus: boolean): void => {
    setOpen(false)
    if (refocus) trigger.current?.focus()
  }
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close(true)
      return
    }
    // Tab closes the menu; focus then moves on from the button as if the menu had not been there.
    if (e.key === 'Tab') {
      close(true)
      return
    }
    const list = items()
    const to = nextIndex(e.key, list.indexOf(document.activeElement as HTMLElement), list.length, 'vertical')
    if (to === null) return
    e.preventDefault()
    e.stopPropagation()
    list[to]?.focus()
  }

  const act = async (fn: () => Promise<void>): Promise<void> => {
    close(true)
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      // eslint-disable-next-line no-console -- deliberate: keeps the full error for the log; the toast shows the short text
      console.error('Export failed', e)
      const msg = errorText(e)
      toast.error('Export failed', {
        description:
          msg.startsWith('No handler registered') || msg.includes('is not a function')
            ? 'This running TTT is older than the export feature. Quit it from the menu bar and start it again.'
            : msg
      })
    } finally {
      setBusy(false)
    }
  }

  const pdf = async (): Promise<void> =>
    act(async () => {
      const path = await window.api['export:pdf'](year, month)
      if (!path) return
      toast.success('Timesheet saved', {
        id: 'export',
        description: path.split('/').pop(),
        actions: [
          { label: 'Open', onClick: () => void window.api['export:openLast']() },
          { label: 'Show in Finder', onClick: () => void window.api['export:revealLast']() },
          { label: 'Share…', onClick: () => void window.api['export:shareLast']() }
        ]
      })
    })
  const saved = (title: string, path: string | null): void => {
    if (!path) return
    toast.success(title, {
      id: 'export',
      description: path.split('/').pop(),
      actions: [
        { label: 'Open', onClick: () => void window.api['export:openLast']() },
        { label: 'Show in Finder', onClick: () => void window.api['export:revealLast']() }
      ]
    })
  }
  const csv = async (): Promise<void> => act(async () => saved('Sessions saved as CSV', await window.api['export:csv'](year, month)))
  const csvDaily = async (): Promise<void> => act(async () => saved('Days saved as CSV', await window.api['export:csvDaily'](year, month)))
  const ics = async (): Promise<void> => act(async () => saved('Calendar file saved', await window.api['export:ics'](year, month)))
  const copy = async (): Promise<void> =>
    act(async () => {
      await window.api['export:copyText'](year, month)
      toast.success('Copied for WhatsApp', { id: 'export', description: `${label} summary. Paste it into any chat.` })
    })
  const whatsapp = async (): Promise<void> =>
    act(async () => {
      if (await window.api['export:openWhatsapp'](year, month)) return
      toast.warning('WhatsApp is not installed', {
        id: 'export',
        description: 'Copy the summary instead and paste it into WhatsApp Web or on your phone.',
        actions: [{ label: 'Copy summary', onClick: () => void copy() }]
      })
    })

  return (
    <div ref={ref} className="relative">
      <Button
        ref={trigger}
        icon={<ExportIcon size={14} />}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        {busy ? 'Exporting…' : 'Export'}
        <CaretDownIcon size={11} className="text-faint" />
      </Button>

      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={`Export ${label}`}
          onKeyDown={onMenuKey}
          className="absolute right-0 top-[calc(100%+6px)] w-72 rounded-lg border border-line bg-raised-solid p-1.5 shadow-pop"
          style={{ zIndex: 'var(--z-pop)', animation: 'ttt-rise 180ms var(--ease-out-expo) both' }}
        >
          <p className="px-2.5 pb-1 pt-1 text-[11px] font-medium text-faint">{label}</p>
          <Item icon={<FilePdfIcon size={17} />} title="Timesheet PDF…" hint="A4 with daily times, totals and signature lines" onClick={() => void pdf()} />
          <Item icon={<FileCsvIcon size={17} />} title="Sessions as CSV…" hint="One row per session, for Excel or Numbers" onClick={() => void csv()} />
          <Item
            icon={<FileCsvIcon size={17} />}
            title="Daily summary as CSV…"
            hint="One row per day: worked, break, target, difference"
            onClick={() => void csvDaily()}
          />
          <Item
            icon={<CalendarPlusIcon size={17} />}
            title="Calendar file…"
            hint="Sessions as events (.ics) for Calendar or Outlook"
            onClick={() => void ics()}
          />
          <Item icon={<CopyIcon size={17} />} title="Copy for WhatsApp" hint="Formatted summary, ready to paste into a chat" onClick={() => void copy()} />
          <Item
            icon={<WhatsappLogoIcon size={17} />}
            title="Open in WhatsApp"
            hint="Starts a message with the summary; you pick the chat"
            onClick={() => void whatsapp()}
          />
        </div>
      )}
    </div>
  )
}
