import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { chrome, distDir, openCdpChrome, serveDist } from './cdp-helper.mjs'
import { buildWikiModel, renderWikiSite } from './generate-wiki.mjs'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { normalizeMinionPlanning, createDefaultPlanningJournal, supportSocketRange } from './src/minion-planning.ts'
import { encodeXmlToPobCode, importPobCode, parseSimpleXml, pobSkillMappings } from './src/pob-code.ts'
import { recommendedSupportsData } from './src/recommended-supports.ts'
import { decodeShareUrl, shareParamDocs, shareParams, shareVersion } from './src/share-url.ts'
import { resolvePublicSiteUrl, staticWikiPlugin } from './vite.config.ts'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const lock = JSON.parse(readFileSync(join(repoRoot, 'data', 'upstream.lock.json'), 'utf8'))
const minionsRaw = parseYaml(readFileSync(join(repoRoot, 'data', 'minions.yml'), 'utf8'))
const generatedSnapshot = JSON.parse(readFileSync(join(repoRoot, 'data', minionsRaw.generated_data), 'utf8'))
const recommendedSnapshot = JSON.parse(readFileSync(join(repoRoot, 'data', 'generated', 'poe2-1.0.0.2-recommended-supports.json'), 'utf8'))
const COMMITTED_SNAPSHOT_PINS = {
  'catalog-patch': minionsRaw.planning_catalog.source.game_patch,
  'catalog-checked': minionsRaw.checked_on,
  'catalog-pob2-commit': minionsRaw.planning_catalog.source.commit,
  'generated-patch': generatedSnapshot.sources.poe2_patch,
  'generated-extractor-version': generatedSnapshot.sources.extractor_version,
  'generated-schema-commit': generatedSnapshot.sources.schema_commit,
  'generated-schema-sha256': generatedSnapshot.sources.schema_sha256,
  'generated-pob2-commit': generatedSnapshot.sources.pob2_commit,
  'recommended-patch': recommendedSnapshot.patch,
  'recommended-table': recommendedSnapshot.table,
  'recommended-extractor-version': recommendedSnapshot.sources.extractor_version,
  'recommended-schema-commit': recommendedSnapshot.sources.schema_commit,
  'recommended-schema-sha256': recommendedSnapshot.sources.schema_sha256,
  'recommended-pob2-commit': recommendedSnapshot.sources.pob2_commit,
}
const PAGE_REL = 'wiki/developers/index.html'
const SECTION_IDS = [
  'pob-build-export',
  'share-link-parameters',
  'cli-planning-files',
  'data-provenance',
  'report-wrong-number',
]
const UPSTREAM_KEYS = {
  extractor: { ref: lock.extractor.version, name: lock.extractor.package },
  dat_schema: { ref: lock.dat_schema.commit, name: lock.dat_schema.repo },
  pob2: { ref: lock.pob2.commit, name: lock.pob2.repo },
  skilltree: { ref: lock.skilltree.commit, name: lock.skilltree.repo },
}

function decodeHtmlEntities(text) {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
}

function visibleText(html) {
  const withoutBlocks = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
  return decodeHtmlEntities(withoutBlocks.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

function rawElement(html, tag, attr, value, label) {
  const pattern = new RegExp(`<${tag}\\b[^>]*\\b${attr}="${value}"[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const match = html.match(pattern)
  assert.ok(match, `${label}: missing <${tag} ${attr}="${value}">`)
  return match[1]
}

function rawSection(html, id) {
  const start = html.indexOf(`<section class="wiki-section" id="${id}"`)
  assert.ok(start >= 0, `missing section #${id}`)
  const end = html.indexOf('</section>', start)
  return html.slice(start, end)
}

function codeBlock(html, label) {
  const match = html.match(new RegExp(`<pre class="wiki-code"[^>]*aria-label="${label}"[^>]*><code>([\\s\\S]*?)</code></pre>`))
  assert.ok(match, `missing code block "${label}"`)
  return decodeHtmlEntities(match[1])
}

function assertExistsInDist(assetPath, label) {
  const clean = assetPath.split('#')[0].split('?')[0]
  if (!clean || clean === '/') {
    assert.ok(existsSync(join(distDir, 'index.html')), `${label}: root index.html missing`)
    return
  }
  const target = normalize(join(distDir, clean.replace(/^\/+/, '')))
  assert.ok(target.startsWith(distDir), `${label}: path escapes dist (${assetPath})`)
  if (existsSync(target) && statSync(target).isFile()) return
  const dirIndex = join(target, 'index.html')
  assert.ok(existsSync(dirIndex) && statSync(dirIndex).isFile(), `${label}: broken internal link "${assetPath}"`)
}

function referenceSlugs() {
  const references = readFileSync(join(repoRoot, 'REFERENCES.md'), 'utf8')
  const slugs = new Set()
  for (const [, heading] of references.matchAll(/^#{1,6}\s+(.+)$/gm)) {
    slugs.add(heading.trim().toLowerCase().replace(/[^\w\- ]+/g, '').replace(/ /g, '-'))
  }
  return slugs
}

function assertLinksValid(html, label) {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]))
  const slugs = referenceSlugs()
  for (const [, rawHref] of html.matchAll(/\bhref="([^"]*)"/g)) {
    const href = decodeHtmlEntities(rawHref)
    assert.ok(href.startsWith('/') || href.startsWith('#') || href.startsWith('https://'), `${label}: invalid href "${href}"`)
    if (href.startsWith('/')) {
      assertExistsInDist(href, label)
    } else if (href.startsWith('#')) {
      assert.ok(ids.has(href.slice(1)), `${label}: broken same-page anchor "${href}"`)
    } else {
      assert.ok(!href.includes('undefined'), `${label}: unresolved URL "${href}"`)
      const parsed = new URL(href)
      const blobMatch = parsed.pathname.match(/\/blob\/main\/(.+)$/)
      if (blobMatch) {
        assert.ok(existsSync(join(repoRoot, blobMatch[1])), `${label}: GitHub link to missing repo file ${blobMatch[1]}`)
        if (blobMatch[1] === 'REFERENCES.md' && parsed.hash) {
          assert.ok(slugs.has(parsed.hash.slice(1)), `${label}: REFERENCES.md anchor ${parsed.hash} does not exist`)
        }
      }
    }
  }
}

