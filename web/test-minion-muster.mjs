import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyCapacity, calculateArmyMetrics } from './src/minion-budget.ts'
import { normalizeMinionPlanning } from './src/minion-planning.ts'
import { evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, musterDamageMultiplier, prepareMusterScenarios, searchMusterMinions } from './src/minion-muster.ts'
import { rankMinionCandidates } from './src/minion-comparison.ts'
import { createTestJournal } from './test-fixtures.mjs'
import { assumptionPool, exhaustiveMuster } from './oracle-pool.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const row = (group, count = 1, supports = []) => ({ group, count, supports })
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`)
const key = rows => JSON.stringify(rows.filter(a => a.count).map(a => [a.group, a.count, [...a.supports].sort()]).sort())
const subsets = values => values.reduce((rows, value) => [...rows, ...rows.map(r => [...r, value])], [[]])

function fixture(names = ['warrior', 'frost-mage', 'frost-wraith', 'lightning-wraith'], supports = ['Cold Attunement', 'Rapid Casting I', 'Muster']) {
  const b = structuredClone(journal), r = structuredClone(research)
  b.selected_minion_setup.full_supports_assumed = false
  b.character = { ...b.character, spirit: 5, strength: 100, dexterity: 100, intelligence: 100 }
  b.reservation.bones_of_ullr_efficiency_percent = 0
  b.equipment.sceptre.granted_skill = 'Level 1 Skeletal Warrior Minion'
  b.current_minions = { ...b.current_minions, skeletal_warriors: 1, free_warriors_from_sceptre: 1, warrior_effective_level: 1, warrior_supports: [], skeletal_frost_mages: { count: 1, effective_level: 1, quality: 0, supports: supports.includes('Cold Attunement') ? ['Cold Attunement', 'Rapid Casting I'] : [] } }
  b.skills.bind_spectre.supports = []
  b.skills.skeletal_reaver.supports = []
  b.skills.infernal_hound.supports = []
  b.skills.uncut_skill_gems = []
  b.skills.uncut_support_gems = [{ tier: 1, count: 1, use_confirmed: false }, { tier: 3, count: 1, use_confirmed: false }]
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => supports.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = Math.min(2, skill.max_count)
  const overrides = { quality: 0, purchases: { 'Bind Spectre': 1, 'Skeletal Arsonist': 1 }, groups: Object.fromEntries(names.map(id => [id, { effective_level: 1, base_spirit: [2, 2] }])) }
  const normalize = () => {
    const s = normalizeMinionPlanning(b, r, overrides)
    s.groups = s.groups.filter(g => names.includes(g.id))
    return s
  }
  return { b, r, overrides, normalize, snapshot: normalize() }
}

test('configured-type contexts partition exhaustive allocations and preserve full ranks on mutable replay', () => {
  for (const names of [['warrior', 'frost-wraith', 'lightning-wraith'], ['warrior', 'hound', 'wolf-pack']]) {
    const f = fixture(names, ['Cold Attunement', 'Muster', 'Brutality I', 'Meat Shield I'])
    f.overrides.effective_level = 20
    f.overrides.groups.warrior.presence = { present: 0 }
    for (const id of ['hound', 'wolf-pack']) if (names.includes(id)) f.overrides.groups[id].summoned = true
    const snapshot = f.normalize(), assumptions = { ...f.r.damage_assumptions, enemy_armour: 500, freeze_threshold: 15, enemy_life: 100, freeze_window: 5 }
    const visit = createMusterRankingSearch(snapshot, assumptions, undefined, 'averageDps'), visits = new Map()
    for (const change of [
      () => {},
      () => { snapshot.resources.reservationModifiers[0].percent = 100; snapshot.resources.spirit.value = 0 },
      () => { snapshot.resources.spirit.value = 4; snapshot.groups.find(g => g.id === names[1]).revivingType = 'warrior' },
      () => { snapshot.catalog.supports.find(s => s.name === 'Muster').compatible_groups = [] },
    ]) {
      change()
      const share = assumptionPool(), exhaustive = exhaustiveMuster(snapshot, assumptions, share), expected = exhaustive.candidates
      const rows = [], progress = []
      const report = visit.batch(c => rows.push(share(c)), p => progress.push(p), () => true)
      const ordered = rows => [...rows].sort((a, b) => a.id.localeCompare(b.id))
      assert.deepEqual(ordered(rows), ordered(expected))
      assert.deepEqual(report.diagnostics, exhaustive.diagnostics)
      assert.deepEqual(report.scenarios[0].diagnostics, exhaustive.scenarios[0].diagnostics)
      assert.equal(new Set(rows.map(c => c.id)).size, expected.length, 'Every legal allocation appears in exactly one type context')
      assert.ok(report.statistics.scenarios <= 2 ** new Set(snapshot.groups.map(g => g.revivingType)).size)
      assert.equal(progress[0], 0)
      assert.equal(progress.at(-1), 1)
      assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1]))
      const rejected = visit.batch(() => assert.fail('Rejected contexts cannot emit candidates'), undefined, () => false, undefined, { damage: 1, durability: 1, freezePressure: 1 })
      assert.equal(rejected.statistics.feasibleScenarios, report.statistics.feasibleScenarios)
      for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const variants of [false, true]) {
        const key = `${metric}/${variants}`
        if (!visits.has(key)) visits.set(key, createMusterRankingSearch(snapshot, assumptions, undefined, metric, !variants))
        const actual = rankMinionCandidates((consume, bound, reference) => visits.get(key).batch(consume, undefined, bound, reference ? undefined : metric, reference), metric, variants, assumptions)
        const oracle = rankMinionCandidates(consume => expected.forEach(consume), metric, variants, assumptions)
        assert.deepEqual(actual.reference, oracle.reference)
        assert.deepEqual(actual.rows, oracle.rows)
      }
    }
  }
})

test('Muster uses distinct identities, with 2/4/5 types and the relative fifth-type gain', () => {
  near(musterDamageMultiplier(['warrior', 'spectre']), 1.14)
  near(musterDamageMultiplier(['warrior', 'spectre', 'frost-mage', 'hound']), 1.28)
  near(musterDamageMultiplier(['warrior', 'spectre', 'frost-mage', 'hound', 'reaver']), 1.35)
  near(musterDamageMultiplier(['warrior', 'spectre', 'frost-mage', 'hound', 'reaver', 'arsonist']), 1.42)
  near(musterDamageMultiplier(['spectre', 'spectre', 'warrior']), 1.14)
  near(1.35 / 1.28 - 1, 0.0546875)
  assert.equal(musterDamageMultiplier([]), 1)
  for (const bad of [null, 4, [''], ['  '], [1], new Array(2), [, 'warrior']]) assert.throws(() => musterDamageMultiplier(bad), /Muster types/)
})

test('configured Snipers supply a distinct Muster type even while dead and still reserve Spirit', () => {
  const f = fixture(['warrior', 'sniper'], ['Muster'])
  f.overrides.groups.sniper.presence = { present: 0 }
  const snapshot = f.normalize()
  const allocations = [row('warrior', 1, ['Muster']), row('sniper', 1)]
  const dead = evaluateMusterCandidate(snapshot, f.r.damage_assumptions, allocations).candidate
  assert.ok(dead)
  assert.deepEqual(dead.revivingTypes, ['sniper', 'warrior'])
  near(dead.scenario.multiplier, 1.14)
  assert.equal(dead.resources.spirit.max, 2)
  const onlyWarrior = evaluateMusterCandidate(snapshot, f.r.damage_assumptions, allocations.slice(0, 1)).candidate
  near(dead.metrics.damage.averageDps / onlyWarrior.metrics.damage.averageDps, 1.14 / 1.07)
  assert.equal(dead.metrics.durability, onlyWarrior.metrics.durability)
  snapshot.groups.find(g => g.id === 'sniper').inputs.summoned.value = false
  assert.ok(evaluateMusterCandidate(snapshot, f.r.damage_assumptions, allocations).reasons.includes('Unavailable group: sniper'))
})

test('dead configured types retain Muster credit without output, available capacity or free reservation', () => {
  const f = fixture(undefined, ['Muster'])
  f.b.character.spirit = 8
  for (const id of ['warrior', 'frost-wraith', 'lightning-wraith']) f.overrides.groups[id].presence = { present: 0 }
  const snapshot = f.normalize(), assumptions = f.r.damage_assumptions
  const allocations = [row('warrior', 2), row('frost-mage', 1, ['Muster']), row('frost-wraith'), row('lightning-wraith')]
  const { candidate } = evaluateMusterCandidate(snapshot, assumptions, allocations)
  assert.ok(candidate)
  assert.deepEqual(candidate.scenario.revivingTypes, ['frost-mage', 'spectre', 'warrior'])
  near(candidate.scenario.multiplier, 1.21)
  const evidence = candidate.assumptions.find(a => a.scope === 'frost-mage.damageMultiplier')
  assert.equal(evidence.confidence, 'medium')
  assert.match(evidence.note, /without a controlled 0\.5\.5 or 1\.0\.0 trace/)
  assert.equal(candidate.resources.spirit.max, 8, 'All selected units reserve Spirit, with one free Warrior')
  const mage = candidate.units.find(u => u.damage_profile === 'mage_current')
  const ordinary = calculateArmyMetrics([{ ...mage, supports: [], damage_multiplier: 1 }], 1, assumptions, {})
  for (const field of ['damage', 'freezePressure']) for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) near(candidate.metrics[field][metric], ordinary[field][metric] * 1.21)
  const dead = calculateArmyMetrics(candidate.units.filter(u => u !== mage), 1, assumptions, {})
  assert.deepEqual(dead, { damage: { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, freezePressure: { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, durability: 0 })
  const capacity = calculateArmyCapacity(candidate.units, 1, assumptions, {})
  near(capacity.available, ordinary.durability)
  assert.ok(capacity.raw > capacity.available)
  const alive = structuredClone(snapshot)
  for (const group of alive.groups) group.inputs.presence.value = { present: 1, acting: 1 }
  const living = evaluateMusterCandidate(alive, assumptions, allocations).candidate
  near(living.scenario.multiplier, 1.21)
  assert.deepEqual(living.resources, candidate.resources)
  near(calculateArmyCapacity(living.units, 1, assumptions, {}).raw, capacity.raw)
  const onlyMage = evaluateMusterCandidate(snapshot, assumptions, [row('frost-mage', 1, ['Muster']), row('warrior', 0), row('frost-wraith', 0), row('lightning-wraith', 0)]).candidate
  assert.deepEqual(onlyMage.scenario.revivingTypes, ['frost-mage'])
  near(onlyMage.scenario.multiplier, 1.07)
  const scenarios = prepareMusterScenarios(snapshot, assumptions)
  assert.ok(scenarios.every(s => s.id === 'regular' || s.revivingTypes.length > 0), 'No zero-type Muster placements')
  const searched = searchMusterMinions(snapshot, assumptions).candidates.find(c => key(c.allocations) === key(allocations))
  assert.deepEqual(searched, candidate, 'Required-type checks and fixed evaluation agree')
  snapshot.groups.find(g => g.id === 'warrior').inputs.summoned.value = false
  assert.ok(evaluateMusterCandidate(snapshot, assumptions, allocations).reasons.includes('Unavailable group: warrior'))
  assert.ok(searchMusterMinions(snapshot, assumptions).candidates.every(c => !c.scenario.revivingTypes.includes('warrior')))
})

test('conditioned search matches direct exhaustive counts, supports, scarcity and metrics', () => {
  const { snapshot: s, r } = fixture(), before = structuredClone(s)
  const result = searchMusterMinions(s, r.damage_assumptions)
  const expected = new Map()
  const groups = s.groups
  const visit = (index, rows) => {
    if (index < groups.length) {
      const g = groups[index]
      // Free sceptre Warrior is always included in partial-support mode (pos-p4iu).
      if (g.id !== 'warrior') visit(index + 1, [...rows, row(g.id, 0)])
      const names = g.id === 'warrior' ? ['Cold Attunement', 'Muster'] : ['Cold Attunement', 'Rapid Casting I', 'Muster']
      for (let count = 1; count <= 2; count++) for (const supports of subsets(names)) visit(index + 1, [...rows, row(g.id, count, supports)])
      return
    }
    const active = rows.filter(a => a.count)
    const spirit = active.reduce((n, a) => n + 2 * (a.count - (a.group === 'warrior' ? 1 : 0)), 0)
    if (spirit > 5) return
    const muster = active.filter(a => a.supports.includes('Muster')).length
    const types = new Set(active.map(a => groups.find(g => g.id === a.group).revivingType))
    const metrics = { damage: { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, freezePressure: { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, durability: 0 }
    for (const a of active) {
      const g = groups.find(g => g.id === a.group)
      const unit = { name: g.skill.name, count: a.count, base_spirit: [2, 2], role: 'Independent ordinary fixture', spectre: g.species !== null, damage_profile: g.skill.profiles[0], effective_level: 1, quality: 0, supports: a.supports.filter(n => n !== 'Muster') }
      const ordinary = calculateArmyMetrics([unit], 1, { ...r.damage_assumptions, shock_uptime: 0 }, {})
      const factor = a.supports.includes('Muster') ? 1 + 0.07 * types.size : 1
      for (const field of ['damage', 'freezePressure']) for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) metrics[field][metric] += ordinary[field][metric] * factor
      metrics.durability += ordinary.durability
    }
    if (active.some(a => a.group === 'lightning-wraith')) for (const field of ['damage', 'freezePressure']) for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) metrics[field][metric] *= 1.1
    expected.set(key(active), { metrics, spirit, types: [...types].sort(), muster })
  }
  visit(0, [])
  assert.equal(result.completion, 'complete')
  assert.equal(result.candidates.length, expected.size)
  assert.ok(result.statistics.prunedBranches > 0, 'Missing required types prune prefixes even in the unbounded exhaustive enumerator')
  assert.equal(new Set(result.candidates.map(c => c.id)).size, expected.size)
  for (const c of result.candidates) {
    const e = expected.get(key(c.allocations))
    assert.ok(e, `Unexpected candidate: ${key(c.allocations)}`)
    for (const field of ['damage', 'freezePressure']) for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) near(c.metrics[field][metric], e.metrics[field][metric])
    near(c.metrics.durability, e.metrics.durability)
    assert.equal(c.resources.spirit.max, e.spirit)
    assert.deepEqual(c.scenario.revivingTypes, e.types)
    assert.deepEqual(c.scenario.revivingTypes, c.revivingTypes)
    assert.notStrictEqual(c.scenario.revivingTypes, c.revivingTypes, 'Scenario types are an owned copy')
    assert.deepEqual(c.scenario.supportedGroups, c.allocations.filter(a => a.supports.includes('Muster')).map(a => a.group))
    near(c.scenario.multiplier, e.muster ? 1 + .07 * e.types.length : 1)
    assert.ok(c.allocations.every(a => a.supports.length <= 4))
  }
  assert.deepEqual(s, before)
  const expectedIds = result.candidates.map(c => c.id), seen = []
  const streamed = searchMusterMinions(s, r.damage_assumptions, c => {
    seen.push(c.id)
    c.scenario.supportedGroups.push('consumer marker')
    c.scenario.revivingTypes.push('consumer marker')
    c.allocations.forEach(a => a.supports.push('consumer marker'))
  })
  assert.deepEqual(seen, expectedIds)
  assert.deepEqual(streamed.candidates, [])
  assert.equal(streamed.statistics.countVectors, expected.size)
  assert.deepEqual(s, before)
  assert.ok(!streamed.scenarios.some(s => s.supportedGroups.includes('consumer marker')))
  const reordered = structuredClone(s)
  reordered.groups.reverse()
  assert.deepEqual(searchMusterMinions(reordered, r.damage_assumptions).candidates.map(c => c.id), expectedIds)
})

test('Spectre type branches allow either species or both; only supported groups gain damage and Freeze', () => {
  const { snapshot: s, r } = fixture()
  s.resources.spirit.value = 20
  const branch = prepareMusterScenarios(s, r.damage_assumptions).find(s => key(s.supportedGroups.map(id => row(id))) === key([row('frost-mage')]) && s.revivingTypes?.length === 3)
  assert.deepEqual(branch.revivingTypes, ['frost-mage', 'spectre', 'warrior'])
  const rows = [row('warrior'), row('frost-mage', 2), row('frost-wraith'), row('lightning-wraith')]
  const base = evaluateMinionCandidate(s, r.damage_assumptions, rows).candidate
  const supported = evaluateMinionCandidate(s, r.damage_assumptions, rows.map(a => a.group === 'frost-mage' ? { ...a, supports: ['Muster'] } : a), branch.policy).candidate
  const mage = calculateArmyMetrics([base.units.find(u => u.damage_profile === 'mage_current')], 1, { ...r.damage_assumptions, shock_uptime: 0 }, {})
  near(supported.metrics.damage.singleTarget, base.metrics.damage.singleTarget + mage.damage.singleTarget * .21 * 1.1)
  near(supported.metrics.freezePressure.singleTarget, base.metrics.freezePressure.singleTarget + mage.freezePressure.singleTarget * .21 * 1.1)
  near(supported.metrics.durability, base.metrics.durability)
  for (const species of ['frost-wraith', 'lightning-wraith']) {
    const optional = rows.filter(a => a.group !== species).map(a => a.group === 'frost-mage' ? { ...a, supports: ['Muster'] } : a)
    assert.ok(evaluateMinionCandidate(s, r.damage_assumptions, optional, branch.policy).candidate)
  }
  assert.ok(evaluateMinionCandidate(s, r.damage_assumptions, [row('frost-mage', 1, ['Muster'])], branch.policy).reasons.includes('Required reviving types'))
})

test('Muster can replace equipped supports within the same four slots automatically', () => {
  const previous = ['Deep Freeze', 'Elemental Army', 'Last Gasp', 'Magnified Area I']
  const f = fixture(['frost-mage'], [...previous, 'Muster'])
  f.b.current_minions.skeletal_frost_mages.supports = previous
  const snapshot = f.normalize()
  assert.ok(prepareMusterScenarios(snapshot, f.r.damage_assumptions).length > 1)
  const result = searchMusterMinions(snapshot, f.r.damage_assumptions)
  const swaps = result.candidates.filter(c => c.scenario.supportedGroups.length)
  assert.ok(swaps.length)
  assert.ok(swaps.every(c => c.allocations[0].supports.length <= 4 && previous.some(name => !c.allocations[0].supports.includes(name))))
  assert.ok(result.candidates.some(c => c.allocations.some(a => a.supports.length === 4 && !a.supports.includes('Muster'))))
})

test('free Undead types count while non-Undead companions neither socket Muster nor add Muster credit; missing inputs stay excluded', () => {
  const f = fixture(['warrior', 'frost-mage', 'frost-wraith', 'arsonist', 'hound'], ['Muster'])
  f.overrides.groups.hound = { summoned: true, effective_level: 1, quality: 0, base_spirit: [0, 0] }
  const s = f.normalize()
  const hound = s.groups.find(g => g.id === 'hound')
  assert.equal(hound.eligible, true)
  assert.deepEqual(hound.skill.profiles, ['hound'])
  s.resources.spirit.value = 6
  const result = searchMusterMinions(s, f.r.damage_assumptions)
  assert.ok(result.candidates.every(c => !c.scenario.supportedGroups.includes('hound')), 'Non-Undead Hound cannot socket Muster in 1.0.0')
  const withHound = result.candidates.find(c => c.revivingTypes.length === 5 && c.scenario.supportedGroups.length)
  assert.ok(withHound, 'Hound remains selectable alongside Muster-supported Undead minions')
  assert.deepEqual(withHound.scenario.revivingTypes, ['arsonist', 'frost-mage', 'spectre', 'warrior'])
  near(withHound.scenario.multiplier, 1.28)
  const withoutHound = result.candidates.find(c => key(c.allocations) === key(withHound.allocations.filter(a => a.group !== 'hound')))
  near(withoutHound.scenario.multiplier, 1.28)
  assert.equal(withHound.resources.spirit.max, 6, 'Mage + Spectre + Arsonist, with free Warrior and zero-cost Hound')
  const free = result.candidates.find(c => c.revivingTypes.length === 2 && c.revivingTypes.includes('hound') && c.revivingTypes.includes('warrior') && c.scenario.supportedGroups.length)
  assert.equal(free.resources.spirit.max, 0)
  assert.deepEqual(free.scenario.revivingTypes, ['warrior'])
  near(free.scenario.multiplier, 1.07)
  for (const summoned of [false, null]) {
    hound.inputs.summoned.value = summoned
    assert.ok(searchMusterMinions(s, f.r.damage_assumptions).candidates.every(c => !c.revivingTypes.includes('hound')))
  }
  const real = normalizeMinionPlanning(journal, structuredClone(research), { groups: { hound: { summoned: true, effective_level: 8 } } })
  for (const skill of real.catalog.skills) skill.max_count = Math.min(skill.max_count, 2)
  const actual = searchMusterMinions(real, research.damage_assumptions, undefined, undefined, ['Muster'])
  assert.ok(actual.candidates.some(c => c.revivingTypes.includes('hound')), 'Default quality completes the explicitly present, leveled Hound')
  assert.ok(actual.candidates.every(c => !c.scenario.revivingTypes.includes('hound')), 'Hound never contributes a Muster type')
  assert.ok(actual.candidates.every(c => !c.revivingTypes.includes('reaver')))
  assert.ok(actual.scenarios[0].excludedGroups.find(g => g.group === 'reaver').reasons.includes('effective level'))
})

test('1.0.0 Muster rejects non-Undead recipients, accepts Bind Spectre Wraiths, and counts only Undead reviving types', () => {
  const f = fixture(['warrior', 'frost-mage', 'frost-wraith', 'lightning-wraith', 'hound', 'wolf-pack'], ['Muster'])
  f.b.character.spirit = 200
  f.overrides.effective_level = 13
  f.overrides.groups.hound = { summoned: true, effective_level: 13, base_spirit: [0, 0] }
  f.overrides.groups['wolf-pack'] = { summoned: true, effective_level: 13, base_spirit: [60, 60] }
  f.overrides.groups['frost-mage'] = { effective_level: 13, base_spirit: [40, 40], presence: { present: 0 } }
  const s = f.normalize(), a = f.r.damage_assumptions
  // Non-Undead minions cannot socket Muster in evaluation or direct hit calculation.
  for (const id of ['hound', 'wolf-pack']) {
    const rejected = evaluateMusterCandidate(s, a, [row(id, 1, ['Muster'])])
    assert.equal(rejected.candidate, null)
    assert.ok(rejected.reasons.some(r => /Incompatible support/.test(r)))
  }
  assert.throws(() => calculateArmyMetrics([{ name: 'Infernal Hound', count: 1, base_spirit: [0, 0], damage_profile: 'hound', effective_level: 13, quality: 0, supports: ['Muster'], damage_multiplier: 1.07 }], NaN, a, {}), /undead minion profile/)
  assert.throws(() => calculateArmyMetrics([{ name: 'Wolf Pack', count: 1, actors_per_count: 5, base_spirit: [60, 60], damage_profile: 'wolf_pack', effective_level: 13, quality: 0, supports: ['Muster'], damage_multiplier: 1.07 }], NaN, a, {}), /undead minion profile/)
  // Warriors + dead Frost Mages + Hound = 2 Undead types (1.14x), NOT 3.
  const withHound = evaluateMusterCandidate(s, a, [row('warrior', 1, ['Muster']), row('frost-mage', 1), row('hound', 1)]).candidate
  assert.ok(withHound)
  assert.deepEqual(withHound.scenario.revivingTypes, ['frost-mage', 'warrior'])
  near(withHound.scenario.multiplier, 1.14)
  // Warriors + dead Frost Mages + Wolf Pack = 2 Undead types (1.14x), NOT 3.
  const withWolf = evaluateMusterCandidate(s, a, [row('warrior', 1, ['Muster']), row('frost-mage', 1), row('wolf-pack', 1)]).candidate
  assert.ok(withWolf)
  assert.deepEqual(withWolf.scenario.revivingTypes, ['frost-mage', 'warrior'])
  near(withWolf.scenario.multiplier, 1.14)
  // Even if companion tags are bypassed in a custom catalog, Hound + Wolf Pack together still add 0 Undead types.
  const relaxed = structuredClone(s)
  for (const id of ['hound', 'wolf-pack']) relaxed.groups.find(g => g.id === id).skill.tags = relaxed.groups.find(g => g.id === id).skill.tags.filter(t => t !== 'companion')
  const withBoth = evaluateMusterCandidate(relaxed, a, [row('warrior', 1, ['Muster']), row('frost-mage', 1), row('hound', 1), row('wolf-pack', 1)]).candidate
  assert.ok(withBoth)
  assert.deepEqual(withBoth.scenario.revivingTypes, ['frost-mage', 'warrior'])
  near(withBoth.scenario.multiplier, 1.14)
  // Bind Spectre Wraiths both legally socket Muster and share one Undead spectre reviving type.
  const spectres = evaluateMusterCandidate(s, a, [row('warrior', 1), row('frost-wraith', 1, ['Muster']), row('lightning-wraith', 1, ['Muster']), row('hound', 1)]).candidate
  assert.ok(spectres)
  assert.deepEqual(spectres.scenario.revivingTypes, ['spectre', 'warrior'])
  assert.deepEqual(spectres.scenario.supportedGroups, ['frost-wraith', 'lightning-wraith'])
  near(spectres.scenario.multiplier, 1.14)
})

test('a regular boss-damage loser becomes the Muster winner through complete composition search', () => {
  const f = fixture(['warrior', 'frost-mage'], ['Muster'])
  f.b.character.spirit = 40
  f.b.current_minions.free_warriors_from_sceptre = 0
  f.r.planning_catalog.skills.find(g => g.id === 'warrior').max_count = 1
  f.r.planning_catalog.skills.find(g => g.id === 'frost-mage').max_count = 20
  const s = f.normalize()
  const best = rows => rows.reduce((a, b) => a.metrics.damage.singleTarget > b.metrics.damage.singleTarget ? a : b)
  const regular = best(searchRegularMinions(s, f.r.damage_assumptions).candidates)
  const winner = best(searchMusterMinions(s, f.r.damage_assumptions).candidates)
  assert.deepEqual(regular.allocations, [row('frost-mage', 20)])
  assert.deepEqual(winner.allocations, [row('frost-mage', 19, ['Muster']), row('warrior', 1, ['Muster'])])
  const before = evaluateMinionCandidate(s, f.r.damage_assumptions, winner.allocations.map(a => ({ ...a, supports: [] }))).candidate
  assert.ok(before.metrics.damage.singleTarget < regular.metrics.damage.singleTarget)
  assert.ok(winner.metrics.damage.singleTarget > regular.metrics.damage.singleTarget * 1.07)
})

test('unknown Spirit, zero budget, absent Muster catalog and validation have explicit outcomes', () => {
  const f = fixture(['frost-mage'], ['Muster'])
  f.b.character.spirit = null
  const unavailable = searchMusterMinions(f.normalize(), f.r.damage_assumptions)
  assert.equal(unavailable.completion, 'unavailable')
  assert.equal(unavailable.statistics.countVectors, 0)
  f.b.character.spirit = 0
  const empty = searchMusterMinions(f.normalize(), f.r.damage_assumptions)
  assert.equal(empty.completion, 'complete')
  assert.ok(empty.candidates.every(c => !c.allocations.length), 'Unavailable groups are optional')
  const s = f.normalize()
  s.resources.spirit.value = null
  assert.ok(searchMusterMinions(s, f.r.damage_assumptions).diagnostics.some(d => d.code === 'empty-domain'))
  const ordinary = fixture(['warrior', 'frost-mage'], ['Cold Attunement', 'Rapid Casting I'])
  assert.equal(searchMusterMinions(ordinary.snapshot, ordinary.r.damage_assumptions).scenarios.length, 1)
  for (const snapshot of [s, ordinary.snapshot]) assert.throws(() => prepareMusterScenarios(snapshot, { ...f.r.damage_assumptions, shock_uptime: NaN }), /Uptime/)
  assert.throws(() => searchMusterMinions(s, f.r.damage_assumptions, true), /Candidate consumer/)
  for (const allowedSupports of [null, 'Muster', ['unknown']]) assert.throws(() => searchMusterMinions(s, f.r.damage_assumptions, undefined, undefined, allowedSupports), /Allowed supports|Invalid allowed supports/)
  assert.throws(() => searchMusterMinions(s, { ...f.r.damage_assumptions, shock_uptime: NaN }), /Uptime/)
})
