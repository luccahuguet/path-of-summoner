import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { summarizeHoldingHorizon, summarizePowerLevel, summarizeRareKillHorizon } from './src/area-power.ts'
import { estimateAreaCadence } from './src/cadence-kill-time.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import {
  calculateArmyCapacity,
  calculateArmyCapacityByUnit,
  calculateArmyHits,
  calculateArmyMetrics,
  calculateFreezeControl,
  effectiveElementalHitResistance,
  supportValues,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { searchMusterMinions } from './src/minion-muster.ts'
import { createDefaultPlanningJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { evaluateMinionCandidate } from './src/minion-search.ts'
import { traceLineup, traceSections } from './src/minion-trace.ts'
import { encodeXmlToPobCode, exportLineupToPobCode, findPobSupportMapping, importPobCode } from './src/pob-code.ts'
import { decodeShareUrl, encodeShareUrl } from './src/share-url.ts'

const webDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(webDir, '..')
const research = loadResolvedMinionCatalog()
const generated = JSON.parse(readFileSync(resolve(repoRoot, 'data/generated/poe2-1.0.0.1.json'), 'utf8'))
const journal = createDefaultPlanningJournal()

const near = (actual, expected, label = '', tol = 1e-8) => {
  const diff = Math.abs(actual - expected)
  assert.ok(diff <= tol, `${label ? `${label}: ` : ''}${actual} != ${expected} (diff=${diff})`)
}
const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))
const smallPool = keep => research.planning_catalog.supports.map(s => s.name).filter(name => !keep.includes(name))
const baseAssumptions = {
  ...research.damage_assumptions,
  shock_uptime: 0,
  warrior_attack_uptime: 1,
  ranged_firing_uptime: 1,
  lightning_firing_uptime: 1,
  pack_targets: 3,
  pack_formation: 'ideal',
  enemy_armour: 0,
  enemy_cold_resistance: 30,
  enemy_fire_resistance: 30,
  enemy_lightning_resistance: 30,
  enemy_chaos_resistance: 0,
}

const mkUnit = (profile, name, level, supports = [], extra = {}) => ({
  name,
  count: 1,
  base_spirit: [20, 20],
  role: 'test',
  damage_profile: profile,
  effective_level: level,
  quality: 0,
  supports,
  ...extra,
})

test('Elemental Penetration catalog metadata, .datc64 provenance, 19 damaging groups, and Cleric exclusion', () => {
  const supports = research.planning_catalog.supports
  assert.equal(supports.length, 36, 'Catalog models 36 supports')
  assert.equal(new Set(supports.map(s => s.family)).size, 26, 'Catalog models 26 support families')

  const expectedDamaging = research.planning_catalog.skills
    .filter(skill => skill.id !== 'cleric')
    .map(skill => skill.id)
    .sort()
  assert.equal(expectedDamaging.length, 19, 'Exactly 19 damaging minion and Spectre groups')

  const cat = supports.find(s => s.name === 'Elemental Penetration')
  assert.ok(cat, 'Elemental Penetration must exist in planning_catalog.supports')
  assert.equal(cat.tier, 2)
  assert.equal(cat.attribute, 'intelligence')
  assert.equal(cat.attribute_cost, 5)
  assert.equal(cat.family, 'Elemental Penetration')
  assert.deepEqual(cat.requires, ['Hit'])
  assert.deepEqual(cat.excludes, [])
  assert.deepEqual(cat.coverage, { damage: 'scored', freeze: 'scored', durability: 'none' })
  assert.deepEqual([...cat.compatible_groups].sort(), expectedDamaging)
  assert.equal(cat.compatible_groups.includes('cleric'), false, 'Elemental Penetration must exclude Cleric (no Hit skill)')
  assert.equal(cat.compatible_groups.includes('ravenous-swarm'), true, 'Elemental Penetration is legal on Hit-capable Ravenous Swarm')

  const gen = generated.supports['Elemental Penetration']
  assert.ok(gen, 'Elemental Penetration must exist in data/generated/poe2-1.0.0.1.json')
  assert.equal(gen.granted_effect_id, 'SupportElementalPenetrationPlayer')
  assert.equal(gen.granted_effect_row, 1461)
  assert.equal(gen.gem.base_item_id, 'Metadata/Items/Gems/SupportGemElementalPenetration')
  assert.equal(gen.gem.base_item_row, 5668)
  assert.equal(gen.gem.skill_gem_row, 1299)
  assert.equal(gen.gem.tier.value, 2)
  assert.equal(gen.gem.roman_tier.value, 0)
  assert.equal(gen.gem.req_int.value, 100)
  assert.equal(gen.gem.req_str.value, 0)
  assert.equal(gen.gem.req_dex.value, 0)
  assert.equal(gen.stat_sets[0].stat_set_row, 1687)
  assert.equal(gen.stat_sets[0].constant_stats['base_penetrate_elemental_resistances_%'].value, 30)

  const pob = findPobSupportMapping('Elemental Penetration')
  assert.ok(pob)
  assert.equal(pob.skillId, 'SupportElementalPenetrationPlayer')
  assert.equal(pob.gemId, 'Metadata/Items/Gems/SupportGemElementalPenetration')
  assert.equal(pob.variantId, 'ElementalPenetrationSupport')

  assert.equal(supportValues.elementalPenetrationPercent, 30)
  assert.deepEqual(research.model_assumptions.elemental_penetration_support.value, {
    elemental_penetration_percent: 30,
    minimum_effective_resistance_percent: 0,
  })
})

