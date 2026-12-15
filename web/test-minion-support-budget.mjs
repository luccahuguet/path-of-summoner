import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyMetrics } from './src/minion-budget.ts'
import { attributeCostsForSupports, attributeLimitsFit, candidateAttributeUsage, candidateSupportInventoryUsage, canonicalSupportGemsByLevel, defaultPublicJournal, formatAttributeLimits, formatAttributeUsage, formatAttributeUsageDetail, formatSupportInventory, formatSupportInventoryUsage, fullSupportsLimitIssue, isSupportInventoryAllUnlimited, matchSupportInventory, normalizeAttributeLimits, normalizeMinionPlanning, searchConstraintSummary, supportGemBudgetSummary, supportInventorySuffixes, supportInventoryTotal } from './src/minion-planning.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const allocation = (group, count = 1, supports = []) => ({ group, count, supports })
const cost = candidate => candidate.allocations.reduce((n, a) => n + a.supports.length, 0)
const subsets = values => values.reduce((sets, value) => [...sets, ...sets.map(set => [...set, value])], [[]])

test('support budgets accept any nonnegative whole number and count filled slots, independently of actors and Spirit', () => {
  assert.equal(normalizeMinionPlanning(journal, research).resources.maxSupportGems, null)
  for (const value of [0, 1, 3, 5, 12, Number.MAX_SAFE_INTEGER]) assert.equal(normalizeMinionPlanning(journal, research, { max_support_gems: value }).resources.maxSupportGems, value)
  for (const value of [-1, 1.5, null, false, '4', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => normalizeMinionPlanning(journal, research, { max_support_gems: value }), /Support gem limit/)
  const { snapshot, assumptions } = prepareMinionComparison(journal, structuredClone(research), { overrides: { spirit: 1000, effective_level: 10, max_support_gems: 3 } })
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
    // Partial-support search always includes active free sceptre Warriors (pos-p4iu).
    if (ids[index] !== 'warrior') visit(index + 1, rows)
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
      // Partial-support search always includes active free sceptre Warriors (pos-p4iu).
      if (require_full_supports || ids[index] !== 'warrior') visit(index + 1, rows)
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
  b.current_minions.free_warriors_from_sceptre = 0
  // Elemental Armament II (T2) is scored and boosts Arsonist Fire attack DPS; Maim (T2) and Elemental Army (T1) are utility.
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Elemental Armament II', 'Maim', 'Elemental Army'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  const overrides = {
    spirit: 100, effective_level: 10, support_sockets: 3,
    support_gems_by_level: { 1: 1, 2: 1 },
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'arsonist' }])),
  }
  const result = compareMinionOptions(b, r, { overrides })
  assert.equal(result.rows.length, 1)
  const supports = result.rows[0].candidate.allocations[0].supports
  assert.ok(supports.includes('Elemental Armament II'), 'Uses Lv2 for scored Tier 2 support')
  assert.ok(supports.includes('Elemental Army'), 'Uses remaining Lv1 for Tier 1 utility')
  assert.ok(!supports.includes('Maim'), 'Tier 2 utility Maim cannot consume the remaining Lv1 gem')
})

