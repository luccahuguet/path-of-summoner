import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chrome, distDir, openCdpChrome, serveDist } from './cdp-helper.mjs'
import { buildWikiModel, renderWikiSite } from './generate-wiki.mjs'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  defaultHoldThresholdSeconds,
  defaultRareKillThresholdSeconds,
  holdThresholdRange,
  rareKillThresholdRange,
} from './src/area-power.ts'
import { bossPresets, mapBossPresets, pinnacleBossPresets } from './src/boss-presets.ts'
import {
  ascendancyBaseClasses,
  ascendancyCatalog,
  mapModifierKeys,
  mapModifierPresets,
  maxEffectiveGemLevel,
  monsterBaseMaxResistancePercent,
  rankingObjectives,
} from './src/minion-budget.ts'
import { comparisonCaseLabels, rankedRowLimit } from './src/minion-comparison.ts'
import {
  defaultCompanionLimit,
  defaultSupportSockets,
  progressionStages,
  reservationPassives,
  skillGemLevels,
  supportGemLevels,
  supportSocketRange,
} from './src/minion-planning.ts'
import { monsterTableLevelRange } from './src/monster-tables.ts'
import { nearTiePillLabel } from './src/ranking-stability.ts'
import { shareVersion } from './src/share-url.ts'
import { uniqueItems, uniqueSlotGroupOrder } from './src/unique-items.ts'
import { resolvePublicSiteUrl, staticWikiPlugin } from './vite.config.ts'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' })

function decodeHtmlEntities(text) {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
}

function extractVisibleText(html) {
  const withoutBlocks = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
  return decodeHtmlEntities(withoutBlocks.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

function extractMetaContents(html) {
  const values = []
  for (const [, content] of html.matchAll(/<meta\b[^>]*\bcontent="([^"]*)"[^>]*>/gi)) {
    values.push(decodeHtmlEntities(content))
  }
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i)
  if (titleMatch) values.push(decodeHtmlEntities(titleMatch[1]))
  return values
}

function extractElementByAttr(html, tag, attr, value, label) {
  const pattern = new RegExp(`<${tag}\\b[^>]*\\b${attr}="${value}"[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const match = html.match(pattern)
  assert.ok(match, `${label}: missing <${tag} ${attr}="${value}">`)
  return extractVisibleText(match[1])
}

function extractRawElementByAttr(html, tag, attr, value, label) {
  const pattern = new RegExp(`<${tag}\\b[^>]*\\b${attr}="${value}"[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const match = html.match(pattern)
  assert.ok(match, `${label}: missing <${tag} ${attr}="${value}">`)
  return match[1]
}

function countProseSentences(sectionHtml, sectionId) {
  const proseMatch = sectionHtml.match(/<div class="wiki-guide-prose">([\s\S]*?)<\/div>/i)
  assert.ok(proseMatch, `Section #${sectionId}: missing .wiki-guide-prose container`)
  const text = extractVisibleText(proseMatch[1])
  return [...sentenceSegmenter.segment(text)].filter(seg => seg.segment.trim().length > 0).length
}

function assertExistsInDist(distRoot, assetPath, sourceLabel) {
  const clean = assetPath.split('#')[0].split('?')[0]
  if (!clean || clean === '/') {
    assert.ok(existsSync(join(distRoot, 'index.html')), `${sourceLabel}: root index.html missing`)
    return
  }
  const target = normalize(join(distRoot, clean.replace(/^\/+/, '')))
  assert.ok(target.startsWith(distRoot), `${sourceLabel}: path escapes dist (${assetPath})`)
  if (existsSync(target) && statSync(target).isFile()) return
  const dirIndex = join(target, 'index.html')
  assert.ok(existsSync(dirIndex) && statSync(dirIndex).isFile(), `${sourceLabel}: broken internal link or asset "${assetPath}"`)
}

function assertAllLinksValid(html, label, distRoot = null) {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]))

  for (const [, rawHref] of html.matchAll(/\bhref="([^"]*)"/g)) {
    const href = decodeHtmlEntities(rawHref)
    assert.ok(
      href.startsWith('/') || href.startsWith('#') || href.startsWith('https://'),
      `${label}: invalid href "${href}"`,
    )
    if (href.startsWith('/')) {
      if (distRoot) assertExistsInDist(distRoot, href, label)
    } else if (href.startsWith('#')) {
      const targetId = href.slice(1)
      assert.ok(targetId.length > 0 && ids.has(targetId), `${label}: broken same-page anchor "${href}"`)
    } else {
      assert.ok(!href.includes('undefined'), `${label}: unresolved URL "${href}"`)
      const parsed = new URL(href)
      assert.equal(parsed.protocol, 'https:', `${label}: external link must be https (${href})`)
    }
  }

  for (const [, rawSrc] of html.matchAll(/\bsrc="([^"]*)"/g)) {
    const src = decodeHtmlEntities(rawSrc)
    assert.ok(src.startsWith('/'), `${label}: asset src must be root-relative (${src})`)
    if (distRoot) assertExistsInDist(distRoot, src, label)
  }
}

