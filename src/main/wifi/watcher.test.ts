import { describe, it, expect, vi } from 'vitest'
import { createWifiWatcher, distanceM, matchWorkNetwork, matchWorkPlace } from './watcher'
import { bundleOf, parseArpMac, parseRouteGateway, parseWifiDevice } from './ssid'
import { parseFix, readFix } from './location'

function setup(grace = 5, opts: { wifiSession?: boolean; routers?: Record<string, string>; isDayOff?: (date: string) => boolean } = {}) {
  let t = 1_000_000
  let ssid: string | null = null
  let router: string | null = null
  let running = false
  const learnRouter = vi.fn()
  const onStart = vi.fn(() => {
    running = true
  })
  const onStop = vi.fn(() => {
    running = false
  })
  const w = createWifiWatcher({
    // eslint-disable-next-line @typescript-eslint/require-await -- the watcher's getNetwork is async by contract; the fake needs no await
    getNetwork: async () => ({ ssid, routerId: router }),
    getSettings: () => ({ workSsids: ['Office'], networkRouters: opts.routers ?? {}, graceMinutes: grace, autoTrack: true }),
    now: () => t,
    onStart,
    onStop,
    isRunning: () => running,
    isWifiSession: () => running && !!opts.wifiSession,
    learnRouter,
    isDayOff: opts.isDayOff
  })
  return {
    w,
    onStart,
    onStop,
    learnRouter,
    setRouter: (r: string | null) => (router = r),
    set: (s: string | null) => (ssid = s),
    adv: (m: number) => (t += m * 60000),
    setRunning: (r: boolean) => (running = r),
    time: () => t
  }
}

describe('days off', () => {
  it('does not start on a day off, but still stops its own session and starts again the next day', async () => {
    let off = true
    const isDayOff = vi.fn(() => off)
    const s = setup(5, { isDayOff })
    s.set('Office')
    await s.w.tick()
    await s.w.tick()
    expect(s.onStart).not.toHaveBeenCalled()
    expect(isDayOff).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/))
    // Started by hand on the day off: a manual session is never stopped by the watcher.
    s.setRunning(true)
    s.set(null)
    s.adv(10)
    await s.w.tick()
    expect(s.onStop).not.toHaveBeenCalled()
    s.setRunning(false)
    off = false
    s.set('Office')
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledOnce()
    // A session it started ends on leaving even if the day turns into a day off meanwhile.
    off = true
    s.set(null)
    const seen = s.time()
    s.adv(6)
    await s.w.tick()
    expect(s.onStop).toHaveBeenCalledWith(seen)
  })
})

