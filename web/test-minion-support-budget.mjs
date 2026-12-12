import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { calculateArmyMetrics } from './src/minion-budget.ts'
import { candidateSupportInventoryUsage, formatSupportInventory, formatSupportInventoryUsage, matchSupportInventory, normalizeMinionPlanning, supportGemBudgetSummary } from './src/minion-planning.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => parse(readFileSync(new URL(`../data/${name}.yml`, import.meta.url), 'utf8'))
const journal = createTestJournal(), research = read('minions')
const allocation = (group, count = 1, supports = []) => ({ group, count, supports })
const cost = candidate => candidate.allocations.reduce((n, a) => n + a.supports.length, 0)
const subsets = values => values.reduce((sets, value) => [...sets, ...sets.map(set => [...set, value])], [[]])

test('support budgets accept any nonnegative whole number and count filled slots, independently of actors and Spirit', () => {
  assert.equal(normalizeMinionPlanning(journal, research).resources.maxSupportGems, null)
  for (const value of [0, 1, 3, 5, 12, Number.MAX_SAFE_INTEGER]) assert.equal(normalizeMinionPlanning(journal, research, { max_support_gems: value }).resources.maxSupportGems, value)
  for (const value of [-1, 1.5, null, false, '4', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => normalizeMinionPlanning(journal, research, { max_support_gems: value }), /Support gem limit/)
  const { snapshot, assumptions } = prepareMinionComparison(journal, research, { overrides: { spirit: 1000, effective_level: 10, max_support_gems: 3 } })
  const supports = ['Cold Attunement', 'Heft', 'Meat Shield I']
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('warrior', 10, supports)]).candidate, 'Ten Warriors share three gems')
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('warrior', 2), allocation('frost-mage', 1, supports)]).candidate, 'Empty slots and free Warriors do not consume gems')
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('warrior', 2, ['Heft']), allocation('frost-mage', 1, supports)]).reasons.includes('Support gem budget'), 'Filled supports on a granted skill consume gems')
  const spectres = [allocation('frost-wraith', 1, ['Cold Attunement', 'Heft']), allocation('lightning-wraith', 1, ['Cold Attunement', 'Heft'])]
  assert.ok(evaluateMusterCandidate(snapshot, assumptions, spectres).reasons.includes('Support gem budget'), 'Separate species have separate supports despite sharing a Muster type')
  snapshot.resources.maxSupportGems = 0
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('warrior', 2), allocation('frost-mage')]).candidate)
  assert.equal(evaluateMinionCandidate(snapshot, assumptions, [allocation('warrior', 2, ['Heft'])]).candidate, null)
  const regular = searchRegularMinions(snapshot, assumptions, { allowedGroups: ['warrior', 'frost-mage'], requiredTypes: ['warrior', 'frost-mage'] })
  assert.ok(regular.candidates.length, 'Required types can be unsupported')
  assert.ok(regular.candidates.every(c => cost(c) === 0))
  snapshot.resources.maxSupportGems = 1
  snapshot.groups.find(g => g.id === 'warrior').skill.max_count = 2
  snapshot.groups.find(g => g.id === 'frost-mage').skill.max_count = 1
  const policy = { allowedGroups: ['warrior', 'frost-mage'], fixedSupports: { warrior: ['Cold Attunement'], 'frost-mage': ['Cold Attunement'] } }
  const bounded = createMinionRankingSearch(snapshot, assumptions, 'averageDps')(policy, () => assert.fail('An over-budget fixed setup cannot be emitted'), undefined, () => true, undefined, { damage: 1, durability: 1, freezePressure: 1 })
  assert.equal(bounded.statistics.loadouts, 0, 'An infeasible support policy cannot claim a feasible scenario')
  snapshot.resources.maxSupportGems = -1
  assert.throws(() => evaluateMinionCandidate(snapshot, assumptions, []), /Support gem limit/, 'Public mutable snapshots are validated')
})