test('exact PoE2 >= 0% floor penetration math at 75%, 30%, 15%, 0%, and -20% enemy elemental resistances', () => {
  // Direct helper contract (PoB2 CalcOffence.lua calcPenResist)
  assert.equal(effectiveElementalHitResistance(100, 30), 70)
  assert.equal(effectiveElementalHitResistance(75, 30), 45)
  assert.equal(effectiveElementalHitResistance(30, 30), 0)
  assert.equal(effectiveElementalHitResistance(15, 30), 0, 'Cannot penetrate below 0%')
  assert.equal(effectiveElementalHitResistance(0, 30), 0, '0% stays 0%')
  assert.equal(effectiveElementalHitResistance(-20, 30), -20, 'Negative resistance stays unchanged (never reduced further or clamped up)')
  assert.equal(effectiveElementalHitResistance(30, 0), 30, 'Zero penetration leaves resistance unchanged')

  // Verify Cold (Frost Mage), Fire (Arsonist), and Lightning (Storm Mage) across all 5 resistance tiers
  const resistCases = [
    { resist: 75, expectedEff: 45, expectedRatio: 0.55 / 0.25 }, // 2.2x
    { resist: 30, expectedEff: 0, expectedRatio: 1.0 / 0.70 },  // +42.857%
    { resist: 15, expectedEff: 0, expectedRatio: 1.0 / 0.85 },  // +17.647% (clamped at 0% floor)
    { resist: 0, expectedEff: 0, expectedRatio: 1.0 },          // unchanged
    { resist: -20, expectedEff: -20, expectedRatio: 1.0 },      // unchanged (factor 1.20 both ways)
  ]

  for (const { resist, expectedEff, expectedRatio } of resistCases) {
    const a = {
      ...baseAssumptions,
      enemy_cold_resistance: resist,
      enemy_fire_resistance: resist,
      enemy_lightning_resistance: resist,
    }
    // Cold spell: Skeletal Frost Mage (pure Cold)
    const fmBare = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, [])], 10, a, {})
    const fmPen = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Elemental Penetration'])], 10, a, {})
    near(fmPen.damage.singleTarget, fmBare.damage.singleTarget * expectedRatio, `Frost Mage Cold boss DPS at ${resist}%`)
    near(fmPen.damage.multipleMobs, fmBare.damage.multipleMobs * expectedRatio, `Frost Mage Cold pack DPS at ${resist}%`)
    near(fmPen.freezePressure.singleTarget, fmBare.freezePressure.singleTarget * expectedRatio, `Frost Mage boss Freeze at ${resist}%`)
    near(fmPen.freezePressure.multipleMobs, fmBare.freezePressure.multipleMobs * expectedRatio, `Frost Mage pack Freeze at ${resist}%`)
    assert.equal(fmPen.durability, fmBare.durability, `Elemental Penetration never changes Durability at ${resist}%`)

    // Lightning spell: Skeletal Storm Mage (pure Lightning)
    const smBare = calculateArmyMetrics([mkUnit('storm_mage', 'Skeletal Storm Mage', 11, [])], 11, a, {})
    const smPen = calculateArmyMetrics([mkUnit('storm_mage', 'Skeletal Storm Mage', 11, ['Elemental Penetration'])], 11, a, {})
    near(smPen.damage.singleTarget, smBare.damage.singleTarget * expectedRatio, `Storm Mage Lightning boss DPS at ${resist}%`)
    near(smPen.damage.multipleMobs, smBare.damage.multipleMobs * expectedRatio, `Storm Mage Lightning pack DPS at ${resist}%`)

    // Mixed Physical + Fire attack: Skeletal Arsonist (30% Phys / 70% Fire)
    const arHitsBare = calculateArmyHits([mkUnit('arsonist', 'Skeletal Arsonist', 10, [])], 10, a, {}, true)
    const arHitsPen = calculateArmyHits([mkUnit('arsonist', 'Skeletal Arsonist', 10, ['Elemental Penetration'])], 10, a, {}, true)
    assert.equal(arHitsBare[0].trace.mitigation.nonCritical.elementalPenetration, undefined, 'Clean trace omits elementalPenetration when 0')
    assert.equal(arHitsPen[0].trace.mitigation.nonCritical.elementalPenetration, 30, 'Trace records elementalPenetration = 30 when active')
    near(arHitsPen[0].trace.mitigation.nonCritical.factor.fire, 1 - expectedEff / 100, `Arsonist Fire factor at ${resist}%`)
    near(arHitsPen[0].nonCritical.mitigated.fire[0], arHitsBare[0].nonCritical.mitigated.fire[0] * expectedRatio, `Arsonist Fire hit at ${resist}%`)
    assert.deepEqual(arHitsPen[0].nonCritical.mitigated.physical, arHitsBare[0].nonCritical.mitigated.physical, `Arsonist Physical portion unchanged at ${resist}%`)
  }
})