function readDistPage() {
  const pagePath = join(distDir, PAGE_REL)
  assert.ok(existsSync(pagePath), `Expected built page at web/dist/${PAGE_REL}`)
  return readFileSync(pagePath, 'utf8')
}

test('built /wiki/developers/ has zero JS, all 5 sections with TOC links, valid links, and is linked from wiki nav, footer, hub and the calculator footer', () => {
  const html = readDistPage()
  assert.ok(!/<script\b/i.test(html), 'developers page must require zero JavaScript')
  assert.ok(html.includes('href="/wiki/wiki.css"'), 'developers page must link /wiki/wiki.css')
  assert.ok(html.includes('<h1>For tool developers</h1>'))
  for (const id of SECTION_IDS) {
    assert.ok(html.includes(`id="${id}"`), `missing section #${id}`)
    assert.ok(html.includes(`href="#${id}"`), `TOC missing #${id}`)
  }
  assert.equal([...html.matchAll(/<section class="wiki-section"/g)].length, SECTION_IDS.length)
  assertLinksValid(html, PAGE_REL)

  for (const rel of ['wiki/index.html', 'wiki/guide/index.html', 'wiki/minions/index.html', 'wiki/supports/index.html', PAGE_REL]) {
    const page = readFileSync(join(distDir, rel), 'utf8')
    assert.ok(rawElement(page, 'nav', 'class', 'wiki-nav', `${rel} nav`).includes('href="/wiki/developers/"'), `${rel} header nav must link /wiki/developers/`)
    assert.ok(rawElement(page, 'footer', 'class', 'wiki-footer', `${rel} footer`).includes('href="/wiki/developers/"'), `${rel} footer must link /wiki/developers/`)
  }
  const hub = readFileSync(join(distDir, 'wiki', 'index.html'), 'utf8')
  assert.ok(hub.includes('<h2><a href="/wiki/developers/">For tool developers</a></h2>'), '/wiki/ hub must include a For tool developers card')

  const app = readFileSync(join(import.meta.dirname, 'src', 'App.tsx'), 'utf8')
  const footer = app.match(/<footer\b[\s\S]*?<\/footer>/)
  assert.ok(footer?.[0].includes('href="/wiki/developers/"'), 'calculator app footer must link /wiki/developers/')
})