test('partial support budgets match independent exhaustive allocation across metrics, modes, regular/Muster search and cached replays', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  const ids = ['warrior', 'frost-mage', 'lightning-wraith']
  // Neutral Heft on casters exercises equivalent numeric states with different costs.
  const names = ['Cold Attunement', 'Heft', 'Meat Shield I', 'Muster']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => names.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  b.current_minions.free_warriors_from_sceptre = 1
  const overrides = { require_full_supports: false, spirit: 4, effective_level: 10, quality: 0, bones_of_ullr_efficiency_percent: 0,
    target: { armour: 0, cold_resistance: 0, fire_resistance: 0, lightning_resistance: 0, freeze_threshold: 210 },
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, ids.includes(s.id) ? { base_spirit: s.id === 'lightning-wraith' ? [0, 0] : [2, 2] } : { summoned: false }])) }
  const { snapshot, assumptions } = prepareMinionComparison(b, r, { overrides })
  const exhaustive = []
  const visit = (index, rows) => {
    if (index === ids.length) {
      const candidate = evaluateMusterCandidate(snapshot, assumptions, rows).candidate
      assert.ok(candidate)
      exhaustive.push(candidate)
      return
    }
    visit(index + 1, rows)
    for (const supports of subsets(names)) visit(index + 1, [...rows, allocation(ids[index], 1, supports)])
  }
  visit(0, [])
  assert.ok(exhaustive.some(c => c.allocations.length === 3 && cost(c) === 0))
  for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const variants of [false, true]) {
    const replay = createMusterRankingSearch(snapshot, assumptions, undefined, metric, !variants)
    const regularReplay = createMinionRankingSearch(snapshot, assumptions, metric, !variants)
    for (const cap of [0, 1, 3, 5, null, 1]) {
      snapshot.resources.maxSupportGems = cap
      const allowed = exhaustive.filter(c => cap === null || cost(c) <= cap)
      const expected = rankMinionCandidates(consume => allowed.forEach(consume), metric, variants, assumptions)
      const actual = rankMinionCandidates((consume, canImprove, reference) => replay.batch(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
      const label = `${metric}/${variants}/${cap}`
      assert.deepEqual(actual.reference, expected.reference, label)
      assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)
      const result = compareMinionOptions(b, r, { metric, includeSupportVariants: variants, overrides: { ...overrides, ...(cap === null ? {} : { max_support_gems: cap }) } })
      assert.deepEqual(result.reference, expected.reference, label)
      assert.deepEqual(result.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)
      for (const [i, row] of result.rows.entries()) {
        assert.ok(cap === null || cost(row.candidate) <= cap)
        assert.deepEqual(row.candidate.metrics, expected.rows[i].candidate.metrics)
        assert.equal(row.fitScore, expected.rows[i].fitScore)
        assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate, row.candidate)
      }
      const regular = allowed.filter(c => c.allocations.every(a => !a.supports.includes('Muster'))).map(c => evaluateMinionCandidate(snapshot, assumptions, c.allocations).candidate)
      const regularExpected = rankMinionCandidates(consume => regular.forEach(consume), metric, variants, assumptions)
      const regularActual = rankMinionCandidates((consume, canImprove, reference) => regularReplay({}, consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
      assert.deepEqual(regularActual.reference, regularExpected.reference, label)
      assert.deepEqual(regularActual.rows.map(row => row.candidate.id), regularExpected.rows.map(row => row.candidate.id), label)
    }
  }
})

test('utility fills only remaining budget and leaves numeric ranks and scores unchanged', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  b.current_minions.free_warriors_from_sceptre = 1
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Muster', 'Deep Freeze', 'Elemental Army'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  const overrides = { require_full_supports: false, spirit: 100, effective_level: 10, groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage'].includes(s.id) }])) }
  const numericResearch = structuredClone(r)
  numericResearch.planning_catalog.supports = numericResearch.planning_catalog.supports.filter(s => ['Cold Attunement', 'Muster'].includes(s.name))
  for (const max_support_gems of [0, 1, 3, 5]) for (const includeSupportVariants of [false, true]) {
    const options = { overrides: { ...overrides, max_support_gems }, includeSupportVariants }
    const expected = compareMinionOptions(b, numericResearch, options)
    const result = compareMinionOptions(b, r, options)
    assert.deepEqual(result.reference, expected.reference)
    const cores = result.rows.map(row => evaluateMusterCandidate(expected.snapshot, expected.assumptions, row.candidate.allocations.map(a => ({ ...a, supports: a.supports.filter(name => ['Cold Attunement', 'Muster'].includes(name)) }))).candidate.id)
    assert.deepEqual(cores, expected.rows.map(row => row.candidate.id))
    for (const [i, row] of result.rows.entries()) {
      assert.ok(cost(row.candidate) <= max_support_gems)
      assert.deepEqual(row.candidate.metrics, expected.rows[i].candidate.metrics)
      assert.equal(row.fitScore, expected.rows[i].fitScore)
      assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate, row.candidate)
    }
    if (max_support_gems === 0) assert.ok(result.rows.some(row => row.candidate.allocations.length > 1 && cost(row.candidate) === 0))
    if (max_support_gems === 5) assert.ok(result.rows.some(row => row.utilitySupports.length))
  }
})

