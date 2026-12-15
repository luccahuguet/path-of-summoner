import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  armyShockMultiplier,
  calculateArmy,
  calculateArmyCapacity,
  calculateArmyHits,
  calculateArmyMetrics,
  hasNativeLightningHit,
  minionActionTiming,
  minionFiringUptime,
  unitEnablesShock,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { spectreCoverageWarnings, unearthedRunecasterCoverageWarning } from './src/minion-delivery.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal, normalizeMinionPlanning, reservationEfficiency } from './src/minion-planning.ts'
import { evaluateMinionCandidate } from './src/minion-search.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { encodeXmlToPobCode, exportLineupToPobCode, importPobCode, parseSimpleXml, pobSkillMappings } from './src/pob-code.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

// Fixtures from REFERENCES.md "Unearthed Runecaster Spectre (pos-t206.6, checked 2026-12-12)", pinned PoB2 1.0.0 commit dcfa74d1.
// Hand-computed from CalcTools.lua spell effectiveness and Misc.lua monsterAllyLifeTable, independently of minion-budget.ts:
//   E(a) = 3.885209 * 2.5 * (1 + 0.1 * (a - 1)) * 1.0175^(a - 1), Fire [round(0.4*E), round(0.6*E)] * 1.25 + Cold [round(0.4*E), round(0.6*E)] * 1.25.
//   Gem 7  (actor 14): E = 27.991725 -> [11, 17] * 1.25 = [13.75, 21.25] Fire + [13.75, 21.25] Cold (mean 17.5 each, total 35), Life floor(565 * 1.3) = 734.
//   Gem 10 (actor 20): E = 39.165740 -> [16, 23] * 1.25 = [20, 28.75] Fire + [20, 28.75] Cold (mean 24.375 each, total 48.75), Life floor(886 * 1.3) = 1151.
//   Gem 20 (actor 40): E = 93.625203 -> [37, 56] * 1.25 = [46.25, 70] Fire + [46.25, 70] Cold (mean 58.125 each, total 116.25), Life floor(2490 * 1.3) = 3237.
const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const assumptions = { ...research.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1, ranged_firing_uptime: 1, lightning_firing_uptime: 1, pack_targets: 1 }
const unit = (level, quality = 0, supports = [], extra = {}) => ({
  name: 'Unearthed Runecaster',
  count: 1,
  effective_level: level,
  quality,
  spectre: true,
  damage_profile: 'unearthed_runecaster',
  supports,
  base_spirit: [60, 60],
  role: 'test',
  ...extra,
})
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-8, `${label} ${a} != ${b}`)
const nearRange = (actual, expected, label) => actual.forEach((value, i) => near(value, expected[i], label))
const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))

const legalSupports = [
  'Armour Demolisher I',
  'Armour Demolisher II',
  'Brutality I',
  'Brutality II',
  'Cold Attunement',
  'Controlled Destruction',
  'Corrosion',
  'Deadly Poison I',
  'Deadly Poison II',
  'Deep Freeze',
  'Elemental Army',
  'Elemental Penetration',
  'Escalating Poison',
  'Feeding Frenzy I',
  'Feeding Frenzy II',
  'Fire Attunement',
  'Heft',
  'Last Gasp',
  'Lightning Attunement',
  'Meat Shield I',
  'Meat Shield II',
  'Minion Mastery',
  'Multishot I',
  'Multishot II',
  'Muster',
  'Pierce I',
  'Pierce II',
  'Rapid Casting I',
  'Rapid Casting II',
  'Swift Affliction I',
  'Swift Affliction II',
]