test('PoB2 section matches the exporters: samples resolve Endgame level 27, parse as XML and .build JSON, and round-trip through import', async () => {
  const html = readDistPage()
  const model = buildWikiModel().developers
  const section = rawSection(html, 'pob-build-export')
  const text = visibleText(section)
  assert.ok(text.includes(`target version ${model.pob.targetVersion}`), 'PoB target version must come from pob-code.ts')
  assert.ok(text.includes(`${model.pob.skillMappingCount} mapped minion skills`))
  assert.ok(text.includes(`${model.pob.supportMappingCount} mapped support gems`))
  assert.ok(text.includes('active skill set') && text.includes('Check my current army') && text.includes('Full DPS multiplier'),
    'PoB import copy must document active skill set, Check my current army and the Count multiplier limit')
  assert.ok(text.includes('Loyal Pack node') && text.includes('active Infernal Hound'),
    'PoB import copy must qualify the Loyal Pack condition')
  assert.ok(text.includes("A Count of 0 skips that skill's row in Check my current army while keeping the group's existing summoned state"),
    'PoB import copy must describe Count 0 as skipping the sandbox row while preserving the existing summoned state')
  assert.ok(!text.includes('marks that group disabled'), 'PoB import copy must not claim Count 0 disables the group')
  assert.ok(text.includes('When the setup still matches its stage preset, importing minion skills resets the preset’s + Minion skill levels to zero. An edited setup keeps its existing bonus.'))
  assert.ok(text.includes('Reservation passives are updated only when the import contains an allocated passive tree'),
    'PoB import copy must qualify reservation passive updates by an allocated passive tree')
  assert.ok(text.includes(`Support sockets are inferred from the highest linked support count across imported minions when that count is at least ${supportSocketRange[0]} (capped at ${supportSocketRange[1]})`),
    'PoB import copy must document the linked support threshold for support socket inference')
  assert.ok(!text.includes(';'), 'PoB import copy must contain zero semicolons')
  for (const name of [...model.pob.grantedBySceptre, ...model.pob.grantedByAscendancy]) {
    assert.ok(text.includes(name), `granted skill ${name} must be named`)
  }
  assert.ok(section.includes('<code>description</code>') && section.includes('<code>additional_text</code>'))

  const exampleStage = model.planning.exampleStage
  assert.equal(exampleStage.spirit, 440, 'Endgame preset uses 440 Spirit')
  assert.equal(model.pob.sampleLevel, exampleStage.effective_level + exampleStage.gem_level_bonus, 'sample level must apply the stage gem level bonus')
  assert.equal(model.pob.sampleLevel, 27, 'Endgame preset resolves 19 + 8 to level 27')
  const catalog = loadResolvedMinionCatalog()
  const planningSnapshot = normalizeMinionPlanning(createDefaultPlanningJournal(), catalog, model.planning.example)
  for (const allocation of model.pob.sampleAllocations) {
    const group = planningSnapshot.groups.find(entry => entry.id === allocation.group)
    assert.equal(group?.inputs.effectiveLevel.value, model.pob.sampleLevel, `planning example must resolve ${allocation.group} to the sample level`)
  }

  const xml = codeBlock(section, 'Sample PoB2 XML')
  assert.equal(xml, model.pob.samplePobXml.trimEnd(), 'PoB XML sample must be the real buildLineupPobXml output')
  assert.ok(xml.includes(model.pob.sampleSpectreName), 'PoB sample must carry the Bind Spectre species')
  const parsed = parseSimpleXml(xml)
  assert.ok(parsed, 'displayed PoB2 XML must parse')
  assert.equal(parsed.tag, 'PathOfBuilding2')
  const buildNode = parsed.children.find(node => node.tag === 'Build')
  assert.ok(buildNode, 'displayed XML must contain a Build section')
  assert.equal(buildNode.attrs.targetVersion, model.pob.targetVersion)
  const spiritStat = buildNode.children.find(node => node.tag === 'PlayerStat' && node.attrs.stat === 'Spirit')
  assert.equal(spiritStat?.attrs.value, String(exampleStage.spirit), 'displayed XML must carry the stage Spirit budget')
  const sampleSpectreMapping = pobSkillMappings.find(mapping => mapping.nameSpec === `Spectre: ${model.pob.sampleSpectreName}`)
  assert.ok(sampleSpectreMapping?.skillMinion, 'sample Spectre must map to a PoB skillMinion id')
  assert.deepEqual(buildNode.children.filter(node => node.tag === 'Spectre').map(node => node.attrs.id), [sampleSpectreMapping.skillMinion],
    'displayed XML must carry the Bind Spectre species id')
  const skillsNode = parsed.children.find(node => node.tag === 'Skills')
  assert.equal(skillsNode?.attrs.activeSkillSet, '1')
  const skillSet = skillsNode.children.find(node => node.tag === 'SkillSet')
  assert.equal(skillSet?.attrs.id, '1')
  const skillNodes = skillSet.children.filter(node => node.tag === 'Skill')
  assert.equal(skillNodes.length, model.pob.sampleAllocations.length, 'displayed XML must carry one Skill per sample allocation')
  for (const allocation of model.pob.sampleAllocations) {
    const mapping = pobSkillMappings.find(entry => entry.groupId === allocation.group)
    assert.ok(mapping, `mapping for ${allocation.group}`)
    const skillNode = skillNodes.find(node => node.children.some(child => child.tag === 'Gem' && child.attrs.nameSpec === mapping.nameSpec))
    assert.ok(skillNode, `displayed XML must contain ${mapping.nameSpec}`)
    const gems = skillNode.children.filter(node => node.tag === 'Gem')
    const activeGem = gems[0]
    assert.equal(activeGem.attrs.nameSpec, mapping.nameSpec)
    assert.equal(activeGem.attrs.level, String(model.pob.sampleLevel), `${allocation.group} XML gem level must be resolved`)
    assert.equal(activeGem.attrs.quality, '0')
    assert.equal(activeGem.attrs.count, String(allocation.count))
    assert.deepEqual(gems.slice(1).map(gem => gem.attrs.nameSpec), allocation.supports, `displayed XML support gems for ${allocation.group}`)
  }

  const imported = await importPobCode(await encodeXmlToPobCode(xml), catalog)
  assert.equal(imported.ok, true, 'displayed XML sample must round-trip through the PoB importer')
  assert.equal(imported.spirit, exampleStage.spirit)
  for (const allocation of model.pob.sampleAllocations) {
    const sandboxRow = imported.sandboxRows.find(row => row.group === allocation.group)
    assert.ok(sandboxRow, `round-tripped sample must include ${allocation.group}`)
    assert.equal(sandboxRow.count, allocation.count)
    assert.deepEqual(sandboxRow.supports, allocation.supports)
    const resolved = normalizeMinionPlanning(createDefaultPlanningJournal(), catalog, imported.overrides).groups.find(entry => entry.id === allocation.group)
    assert.equal(resolved?.inputs.effectiveLevel.value, model.pob.sampleLevel, `round-tripped ${allocation.group} must keep the resolved level`)
  }

  const buildJson = JSON.parse(codeBlock(section, 'Sample GGG build JSON'))
  assert.deepEqual(buildJson, JSON.parse(model.pob.sampleBuildJson), '.build sample must be the real exportGggBuild output')
  assert.ok(model.pob.sampleOmittedGrantedSkills.length > 0, 'sample must show an omitted granted skill')
  for (const name of model.pob.sampleOmittedGrantedSkills) {
    assert.ok(buildJson.description.includes(name), `.build description must list granted skill ${name}`)
  }
  assert.ok(buildJson.description.includes(`Gem level ${model.pob.sampleLevel}`), '.build description must resolve granted skills to the sample level')
  for (const skill of buildJson.skills) {
    assert.ok(skill.additional_text.includes(`Gem level ${model.pob.sampleLevel}`), '.build skill additional_text must resolve the sample level')
  }
  assert.ok(buildJson.skills.some(skill => typeof skill.additional_text === 'string' && skill.additional_text.includes(model.pob.sampleSpectreName)),
    '.build sample must carry the Spectre species in additional_text')
})

