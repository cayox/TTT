export interface StartupPaths {
  /** The log file, or null when it could not be created. */
  log: string | null
  /** Where TTT keeps its database and backups. */
  data: string
}

export interface StartupGuardDeps {
  /** Writes the error to the log; called before anything is shown. */
  log: (e: unknown) => void
  paths: () => StartupPaths
  /** A modal error box (dialog.showErrorBox): works before any window exists. */
  showError: (title: string, body: string) => void
  /** Ends the app; startup failed, so nothing is left to save. */
  exit: (code: number) => void
}

/** The text for a failed start: what went wrong, in the error's own words, and where to look. */
export function startupErrorText(e: unknown, p: StartupPaths): { title: string; body: string } {
  const raw = e instanceof Error ? e.message : String(e)
  const reason = raw.trim().slice(0, 600) || 'An unknown error occurred.'
  const log = p.log ? `The log with details is at:\n${p.log}` : 'The log could not be written either.'
  return {
    title: 'TTT could not start',
    body: `${reason}\n\n${log}\n\nYour data is in:\n${p.data}\n\nTry opening TTT again. If it keeps failing, keep that folder safe and include the log in a bug report.`
  }
}

/**
 * Runs the startup and turns any failure into a message and a clean exit. Without it, a throw during
 * startup (database, migration, tray) would leave a Dock icon and no window, with nothing said.
 * Each step is guarded on its own, so a failure to log still shows the message.
 */
export async function guardStartup(start: () => Promise<void>, d: StartupGuardDeps): Promise<void> {
  try {
    await start()
  } catch (e) {
    try {
      d.log(e)
    } catch {
      /* the message below still says what happened */
    }
    try {
      const { title, body } = startupErrorText(e, d.paths())
      d.showError(title, body)
    } finally {
      d.exit(1)
    }
  }
}

/**
 * Whether TTT was started by the login item (or with --hidden), and so should start quietly in
 * the menu bar: no window, no Dock icon, until it is opened from there.
 */
export function launchedHidden(argv: readonly string[], platform: string, wasOpenedAtLogin: () => boolean): boolean {
  if (argv.includes('--hidden')) return true
  return platform === 'darwin' && wasOpenedAtLogin()
}
