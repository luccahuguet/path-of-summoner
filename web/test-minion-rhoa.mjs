import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmy, calculateArmyCapacity, calculateArmyHits, calculateArmyMetrics, minionFiringUptime } from './src/minion-budget.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, searchMusterMinions } from './src/minion-muster.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { defaultPublicJournal, reservationEfficiency } from './src/minion-planning.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

// Fixtures come from REFERENCES.md "Rhoa Companion (unmounted automatic attacks; checked 2026-12-10)", pinned PoB 2450f2fc.
// They are written out by hand from the pinned ally tables, independently of minion-budget.ts.
const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = defaultPublicJournal, research = read('minions')
const assumptions = { ...research.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1 }
const unit = (level = 14, quality = 0, supports = [], extra = {}) => ({ name: 'Rhoa Companion', count: 1, effective_level: level, quality, damage_profile: 'rhoa_companion', supports, base_spirit: [100, 100], ...extra })
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)
const subsets = values => values.reduce((rows, value) => [...rows, ...rows.map(row => [...row, value])], [[]])
const key = allocations => JSON.stringify(allocations.map(a => [a.group, a.count, [...a.supports].sort()]).sort())
const legal = ['Heavy Swing', 'Heft', 'Brutality I', 'Brutality II', 'Cold Attunement', 'Lightning Attunement', 'Fire Attunement', 'Elemental Armament I', 'Elemental Armament II', 'Elemental Penetration', 'Meat Shield I', 'Meat Shield II', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Deep Freeze', 'Elemental Army', 'Last Gasp', 'Maim', 'Loyalty', 'Minion Mastery', 'Rage I', 'Rage II', 'Rapid Attacks I', 'Rapid Attacks II', 'Corrosion', 'Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II', 'Armour Demolisher I', 'Armour Demolisher II']
const illegal = ['Rapid Casting I', 'Rapid Casting II', 'Controlled Destruction', 'Multishot I', 'Multishot II', 'Pierce I', 'Pierce II', 'Magnified Area I', 'Magnified Area II', 'Muster']
const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))

test('Rhoa beak attacks and native Life match independent pinned fixtures at gem levels 1, 14, 17 and 20', () => {
  // base = floor(allyDamage[2L]) x 2, hit = [floor(base x 0.8), floor(base x 1.2)], 1.23s, 5% crit at double damage.
  // Life = floor(allyLife[2L] x 2).
  for (const [level, endpoints, life] of [[1, [6, 9], 166], [14, [147, 220], 2834], [17, [222, 333], 3814], [20, [326, 489], 4980]]) {
    for (const quality of [0, 20]) {
      const hits = calculateArmyHits([unit(level, quality)], NaN, assumptions, {})
      assert.equal(hits.length, 1, 'One unmounted beak attack, no invented riding component')
      assert.equal(hits[0].component, 'Automatic attack')
      assert.equal(hits[0].packTargets, 1)
      assert.deepEqual(hits[0].nonCritical.raw.physical, endpoints, 'Quality never changes Rhoa damage')
      assert.deepEqual(hits[0].critical.raw.physical, endpoints.map(v => v * 2))
      near(hits[0].nonCritical.rate, .95 / 1.23)
      near(hits[0].critical.rate, .05 / 1.23)
      const dps = (endpoints[0] + endpoints[1]) / 2 * 1.05 / 1.23
      const metrics = calculateArmyMetrics([unit(level, quality)], NaN, assumptions, {})
      near(metrics.damage.singleTarget, dps)
      near(metrics.damage.multipleMobs, dps)
      assert.equal(metrics.freezePressure.singleTarget, 0)
    }
    // +1% MORE Life per quality point. Loyalty is -30% MORE Life. PoB rounds the MORE product to two decimals.
    const pool = (quality, supports = []) => calculateArmyCapacity([unit(level, quality, supports)], NaN, assumptions, {}).raw
    assert.equal(pool(0), life)
    assert.equal(pool(20), Math.round(life * 1.2))
    assert.equal(pool(0, ['Loyalty']), Math.round(life * .7))
    assert.equal(pool(20, ['Loyalty']), Math.round(life * .84))
    assert.equal(pool(1, ['Loyalty']), Math.round(life * .71), 'round(1.01 x 0.7, 2) = 0.71')
    assert.equal(pool(5, ['Loyalty']), Math.round(life * .74), 'round(1.05 x 0.7, 2) = 0.74')
    near(pool(0, ['Meat Shield I']), life / .65)
    near(pool(20, ['Loyalty', 'Meat Shield I']), Math.round(life * .84) / .65)
  }
  assert.equal(calculateArmyCapacity([unit(20, 20)], NaN, assumptions, {}).raw, 5976)
  assert.equal(calculateArmyCapacity([unit(20, 0, ['Loyalty'])], NaN, assumptions, {}).raw, 3486)
  assert.equal(calculateArmyCapacity([unit(20, 20, ['Loyalty'])], NaN, assumptions, {}).raw, 4183)
  assert.equal(calculateArmyCapacity([unit(20, 1, ['Loyalty'])], NaN, assumptions, {}).raw, 3536)
  // Shared melee uptime and presence apply as to every other melee profile.
  const presence = { present: .8, acting: .4 }
  near(minionFiringUptime('rhoa_companion', { ...assumptions, warrior_attack_uptime: .5 }, presence), .2)
  near(calculateArmyMetrics([unit(14, 0, [], { presence })], NaN, assumptions, {}).damage.singleTarget, (147 + 220) / 2 * 1.05 / 1.23 * .4)
  near(calculateArmyCapacity([unit(14, 0, [], { presence })], NaN, assumptions, {}).available, 2834 * .8)
  // Typed supports reuse the shared melee arithmetic.
  near(calculateArmyMetrics([unit(14, 0, ['Heavy Swing', 'Heft', 'Brutality I'])], NaN, assumptions, {}).damage.singleTarget, (147 + 220 * 1.3) / 2 * 1.35 * 1.25 * 1.05 * .9 / 1.23)
  assert.throws(() => calculateArmyMetrics([unit(41)], NaN, assumptions, {}), /levels 1–40/)
  assert.throws(() => calculateArmyMetrics([unit(14, 0, ['Muster'], { damage_multiplier: 1.07 })], NaN, assumptions, {}), /undead minion profile/)
  assert.throws(() => calculateArmyMetrics([unit(14, 0, ['Multishot II'])], NaN, assumptions, {}), /Projectile support on a melee profile/)
})

