import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { armyShockMultiplier, calculateArmy, calculateArmyCapacity, calculateArmyHits, calculateArmyMetrics, minionFiringUptime, summarizeArmyHits } from './src/minion-budget.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal, reservationEfficiency } from './src/minion-planning.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

// Fixtures come from REFERENCES.md#skeletal-cleric-native-capacity-and-muster-type-checked-2026-12-10 (pinned PoB 2450f2fc).
const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = defaultPublicJournal, research = read('minions')
const assumptions = { ...research.damage_assumptions, shock_uptime: 1, warrior_attack_uptime: 1, ranged_firing_uptime: 1, lightning_firing_uptime: 1 }
const unit = (level = 13, quality = 0, supports = [], extra = {}) => ({ name: 'Skeletal Cleric', count: 1, effective_level: level, quality, damage_profile: 'cleric', supports, base_spirit: [21, 21], ...extra })
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)
const legal = ['Elemental Army', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Last Gasp', 'Magnified Area I', 'Magnified Area II', 'Meat Shield I', 'Meat Shield II', 'Minion Mastery', 'Muster', 'Rapid Casting I', 'Rapid Casting II']
const subsets = values => values.reduce((sets, value) => [...sets, ...sets.map(set => [...set, value])], [[]])

test('Cleric native Life/ES capacity matches independent pinned fixtures with zero damage, Freeze and Shock', () => {
  // floor(allyLife[2L] x 0.53), then Life round(85%) + ES round(15%), as Storm Mage at zero quality.
  for (const [level, base, pool] of [[1, 43, 43], [13, 674, 674], [17, 1010, 1011], [20, 1319, 1319]]) {
    assert.equal(Math.round(base * .85) + Math.round(base * .15), pool)
    for (const quality of [0, 20]) {
      assert.deepEqual(calculateArmyHits([unit(level, quality)], NaN, assumptions, {}), [], 'No invented heal or revival hit')
      const metrics = calculateArmyMetrics([unit(level, quality)], NaN, assumptions, {})
      assert.deepEqual(metrics.damage, { singleTarget: 0, multipleMobs: 0, averageDps: 0 })
      assert.deepEqual(metrics.freezePressure, { singleTarget: 0, multipleMobs: 0, averageDps: 0 })
      assert.equal(metrics.durability, pool, 'Revived-skeleton immunity quality grants no pool')
      near(calculateArmyCapacity([unit(level, quality, ['Meat Shield I'])], NaN, assumptions, {}).raw, pool / .65)
      assert.equal(armyShockMultiplier([unit(level, quality)], assumptions), 1, 'Cleric is never a Shock source')
    }
  }
  const present = { ...unit(13, 0, ['Meat Shield I', 'Rapid Casting I', 'Magnified Area I', 'Elemental Army', 'Last Gasp']), count: 3, presence: { present: .5, acting: .25 } }
  near(calculateArmyCapacity([present], NaN, assumptions, {}).available, 674 * 3 * .5 / .65)
  assert.equal(calculateArmyMetrics([present], NaN, assumptions, {}).damage.averageDps, 0)
  assert.throws(() => calculateArmyMetrics([unit(41)], NaN, assumptions, {}), /levels 1–40/)
  assert.throws(() => calculateArmyMetrics([unit(13, 0, [], { effective_level: undefined })], 13, assumptions, {}), /levels 1–40/)
})

test('Cleric reservation follows the pinned table with Undead and general minion efficiency', () => {
  const costs = [
    60, 44, 33, 27, 25, 25, 23, 23, 23, 22,
    22, 22, 21, 21, 21, 21, 20, 20, 20, 20,
    19, 19, 19, 19, 19, 18, 18, 18, 18, 18,
    17, 17, 17, 17, 17, 16, 16, 16, 16, 16,
  ]
  assert.deepEqual(research.planning_catalog.skills.find(s => s.id === 'cleric').reservation.costs, costs)
  for (const [level, cost] of [[13, 21], [20, 20], [26, 18], [40, 16]]) {
    for (const [overrides, efficiency] of [[{}, 0], [{ bones_of_ullr_efficiency_percent: 30 }, 30], [{ reservation_efficiency: { passives: [52971] } }, 0], [{ reservation_efficiency: { passives: [33240, 52971] } }, 12], [{ bones_of_ullr_efficiency_percent: 20, reservation_efficiency: { passives: [33240, 52971, 10315] } }, 32]]) {
      const { snapshot } = prepareMinionComparison(journal, research, { overrides: { effective_level: Math.min(20, level), gem_level_bonus: Math.max(0, level - 20), ...overrides } })
      const group = snapshot.groups.find(g => g.id === 'cleric')
      assert.equal(group.eligible, true)
      assert.deepEqual(group.inputs.baseSpirit.value, [cost, cost])
      assert.equal(reservationEfficiency(group.skill, snapshot.resources.reservationModifiers), efficiency, 'Easy Going is Companion-only')
      assert.equal(calculateArmy([{ ...unit(level), count: 2, base_spirit: [cost, cost] }], efficiency).max, 2 * Math.round(cost / (1 + efficiency / 100)))
    }
  }
})

test('Cleric accepts exactly its six legal supports and fills 2 to 5 sockets in full-support mode', () => {
  assert.deepEqual(research.planning_catalog.supports.filter(s => s.compatible_groups.includes('cleric')).map(s => s.name).sort(), legal)
  for (const support of ['Heft', 'Heavy Swing', 'Brutality I', 'Controlled Destruction', 'Loyalty', 'Cold Attunement', 'Lightning Attunement', 'Fire Attunement', 'Deep Freeze', 'Multishot II', 'Pierce I', 'Maim', 'Elemental Armament II', 'Corrosion', 'Armour Demolisher I']) {
    assert.throws(() => calculateArmyMetrics([unit(13, 0, [support])], NaN, assumptions, {}), /not legal on Skeletal Cleric|requires a (melee attack|companion) profile/)
    const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { effective_level: 13, spirit: 100 } })
    assert.ok(evaluateMusterCandidate(snapshot, a, [{ group: 'cleric', count: 1, supports: [support] }]).reasons.includes('Incompatible support: cleric'))
  }
  const groups = Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'cleric' }]))
  for (const require_full_supports of [true, false]) {
    for (const sockets of [2, 3, 4, 5]) {
      const result = compareMinionOptions(journal, research, { overrides: { effective_level: 13, spirit: 42, support_sockets: sockets, require_full_supports, groups } })
      assert.ok(result.rows.length, `${sockets} sockets (${require_full_supports ? 'full' : 'partial'}) has a legal Cleric set`)
      for (const row of result.rows) {
        for (const a of row.candidate.allocations) {
          assert.equal(a.group, 'cleric')
          assert.ok(require_full_supports ? a.supports.length === sockets : a.supports.length <= sockets)
          assert.ok(a.supports.every(name => legal.includes(name)))
        }
        assert.equal(row.candidate.metrics.damage.averageDps, 0)
      }
      assert.ok(result.rows[0].candidate.allocations[0].supports.includes('Meat Shield II'), 'Meat Shield II is the strongest scored Cleric support when unconstrained')
      assert.equal(result.rows[0].candidate.allocations[0].count, 2)
    }
  }
})

