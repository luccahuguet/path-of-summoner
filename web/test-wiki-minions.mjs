import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, normalize } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildWikiModel, renderWikiSite } from './generate-wiki.mjs'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  actorLevel,
  calculateArmyCapacityByUnit,
  calculateArmyHits,
  hasNativeEsProfile,
  hasNoModeledHits,
  maxEffectiveGemLevel,
  minionActionTiming,
  nativeEsLifeFraction,
  nativeEsShieldFraction,
  ravenousSwarmArmourBreakOnHit,
} from './src/minion-budget.ts'
import { appliesReservation, isUndeadMinion, reservationPassives } from './src/minion-planning.ts'
import { getRecommendedSupportsForSkill } from './src/recommended-supports.ts'
import { resolvePublicSiteUrl, staticWikiPlugin } from './vite.config.ts'

const webDir = fileURLToPath(new URL('.', import.meta.url))
const distDir = join(webDir, 'dist')

const DAMAGE_TYPES = ['physical', 'cold', 'fire', 'lightning', 'chaos']
const intFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const decimalFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 })

function formatNum(value) {
  if (!Number.isFinite(value)) return '0'
  return Number.isInteger(value) ? intFmt.format(value) : decimalFmt.format(value)
}

function formatHitRange(range) {
  const min = Math.round(range[0] * 10) / 10
  const max = Math.round(range[1] * 10) / 10
  return `${formatNum(min)}–${formatNum(max)}`
}

function formatPassiveScopeSummary(passives) {
  const parts = []
  const smallGroups = new Map()
  for (const passive of passives) {
    if (passive.kind === 'notable') {
      parts.push(`${passive.name} +${passive.percent}%`)
    } else {
      const baseName = passive.name.replace(/\s*\(\d+\)\s*$/, '')
      const key = `${baseName}::${passive.percent}`
      const existing = smallGroups.get(key)
      if (existing) existing.count++
      else smallGroups.set(key, { baseName, percent: passive.percent, count: 1 })
    }
  }
  for (const group of smallGroups.values()) {
    if (group.count === 1) parts.push(`${group.baseName} +${group.percent}%`)
    else parts.push(`${group.count}× ${group.baseName} (+${group.percent}% each)`)
  }
  return parts.join(', ')
}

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
  return decodeHtmlEntities(withoutBlocks.replace(/<[^>]+>/g, ' '))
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
  return extractVisibleText(match[1]).replace(/\s+/g, ' ').trim()
}

function extractProvenanceBadge(html, label) {
  const match = html.match(/<span\b[^>]*\bdata-provenance-badge\b[^>]*>([\s\S]*?)<\/span>/i)
  assert.ok(match, `${label}: missing provenance badge element with data-provenance-badge`)
  return decodeHtmlEntities(match[1]).trim()
}

function extractUndeadBadge(html, label) {
  const matches = [...html.matchAll(/<span\b([^>]*\bdata-undead="(true|false)"[^>]*)>([\s\S]*?)<\/span>/gi)]
  assert.equal(matches.length, 1, `${label}: expected exactly 1 [data-undead] badge, found ${matches.length}`)
  const [, attrs, flag, rawText] = matches[0]
  const classMatch = attrs.match(/\bclass="([^"]*)"/i)
  return {
    flag,
    text: decodeHtmlEntities(rawText).trim(),
    className: classMatch ? classMatch[1] : '',
  }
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
      `${label}: invalid href "${href}" (every href must start with "/", "#", or "https://")`,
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

