import { useEffect, useRef, useState } from 'react'
import { CaretUpDownIcon, MapPinIcon, WifiHighIcon, XIcon } from '@phosphor-icons/react'
import { Badge, Button, IconButton, Input, NumberField, ProjectSelect, Segmented, Toggle, cx } from '../../components/ui'
import { useTracker } from '../../lib/tracker'
import { useToast } from '../../lib/toast'
import { PLACE_RADII } from '../../../../shared/types'
import type { CurrentNetwork, LocationFix, LocationStatus, Settings } from '../../../../shared/types'
import { distanceM, MAX_FIX_ACCURACY_M } from '../../../../shared/places'
import { Row, Section } from './parts'
import type { SettingsProps } from './useSettingsData'

async function detectNetwork(): Promise<CurrentNetwork | null> {
  try {
    return await window.api['wifi:current']()
  } catch {
    return null
  }
}

/** Access is missing while the answer is still open or was a no; 'unknown' means we cannot tell, so we stay quiet. */
function needsLocation(s: LocationStatus | null): boolean {
  return s === 'notDetermined' || s === 'denied' || s === 'restricted'
}

const norm = (x: string): string => x.trim().toLowerCase()

const radiusLabel = (m: number): string => (m >= 1000 ? `${m / 1000} km` : `${m} m`)
/** "120 m away", "3.4 km away" */
const awayLabel = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} m away` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km away`)
/** Work network and work place names share the project map, so they must not collide. */
const nameTaken = (name: string, s: Settings): boolean =>
  s.workSsids.some((w) => norm(w) === norm(name)) || s.workPlaces.some((p) => norm(p.name) === norm(name))
/** Mirrors the main-process watcher: SSID first, router as fallback. */
function isCurrent(name: string, settings: Settings, net: CurrentNetwork | null): boolean {
  if (!net) return false
  if (net.ssid && norm(net.ssid) === norm(name)) return true
  const r = settings.networkRouters[name]
  return !!r && !!net.routerId && r.toLowerCase() === net.routerId.toLowerCase()
}

/** Native select styled like ProjectSelect's inline variant: "within 250 m". */
function RadiusSelect({ value, onChange, ariaLabel }: { value: number; onChange: (m: number) => void; ariaLabel: string }) {
  const options = [...new Set<number>([...PLACE_RADII, value])].sort((a, b) => a - b)
  return (
    <div className="no-drag relative flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted hover:bg-sunken focus-within:ring-2 focus-within:ring-accent/40">
      <span className="tnum">within {radiusLabel(value)}</span>
      <CaretUpDownIcon size={11} className="text-faint" />
      <select aria-label={ariaLabel} value={value} onChange={(e) => onChange(Number(e.target.value))} className="absolute inset-0 cursor-default opacity-0">
        {options.map((r) => (
          <option key={r} value={r}>
            {radiusLabel(r)}
          </option>
        ))}
      </select>
    </div>
  )
}

/**
 * Automatic tracking (work networks and places) and time away from the Mac. While this pane is
 * open it keeps an eye on the current network and Location access; nowhere else in Settings needs them.
 */
