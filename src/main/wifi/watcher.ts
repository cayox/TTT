import type { LocationFix, WorkPlace } from '@shared/types'
import { matchWorkPlace } from '@shared/places'
import { dateKey } from '@shared/time'
import { logRepeated } from '../log'

export { distanceM, matchWorkPlace } from '@shared/places'

export interface WifiSettings {
  workSsids: string[]
  /** Places matched by location; checked when no work network matches. */
  workPlaces?: WorkPlace[]
  /** name -> router MAC; matches when the SSID is hidden */
  networkRouters: Record<string, string>
  graceMinutes: number
  autoTrack: boolean
}

export interface WifiWatcherOpts {
  getNetwork: () => Promise<{ ssid: string | null; routerId: string | null }>
  /** Current location, only asked for when work places are set and no work network matches. */
  getLocation?: () => Promise<LocationFix | null>
  getSettings: () => WifiSettings
  now: () => number
  /** Called with the matched work network or place name so the session can go to its project. */
  onStart: (name: string) => void
  onStop: (endTs: number) => void
  isRunning: () => boolean
  /** True when the running session was started by Wi-Fi, so it is still stopped by Wi-Fi after a restart. */
  isWifiSession?: () => boolean
  /** Called when a work network is seen by name together with its router, to recognize it later when macOS hides the name. */
  learnRouter?: (name: string, routerId: string) => void
  /**
   * The hold after clocking out at work (see holdUntilLeave), kept outside the app so a restart at
   * the office does not start tracking again: when it was set, or null.
   */
  loadHold?: () => number | null
  saveHold?: (since: number | null) => void
  /** When the app last knew a session was running (the heartbeat); bounds a Wi-Fi session taken over after a restart. */
  lastAlive?: () => number | null
  /** A vacation, sick day or holiday (local 'YYYY-MM-DD'): nothing starts automatically then; stopping still works. */
  isDayOff?: (date: string) => boolean
  /** Receives each start and stop decision with its reason, for the log. No network names. */
  log?: (line: string) => void
  pollMs?: number
}

/** Shorter gaps between polls are timer jitter; longer ones mean the Mac was asleep. */
export const SLEEP_GAP_MS = 10 * 60000

/** Floor for the grace period, so a grace of 0 cannot stop a session on a single failed read. */
const MIN_GRACE_MS = 60000

/**
 * A hold ends at the latest after this long, so a Mac that never leaves the office (or one that was
 * clocked out yesterday) tracks again the next working day.
 */
export const HOLD_MAX_MS = 12 * 3600000

const NO_NETWORK = { ssid: null, routerId: null }

const norm = (s: string) => s.trim().toLowerCase()

/** Work network name matching the current network, by SSID or else by router. */
export function matchWorkNetwork(
  cfg: Pick<WifiSettings, 'workSsids' | 'networkRouters'>,
  net: { ssid: string | null; routerId: string | null }
): string | null {
  if (net.ssid) {
    const ssid = norm(net.ssid)
    const byName = cfg.workSsids.find((w) => norm(w) === ssid)
    if (byName) return byName
  }
  if (net.routerId) {
    const routerId = net.routerId.toLowerCase()
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a router is only known for the names saved so far
    const byRouter = cfg.workSsids.find((w) => cfg.networkRouters[w]?.toLowerCase() === routerId)
    if (byRouter) return byRouter
  }
  return null
}

