import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { stringify } from 'yaml'
import {
  estimateAreaCadence,
  estimateDiscreteKillTime,
  estimateDiscreteKillTimeFromHits,
  formatExpectedHits,
  formatOverkillPercent,
} from './src/cadence-kill-time.ts'
import { calculateArmyHits, campaignTarget, summarizeArmyHits } from './src/minion-budget.ts'
import { monsterLifeAtLevel } from './src/monster-tables.ts'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'

const zero = [0, 0]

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
  enemy_level: 12,
  enemy_armour: campaignTarget(12).enemy_armour,
}

function syntheticHit({ damage, rate, critDamage = damage, critRate = 0, poison }) {
  const ncRange = Array.isArray(damage) ? damage : [damage, damage]
  const cRange = Array.isArray(critDamage) ? critDamage : [critDamage, critDamage]
  return {
    unit: 'Synthetic',
    component: 'Hit',
    packTargets: 1,
    freezeMultiplier: 1,
    ...(poison ? { poison } : {}),
    nonCritical: {
      raw: { physical: ncRange, cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: ncRange, cold: zero, fire: zero, lightning: zero },
      rate,
    },
    critical: {
      raw: { physical: cRange, cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: cRange, cold: zero, fire: zero, lightning: zero },
      rate: critRate,
    },
  }
}

test('analytical single-hit exactness: deterministic damage D every dt and extreme 1,000,000 damage / 600s example', () => {
  // Lucca's motivating example: 1,000,000 damage every 600 s vs Normal L12 (Life = 89).
  const normalL12 = monsterLifeAtLevel(12, 'normal')
  assert.equal(normalL12, 89)
  const mega = estimateDiscreteKillTimeFromHits([syntheticHit({ damage: 1_000_000, rate: 1 / 600 })], normalL12)
  assert.ok(Math.abs(mega.continuousDps - 1_000_000 / 600) <= 1e-9)
  assert.ok(Math.abs(mega.continuousSeconds - 89 / (1_000_000 / 600)) <= 1e-9)
  assert.equal(mega.discreteSeconds, 300)
  assert.equal(mega.firstHitDelaySeconds, 300)
  assert.equal(mega.expectedHits, 1)
  assert.equal(mega.expectedOverkillDamage, 1_000_000 - 89)
  assert.ok(Math.abs(mega.effectiveDpsAfterOverkill - 89 / 300) <= 1e-12)
  assert.ok(mega.overkillWastePercent > 99.99 && mega.overkillWastePercent < 100)
  assert.equal(formatOverkillPercent(mega.overkillWastePercent), '>99.9%')

  // General exact deterministic checks: k = ceil(H / D), overkill = k*D - H, time = dt/2 + (k-1)*dt.
  const cases = [
    { H: 89, D: 45, dt: 1, k: 2, overkill: 1 },
    { H: 90, D: 45, dt: 1, k: 2, overkill: 0 },
    { H: 91, D: 45, dt: 1, k: 3, overkill: 44 },
    { H: 1000, D: 333, dt: 2, k: 4, overkill: 332 },
  ]
  for (const c of cases) {
    const res = estimateDiscreteKillTimeFromHits([syntheticHit({ damage: c.D, rate: 1 / c.dt })], c.H)
    assert.equal(res.expectedHits, c.k, `hits for H=${c.H}, D=${c.D}`)
    assert.ok(Math.abs(res.expectedOverkillDamage - c.overkill) <= 1e-9, `overkill for H=${c.H}, D=${c.D}`)
    assert.ok(Math.abs(res.discreteSeconds - (c.dt / 2 + (c.k - 1) * c.dt)) <= 1e-9, `time for H=${c.H}, D=${c.D}`)
    assert.ok(Math.abs(res.effectiveDpsAfterOverkill - c.H / res.discreteSeconds) <= 1e-12)
    assert.ok(Math.abs(res.cadenceEfficiency - res.continuousSeconds / res.discreteSeconds) <= 1e-12)
  }

  // Equal continuous DPS comparison: 100 dmg every 1s vs 20 dmg every 0.2s on H = 89.
  const slowBig = estimateDiscreteKillTimeFromHits([syntheticHit({ damage: 100, rate: 1 })], 89)
  const fastSteady = estimateDiscreteKillTimeFromHits([syntheticHit({ damage: 20, rate: 5 })], 89)
  assert.equal(slowBig.continuousDps, fastSteady.continuousDps)
  // For H=110 (just over 1 big hit): slowBig needs 2 hits (1.5s, 90 overkill), fastSteady needs 6 hits (1.1s, 10 overkill).
  const slowBig110 = estimateDiscreteKillTimeFromHits([syntheticHit({ damage: 100, rate: 1 })], 110)
  const fastSteady110 = estimateDiscreteKillTimeFromHits([syntheticHit({ damage: 20, rate: 5 })], 110)
  assert.ok(fastSteady110.discreteSeconds < slowBig110.discreteSeconds, 'Faster steady stream kills faster than equal-DPS big hits when big hit overkills')
  assert.ok(fastSteady110.effectiveDpsAfterOverkill > slowBig110.effectiveDpsAfterOverkill)
  assert.ok(fastSteady110.overkillWastePercent < slowBig110.overkillWastePercent)
})

