import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import solid from 'vite-plugin-solid'
import { parse as parseYaml } from 'yaml'
import { hasCatalogOverlayDirectives, resolveMinionCatalogWithMetadata } from './load-catalog.mjs'
import { renderWikiSite, writeWikiSite } from './generate-wiki.mjs'

export function yamlJsonPlugin(): Plugin {
  return {
    name: 'yaml-json',
    load(id) {
      const [filePath, query = ''] = id.split('?', 2)
      if (!/(?:^|[\\/])data[\\/]generated[\\/]poe2-[^\\/]+-recommended-supports\.json$/i.test(filePath)) return null
      if (query && !/^(?:v|t)=[^&]+$/.test(query)) return null
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      const strippedSkills: Record<string, { name: string; tiers: Record<string, { name: string; tier: number }[]> }> = {}
      for (const [skillId, entry] of Object.entries(parsed.skills ?? {}) as [string, { name: string; tiers: Record<string, { name: string; tier: number }[]> }][]) {
        const tiers: Record<string, { name: string; tier: number }[]> = {}
        for (const [tierKey, list] of Object.entries(entry.tiers ?? {})) {
          tiers[tierKey] = list.map(item => ({ name: item.name, tier: item.tier }))
        }
        strippedSkills[skillId] = { name: entry.name, tiers }
      }
      if (typeof this?.addWatchFile === 'function') this.addWatchFile(filePath)
      return JSON.stringify({ patch: parsed.patch, skills: strippedSkills })
    },
    transform(code, id) {
      const [filePath, query = ''] = id.split('?', 2)
      if (!/\.ya?ml$/i.test(filePath)) return null
      if (query && !/^(?:v|t)=[^&]+$/.test(query)) return null
      const parsed = parseYaml(code)
      const isCatalogOverlay = /(?:^|[\\/])data[\\/]minions\.ya?ml$/i.test(filePath) || hasCatalogOverlayDirectives(parsed)
      if (isCatalogOverlay) {
        const { resolved, generatedDataPath, referencesPath } = resolveMinionCatalogWithMetadata(parsed, {
          minionsPath: filePath,
        })
        if (typeof this?.addWatchFile === 'function') {
          if (generatedDataPath) this.addWatchFile(generatedDataPath)
          if (referencesPath) this.addWatchFile(referencesPath)
        }
        return {
          code: `export default ${JSON.stringify(resolved)}\n`,
          map: null,
        }
      }
      return {
        code: `export default ${JSON.stringify(parsed)}\n`,
        map: null,
      }
    },
  }
}

export function resolvePublicSiteUrl(env: Record<string, string | undefined>): string | null {
  const raw = (env.VITE_SITE_URL || env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL || '').trim()
  if (!raw) return null
  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  const parsed = new URL(candidate)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported public site URL protocol: ${parsed.protocol}`)
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '')
}

export function rewriteShareMetaHtml(html: string, siteUrl: string | null): string {
  if (!siteUrl) return html
  const safe = siteUrl.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const withAbsoluteImages = html
    .replace(/(<meta\s+property="og:image"\s+content=")\/og-image\.png("\s*\/>)/g, `$1${safe}/og-image.png$2`)
    .replace(/(<meta\s+name="twitter:image"\s+content=")\/og-image\.png("\s*\/>)/g, `$1${safe}/og-image.png$2`)
  if (/<meta\s+property="og:url"\b/i.test(withAbsoluteImages)) return withAbsoluteImages
  return withAbsoluteImages.replace(
    /(<meta\s+property="og:type"\s+content="website"\s*\/>)/,
    `$1\n    <meta property="og:url" content="${safe}/" />`,
  )
}

export function resolveAppCommit(
  env: Record<string, string | undefined> = process.env,
  cwd: string = import.meta.dirname,
): string {
  const vercelSha = env.VERCEL_GIT_COMMIT_SHA?.trim()
  if (vercelSha) return vercelSha.slice(0, 7)
  const viteCommit = env.VITE_APP_COMMIT?.trim()
  if (viteCommit) return viteCommit.slice(0, 12)
  const repoRoot = resolve(cwd, '..')
  if (!existsSync(resolve(cwd, '.git')) && !existsSync(resolve(repoRoot, '.git'))) {
    return 'dev'
  }
  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd,
      env: { ...process.env, GIT_CEILING_DIRECTORIES: resolve(repoRoot, '..') },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (sha) return sha
  } catch {
    // Clean archive builds without git fall back safely.
  }
  return 'dev'
}

export function staticWikiPlugin(
  renderer: typeof renderWikiSite = renderWikiSite,
): Plugin {
  let outDir = resolve(import.meta.dirname, 'dist')
  let cached: { siteUrl: string | null; files: Map<string, string> } | null = null
  const invalidate = () => {
    cached = null
  }
  const getFiles = (siteUrl: string | null) => {
    if (!cached || cached.siteUrl !== siteUrl) {
      cached = { siteUrl, files: renderer({ siteUrl }).files }
    }
    return cached.files
  }

  return {
    name: 'static-wiki',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    configureServer(server) {
      const repoRoot = resolve(import.meta.dirname, '..')
      server.watcher.add([
        resolve(repoRoot, 'data'),
        resolve(repoRoot, 'data', 'upstream.lock.json'),
        resolve(repoRoot, 'REFERENCES.md'),
        resolve(repoRoot, '.github', 'ISSUE_TEMPLATE'),
        resolve(import.meta.dirname, 'generate-wiki.mjs'),
      ])
      server.watcher.on('change', invalidate)
      server.watcher.on('add', invalidate)
      server.watcher.on('unlink', invalidate)

      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url ?? '/'
        const pathname = new URL(rawUrl, 'http://127.0.0.1').pathname
        if (pathname !== '/sitemap.xml' && pathname !== '/wiki' && !pathname.startsWith('/wiki/')) {
          return next()
        }
        const siteUrl = resolvePublicSiteUrl(process.env)
        const files = getFiles(siteUrl)
        const key = pathname === '/sitemap.xml'
          ? 'sitemap.xml'
          : pathname.endsWith('.css') || pathname.endsWith('/index.html')
            ? pathname.slice(1)
            : `${pathname.replace(/^\/+|\/+$/g, '')}/index.html`
        const content = files.get(key)
        if (content === undefined) return next()
        if (pathname !== '/sitemap.xml' && !pathname.endsWith('.css') && !pathname.endsWith('.html') && !pathname.endsWith('/')) {
          res.statusCode = 301
          res.setHeader('Location', `${pathname}/`)
          res.end()
          return
        }
        const contentType = key.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : key.endsWith('.xml')
            ? 'application/xml; charset=utf-8'
            : 'text/html; charset=utf-8'
        res.statusCode = 200
        res.setHeader('Content-Type', contentType)
        res.end(content)
      })
    },
    handleHotUpdate() {
      invalidate()
    },
    closeBundle() {
      writeWikiSite(outDir, { siteUrl: resolvePublicSiteUrl(process.env) })
    },
  }
}

export default defineConfig({
  define: {
    __APP_COMMIT__: JSON.stringify(resolveAppCommit()),
  },
  plugins: [
    solid(),
    yamlJsonPlugin(),
    staticWikiPlugin(),
    {
      name: 'public-share-meta',
      transformIndexHtml: html => rewriteShareMetaHtml(html, resolvePublicSiteUrl(process.env)),
    },
  ],
  server: { fs: { allow: [resolve(import.meta.dirname, '..')] } },
})
