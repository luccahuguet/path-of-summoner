import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyMetrics } from './src/minion-budget.ts'
import { compareMinionOptions, comparisonCaseLabels, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, searchMusterMinions } from './src/minion-muster.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { createDefaultPlanningJournal, defaultPublicJournal } from './src/minion-planning.ts'
import { createTestJournal } from './test-fixtures.mjs'
import { assumptionPool, exhaustiveMuster } from './oracle-pool.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const subsets = values => values.reduce((rows, value) => [...rows, ...rows.map(row => [...row, value])], [[]])
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)
const key = rows => JSON.stringify(rows.filter(a => a.count > 0).map(a => [a.group, a.count, [...a.supports].sort()]).sort())
const composition = rows => JSON.stringify(rows.filter(a => a.count > 0).map(a => [a.group, a.count]).sort())

// Independent score oracle: pressure reaches threshold at threshold / (2.1 × pressure).
// Ordinary pack monsters use their own base-Poise threshold when one is set.
function timelyControl(metrics, assumptions, metric) {
  const score = (key, targets, threshold) => {
    const pressure = metrics.freezePressure[key] / targets, dps = metrics.damage[key] / targets
    if (!pressure || threshold === undefined) return 0
    const horizon = Math.min(assumptions.freeze_window ?? 5, assumptions.enemy_life !== undefined && dps ? assumptions.enemy_life / dps : Infinity)
    return Math.min(100, Math.max(0, 200 - 200 * threshold / (2.1 * pressure * horizon)))
  }
  const boss = score('singleTarget', 1, assumptions.freeze_threshold), pack = score('multipleMobs', assumptions.pack_targets, assumptions.pack_freeze_threshold ?? assumptions.freeze_threshold)
  return metric === 'averageDps' ? (boss + pack) / 2 : metric === 'singleTarget' ? boss : pack
}

function fixture(names = ['warrior', 'frost-mage', 'frost-wraith', 'lightning-wraith'], supports = ['Cold Attunement', 'Rapid Casting I', 'Muster']) {
  const b = structuredClone(journal), r = structuredClone(research)
  delete b.selected_minion_setup
  b.character = { ...b.character, spirit: 5, strength: 100, dexterity: 100, intelligence: 20 }
  b.reservation.bones_of_ullr_efficiency_percent = 0
  b.equipment.sceptre.granted_skill = 'Level 1 Skeletal Warrior Minion'
  b.current_minions = { ...b.current_minions, skeletal_warriors: 1, free_warriors_from_sceptre: 1, warrior_effective_level: 1, warrior_supports: [], skeletal_frost_mages: { ...b.current_minions.skeletal_frost_mages, count: 1, effective_level: 1, quality: 0, supports: supports.filter(n => ['Cold Attunement', 'Rapid Casting I'].includes(n)) } }
  b.skills.bind_spectre.supports = []; b.skills.skeletal_reaver.supports = []; b.skills.infernal_hound.supports = []
  b.skills.uncut_skill_gems = []
  b.skills.uncut_support_gems = [{ tier: 1, count: 1, use_confirmed: false }, { tier: 3, count: 1, use_confirmed: false }]
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => supports.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = Math.min(skill.max_count, 2)
  const overrides = { require_full_supports: false, quality: 0, target: { armour: 0, cold_resistance: 0, fire_resistance: 0, lightning_resistance: 0 }, purchases: { 'Bind Spectre': 1 }, groups: Object.fromEntries(r.planning_catalog.skills.map(skill => [skill.id, names.includes(skill.id) ? { effective_level: 1, base_spirit: [2, 2] } : { summoned: false }])) }
  return { b, r, overrides }
}

test('engraving eligibility governs fixed validation, Muster, exact maxima and both top-ten modes', () => {
  const thresholds = { sniper: 1, warrior: 1, hound: 1, arsonist: 3, 'frost-mage': 5, 'frost-wraith': 7, 'lightning-wraith': 7, reaver: 9, 'storm-mage': 11, brute: 13 }
  const f = fixture(Object.keys(thresholds), ['Meat Shield I', 'Muster'])
  f.overrides.spirit = 3
  // Engraving 14 unlocks every catalog group, including Rhoa Companion.
  f.overrides.effective_level = 14
  f.overrides.groups.hound = { effective_level: 1, summoned: true, base_spirit: [0, 0] }
  const all = prepareMinionComparison(f.b, f.r, { overrides: f.overrides }).snapshot
  assert.ok(all.groups.every(g => g.eligible))
  for (const common of [1, 3, 5, 7, 9, 11, 13]) {
    const options = { overrides: { ...f.overrides, effective_level: common, gem_level_bonus: 1 } }
    const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, options)
    // Independently restrict the fully unlocked fixture by acquisition thresholds.
    const expected = structuredClone(all)
    expected.groups = expected.groups.filter(g => thresholds[g.id] <= common)
    expected.eligibleGroups = expected.groups
    const exhaustive = searchMusterMinions(expected, assumptions)
    for (const g of snapshot.groups) if (thresholds[g.id] > common) {
      const proposal = evaluateMusterCandidate(snapshot, assumptions, [{ group: g.id, count: 1, supports: ['Muster'] }])
      assert.equal(proposal.candidate, null)
      assert.ok(proposal.reasons.some(r => r.includes(g.id)))
    }
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const includeSupportVariants of [false, true]) {
      const oracle = rankMinionCandidates(consume => exhaustive.candidates.forEach(consume), metric, includeSupportVariants, assumptions)
      const result = compareMinionOptions(f.b, f.r, { ...options, metric, includeSupportVariants })
      assert.deepEqual(result.reference, oracle.reference)
      assert.deepEqual(result.rows.map(r => r.candidate.id), oracle.rows.map(r => r.candidate.id))
      for (const row of result.rows) {
        assert.ok(row.candidate.allocations.every(a => thresholds[a.group] <= common))
        assert.deepEqual(new Set(row.candidate.revivingTypes), new Set(row.candidate.allocations.map(a => all.groups.find(g => g.id === a.group).revivingType)))
      }
    }
  }
  for (const selectedCase of Object.keys(comparisonCaseLabels)) {
    const { snapshot } = prepareMinionComparison(journal, research, { case: selectedCase, overrides: { effective_level: 5, gem_level_bonus: 2 }, damageOverrides: { spectre_effective_level: 10 } })
    assert.equal(snapshot.groups.find(g => g.id === 'frost-wraith').eligible, false)
    assert.equal(snapshot.groups.find(g => g.id === 'reaver').eligible, false)
  }
})

test('higher-level regular and Muster bounds preserve exhaustive references and both top-ten modes', () => {
  for (const [level, names] of [[11, ['sniper', 'warrior', 'frost-mage']], [13, ['frost-wraith', 'lightning-wraith']], [16, ['arsonist', 'reaver']], [20, ['hound', 'frost-mage', 'lightning-wraith']], [11, ['storm-mage', 'warrior']], [20, ['storm-mage', 'lightning-wraith']], [13, ['brute', 'warrior']], [20, ['brute', 'storm-mage']]]) {
    const f = fixture(names, ['Cold Attunement', 'Meat Shield I', 'Muster', ...(names.includes('storm-mage') || names.includes('brute') ? ['Brutality I'] : []), ...(names.includes('brute') ? ['Heavy Swing', 'Heft'] : [])])
    f.overrides.effective_level = level
    f.overrides.quality = 20
    f.overrides.target = { level: 85, armour: 500, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30, life: 3000 }
    if (level === 20 && names.includes('storm-mage')) f.overrides.combat = { pack_formation: 'spread' }
    for (const id of names) Object.assign(f.overrides.groups[id], { effective_level: level, ...(id === 'hound' ? { summoned: true, base_spirit: [0, 0] } : {}) })
    const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
    for (const muster of [false, true]) {
      const exhaustive = (muster ? searchMusterMinions : searchRegularMinions)(snapshot, assumptions).candidates
      for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const variants of [false, true]) {
        const visit = muster ? createMusterRankingSearch(snapshot, assumptions, undefined, metric, !variants) : createMinionRankingSearch(snapshot, assumptions, metric, !variants)
        const expected = rankMinionCandidates(consume => exhaustive.forEach(consume), metric, variants, assumptions)
        const actual = rankMinionCandidates((consume, canImprove, reference) => muster ? visit(consume, undefined, canImprove, reference ? undefined : metric, reference) : visit({}, consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, assumptions)
        assert.deepEqual(actual.reference, expected.reference)
        assert.deepEqual(actual.rows, expected.rows)
        if (muster) {
          const publicResult = compareMinionOptions(f.b, f.r, { overrides: f.overrides, metric, includeSupportVariants: variants })
          assert.deepEqual(publicResult.reference, expected.reference)
          assert.deepEqual(publicResult.rows.map(({ utilitySupports, firstFreeze, freezeControl, hitComponents, unitBreakdowns, rawDamage, capacity, ...row }) => row), expected.rows)
        }
      }
    }
  }
})

test('disabling Storm Mage preserves the preceding catalog references and ranked identities', () => {
  const f = fixture(['warrior', 'frost-mage', 'lightning-wraith'], ['Cold Attunement', 'Rapid Casting I', 'Muster'])
  f.overrides.effective_level = 11
  const preceding = structuredClone(f.r), priorInputs = structuredClone(f.overrides)
  preceding.planning_catalog.skills = preceding.planning_catalog.skills.filter(s => s.id !== 'storm-mage')
  for (const support of preceding.planning_catalog.supports) support.compatible_groups = support.compatible_groups.filter(id => id !== 'storm-mage')
  delete priorInputs.groups['storm-mage']
  for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const includeSupportVariants of [false, true]) {
    const before = compareMinionOptions(f.b, preceding, { metric, includeSupportVariants, overrides: priorInputs })
    const after = compareMinionOptions(f.b, f.r, { metric, includeSupportVariants, overrides: f.overrides })
    assert.deepEqual(after.reference, before.reference)
    assert.deepEqual(after.rows, before.rows)
  }
})

test('disabling Brute preserves the preceding catalog references and ranked identities', () => {
  const f = fixture(['warrior', 'frost-mage', 'lightning-wraith'], ['Cold Attunement', 'Rapid Casting I', 'Muster'])
  f.overrides.effective_level = 13
  const preceding = structuredClone(f.r), priorInputs = structuredClone(f.overrides)
  preceding.planning_catalog.skills = preceding.planning_catalog.skills.filter(s => s.id !== 'brute')
  for (const support of preceding.planning_catalog.supports) support.compatible_groups = support.compatible_groups.filter(id => id !== 'brute')
  delete priorInputs.groups['brute']
  for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const includeSupportVariants of [false, true]) {
    const before = compareMinionOptions(f.b, preceding, { metric, includeSupportVariants, overrides: priorInputs })
    const after = compareMinionOptions(f.b, f.r, { metric, includeSupportVariants, overrides: f.overrides })
    assert.deepEqual(after.reference, before.reference)
    assert.deepEqual(after.rows, before.rows)
  }
})

test('coverage supports compete for four slots and exact ranks match independent pack arithmetic', () => {
  const f = fixture(['warrior', 'frost-mage'], ['Cold Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Meat Shield I', 'Pierce I', 'Magnified Area I', 'Multishot II', 'Muster'])
  f.overrides.effective_level = 10
  for (const id of ['warrior', 'frost-mage']) delete f.overrides.groups[id].effective_level
  for (const [formation, targets, followthrough] of [['ideal', 1, true], ['compact', 3, false], ['spread', 7, true]]) {
    const options = { overrides: { ...f.overrides, target: { armour: 0, cold_resistance: 25, fire_resistance: 0, lightning_resistance: 0, freeze_threshold: 210, life: 300 }, combat: { pack_formation: formation, pack_targets: targets, pierce_followthrough: followthrough } } }
    const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, options)
    const names = id => f.r.planning_catalog.supports.filter(s => s.compatible_groups.includes(id)).map(s => s.name)
    const expected = []
    for (let warrior = assumptions.enemy_life === undefined ? 1 : 0; warrior <= 2; warrior++) for (let mage = 0; mage <= 2; mage++) {
      if (Math.max(0, warrior - 1) * 2 + mage * 2 > 5) continue
      for (const ws of warrior ? subsets(names('warrior')).filter(s => s.length <= 4) : [[]]) for (const ms of mage ? subsets(names('frost-mage')).filter(s => s.length <= 4) : [[]]) {
        const allocations = [...(warrior ? [{ group: 'warrior', count: warrior, supports: ws }] : []), ...(mage ? [{ group: 'frost-mage', count: mage, supports: ms }] : [])]
        let boss = 0, pack = 0, coldBoss = 0, coldPack = 0, capacity = 0
        for (const a of allocations) {
          const has = name => a.supports.includes(name), melee = a.group === 'warrior'
          const multiplier = (has('Muster') ? 1 + .07 * allocations.length : 1) * (has('Meat Shield I') ? .65 : 1) * (has('Controlled Destruction') ? 1.3 : 1) * (has('Multishot II') ? .75 : 1)
          const rate = (melee ? .5 : .8) * (has('Rapid Casting I') ? 1.15 : 1) * (has('Multishot II') ? .8 : 1) * a.count
          const primary = Math.min(targets, has('Multishot II') ? 3 : 1)
          const impact = has('Magnified Area I') ? .9 : .8
          const area = formation === 'ideal' ? targets : primary + (targets - primary) * Math.min(1, impact ** 2 / (formation === 'compact' ? 1 : 9))
          const pierced = followthrough && has('Pierce I') ? Math.min(primary, targets - primary) : 0
          // Pinned level-10 means and native crit chances, independent of calculator hits.
          const components = melee ? [[34.5, 0, .05, 1, 1]] : [[0, 45, .11, primary + .8 * pierced, 2], [0, 36, .23, area, 2]]
          for (const [physical, cold, crit, coverage, buildup] of components) {
            const coldHit = (cold + (has('Cold Attunement') ? (physical + cold) * .25 : 0)) * .75
            const factor = multiplier * rate * (1 + (has('Controlled Destruction') ? 0 : crit))
            boss += (physical + coldHit) * factor
            pack += (physical + coldHit) * factor * coverage
            coldBoss += coldHit * factor * buildup
            coldPack += coldHit * factor * buildup * coverage
          }
          capacity += (melee ? 779 : 469) * a.count / (has('Meat Shield I') ? .65 : 1)
        }
        const metrics = { damage: { singleTarget: boss, multipleMobs: pack, averageDps: (boss + pack) / 2 }, freezePressure: { singleTarget: coldBoss, multipleMobs: coldPack, averageDps: (coldBoss + coldPack) / 2 }, durability: capacity }
        const { candidate, reasons } = evaluateMusterCandidate(snapshot, assumptions, allocations)
        assert.ok(candidate, reasons?.join(', '))
        for (const scope of ['damage', 'freezePressure']) for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) near(candidate.metrics[scope][metric], metrics[scope][metric])
        near(candidate.metrics.durability, capacity)
        expected.push({ ...candidate, metrics })
      }
    }
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const includeSupportVariants of [false, true]) {
      const oracle = rankMinionCandidates(consume => expected.forEach(consume), metric, includeSupportVariants, assumptions)
      const actual = compareMinionOptions(f.b, f.r, { ...options, metric, includeSupportVariants })
      for (const field of ['damage', 'durability', 'freezePressure']) near(actual.reference[field], oracle.reference[field])
      assert.deepEqual(actual.rows.map(r => r.candidate.id), oracle.rows.map(r => r.candidate.id), `${formation}/${metric}/${includeSupportVariants}`)
      actual.rows.forEach((row, i) => near(row.fitScore, oracle.rows[i].fitScore))
      for (const row of actual.rows) {
        assert.ok(row.candidate.allocations.every(a => a.supports.length <= 4))
        assert.ok(row.utilitySupports.every(s => !['Pierce I', 'Magnified Area I'].includes(s.name)))
      }
    }
  }
})