test('Cleric has zero firing uptime and survives encounter uptime basis when dead or low-acting', () => {
  for (const basis of ['conditional', 'encounter']) {
    for (const presence of [{ present: 1, acting: 1 }, { present: 0.5, acting: 0.25 }, { present: 0, acting: 0 }]) {
      assert.equal(minionFiringUptime('cleric', { ...assumptions, uptime_basis: basis, ranged_firing_uptime: 1 }, presence), 0)
    }
  }
  assert.throws(() => minionFiringUptime('cleric', { ...assumptions, uptime_basis: 'bad' }, { present: 1, acting: 1 }), /conditional or encounter/)
  assert.throws(() => minionFiringUptime('cleric', { ...assumptions, uptime_basis: 'encounter' }, { present: 0.2, acting: 0.5 }), /acting/i)
  for (const presence of [{ present: 0, acting: 0 }, { present: 0.5, acting: 0.25 }]) {
    const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, {
      overrides: {
        effective_level: 13,
        spirit: 100,
        bones_of_ullr_efficiency_percent: 0,
        combat: { uptime_basis: 'encounter', ranged_firing_uptime: 1 },
        groups: { cleric: { presence } },
      },
    })
    const { candidate, reasons } = evaluateMusterCandidate(snapshot, a, [{ group: 'cleric', count: 1, supports: ['Meat Shield I'] }, { group: 'reaver', count: 1, supports: ['Muster'] }])
    assert.ok(candidate, JSON.stringify(reasons))
    assert.deepEqual(candidate.scenario.revivingTypes, ['cleric', 'reaver'])
    near(candidate.scenario.multiplier, 1.14)
    const cleric = candidate.units.find(u => u.damage_profile === 'cleric')
    assert.equal(calculateArmyMetrics([cleric], NaN, a, {}).damage.averageDps, 0)
  }
})

