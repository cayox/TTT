import { shell } from 'electron'
import type { LocationFix, LocationStatus } from '@shared/types'
import { execFile } from 'node:child_process'
import { getCurrentSsid, helperBundle, helperPath, runHelper } from './ssid'

const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'

const KNOWN: LocationStatus[] = ['granted', 'denied', 'restricted', 'notDetermined']

const run = async (cmd: string, args: string[]): Promise<void> =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: 10000 }, (err) => {
      if (err) console.warn(`location: ${cmd} failed`, err.message)
      resolve()
    })
  })

/**
 * Makes macOS know the helper as an app. locationd only prompts for apps Launch Services knows, and
 * macOS only reveals the Wi-Fi name to a helper that Launch Services has started at least once since
 * it was installed (after an update, a directly run helper gets a redacted name). So: register the
 * bundle, then launch it once in the background (it prints its status and quits). Done at every
 * launch, since an update replaces the bundle.
 */
export async function registerHelper(): Promise<void> {
  const bundle = helperBundle()
  if (!bundle) return
  await run(LSREGISTER, ['-f', bundle])
  await run('/usr/bin/open', ['-g', '-j', '-n', bundle, '--args', '--status'])
}

/** Current Location authorization for TTT. Never prompts. */
export async function locationStatus(): Promise<LocationStatus> {
  const out = await runHelper(['--status'])
  if (KNOWN.includes(out as LocationStatus)) return out as LocationStatus
  // Without the helper the SSID is the only signal: macOS reveals it exactly when access is granted.
  return (await getCurrentSsid()) ? 'granted' : 'unknown'
}

/**
 * Prompts for Location access if the user has not decided yet, and reports where things stand
 * afterwards. Already granted, denied or restricted: returns right away without a prompt.
 * Still 'notDetermined' afterwards means macOS showed no prompt; the UI then points to System Settings.
 */
export async function requestLocation(): Promise<LocationStatus> {
  const before = await locationStatus()
  if (before !== 'notDetermined' && before !== 'unknown') return before
  // The helper is its own (Dock-less) app named TTT; the prompt and the grant belong to it, and it is
  // also the process that reads the Wi-Fi name.
  if (helperPath()) {
    await registerHelper()
    const out = await runHelper(['--request'], 70000)
    if (out && out !== 'notDetermined' && KNOWN.includes(out as LocationStatus)) return out as LocationStatus
    console.warn('location: helper --request ended without an answer', out)
  }
  // No fallback to Chromium's geolocation: it can ask a network service, and location must not leave the Mac.
  const after = await locationStatus()
  if (after === 'notDetermined' || after === 'unknown') console.warn('location: no prompt reached the user', after)
  return after
}

/**
 * A fix older than this says where the Mac was, not where it is. The helper waits up to 10 s for a
 * recent fix and then prints what it has, which can be a cached one from much earlier.
 */
export const MAX_FIX_AGE_MS = 120000

/**
 * Reads the helper's `--locate` line: "<lat> <lon> <accuracy m> <age s>". A helper built before the
 * age was added prints only the first three; its fix is taken as current, as it always was.
 */
export function readFix(out: string | null): { fix: LocationFix; ageMs: number } | null {
  const parts = (out ?? '').trim().split(/\s+/)
  const [lat, lon, accuracy] = parts.slice(0, 3).map(Number)
  if (![lat, lon, accuracy].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || accuracy < 0) return null
  const age = parts.length > 3 ? Number(parts[3]) : 0
  if (!Number.isFinite(age)) return null
  return { fix: { lat, lon, accuracy }, ageMs: Math.max(0, age) * 1000 }
}

/** The fix in a `--locate` line, or null when there is none or it is too old to say where the Mac is now. */
export function parseFix(out: string | null): LocationFix | null {
  const r = readFix(out)
  return r && r.ageMs <= MAX_FIX_AGE_MS ? r.fix : null
}

/** A fresh location fix with its age; null without access, when macOS has none, or when the only one is stale. */
async function locateAged(): Promise<{ fix: LocationFix; ageMs: number } | null> {
  const r = readFix(await runHelper(['--locate'], 15000))
  return r && r.ageMs <= MAX_FIX_AGE_MS ? r : null
}

/** A fresh location fix; null without access, when macOS has none, or when the only one is stale. */
export async function locate(): Promise<LocationFix | null> {
  return (await locateAged())?.fix ?? null
}

/** How often auto-tracking reads the location; the Wi-Fi watcher polls far more often than places need. */
const FIX_EVERY_MS = 60000
/** A failed read keeps the last fix this long, so one miss does not count as having left. */
const FIX_KEEP_MS = 10 * 60000
let cached: { fix: LocationFix; at: number } | null = null
let lastTry = 0
let inFlight: Promise<LocationFix | null> | null = null

/** Location for the watcher: refreshed at most once a minute, last good fix kept through short gaps. */
export async function recentFix(now = Date.now()): Promise<LocationFix | null> {
  const keep = (): LocationFix | null => (cached && now - cached.at < FIX_KEEP_MS ? cached.fix : null)
  if (now - lastTry < FIX_EVERY_MS) return Promise.resolve(keep())
  if (inFlight) return inFlight
  lastTry = now
  inFlight = locateAged()
    .then((r) => {
      // Kept from when macOS took it, not from when it was read, so an older fix also runs out sooner.
      if (r) cached = { fix: r.fix, at: Date.now() - r.ageMs }
      return r?.fix ?? keep()
    })
    .finally(() => (inFlight = null))
  return inFlight
}

/** Opens System Settings at Privacy & Security → Location Services, for a denied prompt. */
export function openLocationSettings(): void {
  void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices')
}