test('Rhoa reserves a flat 100 Spirit with Companion and general minion efficiency, never Bones of Ullr', () => {
  const skill = research.planning_catalog.skills.find(s => s.id === 'rhoa-companion')
  assert.deepEqual(skill.reservation, { scope: 'none', levels: null, costs: null, constant: [100, 100], source: 'dexterity_skills' })
  assert.match(research.planning_catalog.source.files.dexterity_skills, /\/dcfa74d121b8c4763270b2524bf000428176a774\/src\/Data\/Skills\/act_dex\.lua$/)
  for (const level of [14, 17, 20]) {
    for (const [overrides, efficiency, paid] of [
      [{}, 0, 100],
      [{ bones_of_ullr_efficiency_percent: 30 }, 0, 100],
      [{ reservation_efficiency: { passives: [10315] } }, 25, 80],
      [{ reservation_efficiency: { passives: [52971] } }, 0, 100],
      [{ reservation_efficiency: { passives: [33240, 52971] } }, 12, 89],
      [{ bones_of_ullr_efficiency_percent: 40, reservation_efficiency: { passives: [33240, 52971, 10315] } }, 37, 73],
    ]) {
      const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { effective_level: level, spirit: 100, ...overrides, groups: { 'rhoa-companion': { summoned: true } } } })
      const group = snapshot.groups.find(g => g.id === 'rhoa-companion')
      assert.equal(group.eligible, true)
      assert.equal(group.actorsPerCount, 1)
      assert.deepEqual(group.inputs.baseSpirit.value, [100, 100])
      assert.equal(reservationEfficiency(group.skill, snapshot.resources.reservationModifiers), efficiency, 'Easy Going and minion passives apply, Ullr does not')
      assert.equal(calculateArmy([unit(level)], efficiency).max, paid)
      const fixed = evaluateMusterCandidate(snapshot, a, [{ group: 'rhoa-companion', count: 1, supports: [] }])
      assert.ok(fixed.candidate, fixed.reasons?.join(', '))
      assert.equal(fixed.candidate.resources.spirit.max, paid)
    }
  }
})

