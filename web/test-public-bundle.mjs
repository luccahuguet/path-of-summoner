import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { parse } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { resolvePublicSiteUrl, rewriteShareMetaHtml, yamlJsonPlugin } from './vite.config.ts'

const webDir = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const BRAND = 'Summoner of Exile'
const SUBTITLE = 'PoE2 Minion Calculator'
const FULL_TITLE = `${BRAND} · ${SUBTITLE}`

function walkFiles(dir) {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) results.push(...walkFiles(fullPath))
    else if (entry.isFile()) results.push(fullPath)
  }
  return results
}

function assertValidPng1200x630(filePath) {
  assert.ok(existsSync(filePath), `Expected PNG image at ${filePath}`)
  const bytes = readFileSync(filePath)
  assert.ok(bytes.length >= 24, `${filePath} is too small to be a valid PNG`)
  assert.deepEqual(bytes.subarray(0, 8), PNG_SIGNATURE, `${filePath} does not start with valid PNG magic bytes`)
  assert.equal(bytes.subarray(12, 16).toString('ascii'), 'IHDR', `${filePath} is missing an IHDR chunk`)
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  assert.equal(width, 1200, `${filePath} width must be 1200 (got ${width})`)
  assert.equal(height, 630, `${filePath} height must be 630 (got ${height})`)
}

function parseMetaTags(html) {
  const byProperty = new Map()
  const byName = new Map()
  const metaTagPattern = /<meta\b[^>]*>/gi
  const attrPattern = /([a-zA-Z0-9:-]+)\s*=\s*"([^"]*)"/g
  for (const [tag] of html.matchAll(metaTagPattern)) {
    const attrs = {}
    for (const [, key, value] of tag.matchAll(attrPattern)) attrs[key.toLowerCase()] = value
    if (attrs.property && attrs.content !== undefined) byProperty.set(attrs.property, attrs.content)
    if (attrs.name && attrs.content !== undefined) byName.set(attrs.name, attrs.content)
  }
  return { byProperty, byName }
}

function assertShareMetadata(html, label, expectedSiteUrl = null) {
  assert.ok(!html.includes(';'), `${label} must not contain semicolons`)
  const { byProperty, byName } = parseMetaTags(html)
  const expectedImage = expectedSiteUrl ? `${expectedSiteUrl}/og-image.png` : '/og-image.png'

  assert.equal(byProperty.get('og:type'), 'website', `${label}: og:type`)
  assert.equal(byProperty.get('og:site_name'), BRAND, `${label}: og:site_name`)
  assert.equal(byProperty.get('og:image'), expectedImage, `${label}: og:image`)
  assert.equal(byProperty.get('og:image:type'), 'image/png', `${label}: og:image:type`)
  assert.equal(byProperty.get('og:image:width'), '1200', `${label}: og:image:width`)
  assert.equal(byProperty.get('og:image:height'), '630', `${label}: og:image:height`)
  assert.equal(byName.get('twitter:card'), 'summary_large_image', `${label}: twitter:card`)
  assert.equal(byName.get('twitter:image'), expectedImage, `${label}: twitter:image`)
  if (expectedSiteUrl) {
    assert.equal(byProperty.get('og:url'), `${expectedSiteUrl}/`, `${label}: og:url`)
  }

  for (const [key, value] of [
    ['og:title', byProperty.get('og:title')],
    ['og:image:alt', byProperty.get('og:image:alt')],
    ['twitter:title', byName.get('twitter:title')],
    ['twitter:image:alt', byName.get('twitter:image:alt')],
  ]) {
    assert.equal(value, FULL_TITLE, `${label}: ${key} must equal "${FULL_TITLE}"`)
  }
  assert.ok(byName.get('description')?.includes(BRAND), `${label}: description must include "${BRAND}"`)
  assert.ok(byName.get('description')?.includes(SUBTITLE), `${label}: description must include "${SUBTITLE}"`)
  assert.doesNotMatch(html, /Path of Summoner/i, `${label} must not contain old "Path of Summoner" metadata`)

  for (const [key, value] of [
    ['og:description', byProperty.get('og:description')],
    ['twitter:description', byName.get('twitter:description')],
  ]) {
    assert.ok(typeof value === 'string' && value.trim().length > 20, `${label}: ${key} must be a non-empty description`)
  }
}