test('partial sets are the default, and explicit full sets match independent complete-set references and ranks, including utility choices', () => {
  assert.equal(normalizeMinionPlanning(journal, research).resources.requireFullSupports, false)
  assert.equal(normalizeMinionPlanning(journal, research, { require_full_supports: true }).resources.requireFullSupports, true)
  assert.equal(normalizeMinionPlanning(journal, research, { require_full_supports: false }).resources.requireFullSupports, false)
  for (const value of [null, 0, 1, 'false', [], {}]) assert.throws(() => normalizeMinionPlanning(journal, research, { require_full_supports: value }), /Require full supports/)
  const b = structuredClone(journal), r = structuredClone(research)
  b.current_minions.free_warriors_from_sceptre = 1
  const ids = ['warrior', 'frost-mage']
  const names = ['Cold Attunement', 'Heft', 'Meat Shield I', 'Muster', 'Deep Freeze', 'Elemental Army']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => names.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  const overrides = { spirit: 2, effective_level: 10, quality: 0, bones_of_ullr_efficiency_percent: 0, require_full_supports: true,
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, ids.includes(s.id) ? { base_spirit: [2, 2] } : { summoned: false }])) }
  const { snapshot, assumptions } = prepareMinionComparison(b, r, { overrides })
  const exhaustive = []
  const visit = (index, rows) => {
    if (index === ids.length) {
      const candidate = evaluateMusterCandidate(snapshot, assumptions, rows).candidate
      assert.ok(candidate)
      if (candidate.units.some(unit => unit.supports.includes('Deep Freeze') && calculateArmyMetrics([unit], 1, assumptions, {}).freezePressure.singleTarget === 0)) return
      exhaustive.push(candidate)
      return
    }
    visit(index + 1, rows)
    const compatible = r.planning_catalog.supports.filter(s => s.compatible_groups.includes(ids[index])).map(s => s.name)
    for (const supports of subsets(compatible).filter(s => s.length === 4)) visit(index + 1, [...rows, allocation(ids[index], 1, supports)])
  }
  visit(0, [])
  assert.ok(exhaustive.some(c => c.allocations.length === 2))
  for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const variants of [false, true]) {
    const replay = createMusterRankingSearch(snapshot, assumptions, undefined, metric, !variants, true)
    for (const cap of [0, 3, 5, 8, null, 5]) {
      snapshot.resources.maxSupportGems = cap
      const expected = rankMinionCandidates(consume => exhaustive.filter(c => cap === null || cost(c) <= cap).forEach(consume), metric, variants, assumptions)
      const actual = rankMinionCandidates((consume, canImprove, reference) => replay.batch(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
      const result = compareMinionOptions(b, r, { metric, includeSupportVariants: variants, overrides: { ...overrides, ...(cap === null ? {} : { max_support_gems: cap }) } })
      const label = `${metric}/${variants}/${cap}`
      assert.deepEqual(actual.reference, expected.reference, label)
      assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)
      assert.deepEqual(result.reference, expected.reference, label)
      assert.deepEqual(result.rows.map(({ utilitySupports, firstFreeze, freezeControl, hitComponents, unitBreakdowns, rawDamage, capacity, ...row }) => row), actual.rows, label)
      if (cap !== null && cap < 4) {
        assert.equal(result.rows.length, 0, `${label}: impossible full sets never rank an empty army`)
        assert.ok(result.diagnostics.some(d => d.code === 'full-supports-limit' && d.message === `Full support sets need 4 support gems per minion, but your support gem limit is ${cap}.`), label)
      }
      for (const row of result.rows) {
        assert.ok(row.candidate.allocations.length > 0, `${label}: empty armies are never ranked`)
        assert.ok(row.candidate.allocations.every(a => a.supports.length === 4))
        assert.ok(cap === null || cost(row.candidate) <= cap)
        assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate, row.candidate)
        assert.deepEqual(row.utilitySupports.map(s => [s.group, s.name]).sort(), row.candidate.allocations.flatMap(a => a.supports.filter(name => ['Deep Freeze', 'Elemental Army'].includes(name)).map(name => [a.group, name])).sort())
      }
    }
  }
  const sparse = structuredClone(r)
  sparse.planning_catalog.supports = sparse.planning_catalog.supports.filter(s => s.name === 'Cold Attunement')
  const full = compareMinionOptions(b, sparse, { overrides })
  assert.deepEqual(full.rows, [], 'Unfillable skills cannot enter full-set results and never rank an empty army')
  assert.ok(full.diagnostics.some(d => d.code === 'no-full-support-set' && d.message.includes('4-support')))
  assert.ok(full.diagnostics.some(d => d.code === 'full-supports-pool' && /4 compatible supports/.test(d.message)))
  const partial = compareMinionOptions(b, sparse, { overrides: { ...overrides, require_full_supports: false } })
  assert.ok(partial.rows.some(row => row.candidate.allocations.length === 2), 'Turning off full sets retains unsupported and partial skills')
  assert.ok(partial.rows.every(row => row.candidate.allocations.length > 0), 'Partial mode never ranks an empty army')
})