test('Frost Mage Rapid Casting I vs Controlled Destruction captures discrete cadence, crit variance, overkill, and Wald conservation', () => {
  const frostMage = supports => [{
    name: 'Skeletal Frost Mage',
    count: 1,
    base_spirit: [43, 43],
    role: 'Spell',
    damage_profile: 'mage_current',
    effective_level: 7,
    quality: 0,
    supports,
  }]

  for (const level of [12, 15]) {
    const rapid = estimateAreaCadence({ units: frostMage(['Rapid Casting I']), assumptions: baseAssumptions }, level)
    const controlled = estimateAreaCadence({ units: frostMage(['Controlled Destruction']), assumptions: baseAssumptions }, level)

    // Continuous DPS parity with calculateArmyHits / summarizeArmyHits.
    const rapidHits = calculateArmyHits(frostMage(['Rapid Casting I']), 1, { ...baseAssumptions, enemy_level: level, enemy_armour: campaignTarget(level).enemy_armour }, {})
    assert.ok(Math.abs(rapid.continuousDps - summarizeArmyHits(rapidHits).singleTarget) <= 1e-12)

    // Discrete kill time differs measurably from continuous Life / DPS on Normal campaign targets.
    assert.ok(rapid.byRarity.normal.discreteSeconds > rapid.byRarity.normal.continuousSeconds)
    assert.ok(controlled.byRarity.normal.discreteSeconds > controlled.byRarity.normal.continuousSeconds)
    assert.ok(rapid.byRarity.normal.overkillWastePercent > 5)
    assert.ok(controlled.byRarity.normal.overkillWastePercent > rapid.byRarity.normal.overkillWastePercent)
    assert.ok(rapid.byRarity.normal.firstHitDelaySeconds < controlled.byRarity.normal.firstHitDelaySeconds)
    assert.ok(rapid.byRarity.normal.discreteSeconds < controlled.byRarity.normal.discreteSeconds)
    assert.ok(rapid.byRarity.normal.effectiveDpsAfterOverkill > controlled.byRarity.normal.effectiveDpsAfterOverkill)

    // Exact Wald conservation identity across all rarities:
    // poisonDps * E[T] + E[Hits] * E[D] === H + E[Overkill].
    for (const est of [rapid, controlled]) {
      const meanHit = (est.continuousDps - est.poisonDps) / est.totalHitRate
      for (const rarity of ['normal', 'magic', 'rare', 'unique']) {
        const r = est.byRarity[rarity]
        const lhs = r.poisonDps * r.discreteSeconds + r.expectedHits * meanHit
        const rhs = r.targetLife + r.expectedOverkillDamage
        assert.ok(Math.abs(lhs - rhs) <= 1e-6 * Math.max(1, r.targetLife), `Wald identity holds for L${level} ${rarity}`)
      }
    }
  }
})

test('high-HP Generic Unique converges tightly toward continuous Life / DPS with near-zero overkill waste', () => {
  const units = [{
    name: 'Skeletal Frost Mage',
    count: 2,
    base_spirit: [43, 43],
    role: 'Spell',
    damage_profile: 'mage_current',
    effective_level: 7,
    quality: 0,
    supports: ['Rapid Casting I'],
  }]
  const est = estimateAreaCadence({ units, assumptions: baseAssumptions }, 45)
  const normal = est.byRarity.normal
  const unique = est.byRarity.unique
  assert.ok(unique.targetLife === monsterLifeAtLevel(45, 'unique'))
  assert.ok(unique.overkillWastePercent < normal.overkillWastePercent)
  assert.ok(unique.overkillWastePercent < 0.2, `High-HP Unique overkill waste shrinks toward 0% (got ${unique.overkillWastePercent}%)`)
  assert.ok(Math.abs(unique.discreteSeconds / unique.continuousSeconds - 1) < 0.002, 'High-HP Unique discrete time converges to continuous time')
  assert.ok(Math.abs(unique.cadenceEfficiency - 1) < 0.002)
})