test('built web/dist emits /wiki/, /wiki/minions/, every modeled minion page, stylesheet, and valid links (and sitemap.xml only with absolute siteUrl)', () => {
  assert.ok(existsSync(distDir), 'web/dist must exist before running wiki tests (run npm test or npm run build)')
  const catalog = loadResolvedMinionCatalog()
  const skills = catalog.planning_catalog.skills
  assert.ok(skills.length >= 21, `Expected at least 21 modeled skills, got ${skills.length}`)

  const hubPath = join(distDir, 'wiki', 'index.html')
  const indexPath = join(distDir, 'wiki', 'minions', 'index.html')
  const cssPath = join(distDir, 'wiki', 'wiki.css')
  const sitemapPath = join(distDir, 'sitemap.xml')
  for (const filePath of [hubPath, indexPath, cssPath]) {
    assert.ok(existsSync(filePath), `Expected built wiki artifact at ${filePath}`)
  }

  const expectedSiteUrl = resolvePublicSiteUrl(process.env)
  let sitemapXml = null
  if (expectedSiteUrl) {
    assert.ok(existsSync(sitemapPath), `Expected built sitemap.xml when siteUrl=${expectedSiteUrl}`)
    sitemapXml = readFileSync(sitemapPath, 'utf8')
    const locs = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
    assert.ok(locs.length >= skills.length + 3, 'sitemap.xml must list /, /wiki/, /wiki/minions/, and all minion pages')
    for (const loc of locs) {
      assert.ok(loc.startsWith(`${expectedSiteUrl}/`), `sitemap.xml <loc> must be an absolute URL under ${expectedSiteUrl}: ${loc}`)
    }
    assert.ok(locs.includes(`${expectedSiteUrl}/`), 'sitemap.xml must list /')
    assert.ok(locs.includes(`${expectedSiteUrl}/wiki/`), 'sitemap.xml must list /wiki/')
    assert.ok(locs.includes(`${expectedSiteUrl}/wiki/minions/`), 'sitemap.xml must list /wiki/minions/')
  } else {
    assert.ok(!existsSync(sitemapPath), 'sitemap.xml must be omitted in local builds without a public siteUrl (no invalid relative <loc>)')
  }

  const hubHtml = readFileSync(hubPath, 'utf8')
  const indexHtml = readFileSync(indexPath, 'utf8')
  for (const [id, reason] of [
    ['powered-zealot', 'Powered Zealot is hidden while we fix its Spark damage model'],
    ['forgotten-stag', 'Forgotten Stag is hidden while we model its Corrupted Blood spread'],
  ]) {
    const page = readFileSync(join(distDir, 'wiki', 'minions', id, 'index.html'), 'utf8')
    const card = indexHtml.match(new RegExp(`data-minion-card="${id}"([\\s\\S]*?)</article>`))?.[1]
    assert.ok(card, `${id} is listed on the wiki index`)
    for (const html of [card, page]) {
      const visible = extractVisibleText(html)
      assert.match(visible, /Hidden in calculator/)
      assert.ok(visible.includes(`${reason}. It is temporarily excluded from rankings.`))
      assert.doesNotMatch(visible, /;/)
    }
  }

  assert.ok(hubHtml.includes('href="/wiki/minions/"'), '/wiki/index.html must link to /wiki/minions/')
  assert.ok(hubHtml.includes('href="/"'), '/wiki/index.html must link back to the calculator')

  const allHtmlFiles = [
    ['wiki/index.html', hubHtml],
    ['wiki/minions/index.html', indexHtml],
  ]

  for (const skill of skills) {
    const pageHref = `/wiki/minions/${skill.id}/`
    const pagePath = join(distDir, 'wiki', 'minions', skill.id, 'index.html')
    assert.ok(existsSync(pagePath), `Missing generated wiki page for "${skill.id}" at ${pagePath}`)
    assert.ok(indexHtml.includes(`href="${pageHref}"`), `/wiki/minions/index.html must link to ${pageHref}`)
    if (sitemapXml) {
      assert.ok(sitemapXml.includes(`<loc>${expectedSiteUrl}${pageHref}</loc>`), `sitemap.xml must include ${expectedSiteUrl}${pageHref}`)
    }
    allHtmlFiles.push([`wiki/minions/${skill.id}/index.html`, readFileSync(pagePath, 'utf8')])
  }

  for (const [label, html] of allHtmlFiles) {
    assert.ok(!/<script\b/i.test(html), `${label} must require zero JavaScript (<script> forbidden)`)
    assert.ok(html.includes('href="/wiki/wiki.css"'), `${label} must link shared /wiki/wiki.css stylesheet`)
    assert.match(html, /<h1\b[^>]*>[^<]+<\/h1>/, `${label} must have a semantic <h1> heading`)
    assertAllLinksValid(html, label, distDir)
  }

  // Verify Ravenous Swarm's skill.poison.source resolves to a real GitHub URL through planning.source.files.
  const swarmSkill = skills.find(s => s.id === 'ravenous-swarm')
  const [poisonFileKey, poisonFragment] = swarmSkill.poison.source.split('#', 2)
  const expectedPoisonUrl = `${catalog.planning_catalog.source.files[poisonFileKey]}#${poisonFragment}`
  const swarmHtml = readFileSync(join(distDir, 'wiki', 'minions', 'ravenous-swarm', 'index.html'), 'utf8')
  assert.ok(
    swarmHtml.includes(`href="${expectedPoisonUrl}"`),
    `ravenous-swarm: poison source must resolve to ${expectedPoisonUrl}`,
  )
  assert.ok(!swarmHtml.includes(`href="${swarmSkill.poison.source}"`), 'ravenous-swarm: raw file-key href must never appear')
})

