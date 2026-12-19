import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { swapScript, type SwapOptions } from './script'
import { takeInstallOutcome, updateLogFile } from './outcome'

const exec = promisify(execFile)
const onMac = process.platform === 'darwin'

/** A pid nothing is using, so the script's wait loop falls straight through. */
const DEAD_PID = 2 ** 22

let root: string
let logDir: string

function bundle(path: string, marker: string): string {
  mkdirSync(join(path, 'Contents'), { recursive: true })
  writeFileSync(join(path, 'Contents', 'version.txt'), marker)
  return path
}
const marker = (app: string): string => readFileSync(join(app, 'Contents', 'version.txt'), 'utf8')

function stub(name: string, body: string): string {
  const p = join(root, 'tools', name)
  mkdirSync(join(root, 'tools'), { recursive: true })
  writeFileSync(p, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return p
}

/** Stand-ins for macOS's ditto and codesign, so the swap logic also runs on Linux. */
const portable = (verifies = true) => ({
  ditto: stub('ditto', 'exec /bin/cp -R "$1" "$2"'),
  codesign: stub(verifies ? 'codesign-ok' : 'codesign-bad', verifies ? 'exit 0' : 'exit 1')
})

type Run = Pick<SwapOptions, 'target' | 'staged' | 'stageDir'> & Partial<SwapOptions>

/** Runs the script with a stub launcher, so the test never actually opens anything. Returns what it opened. */
async function runScript(opts: Run): Promise<string> {
  const opened = join(root, 'opened.txt')
  const open = stub('fake open', `echo "$1" >> ${JSON.stringify(opened)}`)
  mkdirSync(opts.stageDir, { recursive: true })
  const script = join(opts.stageDir, 'install.sh')
  const text = swapScript({ pid: DEAD_PID, version: '1.2.3', logFile: updateLogFile(logDir), resultFile: join(logDir, 'update-result'), open, ...opts })
  writeFileSync(script, text, { mode: 0o755 })
  await exec('/bin/sh', [script])
  return existsSync(opened) ? readFileSync(opened, 'utf8').trim() : ''
}

function layout(dirName = 'Applications', stageName = 'stage') {
  const apps = join(root, dirName)
  mkdirSync(apps, { recursive: true })
  const target = bundle(join(apps, 'TTT.app'), 'old')
  const stageDir = join(root, stageName)
  const staged = bundle(join(stageDir, 'TTT.app'), 'new')
  return { target, stageDir, staged }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ttt-swap-'))
  logDir = join(root, 'logs')
  mkdirSync(logDir)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('swapScript text', () => {
  it('quotes every path, so nothing in one can run as a command', () => {
    const text = swapScript({
      pid: 42,
      target: "/A'pps/$(touch x)/TTT.app",
      staged: '/tmp/s `id`/TTT.app',
      stageDir: '/tmp/s `id`',
      version: "1.0'; rm -rf /",
      logFile: '/l o g/update.log',
      resultFile: '/l o g/update-result'
    })
    expect(text).toContain(`target='/A'\\''pps/$(touch x)/TTT.app'`)
    expect(text).toContain("staged='/tmp/s `id`/TTT.app'")
    expect(text).toContain(`version='1.0'\\''; rm -rf /'`)
    expect(text).toContain('/usr/bin/codesign')
  })
})

describe('swapScript', () => {
  it('replaces the installed bundle, launches it and cleans up', async () => {
    const { target, staged, stageDir } = layout()
    const opened = await runScript({ target, staged, stageDir, ...portable() })

    expect(marker(target)).toBe('new')
    expect(opened).toBe(target)
    // No backup and no download left behind.
    expect(existsSync(`${target}.old`)).toBe(false)
    expect(existsSync(stageDir)).toBe(false)
    expect(takeInstallOutcome(logDir)).toEqual({ result: 'installed', detail: 'installed' })
    expect(readFileSync(updateLogFile(logDir), 'utf8')).toMatch(/update 1\.2\.3: installed/)
  })

  it('checks the new copy while the installed app is still in place', async () => {
    const { target, staged, stageDir } = layout()
    const seen = join(root, 'seen.txt')
    // Notes what is on disk at the moment the new copy is verified.
    const codesign = stub('codesign-look', `[ -d ${JSON.stringify(target)} ] && echo installed-there >> ${JSON.stringify(seen)}; exit 0`)
    await runScript({ target, staged, stageDir, ditto: portable().ditto, codesign })

    expect(readFileSync(seen, 'utf8').trim()).toBe('installed-there')
    expect(marker(target)).toBe('new')
    expect(existsSync(`${target}.new`)).toBe(false)
  })

  it('leaves the installed bundle alone when the copy does not verify', async () => {
    const { target, staged, stageDir } = layout()
    const opened = await runScript({ target, staged, stageDir, ...portable(false) })

    expect(marker(target)).toBe('old')
    expect(existsSync(`${target}.old`)).toBe(false)
    expect(existsSync(`${target}.new`)).toBe(false)
    expect(opened).toBe(target)
    expect(takeInstallOutcome(logDir)?.result).toBe('rolled-back')
  })

  it('leaves the installed bundle alone when the copy fails', async () => {
    const { target, stageDir } = layout()
    await runScript({ target, staged: join(stageDir, 'missing.app'), stageDir, ...portable() })

    expect(marker(target)).toBe('old')
    expect(existsSync(`${target}.old`)).toBe(false)
    expect(existsSync(`${target}.new`)).toBe(false)
    expect(takeInstallOutcome(logDir)?.result).toBe('rolled-back')
  })

  it('changes nothing while TTT is still running, and starts it again', async () => {
    const { target, staged, stageDir } = layout()
    // This test runner is certainly alive.
    const opened = await runScript({ target, staged, stageDir, pid: process.pid, waitTenths: 2, ...portable() })

    expect(marker(target)).toBe('old')
    expect(opened).toBe(target)
    expect(takeInstallOutcome(logDir)?.result).toBe('aborted')
  })

  it('still starts TTT when the old bundle cannot be moved aside', async () => {
    const { stageDir, staged } = layout()
    const target = join(root, 'Applications', 'Gone.app')
    const opened = await runScript({ target, staged, stageDir, ...portable() })

    expect(existsSync(target)).toBe(false)
    expect(existsSync(`${target}.new`)).toBe(false)
    expect(opened).toBe(target)
    expect(takeInstallOutcome(logDir)?.result).toBe('failed')
  })

  it('quotes paths with spaces and quotes', async () => {
    const { target, staged, stageDir } = layout("Weird 'Apps'", 'my stage')
    logDir = join(root, "log's dir")
    mkdirSync(logDir)
    const opened = await runScript({ target, staged, stageDir, ...portable() })

    expect(marker(target)).toBe('new')
    expect(opened).toBe(target)
    expect(takeInstallOutcome(logDir)?.result).toBe('installed')
  })

  it('reports an outcome only once', async () => {
    const { target, staged, stageDir } = layout()
    await runScript({ target, staged, stageDir, ...portable() })
    expect(takeInstallOutcome(logDir)).not.toBeNull()
    expect(takeInstallOutcome(logDir)).toBeNull()
  })
})

// With the real ditto and codesign, which only macOS has.
describe.skipIf(!onMac)('swapScript with macOS tools', () => {
  it('copies with ditto through paths with spaces and quotes', async () => {
    const { target, staged, stageDir } = layout("Weird 'Apps'", 'my stage')
    await runScript({ target, staged, stageDir, codesign: portable().codesign })
    expect(marker(target)).toBe('new')
  })

  it('refuses an unsigned copy and puts the old bundle back', async () => {
    const { target, staged, stageDir } = layout()
    await runScript({ target, staged, stageDir })
    expect(marker(target)).toBe('old')
    expect(takeInstallOutcome(logDir)?.result).toBe('rolled-back')
  })
})