const GUIDE_SECTION_IDS = [
  'step-0-ascendancy-stage',
  'step-1-spirit-sceptre',
  'step-2-minions-levels-pins',
  'supports-sockets-attributes',
  'step-3-score-power-sensitivity',
  'sandbox-current-army',
  'uniques-waystones-bosses',
  'share-pob-build-export',
]

test('built web/dist emits /wiki/guide/index.html with zero JS, all 8 sections (2-5 sentences each), valid TOC/links, and independent wiki nav + footer links', () => {
  assert.ok(existsSync(distDir), 'web/dist must exist before running wiki guide tests')
  const guidePath = join(distDir, 'wiki', 'guide', 'index.html')
  assert.ok(existsSync(guidePath), 'Expected built guide page at web/dist/wiki/guide/index.html')

  const guideHtml = readFileSync(guidePath, 'utf8')
  const hubHtml = readFileSync(join(distDir, 'wiki', 'index.html'), 'utf8')
  const minionsHtml = readFileSync(join(distDir, 'wiki', 'minions', 'index.html'), 'utf8')
  const supportsHtml = readFileSync(join(distDir, 'wiki', 'supports', 'index.html'), 'utf8')

  assert.ok(!/<script\b/i.test(guideHtml), 'wiki/guide/index.html must require zero JavaScript (<script> forbidden)')
  assert.ok(guideHtml.includes('href="/wiki/wiki.css"'), 'wiki/guide/index.html must link /wiki/wiki.css')
  assert.ok(guideHtml.includes('<h1>Player Guide</h1>'), 'wiki/guide/index.html must render <h1>Player Guide</h1>')
  assertAllLinksValid(guideHtml, 'wiki/guide/index.html', distDir)

  for (const sectionId of GUIDE_SECTION_IDS) {
    assert.ok(guideHtml.includes(`id="${sectionId}"`), `wiki/guide/index.html missing section #${sectionId}`)
    assert.ok(guideHtml.includes(`href="#${sectionId}"`), `wiki/guide/index.html TOC missing jump link to #${sectionId}`)
    const sectionBody = extractRawElementByAttr(guideHtml, 'section', 'id', sectionId, sectionId)
    const sentences = countProseSentences(sectionBody, sectionId)
    assert.ok(
      sentences >= 2 && sentences <= 5,
      `Section #${sectionId} prose must have 2-5 sentences (got ${sentences})`,
    )
  }

  // Assert BOTH header <nav class="wiki-nav"> AND <footer class="wiki-footer"> link /wiki/guide/ independently.
  for (const [label, html] of [
    ['/wiki/', hubHtml],
    ['/wiki/guide/', guideHtml],
    ['/wiki/minions/', minionsHtml],
    ['/wiki/supports/', supportsHtml],
  ]) {
    const headerNav = extractRawElementByAttr(html, 'nav', 'class', 'wiki-nav', `${label} header nav`)
    const footer = extractRawElementByAttr(html, 'footer', 'class', 'wiki-footer', `${label} footer`)
    assert.ok(headerNav.includes('href="/wiki/guide/"'), `${label} header <nav class="wiki-nav"> must link to /wiki/guide/`)
    assert.ok(footer.includes('href="/wiki/guide/"'), `${label} <footer class="wiki-footer"> must link to /wiki/guide/`)
  }

  assert.ok(hubHtml.includes('<h2><a href="/wiki/guide/">Player Guide</a></h2>'), '/wiki/ hub must include a Player Guide card')
})