test('Physical support combinations match independent exhaustive metrics, maxima and both top-ten modes', () => {
  const pool = ['Heavy Swing', 'Heft', 'Brutality I', 'Cold Attunement', 'Meat Shield I', 'Muster']
  // Without Attunement every Wraith has zero Cold; reference ties must still preserve army Shock.
  for (const [other, names] of [['arsonist', pool], ['sniper', pool], ['lightning-wraith', pool], ['lightning-wraith', pool.filter(s => s !== 'Cold Attunement')]]) {
    const f = fixture(['warrior', other], names)
    f.b.character.spirit = 6
    f.r.planning_catalog.skills.find(s => s.id === 'warrior').max_count = 3
    f.b.character.strength = f.b.character.dexterity = f.b.character.intelligence = 0
    f.b.skills.uncut_support_gems = []
    for (const id of ['warrior', other]) f.overrides.groups[id].effective_level = 10
    const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
    const exhaustive = []
    const loadouts = group => subsets(names.filter(name => group === 'warrior' || name !== 'Heavy Swing')).filter(s => s.length <= 4)
    // Free sceptre Warrior is always included in partial-support mode (pos-p4iu).
    for (let w = 1; w <= 3; w++) for (let o = 0; o <= 2; o++) {
      if (Math.max(0, w - 1) * 2 + o * 2 > 6) continue
      for (const ws of w ? loadouts('warrior') : [[]]) for (const os of o ? loadouts(other) : [[]]) {
        const allocations = [{ group: 'warrior', count: w, supports: ws }, { group: other, count: o, supports: os }].filter(a => a.count)
        let single = 0, pack = 0, coldSingle = 0, coldPack = 0, durability = 0
        // Independently use pinned actor-20 endpoints/pools; conversion and elemental
        // gains use base damage, while Heft changes only the final Physical maximum.
        for (const { group, count, supports } of allocations) {
          const has = name => supports.includes(name)
          const melee = group === 'warrior', arsonist = group === 'arsonist', sniper = group === 'sniper'
          const minP = melee ? 24 : arsonist ? 7.2 : sniper ? 40 : 0
          const maxP = melee ? 45 : arsonist ? 13.5 : sniper ? 74 : 0
          const minF = arsonist ? 16.8 : 0, maxF = arsonist ? 31.5 : 0
          // Lightning Wraith base endpoints 39–117 use the derived 1.0 Spectre spell multiplier 1.25 (pre-1.0: 1.69).
          const minL = melee || arsonist || sniper ? 0 : 39 * 1.25, maxL = melee || arsonist || sniper ? 0 : 117 * 1.25
          const minTotal = minP + minF + minL, maxTotal = maxP + maxF + maxL, total = (minTotal + maxTotal) / 2
          let physMin = minP + (has('Brutality I') ? minTotal * .25 : 0)
          let physMax = (maxP + (has('Brutality I') ? maxTotal * .25 : 0)) * (has('Heft') ? 1.3 : 1)
          let physical = (physMin + physMax) / 2 * (has('Heavy Swing') ? 1.35 : 1)
          let cold = has('Cold Attunement') ? total * .25 : 0
          let fire = (minF + maxF) / 2 * (has('Cold Attunement') ? .5 : 1)
          let lightning = (minL + maxL) / 2 * (has('Cold Attunement') ? .5 : 1)
          if (has('Brutality I')) { cold *= .5; fire *= .5; lightning *= .5 }
          const rate = (melee || arsonist || sniper ? 1.05 : 1.06) * (melee ? .5 : sniper ? 1 / 1.5 : 1 / (arsonist ? 1 : 1.5))
            * (has('Heavy Swing') ? .9 : 1) * (has('Meat Shield I') ? .65 : 1)
            * (has('Muster') ? 1 + .07 * allocations.length : 1) * count
          const targets = melee || sniper ? 1 : 3
          single += (physical + cold + fire + lightning) * rate
          pack += (physical + cold + fire + lightning) * rate * targets
          coldSingle += cold * rate
          coldPack += cold * rate * targets
          durability += (melee ? 779 : arsonist || sniper ? 487 : 1417) * count / (has('Meat Shield I') ? .65 : 1)
        }
        const shock = other === 'lightning-wraith' && o > 0 ? 1.1 : 1
        const metrics = {
          damage: { singleTarget: single * shock, multipleMobs: pack * shock, averageDps: (single + pack) / 2 * shock },
          freezePressure: { singleTarget: coldSingle * shock, multipleMobs: coldPack * shock, averageDps: (coldSingle + coldPack) / 2 * shock },
          durability,
        }
        const { candidate, reasons } = evaluateMusterCandidate(snapshot, assumptions, allocations)
        assert.ok(candidate, reasons?.join(', '))
        for (const scope of ['damage', 'freezePressure']) for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) near(candidate.metrics[scope][metric], metrics[scope][metric])
        near(candidate.metrics.durability, durability)
        exhaustive.push({ ...candidate, metrics })
      }
    }
    for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) {
      const reference = { damage: 0, freezePressure: 0, durability: 0 }
      for (const c of exhaustive) {
        reference.damage = Math.max(reference.damage, c.metrics.damage[metric])
        reference.freezePressure = Math.max(reference.freezePressure, c.metrics.freezePressure[metric])
        reference.durability = Math.max(reference.durability, c.metrics.durability)
      }
      const scored = exhaustive.map(candidate => {
        const ratio = (value, max) => max ? Math.min(100, 100 * value / max) : 0
        const dpsScore = ratio(candidate.metrics.damage[metric], reference.damage)
        const durabilityScore = ratio(candidate.metrics.durability, reference.durability)
        const controlScore = timelyControl(candidate.metrics, assumptions, metric)
        const protectionScore = (durabilityScore + controlScore) / 2
        return { candidate, dpsScore, durabilityScore, controlScore, protectionScore, safetyScore: (2 * protectionScore + dpsScore) / 3, fitScore: (6 * dpsScore + 4 * protectionScore) / 10 }
      }).sort((a, b) => b.fitScore - a.fitScore || b.protectionScore - a.protectionScore || a.candidate.allocations.reduce((n, row) => n + row.supports.length, 0) - b.candidate.allocations.reduce((n, row) => n + row.supports.length, 0) || (a.candidate.id < b.candidate.id ? -1 : a.candidate.id > b.candidate.id ? 1 : 0))
      for (const includeSupportVariants of [false, true]) {
        const seen = new Set()
        const expected = scored.filter(row => {
          const identity = includeSupportVariants ? row.candidate.id : composition(row.candidate.allocations)
          if (seen.has(identity)) return false
          seen.add(identity); return true
        }).slice(0, 10)
        const actual = compareMinionOptions(f.b, f.r, { overrides: f.overrides, metric, includeSupportVariants })
        for (const scope of Object.keys(reference)) near(actual.reference[scope], reference[scope])
        assert.equal(actual.rows.length, includeSupportVariants ? 10 : 8)
        assert.deepEqual(actual.rows.map(r => r.candidate.id), expected.map(r => r.candidate.id), `${other}/${metric}/${includeSupportVariants}`)
        for (const [index, row] of actual.rows.entries()) {
          for (const scope of ['damage', 'freezePressure']) for (const component of ['singleTarget', 'multipleMobs', 'averageDps']) near(row.candidate.metrics[scope][component], expected[index].candidate.metrics[scope][component])
          near(row.candidate.metrics.durability, expected[index].candidate.metrics.durability)
          assert.deepEqual(row.candidate.scenario, expected[index].candidate.scenario)
          for (const field of ['dpsScore', 'durabilityScore', 'controlScore', 'protectionScore', 'safetyScore', 'fitScore']) near(row[field], expected[index][field])
        }
        assert.ok(actual.statistics.prunedBranches > 0)
      }
    }
  }
})

test('numeric search preserves exhaustive metric opportunities and adds legal utility only after ranking', () => {
  const f = fixture(['warrior', 'frost-mage'], ['Cold Attunement', 'Rapid Casting I', 'Meat Shield I', 'Muster', 'Deep Freeze', 'Elemental Army'])
  f.b.current_minions.warrior_supports = ['Meat Shield I']
  f.b.current_minions.skeletal_frost_mages.supports = ['Cold Attunement', 'Rapid Casting I', 'Deep Freeze']
  f.b.skills.bind_spectre.supports = ['Elemental Army']
  const before = structuredClone(f)
  const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
  const numeric = snapshot.catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
  const coreAllocations = candidate => candidate.allocations.map(a => ({ ...a, supports: a.supports.filter(name => numeric.includes(name)) }))
  const full = searchMusterMinions(snapshot, assumptions).candidates
  const cores = searchMusterMinions(snapshot, assumptions, undefined, undefined, numeric).candidates
  const projections = new Map(full.map(candidate => [key(coreAllocations(candidate)), candidate.metrics]))
  assert.deepEqual(new Set(cores.map(c => key(c.allocations))), new Set(projections.keys()))
  for (const candidate of full) assert.deepEqual(evaluateMusterCandidate(snapshot, assumptions, coreAllocations(candidate)).candidate.metrics, candidate.metrics)
  for (const candidate of cores) assert.deepEqual(candidate.metrics, projections.get(key(candidate.allocations)))
  const exhaustive = rankMinionCandidates(consume => full.forEach(consume), 'averageDps', false, assumptions)
  const expected = rankMinionCandidates(consume => cores.forEach(consume), 'averageDps', false, assumptions)
  const actual = compareMinionOptions(f.b, f.r, { overrides: f.overrides })
  assert.deepEqual(actual.reference, exhaustive.reference)
  assert.deepEqual(actual.reference, expected.reference)
  assert.ok(actual.statistics.countVectors <= cores.length)
  assert.ok(cores.length < full.length, 'Utility variants do not enter either numeric pass')
  assert.deepEqual(actual.rows.map(row => evaluateMusterCandidate(snapshot, assumptions, coreAllocations(row.candidate)).candidate.id), expected.rows.map(row => row.candidate.id))
  assert.ok(actual.rows.some(row => row.utilitySupports.length))
  const sparse = fixture(['frost-mage'], ['Cold Attunement'])
  assert.ok(compareMinionOptions(sparse.b, sparse.r, { overrides: sparse.overrides }).rows.some(row => row.candidate.allocations.some(a => a.supports.length < 4)), 'Unfillable slots remain empty')
  for (const [i, row] of actual.rows.entries()) {
    assert.deepEqual(row.candidate.metrics, expected.rows[i].candidate.metrics)
    assert.equal(row.fitScore, expected.rows[i].fitScore)
    assert.deepEqual(evaluateMusterCandidate(snapshot, assumptions, row.candidate.allocations).candidate, row.candidate)
    assert.deepEqual(row.utilitySupports.map(s => [s.group, s.name]).sort(), row.candidate.allocations.flatMap(a => a.supports.filter(name => !numeric.includes(name)).map(name => [a.group, name])).sort())
    assert.ok(row.candidate.allocations.every(a => a.supports.length <= 4))
  }
  const reversed = structuredClone(f.r)
  reversed.planning_catalog.supports.reverse()
  const again = compareMinionOptions(f.b, reversed, { overrides: f.overrides })
  assert.deepEqual(again.rows, actual.rows, 'Catalog order does not change utility or numeric ties')
  assert.deepEqual(f, before)
})

