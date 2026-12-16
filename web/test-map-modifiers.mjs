import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  calculateArmyDamage,
  calculateArmyHits,
  calculateArmyMetrics,
  calculateFreezeControl,
  campaignTarget,
  countActiveMapModifiers,
  effectiveElementalHitResistance,
  effectiveMapCritMultiplier,
  effectiveMapElementalResistance,
  effectiveMapFreezeThreshold,
  formatMapModifiersSummary,
  mapIncomingDpsMultiplier,
  mapLifeMultiplier,
  normalizeMapModifiers,
} from './src/minion-budget.ts'
import {
  estimateAreaPower,
  evaluateAreaLevel,
  summarizeHoldingHorizon,
  summarizePowerLevel,
  summarizeRareKillHorizon,
} from './src/area-power.ts'
import { estimateAreaCadence, estimateDiscreteKillTime } from './src/cadence-kill-time.ts'
import { comparisonCacheKey, stabilityCacheKey } from './src/comparison-cache.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { searchMusterMinions } from './src/minion-muster.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'
import { evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'
import { monsterBaselineDpsAtLevel, monsterLifeAtLevel } from './src/monster-tables.ts'

const research = loadResolvedMinionCatalog()
const journal = createDefaultPlanningJournal()
const webDir = fileURLToPath(new URL('.', import.meta.url))

const baseAssumptions = {
  ...research.damage_assumptions,
  ...campaignTarget(75),
  enemy_cold_resistance: 30,
  enemy_fire_resistance: 30,
  enemy_lightning_resistance: 30,
  enemy_chaos_resistance: 0,
  warrior_attack_uptime: 0.75,
  ranged_firing_uptime: 1,
  lightning_firing_uptime: 1,
  shock_uptime: 0,
  pack_targets: 5,
  frost_mage_quality: 0,
  bind_spectre_quality: 0,
}

const frostMageUnit = (supports = [], count = 2, level = 15) => ({
  name: 'Skeletal Frost Mage',
  count,
  base_spirit: [40, 40],
  role: 'Cold spell',
  damage_profile: 'mage_current',
  effective_level: level,
  quality: 0,
  supports,
})

const warriorUnit = (supports = [], count = 3, level = 15) => ({
  name: 'Skeletal Warrior',
  count,
  base_spirit: [20, 20],
  role: 'Melee physical',
  damage_profile: 'warrior',
  effective_level: level,
  quality: 0,
  supports,
})

test('normalizeMapModifiers strips zeros/undefined, enforces pinned bounds, and rejects malformed inputs', () => {
  assert.equal(normalizeMapModifiers(undefined), undefined)
  assert.equal(normalizeMapModifiers({}), undefined)
  assert.equal(normalizeMapModifiers({
    monster_elemental_resistance_pct: 0,
    monster_more_life_pct: -0,
    monster_ailment_threshold_pct: undefined,
    monster_reduced_extra_crit_pct: 0,
    monster_damage_pct: 0,
    monster_speed_pct: 0,
    monster_extra_damage_pct: 0,
  }), undefined)

  const active = normalizeMapModifiers({
    monster_elemental_resistance_pct: 40,
    monster_more_life_pct: 30,
    monster_ailment_threshold_pct: 79,
    monster_reduced_extra_crit_pct: 30,
    monster_damage_pct: 24,
    monster_speed_pct: 15,
    monster_extra_damage_pct: 24,
  })
  assert.deepEqual(active, {
    monster_elemental_resistance_pct: 40,
    monster_more_life_pct: 30,
    monster_ailment_threshold_pct: 79,
    monster_reduced_extra_crit_pct: 30,
    monster_damage_pct: 24,
    monster_speed_pct: 15,
    monster_extra_damage_pct: 24,
  })
  assert.equal(countActiveMapModifiers(active), 7)
  assert.equal(countActiveMapModifiers(undefined), 0)

  const summary = formatMapModifiersSummary(active)
  assert.ok(summary.includes('+40% Ele Res'))
  assert.ok(summary.includes('+30% Life'))
  assert.ok(summary.includes('+79% Ailment Threshold'))
  assert.ok(summary.includes('30% less Extra Crit'))
  assert.ok(summary.includes('+24% Monster Dmg'))
  assert.ok(summary.includes('+15% Monster Speed'))
  assert.ok(summary.includes('+24% Extra Dmg'))
  assert.ok(!summary.includes(';'), 'Map modifier summary must never contain semicolons')

  // Reject malformed shapes, unknown fields, out-of-range, negative, NaN, Infinity.
  for (const bad of [
    null,
    [],
    'ele:40',
    42,
    { unknown_mod: 10 },
    { monster_elemental_resistance_pct: -1 },
    { monster_elemental_resistance_pct: 76 },
    { monster_more_life_pct: 201 },
    { monster_ailment_threshold_pct: 201 },
    { monster_reduced_extra_crit_pct: 101 },
    { monster_damage_pct: 201 },
    { monster_speed_pct: 101 },
    { monster_extra_damage_pct: 201 },
    { monster_damage_pct: NaN },
    { monster_life_pct: 10 },
    { monster_speed_pct: Infinity },
    { monster_more_life_pct: '30' },
  ]) {
    assert.throws(() => normalizeMapModifiers(bad), `Expected rejection for ${JSON.stringify(bad)}`)
  }
})

test('Monster Elemental Resistances caps at 75%, preserves explicit >75% targets, and applies before Elemental Penetration', () => {
  const map40 = { monster_elemental_resistance_pct: 40 }
  assert.equal(effectiveMapElementalResistance(30, map40), 70)
  assert.equal(effectiveMapElementalResistance(50, map40), 75, 'Capped at PoE2 monster base max resistance 75%')
  assert.equal(effectiveMapElementalResistance(0, map40), 40)
  assert.equal(effectiveMapElementalResistance(-20, map40), 20)
  assert.equal(effectiveMapElementalResistance(80, map40), 80, 'Never lowers explicit target resistance above 75%')
  assert.equal(effectiveMapElementalResistance(30, undefined), 30)

  // Verify exact Cold DPS ratio: 30% base -> 70% post-map (factor 0.3 vs 0.7).
  const baseDmg = calculateArmyDamage([frostMageUnit()], 15, baseAssumptions, {})
  const mapDmg = calculateArmyDamage([frostMageUnit()], 15, { ...baseAssumptions, map_mods: map40 }, {})
  assert.ok(Math.abs(mapDmg.singleTarget / baseDmg.singleTarget - 0.3 / 0.7) < 1e-12)

  // With 50% base res + 40% map res -> capped at 75% (factor 0.25 vs 0.50 = 0.5x).
  const base50 = calculateArmyDamage([frostMageUnit()], 15, { ...baseAssumptions, enemy_cold_resistance: 50 }, {})
  const map50 = calculateArmyDamage([frostMageUnit()], 15, { ...baseAssumptions, enemy_cold_resistance: 50, map_mods: map40 }, {})
  assert.ok(Math.abs(map50.singleTarget / base50.singleTarget - 0.25 / 0.5) < 1e-12)

  // With 80% explicit base res + 40% map res -> preserved at 80% (exact 1.0x).
  const base80 = calculateArmyDamage([frostMageUnit()], 15, { ...baseAssumptions, enemy_cold_resistance: 80 }, {})
  const map80 = calculateArmyDamage([frostMageUnit()], 15, { ...baseAssumptions, enemy_cold_resistance: 80, map_mods: map40 }, {})
  assert.equal(map80.singleTarget, base80.singleTarget)

  // Elemental Penetration applies AFTER map elemental resistance:
  // 0% base + 40% map = 40% post-map -> 40% - 30% pen = 10% effective (factor 0.9 vs 0.6 = 1.5x).
  assert.equal(effectiveElementalHitResistance(effectiveMapElementalResistance(0, map40), 30), 10)
  const zeroBaseBare = calculateArmyDamage([frostMageUnit([])], 15, { ...baseAssumptions, enemy_cold_resistance: 0, map_mods: map40 }, {})
  const zeroBasePen = calculateArmyDamage([frostMageUnit(['Elemental Penetration'])], 15, { ...baseAssumptions, enemy_cold_resistance: 0, map_mods: map40 }, {})
  assert.ok(Math.abs(zeroBasePen.singleTarget / zeroBaseBare.singleTarget - 0.9 / 0.6) < 1e-12)

  // 50% base + 40% map = 75% cap -> 75% - 30% pen = 45% effective (factor 0.55 vs 0.25 = 2.2x).
  const capPen = calculateArmyDamage([frostMageUnit(['Elemental Penetration'])], 15, { ...baseAssumptions, enemy_cold_resistance: 50, map_mods: map40 }, {})
  assert.ok(Math.abs(capPen.singleTarget / map50.singleTarget - 0.55 / 0.25) < 1e-12)
})

test('More Monster Life scales Area Power Life, kill time, discrete cadence, and explicit enemy_life without scaling Freeze Poise', () => {
  const mapLife30 = { monster_more_life_pct: 30 }
  assert.equal(mapLifeMultiplier(mapLife30), 1.3)
  assert.equal(mapLifeMultiplier(undefined), 1)

  const units = [frostMageUnit(['Cold Attunement', 'Elemental Penetration'])]
  const areaBase = evaluateAreaLevel({ units, assumptions: baseAssumptions }, 75)
  const areaLife = evaluateAreaLevel({ units, assumptions: { ...baseAssumptions, map_mods: mapLife30 } }, 75)

  assert.equal(areaLife.singleTargetDps, areaBase.singleTargetDps, 'More Monster Life does not change DPS')
  assert.equal(areaLife.baselineHoldSeconds, areaBase.baselineHoldSeconds, 'More Monster Life does not change holding time')
  for (const rarity of ['normal', 'magic', 'rare', 'unique']) {
    assert.ok(Math.abs(areaLife.monsterLife[rarity] - monsterLifeAtLevel(75, rarity) * 1.3) < 1e-9)
    assert.ok(Math.abs(areaLife.killSeconds[rarity] / areaBase.killSeconds[rarity] - 1.3) < 1e-12)
  }

  // Discrete cadence and estimateDiscreteKillTime both scale targetLife by 1.3x.
  const cadBase = estimateAreaCadence({ units, assumptions: baseAssumptions }, 75)
  const cadLife = estimateAreaCadence({ units, assumptions: { ...baseAssumptions, map_mods: mapLife30 } }, 75)
  assert.ok(Math.abs(cadLife.byRarity.rare.targetLife - cadBase.byRarity.rare.targetLife * 1.3) < 1e-9)
  assert.ok(cadLife.byRarity.rare.discreteSeconds > cadBase.byRarity.rare.discreteSeconds)
  const directBase = estimateDiscreteKillTime({ units, assumptions: baseAssumptions }, 10000, 75)
  const directLife = estimateDiscreteKillTime({ units, assumptions: { ...baseAssumptions, map_mods: mapLife30 } }, 10000, 75)
  assert.ok(Math.abs(directLife.targetLife - 13000) < 1e-9)
  assert.ok(directLife.discreteSeconds > directBase.discreteSeconds)

  // Rare kill horizon & Power level offence ceiling drop or stay <= base under +30% Life.
  const horizonBase = summarizeRareKillHorizon({ units, assumptions: baseAssumptions }, 5)
  const horizonLife = summarizeRareKillHorizon({ units, assumptions: { ...baseAssumptions, map_mods: mapLife30 } }, 5)
  assert.ok(horizonBase.maxAreaLevel !== null && horizonLife.maxAreaLevel !== null)
  assert.ok(horizonLife.maxAreaLevel < horizonBase.maxAreaLevel, 'Rare kill ceiling drops under +30% More Monster Life')

  // Freeze Poise threshold is NOT scaled by More Monster Life (CalcOffence.lua:5923),
  // while explicit enemy_life IS scaled by 1.3x for kill-before-Freeze window.
  const metrics = calculateArmyMetrics(units, 15, baseAssumptions, {})
  const fcBase = calculateFreezeControl(metrics, { ...baseAssumptions, enemy_life: 5000 })
  const fcLife = calculateFreezeControl(metrics, { ...baseAssumptions, enemy_life: 5000, map_mods: mapLife30 })
  assert.equal(fcLife.singleTarget.threshold, fcBase.singleTarget.threshold, 'Boss Freeze Poise threshold unchanged by More Monster Life')
  assert.equal(fcLife.multipleMobs.threshold, fcBase.multipleMobs.threshold, 'Pack Freeze Poise threshold unchanged by More Monster Life')
  assert.equal(fcLife.singleTarget.firstFreeze.seconds, fcBase.singleTarget.firstFreeze.seconds)
  assert.ok(Math.abs(fcLife.singleTarget.killSeconds / fcBase.singleTarget.killSeconds - 1.3) < 1e-12, 'Explicit enemy_life scales killSeconds by 1.3x')
})

test('Increased Ailment Threshold scales Boss and Pack Freeze thresholds by (1 + pct/100)', () => {
  const mapAil79 = { monster_ailment_threshold_pct: 79 }
  assert.equal(effectiveMapFreezeThreshold(1000, mapAil79), 1790)

  const units = [frostMageUnit(['Cold Attunement', 'Elemental Penetration'], 2, 10)]
  const assumptionsL24 = { ...baseAssumptions, ...campaignTarget(24) }
  const metrics = calculateArmyMetrics(units, 10, assumptionsL24, {})
  const fcBase = calculateFreezeControl(metrics, assumptionsL24)
  const fcAil = calculateFreezeControl(metrics, { ...assumptionsL24, map_mods: mapAil79 })

  assert.ok(Math.abs(fcAil.singleTarget.threshold / fcBase.singleTarget.threshold - 1.79) < 1e-12)
  assert.ok(Math.abs(fcAil.multipleMobs.threshold / fcBase.multipleMobs.threshold - 1.79) < 1e-12)
  assert.ok(Math.abs(fcAil.singleTarget.firstFreeze.seconds / fcBase.singleTarget.firstFreeze.seconds - 1.79) < 1e-12)
  assert.ok(Math.abs(fcAil.multipleMobs.firstFreeze.seconds / fcBase.multipleMobs.firstFreeze.seconds - 1.79) < 1e-12)
  assert.ok(fcAil.averageDps < fcBase.averageDps, 'Higher Freeze threshold lowers Control score')
})

test('Reduced Extra Crit Damage scales critMultiplier and shifts Controlled Destruction vs crit trade-off', () => {
  const mapCrit30 = { monster_reduced_extra_crit_pct: 30 }
  assert.ok(Math.abs(effectiveMapCritMultiplier(2, mapCrit30) - 1.7) < 1e-12)
  assert.equal(effectiveMapCritMultiplier(2, { monster_reduced_extra_crit_pct: 100 }), 1)
  assert.equal(effectiveMapCritMultiplier(2, undefined), 2)

  // Frost Mage has 11% projectile crit and 23% explosion crit.
  // With Controlled Destruction (0% crit), 30% reduced extra crit has 0 effect;
  // without Controlled Destruction, crit damage drops cleanly and Controlled Destruction gains relative edge.
  const unitsCrit = [frostMageUnit([])]
  const unitsCd = [frostMageUnit(['Controlled Destruction'])]
  const hitsCrit = calculateArmyHits(unitsCrit, 15, { ...baseAssumptions, map_mods: mapCrit30 }, {}, true)
  assert.ok(hitsCrit.every(h => Math.abs(h.trace.critMultiplier - 1.7) < 1e-12), 'HitTrace records critMultiplier = 1.70')

  const baseCritDmg = calculateArmyDamage(unitsCrit, 15, baseAssumptions, {}).singleTarget
  const redCritDmg = calculateArmyDamage(unitsCrit, 15, { ...baseAssumptions, map_mods: mapCrit30 }, {}).singleTarget
  const baseCdDmg = calculateArmyDamage(unitsCd, 15, baseAssumptions, {}).singleTarget
  const redCdDmg = calculateArmyDamage(unitsCd, 15, { ...baseAssumptions, map_mods: mapCrit30 }, {}).singleTarget

  assert.ok(redCritDmg < baseCritDmg, 'Reduced extra crit lowers crit-capable DPS')
  assert.equal(redCdDmg, baseCdDmg, 'Controlled Destruction (0% crit) is unaffected by Reduced Extra Crit Damage')
  assert.ok(redCdDmg / redCritDmg > baseCdDmg / baseCritDmg, 'Controlled Destruction gains relative value when monsters reduce extra crit damage')
})

test('Multiplicative monster Damage × Speed × Extra Damage scales holding time and Power level holding ceiling', () => {
  const rippy = {
    monster_damage_pct: 24,
    monster_speed_pct: 15,
    monster_extra_damage_pct: 24,
  }
  const expectedMult = 1.24 * 1.15 * 1.24
  assert.ok(Math.abs(mapIncomingDpsMultiplier(rippy) - expectedMult) < 1e-12)

  const units = [warriorUnit(['Meat Shield II'], 4, 15)]
  const rowBase = evaluateAreaLevel({ units, assumptions: baseAssumptions }, 65)
  const rowRippy = evaluateAreaLevel({ units, assumptions: { ...baseAssumptions, map_mods: rippy } }, 65)

  assert.equal(rowRippy.singleTargetDps, rowBase.singleTargetDps, 'Incoming DPS map mods do not alter minion DPS')
  assert.ok(Math.abs(rowRippy.baselineMonsterDps - monsterBaselineDpsAtLevel(65) * expectedMult) < 1e-9)
  assert.ok(Math.abs(rowBase.baselineHoldSeconds / rowRippy.baselineHoldSeconds - expectedMult) < 1e-12)

  const holdBase = summarizeHoldingHorizon({ units, assumptions: baseAssumptions }, 30)
  const holdRippy = summarizeHoldingHorizon({ units, assumptions: { ...baseAssumptions, map_mods: rippy } }, 30)
  assert.ok(holdBase.maxAreaLevel !== null && holdRippy.maxAreaLevel !== null)
  assert.ok(holdRippy.maxAreaLevel < holdBase.maxAreaLevel, 'Holding area ceiling drops under Rippy T15 incoming DPS mods')

  const powerBase = summarizePowerLevel({ units, assumptions: baseAssumptions })
  const powerRippy = summarizePowerLevel({ units, assumptions: { ...baseAssumptions, map_mods: rippy } })
  assert.ok(powerRippy.holding.maxAreaLevel < powerBase.holding.maxAreaLevel)
  assert.ok(powerRippy.powerAreaLevel <= powerBase.powerAreaLevel)
})

test('Exact search oracle parity: 0% base res + 40% map Ele Res never prunes Elemental Penetration and matches brute force', () => {
  const fullOverrides = {
    spirit: 100,
    effective_level: 7,
    target: {
      cold_resistance: 0,
      fire_resistance: 0,
      lightning_resistance: 0,
    },
    map_mods: {
      monster_elemental_resistance_pct: 40,
    },
  }
  const fullExact = compareMinionOptions(journal, research, { objective: 'balanced', overrides: fullOverrides })
  assert.equal(fullExact.completion, 'complete')
  assert.ok(fullExact.rows.length > 0)

  // Elemental Penetration MUST win on #1 Frost Mage when 0% base + 40% map res = 40% effective res!
  const topFrost = fullExact.rows[0].candidate.allocations.find(a => a.group === 'frost-mage')
  assert.ok(topFrost, 'Frost Mage leads at L7 100 Spirit')
  assert.ok(
    topFrost.supports.includes('Elemental Penetration'),
    `Elemental Penetration must NOT be pruned when 0% base res + 40% map Ele Res is active (got ${topFrost.supports.join(', ')})`,
  )

  // Brute-force exhaustive streaming oracle (zero pruning) over a representative multi-minion & support pool.
  const onlyGroups = ids => Object.fromEntries(
    research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]),
  )
  const keepSupports = new Set([
    'Elemental Penetration',
    'Controlled Destruction',
    'Cold Attunement',
    'Lightning Attunement',
    'Rapid Casting II',
    'Feeding Frenzy II',
    'Meat Shield II',
    'Brutality II',
    'Muster',
  ])
  const excludedForOracle = research.planning_catalog.supports
    .map(s => s.name)
    .filter(name => !keepSupports.has(name))
  const oracleOverrides = {
    spirit: 100,
    effective_level: 7,
    support_sockets: 2,
    excluded_supports: excludedForOracle,
    groups: onlyGroups(['frost-mage', 'lightning-wraith', 'warrior']),
    target: {
      cold_resistance: 0,
      fire_resistance: 0,
      lightning_resistance: 0,
    },
    map_mods: {
      monster_elemental_resistance_pct: 40,
    },
  }
  const exact = compareMinionOptions(journal, research, { objective: 'balanced', overrides: oracleOverrides })
  const prepared = prepareMinionComparison(journal, research, { objective: 'balanced', overrides: oracleOverrides })
  const numericSupports = prepared.snapshot.catalog.supports
    .filter(s => Object.values(s.coverage).includes('scored') && keepSupports.has(s.name))
    .map(s => s.name)
  const oracle = rankMinionCandidates(
    consume => {
      searchMusterMinions(prepared.snapshot, prepared.assumptions, consume, undefined, numericSupports)
    },
    prepared.metric,
    false,
    prepared.assumptions,
    prepared.objective,
  )

  assert.equal(exact.rows.length, oracle.rows.length)
  assert.ok(Math.abs(exact.reference.damage - oracle.reference.damage) < 1e-9)
  assert.ok(Math.abs(exact.reference.durability - oracle.reference.durability) < 1e-9)
  assert.ok(Math.abs(exact.reference.freezePressure - oracle.reference.freezePressure) < 1e-9)
  for (let i = 0; i < oracle.rows.length; i++) {
    assert.ok(Math.abs(exact.rows[i].fitScore - oracle.rows[i].fitScore) < 1e-9, `Row #${i + 1} fitScore matches brute-force oracle`)
    const exactComp = exact.rows[i].candidate.allocations.map(a => [a.group, a.count])
    const oracleComp = oracle.rows[i].candidate.allocations.map(a => [a.group, a.count])
    assert.deepEqual(exactComp, oracleComp, `Row #${i + 1} composition matches brute-force oracle`)
  }
})