test('support attribute limits normalize, validate, format usage and preserve blank behavior', () => {
  assert.equal(normalizeAttributeLimits(undefined), null)
  assert.equal(normalizeAttributeLimits({}), null)
  assert.deepEqual(normalizeAttributeLimits({ strength: 0 }), [0, null, null])
  assert.deepEqual(normalizeAttributeLimits({ strength: 10, dexterity: 5, intelligence: 25 }), [10, 5, 25])
  assert.equal(formatAttributeLimits([10, null, 25]), 'Str 10 · Int 25')
  for (const bad of [null, [], '10', { luck: 5 }, { strength: -1 }, { dexterity: 1.5 }, { intelligence: NaN }]) {
    assert.throws(() => normalizeAttributeLimits(bad))
  }
  const blank = compareMinionOptions(journal, research, { overrides: { spirit: 100, effective_level: 7 } })
  const emptyObj = compareMinionOptions(journal, research, { overrides: { spirit: 100, effective_level: 7, attributes: {} } })
  assert.deepEqual(emptyObj.rows.map(r => r.candidate.id), blank.rows.map(r => r.candidate.id), 'Blank attributes keep identical results')
  assert.equal(candidateAttributeUsage(blank.snapshot, blank.rows[0].candidate.allocations), null)

  const snap = normalizeMinionPlanning(journal, research, { spirit: 100, attributes: { strength: 5, intelligence: 15 } })
  assert.equal(searchConstraintSummary(snap), 'Support attribute limits: Str 5 · Int 15')
  const usage = candidateAttributeUsage(snap, [allocation('warrior', 1, ['Rage I', 'Lightning Attunement', 'Cold Attunement'])])
  assert.deepEqual(usage.used, [5, 5, 5])
  assert.equal(formatAttributeUsage(usage), 'Str 5/5 · Int 5/15')
  assert.equal(formatAttributeUsageDetail(usage), 'Str 5/5 · Dex 5 · Int 5/15')
})

test('Lucca stream case: insufficient Strength blocks Rage I and picks a legal alternative', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  b.current_minions.free_warriors_from_sceptre = 2
  const overrides = {
    spirit: 0, effective_level: 7, support_sockets: 3,
    combat: { rage_mode: 'steady' },
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])),
  }
  const unconstrained = compareMinionOptions(b, r, { overrides })
  const unconstrainedSupports = unconstrained.rows[0].candidate.allocations[0].supports
  assert.ok(unconstrainedSupports.includes('Rage I'), 'Unconstrained Warriors pick Rage I')

  const noStr = compareMinionOptions(b, r, { overrides: { ...overrides, attributes: { strength: 4 } } })
  assert.equal(noStr.rows.length, 1)
  const noStrSupports = noStr.rows[0].candidate.allocations[0].supports
  assert.ok(!noStrSupports.includes('Rage I'), 'Strength 4 blocks Rage I (+5 Str)')
  assert.ok(noStrSupports.every(name => r.planning_catalog.supports.find(s => s.name === name).attribute !== 'strength'), 'No Strength support is chosen with Strength 4')
  assert.ok(noStrSupports.length > 0, 'Still picks legal non-Strength supports')

  // Unmet requirements in custom army sandbox report the exact excess and keep an unranked preview.
  const custom = compareCustomArmy(noStr, [allocation('warrior', 2, ['Rage I', 'Brutality I'])])
  assert.equal(custom.status, 'infeasible')
  assert.ok(custom.reasons.includes('Support attribute limits'))
  assert.ok(custom.messages.some(m => /Support attribute requirements not met: needs 10 Str \(limit 4\)/.test(m)), custom.messages.join(' | '))
  assert.ok(custom.preview && custom.preview.damage.singleTarget > 0, 'Unmet attribute limits still show an unranked preview')
})

