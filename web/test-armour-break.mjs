import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { exportGggBuild } from './src/ggg-build.ts'
import {
  armyBreaksArmour,
  armourDemolisherIMore,
  calculateArmyArmourBreak,
  calculateArmyHits,
  calculateArmyMetrics,
  corrosionArmourBreakPercent,
  defaultArmourBreakUptime,
  fullyBrokenArmourDurationSeconds,
  fullyBrokenArmourPhysicalDamageTakenIncrease,
  ravenousSwarmArmourBreakOnHit,
  unitEnablesArmourBreak,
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

test('Verified 1.0.0 data for Corrosion, Armour Demolisher I, and Ravenous Swarm apply_X_armour_break_on_hit (Lv 1-20), plus PoB2 and GGG .build round-trips', async () => {
  assert.equal(fullyBrokenArmourDurationSeconds, 15)
  assert.equal(fullyBrokenArmourPhysicalDamageTakenIncrease, 0.25)
  assert.equal(corrosionArmourBreakPercent, 0.3)
  assert.equal(armourDemolisherIMore, 1.5)
  assert.equal(defaultArmourBreakUptime, 1)
  assert.deepEqual(
    [...ravenousSwarmArmourBreakOnHit],
    [1, 2, 2, 3, 4, 5, 8, 11, 16, 23, 33, 45, 54, 65, 82, 98, 105, 112, 119, 127],
  )

  const extracted = JSON.parse(readFileSync(fileURLToPath(new URL('../data/generated/poe2-1.0.0.1.json', import.meta.url)), 'utf8'))
  const swarmLevels = extracted.minion_skills.RavenousSwarmAttack.stat_sets[0].levels
  for (let lv = 1; lv <= 20; lv++) {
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
  assert.deepEqual(corrosion.coverage, { damage: 'unscored', freeze: 'none', durability: 'none' })
  assert.equal(demolisher.tier, 1)
  assert.equal(demolisher.attribute, 'strength')
  assert.equal(demolisher.attribute_cost, 5)
  assert.equal(demolisher.family, 'Armour Demolisher')
  assert.deepEqual(demolisher.coverage, { damage: 'unscored', freeze: 'none', durability: 'none' })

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

  // Corrosion and Armour Demolisher I add ZERO invented flat DPS multiplier!
  const metricsAlone = calculateArmyMetrics([swarmUnit(9, [])], 9, assumptions, {})
  const metricsLucca = calculateArmyMetrics([swarmUnit(9, ['Corrosion', 'Armour Demolisher I'])], 9, assumptions, {})
  near(metricsLucca.damage.singleTarget, metricsAlone.damage.singleTarget, 'Corrosion + Armour Demolisher I add no invented flat Boss DPS')
  near(metricsLucca.damage.multipleMobs, metricsAlone.damage.multipleMobs, 'Corrosion + Armour Demolisher I add no invented flat Pack DPS')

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

  // contributionInputs suppresses armour_break_uptime by default, and preserves it when armourBroken = true.
  assert.equal(contributionInputs(sniperUnit(9), assumptions)[2].armour_break_uptime, 0)
  assert.equal(contributionInputs(sniperUnit(9), assumptions, 0, true)[2].armour_break_uptime, 1)
})

test('100% Exact search matches independent brute-force oracle across Ravenous Swarm + Physical (Sniper/Warrior/Reaver) + Spell (Frost Mage), objectives, support modes, and uptimes', () => {
  const r = structuredClone(research)
  const testSupports = ['Brutality I', 'Cold Attunement', 'Heavy Swing', 'Rage I', 'Corrosion', 'Armour Demolisher I', 'Muster']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => testSupports.includes(s.name))
  const activeIds = ['ravenous-swarm', 'sniper', 'warrior', 'reaver', 'frost-mage']
  for (const s of r.planning_catalog.skills) s.max_count = s.id === 'ravenous-swarm' ? 1 : 2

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

  for (const armourBreakUptime of [0, 0.5, 1]) {
    for (const fullSupports of [false, true]) {
      const overrides = {
        spirit: 80,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: fullSupports,
        target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0, armour_break_uptime: armourBreakUptime },
        groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: activeIds.includes(s.id) }])),
      }
      const { snapshot, assumptions } = prepareMinionComparison(journal, r, { overrides })

      // Independent exhaustive oracle over every feasible count/support combination.
      const expected = []
      for (let rs = 0; rs <= 1; rs++) for (let sn = 0; sn <= 2; sn++) for (let w = 0; w <= 2; w++) for (let rv = 0; rv <= 2; rv++) for (let fm = 0; fm <= 2; fm++) {
        if (rs * 30 + sn * 33 + w * 22 + rv * 33 + fm * 43 > 80) continue
        const picked = [['frost-mage', fm], ['ravenous-swarm', rs], ['reaver', rv], ['sniper', sn], ['warrior', w]].filter(([, c]) => c > 0)
        if (!picked.length) continue
        const loadoutsFor = id => {
          const legal = r.planning_catalog.supports
            .filter(s => s.compatible_groups.includes(id) && (fullSupports || Object.values(s.coverage).includes('scored')))
            .map(s => s.name)
            .sort()
          return subsets(legal, 2, fullSupports)
        }
        const visit = (i, allocations) => {
          if (i === picked.length) {
            const ev = evaluateMusterCandidate(snapshot, assumptions, allocations)
            if (!ev.candidate) return
            const direct = calculateArmyMetrics(ev.candidate.units, 1, assumptions, {})
            near(ev.candidate.metrics.damage.singleTarget, direct.damage.singleTarget, 'oracle matches direct boss DPS')
            near(ev.candidate.metrics.damage.multipleMobs, direct.damage.multipleMobs, 'oracle matches direct pack DPS')
            near(ev.candidate.metrics.durability, direct.durability, 'oracle matches direct durability')
            expected.push(ev.candidate)
            return
          }
          const [group, count] = picked[i]
          for (const supports of loadoutsFor(group)) visit(i + 1, [...allocations, { group, count, supports }])
        }
        visit(0, [])
      }
      assert.ok(expected.length > 0, `Oracle non-empty for uptime=${armourBreakUptime} full=${fullSupports}`)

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
        near(ranked.reference.damage, oracle.reference.damage, `ref.damage u=${armourBreakUptime} full=${fullSupports} obj=${objective}`)
        near(ranked.reference.durability, oracle.reference.durability, `ref.durability u=${armourBreakUptime} full=${fullSupports} obj=${objective}`)
        near(ranked.reference.freezePressure, oracle.reference.freezePressure, `ref.freeze u=${armourBreakUptime} full=${fullSupports} obj=${objective}`)
        assert.deepEqual(
          ranked.rows.map(row => row.candidate.id),
          oracle.rows.map(row => row.candidate.id),
          `Exact top-10 ID parity u=${armourBreakUptime} full=${fullSupports} obj=${objective}`,
        )
        ranked.rows.forEach((row, idx) => near(row.fitScore, oracle.rows[idx].fitScore, `row[${idx}] fitScore`))
      }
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

