import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyMetrics } from './src/minion-budget.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal, defaultSupportSockets, normalizeMinionPlanning, supportGemBudgetSummary, supportSocketRange, supportSocketSummary } from './src/minion-planning.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const allocation = (group, count = 1, supports = []) => ({ group, count, supports })
const cost = candidate => candidate.allocations.reduce((n, a) => n + a.supports.length, 0)
const subsets = values => values.reduce((sets, value) => [...sets, ...sets.map(set => [...set, value])], [[]])

test('support socket constants, validation, provenance and summaries enforce integer 2–5 bounds', () => {
  assert.equal(defaultSupportSockets, 4)
  assert.deepEqual(supportSocketRange, [2, 5])
  const defaults = normalizeMinionPlanning(defaultPublicJournal, research)
  assert.equal(defaults.resources.supportSockets, 4)
  assert.deepEqual(supportSocketSummary(defaults), { min: 4, max: 4, mixed: false })
  assert.equal(supportGemBudgetSummary(defaults), 'Support gem limit: Unlimited · 0–4 supports per skill')
  assert.ok(defaults.groups.every(g => g.inputs.supportSockets.value === 4 && g.inputs.supportSockets.kind === 'assumed' && g.inputs.supportSockets.source.includes('2–5')))

  for (const sockets of [2, 3, 4, 5]) {
    const snapshot = normalizeMinionPlanning(defaultPublicJournal, research, { support_sockets: sockets })
    assert.equal(snapshot.resources.supportSockets, sockets)
    assert.deepEqual(supportSocketSummary(snapshot), { min: sockets, max: sockets, mixed: false })
    assert.equal(supportGemBudgetSummary(snapshot), `Support gem limit: Unlimited · 0–${sockets} supports per skill`)
    assert.equal(supportGemBudgetSummary(normalizeMinionPlanning(defaultPublicJournal, research, { support_sockets: sockets, require_full_supports: true })), `Support gem limit: Unlimited · ${sockets} supports per skill`)
    assert.ok(snapshot.groups.every(g => g.inputs.supportSockets.value === sockets && g.inputs.supportSockets.kind === 'override'))
  }

  const mixed = normalizeMinionPlanning(defaultPublicJournal, research, {
    effective_level: 7,
    support_sockets: 3,
    max_support_gems: 7,
    require_full_supports: true,
    groups: { warrior: { support_sockets: 2 }, 'frost-mage': { support_sockets: 5 } },
  })
  assert.equal(mixed.resources.supportSockets, 3)
  assert.equal(mixed.groups.find(g => g.id === 'warrior').inputs.supportSockets.value, 2)
  assert.equal(mixed.groups.find(g => g.id === 'warrior').inputs.supportSockets.kind, 'override')
  assert.match(mixed.groups.find(g => g.id === 'warrior').inputs.supportSockets.source, /warrior support sockets/)
  assert.equal(mixed.groups.find(g => g.id === 'frost-mage').inputs.supportSockets.value, 5)
  assert.equal(mixed.groups.find(g => g.id === 'sniper').inputs.supportSockets.value, 3)
  assert.deepEqual(supportSocketSummary(mixed), { min: 2, max: 5, mixed: true })
  assert.equal(supportGemBudgetSummary(mixed), 'Support gem limit: 7 · 2–5 supports per skill (per-skill sockets)')

  for (const bad of [-1, 0, 1, 6, 2.5, 4.1, NaN, Infinity, -Infinity, null, '4', true, false, {}, []]) {
    assert.throws(() => normalizeMinionPlanning(defaultPublicJournal, research, { support_sockets: bad }), /Support sockets must be a whole number from 2 to 5/)
    assert.throws(() => normalizeMinionPlanning(defaultPublicJournal, research, { groups: { warrior: { support_sockets: bad } } }), /Support sockets for warrior must be a whole number from 2 to 5/)
  }

  const { snapshot, assumptions } = prepareMinionComparison(defaultPublicJournal, research, {
    overrides: { spirit: 200, effective_level: 7, support_sockets: 5, groups: { warrior: { support_sockets: 2 } } },
  })
  const warriorOk = evaluateMinionCandidate(snapshot, assumptions, [allocation('warrior', 1, ['Heft', 'Meat Shield I'])]).candidate
  assert.ok(warriorOk)
  const socketAssumption = warriorOk.assumptions.find(a => a.scope === 'warrior.supportSockets')
  assert.ok(socketAssumption, 'Overridden support sockets appear in candidate provenance')
  assert.equal(socketAssumption.value, 2)
  assert.equal(socketAssumption.confidence, 'medium')
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('warrior', 1, ['Heft', 'Meat Shield I', 'Maim'])]).reasons.includes('Support socket limit (2): warrior'))
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('frost-mage', 1, ['Cold Attunement', 'Controlled Destruction', 'Rapid Casting I', 'Meat Shield I', 'Elemental Army'])]).candidate)
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('frost-mage', 1, ['Cold Attunement', 'Controlled Destruction', 'Rapid Casting I', 'Meat Shield I', 'Elemental Army', 'Last Gasp'])]).reasons.includes('Support socket limit (5): frost-mage'))

  snapshot.groups.find(g => g.id === 'warrior').inputs.supportSockets.value = 6
  assert.throws(() => evaluateMinionCandidate(snapshot, assumptions, []), /Support sockets for warrior must be a whole number from 2 to 5/)
  snapshot.groups.find(g => g.id === 'warrior').inputs.supportSockets.value = 2
  snapshot.resources.supportSockets = 1
  assert.throws(() => searchRegularMinions(snapshot, assumptions), /Support sockets must be a whole number from 2 to 5/)
})