test('vercel.json configures static Vite deployment and cache/security headers', () => {
  const vercelPath = join(repoRoot, 'vercel.json')
  assert.ok(existsSync(vercelPath), 'vercel.json must exist at the repo root')
  const config = JSON.parse(readFileSync(vercelPath, 'utf8'))

  assert.equal(config.outputDirectory, 'web/dist')
  assert.equal(config.installCommand, 'cd web && npm ci')
  assert.equal(config.buildCommand, 'cd web && npm run build')
  assert.ok(config.framework === null || config.framework === 'vite', 'framework must be null or "vite"')
  assert.ok(Array.isArray(config.headers) && config.headers.length > 0, 'headers must be configured')

  const headerValue = (source, key) => {
    const rule = config.headers.find(entry => entry.source === source)
    return rule?.headers?.find(header => header.key.toLowerCase() === key.toLowerCase())?.value
  }

  assert.equal(headerValue('/assets/(.*)', 'Cache-Control'), 'public, max-age=31536000, immutable')
  const iconCache = headerValue('/icons/(.*)', 'Cache-Control')
  assert.ok(iconCache?.includes('public') && iconCache.includes('max-age='), '/icons/(.*) must set public cache header')
  assert.ok(!iconCache.includes('immutable'), 'unhashed /icons/(.*) files must not be marked immutable')
  assert.equal(headerValue('/(.*)', 'X-Content-Type-Options'), 'nosniff')
  assert.equal(headerValue('/(.*)', 'Referrer-Policy'), 'strict-origin-when-cross-origin')
})

test('web/index.html defines OpenGraph and Twitter share preview metadata and 1200x630 PNG exists', () => {
  const indexHtml = readFileSync(join(webDir, 'index.html'), 'utf8')
  assertShareMetadata(indexHtml, 'web/index.html')
  assert.ok(indexHtml.includes(`<title>${FULL_TITLE}</title>`), 'web/index.html <title> must match brand and subtitle')
  assertValidPng1200x630(join(webDir, 'public', 'og-image.png'))
})

test('Vite HTML transform resolves absolute og:image, twitter:image, and og:url from deploy env', () => {
  assert.equal(resolvePublicSiteUrl({}), null)
  assert.equal(resolvePublicSiteUrl({ VITE_SITE_URL: 'https://summoner-of-exile.vercel.app/' }), 'https://summoner-of-exile.vercel.app')
  assert.equal(
    resolvePublicSiteUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'summoner-of-exile.vercel.app', VERCEL_URL: 'preview-123.vercel.app' }),
    'https://summoner-of-exile.vercel.app',
  )
  assert.equal(
    resolvePublicSiteUrl({ VERCEL_URL: 'preview-123.vercel.app' }),
    'https://preview-123.vercel.app',
  )

  const indexHtml = readFileSync(join(webDir, 'index.html'), 'utf8')
  const siteUrl = resolvePublicSiteUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'summoner-of-exile.vercel.app' })
  const transformed = rewriteShareMetaHtml(indexHtml, siteUrl)
  assertShareMetadata(transformed, 'transformed index.html', 'https://summoner-of-exile.vercel.app')
  assert.equal(rewriteShareMetaHtml(indexHtml, null), indexHtml)
})