test('Exact search oracle parity: 30% Reduced Extra Crit Damage and combined map mods match brute force', () => {
  const onlyGroups = ids => Object.fromEntries(
    research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]),
  )
  const keepSupports = new Set([
    'Elemental Penetration',
    'Controlled Destruction',
    'Cold Attunement',
    'Rapid Casting II',
    'Feeding Frenzy II',
    'Meat Shield II',
    'Brutality II',
    'Muster',
  ])
  const excludedForOracle = research.planning_catalog.supports
    .map(s => s.name)
    .filter(name => !keepSupports.has(name))
  for (const map_mods of [
    { monster_reduced_extra_crit_pct: 30 },
    {
      monster_elemental_resistance_pct: 40,
      monster_more_life_pct: 30,
      monster_ailment_threshold_pct: 79,
      monster_reduced_extra_crit_pct: 30,
    },
  ]) {
    const overrides = {
      spirit: 100,
      effective_level: 7,
      support_sockets: 2,
      excluded_supports: excludedForOracle,
      groups: onlyGroups(['frost-mage', 'lightning-wraith', 'warrior']),
      ...(map_mods.monster_more_life_pct ? { target: { life: 2500 } } : {}),
      map_mods,
    }
    const exact = compareMinionOptions(journal, research, { objective: 'balanced', overrides })
    const prepared = prepareMinionComparison(journal, research, { objective: 'balanced', overrides })
    const numericSupports = prepared.snapshot.catalog.supports
      .filter(s => Object.values(s.coverage).includes('scored') && keepSupports.has(s.name))
      .map(s => s.name)
    const oracle = rankMinionCandidates(
      consume => {
        searchMusterMinions(prepared.snapshot, prepared.assumptions, consume, undefined, numericSupports)
      },
      prepared.metric,
      false,
      prepared.assumptions,
      prepared.objective,
    )
    assert.equal(exact.rows.length, oracle.rows.length)
    for (let i = 0; i < oracle.rows.length; i++) {
      assert.ok(Math.abs(exact.rows[i].fitScore - oracle.rows[i].fitScore) < 1e-9)
      assert.deepEqual(
        exact.rows[i].candidate.allocations.map(a => [a.group, a.count]),
        oracle.rows[i].candidate.allocations.map(a => [a.group, a.count]),
      )
    }
  }
})