test('selected Cleric supplies Undead Muster credit while dead and gains nothing from Muster itself', () => {
  const options = { overrides: { effective_level: 13, spirit: 100, bones_of_ullr_efficiency_percent: 0, groups: { cleric: { presence: { present: 0, acting: 0 } } } } }
  const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, options)
  const lone = evaluateMusterCandidate(snapshot, a, [{ group: 'reaver', count: 1, supports: ['Muster'] }]).candidate
  const { candidate, reasons } = evaluateMusterCandidate(snapshot, a, [{ group: 'cleric', count: 1, supports: ['Muster'] }, { group: 'reaver', count: 1, supports: ['Muster'] }])
  assert.ok(candidate, JSON.stringify(reasons))
  assert.deepEqual(candidate.scenario.revivingTypes, ['cleric', 'reaver'])
  near(candidate.scenario.multiplier, 1.14)
  // Raw hits scale linearly. Mitigated DPS does not, because armour reduction depends on hit size.
  const raw = c => summarizeArmyHits(calculateArmyHits(c.units, NaN, a, {}), 'raw').averageDps
  near(raw(candidate), raw(lone) * 1.14 / 1.07)
  assert.ok(candidate.metrics.damage.averageDps > lone.metrics.damage.averageDps)
  assert.equal(candidate.resources.spirit.max, 21 + 31)
  const cleric = candidate.units.find(u => u.damage_profile === 'cleric')
  assert.deepEqual(calculateArmyCapacity([cleric], NaN, a, {}), { raw: 674, available: 0 })
  assert.equal(calculateArmyMetrics([cleric], NaN, a, {}).damage.averageDps, 0)
  // Unselected, locked or disabled Clerics supply no type.
  near(evaluateMusterCandidate(snapshot, a, [{ group: 'cleric', count: 0, supports: [] }, { group: 'reaver', count: 1, supports: ['Muster'] }]).candidate.scenario.multiplier, 1.07)
  for (const change of [{ effective_level: 12, gem_level_bonus: 1 }, { effective_level: 13, groups: { cleric: { summoned: false } } }]) {
    const context = prepareMinionComparison(journal, research, { overrides: { ...options.overrides, ...change } })
    assert.equal(evaluateMusterCandidate(context.snapshot, context.assumptions, [{ group: 'cleric', count: 1, supports: [] }, { group: 'reaver', count: 1, supports: ['Muster'] }]).candidate, null)
  }
})