test('continuous Poison DoT starts at first hit (never before hit 1), finishes cleanly between hits without overkill, and pure-Poison / zero-DPS Cleric edge cases stay finite', () => {
  // Analytical Poison + deterministic hit test:
  // Hit = 40 every 1s, Poison = 10/s (physical raw [50, 50] with mitigated [40, 40]: poison = 0.2 * 50 * 1 = 10 DPS).
  // Poison starts at the first hit (no Poison ticks during the initial firstWait = 0.5s):
  // Against H = 100: t=0.5s Hit1=40 (-> 60), 1 full cycle (1s Poison=10 + Hit2=40 -> 10 at t=1.5s),
  // then remaining 10 <= 10*1 finished by Poison in 1.0s -> total time 2.5s, 2 hits, 0 overkill!
  const hitWithPoison = {
    unit: 'Poisoner',
    component: 'Strike',
    packTargets: 1,
    freezeMultiplier: 1,
    poison: { chance: 1, duration: 4, perSecond: 0.2, mitigation: 1, packCapacity: 4 },
    nonCritical: {
      raw: { physical: [50, 50], cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: [40, 40], cold: zero, fire: zero, lightning: zero },
      rate: 1,
    },
    critical: {
      raw: { physical: zero, cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: zero, cold: zero, fire: zero, lightning: zero },
      rate: 0,
    },
  }
  const exactPoison = estimateDiscreteKillTimeFromHits([hitWithPoison], 100)
  assert.equal(exactPoison.poisonDps, 10)
  assert.equal(exactPoison.continuousDps, 50)
  assert.ok(Math.abs(exactPoison.discreteSeconds - 2.5) <= 1e-12)
  assert.equal(exactPoison.expectedHits, 2)
  assert.equal(exactPoison.expectedOverkillDamage, 0)
  assert.equal(exactPoison.overkillWastePercent, 0)
  // Wald conservation with Poison starting at first hit: E[Hits]*meanHit + poisonDps*(E[T] - firstWait) = H + E[Overkill].
  assert.ok(Math.abs(exactPoison.expectedHits * 40 + exactPoison.poisonDps * (exactPoison.discreteSeconds - exactPoison.firstHitDelaySeconds) - (100 + exactPoison.expectedOverkillDamage)) <= 1e-9)

  // Regression guard: Poison never kills a target before the first hit lands.
  // 40-damage hit every 10s carrying 3.2 Poison DPS against 10 Life: first hit lands at 5s and kills on hit 1 with 30 overkill.
  const slowPoisonHit = {
    unit: 'SlowPoisoner',
    component: 'Strike',
    packTargets: 1,
    freezeMultiplier: 1,
    poison: { chance: 1, duration: 4, perSecond: 0.2, mitigation: 1, packCapacity: 4 },
    nonCritical: {
      raw: { physical: [40, 40], cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: [40, 40], cold: zero, fire: zero, lightning: zero },
      rate: 0.1,
    },
    critical: {
      raw: { physical: zero, cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: zero, cold: zero, fire: zero, lightning: zero },
      rate: 0,
    },
  }
  const slowResult = estimateDiscreteKillTimeFromHits([slowPoisonHit], 10)
  assert.ok(Math.abs(slowResult.discreteSeconds - 5.0) <= 1e-12, 'Kill happens at first hit (5.0s), never pre-hit')
  assert.equal(slowResult.expectedHits, 1)
  assert.ok(Math.abs(slowResult.expectedOverkillDamage - 30) <= 1e-12)

  // Mixed range hit + Poison where Poison can finish the target between hits: verifies Wald conservation and 0 pre-hit Poison.
  const rangeHitWithPoison = {
    unit: 'RangePoisoner',
    component: 'Strike',
    packTargets: 1,
    freezeMultiplier: 1,
    poison: { chance: 1, duration: 4, perSecond: 0.2, mitigation: 1, packCapacity: 4 },
    nonCritical: {
      raw: { physical: [40, 60], cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: [30, 50], cold: zero, fire: zero, lightning: zero },
      rate: 1,
    },
    critical: {
      raw: { physical: zero, cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: zero, cold: zero, fire: zero, lightning: zero },
      rate: 0,
    },
  }
  const rangePoison = estimateDiscreteKillTimeFromHits([rangeHitWithPoison], 45)
  assert.ok(rangePoison.discreteSeconds >= 0.5, 'Range hit + Poison never kills before first hit at 0.5s')
  assert.ok(rangePoison.expectedHits > 1 && rangePoison.expectedHits < 1.5, 'Some rolls 1-shot, some finish by Poison between hit 1 and hit 2')
  assert.ok(
    Math.abs((rangePoison.expectedHits * 40 + rangePoison.poisonDps * (rangePoison.discreteSeconds - rangePoison.firstHitDelaySeconds)) - (45 + rangePoison.expectedOverkillDamage)) <= 0.15,
    'Wald conservation holds for mixed range hit + continuous Poison starting at hit 1',
  )

  // Pure Poison DoT (zero mitigated direct hit, positive pre-mitigation Phys + Chaos Poison):
  const purePoisonHit = {
    unit: 'PurePoison',
    component: 'Cloud',
    packTargets: 1,
    freezeMultiplier: 1,
    poison: { chance: 1, duration: 4, perSecond: 0.2, mitigation: 1, packCapacity: 4 },
    nonCritical: {
      raw: { physical: [100, 100], cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: zero, cold: zero, fire: zero, lightning: zero },
      rate: 1,
    },
    critical: {
      raw: { physical: zero, cold: zero, fire: zero, lightning: zero },
      mitigated: { physical: zero, cold: zero, fire: zero, lightning: zero },
      rate: 0,
    },
  }
  const purePoison = estimateDiscreteKillTimeFromHits([purePoisonHit], 100)
  assert.equal(purePoison.poisonDps, 20)
  assert.equal(purePoison.discreteSeconds, 5)
  assert.equal(purePoison.continuousSeconds, 5)
  assert.equal(purePoison.expectedHits, 0)
  assert.equal(purePoison.expectedOverkillDamage, 0)
  assert.equal(purePoison.overkillWastePercent, 0)
  assert.equal(purePoison.cadenceEfficiency, 1)
  assert.equal(formatExpectedHits(purePoison.expectedHits), '0 (DoT)')

  // Real Ravenous Swarm army (100% Poison on hit + Physical melee hits) vs same hits without Poison:
  const swarmWithPoison = [{
    name: 'Ravenous Swarm',
    count: 1,
    actors_per_count: 4,
    base_spirit: [30, 30],
    role: 'Melee',
    damage_profile: 'ravenous_swarm',
    effective_level: 10,
    quality: 0,
    supports: [],
    poison: { chance: 1 },
  }]
  const swarmNoPoison = [{ ...swarmWithPoison[0], poison: undefined }]
  const withP = estimateAreaCadence({ units: swarmWithPoison, assumptions: baseAssumptions }, 24)
  const withoutP = estimateAreaCadence({ units: swarmNoPoison, assumptions: baseAssumptions }, 24)
  assert.ok(withP.poisonDps > 0)
  assert.equal(withoutP.poisonDps, 0)
  assert.ok(withP.byRarity.normal.discreteSeconds < withoutP.byRarity.normal.discreteSeconds)
  assert.ok(withP.byRarity.normal.overkillWastePercent < withoutP.byRarity.normal.overkillWastePercent, 'Continuous Poison reduces overkill waste on Ravenous Swarm')

  // Zero-DPS Cleric-only army: null kill times, 0 effective DPS, zero NaN/Infinity.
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
  const clericCadence = estimateAreaCadence({ units: clericOnly, assumptions: baseAssumptions }, 24)
  assert.equal(clericCadence.continuousDps, 0)
  for (const rarity of ['normal', 'magic', 'rare', 'unique']) {
    const r = clericCadence.byRarity[rarity]
    assert.equal(r.continuousSeconds, null)
    assert.equal(r.discreteSeconds, null)
    assert.equal(r.effectiveDpsAfterOverkill, 0)
    assert.equal(r.cadenceEfficiency, null)
    assert.equal(r.expectedHits, null)
    assert.equal(r.expectedOverkillDamage, null)
    assert.equal(r.overkillWastePercent, null)
    assert.equal(r.firstHitDelaySeconds, null)
  }
  assert.equal(formatExpectedHits(null), '—')
  assert.equal(formatOverkillPercent(null), '—')

  // Validation rejects non-positive or non-finite target Life.
  assert.throws(() => estimateDiscreteKillTime({ units: swarmWithPoison, assumptions: baseAssumptions }, 0))
  assert.throws(() => estimateDiscreteKillTime({ units: swarmWithPoison, assumptions: baseAssumptions }, -10))
  assert.throws(() => estimateDiscreteKillTime({ units: swarmWithPoison, assumptions: baseAssumptions }, NaN))
})

