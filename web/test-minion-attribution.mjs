import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { armyShockMultiplier, calculateArmyCapacity, calculateArmyCapacityByUnit, calculateArmyHits, calculateArmyMetrics, summarizeArmyHits, summarizeHitsByUnit, unitEnablesShock } from './src/minion-budget.ts'
import { attributeMinions, attributionLine, attributionSummary, attributionTags, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal } from './src/minion-planning.ts'

const research = parse(readFileSync(new URL('../data/minions.yml', import.meta.url), 'utf8'))
const journal = defaultPublicJournal
const metrics = ['singleTarget', 'multipleMobs', 'averageDps']
const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${label}: ${a} != ${b}`)
const sum = (values, pick) => values.reduce((total, value) => total + pick(value), 0)
const allGroups = (extra = {}) => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: true, ...extra[s.id] }]))

function context(groups = {}, combat = {}) {
  return prepareMinionComparison(journal, research, { overrides: { spirit: 2000, effective_level: 14, attributes: { strength: 200, dexterity: 200, intelligence: 200 }, groups: allGroups(groups), combat } })
}
function evaluate({ snapshot, assumptions }, allocations) {
  const { candidate, reasons } = evaluateMusterCandidate(snapshot, assumptions, allocations)
  assert.ok(candidate, `Expected a feasible candidate: ${JSON.stringify(reasons)}`)
  const hits = calculateArmyHits(candidate.units, 1, assumptions, {})
  return { candidate, hits, breakdowns: attributeMinions(snapshot, candidate, assumptions, hits) }
}
function assertAdditive({ candidate, hits, breakdowns }, assumptions) {
  assert.equal(breakdowns.length, candidate.allocations.length)
  assert.deepEqual(breakdowns.map(b => b.group), candidate.allocations.map(a => a.group))
  const capacity = calculateArmyCapacity(candidate.units, 1, assumptions, {})
  for (const key of metrics) {
    near(sum(breakdowns, b => b.damage[key]), candidate.metrics.damage[key], `damage ${key}`)
    near(sum(breakdowns, b => b.damage[key]), summarizeArmyHits(hits)[key], `hit damage ${key}`)
    near(sum(breakdowns, b => b.freezePressure[key]), candidate.metrics.freezePressure[key], `freeze ${key}`)
    for (const share of ['damageShare', 'freezeShare']) {
      const total = sum(breakdowns, b => b[share][key])
      assert.ok(breakdowns.every(b => b[share][key] >= 0 && b[share][key] <= 1))
      assert.ok(total === 0 || Math.abs(total - 1) < 1e-12, `${share} ${key} sums to ${total}`)
    }
  }
  assert.equal(sum(breakdowns, b => b.capacity.raw), capacity.raw, 'Raw capacity is exactly additive')
  assert.equal(sum(breakdowns, b => b.capacity.available), capacity.available, 'Available capacity is exactly additive')
  near(capacity.available, candidate.metrics.durability, 'durability')
  const capacityShares = sum(breakdowns, b => b.capacityShare)
  assert.ok(capacityShares === 0 || Math.abs(capacityShares - 1) < 1e-12)
}

const fullMix = [
  { group: 'frost-mage', count: 2, supports: ['Muster'] }, { group: 'lightning-wraith', count: 1, supports: [] },
  { group: 'sniper', count: 1, supports: [] }, { group: 'warrior', count: 1, supports: [] }, { group: 'cleric', count: 1, supports: [] },
  { group: 'hound', count: 1, supports: [] }, { group: 'wolf-pack', count: 1, supports: [] },
]

test('per-minion damage, Freeze and capacity add up to army totals across mixed Undead and non-Undead lineups', () => {
  for (const [label, groups, allocations] of [
    ['Muster mix with Wolf Pack', {}, fullMix],
    ['Muster mix with Rhoa', {}, fullMix.map(a => a.group === 'wolf-pack' ? { ...a, group: 'rhoa-companion' } : a)],
    ['dead Warrior and Cleric', { warrior: { presence: { present: 0 } }, cleric: { presence: { present: 0 } } }, fullMix],
    ['partial presence without Muster', { 'frost-mage': { presence: { present: .7, acting: .5 } }, hound: { presence: { present: .5 } } }, fullMix.map(a => ({ ...a, supports: [] }))],
  ]) {
    const ctx = context(groups)
    const result = evaluate(ctx, allocations)
    assertAdditive(result, ctx.assumptions)
    const byGroup = Object.fromEntries(result.breakdowns.map(b => [b.group, b]))
    assert.ok(byGroup['frost-mage'].freezeShare.singleTarget > 0, `${label}: Frost Mage builds Freeze`)
    assert.equal(byGroup.cleric.damage.averageDps, 0, `${label}: Cleric has no modeled hits`)
    assert.equal(byGroup.cleric.damageShare.averageDps, 0)
    assert.ok(byGroup.cleric.capacity.raw > 0, `${label}: Cleric keeps its native Life and ES`)
  }
})

test('zero-hit Skeletal Cleric keeps an exact native capacity share and Muster type credit', () => {
  const ctx = context()
  const { candidate, breakdowns } = evaluate(ctx, [{ group: 'cleric', count: 1, supports: [] }, { group: 'warrior', count: 1, supports: ['Muster'] }])
  const [cleric, warrior] = breakdowns
  assert.equal(cleric.name, 'Skeletal Cleric')
  assert.deepEqual(cleric.damage, { singleTarget: 0, multipleMobs: 0, averageDps: 0 })
  assert.deepEqual(cleric.damageShare, { singleTarget: 0, multipleMobs: 0, averageDps: 0 })
  assert.deepEqual(cleric.capacity, calculateArmyCapacityByUnit(candidate.units, 1, ctx.assumptions, {})[0])
  assert.equal(cleric.capacityShare, cleric.capacity.available / (cleric.capacity.available + warrior.capacity.available))
  assert.equal(cleric.suppliesMusterType, true, 'Cleric adds an Undead reviving type for Muster')
  assert.equal(warrior.damageShare.singleTarget, 1)
  assert.match(attributionSummary({ unitBreakdowns: breakdowns, capacity: calculateArmyCapacity(candidate.units, 1, ctx.assumptions, {}), candidate }, 0, 'averageDps'), /^Boss DPS 0 \(0%\) · Pack DPS 0 \(0%\) · Available capacity [\d,]+ \(\d+%\)$/)
})

test('Muster type tags cover configured Undead types only, including dead ones, and need a Muster socket', () => {
  const dead = context({ warrior: { presence: { present: 0 } }, cleric: { presence: { present: 0 } } })
  const withMuster = evaluate(dead, fullMix.map(a => a.group === 'wolf-pack' ? { ...a, group: 'rhoa-companion' } : a))
  for (const b of withMuster.breakdowns) {
    assert.equal(b.suppliesMusterType, !['hound', 'rhoa-companion'].includes(b.group), `${b.group} Muster type credit`)
  }
  assert.ok(withMuster.breakdowns.find(b => b.group === 'warrior').suppliesMusterType, 'Dead Warrior keeps its type credit')
  assert.ok(withMuster.breakdowns.find(b => b.group === 'cleric').suppliesMusterType, 'Dead Cleric keeps its type credit')
  assert.equal(withMuster.breakdowns.find(b => b.group === 'warrior').capacity.available, 0)
  const wolves = evaluate(context(), fullMix)
  assert.equal(wolves.breakdowns.find(b => b.group === 'wolf-pack').suppliesMusterType, false)
  const regular = evaluate(context(), fullMix.map(a => ({ ...a, supports: [] })))
  assert.ok(regular.breakdowns.every(b => !b.suppliesMusterType), 'No Muster socket means no Muster type tags')
  assert.equal(regular.candidate.scenario.supportedGroups.length, 0)
})

test('only firing native-Lightning minions enable assumed Shock, including under Brutality I', () => {
  const lightning = { name: 'Lightning Wraith', count: 1, damage_profile: 'lightning_wraith', effective_level: 14, base_spirit: [1, 1], supports: [] }
  const storm = { name: 'Storm Mage', count: 1, damage_profile: 'storm_mage', effective_level: 14, base_spirit: [1, 1], supports: [] }
  const mage = { name: 'Skeletal Frost Mage', count: 1, damage_profile: 'mage_current', effective_level: 14, base_spirit: [1, 1], supports: [] }
  const base = { ...research.damage_assumptions, shock_uptime: .5 }
  assert.equal(unitEnablesShock(lightning, base), true)
  assert.equal(unitEnablesShock(storm, base), true)
  assert.equal(unitEnablesShock({ ...lightning, supports: ['Brutality I'] }, base), true, 'Brutality I still leaves a Lightning hit in this model')
  assert.equal(unitEnablesShock(mage, base), false)
  assert.equal(unitEnablesShock(lightning, { ...base, shock_uptime: 0 }), false)
  assert.equal(unitEnablesShock(lightning, { ...base, lightning_firing_uptime: 0 }), false)
  assert.equal(unitEnablesShock(storm, { ...base, ranged_firing_uptime: 0 }), false)
  assert.equal(unitEnablesShock({ ...lightning, presence: { present: 0 } }, base), false)
  assert.equal(unitEnablesShock({ ...lightning, count: 0 }, base), false)
  for (const units of [[lightning, mage], [storm, mage], [mage], [{ ...lightning, presence: { present: 0 } }, mage]]) {
    assert.equal(armyShockMultiplier(units, base) > 1, units.some(unit => unitEnablesShock(unit, base)), 'Tags agree with the army Shock multiplier')
  }
  const shocked = evaluate(context({}, { shock_uptime: .5 }), fullMix)
  assert.deepEqual(shocked.breakdowns.filter(b => b.enablesShock).map(b => b.group), ['lightning-wraith'])
  assert.ok(attributionTags(shocked.breakdowns.find(b => b.group === 'lightning-wraith')).includes('Enables assumed Shock'))
  const calm = evaluate(context({}, { shock_uptime: 0 }), fullMix)
  assert.ok(calm.breakdowns.every(b => !b.enablesShock))
  const idle = evaluate(context({}, { shock_uptime: .5, lightning_firing_uptime: 0 }), fullMix)
  assert.ok(idle.breakdowns.every(b => !b.enablesShock))
})

test('per-unit helpers stay aligned with zero-count units and reject ambiguous names', () => {
  const assumptions = { ...research.damage_assumptions, shock_uptime: 0 }
  const units = [
    { name: 'Skeletal Warrior', count: 0, damage_profile: 'warrior', effective_level: 7, base_spirit: [1, 1], supports: [] },
    { name: 'Skeletal Frost Mage', count: 2, damage_profile: 'mage_current', effective_level: 7, base_spirit: [1, 1], supports: [] },
  ]
  const hits = calculateArmyHits(units, 1, assumptions, {})
  const byUnit = summarizeHitsByUnit(hits, units)
  assert.deepEqual(byUnit[0], { singleTarget: 0, multipleMobs: 0, averageDps: 0 })
  assert.deepEqual(byUnit[1], calculateArmyMetrics(units, 1, assumptions, {}).damage)
  assert.deepEqual(calculateArmyCapacityByUnit(units, 1, assumptions, {})[0], { raw: 0, available: 0 })
  assert.throws(() => summarizeHitsByUnit(hits, [units[1], { ...units[1] }]), /distinct minion names/)
  assert.throws(() => summarizeHitsByUnit(hits, [units[0]]), /no selected minion/)
})

test('every ranked comparison row carries aligned attribution and a semicolon-free share line', () => {
  for (const metric of metrics) {
    const result = compareMinionOptions(journal, research, { metric, overrides: { spirit: 150, effective_level: 14, groups: allGroups({ 'rhoa-companion': { summoned: false } }) } })
    assert.ok(result.rows.length > 0)
    for (const row of result.rows) {
      assertAdditive({ candidate: row.candidate, hits: row.hitComponents, breakdowns: row.unitBreakdowns }, result.assumptions)
      assert.deepEqual(row.unitBreakdowns.map(b => b.name), row.candidate.units.map(u => u.name))
      for (const i of row.unitBreakdowns.keys()) {
        const line = attributionLine(row, i, metric)
        assert.doesNotMatch(line, /;/)
        assert.match(line, /^Boss DPS [\d,]+ \((<1|\d+)%\) · Pack DPS [\d,]+ \((<1|\d+)%\)/)
        assert.equal(line.includes(' · Freeze '), row.candidate.metrics.freezePressure[metric] > 0)
      }
    }
  }
})

test('dead-only armies fall back to raw capacity shares', () => {
  const ctx = context({ warrior: { presence: { present: 0 } }, cleric: { presence: { present: 0 } } })
  const { candidate, breakdowns } = evaluate(ctx, [{ group: 'warrior', count: 2, supports: [] }, { group: 'cleric', count: 1, supports: [] }])
  const capacity = calculateArmyCapacity(candidate.units, 1, ctx.assumptions, {})
  assert.equal(capacity.available, 0)
  assert.ok(capacity.raw > 0)
  for (const b of breakdowns) assert.equal(b.capacityShare, b.capacity.raw / capacity.raw)
  assert.match(attributionSummary({ unitBreakdowns: breakdowns, capacity, candidate }, 0, 'averageDps'), /Raw capacity [\d,]+ \(\d+%\)$/)
})