export function TrackingPane({ settings, patch }: SettingsProps) {
  const toast = useToast()
  const { projects } = useTracker()
  // Work networks
  const [draft, setDraft] = useState('')
  const [detecting, setDetecting] = useState(false)
  const [net, setNet] = useState<CurrentNetwork | null>(null)
  /** Set when the SSID is hidden: the next name typed is linked to this router. */
  const [naming, setNaming] = useState<CurrentNetwork | null>(null)
  const draftRef = useRef<HTMLInputElement>(null)
  // macOS hides Wi-Fi names from apps without Location access, so auto-tracking depends on it.
  const [loc, setLoc] = useState<LocationStatus | null>(null)
  const [asking, setAsking] = useState(false)
  // Work places
  const [placeDraft, setPlaceDraft] = useState('')
  const [locating, setLocating] = useState(false)
  const [fix, setFix] = useState<LocationFix | null>(null)
  const hasPlaces = settings.workPlaces.length > 0

  // Where you are, for the "Here" and distance labels; only while places exist and access is granted.
  useEffect(() => {
    if (!hasPlaces || loc !== 'granted') return
    let live = true
    const poll = (): void =>
      void window.api['wifi:location']().then(
        (f) => live && f && setFix(f),
        () => undefined
      )
    poll()
    const iv = setInterval(poll, 60000)
    return () => {
      live = false
      clearInterval(iv)
    }
  }, [hasPlaces, loc])

  useEffect(() => {
    let live = true
    const poll = (): void => {
      void detectNetwork().then((n) => live && setNet(n))
      void window.api['wifi:locationStatus']()
        .then((s) => live && setLoc(s))
        .catch(() => undefined)
    }
    poll()
    const iv = setInterval(poll, 15000)
    return () => {
      live = false
      clearInterval(iv)
    }
  }, [])

  const addNetwork = (name: string, routerId?: string | null): void => {
    const n = name.trim()
    if (!n) return
    if (settings.workPlaces.some((p) => norm(p.name) === norm(n))) {
      toast.error(`${n} is already a work place`, { id: 'wifi', description: 'Give the network a different name.' })
      return
    }
    const workSsids = settings.workSsids.includes(n) ? settings.workSsids : [...settings.workSsids, n]
    void patch({ workSsids, ...(routerId ? { networkRouters: { ...settings.networkRouters, [n]: routerId } } : {}) })
    setDraft('')
    setNaming(null)
    toast.dismiss('wifi-naming')
    toast.success(`${n} added`, {
      id: 'wifi',
      description: routerId && !settings.workSsids.includes(n) ? 'Recognized by its router, since macOS hides the Wi-Fi name.' : undefined
    })
  }
  const removeNetwork = (name: string): void => {
    const { [name]: _project, ...ssidProjects } = settings.ssidProjects
    const { [name]: _router, ...networkRouters } = settings.networkRouters
    const before = { workSsids: settings.workSsids, ssidProjects: settings.ssidProjects, networkRouters: settings.networkRouters }
    void patch({ workSsids: settings.workSsids.filter((x) => x !== name), ssidProjects, networkRouters })
    toast.success(`${name} removed`, { id: 'wifi', actions: [{ label: 'Undo', onClick: () => void patch(before) }] })
  }
  const addPlace = async (): Promise<void> => {
    const n = placeDraft.trim()
    if (!n) return
    if (nameTaken(n, settings)) {
      toast.error(`${n} is already in use`, { id: 'place', description: 'Work networks and places each need their own name.' })
      return
    }
    let status = loc
    if (status !== 'granted') status = await askLocation()
    if (status !== 'granted') return
    setLocating(true)
    const f = await window.api['wifi:location']().catch(() => null)
    setLocating(false)
    if (!f) {
      toast.warning("Couldn't find your location", {
        id: 'place',
        description: 'Make sure Wi-Fi is on; macOS locates a Mac from nearby networks. Then try again.'
      })
      return
    }
    if (f.accuracy > MAX_FIX_ACCURACY_M) {
      toast.warning('Your location is too vague right now', {
        id: 'place',
        description: `macOS only knows it within ${radiusLabel(Math.round(f.accuracy))}. Try again with Wi-Fi on.`
      })
      return
    }
    setFix(f)
    // Start with a radius that comfortably covers how precisely macOS knows where you are.
    const radius = PLACE_RADII.find((r) => r >= f.accuracy * 2) ?? PLACE_RADII[PLACE_RADII.length - 1]
    void patch({ workPlaces: [...settings.workPlaces, { name: n, lat: f.lat, lon: f.lon, radius }] })
    setPlaceDraft('')
    toast.success(`${n} added`, { id: 'place', description: `Tracking runs within ${radiusLabel(radius)} of where you are now.` })
  }
  const removePlace = (name: string): void => {
    const { [name]: _project, ...ssidProjects } = settings.ssidProjects
    const before = { workPlaces: settings.workPlaces, ssidProjects: settings.ssidProjects }
    void patch({ workPlaces: settings.workPlaces.filter((p) => p.name !== name), ssidProjects })
    toast.success(`${name} removed`, { id: 'place', actions: [{ label: 'Undo', onClick: () => void patch(before) }] })
  }
  const setPlaceProject = (name: string, id: number | null): void => {
    const next = { ...settings.ssidProjects }
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- deletes a key of a fresh copy; the key is a place name
    if (id === null) delete next[name]
    else next[name] = id
    void patch({ ssidProjects: next })
  }

  /** Shows the macOS prompt when the user has not answered it yet; opens System Settings once they said no. */
  const askLocation = async (): Promise<LocationStatus | null> => {
    if (loc === 'denied' || loc === 'restricted') {
      void window.api['wifi:openLocationSettings']()
      toast.info('Allow Location for TTT', {
        id: 'wifi-location',
        description: 'In System Settings → Privacy & Security → Location Services, switch TTT on. macOS hides Wi-Fi names from apps without it.'
      })
      return loc
    }
    setAsking(true)
    const s = await window.api['wifi:requestLocation']().catch(() => null)
    setAsking(false)
    if (s) setLoc(s)
    void detectNetwork().then(setNet)
    if (s === 'granted') toast.success('Location access granted', { id: 'wifi-location', description: 'TTT can read Wi-Fi names now.' })
    else if (s === 'denied' || s === 'restricted')
      toast.warning('Location access denied', { id: 'wifi-location', description: 'TTT can still recognize a network by its router instead.' })
    else
      toast.info('macOS did not show the prompt', {
        id: 'wifi-location',
        description: 'Switch TTT on in System Settings → Privacy & Security → Location Services instead.',
        actions: [{ label: 'Open System Settings', onClick: () => void window.api['wifi:openLocationSettings']() }]
      })
    return s
  }

  const useCurrent = async (): Promise<void> => {
    if (loc === 'notDetermined') await askLocation()
    setDetecting(true)
    const n = await detectNetwork()
    setDetecting(false)
    setNet(n)
    if (n?.ssid) addNetwork(n.ssid, n.routerId)
    else if (n?.routerId) {
      if (draft.trim()) addNetwork(draft, n.routerId)
      else {
        setNaming(n)
        toast.info('Name this network', {
          id: 'wifi-naming',
          duration: null,
          description: `macOS hides Wi-Fi names from apps without Location access. Type a name and TTT will recognize this network by its router${n.gateway ? ` (${n.gateway})` : ''}.`
        })
        requestAnimationFrame(() => draftRef.current?.focus())
      }
    } else toast.warning('No network found', { id: 'wifi', description: 'Check that you are connected, or type the network name.' })
  }

  return (
    <>
      <Section
        title="Automatic tracking"
        description="Start and stop the timer by the Wi-Fi network you are on or the place you are at. You can always start and pause by hand."
      >
        <div className="px-4 py-3.5">
          <Toggle
            checked={settings.autoTrack}
            onChange={(v) => {
              void patch({ autoTrack: v })
              // Asking here, when the feature is switched on, is the moment the permission makes sense.
              if (v && loc === 'notDetermined') void askLocation()
            }}
            label="Track automatically"
            description="Runs while you are on a work network or at a work place."
          />
        </div>
        {needsLocation(loc) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">Location access {loc === 'notDetermined' ? 'needed' : 'is off'}</div>
              <p className="mt-0.5 text-xs text-muted">
                macOS only reveals Wi-Fi names and where you are to apps with Location access. Without it TTT recognizes a network by its router instead, which
                works but cannot show the name, and work places cannot work.
              </p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => void askLocation()} disabled={asking}>
              {asking ? 'Waiting…' : loc === 'notDetermined' ? 'Allow location access' : 'Open System Settings'}
            </Button>
          </div>
        )}
        <div className="px-4 py-3.5">
          <div className="mb-2 text-[13px] font-medium">Work networks</div>
          {settings.workSsids.length === 0 ? (
            <p className="mb-2.5 text-xs text-muted">No networks yet. Add the Wi-Fi you use at work.</p>
          ) : (
            <ul className="mb-3 flex flex-col divide-y divide-line rounded-md border border-line">
              {settings.workSsids.map((s) => {
                const here = isCurrent(s, settings, net)
                const router = settings.networkRouters[s]
                return (
                  <li key={s} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-1.5 pl-3 pr-1.5 text-[13px]">
                    <WifiHighIcon size={14} className={cx('shrink-0', here ? 'text-over' : 'text-accent')} />
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="truncate">{s}</span>
                      {here && <Badge tone="over">Connected</Badge>}
                      {router ? (
                        <span className="text-[11px] text-faint" title={`Recognized by its router (${router}) when macOS hides the Wi-Fi name`}>
                          via router
                        </span>
                      ) : (
                        net?.routerId &&
                        !here && (
                          <button
                            type="button"
                            onClick={() => {
                              // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- this button only renders while net.routerId is set; the closure keeps that render's value
                              void patch({ networkRouters: { ...settings.networkRouters, [s]: net.routerId! } })
                              toast.success(`${s} linked to this network`, { id: 'wifi', description: 'TTT will recognize it by its router.' })
                            }}
                            title="Use this when you are connected to this network right now: TTT will recognize it by its router"
                            className="no-drag rounded px-1 text-[11px] text-accent hover:underline"
                          >
                            Link to current network
                          </button>
                        )
                      )}
                    </span>
                    <span className="text-xs text-faint">tracks to</span>
                    <ProjectSelect
                      className="w-44"
                      ariaLabel={`Project for sessions on ${s}`}
                      projects={projects}
                      noneLabel="Default project"
                      value={settings.ssidProjects[s] ?? null}
                      onChange={(id) => {
                        const next = { ...settings.ssidProjects }
                        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- deletes a key of a fresh copy; the key is a network name
                        if (id === null) delete next[s]
                        else next[s] = id
                        void patch({ ssidProjects: next })
                      }}
                    />
                    <IconButton size="sm" label={`Remove ${s}`} onClick={() => removeNetwork(s)}>
                      <XIcon size={12} />
                    </IconButton>
                  </li>
                )
              })}
            </ul>
          )}
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              addNetwork(draft, naming?.routerId)
            }}
          >
            <div className="w-56">
              <Input
                ref={draftRef}
                aria-label="Network name"
                placeholder={naming ? 'Name this network, e.g. Office' : 'Network name'}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
            </div>
            <Button type="submit" variant={naming ? 'primary' : 'secondary'} size="sm" disabled={!draft.trim()}>
              {naming ? 'Save network' : 'Add'}
            </Button>
            {naming ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setNaming(null)
                  toast.dismiss('wifi-naming')
                }}
              >
                Cancel
              </Button>
            ) : (
              <Button type="button" variant="ghost" size="sm" onClick={useCurrent} disabled={detecting}>
                {detecting ? 'Detecting…' : 'Use current network'}
              </Button>
            )}
          </form>
        </div>
        <div className="px-4 py-3.5">
          <div className="mb-0.5 text-[13px] font-medium">Work places</div>
          <p className="mb-2.5 text-xs text-muted">
            For when the Wi-Fi alone does not say where you are, like a client site or a shared office. A work network takes precedence.
          </p>
          {hasPlaces && (
            <ul className="mb-3 flex flex-col divide-y divide-line rounded-md border border-line">
              {settings.workPlaces.map((p) => {
                const d = fix ? distanceM(p, fix) : null
                const here = d !== null && d <= p.radius
                return (
                  <li key={p.name} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-1.5 pl-3 pr-1.5 text-[13px]">
                    <MapPinIcon size={14} className={cx('shrink-0', here ? 'text-over' : 'text-accent')} />
                    <span className="flex min-w-24 flex-1 items-center gap-2">
                      <span className="truncate">{p.name}</span>
                      {here ? <Badge tone="over">Here</Badge> : d !== null && <span className="shrink-0 text-[11px] text-faint">{awayLabel(d)}</span>}
                    </span>
                    <RadiusSelect
                      ariaLabel={`Radius around ${p.name}`}
                      value={p.radius}
                      onChange={async (r) => patch({ workPlaces: settings.workPlaces.map((x) => (x.name === p.name ? { ...x, radius: r } : x)) })}
                    />
                    <span className="text-xs text-faint">tracks to</span>
                    <ProjectSelect
                      className="w-44"
                      ariaLabel={`Project for sessions at ${p.name}`}
                      projects={projects}
                      noneLabel="Default project"
                      value={settings.ssidProjects[p.name] ?? null}
                      onChange={(id) => setPlaceProject(p.name, id)}
                    />
                    <IconButton size="sm" label={`Remove ${p.name}`} onClick={() => removePlace(p.name)}>
                      <XIcon size={12} />
                    </IconButton>
                  </li>
                )
              })}
            </ul>
          )}
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void addPlace()
            }}
          >
            <div className="w-56">
              <Input
                aria-label="Place name"
                placeholder="Name this place, e.g. Client office"
                value={placeDraft}
                onChange={(e) => setPlaceDraft(e.target.value)}
              />
            </div>
            <Button type="submit" variant="secondary" size="sm" disabled={!placeDraft.trim() || locating || asking}>
              {locating ? 'Locating…' : 'Add where I am now'}
            </Button>
          </form>
        </div>
        <Row title="Grace period" description="Wait this long after leaving the network or place before stopping.">
          <div className="w-36">
            <NumberField
              ariaLabel="Grace period in minutes"
              value={settings.graceMinutes}
              onChange={async (v) => patch({ graceMinutes: v })}
              min={0}
              max={120}
              step={1}
              precision={0}
              suffix="min"
            />
          </div>
        </Row>
      </Section>
      <Section
        title="Away from your Mac"
        description="Catches time that should not count: a lunch with the timer running, a lid closed for the night, a session you forgot to stop."
      >
        <Row
          title="Ask about time away"
          description={
            settings.idleMinutes
              ? `After ${settings.idleMinutes} minutes without using your Mac, or a sleep that long, TTT asks when you are back whether it was work.`
              : 'Time away counts as work, but a session forgotten over a long sleep ends when the Mac went to sleep.'
          }
        >
          <Segmented
            size="sm"
            label="Ask about time away after"
            value={String(settings.idleMinutes)}
            onChange={async (v) => patch({ idleMinutes: Number(v) })}
            options={[0, 10, 15, 30, 60].map((n) => ({ value: String(n), label: n === 0 ? 'Never' : `${n} min` }))}
          />
        </Row>
        <Row
          title="Forgotten sessions"
          description={
            settings.maxSessionHours
              ? `A session running ${settings.maxSessionHours} hours is ended when you were last at your Mac. If you are still there, TTT asks instead.`
              : 'Sessions run until you stop them.'
          }
        >
          <Segmented
            size="sm"
            label="Treat sessions as forgotten after"
            value={String(settings.maxSessionHours)}
            onChange={async (v) => patch({ maxSessionHours: Number(v) })}
            options={[0, 10, 12, 14].map((n) => ({ value: String(n), label: n === 0 ? 'Never' : `${n} h` }))}
          />
        </Row>
      </Section>
    </>
  )
}