test('strict data-parity check: every generated minion page matches loadResolvedMinionCatalog(), calculator hits/pools, and Confirmed vs Assumptions separation', () => {
  const catalog = loadResolvedMinionCatalog()
  const planning = catalog.planning_catalog
  const neutralAssumptions = {
    spectre_effective_level: 7,
    warrior_effective_level: 7,
    arsonist_effective_level: 7,
    warrior_attack_uptime: 1,
    ranged_firing_uptime: 1,
    lightning_firing_uptime: 1,
    shock_uptime: 0,
    ice_armour_uptime: 0,
    armour_break_uptime: 0,
    armour_break_horizon_seconds: 15,
    pack_targets: 3,
    pack_formation: 'ideal',
    pierce_followthrough: false,
    freeze_window: 5,
    enemy_armour: 0,
    enemy_cold_resistance: 0,
    enemy_fire_resistance: 0,
    enemy_lightning_resistance: 0,
    enemy_chaos_resistance: 0,
  }

  const assumedIntervalSkillIds = ['frost-wraith', 'vaal-guard', 'gargantuan-wasp', 'plague-harvester']
  const verifiedAssumedIntervalIds = []

  for (const skill of planning.skills) {
    const pagePath = join(distDir, 'wiki', 'minions', skill.id, 'index.html')
    const html = readFileSync(pagePath, 'utf8')
    const visible = extractVisibleText(html)
    const profile = skill.profiles[0]

    // 1. Name and patch provenance.
    assert.ok(html.includes(`<h1>${skill.name}</h1>`), `${skill.id}: <h1> must match skill.name`)
    assert.ok(visible.includes(`Patch ${planning.source.game_patch}`), `${skill.id}: must show active catalog patch`)

    // 2. Lv 1-40 Spirit costs parity.
    if (Array.isArray(skill.reservation.costs)) {
      assert.equal(skill.reservation.costs.length, maxEffectiveGemLevel)
      for (let lv = 1; lv <= maxEffectiveGemLevel; lv++) {
        const expectedCost = skill.reservation.costs[lv - 1]
        const cellMatch = html.match(new RegExp(`<td data-spirit-level="${lv}">(\\d+)</td>`))
        assert.ok(cellMatch, `${skill.id}: missing Spirit table cell for Lv ${lv}`)
        assert.equal(Number(cellMatch[1]), expectedCost, `${skill.id}: Lv ${lv} Spirit cost drift (rendered ${cellMatch[1]}, catalog ${expectedCost})`)
      }
    } else {
      const [minConst, maxConst] = skill.reservation.constant
      if (maxConst === 0) {
        assert.ok(visible.includes(`0 Spirit (flat across Lv 1–${maxEffectiveGemLevel})`), `${skill.id}: must state 0 Spirit flat`)
      } else {
        assert.ok(visible.includes(`${maxConst} Spirit (flat across Lv 1–${maxEffectiveGemLevel})`), `${skill.id}: must state flat ${maxConst} Spirit`)
      }
      assert.equal(minConst, maxConst)
    }

    // 3. Reservation scope parity checked against specific <dd data-reservation-scope="..."> elements.
    const ullrEligible = appliesReservation(skill, { id: 'ullr', name: 'Bones of Ullr', percent: 0, scope: 'undead' })
    const eligibleMinionPassives = reservationPassives.filter(p => p.scope === 'minion' && appliesReservation(skill, {
      id: `passive:${p.node_id}`, name: p.name, percent: p.percent, scope: p.scope,
    }))
    const eligibleCompanionPassives = reservationPassives.filter(p => p.scope === 'companion' && appliesReservation(skill, {
      id: `passive:${p.node_id}`, name: p.name, percent: p.percent, scope: p.scope,
    }))
    const ullrCell = extractElementByAttr(html, 'dd', 'data-reservation-scope', 'ullr', skill.id)
    const minionCell = extractElementByAttr(html, 'dd', 'data-reservation-scope', 'minion', skill.id)
    const companionCell = extractElementByAttr(html, 'dd', 'data-reservation-scope', 'companion', skill.id)

    assert.equal(
      ullrCell,
      ullrEligible ? 'Eligible (Undead skill reservation scope)' : 'Not eligible (non-Undead skill)',
      `${skill.id}: Bones of Ullr scope cell mismatch`,
    )
    assert.equal(
      minionCell,
      eligibleMinionPassives.length ? `Eligible (${formatPassiveScopeSummary(eligibleMinionPassives)})` : 'Not eligible',
      `${skill.id}: Minion reservation passives cell mismatch`,
    )
    assert.equal(
      companionCell,
      eligibleCompanionPassives.length ? `Eligible (${formatPassiveScopeSummary(eligibleCompanionPassives)})` : 'Not eligible',
      `${skill.id}: Companion reservation passives cell mismatch`,
    )

    // 4. Unlock engraving level parity.
    if (skill.min_cut_level !== null) {
      assert.ok(visible.includes(`Gem Lv ${skill.min_cut_level}`), `${skill.id}: must display unlock Gem Lv ${skill.min_cut_level}`)
    }

    // 5. Action timing parity.
    if (!hasNoModeledHits(profile)) {
      const timing = minionActionTiming(profile)
      if (timing.cooldown !== undefined) {
        assert.ok(visible.includes(`${timing.cadence} s cooldown cadence`), `${skill.id}: must show ${timing.cadence} s cooldown cadence`)
        assert.ok(visible.includes(`${timing.attackTime} s attack time`), `${skill.id}: must show ${timing.attackTime} s attack time`)
      } else {
        assert.ok(visible.includes(`${timing.baseInterval} s base interval`), `${skill.id}: must show ${timing.baseInterval} s base interval`)
      }
    } else {
      assert.ok(visible.includes('No damaging action interval scored'), `${skill.id}: no-hit profile must state no damaging interval`)
    }

    // 6. Full Lv 1-40 scaling table parity (actor level, base Spirit, base pool, exact Base Hit Range, pack count, Armour Break).
    const statRowPattern = /<tr data-stat-level="(\d+)">([\s\S]*?)<\/tr>/g
    const rowsByLevel = new Map()
    for (const [, lvStr, rowHtml] of html.matchAll(statRowPattern)) {
      rowsByLevel.set(Number(lvStr), rowHtml)
    }
    assert.equal(rowsByLevel.size, maxEffectiveGemLevel, `${skill.id}: must render all ${maxEffectiveGemLevel} levels in scaling table`)
    for (let lv = 1; lv <= maxEffectiveGemLevel; lv++) {
      const rowHtml = rowsByLevel.get(lv)
      const tds = [...rowHtml.matchAll(/<td>([\s\S]*?)<\/td>/g)].map(m => decodeHtmlEntities(m[1]).trim())
      const expectedActor = actorLevel(lv)
      const expectedSpirit = skill.reservation.costs ? skill.reservation.costs[lv - 1] : skill.reservation.constant[0]
      assert.equal(Number(tds[0]), expectedActor, `${skill.id} Lv ${lv}: actor level mismatch`)
      assert.equal(Number(tds[1]), expectedSpirit, `${skill.id} Lv ${lv}: scaling row Spirit mismatch`)

      const traces = []
      const unit = {
        name: skill.name,
        count: 1,
        ...(skill.pack ? { actors_per_count: skill.pack.sizes[lv - 1] } : {}),
        base_spirit: [expectedSpirit, expectedSpirit],
        role: 'Check',
        ...(skill.species !== null ? { spectre: true } : {}),
        damage_profile: profile,
        effective_level: lv,
        quality: 0,
        supports: [],
        ...(skill.poison ? { poison: { chance: skill.poison.chance, duration: skill.poison.duration_seconds, magnitude: skill.poison.magnitude } } : {}),
      }
      calculateArmyCapacityByUnit([unit], lv, neutralAssumptions, {}, 0, traces)
      const trace = traces[0]
      let expectedPoolCell
      if (trace.lifeMultiplier === 0) {
        expectedPoolCell = '0 (untargetable)'
      } else if (hasNativeEsProfile(profile)) {
        const life = Math.round(trace.basePool * nativeEsLifeFraction)
        const es = Math.round(trace.basePool * nativeEsShieldFraction)
        expectedPoolCell = `${formatNum(trace.pool)} (${formatNum(life)} Life / ${formatNum(es)} ES)`
      } else {
        expectedPoolCell = `${formatNum(trace.pool)} Life`
      }
      assert.equal(tds[2], expectedPoolCell, `${skill.id} Lv ${lv}: base pool cell mismatch`)

      if (!hasNoModeledHits(profile)) {
        const hits = calculateArmyHits([unit], lv, neutralAssumptions, {}, true, 0)
        const expectedHitCell = hits.map(hit => {
          let minTotal = 0
          let maxTotal = 0
          for (const type of DAMAGE_TYPES) {
            const range = hit.trace.base[type]
            if (!range || (range[0] === 0 && range[1] === 0)) continue
            minTotal += range[0]
            maxTotal += range[1]
          }
          const rangeText = formatHitRange([minTotal, maxTotal])
          return hits.length > 1 ? `${hit.component}: ${rangeText}` : rangeText
        }).join(' · ')
        assert.equal(tds[3], expectedHitCell, `${skill.id} Lv ${lv}: Base Hit Range mismatch against calculateArmyHits()`)
      }

      if (skill.pack) {
        const packIdx = hasNoModeledHits(profile) ? 3 : 4
        assert.equal(Number(tds[packIdx]), skill.pack.sizes[lv - 1], `${skill.id} Lv ${lv}: pack actor count mismatch`)
      }
      if (profile === 'ravenous_swarm') {
        const abIdx = 5
        assert.equal(Number(tds[abIdx]), ravenousSwarmArmourBreakOnHit[lv - 1], `${skill.id} Lv ${lv}: Armour Break on hit mismatch`)
      }
    }

    // 7. Legal support set parity (exact set match against calculator legality rules).
    const expectedLegal = planning.supports
      .filter(support => support.compatible_groups.includes(skill.id) && (support.name !== 'Muster' || isUndeadMinion(skill)))
      .map(support => support.name)
      .sort()
    const renderedLegal = [...html.matchAll(/<tr data-legal-support="([^"]+)">/g)]
      .map(m => decodeHtmlEntities(m[1]))
      .sort()
    assert.deepEqual(renderedLegal, expectedLegal, `${skill.id}: legal support list drift`)

    // Verify pos-7es4 poison supports and Rage II parity explicitly.
    if (!hasNoModeledHits(profile)) {
      for (const poisonSup of ['Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II']) {
        assert.ok(renderedLegal.includes(poisonSup), `${skill.id}: damaging minion must include ${poisonSup}`)
      }
    } else {
      assert.ok(!renderedLegal.includes('Escalating Poison'), `${skill.id}: no-hit minion must exclude Escalating Poison`)
    }
    if (skill.tags.includes('melee')) {
      assert.ok(renderedLegal.includes('Rage II'), `${skill.id}: melee minion must include Rage II`)
    }

    // 8. Official in-game recommended supports parity (including Bind Spectre inheritance).
    const expectedRecs = getRecommendedSupportsForSkill(skill, planning.supports)
    if (expectedRecs) {
      assert.ok(visible.includes(expectedRecs.heading), `${skill.id}: missing recommended supports heading "${expectedRecs.heading}"`)
      assert.ok(visible.includes(`${expectedRecs.modeledCount} Modeled`), `${skill.id}: modeled recommended count mismatch`)
      assert.ok(visible.includes(`${expectedRecs.notScoredForMinionCount} Not scored here`), `${skill.id}: not-scored-for-minion count mismatch`)
      assert.ok(visible.includes(`${expectedRecs.unmodeledCount} Not modeled`), `${skill.id}: unmodeled recommended count mismatch`)
      if (skill.species !== null) {
        assert.ok(visible.includes('Inherited from the Bind Spectre skill gem recommendations.'), `${skill.id}: Spectre must note Bind Spectre recommendation inheritance`)
      }
    }

    // 9. Exact provenance badge element check (hero data-provenance-badge).
    const badgeText = extractProvenanceBadge(html, skill.id)
    if (skill.species !== null) {
      const expectedBadge = skill.reservation.source === 'ghazzy_10_spectres'
        ? 'Spectre · 1.0 estimate · 1.0 creator Spirit'
        : 'Spectre · 1.0 estimate · Pre-1.0 Spirit'
      assert.equal(badgeText, expectedBadge, `${skill.id}: Spectre provenance badge mismatch`)
    } else {
      assert.equal(badgeText, `Pinned ${planning.source.game_patch}`, `${skill.id}: non-Spectre provenance badge mismatch`)
    }

    // 10. Strict Confirmed vs Assumptions card separation (assumed intervals and Spectre Muster NEVER in Confirmed card).
    const confirmedCard = extractElementByAttr(html, 'article', 'data-card', 'confirmed', skill.id)
    const assumptionsCard = extractElementByAttr(html, 'article', 'data-card', 'assumptions', skill.id)
    const baseIntervalKind = skill.delivery.values.base_interval_seconds.kind

    if (!hasNoModeledHits(profile)) {
      if (baseIntervalKind === 'sourced') {
        assert.ok(confirmedCard.includes('Pinned base action interval'), `${skill.id}: sourced action interval must appear in Confirmed card`)
        assert.ok(!assumptionsCard.includes('Assumed base action interval'), `${skill.id}: sourced action interval must not appear as assumed`)
      } else {
        verifiedAssumedIntervalIds.push(skill.id)
        assert.ok(!confirmedCard.includes('base action interval'), `${skill.id}: assumed action interval MUST NOT appear in Confirmed card`)
        assert.ok(assumptionsCard.includes('Assumed base action interval'), `${skill.id}: assumed action interval must appear in Assumptions card`)
      }
    }

    if (skill.species !== null) {
      assert.ok(!confirmedCard.includes('Muster'), `${skill.id}: Bind Spectre Muster credit MUST NOT appear in Confirmed card`)
      assert.ok(assumptionsCard.includes('Muster credit:'), `${skill.id}: Bind Spectre Muster credit must appear in Assumptions card`)
      if (skill.id === 'unearthed-runecaster') {
        assert.ok(assumptionsCard.includes('Undead monster tag'), 'unearthed-runecaster: must note Undead monster tag alongside Bind Spectre Undead skill type')
      }
    } else {
      assert.ok(confirmedCard.includes(`Muster rule (${planning.source.game_patch}):`), `${skill.id}: native minion Muster rule must appear in Confirmed card`)
    }

    // 11. Context tip parity.
    if (skill.context_tip) {
      assert.ok(visible.includes(skill.context_tip), `${skill.id}: missing context_tip from data/minions.yml`)
    }
  }

  assert.deepEqual(
    verifiedAssumedIntervalIds.sort(),
    [...assumedIntervalSkillIds].sort(),
    'Expected exact set of assumed-interval skills (Frost Wraith, Vaal Guard, Gargantuan Wasp, Plague Harvester) verified',
  )
})

