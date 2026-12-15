import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { exportGggBuild } from './src/ggg-build.ts'
import {
  calculateArmy,
  calculateArmyCapacity,
  calculateArmyCapacityByUnit,
  calculateArmyHits,
  calculateArmyMetrics,
  minionActorCount,
  minionFiringUptime,
  summarizeHitsByUnit,
} from './src/minion-budget.ts'
import { attributionLine, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { minionActionSummary, minionDeliveryDetails, ravenousSwarmCoverageWarning } from './src/minion-delivery.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, searchMusterMinions } from './src/minion-muster.ts'
import {
  candidateSkillInventoryUsage,
  createDefaultPlanningJournal,
  defaultPublicJournal,
  isUndeadMinion,
  normalizeMinionPlanning,
  reservationEfficiency,
  usesUncutSkillGem,
} from './src/minion-planning.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions, unitFor } from './src/minion-search.ts'
import { compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { buildLineupPobXml, exportLineupToPobCode, findPobSkillMapping, importPobCode } from './src/pob-code.ts'

// Independent hand-computed Content Update 1.0.0 fixtures for Ravenous Swarm (REFERENCES.md#ravenous-swarm-poe2-qdq11-checked-2026-12-12).
// Pinned PoB2 dcfa74d1:
//   Gems.lua#L13455-L13478: Tier 4 Uncut Spirit Gem (gemType="Buff", reqInt=100, gameId="Metadata/Items/Gem/SkillGemRavenousSwarm")
//   act_int.lua#L17300-L17422: RavenousSwarmPlayer, 30 flat Spirit (Lv 1-40), cap 3 (Lv 1-8), 4 (Lv 9-16), 5 (Lv 17-20), quality +0.5 aura radius (0 extra swarms)
//   Minions.lua#L747-L779: RavenousSwarm, Beast, untargetable (0 durability), damage=0.84, spread=0.3, attackTime=0.7, attackRange=1, crit=5%
//   Skills/minion.lua#L1263-L1374: RavenousSwarmAttack, Melee/Attack/Area/Chaos, global_poison_on_hit (100% Poison), 4 s base Poison duration (1.0.0 L539)
const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const catalog = research.planning_catalog
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${label} ${a} != ${b}`)

const swarmUnit = (level, extra = {}) => {
  const swarms = level <= 8 ? 3 : level <= 16 ? 4 : 5
  return {
    name: 'Ravenous Swarm',
    count: 1,
    actors_per_count: swarms,
    base_spirit: [30, 30],
    role: 'test',
    damage_profile: 'ravenous_swarm',
    effective_level: level,
    quality: 0,
    supports: [],
    poison: { chance: 1 },
    impact_radius_units: null,
    ...extra,
  }
}

test('Ravenous Swarm catalog metadata, opt-in default, swarm count breakpoints, and quality scaling', () => {
  const skill = catalog.skills.find(s => s.id === 'ravenous-swarm')
  assert.ok(skill, 'ravenous-swarm exists in catalog')
  assert.equal(skill.name, 'Ravenous Swarm')
  assert.equal(skill.default_included, false, 'Opt-in by default so default rankings remain unchanged')
  assert.equal(skill.min_cut_level, 4, 'Tier 4 Uncut Spirit Gem')
  assert.equal(skill.max_count, 1)
  assert.deepEqual(skill.reservation.constant, [30, 30])
  assert.equal(skill.reservation.scope, 'none')
  assert.deepEqual(skill.coverage, { damage: 'scored', freeze: 'scored', durability: 'none' })
  assert.deepEqual(skill.quality_coverage, { damage: 'none', freeze: 'none', durability: 'none' })
  assert.equal(skill.pack.quality_per_actor, null)
  assert.deepEqual(skill.pack.sizes, [
    3, 3, 3, 3, 3, 3, 3, 3,
    4, 4, 4, 4, 4, 4, 4, 4,
    5, 5, 5, 5, 5, 5, 5, 5,
    6, 6, 6, 6, 6, 6, 6, 6,
    7, 7, 7, 7, 7, 7, 7, 7,
  ])
  assert.equal(skill.poison.chance, 1)
  assert.equal(isUndeadMinion(skill), false)
  assert.equal(usesUncutSkillGem(skill), false)

  // Check exact swarm breakpoints across levels and confirm quality never adds swarms.
  for (const [level, expectedSwarms] of [[4, 3], [8, 3], [9, 4], [16, 4], [17, 5], [20, 5], [24, 5], [25, 6], [32, 6], [33, 7], [40, 7]]) {
    for (const quality of [0, 20, 23]) {
      const snap = normalizeMinionPlanning(journal, research, {
        spirit: 100,
        effective_level: Math.min(20, level),
        gem_level_bonus: Math.max(0, level - 20),
        quality,
        groups: { 'ravenous-swarm': { summoned: true } },
      })
      const group = snap.groups.find(g => g.id === 'ravenous-swarm')
      assert.equal(group.eligible, true, `level ${level} eligible`)
      assert.equal(group.actorsPerCount, expectedSwarms, `Lv ${level} q${quality}% -> ${expectedSwarms} swarms`)
      const unit = unitFor(group, { group: 'ravenous-swarm', count: 1, supports: [] })
      assert.equal(minionActorCount(unit), expectedSwarms)
      assert.deepEqual(unit.poison, { chance: 1 })
    }
  }

  // Below level 4: locked by common gem level.
  const locked = normalizeMinionPlanning(journal, research, { spirit: 100, effective_level: 3, groups: { 'ravenous-swarm': { summoned: true } } })
  const lockedGroup = locked.groups.find(g => g.id === 'ravenous-swarm')
  assert.equal(lockedGroup.eligible, false)
  assert.ok(lockedGroup.missing.some(m => m.includes('common gem level 4')))

  // Verify exact 31 legal supports and 11 excluded supports (including untargetable-excluded Feeding Frenzy I/II).
  const expectedLegal = [
    'Armour Demolisher I', 'Armour Demolisher II', 'Brutality I', 'Brutality II', 'Cold Attunement', 'Corrosion',
    'Deadly Poison I', 'Deadly Poison II', 'Deep Freeze',
    'Elemental Armament I', 'Elemental Armament II', 'Elemental Army', 'Elemental Penetration', 'Escalating Poison',
    'Fire Attunement', 'Heavy Swing', 'Heft', 'Last Gasp', 'Lightning Attunement',
    'Magnified Area I', 'Magnified Area II', 'Maim', 'Meat Shield I', 'Meat Shield II', 'Minion Mastery',
    'Rage I', 'Rage II', 'Rapid Attacks I', 'Rapid Attacks II', 'Swift Affliction I', 'Swift Affliction II',
  ]
  const expectedExcluded = ['Controlled Destruction', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Loyalty', 'Multishot I', 'Multishot II', 'Muster', 'Pierce I', 'Pierce II', 'Rapid Casting I', 'Rapid Casting II']
  const actualLegal = catalog.supports.filter(s => s.compatible_groups.includes('ravenous-swarm')).map(s => s.name).sort()
  const actualExcluded = catalog.supports.filter(s => !s.compatible_groups.includes('ravenous-swarm')).map(s => s.name).sort()
  assert.deepEqual(actualLegal, expectedLegal)
  assert.deepEqual(actualExcluded, expectedExcluded)
})

test('Hand-computed L4/L9/L17/L20 direct melee Physical hits, 100% Poison Chaos DoT, and unknown AoE pack bounds', () => {
  const unmitigated = { ...research.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 0.5, pack_targets: 3, pack_formation: 'ideal' }
  // Hand-computed from allyDamage[2*L] * 0.84 * (1 +/- 0.3), attackTime = 0.7 s, 5% crit (expected hit * 1.05), 50% melee uptime,
  // 100% Poison on hit (20%/s pre-mitigation Phys+Chaos, 4 s base, capped at 1 stack/target; 3 swarms at 50% uptime already apply 6/0.7 = 8.57 stacks > 1).
  const fixtures = [
    // level, swarms, rawPhysical, directSingle50, poisonSingle, packSingleTarget, packIdeal
    [4, 3, [8, 15], 25.875, 2.415, 28.29, 84.87],
    [9, 4, [24, 45], 103.5, 7.245, 110.745, 332.235],
    [17, 5, [81, 151], 435, 24.36, 459.36, 1378.08],
    [20, 5, [119, 222], 639.375, 35.805, 675.18, 2025.54],
  ]

  for (const [level, swarms, rawPhysical, directSingle, poisonSingle, totalSingle, totalIdealPack] of fixtures) {
    const unit = swarmUnit(level)
    const [hit] = calculateArmyHits([unit], NaN, unmitigated, {})
    assert.deepEqual(hit.nonCritical.raw.physical, rawPhysical, `Lv ${level} raw physical`)
    assert.equal(hit.packTargets, 3, `Lv ${level} ideal pack hits all 3 targets via unknown_pack_coverage=all`)
    assert.deepEqual(hit.poison, { chance: 1, duration: 4, perSecond: 0.2, mitigation: 1, packCapacity: 3 })

    const idealMetrics = calculateArmyMetrics([unit], NaN, unmitigated, {})
    near(idealMetrics.poison.direct.singleTarget, directSingle, `Lv ${level} direct boss`)
    near(idealMetrics.damage.singleTarget - idealMetrics.poison.direct.singleTarget, poisonSingle, `Lv ${level} poison boss`)
    near(idealMetrics.damage.singleTarget, totalSingle, `Lv ${level} total boss`)
    near(idealMetrics.damage.multipleMobs, totalIdealPack, `Lv ${level} ideal pack`)
    near(idealMetrics.damage.averageDps, (totalSingle + totalIdealPack) / 2, `Lv ${level} ideal avg`)
    assert.equal(idealMetrics.durability, 0, `Lv ${level} untargetable 0 durability`)
    assert.equal(idealMetrics.freezePressure.singleTarget, 0, `Lv ${level} no native Cold`)

    // Quality 20% changes neither direct hits, Poison, Freeze, nor durability.
    const q20 = calculateArmyMetrics([swarmUnit(level, { quality: 20 })], NaN, unmitigated, {})
    near(q20.damage.singleTarget, idealMetrics.damage.singleTarget, `Lv ${level} q20 unchanged`)
    near(q20.damage.multipleMobs, idealMetrics.damage.multipleMobs, `Lv ${level} q20 pack unchanged`)
    assert.equal(q20.durability, 0)

    // Compact formation defaults unknown_pack_coverage to 'primary' (1 direct target) because attack AoE radius is unexported,
    // while Poison applications from the 3-5 swarms still spread up to the 3-target pack Poison capacity (directSingle + 3 * poisonSingle).
    const compactMetrics = calculateArmyMetrics([unit], NaN, { ...unmitigated, pack_formation: 'compact' }, {})
    near(compactMetrics.poison.direct.multipleMobs, directSingle, `Lv ${level} compact pack direct = primary only`)
    near(compactMetrics.damage.singleTarget, totalSingle, `Lv ${level} compact boss`)
    near(compactMetrics.damage.multipleMobs, directSingle + 3 * poisonSingle, `Lv ${level} compact pack = primary direct + 3-target Poison cap`)

    // Verify full 100% melee uptime doubles direct hits while capped Poison stays constant at 1 stack/target.
    const fullUptime = calculateArmyMetrics([unit], NaN, { ...unmitigated, warrior_attack_uptime: 1 }, {})
    near(fullUptime.poison.direct.singleTarget, directSingle * 2, `Lv ${level} 100% uptime direct`)
    near(fullUptime.damage.singleTarget - fullUptime.poison.direct.singleTarget, poisonSingle, `Lv ${level} 100% uptime capped poison`)
    assert.equal(minionFiringUptime('ravenous_swarm', unmitigated), 0.5)
    assert.equal(minionActorCount(unit), swarms)
  }

  // Armour mitigates Physical hits when Armour Break uptime is 0; manual 100% Armour Break sets Armour to 0 and adds +25% Physical hit damage taken;
  // default derived mode blends unbroken and broken Physical hits by max(0, 1 - breakTime / 15), while Poison stays strictly unchanged.
  const lv20 = swarmUnit(20)
  const armouredNoBreak = calculateArmyMetrics([lv20], NaN, { ...unmitigated, enemy_armour: 1000, armour_break_uptime: 0 }, {})
  assert.ok(armouredNoBreak.poison.direct.singleTarget < 639.375)
  near(armouredNoBreak.damage.singleTarget - armouredNoBreak.poison.direct.singleTarget, 35.805, 'Poison ignores Armour')
  const armouredManualFull = calculateArmyMetrics([lv20], NaN, { ...unmitigated, enemy_armour: 1000, armour_break_uptime: 1 }, {})
  near(armouredManualFull.poison.direct.singleTarget, 639.375 * 1.25, 'Manual 100% Fully Broken Armour gives 0 Armour + 25% Physical hit damage taken')
  near(armouredManualFull.damage.singleTarget - armouredManualFull.poison.direct.singleTarget, 35.805, 'Poison is strictly unchanged by Fully Broken Armour')
  const armouredDerived = calculateArmyMetrics([lv20], NaN, { ...unmitigated, enemy_armour: 1000 }, {})
  const expectedBreakRate = (5 * 0.5 / 0.7) * 127
  const expectedDerivedUptime = Math.max(0, 1 - (1000 / expectedBreakRate) / 15)
  const expectedDerivedDirect = (1 - expectedDerivedUptime) * armouredNoBreak.poison.direct.singleTarget + expectedDerivedUptime * (639.375 * 1.25)
  near(armouredDerived.poison.direct.singleTarget, expectedDerivedDirect, 'Default derived Armour Break blends unbroken and broken hits by max(0, 1 - breakTime / 15)')
  near(armouredDerived.damage.singleTarget - armouredDerived.poison.direct.singleTarget, 35.805, 'Poison is strictly unchanged in derived Armour Break mode')
  const chaosRes = calculateArmyMetrics([lv20], NaN, { ...unmitigated, enemy_chaos_resistance: 25 }, {})
  near(chaosRes.poison.direct.singleTarget, 639.375)
  near(chaosRes.damage.singleTarget - chaosRes.poison.direct.singleTarget, 35.805 * 0.75, 'Chaos res mitigates Poison')
})

test('Support scaling (Heavy Swing, Heft, Brutality I, Rage I, Rapid Attacks I, Lightning Attunement + Shock, Magnified Area I, Meat Shield I)', () => {
  const base = { ...research.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 0.5, pack_targets: 3, pack_formation: 'ideal' }
  // Lv 20 baseline: raw physical [119, 222] (mean 170.5), 5 swarms, 50% uptime -> direct 639.375, capped Poison 35.805.
  const run = (supports, extraAssumptions = {}, extraUnits = []) =>
    calculateArmyMetrics([swarmUnit(20, { supports }), ...extraUnits], NaN, { ...base, ...extraAssumptions }, {})

  // Heavy Swing: 35% more Physical, 10% less attack speed -> direct * 1.35 * 0.9, capped Poison * 1.35 (speed does not cut capped Poison).
  const hs = run(['Heavy Swing'])
  near(hs.poison.direct.singleTarget, 639.375 * 1.35 * 0.9)
  near(hs.damage.singleTarget - hs.poison.direct.singleTarget, 35.805 * 1.35)

  // Heft: Physical max * 1.3 -> [119, 288.6], mean 203.8, expected hit 203.8 * 1.05 = 213.99.
  const heft = run(['Heft'])
  const heftDirect = 213.99 * 2.5 / 0.7
  const heftPoison = 0.2 * 213.99
  near(heft.poison.direct.singleTarget, heftDirect)
  near(heft.damage.singleTarget - heft.poison.direct.singleTarget, heftPoison)

  // Brutality I: +25% pre-support hit as Physical -> both direct and Poison * 1.25.
  const brut = run(['Brutality I'])
  near(brut.poison.direct.singleTarget, 639.375 * 1.25)
  near(brut.damage.singleTarget - brut.poison.direct.singleTarget, 35.805 * 1.25)

  // Rage I: steady mode (* 1.30 more Attack Damage) and default ramped mode (* 1.146 over 15 s at 50% uptime).
  const rageSteady = run(['Rage I'], { rage_mode: 'steady' })
  near(rageSteady.poison.direct.singleTarget, 639.375 * 1.3)
  near(rageSteady.damage.singleTarget - rageSteady.poison.direct.singleTarget, 35.805 * 1.3)
  const rageRamped = run(['Rage I'])
  near(rageRamped.poison.direct.singleTarget, 639.375 * 1.146)
  near(rageRamped.damage.singleTarget - rageRamped.poison.direct.singleTarget, 35.805 * 1.146)

  // Rapid Attacks I: 15% increased Attack Speed -> direct * 1.15, capped Poison unchanged.
  const rapid = run(['Rapid Attacks I'])
  near(rapid.poison.direct.singleTarget, 639.375 * 1.15)
  near(rapid.damage.singleTarget - rapid.poison.direct.singleTarget, 35.805)

  // Lightning Attunement: +25% pre-support hit as Lightning -> increases direct hit by 25% (at 0% res), leaves Poison unchanged, does NOT enable Shock alone.
  const laAlone = run(['Lightning Attunement'], { shock_uptime: 0.5 })
  near(laAlone.poison.direct.singleTarget, 639.375 * 1.25, 'Lightning Attunement adds 25% Lightning without triggering native Shock')
  near(laAlone.damage.singleTarget - laAlone.poison.direct.singleTarget, 35.805, 'Lightning damage does not scale Poison')

  // Paired with a native Lightning hitter (Storm Mage) at 50% Shock uptime -> assumed Shock (×1.1) multiplies both direct hits and Poison.
  const stormMage = { name: 'Skeletal Storm Mage', count: 1, base_spirit: [39, 39], role: 'test', damage_profile: 'storm_mage', effective_level: 20, supports: [] }
  const hitsShocked = calculateArmyHits([swarmUnit(20, { supports: ['Lightning Attunement'] }), stormMage], NaN, { ...base, shock_uptime: 0.5 }, {})
  const [swarmAttribution] = summarizeHitsByUnit(hitsShocked, [swarmUnit(20, { supports: ['Lightning Attunement'] }), stormMage])
  near(swarmAttribution.singleTarget, (639.375 * 1.25 + 35.805) * 1.1, 'Shock multiplies Lightning Attunement direct hits and Poison')
  near(swarmAttribution.poison.singleTarget, 35.805 * 1.1)

  // Magnified Area I: accepted legally, adds 0 extra pack targets because attack AoE radius is unexported (null).
  const magCompact = run(['Magnified Area I'], { pack_formation: 'compact' })
  const plainCompact = run([], { pack_formation: 'compact' })
  near(magCompact.damage.multipleMobs, plainCompact.damage.multipleMobs, 'Unknown attack AoE radius gains no invented Magnified Area coverage')

  // Meat Shield I: reduces damage by 35% (×0.65) and STILL gives 0 durability (even with extraShield).
  const ms = run(['Meat Shield I'])
  near(ms.poison.direct.singleTarget, 639.375 * 0.65)
  near(ms.damage.singleTarget - ms.poison.direct.singleTarget, 35.805 * 0.65)
  assert.equal(ms.durability, 0)
  const tracePools = []
  const cap = calculateArmyCapacity([swarmUnit(20, { supports: ['Meat Shield I'] })], NaN, base, {}, 500, tracePools)
  assert.deepEqual(cap, { raw: 0, available: 0 })
  assert.deepEqual(calculateArmyCapacityByUnit([swarmUnit(20, { supports: ['Meat Shield I'] })], NaN, base, {}, 500), [{ raw: 0, available: 0 }])
  assert.equal(tracePools.length, 1)
  assert.equal(tracePools[0].poolRule, 'Untargetable minion (0 defensive capacity)')
  assert.equal(tracePools[0].raw, 0)
  assert.equal(tracePools[0].available, 0)

  // Excluded supports throw cleanly at calculator layer.
  for (const illegal of ['Rapid Casting I', 'Controlled Destruction', 'Multishot I', 'Multishot II', 'Pierce I', 'Muster', 'Loyalty']) {
    assert.throws(() => calculateArmyHits([swarmUnit(20, { supports: [illegal], damage_multiplier: 1.07 })], NaN, base, {}), /.+/, `${illegal} rejected`)
  }
})

test('Reservation efficiency, Companion coexistence, zero Muster credit, and Uncut Skill Gem exclusion', () => {
  // 30 flat Spirit: Lord of Horrors (+12% minion -> 27), Bones of Ullr (0%), Easy Going (0%).
  const snap = normalizeMinionPlanning(journal, research, {
    spirit: 200,
    effective_level: 14,
    bones_of_ullr_efficiency_percent: 25,
    reservation_efficiency: { passives: [33240, 10315] },
    groups: { 'ravenous-swarm': { summoned: true }, 'wolf-pack': { summoned: true }, 'rhoa-companion': { summoned: true } },
  })
  const swarmGroup = snap.groups.find(g => g.id === 'ravenous-swarm')
  assert.equal(reservationEfficiency(swarmGroup.skill, snap.resources.reservationModifiers), 12, 'Only Lord of Horrors (+12%) applies')
  const cost = calculateArmy([unitFor(swarmGroup, { group: 'ravenous-swarm', count: 1, supports: [] })], 12)
  assert.deepEqual([cost.min, cost.max], [27, 27], 'round(30 / 1.12) = 27')

  // Without Lord of Horrors, Bones of Ullr + Easy Going give 0% discount -> 30 Spirit.
  const snapNoLord = normalizeMinionPlanning(journal, research, {
    spirit: 200,
    effective_level: 14,
    bones_of_ullr_efficiency_percent: 25,
    reservation_efficiency: { passives: [10315] },
    groups: { 'ravenous-swarm': { summoned: true } },
  })
  assert.equal(reservationEfficiency(swarmGroup.skill, snapNoLord.resources.reservationModifiers), 0)

  // Coexists with Wolf Pack AND with Rhoa Companion (does not consume the 1-Companion slot).
  const assumptions = research.damage_assumptions
  const withWolf = evaluateMinionCandidate(snap, assumptions, [
    { group: 'ravenous-swarm', count: 1, supports: [] },
    { group: 'wolf-pack', count: 1, supports: [] },
  ])
  assert.ok(withWolf.candidate, `Coexists with Wolf Pack: ${withWolf.reasons}`)
  const withRhoa = evaluateMinionCandidate(snap, assumptions, [
    { group: 'ravenous-swarm', count: 1, supports: [] },
    { group: 'rhoa-companion', count: 1, supports: [] },
  ])
  assert.ok(withRhoa.candidate, `Coexists with Rhoa Companion: ${withRhoa.reasons}`)

  // Zero Muster reviving-type credit: adding Ravenous Swarm to Sniper with Muster keeps 1 Undead type (1.07), not 2 (1.14).
  const musterAlone = evaluateMusterCandidate(snap, assumptions, [
    { group: 'sniper', count: 1, supports: ['Muster'] },
  ])
  const musterWithSwarm = evaluateMusterCandidate(snap, assumptions, [
    { group: 'sniper', count: 1, supports: ['Muster'] },
    { group: 'ravenous-swarm', count: 1, supports: [] },
  ])
  assert.ok(musterAlone.candidate && musterWithSwarm.candidate)
  assert.deepEqual(musterWithSwarm.candidate.scenario.revivingTypes, ['sniper'])
  assert.equal(musterWithSwarm.candidate.scenario.multiplier, 1.07)

  // Ravenous Swarm cannot socket Muster itself.
  const illegalMuster = evaluateMusterCandidate(snap, assumptions, [
    { group: 'ravenous-swarm', count: 1, supports: ['Muster'] },
  ])
  assert.equal(illegalMuster.candidate, null)

  // Excluded from skill_gems_by_level (Tier 4 Uncut Spirit Gem):
  // With only 1 Lv1 uncut skill gem (for Sniper) and common gem level 4, Ravenous Swarm is eligible and uses 0 skill gems.
  const invSnap = normalizeMinionPlanning(journal, research, {
    spirit: 120,
    effective_level: 4,
    skill_gems_by_level: { 1: 1 },
    groups: { 'ravenous-swarm': { summoned: true } },
  })
  assert.equal(invSnap.groups.find(g => g.id === 'ravenous-swarm').eligible, true)
  const invEval = evaluateMinionCandidate(invSnap, assumptions, [
    { group: 'sniper', count: 1, supports: [], skillGemLevel: 1 },
    { group: 'ravenous-swarm', count: 1, supports: [] },
  ])
  assert.ok(invEval.candidate, `Valid with skill_gems_by_level: ${invEval.reasons}`)
  const usage = candidateSkillInventoryUsage(invSnap, invEval.candidate.allocations)
  assert.equal(usage.totalUsed, 1, 'Only Sniper uses a skill gem; Ravenous Swarm uses 0')
  assert.deepEqual(usage.assignments.map(a => a.group), ['sniper'])

  // Common gem level 3 keeps Ravenous Swarm locked even if skill_gems_by_level owns a Lv 10 skill gem.
  const lockedInv = normalizeMinionPlanning(journal, research, {
    spirit: 120,
    effective_level: 3,
    skill_gems_by_level: { 10: 1 },
    groups: { 'ravenous-swarm': { summoned: true } },
  })
  assert.equal(lockedInv.groups.find(g => g.id === 'ravenous-swarm').eligible, false)
})

test('Exact search matches exhaustive brute-force oracle with Ravenous Swarm, shared Poison cap, and Muster', () => {
  const r = structuredClone(research)
  // Give Warrior a synthetic 30% Poison chance too so the shared 1-stack cap actively arbitrates between Ravenous Swarm and Warrior.
  r.planning_catalog.skills.find(s => s.id === 'warrior').poison = {
    chance: 0.3,
    source: 'minion_skills#L79-L115',
    confidence: 'low',
    note: 'Synthetic second Poison source to test shared cap with Ravenous Swarm.',
  }
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Heavy Swing', 'Brutality I', 'Rage I', 'Muster'].includes(s.name))
  const activeIds = ['ravenous-swarm', 'warrior', 'sniper', 'storm-mage']
  for (const s of r.planning_catalog.skills) s.max_count = s.id === 'ravenous-swarm' ? 1 : 2
  const overrides = {
    spirit: 110,
    effective_level: 11,
    bones_of_ullr_efficiency_percent: 0,
    free_warriors_from_sceptre: 0,
    support_sockets: 2,
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: activeIds.includes(s.id) }])),
  }
  const { snapshot, assumptions } = prepareMinionComparison(journal, r, { overrides, damageOverrides: { shock_uptime: 0.5 } })
  const subsets = (list, maxLen) => list.reduce((acc, item) => [...acc, ...acc.filter(row => row.length < maxLen).map(row => [...row, item])], [[]])

  for (const muster of [false, true]) {
    const evaluate = muster ? evaluateMusterCandidate : evaluateMinionCandidate
    const expected = []
    for (let rs = 0; rs <= 1; rs++) for (let w = 0; w <= 2; w++) for (let sn = 0; sn <= 2; sn++) for (let sm = 0; sm <= 2; sm++) {
      const picked = [['ravenous-swarm', rs], ['sniper', sn], ['storm-mage', sm], ['warrior', w]].filter(([, c]) => c > 0)
      const loadouts = id => subsets(r.planning_catalog.supports.filter(s => s.compatible_groups.includes(id) && (muster || s.name !== 'Muster')).map(s => s.name), 2)
      const visit = (i, allocations) => {
        if (i === picked.length) {
          const ev = evaluate(snapshot, assumptions, allocations)
          if (!ev.candidate) return
          // Replay through direct calculator to verify exact parity.
          const direct = calculateArmyMetrics(ev.candidate.units, 1, assumptions, {})
          near(ev.candidate.metrics.damage.singleTarget, direct.damage.singleTarget)
          near(ev.candidate.metrics.damage.multipleMobs, direct.damage.multipleMobs)
          near(ev.candidate.metrics.durability, direct.durability)
          expected.push(ev.candidate)
          return
        }
        const [group, count] = picked[i]
        for (const supports of loadouts(group)) visit(i + 1, [...allocations, { group, count, supports }])
      }
      visit(0, [])
    }

    const searchRes = muster ? searchMusterMinions(snapshot, assumptions) : searchRegularMinions(snapshot, assumptions)
    const idKey = c => JSON.stringify(c.allocations.map(a => [a.group, a.count, [...a.supports].sort()]).sort())
    assert.deepEqual(new Set(searchRes.candidates.map(idKey)), new Set(expected.map(idKey)))

    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) {
      for (const variants of [false, true]) {
        const oracle = rankMinionCandidates(consume => expected.forEach(consume), metric, variants, assumptions)
        const factory = muster
          ? createMusterRankingSearch(snapshot, assumptions, undefined, metric, !variants)
          : createMinionRankingSearch(snapshot, assumptions, metric, !variants)
        const ranked = rankMinionCandidates(
          (consume, canImprove, reference) => muster
            ? factory(consume, undefined, canImprove, reference ? undefined : metric, reference)
            : factory({}, consume, undefined, canImprove, reference ? undefined : metric, reference),
          metric,
          variants,
          assumptions,
        )
        assert.deepEqual(ranked.reference, oracle.reference, `muster=${muster} metric=${metric} variants=${variants}`)
        assert.deepEqual(ranked.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id))
        ranked.rows.forEach((row, i) => near(row.fitScore, oracle.rows[i].fitScore))
      }
    }
  }
})

test('PoB2 round-trip, GGG .build export, calculation trace, and CLI coverage warnings for Ravenous Swarm', async () => {
  // PoB2 mapping & round-trip.
  const mapping = findPobSkillMapping('ravenous-swarm')
  assert.deepEqual(mapping, {
    groupId: 'ravenous-swarm',
    skillId: 'RavenousSwarmPlayer',
    gemId: 'Metadata/Items/Gem/SkillGemRavenousSwarm',
    variantId: 'RavenousSwarm',
    nameSpec: 'Ravenous Swarm',
  })
  const xml = buildLineupPobXml({
    spirit: 100,
    commonLevel: 17,
    quality: 20,
    allocations: [{ group: 'ravenous-swarm', count: 1, level: 17, quality: 20, supports: ['Heavy Swing', 'Heft', 'Brutality I', 'Rage I'] }],
  })
  assert.ok(xml.includes('skillId="RavenousSwarmPlayer"'))
  assert.ok(xml.includes('gemId="Metadata/Items/Gem/SkillGemRavenousSwarm"'))
  assert.ok(xml.includes('variantId="RavenousSwarm"'))
  const pobCode = await exportLineupToPobCode({
    spirit: 100,
    commonLevel: 17,
    quality: 20,
    allocations: [{ group: 'ravenous-swarm', count: 1, level: 17, quality: 20, supports: ['Heavy Swing', 'Heft', 'Brutality I', 'Rage I'] }],
  })
  const imported = await importPobCode(pobCode, research)
  assert.equal(imported.ok, true)
  assert.equal(imported.overrides.groups?.['ravenous-swarm']?.summoned, true)
  assert.deepEqual(imported.sandboxRows, [{ group: 'ravenous-swarm', count: 1, supports: ['Heavy Swing', 'Heft', 'Brutality I', 'Rage I'] }])

  // GGG .build export includes Ravenous Swarm as an Uncut Spirit Gem with swarm actor note.
  const snapshot17 = normalizeMinionPlanning(journal, research, {
    spirit: 100,
    effective_level: 17,
    groups: { 'ravenous-swarm': { summoned: true } },
  })
  const ggg = exportGggBuild(
    { allocations: [{ group: 'ravenous-swarm', count: 1, level: 17, supports: ['Heavy Swing', 'Rage I'] }] },
    { snapshot: snapshot17, commonLevel: 17 },
  )
  assert.equal(ggg.omittedGrantedSkills.length, 0)
  assert.equal(ggg.build.skills.length, 1)
  assert.equal(ggg.build.skills[0].id, 'Metadata/Items/Gem/SkillGemRavenousSwarm')
  assert.match(ggg.build.skills[0].additional_text, /5 swarms/)
  assert.ok(!ggg.json.includes(';'))

  // Compare, trace, delivery details, and attribution.
  const comparison = compareMinionOptions(journal, research, {
    metric: 'averageDps',
    overrides: {
      spirit: 30,
      effective_level: 9,
      free_warriors_from_sceptre: 0,
      groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: s.id === 'ravenous-swarm' }])),
    },
  })
  assert.ok(comparison.rows.length > 0)
  const top = comparison.rows[0]
  assert.deepEqual(top.candidate.allocations.map(a => [a.group, a.count]), [['ravenous-swarm', 1]])
  assert.equal(top.capacity.raw, 0)
  assert.equal(top.capacity.available, 0)
  assert.match(attributionLine(top, 0, 'averageDps'), /Poison included:/)
  assert.ok(!ravenousSwarmCoverageWarning.includes(';'))

  const trace = traceLineup(comparison, top.candidate)
  const sections = traceSections(comparison, top.candidate, trace)
  const unitSection = sections[0].sections[0]
  assert.ok(unitSection.lines.some(l => l.label === 'Coverage limit' && l.value === ravenousSwarmCoverageWarning))
  const durabilitySection = sections.find(s => s.title === 'Durability')
  assert.ok(durabilitySection.lines.some(l => l.value.includes('Untargetable minion (0 defensive capacity)')))
  assert.ok(compactTraceLines(comparison, top.candidate, 1, 'TST', trace).some(l => l.includes('Ravenous Swarm')))

  const skill = catalog.skills.find(s => s.id === 'ravenous-swarm')
  assert.match(minionActionSummary(skill, ['Rapid Attacks I']), /1\.643 actions\/s per minion/)
  assert.equal(minionDeliveryDetails(catalog, skill).find(d => d.label === 'Base impact radius').text, 'Unknown')

  // CLI (minion-estimates.mjs) prints ravenousSwarmCoverageWarning when enabled at Lv >= 4, and omits it when locked (Lv 3) or disabled.
  const dir = mkdtempSync(join(tmpdir(), 'pos-ravenous-cli-'))
  try {
    const script = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
    const runCli = overrides => {
      const file = join(dir, 'plan.json')
      writeFileSync(file, JSON.stringify(overrides))
      return execFileSync(process.execPath, [script, '--planning', file], { encoding: 'utf8' })
    }
    const enabledCli = runCli({
      spirit: 30,
      effective_level: 9,
      free_warriors_from_sceptre: 0,
      groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: s.id === 'ravenous-swarm' }])),
    })
    assert.ok(enabledCli.split('\n').includes(ravenousSwarmCoverageWarning), 'CLI surfaces ravenousSwarmCoverageWarning when enabled')
    assert.match(enabledCli, /1 Ravenous Swarm \(4 swarms\)/)

    const lockedCli = runCli({
      spirit: 30,
      effective_level: 3,
      free_warriors_from_sceptre: 0,
      groups: { 'ravenous-swarm': { summoned: true } },
    })
    assert.ok(!lockedCli.split('\n').includes(ravenousSwarmCoverageWarning), 'CLI omits warning when Ravenous Swarm is locked below Lv 4')

    const disabledCli = runCli({
      spirit: 100,
      effective_level: 9,
    })
    assert.ok(!disabledCli.split('\n').includes(ravenousSwarmCoverageWarning), 'CLI omits warning when Ravenous Swarm is disabled (opt-in default)')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