test('Rhoa accepts exactly its 15 legal supports and rejects the six incompatible ones across 2 to 5 sockets', () => {
  assert.deepEqual(research.planning_catalog.supports.filter(s => s.compatible_groups.includes('rhoa-companion')).map(s => s.name).sort(), [...legal].sort())
  assert.deepEqual(research.planning_catalog.supports.filter(s => !s.compatible_groups.includes('rhoa-companion')).map(s => s.name).sort(), [...illegal].sort())
  for (const require_full_supports of [true, false]) {
    for (const sockets of [2, 3, 4, 5]) {
      const overrides = { effective_level: 14, spirit: 100, support_sockets: sockets, require_full_supports, groups: onlyGroups(['rhoa-companion', 'warrior']) }
      const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides })
      // Fill the remaining sockets with distinct legal families so only the illegal support can fail.
      const filler = ['Heft', 'Meat Shield I', 'Maim', 'Deep Freeze'].slice(0, sockets - 1)
      for (const support of illegal) {
        for (const evaluate of [evaluateMinionCandidate, evaluateMusterCandidate]) {
          const rejected = evaluate(snapshot, a, [{ group: 'rhoa-companion', count: 1, supports: [support, ...filler] }])
          assert.equal(rejected.candidate, null, `${support} on ${sockets} sockets`)
          if (support !== 'Muster' || evaluate === evaluateMinionCandidate) assert.ok(rejected.reasons.includes('Incompatible support: rhoa-companion'), `${support}: ${rejected.reasons}`)
        }
      }
      const accepted = evaluateMusterCandidate(snapshot, a, [{ group: 'rhoa-companion', count: 1, supports: ['Loyalty', ...filler] }])
      assert.ok(accepted.candidate, accepted.reasons?.join(', '))
      const result = compareMinionOptions(journal, research, { overrides: { ...overrides, groups: onlyGroups(['rhoa-companion']) } })
      const label = `${sockets} sockets (${require_full_supports ? 'full' : 'partial'})`
      assert.ok(result.rows.length, label)
      for (const row of result.rows) {
        for (const allocation of row.candidate.allocations) {
          assert.equal(allocation.group, 'rhoa-companion', label)
          assert.ok(require_full_supports ? allocation.supports.length === sockets : allocation.supports.length <= sockets, label)
          assert.ok(allocation.supports.every(name => legal.includes(name)), `${label}: ${allocation.supports}`)
        }
      }
    }
  }
})

test('Rhoa never sockets Muster or supplies Muster type credit, alive or dead, and coexists with Infernal Hound', () => {
  const options = { overrides: { effective_level: 14, spirit: 200, bones_of_ullr_efficiency_percent: 0, groups: { 'rhoa-companion': { summoned: true }, hound: { unlocked: true, summoned: true } } } }
  for (const presence of [{ present: 1, acting: 1 }, { present: 0, acting: 0 }]) {
    const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { ...options.overrides, groups: { ...options.overrides.groups, 'rhoa-companion': { summoned: true, presence } } } })
    const rhoa = { group: 'rhoa-companion', count: 1, supports: [] }, hound = { group: 'hound', count: 1, supports: [] }
    const lone = evaluateMusterCandidate(snapshot, a, [{ group: 'warrior', count: 2, supports: ['Muster'] }]).candidate
    const withRhoa = evaluateMusterCandidate(snapshot, a, [rhoa, { group: 'warrior', count: 2, supports: ['Muster'] }]).candidate
    assert.ok(lone && withRhoa)
    assert.deepEqual(withRhoa.scenario.revivingTypes, ['warrior'])
    near(withRhoa.scenario.multiplier, 1.07)
    near(withRhoa.scenario.multiplier, lone.scenario.multiplier)
    assert.equal(withRhoa.resources.spirit.max, lone.resources.spirit.max + 100)
    for (const evaluate of [evaluateMinionCandidate, evaluateMusterCandidate]) {
      assert.equal(evaluate(snapshot, a, [{ ...rhoa, supports: ['Muster'] }]).candidate, null)
      const combined = evaluate(snapshot, a, [{ ...rhoa, supports: ['Loyalty'] }, hound])
      assert.ok(combined.candidate, combined.reasons?.join(', '))
      assert.deepEqual(combined.candidate.revivingTypes, ['hound', 'rhoa-companion'])
      assert.equal(combined.candidate.resources.spirit.max, 100)
      const double = evaluate(snapshot, a, [{ ...rhoa, count: 2 }])
      assert.equal(double.candidate, null)
    }
  }
})

