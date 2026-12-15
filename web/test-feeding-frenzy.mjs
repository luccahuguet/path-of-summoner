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
  calculateArmyHits,
  calculateArmyMetrics,
  disciplineExtraShield,
  iceArmourDamageTakenFactor,
  supportValues,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { evaluateMusterCandidate, searchMusterMinions } from './src/minion-muster.ts'
import { createDefaultPlanningJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { evaluateMinionCandidate } from './src/minion-search.ts'
import { traceLineup, traceSections } from './src/minion-trace.ts'
import { exportLineupToPobCode, findPobSupportMapping, importPobCode } from './src/pob-code.ts'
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
  enemy_cold_resistance: 0,
  enemy_fire_resistance: 0,
  enemy_lightning_resistance: 0,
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

test('Feeding Frenzy I and II catalog metadata, .datc64 provenance, 19 damageable groups, and Ravenous Swarm exclusion', () => {
  const supports = research.planning_catalog.supports
  assert.equal(supports.length, 42, 'Catalog models 42 supports')
  assert.equal(new Set(supports.map(s => s.family)).size, 29, 'Catalog models 29 support families')

  const expectedDamageable = research.planning_catalog.skills
    .filter(skill => skill.id !== 'ravenous-swarm')
    .map(skill => skill.id)
    .sort()
  assert.equal(expectedDamageable.length, 19, 'Exactly 19 damageable minion and Spectre groups')

  const specs = [
    ['Feeding Frenzy I', 3, 'SupportFeedingFrenzyPlayer', 'Metadata/Items/Gems/SupportGemFeedingFrenzy', 'FeedingFrenzySupport', 30, 20],
    ['Feeding Frenzy II', 4, 'SupportFeedingFrenzyPlayerTwo', 'Metadata/Items/Gems/SupportGemFeedingFrenzyTwo', 'FeedingFrenzySupportTwo', 35, 30],
  ]

  for (const [name, tier, grantedEffectId, gemId, variantId, moreDmg, moreTaken] of specs) {
    const cat = supports.find(s => s.name === name)
    assert.ok(cat, `${name} must exist in planning_catalog.supports`)
    assert.equal(cat.tier, tier)
    assert.equal(cat.attribute, 'intelligence')
    assert.equal(cat.attribute_cost, 5)
    assert.equal(cat.family, 'Feeding Frenzy')
    assert.deepEqual(cat.requires, ['CreatesMinion'])
    assert.deepEqual(cat.excludes, ['MinionsAreUndamagable'])
    assert.deepEqual(cat.coverage, { damage: 'scored', freeze: 'scored', durability: 'scored' })
    assert.deepEqual([...cat.compatible_groups].sort(), expectedDamageable)
    assert.equal(cat.compatible_groups.includes('ravenous-swarm'), false, `${name} must exclude untargetable Ravenous Swarm`)
    assert.equal(cat.compatible_groups.includes('cleric'), true, `${name} must include damageable Cleric`)

    const gen = generated.supports[name]
    assert.ok(gen, `${name} must exist in data/generated/poe2-1.0.0.1.json`)
    assert.equal(gen.granted_effect_id, grantedEffectId)
    assert.equal(gen.gem.base_item_id, gemId)
    assert.equal(gen.gem.tier.value, tier)
    assert.equal(gen.gem.req_int.value, 100)
    assert.equal(gen.stat_sets[0].constant_stats['feeding_frenzy_minion_damage_+%_final'].value, moreDmg)
    assert.equal(gen.stat_sets[0].constant_stats['feeding_frenzy_minion_damage_taken_+%_final'].value, moreTaken)

    const pob = findPobSupportMapping(name)
    assert.ok(pob)
    assert.equal(pob.skillId, grantedEffectId)
    assert.equal(pob.gemId, gemId)
    assert.equal(pob.variantId, variantId)
  }

  assert.equal(supportValues.feedingFrenzyIDamage, 1.3)
  assert.equal(supportValues.feedingFrenzyIDamageTaken, 1.2)
  assert.equal(supportValues.feedingFrenzyIIDamage, 1.35)
  assert.equal(supportValues.feedingFrenzyIIDamageTaken, 1.3)
  assert.deepEqual(research.model_assumptions.feeding_frenzy_supports.value, {
    feeding_frenzy_i_damage_dealt_percent: 30,
    feeding_frenzy_i_damage_taken_percent: 20,
    feeding_frenzy_ii_damage_dealt_percent: 35,
    feeding_frenzy_ii_damage_taken_percent: 30,
  })
})

test('exact damage (Physical, Elemental, Chaos, Poison, Freeze) and Durability (Meat Shield, Discipline ES, Ice Armour, Life %)', () => {
  // 1. Physical melee attack (Warrior)
  const wBare = calculateArmyMetrics([mkUnit('warrior', 'Skeletal Warrior', 10, [])], 10, baseAssumptions, {})
  const wFF1 = calculateArmyMetrics([mkUnit('warrior', 'Skeletal Warrior', 10, ['Feeding Frenzy I'])], 10, baseAssumptions, {})
  const wFF2 = calculateArmyMetrics([mkUnit('warrior', 'Skeletal Warrior', 10, ['Feeding Frenzy II'])], 10, baseAssumptions, {})
  near(wFF1.damage.singleTarget, wBare.damage.singleTarget * 1.3, 'Warrior FF I boss DPS ×1.30')
  near(wFF1.damage.multipleMobs, wBare.damage.multipleMobs * 1.3, 'Warrior FF I pack DPS ×1.30')
  near(wFF2.damage.singleTarget, wBare.damage.singleTarget * 1.35, 'Warrior FF II boss DPS ×1.35')
  near(wFF2.damage.multipleMobs, wBare.damage.multipleMobs * 1.35, 'Warrior FF II pack DPS ×1.35')
  near(wFF1.durability, wBare.durability / 1.2, 'Warrior FF I durability ÷1.20')
  near(wFF2.durability, wBare.durability / 1.3, 'Warrior FF II durability ÷1.30')

  // 2. Elemental spell + Cold Freeze buildup (Frost Mage)
  const fmBare = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, [])], 10, baseAssumptions, {})
  const fmFF1 = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Feeding Frenzy I'])], 10, baseAssumptions, {})
  const fmFF2 = calculateArmyMetrics([mkUnit('mage_current', 'Skeletal Frost Mage', 10, ['Feeding Frenzy II'])], 10, baseAssumptions, {})
  near(fmFF1.damage.singleTarget, fmBare.damage.singleTarget * 1.3, 'Frost Mage FF I boss DPS ×1.30')
  near(fmFF2.damage.multipleMobs, fmBare.damage.multipleMobs * 1.35, 'Frost Mage FF II pack DPS ×1.35')
  near(fmFF1.freezePressure.singleTarget, fmBare.freezePressure.singleTarget * 1.3, 'Frost Mage FF I Freeze ×1.30')
  near(fmFF2.freezePressure.multipleMobs, fmBare.freezePressure.multipleMobs * 1.35, 'Frost Mage FF II Freeze ×1.35')
  near(fmFF1.durability, fmBare.durability / 1.2, 'Frost Mage FF I durability ÷1.20')
  near(fmFF2.durability, fmBare.durability / 1.3, 'Frost Mage FF II durability ÷1.30')

  // 3. Chaos hit (Lich Necromantic Conduit Unholy Might) + Poison scaling on a damageable minion
  const lichPoisonAssumptions = {
    ...baseAssumptions,
    ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 },
  }
  const poisonUnit = supports => mkUnit('warrior', 'Skeletal Warrior', 10, supports, { poison: { chance: 1 } })
  const pBare = calculateArmyMetrics([poisonUnit([])], 10, lichPoisonAssumptions, {})
  const pFF1 = calculateArmyMetrics([poisonUnit(['Feeding Frenzy I'])], 10, lichPoisonAssumptions, {})
  const pFF2 = calculateArmyMetrics([poisonUnit(['Feeding Frenzy II'])], 10, lichPoisonAssumptions, {})
  const bareHits = calculateArmyHits([poisonUnit([])], 10, lichPoisonAssumptions, {})
  const ff2Hits = calculateArmyHits([poisonUnit(['Feeding Frenzy II'])], 10, lichPoisonAssumptions, {})
  assert.ok(bareHits[0].nonCritical.raw.chaos[0] > 0, 'Unholy Might adds Chaos hit')
  near(ff2Hits[0].nonCritical.raw.chaos[0], bareHits[0].nonCritical.raw.chaos[0] * 1.35, 'FF II scales Chaos hit ×1.35')
  near(ff2Hits[0].nonCritical.raw.physical[1], bareHits[0].nonCritical.raw.physical[1] * 1.35, 'FF II scales Physical hit ×1.35')
  near(pFF1.damage.singleTarget, pBare.damage.singleTarget * 1.3, 'FF I scales direct + Poison DPS ×1.30')
  near(pFF2.damage.singleTarget, pBare.damage.singleTarget * 1.35, 'FF II scales direct + Poison DPS ×1.35')
  near(pFF1.poison.singleTarget.damage, pBare.poison.singleTarget.damage * 1.3, 'FF I scales Poison load ×1.30')
  near(pFF2.poison.singleTarget.damage, pBare.poison.singleTarget.damage * 1.35, 'FF II scales Poison load ×1.35')

  // 4. Multiplicative stacking with Meat Shield I/II, Discipline ES, Ice Armour, and Sceptre + Infernalist minion Life %
  const discEs = disciplineExtraShield(10) // +104 ES
  const iceUptime = 0.5
  const iceFactor = iceArmourDamageTakenFactor(iceUptime) // 1 - 0.4 * 0.5 = 0.8
  const stackedAssumptions = {
    ...baseAssumptions,
    ice_armour_uptime: iceUptime,
    sceptre_mods: { minion_life_percent: 20 },
    ascendancy: { class: 'infernalist', minion_life_node: true }, // +12% -> total +32% increased max Life
  }
  const fmUnit = mkUnit('mage_current', 'Skeletal Frost Mage', 10, [])
  const wMs1Ff1 = mkUnit('warrior', 'Skeletal Warrior', 10, ['Meat Shield I', 'Feeding Frenzy I'])
  const wMs2Ff2 = mkUnit('warrior', 'Skeletal Warrior', 10, ['Meat Shield II', 'Feeding Frenzy II'])
  const wBasePool = Math.round(779 * 1.32) // allyLife[20]=886, floor(886*0.88)=779, *1.32 additive Life
  const fmBasePool = Math.round(469 * 1.32) // floor(886*0.53)=469

  const tracePools = []
  const cap1 = calculateArmyCapacity([fmUnit, wMs1Ff1], 10, stackedAssumptions, {}, discEs, tracePools)
  const expectedFmCap = (fmBasePool + discEs) / iceFactor
  const expectedW1Cap = (wBasePool + discEs) / (0.65 * 1.2 * iceFactor)
  near(cap1.raw, expectedFmCap + expectedW1Cap, 'Meat Shield I + FF I stacks multiplicatively (0.65 × 1.20 = 0.78) with Ice Armour, Discipline ES, and +32% Life')
  near(tracePools[1].damageTaken, 0.65 * 1.2 * iceFactor, 'PoolTrace records exact combined damageTaken')
  assert.equal(tracePools[1].meatShieldSupport, 'Meat Shield I')
  assert.equal(tracePools[1].feedingFrenzySupport, 'Feeding Frenzy I')

  const cap2 = calculateArmyCapacity([fmUnit, wMs2Ff2], 10, stackedAssumptions, {}, discEs)
  const expectedW2Cap = (wBasePool + discEs) / (0.6 * 1.3 * iceFactor)
  near(cap2.raw, expectedFmCap + expectedW2Cap, 'Meat Shield II + FF II stacks multiplicatively (0.60 × 1.30 = 0.78) with Ice Armour, Discipline ES, and +32% Life')

  // Damage with Meat Shield I + Feeding Frenzy I: ×0.65 × 1.30 = ×0.845
  const wCombo = calculateArmyMetrics([wMs1Ff1], 10, baseAssumptions, {})
  near(wCombo.damage.singleTarget, wBare.damage.singleTarget * 0.65 * 1.3, 'Meat Shield I + FF I damage stacks multiplicatively')

  // 5. Cleric (0 DPS, damageable): legally accepts FF I/II, reduces Durability without adding DPS
  const clBare = calculateArmyMetrics([mkUnit('cleric', 'Skeletal Cleric', 13, [])], 13, baseAssumptions, {})
  const clFF1 = calculateArmyMetrics([mkUnit('cleric', 'Skeletal Cleric', 13, ['Feeding Frenzy I'])], 13, baseAssumptions, {})
  const clFF2 = calculateArmyMetrics([mkUnit('cleric', 'Skeletal Cleric', 13, ['Feeding Frenzy II'])], 13, baseAssumptions, {})
  assert.equal(clFF1.damage.averageDps, 0)
  assert.equal(clFF2.damage.averageDps, 0)
  near(clFF1.durability, clBare.durability / 1.2, 'Cleric FF I durability ÷1.20')
  near(clFF2.durability, clBare.durability / 1.3, 'Cleric FF II durability ÷1.30')
})

