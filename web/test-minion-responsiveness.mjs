import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { calculateArmyDamage, minionActionTiming } from './src/minion-budget.ts'
import { projectResponsiveness } from './src/minion-responsiveness.ts'

const actor = (damage, intervalSeconds, firstActionSeconds = 0, arrivalSeconds = 0) => ({
  intervalSeconds, firstActionSeconds, components: [{ damage, arrivalSeconds }],
})
const encounter = (windowSeconds, targetLife = 1000, retargetSeconds = 0) => ({ windowSeconds, targetLife, retargetSeconds })
const fast = actor(50, .5)
const slow = actor(100, 1)

test('equal post-defense DPS can favor faster or slower opening hits, or tie', () => {
  const opening = encounter(.75)
  const afterCycleFast = projectResponsiveness([actor(50, .5, .5)], opening)
  const afterCycleSlow = projectResponsiveness([actor(100, 1, 1)], opening)
  assert.equal(afterCycleFast.sustainedDps, 100)
  assert.equal(afterCycleSlow.sustainedDps, 100)
  assert.equal(afterCycleFast.deliveredDamage, 50)
  assert.equal(afterCycleFast.firstHitSeconds, .5)
  assert.equal(afterCycleSlow.deliveredDamage, 0)
  assert.equal(afterCycleSlow.firstHitSeconds, null)
  assert.equal(projectResponsiveness([fast], encounter(.25)).deliveredDamage, 50)
  assert.equal(projectResponsiveness([slow], encounter(.25)).deliveredDamage, 100)
  for (const profile of [fast, slow]) {
    const long = projectResponsiveness([profile], encounter(100, 1_000_000))
    assert.equal(long.deliveredDamage, 10_000)
    assert.equal(long.deliveredDamage / 100, long.sustainedDps)
  }
  const shifted = projectResponsiveness([actor(100, 1, .25, .125)], encounter(2))
  assert.equal(shifted.firstHitSeconds, .375)
  assert.equal(shifted.deliveredDamage, 200)
})

test('weak targets waste larger hits while a tougher target favors the larger opening hit', () => {
  const weakFast = projectResponsiveness([fast], encounter(2, 30, .1))
  const weakSlow = projectResponsiveness([slow], encounter(2, 30, .1))
  assert.deepEqual([weakFast.deliveredDamage, weakFast.usefulDamage, weakFast.wastedDamage, weakFast.kills], [200, 120, 80, 4])
  assert.deepEqual([weakSlow.deliveredDamage, weakSlow.usefulDamage, weakSlow.wastedDamage, weakSlow.kills], [200, 60, 140, 2])
  assert.equal(projectResponsiveness([fast], encounter(.75, 80)).firstKillSeconds, .5)
  assert.equal(projectResponsiveness([slow], encounter(.75, 80)).firstKillSeconds, 0)
})

test('staggered slow actors match fast cadence, synchronized actors keep their opening burst', () => {
  const synchronized = [actor(50, 1), actor(50, 1)]
  const staggered = [actor(50, 1), actor(50, 1, .5)]
  const weak = encounter(2, 30, .1)
  assert.deepEqual(projectResponsiveness(staggered, weak), projectResponsiveness([fast], weak))
  const sync = projectResponsiveness(synchronized, weak)
  assert.equal(sync.sustainedDps, 100)
  assert.equal(sync.kills, 2, 'Simultaneous starts select the same target even with zero travel')
  assert.equal(sync.usefulDamage, 60)
  const tough = encounter(.75, 80, .1)
  assert.equal(projectResponsiveness(synchronized, tough).firstKillSeconds, 0)
  assert.equal(projectResponsiveness(staggered, tough).firstKillSeconds, .5)
})

