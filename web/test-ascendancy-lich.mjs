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
  formatAscendancyBadge,
  formatAscendancyScoredSummary,
  formatAscendancySummary,
  lichNodes,
  pobUnholyMightSourceUrl,
  resolveAscendancy,
  summarizeArmyHits,
  summarizePoison,
  unscoredAscendancyNotes,
  validateAscendancy,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import {
  canonicalAscendancy,
  defaultPublicJournal,
  normalizeAscendancy,
  normalizeMinionPlanning,
} from './src/minion-planning.ts'
import { searchMusterMinions } from './src/minion-muster.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

const research = loadResolvedMinionCatalog()
const near = (actual, expected, message, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${message}: expected ${expected}, got ${actual}`)

test('Lich validateAscendancy, normalizeAscendancy, canonicalAscendancy, resolveAscendancy, and formatters canonicalize and reject invalid inputs', () => {
  // Bare Lich with false / zero values canonicalizes cleanly.
  const bare = normalizeAscendancy({
    class: 'lich',
    necromantic_conduit: false,
    necromantic_conduit_uptime: 0.75,
    blackened_heart: false,
    max_mana: 1200,
    rupture_the_soul: false,
    incessant_cacophony: false,
    crystalline_phylactery: false,
  })
  assert.deepEqual(bare, { class: 'lich' })
  assert.equal(formatAscendancySummary(bare), 'Lich (no nodes selected)')
  assert.equal(formatAscendancyScoredSummary(bare), '')
  assert.equal(formatAscendancyBadge(bare), 'Lich')

  // Toggling Necromantic Conduit with 0% uptime defaults to 0 gain and drops explicit 0.
  const zeroUptime = canonicalAscendancy({
    class: 'lich',
    necromantic_conduit: true,
    necromantic_conduit_uptime: 0,
    blackened_heart: true,
    max_mana: 1000,
  })
  assert.deepEqual(zeroUptime, {
    class: 'lich',
    necromantic_conduit: true,
    blackened_heart: true,
    max_mana: 1000,
  })
  const resolvedZero = resolveAscendancy(zeroUptime)
  assert.equal(resolvedZero.class, 'lich')
  assert.equal(resolvedZero.unholyMightGainFraction, 0)
  assert.equal(resolvedZero.unholyMightBasePercent, 30)
  assert.equal(resolvedZero.unholyMightMagnitudePercent, 40)
  assert.equal(resolvedZero.unholyMightUptime, 0)
  assert.equal(resolvedZero.maxMana, 1000)
  assert.deepEqual(resolvedZero.scoredNodes, [])
  assert.equal(formatAscendancyScoredSummary(zeroUptime), '')
  assert.match(formatAscendancyBadge(zeroUptime), /Lich · Unholy Might 0%/)

  // Full Lich configuration resolves exact step magnitude and effective Chaos gain.
  const full = normalizeAscendancy({
    crystalline_phylactery: true,
    max_mana: 1250,
    necromantic_conduit_uptime: 0.8,
    class: 'lich',
    incessant_cacophony: true,
    blackened_heart: true,
    rupture_the_soul: true,
    necromantic_conduit: true,
  })
  assert.deepEqual(full, {
    class: 'lich',
    necromantic_conduit: true,
    necromantic_conduit_uptime: 0.8,
    blackened_heart: true,
    max_mana: 1250,
    rupture_the_soul: true,
    incessant_cacophony: true,
    crystalline_phylactery: true,
  })
  const resolved = resolveAscendancy(full)
  assert.equal(resolved.class, 'lich')
  assert.equal(resolved.minionDamagePercent, 0)
  assert.equal(resolved.minionLifePercent, 0)
  assert.equal(resolved.unholyMightBasePercent, 30)
  assert.equal(resolved.unholyMightMagnitudePercent, 48) // floor(1250 / 100) * 4 = 48%
  assert.equal(resolved.unholyMightUptime, 0.8)
  assert.equal(resolved.maxMana, 1250)
  near(resolved.unholyMightGainFraction, 0.30 * 1.48 * 0.8, '0.30 * 1.48 * 0.8 = 0.3552')
  assert.deepEqual(resolved.scoredNodes.map(n => n.nodeId), [26085, 2877])
  assert.deepEqual(resolved.unscoredNodes.map(n => n.nodeId), [23352, 59, 17788])
  assert.match(formatAscendancyScoredSummary(full), /Lich · Unholy Might \+35\.52% Extra Chaos \(80% uptime/)
  assert.equal(formatAscendancyBadge(full), 'Lich · +35.52% Chaos (80%) · 3 unscored')
  assert.equal(unscoredAscendancyNotes(full).length, 3)
  assert.ok(!formatAscendancySummary(full).includes(';'))
  assert.ok(!formatAscendancyScoredSummary(full).includes(';'))
  assert.ok(!unscoredAscendancyNotes(full).join(' ').includes(';'))

  // Verified node IDs match pinned 73854d1d34.
  assert.equal(lichNodes.necromantic_conduit.nodeId, 26085)
  assert.equal(lichNodes.blackened_heart.nodeId, 2877)
  assert.equal(lichNodes.rupture_the_soul.nodeId, 23352)
  assert.equal(lichNodes.incessant_cacophony.nodeId, 59)
  assert.equal(lichNodes.crystalline_phylactery.nodeId, 17788)

  // Reject cross-class fields, out-of-range values, NaN, Infinity, fractional max_mana, negative numbers.
  for (const bad of [
    { class: 'lich', minion_damage_node: true },
    { class: 'lich', minion_life_node: true },
    { class: 'lich', vassal_of_ktash: true },
    { class: 'infernalist', necromantic_conduit: true },
    { class: 'infernalist', necromantic_conduit_uptime: 0.5 },
    { class: 'infernalist', blackened_heart: true },
    { class: 'infernalist', max_mana: 500 },
    { class: 'infernalist', rupture_the_soul: true },
    { class: 'lich', unknown_node: true },
    { class: 'lich', necromantic_conduit: 1 },
    { class: 'lich', blackened_heart: 'yes' },
    { class: 'lich', rupture_the_soul: null },
    { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: -0.01 },
    { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1.01 },
    { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: Number.NaN },
    { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: Number.POSITIVE_INFINITY },
    { class: 'lich', necromantic_conduit: false, necromantic_conduit_uptime: -1 },
    { class: 'lich', necromantic_conduit: false, necromantic_conduit_uptime: 2 },
    { class: 'lich', blackened_heart: true, max_mana: -1 },
    { class: 'lich', blackened_heart: true, max_mana: 50001 },
    { class: 'lich', blackened_heart: true, max_mana: 100.5 },
    { class: 'lich', blackened_heart: true, max_mana: Number.NaN },
    { class: 'lich', blackened_heart: true, max_mana: Number.POSITIVE_INFINITY },
    { class: 'lich', blackened_heart: false, max_mana: -10 },
    { class: 'lich', blackened_heart: false, max_mana: 60000 },
  ]) {
    assert.throws(() => validateAscendancy(bad), `Expected rejection for ${JSON.stringify(bad)}`)
  }
})

test('Default unset ascendancy and Lich at 0% uptime produce zero score change (never assumed uptime)', () => {
  const baseOverrides = { spirit: 100, free_warriors_from_sceptre: 2, effective_level: 7 }
  const base = compareMinionOptions(defaultPublicJournal, research, { overrides: baseOverrides })
  const bareLich = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...baseOverrides, ascendancy: { class: 'lich' } } })
  const zeroUptimeLich = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      ...baseOverrides,
      ascendancy: {
        class: 'lich',
        necromantic_conduit: true,
        necromantic_conduit_uptime: 0,
        blackened_heart: true,
        max_mana: 2000,
      },
    },
  })
  const bhOnlyLich = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      ...baseOverrides,
      ascendancy: {
        class: 'lich',
        blackened_heart: true,
        max_mana: 2000,
      },
    },
  })

  for (const [label, res] of [['bare Lich', bareLich], ['0% uptime Lich', zeroUptimeLich], ['Blackened Heart only', bhOnlyLich]]) {
    assert.deepEqual(
      base.rows.map(r => ({ allocations: r.candidate.allocations, fitScore: r.fitScore, avg: r.candidate.metrics.damage.averageDps, dur: r.candidate.metrics.durability })),
      res.rows.map(r => ({ allocations: r.candidate.allocations, fitScore: r.fitScore, avg: r.candidate.metrics.damage.averageDps, dur: r.candidate.metrics.durability })),
      `${label}: identical rankings, scores, DPS, and durability to off`,
    )
  }
  assert.equal(encodeShareUrl({ overrides: publicDefaultInputs, metric: 'averageDps', case: 'default', includeSupportVariants: false }), '')
  assert.equal(
    comparisonCacheKey({ overrides: baseOverrides }, defaultPublicJournal, research),
    comparisonCacheKey({ overrides: { ...baseOverrides, ascendancy: undefined } }, defaultPublicJournal, research),
  )
})

test('Hand-computed Unholy Might math: base 30%, Blackened Heart per-100 step, fractional uptime, additive Gain as Extra, type exclusions, armour bypass, Chaos res, Poison, and 0 Freeze', () => {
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

  // 1. Base 30% + Blackened Heart step function (99 -> +0%, 100 -> +4% -> 31.2%, 1000 -> +40% -> 42%, 50% uptime -> 21%).
  const frostMage = [{ name: 'Skeletal Frost Mage', count: 1, base_spirit: [43, 43], role: 'test', damage_profile: 'mage_current', effective_level: 10, supports: [] }]
  const baseHits = calculateArmyHits(frostMage, 10, baseAssumptions, {})
  assert.equal(baseHits[0].nonCritical.raw.chaos, undefined, 'Off ascendancy keeps chaos undefined')

  const cases = [
    ['base 30% (no Blackened Heart)', { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 }, 0.30],
    ['Blackened Heart 99 Mana (+0% -> 30%)', { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1, blackened_heart: true, max_mana: 99 }, 0.30],
    ['Blackened Heart 100 Mana (+4% -> 31.2%)', { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1, blackened_heart: true, max_mana: 100 }, 0.312],
    ['Blackened Heart 1000 Mana (+40% -> 42%)', { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1, blackened_heart: true, max_mana: 1000 }, 0.42],
    ['Blackened Heart 1000 Mana at 50% uptime (21%)', { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 0.5, blackened_heart: true, max_mana: 1000 }, 0.21],
  ]
  const baseFreeze = summarizeArmyHits(baseHits, 'mitigated', true)
  for (const [label, ascendancy, expectedFraction] of cases) {
    const lichHits = calculateArmyHits(frostMage, 10, { ...baseAssumptions, ascendancy }, {})
    for (let i = 0; i < baseHits.length; i++) {
      const baseCold = baseHits[i].nonCritical.raw.cold
      const lichRaw = lichHits[i].nonCritical.raw
      near(lichRaw.cold[0], baseCold[0], `${label} comp ${i}: Cold min unchanged`)
      near(lichRaw.cold[1], baseCold[1], `${label} comp ${i}: Cold max unchanged`)
      near(lichRaw.chaos[0], baseCold[0] * expectedFraction, `${label} comp ${i}: Chaos min = Cold * ${expectedFraction}`)
      near(lichRaw.chaos[1], baseCold[1] * expectedFraction, `${label} comp ${i}: Chaos max = Cold * ${expectedFraction}`)
      // Critical strikes scale Chaos by 2x too.
      near(lichHits[i].critical.raw.chaos[0], lichRaw.chaos[0] * 2, `${label} comp ${i}: Crit Chaos min = 2x`)
      near(lichHits[i].critical.raw.chaos[1], lichRaw.chaos[1] * 2, `${label} comp ${i}: Crit Chaos max = 2x`)
    }
    // Chaos contributes 0 Freeze buildup.
    const lichFreeze = summarizeArmyHits(lichHits, 'mitigated', true)
    near(lichFreeze.singleTarget, baseFreeze.singleTarget, `${label}: Boss Freeze unchanged`)
    near(lichFreeze.multipleMobs, baseFreeze.multipleMobs, `${label}: Pack Freeze unchanged`)
  }

  // 2. Strictly additive with Cold Attunement and Brutality I/II (ZERO gain-of-gain!) AND unaffected by Brutality 50% less Elemental, Attunement 50% less other Elemental, Elemental Armament II, Heavy Swing, Heft.
  const arsonist = [{ name: 'Skeletal Arsonist', count: 1, base_spirit: [42, 42], role: 'test', damage_profile: 'arsonist', effective_level: 10, supports: [] }]
  const arsonistBase = calculateArmyHits(arsonist, 10, baseAssumptions, {})[0].nonCritical.raw
  const preSupportTotal = [
    arsonistBase.physical[0] + arsonistBase.fire[0],
    arsonistBase.physical[1] + arsonistBase.fire[1],
  ]

  const lich42 = { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1, blackened_heart: true, max_mana: 1000 }
  const arsonistWithSupports = [{ ...arsonist[0], supports: ['Cold Attunement', 'Brutality II', 'Elemental Armament II', 'Heft'] }]
  const suppHit = calculateArmyHits(arsonistWithSupports, 10, { ...baseAssumptions, ascendancy: lich42 }, {})[0].nonCritical.raw
  // Chaos MUST equal preSupportTotal * 0.42 exactly: no gain from Attunement (+25%) or Brutality II (+30%),
  // and unaffected by Brutality 50% less Elemental, Attunement 50% less Fire, Elemental Armament II x1.25, or Heft x1.30.
  near(suppHit.chaos[0], preSupportTotal[0] * 0.42, 'Arsonist + Attunement + Brutality II + EA II + Heft: Chaos min = exact preSupportTotal * 0.42')
  near(suppHit.chaos[1], preSupportTotal[1] * 0.42, 'Arsonist + Attunement + Brutality II + EA II + Heft: Chaos max = exact preSupportTotal * 0.42')

  // Verify Heavy Swing (Physical only) does NOT touch Chaos, while Rage I, Muster, and sceptre INC DO scale Chaos!
  const warriorBaseUnit = { name: 'Skeletal Warrior', count: 1, base_spirit: [22, 22], role: 'test', damage_profile: 'warrior', effective_level: 10, supports: [] }
  const warriorBaseRaw = calculateArmyHits([warriorBaseUnit], 10, baseAssumptions, {})[0].nonCritical.raw
  const warriorHeavy = calculateArmyHits([{ ...warriorBaseUnit, supports: ['Heavy Swing', 'Rage I', 'Muster'], damage_multiplier: 1.21 }], 10, {
    ...baseAssumptions,
    rage_mode: 'steady',
    sceptre_mods: { ally_damage_percent: 40 },
    ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 },
  }, {})[0].nonCritical.raw
  // Generic multipliers: Rage I steady (1.3) * sceptre INC (1.4) * Muster (1.21). Heavy Swing (1.35) applies ONLY to Physical!
  const expectedChaosMult = 0.30 * 1.3 * 1.4 * 1.21
  near(warriorHeavy.chaos[0], warriorBaseRaw.physical[0] * expectedChaosMult, 'Heavy Swing does not scale Chaos, while Rage I + INC + Muster do (min)')
  near(warriorHeavy.chaos[1], warriorBaseRaw.physical[1] * expectedChaosMult, 'Heavy Swing does not scale Chaos, while Rage I + INC + Muster do (max)')
  near(warriorHeavy.physical[0], warriorBaseRaw.physical[0] * 1.35 * 1.3 * 1.4 * 1.21, 'Heavy Swing still scales Physical')
  // Default ramped Rage also scales Chaos and Physical by the exact same ramped Rage multiplier.
  const warriorHeavyRampedHit = calculateArmyHits([{ ...warriorBaseUnit, supports: ['Heavy Swing', 'Rage I', 'Muster'], damage_multiplier: 1.21 }], 10, {
    ...baseAssumptions,
    sceptre_mods: { ally_damage_percent: 40 },
    ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 },
  }, {})[0]
  const rampedMult = warriorHeavyRampedHit.rageRamp.damageMultiplier
  assert.ok(rampedMult > 1 && rampedMult < 1.3, 'Ramped Rage multiplier sits strictly between 1 and 1.3')
  near(warriorHeavyRampedHit.nonCritical.raw.chaos[0], warriorBaseRaw.physical[0] * 0.30 * rampedMult * 1.4 * 1.21, 'Ramped Rage scales Extra Chaos identically to Attack hit damage')

  // Verify Controlled Destruction (Spell MORE), Meat Shield II, and Multishot II scale Chaos cleanly.
  const mageSpell = [{ ...frostMage[0], supports: ['Controlled Destruction', 'Meat Shield II', 'Multishot II'] }]
  const mageBaseCold = baseHits[0].nonCritical.raw.cold
  const mageLichRaw = calculateArmyHits(mageSpell, 10, { ...baseAssumptions, ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 } }, {})[0].nonCritical.raw
  const expectedSpellChaosMult = 0.30 * 1.3 * 0.6 * 0.75
  near(mageLichRaw.chaos[0], mageBaseCold[0] * expectedSpellChaosMult, 'Controlled Destruction + Meat Shield II + Multishot II scale Chaos (min)')
  near(mageLichRaw.chaos[1], mageBaseCold[1] * expectedSpellChaosMult, 'Controlled Destruction + Meat Shield II + Multishot II scale Chaos (max)')

  // 3. Chaos bypasses enemy_armour and is mitigated strictly by enemy_chaos_resistance (and Shock).
  const warriorHighArmour = calculateArmyHits([warriorBaseUnit], 10, {
    ...baseAssumptions,
    enemy_armour: 50000,
    enemy_chaos_resistance: 25,
    ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 },
  }, {})[0]
  near(warriorHighArmour.nonCritical.mitigated.chaos[0], warriorHighArmour.nonCritical.raw.chaos[0] * 0.75, 'Chaos bypasses 50000 Armour and takes 25% Chaos res (min)')
  near(warriorHighArmour.nonCritical.mitigated.chaos[1], warriorHighArmour.nonCritical.raw.chaos[1] * 0.75, 'Chaos bypasses 50000 Armour and takes 25% Chaos res (max)')
  // Physical IS reduced by Armour (75% cap at 50000 armour).
  near(warriorHighArmour.nonCritical.mitigated.physical[0], warriorHighArmour.nonCritical.raw.physical[0] * 0.25, 'Physical still reduced by Armour cap')

  const warriorImmuneChaos = calculateArmyHits([warriorBaseUnit], 10, {
    ...baseAssumptions,
    enemy_armour: 500,
    enemy_chaos_resistance: 100,
    ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 },
  }, {})[0]
  near(warriorImmuneChaos.nonCritical.mitigated.chaos[0], 0, '100% Chaos res mitigates Chaos hit to 0')

  // 4. Ravenous Swarm Poison DPS & Corrosion Armour Break scale with Physical + Chaos cleanly!
  const swarm = [{ name: 'Ravenous Swarm', count: 1, actors_per_count: 4, base_spirit: [30, 30], role: 'test', damage_profile: 'ravenous_swarm', effective_level: 10, supports: ['Brutality I', 'Corrosion'], poison: { chance: 1 } }]
  const swarmBaseHits = calculateArmyHits(swarm, 10, baseAssumptions, {})
  const swarmLichHits = calculateArmyHits(swarm, 10, { ...baseAssumptions, ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 } }, {})
  const swarmBasePoison = summarizePoison(swarmBaseHits)
  const swarmLichPoison = summarizePoison(swarmLichHits)
  // Brutality I gives 1.25x Phys. Adding Unholy Might (+0.30x Chaos on pre-support Phys) makes Phys+Chaos = 1.55x -> ratio 1.55 / 1.25 = 1.24x!
  near(swarmLichPoison.singleTarget.damage / swarmBasePoison.singleTarget.damage, 1.55 / 1.25, 'Ravenous Swarm + Brutality I + Unholy Might 30% scales Poison by exact 1.55 / 1.25 = 1.24x')
  const abBase = calculateArmyArmourBreak(swarm, 10, baseAssumptions, {})
  const abLich = calculateArmyArmourBreak(swarm, 10, { ...baseAssumptions, ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 } }, {})
  near(abLich.byUnit[0].corrosionBreakPerSecond / abBase.byUnit[0].corrosionBreakPerSecond, 1.55 / 1.25, 'Corrosion Armour Break scales by exact 1.55 / 1.25x')

  // 5. Lich changes zero minion Durability / Capacity.
  const baseCap = calculateArmyCapacity(frostMage, 10, baseAssumptions, {}, 62)
  const lichCap = calculateArmyCapacity(frostMage, 10, { ...baseAssumptions, ascendancy: lich42 }, {}, 62)
  assert.deepEqual(lichCap, baseCap, 'Lich leaves minion Capacity unchanged')
})

test('Exact search vs brute-force oracle parity with Lich Unholy Might, Brutality, Attunements, Ravenous Swarm, and varied enemy_chaos_resistance', () => {
  for (const chaosRes of [0, 50]) {
    const overrides = {
      spirit: 75,
      free_warriors_from_sceptre: 0,
      effective_level: 10,
      support_sockets: 2,
      max_support_gems: 4,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [
        s.id,
        { summoned: ['warrior', 'arsonist', 'ravenous-swarm'].includes(s.id) },
      ])),
      excluded_supports: research.planning_catalog.supports
        .map(s => s.name)
        .filter(name => !['Brutality I', 'Brutality II', 'Cold Attunement', 'Fire Attunement', 'Elemental Armament I', 'Elemental Armament II', 'Rage I', 'Heavy Swing', 'Corrosion', 'Armour Demolisher I', 'Armour Demolisher II', 'Muster'].includes(name)),
      ascendancy: {
        class: 'lich',
        necromantic_conduit: true,
        necromantic_conduit_uptime: 0.75,
        blackened_heart: true,
        max_mana: 1000,
      },
    }
    const fast = compareMinionOptions(defaultPublicJournal, research, {
      overrides,
      damageOverrides: { enemy_chaos_resistance: chaosRes },
    })
    assert.ok(fast.rows.length > 0, `chaosRes=${chaosRes}: found lineups`)

    // Exhaustive brute-force replay without Pass 1 pruning or branch bounds.
    const prepared = prepareMinionComparison(defaultPublicJournal, research, {
      overrides,
      damageOverrides: { enemy_chaos_resistance: chaosRes },
    })
    const numericSupports = prepared.snapshot.catalog.supports
      .filter(s => Object.values(s.coverage).includes('scored') && !prepared.snapshot.resources.excludedSupports.includes(s.name))
      .map(s => s.name)
    const brute = rankMinionCandidates(
      consume => { searchMusterMinions(prepared.snapshot, prepared.assumptions, consume, undefined, numericSupports) },
      prepared.metric,
      false,
      prepared.assumptions,
      prepared.objective,
    )

    near(fast.reference.damage, brute.reference.damage, `chaosRes=${chaosRes}: reference damage parity`, 1e-6)
    near(fast.reference.durability, brute.reference.durability, `chaosRes=${chaosRes}: reference durability parity`, 1e-6)
    near(fast.reference.freezePressure, brute.reference.freezePressure, `chaosRes=${chaosRes}: reference freeze parity`, 1e-6)
    assert.equal(fast.rows.length, brute.rows.length, `chaosRes=${chaosRes}: identical top-N row count`)
    for (let i = 0; i < fast.rows.length; i++) {
      assert.deepEqual(fast.rows[i].candidate.allocations, brute.rows[i].candidate.allocations, `chaosRes=${chaosRes}: rank #${i + 1} allocations match brute-force oracle`)
      near(fast.rows[i].fitScore, brute.rows[i].fitScore, `chaosRes=${chaosRes}: rank #${i + 1} fitScore parity`, 1e-6)
      near(fast.rows[i].candidate.metrics.damage.averageDps, brute.rows[i].candidate.metrics.damage.averageDps, `chaosRes=${chaosRes}: rank #${i + 1} DPS parity`, 1e-6)
    }
  }
})