test('support attribute limits are cumulative across skills and enforce full-supports diagnostics', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  b.current_minions.free_warriors_from_sceptre = 1
  // Warrior + Reaver both want Rage I (+5 Str). With Str 5, only one skill can socket a Strength support.
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Rage I', 'Brutality I', 'Cold Attunement', 'Lightning Attunement'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  const overrides = {
    spirit: 100, effective_level: 10, support_sockets: 2,
    required_groups: ['warrior', 'reaver'],
    attributes: { strength: 5 },
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'reaver'].includes(s.id) }])),
  }
  const result = compareMinionOptions(b, r, { overrides })
  assert.equal(result.rows.length, 1)
  const allSupports = result.rows[0].candidate.allocations.flatMap(a => a.supports)
  const strCount = allSupports.filter(name => r.planning_catalog.supports.find(s => s.name === name).attribute === 'strength').length
  assert.equal(strCount, 1, 'Cumulative Str 5 allows at most 1 Strength support across Warrior and Reaver combined')

  // Full support sets with Str 0, Dex 0, Int 5 allows at most 1 support total -> impossible for 2 sockets.
  const impossible = compareMinionOptions(b, r, {
    overrides: { ...overrides, require_full_supports: true, attributes: { strength: 0, dexterity: 0, intelligence: 5 } },
  })
  assert.equal(impossible.rows.length, 0)
  const issue = fullSupportsLimitIssue(impossible.snapshot)
  assert.ok(issue && issue.source === 'attributes' && /attribute limits.*allow at most 1/.test(issue.message), issue?.message)
  assert.ok(impossible.diagnostics.some(d => d.code === 'full-supports-limit' && /attribute limits/.test(d.message)))
  const gemImpossible = normalizeMinionPlanning(b, r, { ...overrides, require_full_supports: true, max_support_gems: 1 })
  const gemIssue = fullSupportsLimitIssue(gemImpossible)
  assert.ok(gemIssue && gemIssue.source === 'gems', gemIssue?.message)
})

test('exact search with support attribute limits and support_gems_by_level matches exhaustive oracle across modes', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  b.current_minions.free_warriors_from_sceptre = 0
  const ids = ['warrior', 'frost-mage', 'sniper']
  const pool = ['Rage I', 'Brutality I', 'Elemental Armament II', 'Cold Attunement', 'Lightning Attunement', 'Muster', 'Elemental Army', 'Maim']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => pool.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  const byName = new Map(r.planning_catalog.supports.map(s => [s.name, s]))
  const fitsAll = (candidate, inv, attrLimits) => {
    const selected = candidate.allocations.flatMap(a => a.supports.map(name => byName.get(name)))
    if (inv !== null && matchSupportInventory(selected.map(s => s.tier), inv) === null) return false
    if (attrLimits !== null && !attributeLimitsFit(attributeCostsForSupports(selected), attrLimits)) return false
    return true
  }
  const subsets = list => list.reduce((rows, item) => [...rows, ...rows.map(row => [...row, item])], [[]])
  const overrides = {
    spirit: 90, effective_level: 10, support_sockets: 2,
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, ids.includes(s.id) ? { base_spirit: [30, 30], summoned: true } : { summoned: false }])),
  }
  const mapFromTuple = inv => Object.fromEntries(inv.map((count, i) => [i + 1, count]).filter(([, count]) => count > 0))
  const attrMapFromTuple = lim => Object.fromEntries([['strength', lim[0]], ['dexterity', lim[1]], ['intelligence', lim[2]]].filter(([, v]) => v !== null))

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
      if (require_full_supports || b.current_minions.free_warriors_from_sceptre === 0 || ids[index] !== 'warrior') visit(index + 1, rows)
      const compatible = r.planning_catalog.supports
        .filter(s => s.compatible_groups.includes(ids[index]) && (require_full_supports || Object.values(s.coverage).includes('scored')))
        .map(s => s.name)
      const sets = subsets(compatible).filter(s => require_full_supports ? s.length === 2 : s.length <= 2)
      for (const supports of sets) visit(index + 1, [...rows, allocation(ids[index], 1, supports)])
    }
    visit(0, [])
    assert.ok(exhaustive.length > 0)

    const cases = [
      { inv: null, attr: [0, null, null] },          // No Str supports (blocks Rage I, Brutality I, Elemental Armament II)
      { inv: null, attr: [5, 5, 5] },                // Tight cumulative cap: 1 Str, 1 Dex, 1 Int across entire army (Muster competes with Cold Attunement!)
      { inv: null, attr: [10, null, 0] },            // Int 0 blocks Muster & Cold Attunement
      { inv: [2, 1, 1, 0, 0], attr: [5, 5, 10] },    // Combined support_gems_by_level + attribute limits
      { inv: null, attr: [0, 0, 0] },                // All attributes 0
      { inv: null, attr: null },                     // Replay back to unconstrained on cached searcher
    ]
    const numericNames = r.planning_catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
    for (const metric of ['averageDps', 'singleTarget']) for (const variants of [false, true]) {
      const replay = createMusterRankingSearch(snapshot, assumptions, require_full_supports ? undefined : numericNames, metric, !variants, require_full_supports)
      const regularReplay = createMinionRankingSearch(snapshot, assumptions, metric, !variants, require_full_supports)
      for (const { inv, attr } of cases) {
        snapshot.resources.supportGemsByLevel = inv
        snapshot.resources.maxSupportGems = inv === null ? null : inv.reduce((a, c) => a + c, 0)
        snapshot.resources.attributeLimits = attr
        const allowed = exhaustive.filter(c => fitsAll(c, inv, attr))
        const expected = rankMinionCandidates(consume => allowed.forEach(consume), metric, variants, assumptions)
        const actual = rankMinionCandidates((consume, canImprove, reference) => replay.batch(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
        const label = `full=${require_full_supports}/${metric}/${variants}/${JSON.stringify(inv)}/${JSON.stringify(attr)}`
        assert.deepEqual(actual.reference, expected.reference, label)
        assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)

        const result = compareMinionOptions(b, r, {
          metric, includeSupportVariants: variants,
          overrides: {
            ...modeOverrides,
            ...(inv === null ? {} : { support_gems_by_level: mapFromTuple(inv) }),
            ...(attr === null ? {} : { attributes: attrMapFromTuple(attr) }),
          },
        })
        assert.deepEqual(result.reference, expected.reference, label)
        if (require_full_supports) {
          assert.deepEqual(result.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)
        } else {
          assert.equal(result.rows.length, expected.rows.length, label)
          for (const [i, row] of result.rows.entries()) {
            assert.ok(fitsAll(row.candidate, inv, attr), `${label} row ${i} fits inventory and attribute limits`)
            assert.deepEqual(row.candidate.metrics, expected.rows[i].candidate.metrics, label)
            assert.equal(row.fitScore, expected.rows[i].fitScore, label)
            assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate, row.candidate, label)
          }
        }
        const regularAllowed = allowed.filter(c => c.allocations.every(a => !a.supports.includes('Muster'))).map(c => evaluateMinionCandidate(snapshot, assumptions, c.allocations).candidate)
        const regularExpected = rankMinionCandidates(consume => regularAllowed.forEach(consume), metric, variants, assumptions)
        const regularActual = rankMinionCandidates((consume, canImprove, reference) => regularReplay(require_full_supports ? {} : { allowedSupports: numericNames }, consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
        assert.deepEqual(regularActual.reference, regularExpected.reference, `${label}/regular`)
        assert.deepEqual(regularActual.rows.map(row => row.candidate.id), regularExpected.rows.map(row => row.candidate.id), `${label}/regular`)
      }
    }
  }
})