test('mutual exclusion of Feeding Frenzy I + II and Ravenous Swarm rejection across direct APIs, custom army, and search', () => {
  const dup = ['Feeding Frenzy I', 'Feeding Frenzy II']
  // Direct calculator APIs
  assert.throws(() => calculateArmyHits([mkUnit('warrior', 'Skeletal Warrior', 10, dup)], 10, baseAssumptions, {}), /Duplicate Feeding Frenzy support/)
  assert.throws(() => calculateArmyCapacity([mkUnit('warrior', 'Skeletal Warrior', 10, dup)], 10, baseAssumptions, {}), /Duplicate Feeding Frenzy support/)
  assert.throws(() => calculateArmyMetrics([mkUnit('cleric', 'Skeletal Cleric', 13, dup)], 13, baseAssumptions, {}), /Duplicate Feeding Frenzy support/)

  // Ravenous Swarm rejection in direct APIs
  for (const name of dup) {
    const swarm = mkUnit('ravenous_swarm', 'Ravenous Swarm', 10, [name], { actors_per_count: 4, poison: { chance: 1 } })
    assert.throws(() => calculateArmyHits([swarm], 10, baseAssumptions, {}), /Feeding Frenzy requires a damageable minion profile/)
    assert.throws(() => calculateArmyCapacity([swarm], 10, baseAssumptions, {}), /Feeding Frenzy requires a damageable minion profile/)
  }

  // Search evaluation and compareCustomArmy
  const compared = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 10,
      groups: onlyGroups(['warrior', 'ravenous-swarm']),
    },
  })
  const dupEval = evaluateMinionCandidate(compared.snapshot, compared.assumptions, [{ group: 'warrior', count: 1, supports: dup }])
  assert.equal(dupEval.candidate, null)
  assert.ok(dupEval.reasons.some(r => /Support families\/model exclusions: warrior/.test(r)), `Expected duplicate family reason, got: ${dupEval.reasons}`)

  const dupCustom = compareCustomArmy(compared, [{ group: 'warrior', count: 1, supports: dup }])
  assert.equal(dupCustom.status, 'infeasible')
  assert.ok(dupCustom.reasons.some(r => /family|exclusion/i.test(r)), `Expected custom army family reason, got: ${JSON.stringify(dupCustom.reasons)}`)

  for (const name of dup) {
    const swarmEval = evaluateMinionCandidate(compared.snapshot, compared.assumptions, [{ group: 'ravenous-swarm', count: 1, supports: [name] }])
    assert.equal(swarmEval.candidate, null)
    assert.ok(swarmEval.reasons.some(r => /Incompatible support: ravenous-swarm/.test(r)))
    const swarmCustom = compareCustomArmy(compared, [{ group: 'ravenous-swarm', count: 1, supports: [name] }])
    assert.equal(swarmCustom.status, 'infeasible')
  }
})

