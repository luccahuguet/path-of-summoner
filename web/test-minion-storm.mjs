import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { armyShockMultiplier, calculateArmy, calculateArmyCapacity, calculateArmyHits, calculateArmyMetrics, minionFiringUptime } from './src/minion-budget.ts'
import { comparisonCaseLabels, prepareMinionComparison } from './src/minion-comparison.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const assumptions = { ...research.damage_assumptions, shock_uptime: 0, ranged_firing_uptime: 1 }
const unit = (level = 11, quality = 0, supports = []) => ({ name: 'Skeletal Storm Mage', count: 1, effective_level: level, quality, damage_profile: 'storm_mage', supports, base_spirit: [42, 42] })
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

test('Storm Mage base Arc, standard-quality ES and reservations match independent pinned fixtures', () => {
  // Exported minion.lua/Minions.lua/act_int.lua and CalcDefence arithmetic, without mitigation or Shock.
  for (const [level, endpoints, dps, pool, qualityPool, cost] of [
    [1, [1, 11], 5.232, 43, 50, 120],
    [7, [3, 61], 27.904, 299, 350, 45],
    [11, [6, 121], 55.372, 533, 624, 42],
    [13, [9, 163], 74.992, 674, 789, 40],
    [16, [13, 246], 112.924, 919, 1075, 40],
    [20, [21, 408], 187.044, 1319, 1543, 39],
  ]) {
    const u = unit(level)
    const hits = calculateArmyHits([u], NaN, assumptions, {})
    assert.equal(hits.length, 1, 'No invented shocked-target pulse or Death Storm component')
    assert.equal(hits[0].component, 'Arc')
    assert.deepEqual(hits[0].nonCritical.raw.lightning, endpoints)
    near(hits[0].nonCritical.rate, .91 / 1.25)
    near(hits[0].critical.rate, .09 / 1.25)
    const metrics = calculateArmyMetrics([u], NaN, assumptions, {})
    near(metrics.damage.singleTarget, dps)
    near(metrics.damage.multipleMobs, 3 * dps)
    assert.equal(metrics.freezePressure.singleTarget, 0)
    assert.equal(metrics.durability, pool)
    const quality = calculateArmyMetrics([unit(level, 20)], NaN, assumptions, {})
    assert.deepEqual(quality.damage, metrics.damage, 'Standard quality supplies neither damage nor cast speed')
    assert.equal(quality.durability, qualityPool)
    near(calculateArmyCapacity([unit(level, 20, ['Meat Shield I'])], NaN, assumptions, {}).raw, qualityPool / .65)
    const { snapshot } = prepareMinionComparison(journal, research, { overrides: { effective_level: 11, groups: { 'storm-mage': { effective_level: level } } } })
    const group = snapshot.groups.find(g => g.id === 'storm-mage')
    assert.equal(group.eligible, true)
    assert.deepEqual(group.inputs.baseSpirit.value, [cost, cost])
    assert.equal(calculateArmy([{ ...u, base_spirit: [cost, cost] }], 22).max, Math.round(cost / 1.22))
  }
  // At level 17, independently rounded Life 859 + native ES 152 exceeds the base pool 1010.
  assert.equal(calculateArmyCapacity([unit(17)], NaN, assumptions, {}).raw, 1011)
  assert.equal(calculateArmyCapacity([unit(17, 20)], NaN, assumptions, {}).raw, 1183)
  const supported = calculateArmyMetrics([unit(11, 20, ['Cold Attunement', 'Controlled Destruction', 'Rapid Casting I'])], NaN, assumptions, {})
  near(supported.damage.singleTarget, 63.5 * .75 * 1.3 * 1.15 / 1.25)
  near(supported.freezePressure.singleTarget, 63.5 * .25 * 1.3 * 1.15 / 1.25)
  assert.throws(() => calculateArmyMetrics([unit(41)], NaN, assumptions, {}), /levels 1–40/)
})

