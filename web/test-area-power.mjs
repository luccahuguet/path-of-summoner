import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { stringify } from 'yaml'
import {
  assertMonsterLevel,
  monsterArmourAtLevel,
  monsterArmourTable,
  monsterBaselineDpsAtLevel,
  monsterDamageTable,
  monsterLifeAtLevel,
  monsterLifeTable,
  monsterRarityDamageMultipliers,
  monsterRarityLifeMultipliers,
  monsterTableLevelRange,
} from './src/monster-tables.ts'
import {
  defaultRareKillThresholdSeconds,
  estimateAreaPower,
  evaluateAreaLevel,
  formatAreaSeconds,
  formatRareKillBadge,
  formatRareKillSummaryLine,
  selectCompactAreaLevels,
  summarizeRareKillHorizon,
  validateRareKillThreshold,
} from './src/area-power.ts'
import { calculateArmyArmourBreak, calculateArmyMetrics, campaignTarget, disciplineExtraShield } from './src/minion-budget.ts'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'

const baseAssumptions = {
  spectre_effective_level: 7,
  warrior_effective_level: 7,
  arsonist_effective_level: 7,
  warrior_attack_uptime: 0.5,
  ranged_firing_uptime: 1,
  lightning_firing_uptime: 1,
  shock_uptime: 0,
  ice_armour_uptime: 0,
  pack_targets: 4,
  enemy_cold_resistance: 30,
  enemy_fire_resistance: 30,
  enemy_lightning_resistance: 30,
  enemy_chaos_resistance: 0,
  enemy_level: 24,
  enemy_armour: campaignTarget(24).enemy_armour,
}

test('monster tables match PoE2 1.0.0.1 DefaultMonsterStats / PoB2 dcfa74d1 Misc.lua across L1–85', () => {
  assert.deepEqual(monsterTableLevelRange, [1, 85])
  assert.equal(monsterLifeTable.length, 86)
  assert.equal(monsterDamageTable.length, 86)
  assert.equal(monsterArmourTable.length, 86)

  // Key verified anchor levels from DefaultMonsterStats.datc64 / Misc.lua L8 & L10.
  const expectedLife = { 1: 15, 12: 89, 15: 134, 25: 400, 45: 1841, 65: 6555, 70: 11148, 75: 18609, 80: 31065, 85: 36012 }
  const expectedDamage = { 1: 9.16, 12: 23.41, 15: 28.23, 25: 47.8, 45: 108.46, 65: 212.36, 70: 247.86, 80: 333.78, 85: 385.42 }
  for (const [level, life] of Object.entries(expectedLife)) {
    assert.equal(monsterLifeAtLevel(Number(level), 'normal'), life, `MonsterLife L${level}`)
  }
  for (const [level, dps] of Object.entries(expectedDamage)) {
    assert.equal(monsterBaselineDpsAtLevel(Number(level)), dps, `MonsterDamage L${level}`)
  }

  // Strictly monotonic across L1–85 (invariant required by binary-search horizon scan) and Armour matches campaignTarget.
  for (let level = 1; level <= 85; level++) {
    assert.equal(monsterArmourAtLevel(level), campaignTarget(level).enemy_armour, `Armour parity at L${level}`)
    if (level > 1) {
      assert.ok(monsterLifeTable[level] > monsterLifeTable[level - 1], `MonsterLife increases at L${level}`)
      assert.ok(monsterDamageTable[level] > monsterDamageTable[level - 1], `MonsterDamage increases at L${level}`)
      assert.ok(monsterArmourTable[level] > monsterArmourTable[level - 1], `MonsterArmour increases at L${level}`)
    }
  }

  // Exact 1.0.0.1 Mods.datc64 rarity multipliers.
  assert.deepEqual(monsterRarityLifeMultipliers, { normal: 1, magic: 2.48, rare: 8, unique: 29 })
  assert.deepEqual(monsterRarityDamageMultipliers, { normal: 1, magic: 1, rare: 1, unique: 0.65 })
  assert.equal(monsterLifeAtLevel(25, 'normal'), 400)
  assert.equal(monsterLifeAtLevel(25, 'magic'), 400 * 2.48)
  assert.equal(monsterLifeAtLevel(25, 'rare'), 400 * 8)
  assert.equal(monsterLifeAtLevel(25, 'unique'), 400 * 29)

  assert.throws(() => assertMonsterLevel(0))
  assert.throws(() => assertMonsterLevel(86))
  assert.throws(() => assertMonsterLevel(12.5))
})

