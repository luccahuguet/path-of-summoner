import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { evaluateAreaLevel, summarizeRareKillHorizon } from './src/area-power.ts'
import { estimateAreaCadence } from './src/cadence-kill-time.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import {
  calculateArmyArmourBreak,
  calculateArmyHits,
  calculateArmyMetrics,
  calculateFirstFreeze,
  calculateFreezeControl,
  calculateRampedFirstFreeze,
  computeRageRamp,
  defaultArmourBreakHorizonSeconds,
  defaultRageMode,
  minionActionTiming,
  rageBaseMaximum,
  rageDamageMorePerStack,
  rageDecayDelaySeconds,
  rageDecayPerSecond,
  rageGainIcdSeconds,
  rageSupportSpec,
  scoreArmyMetrics,
  validateRageMode,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { defaultPublicJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { compareCodeUnits, searchRegularMinions, totalSupportGems } from './src/minion-search.ts'
import { compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { exportLineupToPobCode, importPobCode } from './src/pob-code.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'

const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const catalog = research.planning_catalog
const near = (a, b, label = '', tol = 1e-9) =>
  assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${label}: expected ${b}, got ${a}`)

const unitFixture = (profile, supports = [], extra = {}) => ({
  name: profile,
  count: 1,
  base_spirit: [30, 30],
  role: 'Rage ramp test',
  damage_profile: profile,
  effective_level: 10,
  quality: 0,
  supports,
  impact_radius_units: null,
  ...extra,
})

test('Pinned 1.0.0.1 Rage constants and computeRageRamp hand-checked math, parameterization, ICD, decay, continuity, and validation', () => {
  assert.equal(rageBaseMaximum, 30)
  assert.equal(rageDecayDelaySeconds, 4)
  assert.equal(rageDecayPerSecond, 5)
  assert.equal(rageDamageMorePerStack, 0.01)
  assert.equal(rageGainIcdSeconds, 0.5)
  assert.equal(defaultRageMode, 'ramped')
  assert.equal(defaultArmourBreakHorizonSeconds, 15)

  for (const bad of ['fast', '', null, 123]) {
    assert.throws(() => validateRageMode(bad), /Rage mode must be ramped or steady/)
  }
  assert.throws(() => computeRageRamp({ ragePerHit: -1, effectiveHitRatePerActor: 0.5, horizonSeconds: 15 }), /Rage per hit/)
  assert.throws(() => computeRageRamp({ ragePerHit: 3, maxRage: -1, effectiveHitRatePerActor: 0.5, horizonSeconds: 15 }), /Maximum Rage/)
  assert.throws(() => computeRageRamp({ ragePerHit: 3, effectiveHitRatePerActor: -0.1, horizonSeconds: 15 }), /Effective hit rate/)
  assert.throws(() => computeRageRamp({ ragePerHit: 3, effectiveHitRatePerActor: 0.5, horizonSeconds: -1 }), /Rage horizon/)

  // Steady mode always returns maxRage and ×1.30 immediately.
  const steady = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5, horizonSeconds: 15, mode: 'steady' })
  assert.equal(steady.steadyState, true)
  assert.equal(steady.averageRage, 30)
  assert.equal(steady.damageMultiplier, 1.3)
  assert.equal(steady.timeToMaxSeconds, 0)

  // Zero rate or zero horizon gives 0 Rage and ×1.00.
  const zeroRate = computeRageRamp({ ragePerHit: 3, effectiveHitRatePerActor: 0, horizonSeconds: 15 })
  assert.equal(zeroRate.averageRage, 0)
  assert.equal(zeroRate.damageMultiplier, 1)
  assert.equal(zeroRate.timeToMaxSeconds, null)

  // Skeletal Warrior at 50% melee uptime: base 1.0 s -> rate 0.5/s, dt = 2.0 s, N = 7.5 hits in 15 s.
  // Hits k = 0..6 see [0, 3, 6, 9, 12, 15, 18] (sum 63), fractional 0.5 of hit 7 sees 21 -> +10.5 = 73.5.
  // averageRage = 73.5 / 7.5 = 9.8, damageMultiplier = 1.098, caps after hit 9 -> 10 * 2.0 = 20.0 s.
  const warrior15 = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5, horizonSeconds: 15 })
  assert.equal(warrior15.steadyState, false)
  near(warrior15.expectedHits, 7.5, 'Warrior 15s expected hits')
  near(warrior15.averageRage, 9.8, 'Warrior 15s average Rage')
  near(warrior15.damageMultiplier, 1.098, 'Warrior 15s damage multiplier')
  near(warrior15.timeToMaxSeconds, 20, 'Warrior timeToMaxSeconds')
  assert.equal(warrior15.decayActive, false)
  assert.equal(warrior15.icdLimited, false)

  // Ravenous Swarm at 50% melee uptime: base 0.7 s -> rate 0.5/0.7, dt = 1.4 s, N = 15/1.4 = 10.714285714...
  // Hits k = 0..9 see [0, 3, ..., 27] (sum 135), fractional (15/1.4 - 10) = 5/7 of hit 10 sees 30 -> +150/7.
  // averageRage = (135 + 150/7) / (15/1.4) = (1095/7) / (75/7) = 14.6, timeToMaxSeconds = 14.0 s.
  const swarm15 = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5 / 0.7, horizonSeconds: 15 })
  near(swarm15.averageRage, 14.6, 'Ravenous Swarm 15s average Rage')
  near(swarm15.damageMultiplier, 1.146, 'Ravenous Swarm 15s damage multiplier')
  near(swarm15.timeToMaxSeconds, 14.0, 'Ravenous Swarm timeToMaxSeconds')

  // Gargantuan Wasp at 50% melee uptime: base 1.755 s -> dt = 3.51 s (< 4 s decay delay -> zero decay).
  const wasp15 = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5 / 1.755, horizonSeconds: 15 })
  assert.equal(wasp15.decayActive, false)
  near(wasp15.timeToMaxSeconds, 35.1, 'Wasp timeToMaxSeconds')
  assert.ok(wasp15.averageRage > 0 && wasp15.averageRage < warrior15.averageRage)

  // Parameterized Rage II preview (5 Rage/hit, 30 maxRage -> 6 hits to cap): strictly beats Rage I on finite horizons.
  const rageII15 = computeRageRamp({ ragePerHit: 5, maxRage: 30, effectiveHitRatePerActor: 0.5, horizonSeconds: 15 })
  // Hits k = 0..5 see [0, 5, 10, 15, 20, 25] (sum 75), hit 6 sees 30, 0.5 of hit 7 sees 30 -> 75 + 30 + 15 = 120 / 7.5 = 16.0.
  near(rageII15.averageRage, 16.0, 'Rage II (5/hit) Warrior 15s average Rage')
  near(rageII15.timeToMaxSeconds, 12.0, 'Rage II (5/hit) Warrior timeToMaxSeconds')
  assert.ok(rageII15.damageMultiplier > warrior15.damageMultiplier, '5 Rage/hit strictly beats 3 Rage/hit on 15s horizon')

  // Continuity and strict monotonicity in horizonSeconds (when rate > 0 and below decay stall).
  let prevAvg = -1
  for (let h = 1; h <= 60; h += 0.5) {
    const r = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5, horizonSeconds: h })
    assert.ok(r.averageRage >= prevAvg - 1e-12, `Monotone averageRage at horizon ${h}s`)
    prevAvg = r.averageRage
  }
  const h5 = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5, horizonSeconds: 5 })
  const h30 = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5, horizonSeconds: 30 })
  const h300 = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5, horizonSeconds: 300 })
  assert.ok(h5.averageRage < warrior15.averageRage && warrior15.averageRage < h30.averageRage && h30.averageRage < h300.averageRage && h300.averageRage < 30)

  // 0.5 s ICD limiting: at 2.5 hits/s (dt = 0.4 s < 0.5 s), hit 0 gains (t=0), hit 1 (t=0.4) skipped, hit 2 (t=0.8) gains, etc.
  // Over 4 hits (1.6 s): rageAtHit = [0, 3, 3, 6], avg = 12 / 4 = 3.0.
  const icdTest = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 2.5, horizonSeconds: 1.6 })
  assert.equal(icdTest.icdLimited, true)
  near(icdTest.averageRage, 3.0, '0.5 s ICD skips every second gain at 2.5 hits/s')
  // Reaching 30 takes 10 gain events at k = 0, 2, 4, ..., 18 -> timeToMaxSeconds = 19 * 0.4 = 7.6 s.
  near(icdTest.timeToMaxSeconds, 7.6, 'ICD-limited timeToMaxSeconds')

  // Crossing the 0.5 s ICD is non-monotone in hit rate: 2.000 -> 2.001 hits/s over 15 s drops avg Rage and relative DPS.
  const atIcdEdge = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 2.0, horizonSeconds: 15 })
  const pastIcdEdge = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 2.001, horizonSeconds: 15 })
  near(atIcdEdge.averageRage, 24.5, '2.000 hits/s over 15 s average Rage')
  near(2.0 * atIcdEdge.damageMultiplier, 2.49, '2.000 hits/s relative DPS')
  assert.ok(pastIcdEdge.averageRage < 20.01 && pastIcdEdge.averageRage > 20.0, '2.001 hits/s drops average Rage to ~20.0')
  assert.ok(2.001 * pastIcdEdge.damageMultiplier < 2.0 * atIcdEdge.damageMultiplier, 'Crossing 0.5 s ICD lowers relative DPS')

  // Decay at low uptime: dt = 4.2 s -> decayPerGap = 5 * 0.2 = 1 Rage lost before each subsequent hit.
  // Net +2 Rage/hit after hit 0: hit 0 sees 0 -> gains 3; hit 1 decays to 2 -> gains 3 (5); hit 2 decays to 4 -> gains 3 (7)...
  // Over 3 hits (12.6 s): rageAtHit = [0, 2, 4], avg = 2.0.
  const partialDecay = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 1 / 4.2, horizonSeconds: 12.6 })
  assert.equal(partialDecay.decayActive, true)
  near(partialDecay.averageRage, 2.0, 'Partial decay (dt = 4.2s) average Rage over 3 hits')
  assert.ok(partialDecay.timeToMaxSeconds !== null && partialDecay.timeToMaxSeconds > 40)

  // Heavy decay stall: dt = 5.0 s -> decayPerGap = 5 >= 3, so every hit decays back to 0 before landing and never caps.
  const stalled = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.2, horizonSeconds: 30 })
  assert.equal(stalled.decayActive, true)
  assert.equal(stalled.averageRage, 0)
  assert.equal(stalled.damageMultiplier, 1)
  assert.equal(stalled.timeToMaxSeconds, null)
})

test('Per-actor independent Rage pools, attack speed synergy, Poison/Corrosion synergy, and Reaver caveat', () => {
  const baseAssump = {
    ...research.damage_assumptions,
    shock_uptime: 0,
    warrior_attack_uptime: 0.5,
    enemy_armour: 500,
    enemy_cold_resistance: 30,
    enemy_fire_resistance: 30,
    enemy_lightning_resistance: 30,
    enemy_chaos_resistance: 0,
    armour_break_horizon_seconds: 15,
  }

  // Multi-actor groups ramp identically per actor (never multiplied by actor count).
  for (const [profile, lowActors, highActors] of [
    ['ravenous_swarm', 1, 5],
    ['wolf_pack', 1, 5],
    ['hound', 1, 3],
  ]) {
    const oneActor = calculateArmyHits([unitFixture(profile, ['Rage I'], { actors_per_count: lowActors })], 10, baseAssump, {})[0]
    const manyActors = calculateArmyHits([unitFixture(profile, ['Rage I'], { actors_per_count: highActors })], 10, baseAssump, {})[0]
    assert.deepEqual(manyActors.rageRamp, oneActor.rageRamp, `${profile} ramps per actor independently of actor count`)
    const ratio = highActors / lowActors
    near(manyActors.nonCritical.rate, oneActor.nonCritical.rate * ratio, `${profile} hit rate scales with actor count`)
    near(manyActors.nonCritical.raw.physical[0], oneActor.nonCritical.raw.physical[0], `${profile} per-hit raw damage is independent of actor count`)
  }

  // Attack speed modifiers directly change ramped Rage multiplier (Rapid Attacks I/II, Heavy Swing, Sceptre AS).
  const wBase = calculateArmyHits([unitFixture('warrior', ['Rage I'])], 10, baseAssump, {})[0].rageRamp
  const wHeavy = calculateArmyHits([unitFixture('warrior', ['Rage I', 'Heavy Swing'])], 10, baseAssump, {})[0].rageRamp
  const wRapidI = calculateArmyHits([unitFixture('warrior', ['Rage I', 'Rapid Attacks I'])], 10, baseAssump, {})[0].rageRamp
  const wRapidII = calculateArmyHits([unitFixture('warrior', ['Rage I', 'Rapid Attacks II'])], 10, baseAssump, {})[0].rageRamp
  const wSceptre = calculateArmyHits([unitFixture('warrior', ['Rage I'])], 10, { ...baseAssump, sceptre_mods: { ally_attack_speed_percent: 25 } }, {})[0].rageRamp
  assert.ok(wHeavy.averageRage < wBase.averageRage, 'Heavy Swing (-10% speed) lowers ramped average Rage')
  assert.ok(wBase.averageRage < wRapidI.averageRage, 'Rapid Attacks I (+15% speed) raises ramped average Rage')
  assert.ok(wRapidI.averageRage < wRapidII.averageRage, 'Rapid Attacks II (+20% speed) raises ramped average Rage above Tier I')
  assert.ok(wRapidII.averageRage < wSceptre.averageRage, 'Sceptre +25% ally Attack Speed raises ramped average Rage further')

  // In steady mode, speed does NOT change Rage damageMultiplier (always 1.30).
  const wSteadyHeavy = calculateArmyHits([unitFixture('warrior', ['Rage I', 'Heavy Swing'])], 10, { ...baseAssump, rage_mode: 'steady' }, {})[0]
  assert.equal(wSteadyHeavy.rageRamp, undefined, 'Steady mode does not attach ramped rageRamp')

  // Poison + Corrosion Armour Break synergy: Ravenous Swarm with Corrosion + Rage I scales Poison and Corrosion break by ramped Rage.
  const swarmPlain = unitFixture('ravenous_swarm', ['Corrosion'], { actors_per_count: 4, poison: { chance: 1 } })
  const swarmRaged = unitFixture('ravenous_swarm', ['Corrosion', 'Rage I'], { actors_per_count: 4, poison: { chance: 1 } })
  const abPlain = calculateArmyArmourBreak([swarmPlain], 10, baseAssump, {})
  const abRamped = calculateArmyArmourBreak([swarmRaged], 10, baseAssump, {})
  const abSteady = calculateArmyArmourBreak([swarmRaged], 10, { ...baseAssump, rage_mode: 'steady' }, {})
  const expectedSwarmMult = computeRageRamp({ ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5 / 0.7, horizonSeconds: 15 }).damageMultiplier
  near(abRamped.byUnit[0].corrosionBreakPerSecond, abPlain.byUnit[0].corrosionBreakPerSecond * expectedSwarmMult, 'Corrosion break rate uses ramped Rage multiplier')
  near(abSteady.byUnit[0].corrosionBreakPerSecond, abPlain.byUnit[0].corrosionBreakPerSecond * 1.3, 'Steady mode Corrosion break rate uses ×1.30')
  assert.ok(abRamped.uptime > abPlain.uptime && abRamped.uptime < abSteady.uptime, 'Derived Armour Break uptime orders plain < ramped Rage < steady Rage')
})

test('First Freeze with ramped Rage starts at 0 Rage on hit 1 and matches exact piecewise buildup integral', () => {
  const baseAssump = {
    ...research.damage_assumptions,
    shock_uptime: 0,
    warrior_attack_uptime: 0.5,
    ranged_firing_uptime: 1,
    enemy_armour: 0,
    enemy_cold_resistance: 0,
    freeze_threshold: 1000,
    pack_freeze_threshold: 250,
    armour_break_horizon_seconds: 15,
  }
  const warriorCold = unitFixture('warrior', ['Cold Attunement'])
  const warriorColdRage = unitFixture('warrior', ['Cold Attunement', 'Rage I'])
  const unragedMetrics = calculateArmyMetrics([warriorCold], 10, baseAssump, {})
  const rampedMetrics = calculateArmyMetrics([warriorColdRage], 10, baseAssump, {})
  const steadyMetrics = calculateArmyMetrics([warriorColdRage], 10, { ...baseAssump, rage_mode: 'steady' }, {})

  const unragedFreeze = calculateFreezeControl(unragedMetrics, baseAssump).singleTarget.firstFreeze
  const rampedFreeze = calculateFreezeControl(rampedMetrics, baseAssump).singleTarget.firstFreeze
  const steadyFreeze = calculateFreezeControl(steadyMetrics, baseAssump).singleTarget.firstFreeze

  // Verify ramped First Freeze sits strictly between steady (fastest) and unraged (slowest).
  assert.ok(steadyFreeze.seconds < rampedFreeze.seconds && rampedFreeze.seconds < unragedFreeze.seconds, `steady (${steadyFreeze.seconds}) < ramped (${rampedFreeze.seconds}) < unraged (${unragedFreeze.seconds})`)

  // Independently verify exact piecewise integral for single Warrior (dt = 2.0 s, unraged Cold rate R):
  const R = unragedMetrics.freezePressure.singleTarget
  const targetCold = 1000 / 2.1
  let acc = 0
  let expectedSeconds = null
  for (let k = 0; k < 50; k++) {
    const rage = Math.min(30, k * 3)
    const slope = R * (1 + rage / 100)
    const dt = 2.0
    if (acc + slope * dt >= targetCold) {
      expectedSeconds = k * dt + (targetCold - acc) / slope
      break
    }
    acc += slope * dt
  }
  near(rampedFreeze.seconds, expectedSeconds, 'Single ramped-Rage First Freeze matches exact piecewise integral')

  // When threshold is small enough to freeze during hit 1 (t <= dt = 2.0 s), ramped First Freeze equals unraged (0 Rage on hit 1).
  const tinyTarget = { ...baseAssump, freeze_threshold: 5 }
  const tinyUnraged = calculateFreezeControl(unragedMetrics, tinyTarget).singleTarget.firstFreeze
  const tinyRamped = calculateFreezeControl(rampedMetrics, tinyTarget).singleTarget.firstFreeze
  const tinySteady = calculateFreezeControl(steadyMetrics, tinyTarget).singleTarget.firstFreeze
  assert.ok(tinyUnraged.seconds < 2.0)
  near(tinyRamped.seconds, tinyUnraged.seconds, 'First Freeze before hit 2 starts at 0 Rage (equals unraged, slower than steady)')
  assert.ok(tinySteady.seconds < tinyRamped.seconds)

  // Mixed army (non-Rage Frost Mage + ramped-Rage Warrior with Cold Attunement): matches direct calculateRampedFirstFreeze.
  const frostMage = { name: 'Skeletal Frost Mage', count: 1, base_spirit: [43, 43], role: 'test', damage_profile: 'mage_current', effective_level: 10, quality: 0, supports: ['Cold Attunement'], impact_radius_units: 8 }
  const mixedMetrics = calculateArmyMetrics([frostMage, warriorColdRage], 10, baseAssump, {})
  const mageOnlyMetrics = calculateArmyMetrics([frostMage], 10, baseAssump, {})
  const mixedFreeze = calculateFreezeControl(mixedMetrics, baseAssump).singleTarget.firstFreeze
  const directMixed = calculateRampedFirstFreeze(
    mageOnlyMetrics.freezePressure.singleTarget,
    [{ unragedRate: R, ragePerHit: 3, maxRage: 30, effectiveHitRatePerActor: 0.5, icdSeconds: 0.5, decayDelaySeconds: 4, decayPerSecond: 5 }],
    1000,
  )
  near(mixedFreeze.seconds, directMixed.seconds, 'Mixed Frost Mage + ramped-Rage Warrior First Freeze matches exact piecewise solver')
  const naiveConstant = calculateFirstFreeze(mixedMetrics.freezePressure.singleTarget, 1000)
  assert.notEqual(Math.round(mixedFreeze.seconds * 10000), Math.round(naiveConstant.seconds * 10000), 'Mixed First Freeze uses true ramp from t=0 rather than horizon-baked constant rate')
})

test('Exact search matches independent brute-force oracle in ramped (5s/15s/30s, speed, ICD, Freeze, Armour Break, full/partial) and steady modes', () => {
  const oracleCases = [
    {
      label: 'ramped 5s · Warrior + Frost Mage (Freeze + speed + Heavy Swing + Rage I)',
      spirit: 70,
      level: 10,
      sockets: 2,
      full: false,
      groups: ['warrior', 'frost-mage'],
      supports: ['Rage I', 'Rapid Attacks I', 'Rapid Attacks II', 'Heavy Swing', 'Cold Attunement', 'Brutality I'],
      combat: { shock_uptime: 0, armour_break_horizon_seconds: 5, rage_mode: 'ramped' },
    },
    {
      label: 'ramped 15s · Ravenous Swarm + Warrior + Corrosion + Armour Demolisher I + Rage I',
      spirit: 75,
      level: 10,
      sockets: 2,
      full: false,
      groups: ['ravenous-swarm', 'warrior'],
      supports: ['Rage I', 'Rapid Attacks I', 'Heavy Swing', 'Brutality I', 'Corrosion', 'Armour Demolisher I'],
      combat: { shock_uptime: 0, armour_break_horizon_seconds: 15, rage_mode: 'ramped' },
      target: { armour: 400 },
    },
    {
      label: 'ramped 30s · require_full_supports = true + Cold Attunement Freeze',
      spirit: 70,
      level: 10,
      sockets: 2,
      full: true,
      groups: ['warrior', 'frost-mage'],
      supports: ['Rage I', 'Rapid Attacks II', 'Heavy Swing', 'Cold Attunement', 'Brutality I'],
      combat: { shock_uptime: 0, armour_break_horizon_seconds: 30, rage_mode: 'ramped' },
    },
    {
      label: 'ramped 3s · high sceptre Attack Speed crossing 0.5 s ICD (Rapid Attacks I vs II non-monotonicity!)',
      spirit: 60,
      level: 10,
      sockets: 2,
      full: false,
      groups: ['ravenous-swarm'],
      supports: ['Rage I', 'Rapid Attacks I', 'Rapid Attacks II', 'Brutality I'],
      sceptre_mods: { ally_attack_speed_percent: 30 },
      combat: { shock_uptime: 0, warrior_attack_uptime: 1, armour_break_horizon_seconds: 3, rage_mode: 'ramped' },
    },
    {
      label: 'ramped 15s · Target Life (enemy_life) + ramped First Freeze + Cold Attunement + Rage I',
      spirit: 75,
      level: 10,
      sockets: 2,
      full: false,
      groups: ['warrior', 'frost-mage'],
      supports: ['Rage I', 'Rapid Attacks I', 'Heavy Swing', 'Cold Attunement', 'Brutality I'],
      combat: { shock_uptime: 0, armour_break_horizon_seconds: 15, rage_mode: 'ramped' },
      target: { life: 250, freeze_threshold: 150 },
      assertEnemyLifeClipsWindow: true,
    },
    {
      label: 'steady mode · Warrior + Ravenous Swarm + Frost Mage',
      spirit: 75,
      level: 10,
      sockets: 2,
      full: false,
      groups: ['warrior', 'ravenous-swarm', 'frost-mage'],
      supports: ['Rage I', 'Rapid Attacks I', 'Heavy Swing', 'Cold Attunement', 'Brutality I', 'Corrosion'],
      combat: { shock_uptime: 0, armour_break_horizon_seconds: 15, rage_mode: 'steady' },
      target: { armour: 400 },
    },
  ]

  // First confirm the ICD case actually crosses 0.5 s ICD with Rapid Attacks II so Rapid Attacks I beats or competes non-trivially.
  const swarmIcdRateII = minionActionTiming('ravenous_swarm', ['Rapid Attacks II'], { ally_attack_speed_percent: 30 }).rate
  const swarmIcdRateI = minionActionTiming('ravenous_swarm', ['Rapid Attacks I'], { ally_attack_speed_percent: 30 }).rate
  assert.ok(swarmIcdRateII > 2.0 && swarmIcdRateI > 2.0, 'ICD test case crosses 2.0 hits/s (> 1 / 0.5 s)')

  for (const cfg of oracleCases) {
    const overrides = {
      spirit: cfg.spirit,
      effective_level: cfg.level,
      support_sockets: cfg.sockets,
      require_full_supports: cfg.full,
      free_warriors_from_sceptre: 0,
      ...(cfg.sceptre_mods ? { sceptre_mods: cfg.sceptre_mods } : {}),
      ...(cfg.target ? { target: cfg.target } : {}),
      combat: cfg.combat,
      groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: cfg.groups.includes(s.id) }])),
      excluded_supports: catalog.supports.map(s => s.name).filter(name => !cfg.supports.includes(name)),
    }
    const fast = compareMinionOptions(journal, research, { metric: 'averageDps', objective: 'balanced', overrides })
    const prepared = prepareMinionComparison(journal, research, { metric: 'averageDps', objective: 'balanced', overrides })

    // Exhaustive brute-force oracle over the exact same regular domain (no Muster in pool).
    const all = []
    searchRegularMinions(prepared.snapshot, prepared.assumptions, { allowedSupports: cfg.supports }, c => {
      if (c.allocations.length === 0) return
      if (cfg.full && !c.allocations.every(a => a.supports.length === cfg.sockets)) return
      const direct = calculateArmyMetrics(c.units, 1, prepared.assumptions, {}, prepared.snapshot.resources.extraShield)
      all.push({ candidate: c, direct })
    })
    assert.ok(all.length > 0, `${cfg.label}: non-empty brute-force domain`)
    if (cfg.assertEnemyLifeClipsWindow) {
      const clipped = all.some(({ direct }) => {
        const fc = calculateFreezeControl(direct, prepared.assumptions)
        return (direct.rageFreeze?.length ?? 0) > 0 && fc.singleTarget.window < fc.singleTarget.declaredWindow && fc.singleTarget.score > 0
      })
      assert.ok(clipped, `${cfg.label}: enemy_life genuinely clips useful window below declaredWindow on a ramped-Rage positive-control candidate`)
    }
    const ref = {
      damage: Math.max(...all.map(e => e.direct.damage.averageDps)),
      durability: Math.max(...all.map(e => e.direct.durability)),
      freezePressure: Math.max(...all.map(e => e.direct.freezePressure.averageDps)),
    }
    near(fast.reference.damage, ref.damage, `${cfg.label} reference damage`)
    near(fast.reference.durability, ref.durability, `${cfg.label} reference durability`)

    const scored = all.map(({ candidate, direct }) => ({
      candidate,
      scores: scoreArmyMetrics(direct, ref, 'averageDps', prepared.assumptions, 'balanced'),
      compKey: candidate.allocations.map(a => `${a.group}:${a.count}`).join('|'),
    }))
    const bestByComp = new Map()
    const better = (a, b) =>
      a.scores.fitScore !== b.scores.fitScore
        ? a.scores.fitScore > b.scores.fitScore
        : a.scores.protectionScore !== b.scores.protectionScore
          ? a.scores.protectionScore > b.scores.protectionScore
          : totalSupportGems(a.candidate) !== totalSupportGems(b.candidate)
            ? totalSupportGems(a.candidate) < totalSupportGems(b.candidate)
            : compareCodeUnits(a.candidate.id, b.candidate.id) < 0
    for (const item of scored) {
      const prev = bestByComp.get(item.compKey)
      if (!prev || better(item, prev)) bestByComp.set(item.compKey, item)
    }
    const oracleTop = [...bestByComp.values()].sort((a, b) => (better(a, b) ? -1 : 1)).slice(0, 10)
    assert.equal(fast.rows.length, oracleTop.length, `${cfg.label}: row count matches oracle`)
    for (let i = 0; i < oracleTop.length; i++) {
      assert.equal(fast.rows[i].candidate.id, oracleTop[i].candidate.id, `${cfg.label} rank #${i + 1} ID matches brute-force oracle`)
      near(fast.rows[i].fitScore, oracleTop[i].scores.fitScore, `${cfg.label} rank #${i + 1} Fit`)
    }
  }
})