test('Rhoa and Wolf Pack share the default one-Companion limit against independent exhaustive enumeration in both grouping modes', () => {
  const r = structuredClone(research), names = ['warrior', 'wolf-pack', 'rhoa-companion', 'hound']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Meat Shield I', 'Muster', 'Loyalty'].includes(s.name))
  for (const s of r.planning_catalog.skills) s.max_count = s.id === 'warrior' ? 3 : 1
  const spirit = 166
  const overrides = { require_full_supports: false, spirit, effective_level: 14, quality: 20, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { ...(s.id === 'hound' ? { unlocked: true } : {}), summoned: names.includes(s.id), ...(s.id === 'warrior' ? { base_spirit: [2, 2] } : {}) }])) }
  const { snapshot, assumptions: a } = prepareMinionComparison(journal, r, { overrides })
  for (const muster of [false, true]) {
    const expected = []
    let companionRejected = 0
    for (let warriors = 0; warriors <= 3; warriors++) for (let wolf = 0; wolf <= 1; wolf++) for (let rhoa = 0; rhoa <= 1; rhoa++) for (let hound = 0; hound <= 1; hound++) {
      if (2 * warriors + 60 * wolf + 100 * rhoa > spirit) continue
      const groups = [['warrior', warriors], ['wolf-pack', wolf], ['rhoa-companion', rhoa], ['hound', hound]].filter(([, count]) => count)
      if (wolf && rhoa) {
        // Wolf Pack and Rhoa are both Companions. Under the default limit they never share a lineup.
        const rejected = (muster ? evaluateMusterCandidate : evaluateMinionCandidate)(snapshot, a, groups.map(([group, count]) => ({ group, count, supports: [] })))
        assert.equal(rejected.candidate, null)
        assert.match(rejected.reasons.join(', '), /Companion limit/)
        companionRejected++
        continue
      }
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
    assert.ok(companionRejected > 0, 'Spirit budget must afford Wolf Pack + Rhoa so the Companion limit is exercised')
    const result = muster ? searchMusterMinions(snapshot, a) : searchRegularMinions(snapshot, a)
    assert.deepEqual(new Set(result.candidates.map(c => key(c.allocations))), new Set(expected.map(c => key(c.allocations))))
    const has = (c, id) => c.allocations.some(x => x.group === id)
    assert.ok(result.candidates.every(c => !(has(c, 'wolf-pack') && has(c, 'rhoa-companion'))))
    assert.ok(result.candidates.some(c => has(c, 'rhoa-companion') && has(c, 'hound')), 'Rhoa coexists with Infernal Hound')
    assert.ok(result.candidates.some(c => has(c, 'wolf-pack') && has(c, 'hound')), 'Wolf Pack coexists with Infernal Hound')
    if (muster) {
      assert.ok(result.candidates.every(c => !c.scenario.revivingTypes?.includes('rhoa-companion') && !c.scenario.revivingTypes?.includes('wolf-pack')), 'Non-Undead Companions add no Muster type')
      assert.ok(result.candidates.every(c => c.allocations.every(x => !x.supports.includes('Muster') || x.group === 'warrior')))
      const bounded = createMusterRankingSearch(snapshot, a)(undefined, undefined, () => true)
      assert.deepEqual(bounded.candidates.sort((x, y) => x.id.localeCompare(y.id)), [...result.candidates].sort((x, y) => x.id.localeCompare(y.id)))
      assert.equal(bounded.scenarios.length, result.scenarios.length, 'Two non-Undead Companions create no pruned Muster type scenarios')
    }
    for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) for (const variants of [false, true]) {
      const oracle = rankMinionCandidates(consume => expected.forEach(consume), metric, variants, a)
      const regular = createMinionRankingSearch(snapshot, a, metric, !variants)
      const withMuster = createMusterRankingSearch(snapshot, a, undefined, metric, !variants)
      const producer = (consume, canImprove, reference) => muster ? withMuster(consume, undefined, canImprove, reference ? undefined : metric, reference) : regular({}, consume, undefined, canImprove, reference ? undefined : metric, reference)
      const ranked = rankMinionCandidates(producer, metric, variants, a)
      const label = `muster=${muster} metric=${metric} variants=${variants}`
      assert.deepEqual(ranked.reference, oracle.reference, label)
      assert.deepEqual(ranked.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id), label)
      ranked.rows.forEach((row, i) => near(row.fitScore, oracle.rows[i].fitScore))
      if (muster) {
        const publicResult = compareMinionOptions(journal, r, { overrides, metric, includeSupportVariants: variants })
        assert.deepEqual(publicResult.reference, oracle.reference, label)
        assert.deepEqual(publicResult.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id), label)
        assert.ok(publicResult.rows.every(row => !(has(row.candidate, 'wolf-pack') && has(row.candidate, 'rhoa-companion'))), label)
        for (const row of publicResult.rows) assert.deepEqual(evaluateMusterCandidate(publicResult.snapshot, publicResult.assumptions, row.candidate.allocations).candidate.metrics, row.candidate.metrics, label)
      }
    }
  }
})

