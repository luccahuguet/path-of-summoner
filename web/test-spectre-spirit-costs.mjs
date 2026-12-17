import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { extractMarkdownHeadingSlugs } from './src/catalog-overlay.ts'
import { calculateArmy } from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { spectreCoverageWarnings } from './src/minion-delivery.ts'
import {
  createDefaultPlanningJournal,
  formatGroupSpiritBadge,
  formatSpectreBindLocation,
  normalizeMinionPlanning,
  reservationGroupSummary,
  validatePlanningCatalog,
} from './src/minion-planning.ts'
import { collectTraceSources, traceLineup, traceSections } from './src/minion-trace.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'

const research = loadResolvedMinionCatalog()
const enabledFixture = structuredClone(research)
delete enabledFixture.planning_catalog.skills.find(skill => skill.id === 'powered-zealot').disabled_reason

test('modeled Spectres have sourced 1.0 bind locations and stable labels', () => {
  const spectres = research.planning_catalog.skills.filter(skill => skill.species !== null)
  const labels = Object.fromEntries(spectres.map(({ id, bind_location: location }) => {
    assert.ok(location, id)
    assert.ok(['https:', 'http:'].includes(new URL(location.source).protocol), id)
    assert.ok(location.act === null || Number.isInteger(location.act) && location.act >= 1 && location.act <= 6, id)
    assert.ok(location.area.trim(), id)
    const label = formatSpectreBindLocation(location)
    assert.doesNotMatch(label, /;/, id)
    return [id, label]
  }))
  assert.deepEqual(labels, {
    'frost-wraith': 'Bind in Act 1 · Cemetery of the Eternals',
    'lightning-wraith': 'Bind in Act 1 · Mausoleum of the Praetor',
    'vaal-guard': 'Bind in Act 3 · Utzaal',
    'gargantuan-wasp': 'Bind in Act 4 · Arastas',
    'plague-harvester': 'Bind in Act 2 · Mawdun Quarry',
    'powered-zealot': 'Bind in Maps',
    'unearthed-runecaster': 'Bind in Act 1 · Lost Catacombs (Expedition)',
    'faridun-impaler': 'Bind in Act 2 · The Spires of Deshar',
    'forgotten-stag': 'Bind in Act 5 · Eternal Pantheon',
  })
  assert.equal(formatSpectreBindLocation(null), null)
  assert.equal(formatSpectreBindLocation(undefined), null)
})

test('catalog rejects malformed bind locations and accepts explicit unknowns', () => {
  const catalog = structuredClone(research.planning_catalog)
  const skill = catalog.skills.find(skill => skill.id === 'vaal-guard')
  const known = skill.bind_location
  for (const invalid of [{ act: 0 }, { act: 7 }, { act: 2.5 }, { act: undefined }, { area: ' ' }, { confidence: 'certain' },
    { source: '' }, { source: 'https://' }, { source: 'https://[broken' }, { source: 'example.org' }, { source: 'javascript:void(0)' }]) {
    skill.bind_location = { ...known, ...invalid }
    assert.throws(() => validatePlanningCatalog(catalog), /vaal-guard bind_location/)
  }
  skill.bind_location = null
  assert.doesNotThrow(() => validatePlanningCatalog(catalog))
})

const journal = createDefaultPlanningJournal()
const ghazzyVideoUrl = 'https://youtu.be/_sgbRRJrWIw'
const expectedAnchor = 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14'
const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))