test('2, 3, 4 and 5 support sockets match independent exhaustive references in full and partial modes with support gem budgets', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  const ids = ['warrior', 'frost-mage']
  const names = ['Cold Attunement', 'Heft', 'Meat Shield I', 'Muster', 'Deep Freeze', 'Elemental Army', 'Last Gasp']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => names.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  b.current_minions.free_warriors_from_sceptre = 1
  const baseOverrides = {
    spirit: 2, effective_level: 10, quality: 0, bones_of_ullr_efficiency_percent: 0,
    target: { armour: 0, cold_resistance: 0, fire_resistance: 0, lightning_resistance: 0, freeze_threshold: 210 },
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, ids.includes(s.id) ? { base_spirit: [2, 2] } : { summoned: false }])),
  }

  for (const support_sockets of [2, 3, 4, 5]) {
    for (const require_full_supports of [true, false]) {
      const overrides = { ...baseOverrides, support_sockets, require_full_supports }
      const { snapshot, assumptions } = prepareMinionComparison(b, r, { overrides })
      const exhaustive = []
      const visit = (index, rows) => {
        if (index === ids.length) {
          const candidate = evaluateMusterCandidate(snapshot, assumptions, rows).candidate
          if (!candidate) return
          if (require_full_supports && candidate.units.some(unit => unit.supports.includes('Deep Freeze') && calculateArmyMetrics([unit], 1, assumptions, {}).freezePressure.singleTarget === 0)) return
          exhaustive.push(candidate)
          return
        }
        // Partial-support search always includes active free sceptre Warriors (pos-p4iu).
        if (require_full_supports || ids[index] !== 'warrior') visit(index + 1, rows)
        const compatible = r.planning_catalog.supports.filter(s => s.compatible_groups.includes(ids[index])).map(s => s.name)
        const validSets = subsets(compatible).filter(s => require_full_supports ? s.length === support_sockets : s.length <= support_sockets)
        for (const supports of validSets) visit(index + 1, [...rows, allocation(ids[index], 1, supports)])
      }
      visit(0, [])
      assert.ok(exhaustive.some(c => c.allocations.length === 2), `${support_sockets} sockets / full=${require_full_supports} has 2-group armies`)

      const caps = require_full_supports ? [support_sockets, support_sockets * 2 - 1, support_sockets * 2, null] : [0, support_sockets, support_sockets * 2 - 1, null]
      for (const cap of caps) {
        const expected = rankMinionCandidates(consume => exhaustive.filter(c => cap === null || cost(c) <= cap).forEach(consume), 'averageDps', false, assumptions)
        const result = compareMinionOptions(b, r, {
          metric: 'averageDps',
          includeSupportVariants: false,
          overrides: { ...overrides, ...(cap === null ? {} : { max_support_gems: cap }) },
        })
        const label = `sockets=${support_sockets} full=${require_full_supports} cap=${cap}`
        assert.deepEqual(result.reference, expected.reference, label)
        if (require_full_supports) {
          assert.deepEqual(result.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), label)
        } else {
          // Partial mode ranks numeric supports first and then fills legal utility within budget/socket limits.
          assert.equal(result.rows.length, expected.rows.length, label)
          for (const [i, row] of result.rows.entries()) {
            assert.deepEqual(row.candidate.metrics, expected.rows[i].candidate.metrics, label)
            assert.equal(row.fitScore, expected.rows[i].fitScore, label)
          }
        }
        for (const row of result.rows) {
          assert.ok(cap === null || cost(row.candidate) <= cap, label)
          for (const a of row.candidate.allocations) {
            if (require_full_supports) assert.equal(a.supports.length, support_sockets, label)
            else assert.ok(a.supports.length <= support_sockets, label)
          }
          assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate, row.candidate, label)
        }
      }
    }
  }
})