test('Unearthed Runecaster Basic Spell estimate matches hand-computed pinned fixtures at gem levels 7, 10 and 20', () => {
  for (const [level, halfHit, life] of [
    [7, [13.75, 21.25], 734],
    [10, [20, 28.75], 1151],
    [20, [46.25, 70], 3237],
  ]) {
    for (const quality of [0, 20]) {
      const hits = calculateArmyHits([unit(level, quality)], NaN, assumptions, {})
      assert.equal(hits.length, 1, 'Basic Spell component only (Rune Blast unscored)')
      assert.equal(hits[0].component, 'Basic Spell (Rune Blast unscored)')
      assert.equal(hits[0].packTargets, 1)
      assert.equal(hits[0].freezeMultiplier, 1, 'Standard 1.0x Cold-hit Freeze buildup (no Frost Mage 2x bonus)')
      const scale = 1 + quality / 100
      const scaledHalf = halfHit.map(v => v * scale)
      nearRange(hits[0].nonCritical.raw.cold, scaledHalf, `cold L${level} q${quality}`)
      nearRange(hits[0].nonCritical.raw.fire, scaledHalf, `fire L${level} q${quality}`)
      assert.deepEqual([hits[0].nonCritical.raw.physical, hits[0].nonCritical.raw.lightning], [[0, 0], [0, 0]])
      near(hits[0].nonCritical.rate, 0.95 / 1.33, `noncrit rate L${level}`)
      near(hits[0].critical.rate, 0.05 / 1.33, `crit rate L${level}`)
      const halfMean = (halfHit[0] + halfHit[1]) / 2 * scale
      const expectedTotalDps = 2 * halfMean * 1.05 / 1.33
      const expectedColdDps = halfMean * 1.05 / 1.33
      const metrics = calculateArmyMetrics([unit(level, quality)], NaN, assumptions, {})
      near(metrics.damage.singleTarget, expectedTotalDps, `boss DPS L${level} q${quality}`)
      near(metrics.damage.multipleMobs, expectedTotalDps, `pack DPS L${level} q${quality}`)
      near(metrics.freezePressure.singleTarget, expectedColdDps, `boss Freeze pressure L${level} q${quality}`)
      near(metrics.freezePressure.multipleMobs, expectedColdDps, `pack Freeze pressure L${level} q${quality}`)
    }
    assert.equal(calculateArmyCapacity([unit(level)], NaN, assumptions, {}).raw, life, `native Life L${level} (1.3x)`)
  }

  // Rapid Casting I (+15% cast speed) and Controlled Destruction (30% more spell hit, 0% crit).
  near(minionActionTiming('unearthed_runecaster', []).rate, 1 / 1.33)
  near(minionActionTiming('unearthed_runecaster', ['Rapid Casting I']).rate, 1.15 / 1.33)
  const supported = calculateArmyMetrics([unit(20, 0, ['Rapid Casting I', 'Controlled Destruction'])], NaN, assumptions, {})
  near(supported.damage.singleTarget, 116.25 * 1.3 * 1.15 / 1.33, 'Rapid Casting I + Controlled Destruction at L20')
  near(supported.freezePressure.singleTarget, 58.125 * 1.3 * 1.15 / 1.33, 'Cold Freeze scales with Rapid Casting I + Controlled Destruction')

  // Cold Attunement adds 25% of pre-support total (Fire+Cold) as Cold and halves Fire.
  const coldAttuned = calculateArmyHits([unit(20, 0, ['Cold Attunement'])], NaN, assumptions, {})
  nearRange(coldAttuned[0].nonCritical.raw.cold, [46.25 + 92.5 * 0.25, 70 + 140 * 0.25], 'Cold Attunement adds 25% of total as Cold')
  nearRange(coldAttuned[0].nonCritical.raw.fire, [46.25 * 0.5, 70 * 0.5], 'Cold Attunement halves Fire')

  // Does NOT enable native Lightning Shock.
  assert.equal(hasNativeLightningHit('unearthed_runecaster'), false)
  assert.equal(unitEnablesShock(unit(20), { ...assumptions, shock_uptime: 0.5 }), false)
  near(armyShockMultiplier([unit(20)], { ...assumptions, shock_uptime: 0.5 }), 1)
  near(armyShockMultiplier([unit(20, 0, ['Lightning Attunement'])], { ...assumptions, shock_uptime: 0.5 }), 1)

  // Ranged firing uptime governs Unearthed Runecaster, not melee or Lightning Wraith uptime.
  near(minionFiringUptime('unearthed_runecaster', { ...assumptions, ranged_firing_uptime: 0.6, warrior_attack_uptime: 0.2, lightning_firing_uptime: 0.1 }), 0.6)

  // Shared Spectre effective level fallback.
  const shared = calculateArmyHits([unit(undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {})
  nearRange(shared[0].nonCritical.raw.cold, [20, 28.75], 'shared Spectre level Cold')
  nearRange(shared[0].nonCritical.raw.fire, [20, 28.75], 'shared Spectre level Fire')
  assert.equal(calculateArmyCapacity([unit(undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {}).raw, 1151)
})

test('Unearthed Runecaster Multishot II and Pierce I match straight-line projectile conventions without single-target shotgunning', () => {
  const baseL20 = 116.25 * 1.05 / 1.33
  const baseColdL20 = 58.125 * 1.05 / 1.33

  // Multishot II: x0.8 cast speed and x0.75 damage on single target (0.6x single-target DPS, zero shotgunning),
  // and min(3, pack_targets) distinct pack targets.
  near(minionActionTiming('unearthed_runecaster', ['Multishot II']).rate, 0.8 / 1.33)
  const multiPack3 = calculateArmyMetrics([unit(20, 0, ['Multishot II'])], NaN, { ...assumptions, pack_targets: 3 }, {})
  near(multiPack3.damage.singleTarget, baseL20 * 0.75 * 0.8, 'Multishot II single-target penalty without shotgunning')
  near(multiPack3.damage.multipleMobs, baseL20 * 0.75 * 0.8 * 3, 'Multishot II hits 3 distinct pack targets')
  near(multiPack3.freezePressure.singleTarget, baseColdL20 * 0.75 * 0.8, 'Multishot II single-target Freeze')
  near(multiPack3.freezePressure.multipleMobs, baseColdL20 * 0.75 * 0.8 * 3, 'Multishot II pack Freeze across 3 targets')

  // Pack with 2 targets caps Multishot II primary targets at 2.
  const multiPack2 = calculateArmyHits([unit(20, 0, ['Multishot II'])], NaN, { ...assumptions, pack_targets: 2 }, {})
  assert.equal(multiPack2.length, 1)
  assert.equal(multiPack2[0].packTargets, 2)

  // Pierce I without pierce_followthrough grants no extra pack component.
  const pierceOff = calculateArmyHits([unit(20, 0, ['Pierce I'])], NaN, { ...assumptions, pack_targets: 3, pierce_followthrough: false }, {})
  assert.equal(pierceOff.length, 1)
  assert.equal(pierceOff[0].packTargets, 1)

  // Pierce I with pierce_followthrough adds a packOnly follow-up at 20% less damage (alias Pierce also works).
  for (const name of ['Pierce I', 'Pierce']) {
    const pierceOn = calculateArmyHits([unit(20, 0, [name])], NaN, { ...assumptions, pack_targets: 3, pierce_followthrough: true }, {})
    assert.equal(pierceOn.length, 2)
    assert.equal(pierceOn[0].packTargets, 1)
    assert.equal(pierceOn[1].component, 'Basic Spell after Pierce')
    assert.equal(pierceOn[1].packOnly, true)
    assert.equal(pierceOn[1].packTargets, 1)
    assert.equal(pierceOn[1].freezeMultiplier, 1)
    const metrics = calculateArmyMetrics([unit(20, 0, [name])], NaN, { ...assumptions, pack_targets: 3, pierce_followthrough: true }, {})
    near(metrics.damage.singleTarget, baseL20, `${name} leaves boss DPS unchanged`)
    near(metrics.damage.multipleMobs, baseL20 * 1.8, `${name} adds 0.8x pack follow-through`)
    near(metrics.freezePressure.multipleMobs, baseColdL20 * 1.8, `${name} adds 0.8x pack Cold Freeze follow-through`)
  }

  // Multishot II + Pierce I on 5 pack targets: 3 primary + 2 remaining pierced targets.
  const multiPierce = calculateArmyHits([unit(20, 0, ['Multishot II', 'Pierce I'])], NaN, { ...assumptions, pack_targets: 5, pierce_followthrough: true }, {})
  assert.equal(multiPierce.length, 2)
  assert.equal(multiPierce[0].packTargets, 3)
  assert.equal(multiPierce[1].packTargets, 2)
  assert.equal(multiPierce[1].packOnly, true)
  const mpMetrics = calculateArmyMetrics([unit(20, 0, ['Multishot II', 'Pierce I'])], NaN, { ...assumptions, pack_targets: 5, pierce_followthrough: true }, {})
  near(mpMetrics.damage.singleTarget, baseL20 * 0.75 * 0.8, 'Multishot II + Pierce I single target')
  near(mpMetrics.damage.multipleMobs, baseL20 * 0.75 * 0.8 * (3 + 2 * 0.8), 'Multishot II + Pierce I 5-target pack')
})

test('Unearthed Runecaster catalog metadata, opt-in default, reservation, Muster shared type and illegal support guards', () => {
  const skill = research.planning_catalog.skills.find(s => s.id === 'unearthed-runecaster')
  assert.ok(skill)
  assert.equal(skill.name, 'Unearthed Runecaster')
  assert.equal(skill.gem, 'Bind Spectre')
  assert.equal(skill.species, 'Unearthed Runecaster')
  assert.equal(skill.reviving_type, 'spectre')
  assert.equal(skill.default_included, false)
  assert.equal(skill.min_cut_level, 7)
  assert.ok(skill.tags.includes('undead'))
  assert.ok(skill.tags.includes('spell'))
  assert.ok(skill.tags.includes('projectile'))
  assert.ok(skill.tags.includes('fire'))
  assert.ok(skill.tags.includes('cold'))
  assert.ok(!skill.tags.includes('area'))
  assert.deepEqual(
    { scope: skill.reservation.scope, levels: skill.reservation.levels, costs: skill.reservation.costs, constant: skill.reservation.constant, source: skill.reservation.source },
    { scope: 'undead', levels: [1, 40], costs: null, constant: [60, 60], source: 'spectres' },
  )
  assert.ok(skill.reservation.evidence, 'Unearthed Runecaster carries explicit pre-1.0 reservation provenance')
  assert.equal(skill.delivery.actor, 'Metadata/Monsters/LeagueExpeditionNew/MercurialArmour/MercurialArmourCaster')
  assert.equal(skill.delivery.skill, 'MPSMercurialCasterEnrage')
  assert.equal(skill.delivery.values.base_interval_seconds.value, 1.33)
  assert.equal(skill.delivery.values.actor_range_units.value, 14)

  const catalogLegal = research.planning_catalog.supports.filter(s => s.compatible_groups.includes('unearthed-runecaster')).map(s => s.name).sort()
  assert.deepEqual(catalogLegal, legalSupports)
  assert.equal(catalogLegal.length, 31)

  // Coverage warning covers all required disclosures and contains zero semicolons.
  assert.equal(spectreCoverageWarnings['unearthed-runecaster'], unearthedRunecasterCoverageWarning)
  assert.ok(!unearthedRunecasterCoverageWarning.includes(';'))
  assert.match(unearthedRunecasterCoverageWarning, /Basic Spell/)
  assert.match(unearthedRunecasterCoverageWarning, /1\.33 s/)
  assert.match(unearthedRunecasterCoverageWarning, /Rune Blast/)
  assert.match(unearthedRunecasterCoverageWarning, /Spirit 60/)

  // Bones of Ullr applies, Custom base Spirit overrides, locked below level 7, off by default at level 20.
  const { snapshot } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 10, spirit: 200, bones_of_ullr_efficiency_percent: 25, groups: { 'unearthed-runecaster': { summoned: true } } },
  })
  const group = snapshot.groups.find(g => g.id === 'unearthed-runecaster')
  assert.equal(group.eligible, true)
  assert.equal(group.inputs.summoned.value, true)
  assert.deepEqual(group.inputs.baseSpirit.value, [60, 60])
  assert.equal(reservationEfficiency(group.skill, snapshot.resources.reservationModifiers), 25)
  assert.equal(calculateArmy([{ name: 'unearthed-runecaster', count: 1, base_spirit: [60, 60], role: 'test' }], 25).max, 48)
  const customSpirit = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 10, spirit: 200, groups: { 'unearthed-runecaster': { summoned: true, base_spirit: [45, 45] } } },
  })
  assert.deepEqual(customSpirit.snapshot.groups.find(g => g.id === 'unearthed-runecaster').inputs.baseSpirit.value, [45, 45])
  assert.equal(calculateArmy([{ name: 'unearthed-runecaster', count: 2, base_spirit: [45, 45], role: 'test' }], 0).max, 90)
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 6, groups: { 'unearthed-runecaster': { summoned: true } } } }).snapshot.groups.find(g => g.id === 'unearthed-runecaster').eligible, false)
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 20 } }).snapshot.groups.find(g => g.id === 'unearthed-runecaster').inputs.summoned.value, false)

  // Illegal supports are rejected in both calculateArmyHits and evaluateMinionCandidate.
  assert.throws(() => calculateArmyHits([unit(20, 0, ['Magnified Area I'])], NaN, assumptions, {}), /Unearthed Runecaster Basic Spell profile/)
  const { snapshot: wideSnap, assumptions: wideAssumptions } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups: onlyGroups(['unearthed-runecaster', 'vaal-guard', 'frost-wraith']) },
  })
  for (const illegal of ['Magnified Area I', 'Heavy Swing', 'Elemental Armament II', 'Maim', 'Loyalty', 'Rage I', 'Rapid Attacks I']) {
    const rejected = evaluateMinionCandidate(wideSnap, wideAssumptions, [{ group: 'unearthed-runecaster', count: 1, supports: [illegal] }])
    assert.equal(rejected.candidate, null, `${illegal} rejected on unearthed-runecaster`)
    assert.ok(rejected.reasons.includes('Incompatible support: unearthed-runecaster'), `${illegal}: ${rejected.reasons}`)
  }

  // Muster counts Unearthed Runecaster + other Spectres as one shared `spectre` reviving type (1.07), alive or dead.
  for (const presence of [{ present: 1, acting: 1 }, { present: 0, acting: 0 }]) {
    const groups = {
      ...onlyGroups(['unearthed-runecaster', 'vaal-guard', 'frost-wraith']),
      'unearthed-runecaster': { summoned: true, presence },
    }
    const { snapshot: mSnap, assumptions: mAssumptions } = prepareMinionComparison(journal, research, {
      overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups },
    })
    const mixed = evaluateMusterCandidate(mSnap, mAssumptions, [
      { group: 'unearthed-runecaster', count: 1, supports: ['Muster', 'Rapid Casting I'] },
      { group: 'vaal-guard', count: 1, supports: ['Muster', 'Heft'] },
      { group: 'frost-wraith', count: 1, supports: ['Muster', 'Meat Shield I'] },
    ]).candidate
    assert.ok(mixed)
    assert.deepEqual(mixed.revivingTypes, ['spectre'])
    near(mixed.scenario.multiplier, 1.07, `shared spectre Muster type at presence ${presence.present}`)
  }

  // Ranks cleanly through shared comparison with only legal supports.
  const ranked = compareMinionOptions(journal, research, {
    overrides: { effective_level: 12, spirit: 120, support_sockets: 2, groups: onlyGroups(['unearthed-runecaster']) },
  })
  assert.ok(ranked.rows.length > 0)
  for (const row of ranked.rows) for (const allocation of row.candidate.allocations) {
    assert.equal(allocation.group, 'unearthed-runecaster')
    assert.ok(allocation.supports.every(name => legalSupports.includes(name)), `legal supports only: ${allocation.supports}`)
  }
})