test('equivalent loadouts share numeric traversal without losing full ID ties, slots or variants', () => {
  const pool = ['Heft', 'Brutality I', 'Cold Attunement', 'Lightning Attunement', 'Fire Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Meat Shield I', 'Muster']
  const tied = fixture(['frost-mage'], pool)
  tied.overrides.combat = { ranged_firing_uptime: 0 }
  const paired = fixture(['frost-mage', 'lightning-wraith'], ['Heft', 'Brutality I', 'Cold Attunement', 'Meat Shield I', 'Muster'])
  for (const f of [tied, paired]) for (const quality of [0, 20]) for (const selectedCase of Object.keys(comparisonCaseLabels)) {
    const options = { overrides: { ...f.overrides, quality }, case: selectedCase }
    const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, options)
    const exhaustive = searchMusterMinions(snapshot, assumptions).candidates
    if (f === tied && selectedCase === 'default') {
      const equivalent = exhaustive.filter(c => c.allocations.length === 1 && c.allocations[0].count === 1 && !c.allocations[0].supports.includes('Meat Shield I') && c.scenario.id === 'regular')
      assert.ok(equivalent.length >= 11, 'More than ten equivalent support IDs must remain eligible')
      assert.ok(equivalent.some(c => c.allocations[0].supports.length === 0))
      assert.ok(equivalent.some(c => c.allocations[0].supports.length === 4))
      assert.equal(new Set(equivalent.map(c => JSON.stringify(c.metrics))).size, 1)
    }
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const includeSupportVariants of [false, true]) {
      const expected = rankMinionCandidates(consume => exhaustive.forEach(consume), metric, includeSupportVariants, assumptions)
      const reversed = rankMinionCandidates(consume => [...exhaustive].reverse().forEach(consume), metric, includeSupportVariants, assumptions)
      const actual = compareMinionOptions(f.b, f.r, { ...options, metric, includeSupportVariants })
      const label = `${f === tied ? 'tied' : 'paired'}/${quality}/${selectedCase}/${metric}/${includeSupportVariants}`
      assert.deepEqual(actual.reference, expected.reference, label)
      assert.deepEqual(actual.rows.map(({ utilitySupports, firstFreeze, freezeControl, hitComponents, unitBreakdowns, rawDamage, capacity, ...row }) => row), expected.rows, label)
      assert.deepEqual(reversed.rows, expected.rows, label)
      if (f === tied && !includeSupportVariants) assert.ok(actual.statistics.countVectors < exhaustive.length, 'Equivalent count work is shared')
    }
  }
  const utility = fixture(['frost-mage'], ['Heft', 'Deep Freeze', 'Elemental Army'])
  const result = compareMinionOptions(utility.b, utility.r, { overrides: utility.overrides })
  for (const row of result.rows.filter(row => row.candidate.allocations.length)) {
    assert.deepEqual(row.candidate.allocations[0].supports, ['Deep Freeze', 'Elemental Army'], 'Zero-delta Heft is dropped in favor of fewer numeric supports before utility fills spare slots')
    assert.deepEqual(row.utilitySupports.map(s => s.name), ['Deep Freeze', 'Elemental Army'])
    assert.deepEqual(evaluateMusterCandidate(result.snapshot, result.assumptions, row.candidate.allocations).candidate, row.candidate)
  }
  const { snapshot, assumptions } = prepareMinionComparison(paired.b, paired.r, { overrides: paired.overrides })
  const visit = createMusterRankingSearch(snapshot, assumptions, undefined, 'averageDps', true)
  const replay = () => rankMinionCandidates((consume, canImprove, reference) => visit(consume, undefined, canImprove, reference ? undefined : 'averageDps', reference), 'averageDps', false, assumptions)
  const expected = structuredClone(replay()), edited = replay()
  for (const { candidate } of edited.rows) {
    candidate.metrics.damage.averageDps = -1
    candidate.allocations[0]?.supports.push('consumer edit')
    candidate.units[0]?.base_spirit.fill(999)
  }
  assert.deepEqual(replay(), expected, 'Returned identities/arrays cannot poison equivalent-state replay')
  for (const change of [{ pack_targets: 1 }, { shock_uptime: 0 }, { lightning_firing_uptime: 0 }, { enemy_cold_resistance: 50 }, { freeze_window: .5 }, { freeze_window: 100, enemy_life: 20 }, { enemy_life: undefined }]) {
    Object.assign(assumptions, change)
    snapshot.groups.find(g => g.id === 'frost-mage').inputs.quality.value = 20
    const oracle = rankMinionCandidates(consume => searchMusterMinions(snapshot, assumptions, consume), 'averageDps', false, assumptions)
    const actual = replay()
    assert.deepEqual(actual.reference, oracle.reference)
    assert.deepEqual(actual.rows, oracle.rows, 'Equivalence classes follow complete current inputs')
  }
})

test('ranking visits support tradeoffs in the selected metric rather than raw Life order', () => {
  const f = fixture(['frost-mage'], ['Multishot II', 'Meat Shield I'])
  f.b.character.spirit = 0
  f.overrides.groups['frost-mage'].base_spirit = [0, 0]
  f.r.planning_catalog.skills.find(g => g.id === 'frost-mage').max_count = 1
  const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
  const exhaustive = searchMusterMinions(snapshot, assumptions).candidates
  for (const metric of ['singleTarget', 'multipleMobs']) {
    const expected = rankMinionCandidates(consume => exhaustive.forEach(consume), metric, false, assumptions)
    const visitVariants = createMusterRankingSearch(snapshot, assumptions, undefined, metric, false)
    const order = []
    visitVariants(candidate => order.push(candidate), undefined, () => true, undefined, expected.reference)
    const position = name => order.findIndex(c => c.allocations[0]?.supports.length === 1 && c.allocations[0].supports[0] === name)
    assert.ok(position('Multishot II') >= 0 && position('Meat Shield I') >= 0)
    assert.equal(position('Multishot II') < position('Meat Shield I'), metric === 'multipleMobs', 'Boss and pack priorities differ while raw Life is unchanged')
    assert.deepEqual(new Set(order.map(c => c.id)), new Set(exhaustive.map(c => c.id)), 'Ordering keeps every legal branch')
    const visit = createMusterRankingSearch(snapshot, assumptions, undefined, metric, true)
    const actual = rankMinionCandidates((consume, canImprove, reference) => visit(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, false, assumptions)
    assert.deepEqual(actual.reference, expected.reference)
    assert.deepEqual(actual.rows, expected.rows)
  }
})

test('reference counts follow each objective without deferring to zero-cost or fixed-count groups', () => {
  const groups = ['frost-mage', 'lightning-wraith']
  for (const [cost, maxCount, firsts] of [
    [2, 2, [[1, 2], [1, 2], [2, 1]]],
    [0, 2, [[2, 2], [2, 2], [2, 2]]],
    [2, 1, [[2, 1], [2, 1], [2, 1]]],
  ]) {
    // Maim keeps the catalog valid and is incompatible with both groups.
    const f = fixture(groups, ['Maim'])
    f.b.character.spirit = cost === 0 ? 4 : 6
    f.overrides.groups['lightning-wraith'].base_spirit = [cost, cost]
    f.r.planning_catalog.skills.find(g => g.id === 'lightning-wraith').max_count = maxCount
    const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
    const policy = { requiredGroups: groups }
    const exhaustive = searchRegularMinions(snapshot, assumptions, policy).candidates
    const expected = new Set(exhaustive.map(c => c.id))
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) {
      const order = [], progress = []
      createMinionRankingSearch(snapshot, assumptions, metric)(policy, c => order.push(c), p => progress.push(p), () => true, metric)
      assert.equal(order.length, 3 * exhaustive.length)
      assert.deepEqual([0, 1, 2].map(i => order[i * exhaustive.length].allocations.map(a => a.count)), firsts)
      for (let i = 0; i < 3; i++) assert.deepEqual(new Set(order.slice(i * exhaustive.length, (i + 1) * exhaustive.length).map(c => c.id)), expected, 'Each objective keeps every legal count vector')
      assert.ok(progress.every((p, i) => p >= 0 && p <= 1 && (i === 0 || p >= progress[i - 1])))
      assert.equal(progress.at(-1), 1)
    }
  }
})

test('journal character attributes and empty attribute overrides never change search, ranking or utility choices', () => {
  const f = fixture(['warrior', 'frost-mage'], ['Cold Attunement', 'Meat Shield I', 'Muster', 'Maim', 'Elemental Army', 'Last Gasp'])
  f.b.current_minions.warrior_supports = ['Meat Shield I', 'Maim', 'Elemental Army', 'Last Gasp']
  const stable = result => JSON.parse(JSON.stringify(result, (key, value) => key === 'elapsedMs' ? undefined : value))
  const expected = stable(compareMinionOptions(f.b, f.r, { overrides: f.overrides }))
  for (const amount of [null, 0, 1000]) {
    for (const attribute of ['strength', 'dexterity', 'intelligence']) f.b.character[attribute] = amount
    const overrides = { ...f.overrides, attributes: {} }
    assert.deepEqual(stable(compareMinionOptions(f.b, f.r, { overrides })), expected)
  }
  assert.ok(expected.rows.some(row => row.candidate.allocations.some(a => a.group === 'warrior' && a.supports.length === 4)))
  const zeroAttrs = compareMinionOptions(f.b, f.r, { overrides: { ...f.overrides, attributes: { strength: 0, dexterity: 0, intelligence: 0 } } })
  assert.ok(zeroAttrs.rows.length > 0 && zeroAttrs.rows.every(row => row.candidate.allocations.every(a => a.supports.length === 0)), 'Zero attribute limits prevent socketing any +5 support')
})

test('safe bounds preserve exhaustive rows, maxima, origins and full-precision ties across cases', () => {
  const numeric = ['Cold Attunement', 'Lightning Attunement', 'Fire Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Multishot II', 'Elemental Armament II', 'Meat Shield I', 'Muster']
  const scarce = fixture(['warrior', 'frost-mage'], numeric)
  const ranged = fixture(undefined, ['Cold Attunement', 'Rapid Casting I', 'Meat Shield I', 'Muster'])
  ranged.b.character.spirit = 9
  ranged.b.reservation.bones_of_ullr_efficiency_percent = 22
  ranged.r.planning_catalog.skills.find(g => g.id === 'warrior').reservation.scope = 'none'
  ranged.overrides.quality = 20
  for (const group of Object.values(ranged.overrides.groups)) if (group.summoned !== false) Object.assign(group, { base_spirit: [2, 6], effective_level: 10 })
  const zero = fixture(undefined, ['Cold Attunement', 'Meat Shield I', 'Muster'])
  zero.b.character.spirit = 0
  for (const group of Object.values(zero.overrides.groups)) if (group.summoned !== false) group.base_spirit = [0, 0]
  const tied = fixture(['warrior'], numeric.filter(name => !['Rapid Casting I', 'Controlled Destruction', 'Multishot II'].includes(name)))
  tied.b.character.spirit = 0
  tied.b.skills.uncut_support_gems = []
  tied.r.damage_assumptions.warrior_attack_uptime = 0
  tied.r.planning_catalog.skills.find(g => g.id === 'warrior').max_count = 255
  tied.overrides.groups.warrior.base_spirit = [0, 0]
  const cut = fixture(['warrior', 'frost-mage', 'arsonist'], ['Cold Attunement', 'Meat Shield I', 'Muster'])
  cut.b.skills.uncut_skill_gems = [{ level: 9, count: 1, use_confirmed: false }]
  Object.assign(cut.overrides.groups.arsonist, { base_level: 9, effective_level: 9 })
  const companions = fixture(['reaver', 'hound'], ['Cold Attunement', 'Elemental Armament II', 'Meat Shield I', 'Loyalty', 'Muster'])
  companions.overrides.effective_level = 10
  companions.overrides.quality = 20
  Object.assign(companions.overrides.groups.hound, { summoned: true, effective_level: 10, base_spirit: [0, 0] })
  companions.overrides.groups.reaver.effective_level = 10
  const mixed = fixture(['warrior', 'frost-mage', 'lightning-wraith'], ['Cold Attunement', 'Brutality I', 'Meat Shield I', 'Muster'])
  mixed.b.character.spirit = 6
  mixed.b.current_minions.free_warriors_from_sceptre = 2
  mixed.overrides.quality = 20
  mixed.overrides.groups.warrior.base_spirit = [2, 3]
  mixed.overrides.groups['frost-mage'].base_spirit = [1, 2]
  mixed.overrides.groups['lightning-wraith'].base_spirit = [0, 0]
  mixed.r.planning_catalog.skills.find(g => g.id === 'warrior').max_count = 3
  mixed.r.planning_catalog.skills.find(g => g.id === 'frost-mage').max_count = 3
  const scenarios = [scarce, ranged, zero, tied, cut, companions, mixed]
  for (const [index, f] of scenarios.entries()) for (const selectedCase of Object.keys(comparisonCaseLabels)) {
    const options = { overrides: f.overrides, case: selectedCase }
    const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, options)
    const exhaustive = exhaustiveMuster(snapshot, assumptions)
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const includeSupportVariants of [false, true]) {
      const expected = rankMinionCandidates(consume => exhaustive.candidates.forEach(consume), metric, includeSupportVariants, assumptions)
      const actual = compareMinionOptions(f.b, f.r, { ...options, metric, includeSupportVariants })
      const label = `${index}/${selectedCase}/${metric}/${includeSupportVariants}`
      assert.deepEqual(actual.reference, expected.reference, label)
      assert.deepEqual(actual.rows.map(({ utilitySupports, firstFreeze, freezeControl, hitComponents, unitBreakdowns, rawDamage, capacity, ...row }) => row), expected.rows, label)
      const feasibleContexts = new Set(exhaustive.candidates.map(c => JSON.stringify(c.scenario.revivingTypes))).size
      assert.equal(actual.statistics.feasibleScenarios, feasibleContexts, label)
      assert.deepEqual(actual.diagnostics, [...new Map([...exhaustive.diagnostics, ...exhaustive.scenarios[0].diagnostics].map(d => [JSON.stringify(d), d])).values()], label)
      if (f === tied && assumptions.warrior_attack_uptime === 0) {
        assert.equal(actual.rows.length, 10)
        if (includeSupportVariants) {
          assert.ok(actual.rows.every(row => row.fitScore === 20), 'More than ten equal-score loadouts survive ID tie ordering with zero damage/Freeze')
          assert.ok(actual.rows.every(row => row.candidate.allocations[0].count === 255), 'Lower capacity cannot tie the maximum after display rounding')
        } else {
          assert.equal(new Set(actual.rows.map(row => composition(row.candidate.allocations))).size, 10)
          assert.deepEqual(actual.rows.map(row => row.candidate.allocations[0].count), Array.from({ length: 10 }, (_, i) => 255 - i))
        }
      }
    }
  }
})