test('mixed per-group support_sockets overrides match independent exhaustive reference and budget pruning', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  const ids = ['warrior', 'frost-mage']
  const names = ['Cold Attunement', 'Heft', 'Meat Shield I', 'Muster', 'Deep Freeze', 'Elemental Army', 'Last Gasp']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => names.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  b.current_minions.free_warriors_from_sceptre = 1
  const perGroup = { warrior: 2, 'frost-mage': 5 }
  const overrides = {
    spirit: 2, effective_level: 10, quality: 0, bones_of_ullr_efficiency_percent: 0, support_sockets: 3, require_full_supports: true,
    target: { armour: 0, cold_resistance: 0, fire_resistance: 0, lightning_resistance: 0, freeze_threshold: 210 },
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, ids.includes(s.id) ? { base_spirit: [2, 2], support_sockets: perGroup[s.id] } : { summoned: false }])),
  }
  const { snapshot, assumptions } = prepareMinionComparison(b, r, { overrides })
  const exhaustive = []
  const visit = (index, rows) => {
    if (index === ids.length) {
      const candidate = evaluateMusterCandidate(snapshot, assumptions, rows).candidate
      if (!candidate) return
      if (candidate.units.some(unit => unit.supports.includes('Deep Freeze') && calculateArmyMetrics([unit], 1, assumptions, {}).freezePressure.singleTarget === 0)) return
      exhaustive.push(candidate)
      return
    }
    visit(index + 1, rows)
    const id = ids[index], slots = perGroup[id]
    const compatible = r.planning_catalog.supports.filter(s => s.compatible_groups.includes(id)).map(s => s.name)
    for (const supports of subsets(compatible).filter(s => s.length === slots)) visit(index + 1, [...rows, allocation(id, 1, supports)])
  }
  visit(0, [])
  assert.ok(exhaustive.some(c => c.allocations.length === 2 && cost(c) === 7))
  for (const cap of [2, 5, 6, 7, null]) for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) {
    const expected = rankMinionCandidates(consume => exhaustive.filter(c => cap === null || cost(c) <= cap).forEach(consume), metric, false, assumptions)
    const actual = compareMinionOptions(b, r, { metric, overrides: { ...overrides, ...(cap === null ? {} : { max_support_gems: cap }) } })
    assert.deepEqual(actual.reference, expected.reference, `${metric}/${cap}`)
    assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.rows.map(row => row.candidate.id), `${metric}/${cap}`)
    for (const row of actual.rows) {
      for (const a of row.candidate.allocations) assert.equal(a.supports.length, perGroup[a.group])
      assert.ok(cap === null || cost(row.candidate) <= cap)
    }
  }
  // Cap 6 must exclude the 2+5=7 pair while keeping 5-socket Frost Mage and 2-socket Warrior individually.
  const cap6 = compareMinionOptions(b, r, { overrides: { ...overrides, max_support_gems: 6 } })
  assert.ok(cap6.rows.every(row => row.candidate.allocations.length <= 1))
  assert.ok(cap6.rows.some(row => row.candidate.allocations.some(a => a.group === 'frost-mage' && a.supports.length === 5)))
  assert.ok(cap6.rows.some(row => row.candidate.allocations.some(a => a.group === 'warrior' && a.supports.length === 2)))
  // Cap 7 must allow the 2+5=7 pair.
  const cap7 = compareMinionOptions(b, r, { overrides: { ...overrides, max_support_gems: 7 } })
  assert.ok(cap7.rows.some(row => row.candidate.allocations.length === 2 && cost(row.candidate) === 7))
})