test('components share an action target and arrivals outside the half-open window are excluded', () => {
  const compound = { intervalSeconds: 1, firstActionSeconds: 0, components: [{ damage: 30, arrivalSeconds: 0 }, { damage: 70, arrivalSeconds: .25 }] }
  const result = projectResponsiveness([compound], encounter(2, 20))
  assert.deepEqual([result.sustainedDps, result.deliveredDamage, result.usefulDamage, result.wastedDamage, result.kills], [100, 200, 40, 160, 2])
  assert.equal(projectResponsiveness([compound], encounter(.25, 20)).deliveredDamage, 30)
  assert.equal(projectResponsiveness([slow], encounter(1)).deliveredDamage, 100)
  assert.equal(projectResponsiveness([actor(100, 1, 1)], encounter(1)).deliveredDamage, 0)
  assert.equal(projectResponsiveness([actor(100, 1, 0, 1)], encounter(1)).firstHitSeconds, null)
})

test('retarget delay skips fixed-clock starts without inventing a new phase', () => {
  const result = projectResponsiveness([fast], encounter(2, 30, .6))
  assert.deepEqual([result.kills, result.skippedActions, result.deliveredDamage, result.usefulDamage], [2, 2, 100, 60])
  assert.equal(projectResponsiveness([fast], encounter(2, 30, .5)).kills, 4, 'A target is selectable exactly when the retarget delay ends')
})

test('an action just inside the window survives rounded count arithmetic', () => {
  const result = projectResponsiveness([actor(1, .01)], encounter(.030000000000000002, null))
  assert.equal(result.deliveredDamage, 4, 'Starts at 0, 0.01, 0.02 and 0.03 are all inside the window')
  assert.equal(projectResponsiveness([actor(1, .01)], encounter(.03, null)).deliveredDamage, 3)
})

test('event limit counts only starts and arrivals within the window', () => {
  const delayed = projectResponsiveness([actor(1, 1, 0, 60_000)], encounter(60_000, null))
  assert.equal(delayed.deliveredDamage, 0, '60000 starts fit the limit with every arrival excluded')
  assert.equal(projectResponsiveness([actor(1, 1)], encounter(50_000, null)).deliveredDamage, 50_000, 'Exactly 100000 events fit')
  assert.throws(() => projectResponsiveness([actor(1, 1)], encounter(50_001, null)), /100000/)
})

test('finite component rates do not overflow an intermediate damage sum', () => {
  const profile = { intervalSeconds: 1e308, firstActionSeconds: 0, components: [{ damage: 1e308, arrivalSeconds: 2 }, { damage: 1e308, arrivalSeconds: 2 }] }
  const result = projectResponsiveness([profile], encounter(1, null))
  assert.equal(result.sustainedDps, 2)
  assert.equal(result.deliveredDamage, 0)
  assert.equal(result.firstHitSeconds, null)
  const immediate = { ...profile, components: profile.components.map(hit => ({ ...hit, arrivalSeconds: 0 })) }
  assert.throws(() => projectResponsiveness([immediate], encounter(1, null)), /Window damage must be finite/)
})

test('fractional hits kill on the correct cycle and reset correction for the next target', () => {
  const result = projectResponsiveness([actor(.1, 1)], encounter(20, 1))
  assert.equal(result.firstKillSeconds, 9)
  assert.equal(result.kills, 2)
  assert.ok(Math.abs(result.usefulDamage - 2) < 1e-12)
  assert.ok(Math.abs(result.wastedDamage) < 1e-12)
  const below = projectResponsiveness([actor(.1, 1)], encounter(9, 1))
  assert.equal(below.firstKillSeconds, null, 'Nine hits remain insufficient')
  assert.equal(below.kills, 0)
  const above = projectResponsiveness([actor(.1, 1)], encounter(10, 1 + Number.EPSILON))
  assert.equal(above.firstKillSeconds, null, 'A genuinely higher Life threshold is not rounded down')
  assert.equal(above.kills, 0)
})