test('Pareto dominance keeps Lv14 / 300 Spirit search pruned branch counts bounded for attribute limits and support inventory', () => {
  // Exact cost-tuple bucketing exploded to >7M pruned branches (>75s) on both cases before Pareto filtering.
  const attrResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { effective_level: 14, spirit: 300, attributes: { strength: 30, dexterity: 30, intelligence: 60 } },
  })
  assert.ok(attrResult.rows.length > 0)
  assert.ok(
    attrResult.statistics.prunedBranches < 1_000_000,
    `Expected Pareto-filtered attribute limits search to prune <1M branches, got ${attrResult.statistics.prunedBranches} (${Math.round(attrResult.statistics.elapsedMs)}ms)`,
  )

  const supinvResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { effective_level: 14, spirit: 300, support_gems_by_level: { 1: 4, 2: 3, 3: 2, 4: 2, 5: 1 } },
  })
  assert.ok(supinvResult.rows.length > 0)
  assert.ok(
    supinvResult.statistics.prunedBranches < 1_000_000,
    `Expected Pareto-filtered support inventory search to prune <1M branches, got ${supinvResult.statistics.prunedBranches} (${Math.round(supinvResult.statistics.elapsedMs)}ms)`,
  )
})

test('support_gems_by_level unlimited normalization, suffixes, matching, formatting and full-supports guard', () => {
  const hc = normalizeMinionPlanning(journal, research, { max_support_gems: 9, support_gems_by_level: { 1: 'unlimited', 2: 1 } })
  assert.deepEqual(hc.resources.supportGemsByLevel, [Infinity, 1, 0, 0, 0])
  assert.equal(hc.resources.maxSupportGems, null, 'Unlimited inventory removes flat total cap')
  assert.deepEqual(supportInventorySuffixes(hc.resources.supportGemsByLevel), [Infinity, 1, 0, 0, 0], 'Lv1 unlimited never leaks upward to Tier 2+')
  assert.equal(supportInventoryTotal(hc.resources.supportGemsByLevel), Infinity)
  assert.equal(isSupportInventoryAllUnlimited(hc.resources.supportGemsByLevel), false)
  assert.equal(formatSupportInventory(hc.resources.supportGemsByLevel), 'Lv1 unlimited · Lv2 ×1')
  assert.equal(supportGemBudgetSummary(hc), 'Support gems owned: Lv1 unlimited · Lv2 ×1 · 0–4 supports per skill')
  assert.deepEqual(canonicalSupportGemsByLevel({ 1: 'unlimited', 2: 1, 3: 0 }), { 1: 'unlimited', 2: 1 })
  assert.deepEqual(canonicalSupportGemsByLevel({ 1: 'unlimited', 2: 0 }), { 1: 'unlimited' })

  const lv2Inf = normalizeMinionPlanning(journal, research, { support_gems_by_level: { 2: 'unlimited' } })
  assert.deepEqual(lv2Inf.resources.supportGemsByLevel, [0, Infinity, 0, 0, 0])
  assert.deepEqual(supportInventorySuffixes(lv2Inf.resources.supportGemsByLevel), [Infinity, Infinity, 0, 0, 0], 'Lv2 unlimited covers Tier 1 and Tier 2 only')
  assert.equal(isSupportInventoryAllUnlimited(lv2Inf.resources.supportGemsByLevel), false)

  const lv5Inf = normalizeMinionPlanning(journal, research, { support_gems_by_level: { 5: 'unlimited' } })
  assert.deepEqual(supportInventorySuffixes(lv5Inf.resources.supportGemsByLevel), [Infinity, Infinity, Infinity, Infinity, Infinity])
  assert.equal(isSupportInventoryAllUnlimited(lv5Inf.resources.supportGemsByLevel), true)

  const allInf = normalizeMinionPlanning(journal, research, { support_gems_by_level: { 1: 'unlimited', 2: 'unlimited', 3: 'unlimited', 4: 'unlimited', 5: 'unlimited' } })
  assert.equal(isSupportInventoryAllUnlimited(allInf.resources.supportGemsByLevel), true)

  // Full supports never emits a false limit warning when any level is unlimited.
  const fullWithInf = normalizeMinionPlanning(journal, research, { require_full_supports: true, support_gems_by_level: { 1: 'unlimited', 2: 1 } })
  assert.equal(fullSupportsLimitIssue(fullWithInf), null)

  // Reject invalid unlimited spellings, raw Infinity, and overflowing finite sums alongside unlimited.
  for (const bad of [{ 1: 'inf' }, { 1: 'Unlimited' }, { 1: 'endless' }, { 1: Infinity }, { 1: -Infinity }, { 1: 'unlimited', 2: Number.MAX_SAFE_INTEGER, 3: 1 }]) {
    assert.throws(() => normalizeMinionPlanning(journal, research, { support_gems_by_level: bad }), /Support gems by level/)
  }

  // Exact matching with unlimited levels tracks finite used counts cleanly.
  assert.deepEqual(matchSupportInventory([1, 1, 1, 1, 1, 2], [Infinity, 1, 0, 0, 0]), [5, 1, 0, 0, 0])
  assert.equal(matchSupportInventory([2, 2], [Infinity, 1, 0, 0, 0]), null, 'Lv1 unlimited cannot cover a second Tier 2 support')
  assert.equal(matchSupportInventory([3], [Infinity, 1, 0, 0, 0]), null, 'Lv1 unlimited + Lv2 x1 cannot cover Tier 3')
  assert.deepEqual(matchSupportInventory([1, 1, 2, 2, 2], [0, Infinity, 0, 0, 0]), [0, 5, 0, 0, 0], 'Lv2 unlimited covers both Tier 1 and Tier 2')
  assert.equal(matchSupportInventory([3], [0, Infinity, 0, 0, 0]), null, 'Lv2 unlimited blocks Tier 3')

  // Usage text shows "Lv1 unlimited" instead of "x of N" or "Infinity".
  const usage = candidateSupportInventoryUsage(hc, [
    allocation('warrior', 2, ['Rage I', 'Brutality I', 'Elemental Armament II']),
    allocation('frost-mage', 1, ['Cold Attunement']),
  ])
  assert.ok(usage)
  assert.equal(usage.totalUsed, 4)
  assert.equal(usage.totalOwned, Infinity)
  assert.equal(formatSupportInventoryUsage(usage), 'Lv1 unlimited (3 used) · Lv2 1/1')
  assert.doesNotMatch(formatSupportInventoryUsage(usage), /Infinity|\/Infinity/)
})

