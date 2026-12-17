import { describe, expect, it } from 'vitest'
import { createCrashGuard, externalLink, isAppUrl } from './guards'

describe('window guards', () => {
  it('only hands http(s) links to the browser', () => {
    expect(externalLink('https://github.com/cayox/TTT/releases')).toBe('https://github.com/cayox/TTT/releases')
    expect(externalLink('http://example.com')).toBe('http://example.com/')
    expect(externalLink('file:///etc/passwd')).toBeNull()
    expect(externalLink('javascript:alert(1)')).toBeNull()
    expect(externalLink('smb://server/share')).toBeNull()
    expect(externalLink('not a url')).toBeNull()
  })
  it("recognizes the app's own page", () => {
    expect(isAppUrl('file:///Applications/TTT.app/Contents/Resources/app.asar/out/renderer/index.html', null)).toBe(true)
    expect(isAppUrl('https://evil.example/', null)).toBe(false)
    expect(isAppUrl('http://localhost:5173/#x', 'http://localhost:5173')).toBe(true)
    expect(isAppUrl('http://localhost:5174/', 'http://localhost:5173')).toBe(false)
    expect(isAppUrl('file:///x/index.html', 'http://localhost:5173')).toBe(false)
  })
  it('allows a few reloads after crashes, then stops until things calm down', () => {
    const ok = createCrashGuard(3, 1000)
    expect([ok(0), ok(100), ok(200)]).toEqual([true, true, true])
    expect(ok(300)).toBe(false)
    expect(ok(2000)).toBe(true)
  })
})