test('all 9 modeled Bind Spectres have exact 1.0 creator-observation or retained pre-1.0 default Spirit costs and provenance', () => {
  const expected = [
    ['frost-wraith', 59, 'spectres', false],
    ['lightning-wraith', 71, 'spectres', false],
    ['vaal-guard', 32, 'ghazzy_10_spectres', true],
    ['gargantuan-wasp', 84, 'spectres', false],
    ['plague-harvester', 60, 'ghazzy_10_spectres', true],
    ['powered-zealot', 55, 'spectres', false],
    ['unearthed-runecaster', 60, 'spectres', false],
    ['faridun-impaler', 67, 'spectres', false],
    ['forgotten-stag', 65, 'ghazzy_10_spectres', true],
  ]

  const spectres = research.planning_catalog.skills.filter(s => s.species !== null)
  assert.equal(spectres.length, 9, 'Catalog has exactly 9 modeled Bind Spectre species')
  assert.equal(research.planning_catalog.source.files.ghazzy_10_spectres, ghazzyVideoUrl)

  for (const [id, cost, sourceKey, isCreatorObs] of expected) {
    const skill = research.planning_catalog.skills.find(s => s.id === id)
    assert.ok(skill, `Expected Spectre ${id}`)
    assert.deepEqual(skill.reservation.constant, [cost, cost], `${id} default base Spirit`)
    assert.equal(skill.reservation.source, sourceKey, `${id} reservation.source`)
    assert.ok(skill.reservation.evidence, `${id} has explicit reservation.evidence`)
    assert.equal(skill.reservation.evidence.confidence, 'low', `${id} evidence confidence stays within valid schema`)
    assert.ok(!skill.reservation.evidence.note.includes(';'), `${id} reservation evidence note has no semicolons`)
    if (isCreatorObs) {
      assert.equal(skill.reservation.evidence.source, ghazzyVideoUrl)
      assert.match(skill.reservation.evidence.patch, /2026-12-13/)
      assert.match(skill.reservation.evidence.note, /GhazzyTV/i)
      assert.match(skill.reservation.evidence.note, /base Spirit or build-reduced Spirit is unknown/i)
      assert.match(skill.reservation.evidence.note, /Custom base Spirit/i)
    } else {
      assert.match(skill.reservation.evidence.source, /Spectres\.lua$/)
      assert.match(skill.reservation.evidence.patch, /pre-1\.0/i)
      assert.match(skill.reservation.evidence.note, /pre-1\.0/i)
      assert.match(skill.reservation.evidence.note, /35%/)
      assert.match(skill.reservation.evidence.note, /Custom base Spirit/i)
    }
  }

  // Verify raw data/minions.yml uses explicit $ref + override anchored to REFERENCES.md for both adopted species.
  const rawCatalog = parse(readFileSync(new URL('../data/minions.yml', import.meta.url), 'utf8'))
  const refsText = readFileSync(new URL('../REFERENCES.md', import.meta.url), 'utf8')
  const slugs = extractMarkdownHeadingSlugs(refsText)
  assert.ok(slugs.has(expectedAnchor), `REFERENCES.md defines heading anchor #${expectedAnchor}`)
  for (const [id, value] of [['vaal-guard', 32], ['plague-harvester', 60], ['forgotten-stag', 65]]) {
    const rawSkill = rawCatalog.planning_catalog.skills.find(s => s.id === id)
    assert.equal(rawSkill.reservation.constant.length, 2)
    for (const entry of rawSkill.reservation.constant) {
      assert.equal(entry.$ref, `actors.${id}.pob_pre10_spectre_reservation`)
      assert.equal(entry.override.value, value)
      assert.equal(entry.override.references, `REFERENCES.md#${expectedAnchor}`)
    }
  }

  // Verify budget_note and limits explicitly name creator observations and pre-1.0 retention with zero semicolons.
  assert.ok(!research.budget_note.includes(';'))
  assert.match(research.budget_note, /GhazzyTV/)
  assert.match(research.budget_note, /https:\/\/youtu\.be\/_sgbRRJrWIw/)
  assert.match(research.budget_note, /Vaal Guard \(32\)/)
  assert.match(research.budget_note, /Plague Harvester \(60\)/)
  assert.match(research.budget_note, /Forgotten Stag is hidden while we model its Corrupted Blood spread\. The retained GhazzyTV 1\.0 Spirit observation is 65\./)
  assert.match(research.budget_note, /Powered Zealot is hidden while we fix its Spark damage model\. Its pre-1\.0 Spirit estimate is 55\./)
  assert.match(research.budget_note, /pre-1\.0/)
})