test('utility reports retain group/name ordering when the support catalog is reordered in either mode', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  b.current_minions.free_warriors_from_sceptre = 1
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Muster', 'Deep Freeze', 'Elemental Army'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 2
  const overrides = { spirit: 100, effective_level: 10, groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage'].includes(s.id) }])) }
  const reversed = structuredClone(r)
  reversed.planning_catalog.supports.reverse()
  for (const require_full_supports of [true, false]) for (const includeSupportVariants of [false, true]) for (const max_support_gems of [5, 8, undefined]) {
    const options = { overrides: { ...overrides, require_full_supports, max_support_gems }, includeSupportVariants }
    const expected = compareMinionOptions(b, r, options)
    const actual = compareMinionOptions(b, reversed, options)
    assert.ok(expected.rows.some(row => row.utilitySupports.length >= 2))
    assert.deepEqual(actual.rows.map(row => row.utilitySupports), expected.rows.map(row => row.utilitySupports))
    assert.deepEqual(actual.rows, expected.rows)
    assert.deepEqual(actual.reference, expected.reference)
  }
})

test('support_gems_by_level normalization, validation, greedy matching and replacement of max_support_gems', () => {
  assert.equal(normalizeMinionPlanning(journal, research).resources.supportGemsByLevel, null)
  assert.equal(normalizeMinionPlanning(journal, research, { support_gems_by_level: {} }).resources.supportGemsByLevel, null)
  const lucca = normalizeMinionPlanning(journal, research, { max_support_gems: 9, support_gems_by_level: { 1: 1, 2: 1 } })
  assert.deepEqual(lucca.resources.supportGemsByLevel, [1, 1, 0, 0, 0])
  assert.equal(lucca.resources.maxSupportGems, 2, 'Inventory replaces flat max_support_gems with its sum')
  assert.equal(formatSupportInventory(lucca.resources.supportGemsByLevel), 'Lv1 ×1 · Lv2 ×1 (2 total)')
  assert.equal(supportGemBudgetSummary(lucca), 'Support gems owned: Lv1 ×1 · Lv2 ×1 (2 total) · 0–4 supports per skill')

  const zero = normalizeMinionPlanning(journal, research, { support_gems_by_level: { 1: 0 } })
  assert.deepEqual(zero.resources.supportGemsByLevel, [0, 0, 0, 0, 0])
  assert.equal(zero.resources.maxSupportGems, 0)
  assert.equal(formatSupportInventory(zero.resources.supportGemsByLevel), '0 gems')

  // Reject malformed inventory shapes, keys, counts and overflowing sums.
  for (const bad of [null, [], '1:1', 3, { 0: 1 }, { 6: 1 }, { foo: 1 }, { 1: -1 }, { 2: 1.5 }, { 3: '1' }, { 4: NaN }, { 5: Infinity }, { 1: Number.MAX_SAFE_INTEGER, 2: 1 }]) {
    assert.throws(() => normalizeMinionPlanning(journal, research, { support_gems_by_level: bad }), /Support gems by level|Unsupported support gems by level/)
  }
  assert.throws(() => normalizeMinionPlanning(journal, research, { max_support_gems: -1, support_gems_by_level: { 1: 1 } }), /Support gem limit/)

  // Exact greedy matching saves higher-level gems whenever lower levels suffice.
  assert.deepEqual(matchSupportInventory([1, 2], [1, 1, 0, 0, 0]), [1, 1, 0, 0, 0])
  assert.deepEqual(matchSupportInventory([1, 1], [1, 1, 0, 0, 0]), [1, 1, 0, 0, 0])
  assert.deepEqual(matchSupportInventory([1], [1, 1, 0, 0, 0]), [1, 0, 0, 0, 0])
  assert.deepEqual(matchSupportInventory([2], [1, 1, 0, 0, 0]), [0, 1, 0, 0, 0])
  assert.deepEqual(matchSupportInventory([1, 2], [1, 1, 1, 0, 0]), [1, 1, 0, 0, 0], 'Lv3 stays untouched when Lv1 + Lv2 cover T1 + T2')
  assert.deepEqual(matchSupportInventory([1], [0, 1, 1, 0, 0]), [0, 1, 0, 0, 0], 'Lv2 covers T1 before Lv3')
  assert.equal(matchSupportInventory([2, 2], [1, 1, 0, 0, 0]), null, 'Two T2 supports cannot fit in Lv1 x1 + Lv2 x1')
  assert.equal(matchSupportInventory([3], [1, 1, 0, 0, 0]), null, 'T3 support cannot fit without Lv3+')
  assert.equal(matchSupportInventory([4], [2, 2, 2, 0, 0]), null)
  assert.equal(matchSupportInventory([5], [2, 2, 2, 2, 0]), null)
  assert.deepEqual(matchSupportInventory([5, 4, 3, 2, 1], [1, 1, 1, 1, 1]), [1, 1, 1, 1, 1])

  // Public mutable snapshots are validated.
  const { snapshot, assumptions } = prepareMinionComparison(journal, research, { overrides: { spirit: 100, effective_level: 10, support_gems_by_level: { 1: 1, 2: 1 } } })
  snapshot.resources.supportGemsByLevel = [1, -1, 0, 0, 0]
  assert.throws(() => evaluateMinionCandidate(snapshot, assumptions, []), /Support gems by level/)
})

