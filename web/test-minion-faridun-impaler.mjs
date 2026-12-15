import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  calculateArmy,
  calculateArmyCapacity,
  calculateArmyHits,
  calculateArmyMetrics,
  hasNativeLightningHit,
  minionActionTiming,
  minionFiringUptime,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { spectreAttackCoverageWarnings, spectreCoverageWarnings } from './src/minion-delivery.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal, normalizeMinionPlanning, reservationEfficiency } from './src/minion-planning.ts'
import { evaluateMinionCandidate } from './src/minion-search.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { encodeXmlToPobCode, exportLineupToPobCode, importPobCode, pobSkillMappings } from './src/pob-code.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

// Fixtures from REFERENCES.md "Faridun Impaler Spectre (pos-t206.2, checked 2026-12-12)", pinned PoB2 1.0.0 dcfa74d1 + live 1.0.0.1 .datc64:
// Metadata/Monsters/Mutewind/MutewindWomanSpearCorrodedEliteSpectre_ (Spectres.lua#L2875-L2930, MonsterVarieties[1957]):
// Humanoid, life=1.5, damage=1.5, damageSpread=0.2, attackTime=1.5, attackRange=21, critChance=5, spectreReservation=67 (pre-1.0),
// MeleeAtAnimationSpeedComboTEMP (Basic Attack, 1.0x stat_sets[0]) scored only. 10 cooldown/sub-object skills, 5 combo-stage stat sets,
// 34% Bleed chance, and AI rotation remain explicitly unscored.
const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const assumptions = {
  ...research.damage_assumptions,
  shock_uptime: 0,
  warrior_attack_uptime: 1,
  ranged_firing_uptime: 1,
  pack_targets: 3,
}
const unit = (level, quality = 0, supports = [], extra = {}) => ({
  name: 'Faridun Impaler',
  count: 1,
  effective_level: level,
  quality,
  spectre: true,
  damage_profile: 'faridun_impaler',
  supports,
  base_spirit: [67, 67],
  role: 'test',
  ...extra,
})
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-8, `${label}: ${a} != ${b}`)
const nearRange = (actual, expected, label) => actual.forEach((value, i) => near(value, expected[i], `${label}[${i}]`))
const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))

const expectedLegalSupports = [
  'Heavy Swing',
  'Heft',
  'Brutality I',
  'Brutality II',
  'Cold Attunement',
  'Lightning Attunement',
  'Fire Attunement',
  'Elemental Armament I',
  'Elemental Armament II',
  'Elemental Penetration',
  'Meat Shield I',
  'Meat Shield II',
  'Feeding Frenzy I',
  'Feeding Frenzy II',
  'Deep Freeze',
  'Elemental Army',
  'Last Gasp',
  'Maim',
  'Minion Mastery',
  'Muster',
  'Rage I',
  'Rage II',
  'Rapid Attacks I',
  'Rapid Attacks II',
  'Corrosion',
  'Escalating Poison',
  'Deadly Poison I',
  'Deadly Poison II',
  'Swift Affliction I',
  'Swift Affliction II',
  'Armour Demolisher I',
  'Armour Demolisher II',
]

