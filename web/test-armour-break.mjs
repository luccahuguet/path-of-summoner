import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { evaluateAreaLevel, summarizeRareKillHorizon } from './src/area-power.ts'
import { estimateAreaCadence } from './src/cadence-kill-time.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import {
  armyBreaksArmour,
  armourBreakHorizonRange,
  armourDemolisherIMore,
  calculateArmyArmourBreak,
  calculateArmyHits,
  calculateArmyMetrics,
  corrosionArmourBreakPercent,
  defaultArmourBreakHorizonSeconds,
  derivedArmourBreakUptime,
  fullyBrokenArmourDurationSeconds,
  fullyBrokenArmourPhysicalDamageTakenIncrease,
  ravenousSwarmArmourBreakOnHit,
  resolveArmourBreakUptime,
  unitEnablesArmourBreak,
  validateArmourBreakHorizon,
  validateArmourBreakUptime,
} from './src/minion-budget.ts'
import {
  attributeMinions,
  attributionLine,
  compareCustomArmy,
  compareMinionOptions,
  prepareMinionComparison,
  rankMinionCandidates,
} from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import {
  contributionInputs,
  createMinionRankingSearch,
  evaluateMinionCandidate,
} from './src/minion-search.ts'
import { compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { buildLineupPobXml, exportLineupToPobCode, findPobSupportMapping, importPobCode } from './src/pob-code.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

// Independent hand-computed Content Update 1.0.0 Armour Break fixtures (REFERENCES.md#armour-break-corrosion-and-armour-demolisher-i-pos-hfgg-checked-2026-12-12).
// Pinned PoB2 dcfa74d1:
//   Misc.lua#L199: BaseBrokenArmourDurationMs = 15000 (15 s on monsters)
//   Misc.lua#L170 & CalcPerform.lua#L799-L804: SunderedArmourIncreasedPhysicalDamageTaken = 25 (PhysicalDamageTaken INC 25 on ModFlag.Hit)
//   ConfigOptions.lua#L1722: Armour OVERRIDE 0 when ArmourFullyBroken
//   Gems.lua#L6573-L6591 / sup_dex.lua#L1571-L1599: Corrosion (Tier 1, +5 Dex, 30% of Poison damage as Armour Break)
//   Gems.lua#L9439-L9455 / sup_str.lua#L289-L323: Armour Demolisher I (Tier 1, +5 Str, +50% more Armour Break effect)
//   Skills/minion.lua#L1331-L1350: RavenousSwarmAttack apply_X_armour_break_on_hit (Lv 1-20)
const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const catalog = research.planning_catalog
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${label} ${a} != ${b}`)

const swarmUnit = (level, supports = [], extra = {}) => ({
  name: 'Ravenous Swarm',
  count: 1,
  actors_per_count: level <= 8 ? 3 : level <= 16 ? 4 : 5,
  base_spirit: [30, 30],
  role: 'test',
  damage_profile: 'ravenous_swarm',
  effective_level: level,
  quality: 0,
  supports,
  poison: { chance: 1 },
  impact_radius_units: null,
  ...extra,
})

const sniperUnit = (level, supports = [], count = 1) => ({
  name: 'Skeletal Sniper',
  count,
  base_spirit: [33, 33],
  role: 'test',
  damage_profile: 'sniper',
  effective_level: level,
  quality: 0,
  supports,
  impact_radius_units: null,
})

const frostMageUnit = (level, supports = [], count = 1) => ({
  name: 'Skeletal Frost Mage',
  count,
  base_spirit: [43, 43],
  role: 'test',
  damage_profile: 'mage_current',
  effective_level: level,
  quality: 0,
  supports,
  impact_radius_units: 8,
})

test('Verified 1.0.0 data for Corrosion, Armour Demolisher I, and Ravenous Swarm apply_X_armour_break_on_hit (Lv 1-40), plus PoB2 and GGG .build round-trips', async () => {
  assert.equal(fullyBrokenArmourDurationSeconds, 15)
  assert.equal(fullyBrokenArmourPhysicalDamageTakenIncrease, 0.25)
  assert.equal(corrosionArmourBreakPercent, 0.3)
  assert.equal(armourDemolisherIMore, 1.5)
  assert.equal(defaultArmourBreakHorizonSeconds, 15)
  assert.deepEqual([...armourBreakHorizonRange], [1, 300])
  assert.equal(research.damage_assumptions.armour_break_uptime, undefined, 'Default mode omits manual armour_break_uptime so derived mode is active')
  assert.equal(research.damage_assumptions.armour_break_horizon_seconds, 15, 'Default fight horizon is 15 s')
  assert.deepEqual(
    [...ravenousSwarmArmourBreakOnHit],
    [
      1, 2, 2, 3, 4, 5, 8, 11, 16, 23,
      33, 45, 54, 65, 82, 98, 105, 112, 119, 127,
      135, 144, 154, 164, 174, 185, 197, 210, 223, 238,
      253, 269, 286, 304, 322, 341, 372, 405, 445, 500,
    ],
  )

  const extracted = JSON.parse(readFileSync(fileURLToPath(new URL('../data/generated/poe2-1.0.0.1.json', import.meta.url)), 'utf8'))
  const swarmLevels = extracted.minion_skills.RavenousSwarmAttack.stat_sets[0].levels
  for (let lv = 1; lv <= 40; lv++) {
    assert.equal(
      swarmLevels[String(lv)].additional_stats.apply_X_armour_break_on_hit.value,
      ravenousSwarmArmourBreakOnHit[lv - 1],
      `Lv ${lv} apply_X_armour_break_on_hit matches extracted .datc64`,
    )
  }

  const corrosion = catalog.supports.find(s => s.name === 'Corrosion')
  const demolisher = catalog.supports.find(s => s.name === 'Armour Demolisher I')
  assert.ok(corrosion && demolisher, 'Both supports exist in catalog')
  assert.equal(corrosion.tier, 1)
  assert.equal(corrosion.attribute, 'dexterity')
  assert.equal(corrosion.attribute_cost, 5)
  assert.equal(corrosion.family, 'Corrosion')
  assert.deepEqual(corrosion.coverage, { damage: 'scored', freeze: 'none', durability: 'none' })
  assert.equal(demolisher.tier, 1)
  assert.equal(demolisher.attribute, 'strength')
  assert.equal(demolisher.attribute_cost, 5)
  assert.equal(demolisher.family, 'Armour Demolisher')
  assert.deepEqual(demolisher.coverage, { damage: 'scored', freeze: 'none', durability: 'none' })

  // Compatible with all 19 Hit-dealing modeled minions (every modeled minion except cleric).
  const expectedHitGroups = catalog.skills.filter(s => s.id !== 'cleric').map(s => s.id).sort()
  assert.deepEqual([...corrosion.compatible_groups].sort(), expectedHitGroups)
  assert.deepEqual([...demolisher.compatible_groups].sort(), expectedHitGroups)

  // PoB2 support mappings and full encode/decode round-trip.
  assert.deepEqual(findPobSupportMapping('Corrosion'), {
    name: 'Corrosion',
    skillId: 'SupportCorrosionPlayer',
    gemId: 'Metadata/Items/Gems/SupportGemCorrosion',
    variantId: 'Corrosion',
  })
  assert.deepEqual(findPobSupportMapping('Armour Demolisher I'), {
    name: 'Armour Demolisher I',
    skillId: 'SupportArmourDemolisherPlayer',
    gemId: 'Metadata/Items/Gems/SupportGemDemolisher',
    variantId: 'ArmourDemolisherSupport',
  })

  const pobInput = {
    spirit: 120,
    commonLevel: 9,
    quality: 0,
    allocations: [
      { group: 'ravenous-swarm', count: 1, level: 9, quality: 0, supports: ['Corrosion', 'Armour Demolisher I'] },
      { group: 'sniper', count: 2, level: 9, quality: 0, supports: ['Brutality I', 'Rapid Attacks I'] },
    ],
  }
  const xml = buildLineupPobXml(pobInput)
  assert.ok(xml.includes('skillId="SupportCorrosionPlayer"'))
  assert.ok(xml.includes('gemId="Metadata/Items/Gems/SupportGemCorrosion"'))
  assert.ok(xml.includes('skillId="SupportArmourDemolisherPlayer"'))
  assert.ok(xml.includes('gemId="Metadata/Items/Gems/SupportGemDemolisher"'))
  const pobCode = await exportLineupToPobCode(pobInput)
  const imported = await importPobCode(pobCode, research)
  assert.equal(imported.ok, true)
  assert.deepEqual(
    imported.sandboxRows.find(r => r.group === 'ravenous-swarm')?.supports,
    ['Corrosion', 'Armour Demolisher I'],
  )

  // GGG .build export emits verified BaseItemTypes IDs with zero semicolons.
  const snap = normalizeMinionPlanning(journal, research, {
    spirit: 120,
    effective_level: 9,
    groups: { 'ravenous-swarm': { summoned: true } },
  })
  const ggg = exportGggBuild({ allocations: pobInput.allocations }, { snapshot: snap, commonLevel: 9 })
  const swarmEntry = ggg.build.skills.find(s => s.id === 'Metadata/Items/Gem/SkillGemRavenousSwarm')
  assert.deepEqual(swarmEntry.support_skills, [
    'Metadata/Items/Gems/SupportGemCorrosion',
    'Metadata/Items/Gems/SupportGemDemolisher',
  ])
  assert.equal(ggg.json.includes(';'), false)
})

test('Exact Physical hit mitigation formula (0 Armour + 25% Phys hit damage taken blended by uptime), Elemental/Spell/Freeze/Poison strictly unchanged, and enemy_armour = 0 gives zero gain', () => {
  for (const invalid of [-0.1, 1.01, NaN, Infinity]) {
    assert.throws(() => validateArmourBreakUptime(invalid), /Armour Break uptime must be between 0 and 1/)
    assert.throws(() => calculateArmyHits([], 1, { ...research.damage_assumptions, armour_break_uptime: invalid }, {}), /Armour Break uptime must be between 0 and 1/)
    assert.throws(() => normalizeMinionPlanning(journal, research, { combat: { armour_break_uptime: invalid } }), /Invalid combat override: armour_break_uptime/)
  }
  for (const invalidHorizon of [0, -5, 0.5, 300.1, NaN, Infinity]) {
    assert.throws(() => validateArmourBreakHorizon(invalidHorizon), /Armour Break fight horizon must be a finite number from 1 to 300 seconds/)
    assert.throws(() => calculateArmyHits([], 1, { ...research.damage_assumptions, armour_break_horizon_seconds: invalidHorizon }, {}), /Armour Break fight horizon must be a finite number from 1 to 300 seconds/)
    assert.throws(() => normalizeMinionPlanning(journal, research, { combat: { armour_break_horizon_seconds: invalidHorizon } }), /Invalid combat override: armour_break_horizon_seconds/)
  }

  const base = {
    ...research.damage_assumptions,
    shock_uptime: 0,
    warrior_attack_uptime: 0.5,
    ranged_firing_uptime: 1,
    enemy_armour: 500,
    enemy_cold_resistance: 30,
    enemy_fire_resistance: 30,
    enemy_lightning_resistance: 30,
    enemy_chaos_resistance: 0,
    pack_targets: 3,
    pack_formation: 'ideal',
  }

  // Hand-check Skeletal Sniper Lv 10 (actor 20 -> allyDamage[20] = 50.39 -> floor = 50 -> 50*1.15 = 57.5 -> [40, 74], mean = 57; crit [80, 148], mean = 114).
  const sniper = sniperUnit(10, ['Cold Attunement']) // Physical [40, 74] + Cold [10, 18.5]
  const mage = frostMageUnit(10, ['Cold Attunement']) // Pure Cold spell
  const swarm = swarmUnit(10, [])

  const sniperUnbroken = calculateArmyMetrics([sniper], 10, { ...base, armour_break_uptime: 0 }, {})
  const sniperAtZeroArmour = calculateArmyMetrics([sniper], 10, { ...base, enemy_armour: 0, armour_break_uptime: 0 }, {})
  const mageUnbroken = calculateArmyMetrics([mage], 10, { ...base, armour_break_uptime: 0 }, {})
  const swarmUnbroken = calculateArmyMetrics([swarm], 10, { ...base, armour_break_uptime: 0 }, {})

  // Compute Sniper's exact Physical-only and Cold-only unmitigated/mitigated DPS by hand.
  const [sniperHitUnbroken] = calculateArmyHits([sniper], 10, { ...base, armour_break_uptime: 0 }, {})
  const physMeanNC = 57
  const physMeanC = 114
  const redNC = 500 / (500 + 10 * physMeanNC)
  const redC = 500 / (500 + 10 * physMeanC)
  const rateNC = (1 / 1.5) * 0.95
  const rateC = (1 / 1.5) * 0.05
  const coldMeanNC = (10 + 18.5) / 2
  const coldMeanC = coldMeanNC * 2
  const expectedColdDps = (coldMeanNC * rateNC + coldMeanC * rateC) * 0.7

  for (const u of [0, 0.5, 1]) {
    const assump = { ...base, armour_break_uptime: u }
    const combinedHits = calculateArmyHits([sniper, mage, swarm], 10, assump, {})
    const sniperHit = combinedHits.find(h => h.unit === 'Skeletal Sniper')
    const expectedPhysFactorNC = (1 - u) * (1 - redNC) + u * 1.25
    const expectedPhysFactorC = (1 - u) * (1 - redC) + u * 1.25
    const expectedSniperDps = physMeanNC * expectedPhysFactorNC * rateNC + physMeanC * expectedPhysFactorC * rateC + expectedColdDps

    const sniperActualDps =
      ((sniperHit.nonCritical.mitigated.physical[0] + sniperHit.nonCritical.mitigated.physical[1]) / 2 +
        (sniperHit.nonCritical.mitigated.cold[0] + sniperHit.nonCritical.mitigated.cold[1]) / 2) * sniperHit.nonCritical.rate +
      ((sniperHit.critical.mitigated.physical[0] + sniperHit.critical.mitigated.physical[1]) / 2 +
        (sniperHit.critical.mitigated.cold[0] + sniperHit.critical.mitigated.cold[1]) / 2) * sniperHit.critical.rate
    near(sniperActualDps, expectedSniperDps, `Sniper blended Phys+Cold DPS at uptime=${u}`)

    // Sniper Cold hit & Freeze buildup are strictly unchanged across all uptimes.
    near(sniperHit.nonCritical.mitigated.cold[0], sniperHitUnbroken.nonCritical.mitigated.cold[0], `Sniper Cold min unchanged at u=${u}`)
    near(sniperHit.nonCritical.mitigated.cold[1], sniperHitUnbroken.nonCritical.mitigated.cold[1], `Sniper Cold max unchanged at u=${u}`)

    // Pure-Elemental Frost Mage DPS and Freeze pressure are strictly unchanged across all uptimes.
    const mageWithSwarm = calculateArmyMetrics([mage, swarm], 10, assump, {})
    const swarmOnly = calculateArmyMetrics([swarm], 10, assump, {})
    near(mageWithSwarm.damage.singleTarget - swarmOnly.damage.singleTarget, mageUnbroken.damage.singleTarget, `Frost Mage Boss DPS strictly unchanged at u=${u}`)
    near(mageWithSwarm.damage.multipleMobs - swarmOnly.damage.multipleMobs, mageUnbroken.damage.multipleMobs, `Frost Mage Pack DPS strictly unchanged at u=${u}`)
    near(mageWithSwarm.freezePressure.singleTarget, mageUnbroken.freezePressure.singleTarget, `Frost Mage Freeze strictly unchanged at u=${u}`)

    // Ravenous Swarm Poison Chaos DoT is strictly unchanged across all uptimes.
    near(
      swarmOnly.damage.singleTarget - swarmOnly.poison.direct.singleTarget,
      swarmUnbroken.damage.singleTarget - swarmUnbroken.poison.direct.singleTarget,
      `Ravenous Swarm Poison strictly unchanged at u=${u}`,
    )
  }

  // With enemy_armour = 0, Fully Broken Armour cannot activate -> 0 Armour Break gain.
  assert.equal(armyBreaksArmour([sniper, swarm], { ...base, enemy_armour: 0, armour_break_uptime: 1 }), false)
  const zeroArmourCombined = calculateArmyMetrics([sniper, swarm], 10, { ...base, enemy_armour: 0, armour_break_uptime: 1 }, {})
  const zeroArmourSwarm = calculateArmyMetrics([swarm], 10, { ...base, enemy_armour: 0, armour_break_uptime: 0 }, {})
  near(
    zeroArmourCombined.damage.singleTarget - zeroArmourSwarm.damage.singleTarget,
    sniperAtZeroArmour.damage.singleTarget,
    'enemy_armour = 0 yields strictly zero Armour Break gain',
  )

  // Inactive Armour Breaker (acting = 0 or melee uptime = 0) yields strictly zero Armour Break gain.
  const idleSwarm = swarmUnit(10, [], { presence: { present: 1, acting: 0 } })
  assert.equal(armyBreaksArmour([sniper, idleSwarm], { ...base, armour_break_uptime: 1 }), false)
  assert.equal(unitEnablesArmourBreak(idleSwarm, { ...base, armour_break_uptime: 1 }), false)
  const sniperWithIdleSwarm = calculateArmyMetrics([sniper, idleSwarm], 10, { ...base, armour_break_uptime: 1 }, {})
  near(sniperWithIdleSwarm.damage.singleTarget, sniperUnbroken.damage.singleTarget, 'Idle Ravenous Swarm gives 0 Armour Break gain')

  // Without any Armour Breaker, Sniper alone receives 0 Armour Break gain.
  assert.equal(armyBreaksArmour([sniper], { ...base, armour_break_uptime: 1 }), false)
  near(
    calculateArmyMetrics([sniper], 10, { ...base, armour_break_uptime: 1 }, {}).damage.singleTarget,
    sniperUnbroken.damage.singleTarget,
    'Sniper alone gives 0 Armour Break gain',
  )
})

test('Exact armourBreakPerSecond and timeToFullBreakSeconds: Ravenous Swarm alone vs Corrosion vs Armour Demolisher I vs both (Lucca setup)', () => {
  const assumptions = {
    ...research.damage_assumptions,
    shock_uptime: 0,
    warrior_attack_uptime: 0.5,
    enemy_armour: 364, // Lv 38 generic monster armour
    enemy_chaos_resistance: 0,
    armour_break_uptime: 1,
  }
  // Lv 9 Ravenous Swarm: 4 swarms, attackTime = 0.7 s, 50% melee uptime -> 4 * (1 / 0.7) * 0.5 = 20 / 7 hits/s.
  // apply_X_armour_break_on_hit[9] = 16 -> native break/s = (20 / 7) * 16 = 320 / 7 = 45.714285714285715.
  // Single-target capped Poison DPS at Lv 9 (raw phys [24, 45], mean 34.5, * 1.05 crit = 36.225, * 0.2 = 7.245 DPS).
  // Corrosion break/s = 0.30 * 7.245 = 2.1735.
  const expectedNative = (4 * 0.5 / 0.7) * 16
  const expectedCorrosion = 0.3 * 7.245

  const alone = calculateArmyArmourBreak([swarmUnit(9, [])], 9, assumptions, {})
  near(alone.armourBreakPerSecond, expectedNative, 'Ravenous Swarm alone break/s')
  near(alone.timeToFullBreakSeconds, 364 / expectedNative, 'Ravenous Swarm alone time-to-break')
  assert.equal(alone.active, true)
  assert.equal(alone.byUnit[0].hasCorrosion, false)
  assert.equal(alone.byUnit[0].hasArmourDemolisher, false)

  const withCorrosion = calculateArmyArmourBreak([swarmUnit(9, ['Corrosion'])], 9, assumptions, {})
  near(withCorrosion.byUnit[0].nativeBreakPerSecond, expectedNative)
  near(withCorrosion.byUnit[0].corrosionBreakPerSecond, expectedCorrosion)
  near(withCorrosion.armourBreakPerSecond, expectedNative + expectedCorrosion, '+ Corrosion break/s')
  near(withCorrosion.timeToFullBreakSeconds, 364 / (expectedNative + expectedCorrosion), '+ Corrosion time-to-break')

  const withDemolisher = calculateArmyArmourBreak([swarmUnit(9, ['Armour Demolisher I'])], 9, assumptions, {})
  near(withDemolisher.armourBreakPerSecond, expectedNative * 1.5, '+ Armour Demolisher I break/s')
  near(withDemolisher.timeToFullBreakSeconds, 364 / (expectedNative * 1.5), '+ Armour Demolisher I time-to-break')

  // Lucca's exact setup: Ravenous Swarm + Corrosion + Armour Demolisher I.
  const luccaSetup = calculateArmyArmourBreak([swarmUnit(9, ['Corrosion', 'Armour Demolisher I'])], 9, assumptions, {})
  near(luccaSetup.armourBreakPerSecond, (expectedNative + expectedCorrosion) * 1.5, '+ Corrosion + Armour Demolisher I break/s')
  near(luccaSetup.timeToFullBreakSeconds, 364 / ((expectedNative + expectedCorrosion) * 1.5), '+ Corrosion + Armour Demolisher I time-to-break')
  assert.ok(luccaSetup.timeToFullBreakSeconds < withDemolisher.timeToFullBreakSeconds)
  assert.ok(withDemolisher.timeToFullBreakSeconds < withCorrosion.timeToFullBreakSeconds)
  assert.ok(withCorrosion.timeToFullBreakSeconds < alone.timeToFullBreakSeconds)

  // Derived mode (default when armour_break_uptime is undefined): u = max(0, 1 - T_break / horizon).
  const derivedBase = {
    ...research.damage_assumptions,
    shock_uptime: 0,
    warrior_attack_uptime: 0.5,
    enemy_armour: 364,
    enemy_chaos_resistance: 0,
  }
  assert.equal(derivedBase.armour_break_uptime, undefined)
  const aloneDerived = calculateArmyArmourBreak([swarmUnit(9, [])], 9, derivedBase, {})
  const corrDerived = calculateArmyArmourBreak([swarmUnit(9, ['Corrosion'])], 9, derivedBase, {})
  const demoDerived = calculateArmyArmourBreak([swarmUnit(9, ['Armour Demolisher I'])], 9, derivedBase, {})
  const bothDerived = calculateArmyArmourBreak([swarmUnit(9, ['Corrosion', 'Armour Demolisher I'])], 9, derivedBase, {})
  assert.equal(aloneDerived.source, 'derived')
  assert.equal(aloneDerived.horizonSeconds, 15)
  assert.equal(aloneDerived.manualUptime, null)
  near(aloneDerived.uptime, Math.max(0, 1 - (364 / expectedNative) / 15), 'Derived uptime = max(0, 1 - T_break / 15)')
  near(corrDerived.uptime, Math.max(0, 1 - (364 / (expectedNative + expectedCorrosion)) / 15), 'Corrosion raises derived uptime')
  near(demoDerived.uptime, Math.max(0, 1 - (364 / (expectedNative * 1.5)) / 15), 'Armour Demolisher I raises derived uptime')
  near(bothDerived.uptime, Math.max(0, 1 - (364 / ((expectedNative + expectedCorrosion) * 1.5)) / 15), 'Corrosion + Armour Demolisher I raises derived uptime further')
  assert.ok(bothDerived.uptime > demoDerived.uptime && demoDerived.uptime > corrDerived.uptime && corrDerived.uptime > aloneDerived.uptime)

  // When T_break >= horizon, derived uptime clamps cleanly to 0 and active = false.
  const shortHorizon = calculateArmyArmourBreak([swarmUnit(9, [])], 9, { ...derivedBase, armour_break_horizon_seconds: 5 }, {})
  assert.equal(shortHorizon.source, 'derived')
  assert.equal(shortHorizon.horizonSeconds, 5)
  assert.ok(shortHorizon.timeToFullBreakSeconds > 5)
  assert.equal(shortHorizon.uptime, 0)
  assert.equal(shortHorizon.active, false)
  // Adding Armour Demolisher I brings break time under 5.4 s (and under 6 s horizon activates Fully Broken Armour!).
  const horizon6Bare = calculateArmyArmourBreak([swarmUnit(9, [])], 9, { ...derivedBase, armour_break_horizon_seconds: 6 }, {})
  const horizon6Demo = calculateArmyArmourBreak([swarmUnit(9, ['Armour Demolisher I'])], 9, { ...derivedBase, armour_break_horizon_seconds: 6 }, {})
  assert.equal(horizon6Bare.active, false, 'Bare Swarm takes 7.96 s > 6 s horizon -> inactive')
  assert.equal(horizon6Demo.active, true, 'Demolisher Swarm takes 5.31 s < 6 s horizon -> active')
  assert.ok(horizon6Demo.uptime > 0.11)

  // enemy_armour = 0 gives derived uptime 0 and active = false.
  const zeroArmourDerived = calculateArmyArmourBreak([swarmUnit(9, ['Armour Demolisher I'])], 9, { ...derivedBase, enemy_armour: 0 }, {})
  assert.equal(zeroArmourDerived.uptime, 0)
  assert.equal(zeroArmourDerived.active, false)
  assert.equal(zeroArmourDerived.timeToFullBreakSeconds, null)
  assert.equal(derivedArmourBreakUptime(50, 0, 15), 0)
  assert.equal(derivedArmourBreakUptime(0, 500, 15), 0)
  assert.deepEqual(resolveArmourBreakUptime(50, { enemy_armour: 500, armour_break_uptime: 0.4 }), { uptime: 0.4, source: 'manual', horizonSeconds: 15, manualUptime: 0.4 })

  // Sceptre ally_attack_speed_percent speeds up Swarm native break rate and raises derived uptime.
  const sceptreFast = calculateArmyArmourBreak([swarmUnit(9, [])], 9, { ...derivedBase, sceptre_mods: { ally_attack_speed_percent: 20 } }, {})
  near(sceptreFast.armourBreakPerSecond, expectedNative * 1.2, 'Sceptre +20% ally Attack Speed raises native break/s by ×1.20')
  assert.ok(sceptreFast.uptime > aloneDerived.uptime)

  // Corrosion and Armour Demolisher I add ZERO invented flat DPS multiplier (verified in manual mode where uptime is fixed).
  const metricsAlone = calculateArmyMetrics([swarmUnit(9, [])], 9, assumptions, {})
  const metricsLucca = calculateArmyMetrics([swarmUnit(9, ['Corrosion', 'Armour Demolisher I'])], 9, assumptions, {})
  near(metricsLucca.damage.singleTarget, metricsAlone.damage.singleTarget, 'Corrosion + Armour Demolisher I add no invented flat Boss DPS when uptime is fixed')
  near(metricsLucca.damage.multipleMobs, metricsAlone.damage.multipleMobs, 'Corrosion + Armour Demolisher I add no invented flat Pack DPS when uptime is fixed')
  // In derived mode, they strictly raise army Physical DPS ONLY via higher derived Fully Broken Armour uptime!
  const metricsAloneDerived = calculateArmyMetrics([swarmUnit(9, []), sniperUnit(9, [], 3)], 9, derivedBase, {})
  const metricsCorrDerived = calculateArmyMetrics([swarmUnit(9, ['Corrosion']), sniperUnit(9, [], 3)], 9, derivedBase, {})
  const metricsDemoDerived = calculateArmyMetrics([swarmUnit(9, ['Armour Demolisher I']), sniperUnit(9, [], 3)], 9, derivedBase, {})
  const metricsBothDerived = calculateArmyMetrics([swarmUnit(9, ['Corrosion', 'Armour Demolisher I']), sniperUnit(9, [], 3)], 9, derivedBase, {})
  assert.ok(metricsCorrDerived.damage.singleTarget > metricsAloneDerived.damage.singleTarget, 'Corrosion strictly raises army Boss DPS in derived mode')
  assert.ok(metricsDemoDerived.damage.singleTarget > metricsCorrDerived.damage.singleTarget, 'Armour Demolisher I beats Corrosion alone in derived mode')
  assert.ok(metricsBothDerived.damage.singleTarget > metricsDemoDerived.damage.singleTarget, 'Corrosion + Armour Demolisher I strictly beats Armour Demolisher I alone')

  // Corrosion enables Armour Break on a hypothetical Poisoning skill that lacks native Armour Break.
  const poisonSniper = { ...sniperUnit(9, ['Corrosion']), poison: { chance: 1 } }
  const poisonSniperNoCorr = { ...sniperUnit(9, []), poison: { chance: 1 } }
  assert.equal(armyBreaksArmour([poisonSniperNoCorr], assumptions), false, 'Poisoning Sniper without Corrosion does not break Armour')
  assert.equal(armyBreaksArmour([poisonSniper], assumptions), true, 'Poisoning Sniper with Corrosion breaks Armour')
  const poisonBreak = calculateArmyArmourBreak([poisonSniper], 9, assumptions, {})
  assert.equal(poisonBreak.byUnit[0].nativeBreakPerSecond, 0)
  assert.ok(poisonBreak.byUnit[0].corrosionBreakPerSecond > 0)
  assert.ok(poisonBreak.timeToFullBreakSeconds > 0)
  // At 100% enemy Chaos resistance, Poison deals 0 damage so Corrosion breaks 0 Armour.
  assert.equal(armyBreaksArmour([poisonSniper], { ...assumptions, enemy_chaos_resistance: 100 }), false)

  // contributionInputs suppresses armour_break_uptime by default, and sets explicit 1 / fraction when passed.
  assert.equal(contributionInputs(sniperUnit(9), assumptions)[2].armour_break_uptime, 0)
  assert.equal(contributionInputs(sniperUnit(9), assumptions, 0, true)[2].armour_break_uptime, 1)
  assert.equal(contributionInputs(sniperUnit(9), derivedBase, 0, 0.65)[2].armour_break_uptime, 0.65)
})

test('100% Exact search matches independent brute-force oracle in derived mode (10s/15s/30s + Shock) and manual mode (0/0.5/1) across full and partial supports', () => {
  const r = structuredClone(research)
  const testSupports = ['Brutality I', 'Cold Attunement', 'Rapid Attacks I', 'Corrosion', 'Armour Demolisher I', 'Muster']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => testSupports.includes(s.name))
  const activeIds = ['ravenous-swarm', 'sniper', 'warrior', 'frost-mage']
  for (const s of r.planning_catalog.skills) s.max_count = s.id === 'ravenous-swarm' || s.id === 'frost-mage' ? 1 : 2

  const subsets = (list, maxLen, exactLen = false) => {
    const out = []
    const walk = (i, cur) => {
      if (!exactLen || cur.length === maxLen) out.push(cur)
      if (cur.length === maxLen) return
      for (let j = i; j < list.length; j++) walk(j + 1, [...cur, list[j]])
    }
    walk(0, [])
    return out
  }

  const configs = [
    { label: 'derived 15s (default)', combat: { shock_uptime: 0 }, armour: 600 },
    { label: 'derived 10s', combat: { shock_uptime: 0, armour_break_horizon_seconds: 10 }, armour: 600 },
    { label: 'derived 30s', combat: { shock_uptime: 0, armour_break_horizon_seconds: 30 }, armour: 600 },
    { label: 'manual 0%', combat: { shock_uptime: 0, armour_break_uptime: 0 }, armour: 600 },
    { label: 'manual 50%', combat: { shock_uptime: 0, armour_break_uptime: 0.5 }, armour: 600 },
    { label: 'manual 100%', combat: { shock_uptime: 0, armour_break_uptime: 1 }, armour: 600 },
  ]

  for (const cfg of configs) {
    const isDerived = cfg.combat.armour_break_uptime === undefined
    for (const fullSupports of [false, true]) {
      const overrides = {
        spirit: 80,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: fullSupports,
        target: { armour: cfg.armour, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: cfg.combat,
        groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: activeIds.includes(s.id) }])),
      }
      const { snapshot, assumptions } = prepareMinionComparison(journal, r, { overrides })

      // Independent exhaustive oracle over every feasible count/support combination.
      const expected = []
      for (let rs = 0; rs <= 1; rs++) for (let sn = 0; sn <= 2; sn++) for (let w = 0; w <= 2; w++) for (let fm = 0; fm <= 1; fm++) {
        if (rs * 30 + sn * 33 + w * 22 + fm * 43 > 80) continue
        const picked = [['frost-mage', fm], ['ravenous-swarm', rs], ['sniper', sn], ['warrior', w]].filter(([, c]) => c > 0)
        if (!picked.length) continue
        const loadoutsFor = id => {
          const legal = r.planning_catalog.supports
            .filter(s =>
              s.compatible_groups.includes(id)
              && (fullSupports || Object.values(s.coverage).includes('scored'))
              && ((s.name !== 'Corrosion' && s.name !== 'Armour Demolisher I') || (id === 'ravenous-swarm' && (fullSupports || isDerived))),
            )
            .map(s => s.name)
            .sort()
          return subsets(legal, 2, fullSupports)
        }
        const visit = (i, allocations) => {
          if (i === picked.length) {
            const ev = evaluateMusterCandidate(snapshot, assumptions, allocations)
            if (!ev.candidate) return
            const direct = calculateArmyMetrics(ev.candidate.units, 1, assumptions, {})
            near(ev.candidate.metrics.damage.singleTarget, direct.damage.singleTarget, `${cfg.label} oracle matches direct boss DPS`)
            near(ev.candidate.metrics.damage.multipleMobs, direct.damage.multipleMobs, `${cfg.label} oracle matches direct pack DPS`)
            near(ev.candidate.metrics.durability, direct.durability, `${cfg.label} oracle matches direct durability`)
            expected.push(ev.candidate)
            return
          }
          const [group, count] = picked[i]
          for (const supports of loadoutsFor(group)) visit(i + 1, [...allocations, { group, count, supports }])
        }
        visit(0, [])
      }
      assert.ok(expected.length > 0, `Oracle non-empty for ${cfg.label} full=${fullSupports}`)

      const allowedSupports = fullSupports
        ? undefined
        : r.planning_catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)

      for (const objective of ['balanced', 'dps', 'defensive']) {
        const oracle = rankMinionCandidates(consume => expected.forEach(consume), 'averageDps', false, assumptions, objective)
        const factory = createMusterRankingSearch(snapshot, assumptions, allowedSupports, 'averageDps', true, fullSupports, undefined, objective).batch
        const ranked = rankMinionCandidates(
          (consume, canImprove, reference) => factory(consume, undefined, canImprove, reference ? undefined : 'averageDps', reference),
          'averageDps',
          false,
          assumptions,
          objective,
        )
        near(ranked.reference.damage, oracle.reference.damage, `ref.damage ${cfg.label} full=${fullSupports} obj=${objective}`)
        near(ranked.reference.durability, oracle.reference.durability, `ref.durability ${cfg.label} full=${fullSupports} obj=${objective}`)
        near(ranked.reference.freezePressure, oracle.reference.freezePressure, `ref.freeze ${cfg.label} full=${fullSupports} obj=${objective}`)
        assert.deepEqual(
          ranked.rows.map(row => row.candidate.id),
          oracle.rows.map(row => row.candidate.id),
          `Exact top-10 ID parity ${cfg.label} full=${fullSupports} obj=${objective}`,
        )
        ranked.rows.forEach((row, idx) => near(row.fitScore, oracle.rows[idx].fitScore, `row[${idx}] fitScore`))
      }
    }
  }

  // Dedicated Shock + Ravenous Swarm + Corrosion oracle: verifies Shock scaling Corrosion's Poison-based break rate matches exact search to 1e-9.
  {
    const shockIds = ['ravenous-swarm', 'lightning-wraith', 'sniper']
    const overrides = {
      spirit: 135,
      effective_level: 10,
      bones_of_ullr_efficiency_percent: 0,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      require_full_supports: false,
      target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
      combat: { shock_uptime: 0.5 },
      groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: shockIds.includes(s.id) }])),
    }
    const { snapshot, assumptions } = prepareMinionComparison(journal, r, { overrides })
    const expected = []
    for (let rs = 0; rs <= 1; rs++) for (let lw = 0; lw <= 1; lw++) for (let sn = 0; sn <= 2; sn++) {
      if (rs * 30 + lw * 71 + sn * 33 > 135) continue
      const picked = [['lightning-wraith', lw], ['ravenous-swarm', rs], ['sniper', sn]].filter(([, c]) => c > 0)
      if (!picked.length) continue
      const loadoutsFor = id => {
        const legal = r.planning_catalog.supports
          .filter(s => s.compatible_groups.includes(id) && ((s.name !== 'Corrosion' && s.name !== 'Armour Demolisher I') || id === 'ravenous-swarm'))
          .map(s => s.name)
          .sort()
        return subsets(legal, 2, false)
      }
      const visit = (i, allocations) => {
        if (i === picked.length) {
          const ev = evaluateMusterCandidate(snapshot, assumptions, allocations)
          if (!ev.candidate) return
          const direct = calculateArmyMetrics(ev.candidate.units, 1, assumptions, {})
          near(ev.candidate.metrics.damage.singleTarget, direct.damage.singleTarget, 'Shock+Corrosion oracle matches direct boss DPS')
          near(ev.candidate.metrics.damage.multipleMobs, direct.damage.multipleMobs, 'Shock+Corrosion oracle matches direct pack DPS')
          expected.push(ev.candidate)
          return
        }
        const [group, count] = picked[i]
        for (const supports of loadoutsFor(group)) visit(i + 1, [...allocations, { group, count, supports }])
      }
      visit(0, [])
    }
    const allowedSupports = r.planning_catalog.supports.map(s => s.name)
    for (const objective of ['balanced', 'dps']) {
      const oracle = rankMinionCandidates(consume => expected.forEach(consume), 'averageDps', false, assumptions, objective)
      const factory = createMusterRankingSearch(snapshot, assumptions, allowedSupports, 'averageDps', true, false, undefined, objective).batch
      const ranked = rankMinionCandidates(
        (consume, canImprove, reference) => factory(consume, undefined, canImprove, reference ? undefined : 'averageDps', reference),
        'averageDps',
        false,
        assumptions,
        objective,
      )
      near(ranked.reference.damage, oracle.reference.damage, `Shock+Corrosion ref.damage (${objective})`)
      assert.deepEqual(ranked.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id), `Shock+Corrosion exact top-10 ID parity (${objective})`)
    }
  }

  // Verify Ravenous Swarm boosts Physical Sniper/Warrior/Reaver DPS when armour_break_uptime = 1 vs 0, while giving 0 boost to pure-Elemental Frost Mage.
  const physBase = {
    spirit: 120,
    effective_level: 10,
    free_warriors_from_sceptre: 0,
    target: { armour: 600 },
    groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: ['ravenous-swarm', 'sniper', 'frost-mage'].includes(s.id) }])),
  }
  const cmpOn = compareMinionOptions(journal, research, { objective: 'dps', overrides: { ...physBase, combat: { shock_uptime: 0, armour_break_uptime: 1 } } })
  const cmpOff = compareMinionOptions(journal, research, { objective: 'dps', overrides: { ...physBase, combat: { shock_uptime: 0, armour_break_uptime: 0 } } })
  const sniperSwarmOn = compareCustomArmy(cmpOn, [
    { group: 'sniper', count: 2, supports: ['Brutality I', 'Rapid Attacks I'] },
    { group: 'ravenous-swarm', count: 1, supports: ['Corrosion', 'Armour Demolisher I'] },
  ])
  const sniperSwarmOff = compareCustomArmy(cmpOff, [
    { group: 'sniper', count: 2, supports: ['Brutality I', 'Rapid Attacks I'] },
    { group: 'ravenous-swarm', count: 1, supports: ['Corrosion', 'Armour Demolisher I'] },
  ])
  assert.equal(sniperSwarmOn.status, 'feasible')
  assert.equal(sniperSwarmOff.status, 'feasible')
  const sniperShareOn = sniperSwarmOn.unitBreakdowns.find(u => u.group === 'sniper').damage.singleTarget
  const sniperShareOff = sniperSwarmOff.unitBreakdowns.find(u => u.group === 'sniper').damage.singleTarget
  assert.ok(sniperShareOn > sniperShareOff * 1.3, 'Ravenous Swarm Armour Break boosts Sniper Physical Boss DPS substantially')

  const mageSwarmOn = compareCustomArmy(cmpOn, [
    { group: 'frost-mage', count: 1, supports: ['Cold Attunement', 'Rapid Casting I'] },
    { group: 'ravenous-swarm', count: 1, supports: ['Corrosion', 'Armour Demolisher I'] },
  ])
  const mageSwarmOff = compareCustomArmy(cmpOff, [
    { group: 'frost-mage', count: 1, supports: ['Cold Attunement', 'Rapid Casting I'] },
    { group: 'ravenous-swarm', count: 1, supports: ['Corrosion', 'Armour Demolisher I'] },
  ])
  near(
    mageSwarmOn.unitBreakdowns.find(u => u.group === 'frost-mage').damage.singleTarget,
    mageSwarmOff.unitBreakdowns.find(u => u.group === 'frost-mage').damage.singleTarget,
    'Ravenous Swarm Armour Break gives 0 boost to pure-Elemental Frost Mage',
  )
})

test('compareCustomArmy, attributeMinions, calculation trace, CLI, and share URL round-trip for derived and manual Armour Break', () => {
  // Default derived mode (15 s horizon): no manual armour_break_uptime set.
  const derivedOverrides = {
    spirit: 120,
    effective_level: 9,
    free_warriors_from_sceptre: 0,
    target: { armour: 364 },
    combat: { shock_uptime: 0 },
    groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: ['ravenous-swarm', 'sniper'].includes(s.id) }])),
  }
  const derivedComparison = compareMinionOptions(journal, research, { objective: 'dps', overrides: derivedOverrides })
  const custom = compareCustomArmy(derivedComparison, [
    { group: 'sniper', count: 2, supports: ['Brutality I', 'Rapid Attacks I'] },
    { group: 'ravenous-swarm', count: 1, supports: ['Corrosion', 'Armour Demolisher I'] },
  ])
  assert.equal(custom.status, 'feasible')
  assert.equal(custom.armourBreak.active, true)
  assert.equal(custom.armourBreak.source, 'derived')
  assert.equal(custom.armourBreak.horizonSeconds, 15)
  assert.ok(custom.armourBreak.armourBreakPerSecond > 70)
  assert.ok(custom.armourBreak.timeToFullBreakSeconds > 4 && custom.armourBreak.timeToFullBreakSeconds < 6)
  near(custom.armourBreak.uptime, 1 - custom.armourBreak.timeToFullBreakSeconds / 15, 'derived custom uptime matches 1 - T_break / 15')

  // Attribution tags Ravenous Swarm with 'Enables Armour Break' and Sniper without it.
  const breakdowns = attributeMinions(derivedComparison.snapshot, custom.candidate, derivedComparison.assumptions, custom.hitComponents)
  const swarmIndex = custom.candidate.allocations.findIndex(a => a.group === 'ravenous-swarm')
  const sniperIndex = custom.candidate.allocations.findIndex(a => a.group === 'sniper')
  assert.equal(breakdowns[swarmIndex].enablesArmourBreak, true)
  assert.equal(breakdowns[sniperIndex].enablesArmourBreak, false)
  assert.match(attributionLine(custom, swarmIndex, 'averageDps'), /Enables Armour Break/)
  assert.doesNotMatch(attributionLine(custom, sniperIndex, 'averageDps'), /Enables Armour Break/)

  // Calculation trace matches candidate metrics identically and documents derived Armour Break + Corrosion + Armour Demolisher I with dcfa74d1 provenance and zero semicolons.
  const trace = traceLineup(derivedComparison, custom.candidate)
  near(trace.metrics.damage.singleTarget, custom.candidate.metrics.damage.singleTarget, 'trace Boss DPS matches candidate in derived mode')
  near(trace.metrics.damage.multipleMobs, custom.candidate.metrics.damage.multipleMobs, 'trace Pack DPS matches candidate in derived mode')
  const sections = traceSections(derivedComparison, custom.candidate, trace)
  const serializedTrace = JSON.stringify(sections)
  assert.equal(serializedTrace.includes(';'), false, 'Armour Break calculation trace contains zero semicolons')
  const armySection = sections.find(s => s.title === 'Army damage')
  const rateLine = armySection.lines.find(l => l.label === 'Armour Break rate')
  const effectLine = armySection.lines.find(l => l.label === 'Fully Broken Armour')
  assert.ok(rateLine && effectLine, 'Army damage section includes Armour Break rate and Fully Broken Armour lines')
  assert.match(rateLine.value, /Corrosion/)
  assert.match(rateLine.value, /Armour Demolisher I/)
  assert.match(rateLine.value, /breaks 364 Armour in/)
  assert.match(effectLine.value, /0 Armour \+ 25% Physical hit damage taken · derived: [\d.]+% over 15 s horizon/)
  assert.ok(effectLine.sources.some(s => s.source.includes('dcfa74d1') && s.source.includes('CalcPerform.lua#L799-L804')))
  assert.ok(compactTraceLines(derivedComparison, custom.candidate, 1, 'ABK', trace).some(l => l.includes('derived:') && l.includes('15 s horizon')))

  // Share URL omits default horizon (15) and omitted uptime, encodes non-default horizon and all manual uptimes (0, 0.5, 1).
  const defaultEncoded = encodeShareUrl({
    overrides: { ...publicDefaultInputs, combat: { armour_break_horizon_seconds: 15 } },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(defaultEncoded, '', 'Default horizon = 15 with derived mode produces empty share URL')

  const horizonEncoded = encodeShareUrl({
    overrides: { ...publicDefaultInputs, combat: { armour_break_horizon_seconds: 10 } },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.match(horizonEncoded, /combat=armour_break_horizon_seconds:10/)
  const horizonDecoded = decodeShareUrl(horizonEncoded, research)
  assert.equal(horizonDecoded.error, undefined)
  assert.equal(horizonDecoded.state.overrides.combat.armour_break_horizon_seconds, 10)
  assert.equal(horizonDecoded.state.overrides.combat.armour_break_uptime, undefined)

  for (const manualUptime of [0, 0.5, 1]) {
    const encoded = encodeShareUrl({
      overrides: { ...publicDefaultInputs, combat: { armour_break_uptime: manualUptime } },
      metric: 'averageDps',
      objective: 'balanced',
      case: 'default',
      includeSupportVariants: false,
    })
    assert.match(encoded, new RegExp(`combat=armour_break_uptime:${String(manualUptime).replace('.', '\\.')}`))
    const decoded = decodeShareUrl(encoded, research)
    assert.equal(decoded.error, undefined)
    assert.equal(decoded.state.overrides.combat.armour_break_uptime, manualUptime)
  }

  // CLI reports both derived mode and manual override clearly when Ravenous Swarm is enabled.
  const dir = mkdtempSync(join(tmpdir(), 'pos-armour-break-cli-'))
  try {
    const script = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
    const derivedFile = join(dir, 'derived.json')
    writeFileSync(derivedFile, JSON.stringify({ ...derivedOverrides, combat: { shock_uptime: 0, armour_break_horizon_seconds: 10 } }))
    const derivedOut = execFileSync(process.execPath, [script, '--planning', derivedFile], { encoding: 'utf8' })
    assert.match(derivedOut, /Armour Break 10 s horizon \(derived\)/)
    assert.match(derivedOut, /#1 Armour Break: [\d.]+\/s \(breaks 364 Armour in [\d.]+ s, Rare\/Unique 1x rate, 0 Armour \+ 25% Physical hit damage taken \(derived: [\d.]+% over 10 s horizon\)\)/)

    const manualFile = join(dir, 'manual.json')
    writeFileSync(manualFile, JSON.stringify({ ...derivedOverrides, combat: { shock_uptime: 0, armour_break_uptime: 0.5 } }))
    const manualOut = execFileSync(process.execPath, [script, '--planning', manualFile], { encoding: 'utf8' })
    assert.match(manualOut, /manual 50% Armour Break uptime/)
    assert.match(manualOut, /#1 Armour Break: [\d.]+\/s \(breaks 364 Armour in [\d.]+ s, Rare\/Unique 1x rate, 0 Armour \+ 25% Physical hit damage taken \(manual: 50% uptime\)\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Concrete ranking shift proof: Armour Demolisher I genuinely wins on Ravenous Swarm in default derived mode when breaking is the bottleneck, while Corrosion raises break speed and Brutality + Rage stays strong on long fights', () => {
  // Lucca-style Physical army: Snipers + free sceptre Warriors + Ravenous Swarm at Lv 15 (A65, 2023 Armour) and Lv 7 (A24, 126 Armour).
  const lv15Overrides = {
    spirit: 180,
    effective_level: 15,
    free_warriors_from_sceptre: 2,
    support_sockets: 2,
    required_groups: ['ravenous-swarm'],
    combat: { shock_uptime: 0 },
    groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: ['ravenous-swarm', 'sniper', 'warrior'].includes(s.id) }])),
  }
  const lv15Derived = compareMinionOptions(journal, research, { objective: 'dps', metric: 'singleTarget', overrides: lv15Overrides })
  const lv15TopSwarm = lv15Derived.rows[0].candidate.allocations.find(a => a.group === 'ravenous-swarm')
  assert.ok(lv15TopSwarm, 'Top lineup includes Ravenous Swarm')
  assert.ok(
    lv15TopSwarm.supports.includes('Armour Demolisher II'),
    `Default 15 s derived mode selects Armour Demolisher II on Ravenous Swarm (got [${lv15TopSwarm.supports.join(', ')}])`,
  )
  // When restricted to Level 1 uncut support gems, selects Armour Demolisher I.
  const lv15Lv1Only = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'singleTarget',
    overrides: { ...lv15Overrides, support_gems_by_level: { 1: 'unlimited' } },
  })
  const lv15Lv1Swarm = lv15Lv1Only.rows[0].candidate.allocations.find(a => a.group === 'ravenous-swarm')
  assert.ok(
    lv15Lv1Swarm.supports.includes('Armour Demolisher I'),
    `Lv 1-only 15 s derived mode selects Armour Demolisher I on Ravenous Swarm (got [${lv15Lv1Swarm.supports.join(', ')}])`,
  )

  // Default 4-socket Lv 15 / A65 (2023 Armour) at default 15 s horizon also puts Armour Demolisher II into #1 Ravenous Swarm.
  const lv15FourSock = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'singleTarget',
    overrides: { ...lv15Overrides, support_sockets: 4 },
  })
  const lv15FourSockSwarm = lv15FourSock.rows[0].candidate.allocations.find(a => a.group === 'ravenous-swarm')
  assert.ok(
    lv15FourSockSwarm.supports.includes('Armour Demolisher II'),
    `Lv 15 / A65 default 4-socket 15 s derived mode selects Armour Demolisher II on Ravenous Swarm (got [${lv15FourSockSwarm.supports.join(', ')}])`,
  )

  // Verify the same Physical army with Lv 7 / A24 (126 Armour) at 10 s horizon selects Armour Demolisher II!
  const lv7Overrides = {
    spirit: 160,
    effective_level: 7,
    free_warriors_from_sceptre: 2,
    support_sockets: 2,
    required_groups: ['ravenous-swarm'],
    combat: { shock_uptime: 0, armour_break_horizon_seconds: 10 },
    groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: ['ravenous-swarm', 'sniper', 'warrior'].includes(s.id) }])),
  }
  const lv7Derived = compareMinionOptions(journal, research, { objective: 'dps', metric: 'singleTarget', overrides: lv7Overrides })
  const lv7TopSwarm = lv7Derived.rows[0].candidate.allocations.find(a => a.group === 'ravenous-swarm')
  assert.ok(
    lv7TopSwarm.supports.includes('Armour Demolisher II'),
    `Lv 7 / A24 10 s derived mode selects Armour Demolisher II on Ravenous Swarm (got [${lv7TopSwarm.supports.join(', ')}])`,
  )

  // Compare Brutality I + Rage I vs Armour Demolisher I + Rapid Attacks I on that exact Lv 15 composition.
  const topAllocs = lv15Derived.rows[0].candidate.allocations
  const withBruRage = compareCustomArmy(lv15Derived, topAllocs.map(a => a.group === 'ravenous-swarm' ? { ...a, supports: ['Brutality I', 'Rage I'] } : a))
  const withDemoRapid = compareCustomArmy(lv15Derived, topAllocs.map(a => a.group === 'ravenous-swarm' ? { ...a, supports: ['Armour Demolisher I', 'Rapid Attacks I'] } : a))
  const withBare = compareCustomArmy(lv15Derived, topAllocs.map(a => a.group === 'ravenous-swarm' ? { ...a, supports: [] } : a))
  const withCorr = compareCustomArmy(lv15Derived, topAllocs.map(a => a.group === 'ravenous-swarm' ? { ...a, supports: ['Corrosion'] } : a))
  assert.ok(withDemoRapid.candidate.metrics.damage.singleTarget > withBruRage.candidate.metrics.damage.singleTarget, 'Armour Demolisher I + Rapid Attacks I strictly beats Brutality I + Rage I on Lv 15 default 15 s horizon')
  assert.ok(withCorr.armourBreak.armourBreakPerSecond > withBare.armourBreak.armourBreakPerSecond, 'Corrosion strictly raises armourBreakPerSecond')
  assert.ok(withCorr.armourBreak.uptime > withBare.armourBreak.uptime, 'Corrosion strictly raises derived uptime')
  assert.ok(withCorr.candidate.metrics.damage.singleTarget > withBare.candidate.metrics.damage.singleTarget, 'Corrosion strictly raises army Boss DPS over bare Swarm')

  // On a long boss fight (manual 100% steady-state + steady Rage, or 300 s horizon), Brutality II + Rage I beat Armour Demolisher + Rapid Attacks.
  const lv15Manual = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'singleTarget',
    overrides: { ...lv15Overrides, combat: { shock_uptime: 0, armour_break_uptime: 1, rage_mode: 'steady' } },
  })
  const manualTopSwarm = lv15Manual.rows[0].candidate.allocations.find(a => a.group === 'ravenous-swarm')
  assert.deepEqual(manualTopSwarm.supports, ['Brutality II', 'Rage I'], 'Manual 100% steady-state + steady Rage keeps Brutality II + Rage I on top')
  const lv15LongHorizon = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'singleTarget',
    overrides: { ...lv15Overrides, combat: { shock_uptime: 0, armour_break_horizon_seconds: 300 } },
  })
  const longTopSwarm = lv15LongHorizon.rows[0].candidate.allocations.find(a => a.group === 'ravenous-swarm')
  assert.deepEqual(longTopSwarm.supports, ['Brutality II', 'Rage I'], '300 s fight horizon keeps Brutality II + Rage I on top even in ramped Rage mode')
})

test('area-power.ts binary search and cadence-kill-time.ts stay monotonic and 100% consistent in derived Armour Break mode', () => {
  const units = [
    sniperUnit(10, ['Brutality I', 'Rapid Attacks I'], 3),
    swarmUnit(10, ['Armour Demolisher I']),
  ]
  const unitsBare = [
    sniperUnit(10, ['Brutality I', 'Rapid Attacks I'], 3),
    swarmUnit(10, []),
  ]
  for (const horizon of [10, 15]) {
    const assumptions = {
      ...research.damage_assumptions,
      shock_uptime: 0,
      enemy_cold_resistance: 30,
      enemy_fire_resistance: 30,
      enemy_lightning_resistance: 30,
      enemy_chaos_resistance: 0,
      armour_break_horizon_seconds: horizon,
    }
    assert.equal(assumptions.armour_break_uptime, undefined)
    let prevDps = Infinity
    let prevRareKill = 0
    let expectedMaxLevel = null
    const threshold = 5
    for (let lv = 1; lv <= 85; lv++) {
      const row = evaluateAreaLevel({ units, assumptions }, lv)
      assert.ok(row.singleTargetDps <= prevDps + 1e-12, `L${lv} singleTargetDps is non-increasing in derived mode (horizon=${horizon})`)
      assert.ok(row.killSeconds.rare > prevRareKill, `L${lv} Rare kill time is strictly increasing in derived mode (horizon=${horizon})`)
      prevDps = row.singleTargetDps
      prevRareKill = row.killSeconds.rare
      if (row.killSeconds.rare <= threshold) expectedMaxLevel = lv
    }
    const summary = summarizeRareKillHorizon({ units, assumptions }, threshold)
    assert.equal(summary.maxAreaLevel, expectedMaxLevel, `summarizeRareKillHorizon binary search matches L1-85 linear scan in derived mode (horizon=${horizon})`)

    // Discrete cadence in derived mode reflects faster Armour Break (Armour Demolisher I beats bare Swarm).
    const cadDemo = estimateAreaCadence({ units, assumptions }, 45)
    const cadBare = estimateAreaCadence({ units: unitsBare, assumptions }, 45)
    assert.ok(cadDemo.byRarity.rare.discreteSeconds < cadBare.byRarity.rare.discreteSeconds, `Armour Demolisher I shortens discrete Rare kill time at L45 (horizon=${horizon})`)
  }
})

test('exact search matches independent brute-force oracle in derived mode under Target Life, support gem/attribute caps, and pack formations with Armour Break', () => {
  const r = structuredClone(research)
  const activeIds = ['ravenous-swarm', 'sniper', 'warrior', 'frost-mage']
  for (const s of r.planning_catalog.skills) s.max_count = s.id === 'ravenous-swarm' || s.id === 'frost-mage' ? 1 : 2
  const allowedSub = ['Brutality I', 'Rapid Attacks I', 'Armour Demolisher I', 'Corrosion', 'Multishot I', 'Multishot II', 'Cold Attunement', 'Meat Shield I', 'Rapid Casting I', 'Muster']
  const subsets = (list, limit) => {
    const out = []
    const walk = (i, cur) => {
      out.push(cur)
      if (cur.length === limit) return
      for (let j = i; j < list.length; j++) walk(j + 1, [...cur, list[j]])
    }
    walk(0, [])
    return out
  }

  const scenarios = [
    {
      name: 'Derived 15s + Target Life + free sceptre Warrior (non-monotonic Freeze window)',
      overrides: {
        spirit: 75,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 1,
        support_sockets: 2,
        require_full_supports: false,
        target: { armour: 600, life: 500, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0 },
      },
      maxCounts: { rs: 1, sn: 2, w: 2, fm: 1 },
    },
    {
      name: 'Derived 10s + Support gems by level + Support attribute limits (Pareto frontier)',
      overrides: {
        spirit: 75,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        support_gems_by_level: { 1: 2, 2: 1 },
        attributes: { strength: 5, dexterity: 10, intelligence: 5 },
        require_full_supports: false,
        target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0, armour_break_horizon_seconds: 10 },
      },
      maxCounts: { rs: 1, sn: 2, w: 2, fm: 1 },
    },
    {
      name: 'Derived 15s + max_support_gems cap (tightenRemaining)',
      overrides: {
        spirit: 75,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        max_support_gems: 3,
        require_full_supports: false,
        target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0 },
      },
      maxCounts: { rs: 1, sn: 2, w: 2, fm: 1 },
    },
    {
      name: 'Derived 15s + Compact pack formation',
      overrides: {
        spirit: 75,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0, pack_formation: 'compact' },
      },
      maxCounts: { rs: 1, sn: 2, w: 2, fm: 1 },
    },
    {
      name: 'Derived 15s + Spread pack formation',
      overrides: {
        spirit: 75,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0, pack_formation: 'spread' },
      },
      maxCounts: { rs: 1, sn: 2, w: 2, fm: 1 },
    },
  ]

  for (const sc of scenarios) {
    const overrides = {
      ...sc.overrides,
      groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: activeIds.includes(s.id) }])),
    }
    const { snapshot, assumptions } = prepareMinionComparison(journal, r, { overrides })
    const freeW = sc.overrides.free_warriors_from_sceptre
    const expected = []
    for (let rs = 0; rs <= sc.maxCounts.rs; rs++) for (let sn = 0; sn <= sc.maxCounts.sn; sn++) for (let w = 0; w <= sc.maxCounts.w; w++) for (let fm = 0; fm <= sc.maxCounts.fm; fm++) {
      const paidW = Math.max(0, w - freeW)
      if (rs * 30 + sn * 33 + paidW * 22 + fm * 43 > sc.overrides.spirit) continue
      const picked = [['frost-mage', fm], ['ravenous-swarm', rs], ['sniper', sn], ['warrior', w]].filter(([, c]) => c > 0)
      if (!picked.length) continue
      const loadoutsFor = id => {
        const legal = r.planning_catalog.supports
          .filter(s =>
            allowedSub.includes(s.name)
            && s.compatible_groups.includes(id)
            && ((s.name !== 'Corrosion' && s.name !== 'Armour Demolisher I') || id === 'ravenous-swarm'),
          )
          .map(s => s.name)
          .sort()
        return subsets(legal, 2)
      }
      const visit = (i, allocations) => {
        if (i === picked.length) {
          const ev = evaluateMusterCandidate(snapshot, assumptions, allocations)
          if (!ev.candidate) return
          expected.push(ev.candidate)
          return
        }
        const [group, count] = picked[i]
        for (const supports of loadoutsFor(group)) visit(i + 1, [...allocations, { group, count, supports }])
      }
      visit(0, [])
    }
    assert.ok(expected.length > 0, `Oracle non-empty for ${sc.name}`)
    for (const objective of ['balanced', 'dps']) {
      const oracle = rankMinionCandidates(consume => expected.forEach(consume), 'averageDps', false, assumptions, objective)
      const factory = createMusterRankingSearch(snapshot, assumptions, allowedSub, 'averageDps', true, false, undefined, objective).batch
      const ranked = rankMinionCandidates(
        (consume, canImprove, reference) => factory(consume, undefined, canImprove, reference ? undefined : 'averageDps', reference),
        'averageDps',
        false,
        assumptions,
        objective,
      )
      near(ranked.reference.damage, oracle.reference.damage, `${sc.name} (${objective}) ref.damage`)
      near(ranked.reference.durability, oracle.reference.durability, `${sc.name} (${objective}) ref.durability`)
      near(ranked.reference.freezePressure, oracle.reference.freezePressure, `${sc.name} (${objective}) ref.freeze`)
      assert.deepEqual(
        ranked.rows.map(row => row.candidate.id),
        oracle.rows.map(row => row.candidate.id),
        `${sc.name} (${objective}) exact top-10 ID parity`,
      )
      ranked.rows.forEach((row, idx) => near(row.fitScore, oracle.rows[idx].fitScore, `${sc.name} (${objective}) row[${idx}] fitScore`))
    }
  }
})