test('Zero-mod identity: omitted and all-zero map_mods produce byte-identical rankings, cache keys, Area Power, and share URLs', () => {
  const zeroMap = {
    monster_elemental_resistance_pct: 0,
    monster_more_life_pct: 0,
    monster_ailment_threshold_pct: 0,
    monster_reduced_extra_crit_pct: 0,
    monster_damage_pct: 0,
    monster_speed_pct: 0,
    monster_extra_damage_pct: 0,
  }
  assert.equal(
    comparisonCacheKey({ overrides: {} }, journal, research),
    comparisonCacheKey({ overrides: { map_mods: zeroMap } }, journal, research),
    'Cache key ignores all-zero map_mods',
  )
  assert.notEqual(
    comparisonCacheKey({ overrides: {} }, journal, research),
    comparisonCacheKey({ overrides: { map_mods: { monster_more_life_pct: 30 } } }, journal, research),
    'Cache key distinguishes active map_mods',
  )

  const baseComp = compareMinionOptions(journal, research, { objective: 'balanced' })
  const zeroComp = compareMinionOptions(journal, research, { objective: 'balanced', overrides: { map_mods: zeroMap } })
  assert.equal(zeroComp.snapshot.resources.mapMods, null)
  assert.equal(zeroComp.assumptions.map_mods, undefined)
  assert.deepEqual(
    zeroComp.rows.map(r => ({ id: r.candidate.id, fit: r.fitScore, dmg: r.candidate.metrics.damage, dur: r.capacity.available })),
    baseComp.rows.map(r => ({ id: r.candidate.id, fit: r.fitScore, dmg: r.candidate.metrics.damage, dur: r.capacity.available })),
  )

  const baseArea = estimateAreaPower({ units: baseComp.rows[0].candidate.units, assumptions: baseComp.assumptions, extraShield: 0 })
  const zeroArea = estimateAreaPower({ units: zeroComp.rows[0].candidate.units, assumptions: zeroComp.assumptions, extraShield: 0 })
  assert.deepEqual(zeroArea, baseArea)

  assert.equal(encodeShareUrl({ overrides: publicDefaultInputs, metric: 'averageDps', case: 'default', includeSupportVariants: false }), '')
  assert.equal(
    encodeShareUrl({ overrides: { ...publicDefaultInputs, map_mods: zeroMap }, metric: 'averageDps', case: 'default', includeSupportVariants: false }),
    '',
    'Default URL stays empty when map_mods are all zero',
  )
})