test('replayed ranking search invalidates prepared loadouts when common or per-group supportSockets change', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  const names = ['Cold Attunement', 'Heft', 'Meat Shield I', 'Muster', 'Elemental Army', 'Last Gasp']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => names.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  b.current_minions.free_warriors_from_sceptre = 1
  const overrides = {
    spirit: 2, effective_level: 10, quality: 0, bones_of_ullr_efficiency_percent: 0, support_sockets: 2,
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, ['warrior', 'frost-mage'].includes(s.id) ? { base_spirit: [2, 2] } : { summoned: false }])),
  }
  const { snapshot, assumptions } = prepareMinionComparison(b, r, { overrides })
  const musterSearch = createMusterRankingSearch(snapshot, assumptions, undefined, 'averageDps', true, true)
  const regularSearch = createMinionRankingSearch(snapshot, assumptions, 'averageDps', true, true)
  const runBoth = () => ({
    muster: rankMinionCandidates((consume, canImprove, ref) => musterSearch.batch(consume, undefined, canImprove, ref ? undefined : 'averageDps', ref), 'averageDps', false, assumptions),
    regular: rankMinionCandidates((consume, canImprove, ref) => regularSearch({}, consume, undefined, canImprove, ref ? undefined : 'averageDps', ref), 'averageDps', false, assumptions),
  })

  const two = runBoth()
  assert.ok(two.muster.rows.every(row => row.candidate.allocations.every(a => a.supports.length === 2)))
  assert.ok(two.regular.rows.every(row => row.candidate.allocations.every(a => a.supports.length === 2)))

  // Mutate only per-group warrior sockets (without touching snapshot.resources) to verify per-group cache key invalidation.
  snapshot.groups.find(g => g.id === 'warrior').inputs.supportSockets.value = 4
  const mixed = runBoth()
  assert.ok(mixed.muster.rows.some(row => row.candidate.allocations.some(a => a.group === 'warrior' && a.supports.length === 4)))
  assert.ok(mixed.muster.rows.every(row => row.candidate.allocations.every(a => a.supports.length === (a.group === 'warrior' ? 4 : 2))))
  assert.ok(mixed.regular.rows.some(row => row.candidate.allocations.some(a => a.group === 'warrior' && a.supports.length === 4)))
  assert.ok(mixed.regular.rows.every(row => row.candidate.allocations.every(a => a.supports.length === (a.group === 'warrior' ? 4 : 2))))

  // Mutate both resources.supportSockets and all groups to 5.
  snapshot.resources.supportSockets = 5
  for (const g of snapshot.groups) g.inputs.supportSockets.value = 5
  const five = runBoth()
  assert.ok(five.muster.rows.some(row => row.candidate.allocations.some(a => a.supports.length === 5)))
  assert.ok(five.muster.rows.every(row => row.candidate.allocations.every(a => a.supports.length === 5)))
  assert.ok(five.regular.rows.some(row => row.candidate.allocations.some(a => a.supports.length === 5)))
  assert.ok(five.regular.rows.every(row => row.candidate.allocations.every(a => a.supports.length === 5)))
})

test('5 sockets on a sparse catalog excludes unfillable skills in full mode and retains them in partial mode', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Heft', 'Meat Shield I'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 1
  b.current_minions.free_warriors_from_sceptre = 1
  const overrides = {
    spirit: 2, effective_level: 10, support_sockets: 5,
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, ['warrior', 'frost-mage'].includes(s.id) ? { base_spirit: [2, 2] } : { summoned: false }])),
  }
  const full = compareMinionOptions(b, r, { overrides: { ...overrides, require_full_supports: true } })
  assert.deepEqual(full.rows, [], 'Full 5-socket mode excludes skills with only 3 legal supports and never ranks an empty army')
  assert.ok(full.diagnostics.some(d => d.code === 'no-full-support-set' && d.message.includes('No legal 5-support set')))
  assert.ok(full.diagnostics.some(d => d.code === 'full-supports-pool' && /5 compatible supports/.test(d.message)))

  const partial = compareMinionOptions(b, r, { overrides })
  assert.ok(partial.rows.some(row => row.candidate.allocations.length === 2), 'Default partial mode retains skills with fewer than 5 legal supports')
  assert.ok(partial.rows.every(row => row.candidate.allocations.length > 0 && row.candidate.allocations.every(a => a.supports.length <= 3)))
})

test('supportSocketSummary ignores disabled or ineligible group overrides', () => {
  const snapshot = normalizeMinionPlanning(defaultPublicJournal, research, {
    effective_level: 7,
    support_sockets: 4,
    groups: { hound: { summoned: false, support_sockets: 2 }, brute: { support_sockets: 5 } },
  })
  assert.deepEqual(supportSocketSummary(snapshot), { min: 4, max: 4, mixed: false })
})
