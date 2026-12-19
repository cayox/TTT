const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

export interface SwapOptions {
  /** Process to wait for: the app has to be gone before its bundle can be replaced. */
  pid: number
  /** The installed `.app` to replace. */
  target: string
  /** The unpacked new `.app`. */
  staged: string
  /** Temporary directory holding the download and this script; removed when the script ends. */
  stageDir: string
  /** The version being installed, for the log. */
  version: string
  /** Log file the script appends to, so a failed update leaves a trace. */
  logFile: string
  /** File the script writes its outcome to, read and removed by the app at its next launch (see outcome.ts). */
  resultFile: string
  /** How long to wait for the app to quit, in tenths of a second. */
  waitTenths?: number
  /** Tools, overridable so tests can run where macOS's are missing. */
  open?: string
  ditto?: string
  codesign?: string
}

/**
 * The shell script that replaces the app bundle. It runs detached, after TTT quits, so it cannot
 * be part of the app itself. Every way out of it starts TTT again and leaves either the new
 * version, verified, or the old one: a half-updated app is not a state you can end up in.
 *
 * Every tool is called by absolute path: this script has to work whatever is on PATH, and a
 * `xattr` from Homebrew or Python does not take the same options as the one in /usr/bin.
 */
export function swapScript(o: SwapOptions): string {
  const { open = '/usr/bin/open', ditto = '/usr/bin/ditto', codesign = '/usr/bin/codesign', waitTenths = 300 } = o
  return `#!/bin/sh
# Written by TTT to replace itself; safe to delete.
pid=${Math.trunc(o.pid)}
target=${q(o.target)}
staged=${q(o.staged)}
backup=${q(`${o.target}.old`)}
fresh=${q(`${o.target}.new`)}
stage=${q(o.stageDir)}
version=${q(o.version)}
log=${q(o.logFile)}
result=${q(o.resultFile)}

say() {
  printf '%s update %s: %s\\n' "$(/bin/date '+%Y-%m-%dT%H:%M:%S%z')" "$version" "$1" >> "$log" 2>/dev/null
}

# Records the outcome, starts TTT (new or old) and removes the download and this script.
finish() {
  say "$1: $2"
  printf '%s\\n%s\\n' "$1" "$2" > "$result" 2>/dev/null
  ${q(open)} "$target" || say "could not start $target"
  /bin/rm -rf "$stage"
  exit 0
}

say "waiting for TTT (pid $pid) to quit"
i=0
while kill -0 "$pid" 2>/dev/null; do
  # Never swap the bundle under a running app.
  [ "$i" -ge ${Math.trunc(waitTenths)} ] && finish aborted "TTT did not quit, so nothing was changed"
  /bin/sleep 0.1
  i=$((i + 1))
done

# Gatekeeper would otherwise treat the new bundle as quarantined.
/usr/bin/xattr -dr com.apple.quarantine "$staged" 2>/dev/null

# The new version is copied next to the installed one and checked there, while the old app is still
# in place: a full disk or a damaged copy leaves the installed app untouched.
/bin/rm -rf "$fresh"
if ! ${q(ditto)} "$staged" "$fresh" || ! ${q(codesign)} --verify --strict "$fresh"; then
  /bin/rm -rf "$fresh"
  finish rolled-back "the new version did not copy or verify, so the installed one was left as it was"
fi

# Then two renames in the same folder, so the app is missing only for the moment between them.
/bin/rm -rf "$backup"
if ! /bin/mv "$target" "$backup"; then
  /bin/rm -rf "$fresh"
  finish failed "could not move the installed app aside, so nothing was changed"
fi
if /bin/mv "$fresh" "$target"; then
  /bin/rm -rf "$backup"
  finish installed "installed"
fi

# Put the old version back: better the app you had than no app at all.
/bin/rm -rf "$target"
if /bin/mv "$backup" "$target"; then
  /bin/rm -rf "$fresh"
  finish rolled-back "the new version could not be moved into place, so the old one was put back"
fi
finish failed "could not put the old version back; it is at $backup, the new one at $fresh"
`
}