test('base Arc uses distinct chain targets and explicit layout bounds without projectile or pulse credit', () => {
  const targets = input => calculateArmyHits([unit()], NaN, { ...assumptions, pack_targets: 9, ...input }, {})[0].packTargets
  assert.equal(targets({}), 3)
  assert.equal(targets({ unknown_pack_coverage: 'primary' }), 1)
  assert.equal(targets({ pack_targets: 1 }), 1)
  assert.equal(targets({ pack_targets: 2 }), 2)
  assert.equal(targets({ pack_formation: 'compact' }), 3)
  assert.equal(targets({ pack_radius_metres: 1.75 }), 3)
  assert.equal(targets({ pack_radius_metres: 1.751 }), 1)
  assert.equal(targets({ pack_formation: 'spread' }), 1)
  assert.equal(targets({ pack_formation: 'spread', unknown_pack_coverage: 'all' }), 3)
  const compatible = research.planning_catalog.supports.filter(s => s.compatible_groups.includes('storm-mage')).map(s => s.name)
  assert.deepEqual(compatible.sort(), ['Heft', 'Brutality I', 'Brutality II', 'Cold Attunement', 'Lightning Attunement', 'Fire Attunement', 'Rapid Casting I', 'Rapid Casting II', 'Controlled Destruction', 'Elemental Penetration', 'Meat Shield I', 'Meat Shield II', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Deep Freeze', 'Elemental Army', 'Last Gasp', 'Minion Mastery', 'Muster', 'Corrosion', 'Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II', 'Armour Demolisher I', 'Armour Demolisher II'].sort())
  for (const support of ['Multishot II', 'Pierce I', 'Magnified Area I', 'Elemental Armament II', 'Heavy Swing', 'Loyalty']) assert.throws(() => calculateArmyMetrics([unit(11, 0, [support])], NaN, assumptions, {}))
})

test('Storm Mage enables only the explicit Shock assumption and honors firing, prevention and fallback supports', () => {
  const { assumptions: reduced } = prepareMinionComparison(journal, research, { case: 'reducedUptime', overrides: { effective_level: 11, combat: { ranged_firing_uptime: .6 } } })
  assert.equal(minionFiringUptime('storm_mage', reduced), .6)
  assert.equal(minionFiringUptime('lightning_wraith', reduced), .75)
  assert.equal(comparisonCaseLabels.reducedUptime, 'Lightning Wraith uptime 75%')
  const a = { ...assumptions, shock_uptime: .5, lightning_firing_uptime: 0 }
  assert.equal(armyShockMultiplier([unit()], a), 1.1, 'No Lightning Wraith is required')
  for (const firing of [.01, 1]) assert.equal(armyShockMultiplier([unit()], { ...a, ranged_firing_uptime: firing }), 1.1, 'Whole-encounter Shock is not multiplied by firing again')
  for (const u of [{ ...unit(), count: 0 }, { ...unit(), presence: { present: 0, acting: 0 } }, { ...unit(), presence: { present: 1, acting: 0 } }]) assert.equal(armyShockMultiplier([u], a), 1)
  assert.equal(armyShockMultiplier([unit()], { ...a, ranged_firing_uptime: 0 }), 1)
  assert.equal(armyShockMultiplier([unit(11, 0, ['Brutality I'])], a), 1.1, '1.0.0 Brutality I halves Elemental damage rather than preventing Shock')
  assert.equal(armyShockMultiplier([{ ...unit(), supports: undefined }], a, { storm_mage: ['Brutality I'] }), 1.1)
  const brutalCold = calculateArmyMetrics([unit(11, 20, ['Cold Attunement', 'Brutality I'])], NaN, a, {})
  // Base mean 63.5 Lightning (9% crit, 1.25s cast): +25% Physical, Cold Attunement 25% halved, Lightning halved twice (0.25x), plus 1.1x Shock.
  near(brutalCold.damage.singleTarget, 63.5 * (.25 + .125 + .25) * 1.09 / 1.25 * 1.1)
  near(brutalCold.freezePressure.singleTarget, 63.5 * .125 * 1.09 / 1.25 * 1.1)
  assert.equal(armyShockMultiplier([unit(), { ...unit(), damage_profile: 'lightning_wraith' }], { ...a, lightning_firing_uptime: 1 }), 1.1, 'Sources do not stack Shock magnitude')
})

test('configured dead Storm Mages retain Muster type credit and full reservation without output', () => {
  const options = { overrides: { effective_level: 11, spirit: 100, bones_of_ullr_efficiency_percent: 0, groups: { 'storm-mage': { presence: { present: 0, acting: 0 } } } } }
  const { snapshot, assumptions } = prepareMinionComparison(journal, research, options)
  const { candidate, reasons } = evaluateMusterCandidate(snapshot, assumptions, [{ group: 'storm-mage', count: 1, supports: [] }, { group: 'warrior', count: 2, supports: ['Muster'] }])
  assert.ok(candidate, JSON.stringify(reasons))
  assert.deepEqual(candidate.scenario.revivingTypes, ['storm-mage', 'warrior'])
  near(candidate.scenario.multiplier, 1.14)
  assert.equal(candidate.resources.spirit.max, 42)
  const storm = candidate.units.find(u => u.damage_profile === 'storm_mage')
  assert.deepEqual(calculateArmyCapacity([storm], NaN, assumptions, {}), { raw: 533, available: 0 })
  assert.equal(calculateArmyMetrics([storm], NaN, assumptions, {}).damage.averageDps, 0)
  assert.equal(armyShockMultiplier([storm], assumptions), 1)
  for (const change of [{ effective_level: 10, gem_level_bonus: 1 }, { effective_level: 11, groups: { 'storm-mage': { summoned: false } } }]) {
    const context = prepareMinionComparison(journal, research, { overrides: { ...options.overrides, ...change } })
    assert.equal(evaluateMusterCandidate(context.snapshot, context.assumptions, [{ group: 'storm-mage', count: 1, supports: ['Muster'] }]).candidate, null)
  }
})