test('Lucca case (Lv1 x1 + Lv2 x1) never yields two tier-2 supports or any tier 3+, and blank inventory is identical to today', () => {
  const tierByName = new Map(research.planning_catalog.supports.map(s => [s.name, s.tier]))
  const baseOverrides = { spirit: 150, effective_level: 10, free_warriors_from_sceptre: 2, groups: { warrior: { effective_level: 10 } } }
  const plain = compareMinionOptions(journal, research, { overrides: baseOverrides })
  const blank = compareMinionOptions(journal, research, { overrides: { ...baseOverrides, support_gems_by_level: {} } })
  assert.deepEqual(blank.reference, plain.reference)
  assert.deepEqual(blank.rows.map(r => r.candidate.id), plain.rows.map(r => r.candidate.id))

  const result = compareMinionOptions(journal, research, { overrides: { ...baseOverrides, support_gems_by_level: { 1: 1, 2: 1 } } })
  assert.ok(result.rows.length > 0)
  for (const row of result.rows) {
    const allSupports = row.candidate.allocations.flatMap(a => a.supports)
    const tiers = allSupports.map(name => tierByName.get(name))
    assert.ok(allSupports.length <= 2, 'Total supports <= 2')
    assert.ok(tiers.every(t => t <= 2), `No tier 3+ supports (got ${allSupports.join(', ')})`)
    assert.ok(tiers.filter(t => t === 2).length <= 1, `At most one tier-2 support (got ${allSupports.join(', ')})`)
    const usage = candidateSupportInventoryUsage(result.snapshot, row.candidate.allocations)
    assert.ok(usage)
    assert.equal(usage.totalOwned, 2)
    assert.equal(usage.totalUsed, allSupports.length)
    assert.match(formatSupportInventoryUsage(usage), /^Lv1 [01]\/1 · Lv2 [01]\/1$/)
    assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate, row.candidate)
  }

  // Sandbox rejects two tier-2 supports or a tier-3 Muster with a clear reason and unranked preview.
  const twoT2 = compareCustomArmy(result, [allocation('warrior', 2, ['Elemental Armament II']), allocation('sniper', 1, ['Multishot II'])])
  assert.equal(twoT2.status, 'infeasible')
  assert.ok(twoT2.reasons.includes('Support gem inventory'))
  assert.ok(twoT2.messages.some(m => m.includes('Lv1 ×1 · Lv2 ×1 (2 total)')))
  assert.ok(twoT2.preview !== null)
  const tier3 = compareCustomArmy(result, [allocation('warrior', 2, ['Muster'])])
  assert.equal(tier3.status, 'infeasible')
  assert.ok(tier3.reasons.includes('Support gem inventory'))
})

