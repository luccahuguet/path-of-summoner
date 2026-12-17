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
import { poweredZealotCoverageWarning, spectreCoverageWarnings } from './src/minion-delivery.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal, reservationEfficiency } from './src/minion-planning.ts'
import { evaluateMinionCandidate } from './src/minion-search.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { exportLineupToPobCode, importPobCode, parseSimpleXml, pobSkillMappings } from './src/pob-code.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

// Fixtures from REFERENCES.md "Powered Zealot Spectre (pos-t206.1, checked 2026-12-12)", pinned PoB2 1.0.0 commit dcfa74d1.
// Hand-computed from CalcTools.lua spell effectiveness and Misc.lua monsterAllyLifeTable, independently of minion-budget.ts:
//   E(a) = 3.885209 * 2.85 * (1 + 0.1 * (a - 1)) * 1.0175^(a - 1), Lightning [round(0.5*E), round(1.5*E)] * 1.25.
//   Gem 7 (actor 14): [16, 48] * 1.25 = [20, 60], mean 40, Life floor(565 * 1.15) = 649.
//   Gem 10 (actor 20): [22, 67] * 1.25 = [27.5, 83.75], mean 55.625, Life floor(886 * 1.15) = 1018.
//   Gem 20 (actor 40): [53, 160] * 1.25 = [66.25, 200], mean 133.125, Life floor(2490 * 1.15) = 2863.
const research = loadResolvedMinionCatalog()
// pos-h645 hides the live profile. Removing the flag in this fixture exercises the retained model.
delete research.planning_catalog.skills.find(skill => skill.id === 'powered-zealot').disabled_reason
const journal = defaultPublicJournal
const assumptions = { ...research.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1, ranged_firing_uptime: 1, lightning_firing_uptime: 1, pack_targets: 1 }
const unit = (level, quality = 0, supports = [], extra = {}) => ({
  name: 'Powered Zealot',
  count: 1,
  effective_level: level,
  quality,
  spectre: true,
  damage_profile: 'powered_zealot',
  supports,
  base_spirit: [55, 55],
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
  'Muster',
  'Rapid Casting I',
  'Rapid Casting II',
  'Swift Affliction I',
  'Swift Affliction II',
]

test('Powered Zealot single-Spark estimate matches hand-computed pinned fixtures at gem levels 7, 10 and 20', () => {
  for (const [level, baseHit, life] of [
    [7, [20, 60], 649],
    [10, [27.5, 83.75], 1018],
    [20, [66.25, 200], 2863],
  ]) {
    for (const quality of [0, 20]) {
      const hits = calculateArmyHits([unit(level, quality)], NaN, assumptions, {})
      assert.equal(hits.length, 1, 'Single Spark component only (no Spark Nova, Lightning Blast or basic attack)')
      assert.equal(hits[0].component, 'Spark (1 hit/cast estimate)')
      assert.equal(hits[0].packTargets, 1, 'Unsourced primary-target single-Spark assumption')
      const scale = 1 + quality / 100
      nearRange(hits[0].nonCritical.raw.lightning, baseHit.map(v => v * scale), `lightning L${level} q${quality}`)
      assert.deepEqual([hits[0].nonCritical.raw.physical, hits[0].nonCritical.raw.cold, hits[0].nonCritical.raw.fire], [[0, 0], [0, 0], [0, 0]])
      near(hits[0].nonCritical.rate, 0.93 / 1.2, `noncrit rate L${level}`)
      near(hits[0].critical.rate, 0.07 / 1.2, `crit rate L${level}`)
      const expectedDps = (baseHit[0] + baseHit[1]) / 2 * scale * 1.07 / 1.2
      const metrics = calculateArmyMetrics([unit(level, quality)], NaN, assumptions, {})
      near(metrics.damage.singleTarget, expectedDps, `boss DPS L${level} q${quality}`)
      near(metrics.damage.multipleMobs, expectedDps, `pack DPS L${level} q${quality}`)
    }
    assert.equal(calculateArmyCapacity([unit(level)], NaN, assumptions, {}).raw, life, `native Life L${level} (1.15x, ES not double-counted)`)
  }

  // Rapid Casting I (+15% cast speed) and Controlled Destruction (30% more spell hit, 0% crit).
  near(minionActionTiming('powered_zealot', []).rate, 1 / 1.2)
  near(minionActionTiming('powered_zealot', ['Rapid Casting I']).rate, 1.15 / 1.2)
  const supported = calculateArmyMetrics([unit(20, 0, ['Rapid Casting I', 'Controlled Destruction'])], NaN, assumptions, {})
  near(supported.damage.singleTarget, 133.125 * 1.3 * 1.15 / 1.2, 'Rapid Casting I + Controlled Destruction at L20')

  // Pack target count stays 1 across all formations and pack sizes (wandering Spark hits unmodeled).
  for (const formation of [{}, { pack_formation: 'compact' }, { pack_formation: 'spread' }]) {
    const hits = calculateArmyHits([unit(20)], NaN, { ...assumptions, pack_targets: 5, ...formation }, {})
    assert.equal(hits[0].packTargets, 1)
  }

  // Ranged firing uptime governs Powered Zealot, not melee or Lightning Wraith uptime.
  near(minionFiringUptime('powered_zealot', { ...assumptions, ranged_firing_uptime: 0.6, warrior_attack_uptime: 0.2, lightning_firing_uptime: 0.1 }), 0.6)

  // Shared Spectre effective level fallback.
  const shared = calculateArmyHits([unit(undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {})
  nearRange(shared[0].nonCritical.raw.lightning, [27.5, 83.75], 'shared Spectre level')
  assert.equal(calculateArmyCapacity([unit(undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {}).raw, 1018)
})

test('Powered Zealot enables assumed Shock via native Lightning Spark, including with Brutality I', () => {
  assert.equal(hasNativeLightningHit('powered_zealot'), true)
  const shockAssumptions = { ...assumptions, shock_uptime: 0.5 }
  const active = unit(10)
  assert.equal(unitEnablesShock(active, shockAssumptions), true)
  near(armyShockMultiplier([active], shockAssumptions), 1.1, '50% Shock uptime gives x1.1')

  // Brutality I halves Lightning and adds 25% Physical, preserving native Lightning Shock.
  const brutal = unit(10, 0, ['Brutality I'])
  assert.equal(unitEnablesShock(brutal, shockAssumptions), true)
  near(armyShockMultiplier([brutal], shockAssumptions), 1.1)
  const brutalHits = calculateArmyHits([brutal], NaN, shockAssumptions, {})
  nearRange(brutalHits[0].nonCritical.raw.lightning, [27.5 * 0.5, 83.75 * 0.5], 'Brutality I halves Lightning')
  nearRange(brutalHits[0].nonCritical.raw.physical, [27.5 * 0.25, 83.75 * 0.25], 'Brutality I adds 25% Physical')
  nearRange(brutalHits[0].nonCritical.mitigated.lightning, [27.5 * 0.5 * 1.1, 83.75 * 0.5 * 1.1], 'Shock applies to mitigated Lightning')

  // Zero presence, zero acting, or zero ranged firing uptime supplies no automatic Shock.
  assert.equal(unitEnablesShock(unit(10, 0, [], { presence: { present: 0, acting: 0 } }), shockAssumptions), false)
  assert.equal(unitEnablesShock(unit(10, 0, [], { presence: { present: 1, acting: 0 } }), shockAssumptions), false)
  assert.equal(unitEnablesShock(active, { ...shockAssumptions, ranged_firing_uptime: 0 }), false)
  near(armyShockMultiplier([unit(10, 0, [], { presence: { present: 0, acting: 0 } })], shockAssumptions), 1)

  // Attribution in ranked results tags Powered Zealot as enabling assumed Shock.
  const ranked = compareMinionOptions(journal, research, {
    overrides: { effective_level: 10, spirit: 120, support_sockets: 2, groups: onlyGroups(['powered-zealot', 'warrior']) },
  })
  const zealotRow = ranked.rows.find(row => row.candidate.allocations.some(a => a.group === 'powered-zealot'))
  assert.ok(zealotRow, 'Powered Zealot appears in ranked results')
  assert.ok(zealotRow.unitBreakdowns.some(a => a.group === 'powered-zealot' && a.enablesShock), 'Firing Powered Zealot enables assumed Shock')
})

test('Powered Zealot catalog metadata, opt-in default, reservation, Muster shared type and illegal support guards', () => {
  const skill = research.planning_catalog.skills.find(s => s.id === 'powered-zealot')
  assert.ok(skill)
  assert.equal(skill.gem, 'Bind Spectre')
  assert.equal(skill.species, 'Powered Zealot')
  assert.equal(skill.reviving_type, 'spectre')
  assert.equal(skill.default_included, false)
  assert.equal(skill.min_cut_level, 7)
  assert.ok(skill.tags.includes('undead'))
  assert.deepEqual(
    { scope: skill.reservation.scope, levels: skill.reservation.levels, costs: skill.reservation.costs, constant: skill.reservation.constant, source: skill.reservation.source },
    { scope: 'undead', levels: [1, 40], costs: null, constant: [55, 55], source: 'spectres' },
  )
  assert.ok(skill.reservation.evidence, 'Powered Zealot carries explicit pre-1.0 reservation provenance')
  assert.match(skill.reservation.evidence.note, /Chaos Zealot 34/)

  const catalogLegal = research.planning_catalog.supports.filter(s => s.compatible_groups.includes('powered-zealot')).map(s => s.name).sort()
  const wraithLegal = research.planning_catalog.supports.filter(s => s.compatible_groups.includes('lightning-wraith')).map(s => s.name).sort()
  assert.deepEqual(catalogLegal, legalSupports)
  assert.deepEqual(catalogLegal, wraithLegal, 'Legal supports match lightning-wraith exactly')

  // Coverage warning covers all required disclosures and contains zero semicolons.
  assert.equal(spectreCoverageWarnings['powered-zealot'], poweredZealotCoverageWarning)
  assert.ok(!poweredZealotCoverageWarning.includes(';'))
  assert.match(poweredZealotCoverageWarning, /single hit per 1\.2 s cast/)
  assert.match(poweredZealotCoverageWarning, /Spark Nova/)
  assert.match(poweredZealotCoverageWarning, /Lightning Blast/)
  assert.match(poweredZealotCoverageWarning, /Spirit 55/)
  assert.match(poweredZealotCoverageWarning, /Muster credit assumes the Bind Spectre Undead skill type/)

  // Bones of Ullr applies, Custom base Spirit overrides, locked below level 7, off by default at level 20.
  const { snapshot } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 10, spirit: 200, bones_of_ullr_efficiency_percent: 25, groups: { 'powered-zealot': { summoned: true } } },
  })
  const group = snapshot.groups.find(g => g.id === 'powered-zealot')
  assert.equal(group.eligible, true)
  assert.equal(group.inputs.summoned.value, true)
  assert.deepEqual(group.inputs.baseSpirit.value, [55, 55])
  assert.equal(reservationEfficiency(group.skill, snapshot.resources.reservationModifiers), 25)
  const customSpirit = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 10, spirit: 200, groups: { 'powered-zealot': { summoned: true, base_spirit: [40, 40] } } },
  })
  assert.deepEqual(customSpirit.snapshot.groups.find(g => g.id === 'powered-zealot').inputs.baseSpirit.value, [40, 40])
  assert.equal(calculateArmy([{ name: 'powered-zealot', count: 2, base_spirit: [40, 40], role: 'test' }], 0).max, 80)
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 6, groups: { 'powered-zealot': { summoned: true } } } }).snapshot.groups.find(g => g.id === 'powered-zealot').eligible, false)
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 20 } }).snapshot.groups.find(g => g.id === 'powered-zealot').inputs.summoned.value, false)

  // Illegal supports are rejected in both calculateArmyHits and evaluateMinionCandidate.
  for (const support of ['Multishot II', 'Pierce', 'Pierce I', 'Magnified Area I']) {
    assert.throws(() => calculateArmyHits([unit(20, 0, [support])], NaN, assumptions, {}), /Powered Zealot single-Spark profile/)
  }
  const { snapshot: wideSnap, assumptions: wideAssumptions } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups: onlyGroups(['powered-zealot', 'vaal-guard', 'frost-wraith']) },
  })
  for (const illegal of ['Multishot II', 'Pierce I', 'Magnified Area I', 'Heavy Swing', 'Elemental Armament II', 'Maim', 'Loyalty', 'Rage I', 'Rapid Attacks I']) {
    const rejected = evaluateMinionCandidate(wideSnap, wideAssumptions, [{ group: 'powered-zealot', count: 1, supports: [illegal] }])
    assert.equal(rejected.candidate, null, `${illegal} rejected on powered-zealot`)
    assert.ok(rejected.reasons.includes('Incompatible support: powered-zealot'), `${illegal}: ${rejected.reasons}`)
  }

  // Muster counts Powered Zealot + other Spectres as one shared `spectre` reviving type (1.07), alive or dead.
  for (const presence of [{ present: 1, acting: 1 }, { present: 0, acting: 0 }]) {
    const groups = {
      ...onlyGroups(['powered-zealot', 'vaal-guard', 'frost-wraith']),
      'powered-zealot': { summoned: true, presence },
    }
    const { snapshot: mSnap, assumptions: mAssumptions } = prepareMinionComparison(journal, research, {
      overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups },
    })
    const mixed = evaluateMusterCandidate(mSnap, mAssumptions, [
      { group: 'powered-zealot', count: 1, supports: ['Muster', 'Rapid Casting I'] },
      { group: 'vaal-guard', count: 1, supports: ['Muster', 'Heft'] },
      { group: 'frost-wraith', count: 1, supports: ['Muster', 'Meat Shield I'] },
    ]).candidate
    assert.ok(mixed)
    assert.deepEqual(mixed.revivingTypes, ['spectre'])
    near(mixed.scenario.multiplier, 1.07, `shared spectre Muster type at presence ${presence.present}`)
  }

  // Ranks cleanly through shared comparison with only legal supports.
  const ranked = compareMinionOptions(journal, research, {
    overrides: { effective_level: 12, spirit: 120, support_sockets: 2, groups: onlyGroups(['powered-zealot']) },
  })
  assert.ok(ranked.rows.length > 0)
  for (const row of ranked.rows) for (const allocation of row.candidate.allocations) {
    assert.equal(allocation.group, 'powered-zealot')
    assert.ok(allocation.supports.every(name => legalSupports.includes(name)), `legal supports only: ${allocation.supports}`)
  }
})

