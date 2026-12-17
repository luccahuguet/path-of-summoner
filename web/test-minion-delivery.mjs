import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyHits, hasNoModeledHits, minionActionTiming } from './src/minion-budget.ts'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { deliveryFields, minionActionSummary, minionDeliveryDetails } from './src/minion-delivery.ts'
import { validatePlanningCatalog } from './src/minion-planning.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions'), catalog = research.planning_catalog
const skill = id => catalog.skills.find(s => s.id === id)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`)

test('pinned delivery distinguishes actor range, impact radius and unresolved spell reach', () => {
  validatePlanningCatalog(catalog)
  // Native actor fields from Minions.lua / Spectres.lua, not measured firing limits.
  const expected = { sniper: [1.5, 80], warrior: [1, 12], 'frost-mage': [1.25, 80], 'storm-mage': [1.25, 80], 'frost-wraith': [1.5, 6], 'lightning-wraith': [1.5, 6], 'vaal-guard': [2, 10], 'gargantuan-wasp': [1.755, 12], 'plague-harvester': [1.755, 12], 'powered-zealot': [1.2, 20], 'unearthed-runecaster': [1.33, 14], 'faridun-impaler': [1.5, 21], 'forgotten-stag': [1.5, 17], arsonist: [1, 80], reaver: [.83, 14], brute: [1.75, 16], cleric: [1, 80], hound: [.75, 10], 'wolf-pack': [.8, 12], 'rhoa-companion': [1.23, 16], 'ravenous-swarm': [.7, 1] }
  assert.equal(catalog.skills.length, Object.keys(expected).length)
  assert.equal(catalog.source.game_patch, '1.0.0')
  for (const s of catalog.skills) {
    const values = s.delivery.values, details = minionDeliveryDetails(catalog, s)
    assert.deepEqual([values.base_interval_seconds.value, values.actor_range_units.value], expected[s.id])
    assert.deepEqual(Object.keys(values).sort(), Object.keys(deliveryFields).sort())
    assert.ok(details.every(d => d.patch === catalog.source.game_patch && d.commit === catalog.source.commit && d.source.includes(`/blob/${catalog.source.commit}/`)))
    for (const key of ['melee_reach_metres', 'firing_distance_metres', 'acquisition_distance_metres', 'projectile_speed_metres_per_second', 'chain_distance_metres']) {
      const knownChain = s.id === 'storm-mage' && key === 'chain_distance_metres'
      assert.equal(values[key].value, knownChain ? 3.5 : null)
      assert.equal(values[key].kind, knownChain ? 'sourced' : 'unknown')
    }
    assert.equal(details.find(d => d.label === 'Effective firing distance').text, 'Unknown')
  }
  assert.equal(skill('frost-wraith').delivery.values.base_interval_seconds.kind, 'assumed')
  assert.match(skill('frost-wraith').delivery.values.base_interval_seconds.note, /launch skill is absent/)
  assert.equal(skill('lightning-wraith').delivery.values.base_interval_seconds.kind, 'sourced')
  assert.equal(skill('frost-mage').delivery.values.projectile_lifetime_ms.value, 180)
  assert.equal(skill('powered-zealot').delivery.values.projectile_lifetime_ms.value, 2000)
  for (const [id, text] of [['frost-mage', '8 game units (0.8 m)'], ['arsonist', '16 game units (1.6 m)']]) assert.equal(minionDeliveryDetails(catalog, skill(id)).find(d => d.label === 'Base impact radius').text, text)
  assert.equal(skill('arsonist').delivery.values.detonation_time_ms.value, 2000)
  assert.match(skill('arsonist').delivery.values.detonation_time_ms.note, /not a guaranteed hit delay/)
})

test('delivery validation rejects missing fields, invalid evidence, ambiguous unknowns and timing drift', () => {
  for (const mutate of [
    s => delete s.delivery,
    s => s.delivery.version = 2,
    s => s.delivery.actor = null,
    s => s.delivery.skill = '',
    s => s.delivery.components = [],
    s => s.delivery.action = 'cast',
    s => s.profiles = [],
    s => delete s.delivery.values.firing_distance_metres,
    s => s.delivery.values.extra = s.delivery.values.actor_range_units,
    s => s.delivery.values.actor_range_units.value = Infinity,
    s => s.delivery.values.actor_range_units.value = -1,
    s => s.delivery.values.actor_range_units.value = null,
    s => s.delivery.values.actor_range_units.kind = 'observed',
    s => s.delivery.values.actor_range_units.source = 'missing#L1',
    s => s.delivery.values.actor_range_units.source = 'minions#not-a-line',
    s => s.delivery.values.actor_range_units.source = 'minions#L0',
    s => s.delivery.values.actor_range_units.source = 'minions#L10-L1',
    s => s.delivery.values.actor_range_units.source = 'minions#L1-L0',
    s => s.delivery.values.actor_range_units.source = 'minions#L9007199254740992',
    s => s.delivery.values.actor_range_units.source = 'minions#L1-L9007199254740992',
    s => s.delivery.values.actor_range_units.confidence = 'certain',
    s => s.delivery.values.actor_range_units.note = '',
    s => s.delivery.values.firing_distance_metres.value = 0,
    s => s.delivery.values.base_interval_seconds.value = 2,
    s => s.delivery.values.impact_radius_units = { ...s.delivery.values.actor_range_units, value: 8 },
  ]) {
    const changed = structuredClone(catalog)
    mutate(changed.skills[0])
    assert.throws(() => validatePlanningCatalog(changed))
  }
  for (const source of ['minions', 'minions#L1', 'minions#L1-L1']) {
    const changed = structuredClone(catalog)
    changed.skills[0].delivery.values.actor_range_units.source = source
    validatePlanningCatalog(changed)
  }
})

test('supported action rates reuse hit timing without summing correlated Ice Shard components', () => {
  const speedModifiers = { 'Rapid Casting I': 1.15, 'Rapid Attacks I': 1.15, 'Multishot II': .8, 'Heavy Swing': .9 }
  for (const s of catalog.skills) {
    if (hasNoModeledHits(s.profiles[0])) {
      // Cleric healing/resurrection are unmodeled: no calculator timing, no hit components.
      assert.throws(() => minionActionTiming(s.profiles[0]), /Missing damage profile/)
      assert.deepEqual(calculateArmyHits([{ name: s.name, count: 2, base_spirit: [0, 0], role: 'fixture', damage_profile: s.profiles[0], effective_level: 13, supports: ['Rapid Casting I'] }], 7, { ...research.damage_assumptions, shock_uptime: 0 }, {}), [])
      assert.equal(minionActionSummary(s), 'No modeled hits. Heal Buff and Skeleton resurrection unmodeled. Native capacity and Muster type only.')
      continue
    }
    const supports = Object.keys(speedModifiers).filter(name => catalog.supports.find(support => support.name === name).compatible_groups.includes(s.id))
    if (s.id === 'vaal-guard') assert.deepEqual([...supports].sort(), ['Multishot II', 'Rapid Attacks I'])
    const timing = minionActionTiming(s.profiles[0], supports)
    const speed = supports.reduce((rate, name) => rate * speedModifiers[name], 1)
    near(timing.rate, s.id === 'vaal-guard' ? 0.5 : speed / s.delivery.values.base_interval_seconds.value)
    const unit = { name: s.name, count: 2, base_spirit: [0, 0], role: 'fixture', damage_profile: s.profiles[0], effective_level: 7, quality: 20, spectre: s.species !== null, supports }
    const assumptions = { ...research.damage_assumptions, warrior_attack_uptime: .5, ranged_firing_uptime: .75, lightning_firing_uptime: .75, shock_uptime: 0 }
    const hits = calculateArmyHits([unit], 7, assumptions, {})
    assert.deepEqual(hits.map(h => h.component), s.delivery.components)
    for (const hit of hits) near(hit.nonCritical.rate + hit.critical.rate, timing.rate * 2 * (s.tags.includes('melee') ? .5 : .75))
    assert.ok(minionActionSummary(s, supports).includes(`${new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(timing.rate)} actions/s per minion`))
  }
  near(minionActionTiming('mage_current', ['Rapid Casting I']).rate, 1.15 / 1.25)
  assert.equal(skill('frost-mage').delivery.components.length, 2)
  for (const profile of ['missing', 'constructor', 'toString']) assert.throws(() => minionActionTiming(profile), /Missing damage profile/)
})

test('actor and firing reach metadata cannot change either ranking mode', () => {
  const fixture = structuredClone(research)
  fixture.planning_catalog.supports = fixture.planning_catalog.supports.filter(s => s.name === 'Cold Attunement')
  for (const s of fixture.planning_catalog.skills) s.max_count = s.id === 'warrior' ? 2 : 1
  const changed = structuredClone(fixture)
  for (const s of changed.planning_catalog.skills) {
    s.delivery.values.actor_range_units.value *= 10
    for (const key of ['firing_distance_metres']) s.delivery.values[key] = { ...s.delivery.values[key], value: 100, kind: 'assumed', confidence: 'low', note: 'Inert metadata fixture, not a game observation.' }
  }
  const stable = result => JSON.parse(JSON.stringify(result, (key, value) => key === 'elapsedMs' || key === 'snapshot' ? undefined : value))
  for (const includeSupportVariants of [false, true]) {
    const options = { includeSupportVariants, overrides: { spirit: 14, effective_level: 7, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(catalog.skills.map(s => [s.id, { base_spirit: [2, 2], ...(s.id === 'hound' ? { summoned: true } : {}) }])) } }
    assert.deepEqual(stable(compareMinionOptions(journal, changed, options)), stable(compareMinionOptions(journal, fixture, options)))
  }
})
