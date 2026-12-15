import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmy } from './src/minion-budget.ts'
import { normalizeMinionPlanning, reservationEfficiency, reservationSummary } from './src/minion-planning.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { evaluateMusterCandidate, searchMusterMinions } from './src/minion-muster.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const custom = (id, percent, scope = 'minion', group) => ({ id, name: 'Same source label', percent, scope, ...(group ? { group } : {}) })
const group = (snapshot, id) => snapshot.groups.find(g => g.id === id)
const unit = (base, count = 1, free_count = 0) => ({ name: 'Fixture', role: 'Fixture', base_spirit: [base, base], count, free_count })
const key = candidate => JSON.stringify(candidate.allocations)

test('reservation presets and declared scopes use one additive bucket with per-paid-allocation rounding', () => {
  const cases = [
    [{}, [0, 0, 0, 0]],
    [{ passives: [33240] }, [12, 12, 12, 12]],
    [{ passives: [52971] }, [0, 0, 0, 0]],
    [{ passives: [10315] }, [0, 0, 25, 0]],
    [{ passives: [33240, 52971, 10315] }, [12, 12, 37, 12]],
    [{ custom: [custom('a', 7.5), custom('b', -2.25, 'undead'), custom('c', 8, 'companion'), custom('d', 5.25, 'group', 'frost-mage')] }, [5.25, 10.5, 15.5, 7.5]],
  ]
  for (const [reservation_efficiency, expected] of cases) {
    const overrides = { effective_level: 8, bones_of_ullr_efficiency_percent: 0, reservation_efficiency }
    const before = structuredClone(overrides)
    const snapshot = normalizeMinionPlanning(journal, research, overrides)
    assert.deepEqual(['warrior', 'frost-mage', 'wolf-pack', 'hound'].map(id => reservationEfficiency(group(snapshot, id).skill, snapshot.resources.reservationModifiers)), expected)
    assert.deepEqual(overrides, before, 'Normalization owns its rows without mutating input')
  }
  const snapshot = normalizeMinionPlanning(journal, research, { effective_level: 8, bones_of_ullr_efficiency_percent: 25, reservation_efficiency: { passives: [33240, 52971, 10315] } })
  assert.equal(reservationEfficiency(group(snapshot, 'warrior').skill, snapshot.resources.reservationModifiers), 37, 'Soul Meridian gives minions 0% in 1.0.0')
  assert.equal(reservationEfficiency(group(snapshot, 'wolf-pack').skill, snapshot.resources.reservationModifiers), 37, 'Ullr never discounts the non-undead pack and Soul Meridian gives minions 0%')
  assert.ok(snapshot.diagnostics.some(d => d.code === 'retired-reservation-passive' && /The Soul Meridian.*52971.*0%/.test(d.message)), 'Retired Soul Meridian emits a visible diagnostic')
  assert.equal(calculateArmy([unit(50)], 12).max, 45)
  assert.equal(calculateArmy([unit(50)], 37).max, 36)
  assert.equal(calculateArmy([unit(50, 5, 2)], 37).max, 108, 'Three paid summons cost 3 × 36, not round(150 / 1.37)')
  assert.equal(calculateArmy([{ ...unit(60), actors_per_count: 7 }], 25).max, 48, 'One pack reserves once for seven actors')
  assert.equal(calculateArmy([unit(0)], 25).max, 0)
  assert.equal(calculateArmy([unit(60)], -20).max, 75)
  assert.equal(calculateArmy([unit(43)], 25.5).max, 34)
  assert.equal(calculateArmy([unit(5)], 100).max, 3, 'Nearest rounding at the half-point')
  for (const efficiency of [-100, -101, NaN, Infinity]) assert.throws(() => calculateArmy([unit(60)], efficiency))
  for (const efficiency of [1e308, -99.99999999999999]) assert.throws(() => calculateArmy([unit(60)], efficiency), /Unrepresentable/)
})