test('Faridun Impaler hand-computed Basic Attack fixtures across gem levels 7, 10 and 20', () => {
  // Actor 14 (L7): monsterDamage 26.57 -> floor 26 * 1.5 = 39, spread +-20% -> [31, 46], fixup 1.37 -> [42.47, 63.02], mean 52.745, DPS 52.745*1.05/1.5 = 36.9215, allyLife 565 -> floor(847.5) = 847
  // Actor 20 (L10): monsterDamage 37.29 -> floor 37 * 1.5 = 55.5, spread +-20% -> [44, 66], fixup 1.69 -> [74.36, 111.54], mean 92.95, DPS 92.95*1.05/1.5 = 65.065, allyLife 886 -> floor(1329) = 1329
  // Actor 40 (L20): monsterDamage 90.02 -> floor 90 * 1.5 = 135, spread +-20% -> [108, 162], fixup 2.83 -> [305.64, 458.46], mean 382.05, DPS 382.05*1.05/1.5 = 267.435, allyLife 2490 -> floor(3735) = 3735
  const fixtures = [
    [7, [31 * 1.37, 46 * 1.37], 36.9215, 847],
    [10, [44 * 1.69, 66 * 1.69], 65.065, 1329],
    [20, [108 * 2.83, 162 * 2.83], 267.435, 3735],
  ]

  assert.equal(hasNativeLightningHit('faridun_impaler'), false)

  for (const [level, base, baseDps, life] of fixtures) {
    for (const quality of [0, 20]) {
      const qScale = 1 + quality / 100
      const hits = calculateArmyHits([unit(level, quality)], NaN, assumptions, {})
      assert.equal(hits.length, 1)
      assert.equal(hits[0].component, 'Basic Attack (10 skills + Bleed unscored)')
      assert.equal(hits[0].packTargets, 1)
      nearRange(hits[0].nonCritical.raw.physical, base.map(v => v * qScale), `L${level} q${quality}`)
      assert.deepEqual(hits[0].nonCritical.raw.cold, [0, 0])
      assert.deepEqual(hits[0].nonCritical.raw.fire, [0, 0])
      assert.deepEqual(hits[0].nonCritical.raw.lightning, [0, 0])
      near(hits[0].nonCritical.rate, 0.95 / 1.5, `L${level} nonCrit rate`)
      near(hits[0].critical.rate, 0.05 / 1.5, `L${level} crit rate`)

      const metrics = calculateArmyMetrics([unit(level, quality)], NaN, assumptions, {})
      near(metrics.damage.singleTarget, baseDps * qScale, `L${level} q${quality} singleTarget DPS`)
      near(metrics.damage.multipleMobs, baseDps * qScale, `L${level} q${quality} multipleMobs DPS (melee packTargets=1)`)
      assert.equal(metrics.freezePressure.singleTarget, 0, `L${level} no native Cold Freeze`)
    }

    assert.equal(calculateArmyCapacity([unit(level)], NaN, assumptions, {}).raw, life, `Life multiplier 1.5 at L${level}`)

    // Rapid Attacks I (x1.15 speed), Rage I (x1.30 in steady mode; ramped over 15s by default), Heavy Swing (x1.35 Physical, x0.9 speed), Muster (x1.14).
    const steadyAssumptions = { ...assumptions, rage_mode: 'steady' }
    const rapid = calculateArmyMetrics([unit(level, 0, ['Rapid Attacks I'])], NaN, assumptions, {})
    near(rapid.damage.singleTarget, baseDps * 1.15, `L${level} Rapid Attacks I`)

    const ragedSteady = calculateArmyMetrics([unit(level, 0, ['Rage I'])], NaN, steadyAssumptions, {})
    near(ragedSteady.damage.singleTarget, baseDps * 1.3, `L${level} Rage I (steady)`)
    const ragedRamped = calculateArmyMetrics([unit(level, 0, ['Rage I'])], NaN, assumptions, {})
    assert.ok(ragedRamped.damage.singleTarget > baseDps && ragedRamped.damage.singleTarget < ragedSteady.damage.singleTarget, `L${level} Rage I (ramped default)`)

    const heavy = calculateArmyMetrics([unit(level, 0, ['Heavy Swing'])], NaN, assumptions, {})
    near(heavy.damage.singleTarget, baseDps * 1.35 * 0.9, `L${level} Heavy Swing`)

    const combo = calculateArmyMetrics([unit(level, 0, ['Heavy Swing', 'Rage I', 'Rapid Attacks I', 'Muster'], { damage_multiplier: 1.14 })], NaN, steadyAssumptions, {})
    near(combo.damage.singleTarget, baseDps * 1.35 * 0.9 * 1.3 * 1.15 * 1.14, `L${level} Heavy Swing + Rage I + Rapid Attacks I + Muster (steady)`)

    // Cold Attunement adds 25% of Physical hit as Cold, producing positive Freeze pressure.
    const cold = calculateArmyMetrics([unit(level, 0, ['Cold Attunement', 'Elemental Armament II'])], NaN, assumptions, {})
    near(cold.freezePressure.singleTarget, baseDps * 0.25 * 1.25, `L${level} Cold Attunement + Elemental Armament II Freeze`)
  }

  // Timing, melee uptime, and shared Spectre effective level fallback.
  near(minionActionTiming('faridun_impaler').rate, 1 / 1.5, 'base attack rate')
  near(minionActionTiming('faridun_impaler', ['Rapid Attacks I']).rate, 1.15 / 1.5, 'Rapid Attacks I rate')
  near(minionFiringUptime('faridun_impaler', { ...assumptions, warrior_attack_uptime: 0.5, ranged_firing_uptime: 1 }), 0.5, 'uses melee uptime')
  const melee50 = calculateArmyMetrics([unit(10)], NaN, { ...assumptions, warrior_attack_uptime: 0.5 }, {})
  near(melee50.damage.singleTarget, 32.5325, 'L10 50% melee uptime DPS')

  const shared = calculateArmyHits([unit(undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {})
  nearRange(shared[0].nonCritical.raw.physical, [44 * 1.69, 66 * 1.69], 'shared Spectre level')
  assert.equal(
    calculateArmyCapacity([unit(undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {}).raw,
    1329,
    'Capacity uses shared Spectre level',
  )

  // Ignores flat added attack Cold and rejects disallowed projectile/area/spell/companion supports.
  const addedCold = { ...assumptions, added_attack_cold: [10, 20] }
  assert.deepEqual(calculateArmyHits([unit(20)], NaN, addedCold, {})[0].nonCritical.raw.cold, [0, 0])
  for (const support of ['Multishot II', 'Pierce', 'Pierce I', 'Magnified Area I']) {
    assert.throws(() => calculateArmyHits([unit(20, 0, [support])], NaN, assumptions, {}), /Projectile or area support/)
  }
  for (const support of ['Rapid Casting I', 'Controlled Destruction']) {
    assert.throws(() => calculateArmyHits([unit(20, 0, [support])], NaN, assumptions, {}), /Spell support on an attack profile/)
  }
  assert.throws(() => calculateArmyHits([unit(20, 0, ['Loyalty'])], NaN, assumptions, {}), /Loyalty requires a companion profile/)
})

test('Faridun Impaler catalog metadata, opt-in behavior, legal supports, custom Spirit and shared Muster type', () => {
  const skill = research.planning_catalog.skills.find(s => s.id === 'faridun-impaler')
  assert.ok(skill)
  assert.equal(skill.name, 'Faridun Impaler')
  assert.equal(skill.species, 'Faridun Impaler')
  assert.equal(skill.reviving_type, 'spectre')
  assert.deepEqual(skill.profiles, ['faridun_impaler'])
  assert.equal(skill.default_included, false)
  assert.equal(skill.min_cut_level, 7)
  assert.deepEqual(skill.reservation.constant, [67, 67])
  assert.equal(skill.delivery.actor, 'Metadata/Monsters/Mutewind/MutewindWomanSpearCorrodedEliteSpectre_')
  assert.equal(skill.delivery.skill, 'MeleeAtAnimationSpeedComboTEMP')
  assert.equal(skill.delivery.values.base_interval_seconds.value, 1.5)
  assert.equal(skill.delivery.values.base_interval_seconds.kind, 'sourced')
  assert.equal(skill.delivery.values.base_interval_seconds.source, 'spectres#L2875-L2930')
  assert.equal(skill.delivery.values.actor_range_units.value, 21)

  // Legal supports match gargantuan-wasp and plague-harvester identically (17 supports).
  const impalerSupports = research.planning_catalog.supports
    .filter(s => s.compatible_groups.includes('faridun-impaler'))
    .map(s => s.name)
    .sort()
  const waspSupports = research.planning_catalog.supports
    .filter(s => s.compatible_groups.includes('gargantuan-wasp'))
    .map(s => s.name)
    .sort()
  assert.deepEqual(impalerSupports, waspSupports)
  assert.deepEqual(impalerSupports, [...expectedLegalSupports].sort())
  assert.equal(impalerSupports.length, 32)

  // Opt-in default off, unlock level 7, Bones of Ullr Undead scope, and Custom base Spirit override.
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 20 } }).snapshot.groups.find(g => g.id === 'faridun-impaler').inputs.summoned.value, false)
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 6, groups: { 'faridun-impaler': { summoned: true } } } }).snapshot.groups.find(g => g.id === 'faridun-impaler').eligible, false)
  const { snapshot } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 7, bones_of_ullr_efficiency_percent: 25, groups: { 'faridun-impaler': { summoned: true } } },
  })
  const group = snapshot.groups.find(g => g.id === 'faridun-impaler')
  assert.equal(group.eligible, true)
  assert.equal(group.inputs.summoned.value, true)
  assert.deepEqual(group.inputs.baseSpirit.value, [67, 67])
  assert.equal(reservationEfficiency(group.skill, snapshot.resources.reservationModifiers), 25)
  // round(67 / 1.25) = round(53.6) = 54
  assert.equal(calculateArmy([{ name: 'faridun-impaler', count: 1, base_spirit: [67, 67], role: 'test' }], 25).max, 54)

  const customSpirit = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 7, groups: { 'faridun-impaler': { summoned: true, base_spirit: [50, 50] } } },
  }).snapshot.groups.find(g => g.id === 'faridun-impaler')
  assert.deepEqual(customSpirit.inputs.baseSpirit.value, [50, 50])

  // Excluded supports rejected by candidate evaluator.
  const { snapshot: wideSnap, assumptions: wideAssumptions } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups: onlyGroups(['faridun-impaler', 'gargantuan-wasp', 'frost-wraith']) },
  })
  for (const illegal of ['Multishot II', 'Pierce I', 'Magnified Area I', 'Rapid Casting I', 'Controlled Destruction', 'Loyalty']) {
    const rejected = evaluateMinionCandidate(wideSnap, wideAssumptions, [{ group: 'faridun-impaler', count: 1, supports: [illegal] }])
    assert.equal(rejected.candidate, null, `${illegal} rejected on faridun-impaler`)
    assert.ok(rejected.reasons.includes('Incompatible support: faridun-impaler'))
  }

  // Shares single spectre Muster reviving type across Spectres (including zero-presence credit).
  for (const presence of [{ present: 1, acting: 1 }, { present: 0, acting: 0 }]) {
    const groups = {
      ...onlyGroups(['faridun-impaler', 'gargantuan-wasp', 'frost-wraith']),
      'faridun-impaler': { summoned: true, presence },
    }
    const { snapshot: mSnap, assumptions: mAssumptions } = prepareMinionComparison(journal, research, {
      overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups },
    })
    const mixed = evaluateMusterCandidate(mSnap, mAssumptions, [
      { group: 'faridun-impaler', count: 1, supports: ['Muster', 'Heavy Swing'] },
      { group: 'gargantuan-wasp', count: 1, supports: ['Muster', 'Heft'] },
      { group: 'frost-wraith', count: 1, supports: ['Muster', 'Meat Shield I'] },
    ]).candidate
    assert.ok(mixed)
    assert.deepEqual(mixed.revivingTypes, ['spectre'])
    near(mixed.scenario.multiplier, 1.07, `shared spectre Muster type at presence ${presence.present}`)
  }

  // Coverage warnings exist in both maps, carry no semicolons, and explain key assumptions.
  const warning = spectreAttackCoverageWarnings['faridun-impaler']
  assert.equal(spectreCoverageWarnings['faridun-impaler'], warning)
  assert.ok(warning && !warning.includes(';'))
  assert.match(warning, /Basic Attack/)
  assert.match(warning, /1\.5 s/)
  assert.match(warning, /Spear Throw/)
  assert.match(warning, /Cascade/)
  assert.match(warning, /Arena/)
  assert.match(warning, /34% Bleed/)
  assert.match(warning, /67/)
  assert.match(warning, /Muster credit assumes the Bind Spectre Undead skill type/)
})