const SHARE_FIXTURES = {
  v: {
    check: (decoded, version) => {
      assert.equal(decoded.version, version)
      assert.equal(decoded.state.overrides.free_warriors_from_sceptre, version === '2' ? 0 : 2, `v=${version} free Warrior default`)
    },
  },
  stage: { query: 'stage=endgame', check: decoded => assert.equal(decoded.state.overrides.stage, 'endgame') },
  spirit: { query: 'spirit=150', check: decoded => assert.equal(decoded.state.overrides.spirit, 150) },
  fw: { query: 'fw=4', check: decoded => assert.equal(decoded.state.overrides.free_warriors_from_sceptre, 4) },
  disc: { query: 'disc=10', check: decoded => assert.equal(decoded.state.overrides.discipline_level, 10) },
  smods: {
    query: 'smods=dmg:10,as:5,cs:4,life:6,phys:1-2',
    check: decoded => assert.deepEqual(decoded.state.overrides.sceptre_mods, {
      ally_damage_percent: 10,
      ally_attack_speed_percent: 5,
      ally_cast_speed_percent: 4,
      minion_life_percent: 6,
      ally_added_attack_physical: [1, 2],
    }),
  },
  asc: { query: 'asc=oracle', check: decoded => assert.equal(decoded.state.overrides.ascendancy?.class, 'oracle') },
  mmods: {
    query: 'mmods=ele:10,life:5,ail:10,crit:5,dmg:5,spd:5,extra:5',
    check: decoded => assert.deepEqual(decoded.state.overrides.map_mods, {
      monster_elemental_resistance_pct: 10,
      monster_more_life_pct: 5,
      monster_ailment_threshold_pct: 10,
      monster_reduced_extra_crit_pct: 5,
      monster_damage_pct: 5,
      monster_speed_pct: 5,
      monster_extra_damage_pct: 5,
    }),
  },
  boss: { query: 'boss=arbiter-of-ash', check: decoded => assert.equal(decoded.state.overrides.target?.boss_preset, 'arbiter-of-ash') },
  uniq: { query: 'uniq=enfolding-dawn', check: decoded => assert.deepEqual(decoded.state.overrides.uniques, ['enfolding-dawn']) },
  lvl: { query: 'lvl=10', check: decoded => assert.equal(decoded.state.overrides.effective_level, 10) },
  bonus: { query: 'bonus=5', check: decoded => assert.equal(decoded.state.overrides.gem_level_bonus, 5) },
  qual: { query: 'qual=20', check: decoded => assert.equal(decoded.state.overrides.quality, 20) },
  skinv: {
    query: 'skinv=1x1,6xinf',
    check: decoded => {
      assert.equal(decoded.state.overrides.skill_gems_by_level?.[1], 1)
      assert.equal(decoded.state.overrides.skill_gems_by_level?.[6], 'unlimited')
    },
  },
  sock: { query: 'sock=5', check: decoded => assert.equal(decoded.state.overrides.support_sockets, 5) },
  maxsup: { query: 'maxsup=8', check: decoded => assert.equal(decoded.state.overrides.max_support_gems, 8) },
  supinv: {
    query: 'supinv=1:1,2:inf',
    check: decoded => {
      assert.equal(decoded.state.overrides.support_gems_by_level?.[1], 1)
      assert.equal(decoded.state.overrides.support_gems_by_level?.[2], 'unlimited')
    },
  },
  attr: {
    query: 'attr=str:10,dex:20,int:30',
    check: decoded => assert.deepEqual(decoded.state.overrides.attributes, { strength: 10, dexterity: 20, intelligence: 30 }),
  },
  full: { query: 'full=1', check: decoded => assert.equal(decoded.state.overrides.require_full_supports, true) },
  loyal: { query: 'loyal=1', check: decoded => assert.equal(decoded.state.overrides.loyal_pack, true) },
  ullr: { query: 'ullr=15', check: decoded => assert.equal(decoded.state.overrides.bones_of_ullr_efficiency_percent, 15) },
  wfollow: { query: 'wfollow=0', check: decoded => assert.equal(decoded.state.overrides.warrior_follows_common_level, false) },
  wsceptre: {
    query: 'wsceptre=10&wfollow=0',
    check: decoded => {
      assert.equal(decoded.state.overrides.warrior_follows_common_level, false)
      assert.equal(decoded.state.overrides.warrior_sceptre_level, 10)
    },
  },
  wlvl: {
    query: 'wlvl=12&wfollow=0',
    check: decoded => {
      assert.equal(decoded.state.overrides.warrior_follows_common_level, false)
      assert.equal(decoded.state.overrides.groups?.warrior?.effective_level, 12)
    },
  },
  passives: {
    query: 'passives=10315,33240',
    check: decoded => assert.deepEqual(decoded.state.overrides.reservation_efficiency?.passives, [10315, 33240]),
  },
  on: { query: 'on=frost-mage', check: decoded => assert.equal(decoded.state.overrides.groups?.['frost-mage']?.summoned, true) },
  off: { query: 'off=warrior', check: decoded => assert.equal(decoded.state.overrides.groups?.warrior?.summoned, false) },
  pin: { query: 'pin=frost-mage', check: decoded => assert.deepEqual(decoded.state.overrides.required_groups, ['frost-mage']) },
  nosup: { query: 'nosup=maim', check: decoded => assert.deepEqual(decoded.state.overrides.excluded_supports, ['Maim']) },
  custom: {
    query: `custom=${encodeURIComponent(JSON.stringify([{ id: 'custom-1', name: 'Jewel', percent: 5, scope: 'minion' }]))}`,
    check: decoded => assert.deepEqual(decoded.state.overrides.reservation_efficiency?.custom, [{ id: 'custom-1', name: 'Jewel', percent: 5, scope: 'minion' }]),
  },
  target: {
    query: 'target=armour:1000,level:50',
    check: decoded => {
      assert.equal(decoded.state.overrides.target?.armour, 1000)
      assert.equal(decoded.state.overrides.target?.level, 50)
    },
  },
  combat: {
    query: 'combat=shock_uptime:0.5,pack_targets:3',
    check: decoded => {
      assert.equal(decoded.state.overrides.combat?.shock_uptime, 0.5)
      assert.equal(decoded.state.overrides.combat?.pack_targets, 3)
    },
  },
  rmode: { query: 'rmode=steady', check: decoded => assert.equal(decoded.state.overrides.combat?.rage_mode, 'steady') },
  groups: {
    query: `groups=${encodeURIComponent(JSON.stringify({ 'frost-mage': { support_sockets: 3 } }))}`,
    check: decoded => assert.equal(decoded.state.overrides.groups?.['frost-mage']?.support_sockets, 3),
  },
  metric: { query: 'metric=singleTarget', check: decoded => assert.equal(decoded.state.metric, 'singleTarget') },
  obj: { query: 'obj=dps', check: decoded => assert.equal(decoded.state.objective, 'dps') },
  case: { query: 'case=conservative', check: decoded => assert.equal(decoded.state.case, 'conservative') },
  variants: { query: 'variants=1', check: decoded => assert.equal(decoded.state.includeSupportVariants, true) },
}