test('strict dynamic data parity: /wiki/guide/ matches catalog, stages, passives, objectives, Power targets, uniques, Waystones, bosses, UI locations, and honest modeling boundaries', () => {
  const catalog = loadResolvedMinionCatalog()
  const { skills, supports } = catalog.planning_catalog
  const guideHtml = readFileSync(join(distDir, 'wiki', 'guide', 'index.html'), 'utf8')
  const visible = extractVisibleText(guideHtml)

  // Dynamic counts and catalog facts.
  assert.ok(visible.includes(`${skills.length} modeled minions`), 'Guide must derive modeled skill count')
  assert.ok(visible.includes(`${supports.length} support gems`), 'Guide must derive modeled support count')
  assert.ok(visible.includes(`${ascendancyBaseClasses.length} PoE2`), 'Guide must derive PoE2 base class count')
  assert.ok(visible.includes(`${ascendancyCatalog.length} ascendancies`), 'Guide must derive total ascendancy count')
  assert.ok(visible.includes(`${reservationPassives.length} verified`), 'Guide must derive reservation passive count')
  for (const notable of reservationPassives.filter(p => p.kind === 'notable')) {
    assert.ok(visible.includes(`${notable.name} (+${notable.percent}%)`), `Guide missing reservation notable ${notable.name}`)
  }

  // Progression stage rows derived from progressionStages.
  for (const stage of progressionStages) {
    const rowText = extractElementByAttr(guideHtml, 'tr', 'data-guide-stage', stage.id, `stage ${stage.id}`)
    assert.ok(rowText.includes(stage.label), `Stage row ${stage.id} missing label`)
    assert.ok(rowText.includes(`Lv ${stage.effective_level}`), `Stage row ${stage.id} missing gem level`)
    assert.ok(rowText.includes(`+${stage.gem_level_bonus}`), `Stage row ${stage.id} missing +Minion levels`)
    assert.ok(rowText.includes(`${stage.spirit} Spirit`), `Stage row ${stage.id} missing Spirit`)
    assert.ok(rowText.includes(`${stage.free_warriors_from_sceptre} free Warriors`), `Stage row ${stage.id} missing free Warriors`)
  }

  // Score priority rows derived from rankingObjectives.
  for (const [id, obj] of Object.entries(rankingObjectives)) {
    const rowText = extractElementByAttr(guideHtml, 'tr', 'data-guide-objective', id, `objective ${id}`)
    assert.ok(rowText.includes(obj.label), `Objective row ${id} missing label`)
    assert.ok(rowText.includes(obj.description), `Objective row ${id} missing formula description`)
  }

  // Gem levels, companion limit, sockets, tiers, Power level targets, sensitivity, uniques, Waystones, bosses, share version.
  assert.ok(visible.includes(`${skillGemLevels[0]}–${skillGemLevels[skillGemLevels.length - 1]}`), 'Guide must state engraving level range')
  assert.ok(visible.includes(`up to ${maxEffectiveGemLevel}`), 'Guide must state max effective gem level')
  assert.ok(visible.includes(`Effective gem levels ${skillGemLevels[0]}–${maxEffectiveGemLevel}`), 'Guide must derive effective-level reference label')
  assert.ok(visible.includes(`default limit of ${defaultCompanionLimit} active Companion`), 'Guide must derive shared Companion cap from defaultCompanionLimit')
  assert.ok(visible.includes(`${supportSocketRange[0]}–${supportSocketRange[1]}, default ${defaultSupportSockets}`), 'Guide must state support socket range and default')
  assert.ok(visible.includes(`Tier ${supportGemLevels[0]}–${supportGemLevels[supportGemLevels.length - 1]}`), 'Guide must state support tier range')
  assert.ok(visible.includes(`top ${rankedRowLimit} lineups`), 'Guide must derive ranked row limit')
  assert.ok(visible.includes('DPS normalized against the highest-DPS legal lineup'), 'Guide must explain separate DPS normalization')
  assert.ok(visible.includes('Durability normalized against the highest-Durability legal lineup'), 'Guide must explain separate Durability normalization')
  assert.ok(visible.includes('calibrated Freeze control score'), 'Guide must explain calibrated Freeze score')
  assert.ok(visible.includes(`area levels ${monsterTableLevelRange[0]}–${monsterTableLevelRange[1]}`), 'Guide must derive area level range')
  assert.ok(visible.includes(`default Rare kill target ${defaultRareKillThresholdSeconds} s`), 'Guide must derive default Rare kill target')
  assert.ok(visible.includes(`${rareKillThresholdRange[0]}–${rareKillThresholdRange[1]} s`), 'Guide must derive Rare kill target range')
  assert.ok(visible.includes(`default Hold target ${defaultHoldThresholdSeconds} s`), 'Guide must derive default Hold target')
  assert.ok(visible.includes(`${holdThresholdRange[0]}–${holdThresholdRange[1]} s`), 'Guide must derive Hold target range')
  assert.ok(
    visible.includes(`distinct scenarios from ${Object.keys(comparisonCaseLabels).length} available uptime and Shock presets`),
    'Guide must explain sensitivity preset deduplication and available count',
  )
  assert.ok(visible.includes(nearTiePillLabel), 'Guide must include near-tie pill label')
  assert.ok(visible.includes(`${uniqueItems.length} verified`), 'Guide must derive unique item count')
  assert.ok(visible.includes(`${uniqueSlotGroupOrder.length} equipment slot groups`), 'Guide must derive unique slot group count')
  assert.ok(visible.includes(`${mapModifierPresets.length} T4 Waystone presets`), 'Guide must derive Waystone preset count')
  assert.ok(visible.includes(`${mapModifierKeys.length} manual map modifier fields`), 'Guide must derive Waystone manual field count')
  assert.ok(visible.includes(`${monsterBaseMaxResistancePercent}% monster base max`), 'Guide must derive monster base max resistance cap')
  assert.ok(visible.includes(`${bossPresets.length} pinned endgame boss presets`), 'Guide must derive boss preset count')
  assert.ok(visible.includes(`${mapBossPresets.length} median Map Bosses`), 'Guide must derive map boss count')
  assert.ok(visible.includes(`${pinnacleBossPresets.length} Pinnacle bosses`), 'Guide must derive pinnacle boss count')
  assert.ok(visible.includes(`v=${shareVersion}`), 'Guide must derive share link version')

  // Accurate UI control locations.
  const step2Raw = extractRawElementByAttr(guideHtml, 'section', 'id', 'step-2-minions-levels-pins', 'step-2')
  assert.ok(step2Raw.includes("Step 2's <strong>Minion pool</strong>"), 'Step 2 must keep Minion pool as plain UI control text')
  assert.ok(step2Raw.includes('<a href="/wiki/minions/">Minions reference</a>'), 'Step 2 must label /wiki/minions/ explicitly as a reference')
  const endgameText = extractElementByAttr(guideHtml, 'section', 'id', 'uniques-waystones-bosses', 'endgame')
  assert.ok(endgameText.includes('Also in Step 1, open Map modifiers'), 'Map modifiers must be located in Step 1')
  assert.ok(endgameText.includes("Step 1's Endgame boss preset drawer"), 'Endgame boss preset must be located in Step 1')
  assert.ok(endgameText.includes('custom enemy Armour and Chaos resistance under Advanced assumptions'), 'Custom Armour/Chaos res must be located under Advanced assumptions')

  // Natural internal wiki links and REFERENCES.md anchors.
  assert.ok(guideHtml.includes('href="/wiki/minions/"'), 'Guide must link /wiki/minions/')
  assert.ok(guideHtml.includes('href="/wiki/supports/"'), 'Guide must link /wiki/supports/')
  assert.ok(guideHtml.includes('href="/wiki/supports/muster/"'), 'Guide must link /wiki/supports/muster/')
  assert.ok(guideHtml.includes('href="/wiki/minions/frost-mage/"'), 'Guide must link /wiki/minions/frost-mage/')
  assert.ok(guideHtml.includes('#muster"'), 'Guide must link REFERENCES.md#muster')
  assert.ok(guideHtml.includes('#absolute-power-level-per-lineup-pos-5s5p8-checked-2026-12-13"'), 'Guide must link absolute Power level REFERENCES anchor')
  assert.ok(guideHtml.includes('#content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14"'), 'Guide must link Bind Spectre Spirit costs REFERENCES anchor')

  // Honest separation of verified game data vs calculator modeling assumptions (including Bind Spectre Spirit defaults).
  const nonSpectreCount = skills.filter(s => s.species === null).length
  const spectreCount = skills.filter(s => s.species !== null).length
  const confirmedCard = extractElementByAttr(guideHtml, 'article', 'data-card', 'confirmed', 'guide confirmed')
  const assumptionsCard = extractElementByAttr(guideHtml, 'article', 'data-card', 'assumptions', 'guide assumptions')
  assert.ok(confirmedCard.includes(`skeletal minions, Infernal Hound, Ravenous Swarm, and Companions (${nonSpectreCount} non-Spectre skills)`), 'Confirmed card must list all 12 non-Spectre skill groups including Ravenous Swarm')
  assert.ok(confirmedCard.includes('actor Life/ES tables and non-Spectre skill tables'), 'Confirmed card must scope pinned skill tables to non-Spectre skills')
  assert.ok(!confirmedCard.includes('base hit scaling across all'), 'Confirmed card must not claim pinned base-hit scaling across all 20 skills')
  assert.ok(assumptionsCard.includes(`Bind Spectre Spirit defaults (${spectreCount} species`), 'Assumptions card must describe Bind Spectre Spirit defaults explicitly')
  assert.ok(assumptionsCard.includes('may reflect build-reduced Spirit'), 'Assumptions card must note creator observations may reflect build-reduced Spirit')
  assert.ok(assumptionsCard.includes('govern which Spectre armies fit your Spirit budget, while estimated 1.0 Spectre spell or attack scaling governs Spectre damage scoring'), 'Assumptions card must distinguish Spirit-budget feasibility from estimated 1.0 Spectre damage scoring')
  assert.ok(assumptionsCard.includes('Custom base Spirit on your gems'), 'Assumptions card must point to Custom base Spirit on your gems override')
  assert.ok(assumptionsCard.includes('editable starting setups only with zero hidden bonuses'), 'Assumptions card must state stage presets are editable starting assumptions')
  assert.ok(assumptionsCard.includes('rather than confirmed survivability verdicts'), 'Assumptions card must state Power targets are not survivability verdicts')
  assert.ok(visible.includes('zero invented bonuses'), 'Guide must state unmodeled ascendancies add zero invented bonuses')
  assert.ok(visible.includes('assumption sensitivity rather than survival probability'), 'Guide must state sensitivity badges are not survival probability')
})