test('area-level Armour scaling reduces Physical DPS at higher levels while pure Elemental spell DPS stays constant', () => {
  const physicalUnits = [{
    name: 'Skeletal Sniper',
    count: 3,
    base_spirit: [33, 33],
    role: 'Ranged',
    damage_profile: 'sniper',
    effective_level: 7,
    quality: 0,
    supports: ['Heft'],
  }]
  const spellUnits = [{
    name: 'Skeletal Frost Mage',
    count: 2,
    base_spirit: [43, 43],
    role: 'Spell',
    damage_profile: 'mage_current',
    effective_level: 7,
    quality: 0,
    supports: ['Controlled Destruction'],
  }]

  const physLow = evaluateAreaLevel({ units: physicalUnits, assumptions: baseAssumptions }, 12)
  const physHigh = evaluateAreaLevel({ units: physicalUnits, assumptions: baseAssumptions }, 80)
  assert.ok(physHigh.enemyArmour > physLow.enemyArmour)
  assert.ok(physHigh.singleTargetDps < physLow.singleTargetDps, 'Higher area-level Armour reduces Physical single-target DPS')

  const spellLow = evaluateAreaLevel({ units: spellUnits, assumptions: baseAssumptions }, 12)
  const spellHigh = evaluateAreaLevel({ units: spellUnits, assumptions: baseAssumptions }, 80)
  assert.equal(spellHigh.singleTargetDps, spellLow.singleTargetDps, 'Pure Cold spell DPS is unaffected by enemy Armour')

  // Verify exact kill-time and hold-time arithmetic against calculateArmyMetrics.
  for (const row of [physLow, physHigh, spellLow, spellHigh]) {
    const units = row === physLow || row === physHigh ? physicalUnits : spellUnits
    const metrics = calculateArmyMetrics(units, 1, { ...baseAssumptions, enemy_level: row.level, enemy_armour: row.enemyArmour }, {}, 0)
    assert.equal(row.singleTargetDps, metrics.damage.singleTarget)
    assert.equal(row.availableCapacity, metrics.durability)
    assert.equal(row.killSeconds.normal, monsterLifeAtLevel(row.level, 'normal') / metrics.damage.singleTarget)
    assert.equal(row.killSeconds.magic, monsterLifeAtLevel(row.level, 'magic') / metrics.damage.singleTarget)
    assert.equal(row.killSeconds.rare, monsterLifeAtLevel(row.level, 'rare') / metrics.damage.singleTarget)
    assert.equal(row.killSeconds.unique, monsterLifeAtLevel(row.level, 'unique') / metrics.damage.singleTarget)
    assert.equal(row.baselineHoldSeconds, metrics.durability / monsterBaselineDpsAtLevel(row.level))
  }
})