test('public web source files do not import personal journal YAML or reference /api/build', () => {
  const srcDir = join(webDir, 'src')
  const files = walkFiles(srcDir)
  assert.ok(files.length > 0, 'Expected source files under web/src/')

  for (const filePath of files) {
    const rel = relative(repoRoot, filePath)
    const content = readFileSync(filePath, 'utf8')
    assert.ok(!content.includes('/api/build'), `${rel} must not reference /api/build`)
    assert.ok(!content.includes('data/build.yml'), `${rel} must not reference data/build.yml`)
    assert.ok(!content.includes('data/progression.yml'), `${rel} must not reference data/progression.yml`)
    assert.ok(!content.includes('pathofexile-dat'), `${rel} must not reference pathofexile-dat`)
    assert.ok(!content.includes('extract-game-data'), `${rel} must not reference extract-game-data`)
    assert.ok(!content.includes('diff-game-data'), `${rel} must not reference diff-game-data`)

    if (/\.[cm]?[jt]sx?$/.test(filePath)) {
      const source = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true)
      const checkSpecifier = (specifier) => {
        assert.ok(
          !/data\/(?:build|progression)\.yml(?:\?|$)/.test(specifier),
          `${rel} must not import ${specifier}`,
        )
        assert.ok(
          !/(?:^|\/)pathofexile-dat(?:\/|$)|(?:extract|diff)-game-data\.mjs/.test(specifier),
          `${rel} must not import extractor dependency ${specifier}`,
        )
      }
      function visit(node) {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
          checkSpecifier(node.moduleSpecifier.text)
        } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])) {
          checkSpecifier(node.arguments[0].text)
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
  }
})

test('built web/dist ships og-image.png and contains zero personal journal or private leaks', (t) => {
  const distDir = join(webDir, 'dist')
  if (!existsSync(distDir)) {
    t.skip('web/dist not built yet')
    return
  }

  assertValidPng1200x630(join(distDir, 'og-image.png'))

  const distIndexPath = join(distDir, 'index.html')
  assert.ok(existsSync(distIndexPath), 'web/dist/index.html must exist')
  const expectedSiteUrl = resolvePublicSiteUrl(process.env)
  assertShareMetadata(readFileSync(distIndexPath, 'utf8'), 'web/dist/index.html', expectedSiteUrl)

  const extraForbidden = (process.env.PUBLIC_BUNDLE_FORBIDDEN_TERMS ?? '')
    .split(',')
    .map(term => term.trim())
    .filter(Boolean)

  const forbiddenTerms = [
    'data/build.yml',
    'data/progression.yml',
    'build-journal',
    '/api/build',
    '/home/',
    '.beads/',
    'pathofexile-dat',
    'ooz-wasm',
    'patch-poe2.poecdn.com',
    'extract-game-data',
    'diff-game-data',
    '.datc64',
    'GrantedEffectsPerLevel',
    'MonsterVarieties',
    'poe2-1.0.0.1.json',
    '"table":',
    '"$ref"',
    '"$ref_levels"',
    ...extraForbidden,
  ]
  const forbiddenExactPatterns = [
    { label: 'SkillGems', pattern: /\bSkillGems\b/ },
  ]
  // The For tool developers page documents the pinned extractor and table format
  // by name. Only these two terms are exempt there, and only in that one page.
  const developersPageRel = join('web', 'dist', 'wiki', 'developers', 'index.html')
  const developersPageAllowedTerms = new Set(['pathofexile-dat', '.datc64'])

  const allBuiltFiles = walkFiles(distDir)
  for (const filePath of allBuiltFiles) {
    const rel = relative(repoRoot, filePath)
    assert.ok(
      !/\.(?:wasm|datc64|dat|bin)$/i.test(filePath),
      `${rel} must not ship binary game-data or wasm artifacts in web/dist`,
    )
  }

  const builtFiles = allBuiltFiles.filter(filePath => /\.(?:html|js|css|json|svg)$/.test(filePath))
  assert.ok(builtFiles.some(filePath => filePath.endsWith('.html')), 'Expected at least one built HTML file')
  assert.ok(builtFiles.some(filePath => filePath.endsWith('.js')), 'Expected at least one built JS file')
  assert.ok(builtFiles.some(filePath => filePath.endsWith('.css')), 'Expected at least one built CSS file')

  for (const filePath of builtFiles) {
    const rel = relative(repoRoot, filePath)
    const content = readFileSync(filePath, 'utf8')
    const lower = content.toLowerCase()
    for (const term of forbiddenTerms) {
      if (rel === developersPageRel && developersPageAllowedTerms.has(term)) continue
      assert.ok(!lower.includes(term.toLowerCase()), `${rel} contains forbidden leak "${term}"`)
    }
    for (const { label, pattern } of forbiddenExactPatterns) {
      assert.ok(!pattern.test(content), `${rel} contains forbidden leak "${label}"`)
    }
    const withoutFormerBrandNote = content.replace(/formerly path of summoner/gi, '')
    assert.ok(
      !/path of summoner/i.test(withoutFormerBrandNote),
      `${rel} must not contain user-facing "Path of Summoner" outside the intentional "formerly Path of Summoner" note`,
    )
  }
})