test('count-first ranking preserves all numeric opportunities and feasibility before pruning', () => {
  const f = fixture(['warrior', 'frost-mage', 'lightning-wraith'], ['Cold Attunement', 'Brutality I', 'Meat Shield I', 'Muster'])
  f.b.current_minions.free_warriors_from_sceptre = 2
  f.r.planning_catalog.skills.find(g => g.id === 'warrior').max_count = 3
  f.overrides.groups.warrior.base_spirit = [2, 3]
  f.overrides.groups['frost-mage'].base_spirit = [1, 2]
  f.overrides.groups['lightning-wraith'].base_spirit = [0, 0]
  f.overrides.target = { ...f.overrides.target, freeze_threshold: 10, life: 20 }
  const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
  const exhaustive = exhaustiveMuster(snapshot, assumptions)
  const { reference } = rankMinionCandidates(consume => exhaustive.candidates.forEach(consume), 'averageDps', false, assumptions)
  const opportunity = c => JSON.stringify([composition(c.allocations), c.metrics, c.resources, c.scenario])
  const identities = new Map(exhaustive.candidates.map(c => [JSON.stringify([c.id, c.scenario.id]), c]))
  const share = assumptionPool()
  for (const shareEquivalentLoadouts of [false, true]) {
    const visit = createMusterRankingSearch(snapshot, assumptions, undefined, 'averageDps', shareEquivalentLoadouts)
    const candidates = [], progress = []
    const actual = visit(candidate => {
      candidates.push(share(structuredClone(candidate)))
      candidate.resources.spirit.max = -1 // Consumer edits must not affect the next support variant.
    }, fraction => progress.push(fraction), () => true, undefined, reference)
    assert.deepEqual(new Set(candidates.map(opportunity)), new Set(exhaustive.candidates.map(opportunity)), 'Partial supports, underfilled counts, free units and zero-cost groups stay eligible')
    if (!shareEquivalentLoadouts) assert.equal(candidates.length, exhaustive.candidates.length, 'Variants retain every legal support identity')
    for (const c of candidates) assert.deepEqual(c, identities.get(JSON.stringify([c.id, c.scenario.id])), 'Identity, metrics, resources and provenance match the public enumerator')
    assert.equal(progress[0], 0)
    assert.equal(progress.at(-1), 1)
    assert.ok(progress.every((fraction, i) => i === 0 || fraction >= progress[i - 1]))
    assert.equal(actual.statistics.feasibleScenarios, exhaustive.statistics.feasibleScenarios)
    const rejected = visit(() => assert.fail('Every score bound rejects'), undefined, () => false, undefined, reference)
    assert.equal(rejected.statistics.feasibleScenarios, exhaustive.statistics.feasibleScenarios, 'A losing first composition still establishes scenario feasibility')
  }
})

test('count-vector duplicate bounds preserve arbitrary producer order and canonical candidate grouping', () => {
  const f = fixture(['warrior', 'frost-mage', 'lightning-wraith'], ['Cold Attunement', 'Meat Shield I', 'Muster'])
  f.b.character.spirit = 7
  const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
  const candidates = searchMusterMinions(snapshot, assumptions).candidates.map((candidate, index) => {
    if (index % 2) { candidate.allocations.reverse(); candidate.units.reverse() }
    return candidate
  })
  for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const variants of [false, true]) {
    const expected = rankMinionCandidates(consume => candidates.forEach(consume), metric, variants, assumptions)
    assert.equal(expected.rows.length, 10)
    for (const ordered of [candidates, [...candidates].reverse()]) {
      const actual = rankMinionCandidates((consume, canImprove) => {
        for (const candidate of ordered) {
          const upper = { ...candidate.metrics, composition: [...candidate.allocations].reverse() }
          if (canImprove(upper)) consume(candidate)
        }
      }, metric, variants, assumptions)
      assert.deepEqual(actual.reference, expected.reference)
      assert.deepEqual(actual.rows, expected.rows)
    }
  }
})

test('replayed contribution caches are isolated from candidate mutation and changed combat inputs', () => {
  const f = fixture(undefined, ['Cold Attunement', 'Rapid Casting I', 'Muster', 'Pierce I', 'Magnified Area I'])
  const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
  const expected = searchMusterMinions(snapshot, assumptions).candidates
  const visit = createMusterRankingSearch(snapshot, assumptions)
  visit(candidate => {
    candidate.metrics.damage.averageDps = -1
    candidate.metrics.freezePressure.singleTarget = -1
    candidate.metrics.durability = -1
    candidate.units[0]?.supports.push('consumer edit')
  })
  const replay = []
  visit(candidate => replay.push(candidate))
  assert.deepEqual(replay, expected)
  for (const change of [{ pack_targets: 1 }, { pack_targets: 7, pack_formation: 'compact' }, { pack_formation: 'spread' }, { pack_radius_metres: 2.5 }, { unknown_pack_coverage: 'all' }, { unknown_pack_coverage: 'primary' }, { pierce_followthrough: true }, { pierce_followthrough: false }, { lightning_firing_uptime: .25 }, { lightning_firing_uptime: 0 }, { ranged_firing_uptime: .5 }, { enemy_cold_resistance: 50 }, { freeze_threshold: 20000 }, { warrior_attack_uptime: 0 }, { shock_uptime: 0 }]) {
    Object.assign(assumptions, change)
    const replay = []
    visit(candidate => replay.push(candidate))
    const fresh = searchMusterMinions(snapshot, assumptions).candidates
    assert.equal(replay.length, fresh.length)
    for (const [i, candidate] of replay.entries()) {
      assert.deepEqual(candidate, fresh[i], 'Reusing a helper cannot attach new combat IDs to stale metrics')
      for (const [scope, value] of Object.entries(change)) {
        const evidence = candidate.assumptions.find(a => a.scope === scope)
        assert.equal(evidence.value, value)
        assert.equal(evidence.source, snapshot.assumptionEvidence[scope]?.value === value ? snapshot.assumptionEvidence[scope].source : 'Caller-supplied combat input', 'Default evidence applies only to its original value')
        assert.equal(evidence.confidence, 'low')
      }
    }
  }
  const previous = compareMinionOptions(f.b, f.r, { overrides: f.overrides })
  const changed = compareMinionOptions(f.b, f.r, { overrides: f.overrides, damageOverrides: { pack_targets: 1, shock_uptime: 0 } })
  const oracle = rankMinionCandidates(consume => searchMusterMinions(changed.snapshot, changed.assumptions, consume), 'averageDps', false, changed.assumptions)
  assert.deepEqual(changed.reference, oracle.reference)
  assert.notDeepEqual(changed.reference, previous.reference)
})

test('utility fills legal empty slots without affecting modeled metrics', () => {
  const f = fixture(['warrior', 'frost-mage'], ['Muster', 'Deep Freeze', 'Elemental Army'])
  f.b.character.intelligence = 10
  f.b.current_minions.skeletal_frost_mages.supports = ['Deep Freeze']
  f.b.skills.bind_spectre.supports = ['Elemental Army']
  f.b.skills.uncut_support_gems = [{ tier: 3, count: 1, use_confirmed: false }]
  const result = compareMinionOptions(f.b, f.r, { overrides: f.overrides })
  const row = result.rows.find(row => row.candidate.scenario.supportedGroups.length && row.candidate.allocations.some(a => a.group === 'frost-mage'))
  assert.ok(row)
  assert.ok(row.utilitySupports.some(s => s.group === 'frost-mage' && s.name === 'Deep Freeze'))
  assert.ok(row.utilitySupports.some(s => s.name === 'Elemental Army'), 'Low Intelligence does not block another utility support')
  assert.ok(row.candidate.allocations.every(a => a.supports.length < 4))
})

test('Freeze duration utility needs Cold pressure on its own minion, including converted Lightning Wraiths', () => {
  for (const numeric of [[], ['Cold Attunement']]) {
    const f = fixture(['frost-mage', 'lightning-wraith'], [...numeric, 'Deep Freeze', 'Elemental Army'])
    f.b.current_minions.skeletal_frost_mages.supports = ['Deep Freeze']
    f.b.skills.bind_spectre.bound_monster = 'Lightning Wraith'
    f.b.skills.bind_spectre.supports = ['Deep Freeze', 'Elemental Army', ...numeric]
    f.b.skills.uncut_support_gems = []
    const result = compareMinionOptions(f.b, f.r, { overrides: f.overrides, includeSupportVariants: true })
    assert.ok(result.rows.some(row => row.candidate.units.length === 2), 'Cold Mages do not make a Lightning-only minion Freeze')
    assert.ok(result.rows.some(row => row.candidate.units.some(unit => unit.damage_profile === 'lightning_wraith' && !unit.supports.includes('Cold Attunement'))))
    for (const row of result.rows) for (const unit of row.candidate.units) {
      const pressure = calculateArmyMetrics([unit], 1, result.assumptions, {}).freezePressure.singleTarget
      assert.equal(unit.supports.includes('Deep Freeze'), pressure > 0, `${unit.name}: ${unit.supports}`)
    }
    if (numeric.length) assert.ok(result.rows.some(row => row.candidate.units.some(unit => unit.damage_profile === 'lightning_wraith' && unit.supports.includes('Cold Attunement') && unit.supports.includes('Deep Freeze'))))
  }
})

test('progress reports both exact passes without assuming equal traversal, and handles unavailable inputs', t => {
  const f = fixture(['warrior', 'frost-mage'], ['Cold Attunement'])
  f.b.character.spirit = 100
  for (const skill of f.r.planning_catalog.skills) skill.max_count = 30
  const stable = result => JSON.parse(JSON.stringify(result, (key, value) => key === 'elapsedMs' ? undefined : value))
  const expected = compareMinionOptions(f.b, f.r, { overrides: f.overrides })
  let clock = 0
  t.mock.method(performance, 'now', () => clock += 1000)
  const updates = []
  const actual = compareMinionOptions(f.b, f.r, { overrides: f.overrides }, update => updates.push(update))
  assert.deepEqual(stable(actual), stable(expected))
  assert.equal(updates[0].fraction, 0)
  assert.equal(updates[0].estimatedTotalMs, null)
  assert.ok(updates.some(update => update.stage === 'searching' && update.fraction > 0 && update.fraction < .5), 'First pass advances inside a scenario')
  assert.ok(updates.some(update => update.stage === 'ranking' && update.fraction >= .5), 'Ranking stage reports its progress even when pruning finishes quickly')
  assert.ok(updates.filter(update => update.stage !== 'complete').every(update => update.totalCandidates === null), 'Pruned passes do not have a shared known total')
  assert.ok(updates.every((update, i) => Number.isFinite(update.fraction) && update.fraction >= (updates[i - 1]?.fraction ?? 0) && update.fraction <= 1))
  assert.ok(updates.some(update => update.estimatedTotalMs > update.elapsedMs))
  const done = updates.at(-1)
  assert.equal(done.stage, 'complete')
  assert.equal(done.fraction, 1)
  assert.equal(done.completedCandidates, actual.statistics.rankedCandidates)
  assert.equal(done.totalCandidates, actual.statistics.rankedCandidates)
  assert.equal(done.estimatedTotalMs, done.elapsedMs)
  f.b.character.spirit = null
  const empty = []
  const unavailable = compareMinionOptions(f.b, f.r, { overrides: f.overrides }, update => empty.push(update))
  assert.equal(unavailable.completion, 'unavailable')
  assert.ok(empty.every(update => update.stage !== 'ranking'))
  assert.equal(empty.at(-1).fraction, 1)
  assert.equal(empty.at(-1).totalCandidates, 0)
  assert.throws(() => compareMinionOptions(f.b, f.r, {}, true), /Progress consumer/)
})

