import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { CurrentNetwork } from '@shared/types'

async function run(cmd: string, args: string[], timeout = 4000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout }, (err, stdout) => resolve(err ? null : stdout))
  })
}

/**
 * System tools by absolute path, like the updater: what is on PATH (Homebrew, a shell profile) must
 * not decide what runs. These are where macOS has kept them for many releases.
 */
const NETWORKSETUP = '/usr/sbin/networksetup'
const ROUTE = '/sbin/route'
const ARP = '/usr/sbin/arp'
const PING = '/sbin/ping'

/** The Wi-Fi interface hardly ever changes, so it is looked up once an hour rather than at every poll. */
const DEVICE_TTL_MS = 3600000
let device: { name: string; at: number } | null = null

export function parseWifiDevice(out: string | null): string | null {
  return out?.match(/Hardware Port: (?:Wi-Fi|AirPort)\s*\nDevice: (\w+)/)?.[1] ?? null
}

async function wifiDevice(now = Date.now()): Promise<string> {
  if (device && now - device.at < DEVICE_TTL_MS) return device.name
  const name = parseWifiDevice(await run(NETWORKSETUP, ['-listallhardwareports'])) ?? 'en0'
  device = { name, at: now }
  return name
}

export function parseNetworksetup(out: string): string | null {
  const m = /Current Wi-Fi Network:\s*(.+)/.exec(out)
  const s = m?.[1]?.trim()
  return s && s !== '<redacted>' ? s : null
}

const HELPER_APP = 'TTT Location.app'
const HELPER_BIN = join(HELPER_APP, 'Contents', 'MacOS', 'ssid-helper')

/**
 * Optional CoreWLAN helper app (see helper/ssid.swift): the packaged app's resources. In development
 * also TTT_SSID_HELPER or build/, so `npm run dev` uses the same bundle; a packaged app ignores
 * both, so neither the environment nor the working directory can swap in another program.
 */
export function helperPath(): string | null {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- process.resourcesPath is undefined outside Electron (tests)
  const packaged = join(process.resourcesPath ?? '', HELPER_BIN)
  // `app` is undefined when the tests import this file outside Electron, whatever its type says.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-boolean-literal-compare, @typescript-eslint/no-unnecessary-condition
  const candidates = app?.isPackaged === false ? [process.env.TTT_SSID_HELPER, packaged, join(process.cwd(), 'build', HELPER_BIN)] : [packaged]
  return candidates.find((p): p is string => !!p && existsSync(p)) ?? null
}

/** The innermost .app bundle around an executable: "…/TTT.app/…/TTT Location.app/Contents/MacOS/x" -> "…/TTT Location.app". */
export function bundleOf(executable: string): string | null {
  const i = executable.lastIndexOf('.app/')
  return i >= 0 ? executable.slice(0, i + 4) : null
}

/** The helper's app bundle, for registering and launching it through Launch Services. */
export function helperBundle(): string | null {
  const p = helperPath()
  return p ? bundleOf(p) : null
}

/**
 * Runs the helper; null when it is not bundled or it failed. Run directly rather than through `open`:
 * the Location prompt only appears that way, and `open -W` loses track of a process this short-lived.
 * macOS still knows it as its own app as long as Launch Services has it registered (location.ts).
 */
export async function runHelper(args: string[], timeout?: number): Promise<string | null> {
  const p = helperPath()
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty answer from the helper must become null too
  return p ? ((await run(p, args, timeout))?.trim() ?? null) || null : null
}

async function viaHelper(): Promise<string | null> {
  return runHelper([])
}

export async function getCurrentSsid(): Promise<string | null> {
  const dev = await wifiDevice()
  const out = await run(NETWORKSETUP, ['-getairportnetwork', dev])
  const s = out ? parseNetworksetup(out) : null
  return s ?? (await viaHelper())
}

/** `route -n get default` -> gateway IP. */
export function parseRouteGateway(out: string): string | null {
  return /gateway:\s*([0-9.]+)/.exec(out)?.[1] ?? null
}

/** `arp -n <ip>` -> normalized MAC ("60:b5:8d:96:36:fa"), padding single-digit octets. */
export function parseArpMac(out: string): string | null {
  const m = / at ([0-9a-f]{1,2}(?::[0-9a-f]{1,2}){5})/i.exec(out)
  return m
    ? m[1]
        .split(':')
        .map((x) => x.padStart(2, '0').toLowerCase())
        .join(':')
    : null
}

/**
 * Identity of the current network. macOS redacts the SSID without Location permission, but the
 * default router's MAC address is still readable and is stable per network, so it serves as a fallback id.
 */
export async function getCurrentNetwork(): Promise<CurrentNetwork> {
  const [ssid, route] = await Promise.all([getCurrentSsid(), run(ROUTE, ['-n', 'get', 'default'])])
  const gateway = route ? parseRouteGateway(route) : null
  let routerId = gateway ? parseArpMac((await run(ARP, ['-n', gateway])) ?? '') : null
  // The ARP cache forgets idle entries; one ping puts the router back so it can be read.
  if (gateway && !routerId) {
    await run(PING, ['-c', '1', '-t', '1', gateway], 2500)
    routerId = parseArpMac((await run(ARP, ['-n', gateway])) ?? '')
  }
  return { ssid, routerId, gateway }
}
