import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmy, calculateArmyCapacity, calculateArmyHits, calculateArmyMetrics } from './src/minion-budget.ts'
import { prepareMinionComparison } from './src/minion-comparison.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const assumptions = { ...research.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1 }
const unit = (level = 13, quality = 0, supports = []) => ({ name: 'Skeletal Brute', count: 1, effective_level: level, quality, damage_profile: 'brute', supports, base_spirit: [51, 51] })
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

test('Brute basic attacks, native Life and Spirit match independent pinned fixtures', () => {
  // 1.0.0 L956 (+20% general damage): 2.4x damage, 30% spread, 1.75s cadence, 5% crit and 1.2x Life.
  for (const [level, endpoints, dps, life, cost] of [
    [1, [6, 12], 5.4, 99, 165],
    [7, [48, 90], 41.4, 678, 58],
    [13, [134, 249], 114.9, 1526, 51],
    [16, [204, 380], 175.2, 2080, 51],
    [20, [342, 636], 293.4, 2988, 48],
  ]) {
    const u = unit(level), hits = calculateArmyHits([u], NaN, assumptions, {})
    assert.equal(hits.length, 1, 'No invented Bonebreaker, shockwave or command hit')
    assert.equal(hits[0].component, 'Automatic attack')
    assert.equal(hits[0].packTargets, 1)
    assert.equal(hits[0].impactRadiusMetres, undefined)
    assert.deepEqual(hits[0].nonCritical.raw.physical, endpoints)
    assert.deepEqual(hits[0].nonCritical.raw.cold, [0, 0])
    near(hits[0].nonCritical.rate, .95 / 1.75)
    near(hits[0].critical.rate, .05 / 1.75)
    const metrics = calculateArmyMetrics([u], NaN, assumptions, {})
    near(metrics.damage.singleTarget, dps)
    near(metrics.damage.multipleMobs, dps)
    assert.equal(metrics.freezePressure.singleTarget, 0)
    assert.equal(metrics.durability, life)
    assert.deepEqual(calculateArmyMetrics([unit(level, 20)], NaN, assumptions, {}), metrics, 'Stun quality grants no damage, Freeze or Life benefit')
    near(calculateArmyCapacity([unit(level, 20, ['Meat Shield I'])], NaN, assumptions, {}).raw, life / .65)
    const { snapshot } = prepareMinionComparison(journal, research, { overrides: { effective_level: 13, groups: { brute: { effective_level: level } } } })
    const group = snapshot.groups.find(g => g.id === 'brute')
    assert.equal(group.eligible, true)
    assert.deepEqual(group.inputs.baseSpirit.value, [cost, cost])
    assert.equal(calculateArmy([{ ...u, base_spirit: [cost, cost] }], 22).max, Math.round(cost / 1.22))
  }
  assert.throws(() => calculateArmyMetrics([unit(41)], NaN, assumptions, {}), /levels 1–40/)
})

test('Brute supports and availability affect only its basic melee profile', () => {
  const compatible = research.planning_catalog.supports.filter(s => s.compatible_groups.includes('brute')).map(s => s.name)
  assert.deepEqual(compatible.sort(), ['Heavy Swing', 'Heft', 'Brutality I', 'Brutality II', 'Cold Attunement', 'Lightning Attunement', 'Fire Attunement', 'Elemental Armament I', 'Elemental Armament II', 'Elemental Penetration', 'Meat Shield I', 'Meat Shield II', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Deep Freeze', 'Elemental Army', 'Last Gasp', 'Maim', 'Minion Mastery', 'Muster', 'Rage I', 'Rage II', 'Rapid Attacks I', 'Rapid Attacks II', 'Corrosion', 'Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II', 'Armour Demolisher I', 'Armour Demolisher II'].sort())
  const physical = calculateArmyMetrics([unit(13, 20, ['Heavy Swing', 'Heft', 'Brutality I'])], NaN, assumptions, {})
  near(physical.damage.singleTarget, (134 + 249 * 1.3) / 2 * 1.35 * 1.25 * 1.05 * .9 / 1.75)
  assert.equal(physical.freezePressure.singleTarget, 0)
  const cold = calculateArmyMetrics([unit(13, 20, ['Cold Attunement', 'Elemental Armament II', 'Meat Shield I'])], NaN, assumptions, {})
  near(cold.damage.singleTarget, (191.5 + 191.5 * .25 * 1.25) * 1.05 * .65 / 1.75)
  near(cold.freezePressure.singleTarget, 191.5 * .25 * 1.25 * 1.05 * .65 / 1.75)
  const u = { ...unit(), count: 2, presence: { present: .8, acting: .4 } }
  const available = calculateArmyMetrics([u], NaN, { ...assumptions, warrior_attack_uptime: .5, ranged_firing_uptime: 0 }, {})
  near(available.damage.singleTarget, 114.9 * 2 * .4 * .5)
  near(available.durability, 1526 * 2 * .8)
  for (const support of ['Rapid Casting I', 'Controlled Destruction', 'Loyalty', 'Multishot II', 'Pierce I', 'Magnified Area I']) {
    const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { effective_level: 13, spirit: 200 } })
    assert.equal(evaluateMusterCandidate(snapshot, a, [{ group: 'brute', count: 1, supports: [support] }]).candidate, null)
  }
})

test('configured dead Brutes retain Muster credit and Spirit without automatic output', () => {
  const options = { overrides: { effective_level: 13, spirit: 100, bones_of_ullr_efficiency_percent: 0, groups: { brute: { presence: { present: 0, acting: 0 } } } } }
  const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, options)
  const { candidate, reasons } = evaluateMusterCandidate(snapshot, a, [{ group: 'brute', count: 1, supports: [] }, { group: 'warrior', count: 2, supports: ['Muster'] }])
  assert.ok(candidate, JSON.stringify(reasons))
  assert.deepEqual(candidate.scenario.revivingTypes, ['brute', 'warrior'])
  near(candidate.scenario.multiplier, 1.14)
  assert.equal(candidate.resources.spirit.max, 51)
  const brute = candidate.units.find(u => u.damage_profile === 'brute')
  assert.deepEqual(calculateArmyCapacity([brute], NaN, a, {}), { raw: 1526, available: 0 })
  assert.equal(calculateArmyMetrics([brute], NaN, a, {}).damage.averageDps, 0)
  for (const change of [{ effective_level: 12, gem_level_bonus: 1 }, { effective_level: 13, groups: { brute: { summoned: false } } }]) {
    const context = prepareMinionComparison(journal, research, { overrides: { ...options.overrides, ...change } })
    assert.equal(evaluateMusterCandidate(context.snapshot, context.assumptions, [{ group: 'brute', count: 1, supports: ['Muster'] }]).candidate, null)
  }
})
