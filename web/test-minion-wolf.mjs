import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmy, calculateArmyCapacity, calculateArmyHits, calculateArmyMetrics, minionActorCount } from './src/minion-budget.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, searchMusterMinions } from './src/minion-muster.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { validatePlanningCatalog } from './src/minion-planning.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const assumptions = { ...research.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1 }
const unit = (level, actors, supports = []) => ({ name: 'Wolf Pack', count: 1, actors_per_count: actors, effective_level: level, quality: 20, damage_profile: 'wolf_pack', supports, base_spirit: [60, 60] })
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)
const subsets = values => values.reduce((rows, value) => [...rows, ...rows.map(row => [...row, value])], [[]])
const key = allocations => JSON.stringify(allocations.map(a => [a.group, a.count, [...a.supports].sort()]).sort())

test('Wolf Pack native basics and Life match independent fixtures, with reservation per pack', () => {
  // Pinned 0.7x damage, 20% spread, 0.8s cadence, 5% crit and 1.1x Life.
  for (const [level, wolves, endpoints, dps, life] of [
    [1, 4, [2, 3], 3.28125, 91], [7, 5, [16, 24], 26.25, 621],
    [13, 6, [44, 67], 72.84375, 1399], [16, 6, [68, 102], 111.5625, 1907], [20, 7, [114, 171], 187.03125, 2739],
  ]) {
    const u = unit(level, wolves), hits = calculateArmyHits([u], NaN, assumptions, {})
    assert.equal(hits.length, 1, 'No invented leap or Pounce hit')
    assert.equal(hits[0].packTargets, 1)
    assert.deepEqual(hits[0].nonCritical.raw.physical, endpoints)
    assert.deepEqual(hits[0].nonCritical.raw.cold, [0, 0])
    near(hits[0].nonCritical.rate + hits[0].critical.rate, wolves / .8)
    const metrics = calculateArmyMetrics([u], NaN, assumptions, {})
    near(metrics.damage.singleTarget, wolves * dps)
    near(metrics.damage.multipleMobs, wolves * dps)
    assert.equal(metrics.durability, wolves * life)
    assert.equal(metrics.freezePressure.singleTarget, 0)
    assert.equal(calculateArmy([u], 0).count, wolves)
    assert.equal(calculateArmy([u], 0).max, 60)
    const presence = { present: .8, acting: .4 }
    near(calculateArmyMetrics([{ ...u, presence }], NaN, assumptions, {}).damage.singleTarget, wolves * dps * .4)
    near(calculateArmyCapacity([{ ...u, presence }], NaN, assumptions, {}).available, wolves * life * .8)
    near(calculateArmyCapacity([unit(level, wolves, ['Loyalty', 'Meat Shield I'])], NaN, assumptions, {}).raw, wolves * Math.round(life * .7) / .65)
  }
  const physical = calculateArmyMetrics([unit(13, 6, ['Heavy Swing', 'Heft', 'Brutality I'])], NaN, assumptions, {})
  near(physical.damage.singleTarget, 6 * (44 + 67 * 1.3) / 2 * 1.35 * 1.25 * 1.05 * .9 / .8)
  assert.equal(physical.freezePressure.singleTarget, 0)
  const cold = calculateArmyMetrics([unit(13, 6, ['Cold Attunement', 'Elemental Armament II', 'Meat Shield I'])], NaN, assumptions, {})
  near(cold.damage.singleTarget, 6 * (55.5 + 55.5 * .25 * 1.25) * 1.05 * .65 / .8)
  for (const actors_per_count of [null, false, '2', 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) assert.throws(() => minionActorCount({ ...unit(8, 5), count: 2, actors_per_count }), /Invalid minion count/)
})

test('Wolf Pack opt-in, engraving, bonus and standard quality use source-specific count metadata', () => {
  const skill = research.planning_catalog.skills.find(s => s.id === 'wolf-pack')
  const compatible = research.planning_catalog.supports.filter(s => s.compatible_groups.includes('wolf-pack')).map(s => s.name)
  assert.deepEqual(compatible.sort(), ['Heavy Swing', 'Heft', 'Brutality I', 'Brutality II', 'Cold Attunement', 'Lightning Attunement', 'Fire Attunement', 'Elemental Armament I', 'Elemental Armament II', 'Elemental Penetration', 'Meat Shield I', 'Meat Shield II', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Deep Freeze', 'Elemental Army', 'Last Gasp', 'Maim', 'Loyalty', 'Minion Mastery', 'Rage I', 'Rage II', 'Rapid Attacks I', 'Rapid Attacks II', 'Corrosion', 'Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II', 'Armour Demolisher I', 'Armour Demolisher II'].sort())
  for (const level of [1, 6, 7, 12, 13, 18, 19, 20, 24, 25, 30, 31, 36, 37, 40]) for (const quality of [0, 19, 20, 23, 39, 40]) {
    const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { effective_level: 8, quality, spirit: 60, bones_of_ullr_efficiency_percent: 99, groups: { 'wolf-pack': { effective_level: level, summoned: true } } } })
    const g = snapshot.groups.find(g => g.id === 'wolf-pack')
    const actors = (level <= 6 ? 3 : level <= 12 ? 4 : level <= 18 ? 5 : level <= 24 ? 6 : level <= 30 ? 7 : level <= 36 ? 8 : 9) + Math.floor(quality / 20)
    assert.equal(g.actorsPerCount, actors)
    assert.equal(g.eligible, true)
    const fixed = evaluateMusterCandidate(snapshot, a, [{ group: 'wolf-pack', count: 1, supports: [] }])
    assert.ok(fixed.candidate, fixed.reasons?.join(', '))
    assert.equal(fixed.candidate.units[0].actors_per_count, actors)
    assert.equal(fixed.candidate.resources.spirit.max, 60, 'Ullr never discounts this non-undead pack')
    assert.deepEqual(fixed.candidate.revivingTypes, ['wolf-pack'])
  }
  const options = { overrides: { effective_level: 7, gem_level_bonus: 6, groups: { 'wolf-pack': { summoned: true } } } }
  assert.equal(prepareMinionComparison(journal, research, options).snapshot.groups.find(g => g.id === 'wolf-pack').eligible, false)
  const unsupported = prepareMinionComparison(journal, research, { overrides: { effective_level: 20, gem_level_bonus: 21, groups: { 'wolf-pack': { summoned: true } } } })
  assert.equal(evaluateMusterCandidate(unsupported.snapshot, unsupported.assumptions, [{ group: 'wolf-pack', count: 1, supports: [] }]).candidate, null, 'Unsupported Pack levels return unavailable rather than crashing reservation validation')
  const outside = unsupported.snapshot.groups.find(g => g.id === 'wolf-pack')
  assert.equal(outside.eligible, false)
  assert.equal(outside.actorsPerCount, null, 'Unsupported combat levels do not invent a one-wolf pack')
  const omitted = prepareMinionComparison(journal, research, { overrides: { effective_level: 13 } })
  assert.equal(omitted.snapshot.groups.find(g => g.id === 'wolf-pack').inputs.summoned.value, false)
  assert.equal(omitted.snapshot.groups.find(g => g.id === 'wolf-pack').inputs.summoned.kind, 'assumed', 'An opt-in policy default is not a journal observation')
  assert.equal(evaluateMusterCandidate(omitted.snapshot, omitted.assumptions, [{ group: 'wolf-pack', count: 1, supports: [] }]).candidate, null)
  for (const pack of [{ sizes: Array(40), quality_per_actor: 20 }, { sizes: [3], quality_per_actor: 20 }, { ...skill.pack, quality_per_actor: 0 }, { ...skill.pack, sizes: skill.pack.sizes.map(() => 1.5) }, null]) {
    const catalog = structuredClone(research.planning_catalog)
    catalog.skills.find(s => s.id === 'wolf-pack').pack = pack
    assert.throws(() => validatePlanningCatalog(catalog), /Invalid pack/)
  }
})

test('non-Undead Pack adds no Muster type credit and cannot socket Muster, Hound coexists with Wolf Pack, and Companion limits still apply', () => {
  const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { effective_level: 13, spirit: 100, groups: { 'wolf-pack': { summoned: true, presence: { present: 0 } }, hound: { summoned: true } } } })
  const pack = { group: 'wolf-pack', count: 1, supports: [] }, hound = { group: 'hound', count: 1, supports: [] }
  const dead = evaluateMusterCandidate(snapshot, a, [pack, { group: 'warrior', count: 2, supports: ['Muster'] }]).candidate
  assert.ok(dead)
  assert.deepEqual(dead.scenario.revivingTypes, ['warrior'])
  near(dead.scenario.multiplier, 1.07)
  assert.equal(dead.resources.spirit.max, 60)
  assert.equal(calculateArmyMetrics([dead.units.find(u => u.damage_profile === 'wolf_pack')], NaN, a, {}).damage.averageDps, 0)
  for (const evaluate of [evaluateMinionCandidate, evaluateMusterCandidate]) {
    const combined = evaluate(snapshot, a, [{ ...pack, supports: ['Loyalty'] }, hound])
    assert.ok(combined.candidate, combined.reasons?.join(', '))
    assert.deepEqual(combined.candidate.revivingTypes, ['hound', 'wolf-pack'])
    assert.equal(combined.candidate.resources.spirit.max, 60)
    assert.equal(evaluate(snapshot, a, [{ ...hound, supports: ['Loyalty'] }]).candidate, null, '1.0.0 Hound rejects Loyalty')
    const doublePack = evaluate(snapshot, a, [{ ...pack, count: 2 }])
    assert.equal(doublePack.candidate, null)
    assert.match(doublePack.reasons.join(', '), /Companion limit/)
    assert.equal(evaluate(snapshot, a, [{ ...pack, supports: ['Rapid Casting I'] }]).candidate, null)
    assert.equal(evaluate(snapshot, a, [{ ...pack, supports: ['Muster'] }]).candidate, null)
  }
})

