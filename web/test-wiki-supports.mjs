import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, normalize } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildWikiModel, renderWikiSite, supportWikiSlug } from './generate-wiki.mjs'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  corrosionArmourBreakPercent,
  defaultArmourBreakHorizonSeconds,
  fullyBrokenArmourDurationSeconds,
  fullyBrokenArmourPhysicalDamageTakenIncrease,
  maxEffectiveGemLevel,
  poisonBaseDuration,
  poisonMaxStacks,
  rageBaseMaximum,
  rageDamageMorePerStack,
  rageDecayDelaySeconds,
  rageDecayPerSecond,
  rageGainIcdSeconds,
  rageSupportSpec,
  supportValues,
} from './src/minion-budget.ts'
import { attributeLabels, isUndeadMinion, supportWikiSlug as planningSupportWikiSlug } from './src/minion-planning.ts'
import {
  buildModeledSupportIndex,
  getRecommendedSupportsForSkill,
  normalizeSupportLookupName,
  recommendedSupportsData,
} from './src/recommended-supports.ts'
import { resolvePublicSiteUrl, staticWikiPlugin } from './vite.config.ts'

const webDir = fileURLToPath(new URL('.', import.meta.url))
const distDir = join(webDir, 'dist')

const intFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const decimalFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 })

function formatNum(value) {
  if (!Number.isFinite(value)) return '0'
  return Number.isInteger(value) ? intFmt.format(value) : decimalFmt.format(value)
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

function expectedSupportNumberChecks(name) {
  const v = supportValues
  switch (name) {
    case 'Heavy Swing':
      return [`×${formatNum(v.heavySwing)}`, `×${formatNum(v.heavySwingSpeed)}`]
    case 'Heft':
      return [`×${formatNum(v.heftMaximum)}`]
    case 'Brutality I':
      return [`${formatNum(v.brutalityGain * 100)}%`, `×${formatNum(v.brutalityElemental)}`]
    case 'Brutality II':
      return [`${formatNum(v.brutalityIIGain * 100)}%`, `×${formatNum(v.brutalityElemental)}`]
    case 'Cold Attunement':
    case 'Lightning Attunement':
    case 'Fire Attunement':
      return [`${formatNum(v.attunementGain * 100)}%`, `×${formatNum(v.attunementOther)}`]
    case 'Rapid Casting I':
      return [`${formatNum(v.rapidCastingI)}%`]
    case 'Rapid Casting II':
      return [`${formatNum(v.rapidCastingII)}%`]
    case 'Controlled Destruction':
      return [`×${formatNum(v.controlledDestruction)}`, '0% crit chance']
    case 'Multishot I':
      return [`+${v.multishotProjectiles}`, `×${formatNum(v.multishotI)}`, `×${formatNum(v.multishotSpeed)}`]
    case 'Multishot II':
      return [`+${v.multishotProjectiles}`, `×${formatNum(v.multishotII)}`, `×${formatNum(v.multishotSpeed)}`]
    case 'Elemental Armament I':
      return [`×${formatNum(v.elementalArmamentI)}`]
    case 'Elemental Armament II':
      return [`×${formatNum(v.elementalArmament)}`]
    case 'Elemental Penetration':
      return [`${formatNum(v.elementalPenetrationPercent)}%`, "down to PoE2's 0% floor"]
    case 'Meat Shield I':
      return [`×${formatNum(v.meatShieldIDamage)}`, `×${formatNum(v.meatShieldIDamageTaken)}`]
    case 'Meat Shield II':
      return [`×${formatNum(v.meatShieldIIDamage)}`, `×${formatNum(v.meatShieldIIDamageTaken)}`]
    case 'Feeding Frenzy I':
      return [`×${formatNum(v.feedingFrenzyIDamage)}`, `×${formatNum(v.feedingFrenzyIDamageTaken)}`]
    case 'Feeding Frenzy II':
      return [`×${formatNum(v.feedingFrenzyIIDamage)}`, `×${formatNum(v.feedingFrenzyIIDamageTaken)}`]
    case 'Pierce I':
      return [`×${formatNum(v.pierceIDamage)}`]
    case 'Pierce II':
      return ['no post-pierce damage penalty (×1)']
    case 'Magnified Area I':
      return [`×${formatNum(v.magnifiedAreaI)}`]
    case 'Magnified Area II':
      return [`×${formatNum(v.magnifiedAreaII)}`]
    case 'Muster':
      return [`${formatNum(v.musterPerType * 100)}%`]
    case 'Loyalty':
      return [`×${formatNum(v.loyaltyLife)}`]
    case 'Rage I':
    case 'Rage II': {
      const spec = rageSupportSpec([name])
      return [
        `${spec.ragePerHit} Rage`,
        `${rageBaseMaximum}`,
        `${formatNum(rageDamageMorePerStack * 100)}%`,
        `${formatNum(rageGainIcdSeconds)} s`,
        `${rageDecayDelaySeconds} s`,
        `${rageDecayPerSecond} Rage/s`,
      ]
    }
    case 'Rapid Attacks I':
      return [`${formatNum(v.rapidAttacksI)}%`]
    case 'Rapid Attacks II':
      return [`${formatNum(v.rapidAttacksII)}%`]
    case 'Corrosion':
      return [
        `${formatNum(corrosionArmourBreakPercent * 100)}%`,
        `${defaultArmourBreakHorizonSeconds} s`,
        `${fullyBrokenArmourDurationSeconds} s`,
        `+${formatNum(fullyBrokenArmourPhysicalDamageTakenIncrease * 100)}%`,
      ]
    case 'Escalating Poison':
      return [
        `+${v.escalatingPoisonExtraStacks}`,
        `${poisonMaxStacks} → ${poisonMaxStacks + v.escalatingPoisonExtraStacks}`,
        `×${formatNum(v.escalatingPoisonDuration)}`,
        `${formatNum(poisonBaseDuration * v.escalatingPoisonDuration)} s`,
      ]
    case 'Deadly Poison I':
      return [`×${formatNum(v.deadlyPoisonIHit)}`, `×${formatNum(v.deadlyPoisonIPoisonMagnitude)}`]
    case 'Deadly Poison II':
      return [`×${formatNum(v.deadlyPoisonIIHit)}`, `×${formatNum(v.deadlyPoisonIIPoisonMagnitude)}`]
    case 'Swift Affliction I':
      return [`×${formatNum(v.swiftAfflictionPoisonMagnitude)}`, `×${formatNum(v.swiftAfflictionIDuration)}`]
    case 'Swift Affliction II':
      return [`×${formatNum(v.swiftAfflictionPoisonMagnitude)}`, `×${formatNum(v.swiftAfflictionIIDuration)}`]
    case 'Armour Demolisher I':
      return [`×${formatNum(v.armourDemolisherIMore)}`, `${defaultArmourBreakHorizonSeconds} s`]
    case 'Armour Demolisher II':
      return [`×${formatNum(v.armourDemolisherIIMore)}`, `${defaultArmourBreakHorizonSeconds} s`]
    case 'Minion Mastery':
      return [`+${v.minionMasteryLevelBonus}`, `Lv ${maxEffectiveGemLevel}`]
    case 'Deep Freeze':
      return ['0 direct DPS', '0 First Freeze buildup speed', '0 Durability capacity']
    case 'Elemental Army':
    case 'Last Gasp':
    case 'Maim':
      return ['0 modeled DPS', '0 Freeze', '0 Durability capacity']
    default:
      throw new Error(`Unexpected support "${name}" in test expectations`)
  }
}

test('supportWikiSlug helper is pure, deterministic, unique across all 42 supports, and identically exported from generate-wiki and minion-planning', () => {
  assert.equal(supportWikiSlug, planningSupportWikiSlug)
  assert.equal(supportWikiSlug('Brutality I'), 'brutality-i')
  assert.equal(supportWikiSlug('Deadly Poison II'), 'deadly-poison-ii')
  assert.equal(supportWikiSlug('Minion Mastery'), 'minion-mastery')
  assert.equal(supportWikiSlug('Armour Demolisher I'), 'armour-demolisher-i')

  const catalog = loadResolvedMinionCatalog()
  const slugs = catalog.planning_catalog.supports.map(s => supportWikiSlug(s.name))
  assert.equal(slugs.length, 42, 'Expected exactly 42 modeled supports in catalog')
  assert.equal(new Set(slugs).size, slugs.length, 'Every modeled support must have a unique slug')
  for (const slug of slugs) {
    assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `Invalid URL slug "${slug}"`)
  }
})