test('unknown Life and timing remain explicit, zero damage has no damage or kill event', () => {
  const unknownLife = projectResponsiveness([fast], encounter(2, null))
  assert.equal(unknownLife.deliveredDamage, 200)
  for (const field of ['usefulDamage', 'wastedDamage', 'kills', 'firstKillSeconds']) assert.equal(unknownLife[field], null)
  for (const profile of [actor(50, .5, null), actor(50, .5, 0, null)]) {
    assert.deepEqual(projectResponsiveness([profile], encounter(2)), { available: false, sustainedDps: 100, reason: 'First action or component arrival is unknown' })
  }
  const zero = projectResponsiveness([actor(0, 1)], encounter(2, 20))
  assert.equal(zero.firstHitSeconds, null)
  assert.equal(zero.firstKillSeconds, null)
  assert.equal(zero.kills, 0)
})

test('invalid and excessive diagnostic inputs are rejected', () => {
  for (const value of [-1, NaN, Infinity, '1', undefined]) {
    assert.throws(() => projectResponsiveness([actor(50, value)], encounter(2)))
    assert.throws(() => projectResponsiveness([actor(value, 1)], encounter(2)))
    assert.throws(() => projectResponsiveness([{ ...fast, firstActionSeconds: value }], encounter(2)))
    assert.throws(() => projectResponsiveness([{ ...fast, components: [{ damage: 50, arrivalSeconds: value }] }], encounter(2)))
    assert.throws(() => projectResponsiveness([fast], encounter(value)))
    assert.throws(() => projectResponsiveness([fast], { ...encounter(2), targetLife: value }))
    assert.throws(() => projectResponsiveness([fast], { ...encounter(2), retargetSeconds: value }))
  }
  assert.throws(() => projectResponsiveness([actor(50, 0)], encounter(2)))
  assert.throws(() => projectResponsiveness([fast], encounter(0)))
  assert.throws(() => projectResponsiveness([fast], encounter(2, 0)))
  assert.throws(() => projectResponsiveness([], encounter(2)))
  assert.throws(() => projectResponsiveness([{ ...fast, components: [] }], encounter(2)))
  assert.throws(() => projectResponsiveness([actor(1, 1e-20)], encounter(2)), /100000/)
  assert.throws(() => projectResponsiveness([actor(Number.MAX_VALUE, .5)], encounter(2)), /finite/)
})

test('reproducible CLI preserves equal-DPS comparisons and shared Frost Mage arithmetic', () => {
  const report = JSON.parse(execFileSync(process.execPath, ['minion-responsiveness.mjs'], { cwd: new URL('.', import.meta.url), encoding: 'utf8' }))
  for (const scenario of report.scenarios) {
    for (const result of Object.values(scenario.results)) assert.equal(result.sustainedDps, 100)
  }
  const frost = report.frostMage
  assert.equal(frost.actors.length, 1)
  assert.equal(frost.actors[0].intervalSeconds, 1.25)
  assert.deepEqual(frost.actors[0].components.map(hit => hit.name), ['Ice Shard projectile', 'Ice Shard explosion'])
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`)
  close(frost.actors[0].components[0].damage, 45 * 1.11 * .7)
  close(frost.actors[0].components[1].damage, 36 * 1.23 * .7)
  close(frost.result.sustainedDps, 52.7688)
  close(frost.result.sustainedDps, frost.evaluatorDps)
  close(frost.result.deliveredDamage, 527.688)
  const supported = { ...frost.unit, supports: ['Rapid Casting I'] }
  const supportedRate = minionActionTiming(supported.damage_profile, supported.supports).rate
  const supportedProjection = projectResponsiveness([{ ...frost.actors[0], intervalSeconds: 1 / supportedRate }], frost.encounter)
  close(supportedProjection.sustainedDps, 52.7688 * 1.15)
  close(supportedProjection.sustainedDps, calculateArmyDamage([supported], 10, frost.assumptions, {}).singleTarget)
  assert.equal(frost.source.game_patch, '1.0.0 notes (0.5.5 base tables)')
  assert.equal(frost.timingEvidence[0].kind, 'sourced')
  assert.match(report.evidence, /not observed/)
  assert.match(report.recommendation, /No universal speed preference/)
})