test('share link table lists every parameter from share-url.ts with exact version cells and real v1/v2/v3 decoder parity', () => {
  const html = readDistPage()
  const section = rawSection(html, 'share-link-parameters')
  const rows = [...section.matchAll(/<tr data-share-param="([^"]+)">([\s\S]*?)<\/tr>/g)]
  assert.deepEqual(rows.map(([, name]) => name), [...shareParams], 'table must list every share param in code order')
  assert.deepEqual(Object.keys(SHARE_FIXTURES).sort(), [...shareParams].sort(), 'test fixtures must cover every documented parameter')
  assert.ok(shareParams.length >= 30)
  assert.ok(visibleText(section).includes(`v=${shareVersion}`))

  const research = loadResolvedMinionCatalog()
  const allVersions = ['1', '2', '3', shareVersion]
  for (const [, name, rowHtml] of rows) {
    const doc = shareParamDocs[name]
    const cells = [...rowHtml.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/g)].map(m => visibleText(m[1]))
    assert.equal(cells.length, 3, `${name}: param, versions, meaning columns`)
    assert.equal(cells[0], name)
    assert.deepEqual([...doc.versions], name === 'stage' ? ['3', shareVersion] : allVersions, `${name}: documented versions`)
    const versionText = name === 'stage' ? `v=3, v=${shareVersion}` : `v=1, v=2, v=3, v=${shareVersion}`
    assert.equal(cells[1], doc.versionNote ? `${versionText} ${doc.versionNote}` : versionText, `${name}: exact versions cell`)
    assert.equal(cells[2], doc.meaning)
    const fixture = SHARE_FIXTURES[name]
    if (name === 'v') {
      for (const version of doc.versions) {
        const decoded = decodeShareUrl(`?v=${version}`, research)
        assert.equal(decoded.error, undefined, `v=${version} must decode`)
        assert.equal(decoded.hasParams, true)
        fixture.check(decoded, version)
      }
      continue
    }
    for (const version of doc.versions) {
      const query = `?v=${version}&${fixture.query}`
      const decoded = decodeShareUrl(query, research)
      assert.equal(decoded.error, undefined, `${name} must decode under v=${version}: ${query}`)
      assert.equal(decoded.hasParams, true, `${name} v=${version}`)
      assert.equal(decoded.version, version, `${name} v=${version}`)
      assert.ok(decoded.state, `${name} v=${version}`)
      fixture.check(decoded, version)
    }
  }

  assert.deepEqual(shareParamDocs.stage.versions, ['3', shareVersion], 'stage is read starting in v=3')
  for (const version of ['1', '2']) {
    const ignored = decodeShareUrl(`?v=${version}&stage=endgame`, research)
    assert.equal(ignored.error, undefined, `stage must be ignored without error under v=${version}`)
    assert.equal(ignored.hasParams, true)
    assert.equal(ignored.version, version)
    assert.equal(ignored.state?.overrides.stage, undefined, `stage must be ignored under v=${version}`)
  }

  assert.ok(shareParamDocs.v.versionNote.includes('groups.hound.unlocked=false'), 'v version note must qualify the explicit Hound lock')
  assert.ok(shareParamDocs.on.meaning.includes('groups.hound.unlocked=false'), 'on meaning must qualify the explicit Hound lock')
  const lockedHound = encodeURIComponent(JSON.stringify({ hound: { unlocked: false } }))
  for (const version of ['1', '2', '3', shareVersion]) {
    const locked = decodeShareUrl(`?v=${version}&groups=${lockedHound}`, research)
    assert.equal(locked.error, undefined)
    assert.equal(locked.state.overrides.groups?.hound?.unlocked, false, `explicit hound lock must survive v=${version}`)
  }
  const v1DefaultHound = decodeShareUrl('?v=1&spirit=150', research)
  assert.equal(v1DefaultHound.state.overrides.groups?.hound?.unlocked, true, 'v=1 default keeps Infernal Hound unlocked')
  const v1LockedWithOn = decodeShareUrl(`?v=1&on=hound&groups=${lockedHound}`, research)
  assert.equal(v1LockedWithOn.error, undefined)
  assert.equal(v1LockedWithOn.state.overrides.groups?.hound?.unlocked, false, 'on=hound must not override an explicit v=1 lock')
  assert.equal(v1LockedWithOn.state.overrides.groups?.hound?.summoned, true)
  const v3LockedWithOn = decodeShareUrl(`?v=${shareVersion}&on=hound&groups=${lockedHound}`, research)
  assert.equal(v3LockedWithOn.error, undefined)
  assert.equal(v3LockedWithOn.state.overrides.groups?.hound?.unlocked, false, 'on=hound must not override an explicit lock')
})

test('CLI section examples are valid planning files in YAML and JSON and link to docs/cli.md and docs/commands.md', () => {
  const html = readDistPage()
  const model = buildWikiModel().developers
  const section = rawSection(html, 'cli-planning-files')
  const yamlExample = parseYaml(codeBlock(section, 'Planning file example in YAML'))
  const jsonExample = JSON.parse(codeBlock(section, 'Planning file example in JSON'))
  assert.deepEqual(yamlExample, model.planning.example)
  assert.deepEqual(jsonExample, model.planning.example)
  const catalog = loadResolvedMinionCatalog()
  for (const example of [yamlExample, jsonExample]) {
    assert.doesNotThrow(() => normalizeMinionPlanning(createDefaultPlanningJournal(), catalog, example))
  }
  const commands = codeBlock(section, 'CLI commands')
  assert.equal(commands, `cd web\nnpm run estimate -- --planning planning.yml\nnpm run estimate -- --stage ${model.planning.exampleStage.id}`, 'CLI example must start from the repository root with cd web')
  for (const doc of ['docs/cli.md', 'docs/commands.md']) {
    assert.ok(section.includes(`/blob/main/${doc}"`), `CLI section must link ${doc}`)
    assert.ok(existsSync(join(repoRoot, doc)))
  }
})