test('global top ten matches independently enumerated counts, supports, metrics and scoring', () => {
  const mixed = fixture()
  mixed.b.character.spirit = 11
  mixed.b.current_minions.free_warriors_from_sceptre = 2
  mixed.b.reservation.bones_of_ullr_efficiency_percent = 22
  mixed.overrides.quality = 20
  mixed.overrides.groups.warrior.base_spirit = [2, 3]
  mixed.overrides.groups['frost-mage'].base_spirit = [3, 5]
  mixed.overrides.groups['frost-wraith'].base_spirit = [4, 7]
  mixed.overrides.groups['lightning-wraith'].base_spirit = [0, 0]
  const warrior = mixed.r.planning_catalog.skills.find(g => g.id === 'warrior')
  warrior.max_count = 3; warrior.reservation.scope = 'none'
  const large = fixture(['warrior', 'frost-mage'])
  large.b.character.spirit = 1_000_000_000
  const ordinary = fixture()
  const presence = fixture()
  presence.overrides.groups.warrior.presence = { present: 0 }
  presence.overrides.groups['frost-mage'].presence = { present: .5, acting: .25 }
  presence.overrides.groups['frost-wraith'].presence = { present: 1, acting: 0 }
  presence.overrides.groups['lightning-wraith'].presence = { present: .25, acting: .1 }
  presence.overrides.groups['lightning-wraith'].base_spirit = [0, 0]
  const absent = structuredClone(presence)
  absent.overrides.groups['lightning-wraith'].presence = { present: 0 }
  const noActivity = fixture(['warrior', 'frost-mage', 'lightning-wraith'], ['Cold Attunement', 'Muster'])
  noActivity.overrides.groups['lightning-wraith'].base_spirit = [0, 0]
  for (const group of Object.values(noActivity.overrides.groups)) group.presence = { present: 0 }
  const encounter = structuredClone(presence)
  encounter.overrides.combat = { uptime_basis: 'encounter', ranged_firing_uptime: 0, lightning_firing_uptime: .05, warrior_attack_uptime: 0 }
  for (const f of [ordinary, mixed, large, presence, absent, noActivity, encounter]) for (const selectedCase of ([presence, absent].includes(f) ? ['default', 'equalUptime'] : [noActivity, encounter].includes(f) ? ['default'] : Object.keys(comparisonCaseLabels))) {
    const { b, r, overrides } = f, before = structuredClone(f)
    const options = { overrides, case: selectedCase }
    const { snapshot, assumptions } = prepareMinionComparison(b, r, options)
    const groups = snapshot.groups.filter(g => g.eligible && g.inputs.summoned.value !== false)
    const expected = [], metricsFor = rows => {
      const types = new Set(rows.map(a => groups.find(g => g.id === a.group).revivingType))
      const metrics = { damage: { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, freezePressure: { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, durability: 0 }
      for (const a of rows) {
        const g = groups.find(g => g.id === a.group)
        const unit = { name: g.skill.name, count: a.count, base_spirit: g.inputs.baseSpirit.value, role: 'Direct fixture', spectre: g.species !== null, damage_profile: g.skill.profiles[0], effective_level: g.inputs.effectiveLevel.value, quality: g.inputs.quality.value, presence: g.inputs.presence.value, supports: a.supports.filter(n => n !== 'Muster') }
        const ordinary = calculateArmyMetrics([unit], 1, { ...assumptions, shock_uptime: 0 }, {})
        const multiplier = a.supports.includes('Muster') ? 1 + .07 * types.size : 1
        for (const field of ['damage', 'freezePressure']) for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) metrics[field][metric] += ordinary[field][metric] * multiplier
        metrics.durability += ordinary.durability
      }
      if (assumptions.lightning_firing_uptime > 0 && rows.some(a => a.group === 'lightning-wraith' && groups.find(g => g.id === a.group).inputs.presence.value.acting > 0)) for (const field of ['damage', 'freezePressure']) for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) metrics[field][metric] *= 1 + .2 * assumptions.shock_uptime
      return metrics
    }
    const visit = (index, rows, spent) => {
      if (spent > snapshot.resources.spirit.value) return
      if (index < groups.length) {
        const g = groups[index]
        // Partial-support search without Target Life always includes active free sceptre Warriors (pos-p4iu).
        if (!(!snapshot.resources.requireFullSupports && assumptions.enemy_life === undefined && g.id === 'warrior' && g.grantAvailable && g.freeCount > 0 && g.freeCount <= g.skill.max_count)) visit(index + 1, rows, spent)
        const names = r.planning_catalog.supports.filter(s => s.compatible_groups.includes(g.id)).map(s => s.name)
        const efficiency = g.skill.reservation.scope === 'undead' ? b.reservation.bones_of_ullr_efficiency_percent : 0
        const cost = Math.round(g.inputs.baseSpirit.value[1] / (1 + efficiency / 100))
        for (let count = Math.max(1, g.freeCount); count <= g.skill.max_count; count++) for (const supports of subsets(names)) visit(index + 1, [...rows, { group: g.id, count, supports }], spent + Math.max(0, count - g.freeCount) * cost)
        return
      }
      if (!rows.length) return
      const { candidate } = evaluateMusterCandidate(snapshot, assumptions, rows)
      assert.ok(candidate, `Direct feasible configuration rejected: ${key(rows)}`)
      expected.push({ candidate, metrics: metricsFor(rows) })
    }
    visit(0, [], 0)
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) {
      const reference = { damage: 0, durability: 0, freezePressure: 0 }
      for (const row of expected) {
        reference.damage = Math.max(reference.damage, row.metrics.damage[metric])
        reference.durability = Math.max(reference.durability, row.metrics.durability)
        reference.freezePressure = Math.max(reference.freezePressure, row.metrics.freezePressure[metric])
      }
      const score = (value, max) => max ? Math.min(100, 100 * value / max) : 0
      const ranked = expected.map(row => {
        const dpsScore = score(row.metrics.damage[metric], reference.damage), durabilityScore = score(row.metrics.durability, reference.durability), controlScore = timelyControl(row.metrics, assumptions, metric)
        const protectionScore = (durabilityScore + controlScore) / 2, safetyScore = (2 * protectionScore + dpsScore) / 3
        return { ...row, dpsScore, durabilityScore, controlScore, protectionScore, safetyScore, fitScore: (6 * dpsScore + 4 * protectionScore) / 10 }
      }).sort((a, b) => b.fitScore - a.fitScore || b.protectionScore - a.protectionScore || a.candidate.allocations.reduce((n, row) => n + row.supports.length, 0) - b.candidate.allocations.reduce((n, row) => n + row.supports.length, 0) || (a.candidate.id < b.candidate.id ? -1 : a.candidate.id > b.candidate.id ? 1 : 0))
      for (const includeSupportVariants of [false, true]) {
        const result = compareMinionOptions(b, r, { ...options, metric, includeSupportVariants })
        for (const field of Object.keys(reference)) near(result.reference[field], reference[field])
        const seen = new Set()
        const top = ranked.filter(row => {
          const identity = includeSupportVariants ? row.candidate.id : composition(row.candidate.allocations)
          if (seen.has(identity)) return false
          seen.add(identity); return true
        }).slice(0, 10)
        assert.deepEqual(result.rows.map(row => row.candidate.id), top.map(row => row.candidate.id), `${selectedCase}/${metric}/${includeSupportVariants}/${b.character.spirit}`)
        for (const [index, row] of result.rows.entries()) {
          const e = top[index]
          for (const field of ['dpsScore', 'durabilityScore', 'controlScore', 'protectionScore', 'safetyScore', 'fitScore']) near(row[field], e[field])
          for (const field of ['damage', 'freezePressure']) for (const key of ['singleTarget', 'multipleMobs', 'averageDps']) near(row.candidate.metrics[field][key], e.metrics[field][key])
          near(row.candidate.metrics.durability, e.metrics.durability)
          assert.deepEqual(row.candidate, e.candidate, 'Full evidence, resources and canonical Muster origin agree')
        }
        if (f === ordinary && selectedCase === 'default' && metric === 'averageDps' && !includeSupportVariants) {
          assert.ok(result.statistics.countVectors < expected.length)
          assert.ok(result.statistics.evaluatedCandidates < expected.length * 2)
        }
        if (f !== noActivity) assert.ok(result.statistics.prunedBranches > 0)
        assert.equal(result.statistics.passes, 2)
        assert.equal('baseline' in result, false)
        assert.ok(result.rows.every(row => !('delta' in row) && !('changes' in row)))
      }
    }
    assert.deepEqual(f, before)
  }
})

test('ranking retains improvements below display precision before ID ties and the top-ten cutoff', () => {
  const candidate = (id, group, damage, durability = 0, pressure = 0) => ({ id, allocations: [{ group, count: 1, supports: [] }], metrics: { damage: { singleTarget: damage, multipleMobs: damage, averageDps: damage }, durability, freezePressure: { singleTarget: pressure, multipleMobs: pressure, averageDps: pressure } }, scenario: { id: 'regular' } })
  const anchor = candidate('anchor', 'anchor', 1000, 1000)
  // Each improvement used to disappear when damage, capacity or control rounded.
  const pairs = [
    [candidate('a-damage', 'damage', 100), candidate('z-damage', 'damage', 100.04)],
    [candidate('a-capacity', 'capacity', 100, 100), candidate('z-capacity', 'capacity', 100, 100.04)],
    [candidate('a-control', 'control', 100, 0, 25), candidate('z-control', 'control', 100, 0, 25.0001)],
  ]
  const calibration = { freeze_threshold: 210, freeze_window: 5, pack_targets: 1 }
  for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) for (const variants of [false, true]) for (const pair of pairs) {
    const rows = [anchor, ...pair]
    const run = values => rankMinionCandidates(consume => values.forEach(consume), metric, variants, calibration)
    const result = run(rows)
    assert.equal(result.rows[1].candidate.id, pair[1].id)
    assert.deepEqual(run([...rows].reverse()), result)
  }
  const boundary = Array.from({ length: 12 }, (_, i) => candidate(`candidate-${String(i).padStart(2, '0')}`, `group-${i}`, 100 + i * .001))
  const run = values => rankMinionCandidates(consume => values.forEach(consume), 'averageDps', false)
  const result = run([anchor, ...boundary])
  assert.deepEqual(result.rows.slice(1).map(row => row.candidate.id), boundary.slice(3).reverse().map(c => c.id))
  assert.deepEqual(run([...boundary].reverse().concat(anchor)), result)
})

