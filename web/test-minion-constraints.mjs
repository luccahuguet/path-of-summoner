import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { comparisonCacheKey } from './src/comparison-cache.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, prepareMusterScenarios } from './src/minion-muster.ts'
import { defaultPublicJournal, isUndeadMinion, normalizeMinionPlanning, searchConstraintSummary } from './src/minion-planning.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

const research = loadResolvedMinionCatalog()
const utilityNames = research.planning_catalog.supports.filter(s => !Object.values(s.coverage).includes('scored')).map(s => s.name)

// A small exact domain: chosen groups enabled, every other group off, at most two of each.
function fixture(names, supports, extra = {}) {
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => supports.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = Math.min(skill.max_count, 2)
  const overrides = {
    effective_level: 14, quality: 0, spirit: 130, free_warriors_from_sceptre: 1, require_full_supports: false,
    target: { armour: 0, cold_resistance: 0, fire_resistance: 0, lightning_resistance: 0 },
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { ...(s.id === 'hound' && names.includes('hound') ? { unlocked: true } : {}), summoned: names.includes(s.id) }])),
    ...extra,
  }
  return { r, overrides }
}

const unconstrained = ({ required_groups: _pins, excluded_supports: _off, ...rest }) => rest
const composition = row => JSON.stringify(row.candidate.allocations.map(a => [a.group, a.count]))

// Independent oracle: enumerate the unconstrained exact domain through the exhaustive path,
// then keep only armies that contain every pin and avoid every excluded support.
// The unconstrained enumeration is shared by every constraint case of one fixture and mode.
const enumerations = new WeakMap()
function oracle(f, constraints, options) {
  const overrides = unconstrained({ ...f.overrides, ...options.overrides })
  const { snapshot, assumptions } = prepareMinionComparison(defaultPublicJournal, f.r, { overrides })
  const full = snapshot.resources.requireFullSupports
  const numeric = snapshot.catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
  if (!enumerations.has(f)) enumerations.set(f, new Map())
  const key = JSON.stringify(overrides)
  let exhaustive = enumerations.get(f).get(key)
  if (!exhaustive) {
    exhaustive = []
    createMusterRankingSearch(snapshot, assumptions, full ? undefined : numeric, undefined, false, full)(candidate => exhaustive.push(candidate))
    enumerations.get(f).set(key, exhaustive)
  }
  const pins = constraints.required_groups ?? [], off = new Set(constraints.excluded_supports ?? [])
  const allowed = exhaustive.filter(c => pins.every(id => c.allocations.some(a => a.group === id && a.count >= 1)) && c.allocations.every(a => a.supports.every(name => !off.has(name))))
  return { all: exhaustive, allowed, ranked: rankMinionCandidates(consume => allowed.forEach(consume), options.metric ?? 'averageDps', options.includeSupportVariants ?? false, assumptions) }
}

function assertParity(label, f, constraints, options = {}) {
  const expected = oracle(f, constraints, options)
  const actual = compareMinionOptions(defaultPublicJournal, f.r, { ...options, overrides: { ...f.overrides, ...options.overrides, ...constraints } })
  assert.deepEqual(actual.reference, expected.ranked.reference, `${label}: constrained reference`)
  assert.deepEqual(actual.rows.map(composition), expected.ranked.rows.map(composition), `${label}: ranked compositions`)
  assert.deepEqual(actual.rows.map(r => r.fitScore), expected.ranked.rows.map(r => r.fitScore), `${label}: Fit scores`)
  assert.deepEqual(actual.rows.map(r => r.candidate.scenario.multiplier), expected.ranked.rows.map(r => r.candidate.scenario.multiplier), `${label}: Muster multipliers`)
  const off = new Set(constraints.excluded_supports ?? [])
  for (const [index, row] of actual.rows.entries()) {
    const ranked = expected.ranked.rows[index].candidate
    // Ranked numeric supports match. Partial mode may only add allowed utility afterwards.
    for (const [i, a] of row.candidate.allocations.entries()) {
      assert.deepEqual(a.supports.filter(name => !utilityNames.includes(name)), ranked.allocations[i].supports.filter(name => !utilityNames.includes(name)), `${label}: row ${index} supports`)
      for (const name of a.supports) assert.ok(!off.has(name), `${label}: excluded ${name} appears in row ${index}`)
    }
    for (const id of constraints.required_groups ?? []) assert.ok(row.candidate.allocations.some(a => a.group === id && a.count >= 1), `${label}: pinned ${id} missing from row ${index}`)
    for (const s of row.utilitySupports) assert.ok(!off.has(s.name), `${label}: excluded utility ${s.name} filled`)
    // Fixed replay agrees with the constrained search.
    const replay = evaluateMusterCandidate(actual.snapshot, actual.assumptions, row.candidate.allocations)
    assert.deepEqual(replay.reasons, [], `${label}: replay of row ${index}`)
    assert.deepEqual(replay.candidate.metrics, row.candidate.metrics, `${label}: replay metrics of row ${index}`)
  }
  return { actual, expected }
}