test('resistances, sceptre mods, Shock, Discipline ES, Ice Armour, Meat Shield I, and untargetable Ravenous Swarm flow cleanly', () => {
  const stormAndMage = [
    { name: 'Skeletal Frost Mage', count: 2, base_spirit: [43, 43], role: 'Spell', damage_profile: 'mage_current', effective_level: 10, quality: 0, supports: [] },
    { name: 'Skeletal Storm Mage', count: 1, base_spirit: [43, 43], role: 'Spell', damage_profile: 'storm_mage', effective_level: 10, quality: 0, supports: [] },
  ]
  const baseRow = evaluateAreaLevel({ units: stormAndMage, assumptions: baseAssumptions }, 25)
  const lowerResRow = evaluateAreaLevel({ units: stormAndMage, assumptions: { ...baseAssumptions, enemy_cold_resistance: 0, enemy_lightning_resistance: 0 } }, 25)
  assert.ok(lowerResRow.singleTargetDps > baseRow.singleTargetDps)
  assert.ok(lowerResRow.killSeconds.rare < baseRow.killSeconds.rare, 'Lower enemy resistances shorten kill time')

  const shockedRow = evaluateAreaLevel({ units: stormAndMage, assumptions: { ...baseAssumptions, shock_uptime: 0.5 } }, 25)
  assert.ok(shockedRow.singleTargetDps > baseRow.singleTargetDps)
  assert.ok(shockedRow.killSeconds.rare < baseRow.killSeconds.rare, 'Assumed Shock shortens kill time')

  const sceptreRow = evaluateAreaLevel({
    units: stormAndMage,
    assumptions: { ...baseAssumptions, sceptre_mods: { ally_damage_percent: 40, ally_cast_speed_percent: 15, minion_life_percent: 30 } },
  }, 25)
  assert.ok(sceptreRow.killSeconds.rare < baseRow.killSeconds.rare, 'Sceptre ally damage/cast speed shorten kill time')
  assert.ok(sceptreRow.baselineHoldSeconds > baseRow.baselineHoldSeconds, 'Sceptre minion max Life extends baseline hold time')

  const disciplineEs = disciplineExtraShield(7)
  const disciplineRow = evaluateAreaLevel({ units: stormAndMage, assumptions: baseAssumptions, extraShield: disciplineEs }, 25)
  assert.ok(disciplineRow.baselineHoldSeconds > baseRow.baselineHoldSeconds, 'Discipline ES extends baseline hold time')

  const iceArmourRow = evaluateAreaLevel({ units: stormAndMage, assumptions: { ...baseAssumptions, ice_armour_uptime: 0.667 } }, 25)
  assert.equal(iceArmourRow.singleTargetDps, baseRow.singleTargetDps, 'Ice Armour does not alter DPS')
  assert.ok(iceArmourRow.baselineHoldSeconds > baseRow.baselineHoldSeconds, 'Opt-in Ice Armour extends baseline hold time')

  const meatShieldUnits = stormAndMage.map(u => ({ ...u, supports: ['Meat Shield I'] }))
  const meatShieldRow = evaluateAreaLevel({ units: meatShieldUnits, assumptions: baseAssumptions }, 25)
  assert.ok(meatShieldRow.baselineHoldSeconds > baseRow.baselineHoldSeconds, 'Meat Shield I extends baseline hold time')
  assert.ok(meatShieldRow.killSeconds.rare > baseRow.killSeconds.rare, 'Meat Shield I less-damage penalty lengthens kill time')

  // Untargetable Ravenous Swarm stays at 0 hold time even with Meat Shield I, Discipline ES, sceptre minion Life, and Ice Armour.
  const swarmOnly = [{
    name: 'Ravenous Swarm',
    count: 1,
    actors_per_count: 4,
    base_spirit: [30, 30],
    role: 'Melee',
    damage_profile: 'ravenous_swarm',
    effective_level: 10,
    quality: 0,
    supports: ['Meat Shield I'],
    poison: { chance: 1 },
  }]
  const swarmRow = evaluateAreaLevel({
    units: swarmOnly,
    assumptions: { ...baseAssumptions, sceptre_mods: { minion_life_percent: 50 }, ice_armour_uptime: 1 },
    extraShield: disciplineExtraShield(10),
  }, 25)
  assert.ok(swarmRow.singleTargetDps > 0, 'Ravenous Swarm deals single-target DPS')
  assert.equal(swarmRow.availableCapacity, 0, 'Untargetable Ravenous Swarm has 0 targetable pool')
  assert.equal(swarmRow.baselineHoldSeconds, 0, 'Untargetable Ravenous Swarm stays at 0 baseline hold time')
})

