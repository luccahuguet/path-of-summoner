export const WRONG_NUMBER_ISSUE_TEMPLATE = 'wrong-number.yml'

const GITHUB_ISSUES_NEW_PATH = /^\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\/([A-Za-z0-9._-]+)\/issues\/new\/?$/

export function resolveIssuesUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.hostname !== 'github.com') return null
  if (parsed.port || parsed.username || parsed.password || parsed.search || parsed.hash) return null
  const match = parsed.pathname.match(GITHUB_ISSUES_NEW_PATH)
  if (!match) return null
  const [, owner, repo] = match
  if (repo === '.' || repo === '..') return null
  return `https://github.com/${owner}/${repo}/issues/new`
}

export function readConfiguredIssuesUrl(): string | null {
  try {
    return resolveIssuesUrl(import.meta.env.VITE_ISSUES_URL)
  } catch {
    return null
  }
}

export function formatBrowserContext(
  nav?: { userAgent?: string } | null,
  viewport?: { width?: number; height?: number } | null,
): string {
  const ua = typeof nav?.userAgent === 'string' ? nav.userAgent.trim() : ''
  const width = viewport?.width
  const height = viewport?.height
  const hasViewport = typeof width === 'number' && typeof height === 'number'
    && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
  const size = hasViewport ? `${Math.round(width)}x${Math.round(height)}` : ''
  if (ua && size) return `${ua} (${size})`
  if (ua) return ua
  if (size) return size
  return 'unknown'
}

// Conservative budget for the whole prefilled URL. Long issue URLs can be refused before the form opens
// (REFERENCES.md, Calculation trace). The share link always reproduces the full trace.
export const maxIssueUrlLength = 8000
export const traceTrimmedNote = 'Trace trimmed to fit the issue link. The share link reproduces the full trace.'

export function buildWrongNumberIssueUrl(
  issuesUrl: string | null | undefined,
  details: { shareLink: string; gamePatch: string; browser: string; lineup?: string; trace?: readonly string[] },
): string | null {
  const base = resolveIssuesUrl(issuesUrl)
  if (!base) return null
  const build = (trace: readonly string[]) => {
    const url = new URL(base)
    url.searchParams.set('template', WRONG_NUMBER_ISSUE_TEMPLATE)
    url.searchParams.set('share-link', details.shareLink)
    url.searchParams.set('game-patch', details.gamePatch)
    url.searchParams.set('browser', details.browser)
    if (details.lineup !== undefined) url.searchParams.set('lineup', details.lineup)
    if (trace.length) url.searchParams.set('calculation-trace', trace.join('\n'))
    return url.toString()
  }
  const lines = [...details.trace ?? []]
  let url = build(lines)
  // Drop trailing lines until the URL fits. Key lines come first in the trace.
  while (url.length > maxIssueUrlLength && lines.length) {
    lines.pop()
    url = build(lines.length ? [...lines, traceTrimmedNote] : [])
  }
  return url
}