test('deduplication precedes the ten-row cutoff, global normalization and ties ignore branch order', () => {
  const proposal = (id, damage, durability, freezePressure, origin = 'regular') => ({ id, metrics: { damage: { singleTarget: damage, multipleMobs: damage, averageDps: damage }, durability, freezePressure: { singleTarget: freezePressure, multipleMobs: freezePressure, averageDps: freezePressure } }, scenario: { id: origin } })
  const leader = proposal('leader', 100, 100, 100)
  const rows = [ ...Array.from({ length: 20 }, (_, i) => ({ ...leader, scenario: { id: i % 2 ? 'z-origin' : 'a-origin' } })), ...Array.from({ length: 12 }, (_, i) => proposal(`other-${String(i).padStart(2, '0')}`, 90 - i, 100, 100)) ]
  const run = values => rankMinionCandidates(consume => values.forEach(consume), 'averageDps', true, { freeze_threshold: 1 })
  const result = run(rows)
  assert.equal(result.rows.length, 10)
  assert.equal(new Set(result.rows.map(row => row.candidate.id)).size, 10)
  assert.equal(result.rows[0].candidate.scenario.id, 'a-origin')
  assert.deepEqual(run([...rows].reverse()), result)
  assert.equal(result.rows[1].fitScore, 94, 'The other branch uses global 100-DPS reference, not local 90')
  const tied = run([proposal('z-support-loadout', 1, 1, 1), proposal('a-support-loadout', 1, 1, 1)])
  assert.deepEqual(tied.rows.map(row => row.candidate.id), ['a-support-loadout', 'z-support-loadout'])
  const boundary = Array.from({ length: 15 }, (_, i) => proposal(`loadout-${String(i).padStart(2, '0')}`, 1, 1, 1, 'z-origin'))
  boundary.push(proposal('loadout-09', 1, 1, 1, 'a-origin'))
  const cutoff = run(boundary)
  assert.deepEqual(cutoff.rows.map(row => row.candidate.id), boundary.slice(0, 10).map(candidate => candidate.id))
  assert.equal(cutoff.rows[9].candidate.scenario.id, 'a-origin', 'Late duplicates still choose their deterministic origin at the cutoff')
  assert.deepEqual(run([...boundary].reverse()), cutoff)
  assert.equal(run([]).rows.length, 0)
  assert.equal(run([]).statistics.passes, 1)
  assert.throws(() => rankMinionCandidates(true), /producer/)
  assert.throws(() => rankMinionCandidates(() => assert.fail('Must validate first'), 'bad'), /Ranking metric/)
  for (const value of [null, 1, 'true', []]) assert.throws(() => rankMinionCandidates(() => assert.fail('Must validate first'), 'averageDps', value), /boolean/)
  for (const pack_targets of [null, 0, -1, .5, NaN, Infinity, '3', Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => rankMinionCandidates(() => assert.fail('Must validate before visiting an empty domain'), 'averageDps', false, { pack_targets }), /Pack targets/)
})

test('fixed proposals and planning/search policies reject sparse arrays with validation errors', () => {
  const f = fixture(), { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
  for (const allocations of [Array(1), [{ group: 'frost-mage', count: 1, supports: Array(1) }]]) {
    assert.throws(() => evaluateMusterCandidate(snapshot, assumptions, allocations), /Invalid candidate allocation/)
  }
  for (const field of ['allowedGroups', 'requiredGroups', 'allowedTypes', 'requiredTypes']) {
    assert.throws(() => searchRegularMinions(snapshot, assumptions, { [field]: Array(1) }), new RegExp(`Invalid ${field}`))
  }
  assert.throws(() => searchRegularMinions(snapshot, assumptions, { fixedSupports: { 'frost-mage': Array(1) } }), /Invalid fixed supports/)
  for (const field of ['required_supports', 'forbidden_supports']) {
    assert.throws(() => prepareMinionComparison(f.b, f.r, { overrides: { groups: { 'frost-mage': { [field]: Array(1) } } } }), /Unsupported group frost-mage field/)
  }
})

test('complete shared ranking finds the variety winner instead of starting with the regular shortlist', () => {
  const f = fixture(['warrior', 'frost-mage'], ['Muster'])
  f.b.character.spirit = 40; f.b.current_minions.free_warriors_from_sceptre = 0
  f.r.planning_catalog.skills.find(g => g.id === 'warrior').max_count = 1
  f.r.planning_catalog.skills.find(g => g.id === 'frost-mage').max_count = 20
  const result = compareMinionOptions(f.b, f.r, { overrides: f.overrides, metric: 'singleTarget' })
  const all = searchMusterMinions(result.snapshot, result.assumptions).candidates
  const regular = rankMinionCandidates(consume => all.filter(c => !c.scenario.supportedGroups.length).forEach(consume), 'singleTarget', false, result.assumptions).rows[0].candidate
  assert.deepEqual(regular.allocations, [{ group: 'frost-mage', count: 20, supports: [] }])
  const winner = result.rows[0].candidate
  assert.deepEqual(winner.allocations, [{ group: 'frost-mage', count: 19, supports: ['Muster'] }, { group: 'warrior', count: 1, supports: ['Muster'] }])
  assert.ok(winner.metrics.damage.singleTarget > regular.metrics.damage.singleTarget)
  const fixed = evaluateMusterCandidate(result.snapshot, result.assumptions, winner.allocations).candidate
  assert.deepEqual(fixed, winner)
  const withoutAttributes = prepareMinionComparison(f.b, f.r, { overrides: { ...f.overrides, attributes: { intelligence: 0 } } })
  const blockedMuster = evaluateMusterCandidate(withoutAttributes.snapshot, withoutAttributes.assumptions, winner.allocations)
  assert.equal(blockedMuster.candidate, null, 'Muster (+5 Int) is rejected when Intelligence limit is 0')
  assert.ok(blockedMuster.reasons.includes('Support attribute limits'))
  const enoughInt = prepareMinionComparison(f.b, f.r, { overrides: { ...f.overrides, attributes: { intelligence: 10 } } })
  assert.equal(evaluateMusterCandidate(enoughInt.snapshot, enoughInt.assumptions, winner.allocations).candidate?.id, winner.id, 'Two Muster copies (+10 Int) fit with Intelligence limit 10')
})

test('sensitivity levels rerun resource legality; fixed proposals are revalidated and capacity stays four', () => {
  const f = fixture(['warrior'], ['Muster'])
  f.b.skills.uncut_support_gems = []
  f.b.character.spirit = 50; f.b.current_minions.free_warriors_from_sceptre = 0
  delete f.overrides.groups.warrior.base_spirit
  f.r.conservative_scenario.damage_overrides = { warrior_effective_level: 2, shock_uptime: 0 }
  const normal = compareMinionOptions(f.b, f.r, { overrides: f.overrides })
  const conservative = compareMinionOptions(f.b, f.r, { overrides: f.overrides, case: 'conservative' })
  assert.equal(normal.rows.length, 0, 'Level-one Warrior costs 60 Spirit so no nonempty lineup fits in 50 Spirit')
  assert.ok(normal.diagnostics.some(d => d.code === 'insufficient-spirit' && /50 Spirit.*60 Spirit/.test(d.message)))
  assert.equal(conservative.rows[0].candidate.resources.spirit.max, 44)
  assert.equal(conservative.rows[0].candidate.units[0].effective_level, 2)
  const fixed = evaluateMusterCandidate(normal.snapshot, normal.assumptions, conservative.rows[0].candidate.allocations)
  assert.equal(fixed.candidate, null)
  assert.ok(fixed.reasons.includes('Spirit budget'))
  const locks = ['Cold Attunement', 'Deep Freeze', 'Elemental Army', 'Last Gasp']
  const locked = fixture(['frost-mage'], locks)
  locked.b.current_minions.skeletal_frost_mages.supports = locks
  for (const selectedCase of Object.keys(comparisonCaseLabels)) {
    const result = compareMinionOptions(locked.b, locked.r, { overrides: locked.overrides, case: selectedCase })
    assert.ok(result.snapshot.groups.every(g => g.inputs.supportSockets.value === 4))
    assert.ok(result.rows.some(row => row.candidate.allocations.some(a => a.supports.length === 4)))
    assert.ok(result.rows.every(row => row.candidate.allocations.every(a => a.supports.length <= 4)))
  }

})

test('bonus-only files use shared-level priority with implicit or explicit default engraving', () => {
  for (const bonus of [0, 2]) for (const selectedCase of Object.keys(comparisonCaseLabels)) {
    const options = { case: selectedCase, overrides: { gem_level_bonus: bonus, groups: { warrior: { effective_level: 8 } } }, damageOverrides: { spectre_effective_level: 10, warrior_effective_level: 10, arsonist_effective_level: 10 } }
    const before = structuredClone(options)
    const implicit = prepareMinionComparison(journal, research, options)
    const explicit = prepareMinionComparison(journal, research, { ...options, overrides: { ...options.overrides, effective_level: 7 } })
    assert.deepEqual(implicit, explicit)
    for (const g of implicit.snapshot.groups) assert.equal(g.inputs.effectiveLevel.value, g.id === 'warrior' ? 8 : selectedCase === 'conservative' && g.species ? 7 : 7 + bonus)
    assert.equal(implicit.snapshot.groups.find(g => g.id === 'reaver').eligible, false)
    assert.equal(implicit.target.level, 24, 'Combat bonuses do not move engraving progression or its target estimate')
    assert.deepEqual(options, before)
  }
  const legacy = prepareMinionComparison(journal, research, { damageOverrides: { spectre_effective_level: 10 } })
  assert.equal(legacy.snapshot.groups.find(g => g.id === 'frost-wraith').inputs.effectiveLevel.value, 10, 'General levels still apply when neither shared field is supplied')
})

test('shared levels precede general damage inputs, per-skill exceptions win and case policy stays last', () => {
  const options = { overrides: { effective_level: 8, groups: { warrior: { effective_level: 7 } } }, damageOverrides: { spectre_effective_level: 9, warrior_effective_level: 9, arsonist_effective_level: 9 } }
  const before = structuredClone(options)
  for (const selectedCase of Object.keys(comparisonCaseLabels)) {
    const result = prepareMinionComparison(journal, research, { ...options, case: selectedCase })
    for (const g of result.snapshot.groups) assert.equal(g.inputs.effectiveLevel.value, g.id === 'warrior' ? 7 : selectedCase === 'conservative' && g.species ? 7 : 8)
    assert.throws(() => prepareMinionComparison(journal, research, { ...options, case: selectedCase, overrides: { ...options.overrides, effective_level: null } }), /Invalid .*shared effective level/)
  }
  assert.deepEqual(options, before)
  const f = fixture(['warrior'], ['Muster'])
  f.b.equipment.sceptre.granted_skill = 'Level 18 Skeletal Warrior Minion'
  delete f.overrides.groups.warrior.effective_level
  const usable = compareMinionOptions(f.b, f.r, { overrides: { ...f.overrides, effective_level: 10 } })
  assert.equal(usable.snapshot.groups.find(g => g.id === 'warrior').eligible, true)
  const warriors = usable.rows.flatMap(row => row.candidate.units.filter(unit => unit.damage_profile === 'warrior'))
  assert.ok(warriors.length > 0)
  assert.ok(warriors.every(unit => unit.effective_level === 10))
})

test('planning precedence, automatic supports, incomplete/empty domains and invalid inputs remain explicit', () => {
  const f = fixture()
  const opts = { overrides: f.overrides, damageOverrides: { spectre_effective_level: 8, shock_uptime: .2 } }
  const normal = prepareMinionComparison(f.b, f.r, opts)
  assert.equal(normal.snapshot.groups.find(g => g.id === 'lightning-wraith').inputs.effectiveLevel.value, 1, 'Specific file/group level precedes general level override')
  const conservative = prepareMinionComparison(f.b, f.r, { ...opts, case: 'conservative' })
  assert.equal(conservative.snapshot.groups.find(g => g.id === 'lightning-wraith').inputs.effectiveLevel.value, 7)
  assert.equal(conservative.assumptions.shock_uptime, 0)
  const reduced = prepareMinionComparison(f.b, f.r, { ...opts, case: 'reducedUptime' })
  assert.equal(reduced.assumptions.lightning_firing_uptime, .75)
  assert.equal(reduced.assumptions.shock_uptime, .2)
  f.b.character.spirit = null
  const unavailable = compareMinionOptions(f.b, f.r, { overrides: f.overrides })
  assert.equal(unavailable.completion, 'unavailable')
  assert.equal(unavailable.rows.length, 0)
  assert.ok(unavailable.diagnostics.some(d => d.code === 'empty-domain'))
  f.b.character.spirit = 0
  const small = compareMinionOptions(f.b, f.r, { overrides: f.overrides })
  assert.ok(small.rows.length > 0 && small.rows.length < 10)
  assert.ok(small.rows.every(row => row.candidate.resources.spirit.max === 0))
  const unsupported = compareMinionOptions(f.b, f.r, { overrides: { ...f.overrides, groups: { ...f.overrides.groups, warrior: { effective_level: 41 }, 'frost-mage': { effective_level: 41 } } } })
  assert.ok(unsupported.diagnostics.some(d => /supported effective level/.test(d.message)))
  for (const options of [null, [], { case: null }, { case: ['default'] }, { case: new String('default') }, { metric: 'bad' }, { sockets: 5 }, { damageOverrides: null }, { damageOverrides: { unknown: 1 } }, { damageOverrides: { shock_uptime: NaN } }, { overrides: { socket_count: 5 } }, { overrides: { support_sockets: 6 } }, { overrides: { groups: [] } }, { overrides: { groups: { warrior: { support_sockets: 1 } } } }]) assert.throws(() => prepareMinionComparison(f.b, f.r, options))
  for (const includeSupportVariants of [null, 1, 'true', []]) assert.throws(() => prepareMinionComparison(f.b, f.r, { includeSupportVariants }), /boolean/)
  for (const damageOverrides of [{ shock_uptime: NaN }, { spectre_effective_level: null }, { spectre_effective_level: 0 }, { spectre_effective_level: NaN }, { spectre_effective_level: '8' }]) {
    assert.throws(() => prepareMinionComparison(f.b, f.r, { case: 'conservative', overrides: f.overrides, damageOverrides }))
  }
  const qualityResearch = structuredClone(f.r)
  qualityResearch.conservative_scenario.damage_overrides = { ...qualityResearch.conservative_scenario.damage_overrides, frost_mage_quality: 0, bind_spectre_quality: 0 }
  for (const field of ['frost_mage_quality', 'bind_spectre_quality']) {
    for (const value of [null, .5, Number.MAX_SAFE_INTEGER + 1]) {
      for (const selectedCase of ['default', 'conservative']) assert.throws(() => prepareMinionComparison(f.b, qualityResearch, { case: selectedCase, overrides: f.overrides, damageOverrides: { [field]: value } }), /quality/)
    }
    assert.throws(() => prepareMinionComparison(f.b, f.r, { overrides: f.overrides, damageOverrides: { [field]: 0 } }), /quality/, 'Quality must use the common planning input')
  }
  const common = prepareMinionComparison(f.b, qualityResearch, { case: 'conservative', overrides: { ...f.overrides, quality: 11 } })
  assert.ok(common.snapshot.groups.every(g => g.inputs.quality.value === 11))
  assert.equal(common.assumptions.frost_mage_quality, 11)
  assert.equal(common.assumptions.bind_spectre_quality, 11)
  const previous = ['Deep Freeze', 'Elemental Army', 'Last Gasp', 'Magnified Area I']
  const best = ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I']
  const automatic = fixture(['frost-mage'], [...previous, ...best])
  automatic.b.current_minions.skeletal_frost_mages.supports = previous
  automatic.b.skills.uncut_support_gems = [{ tier: 3, count: 4, use_confirmed: false }]
  automatic.r.planning_catalog.skills.find(g => g.id === 'frost-mage').max_count = 1
  const result = compareMinionOptions(automatic.b, automatic.r, { overrides: automatic.overrides })
  assert.deepEqual(result.rows[0].candidate.allocations, [{ group: 'frost-mage', count: 1, supports: best }])
  assert.ok(result.rows.every(row => row.candidate.allocations.every(a => a.supports.length <= 4)))
  assert.deepEqual(automatic.b.current_minions.skeletal_frost_mages.supports, previous, 'Automatic planning preserves the observed setup')
})


test('Freeze calibration, custom combat inputs and source confidence survive exact search', () => {
  const f = fixture(['warrior', 'frost-mage', 'lightning-wraith'], ['Cold Attunement', 'Muster'])
  const overrides = { ...f.overrides, combat: { warrior_attack_uptime: .65, ranged_firing_uptime: .8, lightning_firing_uptime: .8, shock_uptime: .3, freeze_threshold: 210, enemy_cold_resistance: 50 } }
  const result = compareMinionOptions(f.b, f.r, { overrides })
  assert.equal(result.assumptions.warrior_attack_uptime, .65)
  assert.equal(result.assumptions.ranged_firing_uptime, .8)
  assert.equal(result.assumptions.freeze_threshold, 210)
  assert.equal(result.assumptions.freeze_window, 5)
  assert.equal(result.assumptions.enemy_life, undefined)
  for (const row of result.rows) {
    const pressure = row.candidate.metrics.freezePressure.singleTarget
    near(row.firstFreeze.buildupPerSecond, pressure)
    if (pressure > 0) near(row.firstFreeze.seconds, 100 / pressure)
    else assert.equal(row.firstFreeze.seconds, null)
    for (const a of row.candidate.assumptions) {
      assert.ok(a.source && a.patch && a.note, a.scope)
      assert.ok(['high', 'medium', 'low'].includes(a.confidence), a.scope)
    }
    const uptime = row.candidate.assumptions.find(a => a.scope === 'ranged_firing_uptime')
    assert.equal(uptime.source, 'Planning / caller override')
    assert.equal(uptime.confidence, 'low')
    assert.ok(row.candidate.assumptions.some(a => a.scope === 'freeze_formula' && a.confidence === 'high'))
  }
  const slower = compareMinionOptions(f.b, f.r, { overrides: { ...overrides, combat: { ...overrides.combat, freeze_threshold: 420 } } })
  assert.ok(slower.rows.some(row => row.controlScore < result.rows.find(other => composition(other.candidate.allocations) === composition(row.candidate.allocations))?.controlScore), 'Harder calibration can reduce absolute control credit')
  for (const [i, row] of slower.rows.entries()) {
    assert.notEqual(row.candidate.id, result.rows[i].candidate.id, 'Calibration inputs belong in identity')
    const previous = result.rows.find(other => key(other.candidate.allocations) === key(row.candidate.allocations))
    if (previous && row.firstFreeze.seconds !== null) near(row.firstFreeze.seconds, 2 * previous.firstFreeze.seconds)
  }
  const allocation = result.rows.find(row => row.candidate.metrics.freezePressure.singleTarget > 0).candidate.allocations
  const original = evaluateMusterCandidate(result.snapshot, result.assumptions, allocation).candidate
  for (const change of [{ freeze_window: .5 }, { freeze_window: 100 }, { enemy_life: 1 }, { enemy_life: 100000 }]) {
    const calibration = { ...result.assumptions, ...change }
    const candidate = evaluateMusterCandidate(result.snapshot, calibration, allocation).candidate
    assert.notEqual(candidate.id, original.id, 'Window and Life belong in the complete configuration identity')
    assert.deepEqual(candidate.metrics, original.metrics, 'Calibration changes scoring, not raw hit or capacity metrics')
    const context = prepareMinionComparison(f.b, f.r, { overrides, damageOverrides: change })
    for (const [key, value] of Object.entries(change)) assert.equal(context.assumptions[key], value)
  }
  for (const key of ['freeze_window', 'enemy_life']) for (const value of [0, -1, NaN, Infinity, null, '5']) {
    assert.throws(() => prepareMinionComparison(f.b, f.r, { case: 'conservative', overrides, damageOverrides: { [key]: value } }), /positive/, 'A preset cannot hide invalid original calibration')
  }
  for (const combat of [null, [], { bad: 1 }, { ranged_firing_uptime: 75 }, { warrior_attack_uptime: null }, { freeze_threshold: 0 }, { freeze_window: 0 }, { freeze_window: '5' }, { enemy_cold_resistance: 101 }, { pack_targets: .5 }, { pack_formation: ['ideal'] }, { pack_formation: 'wide' }, { pack_radius_metres: 0 }, { pack_radius_metres: NaN }, { pack_radius_metres: '2' }, { unknown_pack_coverage: 'wide' }, { pierce_followthrough: null }]) assert.throws(() => prepareMinionComparison(f.b, f.r, { overrides: { ...f.overrides, combat } }), /combat override/)
  const blank = prepareMinionComparison(f.b, f.r, { overrides: { ...f.overrides, combat: { warrior_attack_uptime: undefined, freeze_threshold: undefined } } })
  assert.equal(blank.assumptions.warrior_attack_uptime, f.r.damage_assumptions.warrior_attack_uptime)
  assert.equal(blank.assumptions.freeze_threshold, 4746)
  for (const [selectedCase, melee, ranged] of [['rangedDowntime', .65, .75], ['equalUptime', .75, .75]]) {
    const preset = prepareMinionComparison(f.b, f.r, { overrides, case: selectedCase })
    assert.equal(preset.assumptions.warrior_attack_uptime, melee)
    assert.equal(preset.assumptions.ranged_firing_uptime, ranged)
    assert.equal(preset.assumptions.lightning_firing_uptime, ranged)
    assert.equal(preset.assumptions.shock_uptime, .3)
    assert.equal(preset.assumptions.freeze_threshold, 210)
    assert.ok(preset.snapshot.assumptionEvidence.ranged_firing_uptime.note.includes('75%'))
  }
  const invalid = structuredClone(f.r)
  invalid.assumption_evidence.ranged_firing_uptime.confidence = 'certain'
  assert.throws(() => prepareMinionComparison(f.b, invalid), /assumption evidence/)
  const incomplete = structuredClone(f.r)
  delete incomplete.assumption_evidence.ranged_firing_uptime
  assert.throws(() => prepareMinionComparison(f.b, incomplete), /Missing assumption evidence/)
  delete incomplete.assumption_evidence
  assert.throws(() => prepareMinionComparison(f.b, incomplete), /Assumption evidence/)
})

test('progression comes from required common gem bands, supports an enemy override, and preserves legacy Cold values', () => {
  for (const [gem, level, armour, threshold] of [[1, 2, 6, 240], [7, 24, 126, 4746], [10, 38, 364, 12558]]) {
    const result = prepareMinionComparison(journal, research, { overrides: { effective_level: gem } })
    assert.equal(result.commonGemLevel, gem)
    assert.equal(result.target.level, level)
    assert.equal(result.assumptions.enemy_armour, armour)
    assert.equal(result.assumptions.freeze_threshold, threshold)
    for (const type of ['cold', 'fire', 'lightning']) assert.equal(result.assumptions[`enemy_${type}_resistance`], 30)
    assert.ok(result.snapshot.groups.every(g => g.inputs.effectiveLevel.value === gem))
  }
  const automatic = prepareMinionComparison(journal, research)
  assert.equal(automatic.commonGemLevel, 7)
  const omitted = { enemy_level: undefined, enemy_armour: undefined, enemy_cold_resistance: undefined, enemy_fire_resistance: undefined, enemy_lightning_resistance: undefined, enemy_life: undefined, freeze_window: undefined, freeze_threshold: undefined, spectre_effective_level: undefined }
  assert.deepEqual(prepareMinionComparison(journal, research, { damageOverrides: omitted }), automatic, 'Undefined optional inputs behave like omitted inputs')
  const b = structuredClone(journal); b.character.level = 90
  assert.deepEqual(prepareMinionComparison(b, research).assumptions, automatic.assumptions, 'Character/gear observations cannot move the progression estimate')
  const supplied = prepareMinionComparison(journal, research, { case: 'conservative', overrides: { effective_level: 10, target: { level: 20, cold_resistance: -25, fire_resistance: 0, armour: 0, freeze_threshold: 210 } } })
  assert.equal(supplied.target.level, 20)
  assert.equal(supplied.assumptions.enemy_armour, 0)
  assert.equal(supplied.assumptions.enemy_cold_resistance, -25)
  assert.equal(supplied.assumptions.enemy_fire_resistance, 0)
  assert.equal(supplied.assumptions.enemy_lightning_resistance, 30)
  assert.equal(supplied.assumptions.freeze_threshold, 210)
  assert.equal(supplied.snapshot.groups.find(g => g.id === 'lightning-wraith').inputs.effectiveLevel.value, 7)
  for (const cold of [0, -25, 50, 100]) {
    const legacy = prepareMinionComparison(journal, research, { overrides: { combat: { enemy_cold_resistance: cold, freeze_threshold: 210 } } })
    assert.equal(legacy.assumptions.enemy_cold_resistance, cold)
    assert.equal(legacy.assumptions.enemy_fire_resistance, 0)
    assert.equal(legacy.assumptions.enemy_lightning_resistance, 0)
    assert.equal(legacy.assumptions.enemy_armour, 0)
    assert.match(legacy.snapshot.assumptionEvidence.enemy_armour.note, /unmitigated assumptions/)
    for (const target of [{}, { level: undefined }, { armour: undefined }, { freeze_threshold: 420 }, { life: 600.5 }]) {
      const edited = prepareMinionComparison(journal, research, { overrides: { combat: { enemy_cold_resistance: cold, freeze_threshold: 210 }, target }, damageOverrides: omitted })
      assert.deepEqual([edited.assumptions.enemy_armour, edited.assumptions.enemy_fire_resistance, edited.assumptions.enemy_lightning_resistance], [0, 0, 0], 'Blank controls and Freeze calibration do not replace legacy defenses')
      assert.equal(edited.assumptions.freeze_threshold, target.freeze_threshold ?? 210)
      assert.equal(edited.assumptions.enemy_life, target.life)
    }
  }
  for (const [key, targetKey] of [['enemy_armour', 'armour'], ['enemy_cold_resistance', 'cold_resistance'], ['enemy_fire_resistance', 'fire_resistance'], ['enemy_lightning_resistance', 'lightning_resistance'], ['freeze_threshold', 'freeze_threshold']]) assert.throws(() => prepareMinionComparison(journal, research, { case: 'conservative', overrides: { target: { [targetKey]: 30 } }, damageOverrides: { [key]: NaN } }), /armour|resistance|threshold/)
  const outside = prepareMinionComparison(journal, research, { overrides: { effective_level: 20, gem_level_bonus: 6 } })
  assert.equal(outside.target.level, 81)
  assert.equal(outside.target.levelSource, 'inferred default')
  assert.equal(outside.assumptions.freeze_threshold, 1351620)
  assert.equal(outside.assumptions.enemy_armour, 5081)
  assert.throws(() => prepareMinionComparison(journal, research, { overrides: { effective_level: 21 } }), /Invalid assumed shared effective level/)
  for (const target of [null, [], { label: 'Boss' }, { level: 0 }, { level: 86 }, { level: 1.5 }, { armour: -1 }, { armour: null }, { cold_resistance: '0' }, { fire_resistance: 101 }, { lightning_resistance: -101 }, { freeze_threshold: 0 }, ...[0, -1, NaN, Infinity, null, '5'].map(life => ({ life }))]) {
    assert.throws(() => prepareMinionComparison(journal, research, { case: 'conservative', overrides: { target } }), /target override/)
  }
})

test('inferred enemy level is monotonic from gem level 1 to 20 and holds at inferred default 81 for levels 19–20', () => {
  const inferredLevels = []
  for (let gem = 1; gem <= 20; gem++) {
    const prepared = prepareMinionComparison(journal, research, { overrides: { effective_level: gem } })
    inferredLevels.push(prepared.target.level)
    if (gem > 1) {
      assert.ok(prepared.target.level >= inferredLevels[gem - 2], `Gem level ${gem} dropped inferred enemy level from ${inferredLevels[gem - 2]} to ${prepared.target.level}`)
    }
    if (gem <= 18) {
      assert.equal(prepared.target.levelSource, 'inferred from common gem level')
      assert.equal(prepared.snapshot.diagnostics.some(d => d.code === 'assumed-enemy-level'), false)
    } else {
      assert.equal(prepared.target.level, 81)
      assert.equal(prepared.target.levelSource, 'inferred default')
      assert.equal(prepared.assumptions.enemy_armour, 5081)
      assert.equal(prepared.assumptions.freeze_threshold, 1351620)
      assert.equal(prepared.assumptions.pack_freeze_threshold, 225270)
      const notice = prepared.snapshot.diagnostics.find(d => d.code === 'assumed-enemy-level')
      assert.ok(notice, `Gem level ${gem} must report the held inferred-default notice`)
      assert.match(notice.message, /inferred default enemy level 81/)
      assert.doesNotMatch(notice.message, /;/)
    }
  }
  assert.equal(inferredLevels[17], 81, 'Gem level 18 hits inferred enemy level 81')
  assert.equal(inferredLevels[18], 81, 'Gem level 19 holds at inferred default 81')
  assert.equal(inferredLevels[19], 81, 'Gem level 20 holds at inferred default 81')
  for (const gem of [18, 19, 20]) {
    const explicit = prepareMinionComparison(journal, research, { overrides: { effective_level: gem, target: { level: 85 } } })
    assert.equal(explicit.target.level, 85)
    assert.equal(explicit.target.levelSource, 'supplied')
    assert.equal(explicit.snapshot.diagnostics.some(d => d.code === 'assumed-enemy-level'), false)
  }
})

test('mitigated Physical/Cold mixed armies match independent hit arithmetic, absolute control and exhaustive winners', () => {
  const f = fixture(['warrior', 'frost-mage'], ['Heft', 'Brutality I', 'Cold Attunement', 'Controlled Destruction', 'Meat Shield I', 'Muster'])
  f.overrides.effective_level = 10
  for (const id of ['warrior', 'frost-mage']) delete f.overrides.groups[id].effective_level
  for (const target of [
    { level: 38, armour: 364, cold_resistance: 50, fire_resistance: 30, lightning_resistance: 30 },
    { level: 24, armour: 126, cold_resistance: -25, fire_resistance: 0, lightning_resistance: 0 },
    { level: 38, armour: 1e6, cold_resistance: 100, fire_resistance: 0, lightning_resistance: 0 },
    { level: 38, armour: 0, cold_resistance: 0, fire_resistance: 0, lightning_resistance: 0, freeze_threshold: 210, life: 64 },
    { level: 38, armour: 0, cold_resistance: 99, fire_resistance: 0, lightning_resistance: 0, freeze_threshold: 210 },
  ]) {
    const options = { overrides: { ...f.overrides, target } }
    const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, options)
    const expected = []
    for (let warrior = assumptions.enemy_life === undefined ? 1 : 0; warrior <= 2; warrior++) for (let mage = 0; mage <= 2; mage++) {
      if (Math.max(0, warrior - 1) * 2 + mage * 2 > 5) continue
      const names = id => f.r.planning_catalog.supports.filter(s => s.compatible_groups.includes(id)).map(s => s.name)
      for (const ws of warrior ? subsets(names('warrior')).filter(s => s.length <= 4) : [[]]) for (const ms of mage ? subsets(names('frost-mage')).filter(s => s.length <= 4) : [[]]) {
        const rows = [{ group: 'warrior', count: warrior, supports: ws }, { group: 'frost-mage', count: mage, supports: ms }].filter(a => a.count)
        let damage = 0, pack = 0, freeze = 0, freezePack = 0, durability = 0
        for (const a of rows) {
          const has = name => a.supports.includes(name), melee = a.group === 'warrior'
          const muster = has('Muster') ? 1 + .07 * rows.length : 1
          // Pinned actor-20 endpoints, native crit probabilities and 1.25 s Mage interval.
          const components = melee ? [[24, 45, 0, 0, .05, .5, 1, 1]] : [[0, 0, 36, 54, .11, .8, 1, 2], [0, 0, 29, 43, .23, .8, 3, 2]]
          for (const [pmin, pmax, cmin, cmax, crit, rate, targets, buildup] of components) {
            const pminTotal = pmin + (has('Brutality I') ? (pmin + cmin) * .25 : 0)
            const pmaxTotal = (pmax + (has('Brutality I') ? (pmax + cmax) * .25 : 0)) * (has('Heft') ? 1.3 : 1)
            let physical = (pminTotal + pmaxTotal) / 2
            let cold = ((cmin + cmax) / 2 + (has('Cold Attunement') ? (pmin + pmax + cmin + cmax) / 2 * .25 : 0)) * (has('Brutality I') ? .5 : 1)
            const scale = muster * (has('Controlled Destruction') ? 1.3 : 1) * (has('Meat Shield I') ? .65 : 1)
            physical *= scale; cold *= scale
            const chance = has('Controlled Destruction') ? 0 : crit
            const armour = value => value * (1 - (value ? Math.min(.75, target.armour / (target.armour + 10 * value)) : 0))
            const physicalHit = armour(physical) * (1 - chance) + armour(physical * 2) * chance
            const coldHit = cold * (1 + chance) * (1 - target.cold_resistance / 100)
            damage += (physicalHit + coldHit) * rate * a.count
            pack += (physicalHit + coldHit) * rate * targets * a.count
            freeze += coldHit * rate * buildup * a.count
            freezePack += coldHit * rate * buildup * targets * a.count
          }
          durability += (melee ? 779 : 469) * a.count / (has('Meat Shield I') ? .65 : 1)
        }
        const metrics = { damage: { singleTarget: damage, multipleMobs: pack, averageDps: (damage + pack) / 2 }, freezePressure: { singleTarget: freeze, multipleMobs: freezePack, averageDps: (freeze + freezePack) / 2 }, durability }
        const { candidate, reasons } = evaluateMusterCandidate(snapshot, assumptions, rows)
        assert.ok(candidate, reasons?.join(', '))
        for (const field of ['damage', 'freezePressure']) for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) near(candidate.metrics[field][metric], metrics[field][metric])
        near(candidate.metrics.durability, durability)
        expected.push({ ...candidate, metrics })
      }
    }
    if (target.life === 64) {
      const army = supports => expected.find(c => c.allocations.length === 2 && c.allocations.every(a => a.count === 1 && JSON.stringify(a.supports) === JSON.stringify(a.group === 'warrior' ? supports : [])))
      const fast = army(['Brutality I']), slow = army(['Brutality I', 'Meat Shield I'])
      assert.equal(fast.metrics.freezePressure.singleTarget, slow.metrics.freezePressure.singleTarget)
      assert.ok(fast.metrics.damage.singleTarget > slow.metrics.damage.singleTarget)
      assert.equal(timelyControl(fast.metrics, assumptions, 'singleTarget'), 0)
      assert.ok(timelyControl(slow.metrics, assumptions, 'singleTarget') > 0, 'Less Physical damage leaves time for the same Cold source to freeze')
    }
    for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) for (const includeSupportVariants of [false, true]) {
      const oracle = rankMinionCandidates(consume => expected.forEach(consume), metric, includeSupportVariants, assumptions)
      const actual = compareMinionOptions(f.b, f.r, { ...options, metric, includeSupportVariants })
      for (const field of ['damage', 'durability', 'freezePressure']) near(actual.reference[field], oracle.reference[field])
      assert.deepEqual(actual.rows.map(r => r.candidate.id), oracle.rows.map(r => r.candidate.id))
      actual.rows.forEach((row, i) => near(row.fitScore, oracle.rows[i].fitScore))
      for (const row of actual.rows) near(row.controlScore, timelyControl(row.candidate.metrics, assumptions, metric))
    }
  }
})