test('built web/dist emits /wiki/supports/, all 42 support pages, updated hub, mutual minion-support cross-links, and valid links/icons', () => {
  assert.ok(existsSync(distDir), 'web/dist must exist before running wiki support tests (run npm test or npm run build)')
  const catalog = loadResolvedMinionCatalog()
  const { skills, supports } = catalog.planning_catalog
  assert.equal(supports.length, 42)

  const hubHtml = readFileSync(join(distDir, 'wiki', 'index.html'), 'utf8')
  const supportsIndexPath = join(distDir, 'wiki', 'supports', 'index.html')
  assert.ok(existsSync(supportsIndexPath), 'Missing built /wiki/supports/index.html')
  const supportsIndexHtml = readFileSync(supportsIndexPath, 'utf8')

  assert.ok(hubHtml.includes('href="/wiki/minions/"'), '/wiki/index.html must link to /wiki/minions/')
  assert.ok(hubHtml.includes('href="/wiki/supports/"'), '/wiki/index.html must link prominently to /wiki/supports/')
  assert.ok(!/coming next|queued next/i.test(extractVisibleText(hubHtml)), '/wiki/index.html must remove coming-soon wording for supports')

  const expectedSiteUrl = resolvePublicSiteUrl(process.env)
  const sitemapPath = join(distDir, 'sitemap.xml')
  const sitemapXml = expectedSiteUrl && existsSync(sitemapPath) ? readFileSync(sitemapPath, 'utf8') : null

  const allSupportHtmlFiles = [['wiki/supports/index.html', supportsIndexHtml]]

  for (const support of supports) {
    const slug = supportWikiSlug(support.name)
    const pageHref = `/wiki/supports/${slug}/`
    const pagePath = join(distDir, 'wiki', 'supports', slug, 'index.html')
    assert.ok(existsSync(pagePath), `Missing built wiki support page for "${support.name}" at ${pagePath}`)
    assert.ok(supportsIndexHtml.includes(`href="${pageHref}"`), `/wiki/supports/index.html must link to ${pageHref}`)
    if (sitemapXml) {
      assert.ok(sitemapXml.includes(`<loc>${expectedSiteUrl}${pageHref}</loc>`), `sitemap.xml must include ${expectedSiteUrl}${pageHref}`)
    }
    const pageHtml = readFileSync(pagePath, 'utf8')
    allSupportHtmlFiles.push([`wiki/supports/${slug}/index.html`, pageHtml])
  }

  for (const [label, html] of allSupportHtmlFiles) {
    assert.ok(!/<script\b/i.test(html), `${label} must require zero JavaScript (<script> forbidden)`)
    assert.ok(html.includes('href="/wiki/wiki.css"'), `${label} must link shared /wiki/wiki.css stylesheet`)
    assert.match(html, /<h1\b[^>]*>[^<]+<\/h1>/, `${label} must have a semantic <h1> heading`)
    assertAllLinksValid(html, label, distDir)
  }

  // Verify bidirectional cross-links between /wiki/minions/<id>/ and /wiki/supports/<slug>/
  for (const skill of skills) {
    const minionHtml = readFileSync(join(distDir, 'wiki', 'minions', skill.id, 'index.html'), 'utf8')
    const legalSupports = supports.filter(
      s => s.compatible_groups.includes(skill.id) && (s.name !== 'Muster' || isUndeadMinion(skill)),
    )
    for (const support of legalSupports) {
      const slug = supportWikiSlug(support.name)
      assert.ok(
        minionHtml.includes(`href="/wiki/supports/${slug}/"`),
        `/wiki/minions/${skill.id}/ must link legal support "${support.name}" to /wiki/supports/${slug}/`,
      )
      const supportHtml = readFileSync(join(distDir, 'wiki', 'supports', slug, 'index.html'), 'utf8')
      assert.ok(
        supportHtml.includes(`href="/wiki/minions/${skill.id}/"`),
        `/wiki/supports/${slug}/ must cross-link legal minion "${skill.id}" back to /wiki/minions/${skill.id}/`,
      )
    }
  }
})

