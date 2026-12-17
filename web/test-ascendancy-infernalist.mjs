import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { estimateAreaPower, summarizePowerLevel } from './src/area-power.ts'
import { estimateAreaCadence } from './src/cadence-kill-time.ts'
import { comparisonCacheKey } from './src/comparison-cache.ts'
import {
  ascendancyTreePatch,
  ascendancyTreeSourceUrl,
  calculateArmyArmourBreak,
  calculateArmyCapacity,
  calculateArmyHits,
  calculateArmyMetrics,
  combineIncreasedDamagePercent,
  combineIncreasedMinionLifePercent,
  disciplineExtraShield,
  formatAscendancyBadge,
  formatAscendancyScoredSummary,
  formatAscendancySummary,
  infernalistNodes,
  resolveAscendancy,
  summarizeArmyHits,
  summarizePoison,
  unscoredAscendancyNotes,
  validateAscendancy,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import {
  canonicalAscendancy,
  defaultPublicJournal,
  normalizeAscendancy,
  normalizeMinionPlanning,
} from './src/minion-planning.ts'
import { searchRegularMinions } from './src/minion-search.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

const research = loadResolvedMinionCatalog()
const near = (actual, expected, message, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${message}: expected ${expected}, got ${actual}`)

test('validateAscendancy, normalizeAscendancy, canonicalAscendancy, and formatters canonicalize and reject invalid inputs', () => {
  assert.equal(validateAscendancy(undefined), undefined)
  assert.equal(normalizeAscendancy(undefined), null)
  assert.equal(canonicalAscendancy(undefined), undefined)
  assert.equal(resolveAscendancy(undefined), null)
  assert.equal(formatAscendancySummary(null), '')
  assert.equal(formatAscendancyScoredSummary(null), '')
  assert.equal(formatAscendancyBadge(null), '')
  assert.deepEqual(unscoredAscendancyNotes(null), [])

  // Infernalist with all false toggles canonicalizes to { class: 'infernalist' }.
  const bare = normalizeAscendancy({
    class: 'infernalist',
    minion_damage_node: false,
    minion_life_node: false,
    vassal_of_ktash: false,
    infernal_covenant: false,
    minion_revive_speed: false,
  })
  assert.deepEqual(bare, { class: 'infernalist' })
  assert.equal(formatAscendancySummary(bare), 'Infernalist (no nodes selected)')
  assert.equal(formatAscendancyScoredSummary(bare), '')
  assert.equal(formatAscendancyBadge(bare), 'Infernalist')

  // Canonical key order and resolved bonuses.
  const full = normalizeAscendancy({
    minion_revive_speed: true,
    minion_life_node: true,
    vassal_of_ktash: true,
    class: 'infernalist',
    infernal_covenant: true,
    minion_damage_node: true,
  })
  assert.deepEqual(Object.keys(full), ['class', 'minion_damage_node', 'minion_life_node', 'vassal_of_ktash', 'infernal_covenant', 'minion_revive_speed'])
  const resolved = resolveAscendancy(full)
  assert.equal(resolved.class, 'infernalist')
  assert.equal(resolved.minionDamagePercent, 15)
  assert.equal(resolved.minionLifePercent, 12)
  assert.deepEqual(resolved.scoredNodes.map(n => n.nodeId), [23880, 39470])
  assert.deepEqual(resolved.unscoredNodes.map(n => n.nodeId), [13174, 18158, 770])
  assert.equal(formatAscendancyScoredSummary(full), 'Infernalist: +15% increased Minion Damage · +12% increased Minion max Life')
  assert.equal(formatAscendancyBadge(full), 'Infernalist · +15% Dmg · +12% Life · 3 unscored')
  assert.equal(unscoredAscendancyNotes(full).length, 3)
  assert.ok(!formatAscendancySummary(full).includes(';'))
  assert.ok(!unscoredAscendancyNotes(full).join(' ').includes(';'))

  // Verified node IDs match pinned 73854d1d34.
  assert.equal(infernalistNodes.minion_damage_node.nodeId, 23880)
  assert.equal(infernalistNodes.minion_life_node.nodeId, 39470)
  assert.equal(infernalistNodes.vassal_of_ktash.nodeId, 13174)
  assert.equal(infernalistNodes.infernal_covenant.nodeId, 18158)
  assert.equal(infernalistNodes.minion_revive_speed.nodeId, 770)

  // Additive combination helpers.
  assert.equal(combineIncreasedDamagePercent({ ally_damage_percent: 40 }, { class: 'infernalist', minion_damage_node: true }), 55)
  assert.equal(combineIncreasedMinionLifePercent({ minion_life_percent: 30 }, { class: 'infernalist', minion_life_node: true }), 42)

  // Reject malformed inputs.
  for (const bad of [
    null,
    [],
    'infernalist',
    {},
    { class: 'bloodmage' },
    { class: 'infernalist', unknown_node: true },
    { class: 'infernalist', minion_damage_node: 15 },
    { class: 'infernalist', minion_life_node: 'yes' },
    { class: 'infernalist', vassal_of_ktash: null },
  ]) {
    assert.throws(() => validateAscendancy(bad), `Expected rejection for ${JSON.stringify(bad)}`)
  }
})

test('default unset ascendancy keeps rankings, scores, cache keys, and share URLs 100% unchanged', () => {
  const baseOverrides = { spirit: 100, free_warriors_from_sceptre: 2, effective_level: 7 }
  const base = compareMinionOptions(defaultPublicJournal, research, { overrides: baseOverrides })
  const explicitUndefined = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...baseOverrides, ascendancy: undefined } })
  const emptyInfernalist = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...baseOverrides, ascendancy: { class: 'infernalist' } } })
  assert.equal(base.snapshot.resources.ascendancy, null)
  assert.equal(Object.hasOwn(base.assumptions, 'ascendancy'), false)
  assert.deepEqual(
    base.rows.map(r => ({ id: r.candidate.id, fitScore: r.fitScore, avg: r.candidate.metrics.damage.averageDps })),
    explicitUndefined.rows.map(r => ({ id: r.candidate.id, fitScore: r.fitScore, avg: r.candidate.metrics.damage.averageDps })),
  )
  assert.deepEqual(
    base.rows.map(r => ({ allocations: r.candidate.allocations, fitScore: r.fitScore, avg: r.candidate.metrics.damage.averageDps })),
    emptyInfernalist.rows.map(r => ({ allocations: r.candidate.allocations, fitScore: r.fitScore, avg: r.candidate.metrics.damage.averageDps })),
  )
  assert.equal(encodeShareUrl({ overrides: publicDefaultInputs, metric: 'averageDps', case: 'default', includeSupportVariants: false }), '')
  assert.equal(
    comparisonCacheKey({ overrides: baseOverrides }, defaultPublicJournal, research),
    comparisonCacheKey({ overrides: { ...baseOverrides, ascendancy: undefined } }, defaultPublicJournal, research),
  )

  const snapshot = normalizeMinionPlanning(defaultPublicJournal, research, baseOverrides)
  assert.equal(snapshot.resources.ascendancy, null)
})

test('Infernalist Minion Damage (+15%) stacks strictly additively with sceptre ally_damage_percent (+40% -> x1.55, not x1.61) across DPS, Poison, Freeze, and Corrosion Armour Break', () => {
  const baseAssumptions = {
    ...research.damage_assumptions,
    enemy_level: 24,
    enemy_armour: 500,
    enemy_cold_resistance: 30,
    enemy_fire_resistance: 30,
    enemy_lightning_resistance: 30,
    enemy_chaos_resistance: 0,
    shock_uptime: 0,
    warrior_attack_uptime: 1,
    ranged_firing_uptime: 1,
    pack_targets: 4,
  }
  const frostMage = [{ name: 'Skeletal Frost Mage', count: 1, base_spirit: [43, 43], role: 'test', damage_profile: 'mage_current', effective_level: 10, supports: [] }]
  const swarm = [{
    name: 'Ravenous Swarm', count: 1, actors_per_count: 4, base_spirit: [30, 30], role: 'test',
    damage_profile: 'ravenous_swarm', effective_level: 10, supports: ['Corrosion'],
    poison: { chance: 1, duration: 4, magnitude: 1 },
  }]

  // Frost Mage: Cold hit damage & Freeze pressure scale by x1.15 alone, x1.40 sceptre alone, and x1.55 combined (NOT x1.40 * x1.15 = x1.61).
  const fmBase = calculateArmyMetrics(frostMage, 10, baseAssumptions, {})
  const fmInf = calculateArmyMetrics(frostMage, 10, { ...baseAssumptions, ascendancy: { class: 'infernalist', minion_damage_node: true } }, {})
  const fmSceptre = calculateArmyMetrics(frostMage, 10, { ...baseAssumptions, sceptre_mods: { ally_damage_percent: 40 } }, {})
  const fmBoth = calculateArmyMetrics(frostMage, 10, {
    ...baseAssumptions,
    sceptre_mods: { ally_damage_percent: 40 },
    ascendancy: { class: 'infernalist', minion_damage_node: true },
  }, {})

  near(fmInf.damage.singleTarget, fmBase.damage.singleTarget * 1.15, 'Frost Mage boss DPS x1.15 with Infernalist Minion Damage')
  near(fmInf.damage.multipleMobs, fmBase.damage.multipleMobs * 1.15, 'Frost Mage pack DPS x1.15 with Infernalist Minion Damage')
  near(fmInf.freezePressure.singleTarget, fmBase.freezePressure.singleTarget * 1.15, 'Frost Mage Freeze pressure x1.15')
  near(fmSceptre.damage.singleTarget, fmBase.damage.singleTarget * 1.40, 'Frost Mage boss DPS x1.40 with +40% sceptre')
  near(fmBoth.damage.singleTarget, fmBase.damage.singleTarget * 1.55, 'Frost Mage boss DPS additive x1.55 (+40% sceptre + 15% Infernalist)')
  near(fmBoth.freezePressure.singleTarget, fmBase.freezePressure.singleTarget * 1.55, 'Frost Mage Freeze pressure additive x1.55')
  assert.ok(Math.abs(fmBoth.damage.singleTarget - fmBase.damage.singleTarget * 1.61) > 1, 'Strictly additive x1.55, not multiplicative x1.61')

  // Ravenous Swarm with Corrosion: pre-mitigation Poison scales x1.55, raising Corrosion Armour Break rate.
  const swBaseHits = calculateArmyHits(swarm, 10, { ...baseAssumptions, armour_break_uptime: 0 }, {})
  const swBothHits = calculateArmyHits(swarm, 10, {
    ...baseAssumptions,
    armour_break_uptime: 0,
    sceptre_mods: { ally_damage_percent: 40 },
    ascendancy: { class: 'infernalist', minion_damage_node: true },
  }, {})
  const swBasePoison = summarizePoison(swBaseHits)
  const swBothPoison = summarizePoison(swBothHits)
  near(swBothPoison.singleTarget.damage, swBasePoison.singleTarget.damage * 1.55, 'Swarm Poison scales additively x1.55')

  const abBase = calculateArmyArmourBreak(swarm, 10, baseAssumptions, {})
  const abBoth = calculateArmyArmourBreak(swarm, 10, {
    ...baseAssumptions,
    sceptre_mods: { ally_damage_percent: 40 },
    ascendancy: { class: 'infernalist', minion_damage_node: true },
  }, {})
  near(abBoth.byUnit[0].corrosionBreakPerSecond, abBase.byUnit[0].corrosionBreakPerSecond * 1.55, 'Corrosion Armour Break scales additively x1.55 via Poison')
  assert.ok(abBoth.armourBreakPerSecond > abBase.armourBreakPerSecond)
})

test('Infernalist Minion Life (+12%) stacks strictly additively with sceptre minion_life_percent (+30% -> x1.42) on targetable Life only, never scaling Discipline ES, native ES, or untargetable Ravenous Swarm', () => {
  const baseAssumptions = { ...research.damage_assumptions }
  const warrior = [{ name: 'Skeletal Warrior', count: 1, base_spirit: [22, 22], role: 'test', damage_profile: 'warrior', effective_level: 10, supports: [] }]
  const stormMage = [{ name: 'Skeletal Storm Mage', count: 1, base_spirit: [43, 43], role: 'test', damage_profile: 'storm_mage', effective_level: 10, supports: [] }]
  const swarm = [{ name: 'Ravenous Swarm', count: 1, actors_per_count: 4, base_spirit: [30, 30], role: 'test', damage_profile: 'ravenous_swarm', effective_level: 10, supports: [] }]

  const discEs = disciplineExtraShield(7) // +62 ES
  const wBaseNoEs = calculateArmyCapacity(warrior, 10, baseAssumptions, {}, 0).available
  const wInfNoEs = calculateArmyCapacity(warrior, 10, { ...baseAssumptions, ascendancy: { class: 'infernalist', minion_life_node: true } }, {}, 0).available
  const wBothNoEs = calculateArmyCapacity(warrior, 10, {
    ...baseAssumptions,
    sceptre_mods: { minion_life_percent: 30 },
    ascendancy: { class: 'infernalist', minion_life_node: true },
  }, {}, 0).available
  const wBothWithEs = calculateArmyCapacity(warrior, 10, {
    ...baseAssumptions,
    sceptre_mods: { minion_life_percent: 30 },
    ascendancy: { class: 'infernalist', minion_life_node: true },
  }, {}, discEs).available

  assert.equal(wInfNoEs, Math.round(wBaseNoEs * 1.12), 'Warrior targetable Life scales x1.12 with Infernalist Minion Life')
  assert.equal(wBothNoEs, Math.round(wBaseNoEs * 1.42), 'Warrior targetable Life scales additively x1.42 (+30% sceptre + 12% Infernalist), not x1.456')
  assert.notEqual(wBothNoEs, Math.round(wBaseNoEs * 1.30 * 1.12), 'Not multiplicative x1.30 * x1.12')
  assert.equal(wBothWithEs, wBothNoEs + discEs, 'Discipline flat ES is added unscaled after Minion Life')

  // Storm Mage native 15% ES is NOT scaled by Minion Life; only 85% Life portion scales.
  const smBase = calculateArmyCapacity(stormMage, 10, baseAssumptions, {}, 0).available
  const smBoth = calculateArmyCapacity(stormMage, 10, {
    ...baseAssumptions,
    sceptre_mods: { minion_life_percent: 30 },
    ascendancy: { class: 'infernalist', minion_life_node: true },
  }, {}, 0).available
  // Base pool = Math.floor(allyLife[20] * 0.53) = Math.floor(886 * 0.53) = 469.
  const smBasePool = 469
  const expectedSmBoth = Math.round(smBasePool * 0.85 * 1.42) + Math.round(smBasePool * 0.15)
  assert.equal(smBase, Math.round(smBasePool * 0.85) + Math.round(smBasePool * 0.15))
  assert.equal(smBoth, expectedSmBoth, 'Storm Mage 85% Life scales x1.42 while native 15% ES stays unscaled')

  // Untargetable Ravenous Swarm stays strictly 0 capacity even with Minion Life + Discipline ES.
  const swBoth = calculateArmyCapacity(swarm, 10, {
    ...baseAssumptions,
    sceptre_mods: { minion_life_percent: 30 },
    ascendancy: { class: 'infernalist', minion_life_node: true },
  }, {}, discEs)
  assert.deepEqual(swBoth, { raw: 0, available: 0 }, 'Ravenous Swarm stays untargetable 0 capacity')
})

test('unscored Infernalist toggles leave every numeric score, DPS, capacity, and Freeze strictly unchanged while surfacing in unscored notes', () => {
  const baseOverrides = { spirit: 100, free_warriors_from_sceptre: 2, effective_level: 7 }
  const base = compareMinionOptions(defaultPublicJournal, research, { overrides: baseOverrides })
  const bareInf = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { ...baseOverrides, ascendancy: { class: 'infernalist' } },
  })
  const unscoredInf = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      ...baseOverrides,
      ascendancy: {
        class: 'infernalist',
        vassal_of_ktash: true,
        infernal_covenant: true,
        minion_revive_speed: true,
      },
    },
  })

  assert.deepEqual(bareInf.reference, base.reference)
  assert.deepEqual(unscoredInf.reference, base.reference)
  assert.deepEqual(
    unscoredInf.rows.map(r => ({ allocations: r.candidate.allocations, fit: r.fitScore, metrics: r.candidate.metrics, capacity: r.capacity })),
    base.rows.map(r => ({ allocations: r.candidate.allocations, fit: r.fitScore, metrics: r.candidate.metrics, capacity: r.capacity })),
    'Unscored Infernalist toggles never alter rankings, Fit scores, DPS, Freeze, or capacity',
  )
  assert.equal(unscoredInf.snapshot.resources.ascendancy.minionDamagePercent, 0)
  assert.equal(unscoredInf.snapshot.resources.ascendancy.minionLifePercent, 0)
  assert.equal(unscoredAscendancyNotes(unscoredInf.snapshot.resources.ascendancy.config).length, 3)
})

test('exact search matches brute-force oracle, and compareCustomArmy, area-power, and cadence-kill-time honor Infernalist bonuses', () => {
  const restrictedGroups = Object.fromEntries(
    research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'sniper', 'frost-mage'].includes(s.id) }]),
  )
  const overrides = {
    spirit: 90,
    free_warriors_from_sceptre: 2,
    effective_level: 7,
    support_sockets: 2,
    sceptre_mods: { ally_damage_percent: 40, minion_life_percent: 30 },
    ascendancy: { class: 'infernalist', minion_damage_node: true, minion_life_node: true },
    groups: restrictedGroups,
    excluded_supports: research.planning_catalog.supports
      .filter(s => !['Rapid Attacks I', 'Rapid Casting I', 'Controlled Destruction', 'Meat Shield I', 'Brutality I'].includes(s.name))
      .map(s => s.name),
  }
  const ranked = compareMinionOptions(defaultPublicJournal, research, { overrides })
  assert.ok(ranked.rows.length > 0)

  // Brute-force regular oracle (Muster is excluded above) must match top ranked candidate identically.
  const prepared = prepareMinionComparison(defaultPublicJournal, research, { overrides })
  const brute = searchRegularMinions(prepared.snapshot, prepared.assumptions, { allowedSupports: prepared.snapshot.resources.allowedSupports })
  assert.ok(brute.candidates.length > 0)
  const bruteMaxDamage = Math.max(...brute.candidates.map(c => c.metrics.damage.averageDps))
  const bruteMaxDurability = Math.max(...brute.candidates.map(c => c.metrics.durability))
  const bruteMaxFreeze = Math.max(...brute.candidates.map(c => c.metrics.freezePressure.averageDps))
  near(ranked.reference.damage, bruteMaxDamage, 'Exact search reference damage matches brute-force oracle')
  near(ranked.reference.durability, bruteMaxDurability, 'Exact search reference durability matches brute-force oracle')
  near(ranked.reference.freezePressure, bruteMaxFreeze, 'Exact search reference freeze matches brute-force oracle')

  // compareCustomArmy reflects Infernalist damage and life bonuses identically to ranked rows.
  const top = ranked.rows[0]
  const custom = compareCustomArmy(ranked, top.candidate.allocations)
  assert.equal(custom.status, 'feasible')
  assert.equal(custom.matchedRank, 1)
  near(custom.fitScore, top.fitScore, 'Custom army Fit matches #1')
  near(custom.candidate.metrics.damage.singleTarget, top.candidate.metrics.damage.singleTarget, 'Custom army boss DPS matches #1')
  near(custom.capacity.available, top.capacity.available, 'Custom army capacity matches #1')

  // area-power.ts and cadence-kill-time.ts reflect Infernalist scaling.
  const baseAssumptions = { ...ranked.assumptions }
  delete baseAssumptions.ascendancy
  const areaBase = estimateAreaPower({ units: top.candidate.units, assumptions: baseAssumptions, baseLevel: 24 })
  const areaInf = estimateAreaPower({ units: top.candidate.units, assumptions: ranked.assumptions, baseLevel: 24 })
  const rowBase = areaBase.rows.find(r => r.level === 24)
  const rowInf = areaInf.rows.find(r => r.level === 24)
  assert.ok(rowInf.singleTargetDps > rowBase.singleTargetDps, 'Area Power singleTargetDps rises with Infernalist Minion Damage')
  assert.ok(rowInf.availableCapacity > rowBase.availableCapacity, 'Area Power availableCapacity rises with Infernalist Minion Life')
  assert.ok(rowInf.baselineHoldSeconds > rowBase.baselineHoldSeconds, 'Area Power holding time rises with Infernalist Minion Life')
  const powerBase = summarizePowerLevel({ units: top.candidate.units, assumptions: baseAssumptions })
  const powerInf = summarizePowerLevel({ units: top.candidate.units, assumptions: ranked.assumptions })
  assert.ok((powerInf.offence.maxAreaLevel ?? 0) >= (powerBase.offence.maxAreaLevel ?? 0))
  assert.ok((powerInf.holding.maxAreaLevel ?? 0) >= (powerBase.holding.maxAreaLevel ?? 0))

  const cadenceBase = estimateAreaCadence({ units: top.candidate.units, assumptions: baseAssumptions }, 24)
  const cadenceInf = estimateAreaCadence({ units: top.candidate.units, assumptions: ranked.assumptions }, 24)
  assert.ok(cadenceInf.continuousDps > cadenceBase.continuousDps, 'Cadence continuousDps rises with Infernalist Minion Damage')
  assert.ok(cadenceInf.byRarity.rare.discreteSeconds < cadenceBase.byRarity.rare.discreteSeconds, 'Cadence discrete Rare kill time shortens with Infernalist Minion Damage')
})

test('minion-trace.ts surfaces Infernalist scored nodes with Imported provenance, 1.0.0 preview patch, direct GGG URL, additive breakdown, and unscored notes', () => {
  const overrides = {
    spirit: 100,
    free_warriors_from_sceptre: 2,
    effective_level: 7,
    sceptre_mods: { ally_damage_percent: 40, minion_life_percent: 30 },
    ascendancy: {
      class: 'infernalist',
      minion_damage_node: true,
      minion_life_node: true,
      vassal_of_ktash: true,
      infernal_covenant: true,
      minion_revive_speed: true,
    },
  }
  const result = compareMinionOptions(defaultPublicJournal, research, { overrides })
  const row = result.rows[0]
  const trace = traceLineup(result, row.candidate)
  assert.deepEqual(trace.metrics, row.candidate.metrics, 'Trace metrics match scored metrics exactly')
  const sections = traceSections(result, row.candidate, trace)
  const sources = collectTraceSources(sections)
  const allJson = JSON.stringify(sections)
  assert.ok(!allJson.includes(';'), 'Trace sections contain no semicolons')

  const dmgSource = sources.find(s => s.source.title === 'Infernalist: Minion Damage (23880) +15% increased Damage')
  assert.ok(dmgSource, 'Trace includes Infernalist Minion Damage provenance source')
  assert.equal(dmgSource.source.kind, 'Imported')
  assert.equal(dmgSource.source.patch, ascendancyTreePatch)
  assert.equal(dmgSource.source.source, ascendancyTreeSourceUrl)

  const lifeSource = sources.find(s => s.source.title === 'Infernalist: Minion Life (39470) +12% increased max Life')
  assert.ok(lifeSource, 'Trace includes Infernalist Minion Life provenance source')
  assert.equal(lifeSource.source.kind, 'Imported')
  assert.equal(lifeSource.source.patch, ascendancyTreePatch)
  assert.equal(lifeSource.source.source, ascendancyTreeSourceUrl)

  assert.match(allJson, /Infernalist: Minion Damage \(23880\) \+15% increased Damage/)
  assert.match(allJson, /\+55% increased Damage, additive/)
  assert.match(allJson, /Infernalist: Minion Life \(39470\) \+12% increased max Life/)
  assert.match(allJson, /\+42% increased max Life/)
  assert.match(allJson, /Unscored Infernalist nodes/)
  assert.match(allJson, /Vassal of K'Tash/)
  assert.match(allJson, /Infernal Covenant/)
  assert.match(allJson, /Minion Revive Speed/)

  const compact = compactTraceLines(result, row.candidate, 1, 'ABC', trace)
  assert.ok(!compact.join('\n').includes(';'), 'Compact trace contains no semicolons')
  assert.ok(compact.some(line => line.includes('Ascendancy: Infernalist: +15% increased Minion Damage · +12% increased Minion max Life')))
  assert.ok(compact.some(line => line.includes('Unscored Infernalist nodes:')))

  // Infernalist-only (without sceptre mods) shows direct node label in hit trace too.
  const infOnly = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 100, free_warriors_from_sceptre: 2, effective_level: 7, ascendancy: { class: 'infernalist', minion_damage_node: true } },
  })
  const infOnlySections = traceSections(infOnly, infOnly.rows[0].candidate)
  const infOnlySources = collectTraceSources(infOnlySections)
  assert.ok(infOnlySources.some(s => s.source.title === 'Infernalist: Minion Damage (23880) +15% increased Damage' && s.source.kind === 'Imported'))
  assert.ok(!infOnlySources.some(s => s.source.title === 'Sceptre increased Damage'))
})

test('comparisonCacheKey distinguishes every ascendancy class and node toggle', () => {
  const variants = [
    {},
    { ascendancy: { class: 'infernalist' } },
    { ascendancy: { class: 'infernalist', minion_damage_node: true } },
    { ascendancy: { class: 'infernalist', minion_life_node: true } },
    { ascendancy: { class: 'infernalist', minion_damage_node: true, minion_life_node: true } },
    { ascendancy: { class: 'infernalist', vassal_of_ktash: true } },
    { ascendancy: { class: 'infernalist', infernal_covenant: true } },
    { ascendancy: { class: 'infernalist', minion_revive_speed: true } },
    { ascendancy: { class: 'infernalist', minion_damage_node: true, minion_life_node: true, vassal_of_ktash: true, infernal_covenant: true, minion_revive_speed: true } },
  ]
  const keys = variants.map(overrides => comparisonCacheKey({ overrides }, defaultPublicJournal, research))
  assert.equal(new Set(keys).size, variants.length, 'Every ascendancy toggle produces a distinct comparisonCacheKey')
})

test('share URL asc parameter round-trips deterministically and rejects malformed tokens', () => {
  // Omitted when unset.
  assert.equal(encodeShareUrl({ overrides: publicDefaultInputs, metric: 'averageDps', case: 'default', includeSupportVariants: false }), '')

  // Bare Infernalist -> asc=inf.
  const bareUrl = encodeShareUrl({
    overrides: { ...publicDefaultInputs, ascendancy: { class: 'infernalist' } },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(bareUrl, '?v=4&asc=inf')
  const bareDecoded = decodeShareUrl(bareUrl, research)
  assert.equal(bareDecoded.error, undefined)
  assert.deepEqual(bareDecoded.state.overrides.ascendancy, { class: 'infernalist' })

  // All 5 nodes -> deterministic canonical order asc=inf.dmg.life.ktash.cov.rev.
  const fullUrl = encodeShareUrl({
    overrides: {
      ...publicDefaultInputs,
      ascendancy: {
        class: 'infernalist',
        minion_revive_speed: true,
        infernal_covenant: true,
        vassal_of_ktash: true,
        minion_life_node: true,
        minion_damage_node: true,
      },
    },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(fullUrl, '?v=4&asc=inf.dmg.life.ktash.cov.rev')
  const fullDecoded = decodeShareUrl(fullUrl, research)
  assert.equal(fullDecoded.error, undefined)
  assert.deepEqual(fullDecoded.state.overrides.ascendancy, {
    class: 'infernalist',
    minion_damage_node: true,
    minion_life_node: true,
    vassal_of_ktash: true,
    infernal_covenant: true,
    minion_revive_speed: true,
  })
  assert.equal(encodeShareUrl(fullDecoded.state), fullUrl, 'Round-trip re-encode is byte-identical')

  // Malformed asc tokens fail cleanly with no semicolons.
  for (const bad of [
    '?v=1&asc=',
    '?v=1&asc=bogus',
    '?v=1&asc=bloodmage',
    '?v=1&asc=inf.',
    '?v=1&asc=inf..dmg',
    '?v=1&asc=inf.unknown',
    '?v=1&asc=inf.dmg.dmg',
    '?v=1&asc=inf.dmg&asc=inf.life',
  ]) {
    const decoded = decodeShareUrl(bad, research)
    assert.equal(decoded.hasParams, true, `${bad}: recognized as share params`)
    assert.ok(decoded.error, `${bad}: expected validation error`)
    assert.ok(!decoded.error.includes(';'), `${bad}: error has no semicolons`)
  }
})

test('CLI minion-estimates.mjs outputs Infernalist scored and unscored lines cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'soe-asc-cli-'))
  try {
    const planningPath = join(dir, 'planning.json')
    writeFileSync(planningPath, JSON.stringify({
      spirit: 100,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      ascendancy: {
        class: 'infernalist',
        minion_damage_node: true,
        minion_life_node: true,
        vassal_of_ktash: true,
        infernal_covenant: true,
      },
    }), 'utf8')
    const cliPath = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
    const output = execFileSync(process.execPath, [cliPath, '--planning', planningPath], {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
    })
    assert.match(output, /Ascendancy: Infernalist: \+15% increased Minion Damage · \+12% increased Minion max Life/)
    assert.match(output, /Unscored Infernalist nodes: Vassal of K'Tash \(Demon Magus\) \(node 13174, unscored\) · Infernal Covenant \(K'Tash \/ Beidat \/ Ghorr\) \(node 18158, unscored\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