test('README.md and issue templates use Summoner of Exile branding cleanly', () => {
  const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8')
  assert.ok(readme.startsWith(`# ${BRAND}\n\n${SUBTITLE}\n`), 'README.md must open with Summoner of Exile heading and subtitle')
  assert.match(readme, /formerly Path of Summoner/, 'README.md must keep the concise formerly Path of Summoner note')
  assert.doesNotMatch(
    readme.replace(/formerly Path of Summoner/gi, ''),
    /Path of Summoner/i,
    'README.md must not contain user-facing "Path of Summoner" outside the intentional "formerly Path of Summoner" note',
  )
  for (const name of ['bug.yml', 'wrong-number.yml']) {
    const raw = readFileSync(join(repoRoot, '.github', 'ISSUE_TEMPLATE', name), 'utf8')
    assert.ok(raw.includes(BRAND), `${name} must reference ${BRAND}`)
    assert.doesNotMatch(raw, /Path of Summoner/i, `${name} must not reference old Path of Summoner brand`)
  }
})

test('README.md links to moved developer docs and ranked-lineup screenshot that exist on disk', () => {
  const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8')
  const requiredTargets = [
    'docs/commands.md',
    'docs/cli.md',
    'docs/data-provenance.md',
    'docs/minion-options.md',
    'docs/ranked-lineup.png',
  ]
  assert.ok(!readme.includes('<details>'), 'README.md must not include collapsed <details> feature list')
  assert.ok(readme.includes('https://summoner-of-exile.vercel.app/wiki/guide/'), 'README.md must link directly to /wiki/guide/')
  assert.ok(readme.includes('(https://summoner-of-exile.vercel.app/wiki/developers/)'), 'README.md must link directly to /wiki/developers/')
  for (const target of requiredTargets) {
    assert.ok(readme.includes(`(${target})`), `README.md must link to ${target}`)
    const fullPath = join(repoRoot, target)
    assert.ok(existsSync(fullPath), `Expected ${target} to exist on disk`)
  }

  const screenshotBytes = readFileSync(join(repoRoot, 'docs', 'ranked-lineup.png'))
  assert.ok(screenshotBytes.length >= 24, 'docs/ranked-lineup.png is too small to be a valid PNG')
  assert.deepEqual(screenshotBytes.subarray(0, 8), PNG_SIGNATURE, 'docs/ranked-lineup.png must start with valid PNG magic bytes')
  assert.equal(screenshotBytes.subarray(12, 16).toString('ascii'), 'IHDR', 'docs/ranked-lineup.png must have a valid IHDR chunk')
  assert.ok(screenshotBytes.readUInt32BE(16) > 0 && screenshotBytes.readUInt32BE(20) > 0, 'docs/ranked-lineup.png must have positive dimensions')

  for (const docRel of ['docs/commands.md', 'docs/cli.md', 'docs/data-provenance.md']) {
    const content = readFileSync(join(repoRoot, docRel), 'utf8')
    assert.ok(!content.toLowerCase().includes('/home/'), `${docRel} must not contain local /home/ paths`)
    assert.doesNotMatch(content, /Path of Summoner/i, `${docRel} must not reference old Path of Summoner brand`)
  }
})