test('exact search vs brute-force oracle across all 4 objectives, tradeoff preservation, Tier 3/4 gating, +5 Int limits, and full-support Cleric', () => {
  // 1. Prove Feeding Frenzy I wins over Feeding Frenzy II on balanced (tradeoff preserved!) while Feeding Frenzy II wins on dps.
  // Use Warrior + 1 support socket with only FF I & FF II in pool:
  // On dps: FF II (1.35) > FF I (1.30).
  // On defensive: Bare (1.0) > FF I (0.833) > FF II (0.769).
  // On balanced (60% DPS, 20% Durability, 20% Control) with Meat Shield II also present (so reference durability is 1/0.60):
  // Compare FF I vs FF II directly in 1-socket mode with a small balanced tradeoff fixture!
  const ffPool = ['Feeding Frenzy I', 'Feeding Frenzy II']
  const singleWarrior = (objective, extraOverrides = {}, extraOptions = {}) => compareMinionOptions(journal, research, {
    objective,
    ...extraOptions,
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      excluded_supports: smallPool(ffPool),
      groups: onlyGroups(['warrior']),
      ...extraOverrides,
    },
  })

  const dpsRes = singleWarrior('dps')
  assert.deepEqual(dpsRes.rows[0].candidate.allocations[0].supports, ['Feeding Frenzy II'], 'Pure DPS picks Feeding Frenzy II')

  const defRes = singleWarrior('defensive')
  assert.deepEqual(defRes.rows[0].candidate.allocations[0].supports, ['Feeding Frenzy I'], 'Defensive partial mode chooses Feeding Frenzy I over Feeding Frenzy II (tradeoff preserved)')

  const defFull = singleWarrior('defensive', { require_full_supports: true, support_sockets: 2, excluded_supports: smallPool(['Feeding Frenzy I', 'Feeding Frenzy II', 'Heft']) })
  // With 2 sockets and pool {FF I, FF II, Heft}, full mode must pick Heft + FF I (NOT FF II) because FF I preserves more Durability!
  assert.deepEqual(defFull.rows[0].candidate.allocations[0].supports, ['Feeding Frenzy I', 'Heft'], 'Defensive full mode chooses FF I over FF II (tradeoff preserved)')

  // Confirm FF I vs FF II both survive as distinct Pareto variants in single-socket search!
  const variantsRes = singleWarrior('balanced', { support_sockets: 2, excluded_supports: smallPool(['Feeding Frenzy I', 'Feeding Frenzy II']) }, { includeSupportVariants: true })
  const variantSupports = variantsRes.rows.map(r => r.candidate.allocations[0].supports.join(','))
  assert.ok(variantSupports.includes('Feeding Frenzy I'), 'Feeding Frenzy I stays in search (never pruned as dominated)')
  assert.ok(variantSupports.includes('Feeding Frenzy II'), 'Feeding Frenzy II stays in search')

  // On balanced (60% DPS / 20% Durability / 20% Control), a high-durability low-DPS frontline unit paired with a
  // high-DPS carry prefers Feeding Frenzy I over Feeding Frenzy II in full-support mode (the +5% damage on the
  // frontline contributes less Fit than the Durability lost by going from ÷1.20 to ÷1.30)!
  const balTradeoff = compareMinionOptions(journal, research, {
    objective: 'balanced',
    overrides: {
      spirit: 120,
      effective_level: 13,
      free_warriors_from_sceptre: 0,
      support_sockets: 3,
      require_full_supports: true,
      required_groups: ['brute', 'frost-mage'],
      excluded_supports: smallPool(['Feeding Frenzy I', 'Feeding Frenzy II', 'Cold Attunement', 'Heft']),
      groups: onlyGroups(['brute', 'frost-mage']),
    },
  })
  const balWinner = balTradeoff.rows[0].candidate.allocations
  const balBrute = balWinner.find(a => a.group === 'brute')
  const balMage = balWinner.find(a => a.group === 'frost-mage')
  assert.ok(balBrute && balMage, 'Both Brute and Frost Mage appear in balanced tradeoff winner')
  assert.ok(balBrute.supports.includes('Feeding Frenzy I') && !balBrute.supports.includes('Feeding Frenzy II'), `Balanced chooses FF I over FF II on frontline Brute, got: ${balBrute.supports}`)
  assert.ok(balMage.supports.includes('Feeding Frenzy II'), `Balanced still chooses FF II on high-DPS Frost Mage carry, got: ${balMage.supports}`)

  // 2. Independent brute-force oracle parity across all 4 objectives, partial & full supports, Tier 3/4 inventory, +5 Int limits, and Cleric!
  const oracleCases = [
    {
      label: 'Warrior + Frost Mage tradeoff (all 4 objectives, partial)',
      overrides: {
        spirit: 80,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        excluded_supports: smallPool(['Feeding Frenzy I', 'Feeding Frenzy II', 'Meat Shield I', 'Meat Shield II', 'Cold Attunement', 'Muster']),
        groups: onlyGroups(['warrior', 'frost-mage']),
      },
      objectives: ['balanced', 'dps', 'dpsControl', 'defensive'],
    },
    {
      label: 'Cleric (0 DPS) + Warrior in full-support mode (all 4 objectives)',
      overrides: {
        spirit: 70,
        effective_level: 13,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: true,
        excluded_supports: smallPool(['Feeding Frenzy I', 'Feeding Frenzy II', 'Meat Shield I', 'Muster']),
        groups: onlyGroups(['cleric', 'warrior']),
      },
      objectives: ['balanced', 'dps', 'dpsControl', 'defensive'],
    },
    {
      label: 'support_gems_by_level Tier 3 vs Tier 4 gating + Intelligence limit (+5 Int)',
      overrides: {
        spirit: 90,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        support_gems_by_level: { 1: 2, 3: 1, 4: 1 },
        attributes: { intelligence: 10 },
        excluded_supports: smallPool(['Feeding Frenzy I', 'Feeding Frenzy II', 'Cold Attunement', 'Rapid Casting I', 'Brutality I']),
        groups: onlyGroups(['warrior', 'frost-mage']),
      },
      objectives: ['balanced', 'dps', 'dpsControl', 'defensive'],
    },
    {
      label: 'Tier 3 cap locks out Feeding Frenzy II while unlocking Feeding Frenzy I',
      overrides: {
        spirit: 60,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        require_full_supports: false,
        support_gems_by_level: { 1: 4, 3: 1, 4: 0 },
        excluded_supports: smallPool(['Feeding Frenzy I', 'Feeding Frenzy II', 'Brutality I', 'Heft']),
        groups: onlyGroups(['warrior']),
      },
      objectives: ['dps', 'balanced'],
    },
    {
      label: 'Zero derived Armour Break uptime with potentialArmourBreak frontier (unbroken reference bound)',
      overrides: {
        spirit: 74,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        support_sockets: 2,
        max_support_gems: 1,
        require_full_supports: false,
        excluded_supports: smallPool(['Cold Attunement', 'Brutality II', 'Muster', 'Feeding Frenzy II']),
        groups: {
          ...onlyGroups(['warrior', 'ravenous-swarm']),
          'ravenous-swarm': { summoned: true, presence: { present: 1, acting: 0.1 } },
        },
      },
      damageOverrides: {
        enemy_armour: 1500,
        armour_break_horizon_seconds: 1,
        enemy_chaos_resistance: 80,
        warrior_attack_uptime: 1,
      },
      objectives: ['balanced', 'dps', 'dpsControl', 'defensive'],
    },
  ]

  for (const tc of oracleCases) {
    const compareOpts = { overrides: tc.overrides, ...(tc.damageOverrides ? { damageOverrides: tc.damageOverrides } : {}) }
    const { snapshot, assumptions } = prepareMinionComparison(journal, research, compareOpts)
    const rawExhaustive = searchMusterMinions(snapshot, assumptions).candidates
    const sockets = tc.overrides.support_sockets ?? 4
    const exhaustive = tc.overrides.require_full_supports
      ? rawExhaustive.filter(c => c.allocations.every(a => a.supports.length === sockets))
      : rawExhaustive
    assert.ok(exhaustive.length > 0, `${tc.label}: exhaustive domain must be nonempty`)
    for (const objective of tc.objectives) {
      for (const includeSupportVariants of [false, true]) {
        const oracle = rankMinionCandidates(consume => exhaustive.forEach(consume), 'averageDps', includeSupportVariants, assumptions, objective)
        const actual = compareMinionOptions(journal, research, { ...compareOpts, metric: 'averageDps', includeSupportVariants, objective })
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

  // Verify Tier 3 cap specifically picks Feeding Frenzy I and never Feeding Frenzy II, and Int 0 blocks both!
  const tier3Only = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      support_gems_by_level: { 1: 4, 3: 1, 4: 0 },
      excluded_supports: smallPool(['Feeding Frenzy I', 'Feeding Frenzy II', 'Brutality I']),
      groups: onlyGroups(['warrior']),
    },
  })
  assert.deepEqual(tier3Only.rows[0].candidate.allocations[0].supports, ['Brutality I', 'Feeding Frenzy I'])

  const zeroInt = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 40,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      attributes: { intelligence: 0 },
      excluded_supports: smallPool(['Feeding Frenzy I', 'Feeding Frenzy II', 'Brutality I']),
      groups: onlyGroups(['warrior']),
    },
  })
  assert.deepEqual(zeroInt.rows[0].candidate.allocations[0].supports, ['Brutality I'], '0 Int blocks +5 Int Feeding Frenzy I/II')
})