test('Lucca HC case (Lv1 unlimited + Lv2 x1), Lv2 unlimited, and all-unlimited parity', () => {
  const tierByName = new Map(research.planning_catalog.supports.map(s => [s.name, s.tier]))
  const baseOverrides = { spirit: 150, effective_level: 10, free_warriors_from_sceptre: 2, groups: { warrior: { effective_level: 10 } } }
  const plain = compareMinionOptions(journal, research, { overrides: baseOverrides })

  // All-unlimited (Lv1..5 unlimited or Lv5 unlimited) produces byte-identical rankings and reference to no inventory.
  for (const support_gems_by_level of [
    { 5: 'unlimited' },
    { 1: 'unlimited', 2: 'unlimited', 3: 'unlimited', 4: 'unlimited', 5: 'unlimited' },
  ]) {
    const unlimited = compareMinionOptions(journal, research, { overrides: { ...baseOverrides, support_gems_by_level } })
    assert.deepEqual(unlimited.reference, plain.reference)
    assert.deepEqual(unlimited.rows.map(r => r.candidate.id), plain.rows.map(r => r.candidate.id))
    assert.deepEqual(unlimited.rows.map(r => r.fitScore), plain.rows.map(r => r.fitScore))
  }

  // Lv1 unlimited + Lv2 x1: Tier 1 unconstrained, at most 1 Tier 2 across whole army, zero Tier 3+.
  const hc = compareMinionOptions(journal, research, { overrides: { ...baseOverrides, support_gems_by_level: { 1: 'unlimited', 2: 1 } } })
  assert.ok(hc.rows.length > 0)
  assert.ok(hc.rows.some(r => r.candidate.allocations.flatMap(a => a.supports).filter(name => tierByName.get(name) === 1).length >= 3), 'Tier 1 supports are unconstrained across the army')
  for (const row of hc.rows) {
    const allSupports = row.candidate.allocations.flatMap(a => a.supports)
    const tiers = allSupports.map(name => tierByName.get(name))
    assert.ok(tiers.every(t => t <= 2), `No tier 3+ supports (got ${allSupports.join(', ')})`)
    assert.ok(tiers.filter(t => t === 2).length <= 1, `At most one tier-2 support (got ${allSupports.join(', ')})`)
    const usage = candidateSupportInventoryUsage(hc.snapshot, row.candidate.allocations)
    assert.ok(usage)
    assert.match(formatSupportInventoryUsage(usage), /^Lv1 unlimited \(\d+ used\) · Lv2 [01]\/1$/)
    const provenance = row.candidate.assumptions.find(a => a.scope === 'Support gems by level')
    assert.deepEqual(provenance?.value, { 1: 'unlimited', 2: 1 }, 'Provenance serializes unlimited cleanly without Infinity/null')
    assert.equal(JSON.parse(JSON.stringify(provenance.value))[1], 'unlimited')
    assert.deepEqual(evaluateMusterCandidate(hc.snapshot, hc.assumptions, row.candidate.allocations).candidate, row.candidate)
  }

  // Sandbox rejects two Tier 2 supports or a Tier 3 support cleanly.
  const twoT2 = compareCustomArmy(hc, [allocation('warrior', 2, ['Elemental Armament II']), allocation('sniper', 1, ['Multishot II'])])
  assert.equal(twoT2.status, 'infeasible')
  assert.ok(twoT2.reasons.includes('Support gem inventory'))
  assert.ok(twoT2.messages.some(m => m.includes('Lv1 unlimited · Lv2 ×1')))
  const tier3 = compareCustomArmy(hc, [allocation('warrior', 2, ['Muster'])])
  assert.equal(tier3.status, 'infeasible')
  assert.ok(tier3.reasons.includes('Support gem inventory'))

  // Lv2 unlimited (no Lv1 entered) covers both Tier 1 and Tier 2 unlimited while blocking Tier 3+.
  const lv2Only = compareMinionOptions(journal, research, { overrides: { ...baseOverrides, support_gems_by_level: { 2: 'unlimited' } } })
  assert.ok(lv2Only.rows.length > 0)
  for (const row of lv2Only.rows) {
    const allSupports = row.candidate.allocations.flatMap(a => a.supports)
    const tiers = allSupports.map(name => tierByName.get(name))
    assert.ok(tiers.every(t => t <= 2), `Lv2 unlimited blocks Tier 3+ (got ${allSupports.join(', ')})`)
  }
  const twoT2Allowed = compareCustomArmy(lv2Only, [allocation('warrior', 2, ['Elemental Armament II', 'Rage I']), allocation('sniper', 1, ['Multishot II', 'Cold Attunement'])])
  assert.equal(twoT2Allowed.status, 'feasible', 'Lv2 unlimited allows multiple Tier 2 and Tier 1 supports')
  const t3Blocked = compareCustomArmy(lv2Only, [allocation('warrior', 2, ['Muster'])])
  assert.equal(t3Blocked.status, 'infeasible', 'Lv2 unlimited still blocks Tier 3 Muster')
})