test('Physical, Chaos (including Lich Unholy Might Extra Chaos), and Poison stay strictly unchanged', () => {
  const a = {
    ...baseAssumptions,
    enemy_armour: 500,
    enemy_cold_resistance: 50,
    enemy_fire_resistance: 50,
    enemy_lightning_resistance: 50,
    enemy_chaos_resistance: 50,
    ascendancy: {
      class: 'lich',
      necromantic_conduit: true,
      necromantic_conduit_uptime: 1,
      blackened_heart: true,
      max_mana: 1000,
    },
  }

  // Pure Physical + Extra Chaos + Poison unit (Ravenous Swarm)
  const swarmBare = mkUnit('ravenous_swarm', 'Ravenous Swarm', 10, [], { actors_per_count: 4, poison: { chance: 1 } })
  const swarmPen = mkUnit('ravenous_swarm', 'Ravenous Swarm', 10, ['Elemental Penetration'], { actors_per_count: 4, poison: { chance: 1 } })
  const mBare = calculateArmyMetrics([swarmBare], 10, a, {})
  const mPen = calculateArmyMetrics([swarmPen], 10, a, {})
  const hBare = calculateArmyHits([swarmBare], 10, a, {}, true)
  const hPen = calculateArmyHits([swarmPen], 10, a, {}, true)

  assert.ok(hBare[0].nonCritical.raw.chaos[0] > 0, 'Lich Unholy Might produces positive Chaos hit')
  assert.ok(mBare.poison.singleTarget.damage > 0, 'Ravenous Swarm produces positive Poison DPS')
  assert.deepEqual(hPen[0].nonCritical.mitigated.physical, hBare[0].nonCritical.mitigated.physical, 'Physical hit untouched')
  assert.deepEqual(hPen[0].nonCritical.mitigated.chaos, hBare[0].nonCritical.mitigated.chaos, 'Lich Unholy Might Chaos hit untouched even at 50% Chaos resist')
  near(hPen[0].trace.mitigation.nonCritical.factor.chaos, 0.5, 'Chaos resistance factor remains 0.50 (never penetrated)')
  assert.deepEqual(mPen.damage, mBare.damage, 'Total Physical + Chaos + Poison DPS strictly unchanged')
  assert.deepEqual(mPen.poison, mBare.poison, 'Poison load strictly unchanged')

  // Frost Mage with Lich Unholy Might: Cold is penetrated (50% -> 20% = x1.6), Extra Chaos stays at 50% resist (x1.0)
  const fmBareHits = calculateArmyHits([mkUnit('mage_current', 'Skeletal Frost Mage', 10, [])], 10, a, {}, true)
  const fmPenHits = calculateArmyHits([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Elemental Penetration'])], 10, a, {}, true)
  near(fmPenHits[0].nonCritical.mitigated.cold[0], fmBareHits[0].nonCritical.mitigated.cold[0] * (0.8 / 0.5), 'Frost Mage Cold hit penetrated 50% -> 20%')
  assert.deepEqual(fmPenHits[0].nonCritical.mitigated.chaos, fmBareHits[0].nonCritical.mitigated.chaos, 'Frost Mage Extra Chaos hit NOT penetrated')
})

test('Frost Mage & Frost Wraith Freeze buildup speedup at 30% Cold resist and 0 change at 0% Cold resist', () => {
  for (const [profile, name] of [['mage_current', 'Skeletal Frost Mage'], ['frost_wraith', 'Frost Wraith']]) {
    const a30 = { ...baseAssumptions, enemy_cold_resistance: 30, freeze_threshold: 4746, pack_freeze_threshold: 791 }
    const a0 = { ...baseAssumptions, enemy_cold_resistance: 0, freeze_threshold: 4746, pack_freeze_threshold: 791 }

    const m30Bare = calculateArmyMetrics([mkUnit(profile, name, 10, [])], 10, a30, {})
    const m30Pen = calculateArmyMetrics([mkUnit(profile, name, 10, ['Elemental Penetration'])], 10, a30, {})
    const f30Bare = calculateFreezeControl(m30Bare, a30)
    const f30Pen = calculateFreezeControl(m30Pen, a30)
    near(m30Pen.freezePressure.singleTarget, m30Bare.freezePressure.singleTarget / 0.7, `${name} Freeze pressure ×1/0.7 at 30% Cold resist`)
    near(f30Pen.singleTarget.firstFreeze.seconds, f30Bare.singleTarget.firstFreeze.seconds * 0.7, `${name} boss first-Freeze time ×0.7 at 30% Cold resist`)
    near(f30Pen.multipleMobs.firstFreeze.seconds, f30Bare.multipleMobs.firstFreeze.seconds * 0.7, `${name} pack first-Freeze time ×0.7 at 30% Cold resist`)

    const m0Bare = calculateArmyMetrics([mkUnit(profile, name, 10, [])], 10, a0, {})
    const m0Pen = calculateArmyMetrics([mkUnit(profile, name, 10, ['Elemental Penetration'])], 10, a0, {})
    assert.deepEqual(m0Pen.freezePressure, m0Bare.freezePressure, `${name} 0 Freeze change at 0% Cold resist`)
  }
})

test('Sceptre added Elemental attack damage and Elemental Attunement interact cleanly on Physical attackers', () => {
  // 1. Physical Warrior with sceptre added Fire + Cold attack damage at 30% elemental resistance
  const sceptreAssumptions = {
    ...baseAssumptions,
    enemy_cold_resistance: 30,
    enemy_fire_resistance: 45,
    enemy_lightning_resistance: 0,
    sceptre_mods: {
      ally_added_attack_fire: [20, 40],
      ally_added_attack_cold: [10, 20],
    },
  }
  const wBare = calculateArmyHits([mkUnit('warrior', 'Skeletal Warrior', 10, [])], 10, sceptreAssumptions, {})
  const wPen = calculateArmyHits([mkUnit('warrior', 'Skeletal Warrior', 10, ['Elemental Penetration'])], 10, sceptreAssumptions, {})
  assert.deepEqual(wPen[0].nonCritical.mitigated.physical, wBare[0].nonCritical.mitigated.physical, 'Warrior Physical hit unchanged')
  near(wPen[0].nonCritical.mitigated.fire[0], wBare[0].nonCritical.mitigated.fire[0] * (0.85 / 0.55), 'Sceptre Fire portion penetrated 45% -> 15%')
  near(wPen[0].nonCritical.mitigated.cold[1], wBare[0].nonCritical.mitigated.cold[1] * (1.0 / 0.7), 'Sceptre Cold portion penetrated 30% -> 0%')

  // 2. Physical Sniper with Cold Attunement + Elemental Penetration at 30% Cold resist
  const sAtt = calculateArmyMetrics([mkUnit('sniper', 'Skeletal Sniper', 10, ['Cold Attunement'])], 10, baseAssumptions, {})
  const sAttPen = calculateArmyMetrics([mkUnit('sniper', 'Skeletal Sniper', 10, ['Cold Attunement', 'Elemental Penetration'])], 10, baseAssumptions, {})
  assert.ok(sAttPen.damage.singleTarget > sAtt.damage.singleTarget, 'Sniper Cold Attunement + Elemental Penetration increases DPS at 30% Cold resist')
  near(sAttPen.freezePressure.singleTarget, sAtt.freezePressure.singleTarget / 0.7, 'Sniper Cold Attunement Freeze buildup scales ×1/0.7 with Elemental Penetration')

  // 3. Cleric and duplicate Elemental Penetration rejection across hit, capacity, candidate, and custom APIs
  const clericPen = [mkUnit('cleric', 'Skeletal Cleric', 13, ['Elemental Penetration'])]
  assert.throws(() => calculateArmyHits(clericPen, 13, baseAssumptions, {}), /Support is not legal on Skeletal Cleric/)
  assert.throws(() => calculateArmyCapacityByUnit(clericPen, 13, baseAssumptions, {}), /Support is not legal on Skeletal Cleric/)
  assert.throws(() => calculateArmyCapacity(clericPen, 13, baseAssumptions, {}), /Support is not legal on Skeletal Cleric/)
  assert.throws(() => calculateArmyHits([mkUnit('warrior', 'Skeletal Warrior', 10, ['Elemental Penetration', 'Elemental Penetration'])], 10, baseAssumptions, {}), /Duplicate Elemental Penetration support/)
  const compared = compareMinionOptions(journal, research, { overrides: { spirit: 100, effective_level: 13, groups: onlyGroups(['cleric', 'warrior']) } })
  const clericEval = evaluateMinionCandidate(compared.snapshot, compared.assumptions, [{ group: 'cleric', count: 1, supports: ['Elemental Penetration'] }])
  assert.equal(clericEval.candidate, null)
  assert.ok(clericEval.reasons.some(r => /Incompatible support: cleric/.test(r)))
  const clericCustom = compareCustomArmy(compared, [{ group: 'cleric', count: 1, supports: ['Elemental Penetration'] }])
  assert.equal(clericCustom.status, 'infeasible')
})

test('exact search brute-force oracle parity across 0%/30%/75%/-20% resistances, partial & full supports, d4jf tie-break, Tier 2 gating, +5 Int, and Muster', () => {
  // 1. Dead-socket d4jf check in partial mode: never socket Elemental Penetration when enemy resists <= 0% OR unit deals 0 elemental damage!
  for (const resist of [0, -20]) {
    const zeroRes = compareMinionOptions(journal, research, {
      objective: 'dps',
      overrides: {
        spirit: 60,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        excluded_supports: smallPool(['Elemental Penetration', 'Rapid Casting I']),
        target: { cold_resistance: resist, fire_resistance: resist, lightning_resistance: resist },
        groups: onlyGroups(['frost-mage']),
      },
    })
    assert.deepEqual(
      zeroRes.rows[0].candidate.allocations[0].supports,
      ['Rapid Casting I'],
      `Partial mode at ${resist}% resist never sockets dead Elemental Penetration`,
    )
  }

  // Pure Physical Warrior at 30% elemental resist with no elemental source never sockets dead Elemental Penetration in partial mode
  const physOnly = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      excluded_supports: smallPool(['Elemental Penetration', 'Brutality I']),
      target: { cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
      groups: onlyGroups(['warrior']),
    },
  })
  assert.deepEqual(physOnly.rows[0].candidate.allocations[0].supports, ['Brutality I'], 'Pure Physical Warrior never sockets dead Elemental Penetration in partial mode')

  // At 30% and 75% Cold resist, Frost Mage eagerly picks Elemental Penetration!
  for (const resist of [30, 75]) {
    const posRes = compareMinionOptions(journal, research, {
      objective: 'dps',
      overrides: {
        spirit: 60,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        excluded_supports: smallPool(['Elemental Penetration', 'Rapid Casting I']),
        target: { cold_resistance: resist, fire_resistance: resist, lightning_resistance: resist },
        groups: onlyGroups(['frost-mage']),
      },
    })
    assert.deepEqual(
      posRes.rows[0].candidate.allocations[0].supports,
      ['Elemental Penetration', 'Rapid Casting I'],
      `Frost Mage adopts Elemental Penetration at ${resist}% Cold resist`,
    )
  }

  // Tier 2 support_gems_by_level gating & +5 Int attribute limit
  const tier1Only = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 60,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      support_gems_by_level: { 1: 4, 2: 0 },
      excluded_supports: smallPool(['Elemental Penetration', 'Rapid Casting I']),
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.deepEqual(tier1Only.rows[0].candidate.allocations[0].supports, ['Rapid Casting I'], 'Level 1 uncut gems lock out Tier 2 Elemental Penetration')

  const tier2Available = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 60,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      support_gems_by_level: { 1: 1, 2: 1 },
      excluded_supports: smallPool(['Elemental Penetration', 'Rapid Casting I']),
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.deepEqual(tier2Available.rows[0].candidate.allocations[0].supports, ['Elemental Penetration', 'Rapid Casting I'], 'Level 2 uncut gem unlocks Tier 2 Elemental Penetration')

  const intLimited = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 60,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      attributes: { intelligence: 5 },
      excluded_supports: smallPool(['Elemental Penetration', 'Rapid Casting I']),
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.deepEqual(intLimited.rows[0].candidate.allocations[0].supports, ['Elemental Penetration'], '5 Int allows only one Int gem and picks stronger Elemental Penetration (+42.86%) over Rapid Casting I (+15%)')

  // 2. Exhaustive brute-force oracle parity across 0%, 30%, 75%, -20% resists, partial & full supports, Tier 2 inventory, +5 Int, and Muster
  const oracleCases = [
    {
      label: '30% resist partial + Muster (Frost Mage + Warrior)',
      overrides: {
        spirit: 80,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        target: { cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        excluded_supports: smallPool(['Elemental Penetration', 'Cold Attunement', 'Rapid Casting I', 'Brutality I', 'Muster']),
        groups: onlyGroups(['frost-mage', 'warrior']),
      },
      objectives: ['balanced', 'dps', 'dpsControl', 'defensive'],
    },
    {
      label: '75% resist + support_gems_by_level Tier 2 + 10 Int limit',
      overrides: {
        spirit: 85,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        support_gems_by_level: { 1: 2, 2: 1 },
        attributes: { intelligence: 10 },
        target: { cold_resistance: 75, fire_resistance: 75, lightning_resistance: 75 },
        excluded_supports: smallPool(['Elemental Penetration', 'Controlled Destruction', 'Rapid Casting I', 'Muster', 'Brutality II']),
        groups: onlyGroups(['frost-mage', 'arsonist']),
      },
      objectives: ['balanced', 'dps'],
    },
    {
      label: '0% resist partial & full mode parity (dead-socket tiebreak vs full socket fill)',
      overrides: {
        spirit: 75,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        target: { cold_resistance: 0, fire_resistance: 0, lightning_resistance: 0 },
        excluded_supports: smallPool(['Elemental Penetration', 'Rapid Casting I', 'Brutality I', 'Muster']),
        groups: onlyGroups(['frost-mage', 'warrior']),
      },
      objectives: ['balanced', 'dps'],
    },
    {
      label: '-20% resist full-support mode parity (negative resist unchanged)',
      overrides: {
        spirit: 75,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: true,
        target: { cold_resistance: -20, fire_resistance: -20, lightning_resistance: -20 },
        excluded_supports: smallPool(['Elemental Penetration', 'Rapid Casting I', 'Controlled Destruction', 'Brutality I', 'Muster']),
        groups: onlyGroups(['frost-mage', 'warrior']),
      },
      objectives: ['balanced', 'dps'],
    },
  ]

  for (const tc of oracleCases) {
    const { snapshot, assumptions } = prepareMinionComparison(journal, research, { overrides: tc.overrides })
    const rawExhaustive = searchMusterMinions(snapshot, assumptions).candidates
    const sockets = tc.overrides.support_sockets ?? 4
    const exhaustive = tc.overrides.require_full_supports
      ? rawExhaustive.filter(c => c.allocations.every(a => a.supports.length === sockets))
      : rawExhaustive
    assert.ok(exhaustive.length > 0, `${tc.label}: exhaustive domain must be nonempty`)
    for (const objective of tc.objectives) {
      for (const includeSupportVariants of [false, true]) {
        const oracle = rankMinionCandidates(consume => exhaustive.forEach(consume), 'averageDps', includeSupportVariants, assumptions, objective)
        const actual = compareMinionOptions(journal, research, { overrides: tc.overrides, metric: 'averageDps', includeSupportVariants, objective })
        near(actual.reference.damage, oracle.reference.damage, `${tc.label}/${objective}/${includeSupportVariants} ref.damage`)
        near(actual.reference.durability, oracle.reference.durability, `${tc.label}/${objective}/${includeSupportVariants} ref.durability`)
        near(actual.reference.freezePressure, oracle.reference.freezePressure, `${tc.label}/${objective}/${includeSupportVariants} ref.freeze`)
        assert.deepEqual(
          actual.rows.map(r => r.candidate.id),
          oracle.rows.map(r => r.candidate.id),
          `${tc.label}/${objective}/${includeSupportVariants} exact row ID parity`,
        )
        for (let i = 0; i < actual.rows.length; i++) {
          near(actual.rows[i].fitScore, oracle.rows[i].fitScore, `${tc.label}/${objective}/${includeSupportVariants} row ${i} fitScore`)
        }
      }
    }
  }
})

test('calculation trace, area-power.ts, cadence-kill-time.ts, PoB2 & GGG exports, and share URL round-trip', async () => {
  // 1. Calculation trace at 30%, 15% (0% floor), and -20% (no-op below 0%) — zero semicolons
  for (const [resist, pattern] of [
    [30, /30% − 30% Elemental Penetration = 0% effective → ×1/],
    [15, /15% − 30% Elemental Penetration = 0% effective \(0% floor\) → ×1/],
    [-20, /-20% \(Elemental Penetration 30% cannot lower resistance below 0%\) → ×1\.2/],
  ]) {
    const compared = compareMinionOptions(journal, research, {
      overrides: {
        spirit: 80,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        target: { cold_resistance: resist, fire_resistance: resist, lightning_resistance: resist },
        groups: onlyGroups(['frost-mage']),
      },
    })
    const custom = compareCustomArmy(compared, [{ group: 'frost-mage', count: 1, supports: ['Elemental Penetration'] }])
    assert.equal(custom.status, 'feasible')
    const ctx = { snapshot: compared.snapshot, assumptions: compared.assumptions, reference: compared.reference, metric: 'averageDps', objective: 'balanced' }
    const trace = traceLineup(ctx, custom.candidate)
    const sections = traceSections(ctx, custom.candidate, trace)
    const serialized = JSON.stringify(sections)
    assert.equal(serialized.includes(';'), false, `Trace at ${resist}% must contain zero semicolons`)
    assert.ok(serialized.includes('sup_int.lua#L10367-L10395'), `Trace at ${resist}% cites pinned sup_int.lua lines`)
    const shard = sections[0].sections[0].sections.find(s => s.title === 'Ice Shard projectile')
    const resLine = shard.lines.find(l => l.label === 'Enemy Cold resistance')
    assert.match(resLine.value, pattern, `Trace resistance line at ${resist}%`)
    assert.ok(resLine.sources.some(s => s.title.includes('Elemental Penetration')), `Trace cites Elemental Penetration source at ${resist}%`)
  }

  // 2. Area Power & discrete cadence: Elemental Penetration raises Rare offence ceiling and speeds discrete kill at 30% resist while holding is unchanged; 0 change at 0% resist
  const bareUnits = [mkUnit('mage_current', 'Skeletal Frost Mage', 15, [], { count: 4 })]
  const penUnits = [mkUnit('mage_current', 'Skeletal Frost Mage', 15, ['Elemental Penetration'], { count: 4 })]
  const ap30 = { ...research.damage_assumptions, shock_uptime: 0, enemy_cold_resistance: 30, enemy_fire_resistance: 30, enemy_lightning_resistance: 30 }
  const ap0 = { ...ap30, enemy_cold_resistance: 0, enemy_fire_resistance: 0, enemy_lightning_resistance: 0 }

  const barePower30 = summarizePowerLevel({ units: bareUnits, assumptions: ap30, extraShield: 0 })
  const penPower30 = summarizePowerLevel({ units: penUnits, assumptions: ap30, extraShield: 0 })
  assert.ok(penPower30.offence.maxAreaLevel > barePower30.offence.maxAreaLevel, `Elemental Penetration raises Rare damage ceiling at 30% resist (${penPower30.offence.maxAreaLevel} > ${barePower30.offence.maxAreaLevel})`)
  assert.equal(penPower30.holding.maxAreaLevel, barePower30.holding.maxAreaLevel, 'Elemental Penetration leaves holding ceiling unchanged')
  assert.equal(summarizeRareKillHorizon({ units: penUnits, assumptions: ap30 }).maxAreaLevel, penPower30.offence.maxAreaLevel)
  assert.equal(summarizeHoldingHorizon({ units: penUnits, assumptions: ap30, extraShield: 0 }).maxAreaLevel, penPower30.holding.maxAreaLevel)

  const barePower0 = summarizePowerLevel({ units: bareUnits, assumptions: ap0, extraShield: 0 })
  const penPower0 = summarizePowerLevel({ units: penUnits, assumptions: ap0, extraShield: 0 })
  assert.equal(penPower0.offence.maxAreaLevel, barePower0.offence.maxAreaLevel, '0% resist gives identical damage ceiling')

  const bareCadence30 = estimateAreaCadence({ units: bareUnits, assumptions: ap30 }, 55).byRarity.rare
  const penCadence30 = estimateAreaCadence({ units: penUnits, assumptions: ap30 }, 55).byRarity.rare
  assert.ok(penCadence30.discreteSeconds < bareCadence30.discreteSeconds, `Elemental Penetration speeds up discrete kill time at 30% resist (${penCadence30.discreteSeconds} < ${bareCadence30.discreteSeconds})`)
  const bareCadence0 = estimateAreaCadence({ units: bareUnits, assumptions: ap0 }, 55).byRarity.rare
  const penCadence0 = estimateAreaCadence({ units: penUnits, assumptions: ap0 }, 55).byRarity.rare
  near(penCadence0.discreteSeconds, bareCadence0.discreteSeconds, '0% resist leaves discrete kill time unchanged')

  // 3. PoB2 export/import round-trip
  const pobCode = await exportLineupToPobCode({
    spirit: 200,
    commonLevel: 10,
    quality: 0,
    allocations: [
      { group: 'frost-mage', count: 2, level: 10, quality: 0, supports: ['Cold Attunement', 'Elemental Penetration'] },
      { group: 'arsonist', count: 2, level: 10, quality: 0, supports: ['Fire Attunement', 'Elemental Penetration'] },
    ],
  })
  const reimported = await importPobCode(pobCode, research)
  assert.equal(reimported.ok, true)
  assert.deepEqual(reimported.sandboxRows.find(r => r.group === 'frost-mage').supports, ['Cold Attunement', 'Elemental Penetration'])
  assert.deepEqual(reimported.sandboxRows.find(r => r.group === 'arsonist').supports, ['Fire Attunement', 'Elemental Penetration'])

  // 3b. PoB2 import handling for converted 1.0 legacy item IDs vs unmapped pre-1.0 records
  const legacyXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="50" className="Witch" />
  <Skills>
    <SkillSet id="1">
      <Skill enabled="true" slot="None">
        <Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalFrostMage" variantId="SkeletalFrostMage" level="10" quality="0" enabled="true" count="2" />
        <Gem nameSpec="Elemental Penetration" skillId="SupportElementalPenetrationPlayer" gemId="Metadata/Items/Gems/SupportGemFirePenetration" variantId="ElementalPenetrationSupport" level="1" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" slot="None">
        <Gem nameSpec="Skeletal Arsonist" skillId="SummonSkeletalArsonistsPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalArsonist" variantId="SkeletalArsonist" level="10" quality="0" enabled="true" count="1" />
        <Gem nameSpec="Fire Penetration" skillId="SupportFirePenetrationPlayer" gemId="Metadata/Items/Gems/SupportGemFirePenetration" variantId="FirePenetrationSupport" level="1" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" slot="None">
        <Gem nameSpec="Skeletal Storm Mage" skillId="SummonSkeletalStormMagesPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalStormMage" variantId="SkeletalStormMage" level="10" quality="0" enabled="true" count="1" />
        <Gem nameSpec="Legacy Cold Pen Item Only" gemId="Metadata/Items/Gems/SupportGemColdPenetration" level="1" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
</PathOfBuilding2>`
  const legacyImported = await importPobCode(await encodeXmlToPobCode(legacyXml), research)
  assert.equal(legacyImported.ok, true)
  assert.deepEqual(legacyImported.sandboxRows.find(r => r.group === 'frost-mage').supports, ['Elemental Penetration'], 'Converted 1.0 legacy item ID with current skill/variant ID imports as Elemental Penetration')
  assert.deepEqual(legacyImported.sandboxRows.find(r => r.group === 'arsonist').supports, [], 'Pre-1.0 Fire Penetration skill/variant ID is ignored')
  assert.deepEqual(legacyImported.sandboxRows.find(r => r.group === 'storm-mage').supports, [], 'Legacy item ID alone without 1.0 skill/variant ID is ignored')

  // 4. GGG .build export maps Elemental Penetration to exact BaseItemTypes ID
  const snap = normalizeMinionPlanning(journal, research, { spirit: 200, effective_level: 10 })
  const ggg = exportGggBuild({
    allocations: [
      { group: 'frost-mage', count: 2, supports: ['Elemental Penetration'] },
    ],
  }, { snapshot: snap, rank: 1, commonLevel: 10 })
  assert.deepEqual(ggg.build.skills[0].support_skills, ['Metadata/Items/Gems/SupportGemElementalPenetration'])

  // 5. Share URL nosup round-trip
  const encoded = encodeShareUrl({
    overrides: { excluded_supports: ['Elemental Penetration'] },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.match(encoded, /[?&]nosup=elemental-penetration(&|$)/)
  const decoded = decodeShareUrl(encoded, research)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides.excluded_supports, ['Elemental Penetration'])
})