test('minions index and every minion detail page show Undead / Not Undead badges matching isUndeadMinion() plus Muster legend', () => {
  const catalog = loadResolvedMinionCatalog()
  const skills = catalog.planning_catalog.skills
  assert.equal(skills.length, 21, `Expected 21 modeled skills, got ${skills.length}`)

  const indexHtml = readFileSync(join(distDir, 'wiki', 'minions', 'index.html'), 'utf8')

  // 1. Muster legend near top of /wiki/minions/ with valid Muster rules links and honest Bind Spectre note.
  const legendMatch = indexHtml.match(/<div\b[^>]*\bdata-muster-legend\b[^>]*>([\s\S]*?)<\/div>/i)
  assert.ok(legendMatch, '/wiki/minions/: missing Muster legend container [data-muster-legend]')
  const legendHtml = legendMatch[1]
  const legendText = extractVisibleText(legendHtml).replace(/\s+/g, ' ').trim()
  assert.ok(legendText.includes('Muster supports Undead minions only'), '/wiki/minions/: legend must state "Muster supports Undead minions only"')
  assert.ok(legendText.includes('Bind Spectre'), '/wiki/minions/: legend must explain Bind Spectre Undead inheritance')
  assert.ok(!legendText.includes(';'), '/wiki/minions/: legend must contain zero semicolons')
  assert.ok(legendHtml.includes('href="/wiki/supports/muster/"'), '/wiki/minions/: legend must link directly to /wiki/supports/muster/')
  assert.ok(legendHtml.includes('#muster"'), '/wiki/minions/: legend must link to REFERENCES.md#muster')
  assertAllLinksValid(legendHtml, '/wiki/minions/ muster legend', distDir)

  // 2. Every single one of the 21 minion cards on /wiki/minions/ carries a matching Undead / Not Undead text badge.
  const cardMatches = [...indexHtml.matchAll(/<article\b[^>]*\bdata-minion-card="([^"]+)"[^>]*>([\s\S]*?)<\/article>/gi)]
  assert.equal(cardMatches.length, skills.length, `/wiki/minions/: expected ${skills.length} minion cards, got ${cardMatches.length}`)
  const allIndexUndeadBadges = [...indexHtml.matchAll(/\bdata-undead="(true|false)"/gi)]
  assert.equal(allIndexUndeadBadges.length, skills.length, `/wiki/minions/: expected exactly ${skills.length} [data-undead] badges on index`)

  const cardsById = new Map(cardMatches.map(([, id, cardHtml]) => [id, cardHtml]))
  for (const skill of skills) {
    const cardHtml = cardsById.get(skill.id)
    assert.ok(cardHtml, `/wiki/minions/: missing card for "${skill.id}"`)
    const expectedUndead = isUndeadMinion(skill)
    const expectedText = expectedUndead ? 'Undead' : 'Not Undead'
    const expectedClass = expectedUndead ? 'wiki-badge-undead' : 'wiki-badge-not-undead'

    const indexBadge = extractUndeadBadge(cardHtml, `/wiki/minions/ card ${skill.id}`)
    assert.equal(indexBadge.flag, String(expectedUndead), `/wiki/minions/ card ${skill.id}: data-undead mismatch`)
    assert.equal(indexBadge.text, expectedText, `/wiki/minions/ card ${skill.id}: badge text mismatch`)
    assert.ok(indexBadge.className.split(/\s+/).includes(expectedClass), `/wiki/minions/ card ${skill.id}: missing ${expectedClass} class`)

    // 3. Matching badge near the title / header pills of every /wiki/minions/<id>/ detail page.
    const detailHtml = readFileSync(join(distDir, 'wiki', 'minions', skill.id, 'index.html'), 'utf8')
    const heroMatch = detailHtml.match(/<header\b[^>]*\bclass="wiki-detail-hero"[^>]*>([\s\S]*?)<\/header>/i)
    assert.ok(heroMatch, `${skill.id}: missing .wiki-detail-hero header`)
    const detailBadge = extractUndeadBadge(heroMatch[1], `${skill.id} detail hero`)
    assert.equal(detailBadge.flag, String(expectedUndead), `${skill.id} detail hero: data-undead mismatch`)
    assert.equal(detailBadge.text, expectedText, `${skill.id} detail hero: badge text mismatch`)
    assert.ok(detailBadge.className.split(/\s+/).includes(expectedClass), `${skill.id} detail hero: missing ${expectedClass} class`)
  }

  // 4. Explicit regression checks for non-Undead minions, all 8 Skeletal minions, and all 9 Bind Spectre species.
  const expectedNotUndeadIds = ['hound', 'wolf-pack', 'rhoa-companion', 'ravenous-swarm']
  for (const id of expectedNotUndeadIds) {
    const badge = extractUndeadBadge(cardsById.get(id), `/wiki/minions/ non-undead ${id}`)
    assert.equal(badge.flag, 'false', `${id} must have data-undead="false"`)
    assert.equal(badge.text, 'Not Undead', `${id} must display "Not Undead"`)
  }

  const expectedSkeletalIds = ['warrior', 'sniper', 'arsonist', 'frost-mage', 'storm-mage', 'reaver', 'brute', 'cleric']
  for (const id of expectedSkeletalIds) {
    const badge = extractUndeadBadge(cardsById.get(id), `/wiki/minions/ skeletal ${id}`)
    assert.equal(badge.flag, 'true', `${id} must have data-undead="true"`)
    assert.equal(badge.text, 'Undead', `${id} must display "Undead"`)
  }

  const spectreSkills = skills.filter(skill => skill.species !== null)
  assert.equal(spectreSkills.length, 9, `Expected 9 Bind Spectre species, got ${spectreSkills.length}`)
  for (const skill of spectreSkills) {
    const badge = extractUndeadBadge(cardsById.get(skill.id), `/wiki/minions/ spectre ${skill.id}`)
    assert.equal(badge.flag, 'true', `${skill.id} must have data-undead="true"`)
    assert.equal(badge.text, 'Undead', `${skill.id} must display "Undead"`)
  }
})