test('Wolf Pack and Hound coexistence preserves exhaustive domains, reference maxima and both ranking modes', () => {
  const r = structuredClone(research), names = ['warrior', 'wolf-pack', 'hound']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Meat Shield I', 'Muster', 'Loyalty'].includes(s.name))
  for (const s of r.planning_catalog.skills) s.max_count = s.id === 'warrior' ? 3 : 1
  const overrides = { require_full_supports: false, spirit: 64, effective_level: 13, quality: 20, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: names.includes(s.id), ...(s.id === 'warrior' ? { base_spirit: [2, 2] } : {}) }])) }
  const { snapshot, assumptions: a } = prepareMinionComparison(journal, r, { overrides })
  for (const muster of [false, true]) {
    const expected = []
    // Free sceptre Warriors are always included in partial-support mode (pos-p4iu).
    for (let warriors = 2; warriors <= 3; warriors++) for (let wolf = 0; wolf <= 1; wolf++) for (let hound = 0; hound <= 1; hound++) {
      // 1.0.0 L736: Infernal Hound is not a Companion and coexists with Wolf Pack.
      if (warriors === 1 || 60 * wolf + 2 * Math.max(0, warriors - 2) > 64) continue
      const groups = [['warrior', warriors], ['wolf-pack', wolf], ['hound', hound]].filter(([, count]) => count)
      const loadouts = id => subsets(r.planning_catalog.supports.filter(s => s.compatible_groups.includes(id) && (muster || s.name !== 'Muster')).map(s => s.name))
      const visit = (i, allocations) => {
        if (i === groups.length) {
          const evaluated = (muster ? evaluateMusterCandidate : evaluateMinionCandidate)(snapshot, a, allocations)
          assert.ok(evaluated.candidate, evaluated.reasons?.join(', '))
          expected.push(evaluated.candidate)
          return
        }
        const [group, count] = groups[i]
        for (const supports of loadouts(group)) visit(i + 1, [...allocations, { group, count, supports }])
      }
      visit(0, [])
    }
    const result = muster ? searchMusterMinions(snapshot, a) : searchRegularMinions(snapshot, a)
    assert.deepEqual(new Set(result.candidates.map(c => key(c.allocations))), new Set(expected.map(c => key(c.allocations))))
    assert.ok(result.candidates.some(c => c.allocations.some(a => a.group === 'wolf-pack') && c.allocations.some(a => a.group === 'hound')), 'Ranked domain includes Hound + Wolf Pack coexistence')
    if (muster) {
      const bounded = createMusterRankingSearch(snapshot, a)(undefined, undefined, () => true)
      assert.deepEqual(bounded.candidates.sort((a, b) => a.id.localeCompare(b.id)), [...result.candidates].sort((a, b) => a.id.localeCompare(b.id)))
      const legalScenarios = new Set(expected.map(c => c.scenario.id))
      assert.deepEqual(bounded.scenarios.map(s => s.id), result.scenarios.filter(s => legalScenarios.has(s.id)).map(s => s.id))
      assert.equal(bounded.scenarios.length, result.scenarios.length, 'Non-Undead minions do not create infeasible Muster type scenarios')
    }
    for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) for (const variants of [false, true]) {
      const oracle = rankMinionCandidates(consume => expected.forEach(consume), metric, variants, a)
      const regular = createMinionRankingSearch(snapshot, a, metric, !variants)
      const withMuster = createMusterRankingSearch(snapshot, a, undefined, metric, !variants)
      const producer = (consume, canImprove, reference) => muster ? withMuster(consume, undefined, canImprove, reference ? undefined : metric, reference) : regular({}, consume, undefined, canImprove, reference ? undefined : metric, reference)
      const ranked = rankMinionCandidates(producer, metric, variants, a)
      assert.deepEqual(ranked.reference, oracle.reference)
      assert.deepEqual(ranked.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id))
      ranked.rows.forEach((row, i) => near(row.fitScore, oracle.rows[i].fitScore))
      if (muster) {
        const publicResult = compareMinionOptions(journal, r, { overrides, metric, includeSupportVariants: variants })
        assert.deepEqual(publicResult.reference, oracle.reference)
        assert.deepEqual(publicResult.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id))
        assert.ok(publicResult.rows.some(row => row.candidate.allocations.some(a => a.group === 'wolf-pack') && row.candidate.allocations.some(a => a.group === 'hound')), 'Top-ten rankings include Hound + Wolf Pack together')
      }
    }
  }
})