test('yamlJsonPlugin compiles data/minions.yml to JSON and src/data.ts + GeneratedMinions.tsx avoid top-level yaml imports', () => {
  const plugin = yamlJsonPlugin()
  const minionsPath = join(repoRoot, 'data', 'minions.yml')
  const rawYaml = readFileSync(minionsPath, 'utf8')
  const expected = loadResolvedMinionCatalog()

  const transformed = plugin.transform(rawYaml, minionsPath)
  assert.ok(transformed && typeof transformed === 'object' && typeof transformed.code === 'string', 'Expected transformed module code for .yml')
  assert.equal(transformed.map, null)
  assert.ok(transformed.code.startsWith('export default '), 'Compiled YAML module must default-export JSON')
  const compiled = JSON.parse(transformed.code.slice('export default '.length))
  assert.deepEqual(compiled, expected, 'Compiled data/minions.yml must deep-equal loadResolvedMinionCatalog() output')
  assert.equal(Object.hasOwn(compiled, 'generated_data'), false, 'Compiled data/minions.yml must strip top-level generated_data metadata')

  assert.equal(plugin.transform(rawYaml, `${minionsPath}?raw`), null, '?raw imports must bypass YAML compilation')
  assert.equal(plugin.transform(rawYaml, `${minionsPath}?url`), null, '?url imports must bypass YAML compilation')
  assert.equal(plugin.transform('export const x = 1', join(webDir, 'src', 'data.ts')), null, 'Non-YAML files must be ignored')
  assert.ok(plugin.transform(rawYaml, `${minionsPath}?t=12345`)?.code.startsWith('export default '), 'HMR timestamp query must still compile YAML')

  const inspectImports = (filePath) => {
    const content = readFileSync(filePath, 'utf8')
    const source = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true)
    const staticImports = []
    const dynamicImports = []
    function visit(node) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
        staticImports.push(node.moduleSpecifier.text)
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])) {
        dynamicImports.push(node.arguments[0].text)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    return { staticImports, dynamicImports }
  }

  const dataImports = inspectImports(join(webDir, 'src', 'data.ts'))
  assert.ok(!dataImports.staticImports.includes('yaml'), 'web/src/data.ts must not statically import yaml')
  assert.ok(!dataImports.dynamicImports.includes('yaml'), 'web/src/data.ts must not dynamically import yaml')
  assert.ok(dataImports.staticImports.includes('../../data/minions.yml'), 'web/src/data.ts must import compiled ../../data/minions.yml')
  assert.ok(!dataImports.staticImports.some(spec => spec.includes('minions.yml?raw')), 'web/src/data.ts must not import minions.yml?raw')

  const generatedImports = inspectImports(join(webDir, 'src', 'GeneratedMinions.tsx'))
  assert.ok(!generatedImports.staticImports.includes('yaml'), 'web/src/GeneratedMinions.tsx must not statically import yaml')
  assert.ok(generatedImports.dynamicImports.includes('yaml'), 'web/src/GeneratedMinions.tsx must lazy-load yaml via dynamic import()')
})

