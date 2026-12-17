import { parseVersion } from '../../../../shared/version'

const NAMES: Record<string, string> = { alpha: 'Alpha', beta: 'Beta', rc: 'RC' }

/**
 * What Settings says about the build: a badge and a note for a pre-release (a version such as
 * 0.5.0-beta.1), nothing extra for a final release.
 */
export function releaseNote(version: string): { badge: string | null; text: string } {
  const pre = parseVersion(version)?.pre ?? []
  if (!pre.length) return { badge: null, text: 'Your data stays on this Mac. Report anything odd on GitHub.' }
  const tag = typeof pre[0] === 'string' ? pre[0].toLowerCase() : ''
  const badge = NAMES[tag] ?? 'Pre-release'
  const what = tag === 'alpha' || tag === 'beta' ? `TTT is in ${tag}.` : tag === 'rc' ? 'This is a release candidate of TTT.' : 'This is a pre-release of TTT.'
  return { badge, text: `${what} Your data stays on this Mac, but expect rough edges and report anything odd on GitHub.` }
}
