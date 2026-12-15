import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { exportGggBuild } from './src/ggg-build.ts'
import {
  calculateArmyArmourBreak,
  calculateArmyCapacity,
  calculateArmyCapacityByUnit,
  calculateArmyHits,
  calculateArmyMetrics,
  combinePoisonSources,
  poisonDps,
  summarizeArmyHits,
  summarizeHitsByUnit,
  summarizePoison,
  supportValues,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { searchMusterMinions } from './src/minion-muster.ts'
import { createDefaultPlanningJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { evaluateMinionCandidate, metricsFor } from './src/minion-search.ts'
import { traceLineup, traceSections } from './src/minion-trace.ts'
import { exportLineupToPobCode, findPobSupportMapping, importPobCode } from './src/pob-code.ts'
import { decodeShareUrl, encodeShareUrl } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'

const webDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(webDir, '..')
const research = loadResolvedMinionCatalog()
const generated = JSON.parse(readFileSync(resolve(repoRoot, 'data/generated/poe2-1.0.0.1.json'), 'utf8'))
const iconSources = JSON.parse(readFileSync(resolve(webDir, 'public/icons/sources.json'), 'utf8'))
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

const mkSwarm = (supports = [], extra = {}) => mkUnit('ravenous_swarm', 'Ravenous Swarm', 10, supports, {
  actors_per_count: 4,
  base_spirit: [30, 30],
  poison: { chance: 1 },
  ...extra,
})

test('all 5 poison supports match pinned 1.0.0.1 .datc64 rows, catalog metadata, 19 damaging groups, PoB2 mappings, and icons', () => {
  const supports = research.planning_catalog.supports
  assert.equal(supports.length, 42, 'Catalog models 42 supports')
  assert.equal(new Set(supports.map(s => s.family)).size, 29, 'Catalog models 29 support families')

  const expectedDamaging = research.planning_catalog.skills
    .filter(skill => skill.id !== 'cleric')
    .map(skill => skill.id)
    .sort()
  assert.equal(expectedDamaging.length, 19, 'Exactly 19 damaging minion and Spectre groups')

  const specs = [
    {
      name: 'Escalating Poison',
      tier: 1,
      romanTier: 0,
      family: 'Escalating Poison',
      requires: ['Hit'],
      coverage: { damage: 'scored', freeze: 'none', durability: 'none' },
      geId: 'SupportEscalatingPoisonPlayer',
      geRow: 1037,
      sgRow: 498,
      bitRow: 4210,
      gemId: 'Metadata/Items/Gems/SupportGemComorbidity',
      variantId: 'EscalatingPoisonSupport',
      ssRow: 1262,
      iconFile: 'escalating-poison.webp',
      stats: {
        number_of_additional_poison_stacks: 1,
        'support_multi_poison_poison_duration_+%_final': -20,
      },
    },
    {
      name: 'Deadly Poison I',
      tier: 2,
      romanTier: 1,
      family: 'Deadly Poison',
      requires: ['Hit'],
      coverage: { damage: 'scored', freeze: 'scored', durability: 'none' },
      geId: 'SupportDeadlyPoisonPlayer',
      geRow: 9021,
      sgRow: 640,
      bitRow: 4216,
      gemId: 'Metadata/Items/Gems/SupportGemDeadlyPoison',
      variantId: 'DeadlyPoisonSupport',
      ssRow: 8909,
      iconFile: 'deadly-poison-i.webp',
      stats: {
        'support_deadly_poison_hit_damage_+%_final': -25,
        'support_deadly_poison_poison_effect_+%_final': 75,
      },
    },
    {
      name: 'Deadly Poison II',
      tier: 4,
      romanTier: 2,
      family: 'Deadly Poison',
      requires: ['Hit'],
      coverage: { damage: 'scored', freeze: 'scored', durability: 'none' },
      geId: 'SupportDeadlyPoisonPlayerTwo',
      geRow: 9022,
      sgRow: 641,
      bitRow: 4217,
      gemId: 'Metadata/Items/Gems/SupportGemDeadlyPoisonTwo',
      variantId: 'DeadlyPoisonSupportTwo',
      ssRow: 8910,
      iconFile: 'deadly-poison-i.webp',
      stats: {
        'support_deadly_poison_hit_damage_+%_final': -30,
        'support_deadly_poison_poison_effect_+%_final': 100,
      },
    },
    {
      name: 'Swift Affliction I',
      tier: 1,
      romanTier: 1,
      family: 'Swift Affliction',
      requires: ['Hit', 'DamageOverTime'],
      coverage: { damage: 'scored', freeze: 'none', durability: 'none' },
      geId: 'SupportSwiftAfflictionPlayer',
      geRow: 1052,
      sgRow: 659,
      bitRow: 4220,
      gemId: 'Metadata/Items/Gem/SupportGemSwiftAffliction',
      variantId: 'SwiftAfflictionSupport',
      ssRow: 1277,
      iconFile: 'swift-affliction-i.webp',
      stats: {
        'support_rapid_decay_damage_over_time_+%_final': 30,
        'support_swift_affliction_damaging_ailment_effect_+%_final': 30,
        'support_swift_affliction_skill_effect_and_damaging_ailment_duration_+%_final': -20,
      },
    },
    {
      name: 'Swift Affliction II',
      tier: 3,
      romanTier: 2,
      family: 'Swift Affliction',
      requires: ['Hit', 'DamageOverTime'],
      coverage: { damage: 'scored', freeze: 'none', durability: 'none' },
      geId: 'SupportSwiftAfflictionPlayerTwo',
      geRow: 1053,
      sgRow: 660,
      bitRow: 4221,
      gemId: 'Metadata/Items/Gem/SupportGemSwiftAfflictionTwo',
      variantId: 'SwiftAfflictionSupportTwo',
      ssRow: 1278,
      iconFile: 'swift-affliction-i.webp',
      stats: {
        'support_rapid_decay_damage_over_time_+%_final': 30,
        'support_swift_affliction_damaging_ailment_effect_+%_final': 30,
        'support_swift_affliction_skill_effect_and_damaging_ailment_duration_+%_final': -10,
      },
    },
  ]

  for (const spec of specs) {
    const cat = supports.find(s => s.name === spec.name)
    assert.ok(cat, `${spec.name} exists in planning_catalog.supports`)
    assert.equal(cat.tier, spec.tier)
    assert.equal(cat.attribute, 'dexterity')
    assert.equal(cat.attribute_cost, 5)
    assert.equal(cat.family, spec.family)
    assert.deepEqual(cat.requires, spec.requires)
    assert.deepEqual(cat.excludes, [])
    assert.deepEqual(cat.coverage, spec.coverage)
    assert.deepEqual([...cat.compatible_groups].sort(), expectedDamaging)
    assert.equal(cat.compatible_groups.includes('cleric'), false, `${spec.name} excludes Cleric`)

    const gen = generated.supports[spec.name]
    assert.ok(gen, `${spec.name} exists in data/generated/poe2-1.0.0.1.json`)
    assert.equal(gen.granted_effect_id, spec.geId)
    assert.equal(gen.granted_effect_row, spec.geRow)
    assert.equal(gen.gem.base_item_id, spec.gemId)
    assert.equal(gen.gem.base_item_row, spec.bitRow)
    assert.equal(gen.gem.skill_gem_row, spec.sgRow)
    assert.equal(gen.gem.tier.value, spec.tier)
    assert.equal(gen.gem.roman_tier.value, spec.romanTier)
    assert.equal(gen.gem.req_dex.value, 100)
    assert.equal(gen.gem.req_str.value, 0)
    assert.equal(gen.gem.req_int.value, 0)
    assert.equal(gen.stat_sets[0].stat_set_row, spec.ssRow)
    for (const [statId, expectedVal] of Object.entries(spec.stats)) {
      assert.equal(gen.stat_sets[0].constant_stats[statId].value, expectedVal, `${spec.name} ${statId}`)
    }

    const pob = findPobSupportMapping(spec.name)
    assert.ok(pob, `${spec.name} PoB2 mapping`)
    assert.equal(pob.skillId, spec.geId)
    assert.equal(pob.gemId, spec.gemId)
    assert.equal(pob.variantId, spec.variantId)

    const iconEntry = iconSources.icons[spec.name]
    assert.ok(iconEntry, `${spec.name} in sources.json`)
    assert.equal(iconEntry.file, spec.iconFile)
    assert.ok(existsSync(resolve(webDir, 'public/icons', spec.iconFile)), `Icon file ${spec.iconFile} exists`)
  }

  assert.equal(supportValues.escalatingPoisonExtraStacks, 1)
  assert.equal(supportValues.escalatingPoisonDuration, 0.8)
  assert.equal(supportValues.deadlyPoisonIHit, 0.75)
  assert.equal(supportValues.deadlyPoisonIPoisonMagnitude, 1.75)
  assert.equal(supportValues.deadlyPoisonIIHit, 0.7)
  assert.equal(supportValues.deadlyPoisonIIPoisonMagnitude, 2)
  assert.equal(supportValues.swiftAfflictionPoisonMagnitude, 1.3)
  assert.equal(supportValues.swiftAfflictionIDuration, 0.8)
  assert.equal(supportValues.swiftAfflictionIIDuration, 0.9)

  assert.deepEqual(research.model_assumptions.poison_supports.value, {
    escalating_poison_additional_stacks: 1,
    escalating_poison_duration_final_percent: -20,
    deadly_poison_i_hit_final_percent: -25,
    deadly_poison_i_poison_magnitude_final_percent: 75,
    deadly_poison_ii_hit_final_percent: -30,
    deadly_poison_ii_poison_magnitude_final_percent: 100,
    swift_affliction_i_dot_final_percent: 30,
    swift_affliction_i_ailment_magnitude_final_percent: 30,
    swift_affliction_i_duration_final_percent: -20,
    swift_affliction_ii_dot_final_percent: 30,
    swift_affliction_ii_ailment_magnitude_final_percent: 30,
    swift_affliction_ii_duration_final_percent: -10,
  })
  assert.match(research.damage_note, /42 supports across 29 gem families/)
  for (const name of ['Escalating Poison', 'Deadly Poison I and II', 'Swift Affliction I and II']) {
    assert.ok(research.damage_note.includes(name), `damage_note mentions ${name}`)
  }
})

test('exact Poison math on Ravenous Swarm (no double-dip on Swift Affliction, hit-before-ailment on Deadly Poison, stack cap & duration)', () => {
  const bare = calculateArmyMetrics([mkSwarm([])], 10, baseAssumptions, {})
  const bareHits = calculateArmyHits([mkSwarm([])], 10, baseAssumptions, {})
  const bareDirect = bare.poison.direct.singleTarget
  const barePoisonBoss = bare.damage.singleTarget - bareDirect
  const barePoisonPack = bare.damage.multipleMobs - bare.poison.direct.multipleMobs
  assert.equal(bareHits[0].poison.duration, 4)
  assert.equal(bareHits[0].poison.maxStacks, undefined, 'Default 1-stack cap omits maxStacks field')
  assert.equal(bareHits[0].poison.packCapacity, 3)

  // 1. Escalating Poison: +1 max stack (1 -> 2, pack 3 -> 6) and 20% less duration (4s -> 3.2s)
  const esc = calculateArmyMetrics([mkSwarm(['Escalating Poison'])], 10, baseAssumptions, {})
  const escHits = calculateArmyHits([mkSwarm(['Escalating Poison'])], 10, baseAssumptions, {})
  near(escHits[0].poison.duration, 3.2, 'Escalating Poison duration = 3.2s')
  assert.equal(escHits[0].poison.maxStacks, 2, 'Escalating Poison maxStacks = 2')
  assert.equal(escHits[0].poison.packCapacity, 6, 'Escalating Poison packCapacity = 6')
  near(esc.poison.direct.singleTarget, bareDirect, 'Escalating Poison leaves direct hit DPS unchanged')
  near(esc.damage.singleTarget - esc.poison.direct.singleTarget, barePoisonBoss * 2, 'Escalating Poison doubles saturated single-target Poison DPS')
  near(esc.damage.multipleMobs - esc.poison.direct.multipleMobs, barePoisonPack * 2, 'Escalating Poison doubles saturated pack Poison DPS')

  // 2. Deadly Poison I: ×0.75 hit before Poison base, ×1.75 Poison mag -> net ×1.3125 per stack
  const dp1 = calculateArmyMetrics([mkSwarm(['Deadly Poison I'])], 10, baseAssumptions, {})
  near(dp1.poison.direct.singleTarget, bareDirect * 0.75, 'Deadly Poison I direct hit ×0.75')
  near(dp1.damage.singleTarget - dp1.poison.direct.singleTarget, barePoisonBoss * (0.75 * 1.75), 'Deadly Poison I net Poison ×1.3125')
  near(dp1.damage.multipleMobs - dp1.poison.direct.multipleMobs, barePoisonPack * 1.3125, 'Deadly Poison I pack Poison ×1.3125')

  // 3. Deadly Poison II: ×0.70 hit before Poison base, ×2.00 Poison mag -> net ×1.40 per stack
  const dp2 = calculateArmyMetrics([mkSwarm(['Deadly Poison II'])], 10, baseAssumptions, {})
  near(dp2.poison.direct.singleTarget, bareDirect * 0.7, 'Deadly Poison II direct hit ×0.70')
  near(dp2.damage.singleTarget - dp2.poison.direct.singleTarget, barePoisonBoss * (0.7 * 2.0), 'Deadly Poison II net Poison ×1.40')
  near(dp2.damage.multipleMobs - dp2.poison.direct.multipleMobs, barePoisonPack * 1.4, 'Deadly Poison II pack Poison ×1.40')

  // 4. Swift Affliction I: single ×1.30 Damaging Ailment mag (NEVER ×1.30×1.30 = ×1.69!), ×0.80 duration (3.2s)
  const sa1 = calculateArmyMetrics([mkSwarm(['Swift Affliction I'])], 10, baseAssumptions, {})
  const sa1Hits = calculateArmyHits([mkSwarm(['Swift Affliction I'])], 10, baseAssumptions, {})
  near(sa1Hits[0].poison.duration, 3.2, 'Swift Affliction I duration = 3.2s')
  near(sa1.poison.direct.singleTarget, bareDirect, 'Swift Affliction I leaves direct hit DPS unchanged')
  near(sa1.damage.singleTarget - sa1.poison.direct.singleTarget, barePoisonBoss * 1.3, 'Swift Affliction I applies single ×1.30 (no DoT double-dip)')
  assert.ok(Math.abs((sa1.damage.singleTarget - sa1.poison.direct.singleTarget) - barePoisonBoss * 1.69) > 1, 'Swift Affliction I never double-dips ×1.69')

  // 5. Swift Affliction II: single ×1.30 Damaging Ailment mag, ×0.90 duration (3.6s)
  const sa2 = calculateArmyMetrics([mkSwarm(['Swift Affliction II'])], 10, baseAssumptions, {})
  const sa2Hits = calculateArmyHits([mkSwarm(['Swift Affliction II'])], 10, baseAssumptions, {})
  near(sa2Hits[0].poison.duration, 3.6, 'Swift Affliction II duration = 3.6s')
  near(sa2.damage.singleTarget - sa2.poison.direct.singleTarget, barePoisonBoss * 1.3, 'Swift Affliction II applies single ×1.30 when saturated')

  // When Poison stacks are NOT saturated (very low uptime), Swift Affliction II (3.6s) beats Swift Affliction I (3.2s) by exactly 3.6/3.2 = 1.125x!
  const lowUptime = { ...baseAssumptions, warrior_attack_uptime: 0.04 }
  const sa1Low = calculateArmyMetrics([mkSwarm(['Swift Affliction I'])], 10, lowUptime, {})
  const sa2Low = calculateArmyMetrics([mkSwarm(['Swift Affliction II'])], 10, lowUptime, {})
  const p1Low = sa1Low.damage.singleTarget - sa1Low.poison.direct.singleTarget
  const p2Low = sa2Low.damage.singleTarget - sa2Low.poison.direct.singleTarget
  near(p2Low / p1Low, 0.9 / 0.8, 'Unsaturated Swift Affliction II beats I by 0.9/0.8 duration ratio')
})

test('stacking Escalating Poison + Deadly Poison II + Swift Affliction II + Corrosion boosts both Poison DPS and Armour Break rate', () => {
  const armourAssumptions = { ...baseAssumptions, warrior_attack_uptime: 0.5, enemy_armour: 500 }
  const corrOnly = mkSwarm(['Corrosion'])
  const corrEsc = mkSwarm(['Corrosion', 'Escalating Poison'])
  const fullStack = mkSwarm(['Corrosion', 'Escalating Poison', 'Deadly Poison II', 'Swift Affliction II'])

  const mCorr = calculateArmyMetrics([corrOnly], 10, armourAssumptions, {})
  const mEsc = calculateArmyMetrics([corrEsc], 10, armourAssumptions, {})
  const mFull = calculateArmyMetrics([fullStack], 10, armourAssumptions, {})
  const hFull = calculateArmyHits([fullStack], 10, armourAssumptions, {})

  const abCorr = calculateArmyArmourBreak([corrOnly], 10, armourAssumptions, {})
  const abEsc = calculateArmyArmourBreak([corrEsc], 10, armourAssumptions, {})
  const abFull = calculateArmyArmourBreak([fullStack], 10, armourAssumptions, {})

  const pCorr = mCorr.damage.singleTarget - mCorr.poison.direct.singleTarget
  const pEsc = mEsc.damage.singleTarget - mEsc.poison.direct.singleTarget
  const pFull = mFull.damage.singleTarget - mFull.poison.direct.singleTarget

  near(hFull[0].poison.duration, 4 * 0.8 * 0.9, 'Combined Escalating + Swift Affliction II duration = 2.88s')
  near(pEsc, pCorr * 2, 'Escalating Poison doubles Poison DPS')
  near(pFull, pCorr * (2 * 0.7 * 2.0 * 1.3), 'Full poison stack multiplies Poison DPS by 2 × 0.70 × 2.00 × 1.30 = 3.64x')

  // Verify Corrosion receives exact 30% of the boosted effective single-target Poison DPS!
  near(abCorr.byUnit[0].corrosionBreakPerSecond, 0.3 * pCorr, 'Corrosion bare = 30% of 1-stack Poison')
  near(abEsc.byUnit[0].corrosionBreakPerSecond, 0.3 * pEsc, 'Corrosion + Escalating = 30% of 2-stack Poison (never hardcoded 1)')
  near(abFull.byUnit[0].corrosionBreakPerSecond, 0.3 * pFull, 'Corrosion + full poison stack = 30% of 3.64x Poison')
  assert.ok(abFull.armourBreakPerSecond > abEsc.armourBreakPerSecond && abEsc.armourBreakPerSecond > abCorr.armourBreakPerSecond)
  assert.ok(abFull.uptime > abEsc.uptime && abEsc.uptime > abCorr.uptime, 'Boosted Corrosion raises derived Fully Broken Armour uptime')
})

test('mixed multi-source custom Poison units, non-Poison minions, mutual exclusion, and Cleric rejection', () => {
  // 1. Mixed multi-source Poison: Unit A with Escalating Poison (cap 2) + Unit B without (cap 1)
  const unitA = mkSwarm(['Escalating Poison', 'Corrosion'])
  const unitB = mkUnit('warrior', 'Skeletal Warrior', 10, ['Corrosion'], { poison: { chance: 1 } })
  const mixedUnits = [unitA, unitB]
  const mixedAssumptions = { ...baseAssumptions, enemy_armour: 500, shock_uptime: 0 }

  const hitsA = calculateArmyHits([unitA], 10, mixedAssumptions, {}, false, 0)
  const hitsB = calculateArmyHits([unitB], 10, mixedAssumptions, {}, false, 0)
  const hitsMixed = calculateArmyHits(mixedUnits, 10, mixedAssumptions, {}, false, 0)
  const pA = summarizePoison(hitsA)
  const pB = summarizePoison(hitsB)
  const pMixed = summarizePoison(hitsMixed)

  // Both units are saturated (stacksA > 2, stacksB > 1), so bucket 2 caps at 2 stacks and bucket 1 caps at 1 stack;
  // combined stacks = 3 > maxCap(2), so finalScale = 2/3 -> A gets (2/3)*2 = 4/3 stacks and B gets (2/3)*1 = 2/3 stacks!
  assert.equal(pMixed.capacity.singleTarget, 2)
  assert.equal(pMixed.capacity.multipleMobs, 6)
  const expectedStA = (pA.singleTarget.damage * (2 / pA.singleTarget.stacks)) * (2 / 3)
  const expectedStB = (pB.singleTarget.damage * (1 / pB.singleTarget.stacks)) * (2 / 3)
  near(poisonDps(pMixed).singleTarget, expectedStA + expectedStB, 'Mixed cap-2 + cap-1 single-target Poison')

  // summarizeHitsByUnit shares must sum identically to summarizeArmyHits
  const byUnit = summarizeHitsByUnit(hitsMixed, mixedUnits)
  const armySum = summarizeArmyHits(hitsMixed)
  near(byUnit[0].poison.singleTarget, expectedStA, 'Unit A (cap 2) attribution share')
  near(byUnit[1].poison.singleTarget, expectedStB, 'Unit B (cap 1) attribution share')
  near(byUnit[0].singleTarget + byUnit[1].singleTarget, armySum.singleTarget, 'Per-unit singleTarget sums to army total')
  near(byUnit[0].multipleMobs + byUnit[1].multipleMobs, armySum.multipleMobs, 'Per-unit multipleMobs sums to army total')

  // metricsFor (exact search combiner) must match calculateArmyMetrics identically for mixed caps
  const directMixed = calculateArmyMetrics(mixedUnits, 10, mixedAssumptions, {}, 0, undefined, 0)
  const cA = calculateArmyMetrics([unitA], 10, mixedAssumptions, {}, 0, undefined, 0)
  const cB = calculateArmyMetrics([unitB], 10, mixedAssumptions, {}, 0, undefined, 0)
  const combinedMetrics = metricsFor([cA, cB], [1, 1], 1, 1)
  near(combinedMetrics.damage.singleTarget, directMixed.damage.singleTarget, 'metricsFor matches direct calculateArmyMetrics (singleTarget)')
  near(combinedMetrics.damage.multipleMobs, directMixed.damage.multipleMobs, 'metricsFor matches direct calculateArmyMetrics (multipleMobs)')

  // calculateArmyArmourBreak Corrosion uses the exact mixed-cap per-unit shares
  const abMixed = calculateArmyArmourBreak(mixedUnits, 10, mixedAssumptions, {})
  near(abMixed.byUnit[0].corrosionBreakPerSecond, 0.3 * expectedStA, 'Unit A Corrosion break matches mixed-cap share')
  near(abMixed.byUnit[1].corrosionBreakPerSecond, 0.3 * expectedStB, 'Unit B Corrosion break matches mixed-cap share')

  // combinePoisonSources rejects mismatched pack targets
  assert.throws(
    () => combinePoisonSources([pA, { ...pB, capacity: { singleTarget: 1, multipleMobs: 5 } }]),
    /Poison components must share one pack capacity/,
  )

  // 2. Non-Poison minion behavior (Frost Mage): Deadly Poison lowers hit & Freeze, Escalating/Swift Affliction do 0
  const fmBare = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, [])], 10, baseAssumptions, {})
  const fmEsc = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Escalating Poison'])], 10, baseAssumptions, {})
  const fmSa1 = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Swift Affliction I'])], 10, baseAssumptions, {})
  const fmSa2 = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Swift Affliction II'])], 10, baseAssumptions, {})
  const fmDp1 = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Deadly Poison I'])], 10, baseAssumptions, {})
  const fmDp2 = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Deadly Poison II'])], 10, baseAssumptions, {})
  assert.deepEqual(fmEsc, fmBare, 'Escalating Poison has 0 effect on non-Poison Frost Mage')
  assert.deepEqual(fmSa1, fmBare, 'Swift Affliction I has 0 effect on non-Poison Frost Mage')
  assert.deepEqual(fmSa2, fmBare, 'Swift Affliction II has 0 effect on non-Poison Frost Mage')
  near(fmDp1.damage.singleTarget, fmBare.damage.singleTarget * 0.75, 'Deadly Poison I cuts non-Poison hit ×0.75')
  near(fmDp1.freezePressure.singleTarget, fmBare.freezePressure.singleTarget * 0.75, 'Deadly Poison I cuts Cold Freeze ×0.75')
  near(fmDp2.damage.singleTarget, fmBare.damage.singleTarget * 0.7, 'Deadly Poison II cuts non-Poison hit ×0.70')
  near(fmDp2.freezePressure.singleTarget, fmBare.freezePressure.singleTarget * 0.7, 'Deadly Poison II cuts Cold Freeze ×0.70')

  // 3. Mutual exclusion and Cleric rejection across direct APIs, evaluateMinionCandidate, and compareCustomArmy
  assert.throws(() => calculateArmyHits([mkSwarm(['Escalating Poison', 'Escalating Poison'])], 10, baseAssumptions, {}), /Duplicate Escalating Poison support/)
  assert.throws(() => calculateArmyHits([mkSwarm(['Deadly Poison I', 'Deadly Poison II'])], 10, baseAssumptions, {}), /Duplicate Deadly Poison support/)
  assert.throws(() => calculateArmyHits([mkSwarm(['Swift Affliction I', 'Swift Affliction II'])], 10, baseAssumptions, {}), /Duplicate Swift Affliction support/)

  const compared = compareMinionOptions(journal, research, {
    overrides: { spirit: 100, effective_level: 13, groups: onlyGroups(['cleric', 'ravenous-swarm']) },
  })
  for (const name of ['Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II']) {
    const cleric = [mkUnit('cleric', 'Skeletal Cleric', 13, [name])]
    assert.throws(() => calculateArmyHits(cleric, 13, baseAssumptions, {}), /Support is not legal on Skeletal Cleric/)
    assert.throws(() => calculateArmyCapacityByUnit(cleric, 13, baseAssumptions, {}), /Support is not legal on Skeletal Cleric/)
    assert.throws(() => calculateArmyCapacity(cleric, 13, baseAssumptions, {}), /Support is not legal on Skeletal Cleric/)
    const ev = evaluateMinionCandidate(compared.snapshot, compared.assumptions, [{ group: 'cleric', count: 1, supports: [name] }])
    assert.equal(ev.candidate, null)
    assert.ok(ev.reasons.some(r => /Incompatible support: cleric/.test(r)))
    const cust = compareCustomArmy(compared, [{ group: 'cleric', count: 1, supports: [name] }])
    assert.equal(cust.status, 'infeasible')
  }
})