test('optimistic control bounds retain a slower useful completion when maximum DPS kills before Freeze', () => {
  const calibration = { enemy_life: 150, freeze_threshold: 210, freeze_window: 5, pack_targets: 1 }
  const candidate = (id, damage, durability, pressure) => ({ id, allocations: [{ group: id, count: 1, supports: [] }], metrics: { damage: { singleTarget: damage, multipleMobs: damage, averageDps: damage }, durability, freezePressure: { singleTarget: pressure, multipleMobs: pressure, averageDps: pressure } }, scenario: { id: 'regular' } })
  const leaders = [candidate('anchor', 2000, 0, 0), ...Array.from({ length: 12 }, (_, i) => candidate(`leader-${i}`, 400, 1000, 0))]
  const fast = candidate('fast', 100, 1000, 210 / (2.1 * 1.8))
  const slow = candidate('slow', 50, 1000, fast.metrics.freezePressure.singleTarget)
  assert.equal(timelyControl(fast.metrics, calibration, 'singleTarget'), 0)
  near(timelyControl(slow.metrics, calibration, 'singleTarget'), 80)
  for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) for (const variants of [false, true]) {
    const all = [...leaders, fast, slow]
    const expected = rankMinionCandidates(consume => all.forEach(consume), metric, variants, calibration)
    let retained = false
    const actual = rankMinionCandidates((consume, canImprove, reference) => {
      leaders.forEach(consume)
      if (canImprove(fast.metrics)) {
        if (reference) retained = true
        consume(fast); consume(slow)
      }
    }, metric, variants, calibration)
    assert.equal(retained, true, 'Branch bound ignores pessimistic maximum-DPS lifetime')
    assert.deepEqual(actual.rows, expected.rows)
    assert.equal(actual.rows[1].candidate.id, 'slow')
    near(actual.rows[1].fitScore, 37.5)
  }
})