test('Faridun Impaler PoB2 export, GGG .build export, calculation trace and share links', async () => {
  const mapping = pobSkillMappings.find(m => m.groupId === 'faridun-impaler')
  assert.deepEqual(mapping, {
    groupId: 'faridun-impaler',
    skillId: 'SummonSpectrePlayer',
    gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre',
    variantId: 'SummonSpectre',
    nameSpec: 'Spectre: Faridun Impaler',
    skillMinion: 'Metadata/Monsters/Mutewind/MutewindWomanSpearCorrodedEliteSpectre_',
  })

  const pobCode = await exportLineupToPobCode({
    spirit: 300,
    commonLevel: 14,
    quality: 20,
    allocations: [
      { group: 'faridun-impaler', count: 2, level: 14, quality: 20, supports: ['Heavy Swing', 'Rage I', 'Rapid Attacks I', 'Muster'] },
    ],
  })
  const imported = await importPobCode(pobCode, research)
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.sandboxRows.find(r => r.group === 'faridun-impaler'), {
    group: 'faridun-impaler',
    count: 2,
    supports: ['Heavy Swing', 'Rage I', 'Rapid Attacks I', 'Muster'],
  })

  // Uniquely named nameSpec-only fallback without skillMinion resolves Faridun Impaler cleanly.
  const nameOnlyXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build targetVersion="0_1"><PlayerStat stat="Spirit" value="180"/></Build>
  <Skills activeSkillSet="1">
    <Skill enabled="true">
      <Gem nameSpec="Spectre: Faridun Impaler" skillId="SummonSpectrePlayer" gemId="Metadata/Items/Gems/SkillGemSummonSpectre" variantId="SummonSpectre" level="12" quality="0" enabled="true" count="1"/>
    </Skill>
  </Skills>
</PathOfBuilding2>`
  const nameOnlyImport = await importPobCode(await encodeXmlToPobCode(nameOnlyXml), research)
  assert.equal(nameOnlyImport.ok, true)
  assert.equal(nameOnlyImport.sandboxRows.find(r => r.group === 'faridun-impaler')?.count, 1)

  // GGG .build export writes Bind Spectre gem ID and Faridun Impaler species note in additional_text.
  const snapshot = normalizeMinionPlanning(journal, research, {
    spirit: 250,
    effective_level: 14,
    groups: { 'faridun-impaler': { summoned: true } },
  })
  const ggg = exportGggBuild(
    {
      allocations: [{ group: 'faridun-impaler', count: 2, level: 14, quality: 20, supports: ['Heavy Swing', 'Rapid Attacks I'] }],
      spiritUsed: { min: 134, max: 134, remaining: 116 },
    },
    { snapshot, rank: 1 },
  )
  assert.equal(ggg.build.skills.length, 1)
  assert.equal(ggg.build.skills[0].id, 'Metadata/Items/Gems/SkillGemSummonSpectre')
  assert.equal(ggg.build.skills[0].additional_text, 'Faridun Impaler · 2x · Gem level 14 · 20% quality')
  assert.match(ggg.build.description, /Bind Spectre entries note the target species/)
  assert.ok(!ggg.json.includes(';'))

  // Calculation trace matches exact metrics/scores and tags the basic-attack assumption with low confidence.
  const result = compareMinionOptions(journal, research, {
    overrides: { effective_level: 20, spirit: 220, support_sockets: 2, groups: onlyGroups(['faridun-impaler', 'warrior']) },
  })
  const custom = compareCustomArmy(result, [{ group: 'faridun-impaler', count: 1, supports: ['Rapid Attacks I', 'Rage I'] }])
  assert.equal(custom.status, 'feasible')
  const trace = traceLineup(result, custom.candidate)
  assert.deepEqual(trace.metrics, custom.candidate.metrics)
  assert.equal(trace.scores.fitScore, custom.fitScore)
  const sections = traceSections(result, custom.candidate, trace)
  assert.ok(!JSON.stringify(sections).includes(';'), 'Trace copy has no semicolons')
  const compact = compactTraceLines(result, custom.candidate, 1, 'IMP', trace).join('\n')
  assert.match(compact, /Faridun Impaler/)
  assert.ok(!compact.includes(';'))
  const impalerSection = sections[0].sections.find(s => s.title.endsWith('Faridun Impaler'))
  assert.ok(impalerSection)
  const attackSection = impalerSection.sections.find(s => s.title === 'Basic Attack (10 skills + Bleed unscored)')
  assert.ok(attackSection)
  const baseLine = attackSection.lines.find(l => l.label.startsWith('Base hit at gem level 20'))
  assert.equal(baseLine.sources[0].kind, 'Assumption')
  assert.equal(baseLine.sources[0].title, '1.0 Spectre basic-attack estimate')
  assert.equal(baseLine.sources[0].confidence, 'low')
  assert.match(baseLine.sources[0].source, /spectre\.lua#L3647-L3684$/)
  assert.match(baseLine.sources[0].note, /Spear Throw/)
  assert.match(baseLine.sources[0].note, /34% Bleed/)
  const actionLine = attackSection.lines.find(l => l.label === 'Base action time')
  assert.ok(actionLine.sources.some(s => s.title === '1.0 Spectre basic-attack estimate'))
  const sources = collectTraceSources(sections)
  assert.ok(sources.some(({ source }) => source.title === '1.0 Spectre basic-attack estimate'))

  // Share link round-trip; old links leave faridun-impaler off.
  const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  const old = encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, effective_level: 20 } })
  assert.ok(!old.includes('faridun-impaler'))
  const decodedOld = decodeShareUrl(old, research)
  assert.equal(decodedOld.error, undefined)
  assert.equal(
    prepareMinionComparison(journal, research, { overrides: decodedOld.state.overrides }).snapshot.groups.find(g => g.id === 'faridun-impaler').inputs.summoned.value,
    false,
  )

  for (const [groups, pattern] of [
    [{ 'faridun-impaler': { summoned: true } }, /on=[^&]*faridun-impaler/],
    [{ 'faridun-impaler': { summoned: true, base_spirit: [50, 50], effective_level: 18 } }, /groups=/],
  ]) {
    const state = { ...base, overrides: { ...publicDefaultInputs, effective_level: 14, groups: { ...publicDefaultInputs.groups, ...groups } } }
    const query = encodeShareUrl(state)
    assert.match(query, pattern)
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined, query)
    assert.deepEqual(decoded.state, { ...state, overrides: canonicalShareOverrides(state.overrides) })
    assert.equal(encodeShareUrl(decoded.state), query)
  }
})