test('compareCustomArmy, attributeMinions, calculation trace, CLI, and share URL round-trip for Armour Break', () => {
  const overrides = {
    spirit: 120,
    effective_level: 9,
    free_warriors_from_sceptre: 0,
    target: { armour: 364 },
    combat: { shock_uptime: 0, armour_break_uptime: 1 },
    groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: ['ravenous-swarm', 'sniper'].includes(s.id) }])),
  }
  const comparison = compareMinionOptions(journal, research, { objective: 'dps', overrides })
  const custom = compareCustomArmy(comparison, [
    { group: 'sniper', count: 2, supports: ['Brutality I', 'Rapid Attacks I'] },
    { group: 'ravenous-swarm', count: 1, supports: ['Corrosion', 'Armour Demolisher I'] },
  ])
  assert.equal(custom.status, 'feasible')
  assert.equal(custom.armourBreak.active, true)
  assert.ok(custom.armourBreak.armourBreakPerSecond > 70)
  assert.ok(custom.armourBreak.timeToFullBreakSeconds > 4 && custom.armourBreak.timeToFullBreakSeconds < 6)

  // Attribution tags Ravenous Swarm with 'Enables Armour Break' and Sniper without it.
  const breakdowns = attributeMinions(comparison.snapshot, custom.candidate, comparison.assumptions, custom.hitComponents)
  const swarmIndex = custom.candidate.allocations.findIndex(a => a.group === 'ravenous-swarm')
  const sniperIndex = custom.candidate.allocations.findIndex(a => a.group === 'sniper')
  assert.equal(breakdowns[swarmIndex].enablesArmourBreak, true)
  assert.equal(breakdowns[sniperIndex].enablesArmourBreak, false)
  assert.match(attributionLine(custom, swarmIndex, 'averageDps'), /Enables Armour Break/)
  assert.doesNotMatch(attributionLine(custom, sniperIndex, 'averageDps'), /Enables Armour Break/)

  // Calculation trace matches candidate metrics identically and documents Armour Break + Corrosion + Armour Demolisher I with dcfa74d1 provenance and zero semicolons.
  const trace = traceLineup(comparison, custom.candidate)
  near(trace.metrics.damage.singleTarget, custom.candidate.metrics.damage.singleTarget, 'trace Boss DPS matches candidate')
  near(trace.metrics.damage.multipleMobs, custom.candidate.metrics.damage.multipleMobs, 'trace Pack DPS matches candidate')
  const sections = traceSections(comparison, custom.candidate, trace)
  const serializedTrace = JSON.stringify(sections)
  assert.equal(serializedTrace.includes(';'), false, 'Armour Break calculation trace contains zero semicolons')
  const armySection = sections.find(s => s.title === 'Army damage')
  const rateLine = armySection.lines.find(l => l.label === 'Armour Break rate')
  const effectLine = armySection.lines.find(l => l.label === 'Fully Broken Armour')
  assert.ok(rateLine && effectLine, 'Army damage section includes Armour Break rate and Fully Broken Armour lines')
  assert.match(rateLine.value, /Corrosion/)
  assert.match(rateLine.value, /Armour Demolisher I/)
  assert.match(rateLine.value, /breaks 364 Armour in/)
  assert.match(effectLine.value, /0 Armour \+ 25% Physical hit damage taken/)
  assert.ok(effectLine.sources.some(s => s.source.includes('dcfa74d1') && s.source.includes('CalcPerform.lua#L799-L804')))
  assert.ok(compactTraceLines(comparison, custom.candidate, 1, 'ABK', trace).some(l => l.includes('Armour Break')))

  // Share URL round-trips combat.armour_break_uptime cleanly and omits default 1 cleanly.
  const defaultEncoded = encodeShareUrl({
    overrides: { ...publicDefaultInputs, combat: { armour_break_uptime: 1 } },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(defaultEncoded, '', 'Default armour_break_uptime = 1 is omitted cleanly from share URL')

  const halfEncoded = encodeShareUrl({
    overrides: { ...publicDefaultInputs, combat: { armour_break_uptime: 0.5 } },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.match(halfEncoded, /combat=armour_break_uptime:0\.5/)
  const halfDecoded = decodeShareUrl(halfEncoded, research)
  assert.equal(halfDecoded.error, undefined)
  assert.equal(halfDecoded.state.overrides.combat.armour_break_uptime, 0.5)

  const zeroEncoded = encodeShareUrl({
    overrides: { ...publicDefaultInputs, combat: { armour_break_uptime: 0 } },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.match(zeroEncoded, /combat=armour_break_uptime:0/)
  const zeroDecoded = decodeShareUrl(zeroEncoded, research)
  assert.equal(zeroDecoded.error, undefined)
  assert.equal(zeroDecoded.state.overrides.combat.armour_break_uptime, 0)

  // CLI reports Armour Break rate and time-to-break when Ravenous Swarm is enabled.
  const dir = mkdtempSync(join(tmpdir(), 'pos-armour-break-cli-'))
  try {
    const script = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
    const file = join(dir, 'plan.json')
    writeFileSync(file, JSON.stringify({ ...overrides, combat: { shock_uptime: 0, armour_break_uptime: 0.5 } }))
    const out = execFileSync(process.execPath, [script, '--planning', file], { encoding: 'utf8' })
    assert.match(out, /50% Armour Break uptime/)
    assert.match(out, /#1 Armour Break: [\d.]+\/s \(breaks 364 Armour in [\d.]+ s, Rare\/Unique 1x rate, 0 Armour \+ 25% Physical hit damage taken at 50% uptime\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('exact search matches independent brute-force oracle under Target Life, support gem/attribute caps, and pack formations with Armour Break', () => {
  const r = structuredClone(research)
  const activeIds = ['ravenous-swarm', 'sniper', 'warrior', 'frost-mage']
  for (const s of r.planning_catalog.skills) s.max_count = s.id === 'ravenous-swarm' || s.id === 'frost-mage' ? 1 : 2
  const allowedSub = ['Brutality I', 'Rapid Attacks I', 'Multishot I', 'Multishot II', 'Cold Attunement', 'Meat Shield I', 'Rapid Casting I', 'Muster']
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
      name: 'Target Life + free sceptre Warrior (non-monotonic Freeze window)',
      overrides: {
        spirit: 75,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 1,
        support_sockets: 2,
        require_full_supports: false,
        target: { armour: 600, life: 500, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0, armour_break_uptime: 1 },
      },
      maxCounts: { rs: 1, sn: 2, w: 2, fm: 1 },
    },
    {
      name: 'Support gems by level + Support attribute limits (Pareto frontier)',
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
        combat: { shock_uptime: 0, armour_break_uptime: 1 },
      },
      maxCounts: { rs: 1, sn: 2, w: 2, fm: 1 },
    },
    {
      name: 'max_support_gems cap (tightenRemaining)',
      overrides: {
        spirit: 75,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        max_support_gems: 3,
        require_full_supports: false,
        target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0, armour_break_uptime: 1 },
      },
      maxCounts: { rs: 1, sn: 2, w: 2, fm: 1 },
    },
    {
      name: 'Compact pack formation',
      overrides: {
        spirit: 75,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0, armour_break_uptime: 1, pack_formation: 'compact' },
      },
      maxCounts: { rs: 1, sn: 2, w: 2, fm: 1 },
    },
    {
      name: 'Spread pack formation',
      overrides: {
        spirit: 75,
        effective_level: 10,
        bones_of_ullr_efficiency_percent: 0,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
        combat: { shock_uptime: 0, armour_break_uptime: 1, pack_formation: 'spread' },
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
          .filter(s => allowedSub.includes(s.name) && s.compatible_groups.includes(id))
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
