import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyMetrics } from './src/minion-budget.ts'
import { journalDamageAssumptions, normalizeMinionPlanning } from './src/minion-planning.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const fresh = () => [structuredClone(journal), structuredClone(research)]
const allocation = (group, count = 1, supports = []) => ({ group, count, supports })
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`)
const numeric = (actual, expected) => {
  for (const key of ['damage', 'freezePressure']) for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) near(actual[key][metric], expected[key][metric])
  near(actual.durability, expected.durability)
}
function tiny() {
  const [b, r] = fresh()
  b.selected_minion_setup.full_supports_assumed = false
  b.character = { ...b.character, spirit: 5, intelligence: 15, strength: 0, dexterity: 0 }
  b.reservation.bones_of_ullr_efficiency_percent = 0
  b.equipment.sceptre.granted_skill = 'Level 1 Skeletal Warrior Minion'
  b.current_minions = { ...b.current_minions, skeletal_warriors: 1, free_warriors_from_sceptre: 1, warrior_effective_level: 1, warrior_supports: [], skeletal_frost_mages: { count: 1, effective_level: 1, quality: 0, support_sockets: 4, supports: ['Cold Attunement', 'Rapid Casting I'] } }
  b.skills.uncut_support_gems = [{ tier: 1, count: 1, use_confirmed: false }]
  b.skills.uncut_skill_gems = []
  b.skills.skeletal_reaver.supports = []
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Rapid Casting I'].includes(s.name))
  for (const s of r.planning_catalog.skills) s.max_count = 2
  const snapshot = normalizeMinionPlanning(b, r, { quality: 0, groups: { warrior: { base_spirit: [2, 2] }, 'frost-mage': { base_spirit: [2, 2] } } })
  return { b, r, snapshot, policy: { allowedGroups: ['warrior', 'frost-mage'] } }
}

test('regular search matches independent exhaustive counts, support choices and numerical fixture', () => {
  const { snapshot, r, policy } = tiny(), before = structuredClone(snapshot)
  const result = searchRegularMinions(snapshot, r.damage_assumptions, policy)
  const expected = new Map()
  // Independently enumerate this two-group, two-support domain without copy limits.
  const loadouts = [[], ['Cold Attunement'], ['Rapid Casting I'], ['Cold Attunement', 'Rapid Casting I']]
  const hit = base => {
    const effect = 3.885209 * base * 1.25 * 1.0345
    return (Math.round(effect * .8) + Math.round(effect * 1.2)) / 2
  }
  const key = rows => JSON.stringify(rows.map(a => [a.group, a.count, [...a.supports].sort()]).sort())
  // Free sceptre Warrior is always included in partial-support mode (pos-p4iu).
  for (let w = 1; w <= 2; w++) for (let m = 0; m <= 2; m++) {
    if (Math.max(0, w - 1) * 2 + m * 2 > 5) continue
    for (const ws of w ? loadouts.slice(0, 2) : [[]]) for (const ms of m ? loadouts : [[]]) {
      const rows = [allocation('warrior', w, ws), allocation('frost-mage', m, ms)].filter(a => a.count)
      const warriorCold = ws.length ? 0.5 : 0
      const warrior = (2 + warriorCold) * 1.05 * .5 * w
      const multiplier = (ms.includes('Cold Attunement') ? 1.25 : 1) * (ms.includes('Rapid Casting I') ? 1.15 : 1)
      const direct = hit(1.05) * 1.11 / 1.25 * multiplier * m
      const area = hit(.85) * 1.23 / 1.25 * multiplier * m
      const single = warrior + direct + area, pack = warrior + direct + area * 3
      const freezeSingle = warriorCold * 1.05 * .5 * w + 2 * (direct + area)
      const freezePack = warriorCold * 1.05 * .5 * w + 2 * (direct + area * 3)
      expected.set(key(rows), { damage: { singleTarget: single, multipleMobs: pack, averageDps: (single + pack) / 2 }, freezePressure: { singleTarget: freezeSingle, multipleMobs: freezePack, averageDps: (freezeSingle + freezePack) / 2 }, durability: 73 * w + 43 * m })
    }
  }
  assert.equal(result.completion, 'complete')
  assert.equal(result.candidates.length, expected.size)
  assert.equal(new Set(result.candidates.map(c => c.id)).size, expected.size)
  for (const candidate of result.candidates) {
    assert.ok(expected.has(key(candidate.allocations)))
    numeric(candidate.metrics, expected.get(key(candidate.allocations)))
  }
  assert.deepEqual(snapshot, before)
  assert.ok(result.candidates.some(c => !c.allocations.some(a => a.group === 'frost-mage')), 'No hidden Mage requirement')
  const required = searchRegularMinions(snapshot, r.damage_assumptions, { ...policy, requiredTypes: ['frost-mage'] })
  assert.ok(required.candidates.length < result.candidates.length)
  assert.ok(required.candidates.every(c => c.revivingTypes.includes('frost-mage')))
  const reordered = searchRegularMinions(snapshot, r.damage_assumptions, { ...policy, allowedGroups: [...policy.allowedGroups].reverse() })
  assert.deepEqual(reordered.candidates.map(c => c.id), result.candidates.map(c => c.id))
  const streamed = []
  const streaming = searchRegularMinions(snapshot, r.damage_assumptions, policy, candidate => streamed.push(candidate.id))
  assert.deepEqual(streamed, result.candidates.map(c => c.id))
  assert.deepEqual(streaming.candidates, [])
  assert.equal(streaming.statistics.countVectors, result.candidates.length)
  assert.ok(!streaming.diagnostics.some(d => d.code === 'empty-domain'))
})

test('returned candidates can be edited without changing later candidates or planning inputs', () => {
  const { b, r, policy } = tiny()
  b.selected_minion_setup.full_supports_assumed = true
  const snapshot = normalizeMinionPlanning(b, r, { groups: { warrior: { base_spirit: [2, 2] }, 'frost-mage': { base_spirit: [2, 2] } } })
  const before = structuredClone(snapshot)
  const collected = searchRegularMinions(snapshot, r.damage_assumptions, policy).candidates
  const expected = structuredClone(collected)
  const edit = candidate => {
    for (const a of candidate.allocations) a.supports.push('consumer marker')
    for (const u of candidate.units) u.base_spirit.fill(999)
    candidate.resources.spirit.remaining = 999
    for (const assumption of candidate.assumptions) {
      if (Array.isArray(assumption.value)) assumption.value.fill(999)
      else if (assumption.value && typeof assumption.value === 'object') for (const key of Object.keys(assumption.value)) assumption.value[key] = 999
    }
  }
  const seen = []
  const result = searchRegularMinions(snapshot, r.damage_assumptions, policy, candidate => {
    seen.push(structuredClone(candidate))
    edit(candidate)
  })
  assert.deepEqual(seen, expected)
  assert.equal(result.statistics.countVectors, expected.length)
  assert.deepEqual(snapshot, before)
  const mageIndex = collected.findIndex(c => c.allocations.some(a => a.group === 'frost-mage'))
  edit(collected[mageIndex])
  assert.deepEqual(collected.filter((_, i) => i !== mageIndex), expected.filter((_, i) => i !== mageIndex))
  const proposal = evaluateMinionCandidate(snapshot, r.damage_assumptions, expected[mageIndex].allocations, policy).candidate
  edit(proposal)
  assert.deepEqual(snapshot, before)
})

test('cached contributions include the complete calculator input, including the Spectre flag', () => {
  const { snapshot, r } = tiny()
  const mage = snapshot.groups.find(g => g.id === 'frost-mage')
  mage.inputs.quality.value = 20
  const policy = { allowedGroups: ['frost-mage'], allowedSupports: [] }
  const visit = createMinionRankingSearch(snapshot, r.damage_assumptions)
  const before = []
  visit(policy, candidate => before.push(candidate))
  mage.species = 'Hypothetical Spectre'
  const after = []
  visit(policy, candidate => after.push(candidate))
  assert.deepEqual(after, searchRegularMinions(snapshot, r.damage_assumptions, policy).candidates)
  assert.notEqual(after[1].id, before[1].id, 'Changing the Spectre flag changes the configuration identity')
  assert.ok(after[1].metrics.damage.averageDps > before[1].metrics.damage.averageDps, 'The Spectre quality multiplier must not reuse the ordinary minion entry')
})

test('ranking bounds expose counts without leaking prepared support arrays across replays', () => {
  const { snapshot, r } = tiny()
  for (const reference of [undefined, { damage: 1000, durability: 1000, freezePressure: 1000 }]) {
    const visit = createMinionRankingSearch(snapshot, r.damage_assumptions, 'averageDps', true)
    const supports = new Set(), shapes = new Set()
    const collect = () => {
      const rows = []
      visit({ allowedGroups: ['frost-mage'] }, c => rows.push(c), undefined, upper => {
        for (const a of upper.composition ?? []) {
          if (a.supports) supports.add(a.supports)
          shapes.add(JSON.stringify(Object.keys(a).sort()))
        }
        return true
      }, undefined, reference)
      return rows
    }
    const expected = collect()
    for (const names of supports) names.push('callback mutation')
    assert.deepEqual(collect(), expected)
    assert.deepEqual([...shapes], ['["count","group"]'])
  }
})

test('impact radius changes invalidate cached metrics and configuration identity', () => {
  const { snapshot, r } = tiny()
  const assumptions = { ...r.damage_assumptions, pack_formation: 'spread' }
  const policy = { allowedGroups: ['frost-mage'], allowedSupports: [] }
  const visit = createMinionRankingSearch(snapshot, assumptions)
  const collect = () => { const rows = []; visit(policy, candidate => rows.push(candidate)); return rows }
  const before = collect()
  snapshot.groups.find(g => g.id === 'frost-mage').skill.delivery.values.impact_radius_units.value = 16
  const after = collect()
  assert.deepEqual(after, searchRegularMinions(snapshot, assumptions, policy).candidates)
  for (const [i, candidate] of after.entries()) {
    if (!candidate.units.length) continue
    assert.notEqual(candidate.id, before[i].id)
    assert.ok(candidate.metrics.damage.multipleMobs > before[i].metrics.damage.multipleMobs)
    assert.equal(candidate.metrics.damage.singleTarget, before[i].metrics.damage.singleTarget)
    assert.deepEqual(evaluateMinionCandidate(snapshot, assumptions, candidate.allocations, policy).candidate, candidate)
  }
})

test('prepared loadouts follow mutable policy, legality, resources, group inputs and provenance', () => {
  const { b, r } = tiny()
  r.planning_catalog.supports = structuredClone(research.planning_catalog.supports.filter(s => ['Cold Attunement', 'Rapid Casting I', 'Pierce I', 'Muster', 'Meat Shield I', 'Heft'].includes(s.name)))
  const snapshot = normalizeMinionPlanning(b, r, { groups: { warrior: { base_spirit: [2, 2] }, 'frost-mage': { base_spirit: [2, 2] } } })
  const assumptions = { ...r.damage_assumptions, enemy_armour: 500, pack_formation: 'spread' }
  const policy = { allowedGroups: ['frost-mage'], allowedSupports: ['Cold Attunement', 'Rapid Casting I', 'Pierce'], fixedSupports: { 'frost-mage': [] }, damageMultipliers: {} }
  const visit = createMinionRankingSearch(snapshot, assumptions)
  const check = () => {
    const expected = searchRegularMinions(snapshot, assumptions, policy).candidates
    for (const batch of [false, true]) {
      const rows = [], args = [policy, c => rows.push(c)]
      if (batch) visit.batch([args])
      else visit(...args)
      assert.deepEqual(rows, expected)
      for (const row of rows) assert.deepEqual(row, evaluateMinionCandidate(snapshot, assumptions, row.allocations, policy).candidate)
    }
  }
  check()
  const mage = snapshot.groups.find(g => g.id === 'frost-mage')
  for (const change of [
    () => policy.allowedSupports.push('Muster', 'Meat Shield I', 'Heft'),
    () => { policy.fixedSupports['frost-mage'] = ['Muster'] }, // Unresolved context has no legal loadout.
    () => { policy.damageMultipliers['frost-mage'] = 1 },
    () => { policy.damageMultipliers['frost-mage'] = 1.07 },
    () => { policy.damageMultipliers['frost-mage'] = 1.49 },
    () => { policy.fixedSupports['frost-mage'] = ['Pierce', 'Muster'] },
    () => { policy.allowedSupports = ['Muster'] },
    () => { policy.allowedSupports = snapshot.catalog.supports.map(s => s.name) },
    () => { snapshot.catalog.supports.find(s => s.name === 'Rapid Casting I').family = 'Muster' },
    () => { snapshot.catalog.supports.find(s => s.name === 'Cold Attunement').compatible_groups = [] },
    () => { snapshot.resources.spirit.value = 1 },
    () => { snapshot.resources.spirit.value = 5; snapshot.resources.reservationModifiers[0].percent = 100 },
    () => { mage.inputs.baseSpirit.value = [1, 3] },
    () => { mage.inputs.effectiveLevel.value = 7; mage.inputs.quality.value = 20 },
    () => { mage.species = 'Hypothetical Spectre' },
    () => { mage.inputs.presence.value = { present: .5, acting: .25 } },
    () => { mage.skill.delivery.values.impact_radius_units.value = 16 },
    () => { mage.freeCount = 1; mage.skill.max_count = 3 },
    () => { mage.skill.profiles = ['arsonist'] },
    () => { snapshot.catalog.source.commit = 'changed source'; mage.inputs.quality.source = 'Changed provenance' },
    () => { mage.eligible = false; mage.missing = ['Unavailable fixture'] },
    () => { mage.eligible = true; policy.allowedTypes = ['warrior'] },
    () => { delete policy.allowedTypes; policy.requiredGroups = ['warrior'] },
    () => { policy.allowedGroups.push('warrior') },
    () => { policy.fixedSupports.warrior = ['Muster']; policy.damageMultipliers.warrior = 1.07 },
    () => { policy.damageMultipliers.warrior = 1.49 },
  ]) { change(); check() }
  policy.allowedSupports.push('unknown')
  assert.throws(() => visit(policy, () => {}), /Invalid allowed supports/, 'Cache hits retain public policy validation')
  assert.throws(() => visit.batch([[policy, () => {}]]), /Invalid allowed supports/)
})

test('prepared cache keys cannot hide invalid non-finite replacements for nullable inputs', () => {
  const { snapshot, r } = tiny()
  const mage = snapshot.groups.find(g => g.id === 'frost-mage')
  const visit = createMinionRankingSearch(snapshot, r.damage_assumptions)
  const policy = { allowedGroups: ['frost-mage'], allowedSupports: [] }
  mage.inputs.quality.value = null
  visit(policy, () => {})
  mage.inputs.quality.value = NaN
  assert.throws(() => visit(policy, () => {}), /quality|finite/i)
  mage.inputs.quality.value = 0
  snapshot.resources.reservationModifiers[0].percent = null
  assert.throws(() => visit(policy, () => {}), /efficiency/, 'A null modifier is rejected before it can seed the cache')
  snapshot.resources.reservationModifiers[0].percent = Infinity
  assert.throws(() => visit(policy, () => {}), /efficiency|finite/i)
})

test('prepared replays follow reservation scope, Companion legality, pack semantics and live metadata', () => {
  const { snapshot, r } = tiny()
  const warrior = snapshot.groups.find(g => g.id === 'warrior')
  snapshot.resources.reservationModifiers[0].percent = 100
  const policy = { allowedGroups: ['warrior'], allowedSupports: [] }
  const visit = createMinionRankingSearch(snapshot, r.damage_assumptions)
  const check = () => {
    const expectedProgress = []
    const expected = searchRegularMinions(snapshot, r.damage_assumptions, policy, undefined, p => expectedProgress.push(p))
    for (const batch of [false, true]) {
      const rows = [], progress = [], args = [policy, c => rows.push(c), p => progress.push(p)]
      const actual = batch ? visit.batch([args])[0] : visit(...args)
      assert.deepEqual(rows, expected.candidates)
      assert.deepEqual(progress, expectedProgress)
      for (const key of ['diagnostics', 'excludedGroups', 'completion']) assert.deepEqual(actual[key], expected[key])
      for (const key of ['loadouts', 'countVectors', 'prunedBranches']) assert.equal(actual.statistics[key], expected.statistics[key])
      for (const row of rows) assert.deepEqual(row, evaluateMinionCandidate(snapshot, r.damage_assumptions, row.allocations, policy).candidate)
    }
  }
  check()
  for (const change of [
    () => { warrior.skill.reservation.scope = 'none' },
    () => { warrior.skill.reservation.scope = 'undead' },
    () => { warrior.freeCount = 2 },
    () => { warrior.skill.tags.push('companion') }, // The free minimum now violates the root Companion limit.
    () => { warrior.skill.tags.pop(); warrior.freeCount = 1; warrior.actorsPerCount = 3 },
    () => { warrior.skill.pack = structuredClone(research.planning_catalog.skills.find(g => g.id === 'wolf-pack').pack) },
    () => { delete warrior.skill.pack },
    () => { warrior.skill.name = 'Renamed Warrior'; warrior.revivingType = 'Changed type' },
    () => { warrior.inputs.effectiveLevel.source = 'Changed level evidence'; warrior.inputs.effectiveLevel.kind = 'assumed'; snapshot.catalog.source.commit = 'Changed commit' },
  ]) { change(); check() }
})

test('four-slot validation, aliases and family exclusions are shared by proposals and search', () => {
  const snapshot = normalizeMinionPlanning(journal, research)
  const assumptions = journalDamageAssumptions(journal, research.damage_assumptions)
  const check = supports => evaluateMinionCandidate(snapshot, assumptions, [allocation('frost-mage', 1, supports)])
  assert.ok(check(['Cold Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Deep Freeze']).candidate)
  assert.ok(check(['Cold Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Deep Freeze', 'Meat Shield I']).reasons.some(r => /Support socket limit \(4\)/.test(r)))
  assert.ok(check([]).candidate, 'Observed supports do not lock proposed loadouts')
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('frost-mage', 1, ['Pierce I'])], { allowedSupports: ['Pierce'] }).candidate)
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('frost-mage', 1, ['Deep Freeze'])], { allowedSupports: [] }).reasons.some(r => /Excluded support/.test(r)))
  for (const allowedSupports of [null, 'Cold Attunement', ['unknown'], ['Pierce', 'Pierce']]) assert.throws(() => searchRegularMinions(snapshot, assumptions, { allowedSupports }), /Invalid allowed supports/)
  assert.ok(check(['Deep Freeze', 'Cold Attunement', 'Lightning Attunement']).reasons.some(r => /model exclusions/.test(r)))
  assert.ok(check(['Deep Freeze', 'Maim']).reasons.some(r => /Incompatible support/.test(r)))
  assert.ok(check(['Deep Freeze', 'Pierce', 'Pierce I']).reasons.some(r => /Invalid allocation/.test(r)))
  const partial = check(['Deep Freeze']).candidate
  assert.ok(partial && partial.allocations[0].supports.length === 1)
  const conditioned = { fixedSupports: { 'frost-mage': ['Muster'] }, damageMultipliers: { 'frost-mage': 1.07 } }
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('frost-mage')], conditioned).reasons.some(r => /Required supports/.test(r)))
  assert.throws(() => searchRegularMinions(snapshot, assumptions, { sockets: 5 }), /Unsupported search policy field/)
  assert.throws(() => searchRegularMinions(snapshot, assumptions, { fixedSupports: null }), /Invalid fixed supports/)
  assert.throws(() => searchRegularMinions(snapshot, { ...assumptions, shock_uptime: NaN }), /Uptime/)
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('warrior')]).reasons.some(r => /Count bounds/.test(r)))
  const warriorSupports = ['Meat Shield I', 'Elemental Army', 'Last Gasp', 'Maim']
  const warriors = searchRegularMinions(snapshot, assumptions, { allowedGroups: ['warrior'], fixedSupports: { warrior: warriorSupports } })
  assert.ok(warriors.candidates.length, 'Unknown Strength/Dexterity do not block four Warrior supports')
  assert.ok(warriors.candidates.every(c => c.allocations[0].supports.length === 4))
  assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('warrior', 2, [...warriorSupports, 'Cold Attunement'])]).reasons.includes('Support socket limit (4): warrior'))
})

test('proposal validation rejects unknown groups and unsupported allocation fields', () => {
  const snapshot = normalizeMinionPlanning(journal, research)
  assert.throws(() => evaluateMinionCandidate(snapshot, research.damage_assumptions, [allocation('a-missing'), allocation('arsonist')]), /Unknown candidate group: a-missing/)
  for (const field of ['support_sockets', 'effective_level']) {
    assert.throws(() => evaluateMinionCandidate(snapshot, research.damage_assumptions, [{ ...allocation('frost-mage', 1, ['Deep Freeze']), [field]: 5 }]), /Unsupported candidate allocation field/)
  }
})

test('zero Spirit, free minima, finite zero-cost bounds, intervals and unknown Spirit have explicit outcomes', () => {
  const { b, r, policy } = tiny()
  const s = normalizeMinionPlanning(b, r, { spirit: 0 })
  const free = searchRegularMinions(s, r.damage_assumptions, { allowedGroups: ['warrior'] })
  assert.ok(free.candidates.some(c => c.allocations[0]?.count === 1 && c.resources.spirit.max === 0))
  assert.ok(free.candidates.every(c => c.resources.spirit.max === 0))
  assert.equal(searchRegularMinions(s, r.damage_assumptions, { ...policy, requiredGroups: ['frost-mage'] }).candidates.length, 0)
  r.planning_catalog.skills.find(g => g.id === 'warrior').max_count = 255
  const zero = normalizeMinionPlanning(b, r, { spirit: 0, groups: { warrior: { base_spirit: [0, 0] } } })
  const bounded = searchRegularMinions(zero, r.damage_assumptions, { allowedGroups: ['warrior'] })
  assert.equal(bounded.candidates.length, 510, 'Each count 1–255 with or without the available Cold support (free Warrior forced)')
  const zeroNoFree = normalizeMinionPlanning(b, r, { spirit: 0, free_warriors_from_sceptre: 0, groups: { warrior: { base_spirit: [0, 0] } } })
  assert.equal(searchRegularMinions(zeroNoFree, r.damage_assumptions, { allowedGroups: ['warrior'] }).candidates.length, 511, 'Empty plus each count 1–255 when free Warriors are 0')
  const interval = normalizeMinionPlanning(b, r, { spirit: 4, groups: { 'frost-mage': { base_spirit: [2, 5] } } })
  assert.ok(evaluateMinionCandidate(interval, r.damage_assumptions, [allocation('frost-mage')]).reasons.includes('Spirit budget'))
  b.character.spirit = null
  const unknown = searchRegularMinions(normalizeMinionPlanning(b, r), r.damage_assumptions, policy)
  assert.equal(unknown.completion, 'unavailable')
  assert.equal(unknown.candidates.length, 0)
})

test('reservation uses scoped efficiency and per-minion rounding, without discounting observations twice', () => {
  const { b, r } = tiny()
  b.reservation.bones_of_ullr_efficiency_percent = 22
  const undead = normalizeMinionPlanning(b, r, { groups: { 'frost-mage': { base_spirit: [3, 3] } } })
  const proposal = evaluateMinionCandidate(undead, r.damage_assumptions, [allocation('frost-mage', 2)]).candidate
  assert.equal(proposal.resources.spirit.max, 4, 'round(3 / 1.22) × 2')
  for (const [efficiency, cost] of [[0, 6], [25, 4]]) {
    const snapshot = normalizeMinionPlanning(b, r, { spirit: 6, bones_of_ullr_efficiency_percent: efficiency, groups: { 'frost-mage': { base_spirit: [3, 3] } } })
    const changed = evaluateMinionCandidate(snapshot, r.damage_assumptions, [allocation('frost-mage', 2)]).candidate
    assert.equal(changed.resources.spirit.max, cost)
    assert.deepEqual(changed.metrics, proposal.metrics, 'Efficiency affects affordability, preserving output for the same army')
    assert.ok(changed.assumptions.some(a => a.scope.startsWith('Bones of Ullr ·') && a.value === efficiency && a.source === 'planning override: Bones of Ullr efficiency'))
    assert.notEqual(changed.id, proposal.id)
    assert.equal(b.reservation.bones_of_ullr_efficiency_percent, 22, 'Planning does not modify recorded equipment')
  }
  r.planning_catalog.skills.find(g => g.id === 'frost-mage').reservation.scope = 'none'
  const living = normalizeMinionPlanning(b, r, { spirit: 6, bones_of_ullr_efficiency_percent: 30, groups: { 'frost-mage': { base_spirit: [3, 3] } } })
  assert.equal(evaluateMinionCandidate(living, r.damage_assumptions, [allocation('frost-mage', 2)]).candidate.resources.spirit.max, 6)
  r.planning_catalog.skills.find(g => g.id === 'frost-mage').reservation.scope = 'undead'
  r.planning_catalog.skills.find(g => g.id === 'warrior').reservation.scope = 'none'
  const ranged = normalizeMinionPlanning(b, r, { spirit: 12, groups: { warrior: { base_spirit: [3, 6] }, 'frost-mage': { base_spirit: [3, 6] } } })
  const generated = searchRegularMinions(ranged, r.damage_assumptions, { allowedGroups: ['warrior', 'frost-mage'], requiredGroups: ['warrior', 'frost-mage'] }).candidates
  assert.ok(generated.some(c => c.allocations.find(a => a.group === 'warrior').count === 2))
  for (const candidate of generated) {
    const paidWarriors = candidate.allocations.find(a => a.group === 'warrior').count - 1
    const mages = candidate.allocations.find(a => a.group === 'frost-mage').count
    assert.deepEqual(candidate.resources.spirit, { min: 3 * paidWarriors + 2 * mages, max: 6 * paidWarriors + 5 * mages, remaining: 12 - 6 * paidWarriors - 5 * mages })
    assert.ok(candidate.resources.spirit.remaining >= 0)
  }
})

test('contextual placements consume slots before ordinary support search', () => {
  const s = normalizeMinionPlanning(journal, research)
  const assumptions = journalDamageAssumptions(journal, research.damage_assumptions)
  const rows = [allocation('frost-mage', 1, ['Deep Freeze', 'Muster'])]
  assert.ok(evaluateMinionCandidate(s, assumptions, rows).reasons.some(r => /Unresolved contextual/.test(r)))
  const policy = { allowedGroups: ['frost-mage'], fixedSupports: { 'frost-mage': ['Muster'] }, damageMultipliers: { 'frost-mage': 1.21 } }
  const conditioned = evaluateMinionCandidate(s, assumptions, rows, policy).candidate
  const ordinary = evaluateMinionCandidate(s, assumptions, [allocation('frost-mage', 1, ['Deep Freeze'])]).candidate
  near(conditioned.metrics.damage.singleTarget, ordinary.metrics.damage.singleTarget * 1.21)
  near(conditioned.metrics.freezePressure.singleTarget, ordinary.metrics.freezePressure.singleTarget * 1.21)
  near(conditioned.metrics.durability, ordinary.metrics.durability)
  const search = searchRegularMinions(s, assumptions, policy)
  assert.ok(search.candidates.length > 0)
  assert.ok(search.candidates.every(c => c.allocations.every(a => a.supports.includes('Muster') && a.supports.length <= 4)))
})

test('per-group levels and supports remain independent with common quality and shared Shock', () => {
  const [b, r] = fresh()
  const assumptions = journalDamageAssumptions(b, r.damage_assumptions)
  const two = normalizeMinionPlanning(b, r, { quality: 10, groups: { 'frost-wraith': { effective_level: 7 }, 'lightning-wraith': { effective_level: 9 } } })
  const rows = [allocation('frost-wraith', 1, ['Cold Attunement']), allocation('lightning-wraith', 1, ['Elemental Army', 'Controlled Destruction'])]
  const combined = evaluateMinionCandidate(two, assumptions, rows).candidate
  assert.ok(combined.units.every(u => u.quality === 10))
  numeric(combined.metrics, calculateArmyMetrics(combined.units, NaN, { ...assumptions, warrior_effective_level: NaN, arsonist_effective_level: NaN, spectre_effective_level: NaN }, {}))
  const noShock = evaluateMinionCandidate(two, { ...assumptions, shock_uptime: 0 }, rows).candidate
  near(combined.metrics.damage.averageDps, noShock.metrics.damage.averageDps * 1.1)
  near(combined.metrics.freezePressure.averageDps, noShock.metrics.freezePressure.averageDps * 1.1)
  assert.notEqual(combined.id, noShock.id)
  const reversed = evaluateMinionCandidate(two, Object.fromEntries(Object.entries(assumptions).reverse()), [...rows].reverse()).candidate
  assert.equal(reversed.id, combined.id)
  const incomplete = normalizeMinionPlanning(b, r, { groups: { hound: { summoned: true }, warrior: { effective_level: 41 } } })
  assert.ok(evaluateMinionCandidate(incomplete, assumptions, [allocation('hound')]).reasons.some(r => /Unavailable/.test(r)))
  assert.ok(evaluateMinionCandidate(incomplete, assumptions, [allocation('warrior', 2, ['Elemental Army', 'Last Gasp', 'Maim'])]).reasons.some(r => /Unavailable/.test(r)))
  assert.ok(evaluateMinionCandidate(incomplete, assumptions, [allocation('frost-mage', 1, ['Deep Freeze'])]).candidate)
})

test('native Reaver/Hound reservations, limits, four slots, Loyal Pack and non-Companion rules share proposal validation', () => {
  const overrides = { effective_level: 10, quality: 0, groups: { hound: { summoned: true } } }
  const s = normalizeMinionPlanning(journal, research, overrides)
  const assumptions = journalDamageAssumptions(journal, research.damage_assumptions)
  const rows = [allocation('reaver', 2, ['Cold Attunement']), allocation('hound', 1, ['Cold Attunement', 'Elemental Armament II', 'Heft', 'Meat Shield I'])]
  const actual = evaluateMinionCandidate(s, assumptions, rows).candidate
  assert.ok(actual)
  assert.equal(actual.resources.spirit.max, 54, 'Only Reaver gets the 22% undead efficiency: round(33 / 1.22) × 2')
  assert.deepEqual(actual.revivingTypes, ['hound', 'reaver'])
  numeric(actual.metrics, calculateArmyMetrics(actual.units, NaN, assumptions, {}))
  assert.ok(evaluateMinionCandidate(s, assumptions, [allocation('hound', 1, ['Loyalty'])]).reasons.includes('Incompatible support: hound'), '1.0.0 Hound rejects Loyalty')
  assert.ok(evaluateMinionCandidate(s, assumptions, [allocation('hound', 2)]).reasons.includes('Count bounds: hound'))
  assert.ok(evaluateMinionCandidate(s, assumptions, [...rows, allocation('hound')]).reasons.includes('Duplicate skill group'))
  assert.ok(evaluateMinionCandidate(s, assumptions, [{ ...rows[1], supports: [...rows[1].supports, 'Maim'] }]).reasons.includes('Support socket limit (4): hound'))
  for (const summoned of [false, undefined]) {
    const snapshot = normalizeMinionPlanning(journal, research, { ...overrides, groups: { hound: { summoned } } })
    assert.ok(evaluateMinionCandidate(snapshot, assumptions, [allocation('hound')]).reasons.includes('Unavailable group: hound'))
  }
  const differentQuality = normalizeMinionPlanning(journal, research, { ...overrides, quality: 20 })
  const changed = evaluateMinionCandidate(differentQuality, assumptions, rows).candidate
  assert.notEqual(changed.id, actual.id)
  assert.ok(changed.metrics.durability > actual.metrics.durability)
  const free = structuredClone(s)
  free.resources.spirit.value = 0
  const candidates = searchRegularMinions(free, assumptions, { allowedGroups: ['hound'], allowedSupports: ['Heft', 'Meat Shield I'] }).candidates
  assert.equal(candidates.length, 5, 'Absent Hound plus four support subsets, one zero-Spirit Hound allocation each')
  assert.ok(candidates.every(c => c.resources.spirit.max === 0 && c.units.reduce((n, u) => n + u.count, 0) <= 1))
  const loyalPackSnapshot = normalizeMinionPlanning(journal, research, { ...overrides, loyal_pack: true, spirit: 0 })
  const singleHound = evaluateMinionCandidate(free, assumptions, [allocation('hound', 1, ['Cold Attunement', 'Elemental Armament II', 'Heft', 'Meat Shield I'])]).candidate
  const threeHounds = evaluateMinionCandidate(loyalPackSnapshot, assumptions, [allocation('hound', 1, ['Cold Attunement', 'Elemental Armament II', 'Heft', 'Meat Shield I'])]).candidate
  assert.ok(threeHounds)
  assert.equal(threeHounds.units[0].count, 1)
  assert.equal(threeHounds.units[0].actors_per_count, 3)
  assert.equal(threeHounds.resources.spirit.max, 0)
  assert.notEqual(threeHounds.id, singleHound.id)
  assert.ok(Math.abs(threeHounds.metrics.damage.singleTarget - singleHound.metrics.damage.singleTarget * 3) < 1e-8)
  assert.ok(Math.abs(threeHounds.metrics.durability - singleHound.metrics.durability * 3) < 1e-8)
  assert.ok(threeHounds.assumptions.some(a => a.scope === 'Loyal Pack' && a.value === true))
})

test('Physical support proposals preserve four slots and actual melee compatibility', () => {
  const s = normalizeMinionPlanning(journal, research, { effective_level: 10, groups: { hound: { summoned: true } } })
  const assumptions = journalDamageAssumptions(journal, research.damage_assumptions)
  const supports = ['Heavy Swing', 'Heft', 'Brutality I', 'Meat Shield I']
  for (const group of ['warrior', 'reaver', 'hound']) {
    const count = group === 'warrior' ? 2 : 1
    assert.ok(evaluateMinionCandidate(s, assumptions, [allocation(group, count, supports)]).candidate)
    assert.ok(evaluateMinionCandidate(s, assumptions, [allocation(group, count, [...supports, 'Cold Attunement'])]).reasons.includes(`Support socket limit (4): ${group}`))
    assert.throws(() => evaluateMinionCandidate(s, assumptions, [allocation(group, count, ['Heft', 'Heft'])]), /Invalid candidate allocation/)
  }
  for (const group of ['arsonist', 'frost-mage', 'frost-wraith', 'lightning-wraith']) {
    assert.ok(evaluateMinionCandidate(s, assumptions, [allocation(group, 1, ['Heft', 'Brutality I'])]).candidate)
    assert.ok(evaluateMinionCandidate(s, assumptions, [allocation(group, 1, ['Heavy Swing'])]).reasons.some(r => /Incompatible support/.test(r)))
  }
})


test('scenario batches preserve standalone output, replay validation and owned candidates', () => {
  const { snapshot, r } = tiny()
  snapshot.catalog.supports.push(structuredClone(research.planning_catalog.supports.find(s => s.name === 'Muster')))
  const assumptions = { ...r.damage_assumptions }
  const visit = createMinionRankingSearch(snapshot, assumptions)
  const scalar = createMinionRankingSearch(snapshot, assumptions)
  const policies = [
    { allowedGroups: ['warrior'], allowedSupports: [] },
    { allowedGroups: ['frost-mage'], allowedSupports: [] },
    { allowedGroups: ['frost-mage'], allowedSupports: ['Muster'], fixedSupports: { 'frost-mage': ['Muster'] }, damageMultipliers: { 'frost-mage': 1.14 } },
    { allowedGroups: ['frost-mage'], allowedSupports: ['Muster'], fixedSupports: { 'frost-mage': ['Muster'] }, damageMultipliers: { 'frost-mage': 1.49 } },
  ]
  const stripElapsed = value => JSON.parse(JSON.stringify(value, (key, field) => key === 'elapsedMs' ? undefined : field))
  const collect = batch => {
    const rows = [], progress = []
    const calls = policies.map((policy, i) => [policy, c => rows.push({ i, c }), p => progress.push([i, p])])
    const reports = batch ? visit.batch(calls) : calls.map(args => scalar(...args))
    return stripElapsed({ rows, progress, reports })
  }
  for (const change of [
    () => {},
    () => { assumptions.enemy_armour = 2000 },
    () => { snapshot.resources.spirit.value = 3 },
    () => { snapshot.catalog.supports.find(s => s.name === 'Muster').compatible_groups = [] },
  ]) {
    change()
    const expected = collect(false)
    const actual = collect(true)
    assert.deepEqual(actual, expected)
    for (const { c } of actual.rows) {
      c.allocations[0]?.supports.push('consumer mutation')
      c.units[0]?.base_spirit.fill(999)
      c.metrics.durability = -1
    }
    assert.deepEqual(collect(true), collect(false))
  }
  snapshot.resources.reservationModifiers[0].percent = null
  assert.throws(() => collect(true), /efficiency/)
  snapshot.resources.reservationModifiers[0].percent = Infinity
  assert.throws(() => collect(true), /efficiency|finite/i)
  snapshot.resources.reservationModifiers[0].percent = 0
  const mage = snapshot.groups.find(g => g.id === 'frost-mage')
  mage.inputs.quality.value = null
  collect(true)
  mage.inputs.quality.value = NaN
  assert.throws(() => collect(true), /quality|finite/i)
  assert.throws(() => visit.batch(null), /batch/i)
  assert.throws(() => visit.musterContexts([[{ fixedSupports: { warrior: [] } }, () => {}]]), /context policy/)
  assert.throws(() => visit.musterContexts([[{ allowedGroups: ['frost-mage'], requiredTypes: ['warrior'] }, () => {}]]), /Unresolved configured-type context/)
})

test('Rage I search counts and best lineup, melee compatibility, alias normalization and exclusions', () => {
  const [b, r] = fresh()
  delete r.planning_catalog.skills.find(skill => skill.id === 'powered-zealot').disabled_reason
  delete r.planning_catalog.skills.find(skill => skill.id === 'forgotten-stag').disabled_reason
  const snapshot = normalizeMinionPlanning(b, r, {
    spirit: 60, effective_level: 14, quality: 0, support_sockets: 2,
    groups: { 'wolf-pack': { summoned: true }, 'rhoa-companion': { summoned: true }, 'vaal-guard': { summoned: true }, 'gargantuan-wasp': { summoned: true }, 'plague-harvester': { summoned: true }, 'powered-zealot': { summoned: true }, 'unearthed-runecaster': { summoned: true }, 'faridun-impaler': { summoned: true }, 'forgotten-stag': { summoned: true }, hound: { summoned: true } },
  })
  const assumptions = journalDamageAssumptions(b, r.damage_assumptions)
  const meleeGroups = ['warrior', 'reaver', 'brute', 'hound', 'wolf-pack', 'rhoa-companion', 'ravenous-swarm', 'gargantuan-wasp', 'plague-harvester', 'faridun-impaler', 'forgotten-stag']
  const nonMeleeGroups = ['sniper', 'arsonist', 'frost-mage', 'storm-mage', 'cleric', 'frost-wraith', 'lightning-wraith', 'vaal-guard', 'powered-zealot', 'unearthed-runecaster']
  const rageMeta = snapshot.catalog.supports.find(s => s.name === 'Rage I')
  assert.equal(rageMeta.tier, 1)
  assert.deepEqual(rageMeta.compatible_groups, meleeGroups)

  // Every melee group accepts Rage I and alias Rage; every non-melee group rejects it.
  const wide = normalizeMinionPlanning(b, r, {
    spirit: 400, effective_level: 14, quality: 0, support_sockets: 4,
    groups: { 'wolf-pack': { summoned: true }, 'rhoa-companion': { summoned: true }, 'ravenous-swarm': { summoned: true }, 'vaal-guard': { summoned: true }, 'gargantuan-wasp': { summoned: true }, 'plague-harvester': { summoned: true }, 'powered-zealot': { summoned: true }, 'unearthed-runecaster': { summoned: true }, 'faridun-impaler': { summoned: true }, 'forgotten-stag': { summoned: true }, hound: { summoned: true } },
  })
  for (const id of meleeGroups) {
    const count = Math.max(1, wide.groups.find(g => g.id === id).freeCount)
    const canon = evaluateMinionCandidate(wide, assumptions, [allocation(id, count, ['Rage I'])])
    const alias = evaluateMinionCandidate(wide, assumptions, [allocation(id, count, ['Rage'])])
    assert.ok(canon.candidate, `${id} accepts Rage I: ${canon.reasons}`)
    assert.deepEqual(alias.candidate.allocations[0].supports, ['Rage I'])
    numeric(alias.candidate.metrics, canon.candidate.metrics)
  }
  for (const id of nonMeleeGroups) {
    const rejected = evaluateMinionCandidate(wide, assumptions, [allocation(id, 1, ['Rage I'])])
    assert.equal(rejected.candidate, null, `${id} rejects Rage I`)
    assert.ok(rejected.reasons.some(msg => msg.includes(`Incompatible support: ${id}`)))
  }

  // Exact exhaustive parity on a 2-socket level-3 Warrior pool with Brutality I, Cold Attunement, Heft and Rage I.
  const wSnap = normalizeMinionPlanning(b, r, { spirit: 0, effective_level: 3, quality: 0, support_sockets: 2, free_warriors_from_sceptre: 2 })
  const level3 = { ...assumptions, enemy_armour: 13, enemy_cold_resistance: 30, enemy_fire_resistance: 30, enemy_lightning_resistance: 30 }
  const pool = ['Brutality I', 'Cold Attunement', 'Heft', 'Rage I']
  const found = []
  searchRegularMinions(wSnap, level3, { allowedGroups: ['warrior'], requiredGroups: ['warrior'], allowedSupports: pool }, c => found.push(c))
  // Exhaustive subset count for 0..2 supports from 4 compatible distinct-family supports: 1 + 4 + 6 = 11.
  assert.equal(found.length, 11)
  const bestRamped = found.reduce((top, c) => c.metrics.damage.singleTarget > top.metrics.damage.singleTarget ? c : top)
  assert.deepEqual(bestRamped.allocations[0].supports, ['Brutality I', 'Heft'], 'Over default 15 s horizon, ramped Rage I on slow Warriors trails Heft')
  const foundSteady = []
  searchRegularMinions(wSnap, { ...level3, rage_mode: 'steady' }, { allowedGroups: ['warrior'], requiredGroups: ['warrior'], allowedSupports: pool }, c => foundSteady.push(c))
  assert.equal(foundSteady.length, 11)
  const bestSteady = foundSteady.reduce((top, c) => c.metrics.damage.singleTarget > top.metrics.damage.singleTarget ? c : top)
  assert.deepEqual(bestSteady.allocations[0].supports, ['Brutality I', 'Rage I'], 'In steady-state 30-Rage mode, Brutality I + Rage I wins')
  const withBrutalitySteady = s => foundSteady.find(c => JSON.stringify(c.allocations[0].supports) === JSON.stringify(['Brutality I', s]))
  assert.ok(withBrutalitySteady('Rage I').metrics.damage.singleTarget > withBrutalitySteady('Cold Attunement').metrics.damage.singleTarget)
  // Excluding Rage I drops it cleanly from search (0..2 from 3 supports: 1 + 3 + 3 = 7).
  const withoutRage = []
  searchRegularMinions(wSnap, level3, { allowedGroups: ['warrior'], requiredGroups: ['warrior'], allowedSupports: pool.filter(s => s !== 'Rage I') }, c => withoutRage.push(c))
  assert.equal(withoutRage.length, 7)
  assert.ok(withoutRage.every(c => !c.allocations[0].supports.includes('Rage I')))
})

test('Rapid Attacks I compatibility, alias normalization, exclusions, and Lucca stream Str-limited Warrior exact parity', () => {
  const [b, r] = fresh()
  delete r.planning_catalog.skills.find(skill => skill.id === 'powered-zealot').disabled_reason
  delete r.planning_catalog.skills.find(skill => skill.id === 'forgotten-stag').disabled_reason
  const attackGroups = ['warrior', 'sniper', 'arsonist', 'reaver', 'brute', 'hound', 'wolf-pack', 'rhoa-companion', 'ravenous-swarm', 'vaal-guard', 'gargantuan-wasp', 'plague-harvester', 'faridun-impaler', 'forgotten-stag']
  const nonAttackGroups = ['frost-mage', 'storm-mage', 'cleric', 'frost-wraith', 'lightning-wraith', 'powered-zealot', 'unearthed-runecaster']
  const wide = normalizeMinionPlanning(b, r, {
    spirit: 400, effective_level: 14, quality: 0, support_sockets: 4,
    groups: { 'wolf-pack': { summoned: true }, 'rhoa-companion': { summoned: true }, 'ravenous-swarm': { summoned: true }, 'vaal-guard': { summoned: true }, 'gargantuan-wasp': { summoned: true }, 'plague-harvester': { summoned: true }, 'powered-zealot': { summoned: true }, 'unearthed-runecaster': { summoned: true }, 'faridun-impaler': { summoned: true }, 'forgotten-stag': { summoned: true }, hound: { summoned: true } },
  })
  const assumptions = journalDamageAssumptions(b, r.damage_assumptions)
  const meta = wide.catalog.supports.find(s => s.name === 'Rapid Attacks I')
  assert.deepEqual([meta.tier, meta.attribute, meta.attribute_cost, meta.family], [1, 'dexterity', 5, 'Rapid Attacks'])
  assert.deepEqual(meta.compatible_groups, attackGroups)

  // Every attack group accepts Rapid Attacks I and alias Rapid Attacks; every non-attack group rejects it.
  for (const id of attackGroups) {
    const count = Math.max(1, wide.groups.find(g => g.id === id).freeCount)
    const canon = evaluateMinionCandidate(wide, assumptions, [allocation(id, count, ['Rapid Attacks I'])])
    const alias = evaluateMinionCandidate(wide, assumptions, [allocation(id, count, ['Rapid Attacks'])])
    assert.ok(canon.candidate, `${id} accepts Rapid Attacks I: ${canon.reasons}`)
    assert.deepEqual(alias.candidate.allocations[0].supports, ['Rapid Attacks I'])
    numeric(alias.candidate.metrics, canon.candidate.metrics)
  }
  for (const id of nonAttackGroups) {
    const rejected = evaluateMinionCandidate(wide, assumptions, [allocation(id, 1, ['Rapid Attacks I'])])
    assert.equal(rejected.candidate, null, `${id} rejects Rapid Attacks I`)
    assert.ok(rejected.reasons.some(msg => msg.includes(`Incompatible support: ${id}`)))
  }

  // Lucca stream case: level-3 Skeletal Warriors with Str limited to 5 (only one Str support fits, so Brutality I + Rage I is illegal).
  const wSnap = normalizeMinionPlanning(b, r, {
    spirit: 0, effective_level: 3, quality: 0, support_sockets: 2, free_warriors_from_sceptre: 2,
    attributes: { strength: 5, dexterity: 5 },
  })
  const level3 = { ...assumptions, enemy_armour: 13, enemy_cold_resistance: 30, enemy_fire_resistance: 30, enemy_lightning_resistance: 30 }
  const pool = ['Brutality I', 'Rage I', 'Rapid Attacks I', 'Cold Attunement']

  // Brute-force every subset of size 0..2 from pool that fits Str <= 5, Dex <= 5.
  const attrCost = name => {
    const s = wSnap.catalog.supports.find(x => x.name === name)
    return [s.attribute === 'strength' ? s.attribute_cost : 0, s.attribute === 'dexterity' ? s.attribute_cost : 0]
  }
  const brute = []
  for (let mask = 0; mask < (1 << pool.length); mask++) {
    const subset = pool.filter((_, i) => (mask >> i) & 1)
    if (subset.length > 2) continue
    const [str, dex] = subset.reduce(([s, d], n) => { const [cs, cd] = attrCost(n); return [s + cs, d + cd] }, [0, 0])
    if (str > 5 || dex > 5) continue
    const evaluated = evaluateMinionCandidate(wSnap, level3, [allocation('warrior', 2, subset)])
    assert.ok(evaluated.candidate)
    brute.push(evaluated.candidate)
  }
  const found = []
  searchRegularMinions(wSnap, level3, { allowedGroups: ['warrior'], requiredGroups: ['warrior'], allowedSupports: pool }, c => found.push(c))
  // 1 + 4 + 6 = 11 total subsets minus ['Brutality I', 'Rage I'] (10 Str > 5) = 10 legal subsets.
  assert.equal(found.length, 10)
  assert.equal(found.length, brute.length)
  assert.deepEqual(found.map(c => c.id).sort(), brute.map(c => c.id).sort(), 'Exact search matches brute force under Str 5 / Dex 5 limits')

  // When Brutality I is run and Rage I doesn't fit alongside it under Str 5, Rapid Attacks I is selected with Brutality I and beats Cold Attunement.
  const withBrutality = []
  searchRegularMinions(wSnap, level3, { allowedGroups: ['warrior'], requiredGroups: ['warrior'], allowedSupports: pool.filter(s => s !== 'Rage I') }, c => withBrutality.push(c))
  // 0..2 from 3 distinct-attribute/compatible supports: 1 + 3 + 3 = 7.
  assert.equal(withBrutality.length, 7)
  const bestWithBrutality = withBrutality.reduce((top, c) => c.metrics.damage.singleTarget > top.metrics.damage.singleTarget ? c : top)
  assert.deepEqual([...bestWithBrutality.allocations[0].supports].sort(), ['Brutality I', 'Rapid Attacks I'])
  const coldPair = withBrutality.find(c => JSON.stringify([...c.allocations[0].supports].sort()) === JSON.stringify(['Brutality I', 'Cold Attunement']))
  assert.ok(bestWithBrutality.metrics.damage.singleTarget > coldPair.metrics.damage.singleTarget)
})