test('reservation files reject malformed, duplicate and unsupported effects without deduplicating real sources by label', () => {
  const row = custom('a', 10)
  const invalid = [null, [], { other: 10 }, { passives: null }, { passives: [33240, 33240] }, { passives: ['33240'] }, { passives: [1] }, { custom: null }, { custom: {} }, { custom: [null] },
    ...[NaN, Infinity, null, '10'].map(percent => ({ custom: [{ ...row, percent }] })),
    ...[{ id: '' }, { id: 'bones-of-ullr' }, { id: 'passive:33240' }, { name: ' ' }, { scope: 'all' }, { scope: 'constructor' }, { scope: 'group' }, { scope: 'group', group: 'missing' }, { group: 'warrior' }, { kind: 'more' }, { node_id: null }, { node_id: 33240 }, { node_id: 10315 }].map(change => ({ custom: [{ ...row, ...change }] })),
    { custom: [row, row] }, { custom: [{ ...row, node_id: 37778 }, { ...row, id: 'b', node_id: 37778 }] },
    { custom: [custom('a', -100)] }, { custom: [custom('a', -101, 'companion')] }, { custom: [custom('a', 1e308)] },
  ]
  for (const reservation_efficiency of invalid) assert.throws(() => normalizeMinionPlanning(journal, research, { reservation_efficiency }), undefined, JSON.stringify(reservation_efficiency))
  const snapshot = normalizeMinionPlanning(journal, research, { reservation_efficiency: { custom: [row, { ...row, id: 'b' }] } })
  assert.equal(reservationEfficiency(group(snapshot, 'warrior').skill, snapshot.resources.reservationModifiers), 42, 'Two distinct sources with the same name/value both apply alongside journal Ullr')
  const onlyHound = normalizeMinionPlanning(journal, research, { effective_level: 8, reservation_efficiency: { passives: [10315], custom: [custom('a', 5, 'group', 'wolf-pack')] }, groups: { hound: { summoned: true } } })
  assert.ok(reservationSummary(onlyHound).some(line => /Easy Going.*No enabled skills/.test(line)), '1.0.0 Infernal Hound is not a Companion, so Easy Going does not match it')
  assert.ok(reservationSummary(onlyHound).some(line => /Same source label.*No enabled skills/.test(line)))
  const withWolf = normalizeMinionPlanning(journal, research, { effective_level: 8, reservation_efficiency: { passives: [10315] }, groups: { 'wolf-pack': { summoned: true } } })
  assert.ok(reservationSummary(withWolf).some(line => /Easy Going: 25%/.test(line) && !/No enabled skills/.test(line)))
})

