import { Component, Fragment } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { WarningCircleIcon } from '@phosphor-icons/react'
import { Button } from './ui'

/** Full-height notice with the reason and one way out; for a failed first load or a crashed page. */
export function ErrorScreen({ title, message, action, onAction }: { title: string; message: string; action: string; onAction: () => void }) {
  return (
    <div role="alert" className="mx-auto flex max-w-lg flex-col items-center gap-3 px-8 py-20 text-center">
      <WarningCircleIcon size={28} className="text-under" aria-hidden />
      <h1 className="font-display text-[22px] font-semibold tracking-tight">{title}</h1>
      <p className="max-h-40 max-w-full select-text overflow-auto whitespace-pre-wrap break-words text-[13px] text-muted">{message}</p>
      <Button variant="primary" onClick={onAction} className="mt-2">
        {action}
      </Button>
    </div>
  )
}

/**
 * Catches a render error in one page so the top bar and the other pages keep working.
 * "Reload" mounts the page again from scratch.
 */
export class PageBoundary extends Component<{ children: ReactNode }, { error: Error | null; attempt: number }> {
  override state = { error: null as Error | null, attempt: 0 }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // eslint-disable-next-line no-console -- deliberate: the only record of a render error React would otherwise swallow
    console.error(error, info.componentStack)
  }

  override render(): ReactNode {
    if (this.state.error)
      return (
        <ErrorScreen
          title="This page ran into a problem"
          message={this.state.error.message || String(this.state.error)}
          action="Reload"
          onAction={() => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }))}
        />
      )
    // A new key on reload throws away whatever state led to the error.
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>
  }
}