test('custom base_spirit overrides Vaal Guard (32) and Plague Harvester (60), applies efficiency, and round-trips via share URL', () => {
  const defaultSnap = normalizeMinionPlanning(journal, enabledFixture, {
    spirit: 300,
    effective_level: 10,
    groups: { 'vaal-guard': { summoned: true }, 'plague-harvester': { summoned: true }, 'powered-zealot': { summoned: true } },
  })
  const vgDefault = defaultSnap.groups.find(g => g.id === 'vaal-guard')
  const phDefault = defaultSnap.groups.find(g => g.id === 'plague-harvester')
  const pzDefault = defaultSnap.groups.find(g => g.id === 'powered-zealot')
  assert.equal(formatGroupSpiritBadge(defaultSnap, vgDefault), '32 Spirit · max 9')
  assert.equal(formatGroupSpiritBadge(defaultSnap, phDefault), '60 Spirit · max 5')
  assert.equal(formatGroupSpiritBadge(defaultSnap, pzDefault), '55 Spirit · max 5')
  assert.match(reservationGroupSummary(defaultSnap, vgDefault), /32 Spirit per paid allocation/)
  assert.match(reservationGroupSummary(defaultSnap, phDefault), /60 Spirit per paid allocation/)

  // Bones of Ullr 25% stacks cleanly on top of creator-observation defaults: round(32 / 1.25) = 26, round(60 / 1.25) = 48.
  assert.equal(calculateArmy([{ name: 'Vaal Guard', count: 1, base_spirit: [32, 32], role: 'test' }], 25).max, 26)
  assert.equal(calculateArmy([{ name: 'Plague Harvester', count: 1, base_spirit: [60, 60], role: 'test' }], 25).max, 48)

  // Custom base_spirit replaces default 32/60 and round-trips through share URL cleanly.
  const customOverrides = {
    ...publicDefaultInputs,
    spirit: 300,
    effective_level: 14,
    groups: {
      ...publicDefaultInputs.groups,
      'vaal-guard': { summoned: true, base_spirit: [44, 44] },
      'plague-harvester': { summoned: true, base_spirit: [72, 72] },
    },
  }
  const customSnap = normalizeMinionPlanning(journal, research, customOverrides)
  const vgCustom = customSnap.groups.find(g => g.id === 'vaal-guard')
  const phCustom = customSnap.groups.find(g => g.id === 'plague-harvester')
  assert.equal(vgCustom.hasCustomBaseSpirit, true)
  assert.deepEqual(vgCustom.inputs.baseSpirit.value, [44, 44])
  assert.equal(vgCustom.inputs.baseSpirit.evidence, undefined)
  assert.equal(formatGroupSpiritBadge(customSnap, vgCustom), '44 Spirit · max 6')
  assert.equal(phCustom.hasCustomBaseSpirit, true)
  assert.deepEqual(phCustom.inputs.baseSpirit.value, [72, 72])
  assert.equal(phCustom.inputs.baseSpirit.evidence, undefined)
  assert.equal(formatGroupSpiritBadge(customSnap, phCustom), '72 Spirit · max 4')

  const shareState = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false, overrides: customOverrides }
  const query = encodeShareUrl(shareState)
  const decoded = decodeShareUrl(query, research)
  assert.equal(decoded.error, undefined, query)
  assert.deepEqual(decoded.state, { ...shareState, overrides: canonicalShareOverrides(shareState.overrides) })
  assert.deepEqual(decoded.state.overrides.groups['vaal-guard'].base_spirit, [44, 44])
  assert.deepEqual(decoded.state.overrides.groups['plague-harvester'].base_spirit, [72, 72])
})