test('scoped reservation matches an independent count domain, exhaustive references and every top-ten row in both modes', () => {
  const b = structuredClone(journal), r = structuredClone(research)
  const names = ['warrior', 'frost-mage', 'wolf-pack', 'hound']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Meat Shield I', 'Muster'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = names.includes(skill.id) && !['wolf-pack', 'hound'].includes(skill.id) ? 3 : 1
  const groups = Object.fromEntries(r.planning_catalog.skills.map(skill => [skill.id, { summoned: names.includes(skill.id), base_spirit: [skill.id === 'hound' ? 0 : skill.id === 'wolf-pack' ? 60 : 50, skill.id === 'hound' ? 0 : skill.id === 'wolf-pack' ? 60 : 50], ...(skill.id === 'warrior' ? { presence: { present: 0 } } : {}) }]))
  const configurations = [
    [{ passives: [33240] }, { warrior: 36, 'frost-mage': 36, 'wolf-pack': 54, hound: 0 }],
    [{ passives: [52971, 10315] }, { warrior: 40, 'frost-mage': 40, 'wolf-pack': 48, hound: 0 }],
    [{ passives: [33240, 52971, 10315], custom: [custom('a', 2.5), custom('b', -5, 'companion'), custom('c', -2.25, 'group', 'frost-mage')] }, { warrior: 36, 'frost-mage': 36, 'wolf-pack': 45, hound: 0 }],
  ]
  for (const [reservation_efficiency, costs] of configurations) {
    const overrides = { require_full_supports: false, effective_level: 8, spirit: 120, bones_of_ullr_efficiency_percent: 25, groups, reservation_efficiency }
    const before = structuredClone({ b, r, overrides })
    const { snapshot, assumptions } = prepareMinionComparison(b, r, { overrides })
    const expected = []
    // Free sceptre Warriors are always included in partial-support mode (pos-p4iu).
    for (const warrior of [2, 3]) for (const mage of [0, 1, 2, 3]) for (const wolf of [0, 1]) for (const hound of [0, 1]) {
      const counts = { warrior, 'frost-mage': mage, 'wolf-pack': wolf, hound }
      const spent = Math.max(0, warrior - 2) * costs.warrior + mage * costs['frost-mage'] + wolf * costs['wolf-pack']
      const feasible = spent <= 120
      const active = names.filter(id => counts[id])
      const enumerate = (index, allocations) => {
        if (index === active.length) {
          const fixed = evaluateMusterCandidate(snapshot, assumptions, allocations)
          assert.equal(Boolean(fixed.candidate), feasible, JSON.stringify(counts))
          if (feasible) { assert.equal(fixed.candidate.resources.spirit.max, spent); expected.push(fixed.candidate) }
          return
        }
        const legalSupports = ['warrior', 'frost-mage'].includes(active[index]) ? [[], ['Meat Shield I'], ['Muster'], ['Meat Shield I', 'Muster']] : [[], ['Meat Shield I']]
        for (const supports of legalSupports) enumerate(index + 1, [...allocations, { group: active[index], count: counts[active[index]], supports }])
      }
      enumerate(0, [])
    }
    const all = searchMusterMinions(snapshot, assumptions).candidates
    assert.deepEqual([...new Set(all.map(key))].sort(), [...new Set(expected.map(key))].sort())
    const regular = searchRegularMinions(snapshot, assumptions).candidates
    assert.deepEqual(regular.map(key).sort(), expected.filter(c => c.allocations.every(a => !a.supports.includes('Muster'))).map(key).sort())
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const includeSupportVariants of [false, true]) {
      const oracle = rankMinionCandidates(consume => expected.forEach(consume), metric, includeSupportVariants, assumptions)
      const result = compareMinionOptions(b, r, { overrides, metric, includeSupportVariants })
      assert.deepEqual(result.reference, oracle.reference)
      assert.deepEqual(result.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id))
      for (const row of result.rows) assert.deepEqual(row.candidate.metrics, evaluateMusterCandidate(snapshot, assumptions, row.candidate.allocations).candidate.metrics)
    }
    assert.deepEqual({ b, r, overrides }, before)
    const reordered = compareMinionOptions(b, r, { overrides: { ...overrides, reservation_efficiency: { passives: [...(reservation_efficiency.passives ?? [])].reverse(), custom: [...(reservation_efficiency.custom ?? [])].reverse() } } })
    const original = compareMinionOptions(b, r, { overrides })
    assert.deepEqual(reordered.reference, original.reference)
    assert.deepEqual(reordered.rows.map(row => row.candidate.id), original.rows.map(row => row.candidate.id))
  }
})

test('mutable ranking replay refreshes scoped costs, source provenance and group applicability', () => {
  const { snapshot, assumptions } = prepareMinionComparison(journal, research, { overrides: { effective_level: 8, spirit: 100, bones_of_ullr_efficiency_percent: 0, reservation_efficiency: { custom: [custom('a', 25, 'group', 'wolf-pack')] }, groups: { 'wolf-pack': { summoned: true } } } })
  const search = createMinionRankingSearch(snapshot, assumptions)
  const policy = { allowedGroups: ['wolf-pack'], allowedSupports: [] }
  const replay = () => { const found = []; search(policy, c => found.push(c)); return found.find(c => c.allocations.length) }
  assert.equal(replay().resources.spirit.max, 48)
  const modifier = snapshot.resources.reservationModifiers.find(m => m.id === 'a')
  modifier.group = 'hound'
  assert.equal(replay().resources.spirit.max, 60)
  modifier.scope = 'minion'; delete modifier.group
  modifier.percent = -20
  assert.equal(replay().resources.spirit.max, 75)
  modifier.name = 'Renamed source'; modifier.source = 'planning override: Renamed source'
  assert.ok(replay().assumptions.some(a => a.source.includes('Renamed source')))
  const fixed = evaluateMinionCandidate(snapshot, assumptions, [{ group: 'wolf-pack', count: 1, supports: [] }]).candidate
  assert.equal(fixed.resources.spirit.max, 75)
  modifier.percent = -100
  assert.throws(replay, /greater than -100/)
})