test('zero-DPS Cleric-only army returns null kill times and maxAreaLevel null without Infinity or NaN', () => {
  const clericOnly = [{
    name: 'Skeletal Cleric',
    count: 2,
    base_spirit: [20, 20],
    role: 'Support',
    damage_profile: 'cleric',
    effective_level: 13,
    quality: 0,
    supports: ['Meat Shield I'],
  }]
  const estimate = estimateAreaPower({ units: clericOnly, assumptions: baseAssumptions, baseLevel: 24 })
  assert.equal(estimate.rareKillSummary.hasDamage, false)
  assert.equal(estimate.rareKillSummary.maxAreaLevel, null)
  assert.equal(estimate.rareKillSummary.rareKillSecondsAtMax, null)
  assert.equal(estimate.rareKillSummary.baselineHoldSecondsAtMax, null)
  assert.equal(estimate.rareKillSummary.reachesCap, false)
  assert.equal(formatRareKillBadge(estimate.rareKillSummary), 'No modeled damage')
  assert.equal(formatRareKillSummaryLine(estimate.rareKillSummary), 'No modeled single-target damage')
  assert.equal(formatAreaSeconds(null), 'No damage')
  assert.equal(formatAreaSeconds(null, true), '—')
  for (const row of estimate.rows) {
    assert.equal(row.singleTargetDps, 0)
    assert.deepEqual(row.killSeconds, { normal: null, magic: null, rare: null, unique: null })
    assert.ok(Number.isFinite(row.baselineHoldSeconds) && row.baselineHoldSeconds > 0)
  }
})

test('Rare kill-time threshold shifts maxAreaLevel monotonically, matches linear 1–85 scan, and handles cap and never-met cleanly', () => {
  const units = [{
    name: 'Skeletal Frost Mage',
    count: 2,
    base_spirit: [43, 43],
    role: 'Spell',
    damage_profile: 'mage_current',
    effective_level: 7,
    quality: 0,
    supports: ['Controlled Destruction'],
  }]
  // Compare binary search against brute-force linear 1..85 scan across thresholds.
  const thresholds = [0.5, 2, 5, 10, 30, 120]
  let previousMax = 0
  for (const threshold of thresholds) {
    const summary = summarizeRareKillHorizon({ units, assumptions: baseAssumptions }, threshold)
    let linearMax = null
    for (let level = 1; level <= 85; level++) {
      const row = evaluateAreaLevel({ units, assumptions: baseAssumptions }, level)
      if (row.killSeconds.rare !== null && row.killSeconds.rare <= threshold) linearMax = level
    }
    assert.equal(summary.maxAreaLevel, linearMax, `Binary search matches linear scan at threshold ${threshold}s`)
    if (summary.maxAreaLevel !== null) {
      assert.ok(summary.maxAreaLevel >= previousMax, `maxAreaLevel is monotonic at ${threshold}s`)
      previousMax = summary.maxAreaLevel
    }
  }

  // Never-met case: tiny DPS that takes > 0.5s even on L1 Rare (Life 120).
  const weakUnit = [{
    name: 'Skeletal Warrior',
    count: 1,
    base_spirit: [22, 22],
    role: 'Melee',
    damage_profile: 'warrior',
    effective_level: 1,
    quality: 0,
    supports: [],
  }]
  const neverMet = summarizeRareKillHorizon({ units: weakUnit, assumptions: baseAssumptions }, 0.5)
  assert.equal(neverMet.hasDamage, true)
  assert.equal(neverMet.maxAreaLevel, null)
  assert.equal(neverMet.reachesCap, false)
  assert.equal(formatRareKillSummaryLine(neverMet), 'Rare takes over 0.5 s even at area level 1')

  // L85 cap case: high-level army with 120s threshold clears L85 Rare easily.
  const strongArmy = [{
    name: 'Skeletal Frost Mage',
    count: 10,
    base_spirit: [39, 39],
    role: 'Spell',
    damage_profile: 'mage_current',
    effective_level: 20,
    quality: 20,
    supports: ['Controlled Destruction', 'Rapid Casting I'],
  }]
  const capped = summarizeRareKillHorizon({ units: strongArmy, assumptions: { ...baseAssumptions, enemy_cold_resistance: 0 } }, 120)
  assert.equal(capped.hasDamage, true)
  assert.equal(capped.maxAreaLevel, 85)
  assert.equal(capped.reachesCap, true)
  assert.match(formatRareKillSummaryLine(capped), /Kills a Rare in under 120 s up to area level 85 \(table cap\)/)
  assert.match(formatRareKillBadge(capped), /Rare ≤ 120s up to L85\+ · offence and minion pool only/)

  // Validation rejects out-of-range or non-finite thresholds.
  assert.equal(validateRareKillThreshold(defaultRareKillThresholdSeconds), 5)
  for (const bad of [0, -5, 0.49, 120.5, NaN, Infinity]) {
    assert.throws(() => validateRareKillThreshold(bad))
  }
})