test('calculation trace and Super copy surface GhazzyTV 2026-12-13 provenance, pre-1.0 retention, and custom base_spirit override distinctly', () => {
  // Exercise the retained pre-1.0 Spirit trace with Powered Zealot re-enabled in the fixture.
  const result = compareMinionOptions(journal, enabledFixture, {
    overrides: {
      effective_level: 16,
      spirit: 240,
      support_sockets: 2,
      free_warriors_from_sceptre: 0,
      groups: onlyGroups(['vaal-guard', 'plague-harvester', 'powered-zealot']),
    },
  })
  assert.ok(result.rows.length > 0)
  const mixed = compareCustomArmy(result, [
    { group: 'vaal-guard', count: 1, supports: ['Brutality II'] },
    { group: 'plague-harvester', count: 1, supports: ['Heavy Swing'] },
    { group: 'powered-zealot', count: 1, supports: ['Controlled Destruction'] },
  ])
  assert.equal(mixed.status, 'feasible', mixed.reasons?.join(', '))
  const trace = traceLineup(result, mixed.candidate)
  const sections = traceSections(result, mixed.candidate, trace)
  assert.ok(!JSON.stringify(sections).includes(';'), 'Spectre trace contains zero semicolons')

  const findUnitLine = (titleSuffix, label) => {
    const unitSection = sections[0].sections.find(s => s.title.endsWith(titleSuffix))
    assert.ok(unitSection, `Expected trace section for ${titleSuffix}`)
    return unitSection.lines.find(l => l.label === label)
  }

  const vgSpiritLine = findUnitLine('Vaal Guard', 'Base Spirit')
  assert.ok(vgSpiritLine)
  assert.equal(vgSpiritLine.value, '32 (GhazzyTV 1.0 creator observation, 2026-12-13 · base vs build-reduced unknown)')
  assert.equal(vgSpiritLine.sources[0].kind, 'Assumption')
  assert.equal(vgSpiritLine.sources[0].source, ghazzyVideoUrl)
  assert.match(vgSpiritLine.sources[0].patch, /2026-12-13/)
  assert.match(vgSpiritLine.sources[0].note, /base Spirit or build-reduced Spirit is unknown/i)

  const phSpiritLine = findUnitLine('Plague Harvester', 'Base Spirit')
  assert.ok(phSpiritLine)
  assert.equal(phSpiritLine.value, '60 (GhazzyTV 1.0 creator observation, 2026-12-13 · base vs build-reduced unknown)')
  assert.equal(phSpiritLine.sources[0].kind, 'Assumption')
  assert.equal(phSpiritLine.sources[0].source, ghazzyVideoUrl)
  assert.match(phSpiritLine.sources[0].patch, /2026-12-13/)

  const pzSpiritLine = findUnitLine('Powered Zealot', 'Base Spirit')
  assert.ok(pzSpiritLine)
  assert.equal(pzSpiritLine.value, '55 (pre-1.0 PoB2 formula · unverified in 1.0.0)')
  assert.equal(pzSpiritLine.sources[0].kind, 'Assumption')
  assert.match(pzSpiritLine.sources[0].source, /Spectres\.lua$/)
  assert.match(pzSpiritLine.sources[0].note, /Chaos Zealot 34/)

  // Super copy on a Vaal Guard ranked lineup explicitly surfaces GhazzyTV URL, date, and unknown base vs build-reduced caveat in Section 5.
  const vgResult = compareMinionOptions(journal, research, {
    overrides: {
      effective_level: 16,
      spirit: 120,
      support_sockets: 2,
      free_warriors_from_sceptre: 0,
      groups: onlyGroups(['vaal-guard']),
    },
  })
  assert.ok(vgResult.rows.length > 0)
  const vgMd = buildSuperCopyMarkdown({ result: vgResult, rowIndex: 0, appCommit: 'abc1234' })
  assert.ok(!vgMd.includes(';'), 'Super copy for Vaal Guard contains zero semicolons')
  assert.ok(vgMd.includes('Base Spirit**: 32 (GhazzyTV 1.0 creator observation, 2026-12-13 · base vs build-reduced unknown)'))
  const vgSec5 = vgMd.slice(vgMd.indexOf('## 5. Assumptions, Evidence & Sources'))
  assert.ok(vgSec5.includes('Vaal Guard base Spirit (GhazzyTV 1.0 creator observation)'))
  assert.ok(vgSec5.includes(ghazzyVideoUrl))
  assert.ok(vgSec5.includes('2026-12-13'))
  assert.match(vgSec5, /base Spirit or build-reduced Spirit is unknown/i)
  assert.ok(spectreCoverageWarnings['vaal-guard'].includes('32') && !spectreCoverageWarnings['vaal-guard'].includes(';'))
  assert.ok(spectreCoverageWarnings['plague-harvester'].includes('60') && !spectreCoverageWarnings['plague-harvester'].includes(';'))

  // 2. When custom base_spirit overrides Vaal Guard (e.g. 40), trace & Super copy classify it as Your input and do NOT attribute it to GhazzyTV.
  const customVgResult = compareMinionOptions(journal, research, {
    overrides: {
      effective_level: 16,
      spirit: 120,
      support_sockets: 2,
      free_warriors_from_sceptre: 0,
      groups: {
        ...onlyGroups(['vaal-guard']),
        'vaal-guard': { summoned: true, base_spirit: [40, 40] },
      },
    },
  })
  assert.ok(customVgResult.rows.length > 0)
  const customTrace = traceLineup(customVgResult, customVgResult.rows[0].candidate)
  const customSections = traceSections(customVgResult, customVgResult.rows[0].candidate, customTrace)
  const customSources = collectTraceSources(customSections)
  const customSpiritSource = customSources.find(s => s.source.title === 'Vaal Guard base Spirit (custom override)')
  assert.ok(customSpiritSource, 'Custom override appears in trace sources')
  assert.equal(customSpiritSource.source.kind, 'Your input')
  assert.equal(customSources.some(s => s.source.source === ghazzyVideoUrl), false, 'Overridden Vaal Guard does not cite GhazzyTV video as active base Spirit source')

  const customMd = buildSuperCopyMarkdown({ result: customVgResult, rowIndex: 0, appCommit: 'abc1234' })
  assert.ok(!customMd.includes(';'))
  assert.ok(customMd.includes('Base Spirit**: 40 (custom override)'))
  const customYourInputs = customMd.slice(customMd.indexOf('### Your Inputs'), customMd.indexOf('### Modeling Assumptions'))
  assert.ok(customYourInputs.includes('Vaal Guard base Spirit (custom override)'), 'Custom override is grouped under Your Inputs in Section 5')
  const customModeling = customMd.slice(customMd.indexOf('### Modeling Assumptions'), customMd.indexOf('### Active Unscored Caveats & Scope Limits'))
  assert.ok(!customModeling.includes(ghazzyVideoUrl), 'Overridden Vaal Guard does not list GhazzyTV as an active Modeling Assumption')
})

test('validatePlanningCatalog keeps PoB2 commit pinning on existing source keys and limits external HTTPS exception to ghazzy_10_spectres', () => {
  const validClone = structuredClone(research.planning_catalog)
  validatePlanningCatalog(validClone)

  const tamperedSkills = structuredClone(research.planning_catalog)
  tamperedSkills.source.files.skills = 'https://example.com/unpinned-skills.lua'
  assert.throws(() => validatePlanningCatalog(tamperedSkills), /Invalid catalog sources/)

  const tamperedUnknown = structuredClone(research.planning_catalog)
  tamperedUnknown.source.files.unlisted_external = 'https://example.com/random'
  assert.throws(() => validatePlanningCatalog(tamperedUnknown), /Invalid catalog sources/)

  const tamperedGhazzy = structuredClone(research.planning_catalog)
  tamperedGhazzy.source.files.ghazzy_10_spectres = 'http://youtu.be/_sgbRRJrWIw'
  assert.throws(() => validatePlanningCatalog(tamperedGhazzy), /Invalid catalog sources/)
})