test('default level 7 searches exclude Cleric until engraving 13', () => {
  for (const level of [7, 12]) {
    const { snapshot } = prepareMinionComparison(defaultPublicJournal, research, { overrides: { effective_level: level, gem_level_bonus: 6 } })
    const group = snapshot.groups.find(g => g.id === 'cleric')
    assert.equal(group.eligible, false)
    assert.match(group.missing.join(), /common gem level 13 to engrave Skeletal Cleric/)
  }
  const result = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...publicDefaultInputs, spirit: 100 } })
  assert.ok(result.rows.length)
  assert.ok(result.rows.every(row => row.candidate.allocations.every(a => a.group !== 'cleric')))
})

test('Cleric search matches independent exhaustive enumeration in regular and Muster contexts', () => {
  const r = structuredClone(research)
  const ids = ['cleric', 'reaver', 'warrior']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Meat Shield I', 'Muster', 'Elemental Army'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 3
  const b = structuredClone(journal)
  for (const spirit of [52, 73]) {
    for (const require_full_supports of [true, false]) {
      const overrides = { spirit, effective_level: 13, quality: 0, bones_of_ullr_efficiency_percent: 0, support_sockets: 2, require_full_supports, groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }])) }
      const { snapshot, assumptions: a } = prepareMinionComparison(b, r, { overrides })
      const cost = Object.fromEntries(ids.map(id => [id, snapshot.groups.find(g => g.id === id).inputs.baseSpirit.value[1]]))
      const exhaustive = []
      const visit = (index, rows, spent) => {
        if (spent > spirit) return
        if (index === ids.length) {
          const candidate = evaluateMusterCandidate(snapshot, a, rows).candidate
          if (candidate) exhaustive.push(candidate)
          return
        }
        visit(index + 1, rows, spent)
        const compatible = r.planning_catalog.supports.filter(s => s.compatible_groups.includes(ids[index])).map(s => s.name)
        for (const supports of subsets(compatible).filter(set => require_full_supports ? set.length === 2 : set.length <= 2)) {
          for (let count = 1; count <= 3; count++) visit(index + 1, [...rows, { group: ids[index], count, supports }], spent + count * cost[ids[index]])
        }
      }
      visit(0, [], 0)
      const expected = rankMinionCandidates(consume => exhaustive.forEach(consume), 'averageDps', false, a)
      const result = compareMinionOptions(b, r, { overrides })
      const label = `spirit=${spirit} full=${require_full_supports}`
      assert.deepEqual(result.reference, expected.reference, label)
      assert.deepEqual(result.rows.map(row => row.candidate.metrics), expected.rows.map(row => row.candidate.metrics), label)
      assert.deepEqual(result.rows.map(row => row.fitScore), expected.rows.map(row => row.fitScore), label)
      if (require_full_supports) assert.deepEqual(result.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)
      for (const row of result.rows) assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate.metrics, row.candidate.metrics, label)
      // Cleric earns ranked Muster slots through capacity and its extra Undead type, never through its own damage.
      const musterCleric = result.rows.find(row => row.candidate.allocations.some(x => x.group === 'cleric') && row.candidate.scenario.supportedGroups.some(g => g !== 'cleric'))
      assert.ok(musterCleric, label)
      assert.ok(musterCleric.candidate.scenario.revivingTypes.includes('cleric'), label)
      assert.ok(musterCleric.hitComponents.every(hit => hit.unit !== 'Skeletal Cleric'), label)
    }
  }
})

test('share links round-trip Cleric pool choices and per-skill settings', () => {
  const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  for (const [groups, pattern] of [[{ cleric: { summoned: false } }, /off=cleric/], [{ cleric: { summoned: true }, brute: { summoned: false } }, /on=cleric&off=brute/], [{ cleric: { effective_level: 15, support_sockets: 3 } }, /groups=/]]) {
    const state = { ...base, overrides: { ...publicDefaultInputs, effective_level: 13, groups: { ...publicDefaultInputs.groups, ...groups } } }
    const query = encodeShareUrl(state)
    assert.match(query, pattern)
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined, query)
    assert.deepEqual(decoded.state, { ...state, overrides: canonicalShareOverrides(state.overrides) })
    assert.equal(encodeShareUrl(decoded.state), query)
  }
})