test('share links, PoB2 codec and calculation trace cover Powered Zealot with explicit single-Spark assumption', async () => {
  // Share link round-trip; old links leave powered-zealot off.
  const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  const old = encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, effective_level: 20 } })
  assert.ok(!old.includes('powered-zealot'))
  const decodedOld = decodeShareUrl(old, research)
  assert.equal(decodedOld.error, undefined)
  assert.equal(
    prepareMinionComparison(journal, research, { overrides: decodedOld.state.overrides }).snapshot.groups.find(g => g.id === 'powered-zealot').inputs.summoned.value,
    false,
  )
  for (const [groups, pattern] of [
    [{ 'powered-zealot': { summoned: true } }, /on=[^&]*powered-zealot/],
    [{ 'powered-zealot': { summoned: true, base_spirit: [40, 40], effective_level: 18 } }, /groups=/],
  ]) {
    const state = { ...base, overrides: { ...publicDefaultInputs, effective_level: 14, groups: { ...publicDefaultInputs.groups, ...groups } } }
    const query = encodeShareUrl(state)
    assert.match(query, pattern)
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined, query)
    assert.deepEqual(decoded.state, { ...state, overrides: canonicalShareOverrides(state.overrides) })
    assert.equal(encodeShareUrl(decoded.state), query)
  }

  // PoB2 round-trip via exact Metadata/Monsters/VaalMonsters/Zealots/VaalZealotSpearLightning ID.
  const mapping = pobSkillMappings.find(m => m.groupId === 'powered-zealot')
  assert.deepEqual(mapping, {
    groupId: 'powered-zealot',
    skillId: 'SummonSpectrePlayer',
    gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre',
    variantId: 'SummonSpectre',
    nameSpec: 'Spectre: Powered Zealot',
    skillMinion: 'Metadata/Monsters/VaalMonsters/Zealots/VaalZealotSpearLightning',
  })
  const pobCode = await exportLineupToPobCode({
    spirit: 220,
    commonLevel: 14,
    quality: 20,
    allocations: [
      { group: 'powered-zealot', count: 2, level: 14, quality: 20, supports: ['Lightning Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Muster'] },
    ],
  })
  const imported = await importPobCode(pobCode, research)
  assert.equal(imported.ok, true)
  const importedRow = imported.sandboxRows.find(r => r.group === 'powered-zealot')
  assert.deepEqual(importedRow, {
    group: 'powered-zealot',
    count: 2,
    supports: ['Lightning Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Muster'],
  })
  // Ambiguous nameSpec-only Bind Spectre without skillMinion must not guess between spear and dagger variants.
  const ambiguousXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build targetVersion="0_1"><PlayerStat stat="Spirit" value="150"/></Build>
  <Skills activeSkillSet="1">
    <Skill enabled="true">
      <Gem nameSpec="Spectre: Powered Zealot" skillId="SummonSpectrePlayer" gemId="Metadata/Items/Gems/SkillGemSummonSpectre" variantId="SummonSpectre" level="10" quality="0" enabled="true" count="1"/>
    </Skill>
  </Skills>