test('compareCustomArmy, area-power, cadence-kill-time, minion-trace, comparisonCacheKey, and unscored Lich toggles stay consistent', () => {
  const baseOverrides = {
    spirit: 100,
    free_warriors_from_sceptre: 2,
    effective_level: 7,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'sniper', 'frost-mage'].includes(s.id) }])),
  }
  const lichScored = {
    class: 'lich',
    necromantic_conduit: true,
    necromantic_conduit_uptime: 0.75,
    blackened_heart: true,
    max_mana: 1000,
  }
  const lichWithUnscored = {
    ...lichScored,
    rupture_the_soul: true,
    incessant_cacophony: true,
    crystalline_phylactery: true,
  }

  const baseComp = compareMinionOptions(defaultPublicJournal, research, { overrides: baseOverrides })
  const lichComp = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...baseOverrides, ascendancy: lichScored } })
  const lichUnscoredComp = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...baseOverrides, ascendancy: lichWithUnscored } })

  // Unscored Lich notables change ZERO numeric scores!
  assert.deepEqual(
    lichComp.rows.map(r => ({ allocations: r.candidate.allocations, fitScore: r.fitScore, avg: r.candidate.metrics.damage.averageDps, dur: r.candidate.metrics.durability })),
    lichUnscoredComp.rows.map(r => ({ allocations: r.candidate.allocations, fitScore: r.fitScore, avg: r.candidate.metrics.damage.averageDps, dur: r.candidate.metrics.durability })),
    'Unscored Lich notables change zero numeric scores',
  )

  // Unholy Might raises Boss/Pack DPS over off.
  assert.ok(lichComp.rows[0].candidate.metrics.damage.singleTarget > baseComp.rows[0].candidate.metrics.damage.singleTarget, 'Lich Unholy Might raises Boss DPS')

  // compareCustomArmy scores identically to ranked rows.
  const topAlloc = lichUnscoredComp.rows[0].candidate.allocations
  const sandbox = compareCustomArmy(lichUnscoredComp, topAlloc)
  assert.equal(sandbox.status, 'feasible')
  assert.equal(sandbox.matchedRank, 1)
  near(sandbox.candidate.metrics.damage.averageDps, lichUnscoredComp.rows[0].candidate.metrics.damage.averageDps, 'compareCustomArmy matches ranked Average DPS')
  near(sandbox.fitScore, lichUnscoredComp.rows[0].fitScore, 'compareCustomArmy matches ranked fitScore')

  // area-power.ts and cadence-kill-time.ts reflect Lich Extra Chaos identically.
  const topUnits = lichComp.rows[0].candidate.units
  const areaOff = estimateAreaPower({ units: topUnits, assumptions: baseComp.assumptions })
  const areaLich = estimateAreaPower({ units: topUnits, assumptions: lichComp.assumptions })
  assert.ok(areaLich.rows[0].singleTargetDps > areaOff.rows[0].singleTargetDps, 'area-power DPS increases with Lich Unholy Might')
  assert.ok(areaLich.powerLevel.offence.maxAreaLevel >= areaOff.powerLevel.offence.maxAreaLevel, 'area-power offence ceiling >= baseline')
  assert.equal(areaLich.availableCapacity, areaOff.availableCapacity, 'area-power holding capacity unchanged by Lich')
  const powerCheck = summarizePowerLevel({ units: topUnits, assumptions: lichComp.assumptions })
  assert.equal(powerCheck.powerAreaLevel, areaLich.powerLevel.powerAreaLevel)

  const cadOff = estimateAreaCadence({ units: topUnits, assumptions: baseComp.assumptions }, areaOff.baseLevel)
  const cadLich = estimateAreaCadence({ units: topUnits, assumptions: lichComp.assumptions }, areaLich.baseLevel)
  assert.ok(cadLich.continuousDps > cadOff.continuousDps, 'cadence continuousDps increases with Lich Unholy Might')
  assert.ok(cadLich.byRarity.rare.discreteSeconds < cadOff.byRarity.rare.discreteSeconds, 'cadence Rare discrete kill time drops with Lich Unholy Might')

  // Trace records Lich Necromantic Conduit + Blackened Heart formula, Imported + Your input tags, and unscored Lich nodes.
  const traceCtx = {
    snapshot: lichUnscoredComp.snapshot,
    assumptions: lichUnscoredComp.assumptions,
    reference: lichUnscoredComp.reference,
    metric: lichUnscoredComp.metric,
    objective: lichUnscoredComp.objective,
  }
  const trace = traceLineup(traceCtx, lichUnscoredComp.rows[0].candidate)
  const sections = traceSections(traceCtx, lichUnscoredComp.rows[0].candidate, trace)
  const sources = collectTraceSources(sections)

  const allLines = []
  const walk = s => { allLines.push(...s.lines); s.sections?.forEach(walk) }
  sections.forEach(walk)

  // Effective gain = 30% * (1 + 40%) * 75% = 31.5%
  const umLine = allLines.find(line => line.label.includes('Lich: Necromantic Conduit (26085) — Unholy Might +31.5% Damage gained as Extra Chaos'))
  assert.ok(umLine, 'Trace contains Lich Necromantic Conduit Unholy Might line with +31.5% Extra Chaos')
  assert.match(umLine.value, /30% × \(1 \+ \+40% magnitude from 1000 Max Mana\) × 75% uptime = \+31\.5%/)
  assert.ok(umLine.sources.some(s => s.kind === 'Imported' && s.source === pobUnholyMightSourceUrl && s.patch.includes('73854d1d34')), 'Trace tags Unholy Might mechanic as Imported with 73854d1d34 + PoB2 CalcPerform.lua')
  assert.ok(umLine.sources.some(s => s.kind === 'Imported' && s.title.includes('Blackened Heart (2877)') && s.source === ascendancyTreeSourceUrl), 'Trace tags Blackened Heart mechanic as Imported')
  assert.ok(umLine.sources.some(s => s.kind === 'Your input' && s.title.includes('Unholy Might uptime (75%)')), 'Trace tags uptime as Your input')
  assert.ok(umLine.sources.some(s => s.kind === 'Your input' && s.title.includes('Lich Maximum Mana (1,000)')), 'Trace tags Max Mana as Your input')

  const unscoredLine = allLines.find(line => line.label === 'Unscored Lich nodes')
  assert.ok(unscoredLine, 'Trace lists Unscored Lich nodes')
  assert.match(unscoredLine.value, /Rupture the Soul.*23352.*Incessant Cacophony.*59.*Crystalline Phylactery.*17788/)
  assert.ok(sources.some(s => s.source.kind === 'Imported' && s.source.patch.includes(ascendancyTreePatch)))

  const compact = compactTraceLines(traceCtx, lichUnscoredComp.rows[0].candidate, 1, 'ABC', trace)
  assert.ok(compact.some(line => /Ascendancy: Lich · Unholy Might \+31\.5% Extra Chaos \(75% uptime/.test(line)))
  assert.ok(compact.some(line => /Unscored Lich nodes: Rupture the Soul/.test(line)))
  assert.ok(!compact.join('\n').includes(';'), 'Compact trace has zero semicolons')

  // Cache keys distinguish Lich configs from off and from each other.
  const keyOff = comparisonCacheKey({ overrides: baseOverrides }, defaultPublicJournal, research)
  const keyLich = comparisonCacheKey({ overrides: { ...baseOverrides, ascendancy: lichScored } }, defaultPublicJournal, research)
  const keyLich2 = comparisonCacheKey({ overrides: { ...baseOverrides, ascendancy: { ...lichScored, max_mana: 1200 } } }, defaultPublicJournal, research)
  assert.notEqual(keyOff, keyLich)
  assert.notEqual(keyLich, keyLich2)
})