test('sitemap.xml includes /wiki/guide/ only when siteUrl is set and staticWikiPlugin serves /wiki/guide/ cleanly', () => {
  const { files: withUrl, model } = renderWikiSite({ siteUrl: 'https://example.test/' })
  assert.ok(withUrl.has('sitemap.xml'))
  const xml = withUrl.get('sitemap.xml')
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
  assert.equal(locs.length, model.skills.length + model.supports.length + 6)
  assert.ok(locs.includes('https://example.test/wiki/guide/'), 'sitemap.xml must include /wiki/guide/')

  const { files: withoutUrl } = renderWikiSite({ siteUrl: null })
  assert.equal(withoutUrl.has('sitemap.xml'), false, 'sitemap.xml must be omitted when siteUrl is unset')

  const expectedSiteUrl = resolvePublicSiteUrl(process.env)
  const distSitemapPath = join(distDir, 'sitemap.xml')
  if (expectedSiteUrl) {
    const distXml = readFileSync(distSitemapPath, 'utf8')
    assert.ok(distXml.includes(`<loc>${expectedSiteUrl}/wiki/guide/</loc>`), 'built sitemap.xml must list /wiki/guide/')
  }

  let renderCalls = 0
  const plugin = staticWikiPlugin(options => {
    renderCalls++
    return renderWikiSite(options)
  })
  const middlewares = []
  const watcherHandlers = new Map()
  plugin.configureServer({
    watcher: {
      add() {},
      on(event, fn) { watcherHandlers.set(event, fn) },
    },
    middlewares: { use(fn) { middlewares.push(fn) } },
  })
  const handle = middlewares[0]
  const runReq = url => {
    let statusCode = null
    const headers = {}
    let body = null
    handle(
      { url },
      {
        set statusCode(code) { statusCode = code },
        get statusCode() { return statusCode },
        setHeader(k, v) { headers[k.toLowerCase()] = v },
        end(content) { body = content },
      },
      () => {},
    )
    return { statusCode, headers, body }
  }

  const guideRes = runReq('/wiki/guide/')
  assert.equal(guideRes.statusCode, 200)
  assert.equal(guideRes.headers['content-type'], 'text/html; charset=utf-8')
  assert.ok(guideRes.body.includes('<h1>Player Guide</h1>'))
  assert.equal(renderCalls, 1)

  const indexRes = runReq('/wiki/guide/index.html')
  assert.equal(indexRes.statusCode, 200)
  assert.ok(indexRes.body.includes('<h1>Player Guide</h1>'))
  assert.equal(renderCalls, 1, 'cached render must be reused')

  const redirectRes = runReq('/wiki/guide')
  assert.equal(redirectRes.statusCode, 301)
  assert.equal(redirectRes.headers.location, '/wiki/guide/')

  watcherHandlers.get('change')?.()
  const afterChange = runReq('/wiki/guide/')
  assert.equal(afterChange.statusCode, 200)
  assert.equal(renderCalls, 2, 'watcher change event must invalidate dev wiki cache')
})