test('built web/dist keeps yaml runtime out of the initial entry chunk and unpreloaded in index.html', (t) => {
  const distDir = join(webDir, 'dist')
  const assetsDir = join(distDir, 'assets')
  if (!existsSync(distDir) || !existsSync(assetsDir)) {
    t.skip('web/dist not built yet')
    return
  }

  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8')
  const scriptSrcs = [...indexHtml.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)].map(match => match[1])
  const preloadHrefs = [...indexHtml.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"[^>]*>/gi)].map(match => match[1])
  const entryScript = scriptSrcs.find(src => /\/assets\/index-[^/]+\.js$/.test(src))
  assert.ok(entryScript, `Expected initial entry script in dist/index.html, found: ${scriptSrcs.join(', ')}`)

  const entryFile = entryScript.replace(/^\/+/, '')
  const entryContent = readFileSync(join(distDir, entryFile), 'utf8')
  assert.ok(entryContent.includes('planning_catalog'), 'Initial entry chunk must include compiled minions data')
  assert.ok(entryContent.includes('skeletal-warrior'), 'Initial entry chunk must include compiled minion catalog entries')

  const yamlRuntimeMarkers = ['yaml.document', 'yaml.map', 'yaml.scalar', 'yaml.seq', 'yaml.node.type', 'YAMLParseError', 'parseDocument']
  for (const marker of yamlRuntimeMarkers) {
    assert.ok(!entryContent.includes(marker), `Initial entry chunk ${entryFile} must not bundle yaml runtime marker "${marker}"`)
  }

  const assetJsFiles = readdirSync(assetsDir).filter(name => name.endsWith('.js'))
  const lazyYamlChunk = assetJsFiles.find(name => {
    if (name === entryFile.split('/').pop()) return false
    const content = readFileSync(join(assetsDir, name), 'utf8')
    return content.includes('yaml.document') && content.includes('yaml.node.type')
  })
  assert.ok(lazyYamlChunk, `Expected a separate lazy yaml chunk in dist/assets/, found: ${assetJsFiles.join(', ')}`)
  assert.ok(!scriptSrcs.some(src => src.includes(lazyYamlChunk)), `dist/index.html must not load lazy yaml chunk ${lazyYamlChunk} via <script>`)
  assert.ok(!preloadHrefs.some(href => href.includes(lazyYamlChunk)), `dist/index.html must not preload lazy yaml chunk ${lazyYamlChunk} via modulepreload`)
})

test('GitHub wrong-number issue template is valid YAML with matching prefill IDs and zero account or email leaks', () => {
  const templatePath = join(repoRoot, '.github', 'ISSUE_TEMPLATE', 'wrong-number.yml')
  assert.ok(existsSync(templatePath), 'Expected .github/ISSUE_TEMPLATE/wrong-number.yml to exist')
  const raw = readFileSync(templatePath, 'utf8')
  assert.ok(!raw.includes(';'), 'wrong-number.yml must not contain semicolons')
  assert.ok(!raw.includes('@'), 'wrong-number.yml must not contain email addresses or @mentions')
  assert.ok(!raw.toLowerCase().includes('mailto:'), 'wrong-number.yml must not contain mailto links')

  const lowerRaw = raw.toLowerCase()
  for (const pattern of ['github.com/', '/home/']) {
    assert.ok(!lowerRaw.includes(pattern), `wrong-number.yml must not contain the static forbidden pattern "${pattern}"`)
  }
  const envForbidden = (process.env.PUBLIC_BUNDLE_FORBIDDEN_TERMS ?? '')
    .split(',')
    .map(term => term.trim())
    .filter(Boolean)
  envForbidden.forEach((term, index) => {
    assert.ok(!lowerRaw.includes(term.toLowerCase()), `wrong-number.yml must not contain PUBLIC_BUNDLE_FORBIDDEN_TERMS entry #${index + 1}`)
  })

  const parsed = parse(raw)
  assert.equal(parsed.name, 'Number looks wrong')
  assert.equal(typeof parsed.description, 'string')
  assert.ok(parsed.description.trim().length > 0)
  assert.equal(parsed.title, '[Wrong number]: ')
  assert.deepEqual(parsed.labels, ['data'])
  assert.ok(Array.isArray(parsed.body) && parsed.body.length >= 4)

  const fieldsById = new Map(parsed.body.filter(item => item?.id).map(item => [item.id, item]))
  assert.deepEqual(
    [...fieldsById.keys()],
    ['share-link', 'game-patch', 'browser', 'lineup', 'calculation-trace', 'wrong-step', 'expected'],
    'wrong-number.yml field IDs must match the prefilled query parameter names',
  )
  assert.equal(fieldsById.get('share-link').type, 'input')
  assert.equal(fieldsById.get('game-patch').type, 'input')
  assert.equal(fieldsById.get('browser').type, 'input')
  assert.equal(fieldsById.get('lineup').type, 'input')
  assert.equal(fieldsById.get('calculation-trace').type, 'textarea')
  assert.equal(fieldsById.get('wrong-step').type, 'input')
  assert.match(fieldsById.get('wrong-step').attributes.label, /step looks wrong/)
  assert.equal(fieldsById.get('expected').type, 'textarea')
  assert.equal(fieldsById.get('expected').validations?.required, true)
})