test('multi-unit army plumbing (Armour, Resistances, Sceptre mods, Shock, Armour Break), determinism, and CLI --area-levels output', t => {
  const mixedArmy = [
    { name: 'Skeletal Sniper', count: 2, base_spirit: [33, 33], role: 'Ranged', damage_profile: 'sniper', effective_level: 10, quality: 0, supports: ['Heft'] },
    { name: 'Skeletal Storm Mage', count: 1, base_spirit: [43, 43], role: 'Spell', damage_profile: 'storm_mage', effective_level: 10, quality: 0, supports: ['Rapid Casting I'] },
  ]
  const run1 = estimateAreaCadence({ units: mixedArmy, assumptions: baseAssumptions }, 25)
  const run2 = estimateAreaCadence({ units: mixedArmy, assumptions: baseAssumptions }, 25)
  assert.deepEqual(run1, run2, 'Discrete-hit cadence calculation is 100% deterministic')

  const shocked = estimateAreaCadence({ units: mixedArmy, assumptions: { ...baseAssumptions, shock_uptime: 0.5 } }, 25)
  assert.ok(shocked.byRarity.rare.discreteSeconds < run1.byRarity.rare.discreteSeconds, 'Shock shortens discrete kill time')

  const sceptreBoosted = estimateAreaCadence({
    units: mixedArmy,
    assumptions: { ...baseAssumptions, sceptre_mods: { ally_damage_percent: 40, ally_attack_speed_percent: 20, ally_cast_speed_percent: 20 } },
  }, 25)
  assert.ok(sceptreBoosted.byRarity.normal.discreteSeconds < run1.byRarity.normal.discreteSeconds, 'Sceptre ally damage and speed shorten discrete kill time')

  // Higher area-level Armour reduces Physical Sniper continuous and discrete effective DPS.
  const physOnly = [mixedArmy[0]]
  const lowArmour = estimateAreaCadence({ units: physOnly, assumptions: baseAssumptions }, 10)
  const highArmour = estimateAreaCadence({ units: physOnly, assumptions: baseAssumptions }, 80)
  assert.ok(highArmour.enemyArmour > lowArmour.enemyArmour)
  assert.ok(highArmour.continuousDps < lowArmour.continuousDps)

  // Ravenous Swarm Armour Break boosts Physical Sniper discrete kill time at L25.
  const withSwarm = [
    ...physOnly,
    { name: 'Ravenous Swarm', count: 1, actors_per_count: 4, base_spirit: [30, 30], role: 'Melee', damage_profile: 'ravenous_swarm', effective_level: 10, quality: 0, supports: [], poison: { chance: 1 } },
  ]
  const brokenArmour = estimateAreaCadence({ units: withSwarm, assumptions: { ...baseAssumptions, armour_break_uptime: 1 } }, 25)
  const unbrokenArmour = estimateAreaCadence({ units: withSwarm, assumptions: { ...baseAssumptions, armour_break_uptime: 0 } }, 25)
  assert.ok(brokenArmour.byRarity.rare.discreteSeconds < unbrokenArmour.byRarity.rare.discreteSeconds, 'Armour Break shortens discrete kill time')

  // CLI --area-levels includes discrete-hit cadence + effective DPS, while default CLI output omits it.
  const research = loadResolvedMinionCatalog()
  const dir = mkdtempSync(join(tmpdir(), 'pos-cadence-cli-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const planPath = join(dir, 'plan.yml')
  writeFileSync(planPath, stringify({
    spirit: 100,
    effective_level: 7,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'frost-mage' }])),
  }))
  const cli = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
  const defaultOut = execFileSync(process.execPath, [cli, '--planning', planPath], { encoding: 'utf8' })
  assert.doesNotMatch(defaultOut, /Discrete-hit cadence/)
  const areaOut = execFileSync(process.execPath, [cli, '--planning', planPath, '--area-levels'], { encoding: 'utf8' })
  assert.match(areaOut, /#1 Discrete-hit cadence at L24 \(steady-state staggered arrival, uniform hit rolls, continuous Poison DoT\): Normal /)
  assert.match(areaOut, /eff DPS/)
  assert.match(areaOut, /Normal discrete/)
  assert.match(areaOut, /Rare discrete/)
})

