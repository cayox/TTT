import type { ReactNode } from 'react'
import { Card } from '../../components/ui'

/** A titled group of rows in a card. */
export function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="px-1">
        <h2 className="font-display text-[17px] font-semibold tracking-tight">{title}</h2>
        {description && <p className="mt-0.5 max-w-[60ch] text-xs text-muted">{description}</p>}
      </div>
      <Card padded={false}>
        <div className="divide-y divide-line">{children}</div>
      </Card>
    </section>
  )
}

/** One setting: title and description on the left, the control on the right. */
export function Row({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium">{title}</div>
        {description && <p className="mt-0.5 max-w-[48ch] text-xs text-muted">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