test('guide HTML contains zero semicolons and zero private leaks, and README.md has one clean /wiki/guide/ link without collapsed feature list', () => {
  const { files } = renderWikiSite({ siteUrl: 'https://summoner-of-exile.vercel.app' })
  const guideHtml = files.get('wiki/guide/index.html')
  assert.ok(guideHtml, 'renderWikiSite must emit wiki/guide/index.html')

  const visible = extractVisibleText(guideHtml)
  assert.ok(!visible.includes(';'), 'wiki/guide/index.html visible prose must contain zero semicolons')
  for (const meta of extractMetaContents(guideHtml)) {
    assert.ok(!meta.includes(';'), `wiki/guide/index.html title/meta contains a semicolon: ${meta}`)
  }

  const forbidden = [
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
  ]
  const lower = guideHtml.toLowerCase()
  for (const term of forbidden) {
    assert.ok(!lower.includes(term.toLowerCase()), `wiki/guide/index.html contains forbidden leak "${term}"`)
  }
  assert.ok(!/path of summoner/i.test(guideHtml), 'wiki/guide/index.html must not contain old brand name')

  const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8')
  assert.ok(!readme.includes('<details>'), 'README.md must no longer contain collapsed <details> block')
  assert.ok(!readme.includes('Full feature list'), 'README.md must no longer contain Full feature list')
  assert.ok(!readme.includes('player guide coming'), 'README.md must remove coming-soon player guide note')
  const guideLinks = [...readme.matchAll(/https:\/\/summoner-of-exile\.vercel\.app\/wiki\/guide\//g)]
  assert.equal(guideLinks.length, 1, 'README.md should contain exactly one clean link to /wiki/guide/')
  assert.ok(
    readme.includes('[Player guide](https://summoner-of-exile.vercel.app/wiki/guide/)'),
    'README.md must link directly to https://summoner-of-exile.vercel.app/wiki/guide/',
  )
  assert.ok(!readme.includes(';'), 'README.md must contain zero semicolons')

  const model = buildWikiModel()
  assert.equal(model.guide.stages.length, progressionStages.length)
  assert.equal(model.guide.companionCap, defaultCompanionLimit)
})

test('real Chrome 4-viewport verification (390, 1279, 1280, 1607 px): /wiki/guide/ renders with zero console errors, zero overflow, visible TOC, and nav/footer links', { timeout: 60000 }, async t => {
  if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-wiki-guide-'))
  let server, cdp
  t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
  server = await serveDist()
  cdp = await openCdpChrome(directory)
  const viewports = [
    { width: 390, height: 844, mobile: true },
    { width: 1279, height: 900, mobile: false },
    { width: 1280, height: 900, mobile: false },
    { width: 1607, height: 900, mobile: false },
  ]
  for (const viewport of viewports) {
    const page = await cdp.openPage(`${server.origin}/wiki/guide/`, viewport, { readySelector: 'main.wiki-main h1', trackErrors: true })
    try {
      const report = await cdp.evaluate(page.sessionId, `(async () => {
        for (const img of document.querySelectorAll('img')) {
          if (img.loading === 'lazy') img.loading = 'eager'
        }
        await Promise.all([...document.querySelectorAll('img')].map(img => img.complete
          ? Promise.resolve()
          : new Promise(resolve => {
              const timer = setTimeout(resolve, 5000)
              const done = () => { clearTimeout(timer); resolve() }
              img.addEventListener('load', done, { once: true })
              img.addEventListener('error', done, { once: true })
            })))
        const h1 = document.querySelector('main h1')?.textContent?.trim() ?? ''
        const navGuide = document.querySelector('.wiki-nav a[href="/wiki/guide/"]')
        const footerGuide = document.querySelector('.wiki-footer a[href="/wiki/guide/"]')
        const tocLinks = [...document.querySelectorAll('.wiki-toc a')]
        const tocVisible = tocLinks.length > 0 && tocLinks.every(a => Boolean(a.checkVisibility()))
        const sections = document.querySelectorAll('main section.wiki-section').length
        const images = [...document.querySelectorAll('img')]
        const brokenImages = images.filter(img => !img.complete || img.naturalWidth === 0).map(img => img.getAttribute('src'))
        const pageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
        const scriptCount = document.querySelectorAll('script').length
        const bodyBg = getComputedStyle(document.body).backgroundColor
        return {
          h1,
          navGuideVisible: Boolean(navGuide?.checkVisibility()),
          footerGuideVisible: Boolean(footerGuide?.checkVisibility()),
          tocCount: tocLinks.length,
          tocVisible,
          sections,
          imageCount: images.length,
          brokenImages,
          pageOverflow,
          scriptCount,
          bodyBg,
        }
      })()`)
      assert.equal(report.h1, 'Player Guide', `${viewport.width}px /wiki/guide/: expected <h1> "Player Guide"`)
      assert.equal(report.navGuideVisible, true, `${viewport.width}px /wiki/guide/: wiki header nav Guide link visible`)
      assert.equal(report.footerGuideVisible, true, `${viewport.width}px /wiki/guide/: wiki footer Guide link visible`)
      assert.ok(report.imageCount >= 1, `${viewport.width}px /wiki/guide/: expected at least one <img>`)
      assert.deepEqual(report.brokenImages, [], `${viewport.width}px /wiki/guide/: all images loaded cleanly`)
      assert.equal(report.scriptCount, 0, `${viewport.width}px /wiki/guide/: zero JS on static wiki page`)
      assert.equal(report.bodyBg, 'rgb(11, 13, 14)', `${viewport.width}px /wiki/guide/: dark wiki stylesheet applied`)
      assert.equal(report.pageOverflow, 0, `${viewport.width}px /wiki/guide/: zero horizontal overflow`)
      assert.equal(report.tocCount, 8, `${viewport.width}px /wiki/guide/: 8 TOC jump links`)
      assert.equal(report.tocVisible, true, `${viewport.width}px /wiki/guide/: all 8 TOC links visible`)
      assert.equal(report.sections, 9, `${viewport.width}px /wiki/guide/: 8 guide sections + verified-vs-assumptions`)
      assert.deepEqual(page.consoleErrors, [], `${viewport.width}px /wiki/guide/: zero console errors`)
      assert.deepEqual(page.pageErrors, [], `${viewport.width}px /wiki/guide/: zero uncaught page errors`)
    } finally {
      await page.close()
    }
  }
})