test('strict data-parity check: every modeled support page matches catalog metadata, supportValues, legal minions, unscored_effects in Assumptions only, and 1.0.0.2 in-game recs', () => {
  const catalog = loadResolvedMinionCatalog()
  const { skills, supports, source } = catalog.planning_catalog
  const modeledIndex = buildModeledSupportIndex(supports)

  for (const support of supports) {
    const slug = supportWikiSlug(support.name)
    const html = readFileSync(join(distDir, 'wiki', 'supports', slug, 'index.html'), 'utf8')
    const visible = extractVisibleText(html)

    // 1. Header metadata parity: Name, Tier, Attribute cost, Family, Patch.
    assert.ok(html.includes(`<h1>${support.name}</h1>`), `${slug}: <h1> must match support.name`)
    assert.ok(html.includes(`data-support-tier="Tier ${support.tier}"`), `${slug}: Tier pill mismatch`)
    const expectedAttr = `+${support.attribute_cost} ${attributeLabels[support.attribute]}`
    assert.ok(html.includes(`data-support-attribute="${expectedAttr}"`), `${slug}: Attribute pill mismatch`)
    assert.ok(html.includes(`data-support-family="${support.family}"`), `${slug}: Family pill mismatch`)
    assert.ok(visible.includes(`Patch ${source.game_patch}`), `${slug}: missing active catalog patch`)

    // 2. Family and model exclusion sibling links.
    const familySiblings = supports.filter(other => other.family === support.family && other.name !== support.name)
    for (const sib of familySiblings) {
      assert.ok(
        html.includes(`href="/wiki/supports/${supportWikiSlug(sib.name)}/"`),
        `${slug}: must link family sibling "${sib.name}"`,
      )
    }
    if (support.model_exclusion_group) {
      const exclSiblings = supports.filter(
        other => other.model_exclusion_group === support.model_exclusion_group && other.name !== support.name,
      )
      for (const sib of exclSiblings) {
        assert.ok(
          html.includes(`href="/wiki/supports/${supportWikiSlug(sib.name)}/"`),
          `${slug}: must link model exclusion sibling "${sib.name}"`,
        )
      }
    }

    // 3. Exact calculator numbers from supportValues / minion-budget.ts scoped strictly to #effect-model.
    const effectSection = extractElementByAttr(html, 'section', 'id', 'effect-model', slug)
    for (const token of expectedSupportNumberChecks(support.name)) {
      assert.ok(effectSection.includes(token), `${slug}: #effect-model missing calculator value "${token}"`)
    }

    // 4. Exact legal minion set (compatible_groups + Muster Undead rule).
    const expectedLegalMinions = skills
      .filter(skill => support.compatible_groups.includes(skill.id) && (support.name !== 'Muster' || isUndeadMinion(skill)))
      .map(skill => skill.id)
      .sort()
    const renderedLegalMinions = [...html.matchAll(/<tr data-legal-minion="([^"]+)">/g)]
      .map(m => decodeHtmlEntities(m[1]))
      .sort()
    assert.deepEqual(renderedLegalMinions, expectedLegalMinions, `${slug}: legal minion list drift`)

    if (support.name === 'Muster') {
      for (const nonUndeadId of ['hound', 'wolf-pack', 'rhoa-companion', 'ravenous-swarm']) {
        assert.ok(!renderedLegalMinions.includes(nonUndeadId), `muster: must exclude non-Undead "${nonUndeadId}"`)
      }
    }

    // 5. Strict Confirmed vs Assumptions separation: Confirmed card holds pinned game data only (no Calculator/Unscored prose).
    const confirmedCard = extractElementByAttr(html, 'article', 'data-card', 'confirmed', slug)
    const assumptionsCard = extractElementByAttr(html, 'article', 'data-card', 'assumptions', slug)
    assert.doesNotMatch(
      confirmedCard,
      /\bcalculator\b/i,
      `${slug}: Confirmed card must contain verified pinned game data only (no "Calculator" wording)`,
    )
    assert.doesNotMatch(
      confirmedCard,
      /\bunscored\b/i,
      `${slug}: Confirmed card must contain verified pinned game data only (no "Unscored" wording)`,
    )
    if (support.unscored_effects.length > 0) {
      for (const note of support.unscored_effects) {
        assert.ok(
          assumptionsCard.includes(note),
          `${slug}: unscored_effects note "${note}" must appear inside Assumptions card`,
        )
        assert.ok(
          !confirmedCard.includes(note),
          `${slug}: unscored_effects note "${note}" MUST NOT appear inside Confirmed card`,
        )
      }
    } else {
      assert.ok(
        assumptionsCard.includes(`No extra secondary combat effects are omitted for ${support.name} beyond the global calculator exclusions.`),
        `${slug}: empty unscored_effects must state no extra secondary effects omitted`,
      )
    }

    // 6. Exact 1.0.0.2 in-game Recommended Support Gems relationships (direct skills + Bind Spectre species statuses).
    const expectedDirectRecs = []
    let expectedBindSpectreTier = null
    for (const [recSkillId, recRecord] of Object.entries(recommendedSupportsData.skills)) {
      for (const [tierStr, items] of Object.entries(recRecord.tiers)) {
        for (const item of items) {
          const matched = modeledIndex.get(normalizeSupportLookupName(item.name))
          if (matched?.name !== support.name) continue
          if (recSkillId === 'bind-spectre') {
            expectedBindSpectreTier = Number(tierStr)
          } else {
            const skill = skills.find(s => s.id === recSkillId)
            const resolved = getRecommendedSupportsForSkill(skill, supports)
            const status = resolved.tiers
              .find(t => t.tier === Number(tierStr))
              .entries.find(e => e.canonicalName === support.name).status
            expectedDirectRecs.push({ skillId: recSkillId, tier: Number(tierStr), status })
          }
        }
      }
    }
    expectedDirectRecs.sort((a, b) => a.skillId.localeCompare(b.skillId) || a.tier - b.tier)

    const renderedDirectRecs = [
      ...html.matchAll(/<tr data-rec-minion="([^"]+)" data-rec-tier="(\d+)" data-rec-status="([^"]+)">/g),
    ]
      .map(m => ({ skillId: decodeHtmlEntities(m[1]), tier: Number(m[2]), status: decodeHtmlEntities(m[3]) }))
      .sort((a, b) => a.skillId.localeCompare(b.skillId) || a.tier - b.tier)

    assert.deepEqual(renderedDirectRecs, expectedDirectRecs, `${slug}: direct in-game recommended skills drift`)

    if (expectedBindSpectreTier !== null) {
      assert.ok(
        html.includes(`data-rec-bind-spectre="true" data-rec-bind-spectre-tier="${expectedBindSpectreTier}"`),
        `${slug}: missing inherited Bind Spectre recommendation block for Tier ${expectedBindSpectreTier}`,
      )
      assert.ok(
        visible.includes('inherited by modeled Spectre species'),
        `${slug}: must clearly distinguish Bind Spectre inherited recommendations`,
      )
      const expectedSpectreRecs = skills
        .filter(skill => skill.species !== null)
        .map(spec => {
          const resolved = getRecommendedSupportsForSkill(spec, supports)
          const status = resolved.tiers
            .find(t => t.tier === expectedBindSpectreTier)
            .entries.find(e => e.canonicalName === support.name).status
          return { skillId: spec.id, status }
        })
        .sort((a, b) => a.skillId.localeCompare(b.skillId))
      const renderedSpectreRecs = [
        ...html.matchAll(/<li data-rec-spectre="([^"]+)" data-rec-status="([^"]+)">/g),
      ]
        .map(m => ({ skillId: decodeHtmlEntities(m[1]), status: decodeHtmlEntities(m[2]) }))
        .sort((a, b) => a.skillId.localeCompare(b.skillId))
      assert.deepEqual(renderedSpectreRecs, expectedSpectreRecs, `${slug}: inherited Bind Spectre species statuses drift`)
    } else {
      assert.ok(!html.includes('data-rec-bind-spectre="true"'), `${slug}: unexpected Bind Spectre recommendation block`)
      assert.ok(!html.includes('data-rec-spectre="'), `${slug}: unexpected Spectre recommendation chip`)
    }

    // 7. Primary source URL resolved via planning.source.files.
    const expectedSourceUrl = source.files[support.source]
    assert.ok(expectedSourceUrl && expectedSourceUrl.startsWith('https://'))
    assert.ok(html.includes(`href="${expectedSourceUrl}"`), `${slug}: missing resolved source URL ${expectedSourceUrl}`)
  }

  // Explicitly verify Magnified Area II shows Skeletal Brute as "Not scored here".
  const magAreaIIHtml = readFileSync(join(distDir, 'wiki', 'supports', 'magnified-area-ii', 'index.html'), 'utf8')
  assert.ok(
    magAreaIIHtml.includes('data-rec-minion="brute" data-rec-tier="3" data-rec-status="not-scored-for-minion"'),
    'magnified-area-ii: Skeletal Brute must be marked not-scored-for-minion',
  )
  assert.ok(extractVisibleText(magAreaIIHtml).includes('Not scored here'), 'magnified-area-ii: must render "Not scored here" badge')
})

