/** Small decisions behind the window's safety rules (window.ts), kept free of Electron so they can be tested. */

/** An http(s) link that may be handed to the default browser; null for anything else (file:, javascript:, custom schemes). */
export function externalLink(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch {
    return null
  }
}

/**
 * Whether a frame shows the app's own page: the dev server's origin in development, a file: URL in
 * a packaged build (navigation away from the page is blocked, so the main frame cannot be another file).
 */
export function isAppUrl(url: string, devUrl: string | null): boolean {
  try {
    const u = new URL(url)
    if (devUrl) return u.origin === new URL(devUrl).origin
    return u.protocol === 'file:'
  } catch {
    return false
  }
}

/** Permissions the page may have: copying diagnostics to the clipboard. Location is read by the helper app, never by the page. */
export const ALLOWED_PERMISSIONS: readonly string[] = ['clipboard-sanitized-write']

/**
 * Allows reloading a crashed page a few times, then says stop: a page that crashes right after
 * loading would otherwise reload forever and spin the CPU.
 */
export function createCrashGuard(max = 3, windowMs = 5 * 60000) {
  let crashes: number[] = []
  return (now: number): boolean => {
    crashes = [...crashes.filter((t) => now - t < windowMs), now]
    return crashes.length <= max
  }
}