test('share links, PoB2 codec, GGG .build export and calculation trace cover Unearthed Runecaster', async () => {
  // Share link round-trip; old links leave unearthed-runecaster off.
  const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  const old = encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, effective_level: 20 } })
  assert.ok(!old.includes('unearthed-runecaster'))
  const decodedOld = decodeShareUrl(old, research)
  assert.equal(decodedOld.error, undefined)
  assert.equal(
    prepareMinionComparison(journal, research, { overrides: decodedOld.state.overrides }).snapshot.groups.find(g => g.id === 'unearthed-runecaster').inputs.summoned.value,
    false,
  )
  for (const [groups, pattern] of [
    [{ 'unearthed-runecaster': { summoned: true } }, /on=[^&]*unearthed-runecaster/],
    [{ 'unearthed-runecaster': { summoned: true, base_spirit: [45, 45], effective_level: 18 } }, /groups=/],
  ]) {
    const state = { ...base, overrides: { ...publicDefaultInputs, effective_level: 14, groups: { ...publicDefaultInputs.groups, ...groups } } }
    const query = encodeShareUrl(state)
    assert.match(query, pattern)
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined, query)
    assert.deepEqual(decoded.state, { ...state, overrides: canonicalShareOverrides(state.overrides) })
    assert.equal(encodeShareUrl(decoded.state), query)
  }

  // PoB2 round-trip via exact Metadata/Monsters/LeagueExpeditionNew/MercurialArmour/MercurialArmourCaster ID.
  const mapping = pobSkillMappings.find(m => m.groupId === 'unearthed-runecaster')
  assert.deepEqual(mapping, {
    groupId: 'unearthed-runecaster',
    skillId: 'SummonSpectrePlayer',
    gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre',
    variantId: 'SummonSpectre',
    nameSpec: 'Spectre: Unearthed Runecaster',
    skillMinion: 'Metadata/Monsters/LeagueExpeditionNew/MercurialArmour/MercurialArmourCaster',
  })
  const pobCode = await exportLineupToPobCode({
    spirit: 220,
    commonLevel: 14,
    quality: 20,
    allocations: [
      { group: 'unearthed-runecaster', count: 2, level: 14, quality: 20, supports: ['Cold Attunement', 'Rapid Casting I', 'Multishot II', 'Pierce I'] },
    ],
  })
  const imported = await importPobCode(pobCode, research)
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.sandboxRows.find(r => r.group === 'unearthed-runecaster'), {
    group: 'unearthed-runecaster',
    count: 2,
    supports: ['Cold Attunement', 'Rapid Casting I', 'Multishot II', 'Pierce I'],
  })

  // Uniquely named Spectre in dcfa74d1 Spectres.lua also resolves by nameSpec fallback when skillMinion is absent.
  const nameOnlyXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build targetVersion="0_1"><PlayerStat stat="Spirit" value="150"/></Build>
  <Skills activeSkillSet="1">
    <Skill enabled="true">
      <Gem nameSpec="Spectre: Unearthed Runecaster" skillId="SummonSpectrePlayer" gemId="Metadata/Items/Gems/SkillGemSummonSpectre" variantId="SummonSpectre" level="10" quality="0" enabled="true" count="1"/>
    </Skill>
  </Skills>