test('pins and support exclusions match the filtered exhaustive domain across modes', () => {
  const fixtures = [
    [fixture(['warrior', 'frost-mage', 'brute', 'hound'], ['Heft', 'Muster', 'Cold Attunement', 'Elemental Army'], { spirit: 110 }), [
      ['Undead pin Brute', { required_groups: ['brute'] }],
      ['Undead pin Frost Mage', { required_groups: ['frost-mage'] }],
      ['non-Undead pin Hound', { required_groups: ['hound'] }],
      ['multi pin Brute and Frost Mage', { required_groups: ['brute', 'frost-mage'] }],
      ['exclude Heft', { excluded_supports: ['Heft'] }],
      ['pin Frost Mage without Muster', { required_groups: ['frost-mage'], excluded_supports: ['Muster', 'Elemental Army'] }],
    ]],
    [fixture(['warrior', 'cleric', 'wolf-pack'], ['Meat Shield I', 'Muster', 'Last Gasp'], { spirit: 110 }), [
      ['Undead pin Cleric', { required_groups: ['cleric'] }],
      ['non-Undead pin Wolf Pack', { required_groups: ['wolf-pack'] }],
      ['multi pin Cleric and Wolf Pack', { required_groups: ['cleric', 'wolf-pack'] }],
      ['exclude Muster', { excluded_supports: ['Muster'] }],
      ['exclude utility', { excluded_supports: ['Last Gasp'] }],
    ]],
  ]
  let checked = 0, nonempty = 0
  for (const [f, cases] of fixtures) for (const full of [false, true]) for (const includeSupportVariants of [false, true]) for (const [label, constraints] of [['no constraints', {}], ...cases]) {
    const { actual } = assertParity(`${label} · ${full ? 'full' : 'partial'} · variants ${includeSupportVariants}`, f, constraints, { includeSupportVariants, overrides: { require_full_supports: full, support_sockets: 2 } })
    checked++
    if (actual.rows.length) nonempty++
  }
  assert.ok(nonempty >= checked * 0.75, `Most constrained cases still rank lineups (${nonempty} of ${checked})`)
})

test('Rhoa pins, Heavy Swing exclusions and other metrics keep exhaustive parity', () => {
  const f = fixture(['warrior', 'frost-mage', 'rhoa-companion', 'hound'], ['Heavy Swing', 'Heft', 'Loyalty', 'Muster', 'Maim', 'Deep Freeze'], { spirit: 150, support_sockets: 2 })
  for (const metric of ['singleTarget', 'multipleMobs']) {
    for (const constraints of [{ required_groups: ['rhoa-companion'] }, { required_groups: ['rhoa-companion', 'frost-mage'], excluded_supports: ['Heavy Swing'] }, { excluded_supports: ['Heavy Swing', 'Maim', 'Deep Freeze'] }, { required_groups: ['hound'], excluded_supports: ['Loyalty'] }]) {
      for (const full of [false, true]) assertParity(`${metric} ${JSON.stringify(constraints)} ${full}`, f, constraints, { metric, overrides: { require_full_supports: full } })
    }
  }
})

test('partial utility fill never adds an excluded utility support', () => {
  const f = fixture(['warrior', 'frost-mage', 'brute'], ['Heft', 'Cold Attunement', 'Elemental Army', 'Last Gasp', 'Maim', 'Deep Freeze'], { spirit: 90, require_full_supports: false })
  const open = compareMinionOptions(defaultPublicJournal, f.r, { overrides: f.overrides })
  const filled = new Set(open.rows.flatMap(r => r.utilitySupports.map(s => s.name)))
  assert.ok(filled.size >= 2, 'The unconstrained fixture fills utility supports')
  const off = [...filled]
  const closed = compareMinionOptions(defaultPublicJournal, f.r, { overrides: { ...f.overrides, excluded_supports: off } })
  assert.deepEqual(closed.rows.map(composition), open.rows.map(composition), 'Utility exclusions never change numeric ranking')
  for (const row of closed.rows) for (const a of row.candidate.allocations) for (const name of a.supports) assert.ok(!off.includes(name), `${name} was filled`)
})

