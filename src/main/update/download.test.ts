import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Electron's net.fetch outside Electron: Node's fetch behaves the same for these requests.
vi.mock('electron', () => ({ net: { fetch: async (...a: Parameters<typeof fetch>) => fetch(...a) } }))
const { downloadAsset } = await import('./download')

const BODY = Buffer.alloc(64 * 1024, 7)
const SHA = createHash('sha256').update(BODY).digest('hex')

/** Each path is one way a server can behave. */
const routes: Record<string, (res: ServerResponse) => void> = {
  '/ok': (res) => res.end(BODY),
  '/missing': (res) => {
    res.statusCode = 404
    res.end()
  },
  // Sends half, then nothing more while keeping the connection open.
  '/stall': (res) => {
    res.writeHead(200, { 'content-length': String(BODY.length) })
    res.write(BODY.subarray(0, BODY.length / 2))
  },
  '/short': (res) => res.end(BODY.subarray(0, 1000))
}
let server: Server
let base: string
let dir: string

beforeAll(async () => {
  server = createServer((req, res) => (routes[req.url ?? ''] ?? routes['/missing'])(res))
  await new Promise<void>((r) => {
    server.listen(0, '127.0.0.1', r)
  })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'ttt-dl-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('downloadAsset', () => {
  it('saves the file, hashes it and reports progress up to 1', async () => {
    const dest = join(dir, 'a.zip')
    const progress: number[] = []
    const r = await downloadAsset(`${base}/ok`, dest, BODY.length, (p) => progress.push(p))
    expect(r.sha256).toBe(SHA)
    expect(readFileSync(dest).equals(BODY)).toBe(true)
    expect(progress.at(-1)).toBe(1)
  })

  it('fails on an HTTP error', async () => {
    await expect(downloadAsset(`${base}/missing`, join(dir, 'a.zip'), 10, () => undefined)).rejects.toThrow('Download failed (404)')
  })

  it('fails when the connection stalls, and leaves no file', async () => {
    const dest = join(dir, 'a.zip')
    await expect(downloadAsset(`${base}/stall`, dest, BODY.length, () => undefined, { stallMs: 150 })).rejects.toThrow(/stalled/)
    expect(existsSync(dest)).toBe(false)
  })

  it('fails when fewer bytes arrive than expected', async () => {
    const dest = join(dir, 'a.zip')
    await expect(downloadAsset(`${base}/short`, dest, BODY.length, () => undefined)).rejects.toThrow(/incomplete \(1000 of 65536 bytes\)/)
    expect(existsSync(dest)).toBe(false)
  })

  it('fails when the file cannot be written', async () => {
    await expect(downloadAsset(`${base}/ok`, join(dir, 'no', 'such', 'dir', 'a.zip'), BODY.length, () => undefined)).rejects.toThrow(/ENOENT/)
  })

  it('stops when cancelled', async () => {
    const ctrl = new AbortController()
    const dest = join(dir, 'a.zip')
    const p = downloadAsset(`${base}/stall`, dest, BODY.length, () => ctrl.abort(), { signal: ctrl.signal })
    await expect(p).rejects.toThrow('The download was cancelled')
    expect(existsSync(dest)).toBe(false)
  })
})
