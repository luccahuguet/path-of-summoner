import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyHits, calculateArmyMetrics, poisonBaseDuration, poisonDamagePerSecond, poisonMaxStacks, summarizeArmyHits, summarizeHitsByUnit, summarizePoison } from './src/minion-budget.ts'
import { attributionLine, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, searchMusterMinions } from './src/minion-muster.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions, unitFor } from './src/minion-search.ts'
import { defaultPublicJournal, normalizeMinionPlanning } from './src/minion-planning.ts'

// Fixtures follow REFERENCES.md "Poison", pinned PoB2 2450f2fc and Content Update 1.0.0 L539-L540.
// Every expected number is written out by hand from CalcOffence.lua#L5229-L5400 with the 50% roll (stacks <= 1):
// stacks = applications/s × duration, Poison DPS = min(stacks, 1) × 0.20 × ((1 - crit) × hit + crit × critHit) × (1 - Chaos res) × Shock.
// No data/build.yml read, so this file runs in the standalone public repository.
const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${label} ${a} != ${b}`)
const base = { ...research.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1 }
// Level 7 Warrior: floor(allyDamage[14] = 29.16) × 0.7 = 20.3, ±30% → [14, 26], mean 20. Crit 5% doubles to mean 40. One attack per second.
const warrior = (extra = {}) => ({ name: 'Skeletal Warrior', count: 1, base_spirit: [1, 1], role: 'test', damage_profile: 'warrior', effective_level: 7, supports: [], ...extra })
const typed = (physical = [0, 0], chaos, cold = [0, 0]) => ({ physical, cold, fire: [0, 0], lightning: [0, 0], ...(chaos ? { chaos } : {}) })
const double = hit => Object.fromEntries(Object.entries(hit).map(([type, range]) => [type, range.map(v => v * 2)]))
// Hand-built component: 10% crit, one hit per second, every target shares the assumed defenses.
const component = (raw, poison, extra = {}) => ({ unit: 'Test', component: 'Hit', packTargets: 1, freezeMultiplier: 1,
  nonCritical: { raw, mitigated: raw, rate: .9 }, critical: { raw: double(raw), mitigated: double(raw), rate: .1 },
  poison: { chance: .2, duration: 4, perSecond: .2, mitigation: 1, packCapacity: 3, ...poison }, ...extra })

test('Poison constants follow pinned PoB2 data and the 1.0.0 base duration', () => {
  assert.equal(poisonDamagePerSecond, 1200 / 60 / 100, 'Misc.lua#L89 PoisonHitDamagePercentPerMinute = 1200')
  assert.equal(poisonBaseDuration, 4, '1.0.0 L539 doubles the pinned 2 s base duration')
  assert.equal(poisonMaxStacks, 1, 'CalcSetup.lua#L57 PoisonStacksMax = 1')
})

test('Physical-only Poison matches the PoB2 formula, ignores Armour and respects Chaos resistance and Shock', () => {
  const unit = warrior({ poison: { chance: .2 } })
  const [hit] = calculateArmyHits([unit], NaN, base, {})
  assert.deepEqual(hit.nonCritical.raw.physical, [14, 26])
  assert.deepEqual(hit.poison, { chance: .2, duration: 4, perSecond: .2, mitigation: 1, packCapacity: 3 })
  // stacks = 1 × 0.2 × 4 = 0.8. Poison = 0.8 × 0.2 × (0.95 × 20 + 0.05 × 40) = 0.16 × 21 = 3.36. Direct = 21.
  const metrics = calculateArmyMetrics([unit], NaN, base, {})
  near(metrics.damage.singleTarget, 21 + 3.36)
  near(metrics.damage.multipleMobs, 21 + 3.36, 'melee covers one target, under the pack cap')
  near(metrics.damage.averageDps, 21 + 3.36)
  near(metrics.poison.singleTarget.stacks, .8)
  near(metrics.poison.direct.singleTarget, 21)
  assert.equal(metrics.freezePressure.singleTarget, 0, 'Poison never adds Freeze pressure')
  // Armour reduces the Physical hit, never the Poison, which uses the stored pre-mitigation hit.
  const armoured = calculateArmyMetrics([unit], NaN, { ...base, enemy_armour: 1000 }, {})
  assert.ok(armoured.poison.direct.singleTarget < 21)
  near(armoured.damage.singleTarget - armoured.poison.direct.singleTarget, 3.36)
  // Enemy Chaos resistance mitigates Poison (Chaos damage over time). The default is 0%.
  const resisted = calculateArmyMetrics([unit], NaN, { ...base, enemy_chaos_resistance: 25 }, {})
  near(resisted.damage.singleTarget, 21 + 3.36 * .75)
  assert.throws(() => calculateArmyMetrics([unit], NaN, { ...base, enemy_chaos_resistance: 101 }, {}), /Chaos resistance/)
  // Shock (20% increased damage taken at 50% assumed uptime) multiplies Poison like every hit.
  const wraith = { name: 'Lightning Wraith', count: 1, base_spirit: [1, 1], role: 'test', damage_profile: 'lightning_wraith', effective_level: 8, spectre: true, supports: [] }
  const shocked = { ...base, shock_uptime: .5 }
  const hits = calculateArmyHits([unit, wraith], NaN, shocked, {})
  near(hits[0].poison.mitigation, 1.1)
  const [own] = summarizeHitsByUnit(hits, [unit, wraith])
  near(own.singleTarget, (21 + 3.36) * 1.1)
  near(own.poison.singleTarget, 3.36 * 1.1)
  // Raw basis is before defenses and Shock, as for hits.
  near(summarizeArmyHits(hits.filter(h => h.unit === unit.name), 'raw').singleTarget, 21 + 3.36)
})

test('Chaos and mixed hits: Physical + Chaos scale Poison, Elemental does not, crits weight the expected hit', () => {
  // Chaos only: noncrit mean 20, crit mean 40. stacks = 1 × 0.2 × 4 = 0.8. Poison = 0.16 × (0.9 × 20 + 0.1 × 40) = 3.52.
  const chaos = component(typed(undefined, [10, 30]))
  near(summarizePoison([chaos]).singleTarget.damage, 3.52)
  near(summarizeArmyHits([chaos]).singleTarget, 22 + 3.52, 'Chaos hit DPS plus Poison')
  // Physical [10, 30] + Chaos [10, 30] + Cold 100: Poison basis 40 / 80 → 0.16 × 44 = 7.04. Cold adds hit DPS only.
  const mixed = component(typed([10, 30], [10, 30], [100, 100]))
  const noCold = component(typed([10, 30], [10, 30]))
  near(summarizePoison([mixed]).singleTarget.damage, 7.04)
  near(summarizePoison([noCold]).singleTarget.damage, 7.04)
  near(summarizeArmyHits([mixed]).singleTarget - summarizeArmyHits([noCold]).singleTarget, 110, 'Cold changes hit DPS by 0.9 × 100 + 0.1 × 200')
  // Elemental-only hits create no Poison DPS even with a Poison chance.
  near(summarizePoison([component(typed(undefined, undefined, [100, 100]))]).singleTarget.damage, 0)
  // Without crits the expected basis drops to the noncrit mean (one hit per second at full chance weight).
  const noCrit = { ...chaos, nonCritical: { ...chaos.nonCritical, rate: 1 }, critical: { ...chaos.critical, rate: 0 } }
  near(summarizePoison([noCrit]).singleTarget.damage, .16 * 20)
  // Duration scales stacks while under the cap: the pinned 2 s duration halves this Poison.
  near(summarizePoison([component(typed(undefined, [10, 30]), { duration: 2 })]).singleTarget.damage, 1.76)
  const twoSeconds = calculateArmyMetrics([warrior({ poison: { chance: .2, duration: 2 } })], NaN, base, {})
  near(twoSeconds.damage.singleTarget, 21 + 1.68)
  // Magnitude multiplies per-Poison damage.
  near(calculateArmyMetrics([warrior({ poison: { chance: .2, magnitude: 1.5 } })], NaN, base, {}).damage.singleTarget, 21 + 3.36 * 1.5)
})

test('One Poison per target caps single-target Poison across minions and never scales linearly past it', () => {
  // Per-Poison DPS = 0.2 × 21 = 4.2. Each Warrior applies 0.8 expected stacks.
  for (const [count, single, pack] of [[1, 3.36, 3.36], [3, 4.2, 3 * 3.36], [5, 4.2, 3 * 4.2]]) {
    const metrics = calculateArmyMetrics([warrior({ count, poison: { chance: .2 } })], NaN, base, {})
    near(metrics.damage.singleTarget - 21 * count, single, `single ${count}`)
    near(metrics.damage.multipleMobs - 21 * count, pack, `pack ${count}`)
    near(metrics.damage.averageDps, (metrics.damage.singleTarget + metrics.damage.multipleMobs) / 2)
  }
  // Separate minion groups share the same target cap.
  const split = calculateArmyMetrics([warrior({ count: 2, poison: { chance: .2 } }), { ...warrior({ poison: { chance: .2 } }), name: 'Second Warrior group' }], NaN, base, {})
  near(split.damage.singleTarget - 63, 4.2)
  // A pack-only follow-up never reaches the single target.
  const packOnly = component(typed([10, 30]), {}, { packOnly: true, packTargets: 2 })
  assert.equal(summarizePoison([packOnly]).singleTarget.stacks, 0)
  near(summarizePoison([packOnly]).multipleMobs.stacks, 2 * .8)
  // Per-minion attribution splits the capped total by each source's uncapped share.
  const units = [warrior({ count: 3, poison: { chance: .2 } }), { ...warrior({ poison: { chance: .2 } }), name: 'Second Warrior group' }]
  const byUnit = summarizeHitsByUnit(calculateArmyHits(units, NaN, base, {}), units)
  near(byUnit[0].poison.singleTarget + byUnit[1].poison.singleTarget, 4.2)
  near(byUnit[0].poison.singleTarget, 4.2 * .75)
})

test('Elemental-only and zero-magnitude hits add no Poison stacks and never dilute a real Poison source under the shared cap', () => {
  // Poison chance 1 on a Cold-only hit: no Physical or Chaos basis, so 0 stacks rather than 1 × 1 × 4 × (0.9 + 0.1) = 4.
  const elemental = component(typed(undefined, undefined, [100, 100]), { chance: 1 }, { packTargets: 3 })
  const alone = summarizePoison([elemental])
  for (const key of ['singleTarget', 'multipleMobs']) { assert.equal(alone[key].stacks, 0, key); assert.equal(alone[key].damage, 0, key) }
  assert.equal(summarizePoison([component(typed([10, 30]), { chance: 1, perSecond: 0 })]).singleTarget.stacks, 0, 'zero magnitude adds no stacks')
  // Real Chaos source at chance 1: 4 stacks, per-Poison DPS 0.2 × 22 = 4.4, so capped single target 4.4 and pack 3 × 4.4 over 3 targets.
  const real = component(typed(undefined, [10, 30]), { chance: 1 }, { packTargets: 3 })
  const solo = summarizeArmyHits([real]), paired = summarizeArmyHits([real, elemental])
  near(solo.singleTarget - 22, 4.4)
  near(solo.multipleMobs - 3 * 22, 3 * 4.4)
  near(paired.singleTarget - summarizeArmyHits([elemental]).singleTarget, solo.singleTarget, 'single target is undiluted')
  near(paired.multipleMobs - summarizeArmyHits([elemental]).multipleMobs, solo.multipleMobs, 'pack is undiluted')
  const [ownReal] = summarizeHitsByUnit([real, { ...elemental, unit: 'Cold' }], [{ name: 'Test', count: 1 }, { name: 'Cold', count: 1 }])
  near(ownReal.poison.singleTarget, 4.4)
  near(ownReal.poison.multipleMobs, 3 * 4.4)
})

test('Modeled supports scale Poison through the hit, and speed stops helping once the cap binds', () => {
  const poison = { chance: .2 }
  // Brutality I gains 25% of the hit as extra Physical: [17.5, 32.5], mean 25, so Poison scales by 1.25.
  near(calculateArmyMetrics([warrior({ poison, supports: ['Brutality I'] })], NaN, base, {}).poison.singleTarget.damage, 3.36 * 1.25)
  // Muster multiplies the inflicting hit and therefore Poison.
  near(calculateArmyMetrics([warrior({ poison, supports: ['Muster'], damage_multiplier: 1.14 })], NaN, base, {}).poison.singleTarget.damage, 3.36 * 1.14)
  // Heavy Swing: 35% more Physical, 10% less speed. Under the cap Poison scales by 1.35 × 0.9.
  near(calculateArmyMetrics([warrior({ poison, supports: ['Heavy Swing'] })], NaN, base, {}).damage.singleTarget, (21 + 3.36) * 1.35 * .9)
  // Over the cap (100% chance, 4 stacks) only per-Poison damage matters: 4.2 × 1.35, despite slower attacks.
  const capped = (supports, uptime = 1) => { const m = calculateArmyMetrics([warrior({ poison: { chance: 1 }, supports })], NaN, { ...base, warrior_attack_uptime: uptime }, {}); return m.damage.singleTarget - m.poison.direct.singleTarget }
  near(capped([]), 4.2)
  near(capped(['Heavy Swing']), 4.2 * 1.35)
  // Rapid Attacks I (+15%) and II (+20%) scale Poison under the cap, not once the cap binds.
  near(calculateArmyMetrics([warrior({ poison, supports: ['Rapid Attacks I'] })], NaN, base, {}).poison.singleTarget.damage, 3.36 * 1.15)
  near(capped(['Rapid Attacks I']), 4.2)
  near(calculateArmyMetrics([warrior({ poison, supports: ['Rapid Attacks II'] })], NaN, base, {}).poison.singleTarget.damage, 3.36 * 1.2)
  near(capped(['Rapid Attacks II']), 4.2)
  // Lower firing uptime lowers application rate: it matters below the cap, not above it.
  near(capped([], .5), 4.2)
  near(calculateArmyMetrics([warrior({ poison })], NaN, { ...base, warrior_attack_uptime: .5 }, {}).poison.singleTarget.damage, 1.68)
  // Feeding Frenzy and Frantic Rapid Attacks are not modeled supports, so they are rejected rather than silently scored.
  for (const name of ['Feeding Frenzy', 'Frantic Rapid Attacks']) assert.throws(() => calculateArmyHits([warrior({ poison, supports: [name] })], NaN, base, {}), /Unsupported gem/)
  // Invalid Poison inputs are rejected. Zero chance keeps a component free of Poison.
  for (const bad of [{ chance: 1.5 }, { chance: -1 }, { chance: .5, duration: 0 }, { chance: .5, magnitude: -1 }, { chance: .5, extra: 1 }]) assert.throws(() => calculateArmyHits([warrior({ poison: bad })], NaN, base, {}), /Poison/)
  assert.equal(calculateArmyHits([warrior({ poison: { chance: 0 } })], NaN, base, {})[0].poison, undefined)
})

test('Catalog Poison fields validate and reach generated units', () => {
  const r = structuredClone(research)
  const skill = r.planning_catalog.skills.find(s => s.id === 'warrior')
  skill.poison = { chance: .3, source: 'minion_skills#L79-L114', confidence: 'low', note: 'Synthetic test fixture, not a sourced Warrior Poison chance.' }
  const { snapshot } = prepareMinionComparison(journal, r, {})
  const group = snapshot.groups.find(g => g.id === 'warrior')
  assert.deepEqual(unitFor(group, { group: 'warrior', count: 2, supports: [] }).poison, { chance: .3 })
  for (const bad of [{ ...skill.poison, chance: 0 }, { ...skill.poison, chance: 2 }, { ...skill.poison, source: 'nowhere#L1' }, { ...skill.poison, note: '' }, { ...skill.poison, duration_seconds: -1 }, { ...skill.poison, extra: true }]) {
    const broken = structuredClone(r)
    broken.planning_catalog.skills.find(s => s.id === 'warrior').poison = bad
    assert.throws(() => normalizeMinionPlanning(journal, broken), /Poison|catalog source/)
  }
  const cleric = structuredClone(r)
  cleric.planning_catalog.skills.find(s => s.id === 'cleric').poison = skill.poison
  assert.throws(() => normalizeMinionPlanning(journal, cleric), /Poison requires a modeled hit/)
})

test('Exact search with shared-cap Poison matches independent exhaustive enumeration in regular and Muster contexts', () => {
  const r = structuredClone(research), names = ['warrior', 'reaver', 'sniper', 'storm-mage']
  // Synthetic Poison chances, not sourced game values: two Poison groups share each target's cap, Sniper has none.
  r.planning_catalog.skills.find(s => s.id === 'warrior').poison = { chance: .3, source: 'minion_skills#L79-L114', confidence: 'low', note: 'Synthetic test fixture.' }
  r.planning_catalog.skills.find(s => s.id === 'reaver').poison = { chance: 1, source: 'minion_skills#L79-L114', confidence: 'low', note: 'Synthetic test fixture.' }
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Brutality I', 'Heavy Swing', 'Muster'].includes(s.name))
  // Storm Mage has a native Lightning hit, so 50% Shock uptime multiplies every hit and Poison by 1.1 when present.
  const max = { warrior: 4, reaver: 2, sniper: 2, 'storm-mage': 1 }, cost = { warrior: 2, reaver: 5, sniper: 4, 'storm-mage': 3 }
  for (const s of r.planning_catalog.skills) s.max_count = max[s.id] ?? 1
  const spirit = 17
  const overrides = { require_full_supports: false, spirit, effective_level: 14, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: names.includes(s.id), ...(names.includes(s.id) ? { base_spirit: [cost[s.id], cost[s.id]] } : {}) }])) }
  const { snapshot, assumptions: a } = prepareMinionComparison(journal, r, { overrides, damageOverrides: { shock_uptime: .5 } })
  const subsets = values => values.reduce((rows, value) => [...rows, ...rows.map(row => [...row, value])], [[]])
  const key = allocations => JSON.stringify(allocations.map(x => [x.group, x.count, [...x.supports].sort()]).sort())
  let capBinds = 0, shocked = 0
  for (const muster of [false, true]) {
    const evaluate = muster ? evaluateMusterCandidate : evaluateMinionCandidate
    const expected = []
    for (let w = 0; w <= max.warrior; w++) for (let rv = 0; rv <= max.reaver; rv++) for (let sn = 0; sn <= max.sniper; sn++) for (let sm = 0; sm <= max['storm-mage']; sm++) {
      if (w * cost.warrior + rv * cost.reaver + sn * cost.sniper + sm * cost['storm-mage'] > spirit) continue
      const groups = [['reaver', rv], ['sniper', sn], ['storm-mage', sm], ['warrior', w]].filter(([, count]) => count)
      const loadouts = id => subsets(r.planning_catalog.supports.filter(s => s.compatible_groups.includes(id) && (muster || s.name !== 'Muster')).map(s => s.name))
      const visit = (i, allocations) => {
        if (i === groups.length) {
          const evaluated = evaluate(snapshot, a, allocations)
          assert.ok(evaluated.candidate, evaluated.reasons?.join(', '))
          const c = evaluated.candidate
          // Independent check: the search's recombined metrics equal the direct army calculator.
          const direct = calculateArmyMetrics(c.units, 1, a, {})
          for (const k of ['singleTarget', 'multipleMobs', 'averageDps']) near(c.metrics.damage[k], direct.damage[k], `${key(allocations)} ${k}`)
          const linear = c.units.reduce((sum, u) => sum + calculateArmyMetrics([{ ...u, count: 1 }], 1, a, {}).damage.singleTarget * u.count, 0)
          if (direct.poison && c.metrics.damage.singleTarget < linear * (1 - 1e-9)) capBinds++
          if (direct.poison && calculateArmyHits(c.units, 1, a, {}).some(h => h.poison && h.poison.mitigation > 1)) shocked++
          expected.push(c)
          return
        }
        const [group, count] = groups[i]
        for (const supports of loadouts(group)) visit(i + 1, [...allocations, { group, count, supports }])
      }
      visit(0, [])
    }
    const result = muster ? searchMusterMinions(snapshot, a) : searchRegularMinions(snapshot, a)
    assert.deepEqual(new Set(result.candidates.map(c => key(c.allocations))), new Set(expected.map(c => key(c.allocations))))
    for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) for (const variants of [false, true]) {
      const label = `muster=${muster} metric=${metric} variants=${variants}`
      const oracle = rankMinionCandidates(consume => expected.forEach(consume), metric, variants, a)
      const regular = createMinionRankingSearch(snapshot, a, metric, !variants)
      const withMuster = createMusterRankingSearch(snapshot, a, undefined, metric, !variants)
      const producer = (consume, canImprove, reference) => muster ? withMuster(consume, undefined, canImprove, reference ? undefined : metric, reference) : regular({}, consume, undefined, canImprove, reference ? undefined : metric, reference)
      const ranked = rankMinionCandidates(producer, metric, variants, a)
      assert.deepEqual(ranked.reference, oracle.reference, label)
      assert.deepEqual(ranked.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id), label)
      ranked.rows.forEach((row, i) => near(row.fitScore, oracle.rows[i].fitScore, label))
      assert.ok(oracle.rows.some(row => row.candidate.allocations.some(x => x.group !== 'sniper')), label)
    }
    if (muster) {
      const publicResult = compareMinionOptions(journal, r, { overrides, metric: 'singleTarget' })
      const oracle = rankMinionCandidates(consume => expected.forEach(consume), 'singleTarget', false, a)
      assert.deepEqual(publicResult.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id))
      const poisoned = publicResult.rows.find(row => row.unitBreakdowns.some(u => u.poison))
      assert.ok(poisoned, 'A ranked row surfaces Poison attribution')
      const index = poisoned.unitBreakdowns.findIndex(u => u.poison)
      assert.match(attributionLine(poisoned, index, 'singleTarget'), /Poison included: boss \d/)
      assert.ok(poisoned.hitComponents.some(h => h.poison))
    }
  }
  assert.ok(capBinds > 0, 'The domain must include armies where the shared cap binds')
  assert.ok(shocked > 0, 'The domain must include Shocked Poison armies')
})

test('Reference search keeps every Poison loadout when the per-loadout best loses the army maximum', () => {
  // Brutality I raises Poison more than Fire Attunement, which raises hits more. Both halve Cold, so Freeze and
  // durability ties keep Brutality as the per-copy best too. One copy can favour Brutality,
  // while two copies share one capped Poison and favour Fire Attunement. Find such a Cold input, then compare.
  const r = structuredClone(research)
  r.planning_catalog.skills.find(s => s.id === 'reaver').poison = { chance: 1, source: 'minion_skills#L79-L114', confidence: 'low', note: 'Synthetic test fixture.' }
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Brutality I', 'Fire Attunement'].includes(s.name))
  for (const s of r.planning_catalog.skills) s.max_count = s.id === 'reaver' ? 2 : 1
  const overrides = { require_full_supports: false, spirit: 10, max_support_gems: 1, effective_level: 14, bones_of_ullr_efficiency_percent: 0, groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'reaver', ...(s.id === 'reaver' ? { base_spirit: [5, 5] } : {}) }])) }
  let flipped = 0
  for (let cold = 0; cold <= 200; cold += 5) {
    const { snapshot, assumptions: a } = prepareMinionComparison(journal, r, { overrides, damageOverrides: { added_attack_cold: [cold, cold] } })
    const value = (count, supports) => evaluateMinionCandidate(snapshot, a, [{ group: 'reaver', count, supports }]).candidate.metrics.damage.singleTarget
    if (!(value(1, ['Brutality I']) > value(1, ['Fire Attunement']) && value(2, ['Fire Attunement']) > Math.max(value(2, ['Brutality I']), value(2, [])))) continue
    flipped++
    const expected = [evaluateMinionCandidate(snapshot, a, []).candidate]
    for (const count of [1, 2]) for (const supports of [[], ['Brutality I'], ['Fire Attunement']]) expected.push(evaluateMinionCandidate(snapshot, a, [{ group: 'reaver', count, supports }]).candidate)
    const oracle = rankMinionCandidates(consume => expected.forEach(consume), 'singleTarget', true, a)
    assert.equal(oracle.reference.damage, value(2, ['Fire Attunement']), 'The army maximum uses the loadout that loses per copy')
    const search = createMinionRankingSearch(snapshot, a, 'singleTarget', false)
    const ranked = rankMinionCandidates((consume, canImprove, reference) => search({}, consume, undefined, canImprove, reference ? undefined : 'singleTarget', reference), 'singleTarget', true, a)
    assert.equal(ranked.reference.damage, oracle.reference.damage, `cold ${cold}`)
    assert.deepEqual(ranked.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id), `cold ${cold}`)
  }
  assert.ok(flipped > 0, 'Some Cold input must flip the per-copy and army orderings')
})

test('Only opt-in Ravenous Swarm carries sourced Poison in the 21-minion catalog; default rankings stay Poison-free', () => {
  assert.equal(research.planning_catalog.skills.length, 21)
  assert.deepEqual(research.planning_catalog.skills.filter(s => s.poison !== undefined).map(s => s.id), ['ravenous-swarm'], 'Only Ravenous Swarm has a sourced Poison chance')
  const { snapshot, assumptions } = prepareMinionComparison(journal, research, { overrides: { effective_level: 20 } })
  for (const g of snapshot.groups) {
    const unit = unitFor(g, { group: g.id, count: 1, supports: [] })
    if (g.id === 'ravenous-swarm') {
      assert.deepEqual(unit.poison, { chance: 1 })
      const metrics = calculateArmyMetrics([unit], 1, assumptions, {})
      assert.ok(metrics.poison && metrics.poison.singleTarget.stacks > 0)
      continue
    }
    assert.equal(Object.hasOwn(unit, 'poison'), false, g.id)
    const metrics = calculateArmyMetrics([unit], 1, assumptions, {})
    assert.deepEqual(Object.keys(metrics), ['damage', 'freezePressure', 'durability'], g.id)
    assert.ok(calculateArmyHits([unit], 1, assumptions, {}).every(h => !Object.hasOwn(h, 'poison') && !Object.hasOwn(h.nonCritical.raw, 'chaos')), g.id)
  }
  for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) {
    const result = compareMinionOptions(journal, research, { metric, overrides: { effective_level: 20 } })
    assert.ok(result.rows.length > 0)
    for (const row of result.rows) {
      assert.deepEqual(Object.keys(row.candidate.metrics), ['damage', 'freezePressure', 'durability'])
      assert.ok(row.unitBreakdowns.every(u => !Object.hasOwn(u, 'poison') && Object.keys(u.damage).join() === 'singleTarget,multipleMobs,averageDps'))
      row.candidate.allocations.forEach((_, i) => assert.doesNotMatch(attributionLine(row, i, metric), /Poison/))
      assert.ok(row.hitComponents.every(h => !Object.hasOwn(h, 'poison')))
    }
  }
})
