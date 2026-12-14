export const REPO_URL = 'https://github.com/luccahuguet/summoner-of-exile'
export const DEFAULT_ISSUES_URL = `${REPO_URL}/issues/new`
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

export function readConfiguredIssuesUrl(raw?: string | null): string | null {
  let envValue: string | null | undefined = raw
  if (arguments.length === 0) {
    try {
      envValue = import.meta.env.VITE_ISSUES_URL
    } catch {
      envValue = undefined
    }
  }
  if (typeof envValue === 'string' && envValue.trim().length > 0) {
    return resolveIssuesUrl(envValue)
  }
  return resolveIssuesUrl(DEFAULT_ISSUES_URL)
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
export const traceTrimmedWithoutShareNote = 'Trace trimmed to fit the issue link. Paste your copied share link to reproduce the full trace.'
export const shareLinkTrimmedNote = 'Share link exceeded the URL limit. Use Copy share link in the calculator and paste it here.'

export function buildWrongNumberIssueUrl(
  issuesUrl: string | null | undefined,
  details: { shareLink: string; gamePatch: string; browser: string; lineup?: string; trace?: readonly string[] },
): string | null {
  const base = resolveIssuesUrl(issuesUrl)
  if (!base) return null
  const build = (
    trace: readonly string[],
    shareLink = details.shareLink,
    gamePatch = details.gamePatch,
    browser = details.browser,
    lineup = details.lineup,
  ) => {
    const url = new URL(base)
    url.searchParams.set('template', WRONG_NUMBER_ISSUE_TEMPLATE)
    url.searchParams.set('share-link', shareLink)
    url.searchParams.set('game-patch', gamePatch)
    url.searchParams.set('browser', browser)
    if (lineup !== undefined) url.searchParams.set('lineup', lineup)
    if (trace.length) url.searchParams.set('calculation-trace', trace.join('\n'))
    return url.toString()
  }
  const fitWithTrace = (
    shareLink: string,
    gamePatch: string,
    browser: string,
    lineup: string | undefined,
    trimmedNote: string,
  ) => {
    const lines = [...details.trace ?? []]
    let url = build(lines, shareLink, gamePatch, browser, lineup)
    // Drop trailing lines until the URL fits. Key lines come first in the trace.
    while (url.length > maxIssueUrlLength && lines.length) {
      lines.pop()
      url = build(lines.length ? [...lines, trimmedNote] : [], shareLink, gamePatch, browser, lineup)
    }
    return url
  }
  let url = fitWithTrace(details.shareLink, details.gamePatch, details.browser, details.lineup, traceTrimmedNote)
  if (url.length <= maxIssueUrlLength) return url
  // Required fields alone exceeded maxIssueUrlLength (for example a very long custom reservation name in the share link).
  // Keep Copy share link as the full reproduction route and fall back to a short note so the GitHub URL stays within limits.
  const fallbackBrowser = details.browser.length > 300 ? details.browser.slice(0, 300) : details.browser
  const fallbackLineup = details.lineup !== undefined && details.lineup.length > 200 ? details.lineup.slice(0, 200) : details.lineup
  const fallbackPatch = details.gamePatch.length > 100 ? details.gamePatch.slice(0, 100) : details.gamePatch
  url = fitWithTrace(shareLinkTrimmedNote, fallbackPatch, fallbackBrowser, fallbackLineup, traceTrimmedWithoutShareNote)
  if (url.length <= maxIssueUrlLength) return url
  const minimal = new URL(base)
  minimal.searchParams.set('template', WRONG_NUMBER_ISSUE_TEMPLATE)
  const minimalUrl = minimal.toString()
  return minimalUrl.length <= maxIssueUrlLength ? minimalUrl : null
}