test('Share URL asc parameter encodes, round-trips, and rejects malformed Lich tokens cleanly', () => {
  const bareUrl = encodeShareUrl({
    overrides: { ...publicDefaultInputs, ascendancy: { class: 'lich' } },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(bareUrl, '?v=2&asc=lich')
  const bareDecoded = decodeShareUrl(bareUrl, research)
  assert.equal(bareDecoded.error, undefined)
  assert.deepEqual(bareDecoded.state.overrides.ascendancy, { class: 'lich' })

  const fullOverrides = {
    ...publicDefaultInputs,
    ascendancy: {
      class: 'lich',
      necromantic_conduit: true,
      necromantic_conduit_uptime: 0.8,
      blackened_heart: true,
      max_mana: 1200,
      rupture_the_soul: true,
      incessant_cacophony: true,
      crystalline_phylactery: true,
    },
  }
  const fullUrl = encodeShareUrl({ overrides: fullOverrides, metric: 'averageDps', case: 'default', includeSupportVariants: false })
  assert.equal(fullUrl, '?v=2&asc=lich.nc.u80.bh.m1200.rts.ic.cp')
  const fullDecoded = decodeShareUrl(fullUrl, research)
  assert.equal(fullDecoded.error, undefined)
  assert.deepEqual(fullDecoded.state.overrides.ascendancy, fullOverrides.ascendancy)
  assert.equal(encodeShareUrl(fullDecoded.state), fullUrl, 'Round-trip re-encode is byte-identical')

  // Fractional uptime round-trips cleanly using underscore decimal separator.
  const fracOverrides = {
    ...publicDefaultInputs,
    ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 0.667 },
  }
  const fracUrl = encodeShareUrl({ overrides: fracOverrides, metric: 'averageDps', case: 'default', includeSupportVariants: false })
  assert.equal(fracUrl, '?v=2&asc=lich.nc.u66_7')
  const fracDecoded = decodeShareUrl(fracUrl, research)
  assert.equal(fracDecoded.error, undefined)
  assert.deepEqual(fracDecoded.state.overrides.ascendancy, fracOverrides.ascendancy)
  assert.equal(encodeShareUrl(fracDecoded.state), fracUrl)

  // Lossless high-precision uptime round-trips (no silent 6-decimal rounding or boundary collapse).
  for (const exactUptime of [0.123456789, 0.00000049, 0.99999951, 0.29, 1e-12, 1]) {
    const exactOverrides = {
      ...publicDefaultInputs,
      ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: exactUptime },
    }
    const encoded = encodeShareUrl({ overrides: exactOverrides, metric: 'averageDps', case: 'default', includeSupportVariants: false })
    const decoded = decodeShareUrl(encoded, research)
    assert.equal(decoded.error, undefined, `Exact uptime ${exactUptime} decodes cleanly (${encoded})`)
    assert.equal(decoded.state.overrides.ascendancy.necromantic_conduit_uptime, exactUptime, `Exact uptime ${exactUptime} round-trips losslessly`)
    assert.equal(encodeShareUrl(decoded.state), encoded, `Exact uptime ${exactUptime} re-encodes identically`)
  }

  // Huge negative exponents underflow cleanly to 0% while huge positive exponents stay rejected.
  const underflowDecoded = decodeShareUrl('?v=1&asc=lich.nc.u1e-9007199254740992', research)
  assert.equal(underflowDecoded.error, undefined)
  assert.deepEqual(underflowDecoded.state.overrides.ascendancy, { class: 'lich', necromantic_conduit: true })

  // Reject malformed, negative, out-of-range, duplicate, orphan, and cross-class tokens.
  for (const bad of [
    '?v=1&asc=lich.',
    '?v=1&asc=lich..nc',
    '?v=1&asc=lich.unknown',
    '?v=1&asc=lich.nc.nc',
    '?v=1&asc=lich.nc.u50.u80',
    '?v=1&asc=lich.bh.m100.m200',
    '?v=1&asc=lich.u80',
    '?v=1&asc=lich.m1200',
    '?v=1&asc=lich.nc.u-10',
    '?v=1&asc=lich.nc.u101',
    '?v=1&asc=lich.nc.u100000000000000001e-15',
    '?v=1&asc=lich.nc.u100_000000000000001',
    '?v=1&asc=lich.nc.u1e9007199254740992',
    '?v=1&asc=lich.nc.u',
    '?v=1&asc=lich.nc.u10_',
    '?v=1&asc=lich.nc.u_5',
    '?v=1&asc=lich.bh.m-100',
    '?v=1&asc=lich.bh.m50001',
    '?v=1&asc=lich.bh.m',
    '?v=1&asc=lich.bh.m10_5',
    '?v=1&asc=lich.dmg',
    '?v=1&asc=lich.life',
    '?v=1&asc=inf.nc',
    '?v=1&asc=inf.u80',
    '?v=1&asc=inf.bh',
    '?v=1&asc=inf.m1200',
    '?v=1&asc=inf.rts',
  ]) {
    const decoded = decodeShareUrl(bad, research)
    assert.equal(decoded.hasParams, true, `${bad}: recognized as share params`)
    assert.ok(decoded.error, `${bad}: expected validation error`)
    assert.ok(!decoded.error.includes(';'), `${bad}: error has no semicolons`)
  }
})

test('CLI minion-estimates.mjs outputs Lich Unholy Might summary and unscored Lich nodes cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'soe-lich-cli-'))
  try {
    const planningPath = join(dir, 'planning.json')
    writeFileSync(planningPath, JSON.stringify({
      spirit: 100,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'sniper' }])),
      ascendancy: {
        class: 'lich',
        necromantic_conduit: true,
        necromantic_conduit_uptime: 0.8,
        blackened_heart: true,
        max_mana: 1200,
        rupture_the_soul: true,
        incessant_cacophony: true,
      },
    }))
    const cliPath = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
    const out = execFileSync(process.execPath, [cliPath, '--planning', planningPath], { encoding: 'utf8' })
    assert.match(out, /Ascendancy: Lich · Unholy Might \+35\.52% Extra Chaos \(80% uptime · Blackened Heart \+48% mag at 1200 Mana\)\. Additive with Gain as Extra supports/)
    assert.match(out, /Unscored Lich nodes: Rupture the Soul.*23352.*Incessant Cacophony.*59/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