test('unmodeled in-game recommended supports on /wiki/supports/ match poe2-1.0.0.2-recommended-supports.json minus catalog.supports dynamically', () => {
  const catalog = loadResolvedMinionCatalog()
  const supports = catalog.planning_catalog.supports
  const modeledIndex = buildModeledSupportIndex(supports)

  const expectedUnmodeled = new Map()
  for (const [recSkillId, record] of Object.entries(recommendedSupportsData.skills)) {
    for (const items of Object.values(record.tiers)) {
      for (const item of items) {
        const key = normalizeSupportLookupName(item.name)
        if (modeledIndex.has(key)) continue
        if (!expectedUnmodeled.has(key)) expectedUnmodeled.set(key, { name: item.name, tier: item.tier, skillIds: new Set() })
        expectedUnmodeled.get(key).skillIds.add(recSkillId)
      }
    }
  }

  const indexHtml = readFileSync(join(distDir, 'wiki', 'supports', 'index.html'), 'utf8')
  const renderedRows = [
    ...indexHtml.matchAll(/<tr data-unmodeled-support="([^"]+)" data-unmodeled-tier="(\d+)">([\s\S]*?)<\/tr>/g),
  ]

  assert.equal(renderedRows.length, expectedUnmodeled.size, 'Unmodeled recommended supports row count mismatch')
  const renderedByKey = new Map()
  for (const [, rawName, tierStr, rowBody] of renderedRows) {
    const name = decodeHtmlEntities(rawName)
    const tier = Number(tierStr)
    const key = normalizeSupportLookupName(name)
    renderedByKey.set(key, { name, tier, rowBody })
    assert.ok(rowBody.includes('Not modeled'), `Unmodeled support "${name}" must display explicit "Not modeled" status`)
  }

  for (const [key, expected] of expectedUnmodeled) {
    const rendered = renderedByKey.get(key)
    assert.ok(rendered, `Missing unmodeled in-game recommended support "${expected.name}" on /wiki/supports/`)
    assert.equal(rendered.tier, expected.tier, `Tier mismatch for unmodeled support "${expected.name}"`)
    for (const skillId of expected.skillIds) {
      const expectedHref = skillId === 'bind-spectre' ? '/wiki/minions/#group-spectre' : `/wiki/minions/${skillId}/`
      assert.ok(
        rendered.rowBody.includes(`href="${expectedHref}"`),
        `Unmodeled support "${expected.name}" must link recommending skill "${skillId}" (${expectedHref})`,
      )
    }
  }
})