test('estimateAreaCadence and estimateDiscreteKillTime honour optional overrideArmour on active level while keeping table Armour by default', () => {
  const research = loadResolvedMinionCatalog()
  const journal = createDefaultPlanningJournal()
  const sniperComparison = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 10,
      target: { level: 38, armour: 5000 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' }])),
    },
  })
  const topSniper = sniperComparison.rows[0]
  assert.ok(topSniper)

  const overrideCad = estimateAreaCadence(
    {
      units: topSniper.candidate.units,
      assumptions: sniperComparison.assumptions,
      extraShield: sniperComparison.snapshot.resources.extraShield,
      overrideArmour: 5000,
    },
    38,
  )
  assert.equal(overrideCad.level, 38)
  assert.equal(overrideCad.enemyArmour, 5000)
  assert.equal(overrideCad.armourSource, 'override')
  assert.ok(Math.abs(overrideCad.continuousDps - topSniper.candidate.metrics.damage.singleTarget) <= 1e-12, 'Override cadence continuousDps matches ranked card Boss DPS')

  const tableL38Cad = estimateAreaCadence(
    { units: topSniper.candidate.units, assumptions: sniperComparison.assumptions },
    38,
  )
  assert.equal(tableL38Cad.enemyArmour, campaignTarget(38).enemy_armour)
  assert.equal(tableL38Cad.armourSource, 'table')
  assert.ok(overrideCad.byRarity.rare.discreteSeconds > tableL38Cad.byRarity.rare.discreteSeconds, '5,000 override Armour slows Physical Sniper discrete Rare kill vs L38 table Armour')

  const l39Cad = estimateAreaCadence({ units: topSniper.candidate.units, assumptions: sniperComparison.assumptions }, 39)
  const l40Cad = estimateAreaCadence({ units: topSniper.candidate.units, assumptions: sniperComparison.assumptions }, 40)
  assert.equal(l39Cad.enemyArmour, campaignTarget(39).enemy_armour)
  assert.equal(l39Cad.armourSource, 'table')
  assert.equal(l40Cad.enemyArmour, campaignTarget(40).enemy_armour)
  assert.equal(l40Cad.armourSource, 'table')

  const directKill = estimateDiscreteKillTime(
    { units: topSniper.candidate.units, assumptions: sniperComparison.assumptions, overrideArmour: 5000 },
    monsterLifeAtLevel(38, 'rare'),
    38,
  )
  assert.deepEqual(directKill, overrideCad.byRarity.rare)

  // Armour-Breaking Ravenous Swarm + Physical Sniper honours overrideArmour: 5000 identically to ranked card Boss DPS.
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
  const swarmOverrideCad = estimateAreaCadence(
    {
      units: topSwarmSniper.candidate.units,
      assumptions: swarmSniperComparison.assumptions,
      extraShield: swarmSniperComparison.snapshot.resources.extraShield,
      overrideArmour: 5000,
    },
    38,
  )
  assert.equal(swarmOverrideCad.enemyArmour, 5000)
  assert.equal(swarmOverrideCad.armourSource, 'override')
  assert.ok(Math.abs(swarmOverrideCad.continuousDps - topSwarmSniper.candidate.metrics.damage.singleTarget) <= 1e-12)

  // overrideArmour: 0 works and invalid overrideArmour throws.
  const zeroCad = estimateAreaCadence({ units: topSniper.candidate.units, assumptions: sniperComparison.assumptions, overrideArmour: 0 }, 38)
  assert.equal(zeroCad.enemyArmour, 0)
  assert.equal(zeroCad.armourSource, 'override')
  assert.ok(zeroCad.byRarity.rare.discreteSeconds < tableL38Cad.byRarity.rare.discreteSeconds)
  for (const bad of [-5, NaN, Infinity]) {
    assert.throws(() => estimateAreaCadence({ units: topSniper.candidate.units, assumptions: sniperComparison.assumptions, overrideArmour: bad }, 38))
  }
})