test('Muster scenarios follow pins and exclusions', () => {
  const f = fixture(['warrior', 'frost-mage', 'brute', 'wolf-pack'], ['Heft', 'Muster'])
  const prepare = constraints => prepareMinionComparison(defaultPublicJournal, f.r, { overrides: { ...f.overrides, ...constraints } })
  const base = prepare({})
  const all = prepareMusterScenarios(base.snapshot, base.assumptions)
  assert.ok(all.length > 1)
  const pinned = prepare({ required_groups: ['brute', 'wolf-pack'] })
  const scenarios = prepareMusterScenarios(pinned.snapshot, pinned.assumptions)
  assert.ok(scenarios.length > 1 && scenarios.length < all.length, 'Pinned Undead types filter Muster subsets')
  for (const s of scenarios) {
    assert.deepEqual(s.policy.requiredGroups, ['brute', 'wolf-pack'], 'Non-Undead pins stay required in every scenario')
    if (s.revivingTypes) assert.ok(s.revivingTypes.includes('brute') && !s.revivingTypes.includes('wolf-pack'), 'Only Undead pins add a reviving type')
  }
  const noMuster = prepare({ excluded_supports: ['Muster'] })
  const regular = prepareMusterScenarios(noMuster.snapshot, noMuster.assumptions)
  assert.deepEqual(regular.map(s => s.id), ['regular'])
  const result = compareMinionOptions(defaultPublicJournal, f.r, { overrides: { ...f.overrides, excluded_supports: ['Muster'] } })
  assert.equal(result.statistics.scenarios, 1)
  assert.ok(result.diagnostics.some(d => d.code === 'muster-excluded'))
  assert.ok(result.rows.every(r => r.candidate.scenario.id === 'regular'))
  // Default searches keep their exact scenario policies.
  assert.ok(all.every(s => !('requiredGroups' in s.policy) && !('allowedSupports' in s.policy)))
})

test('infeasible pins return no lineups with explicit diagnostics', () => {
  const f = fixture(['warrior', 'frost-mage', 'brute', 'wolf-pack', 'rhoa-companion'], ['Heft', 'Muster'])
  const run = (constraints, extra = {}) => compareMinionOptions(defaultPublicJournal, f.r, { overrides: { ...f.overrides, ...extra, ...constraints } })
  const expectEmpty = (result, code, pattern) => {
    assert.equal(result.rows.length, 0, code)
    const diagnostic = result.diagnostics.find(d => d.code === code)
    assert.ok(diagnostic, `missing ${code}`)
    assert.match(diagnostic.message, pattern)
    assert.ok(!diagnostic.message.includes(';'))
  }
  expectEmpty(run({ required_groups: ['brute'] }, { effective_level: 12 }), 'pinned-unavailable', /Pinned Skeletal Brute is unavailable/)
  expectEmpty(run({ required_groups: ['sniper'] }), 'pinned-disabled', /Pinned Skeletal Sniper is not enabled/)
  expectEmpty(run({ required_groups: ['hound'] }), 'pinned-unavailable', /Pinned Infernal Hound is unavailable.*ascendancy grant/)
  expectEmpty(run({ required_groups: ['hound'], ascendancy: { class: 'infernalist' } }), 'pinned-disabled', /Pinned Infernal Hound is not enabled/)
  expectEmpty(run({ required_groups: ['rhoa-companion', 'wolf-pack'] }), 'pinned-companions', /default limit of one Companion/)
  expectEmpty(run({ required_groups: ['brute', 'rhoa-companion'] }, { spirit: 120 }), 'pinned-spirit', /Pinned minions require at least 151 Spirit, available Spirit is 120/)
  // Opt-in Companions are off by default in public inputs.
  assert.ok(run({}).rows.length, 'The unconstrained fixture ranks lineups')
  const optIn = compareMinionOptions(defaultPublicJournal, research, { overrides: { effective_level: 8, required_groups: ['wolf-pack'] } })
  assert.equal(optIn.rows.length, 0)
  assert.ok(optIn.diagnostics.some(d => d.code === 'pinned-disabled'))
  // Full support sets with too few allowed supports yield no lineups rather than unpinning.
  const sockets = run({ required_groups: ['frost-mage'], excluded_supports: ['Heft'] }, { require_full_supports: true, support_sockets: 2 })
  assert.equal(sockets.rows.length, 0)
  assert.ok(sockets.diagnostics.some(d => d.scope === 'frost-mage' && /No legal 2-support set/.test(d.message)))
})