test('sitemap.xml includes /wiki/supports/ and all 42 support pages only when siteUrl is set, and staticWikiPlugin serves support routes cleanly', () => {
  const { files: withUrl, model } = renderWikiSite({ siteUrl: 'https://example.test/' })
  assert.ok(withUrl.has('sitemap.xml'))
  const xml = withUrl.get('sitemap.xml')
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
  assert.equal(locs.length, model.skills.length + model.supports.length + 6)
  assert.ok(locs.includes('https://example.test/wiki/guide/'))
  assert.ok(locs.includes('https://example.test/wiki/developers/'))
  assert.ok(locs.includes('https://example.test/wiki/supports/'))
  for (const entry of model.supports) {
    assert.ok(locs.includes(`https://example.test${entry.href}`), `sitemap.xml missing ${entry.href}`)
  }

  const { files: withoutUrl } = renderWikiSite({ siteUrl: null })
  assert.equal(withoutUrl.has('sitemap.xml'), false)

  // Verify staticWikiPlugin middleware serves /wiki/supports/ and /wiki/supports/<slug>/ with 301 redirect without trailing slash.
  const plugin = staticWikiPlugin(renderWikiSite)
  const middlewares = []
  plugin.configureServer({
    watcher: { add() {}, on() {} },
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

  const indexRes = runReq('/wiki/supports/')
  assert.equal(indexRes.statusCode, 200)
  assert.ok(indexRes.body.includes('<h1>Support Gems</h1>'))

  const detailRes = runReq('/wiki/supports/minion-mastery/')
  assert.equal(detailRes.statusCode, 200)
  assert.ok(detailRes.body.includes('<h1>Minion Mastery</h1>'))

  const redirectRes = runReq('/wiki/supports/minion-mastery')
  assert.equal(redirectRes.statusCode, 301)
  assert.equal(redirectRes.headers.location, '/wiki/supports/minion-mastery/')
})

test('all generated and built support wiki pages contain zero semicolons in prose/titles/meta and zero private leaks', () => {
  const { files } = renderWikiSite({ siteUrl: 'https://summoner-of-exile.vercel.app' })
  const model = buildWikiModel()
  const totalGrouped = model.supportAttributeGroups.reduce((sum, g) => sum + g.supports.length, 0)
  assert.equal(totalGrouped, model.supports.length, 'Every modeled support must appear in exactly one attribute group')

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

  for (const [relPath, content] of files) {
    if (!relPath.startsWith('wiki/supports/')) continue
    const lower = content.toLowerCase()
    for (const term of forbidden) {
      assert.ok(!lower.includes(term.toLowerCase()), `${relPath} contains forbidden leak "${term}"`)
    }
    assert.ok(!/\bSkillGems\b/.test(content), `${relPath} contains forbidden leak "SkillGems"`)
    assertAllLinksValid(content, relPath)
    const visible = extractVisibleText(content)
    assert.ok(!visible.includes(';'), `${relPath} visible prose contains a semicolon`)
    for (const meta of extractMetaContents(content)) {
      assert.ok(!meta.includes(';'), `${relPath} title/meta contains a semicolon: ${meta}`)
    }
  }
})