test('provenance snapshot metadata matches committed data and current extraction pins match data/upstream.lock.json verbatim', () => {
  const html = readDistPage()
  const section = rawSection(html, 'data-provenance')
  const text = visibleText(section)
  const snapshotBlock = rawElement(section, 'div', 'data-snapshot-metadata', 'committed', 'committed snapshot metadata')
  for (const [key, expected] of Object.entries(COMMITTED_SNAPSHOT_PINS)) {
    assert.equal(visibleText(rawElement(snapshotBlock, 'code', 'data-snapshot-pin', key, `snapshot pin ${key}`)), expected,
      `snapshot ${key} must match committed snapshot metadata`)
  }
  for (const [key, expected] of Object.entries(UPSTREAM_KEYS)) {
    const pin = visibleText(rawElement(section, 'code', 'data-pin', key, `pin ${key}`))
    assert.equal(pin, expected.ref, `${key} pin must equal the lockfile`)
    const license = visibleText(rawElement(section, 'td', 'data-license', key, `license ${key}`))
    assert.equal(license, lock[key].license, `${key} license must equal the lockfile`)
    const row = rawElement(section, 'tr', 'data-upstream', key, `row ${key}`)
    assert.ok(visibleText(row).includes(expected.name), `${key} row must name ${expected.name}`)
  }
  assert.ok(section.includes(`https://www.npmjs.com/package/${lock.extractor.package}/v/${lock.extractor.version}`))
  assert.ok(section.includes(`https://github.com/${lock.dat_schema.repo}/commit/${lock.dat_schema.commit}`))
  assert.ok(section.includes(`https://github.com/${lock.pob2.repo}/tree/${lock.pob2.commit}`))
  assert.ok(section.includes(`https://github.com/${lock.skilltree.repo}/commit/${lock.skilltree.commit}`))
  assert.ok(text.includes(`Schema version ${lock.dat_schema.schema_version}`))
  assert.ok(text.includes(lock.dat_schema.schema_sha256))
  assert.ok(text.includes(`patch ${lock.poe2_patch}`), 'lockfile PoE2 patch must appear')
  assert.ok(text.includes(`checked ${lock.checked_on}`))
  assert.ok(text.includes(`lock schema ${lock.schema_version}`))
  assert.ok(text.includes(`patch ${recommendedSupportsData.patch} ${recommendedSupportsData.table} table`), 'recommended supports patch and table must come from the data module')
  const lockBlock = rawElement(section, 'div', 'data-lock-pins', 'current', 'current extraction pins')
  const lockText = visibleText(lockBlock)
  assert.ok(lockText.includes('Current extraction pins'))
  assert.ok(lockText.includes('--allow-schema-drift'), 'lockfile prose must name the explicit schema drift override')
  assert.ok(lockText.includes('rejects schema drift by default'), 'lockfile prose must state schema drift is rejected by default')
  assert.ok(/lockfile-only re-pin does not change the committed snapshots/i.test(lockText), 'lockfile prose must separate current pins from published snapshots')

  for (const kind of ['terms', 'ownership']) {
    assert.ok(section.includes(`data-callout="${kind}"`), `${kind} callout required`)
  }
  assert.ok(text.includes('Section 7.6') && text.includes('Section 7.9'), 'terms callout must cite Sections 7.6 and 7.9')
  assert.ok(text.includes('belong to Grinding Gear Games'))
  assert.ok(text.includes('not affiliated with or endorsed by Grinding Gear Games'))
  assert.ok([...section.matchAll(/data-provenance="[^"]+"/g)].length >= 5, 'provenance table must cover the catalog areas')
  assert.ok(section.includes('/blob/main/REFERENCES.md#'), 'provenance rows must link REFERENCES anchors')

  const provenanceDoc = readFileSync(join(repoRoot, 'docs', 'data-provenance.md'), 'utf8')
  assert.ok(provenanceDoc.includes('https://summoner-of-exile.vercel.app/wiki/developers/'), 'docs/data-provenance.md must point to /wiki/developers/')
  assert.ok(provenanceDoc.split('\n').length <= 12, 'docs/data-provenance.md must be a concise pointer')
  assert.ok(!provenanceDoc.includes(';'), 'docs/data-provenance.md must contain zero semicolons')
})

test('a lockfile-only re-pin updates current extraction pins without changing published snapshot claims', t => {
  const directory = mkdtempSync(join(tmpdir(), 'poe2-wiki-repin-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const repinned = structuredClone(lock)
  repinned.poe2_patch = '9.8.7'
  repinned.checked_on = '2099-01-02'
  repinned.extractor.version = '99.8.7'
  repinned.dat_schema.commit = 'a'.repeat(40)
  repinned.dat_schema.schema_version = 987
  repinned.dat_schema.schema_sha256 = 'b'.repeat(64)
  repinned.pob2.commit = 'c'.repeat(40)
  repinned.skilltree.commit = 'd'.repeat(40)
  const lockPath = join(directory, 'upstream.lock.json')
  writeFileSync(lockPath, `${JSON.stringify(repinned, null, 2)}\n`)
  const { files } = renderWikiSite({ upstreamLockPath: lockPath, siteUrl: null })
  const section = rawSection(files.get(PAGE_REL), 'data-provenance')

  for (const [key, expected] of Object.entries({
    extractor: repinned.extractor.version,
    dat_schema: repinned.dat_schema.commit,
    pob2: repinned.pob2.commit,
    skilltree: repinned.skilltree.commit,
  })) {
    assert.equal(visibleText(rawElement(section, 'code', 'data-pin', key, `repin pin ${key}`)), expected,
      `current extraction pin ${key} must follow a re-pinned lockfile`)
  }
  for (const [key, expected] of Object.entries(UPSTREAM_KEYS)) {
    assert.equal(visibleText(rawElement(section, 'td', 'data-license', key, `repin license ${key}`)), lock[key].license)
    assert.ok(visibleText(rawElement(section, 'tr', 'data-upstream', key, `repin row ${key}`)).includes(expected.name))
  }

  const fakeLockValues = [
    repinned.poe2_patch,
    repinned.checked_on,
    repinned.extractor.version,
    repinned.dat_schema.commit,
    String(repinned.dat_schema.schema_version),
    repinned.dat_schema.schema_sha256,
    repinned.pob2.commit,
    repinned.skilltree.commit,
  ]
  const snapshotBlock = rawElement(section, 'div', 'data-snapshot-metadata', 'committed', 'repin snapshot metadata')
  for (const [key, expected] of Object.entries(COMMITTED_SNAPSHOT_PINS)) {
    assert.equal(visibleText(rawElement(snapshotBlock, 'code', 'data-snapshot-pin', key, `repin snapshot pin ${key}`)), expected,
      `snapshot pin ${key} must keep the committed data under a lockfile-only re-pin`)
  }
  const snapshotText = visibleText(snapshotBlock)
  for (const fake of fakeLockValues) {
    assert.ok(!snapshotText.includes(fake), `committed snapshot metadata must not cite re-pinned lock value ${fake}`)
  }

  const provenanceRows = [...section.matchAll(/<tr data-provenance="([^"]+)">([\s\S]*?)<\/tr>/g)]
  assert.ok(provenanceRows.length >= 5)
  for (const [, key, rowHtml] of provenanceRows) {
    const rowText = visibleText(rowHtml)
    for (const fake of fakeLockValues) {
      assert.ok(!rowText.includes(fake), `provenance row ${key} must not cite re-pinned lock value ${fake}`)
    }
  }
  const recommendedRow = provenanceRows.find(([, key]) => key === 'recommended-supports')
  assert.ok(recommendedRow, 'recommended supports provenance row required')
  const recommendedText = visibleText(recommendedRow[2])
  assert.ok(recommendedText.includes(`patch ${COMMITTED_SNAPSHOT_PINS['recommended-patch']}`), 'recommended supports row keeps committed patch')
  assert.ok(recommendedText.includes(COMMITTED_SNAPSHOT_PINS['recommended-table']), 'recommended supports row keeps committed table')
  assert.ok(recommendedText.includes(COMMITTED_SNAPSHOT_PINS['recommended-schema-commit'].slice(0, 8)), 'recommended supports row cites recorded snapshot schema commit')
  assert.ok(recommendedText.includes('recorded schema commit'), 'recommended supports row must not claim the current lock pin')

  const lockText = visibleText(rawElement(section, 'div', 'data-lock-pins', 'current', 'repin current pins'))
  for (const expected of [repinned.poe2_patch, repinned.checked_on, repinned.dat_schema.schema_sha256]) {
    assert.ok(lockText.includes(expected), `current extraction pins block must show re-pinned value ${expected}`)
  }
  assert.ok(/lockfile-only re-pin does not change the committed snapshots/i.test(lockText), 're-pin boundary must stay explicit')
})

test('report section links GitHub issues, the wrong-number template URL, every template field and REFERENCES.md', () => {
  const html = readDistPage()
  const model = buildWikiModel().developers
  const section = rawSection(html, 'report-wrong-number')
  const template = parseYaml(readFileSync(join(repoRoot, '.github', 'ISSUE_TEMPLATE', 'wrong-number.yml'), 'utf8'))
  const ids = template.body.filter(item => typeof item.id === 'string').map(item => item.id)
  assert.deepEqual([...section.matchAll(/data-issue-field="([^"]+)"/g)].map(m => m[1]), ids)
  const wrongNumberUrl = new URL(model.issues.wrongNumberUrl)
  assert.equal(wrongNumberUrl.searchParams.get('template'), 'wrong-number.yml')
  assert.ok(section.includes(`href="${model.issues.wrongNumberUrl.replaceAll('&', '&amp;')}"`), 'wrong-number template link required')
  assert.equal(model.issues.chooseUrl, `${model.issues.issuesUrl}/choose`)
  assert.ok(section.includes(`href="${model.issues.chooseUrl}"`), 'GitHub issue chooser link required')
  assert.ok(section.includes('/blob/main/REFERENCES.md'), 'REFERENCES.md link required')
})

test('both report buttons and the wiki footer derive from a configured VITE_ISSUES_URL base', () => {
  const previous = process.env.VITE_ISSUES_URL
  const configured = 'https://github.com/example/tool-repo/issues/new'
  process.env.VITE_ISSUES_URL = configured
  try {
    const { files, model } = renderWikiSite({ siteUrl: null })
    const html = files.get(PAGE_REL)
    const section = rawSection(html, 'report-wrong-number')
    assert.equal(model.developers.issues.issuesUrl, configured)
    assert.equal(model.developers.issues.chooseUrl, `${configured}/choose`)
    assert.equal(model.developers.issues.wrongNumberUrl, `${configured}?template=wrong-number.yml`)
    assert.ok(section.includes(`href="${configured}?template=wrong-number.yml"`), 'Report a wrong number button must target the configured repo')
    assert.ok(section.includes(`href="${configured}/choose"`), 'All issue types button must target the configured repo')
    assert.ok(!section.includes('https://github.com/luccahuguet/summoner-of-exile/issues/'), 'report section issue links must not fall back to the upstream repo')
    assert.ok(rawElement(html, 'footer', 'class', 'wiki-footer', 'wiki footer').includes(`href="${configured}/choose"`),
      'wiki footer Report a problem link must target the configured repo')
  } finally {
    if (previous === undefined) delete process.env.VITE_ISSUES_URL
    else process.env.VITE_ISSUES_URL = previous
  }
})

test('sitemap lists /wiki/developers/ only with siteUrl and staticWikiPlugin serves it with watch invalidation', () => {
  const { files: withUrl } = renderWikiSite({ siteUrl: 'https://example.test/' })
  const locs = [...withUrl.get('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
  assert.ok(locs.includes('https://example.test/wiki/developers/'))
  const { files: withoutUrl } = renderWikiSite({ siteUrl: null })
  assert.equal(withoutUrl.has('sitemap.xml'), false)
  assert.ok(withoutUrl.has(PAGE_REL))

  const expectedSiteUrl = resolvePublicSiteUrl(process.env)
  if (expectedSiteUrl) {
    const distXml = readFileSync(join(distDir, 'sitemap.xml'), 'utf8')
    assert.ok(distXml.includes(`<loc>${expectedSiteUrl}/wiki/developers/</loc>`), 'built sitemap.xml must list /wiki/developers/')
  }

  let renderCalls = 0
  const plugin = staticWikiPlugin(options => {
    renderCalls++
    return renderWikiSite(options)
  })
  const middlewares = []
  const watched = []
  const handlers = new Map()
  plugin.configureServer({
    watcher: { add(paths) { watched.push(...[paths].flat()) }, on(event, fn) { handlers.set(event, fn) } },
    middlewares: { use(fn) { middlewares.push(fn) } },
  })
  assert.ok(watched.some(p => p.endsWith(join('data', 'upstream.lock.json'))), 'dev watcher must watch data/upstream.lock.json')
  assert.ok(watched.some(p => p.endsWith(join('.github', 'ISSUE_TEMPLATE'))), 'dev watcher must watch the issue templates')
  const runReq = url => {
    let statusCode = null
    const headers = {}
    let body = null
    middlewares[0](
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
  const res = runReq('/wiki/developers/')
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'text/html; charset=utf-8')
  assert.ok(res.body.includes('<h1>For tool developers</h1>'))
  assert.equal(runReq('/wiki/developers').headers.location, '/wiki/developers/')
  assert.equal(renderCalls, 1)
  handlers.get('change')?.()
  assert.equal(runReq('/wiki/developers/').statusCode, 200)
  assert.equal(renderCalls, 2, 'watcher change must invalidate the dev wiki cache')
})

test('developers page and README have zero semicolons and zero private leaks', () => {
  const html = renderWikiSite({ siteUrl: 'https://summoner-of-exile.vercel.app' }).files.get('wiki/developers/index.html')
  assert.ok(!visibleText(html).includes(';'), 'developers page visible text must contain zero semicolons')
  for (const [, content] of html.matchAll(/<meta\b[^>]*\bcontent="([^"]*)"/gi)) {
    assert.ok(!decodeHtmlEntities(content).includes(';'), `meta content contains a semicolon: ${content}`)
  }
  const lower = html.toLowerCase()
  for (const term of ['data/build.yml', 'data/progression.yml', 'build-journal', '/api/build', '/home/', '.beads/', 'ooz-wasm', 'patch-poe2.poecdn.com', 'extract-game-data', 'diff-game-data', 'poe2-1.0.0.1.json', 'grantedeffectsperlevel', 'monstervarieties']) {
    assert.ok(!lower.includes(term), `developers page contains forbidden leak "${term}"`)
  }
  assert.ok(!/path of summoner/i.test(html))

  const readme = readFileSync(join(repoRoot, 'README.md'), 'utf8')
  assert.ok(readme.includes('(https://summoner-of-exile.vercel.app/wiki/developers/)'), 'README must link /wiki/developers/ directly')
  assert.ok(!readme.includes(';'), 'README.md must contain zero semicolons')
})

test('real Chrome 4-viewport verification (390, 1279, 1280, 1607 px): /wiki/developers/ has zero console errors, zero overflow and contained tables and code blocks', { timeout: 60000 }, async t => {
  if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-wiki-developers-'))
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
    const page = await cdp.openPage(`${server.origin}/wiki/developers/`, viewport, { readySelector: 'main.wiki-main h1', trackErrors: true })
    try {
      const report = await cdp.evaluate(page.sessionId, `(() => {
        const width = document.documentElement.clientWidth
        const outside = el => { const r = el.getBoundingClientRect(); return r.left < -0.5 || r.right > width + 0.5 }
        const codeBlocks = [...document.querySelectorAll('pre.wiki-code')]
        const tableWraps = [...document.querySelectorAll('.table-wrap')]
        return {
          h1: document.querySelector('main h1')?.textContent?.trim() ?? '',
          pageOverflow: document.documentElement.scrollWidth - width,
          scriptCount: document.querySelectorAll('script').length,
          sections: document.querySelectorAll('main section.wiki-section').length,
          tocVisible: [...document.querySelectorAll('.wiki-toc a')].filter(a => a.checkVisibility()).length,
          navVisible: Boolean(document.querySelector('.wiki-nav a[href="/wiki/developers/"]')?.checkVisibility()),
          footerVisible: Boolean(document.querySelector('.wiki-footer a[href="/wiki/developers/"]')?.checkVisibility()),
          codeBlocks: codeBlocks.length,
          codeOutside: codeBlocks.filter(outside).length,
          codeScrollable: codeBlocks.every(el => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)),
          tableWraps: tableWraps.length,
          tableOutside: tableWraps.filter(outside).length,
          tablesWrapped: [...document.querySelectorAll('table.wiki-table')].every(table => table.closest('.table-wrap')),
        }
      })()`)
      const at = `${viewport.width}px /wiki/developers/`
      assert.equal(report.h1, 'For tool developers', at)
      assert.equal(report.scriptCount, 0, `${at}: zero JS`)
      assert.equal(report.pageOverflow, 0, `${at}: zero horizontal overflow`)
      assert.equal(report.sections, SECTION_IDS.length, `${at}: 5 sections`)
      assert.equal(report.tocVisible, SECTION_IDS.length, `${at}: TOC links visible`)
      assert.equal(report.navVisible, true, `${at}: nav Developers link visible`)
      assert.equal(report.footerVisible, true, `${at}: footer Developers link visible`)
      assert.ok(report.codeBlocks >= 5, `${at}: code blocks rendered`)
      assert.equal(report.codeOutside, 0, `${at}: code blocks stay inside the viewport`)
      assert.equal(report.codeScrollable, true, `${at}: code blocks scroll horizontally`)
      assert.ok(report.tableWraps >= 4, `${at}: tables rendered`)
      assert.equal(report.tableOutside, 0, `${at}: table wrappers stay inside the viewport`)
      assert.equal(report.tablesWrapped, true, `${at}: every table sits in a .table-wrap`)
      assert.deepEqual(page.consoleErrors, [], `${at}: zero console errors`)
      assert.deepEqual(page.pageErrors, [], `${at}: zero uncaught page errors`)
    } finally {
      await page.close()
    }
  }
})