test('distinct Unicode source identities retain the same costs and candidate IDs in any row order', () => {
  const rows = [custom('é', 0.1), custom('e\u0301', 0.2), custom('e\u0341', -0.3)]
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => s.name === 'Meat Shield I')
  const groups = Object.fromEntries(r.planning_catalog.skills.map(skill => [skill.id, { summoned: skill.id === 'frost-mage' }]))
  const baseline = new Map()
  for (const order of [rows, [...rows].reverse(), [rows[1], rows[2], rows[0]]]) {
    const overrides = { spirit: 100, groups, reservation_efficiency: { passives: [52971, 33240], custom: order } }
    for (const includeSupportVariants of [false, true]) {
      const result = compareMinionOptions(journal, r, { overrides, includeSupportVariants })
      const actual = { reference: result.reference, rows: result.rows.map(row => [row.candidate.id, row.candidate.resources.spirit]) }
      if (!baseline.has(includeSupportVariants)) baseline.set(includeSupportVariants, actual)
      assert.deepEqual(actual, baseline.get(includeSupportVariants))
      const { snapshot, assumptions } = prepareMinionComparison(journal, r, { overrides })
      const allocations = [{ group: 'frost-mage', count: 1, supports: [] }]
      const fixed = evaluateMinionCandidate(snapshot, assumptions, allocations).candidate
      snapshot.resources.reservationModifiers.reverse()
      const replayed = evaluateMinionCandidate(snapshot, assumptions, allocations).candidate
      assert.equal(replayed.id, fixed.id, 'Mutable replay uses the same source order')
      assert.deepEqual(replayed.resources, fixed.resources)
    }
  }
})

test('1.0.0 Spirit, Spectre, Beidat, passive and Covenant provenance stays explicit and re-pinned to 1.0.0 data', () => {
  assert.equal(research.checked_on, '2026-12-11')
  assert.equal(research.planning_catalog.source.game_patch, '1.0.0')
  assert.equal(research.planning_catalog.source.commit, 'dcfa74d121b8c4763270b2524bf000428176a774')
  assert.doesNotMatch(research.budget_note, /1\.22|48 Spirit|Frost Mage quality/)
  assert.match(research.budget_note, /up to 35%/)
  const urls = new Set(research.sources.map(s => s.url))
  assert.ok(urls.has('https://www.pathofexile.com/forum/view-thread/4023062'))
  assert.ok(urls.has('https://pathofexile2.com/community/post/683'))
  assert.ok(urls.has('https://github.com/grindinggear/poe2-skilltree-export/blob/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json'))
  const limitsText = research.planning_catalog.limits.join(' ')
  assert.match(limitsText, /Beidat's Will.*1 maximum Spirit per 25 maximum Life.*tagged 1\.0\.0/)
  assert.match(limitsText, /reserves 33% of Life/)
  assert.match(limitsText, /Evocational Practitioner \+5% Minion, The Noble Wolf \+5% Minion/)
  assert.match(limitsText, /46171, 49107 and 54562, plus Companion Reservation \+8% Companion 44699/)
  assert.match(limitsText, /The Soul Meridian.*52971.*non-Minion Skills only.*0%/)
  assert.match(limitsText, /Bind Spectre.*pre-1\.0.*up to 35%/)
  assert.match(limitsText, /Covenant of Beidat sacrifices all your Undead minions on cast/)
  assert.match(limitsText, /Covenant of K'Tash minion damage is unmodeled/)
  const snapshot = normalizeMinionPlanning(journal, research, { reservation_efficiency: { passives: [33240, 52971, 10315] } })
  const passiveModifiers = snapshot.resources.reservationModifiers.filter(m => m.id.startsWith('passive:'))
  assert.deepEqual(passiveModifiers.map(m => m.node_id), [10315, 33240], 'Only active 1.0.0 minion/companion presets emit modifiers')
  assert.ok(passiveModifiers.every(m => m.evidence?.patch === '1.0.0 skill tree export (tag 1.0.0, 73854d1d34)'))
  assert.ok(passiveModifiers.every(m => m.evidence?.confidence === 'high'))
  assert.ok(passiveModifiers.every(m => m.evidence?.source === 'https://github.com/grindinggear/poe2-skilltree-export/blob/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json'))
  assert.ok(snapshot.diagnostics.some(d => d.code === 'retired-reservation-passive' && d.message.includes('The Soul Meridian')))
})