test('renderWikiSite sitemap.xml emits valid absolute URLs only when siteUrl is set and omits sitemap.xml when unset', () => {
  const { files: withUrl, model } = renderWikiSite({ siteUrl: 'https://example.test/' })
  assert.ok(withUrl.has('sitemap.xml'), 'sitemap.xml must be emitted when siteUrl is set')
  const xml = withUrl.get('sitemap.xml')
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
  assert.equal(locs.length, model.skills.length + model.supports.length + 6)
  assert.ok(locs.includes('https://example.test/'))
  assert.ok(locs.includes('https://example.test/wiki/'))
  assert.ok(locs.includes('https://example.test/wiki/guide/'))
  assert.ok(locs.includes('https://example.test/wiki/developers/'))
  assert.ok(locs.includes('https://example.test/wiki/minions/'))
  assert.ok(locs.includes('https://example.test/wiki/supports/'))
  for (const skill of model.skills) {
    assert.ok(locs.includes(`https://example.test/wiki/minions/${skill.id}/`), `sitemap.xml missing ${skill.id}`)
  }
  for (const loc of locs) {
    assert.match(loc, /^https:\/\/example\.test\//, `Every sitemap <loc> must be an absolute https URL: ${loc}`)
  }

  const { files: withoutUrl } = renderWikiSite({ siteUrl: null })
  assert.equal(withoutUrl.has('sitemap.xml'), false, 'sitemap.xml must be omitted when siteUrl is unset (no invalid relative <loc>)')

  const { files: defaultUnset } = renderWikiSite()
  assert.equal(defaultUnset.has('sitemap.xml'), false, 'sitemap.xml must be omitted when siteUrl is omitted')
})

test('staticWikiPlugin caches dev wiki renders, serves /wiki/.../index.html cleanly, and invalidates on watch/HMR', () => {
  let renderCalls = 0
  const countingRenderer = options => {
    renderCalls++
    return renderWikiSite(options)
  }

  const plugin = staticWikiPlugin(countingRenderer)
  const middlewares = []
  const watcherHandlers = new Map()
  const watchedPaths = []
  plugin.configureServer({
    watcher: {
      add(paths) { watchedPaths.push(...paths) },
      on(event, fn) { watcherHandlers.set(event, fn) },
    },
    middlewares: {
      use(fn) { middlewares.push(fn) },
    },
  })

  assert.equal(middlewares.length, 1)
  assert.ok(watchedPaths.some(p => p.endsWith('REFERENCES.md')), 'dev watcher must watch REFERENCES.md')
  const handle = middlewares[0]

  const runReq = url => {
    let statusCode = null
    const headers = {}
    let body = null
    let nextCalled = false
    handle(
      { url },
      {
        set statusCode(code) { statusCode = code },
        get statusCode() { return statusCode },
        setHeader(key, val) { headers[key.toLowerCase()] = val },
        end(content) { body = content },
      },
      () => { nextCalled = true },
    )
    return { statusCode, headers, body, nextCalled }
  }

  const hub = runReq('/wiki/')
  assert.equal(hub.statusCode, 200)
  assert.equal(hub.headers['content-type'], 'text/html; charset=utf-8')
  assert.equal(renderCalls, 1)

  const css = runReq('/wiki/wiki.css')
  assert.equal(css.statusCode, 200)
  assert.equal(css.headers['content-type'], 'text/css; charset=utf-8')
  assert.equal(renderCalls, 1, 'wiki.css request must reuse cached wiki output')

  const explicitIndex = runReq('/wiki/minions/frost-mage/index.html')
  assert.equal(explicitIndex.statusCode, 200)
  assert.equal(explicitIndex.headers['content-type'], 'text/html; charset=utf-8')
  assert.ok(explicitIndex.body.includes('<h1>Skeletal Frost Mage</h1>'))
  assert.equal(renderCalls, 1, 'explicit /index.html request must reuse cached wiki output')

  const redirect = runReq('/wiki/minions/frost-mage')
  assert.equal(redirect.statusCode, 301)
  assert.equal(redirect.headers.location, '/wiki/minions/frost-mage/')
  assert.equal(renderCalls, 1)

  // Invalidate via HMR hook and verify next request re-renders once.
  plugin.handleHotUpdate({})
  const afterHmr = runReq('/wiki/index.html')
  assert.equal(afterHmr.statusCode, 200)
  assert.equal(renderCalls, 2, 'handleHotUpdate must invalidate dev wiki cache')

  // Invalidate via file watcher change event and verify re-render.
  watcherHandlers.get('change')?.()
  runReq('/wiki/')
  assert.equal(renderCalls, 3, 'watcher change event must invalidate dev wiki cache')
})

test('generated wiki HTML prose, titles, and meta tags contain zero semicolons, valid links, and zero private leaks', () => {
  const { files } = renderWikiSite({ siteUrl: 'https://summoner-of-exile.vercel.app' })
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
    'GrantedEffectsPerLevel',
    'MonsterVarieties',
    'poe2-1.0.0.1.json',
    '"table":',
    '"$ref"',
    '"$ref_levels"',
  ]

  const sitemapWithUrl = files.get('sitemap.xml')
  assert.ok(sitemapWithUrl.includes('<loc>https://summoner-of-exile.vercel.app/</loc>'))
  assert.ok(sitemapWithUrl.includes('<loc>https://summoner-of-exile.vercel.app/wiki/</loc>'))
  assert.ok(sitemapWithUrl.includes('<loc>https://summoner-of-exile.vercel.app/wiki/minions/frost-mage/</loc>'))

  // The For tool developers page names the pinned extractor and table format on purpose.
  const developersPageAllowedTerms = new Set(['pathofexile-dat', '.datc64'])
  for (const [relPath, content] of files) {
    const lower = content.toLowerCase()
    for (const term of forbidden) {
      if (relPath === 'wiki/developers/index.html' && developersPageAllowedTerms.has(term)) continue
      assert.ok(!lower.includes(term.toLowerCase()), `${relPath} contains forbidden leak "${term}"`)
    }
    assert.ok(!/\bSkillGems\b/.test(content), `${relPath} contains forbidden leak "SkillGems"`)
    assert.ok(!/path of summoner/i.test(content.replace(/formerly path of summoner/gi, '')), `${relPath} must not contain old brand`)

    if (relPath.endsWith('.html')) {
      assertAllLinksValid(content, relPath)
      const visible = extractVisibleText(content)
      assert.ok(!visible.includes(';'), `${relPath} visible prose contains a semicolon`)
      for (const meta of extractMetaContents(content)) {
        assert.ok(!meta.includes(';'), `${relPath} title/meta contains a semicolon: ${meta}`)
      }
      assert.ok(content.includes('property="og:url" content="https://summoner-of-exile.vercel.app/'), `${relPath} must resolve absolute og:url when siteUrl is set`)
      assert.ok(content.includes('property="og:image" content="https://summoner-of-exile.vercel.app/og-image.png"'), `${relPath} must resolve absolute og:image when siteUrl is set`)
    }
  }

  // Also check model sanity.
  const model = buildWikiModel()
  const totalCategorized = model.categories.reduce((sum, cat) => sum + cat.minions.length, 0)
  assert.equal(totalCategorized, model.skills.length, 'Every modeled skill must appear in exactly one index category')
})