test('prepared Muster loadouts follow pack size and mutable allowed-support inputs', () => {
  const f = fixture(['warrior', 'wolf-pack'], ['Muster', 'Loyalty', 'Meat Shield I', 'Heft'])
  f.overrides.effective_level = 20
  const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
  const allowed = ['Muster', 'Loyalty', 'Meat Shield I', 'Heft']
  const visit = createMusterRankingSearch(snapshot, assumptions, allowed, 'averageDps', true)
  const replay = producer => rankMinionCandidates((consume, bound, reference) => producer(consume, undefined, bound, reference ? undefined : 'averageDps', reference), 'averageDps', false, assumptions)
  const wolf = snapshot.groups.find(g => g.id === 'wolf-pack')
  for (const change of [
    () => {},
    () => { wolf.actorsPerCount = 7; wolf.inputs.quality.value = 20 },
    () => { wolf.actorsPerCount = 4; wolf.inputs.effectiveLevel.value = 7 },
    () => { assumptions.enemy_armour = 2000; assumptions.enemy_fire_resistance = 75; assumptions.enemy_lightning_resistance = -25 },
    () => { allowed.splice(allowed.indexOf('Muster'), 1) },
    () => { allowed.length = 0 },
    () => { allowed.push('Muster', 'Heft') },
  ]) {
    change()
    const exhaustive = rankMinionCandidates(consume => searchMusterMinions(snapshot, assumptions, consume, undefined, allowed), 'averageDps', false, assumptions)
    for (const producer of [visit, visit.batch]) {
      const fresh = createMusterRankingSearch(snapshot, assumptions, allowed, 'averageDps', true)
      const expected = replay(producer === visit ? fresh : fresh.batch)
      const actual = replay(producer)
      assert.deepEqual(actual, expected)
      assert.deepEqual(actual.reference, exhaustive.reference)
      assert.deepEqual(actual.rows, exhaustive.rows)
      for (const { candidate } of actual.rows) {
        candidate.units[0]?.base_spirit.fill(999)
        candidate.allocations[0]?.supports.push('consumer edit')
        candidate.metrics.damage.averageDps = -1
      }
      assert.deepEqual(replay(producer), expected, 'Consumer edits cannot poison prepared pack loadouts or equivalence classes')
    }
  }
})

test('replayed Muster search invalidates presence, ability and firing basis without exposing mutable inputs', () => {
  const f = fixture(['warrior', 'frost-mage', 'lightning-wraith'], ['Cold Attunement', 'Muster'])
  const evidence = { source: 'Explicit user fixture', patch: 'fixture patch', confidence: 'medium', note: 'Assumed fractions; not measured game behavior.' }
  f.overrides.groups.warrior.presence = { present: 1, acting: 1, evidence }
  const { snapshot, assumptions } = prepareMinionComparison(f.b, f.r, { overrides: f.overrides })
  const visit = createMusterRankingSearch(snapshot, assumptions)
  const replay = () => { const rows = []; visit(c => rows.push(c)); return rows }
  const initial = replay(), selected = snapshot.groups.find(g => g.id === 'warrior')
  const first = initial.find(c => c.units.some(u => u.name === selected.skill.name))
  const { scope, value, ...reportedEvidence } = first.assumptions.find(a => a.scope === 'warrior.presence')
  assert.deepEqual(reportedEvidence, evidence, 'Proposal preserves imported source, patch, confidence and note')
  first.units.find(u => u.name === selected.skill.name).presence.present = 0
  first.assumptions.find(a => a.scope === 'warrior.presence').value.acting = 0
  assert.deepEqual(replay(), searchMusterMinions(snapshot, assumptions).candidates)
  for (const presence of [{ present: 0, acting: 0 }, { present: .5, acting: 0 }, { present: .5, acting: .25 }, { present: 1, acting: 1 }]) {
    selected.inputs.presence.value = presence
    const rows = replay()
    assert.deepEqual(rows, searchMusterMinions(snapshot, assumptions).candidates)
    for (const row of rows) assert.deepEqual(row, evaluateMusterCandidate(snapshot, assumptions, row.allocations).candidate)
    const both = rows.find(c => c.allocations.length === 2 && c.allocations.some(a => a.group === 'warrior') && c.allocations.some(a => a.group === 'frost-mage' && a.supports.includes('Muster')))
    assert.equal(both.scenario.revivingTypes.length, 2)
    assert.equal(both.revivingTypes.length, 2, 'Selected identity survives zero presence')
    near(both.scenario.multiplier, 1.14)
    assert.deepEqual(both.units.find(u => u.name === selected.skill.name).presence, presence)
  }
  const partial = snapshot.groups.find(g => g.id === 'frost-mage')
  selected.inputs.presence.value = { present: 0, acting: 0 }
  partial.inputs.presence.value = { present: .5, acting: .25 }
  assumptions.warrior_attack_uptime = 0
  assumptions.ranged_firing_uptime = .2
  const conditional = replay()
  assumptions.uptime_basis = 'encounter'
  const aggregate = replay()
  assert.deepEqual(aggregate, searchMusterMinions(snapshot, assumptions).candidates)
  const one = rows => rows.find(c => c.allocations.length === 2 && c.allocations.every(a => a.count === 1 && !a.supports.length) && c.allocations.some(a => a.group === 'frost-mage') && c.allocations.some(a => a.group === 'warrior'))
  assert.notEqual(one(conditional).id, one(aggregate).id)
  near(one(aggregate).metrics.damage.singleTarget, one(conditional).metrics.damage.singleTarget * 4)
})


test('comparison owns prepared inputs before progress callbacks and later calls see source edits', () => {
  const f = fixture(['warrior', 'frost-mage'], ['Cold Attunement', 'Muster'])
  const options = { overrides: f.overrides }
  const stripElapsed = value => JSON.parse(JSON.stringify(value, (key, field) => key === 'elapsedMs' ? undefined : field))
  const expected = stripElapsed(compareMinionOptions(f.b, f.r, options))
  let changed = false
  const actual = compareMinionOptions(f.b, f.r, options, progress => {
    if (progress.stage !== 'searching' || changed) return
    changed = true
    f.r.planning_catalog.supports.find(s => s.name === 'Muster').compatible_groups = []
    f.overrides.groups['frost-mage'].base_spirit.fill(3)
    f.r.planning_catalog.skills.find(s => s.id === 'frost-mage').max_count = 1
  })
  assert.equal(changed, true)
  assert.deepEqual(stripElapsed(actual), expected, 'Progress callbacks cannot mutate the active comparison through caller aliases')
  const later = stripElapsed(compareMinionOptions(f.b, f.r, options))
  assert.notDeepEqual(later.reference, expected.reference, 'The next comparison must use the changed source inputs')
  assert.equal(Object.isFrozen(f.r.planning_catalog), false)
})

test('defaultPublicJournal runs neutral public comparisons with opt-in Hound and configurable free Warriors', () => {
  const neutral = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 0, effective_level: 7, require_full_supports: false, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])) },
  })
  assert.equal(neutral.snapshot.resources.freeWarriorsFromSceptre.value, 0)
  assert.equal(neutral.rows.length, 0, 'Zero Spirit with 0 free Warriors cannot summon Warriors and never ranks an empty army')
  assert.ok(neutral.diagnostics.some(d => d.code === 'insufficient-spirit' && /0 Spirit/.test(d.message)))

  const rattling = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 0, effective_level: 7, free_warriors_from_sceptre: 2, require_full_supports: false, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])) },
  })
  assert.equal(rattling.snapshot.resources.freeWarriorsFromSceptre.value, 2)
  assert.equal(rattling.snapshot.resources.freeWarriorsFromSceptre.kind, 'assumed')
  assert.ok(rattling.rows.some(r => r.candidate.allocations.some(a => a.group === 'warrior' && a.count === 2)))
  assert.ok(rattling.rows.every(r => r.candidate.resources.spirit.max === 0))
  const unsupported = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 0, effective_level: 7, free_warriors_from_sceptre: 2, require_full_supports: false, max_support_gems: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])) },
  })
  const warriorRow = unsupported.rows.find(r => r.candidate.allocations.some(a => a.group === 'warrior' && a.count === 2 && a.supports.length === 0))
  assert.ok(warriorRow, 'Unsupported two-Warrior row must be present with max_support_gems: 0')
  assert.equal(warriorRow.candidate.metrics.freezePressure.averageDps, 0)
  assert.ok(warriorRow.candidate.assumptions.some(a => a.scope === 'Free Warriors from sceptre' && a.value === 2))

  const defaultHound = prepareMinionComparison(defaultPublicJournal, research, { overrides: { spirit: 0, effective_level: 7 } })
  assert.equal(defaultHound.snapshot.groups.find(g => g.id === 'hound').eligible, false, 'Infernal Hound starts locked by default for non-Infernalists')
  assert.equal(defaultHound.snapshot.groups.find(g => g.id === 'hound').inputs.summoned.value, false)
  const infernalistHound = prepareMinionComparison(defaultPublicJournal, research, { overrides: { spirit: 0, effective_level: 7, ascendancy: { class: 'infernalist' } } })
  assert.equal(infernalistHound.snapshot.groups.find(g => g.id === 'hound').eligible, true, 'Choosing Infernalist unlocks Infernal Hound opt-in')
  assert.equal(infernalistHound.snapshot.groups.find(g => g.id === 'hound').inputs.summoned.value, false)
  const optedHound = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 0, effective_level: 7, require_full_supports: false, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, s.id === 'hound' ? { unlocked: true, summoned: true } : { summoned: false }])) },
  })
  assert.ok(optedHound.rows.some(r => r.candidate.allocations.some(a => a.group === 'hound' && a.count === 1)))
  assert.ok(optedHound.rows.every(r => r.candidate.units.every(u => u.quality === 0)))
})

test('Free Warriors from sceptre provenance is omitted when Warrior sceptre grant is unavailable', () => {
  const noGrant = createDefaultPlanningJournal()
  noGrant.equipment.sceptre.granted_skill = 'Level 10 Discipline'
  for (const freeWarriors of [2, 0]) {
    const compared = compareMinionOptions(noGrant, research, {
      overrides: { spirit: 30, effective_level: 7, free_warriors_from_sceptre: freeWarriors, require_full_supports: false, max_support_gems: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])) },
    })
    assert.ok(compared.rows.length > 0)
    for (const row of compared.rows) {
      assert.equal(row.candidate.assumptions.some(a => a.scope === 'Free Warriors from sceptre'), false, `Inapplicable free_warriors_from_sceptre (${freeWarriors}) must not appear as active provenance`)
    }
  }
})

test('added_attack_cold damageOverrides produce distinct results, value-match evidence and isolate candidate.assumptions from mutation', () => {
  const warriorOnly = { spirit: 0, effective_level: 7, free_warriors_from_sceptre: 2, require_full_supports: false, max_support_gems: 0, groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' }])) }
  const neutral = compareMinionOptions(defaultPublicJournal, research, { overrides: warriorOnly })
  const withCold = compareMinionOptions(defaultPublicJournal, research, { overrides: warriorOnly, damageOverrides: { added_attack_cold: [1, 4] } })
  const neutralRow = neutral.rows.find(r => r.candidate.allocations.some(a => a.group === 'warrior'))
  const coldRow = withCold.rows.find(r => r.candidate.allocations.some(a => a.group === 'warrior'))
  assert.ok(neutralRow && coldRow)
  assert.notEqual(coldRow.candidate.id, neutralRow.candidate.id)
  assert.equal(neutralRow.candidate.metrics.freezePressure.averageDps, 0)
  assert.ok(coldRow.candidate.metrics.freezePressure.averageDps > 0)
  assert.ok(coldRow.candidate.metrics.damage.averageDps > neutralRow.candidate.metrics.damage.averageDps)

  // Verify value-based evidence matching across distinct array instances and mutation isolation.
  const prepared = prepareMinionComparison(defaultPublicJournal, research, { overrides: warriorOnly, damageOverrides: { added_attack_cold: [1, 4] } })
  const distinctAssumptions = { ...prepared.assumptions, added_attack_cold: [1, 4] }
  const evaluated = evaluateMinionCandidate(prepared.snapshot, distinctAssumptions, [{ group: 'warrior', count: 2, supports: [] }])
  assert.ok(evaluated.candidate)
  const coldAssumption = evaluated.candidate.assumptions.find(a => a.scope === 'added_attack_cold' && a.source === 'Planning / caller override')
  assert.ok(coldAssumption, 'Value-equivalent array must retain declared override evidence instead of falling back to generic caller note')
  assert.deepEqual(coldAssumption.value, [1, 4])
  coldAssumption.value[0] = 999
  assert.deepEqual(distinctAssumptions.added_attack_cold, [1, 4], 'Mutating candidate.assumptions must not mutate live assumptions.added_attack_cold')
  assert.deepEqual(prepared.snapshot.assumptionEvidence.added_attack_cold.value, [1, 4])

  const coldRowAssumption = coldRow.candidate.assumptions.find(a => a.scope === 'added_attack_cold' && a.source === 'Planning / caller override')
  assert.ok(coldRowAssumption)
  coldRowAssumption.value[0] = 777
  assert.deepEqual(withCold.assumptions.added_attack_cold, [1, 4])
  const replay = compareMinionOptions(defaultPublicJournal, research, { overrides: warriorOnly, damageOverrides: { added_attack_cold: [1, 4] } })
  const replayRow = replay.rows.find(r => r.candidate.allocations.some(a => a.group === 'warrior'))
  assert.deepEqual(replayRow.candidate.metrics, coldRow.candidate.metrics)
})
