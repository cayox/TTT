/** True when a keyboard event is aimed at a text field, so page shortcuts should not fire. */
export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}

/** True while a modal dialog is open: page shortcuts must not act on the page behind it. */
export function modalOpen(): boolean {
  return !!document.querySelector('[role="dialog"][aria-modal="true"]')
}

/**
 * Where an arrow key moves focus within a row of `count` items (radio group, menu), or null for
 * any other key. Wraps around at both ends, like native radio buttons.
 */
export function nextIndex(key: string, index: number, count: number, orientation: 'horizontal' | 'vertical' | 'both' = 'both'): number | null {
  if (count <= 0) return null
  const fwd = orientation === 'horizontal' ? ['ArrowRight'] : orientation === 'vertical' ? ['ArrowDown'] : ['ArrowRight', 'ArrowDown']
  const back = orientation === 'horizontal' ? ['ArrowLeft'] : orientation === 'vertical' ? ['ArrowUp'] : ['ArrowLeft', 'ArrowUp']
  if (fwd.includes(key)) return (index + 1 + count) % count
  if (back.includes(key)) return (index - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}
