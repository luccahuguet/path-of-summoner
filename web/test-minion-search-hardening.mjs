import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareMinionOptions, prepareMinionComparison, rankedRowLimit, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, searchMusterMinions } from './src/minion-muster.ts'
import { defaultPublicJournal, isUndeadMinion } from './src/minion-planning.ts'

// Public-journal fixtures only, so this suite runs the same in standalone public checkouts.
const research = loadResolvedMinionCatalog()
const metrics = ['averageDps', 'singleTarget', 'multipleMobs']
const subsets = values => values.reduce((rows, value) => [...rows, ...rows.map(row => [...row, value])], [[]])
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${label}: ${actual} != ${expected}`)

// A small catalog keeps independent enumeration exhaustive. Max counts default to 1.
function fixture({ names, supports, maxCounts = {}, overrides = {}, groups = {}, costs = {}, muster }) {
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => supports.includes(s.name))
  // Optionally narrow Muster placement to keep a large-count oracle small.
  if (muster) r.planning_catalog.supports.find(s => s.name === 'Muster').compatible_groups = muster
  for (const skill of r.planning_catalog.skills) skill.max_count = maxCounts[skill.id] ?? 1
  const groupOverrides = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: names.includes(s.id), ...(costs[s.id] ? { base_spirit: costs[s.id] } : {}), ...groups[s.id] }]))
  const { snapshot, assumptions } = prepareMinionComparison(defaultPublicJournal, r, { overrides: { effective_level: 10, quality: 20, bones_of_ullr_efficiency_percent: 0, free_warriors_from_sceptre: 0, ...overrides, groups: groupOverrides } })
  return { r, snapshot, assumptions }
}

// Independent oracle: every count and support set, validated by fixed replay only.
function enumerate({ r, snapshot, assumptions }, full) {
  const groups = snapshot.groups.filter(g => g.eligible && g.inputs.summoned.value !== false)
  const pool = r.planning_catalog.supports.filter(s => s.name !== 'Deep Freeze')
  const options = groups.map(g => {
    const sockets = g.inputs.supportSockets.value
    const sets = subsets(pool.filter(s => s.compatible_groups.includes(g.id)).map(s => s.name)).filter(set => full ? set.length === sockets : set.length <= sockets)
    // Partial-support search always includes active free sceptre Warriors (pos-p4iu).
    const rows = !full && g.id === 'warrior' && g.grantAvailable && g.freeCount > 0 ? [] : [null]
    for (let count = 1; count <= g.skill.max_count; count++) for (const supports of sets) rows.push({ group: g.id, count, supports })
    return rows
  })
  const candidates = []
  const visit = (index, allocations) => {
    if (index === options.length) {
      const { candidate } = evaluateMusterCandidate(snapshot, assumptions, allocations)
      if (candidate) candidates.push(candidate)
      return
    }
    for (const option of options[index]) visit(index + 1, option ? [...allocations, option] : allocations)
  }
  visit(0, [])
  return candidates
}

function assertRanking(actual, oracle, label) {
  assert.deepEqual(actual.reference, oracle.reference, `${label} reference maxima`)
  assert.deepEqual(actual.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id), `${label} row IDs`)
  actual.rows.forEach((row, i) => {
    near(row.fitScore, oracle.rows[i].fitScore, `${label} fit ${i}`)
    near(row.protectionScore, oracle.rows[i].protectionScore, `${label} protection ${i}`)
  })
}

// Producer mirroring compareMinionOptions: configured-type contexts, shared loadouts or a variant limit.
const rankSearch = ({ snapshot, assumptions }, metric, variants, full) => {
  const visit = createMusterRankingSearch(snapshot, assumptions, undefined, metric, !variants, full, variants ? rankedRowLimit : undefined)
  return rankMinionCandidates((consume, canImprove, reference) => visit.batch(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
}

test('infeasible Muster contexts are skipped before traversal with exact exhaustive parity', () => {
  const names = ['warrior', 'frost-mage', 'frost-wraith', 'lightning-wraith', 'arsonist', 'hound']
  const setups = [
    { label: 'regular and Muster', overrides: { spirit: 100 } },
    { label: 'pinned Undead and non-Undead', overrides: { spirit: 120, required_groups: ['arsonist', 'hound'] } },
    { label: 'free Warriors', overrides: { spirit: 90, free_warriors_from_sceptre: 2 }, maxCounts: { warrior: 3 } },
    { label: 'zero-cost Hound', overrides: { spirit: 75, required_groups: ['hound'] }, costs: { hound: [0, 0] } },
    { label: 'Spirit for every type', overrides: { spirit: 400 } },
  ]
  for (const setup of setups) for (const full of [false, true]) {
    const label = `${setup.label} / full ${full}`
    // Full sets need two supports, so only the full pool adds Cold Attunement.
    const f = fixture({ names, supports: full ? ['Muster', 'Cold Attunement'] : ['Muster'], maxCounts: setup.maxCounts, costs: setup.costs, overrides: { ...setup.overrides, support_sockets: 2, require_full_supports: full } })
    const oracle = enumerate(f, full)
    const types = [...new Set(f.snapshot.groups.filter(g => names.includes(g.id) && isUndeadMinion(g.skill)).map(g => g.revivingType))]
    // The exhaustive replay never reserves resources or skips scenarios.
    const exhaustive = createMusterRankingSearch(f.snapshot, f.assumptions, undefined, undefined, false, full)()
    // Configured-type contexts with a nonpruning bound visit the whole legal domain.
    const contexts = createMusterRankingSearch(f.snapshot, f.assumptions, undefined, 'averageDps', true, full).batch(undefined, undefined, () => true)
    const ids = rows => rows.map(c => c.id).sort()
    assert.deepEqual(ids(contexts.candidates), ids(oracle), `${label} context domain`)
    assert.deepEqual(ids(exhaustive.candidates), ids(oracle), `${label} exhaustive domain`)
    if (!full) assert.deepEqual(ids(searchMusterMinions(f.snapshot, f.assumptions).candidates), ids(oracle), `${label} public enumerator`)
    assert.deepEqual(contexts.diagnostics, exhaustive.diagnostics, `${label} diagnostics`)
    const prepared = new Set(contexts.scenarios.map(s => s.id))
    for (const candidate of oracle) {
      const undead = [...new Set(candidate.allocations.map(a => f.snapshot.groups.find(g => g.id === a.group)).filter(g => isUndeadMinion(g.skill)).map(g => g.revivingType))].sort()
      if (undead.length) assert.ok(prepared.has(JSON.stringify(['context', undead])), `${label} keeps the context of ${candidate.id}`)
    }
    if (setup.label !== 'Spirit for every type') assert.ok(contexts.scenarios.length < 2 ** types.length, `${label} skips unaffordable type contexts`)
    else assert.equal(contexts.scenarios.length, 2 ** types.length, `${label} keeps every affordable type context`)
    // Bounded placement scenarios follow the same reservation.
    const bounded = createMusterRankingSearch(f.snapshot, f.assumptions, undefined, undefined, false, full).batch(undefined, undefined, () => true)
    assert.deepEqual(ids(bounded.candidates), ids(oracle), `${label} bounded domain`)
    assert.deepEqual(bounded.diagnostics, exhaustive.diagnostics, `${label} bounded diagnostics`)
    for (const removed of exhaustive.scenarios.filter(s => !bounded.scenarios.some(b => b.id === s.id))) assert.equal(removed.statistics.loadouts, 0, `${label} skipped scenario ${removed.id} is empty`)
    for (const metric of full ? ['averageDps'] : metrics) for (const variants of [false, true]) {
      assertRanking(rankSearch(f, metric, variants, full), rankMinionCandidates(consume => oracle.forEach(consume), metric, variants, f.assumptions), `${label} ${metric} variants ${variants}`)
    }
  }
})

test('large equivalent-loadout classes canonicalize without Cartesian expansion and keep exact top rows', () => {
  const zero = { presence: { present: 0 } }
  const groups = { warrior: zero, sniper: zero, reaver: zero, brute: zero }
  const names = ['warrior', 'sniper', 'reaver', 'frost-mage']
  // Unscored utility and dead groups both create equivalent classes inside each group.
  const supports = ['Muster', 'Elemental Army', 'Maim']
  for (const full of [false, true]) {
    const f = fixture({ names, supports, groups, maxCounts: { warrior: 2 }, overrides: { spirit: 160, support_sockets: 2, require_full_supports: full } })
    const oracle = enumerate(f, full)
    for (const metric of metrics) for (const variants of [false, true]) {
      assertRanking(rankSearch(f, metric, variants, full), rankMinionCandidates(consume => oracle.forEach(consume), metric, variants, f.assumptions), `full ${full} ${metric} variants ${variants}`)
    }
  }
  // Public comparisons with five dead groups previously expanded every class product per emitted army.
  const dead = Object.fromEntries(['warrior', 'sniper', 'reaver', 'arsonist', 'brute'].map(id => [id, zero]))
  for (const includeSupportVariants of [false, true]) {
    const started = performance.now()
    const result = compareMinionOptions(defaultPublicJournal, research, { metric: 'averageDps', includeSupportVariants, overrides: { spirit: 500, effective_level: 10, quality: 20, groups: dead } })
    const elapsed = performance.now() - started
    assert.equal(result.rows.length, rankedRowLimit)
    assert.ok(elapsed < 60000, `Five dead groups with variants ${includeSupportVariants} finished in ${Math.round(elapsed)} ms`)
    for (const row of result.rows) assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate.metrics, row.candidate.metrics, 'Rows match fixed replay')
  }
})

test('variant limit emits the same ranked rows as full support-variant emission', () => {
  const zero = { presence: { present: 0 } }
  const supports = ['Muster', 'Brutality I', 'Heft', 'Cold Attunement', 'Rapid Casting I', 'Elemental Army', 'Last Gasp', 'Maim', 'Meat Shield I']
  const f = fixture({ names: ['warrior', 'sniper', 'reaver', 'frost-mage'], supports, groups: { warrior: zero, sniper: zero, reaver: zero }, maxCounts: { 'frost-mage': 3 }, overrides: { spirit: 200, support_sockets: 2, require_full_supports: true } })
  for (const metric of metrics) {
    const unlimited = createMusterRankingSearch(f.snapshot, f.assumptions, undefined, metric, false, true)
    const oracle = rankMinionCandidates((consume, canImprove, reference) => unlimited.batch(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, true, f.assumptions)
    assertRanking(rankSearch(f, metric, true, true), oracle, `variants ${metric}`)
  }
  assert.throws(() => createMusterRankingSearch(f.snapshot, f.assumptions, undefined, 'averageDps', false, true, 0), /Variant limit/)
})

test('Spirit above 1,024 keeps exact rankings and never allocates tables beyond 1,025 entries', t => {
  const lengths = []
  const Native = globalThis.Float64Array
  globalThis.Float64Array = class extends Native {
    constructor(...args) { super(...args); if (typeof args[0] === 'number') lengths.push(args[0]) }
  }
  t.after(() => { globalThis.Float64Array = Native })
  const cases = [
    // Even costs share a GCD of 10, so 1,500 Spirit fits 151-entry exact tables.
    // Other pools still scale single groups and pairs that share a cost unit.
    { spirit: 1500, costs: { warrior: [20, 20], 'frost-mage': [30, 30], 'frost-wraith': [50, 50] }, scaled: 151 },
    { spirit: 1200, costs: { warrior: [22, 22], 'frost-mage': [43, 43], 'frost-wraith': [59, 59] } },
    { spirit: 2000, costs: { warrior: [35, 35], 'frost-mage': [64, 64], 'frost-wraith': [100, 100] } },
  ]
  for (const { spirit, costs, scaled } of cases) {
    const f = fixture({ names: ['warrior', 'frost-mage', 'frost-wraith'], supports: ['Muster'], muster: ['frost-wraith'], costs, maxCounts: { warrior: 40, 'frost-mage': 25, 'frost-wraith': 6 }, overrides: { spirit, require_full_supports: false } })
    const oracle = enumerate(f, false)
    lengths.length = 0
    for (const metric of metrics) for (const variants of [false, true]) {
      assertRanking(rankSearch(f, metric, variants, false), rankMinionCandidates(consume => oracle.forEach(consume), metric, variants, f.assumptions), `Spirit ${spirit} ${metric} variants ${variants}`)
    }
    assert.ok(lengths.every(n => n <= 1025), `Spirit ${spirit} allocated ${Math.max(...lengths)} entries`)
    if (scaled) assert.ok(lengths.length && Math.max(...lengths) <= scaled, `Spirit ${spirit} uses GCD-scaled exact tables`)
  }
})

test('tight support gem limits match independent enumeration for partial and full sets', () => {
  const names = ['warrior', 'frost-mage', 'frost-wraith']
  for (const full of [false, true]) for (const maxSupportGems of [0, 1, 2, 3, 5]) for (const required of [[], ['frost-wraith']]) {
    const label = `full ${full} cap ${maxSupportGems} pins ${required.join('+') || 'none'}`
    const f = fixture({ names, supports: ['Muster', 'Cold Attunement', 'Elemental Army'], maxCounts: { warrior: 2 }, overrides: { spirit: 150, support_sockets: 2, require_full_supports: full, max_support_gems: maxSupportGems, required_groups: required } })
    const oracle = enumerate(f, full)
    const contexts = createMusterRankingSearch(f.snapshot, f.assumptions, undefined, 'averageDps', true, full).batch(undefined, undefined, () => true)
    assert.deepEqual(contexts.candidates.map(c => c.id).sort(), oracle.map(c => c.id).sort(), `${label} domain`)
    if (!oracle.length) continue
    for (const variants of [false, true]) {
      assertRanking(rankSearch(f, 'averageDps', variants, full), rankMinionCandidates(consume => oracle.forEach(consume), 'averageDps', variants, f.assumptions), `${label} variants ${variants}`)
    }
  }
})