test('unknown pins and support names are rejected', () => {
  const normalize = overrides => normalizeMinionPlanning(defaultPublicJournal, research, overrides)
  assert.throws(() => normalize({ required_groups: ['dragon'] }), /Unknown pinned minion: dragon/)
  assert.throws(() => normalize({ required_groups: 'brute' }), /Pinned minions must be a list of names/)
  assert.throws(() => normalize({ excluded_supports: ['Fireball'] }), /Unknown excluded support: Fireball/)
  assert.throws(() => normalize({ excluded_supports: ['Pierce'] }), /Unknown excluded support: Pierce/)
  assert.throws(() => normalize({ excluded_supports: [3] }), /Excluded supports must be a list of names/)
  const snapshot = normalize({ required_groups: ['frost-mage', 'brute', 'brute'], excluded_supports: ['Maim', 'Heft'] })
  assert.deepEqual(snapshot.resources.requiredGroups, ['brute', 'frost-mage'])
  assert.deepEqual(snapshot.resources.excludedSupports, ['Heft', 'Maim'])
  assert.equal(snapshot.resources.allowedSupports.length, research.planning_catalog.supports.length - 2)
  assert.equal(searchConstraintSummary(snapshot), 'Pinned minions: Skeletal Brute, Skeletal Frost Mage · Excluded supports (2 of 42): Heft, Maim')
  const plain = normalize({})
  assert.deepEqual([plain.resources.requiredGroups, plain.resources.excludedSupports], [[], []])
  assert.equal(searchConstraintSummary(plain), null)
})

test('share links round-trip pins and exclusions and omit empty constraints', () => {
  const state = { overrides: { required_groups: ['wolf-pack', 'brute'], excluded_supports: ['Last Gasp', 'Elemental Army', 'Muster'], groups: { 'wolf-pack': { summoned: true } } }, metric: 'averageDps', case: 'default', includeSupportVariants: false }
  const query = encodeShareUrl(state)
  assert.match(query, /[?&]pin=brute,wolf-pack(&|$)/)
  assert.match(query, /[?&]nosup=elemental-army,last-gasp,muster(&|$)/)
  const decoded = decodeShareUrl(query, research)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides.required_groups, ['brute', 'wolf-pack'])
  assert.deepEqual(decoded.state.overrides.excluded_supports, ['Elemental Army', 'Last Gasp', 'Muster'])
  assert.equal(encodeShareUrl(decoded.state), query)
  const plain = encodeShareUrl({ ...state, overrides: publicDefaultInputs })
  assert.equal(plain, '', 'Default links stay empty')
  assert.equal(encodeShareUrl({ ...state, overrides: { ...publicDefaultInputs, required_groups: [], excluded_supports: [] } }), plain, 'Empty constraint lists are omitted')
  assert.deepEqual(canonicalShareOverrides({ required_groups: [], excluded_supports: [] }), canonicalShareOverrides({}))
  for (const [link, message] of [
    ['?v=1&pin=dragon', /Pinned minions name an unknown minion/],
    ['?v=1&pin=brute,brute', /Pinned minions has an empty or repeated entry/],
    ['?v=1&nosup=fireball', /Excluded supports name an unknown support/],
    ['?v=1&nosup=', /Excluded supports has an empty or repeated entry/],
  ]) {
    const result = decodeShareUrl(link, research)
    assert.match(result.error, message)
    assert.ok(!result.error.includes(';'))
  }
})

test('cache keys distinguish pinned and excluded configurations', () => {
  const key = overrides => comparisonCacheKey({ overrides }, defaultPublicJournal, research)
  const keys = [
    key({}), key({ required_groups: ['brute'] }), key({ required_groups: ['cleric'] }), key({ required_groups: ['brute', 'cleric'] }),
    key({ excluded_supports: ['Muster'] }), key({ excluded_supports: ['Heft'] }), key({ required_groups: ['brute'], excluded_supports: ['Muster'] }),
  ]
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(key({ required_groups: ['brute'] }), key({ required_groups: ['brute'] }))
})

test('every pinned Undead group supplies its reviving type to Muster lineups', () => {
  const f = fixture(['warrior', 'frost-mage', 'cleric', 'hound'], ['Heft', 'Muster'], { spirit: 90 })
  const result = compareMinionOptions(defaultPublicJournal, f.r, { overrides: { ...f.overrides, required_groups: ['cleric', 'hound'] } })
  assert.ok(result.rows.length)
  for (const row of result.rows) {
    assert.ok(row.candidate.allocations.some(a => a.group === 'cleric') && row.candidate.allocations.some(a => a.group === 'hound'))
    if (row.candidate.scenario.supportedGroups.length) {
      assert.ok(row.candidate.scenario.revivingTypes.includes('cleric'))
      assert.ok(!row.candidate.scenario.revivingTypes.includes('hound'), 'Infernal Hound is not Undead')
      const undead = new Set(row.candidate.allocations.map(a => result.snapshot.groups.find(g => g.id === a.group)).filter(g => isUndeadMinion(g.skill)).map(g => g.revivingType))
      assert.deepEqual([...undead].sort(), row.candidate.scenario.revivingTypes)
    }
  }
})