export function createWifiWatcher(o: WifiWatcherOpts) {
  let timer: ReturnType<typeof setInterval> | null = null
  let startedByWatcher = false
  let lastSeen: number | null = null
  let busy = false
  /** Set (to when) after clocking out while still on the work network: no auto-start until it has been left. */
  let heldSince: number | null = o.loadHold?.() ?? null
  let offSince: number | null = null
  let lastTick: number | null = null
  /** The day off on which a start was last skipped, so the log says so once a day, not every poll. */
  let skippedOn: string | null = null
  const log = (line: string): void => o.log?.(line)
  const setHold = (since: number | null): void => {
    if (since === heldSince) return
    heldSince = since
    o.saveHold?.(since)
  }

  async function tick(): Promise<void> {
    if (busy) return
    busy = true
    try {
      const cfg = o.getSettings()
      const grace = Math.max(cfg.graceMinutes * 60000, MIN_GRACE_MS)
      const owns = o.isRunning() && (startedByWatcher || !!o.isWifiSession?.())
      // Nothing to start and nothing to stop: no reason to spawn the network tools every 10 s.
      if (!cfg.autoTrack && !owns) {
        lastTick = o.now()
        return
      }
      // With no work network or place set there is nothing to match, so the network need not be read.
      const configured = cfg.workSsids.length > 0 || !!cfg.workPlaces?.length
      const net = configured ? await o.getNetwork() : NO_NETWORK
      const t = o.now()
      const netMatch = matchWorkNetwork(cfg, net)
      const match = netMatch ?? (cfg.workPlaces?.length && o.getLocation ? matchWorkPlace(cfg.workPlaces, await o.getLocation()) : null)
      const onWork = match !== null
      let running = o.isRunning()
      if (!running) startedByWatcher = false
      // Ownership lives in memory; after a restart (an update, a crash) take it back from the session itself.
      // The last sighting is then no later than when the app last ran, not now.
      else if (!startedByWatcher && o.isWifiSession?.()) {
        startedByWatcher = true
        const alive = o.lastAlive?.()
        lastSeen ??= alive != null ? Math.min(t, alive) : t
        log('[auto] took over the running Wi-Fi session')
      }

      // Woke from sleep: the time asleep is not work, even when the Mac wakes on the same network
      // (lid closed at the office overnight). End at the last sighting; this tick may start a new one.
      const slept = lastTick !== null && t - lastTick > Math.max(grace, SLEEP_GAP_MS)
      lastTick = t
      if (slept && startedByWatcher && running && lastSeen !== null) {
        const end = lastSeen
        startedByWatcher = false
        lastSeen = null
        log(`[auto] stop: the Mac slept; ending at the last sighting, ${new Date(end).toISOString()}`)
        o.onStop(end)
        running = o.isRunning()
      }

      if (netMatch && net.ssid && net.routerId && !cfg.networkRouters[netMatch]) o.learnRouter?.(netMatch, net.routerId)
      if (onWork) offSince = null
      else offSince ??= t
      // Leaving for the grace period ends the hold, so the next arrival starts tracking again.
      if (heldSince !== null && offSince !== null && t - offSince >= grace) {
        log('[auto] left work after clocking out; auto-start is back on')
        setHold(null)
      }
      if (heldSince !== null && t - heldSince >= HOLD_MAX_MS) {
        log('[auto] the hold after clocking out expired; auto-start is back on')
        setHold(null)
      }
      if (onWork) {
        lastSeen = t
        const dayOff = cfg.autoTrack && !running && heldSince === null && !!o.isDayOff?.(dateKey(t))
        if (dayOff && skippedOn !== dateKey(t)) {
          skippedOn = dateKey(t)
          log('[auto] at work on a day off; not starting')
        }
        if (cfg.autoTrack && !running && heldSince === null && !dayOff) {
          startedByWatcher = true
          log(`[auto] start: ${netMatch ? 'on a work network' : 'at a work place'}`)
          o.onStart(match)
        }
      } else if (startedByWatcher && running && lastSeen !== null) {
        if (t - lastSeen >= grace) {
          const end = lastSeen
          startedByWatcher = false
          lastSeen = null
          log(`[auto] stop: away from work for the grace period; ending at the last sighting, ${new Date(end).toISOString()}`)
          o.onStop(end)
        }
      } else if (!running) {
        lastSeen = null
      }
    } finally {
      busy = false
    }
  }

  return {
    tick,
    start() {
      if (timer) return
      // A failed read or a database error waits for the next poll; logged once a minute at most.
      const run = (): void => void tick().catch((e: unknown) => logRepeated('error', '[auto] tick failed', e))
      run()
      timer = setInterval(run, o.pollMs ?? 10000)
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    },
    get startedByWatcher() {
      return startedByWatcher
    },
    /** Call when a session is started manually / by another source: clears ownership. */
    markManual() {
      startedByWatcher = false
      setHold(null)
    },
    /** Call when the user clocks out: do not restart until the work network has been left. */
    holdUntilLeave() {
      startedByWatcher = false
      setHold(o.now())
      offSince = null
    },
    get held() {
      return heldSince !== null
    }
  }
}