describe('wifi watcher', () => {
  it('starts on work ssid, case-insensitive/trimmed', async () => {
    const s = setup()
    s.set('  office ')
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledOnce()
    expect(s.w.startedByWatcher).toBe(true)
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledOnce()
  })
  it('stops after grace with last-seen timestamp', async () => {
    const s = setup()
    s.set('Office')
    await s.w.tick()
    const seen = s.time()
    s.set('Home')
    s.adv(3)
    await s.w.tick()
    expect(s.onStop).not.toHaveBeenCalled()
    s.adv(3)
    await s.w.tick()
    expect(s.onStop).toHaveBeenCalledWith(seen)
  })
  it('reconnect within grace cancels stop', async () => {
    const s = setup()
    s.set('Office')
    await s.w.tick()
    s.set(null)
    s.adv(4)
    await s.w.tick()
    s.set('Office')
    s.adv(1)
    await s.w.tick()
    s.set(null)
    s.adv(4)
    await s.w.tick()
    expect(s.onStop).not.toHaveBeenCalled()
  })
  it('does not stop manual sessions', async () => {
    const s = setup()
    s.setRunning(true)
    s.set('Office')
    await s.w.tick()
    s.set('Home')
    s.adv(10)
    await s.w.tick()
    expect(s.onStart).not.toHaveBeenCalled()
    expect(s.onStop).not.toHaveBeenCalled()
  })
  it('stays off after clocking out until the network was left', async () => {
    const s = setup()
    s.set('Office')
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledTimes(1)
    s.setRunning(false)
    s.w.holdUntilLeave()
    s.adv(1)
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledTimes(1)
    s.set(null)
    s.adv(2)
    await s.w.tick()
    s.set('Office')
    s.adv(1)
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledTimes(1) // a short blip is not leaving
    s.set('Home')
    s.adv(1)
    await s.w.tick()
    s.adv(6)
    await s.w.tick()
    s.set('Office')
    s.adv(60)
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledTimes(2)
  })
  it('starting by hand clears the hold', async () => {
    const s = setup()
    s.set('Office')
    s.w.holdUntilLeave()
    s.w.markManual()
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledOnce()
  })
  it('still stops a Wi-Fi session after the app restarted', async () => {
    const s = setup(5, { wifiSession: true })
    s.setRunning(true)
    s.set('Office')
    await s.w.tick()
    expect(s.w.startedByWatcher).toBe(true)
    const seen = s.time()
    s.set('Home')
    s.adv(6)
    await s.w.tick()
    expect(s.onStop).toHaveBeenCalledWith(seen)
  })
  it('ends the session at the last sighting when the Mac slept, then starts a new one on wake', async () => {
    const s = setup(5)
    s.set('Office')
    await s.w.tick()
    const seen = s.time()
    s.adv(14 * 60)
    await s.w.tick() // overnight, wakes still at the office
    expect(s.onStop).toHaveBeenCalledWith(seen)
    expect(s.onStart).toHaveBeenCalledTimes(2)
  })
  it('a short delay between polls is not sleep', async () => {
    const s = setup(5)
    s.set('Office')
    await s.w.tick()
    s.adv(3)
    await s.w.tick()
    expect(s.onStop).not.toHaveBeenCalled()
  })
  it('grace 0 does not stop on one failed read', async () => {
    const s = setup(0)
    s.set('Office')
    await s.w.tick()
    s.set(null)
    s.adv(0.2)
    await s.w.tick()
    s.set('Office')
    s.adv(0.2)
    await s.w.tick()
    expect(s.onStop).not.toHaveBeenCalled()
  })
  it('learns the router when the name is visible, once', async () => {
    const s = setup()
    s.set('Office')
    s.setRouter('aa:bb:cc:dd:ee:ff')
    await s.w.tick()
    expect(s.learnRouter).toHaveBeenCalledWith('Office', 'aa:bb:cc:dd:ee:ff')
    const k = setup(5, { routers: { Office: 'aa:bb:cc:dd:ee:ff' } })
    k.set('Office')
    k.setRouter('aa:bb:cc:dd:ee:ff')
    await k.w.tick()
    expect(k.learnRouter).not.toHaveBeenCalled()
  })
  it('does not start when autoTrack off', async () => {
    const onStart = vi.fn()
    const w = createWifiWatcher({
      // eslint-disable-next-line @typescript-eslint/require-await -- the watcher's getNetwork is async by contract; the fake needs no await
      getNetwork: async () => ({ ssid: 'Office', routerId: null }),
      getSettings: () => ({ workSsids: ['Office'], networkRouters: {}, graceMinutes: 1, autoTrack: false }),
      now: () => 0,
      onStart,
      onStop: vi.fn(),
      isRunning: () => false
    })
    await w.tick()
    expect(onStart).not.toHaveBeenCalled()
  })
  it('polls on interval', async () => {
    vi.useFakeTimers()
    const s = setup()
    s.set('Office')
    s.w.start()
    await vi.advanceTimersByTimeAsync(10000)
    expect(s.onStart).toHaveBeenCalledOnce()
    s.w.stop()
    vi.useRealTimers()
  })
})