test('Steady-state toggle reproduces all 4 pre-pos-wfo4 golden scenarios (S1, S2, S3, S4)', () => {
  const round4 = value => (value == null ? null : Math.round(value * 10000) / 10000)
  const summarizeTop3 = result => {
    assert.equal(result.completion, 'complete')
    assert.ok(result.rows.length >= 3)
    return result.rows.slice(0, 3).map(row => ({
      allocations: row.candidate.allocations.map(a => ({
        group: a.group,
        count: a.count,
        supports: [...a.supports],
      })),
      fitScore: round4(row.fitScore),
      spiritSpent: row.candidate.resources.spirit.max,
      bossDps: round4(row.candidate.metrics.damage.singleTarget),
      packDps: round4(row.candidate.metrics.damage.multipleMobs),
      bossFirstFreezeSeconds: round4(row.firstFreeze?.seconds ?? null),
      packFirstFreezeSeconds: round4(row.freezeControl.multipleMobs.firstFreeze?.seconds ?? null),
      durability: round4(row.candidate.metrics.durability),
    }))
  }

  const prePosWfo4SteadyGoldens = [
    {
      name: 'S1 (Lv 7, 100 Spirit)',
      options: {
        objective: 'balanced',
        overrides: { combat: { rage_mode: 'steady' } },
      },
      expectedTop3: [
        {
          allocations: [{ group: 'frost-mage', count: 2, supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Minion Mastery'] }],
          fitScore: 72.7771, spiritSpent: 92, bossDps: 183.7485, packDps: 356.4405, bossFirstFreezeSeconds: 6.1497, packFirstFreezeSeconds: 1.5851, durability: 541.5385,
        },
        {
          allocations: [
            { group: 'lightning-wraith', count: 1, supports: ['Controlled Destruction', 'Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement'] },
            { group: 'warrior', count: 1, supports: ['Brutality II', 'Heavy Swing', 'Minion Mastery', 'Rage I'] },
          ],
          fitScore: 61.7885, spiritSpent: 94, bossDps: 135.9755, packDps: 361.2005, bossFirstFreezeSeconds: null, packFirstFreezeSeconds: null, durability: 1280.3846,
        },
        {
          allocations: [
            { group: 'arsonist', count: 1, supports: ['Elemental Penetration', 'Feeding Frenzy II', 'Fire Attunement', 'Minion Mastery'] },
            { group: 'frost-mage', count: 1, supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Minion Mastery'] },
          ],
          fitScore: 56.5551, spiritSpent: 90, bossDps: 128.8043, packDps: 289.0103, bossFirstFreezeSeconds: 12.2994, packFirstFreezeSeconds: 3.1702, durability: 551.5385,
        },
      ],
    },
    {
      name: 'S2 (Lv 10, 180 Spirit)',
      options: {
        objective: 'balanced',
        overrides: { effective_level: 10, spirit: 180, combat: { rage_mode: 'steady' } },
      },
      expectedTop3: [
        {
          allocations: [{ group: 'frost-mage', count: 4, supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Rapid Casting II'] }],
          fitScore: 72.8562, spiritSpent: 172, bossDps: 610.6104, packDps: 1184.4792, bossFirstFreezeSeconds: 4.8967, packFirstFreezeSeconds: 1.2622, durability: 1443.0769,
        },
        {
          allocations: [
            { group: 'frost-mage', count: 2, supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Muster'] },
            { group: 'lightning-wraith', count: 1, supports: ['Controlled Destruction', 'Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement'] },
            { group: 'warrior', count: 1, supports: ['Brutality II', 'Heavy Swing', 'Minion Mastery', 'Rage I'] },
          ],
          fitScore: 71.1521, spiritSpent: 179, bossDps: 530.4804, packDps: 1162.4447, bossFirstFreezeSeconds: 8.8296, packFirstFreezeSeconds: 2.2759, durability: 2697.5385,
        },
        {
          allocations: [
            { group: 'frost-mage', count: 2, supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Rapid Casting II'] },
            { group: 'lightning-wraith', count: 1, supports: ['Controlled Destruction', 'Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement'] },
          ],
          fitScore: 67.0379, spiritSpent: 157, bossDps: 492.6888, packDps: 1122.0229, bossFirstFreezeSeconds: 8.9032, packFirstFreezeSeconds: 2.2948, durability: 1811.5385,
        },
      ],
    },
    {
      name: 'S3 (Lv 20 + Spectres, 300 Spirit)',
      options: {
        objective: 'balanced',
        overrides: {
          effective_level: 20,
          spirit: 300,
          combat: { rage_mode: 'steady' },
          groups: {
            'vaal-guard': { summoned: true },
            'gargantuan-wasp': { summoned: true },
            'plague-harvester': { summoned: true },
            // pos-h645 hides Powered Zealot from rankings until pos-5s5p.10.
          },
        },
      },
      expectedTop3: [
        {
          allocations: [
            { group: 'cleric', count: 1, supports: ['Elemental Army', 'Last Gasp', 'Meat Shield II', 'Minion Mastery'] },
            { group: 'storm-mage', count: 1, supports: ['Elemental Penetration', 'Feeding Frenzy II', 'Minion Mastery', 'Muster'] },
            { group: 'vaal-guard', count: 7, supports: ['Brutality II', 'Feeding Frenzy II', 'Heft', 'Muster'] },
            { group: 'warrior', count: 1, supports: ['Cold Attunement', 'Meat Shield II', 'Minion Mastery', 'Rage I'] },
          ],
          fitScore: 66.7534, spiritSpent: 300, bossDps: 9506.9796, packDps: 28458.3829, bossFirstFreezeSeconds: 50871.6282, packFirstFreezeSeconds: 25435.8141, durability: 20874.8718,
        },
        {
          allocations: [
            { group: 'storm-mage', count: 1, supports: ['Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement', 'Rapid Casting II'] },
            { group: 'vaal-guard', count: 8, supports: ['Brutality II', 'Feeding Frenzy II', 'Heft', 'Muster'] },
          ],
          fitScore: 65.2091, spiritSpent: 295, bossDps: 9485.81, packDps: 28457.43, bossFirstFreezeSeconds: null, packFirstFreezeSeconds: null, durability: 16337.6923,
        },
        {
          allocations: [
            { group: 'frost-mage', count: 1, supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Minion Mastery'] },
            { group: 'storm-mage', count: 1, supports: ['Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement', 'Minion Mastery'] },
            { group: 'vaal-guard', count: 7, supports: ['Brutality II', 'Feeding Frenzy II', 'Heft', 'Muster'] },
          ],
          fitScore: 63.9253, spiritSpent: 300, bossDps: 9472.2739, packDps: 27808.5806, bossFirstFreezeSeconds: 558.4373, packFirstFreezeSeconds: 143.5917, durability: 15615.3846,
        },
      ],
    },
    {
      name: 'S4 (Attribute-limited Lv 10, 180 Spirit)',
      options: {
        objective: 'balanced',
        overrides: {
          effective_level: 10,
          spirit: 180,
          support_gems_by_level: { 1: 4, 2: 3, 3: 2 },
          attributes: { strength: 10, dexterity: 10, intelligence: 20 },
          combat: { rage_mode: 'steady' },
        },
      },
      expectedTop3: [
        {
          allocations: [{ group: 'frost-mage', count: 4, supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy I', 'Rapid Casting I'] }],
          fitScore: 73.0103, spiritSpent: 172, bossDps: 563.4954, packDps: 1093.0842, bossFirstFreezeSeconds: 5.3062, packFirstFreezeSeconds: 1.3677, durability: 1563.3333,
        },
        {
          allocations: [
            { group: 'frost-mage', count: 3, supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy I', 'Rapid Casting I'] },
            { group: 'warrior', count: 2, supports: ['Brutality II', 'Lightning Attunement', 'Rage I', 'Rapid Attacks I'] },
          ],
          fitScore: 63.8118, spiritSpent: 173, bossDps: 471.6859, packDps: 868.8775, bossFirstFreezeSeconds: 7.0749, packFirstFreezeSeconds: 1.8236, durability: 2730.5,
        },
        {
          allocations: [
            { group: 'arsonist', count: 1, supports: ['Elemental Armament II', 'Fire Attunement', 'Maim', 'Rapid Attacks I'] },
            { group: 'frost-mage', count: 3, supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy I', 'Rapid Casting I'] },
          ],
          fitScore: 63.6844, spiritSpent: 171, bossDps: 460.5087, packDps: 933.4747, bossFirstFreezeSeconds: 7.0749, packFirstFreezeSeconds: 1.8236, durability: 1659.5,
        },
      ],
    },
  ]

  for (const scenario of prePosWfo4SteadyGoldens) {
    const result = compareMinionOptions(journal, research, scenario.options)
    assert.deepEqual(summarizeTop3(result), scenario.expectedTop3, `Steady-state mode restores pre-pos-wfo4 ${scenario.name}`)
  }
})

test('area-power.ts, cadence-kill-time.ts, trace, Super copy, share URL, and CLI stay consistent across ramped and steady Rage modes', () => {
  // Area Power binary search vs linear scan + cadence consistency in ramped Rage mode.
  const units = [unitFixture('warrior', ['Brutality I', 'Rage I', 'Rapid Attacks I'], { count: 3 })]
  const rampedAssump = { ...research.damage_assumptions, shock_uptime: 0, armour_break_horizon_seconds: 15, rage_mode: 'ramped' }
  const steadyAssump = { ...rampedAssump, rage_mode: 'steady' }
  const rareSummary = summarizeRareKillHorizon({ units, assumptions: rampedAssump }, 5)
  let linearMax = null
  for (let lv = 1; lv <= 85; lv++) {
    const row = evaluateAreaLevel({ units, assumptions: rampedAssump }, lv)
    if (row.killSeconds.rare !== null && row.killSeconds.rare <= 5) linearMax = lv
  }
  assert.equal(rareSummary.maxAreaLevel, linearMax, 'Area Power binary search matches L1..85 linear scan in ramped Rage mode')
  const cadRamped = estimateAreaCadence({ units, assumptions: rampedAssump }, 24)
  const cadSteady = estimateAreaCadence({ units, assumptions: steadyAssump }, 24)
  assert.ok(cadRamped.continuousDps < cadSteady.continuousDps && cadRamped.byRarity.rare.discreteSeconds > cadSteady.byRarity.rare.discreteSeconds)

  // Trace & Super copy include exact Rage numbers, ramped Freeze explanation, and zero semicolons.
  const comp = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      support_sockets: 2,
      groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])),
      excluded_supports: catalog.supports.map(s => s.name).filter(n => !['Cold Attunement', 'Rage I'].includes(n)),
    },
  })
  assert.ok(comp.rows.length > 0 && comp.rows[0].candidate.allocations[0].supports.includes('Rage I'))
  const topCandidate = comp.rows[0].candidate
  const trace = traceLineup(comp, topCandidate)
  const sections = traceSections(comp, topCandidate, trace)
  const freezeSection = sections.find(s => s.title === 'Freeze')
  assert.ok(freezeSection.lines.some(l => l.value.includes('Ramped from 0 Rage on hit 1')), 'Freeze trace documents ramped Cold buildup from 0 Rage')
  assert.ok(freezeSection.lines.some(l => l.value.includes('piecewise hit-by-hit Rage ramp from 0 Rage')), 'First Freeze trace documents piecewise hit-by-hit ramp')
  const compact = compactTraceLines(comp, topCandidate, 1, 'WAR', trace)
  assert.ok(compact.some(l => l.includes('Rage I') && l.includes('ramped avg 9.8/30 Rage over 15s')), 'Compact trace includes Rage ramp numbers')

  const md = buildSuperCopyMarkdown({ result: comp, rowIndex: 0 })
  assert.ok(!md.includes(';'), 'Super copy with ramped Rage contains zero semicolons')
  assert.match(md, /\*\*Fight horizon \(Armour Break & Rage\)\*\*: 15s/)
  assert.match(md, /\*\*Rage mode\*\*: Ramped over 15s fight horizon/)
  assert.match(md, /\*\*Rage \(ramped over 15s fight horizon\)\*\*: Skeletal Warrior: Rage I ×1\.098 \(ramped avg 9\.8\/30 Rage over 15s · 7\.5 hits\/actor · caps at 20s\)/)
  assert.match(md, /only subsequent hits benefit from Rage granted by earlier hits/)

  // Share URL codec: default ramped omitted, steady encodes compactly as rmode=steady, legacy combat=rage_mode:steady canonicalizes.
  const baseShare = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  assert.equal(encodeShareUrl({ ...baseShare, overrides: { ...publicDefaultInputs, combat: { rage_mode: 'ramped' } } }, research), '', 'Default ramped mode omitted from share URL')
  const steadyUrl = encodeShareUrl({ ...baseShare, overrides: { ...publicDefaultInputs, combat: { rage_mode: 'steady' } } }, research)
  assert.equal(steadyUrl, '?v=4&rmode=steady', 'Steady mode encodes compactly as rmode=steady')
  const steadyDecoded = decodeShareUrl(steadyUrl, research)
  assert.equal(steadyDecoded.error, undefined)
  assert.equal(steadyDecoded.state.overrides.combat.rage_mode, 'steady')
  assert.equal(encodeShareUrl(steadyDecoded.state, research), steadyUrl)

  const legacyCombatSteady = decodeShareUrl('?v=1&combat=rage_mode:steady', research)
  assert.equal(legacyCombatSteady.error, undefined)
  assert.equal(legacyCombatSteady.state.overrides.combat.rage_mode, 'steady')
  assert.equal(legacyCombatSteady.state.overrides.free_warriors_from_sceptre, 2, 'Legacy v=1 link preserves old Rattling Sceptre fw=2 default')
  const reencodedLegacyRage = encodeShareUrl(legacyCombatSteady.state, research)
  assert.match(reencodedLegacyRage, /^\?v=4&spirit=100&bonus=0&rmode=steady/)
  assert.deepEqual(decodeShareUrl(reencodedLegacyRage, research).state, legacyCombatSteady.state)

  const badRmode = decodeShareUrl('?v=1&rmode=instant', research)
  assert.equal(badRmode.error, 'Rage mode must be ramped or steady.')
  assert.ok(!badRmode.error.includes(';'))
  const dupRmode = decodeShareUrl('?v=1&rmode=steady&combat=rage_mode:steady', research)
  assert.equal(dupRmode.error, 'Rage mode appears more than once.')

  // Planning normalizer rejects invalid combat.rage_mode.
  assert.throws(() => normalizeMinionPlanning(journal, research, { combat: { rage_mode: 'instant' } }), /Invalid combat override: rage_mode/)

  // CLI --rage-mode steady and ramped end-to-end.
  const cliPath = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
  const outSteady = execFileSync(process.execPath, [cliPath, '--rage-mode', 'steady'], { encoding: 'utf8' })
  assert.match(outSteady, /Rage mode: steady-state 30 Rage/)
  const outRamped = execFileSync(process.execPath, [cliPath, '--rage-mode', 'ramped'], { encoding: 'utf8' })
  assert.match(outRamped, /Rage mode: ramped over 15 s fight horizon/)
  assert.throws(() => execFileSync(process.execPath, [cliPath, '--rage-mode', 'bogus'], { encoding: 'utf8', stdio: 'pipe' }))
})

test('Rage II (Tier 4, +5 Str, 5 Rage/hit) catalog metadata, icon, legality, family mutual exclusion, ramp vs Rage I, steady parity, and exports', async () => {
  const rageI = catalog.supports.find(s => s.name === 'Rage I')
  const rageII = catalog.supports.find(s => s.name === 'Rage II')
  assert.ok(rageI && rageII, 'Both Rage I and Rage II exist in catalog')
  assert.equal(rageI.tier, 1)
  assert.equal(rageII.tier, 4, 'Rage II is Tier 4 (CraftingLevel = 4), NOT Tier 3')
  assert.equal(rageII.attribute, 'strength')
  assert.equal(rageII.attribute_cost, 5)
  assert.equal(rageII.family, 'Rage')
  assert.deepEqual(rageII.compatible_groups, rageI.compatible_groups)
  assert.deepEqual(rageII.requires, ['Melee', 'Hit', 'AND'])
  assert.deepEqual(rageSupportSpec(['Rage I']), { label: 'Rage I', ragePerHit: 3, maxRage: 30 })
  assert.deepEqual(rageSupportSpec(['Rage II']), { label: 'Rage II', ragePerHit: 5, maxRage: 30 })

  // Icon entry exists in sources.json and maps to an existing web/public/icons/*.webp asset.
  const sources = JSON.parse(readFileSync(new URL('./public/icons/sources.json', import.meta.url), 'utf8'))
  assert.ok(sources.icons['Rage II'], 'sources.json includes Rage II icon entry')
  assert.ok(existsSync(new URL(`./public/icons/${sources.icons['Rage II'].file}`, import.meta.url)), 'Rage II icon file exists')

  const baseAssump = {
    ...research.damage_assumptions,
    shock_uptime: 0,
    warrior_attack_uptime: 0.5,
    enemy_armour: 0,
    enemy_cold_resistance: 0,
    freeze_threshold: 1000,
    pack_freeze_threshold: 250,
    armour_break_horizon_seconds: 15,
  }

  // Ramped mode: Rage II (5/hit, 6 hits to cap) strictly beats Rage I (3/hit, 10 hits to cap) on DPS and First Freeze.
  const wBare = calculateArmyMetrics([unitFixture('warrior', ['Cold Attunement'])], 10, baseAssump, {})
  const wRageI = calculateArmyMetrics([unitFixture('warrior', ['Cold Attunement', 'Rage I'])], 10, baseAssump, {})
  const wRageII = calculateArmyMetrics([unitFixture('warrior', ['Cold Attunement', 'Rage II'])], 10, baseAssump, {})
  near(wRageI.damage.singleTarget, wBare.damage.singleTarget * 1.098, 'Warrior Rage I ramped ×1.098')
  near(wRageII.damage.singleTarget, wBare.damage.singleTarget * 1.16, 'Warrior Rage II ramped ×1.160 (6 hits to cap)')
  assert.ok(wRageII.damage.singleTarget > wRageI.damage.singleTarget)
  const fI = calculateFreezeControl(wRageI, baseAssump).singleTarget.firstFreeze.seconds
  const fII = calculateFreezeControl(wRageII, baseAssump).singleTarget.firstFreeze.seconds
  assert.ok(fII < fI, `Rage II freezes faster than Rage I in ramped mode (${fII}s < ${fI}s)`)

  // Steady-state mode: Rage I and Rage II give identical ×1.30 DPS and First Freeze.
  const steadyAssump = { ...baseAssump, rage_mode: 'steady' }
  const wSteadyI = calculateArmyMetrics([unitFixture('warrior', ['Cold Attunement', 'Rage I'])], 10, steadyAssump, {})
  const wSteadyII = calculateArmyMetrics([unitFixture('warrior', ['Cold Attunement', 'Rage II'])], 10, steadyAssump, {})
  near(wSteadyII.damage.singleTarget, wBare.damage.singleTarget * 1.3, 'Warrior Rage II steady ×1.30')
  assert.deepEqual(wSteadyII, wSteadyI, 'Steady-state Rage II matches Rage I identically')

  // Family mutual exclusion: Rage I + Rage II cannot be socketed together.
  assert.throws(() => calculateArmyMetrics([unitFixture('warrior', ['Rage I', 'Rage II'])], 10, baseAssump, {}), /Duplicate Rage support/)
  assert.throws(() => calculateArmyMetrics([unitFixture('warrior', ['Rage', 'Rage II'])], 10, baseAssump, {}), /Duplicate Rage support/)

  // Melee-only legality validation: every non-melee profile throws on Rage II.
  for (const profile of ['sniper', 'arsonist', 'mage_current', 'storm_mage', 'cleric', 'frost_wraith', 'lightning_wraith', 'vaal_guard', 'powered_zealot', 'unearthed_runecaster']) {
    assert.throws(
      () => calculateArmyMetrics([unitFixture(profile, ['Rage II'])], 10, baseAssump, {}),
      /Rage II requires a melee attack profile/,
      `Non-melee profile ${profile} must reject Rage II`,
    )
  }

  // Skeletal Reaver quality stays unscored with Rage II.
  assert.deepEqual(
    calculateArmyMetrics([unitFixture('reaver', ['Rage II'], { quality: 20 })], 10, baseAssump, {}),
    calculateArmyMetrics([unitFixture('reaver', ['Rage II'], { quality: 0 })], 10, baseAssump, {}),
    'Reaver quality stays unscored with Rage II',
  )

  // Trace & Super copy cite Rage II (Tier 4, 5/hit, 6 hits to cap) cleanly in both DPS and Freeze sections with zero semicolons.
  const comp = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      support_sockets: 2,
      groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])),
      excluded_supports: catalog.supports.map(s => s.name).filter(n => !['Cold Attunement', 'Rage I', 'Rage II'].includes(n)),
    },
  })
  assert.deepEqual(comp.rows[0].candidate.allocations[0].supports, ['Cold Attunement', 'Rage II'], 'Ramped search picks Rage II over Rage I')
  const trace = traceLineup(comp, comp.rows[0].candidate)
  const sections = traceSections(comp, comp.rows[0].candidate, trace)
  const freezeSection = sections.find(s => s.title === 'Freeze')
  const freezeSources = freezeSection.lines.flatMap(l => l.sources ?? []).map(s => s.title)
  assert.ok(freezeSources.some(t => t.includes('Rage II')), 'Freeze trace cites Rage II (not hardcoded Rage I)')
  assert.ok(!freezeSources.some(t => t.includes('Rage I (')), 'Freeze trace does not cite Rage I when only Rage II is socketed')
  const compact = compactTraceLines(comp, comp.rows[0].candidate, 1, 'WAR', trace)
  assert.ok(compact.some(l => l.includes('Rage II') && l.includes('ramped avg 16/30 Rage over 15s')), 'Compact trace includes Rage II ramp numbers')
  const md = buildSuperCopyMarkdown({ result: comp, rowIndex: 0 })
  assert.ok(!md.includes(';'), 'Super copy with Rage II contains zero semicolons')
  assert.match(md, /Skeletal Warrior: Rage II ×1\.16 \(ramped avg 16\/30 Rage over 15s · 7\.5 hits\/actor · caps at 12s\)/)

  // PoB2 + GGG .build round-trip with Rage II.
  const pobCode = await exportLineupToPobCode({
    spirit: 100,
    commonLevel: 10,
    quality: 0,
    allocations: [{ group: 'reaver', count: 2, level: 10, quality: 0, supports: ['Brutality II', 'Rage II'] }],
  })
  const importedPob = await importPobCode(pobCode, research)
  assert.equal(importedPob.ok, true)
  assert.deepEqual(importedPob.sandboxRows, [{ group: 'reaver', count: 2, supports: ['Brutality II', 'Rage II'] }])
  const ggg = exportGggBuild({ allocations: [{ group: 'reaver', count: 2, level: 10, quality: 0, supports: ['Brutality II', 'Rage II'] }] })
  assert.deepEqual(ggg.build.skills[0].support_skills, ['Metadata/Items/Gems/SupportGemBrutalityTwo', 'Metadata/Items/Gems/SupportGemRageTwo'])
})