test('support_gems_by_level with unlimited tiers matches independent brute-force oracle across modes, metrics and cached replays', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  const ids = ['warrior', 'frost-mage', 'sniper']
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
  const mapFromTuple = inv => inv === null ? undefined : Object.fromEntries(inv.map((v, i) => [i + 1, v === Infinity ? 'unlimited' : v]))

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
      if (require_full_supports || b.current_minions.free_warriors_from_sceptre === 0 || ids[index] !== 'warrior') visit(index + 1, rows)
      const compatible = r.planning_catalog.supports
        .filter(s => s.compatible_groups.includes(ids[index]) && (require_full_supports || Object.values(s.coverage).includes('scored')))
        .map(s => s.name)
      const sets = subsets(compatible).filter(s => require_full_supports ? s.length === 2 : s.length <= 2)
      for (const supports of sets) visit(index + 1, [...rows, allocation(ids[index], 1, supports)])
    }
    visit(0, [])
    assert.ok(exhaustive.length > 0)

    const inventories = [
      [Infinity, 1, 0, 0, 0], // Lv1 unlimited + Lv2 x1 (Lucca HC case)
      [0, Infinity, 0, 0, 0], // Lv2 unlimited (covers T1 & T2, blocks T3+)
      [Infinity, 0, 1, 0, 0], // Lv1 unlimited + Lv3 x1 (1 Muster or 1 T2, unlimited T1)
      [0, 0, 0, 0, Infinity], // Lv5 unlimited (all 5 tiers unlimited)
      [Infinity, Infinity, Infinity, Infinity, Infinity], // All unlimited
      null,                   // Unconstrained baseline
      [Infinity, 1, 0, 0, 0], // Replay back to partially unlimited on cached searcher
    ]
    const numericNames = r.planning_catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const variants of [false, true]) {
      const replay = createMusterRankingSearch(snapshot, assumptions, require_full_supports ? undefined : numericNames, metric, !variants, require_full_supports)
      const regularReplay = createMinionRankingSearch(snapshot, assumptions, metric, !variants, require_full_supports)
      for (const inv of inventories) {
        snapshot.resources.supportGemsByLevel = inv
        const total = inv === null ? null : supportInventoryTotal(inv)
        snapshot.resources.maxSupportGems = total !== null && Number.isFinite(total) ? total : null
        const allowed = exhaustive.filter(c => fitsInventory(c, inv))
        const expected = rankMinionCandidates(consume => allowed.forEach(consume), metric, variants, assumptions)
        const actual = rankMinionCandidates((consume, canImprove, reference) => replay.batch(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
        const label = `full=${require_full_supports}/${metric}/${variants}/${inv === null ? 'null' : inv.map(v => v === Infinity ? 'inf' : v).join(',')}`
        assert.deepEqual(actual.reference, expected.reference, label)
        assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)

        const result = compareMinionOptions(b, r, { metric, includeSupportVariants: variants, overrides: { ...modeOverrides, ...(inv === null ? {} : { support_gems_by_level: mapFromTuple(inv) }) } })
        assert.deepEqual(result.reference, expected.reference, label)
        if (require_full_supports) {
          assert.deepEqual(result.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)
        } else {
          assert.equal(result.rows.length, expected.rows.length, label)
          for (const [i, row] of result.rows.entries()) {
            assert.ok(fitsInventory(row.candidate, inv), `${label} row ${i} fits inventory`)
            assert.deepEqual(row.candidate.metrics, expected.rows[i].candidate.metrics, label)
            assert.equal(row.fitScore, expected.rows[i].fitScore, label)
            assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate, row.candidate, label)
          }
        }
        const regularAllowed = allowed.filter(c => c.allocations.every(a => !a.supports.includes('Muster'))).map(c => evaluateMinionCandidate(snapshot, assumptions, c.allocations).candidate)
        const regularExpected = rankMinionCandidates(consume => regularAllowed.forEach(consume), metric, variants, assumptions)
        const regularActual = rankMinionCandidates((consume, canImprove, reference) => regularReplay(require_full_supports ? {} : { allowedSupports: numericNames }, consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
        assert.deepEqual(regularActual.reference, regularExpected.reference, `${label}/regular`)
        assert.deepEqual(regularActual.rows.map(row => row.candidate.id), regularExpected.rows.map(row => row.candidate.id), `${label}/regular`)
      }
    }
  }
})

test('CLI minion-estimates.mjs accepts YAML planning file with unlimited support gems and never prints Infinity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pos-g01c-cli-'))
  try {
    const file = join(dir, 'planning.yml')
    writeFileSync(file, [
      'spirit: 120',
      'effective_level: 10',
      'support_gems_by_level:',
      '  1: unlimited',
      '  2: 1',
      '',
    ].join('\n'))
    const output = execFileSync(process.execPath, [new URL('./minion-estimates.mjs', import.meta.url).pathname, '--planning', file], { encoding: 'utf8' })
    assert.match(output, /Support gems owned: Lv1 unlimited · Lv2 ×1/)
    assert.match(output, /#1 support gems used: Lv1 unlimited \(\d+ used\) · Lv2 [01]\/1 \(\d+ total\)/)
    assert.doesNotMatch(output, /\bInfinity\b|\/Infinity/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