test('early Companion rejection follows mutable types and suppliers without using living presence or pack actors', () => {
  const r = structuredClone(research), names = ['warrior', 'hound', 'wolf-pack', 'frost-wraith', 'lightning-wraith']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => s.name === 'Muster')
  for (const skill of r.planning_catalog.skills) skill.max_count = skill.id === 'warrior' ? 2 : 1
  const { snapshot, assumptions: a } = prepareMinionComparison(journal, r, { overrides: {
    effective_level: 20, spirit: 0, bones_of_ullr_efficiency_percent: 0,
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: names.includes(s.id), base_spirit: [0, 0] }])),
  } })
  snapshot.groups = snapshot.groups.filter(g => names.includes(g.id))
  const wolf = snapshot.groups.find(g => g.id === 'wolf-pack'), hound = snapshot.groups.find(g => g.id === 'hound')
  const spectre = snapshot.groups.find(g => g.id === 'frost-wraith'), originalType = spectre.revivingType
  const visit = createMusterRankingSearch(snapshot, a)
  const check = shouldPrune => {
    const exhaustive = searchMusterMinions(snapshot, a), progress = []
    const bounded = visit(undefined, p => progress.push(p), () => true)
    assert.deepEqual(bounded.candidates.sort((a, b) => a.id.localeCompare(b.id)), [...exhaustive.candidates].sort((a, b) => a.id.localeCompare(b.id)))
    const withoutCacheStats = result => JSON.parse(JSON.stringify(result, (key, value) => ['elapsedMs', 'cachedContributions'].includes(key) ? undefined : value))
    assert.deepEqual(withoutCacheStats(visit()), withoutCacheStats(exhaustive), 'Unbounded replay keeps public output except accumulated cache size')
    const retained = new Set(bounded.scenarios.map(s => s.id))
    const removed = exhaustive.scenarios.filter(s => !retained.has(s.id))
    assert.equal(removed.length > 0, shouldPrune)
    for (const scenario of removed) {
      assert.equal(scenario.statistics.loadouts, 0)
      assert.equal(exhaustive.candidates.some(c => c.scenario.id === scenario.id), false)
    }
    assert.ok(progress.every((value, i) => value >= 0 && value <= 1 && (!i || value >= progress[i - 1])))
    assert.equal(progress.at(-1), 1)
    return bounded
  }
  // 1.0.0 L736 + L1256: Hound is neither Companion nor Undead, so default catalog allows Hound + Wolf Pack without Companion pruning.
  assert.ok(check(false).candidates.some(c => c.allocations.some(a => a.group === wolf.id) && c.allocations.some(a => a.group === hound.id)))
  // Synthetic Undead Companion pair exercises early Companion-limit scenario pruning across mutable tags/types.
  hound.skill.tags.push('companion')
  for (const group of [wolf, hound]) group.skill.tags.push('undead')
  check(true)
  for (const group of snapshot.groups) group.inputs.presence.value = { present: 0, acting: 0 }
  wolf.actorsPerCount = 17
  const dead = check(true)
  assert.ok(dead.candidates.some(c => c.scenario.revivingTypes.includes('wolf-pack') && c.scenario.multiplier > 1))
  wolf.skill.tags = wolf.skill.tags.filter(tag => tag !== 'companion')
  assert.ok(check(false).candidates.some(c => c.allocations.some(a => a.group === wolf.id) && c.allocations.some(a => a.group === hound.id)))
  wolf.skill.tags.push('companion')
  spectre.revivingType = wolf.revivingType
  assert.ok(check(false).candidates.some(c => c.allocations.some(a => a.group === spectre.id) && c.allocations.some(a => a.group === hound.id)))
  spectre.inputs.summoned.value = false
  check(true)
  spectre.revivingType = originalType
  spectre.inputs.summoned.value = true
  hound.inputs.summoned.value = false
  check(false)
  hound.inputs.summoned.value = true
  check(true)
})