test('Exact search matches brute-force oracle with BOTH Rage I and Rage II across ramped, Tier 1-3 lockout, zero-gain edges, steady tie-break, and support variants', () => {
  // 1. Direct Tier 1-3 lockout vs Tier 4 unlock check via support_gems_by_level.
  const baseLocks = {
    spirit: 80,
    effective_level: 10,
    support_sockets: 2,
    free_warriors_from_sceptre: 0,
    combat: { shock_uptime: 0, armour_break_horizon_seconds: 15, rage_mode: 'ramped' },
    groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])),
    excluded_supports: catalog.supports.map(s => s.name).filter(n => !['Brutality I', 'Rage I', 'Rage II'].includes(n)),
  }
  const tier3Locked = compareMinionOptions(journal, research, {
    metric: 'singleTarget',
    objective: 'dps',
    overrides: { ...baseLocks, support_gems_by_level: { 1: 4, 2: 2, 3: 2 } },
  })
  assert.deepEqual(tier3Locked.rows[0].candidate.allocations[0].supports, ['Brutality I', 'Rage I'], 'Tier 1-3 inventory locks out Tier 4 Rage II and falls back to Tier 1 Rage I')
  const tier4Unlocked = compareMinionOptions(journal, research, {
    metric: 'singleTarget',
    objective: 'dps',
    overrides: { ...baseLocks, support_gems_by_level: { 1: 4, 4: 1 } },
  })
  assert.deepEqual(tier4Unlocked.rows[0].candidate.allocations[0].supports, ['Brutality I', 'Rage II'], 'Single Level 4 uncut gem unlocks Rage II')
  assert.ok(tier4Unlocked.rows[0].candidate.metrics.damage.singleTarget > tier3Locked.rows[0].candidate.metrics.damage.singleTarget)

  // 2. Full brute-force oracle parity across ramped, Tier 4 scarce inventory, 1s tiny horizon (expectedHits <= 1),
  // decay stall (dt >= 5s), steady-state tie-break (Rage I beats Rage II by UTF-16 ID), and includeSupportVariants.
  const oracleCases = [
    {
      label: 'ramped 15s · Rage I vs Rage II + Cold Attunement + Rapid Attacks II (unconstrained)',
      spirit: 75,
      level: 10,
      sockets: 2,
      full: false,
      variants: false,
      groups: ['warrior', 'frost-mage'],
      supports: ['Rage I', 'Rage II', 'Rapid Attacks I', 'Rapid Attacks II', 'Heavy Swing', 'Cold Attunement'],
      combat: { shock_uptime: 0, armour_break_horizon_seconds: 15, rage_mode: 'ramped' },
    },
    {
      label: 'ramped 15s · scarce Level 4 gem (support_gems_by_level: {1: 4, 4: 1}) with Warrior + Ravenous Swarm',
      spirit: 75,
      level: 10,
      sockets: 2,
      full: false,
      variants: false,
      support_gems_by_level: { 1: 4, 4: 1 },
      groups: ['warrior', 'ravenous-swarm'],
      supports: ['Rage I', 'Rage II', 'Heavy Swing', 'Brutality I', 'Corrosion'],
      combat: { shock_uptime: 0, armour_break_horizon_seconds: 15, rage_mode: 'ramped' },
      target: { armour: 300 },
    },
    {
      label: 'ramped 1s tiny horizon (expectedHits <= 1, zero-gain tie between Rage I & II) + require_full_supports',
      spirit: 50,
      level: 10,
      sockets: 2,
      full: true,
      variants: false,
      groups: ['warrior'],
      supports: ['Rage I', 'Rage II', 'Brutality I'],
      combat: { shock_uptime: 0, warrior_attack_uptime: 0.5, armour_break_horizon_seconds: 1, rage_mode: 'ramped' },
      assertTopSupports: ['Brutality I', 'Rage I'],
    },
    {
      label: 'ramped 30s decay stall (dt = 5s -> 0 Rage for both Rage I & II) + require_full_supports',
      spirit: 50,
      level: 10,
      sockets: 2,
      full: true,
      variants: false,
      groups: ['warrior'],
      supports: ['Rage I', 'Rage II', 'Brutality I'],
      combat: { shock_uptime: 0, warrior_attack_uptime: 0.2, armour_break_horizon_seconds: 30, rage_mode: 'ramped' },
      assertTopSupports: ['Brutality I', 'Rage I'],
    },
    {
      label: 'steady mode exact tie-break (Rage I must beat Rage II by UTF-16 candidate ID matching oracle)',
      spirit: 75,
      level: 10,
      sockets: 2,
      full: false,
      variants: false,
      groups: ['warrior', 'ravenous-swarm'],
      supports: ['Rage I', 'Rage II', 'Brutality I', 'Heavy Swing'],
      combat: { shock_uptime: 0, armour_break_horizon_seconds: 15, rage_mode: 'steady' },
      assertTopSupports: ['Brutality I', 'Rage I'],
    },
    {
      label: 'ramped 15s support-variants mode (includeSupportVariants = true) with Rage I and Rage II',
      spirit: 50,
      level: 10,
      sockets: 2,
      full: false,
      variants: true,
      groups: ['warrior'],
      supports: ['Rage I', 'Rage II', 'Brutality I', 'Heavy Swing'],
      combat: { shock_uptime: 0, armour_break_horizon_seconds: 15, rage_mode: 'ramped' },
    },
  ]

  for (const cfg of oracleCases) {
    const overrides = {
      spirit: cfg.spirit,
      effective_level: cfg.level,
      support_sockets: cfg.sockets,
      require_full_supports: cfg.full,
      free_warriors_from_sceptre: 0,
      ...(cfg.support_gems_by_level ? { support_gems_by_level: cfg.support_gems_by_level } : {}),
      ...(cfg.target ? { target: cfg.target } : {}),
      combat: cfg.combat,
      groups: Object.fromEntries(catalog.skills.map(s => [s.id, { summoned: cfg.groups.includes(s.id) }])),
      excluded_supports: catalog.supports.map(s => s.name).filter(name => !cfg.supports.includes(name)),
    }
    const fast = compareMinionOptions(journal, research, {
      metric: 'averageDps',
      objective: 'balanced',
      includeSupportVariants: cfg.variants,
      overrides,
    })
    const prepared = prepareMinionComparison(journal, research, {
      metric: 'averageDps',
      objective: 'balanced',
      includeSupportVariants: cfg.variants,
      overrides,
    })
    const all = []
    searchRegularMinions(prepared.snapshot, prepared.assumptions, { allowedSupports: cfg.supports }, c => {
      if (c.allocations.length === 0) return
      if (cfg.full && !c.allocations.every(a => a.supports.length === cfg.sockets)) return
      const direct = calculateArmyMetrics(c.units, 1, prepared.assumptions, {}, prepared.snapshot.resources.extraShield)
      all.push({ candidate: c, direct })
    })
    assert.ok(all.length > 0, `${cfg.label}: non-empty oracle domain`)
    const ref = {
      damage: Math.max(...all.map(e => e.direct.damage.averageDps)),
      durability: Math.max(...all.map(e => e.direct.durability)),
      freezePressure: Math.max(...all.map(e => e.direct.freezePressure.averageDps)),
    }
    near(fast.reference.damage, ref.damage, `${cfg.label} reference damage`)
    near(fast.reference.durability, ref.durability, `${cfg.label} reference durability`)
    const scored = all.map(({ candidate, direct }) => ({
      candidate,
      scores: scoreArmyMetrics(direct, ref, 'averageDps', prepared.assumptions, 'balanced'),
      compKey: candidate.allocations.map(a => `${a.group}:${a.count}`).join('|'),
    }))
    const better = (a, b) =>
      a.scores.fitScore !== b.scores.fitScore
        ? a.scores.fitScore > b.scores.fitScore
        : a.scores.protectionScore !== b.scores.protectionScore
          ? a.scores.protectionScore > b.scores.protectionScore
          : totalSupportGems(a.candidate) !== totalSupportGems(b.candidate)
            ? totalSupportGems(a.candidate) < totalSupportGems(b.candidate)
            : compareCodeUnits(a.candidate.id, b.candidate.id) < 0
    let oracleTop
    if (cfg.variants) {
      oracleTop = [...scored].sort((a, b) => (better(a, b) ? -1 : 1)).slice(0, 10)
    } else {
      const bestByComp = new Map()
      for (const item of scored) {
        const prev = bestByComp.get(item.compKey)
        if (!prev || better(item, prev)) bestByComp.set(item.compKey, item)
      }
      oracleTop = [...bestByComp.values()].sort((a, b) => (better(a, b) ? -1 : 1)).slice(0, 10)
    }
    assert.equal(fast.rows.length, oracleTop.length, `${cfg.label}: row count matches oracle`)
    for (let i = 0; i < oracleTop.length; i++) {
      assert.equal(fast.rows[i].candidate.id, oracleTop[i].candidate.id, `${cfg.label} rank #${i + 1} ID matches brute-force oracle`)
      near(fast.rows[i].fitScore, oracleTop[i].scores.fitScore, `${cfg.label} rank #${i + 1} Fit`)
    }
    if (cfg.assertTopSupports) {
      assert.deepEqual(fast.rows[0].candidate.allocations[0].supports, cfg.assertTopSupports, `${cfg.label}: expected top supports`)
    }
  }
})