test('estimateAreaPower default window, compact level selection, and CLI --area-levels work cleanly', t => {
  const research = loadResolvedMinionCatalog()
  const journal = createDefaultPlanningJournal()
  const comparison = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'frost-mage' }])),
    },
  })
  const top = comparison.rows[0]
  assert.ok(top)
  const estimate = estimateAreaPower({
    units: top.candidate.units,
    assumptions: comparison.assumptions,
    extraShield: comparison.snapshot.resources.extraShield,
    baseLevel: comparison.target.level,
  })
  assert.equal(estimate.baseLevel, 24)
  assert.equal(estimate.minLevel, 19)
  assert.equal(estimate.maxLevel, 39)
  assert.equal(estimate.rows.length, 21)
  assert.deepEqual(estimate.resistances, { cold: 30, fire: 30, lightning: 30, chaos: 0 })

  // Card parity: base-level row matches ranked #1 card single-target DPS and Available capacity exactly.
  const baseRow = estimate.rows.find(row => row.level === estimate.baseLevel)
  assert.ok(baseRow)
  assert.ok(Math.abs(baseRow.singleTargetDps - top.candidate.metrics.damage.singleTarget) <= 1e-9, 'Base-level single-target DPS matches ranked card Boss DPS')
  assert.ok(Math.abs(baseRow.availableCapacity - top.candidate.metrics.durability) <= 1e-9, 'Base-level availableCapacity matches ranked card Durability')

  // Binary search matches full L1-85 linear scan for a Physical army whose DPS decreases with level-table Armour.
  const physUnits = [{ name: 'Skeletal Sniper', count: 3, base_spirit: [41, 41], role: 'Test', damage_profile: 'sniper', effective_level: 10, supports: ['Brutality I'] }]
  for (const threshold of [1, 3, 5, 12, 30]) {
    const fast = summarizeRareKillHorizon({ units: physUnits, assumptions: comparison.assumptions, extraShield: 0 }, threshold)
    let linearMax = null
    for (let lvl = 1; lvl <= 85; lvl++) {
      const row = evaluateAreaLevel({ units: physUnits, assumptions: comparison.assumptions, extraShield: 0 }, lvl)
      if (row.killSeconds.rare !== null && row.killSeconds.rare <= threshold) linearMax = lvl
    }
    assert.equal(fast.maxAreaLevel, linearMax, `Physical Sniper binary search matches linear scan at threshold ${threshold}s`)
  }

  const compact = selectCompactAreaLevels(estimate.minLevel, estimate.maxLevel, [estimate.baseLevel, estimate.rareKillSummary.maxAreaLevel])
  assert.equal(compact[0], estimate.minLevel)
  assert.equal(compact.at(-1), estimate.maxLevel)
  assert.ok(compact.includes(estimate.baseLevel))
  assert.ok(compact.length <= 12)

  // CLI --area-levels prints the offence-and-minion-pool estimate without breaking default output.
  const dir = mkdtempSync(join(tmpdir(), 'pos-area-power-cli-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const planPath = join(dir, 'plan.yml')
  writeFileSync(planPath, stringify({
    spirit: 100,
    effective_level: 7,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'frost-mage' }])),
  }))
  const cli = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
  const out = execFileSync(process.execPath, [cli, '--planning', planPath, '--area-levels', '--rare-kill-seconds', '8'], { encoding: 'utf8' })
  assert.match(out, /#1 Area-level kill and hold estimate \(offence and minion pool only/)
  assert.match(out, /Kills a Rare in under 8 s up to area level \d+/)
  assert.match(out, /Generic Unique \(29x\)/)
  assert.match(out, /Baseline hold \(1x attacker\)/)
  assert.doesNotMatch(out, /can handle/i)
  assert.doesNotMatch(out, /uses custom Target armour/)
})