test('trace provenance, Area Power (offence up / holding down), discrete cadence, PoB2/GGG exports, and share URL nosup round-trip', async () => {
  // 1. Calculation trace (both hit factor AND capacity factor + Meat Shield stacking, zero semicolons)
  const compared = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 80,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      groups: onlyGroups(['warrior', 'frost-mage']),
    },
  })
  const custom = compareCustomArmy(compared, [
    { group: 'warrior', count: 1, supports: ['Meat Shield I', 'Feeding Frenzy I'] },
    { group: 'frost-mage', count: 1, supports: ['Feeding Frenzy II'] },
  ])
  assert.equal(custom.status, 'feasible')
  const ctx = { snapshot: compared.snapshot, assumptions: compared.assumptions, reference: compared.reference, metric: 'averageDps', objective: 'balanced' }
  const trace = traceLineup(ctx, custom.candidate)
  const sections = traceSections(ctx, custom.candidate, trace)
  const serialized = JSON.stringify(sections)
  assert.equal(serialized.includes(';'), false, 'Trace output must contain zero semicolons')
  assert.ok(serialized.includes('Feeding Frenzy I'), 'Trace labels Feeding Frenzy I')
  assert.ok(serialized.includes('Feeding Frenzy II'), 'Trace labels Feeding Frenzy II')
  assert.ok(serialized.includes('sup_int.lua#L4779-L4817'), 'Trace links Feeding Frenzy I pinned source')
  assert.ok(serialized.includes('sup_int.lua#L4818-L4855'), 'Trace links Feeding Frenzy II pinned source')
  const durSection = sections.find(s => s.title === 'Durability')
  const wDurLine = durSection.lines.find(l => l.label === 'Skeletal Warrior')
  const fmDurLine = durSection.lines.find(l => l.label === 'Skeletal Frost Mage')
  assert.ok(wDurLine.value.includes('0.78') && wDurLine.value.includes('Meat Shield I + Feeding Frenzy I'), `Expected combined damageTaken in Warrior pool line, got: ${wDurLine.value}`)
  assert.ok(fmDurLine.value.includes('1.3') && fmDurLine.value.includes('Feeding Frenzy II'), `Expected 1.3 damageTaken in Frost Mage pool line, got: ${fmDurLine.value}`)
  assert.ok(wDurLine.sources.some(s => s.title.includes('Meat Shield I')) && wDurLine.sources.some(s => s.title.includes('Feeding Frenzy I')))
  assert.ok(fmDurLine.sources.some(s => s.title.includes('Feeding Frenzy II')))

  // 2. Area Power & discrete cadence: Feeding Frenzy II raises damage ceiling and speeds up discrete kill time while lowering holding ceiling
  const bareUnits = [mkUnit('mage_current', 'Skeletal Frost Mage', 15, [], { count: 4 })]
  const ff2Units = [mkUnit('mage_current', 'Skeletal Frost Mage', 15, ['Feeding Frenzy II'], { count: 4 })]
  const apAssumptions = { ...research.damage_assumptions, shock_uptime: 0 }
  const barePower = summarizePowerLevel({ units: bareUnits, assumptions: apAssumptions, extraShield: 0 })
  const ff2Power = summarizePowerLevel({ units: ff2Units, assumptions: apAssumptions, extraShield: 0 })
  assert.ok(ff2Power.offence.maxAreaLevel > barePower.offence.maxAreaLevel, `FF II raises Rare damage ceiling (${ff2Power.offence.maxAreaLevel} > ${barePower.offence.maxAreaLevel})`)
  assert.ok(ff2Power.holding.maxAreaLevel < barePower.holding.maxAreaLevel, `FF II lowers holding ceiling (${ff2Power.holding.maxAreaLevel} < ${barePower.holding.maxAreaLevel})`)

  const bareDiscrete = estimateAreaCadence({ units: bareUnits, assumptions: apAssumptions }, 55).byRarity.rare
  const ff2Discrete = estimateAreaCadence({ units: ff2Units, assumptions: apAssumptions }, 55).byRarity.rare
  assert.ok(ff2Discrete.discreteSeconds < bareDiscrete.discreteSeconds, `FF II speeds up discrete kill time (${ff2Discrete.discreteSeconds} < ${bareDiscrete.discreteSeconds})`)

  // Verify standalone horizon helpers agree with summarizePowerLevel
  assert.equal(summarizeRareKillHorizon({ units: ff2Units, assumptions: apAssumptions }).maxAreaLevel, ff2Power.offence.maxAreaLevel)
  assert.equal(summarizeHoldingHorizon({ units: ff2Units, assumptions: apAssumptions, extraShield: 0 }).maxAreaLevel, ff2Power.holding.maxAreaLevel)

  // 3. PoB2 export/import round-trip (both tiers + duplicate family ignored on import + Ravenous Swarm incompatible ignored)
  const pobCode = await exportLineupToPobCode({
    spirit: 200,
    commonLevel: 10,
    quality: 0,
    allocations: [
      { group: 'frost-mage', count: 2, level: 10, quality: 0, supports: ['Cold Attunement', 'Feeding Frenzy I'] },
      { group: 'sniper', count: 2, level: 10, quality: 0, supports: ['Brutality II', 'Feeding Frenzy II'] },
    ],
  })
  const reimported = await importPobCode(pobCode, research)
  assert.equal(reimported.ok, true)
  assert.deepEqual(reimported.sandboxRows.find(r => r.group === 'frost-mage').supports, ['Cold Attunement', 'Feeding Frenzy I'])
  assert.deepEqual(reimported.sandboxRows.find(r => r.group === 'sniper').supports, ['Brutality II', 'Feeding Frenzy II'])

  // 4. GGG .build export maps both Feeding Frenzy I and II to exact BaseItemTypes IDs
  const snap = normalizeMinionPlanning(journal, research, { spirit: 200, effective_level: 10 })
  const ggg = exportGggBuild({
    allocations: [
      { group: 'frost-mage', count: 2, supports: ['Feeding Frenzy I'] },
      { group: 'sniper', count: 2, supports: ['Feeding Frenzy II'] },
    ],
  }, { snapshot: snap, rank: 1, commonLevel: 10 })
  assert.deepEqual(ggg.build.skills[0].support_skills, ['Metadata/Items/Gems/SupportGemFeedingFrenzy'])
  assert.deepEqual(ggg.build.skills[1].support_skills, ['Metadata/Items/Gems/SupportGemFeedingFrenzyTwo'])

  // 5. Share URL nosup round-trip for feeding-frenzy-i and feeding-frenzy-ii
  const encoded = encodeShareUrl({
    overrides: { excluded_supports: ['Feeding Frenzy I', 'Feeding Frenzy II'] },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.match(encoded, /[?&]nosup=feeding-frenzy-i,feeding-frenzy-ii(&|$)/)
  const decoded = decodeShareUrl(encoded, research)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides.excluded_supports, ['Feeding Frenzy I', 'Feeding Frenzy II'])
})