test('Rhoa is opt-in, locked below engraving 14, and leaves old saves and default searches unchanged', () => {
  const skill = research.planning_catalog.skills.find(s => s.id === 'rhoa-companion')
  assert.equal(skill.default_included, false)
  assert.equal(skill.min_cut_level, 14)
  assert.equal(skill.max_count, 1)
  assert.deepEqual(skill.tags, ['minion', 'persistent', 'companion', 'attack', 'melee', 'physical'])
  for (const level of [7, 13]) {
    const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { effective_level: level, gem_level_bonus: 7, groups: { 'rhoa-companion': { summoned: true } } } })
    const group = snapshot.groups.find(g => g.id === 'rhoa-companion')
    assert.equal(group.eligible, false)
    assert.match(group.missing.join(), /common gem level 14 to engrave Rhoa Mount/)
    assert.equal(evaluateMusterCandidate(snapshot, a, [{ group: 'rhoa-companion', count: 1, supports: [] }]).candidate, null)
  }
  const omitted = prepareMinionComparison(journal, research, { overrides: { effective_level: 20 } })
  const group = omitted.snapshot.groups.find(g => g.id === 'rhoa-companion')
  assert.equal(group.inputs.summoned.value, false)
  assert.equal(group.inputs.summoned.kind, 'assumed', 'An opt-in policy default is not a journal observation')
  assert.equal(evaluateMusterCandidate(omitted.snapshot, omitted.assumptions, [{ group: 'rhoa-companion', count: 1, supports: [] }]).candidate, null)
  // Removing the catalog entry entirely reproduces omitted-selection results exactly.
  const without = structuredClone(research)
  without.planning_catalog.skills = without.planning_catalog.skills.filter(s => s.id !== 'rhoa-companion')
  for (const support of without.planning_catalog.supports) support.compatible_groups = support.compatible_groups.filter(id => id !== 'rhoa-companion')
  const comparable = result => ({ reference: result.reference, rows: result.rows.map(row => [row.candidate.id, row.candidate.metrics, row.fitScore, row.candidate.resources]) })
  for (const overrides of [{ ...publicDefaultInputs, spirit: 100 }, { ...publicDefaultInputs, effective_level: 14, spirit: 120 }]) {
    const current = compareMinionOptions(journal, research, { overrides })
    assert.ok(current.rows.length)
    assert.ok(current.rows.every(row => row.candidate.allocations.every(a => a.group !== 'rhoa-companion')))
    assert.deepEqual(comparable(current), comparable(compareMinionOptions(journal, without, { overrides })))
  }
})

test('share links round-trip the opt-in Rhoa choice and per-skill settings', () => {
  const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  for (const [groups, pattern] of [[{ 'rhoa-companion': { summoned: true } }, /on=rhoa-companion/], [{ 'rhoa-companion': { summoned: true }, 'wolf-pack': { summoned: true } }, /on=rhoa-companion,wolf-pack/], [{ 'rhoa-companion': { summoned: true, effective_level: 18, support_sockets: 5 } }, /groups=/]]) {
    const state = { ...base, overrides: { ...publicDefaultInputs, effective_level: 14, groups: { ...publicDefaultInputs.groups, ...groups } } }
    const query = encodeShareUrl(state)
    assert.match(query, pattern)
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined, query)
    assert.deepEqual(decoded.state, { ...state, overrides: canonicalShareOverrides(state.overrides) })
    assert.equal(encodeShareUrl(decoded.state), query)
  }
})