test('Share URL mmods round-trip encodes compactly, restores cleanly, and rejects invalid values', () => {
  const fullMapMods = {
    monster_elemental_resistance_pct: 40,
    monster_more_life_pct: 30,
    monster_ailment_threshold_pct: 79,
    monster_reduced_extra_crit_pct: 30,
    monster_damage_pct: 24,
    monster_speed_pct: 15,
    monster_extra_damage_pct: 24,
  }
  const encoded = encodeShareUrl({
    overrides: { ...publicDefaultInputs, map_mods: fullMapMods },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(encoded, '?v=2&mmods=ele:40,life:30,ail:79,crit:30,dmg:24,spd:15,extra:24')
  const decoded = decodeShareUrl(encoded, research, journal)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides.map_mods, fullMapMods)
  assert.equal(encodeShareUrl(decoded.state), encoded)

  // Invalid mmods URLs produce clean semicolon-free errors.
  for (const badQuery of [
    '?v=1&mmods=ele:90',
    '?v=1&mmods=life:250',
    '?v=1&mmods=crit:120',
    '?v=1&mmods=spd:150',
    '?v=1&mmods=unknown:10',
    '?v=1&mmods=ele:40,ele:20',
    '?v=1&mmods=ele:-5',
  ]) {
    const res = decodeShareUrl(badQuery, research, journal)
    assert.ok(res.error, `Expected error for ${badQuery}`)
    assert.ok(!res.error.includes(';'))
  }
})

test('Calculation trace, compact trace, and Super copy report all active map modifiers with Your input + pinned 1.0.0.1 Waystone Mods provenance', () => {
  const mapMods = {
    monster_elemental_resistance_pct: 40,
    monster_more_life_pct: 30,
    monster_ailment_threshold_pct: 79,
    monster_reduced_extra_crit_pct: 30,
    monster_damage_pct: 24,
    monster_speed_pct: 15,
    monster_extra_damage_pct: 24,
  }
  const result = compareMinionOptions(journal, research, {
    objective: 'balanced',
    overrides: { spirit: 100, effective_level: 7, map_mods: mapMods },
  })
  const top = result.rows[0]
  const trace = traceLineup(result, top.candidate)
  const sections = traceSections(result, top.candidate, trace)
  const sources = collectTraceSources(sections)
  const flatText = JSON.stringify(sections)

  assert.ok(flatText.includes('+40% Ele Res'))
  assert.ok(flatText.includes('70%'))
  assert.ok(flatText.includes('×1.7'))
  assert.ok(flatText.includes('+79% Ailment Threshold'))
  assert.ok(flatText.includes('Life ×1.3'))
  assert.ok(flatText.includes('Incoming monster DPS ×1.7682'))
  assert.ok(sources.some(s => s.source.kind === 'Your input' && s.source.note.includes('Waystone Mods table')), 'Trace cites active map_mods as Your input with pinned 1.0.0.1 Waystone Mods provenance')
  assert.ok(!flatText.includes(';'), 'Trace sections contain zero semicolons')

  const compact = compactTraceLines(result, top.candidate, 1, 'TST', trace).join('\n')
  assert.ok(compact.includes('Map modifiers: +40% Ele Res'))
  assert.ok(compact.includes('Cold / Fire / Lightning 70% / 70% / 70%'))
  assert.ok(!compact.includes(';'))

  const superMd = buildSuperCopyMarkdown({
    result,
    rowIndex: 0,
    shareUrl: 'https://example.test/?v=1&mmods=ele:40,life:30,ail:79,crit:30,dmg:24,spd:15,extra:24',
  })
  assert.ok(superMd.includes('**Map modifiers**: +40% Ele Res'))
  assert.ok(superMd.includes('Cold 70% · Fire 70% · Lightning 70%'))
  assert.ok(superMd.includes('Life ×1.3'))
  assert.ok(superMd.includes('Incoming monster DPS ×1.77'))
  assert.ok(superMd.includes('Waystone Mods table'))
  assert.ok(!superMd.includes(';'), 'Super copy Markdown contains zero semicolons')
})

test('CLI supports all 7 --map-* flags and prints active map modifiers in summary and --area-levels output', () => {
  const output = execFileSync(
    process.execPath,
    [
      'minion-estimates.mjs',
      '--area-levels',
      '--map-ele-res', '40',
      '--map-life', '30',
      '--map-ailment', '79',
      '--map-crit-red', '30',
      '--map-dmg', '24',
      '--map-speed', '15',
      '--map-extra-dmg', '24',
    ],
    { cwd: webDir, encoding: 'utf8' },
  )
  assert.ok(output.includes('Map modifiers (1.0.0.1 Waystone): +40% Ele Res · +30% Life · +79% Ailment Threshold · 30% less Extra Crit · +24% Monster Dmg · +15% Monster Speed · +24% Extra Dmg (Life ×1.3 · Incoming monster DPS ×1.77).'))
  assert.ok(output.includes('Cold / Fire / Lightning 70% / 70% / 70%'))
  assert.ok(output.includes('map mods: +40% Ele Res'))
  assert.ok(output.includes('Life ×1.3, incoming DPS ×1.77'))

  // CLI rejects malformed planning YAML even when --map-* flags are supplied, rejects decimal --map-life,
  // and shows both base and effective Life when target.life + --map-life are active.
  const dir = mkdtempSync(join(tmpdir(), 'pos-map-cli-'))
  try {
    const badYaml = join(dir, 'bad.yml')
    writeFileSync(badYaml, 'spirit: 100\nmap_mods: false\n', 'utf8')
    assert.throws(
      () => execFileSync(process.execPath, ['minion-estimates.mjs', '--planning', badYaml, '--map-life', '30'], { cwd: webDir, encoding: 'utf8', stdio: 'pipe' }),
      'CLI must reject malformed planning map_mods: false even when --map-life is passed',
    )
    assert.throws(
      () => execFileSync(process.execPath, ['minion-estimates.mjs', '--map-life', '12.5'], { cwd: webDir, encoding: 'utf8', stdio: 'pipe' }),
      'CLI must reject non-integer --map-life 12.5 under unified whole-integer contract',
    )
    const lifeYaml = join(dir, 'life.yml')
    writeFileSync(lifeYaml, 'spirit: 100\ntarget:\n  life: 10000\n', 'utf8')
    const lifeOut = execFileSync(
      process.execPath,
      ['minion-estimates.mjs', '--planning', lifeYaml, '--map-life', '30'],
      { cwd: webDir, encoding: 'utf8' },
    )
    assert.ok(lifeOut.includes('Life 10000 (effective 13000 with +30% map Life)'), `CLI Target line shows base and effective Life: ${lifeOut}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Unified map_mods precedence (inherit vs explicit clear) holds across cache keys, comparison, direct search, and trace, plus whole-integer codec contract', () => {
  // 1. Whole-integer contract across normalizeMapModifiers and share-url codec
  assert.throws(() => normalizeMapModifiers({ monster_more_life_pct: 12.5 }), /whole number/)
  assert.throws(() => normalizeMapModifiers({ monster_more_life_pct: 1e-11 }), /whole number/)
  for (const badDecimal of ['?v=1&mmods=life:12.5', '?v=1&mmods=life:1e-11', '?v=1&mmods=ele:0.5']) {
    const decoded = decodeShareUrl(badDecimal, research, journal)
    assert.ok(decoded.error, `Share URL must reject decimal ${badDecimal}`)
    assert.ok(!decoded.error.includes(';'))
  }

  // 2. Cache keys distinguish inherit vs explicit clear on both comparisonCacheKey and stabilityCacheKey
  const optsInherit = { overrides: { spirit: 100, effective_level: 7, map_mods: { monster_more_life_pct: 30 } } }
  const optsClearZero = {
    overrides: { spirit: 100, effective_level: 7, map_mods: { monster_more_life_pct: 30 } },
    damageOverrides: { map_mods: { monster_more_life_pct: 0 } },
  }
  const optsClearEmpty = {
    overrides: { spirit: 100, effective_level: 7, map_mods: { monster_more_life_pct: 30 } },
    damageOverrides: { map_mods: {} },
  }
  assert.notEqual(
    comparisonCacheKey(optsInherit, journal, research),
    comparisonCacheKey(optsClearZero, journal, research),
    'Explicit zero map_mods in damageOverrides must NOT reuse cached key for inherited map_mods',
  )
  assert.notEqual(
    stabilityCacheKey(optsInherit, journal, research),
    stabilityCacheKey(optsClearZero, journal, research),
    'stabilityCacheKey must also separate inherit from explicit zero clear',
  )
  assert.equal(
    comparisonCacheKey(optsClearZero, journal, research),
    comparisonCacheKey(optsClearEmpty, journal, research),
    'Explicit {} and { ...: 0 } clears share one canonical cache key',
  )
  assert.equal(
    comparisonCacheKey({ overrides: { spirit: 100 }, damageOverrides: {} }, journal, research),
    comparisonCacheKey({ overrides: { spirit: 100 }, damageOverrides: { map_mods: {} } }, journal, research),
    'Clearing when nothing is inherited still shares the default cache key',
  )

  // 3. Direct searchRegularMinions and traceLineup honor explicit map_mods: {} clear over snapshot.resources.mapMods
  const preparedWithMap = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      map_mods: { monster_elemental_resistance_pct: 40 },
      groups: {
        'frost-mage': { summoned: true },
        warrior: { summoned: false },
        sniper: { summoned: false },
        arsonist: { summoned: false },
        'frost-wraith': { summoned: false },
        'lightning-wraith': { summoned: false },
      },
    },
  })
  assert.deepEqual(preparedWithMap.snapshot.resources.mapMods, { monster_elemental_resistance_pct: 40 })
  const clearAssumptions = { ...preparedWithMap.assumptions, map_mods: {} }
  const clearedRanked = rankMinionCandidates(
    consume => searchRegularMinions(preparedWithMap.snapshot, clearAssumptions, {}, consume),
    'singleTarget',
    false,
    clearAssumptions,
    'balanced',
  )
  const topCleared = clearedRanked.rows[0].candidate
  const directClearedDps = calculateArmyDamage(topCleared.units, 1, clearAssumptions, {}).singleTarget
  assert.ok(
    Math.abs(topCleared.metrics.damage.singleTarget - directClearedDps) < 1e-6,
    `Direct search with explicit map_mods: {} (${topCleared.metrics.damage.singleTarget}) must match direct calculation (${directClearedDps})`,
  )
  assert.equal(
    topCleared.assumptions.some(a => a.scope === 'map_mods'),
    false,
    'Measured candidate from direct search with explicit map_mods: {} must NOT report inherited snapshot mapMods',
  )
  // evaluateMinionCandidate with explicit map_mods: {} must ALSO preserve the clear through measure()!
  const evaluatedCleared = evaluateMinionCandidate(preparedWithMap.snapshot, clearAssumptions, topCleared.allocations)
  assert.ok(evaluatedCleared.candidate)
  assert.ok(
    Math.abs(evaluatedCleared.candidate.metrics.damage.singleTarget - directClearedDps) < 1e-6,
    `evaluateMinionCandidate with explicit map_mods: {} (${evaluatedCleared.candidate.metrics.damage.singleTarget}) must match direct calculation (${directClearedDps})`,
  )
  assert.equal(
    evaluatedCleared.candidate.assumptions.some(a => a.scope === 'map_mods'),
    false,
    'evaluateMinionCandidate with explicit map_mods: {} must NOT resurrect snapshot mapMods in candidate.assumptions',
  )

  // compareMinionOptions with active planning map_mods + explicit clear in damageOverrides matches no-map-mods comparison
  const compBase = compareMinionOptions(journal, research, {
    metric: 'singleTarget',
    objective: 'balanced',
    overrides: { spirit: 100, effective_level: 7, free_warriors_from_sceptre: 0, support_sockets: 2 },
  })
  const compCleared = compareMinionOptions(journal, research, {
    metric: 'singleTarget',
    objective: 'balanced',
    overrides: { spirit: 100, effective_level: 7, free_warriors_from_sceptre: 0, support_sockets: 2, map_mods: { monster_elemental_resistance_pct: 40 } },
    damageOverrides: { map_mods: {} },
  })
  assert.equal(compCleared.snapshot.resources.mapMods, null)
  assert.equal(compCleared.assumptions.map_mods, undefined)
  assert.equal(compCleared.rows[0].candidate.id, compBase.rows[0].candidate.id)
  assert.ok(Math.abs(compCleared.rows[0].candidate.metrics.damage.singleTarget - compBase.rows[0].candidate.metrics.damage.singleTarget) < 1e-9)
  assert.equal(compCleared.rows[0].candidate.assumptions.some(a => a.scope === 'map_mods'), false)
  const { map_mods: _omitted, ...inheritAssumptions } = preparedWithMap.assumptions
  const inheritedRanked = rankMinionCandidates(
    consume => searchRegularMinions(preparedWithMap.snapshot, inheritAssumptions, {}, consume),
    'singleTarget',
    false,
    inheritAssumptions,
    'balanced',
  )
  assert.ok(
    topCleared.metrics.damage.singleTarget > inheritedRanked.rows[0].candidate.metrics.damage.singleTarget * 1.5,
    'Cleared +40% Ele Res yields dramatically higher Frost Mage DPS than inherited +40% Ele Res',
  )

  // Trace with explicit map_mods: {} clear must also omit the inherited snapshot mapMods and match cleared DPS
  const traceCleared = traceLineup(
    { snapshot: preparedWithMap.snapshot, assumptions: clearAssumptions, reference: clearedRanked.reference, metric: 'singleTarget', objective: 'balanced' },
    topCleared,
  )
  assert.ok(Math.abs(traceCleared.metrics.damage.singleTarget - directClearedDps) < 1e-6)
  const compactCleared = compactTraceLines(
    { snapshot: preparedWithMap.snapshot, assumptions: clearAssumptions, reference: clearedRanked.reference, metric: 'singleTarget', objective: 'balanced' },
    topCleared,
    1,
    'CLR',
    traceCleared,
  ).join('\n')
  assert.ok(!compactCleared.includes('Map modifiers:'), 'Cleared trace omits inherited snapshot mapMods')
  assert.ok(compactCleared.includes('Cold / Fire / Lightning 30% / 30% / 30%'))
})