test('explicit target.armour override applies on active area level only, matches ranked card Boss DPS identically, and preserves monotonic L1–85 table scan', t => {
  const research = loadResolvedMinionCatalog()
  const journal = createDefaultPlanningJournal()
  const sniperOnlyGroups = Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' }]))
  const sniperComparison = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 10,
      target: { level: 38, armour: 5000 },
      groups: sniperOnlyGroups,
    },
  })
  assert.equal(sniperComparison.target.level, 38)
  assert.equal(sniperComparison.target.armourSource, 'supplied')
  const topSniper = sniperComparison.rows[0]
  assert.ok(topSniper)

  const activeEval = evaluateAreaLevel(
    {
      units: topSniper.candidate.units,
      assumptions: sniperComparison.assumptions,
      extraShield: sniperComparison.snapshot.resources.extraShield,
      overrideArmour: 5000,
    },
    38,
  )
  assert.equal(activeEval.level, 38)
  assert.equal(activeEval.enemyArmour, 5000)
  assert.equal(activeEval.armourSource, 'override')
  assert.equal(activeEval.singleTargetDps, topSniper.candidate.metrics.damage.singleTarget, 'Active L38 evaluateAreaLevel matches ranked card Boss DPS to exact floating-point equality')

  const tableL38 = evaluateAreaLevel(
    {
      units: topSniper.candidate.units,
      assumptions: sniperComparison.assumptions,
      extraShield: sniperComparison.snapshot.resources.extraShield,
    },
    38,
  )
  assert.equal(tableL38.enemyArmour, campaignTarget(38).enemy_armour)
  assert.equal(tableL38.armourSource, 'table')
  assert.ok(activeEval.singleTargetDps < tableL38.singleTargetDps, 'Custom 5,000 Armour lowers Physical Sniper DPS vs L38 table Armour')

  const areaEstimate = estimateAreaPower({
    units: topSniper.candidate.units,
    assumptions: sniperComparison.assumptions,
    extraShield: sniperComparison.snapshot.resources.extraShield,
    baseLevel: sniperComparison.target.level,
    overrideArmour: 5000,
  })
  const row38 = areaEstimate.rows.find(r => r.level === 38)
  const row39 = areaEstimate.rows.find(r => r.level === 39)
  const row40 = areaEstimate.rows.find(r => r.level === 40)
  assert.ok(row38 && row39 && row40)
  assert.equal(row38.enemyArmour, 5000)
  assert.equal(row38.armourSource, 'override')
  assert.equal(row38.singleTargetDps, topSniper.candidate.metrics.damage.singleTarget)
  assert.equal(row39.enemyArmour, campaignTarget(39).enemy_armour)
  assert.equal(row39.armourSource, 'table')
  assert.equal(row40.enemyArmour, campaignTarget(40).enemy_armour)
  assert.equal(row40.armourSource, 'table')

  // summarizeRareKillHorizon ignores overrideArmour and matches a full L1-85 table-Armour linear scan identically.
  const directHorizon = summarizeRareKillHorizon(
    {
      units: topSniper.candidate.units,
      assumptions: sniperComparison.assumptions,
      extraShield: sniperComparison.snapshot.resources.extraShield,
      overrideArmour: 5000,
    },
    defaultRareKillThresholdSeconds,
  )
  let linearTableMax = null
  for (let lvl = 1; lvl <= 85; lvl++) {
    const row = evaluateAreaLevel({ units: topSniper.candidate.units, assumptions: sniperComparison.assumptions }, lvl)
    if (row.killSeconds.rare !== null && row.killSeconds.rare <= defaultRareKillThresholdSeconds) linearTableMax = lvl
  }
  assert.equal(areaEstimate.rareKillSummary.maxAreaLevel, linearTableMax)
  assert.equal(directHorizon.maxAreaLevel, linearTableMax)

  // Armour-Breaking Swarm + Physical Sniper: derived Armour Break uptime uses 5,000 Armour on L38 and matches card Boss DPS identically.
  const swarmSniperComparison = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 130,
      effective_level: 10,
      target: { level: 38, armour: 5000 },
      required_groups: ['sniper', 'ravenous-swarm'],
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' || s.id === 'ravenous-swarm' }])),
    },
  })
  const topSwarmSniper = swarmSniperComparison.rows[0]
  assert.ok(topSwarmSniper)
  const swarmActiveEval = evaluateAreaLevel(
    {
      units: topSwarmSniper.candidate.units,
      assumptions: swarmSniperComparison.assumptions,
      extraShield: swarmSniperComparison.snapshot.resources.extraShield,
      overrideArmour: 5000,
    },
    38,
  )
  assert.equal(swarmActiveEval.enemyArmour, 5000)
  assert.equal(swarmActiveEval.armourSource, 'override')
  assert.equal(swarmActiveEval.singleTargetDps, topSwarmSniper.candidate.metrics.damage.singleTarget, 'Armour-Breaking Swarm + Sniper L38 matches ranked card Boss DPS identically')

  // Partial derived Armour Break uptime case (Armour 1,000 gives ~0.503 uptime) matches ranked card Boss DPS within floating-point precision.
  const swarmPartialComparison = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 130,
      effective_level: 10,
      target: { level: 38, armour: 1000 },
      required_groups: ['sniper', 'ravenous-swarm'],
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' || s.id === 'ravenous-swarm' }])),
    },
  })
  const topSwarmPartial = swarmPartialComparison.rows[0]
  assert.ok(topSwarmPartial)
  const partialBreak = calculateArmyArmourBreak(topSwarmPartial.candidate.units, 1, swarmPartialComparison.assumptions, {})
  assert.ok(partialBreak.uptime > 0 && partialBreak.uptime < 1, 'Armour 1,000 produces partial derived Armour Break uptime')
  const swarmPartialEval = evaluateAreaLevel(
    {
      units: topSwarmPartial.candidate.units,
      assumptions: swarmPartialComparison.assumptions,
      extraShield: swarmPartialComparison.snapshot.resources.extraShield,
      overrideArmour: 1000,
    },
    38,
  )
  assert.equal(swarmPartialEval.enemyArmour, 1000)
  assert.equal(swarmPartialEval.armourSource, 'override')
  assert.ok(Math.abs(swarmPartialEval.singleTargetDps - topSwarmPartial.candidate.metrics.damage.singleTarget) <= 1e-9, 'Partial derived Armour Break uptime at Armour 1,000 matches ranked card Boss DPS')

  // Zero armour override is honoured (not treated as falsy/omitted); invalid overrideArmour throws.
  const zeroEval = evaluateAreaLevel({ units: topSniper.candidate.units, assumptions: sniperComparison.assumptions, overrideArmour: 0 }, 38)
  assert.equal(zeroEval.enemyArmour, 0)
  assert.equal(zeroEval.armourSource, 'override')
  assert.ok(zeroEval.singleTargetDps > tableL38.singleTargetDps)
  for (const bad of [-1, NaN, Infinity]) {
    assert.throws(() => evaluateAreaLevel({ units: topSniper.candidate.units, assumptions: sniperComparison.assumptions, overrideArmour: bad }, 38))
    assert.throws(() => estimateAreaPower({ units: topSniper.candidate.units, assumptions: sniperComparison.assumptions, baseLevel: 38, overrideArmour: bad }))
  }

  // CLI --area-levels honours explicit target.armour on active level L38 and labels it cleanly.
  const dir = mkdtempSync(join(tmpdir(), 'pos-area-armour-cli-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const planPath = join(dir, 'plan.yml')
  writeFileSync(planPath, stringify({
    spirit: 100,
    effective_level: 10,
    target: { level: 38, armour: 5000 },
    groups: sniperOnlyGroups,
  }))
  const cli = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
  const out = execFileSync(process.execPath, [cli, '--planning', planPath, '--area-levels'], { encoding: 'utf8' })
  assert.match(out, /#1 Active area level L38 uses custom Target armour 5000 to match Boss DPS\. Other area levels and the L1-85 Rare summary use table Armour\./)
  assert.match(out, /#1 Discrete-hit cadence at L38 \(custom Target armour 5000\)/)
  assert.match(out, /5000 \(custom\)/)
})