describe('wifi watcher across restarts', () => {
  const H = 3600000
  function make(o: { hold?: number | null; wifiSession?: boolean; alive?: number | null; autoTrack?: boolean; ssids?: string[] } = {}) {
    const state = { t: 10 * H, ssid: 'Office' as string | null, running: !!o.wifiSession, hold: o.hold ?? null }
    // eslint-disable-next-line @typescript-eslint/require-await -- the watcher's getNetwork is async by contract; the fake needs no await
    const getNetwork = vi.fn(async () => ({ ssid: state.ssid, routerId: null }))
    const onStart = vi.fn(() => void (state.running = true))
    const onStop = vi.fn(() => void (state.running = false))
    const saveHold = vi.fn((v: number | null) => void (state.hold = v))
    const w = createWifiWatcher({
      getNetwork,
      getSettings: () => ({ workSsids: o.ssids ?? ['Office'], networkRouters: {}, graceMinutes: 5, autoTrack: o.autoTrack ?? true }),
      now: () => state.t,
      onStart,
      onStop,
      isRunning: () => state.running,
      isWifiSession: () => state.running && !!o.wifiSession,
      loadHold: () => state.hold,
      saveHold,
      lastAlive: () => o.alive ?? null
    })
    return { w, state, getNetwork, onStart, onStop, saveHold, adv: (min: number) => void (state.t += min * 60000) }
  }

  it('keeps the hold after clocking out through a restart at the office', async () => {
    const a = make()
    a.w.holdUntilLeave()
    expect(a.saveHold).toHaveBeenLastCalledWith(a.state.t)
    // The app restarts, still at the office: the new watcher reads the stored hold.
    const b = make({ hold: a.state.hold })
    await b.w.tick()
    expect(b.onStart).not.toHaveBeenCalled()
    // Leaving for the grace period ends it, and arriving again starts tracking.
    b.state.ssid = 'Home'
    b.adv(1)
    await b.w.tick()
    b.adv(6)
    await b.w.tick()
    expect(b.saveHold).toHaveBeenLastCalledWith(null)
    b.state.ssid = 'Office'
    b.adv(30)
    await b.w.tick()
    expect(b.onStart).toHaveBeenCalledOnce()
  })

  it('drops a hold left from the day before', async () => {
    const a = make({ hold: 10 * H - 13 * H })
    await a.w.tick()
    expect(a.onStart).toHaveBeenCalledOnce()
    expect(a.saveHold).toHaveBeenCalledWith(null)
  })

  it('ends a Wi-Fi session taken over after a restart away from work at the last heartbeat', async () => {
    const alive = 10 * H - 2 * H
    const a = make({ wifiSession: true, alive })
    a.state.ssid = 'Home'
    await a.w.tick()
    expect(a.onStop).toHaveBeenCalledWith(alive)
  })

  it('keeps a Wi-Fi session taken over at work running', async () => {
    const a = make({ wifiSession: true, alive: 10 * H - 30000 })
    await a.w.tick()
    a.adv(10)
    await a.w.tick()
    expect(a.onStop).not.toHaveBeenCalled()
  })

  it('does not read the network when auto-tracking is off and it owns no session', async () => {
    const a = make({ autoTrack: false })
    await a.w.tick()
    expect(a.getNetwork).not.toHaveBeenCalled()
  })

  it('does not read the network when nothing is set to match, but still ends its session', async () => {
    const a = make({ wifiSession: true, ssids: [], alive: 10 * H })
    await a.w.tick()
    a.adv(6)
    await a.w.tick()
    expect(a.getNetwork).not.toHaveBeenCalled()
    expect(a.onStop).toHaveBeenCalledWith(10 * H)
  })
})

describe('network matching', () => {
  const cfg = { workSsids: ['Office', 'The Chefs'], networkRouters: { 'The Chefs': '60:b5:8d:96:36:fa' } }
  it('matches by SSID first, then by router when the SSID is hidden', () => {
    expect(matchWorkNetwork(cfg, { ssid: ' office ', routerId: null })).toBe('Office')
    expect(matchWorkNetwork(cfg, { ssid: null, routerId: '60:B5:8D:96:36:FA' })).toBe('The Chefs')
    expect(matchWorkNetwork(cfg, { ssid: 'Cafe', routerId: 'aa:bb:cc:dd:ee:ff' })).toBeNull()
  })
  it('parses route and arp output', () => {
    expect(parseRouteGateway('   route to: default\n    gateway: 192.168.178.1\n  interface: en0')).toBe('192.168.178.1')
    expect(parseArpMac('? (192.168.178.1) at 60:b5:8d:96:36:fa on en0 ifscope [ethernet]')).toBe('60:b5:8d:96:36:fa')
    expect(parseArpMac('? (10.0.0.1) at 0:1b:2:aa:b:c on en0')).toBe('00:1b:02:aa:0b:0c')
    expect(parseArpMac('? (10.0.0.1) at (incomplete) on en0')).toBeNull()
  })
  it('finds the Wi-Fi device in networksetup output', () => {
    const out = 'Hardware Port: Ethernet\nDevice: en1\nEthernet Address: x\n\nHardware Port: Wi-Fi\nDevice: en0\nEthernet Address: y'
    expect(parseWifiDevice(out)).toBe('en0')
    expect(parseWifiDevice('Hardware Port: Ethernet\nDevice: en1')).toBeNull()
    expect(parseWifiDevice(null)).toBeNull()
  })
})