</PathOfBuilding2>`
  assert.ok(parseSimpleXml(nameOnlyXml))
  const nameOnlyImport = await importPobCode(await encodeXmlToPobCode(nameOnlyXml), research)
  assert.equal(nameOnlyImport.ok, true)
  assert.equal(nameOnlyImport.sandboxRows.find(r => r.group === 'unearthed-runecaster')?.count, 1)

  // GGG .build export writes Bind Spectre gem ID with Unearthed Runecaster species in additional_text.
  const snapshot = normalizeMinionPlanning(journal, research, {
    spirit: 200,
    effective_level: 14,
    quality: 20,
    groups: { 'unearthed-runecaster': { summoned: true } },
  })
  const exportedBuild = exportGggBuild(
    {
      allocations: [{ group: 'unearthed-runecaster', count: 2, level: 14, quality: 20, supports: ['Cold Attunement', 'Multishot II'] }],
    },
    { snapshot, commonLevel: 14, spiritBudget: 200 },
  )
  assert.equal(exportedBuild.build.skills.length, 1)
  assert.equal(exportedBuild.build.skills[0].id, 'Metadata/Items/Gems/SkillGemSummonSpectre')
  assert.equal(exportedBuild.build.skills[0].additional_text, 'Unearthed Runecaster · 2x · Gem level 14 · 20% quality')
  assert.ok(!exportedBuild.json.includes(';'), 'GGG .build export contains zero semicolons')

  // Calculation trace matches exact metrics/scores and tags the unsourced Basic Spell assumption.
  const result = compareMinionOptions(journal, research, {
    overrides: { effective_level: 20, spirit: 220, support_sockets: 2, groups: onlyGroups(['unearthed-runecaster', 'warrior']) },
  })
  const custom = compareCustomArmy(result, [{ group: 'unearthed-runecaster', count: 1, supports: ['Rapid Casting I', 'Controlled Destruction'] }])
  assert.equal(custom.status, 'feasible')
  const trace = traceLineup(result, custom.candidate)
  assert.deepEqual(trace.metrics, custom.candidate.metrics)
  assert.equal(trace.scores.fitScore, custom.fitScore)
  const sections = traceSections(result, custom.candidate, trace)
  assert.ok(!JSON.stringify(sections).includes(';'), 'Trace copy has no semicolons')
  assert.ok(!compactTraceLines(result, custom.candidate, 1, 'URC').join('\n').includes(';'))
  const casterSection = sections[0].sections.find(s => s.title.endsWith('Unearthed Runecaster'))
  assert.ok(casterSection)
  const spellSection = casterSection.sections.find(s => s.title === 'Basic Spell (Rune Blast unscored)')
  assert.ok(spellSection)
  const baseLine = spellSection.lines.find(l => l.label.startsWith('Base hit at gem level 20'))
  assert.equal(baseLine.sources[0].kind, 'Assumption')
  assert.equal(baseLine.sources[0].title, '1.0 Spectre Basic Spell estimate')
  assert.equal(baseLine.sources[0].confidence, 'low')
  assert.match(baseLine.sources[0].note, /Rune Blast/)
  assert.match(baseLine.sources[0].note, /1\.33 s/)
  const actionLine = spellSection.lines.find(l => l.label === 'Base action time')
  assert.ok(actionLine.sources.some(s => s.title === '1.0 Spectre Basic Spell estimate'), 'Base action time tags the unscored-rotation assumption')
  const sources = collectTraceSources(sections)
  assert.ok(sources.some(({ source }) => source.title === '1.0 Spectre Basic Spell estimate'))
})
