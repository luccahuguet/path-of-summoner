import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  armourDemolisherIMore,
  armourDemolisherIIMore,
  calculateArmyArmourBreak,
  calculateArmyCapacity,
  calculateArmyHits,
  calculateArmyMetrics,
  campaignTarget,
  derivedArmourBreakUptime,
  disciplineExtraShield,
  minionActionTiming,
  supportValues,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { createDefaultPlanningJournal, defaultPublicJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { evaluateMinionCandidate } from './src/minion-search.ts'
import { traceLineup, traceSections } from './src/minion-trace.ts'
import { decodePobCodeToXml, encodeXmlToPobCode, exportLineupToPobCode, findPobSupportMapping, importPobCode } from './src/pob-code.ts'

const research = loadResolvedMinionCatalog()
const journal = createDefaultPlanningJournal()
const snapshotJson = JSON.parse(readFileSync(new URL('../data/generated/poe2-1.0.0.1.json', import.meta.url), 'utf8'))

const near = (actual, expected, label = '', tol = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} != ${expected} (diff ${Math.abs(actual - expected)})`)

const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))

const baseAssumptions = {
  ...research.damage_assumptions,
  shock_uptime: 0,
  warrior_attack_uptime: 1,
  ranged_firing_uptime: 1,
  lightning_firing_uptime: 1,
  enemy_cold_resistance: 0,
  enemy_fire_resistance: 0,
  enemy_lightning_resistance: 0,
  enemy_chaos_resistance: 0,
  enemy_armour: 0,
}

const mkUnit = (profile, name, level, supports = [], extra = {}) => ({
  name,
  count: 1,
  base_spirit: [30, 30],
  role: 'Test',
  damage_profile: profile,
  effective_level: level,
  quality: 0,
  supports,
  ...extra,
})

test('all 8 new support tiers match pinned 1.0.0.1 extracted data and exact calculator arithmetic', () => {
  const specs = [
    ['Brutality II', 2, 'strength', 'Brutality', 'SupportBrutalityPlayerTwo', 'Metadata/Items/Gems/SupportGemBrutalityTwo', 'non_skill_base_all_damage_%_to_gain_as_physical', 30],
    ['Elemental Armament I', 1, 'strength', 'Elemental Armament', 'SupportElementalArmamentPlayer', 'Metadata/Items/Gems/SupportGemPrimalArmament', 'support_attack_skills_elemental_damage_+%_final', 20],
    ['Rapid Casting II', 4, 'intelligence', 'Rapid Casting', 'SupportRapidCastingPlayerTwo', 'Metadata/Items/Gems/SupportGemArcaneTempoTwo', 'base_cast_speed_+%', 20],
    ['Rapid Attacks II', 4, 'dexterity', 'Rapid Attacks', 'SupportRapidAttacksPlayerTwo', 'Metadata/Items/Gems/SupportGemMartialTempoTwo', 'attack_speed_+%', 20],
    ['Meat Shield II', 3, 'strength', 'Meat Shield', 'SupportMeatShieldPlayerTwo', 'Metadata/Items/Gems/SupportGemMeatShieldTwo', 'support_minion_defensive_stance_minion_damage_taken_+%_final', -40],
    ['Pierce II', 3, 'dexterity', 'Pierce', 'SupportPiercePlayerTwo', 'Metadata/Items/Gems/SupportGemPierceTwo', 'base_chance_to_pierce_%', 100],
    ['Magnified Area II', 3, 'intelligence', 'Increased Area of Effect', 'SupportMagnifiedAreaPlayerTwo', 'Metadata/Items/Gems/SupportGemMagnifiedEffectTwo', 'base_skill_area_of_effect_+%', 45],
    ['Armour Demolisher II', 3, 'strength', 'Armour Demolisher', 'SupportArmourDemolisherPlayerTwo', 'Metadata/Items/Gems/SupportGemDemolisherTwo', 'support_increased_armour_break_armour_break_amount_+%_final', 70],
  ]

  for (const [name, tier, attr, family, geId, gemId, statKey, statVal] of specs) {
    const ext = snapshotJson.supports[name]
    assert.ok(ext, `Missing ${name} in poe2-1.0.0.1.json`)
    assert.equal(ext.granted_effect_id, geId)
    assert.equal(ext.gem.base_item_id, gemId)
    assert.equal(ext.gem.tier.value, tier)
    assert.equal(ext.stat_sets[0].constant_stats[statKey].value, statVal)

    const cat = research.planning_catalog.supports.find(s => s.name === name)
    assert.ok(cat, `Missing ${name} in data/minions.yml`)
    assert.equal(cat.tier, tier)
    assert.equal(cat.attribute, attr)
    assert.equal(cat.attribute_cost, 5)
    assert.equal(cat.family, family)
  }

  // 1. Brutality II (+30% gain as Phys, -50% less Elemental) vs Brutality I (+25% gain as Phys, -50% less Elemental).
  const wBare = calculateArmyMetrics([mkUnit('warrior', 'Skeletal Warrior', 10)], 10, baseAssumptions, {})
  const wBru1 = calculateArmyMetrics([mkUnit('warrior', 'Skeletal Warrior', 10, ['Brutality I'])], 10, baseAssumptions, {})
  const wBru2 = calculateArmyMetrics([mkUnit('warrior', 'Skeletal Warrior', 10, ['Brutality II'])], 10, baseAssumptions, {})
  near(wBru1.damage.singleTarget, wBare.damage.singleTarget * 1.25, 'Brutality I pure Phys ×1.25')
  near(wBru2.damage.singleTarget, wBare.damage.singleTarget * 1.3, 'Brutality II pure Phys ×1.30')

  const fmBare = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10)], 10, baseAssumptions, {})
  const fmBru1 = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Brutality I'])], 10, baseAssumptions, {})
  const fmBru2 = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Brutality II'])], 10, baseAssumptions, {})
  near(fmBru1.freezePressure.singleTarget, fmBare.freezePressure.singleTarget * 0.5, 'Brutality I halves Cold Freeze')
  near(fmBru2.freezePressure.singleTarget, fmBare.freezePressure.singleTarget * 0.5, 'Brutality II halves Cold Freeze identically')
  near(fmBru1.damage.singleTarget, fmBare.damage.singleTarget * 0.75, 'Brutality I on pure Cold: 0.50 Cold + 0.25 Phys = 0.75')
  near(fmBru2.damage.singleTarget, fmBare.damage.singleTarget * 0.8, 'Brutality II on pure Cold: 0.50 Cold + 0.30 Phys = 0.80')

  // 2. Elemental Armament I (+20% more Ele Attack) vs II (+25% more Ele Attack); rejected on spells.
  const arsBare = calculateArmyMetrics([mkUnit('arsonist', 'Skeletal Arsonist', 10)], 10, baseAssumptions, {})
  const arsEA1 = calculateArmyMetrics([mkUnit('arsonist', 'Skeletal Arsonist', 10, ['Elemental Armament I'])], 10, baseAssumptions, {})
  const arsEA2 = calculateArmyMetrics([mkUnit('arsonist', 'Skeletal Arsonist', 10, ['Elemental Armament II'])], 10, baseAssumptions, {})
  // Arsonist is 30% Physical + 70% Fire.
  near(arsEA1.damage.singleTarget, arsBare.damage.singleTarget * (0.3 + 0.7 * 1.2), 'Elemental Armament I on Arsonist')
  near(arsEA2.damage.singleTarget, arsBare.damage.singleTarget * (0.3 + 0.7 * 1.25), 'Elemental Armament II on Arsonist')
  assert.throws(() => calculateArmyHits([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Elemental Armament I'])], 10, baseAssumptions, {}), /Attack support on a spell profile/)

  // 3. Rapid Casting II (+20% CS, additive with sceptre ally_cast_speed_percent); rejected on attacks.
  near(minionActionTiming('mage_current', ['Rapid Casting I']).rate, 1.15 / 1.25, 'Rapid Casting I rate')
  near(minionActionTiming('mage_current', ['Rapid Casting II']).rate, 1.2 / 1.25, 'Rapid Casting II rate')
  near(minionActionTiming('mage_current', ['Rapid Casting II'], { ally_cast_speed_percent: 10 }).rate, 1.3 / 1.25, 'Rapid Casting II + 10% sceptre CS = +30% additive')
  const fmRC2 = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Rapid Casting II'])], 10, baseAssumptions, {})
  near(fmRC2.damage.singleTarget, fmBare.damage.singleTarget * 1.2, 'Rapid Casting II DPS ×1.20')
  assert.throws(() => calculateArmyHits([mkUnit('warrior', 'Skeletal Warrior', 10, ['Rapid Casting II'])], 10, baseAssumptions, {}), /Spell support on an attack profile/)

  // 4. Rapid Attacks II (+20% AS, additive with sceptre AS, multiplicative with Heavy Swing, still bounded by Vaal Guard 2 s cooldown).
  near(minionActionTiming('warrior', ['Rapid Attacks II']).rate, 1.2, 'Rapid Attacks II Warrior rate')
  near(minionActionTiming('warrior', ['Rapid Attacks II'], { ally_attack_speed_percent: 7 }).rate, 1.27, 'Rapid Attacks II + 7% sceptre AS = +27% additive')
  near(minionActionTiming('warrior', ['Rapid Attacks II', 'Heavy Swing']).rate, 1.2 * 0.9, 'Rapid Attacks II × Heavy Swing MORE')
  near(minionActionTiming('vaal_guard', ['Rapid Attacks II']).rate, 0.5, 'Vaal Guard stays cooldown-bound at 2 s (0.5/s) with Rapid Attacks II')
  near(minionActionTiming('vaal_guard', ['Rapid Attacks II'], { ally_attack_speed_percent: 30 }).rate, 0.5, 'Vaal Guard stays cooldown-bound even with Rapid Attacks II + 30% sceptre AS')
  assert.throws(() => calculateArmyHits([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Rapid Attacks II'])], 10, baseAssumptions, {}), /Attack support on a spell profile/)

  // 5. Meat Shield II (-40% less dealt, -40% less taken; stacks multiplicatively with Ice Armour and Discipline ES).
  const wMS1 = calculateArmyMetrics([mkUnit('warrior', 'Skeletal Warrior', 10, ['Meat Shield I'])], 10, baseAssumptions, {})
  const wMS2 = calculateArmyMetrics([mkUnit('warrior', 'Skeletal Warrior', 10, ['Meat Shield II'])], 10, baseAssumptions, {})
  near(wMS1.damage.singleTarget, wBare.damage.singleTarget * 0.65, 'Meat Shield I damage ×0.65')
  near(wMS2.damage.singleTarget, wBare.damage.singleTarget * 0.6, 'Meat Shield II damage ×0.60')
  near(wMS1.durability, wBare.durability / 0.65, 'Meat Shield I durability ÷0.65')
  near(wMS2.durability, wBare.durability / 0.6, 'Meat Shield II durability ÷0.60')

  const discEs = disciplineExtraShield(7)
  const fmActive = mkUnit('mage_current', 'Skeletal Frost Mage', 10, [])
  const wMS2Unit = mkUnit('warrior', 'Skeletal Warrior', 10, ['Meat Shield II'])
  const capIceDisc = calculateArmyCapacity([fmActive, wMS2Unit], 10, { ...baseAssumptions, ice_armour_uptime: 1 }, {}, discEs)
  const expectedFmCap = (fmBare.durability + discEs) / 0.6
  const expectedWarriorCap = (wBare.durability + discEs) / (0.6 * 0.6)
  near(capIceDisc.raw, expectedFmCap + expectedWarriorCap, 'Meat Shield II stacks multiplicatively with Ice Armour (×0.60 × 0.60) and Discipline ES')

  const swarmMS2 = calculateArmyCapacity([mkUnit('ravenous_swarm', 'Ravenous Swarm', 10, ['Meat Shield II'])], 10, baseAssumptions, {}, discEs)
  assert.equal(swarmMS2.raw, 0, 'Untargetable Ravenous Swarm keeps 0 capacity with Meat Shield II and Discipline ES')

  // 6. Pierce II (100% 1-pierce, 0% post-pierce penalty vs Pierce I -20%); exclusions match Pierce I.
  const pierceAssumptions = { ...baseAssumptions, pierce_followthrough: true, pack_targets: 3 }
  const snBare = calculateArmyMetrics([mkUnit('sniper', 'Skeletal Sniper', 10)], 10, pierceAssumptions, {})
  const snP1 = calculateArmyMetrics([mkUnit('sniper', 'Skeletal Sniper', 10, ['Pierce I'])], 10, pierceAssumptions, {})
  const snP2 = calculateArmyMetrics([mkUnit('sniper', 'Skeletal Sniper', 10, ['Pierce II'])], 10, pierceAssumptions, {})
  near(snP1.damage.singleTarget, snBare.damage.singleTarget, 'Pierce I unchanged on boss')
  near(snP2.damage.singleTarget, snBare.damage.singleTarget, 'Pierce II unchanged on boss')
  near(snP1.damage.multipleMobs, snBare.damage.multipleMobs * 1.8, 'Pierce I adds 1 aligned follow-up at ×0.80')
  near(snP2.damage.multipleMobs, snBare.damage.multipleMobs * 2.0, 'Pierce II adds 1 aligned follow-up at ×1.00 (0% penalty)')

  const fmHitsP2 = calculateArmyHits([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Pierce II'])], 10, pierceAssumptions, {})
  const fmAfterPierce = fmHitsP2.find(h => h.component === 'Ice Shard after Pierce')
  assert.ok(fmAfterPierce && fmAfterPierce.packOnly && fmAfterPierce.packTargets === 1)
  near(fmAfterPierce.nonCritical.raw.cold[0], fmHitsP2[0].nonCritical.raw.cold[0], 'Frost Mage Pierce II follow-up has 0% penalty')

  const rcHitsP2 = calculateArmyHits([mkUnit('unearthed_runecaster', 'Unearthed Runecaster', 10, ['Pierce II'], { spectre: true })], 10, pierceAssumptions, {})
  const rcAfterPierce = rcHitsP2.find(h => h.component === 'Basic Spell after Pierce')
  assert.ok(rcAfterPierce && rcAfterPierce.packOnly)
  near(rcAfterPierce.nonCritical.raw.cold[0], rcHitsP2[0].nonCritical.raw.cold[0], 'Unearthed Runecaster Pierce II follow-up has 0% penalty')

  for (const [profile, name, extra] of [
    ['vaal_guard', 'Vaal Guard', { spectre: true }],
    ['storm_mage', 'Skeletal Storm Mage', {}],
    ['powered_zealot', 'Powered Zealot', { spectre: true }],
    ['ravenous_swarm', 'Ravenous Swarm', {}],
    ['gargantuan_wasp', 'Gargantuan Wasp', { spectre: true }],
    ['faridun_impaler', 'Faridun Impaler', { spectre: true }],
  ]) {
    assert.throws(() => calculateArmyHits([mkUnit(profile, name, 11, ['Pierce II'], extra)], 11, pierceAssumptions, {}), /profile/)
  }

  // 7. Magnified Area II (+45% AoE -> floor(baseRadius * floor(100 * sqrt(1.45)) / 100) / 10).
  const spreadAssumptions = { ...baseAssumptions, pack_formation: 'spread', pack_targets: 3 }
  const fmArea2 = calculateArmyHits([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Magnified Area II'])], 10, spreadAssumptions, {})
  assert.equal(fmArea2.find(h => h.component === 'Ice Shard explosion').impactRadiusMetres, 0.9, 'Mage 8 -> floor(8 * 120 / 100) = 9 (0.9 m)')
  const arsArea1 = calculateArmyHits([mkUnit('arsonist', 'Skeletal Arsonist', 10, ['Magnified Area I'])], 10, spreadAssumptions, {})
  const arsArea2 = calculateArmyHits([mkUnit('arsonist', 'Skeletal Arsonist', 10, ['Magnified Area II'])], 10, spreadAssumptions, {})
  assert.equal(arsArea1[0].impactRadiusMetres, 1.8, 'Arsonist Magnified Area I: 16 -> 18 (1.8 m)')
  assert.equal(arsArea2[0].impactRadiusMetres, 1.9, 'Arsonist Magnified Area II: 16 -> 19 (1.9 m)')
  near(arsArea2[0].packTargets, 1 + 2 * (1.9 / 3) ** 2, 'Arsonist spread pack coverage with Magnified Area II')
  const vgArea1 = calculateArmyHits([mkUnit('vaal_guard', 'Vaal Guard', 10, ['Magnified Area I'], { spectre: true })], 10, spreadAssumptions, {})
  const vgArea2 = calculateArmyHits([mkUnit('vaal_guard', 'Vaal Guard', 10, ['Magnified Area II'], { spectre: true })], 10, spreadAssumptions, {})
  assert.equal(vgArea1[0].impactRadiusMetres, 2.0, 'Vaal Guard Magnified Area I: 18 -> 20 (2.0 m)')
  assert.equal(vgArea2[0].impactRadiusMetres, 2.1, 'Vaal Guard Magnified Area II: 18 -> 21 (2.1 m)')
  near(vgArea2[0].packTargets, 1 + 2 * (2.1 / 3) ** 2, 'Vaal Guard spread pack coverage with Magnified Area II')

  // 8. Armour Demolisher II (×1.70 Armour Break effect vs ×1.50; zero invented flat DPS).
  assert.equal(armourDemolisherIMore, 1.5)
  assert.equal(armourDemolisherIIMore, 1.7)
  assert.equal(supportValues.armourDemolisherIIMore, 1.7)
  const swarmBase = mkUnit('ravenous_swarm', 'Ravenous Swarm', 10, [], { actors_per_count: 4, poison: { chance: 1 } })
  const swarmDemo1 = mkUnit('ravenous_swarm', 'Ravenous Swarm', 10, ['Armour Demolisher I'], { actors_per_count: 4, poison: { chance: 1 } })
  const swarmDemo2 = mkUnit('ravenous_swarm', 'Ravenous Swarm', 10, ['Armour Demolisher II'], { actors_per_count: 4, poison: { chance: 1 } })
  const armourTarget = { ...baseAssumptions, enemy_armour: campaignTarget(38).enemy_armour, warrior_attack_uptime: 0.5 }
  const abBare = calculateArmyArmourBreak([swarmBase], 10, armourTarget, {})
  const abDemo1 = calculateArmyArmourBreak([swarmDemo1], 10, armourTarget, {})
  const abDemo2 = calculateArmyArmourBreak([swarmDemo2], 10, armourTarget, {})
  near(abDemo1.armourBreakPerSecond, abBare.armourBreakPerSecond * 1.5, 'Armour Demolisher I ×1.50 break/s')
  near(abDemo2.armourBreakPerSecond, abBare.armourBreakPerSecond * 1.7, 'Armour Demolisher II ×1.70 break/s')
  assert.equal(abDemo2.byUnit[0].demolisherSupport, 'Armour Demolisher II')
  near(abDemo2.uptime, derivedArmourBreakUptime(abDemo2.armourBreakPerSecond, armourTarget.enemy_armour, 15), 'Armour Demolisher II derived uptime')
  // Zero invented flat DPS when enemy_armour is 0.
  const zeroArmourBare = calculateArmyMetrics([swarmBase], 10, baseAssumptions, {})
  const zeroArmourDemo2 = calculateArmyMetrics([swarmDemo2], 10, baseAssumptions, {})
  near(zeroArmourDemo2.damage.singleTarget, zeroArmourBare.damage.singleTarget, 'Armour Demolisher II adds 0 flat DPS at 0 Armour')
})

test('all 9 multi-tier support families enforce strict mutual exclusion in direct calculator APIs and search', () => {
  const familyPairs = [
    ['Brutality I', 'Brutality II', 'warrior', 'Skeletal Warrior', {}],
    ['Elemental Armament I', 'Elemental Armament II', 'arsonist', 'Skeletal Arsonist', {}],
    ['Rapid Casting I', 'Rapid Casting II', 'mage_current', 'Skeletal Frost Mage', {}],
    ['Rapid Attacks I', 'Rapid Attacks II', 'warrior', 'Skeletal Warrior', {}],
    ['Meat Shield I', 'Meat Shield II', 'warrior', 'Skeletal Warrior', {}],
    ['Pierce I', 'Pierce II', 'sniper', 'Skeletal Sniper', {}],
    ['Magnified Area I', 'Magnified Area II', 'arsonist', 'Skeletal Arsonist', {}],
    ['Armour Demolisher I', 'Armour Demolisher II', 'ravenous_swarm', 'Ravenous Swarm', { actors_per_count: 4, poison: { chance: 1 } }],
    ['Multishot I', 'Multishot II', 'sniper', 'Skeletal Sniper', {}],
  ]

  const groupIdFor = {
    warrior: 'warrior',
    arsonist: 'arsonist',
    mage_current: 'frost-mage',
    sniper: 'sniper',
    ravenous_swarm: 'ravenous-swarm',
  }

  const { snapshot, assumptions } = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 200,
      effective_level: 10,
      groups: { 'ravenous-swarm': { summoned: true } },
    },
  })

  for (const [t1, t2, profile, name, extra] of familyPairs) {
    const unit = mkUnit(profile, name, 10, [t1, t2], extra)
    assert.throws(() => calculateArmyHits([unit], 10, baseAssumptions, {}), /share a gem family/, `calculateArmyHits rejects ${t1} + ${t2}`)
    assert.throws(() => calculateArmyCapacity([unit], 10, baseAssumptions, {}), /share a gem family/, `calculateArmyCapacity rejects ${t1} + ${t2}`)
    assert.throws(() => calculateArmyArmourBreak([unit], 10, baseAssumptions, {}), /share a gem family/, `calculateArmyArmourBreak rejects ${t1} + ${t2}`)
    assert.throws(() => minionActionTiming(profile, [t1, t2]), /share a gem family/, `minionActionTiming rejects ${t1} + ${t2}`)

    const groupId = groupIdFor[profile]
    const regEval = evaluateMinionCandidate(snapshot, assumptions, [{ group: groupId, count: 1, supports: [t1, t2] }])
    assert.equal(regEval.candidate, null, `evaluateMinionCandidate rejects ${t1} + ${t2}`)
    assert.ok(regEval.reasons.some(r => r.includes('Support families/model exclusions')))

    const musterEval = evaluateMusterCandidate(snapshot, assumptions, [{ group: groupId, count: 1, supports: [t1, t2] }])
    assert.equal(musterEval.candidate, null, `evaluateMusterCandidate rejects ${t1} + ${t2}`)
  }

  // Cleric (no-hit profile) also rejects duplicate Meat Shield / Rapid Casting / Magnified Area pairs in direct calls.
  for (const pair of [['Meat Shield I', 'Meat Shield II'], ['Rapid Casting I', 'Rapid Casting II'], ['Magnified Area I', 'Magnified Area II']]) {
    const cleric = mkUnit('cleric', 'Skeletal Cleric', 13, pair)
    assert.throws(() => calculateArmyHits([cleric], 13, baseAssumptions, {}), /share a gem family/)
    assert.throws(() => calculateArmyCapacity([cleric], 13, baseAssumptions, {}), /share a gem family/)
  }
})

test('support_gems_by_level gates Level 1, 2 (Lucca Brutality II case), 3, and 4 support tiers accurately', () => {
  // 1. Level 1 only: every recommended support must be Tier 1 (never Brutality II, Elemental Armament II, Meat Shield II, etc.).
  const lv1Only = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 180,
      effective_level: 10,
      support_gems_by_level: { 1: 'unlimited' },
    },
  })
  assert.ok(lv1Only.rows.length > 0)
  const supportTier = new Map(research.planning_catalog.supports.map(s => [s.name, s.tier]))
  for (const row of lv1Only.rows) {
    for (const a of row.candidate.allocations) {
      for (const s of a.supports) {
        assert.equal(supportTier.get(s), 1, `Lv 1-only inventory must never pick Tier ${supportTier.get(s)} support ${s}`)
      }
    }
  }
  const lv1Arsonist = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      free_warriors_from_sceptre: 0,
      support_gems_by_level: { 1: 'unlimited' },
      groups: onlyGroups(['arsonist']),
    },
  })
  assert.ok(lv1Arsonist.rows[0].candidate.allocations[0].supports.includes('Elemental Armament I'), 'Lv 1-only Arsonist picks Elemental Armament I')

  // 2. Lucca's concrete case: { 1: 'unlimited', 2: 1 } recommends Brutality II on Physical minions (singleTarget avoids Multishot II competing for the lone Level 2 gem; averageDps with { 1: 'unlimited', 2: 2 } uses both Multishot II and Brutality II).
  const luccaPhys = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'singleTarget',
    overrides: {
      spirit: 100,
      effective_level: 7,
      free_warriors_from_sceptre: 2,
      support_gems_by_level: { 1: 'unlimited', 2: 1 },
      groups: onlyGroups(['sniper', 'warrior']),
    },
  })
  const luccaAllSupports = luccaPhys.rows[0].candidate.allocations.flatMap(a => a.supports)
  assert.ok(luccaAllSupports.includes('Brutality II'), `Expected Brutality II with { 1: 'unlimited', 2: 1 }, got [${luccaAllSupports.join(', ')}]`)
  const tier2Count = luccaAllSupports.filter(s => supportTier.get(s) >= 2).length
  assert.equal(tier2Count, 1, 'At most one Tier 2+ support used when owning only one Level 2 uncut gem')

  // 3. Level 3 uncut gem unlocks Meat Shield II (defensive Cleric), Pierce II (aligned Sniper), Magnified Area II (spread Arsonist), Armour Demolisher II (Swarm), while keeping Tier 4 Rapid Casting II / Rapid Attacks II locked.
  const lv3Cleric = compareMinionOptions(journal, research, {
    objective: 'defensive',
    overrides: {
      spirit: 60,
      effective_level: 13,
      free_warriors_from_sceptre: 0,
      support_gems_by_level: { 1: 'unlimited', 3: 1 },
      groups: onlyGroups(['cleric']),
    },
  })
  assert.ok(lv3Cleric.rows[0].candidate.allocations[0].supports.includes('Meat Shield II'), 'Lv 3 uncut gem unlocks Meat Shield II on Cleric')

  const lv3SniperPierce = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'multipleMobs',
    overrides: {
      spirit: 60,
      effective_level: 7,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      support_gems_by_level: { 1: 'unlimited', 3: 1 },
      combat: { pierce_followthrough: true, pack_targets: 3 },
      excluded_supports: ['Multishot I', 'Multishot II'],
      groups: onlyGroups(['sniper']),
    },
  })
  assert.ok(lv3SniperPierce.rows[0].candidate.allocations[0].supports.includes('Pierce II'), 'Lv 3 uncut gem unlocks Pierce II for aligned follow-through')

  const lv3SpreadArsonist = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'multipleMobs',
    overrides: {
      spirit: 60,
      effective_level: 7,
      free_warriors_from_sceptre: 0,
      support_sockets: 3,
      support_gems_by_level: { 1: 'unlimited', 3: 1 },
      combat: { pack_formation: 'spread', pack_targets: 3 },
      excluded_supports: research.planning_catalog.supports
        .map(s => s.name)
        .filter(n => !['Magnified Area I', 'Magnified Area II', 'Fire Attunement', 'Elemental Armament I'].includes(n)),
      groups: onlyGroups(['arsonist']),
    },
  })
  assert.ok(lv3SpreadArsonist.rows[0].candidate.allocations[0].supports.includes('Magnified Area II'), 'Lv 3 uncut gem unlocks Magnified Area II on spread Arsonist')

  const lv3Swarm = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'singleTarget',
    overrides: {
      spirit: 120,
      effective_level: 15,
      free_warriors_from_sceptre: 2,
      support_sockets: 2,
      required_groups: ['ravenous-swarm'],
      support_gems_by_level: { 1: 'unlimited', 3: 3 },
      combat: { shock_uptime: 0 },
      groups: onlyGroups(['ravenous-swarm', 'sniper', 'warrior']),
    },
  })
  const lv3SwarmAlloc = lv3Swarm.rows[0].candidate.allocations.find(a => a.group === 'ravenous-swarm')
  assert.ok(lv3SwarmAlloc.supports.includes('Armour Demolisher II'), 'Lv 3 uncut gem unlocks Armour Demolisher II on Ravenous Swarm')
  assert.ok(!lv3SwarmAlloc.supports.includes('Rapid Attacks II'), 'Lv 3 uncut gem keeps Tier 4 Rapid Attacks II gated out')

  // 4. Level 4 uncut gem unlocks Rapid Casting II and Rapid Attacks II.
  const lv4Mage = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 60,
      effective_level: 7,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      support_gems_by_level: { 1: 'unlimited', 4: 1 },
      excluded_supports: ['Muster', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Elemental Penetration'],
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.ok(lv4Mage.rows[0].candidate.allocations[0].supports.includes('Rapid Casting II'), 'Lv 4 uncut gem unlocks Rapid Casting II')

  const reaverPool = research.planning_catalog.supports
    .map(s => s.name)
    .filter(n => !['Rapid Attacks I', 'Rapid Attacks II', 'Rage I'].includes(n))
  const lv3Reaver = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 60,
      effective_level: 9,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      support_gems_by_level: { 1: 'unlimited', 3: 1 },
      excluded_supports: reaverPool,
      groups: onlyGroups(['reaver']),
    },
  })
  assert.ok(lv3Reaver.rows[0].candidate.allocations[0].supports.includes('Rapid Attacks I'), 'Lv 3 uncut gem keeps Tier 4 Rapid Attacks II locked on Reaver')
  const lv4Reaver = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 60,
      effective_level: 9,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      support_gems_by_level: { 1: 'unlimited', 4: 1 },
      excluded_supports: reaverPool,
      groups: onlyGroups(['reaver']),
    },
  })
  assert.ok(lv4Reaver.rows[0].candidate.allocations[0].supports.includes('Rapid Attacks II'), 'Lv 4 uncut gem unlocks Rapid Attacks II')
})

test('generalized dominance pruning and Pass 2 Pareto match independent brute-force oracle across enemy_life, inventories, variants, Meat Shield I/II tradeoff, and Frost Mage Magnified Area tie-break', () => {
  const utilitySupports = ['Deep Freeze', 'Elemental Army', 'Last Gasp', 'Maim']
  const oracleCompare = options => {
    const prepared = prepareMinionComparison(journal, research, options)
    const { snapshot, assumptions, metric, objective, includeSupportVariants } = prepared
    const full = snapshot.resources.requireFullSupports
    const allowed = full
      ? undefined
      : snapshot.catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
    return rankMinionCandidates(
      consume => {
        createMusterRankingSearch(snapshot, assumptions, allowed, undefined, false, full)(consume)
      },
      metric,
      includeSupportVariants,
      assumptions,
      objective,
    )
  }

  const smallPool = keep => research.planning_catalog.supports.map(s => s.name).filter(n => !keep.includes(n))

  const cases = [
    {
      label: 'unconstrained dominance across Brutality/EA/RapidAttacks/Pierce/MagnifiedArea/Multishot',
      options: {
        metric: 'multipleMobs',
        objective: 'balanced',
        overrides: {
          spirit: 85,
          effective_level: 7,
          support_sockets: 2,
          free_warriors_from_sceptre: 0,
          combat: { pierce_followthrough: true, pack_formation: 'spread', pack_targets: 3 },
          excluded_supports: smallPool(['Brutality I', 'Brutality II', 'Elemental Armament I', 'Elemental Armament II', 'Rapid Attacks I', 'Rapid Attacks II', 'Pierce I', 'Pierce II', 'Magnified Area I', 'Magnified Area II', 'Multishot I', 'Multishot II']),
          groups: onlyGroups(['sniper', 'arsonist']),
        },
      },
    },
    {
      label: 'enemy_life set disables dominance shortcuts cleanly',
      options: {
        metric: 'averageDps',
        objective: 'balanced',
        overrides: {
          spirit: 60,
          effective_level: 7,
          support_sockets: 2,
          free_warriors_from_sceptre: 0,
          target: { life: 120 },
          excluded_supports: smallPool(['Cold Attunement', 'Controlled Destruction', 'Rapid Casting I', 'Rapid Casting II', 'Multishot I', 'Multishot II', 'Brutality I', 'Brutality II']),
          groups: onlyGroups(['frost-mage']),
        },
      },
    },
    {
      label: 'mixed support_gems_by_level { 1: 2, 2: 1, 3: 1, 4: 1 } with Pass 2 Pareto',
      options: {
        metric: 'averageDps',
        objective: 'balanced',
        overrides: {
          spirit: 100,
          effective_level: 7,
          support_sockets: 2,
          free_warriors_from_sceptre: 0,
          support_gems_by_level: { 1: 2, 2: 1, 3: 1, 4: 1 },
          excluded_supports: smallPool(['Brutality I', 'Brutality II', 'Rapid Casting I', 'Rapid Casting II', 'Rapid Attacks I', 'Rapid Attacks II', 'Meat Shield I', 'Meat Shield II', 'Cold Attunement', 'Controlled Destruction']),
          groups: onlyGroups(['frost-mage', 'warrior']),
        },
      },
    },
    {
      label: 'includeSupportVariants: true retains Tier I variants alongside Tier II',
      options: {
        metric: 'averageDps',
        objective: 'balanced',
        includeSupportVariants: true,
        overrides: {
          spirit: 60,
          effective_level: 7,
          support_sockets: 2,
          free_warriors_from_sceptre: 0,
          excluded_supports: smallPool(['Brutality I', 'Brutality II', 'Rapid Casting I', 'Rapid Casting II', 'Cold Attunement']),
          groups: onlyGroups(['frost-mage']),
        },
      },
    },
    {
      label: 'Meat Shield I vs Meat Shield II DPS-vs-Durability tradeoff (balanced and defensive)',
      options: {
        metric: 'averageDps',
        objective: 'balanced',
        overrides: {
          spirit: 60,
          effective_level: 7,
          support_sockets: 2,
          free_warriors_from_sceptre: 0,
          excluded_supports: smallPool(['Meat Shield I', 'Meat Shield II', 'Brutality II', 'Rage I']),
          groups: onlyGroups(['warrior']),
        },
      },
    },
    {
      label: 'Frost Mage Magnified Area I vs II equal radius (8 -> 9) exact lexicographic tie-break in spread formation',
      options: {
        metric: 'multipleMobs',
        objective: 'dps',
        overrides: {
          spirit: 50,
          effective_level: 7,
          support_sockets: 2,
          free_warriors_from_sceptre: 0,
          combat: { pack_formation: 'spread', pack_targets: 3 },
          excluded_supports: smallPool(['Magnified Area I', 'Magnified Area II', 'Controlled Destruction']),
          groups: onlyGroups(['frost-mage']),
        },
      },
    },
    {
      label: 'require_full_supports: true keeps exact tie-breaks on zero-delta supports',
      options: {
        metric: 'singleTarget',
        objective: 'dps',
        overrides: {
          spirit: 50,
          effective_level: 7,
          support_sockets: 2,
          require_full_supports: true,
          free_warriors_from_sceptre: 0,
          excluded_supports: smallPool(['Brutality I', 'Brutality II', 'Elemental Armament I', 'Elemental Armament II', 'Pierce I', 'Pierce II']),
          groups: onlyGroups(['sniper']),
        },
      },
    },
    {
      label: 'Armour Demolisher I vs II derived Armour Break parity with Ravenous Swarm',
      options: {
        metric: 'singleTarget',
        objective: 'dps',
        overrides: {
          spirit: 80,
          effective_level: 10,
          support_sockets: 2,
          free_warriors_from_sceptre: 2,
          combat: { shock_uptime: 0, armour_break_horizon_seconds: 10 },
          excluded_supports: [...utilitySupports, ...smallPool(['Armour Demolisher I', 'Armour Demolisher II', 'Rapid Attacks I', 'Rapid Attacks II', 'Brutality I', 'Brutality II', 'Corrosion'])],
          groups: onlyGroups(['ravenous-swarm', 'warrior']),
        },
      },
    },
  ]

  for (const { label, options } of cases) {
    const exact = compareMinionOptions(journal, research, options)
    const oracle = oracleCompare(options)
    near(exact.reference.damage, oracle.reference.damage, `${label} ref.damage`, 1e-10)
    near(exact.reference.durability, oracle.reference.durability, `${label} ref.durability`, 1e-10)
    near(exact.reference.freezePressure, oracle.reference.freezePressure, `${label} ref.freezePressure`, 1e-10)
    assert.equal(exact.rows.length, oracle.rows.length, `${label} row count`)
    for (let i = 0; i < oracle.rows.length; i++) {
      near(exact.rows[i].fitScore, oracle.rows[i].fitScore, `${label} row[${i}] fitScore`, 1e-10)
      near(exact.rows[i].protectionScore, oracle.rows[i].protectionScore, `${label} row[${i}] protectionScore`, 1e-10)
      assert.deepEqual(
        exact.rows[i].candidate.allocations.map(a => ({ group: a.group, count: a.count, supports: a.supports })),
        oracle.rows[i].candidate.allocations.map(a => ({ group: a.group, count: a.count, supports: a.supports })),
        `${label} row[${i}] exact allocations`,
      )
    }
  }

  // Explicitly confirm Meat Shield I is NOT pruned as dominated: in a single-support Warrior setup, Meat Shield I and Meat Shield II both appear as distinct Pareto-optimal variants with opposite DPS/Durability order.
  const msVariants = compareMinionOptions(journal, research, {
    objective: 'balanced',
    includeSupportVariants: true,
    overrides: {
      spirit: 40,
      effective_level: 7,
      support_sockets: 2,
      free_warriors_from_sceptre: 2,
      excluded_supports: smallPool(['Meat Shield I', 'Meat Shield II']),
      groups: onlyGroups(['warrior']),
    },
  })
  const msSupportLists = msVariants.rows.map(r => r.candidate.allocations[0].supports.join(','))
  assert.ok(msSupportLists.includes('Meat Shield I') && msSupportLists.includes('Meat Shield II'), 'Both Meat Shield I and Meat Shield II stay in the search')

  // Confirm Frost Mage spread formation tie-break selects Magnified Area I (lexicographically first on equal radius 0.9 m).
  const fmSpread = compareMinionOptions(journal, research, {
    metric: 'multipleMobs',
    objective: 'dps',
    overrides: {
      spirit: 50,
      effective_level: 7,
      support_sockets: 2,
      free_warriors_from_sceptre: 0,
      combat: { pack_formation: 'spread', pack_targets: 3 },
      excluded_supports: smallPool(['Magnified Area I', 'Magnified Area II', 'Controlled Destruction']),
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.deepEqual(fmSpread.rows[0].candidate.allocations[0].supports, ['Controlled Destruction', 'Magnified Area I'])
})

test('PoB2 import/export, GGG .build export, and calculation trace cover all 8 new supports and reject unmodeled higher tiers without coercion', async () => {
  const newSupports = [
    'Brutality II',
    'Elemental Armament I',
    'Rapid Casting II',
    'Rapid Attacks II',
    'Meat Shield II',
    'Pierce II',
    'Magnified Area II',
    'Armour Demolisher II',
  ]

  // 1. PoB2 round-trip for all 8 new supports across compatible skills.
  const allocations = [
    { group: 'frost-mage', count: 2, level: 10, quality: 0, supports: ['Rapid Casting II', 'Pierce II', 'Magnified Area II', 'Meat Shield II'] },
    { group: 'sniper', count: 1, level: 10, quality: 0, supports: ['Brutality II', 'Elemental Armament I', 'Rapid Attacks II', 'Armour Demolisher II'] },
  ]
  const code = await exportLineupToPobCode({ spirit: 200, commonLevel: 10, quality: 0, allocations })
  const xml = await decodePobCodeToXml(code)
  for (const name of newSupports) {
    const map = findPobSupportMapping(name)
    assert.ok(map, `Missing PoB mapping for ${name}`)
    assert.ok(xml.includes(`skillId="${map.skillId}"`), `PoB XML contains skillId for ${name}`)
    assert.ok(xml.includes(`gemId="${map.gemId}"`), `PoB XML contains gemId for ${name}`)
    assert.ok(xml.includes(`variantId="${map.variantId}"`), `PoB XML contains variantId for ${name}`)
  }
  const reimported = await importPobCode(code, research)
  assert.equal(reimported.ok, true)
  for (const expected of allocations) {
    const row = reimported.sandboxRows.find(r => r.group === expected.group)
    assert.ok(row)
    assert.deepEqual(row.supports, expected.supports)
  }

  // 2. GGG .build export for all 8 new supports uses verified BaseItemTypes gemIds.
  const snapshot = normalizeMinionPlanning(defaultPublicJournal, research, { spirit: 200, effective_level: 10 })
  const exported = exportGggBuild({ allocations, spiritUsed: { min: 119, max: 119, remaining: 81 } }, { snapshot, commonLevel: 10 })
  const gggSupportIds = exported.build.skills.flatMap(s => s.support_skills ?? [])
  for (const name of newSupports) {
    assert.ok(gggSupportIds.includes(findPobSupportMapping(name).gemId), `GGG .build includes ${name} BaseItemTypes ID`)
  }
  assert.equal(exported.json.includes(';'), false, 'GGG .build JSON contains zero semicolons')

  // 3. Exact-tier rejection: unmodeled Pure Brutality, Pierce III, Rage II, Rage III, Shifting Rapid Casting, Elemental Confluence, Frantic Rapid Attacks must NEVER be coerced.
  const unmodeledXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1">
		<PlayerStat stat="Spirit" value="180"/>
	</Build>
	<Skills activeSkillSet="1" defaultGemLevel="normalMaximum" defaultGemQuality="0">
		<SkillSet id="1">
			<Skill enabled="true" mainActiveSkill="1">
				<Gem nameSpec="Skeletal Sniper" skillId="SummonSkeletalSnipersPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalSniper" variantId="SkeletalSniper" level="10" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Pure Brutality" skillId="SupportPureBrutalityPlayer" gemId="Metadata/Items/Gems/SupportGemBrutalityThree" variantId="BrutalitySupportThree" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Pierce III" skillId="SupportPiercePlayerThree" gemId="Metadata/Items/Gems/SupportGemPierceThree" variantId="PierceSupportThree" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Rage II" skillId="SupportRagePlayerTwo" gemId="Metadata/Items/Gems/SupportGemRageTwo" variantId="RageSupportTwo" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Elemental Confluence" skillId="SupportElementalConfluencePlayer" gemId="Metadata/Items/Gems/SupportGemPrimalArmamentThree" variantId="ElementalArmamentSupportThree" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Frantic Rapid Attacks" skillId="SupportFranticRapidAttacksPlayer" gemId="Metadata/Items/Gems/SupportGemMartialTempoThree" variantId="RapidAttacksSupportThree" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true" mainActiveSkill="1">
				<Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalFrostMage" variantId="SkeletalFrostMage" level="10" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Shifting Rapid Casting" skillId="SupportShiftingRapidCastingPlayer" gemId="Metadata/Items/Gems/SupportGemArcaneTempoThree" variantId="RapidCastingSupportThree" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
		</SkillSet>
	</Skills>
</PathOfBuilding2>`
  const unmodeledImported = await importPobCode(await encodeXmlToPobCode(unmodeledXml), research)
  assert.equal(unmodeledImported.ok, true)
  assert.deepEqual(unmodeledImported.sandboxRows.find(r => r.group === 'sniper').supports, [])
  assert.deepEqual(unmodeledImported.sandboxRows.find(r => r.group === 'frost-mage').supports, [])
  const ignoredJoined = unmodeledImported.ignored.join('\n')
  for (const label of ['Pure Brutality', 'Pierce III', 'Rage II', 'Elemental Confluence', 'Frantic Rapid Attacks', 'Shifting Rapid Casting']) {
    assert.ok(ignoredJoined.includes(label), `Unmodeled ${label} reported as ignored without coercion`)
  }

  // 4. Calculation trace labels Brutality II, Rapid Attacks II, Meat Shield II, Armour Demolisher II cleanly with zero semicolons.
  const cmp = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 200,
      effective_level: 10,
      groups: onlyGroups(['ravenous-swarm', 'warrior']),
    },
  })
  const custom = compareCustomArmy(cmp, [
    { group: 'ravenous-swarm', count: 1, supports: ['Armour Demolisher II', 'Rapid Attacks II'] },
    { group: 'warrior', count: 1, supports: ['Brutality II', 'Meat Shield II'] },
  ])
  assert.equal(custom.status, 'feasible', custom.messages.join(' · '))
  const trace = traceLineup(cmp, custom.candidate)
  const sections = traceSections(cmp, custom.candidate, trace)
  const serialized = JSON.stringify(sections)
  assert.equal(serialized.includes(';'), false, 'Calculation trace contains zero semicolons')
  assert.ok(serialized.includes('Armour Demolisher II'), 'Trace names Armour Demolisher II')
  assert.ok(serialized.includes('Rapid Attacks II'), 'Trace names Rapid Attacks II')
  assert.ok(serialized.includes('Brutality II'), 'Trace names Brutality II')
  assert.ok(serialized.includes('Meat Shield II'), 'Trace names Meat Shield II')
})