describe('work places', () => {
  const office = { name: 'Office', lat: 52.52, lon: 13.405, radius: 250 }
  const client = { name: 'Client', lat: 52.53, lon: 13.405, radius: 250 }
  // ~111 m per 0.001° latitude
  const at = (lat: number, lon = 13.405, accuracy = 50) => ({ lat, lon, accuracy })

  it('measures distance in meters', () => {
    expect(distanceM({ lat: 52.52, lon: 13.405 }, { lat: 52.521, lon: 13.405 })).toBeCloseTo(111, 0)
  })
  it('matches inside the radius, picks the nearest, ignores vague fixes', () => {
    expect(matchWorkPlace([office, client], at(52.5201))).toBe('Office')
    expect(matchWorkPlace([office, client], at(52.5299))).toBe('Client')
    expect(matchWorkPlace([office, client], at(52.525))).toBeNull()
    expect(matchWorkPlace([office], at(52.5201, 13.405, 5000))).toBeNull()
    expect(matchWorkPlace([office], null)).toBeNull()
    expect(matchWorkPlace([], at(52.52))).toBeNull()
  })

  function placeSetup() {
    let t = 1_000_000
    let fix: { lat: number; lon: number; accuracy: number } | null = null
    let ssid: string | null = null
    let running = false
    // eslint-disable-next-line @typescript-eslint/require-await -- the watcher's getLocation is async by contract; the fake needs no await
    const getLocation = vi.fn(async () => fix)
    const onStart = vi.fn(() => {
      running = true
    })
    const onStop = vi.fn(() => {
      running = false
    })
    const w = createWifiWatcher({
      // eslint-disable-next-line @typescript-eslint/require-await -- the watcher's getNetwork is async by contract; the fake needs no await
      getNetwork: async () => ({ ssid, routerId: null }),
      getLocation,
      getSettings: () => ({ workSsids: ['HQ'], networkRouters: {}, workPlaces: [office], graceMinutes: 5, autoTrack: true }),
      now: () => t,
      onStart,
      onStop,
      isRunning: () => running
    })
    return {
      w,
      onStart,
      onStop,
      getLocation,
      setFix: (f: typeof fix) => (fix = f),
      setSsid: (s: string | null) => (ssid = s),
      adv: (m: number) => (t += m * 60000),
      time: () => t
    }
  }

  it('starts at a place and stops after leaving it for the grace period', async () => {
    const s = placeSetup()
    s.setFix(at(52.5201))
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledWith('Office')
    const seen = s.time()
    s.setFix(at(52.54))
    s.adv(3)
    await s.w.tick()
    expect(s.onStop).not.toHaveBeenCalled()
    s.adv(3)
    await s.w.tick()
    expect(s.onStop).toHaveBeenCalledWith(seen)
  })
  it('prefers a work network and skips the location then', async () => {
    const s = placeSetup()
    s.setSsid('HQ')
    s.setFix(at(52.5201))
    await s.w.tick()
    expect(s.onStart).toHaveBeenCalledWith('HQ')
    expect(s.getLocation).not.toHaveBeenCalled()
  })
})

describe('location fix parsing', () => {
  it('reads the helper line and rejects junk', () => {
    expect(parseFix('52.520000 13.405000 65\n')).toEqual({ lat: 52.52, lon: 13.405, accuracy: 65 })
    expect(parseFix(null)).toBeNull()
    expect(parseFix('')).toBeNull()
    expect(parseFix('91 0 10')).toBeNull()
    expect(parseFix('nope')).toBeNull()
  })
  it('reads the age of the fix and refuses a stale one', () => {
    expect(readFix('52.520000 13.405000 65 3')).toEqual({ fix: { lat: 52.52, lon: 13.405, accuracy: 65 }, ageMs: 3000 })
    expect(parseFix('52.520000 13.405000 65 120')).toEqual({ lat: 52.52, lon: 13.405, accuracy: 65 })
    // The helper gave up waiting for a recent fix and printed one from an hour ago.
    expect(parseFix('52.520000 13.405000 65 3600')).toBeNull()
    expect(parseFix('52.520000 13.405000 65 soon')).toBeNull()
    // An older helper prints no age: its fix counts as current, as before.
    expect(readFix('52.520000 13.405000 65')?.ageMs).toBe(0)
  })
})

describe('helper bundle', () => {
  it('is the innermost app, not TTT itself', () => {
    expect(bundleOf('/Applications/TTT.app/Contents/Resources/TTT Location.app/Contents/MacOS/ssid-helper')).toBe(
      '/Applications/TTT.app/Contents/Resources/TTT Location.app'
    )
    expect(bundleOf('/usr/local/bin/ssid-helper')).toBeNull()
  })
})