test('GitHub bug, idea and config issue templates are valid YAML with expected fields and zero leaks', () => {
  const templatesDir = join(repoRoot, '.github', 'ISSUE_TEMPLATE')
  const envForbidden = (process.env.PUBLIC_BUNDLE_FORBIDDEN_TERMS ?? '')
    .split(',')
    .map(term => term.trim())
    .filter(Boolean)

  const checkRawHygiene = (name, raw) => {
    assert.ok(!raw.includes(';'), `${name} must not contain semicolons`)
    assert.ok(!raw.includes('@'), `${name} must not contain email addresses or @mentions`)
    assert.ok(!raw.toLowerCase().includes('mailto:'), `${name} must not contain mailto links`)
    const lowerRaw = raw.toLowerCase()
    for (const pattern of ['github.com/', '/home/']) {
      assert.ok(!lowerRaw.includes(pattern), `${name} must not contain the static forbidden pattern "${pattern}"`)
    }
    envForbidden.forEach((term, index) => {
      assert.ok(!lowerRaw.includes(term.toLowerCase()), `${name} must not contain PUBLIC_BUNDLE_FORBIDDEN_TERMS entry #${index + 1}`)
    })
  }

  const bugRaw = readFileSync(join(templatesDir, 'bug.yml'), 'utf8')
  checkRawHygiene('bug.yml', bugRaw)
  const bug = parse(bugRaw)
  assert.equal(bug.name, 'Something is broken')
  assert.equal(typeof bug.description, 'string')
  assert.ok(bug.description.trim().length > 0)
  assert.equal(bug.title, '[Bug]: ')
  assert.deepEqual(bug.labels, ['bug'])
  const bugFields = new Map(bug.body.filter(item => item?.id).map(item => [item.id, item]))
  assert.deepEqual([...bugFields.keys()], ['what-happened', 'expected', 'share-link', 'browser-device'])
  assert.equal(bugFields.get('what-happened').validations?.required, true)
  assert.equal(bugFields.get('expected').validations?.required, true)
  assert.equal(bugFields.get('share-link').type, 'input')
  assert.equal(bugFields.get('browser-device').type, 'input')

  const ideaRaw = readFileSync(join(templatesDir, 'idea.yml'), 'utf8')
  checkRawHygiene('idea.yml', ideaRaw)
  const idea = parse(ideaRaw)
  assert.equal(idea.name, 'Idea or missing minion')
  assert.equal(typeof idea.description, 'string')
  assert.ok(idea.description.trim().length > 0)
  assert.equal(idea.title, '[Idea]: ')
  assert.deepEqual(idea.labels, ['enhancement'])
  const ideaFields = new Map(idea.body.filter(item => item?.id).map(item => [item.id, item]))
  assert.deepEqual([...ideaFields.keys()], ['idea', 'sources'])
  assert.equal(ideaFields.get('idea').validations?.required, true)
  assert.equal(ideaFields.get('sources').validations?.required, false)

  const configRaw = readFileSync(join(templatesDir, 'config.yml'), 'utf8')
  checkRawHygiene('config.yml', configRaw)
  const config = parse(configRaw)
  assert.equal(config.blank_issues_enabled, true)
})