test('support_gems_by_level matches independent exhaustive oracle across metrics, modes, regular/Muster search, equivalence classes and full/partial sets', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  const ids = ['warrior', 'frost-mage', 'sniper']
  // Spans all 5 tiers: T1 Cold Attunement + Elemental Army, T2 Elemental Armament II + Multishot II, T3 Muster, T4 Heavy Swing, T5 Heft (neutral on Frost Mage).
  const names = ['Cold Attunement', 'Elemental Army', 'Elemental Armament II', 'Multishot II', 'Muster', 'Heavy Swing', 'Heft']
  const tierByName = new Map(r.planning_catalog.supports.map(s => [s.name, s.tier]))
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => names.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  b.current_minions.free_warriors_from_sceptre = 1
  const overrides = {
    require_full_supports: false,
    support_sockets: 2,
    spirit: 4,
    effective_level: 10,
    quality: 0,
    bones_of_ullr_efficiency_percent: 0,
    target: { armour: 0, cold_resistance: 0, fire_resistance: 0, lightning_resistance: 0, freeze_threshold: 210 },
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, ids.includes(s.id) ? { base_spirit: [2, 2] } : { summoned: false }])),
  }
  const fitsInventory = (candidate, inv) => {
    if (inv === null) return true
    const tiers = candidate.allocations.flatMap(a => a.supports.map(name => tierByName.get(name)))
    return matchSupportInventory(tiers, inv) !== null
  }
  const mapFromTuple = inv => inv === null ? undefined : { 1: inv[0], 2: inv[1], 3: inv[2], 4: inv[3], 5: inv[4] }

  for (const require_full_supports of [false, true]) {
    const modeOverrides = { ...overrides, require_full_supports }
    const { snapshot, assumptions } = prepareMinionComparison(b, r, { overrides: modeOverrides })
    const exhaustive = []
    const visit = (index, rows) => {
      if (index === ids.length) {
        const candidate = evaluateMusterCandidate(snapshot, assumptions, rows).candidate
        if (candidate) exhaustive.push(candidate)
        return
      }
      visit(index + 1, rows)
      const compatible = r.planning_catalog.supports
        .filter(s => s.compatible_groups.includes(ids[index]) && (require_full_supports || Object.values(s.coverage).includes('scored')))
        .map(s => s.name)
      const sets = subsets(compatible).filter(s => require_full_supports ? s.length === 2 : s.length <= 2)
      for (const supports of sets) visit(index + 1, [...rows, allocation(ids[index], 1, supports)])
    }
    visit(0, [])
    assert.ok(exhaustive.length > 0)

    const inventories = [
      [1, 1, 0, 0, 0], // Lucca's case: no Muster/Heavy Swing/Heft, max 1 T2
      [0, 1, 1, 0, 0], // Lv2 + Lv3: 1 Muster allowed, max 2 total
      [1, 0, 1, 1, 1], // Lv1 + Lv3 + Lv4 + Lv5: allows Heavy Swing + Heft + Muster
      [0, 0, 0, 0, 0], // Explicit zero inventory
      null,            // Blank inventory
      [1, 1, 0, 0, 0], // Replay back to restricted inventory on cached searcher
    ]
    const numericNames = r.planning_catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const variants of [false, true]) {
      const replay = createMusterRankingSearch(snapshot, assumptions, require_full_supports ? undefined : numericNames, metric, !variants, require_full_supports)
      const regularReplay = createMinionRankingSearch(snapshot, assumptions, metric, !variants, require_full_supports)
      for (const inv of inventories) {
        snapshot.resources.supportGemsByLevel = inv
        snapshot.resources.maxSupportGems = inv === null ? null : inv.reduce((a, b) => a + b, 0)
        const allowed = exhaustive.filter(c => fitsInventory(c, inv))
        const expected = rankMinionCandidates(consume => allowed.forEach(consume), metric, variants, assumptions)
        const actual = rankMinionCandidates((consume, canImprove, reference) => replay.batch(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
        const label = `full=${require_full_supports}/${metric}/${variants}/${JSON.stringify(inv)}`
        assert.deepEqual(actual.reference, expected.reference, label)
        assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)

        const result = compareMinionOptions(b, r, { metric, includeSupportVariants: variants, overrides: { ...modeOverrides, ...(inv === null ? {} : { support_gems_by_level: mapFromTuple(inv) }) } })
        assert.deepEqual(result.reference, expected.reference, label)
        if (require_full_supports) {
          assert.deepEqual(result.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)
        } else {
          // Partial mode fills spare utility slots afterward without changing numeric ranks, scores or inventory validity.
          assert.equal(result.rows.length, expected.rows.length, label)
          for (const [i, row] of result.rows.entries()) {
            assert.ok(fitsInventory(row.candidate, inv), `${label} row ${i} fits inventory`)
            assert.deepEqual(row.candidate.metrics, expected.rows[i].candidate.metrics, label)
            assert.equal(row.fitScore, expected.rows[i].fitScore, label)
            assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate, row.candidate, label)
          }
        }
        // Regular search parity (no Muster).
        const regularAllowed = allowed.filter(c => c.allocations.every(a => !a.supports.includes('Muster'))).map(c => evaluateMinionCandidate(snapshot, assumptions, c.allocations).candidate)
        const regularExpected = rankMinionCandidates(consume => regularAllowed.forEach(consume), metric, variants, assumptions)
        const regularActual = rankMinionCandidates((consume, canImprove, reference) => regularReplay(require_full_supports ? {} : { allowedSupports: numericNames }, consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
        assert.deepEqual(regularActual.reference, regularExpected.reference, `${label}/regular`)
        assert.deepEqual(regularActual.rows.map(row => row.candidate.id), regularExpected.rows.map(row => row.candidate.id), `${label}/regular`)
      }
    }
  }
})

test('utility fill obeys remaining support gem levels (blocks Tier 2 Maim when only Lv1 remains)', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  b.current_minions.free_warriors_from_sceptre = 1
  // Elemental Armament II (T2) is scored, Maim (T2) and Elemental Army (T1) are utility.
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Elemental Armament II', 'Maim', 'Elemental Army'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  const overrides = {
    spirit: 100, effective_level: 10, support_sockets: 3,
    support_gems_by_level: { 1: 1, 2: 1 },
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])),
  }
  const result = compareMinionOptions(b, r, { overrides })
  assert.equal(result.rows.length, 1)
  const supports = result.rows[0].candidate.allocations[0].supports
  assert.ok(supports.includes('Elemental Armament II'), 'Uses Lv2 for scored Tier 2 support')
  assert.ok(supports.includes('Elemental Army'), 'Uses remaining Lv1 for Tier 1 utility')
  assert.ok(!supports.includes('Maim'), 'Tier 2 utility Maim cannot consume the remaining Lv1 gem')
})