test('exact search picks poison supports on Ravenous Swarm, preserves Deadly Poison I vs II non-dominance, and matches brute-force oracle 100%', () => {
  // 1. Dex-only Ravenous Swarm picks Escalating Poison + Swift Affliction I naturally
  const dexSwarm = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 4,
      attributes: { strength: 0, intelligence: 0 },
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  const dexSups = dexSwarm.rows[0].candidate.allocations[0].supports
  assert.ok(dexSups.includes('Escalating Poison'), `Dex-only Swarm picks Escalating Poison (${dexSups})`)
  assert.ok(dexSups.includes('Swift Affliction I'), `Dex-only Swarm picks Swift Affliction I on saturated tie-break (${dexSups})`)

  // 2. High-armour low-uptime Ravenous Swarm picks BOTH Deadly Poison II and Escalating Poison naturally
  const highArmourSwarm = compareMinionOptions(journal, research, {
    objective: 'dps',
    damageOverrides: { warrior_attack_uptime: 0.08 },
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 5,
      combat: { armour_break_horizon_seconds: 5 },
      target: { armour: 20000, cold_resistance: 50, fire_resistance: 50, lightning_resistance: 50 },
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  const haSups = highArmourSwarm.rows[0].candidate.allocations[0].supports
  assert.ok(haSups.includes('Escalating Poison') && haSups.includes('Deadly Poison II'), `High-armour Swarm picks Escalating Poison + Deadly Poison II (${haSups})`)

  // 3. Deadly Poison I vs II non-dominance: Tier I wins when direct hits dominate (0 Armour), Tier II wins when Poison dominates (20k Armour + 15% uptime)
  const dpPool = smallPool(['Deadly Poison I', 'Deadly Poison II', 'Escalating Poison'])
  const dpHitFavored = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      require_full_supports: true,
      target: { armour: 0 },
      excluded_supports: dpPool,
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  assert.deepEqual(dpHitFavored.rows[0].candidate.allocations[0].supports, ['Deadly Poison I', 'Escalating Poison'], 'Deadly Poison I beats II when direct hits dominate')

  const dpPoisonFavored = compareMinionOptions(journal, research, {
    objective: 'dps',
    damageOverrides: { warrior_attack_uptime: 0.15 },
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      require_full_supports: true,
      combat: { armour_break_horizon_seconds: 5 },
      target: { armour: 20000 },
      excluded_supports: dpPool,
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  assert.deepEqual(dpPoisonFavored.rows[0].candidate.allocations[0].supports, ['Deadly Poison II', 'Escalating Poison'], 'Deadly Poison II beats I when Poison dominates')

  // 4. Tier & Dex gating: Level 2 gem unlocks Deadly Poison I (Tier 2) while locking out Tier 4 Deadly Poison II and Tier 3 Swift Affliction II
  const tier2Cap = compareMinionOptions(journal, research, {
    objective: 'dps',
    damageOverrides: { warrior_attack_uptime: 0.15 },
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 3,
      support_gems_by_level: { 1: 2, 2: 1, 3: 0, 4: 0 },
      target: { armour: 20000 },
      combat: { armour_break_horizon_seconds: 5 },
      excluded_supports: smallPool(['Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II']),
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  assert.deepEqual(tier2Cap.rows[0].candidate.allocations[0].supports, ['Deadly Poison I', 'Escalating Poison', 'Swift Affliction I'], 'Tier 2 cap picks Deadly Poison I + Escalating Poison + Swift Affliction I')

  const tier4Unlocked = compareMinionOptions(journal, research, {
    objective: 'dps',
    damageOverrides: { warrior_attack_uptime: 0.15 },
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 3,
      support_gems_by_level: { 1: 2, 4: 1 },
      target: { armour: 20000 },
      combat: { armour_break_horizon_seconds: 5 },
      excluded_supports: smallPool(['Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II']),
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  assert.deepEqual(tier4Unlocked.rows[0].candidate.allocations[0].supports, ['Deadly Poison II', 'Escalating Poison', 'Swift Affliction I'], 'Level 4 gem unlocks Deadly Poison II while saturated Swift Affliction I keeps exact UTF-16 tie-break')

  const dex5Only = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 3,
      attributes: { dexterity: 5 },
      excluded_supports: smallPool(['Escalating Poison', 'Swift Affliction I', 'Swift Affliction II']),
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  assert.deepEqual(dex5Only.rows[0].candidate.allocations[0].supports, ['Escalating Poison'], '5 Dex allows one +5 Dex support and picks Escalating Poison over Swift Affliction')

  // 5. Exhaustive brute-force oracle parity across single-source, mixed multi-source, Corrosion Armour Break, Tier/Dex limits, and enemy_life on non-Poison!
  const mixedResearch = structuredClone(research)
  mixedResearch.planning_catalog.skills.find(s => s.id === 'warrior').poison = {
    chance: 0.5,
    source: 'minion_skills#L79-L115',
    confidence: 'low',
    note: 'Synthetic second Poison source for mixed stack-cap oracle parity.',
  }

  const oracleCases = [
    {
      label: 'Ravenous Swarm + Warrior with all 5 poison supports + Corrosion (derived Armour Break, partial)',
      res: research,
      overrides: {
        spirit: 60,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 3,
        require_full_supports: false,
        target: { armour: 600 },
        excluded_supports: smallPool(['Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II', 'Corrosion', 'Brutality I']),
        groups: onlyGroups(['ravenous-swarm', 'warrior']),
      },
      objectives: ['balanced', 'dps'],
    },
    {
      label: 'Ravenous Swarm Tier/Dex budget + full supports + low uptime (Swift Affliction I vs II & Deadly Poison I vs II)',
      res: research,
      damageOverrides: { warrior_attack_uptime: 0.08 },
      overrides: {
        spirit: 40,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: true,
        support_gems_by_level: { 1: 1, 2: 1, 3: 1, 4: 1 },
        attributes: { dexterity: 10 },
        target: { armour: 20000 },
        combat: { armour_break_horizon_seconds: 5 },
        excluded_supports: smallPool(['Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II']),
        groups: onlyGroups(['ravenous-swarm']),
      },
      objectives: ['dps', 'balanced'],
    },
    {
      label: 'Mixed multi-source Poison (Ravenous Swarm + synthetic Poison Warrior) with Escalating Poison + Corrosion + Muster',
      res: mixedResearch,
      overrides: {
        spirit: 65,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        target: { armour: 500 },
        excluded_supports: smallPool(['Escalating Poison', 'Deadly Poison I', 'Swift Affliction I', 'Corrosion', 'Muster']),
        groups: onlyGroups(['ravenous-swarm', 'warrior']),
      },
      objectives: ['balanced', 'dps'],
    },
    {
      label: 'Non-Poison Frost Mage + Warrior with enemy_life set (Deadly Poison kill-before-Freeze edge case)',
      res: research,
      overrides: {
        spirit: 65,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        target: { life: 2500 },
        excluded_supports: smallPool(['Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II', 'Cold Attunement']),
        groups: onlyGroups(['frost-mage', 'warrior']),
      },
      objectives: ['balanced', 'dpsControl', 'defensive'],
    },
  ]

  for (const tc of oracleCases) {
    const compareOpts = { overrides: tc.overrides, ...(tc.damageOverrides ? { damageOverrides: tc.damageOverrides } : {}) }
    const { snapshot, assumptions } = prepareMinionComparison(journal, tc.res, compareOpts)
    const rawExhaustive = searchMusterMinions(snapshot, assumptions).candidates
    const sockets = tc.overrides.support_sockets ?? 4
    const exhaustive = tc.overrides.require_full_supports
      ? rawExhaustive.filter(c => c.allocations.every(a => a.supports.length === sockets))
      : rawExhaustive
    assert.ok(exhaustive.length > 0, `${tc.label}: exhaustive domain must be nonempty`)
    for (const objective of tc.objectives) {
      for (const includeSupportVariants of [false, true]) {
        const oracle = rankMinionCandidates(consume => exhaustive.forEach(consume), 'averageDps', includeSupportVariants, assumptions, objective)
        const actual = compareMinionOptions(journal, tc.res, { ...compareOpts, metric: 'averageDps', includeSupportVariants, objective })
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

test('PoB2 export/import, GGG .build export, share URL nosup, calculation trace, and Super copy round-trip', async () => {
  // 1. PoB2 round-trip for all 5 poison supports
  const pobCode = await exportLineupToPobCode({
    spirit: 200,
    commonLevel: 10,
    quality: 0,
    allocations: [
      { group: 'ravenous-swarm', count: 1, level: 10, quality: 0, supports: ['Escalating Poison', 'Deadly Poison I', 'Swift Affliction I', 'Corrosion'] },
      { group: 'sniper', count: 1, level: 10, quality: 0, supports: ['Deadly Poison II', 'Swift Affliction II'] },
    ],
  })
  const reimported = await importPobCode(pobCode, research)
  assert.equal(reimported.ok, true)
  assert.deepEqual(
    reimported.sandboxRows.find(r => r.group === 'ravenous-swarm').supports,
    ['Escalating Poison', 'Deadly Poison I', 'Swift Affliction I', 'Corrosion'],
  )
  assert.deepEqual(
    reimported.sandboxRows.find(r => r.group === 'sniper').supports,
    ['Deadly Poison II', 'Swift Affliction II'],
  )

  // 2. GGG .build export maps exact BaseItemTypes IDs (including singular /Gem/ for Swift Affliction I/II)
  const snap = normalizeMinionPlanning(journal, research, {
    spirit: 200,
    effective_level: 10,
    groups: { 'ravenous-swarm': { summoned: true } },
  })
  const ggg = exportGggBuild({
    allocations: [
      { group: 'ravenous-swarm', count: 1, supports: ['Escalating Poison', 'Deadly Poison I', 'Swift Affliction I'] },
      { group: 'sniper', count: 1, supports: ['Deadly Poison II', 'Swift Affliction II'] },
    ],
  }, { snapshot: snap, rank: 1, commonLevel: 10 })
  assert.deepEqual(ggg.build.skills[0].support_skills, [
    'Metadata/Items/Gems/SupportGemComorbidity',
    'Metadata/Items/Gems/SupportGemDeadlyPoison',
    'Metadata/Items/Gem/SupportGemSwiftAffliction',
  ])
  assert.deepEqual(ggg.build.skills[1].support_skills, [
    'Metadata/Items/Gems/SupportGemDeadlyPoisonTwo',
    'Metadata/Items/Gem/SupportGemSwiftAfflictionTwo',
  ])

  // 3. Share URL nosup round-trip
  const all5 = ['Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II']
  const encoded = encodeShareUrl({
    overrides: { excluded_supports: all5 },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.match(encoded, /nosup=/)
  const decoded = decodeShareUrl(encoded, research)
  assert.equal(decoded.error, undefined)
  assert.deepEqual([...decoded.state.overrides.excluded_supports].sort(), [...all5].sort())

  // 4. Calculation trace and Super copy (zero semicolons, exact sup_dex.lua citations, stack cap, poison supports)
  const compared = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 4,
      attributes: { strength: 0, intelligence: 0 },
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  const custom = compareCustomArmy(compared, [
    { group: 'ravenous-swarm', count: 1, supports: ['Escalating Poison', 'Deadly Poison II', 'Swift Affliction II', 'Corrosion'] },
  ])
  assert.equal(custom.status, 'feasible')
  const ctx = { snapshot: compared.snapshot, assumptions: compared.assumptions, reference: compared.reference, metric: 'averageDps', objective: 'dps' }
  const trace = traceLineup(ctx, custom.candidate)
  const sections = traceSections(ctx, custom.candidate, trace)
  const serialized = JSON.stringify(sections)
  assert.equal(serialized.includes(';'), false, 'Trace contains zero semicolons')
  assert.ok(serialized.includes('sup_dex.lua#L2199-L2238'), 'Trace cites Escalating Poison lines')
  assert.ok(serialized.includes('sup_dex.lua#L1835-L1873'), 'Trace cites Deadly Poison II lines')
  assert.ok(serialized.includes('sup_dex.lua#L5427-L5463'), 'Trace cites Swift Affliction II lines')
  assert.ok(serialized.includes('CalcOffence.lua#L4428-L4439') && serialized.includes('#L5390-L5401'), 'Trace cites re-anchored Deadly Poison CalcOffence lines')
  assert.ok(serialized.includes('CalcOffence.lua#L5562') && serialized.includes('#L5703-L5753'), 'Trace cites re-anchored Swift Affliction CalcOffence lines')
  assert.ok(serialized.includes('modeling assumption') && serialized.includes('Corrosion'), 'Trace labels Corrosion + Escalating Poison as a modeling assumption')
  assert.ok(serialized.includes('max 2 stacks/target'), 'Trace displays 2-stack cap')
  assert.ok(serialized.includes('2.88s'), 'Trace displays 2.88s combined Poison duration')

  const md = buildSuperCopyMarkdown({ result: compared, rowIndex: 0 })
  assert.equal(md.includes(';'), false, 'Super copy Markdown contains zero semicolons')
  assert.ok(md.includes('Escalating Poison'), 'Super copy includes Escalating Poison')
  assert.ok(md.includes('Swift Affliction I'), 'Super copy includes Swift Affliction I')
})