</PathOfBuilding2>`
  assert.ok(parseSimpleXml(ambiguousXml))
  const { encodeXmlToPobCode } = await import('./src/pob-code.ts')
  const ambiguousImport = await importPobCode(await encodeXmlToPobCode(ambiguousXml), research)
  assert.equal(ambiguousImport.ok, true)
  assert.equal(ambiguousImport.minions.length, 0, 'Ambiguous Powered Zealot without skillMinion stays unmodeled')

  // Calculation trace matches exact metrics/scores and tags the unsourced single-Spark assumption.
  const result = compareMinionOptions(journal, research, {
    overrides: { effective_level: 20, spirit: 220, support_sockets: 2, groups: onlyGroups(['powered-zealot', 'warrior']) },
  })
  const custom = compareCustomArmy(result, [{ group: 'powered-zealot', count: 1, supports: ['Rapid Casting I', 'Controlled Destruction'] }])
  assert.equal(custom.status, 'feasible')
  const trace = traceLineup(result, custom.candidate)
  assert.deepEqual(trace.metrics, custom.candidate.metrics)
  assert.equal(trace.scores.fitScore, custom.fitScore)
  const sections = traceSections(result, custom.candidate, trace)
  assert.ok(!JSON.stringify(sections).includes(';'), 'Trace copy has no semicolons')
  assert.ok(!compactTraceLines(result, custom.candidate, 1, 'PZL').join('\n').includes(';'))
  const zealotSection = sections[0].sections.find(s => s.title.endsWith('Powered Zealot'))
  assert.ok(zealotSection)
  const sparkSection = zealotSection.sections.find(s => s.title === 'Spark (1 hit/cast estimate)')
  assert.ok(sparkSection)
  const baseLine = sparkSection.lines.find(l => l.label.startsWith('Base hit at gem level 20'))
  assert.equal(baseLine.sources[0].kind, 'Assumption')
  assert.equal(baseLine.sources[0].title, '1.0 Spectre single-Spark estimate')
  assert.equal(baseLine.sources[0].confidence, 'low')
  assert.match(baseLine.sources[0].note, /one hit per 1\.2 s cast/)
  assert.match(baseLine.sources[0].note, /Spark Nova/)
  const sources = collectTraceSources(sections)
  assert.ok(sources.some(({ source }) => source.title === '1.0 Spectre single-Spark estimate'))
})
