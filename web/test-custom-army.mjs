import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { scoreArmyMetrics, summarizeHitsByUnit } from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal } from './src/minion-planning.ts'
import { publicDefaultInputs } from './src/share-url.ts'

// Fixed Spirit and gem levels keep the budget-bound tests independent of UI presets.
const research = loadResolvedMinionCatalog()
const fixedInputs = { ...publicDefaultInputs, spirit: 100, gem_level_bonus: 0, groups: { warrior: { effective_level: 7 } } }
const result = compareMinionOptions(defaultPublicJournal, research, { overrides: fixedInputs })
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ''} ${actual} != ${expected}`)
const unranked = prepared => ({ ...prepared, reference: { damage: 0, durability: 0, freezePressure: 0 }, rows: [] })
const warrior = (count, supports = []) => ({ group: 'warrior', count, supports })

test('loading #1 reproduces its exact scores with matchedRank 1 and zero deltas in well under a few milliseconds', () => {
  const top = result.rows[0]
  const custom = compareCustomArmy(result, top.candidate.allocations)
  assert.equal(custom.status, 'feasible')
  assert.equal(custom.candidate.id, top.candidate.id)
  for (const key of ['fitScore', 'safetyScore', 'protectionScore', 'dpsScore', 'controlScore']) assert.equal(custom[key], top[key], key)
  assert.deepEqual(custom.candidate.metrics, top.candidate.metrics)
  assert.deepEqual(custom.capacity, top.capacity)
  assert.deepEqual(custom.rawDamage, top.rawDamage)
  assert.deepEqual(custom.freezeControl, top.freezeControl)
  assert.deepEqual(custom.firstFreeze, top.firstFreeze)
  assert.deepEqual(custom.unitBreakdowns, top.unitBreakdowns)
  assert.equal(custom.matchedRank, 1)
  assert.deepEqual(custom.reasons, [])
  assert.deepEqual(custom.vsTop, { bossDpsDelta: 0, bossDpsPercent: 0, packDpsDelta: 0, packDpsPercent: 0, averageDpsDelta: 0, averageDpsPercent: 0, fitDelta: 0, spareSpiritDelta: 0, firstFreezeDelta: top.firstFreeze?.seconds == null ? null : 0, packFirstFreezeDelta: top.freezeControl.multipleMobs.firstFreeze?.seconds == null ? null : 0, capacityDelta: 0 })
  // Allocation order and support order do not change the match.
  const shuffled = [...top.candidate.allocations].reverse().map(a => ({ ...a, supports: [...a.supports].reverse() }))
  assert.equal(compareCustomArmy(result, shuffled).matchedRank, 1)
  for (const [index, row] of result.rows.entries()) assert.equal(compareCustomArmy(result, row.candidate.allocations).matchedRank, index + 1)
  const times = Array.from({ length: 41 }, () => {
    const started = performance.now()
    compareCustomArmy(result, top.candidate.allocations)
    return performance.now() - started
  }).sort((a, b) => a - b)
  assert.ok(times[20] < 5, `median ${times[20]} ms`)
  assert.equal(JSON.stringify(result.rows[0]), JSON.stringify(top), 'Comparison never mutates the ranked rows')
})

test('a weaker feasible army reports exact signed deltas against #1, including Muster type changes', () => {
  const top = result.rows[0], second = result.rows[1]
  const custom = compareCustomArmy(result, second.candidate.allocations)
  assert.equal(custom.matchedRank, 2)
  assert.equal(custom.fitScore, second.fitScore)
  const damage = second.candidate.metrics.damage, topDamage = top.candidate.metrics.damage
  near(custom.vsTop.bossDpsDelta, damage.singleTarget - topDamage.singleTarget)
  near(custom.vsTop.bossDpsPercent, 100 * (damage.singleTarget - topDamage.singleTarget) / topDamage.singleTarget)
  near(custom.vsTop.packDpsDelta, damage.multipleMobs - topDamage.multipleMobs)
  near(custom.vsTop.packDpsPercent, 100 * (damage.multipleMobs - topDamage.multipleMobs) / topDamage.multipleMobs)
  near(custom.vsTop.averageDpsPercent, 100 * (damage.averageDps - topDamage.averageDps) / topDamage.averageDps)
  near(custom.vsTop.fitDelta, second.fitScore - top.fitScore)
  assert.ok(custom.vsTop.fitDelta < 0)
  assert.equal(custom.vsTop.spareSpiritDelta, second.candidate.resources.spirit.remaining - top.candidate.resources.spirit.remaining)
  assert.equal(custom.vsTop.capacityDelta, second.capacity.available - top.capacity.available)

  // Dropping Frost Mages from a 2-type Muster army leaves one Undead type, so Muster falls from +14% to +7% on the Warriors.
  const warriors = warrior(2, ['Brutality I', 'Heavy Swing', 'Heft', 'Muster'])
  const withMages = compareCustomArmy(result, [{ group: 'frost-mage', count: 1, supports: ['Cold Attunement', 'Controlled Destruction'] }, warriors])
  assert.equal(withMages.status, 'feasible')
  const alone = compareCustomArmy(result, [warriors])
  assert.equal(alone.status, 'feasible')
  assert.equal(alone.matchedRank, null)
  near(withMages.candidate.scenario.multiplier, 1.14)
  near(alone.candidate.scenario.multiplier, 1.07)
  assert.deepEqual(alone.candidate.scenario.revivingTypes, ['warrior'])
  // Raw hits before armour scale linearly. Mitigated damage does not, because armour depends on hit size.
  const before = summarizeHitsByUnit(withMages.hitComponents, withMages.candidate.units, 'raw')[withMages.candidate.allocations.findIndex(a => a.group === 'warrior')].singleTarget
  near(alone.rawDamage.singleTarget, before * 1.07 / 1.14, 'Warrior raw damage scales with the Muster multiplier')
  const expected = evaluateMusterCandidate(result.snapshot, result.assumptions, [warriors]).candidate
  const scores = scoreArmyMetrics(expected.metrics, result.reference, result.metric, result.assumptions)
  assert.equal(alone.fitScore, scores.fitScore)
  near(alone.vsTop.bossDpsDelta, expected.metrics.damage.singleTarget - topDamage.singleTarget)
  assert.equal(alone.vsTop.spareSpiritDelta, expected.resources.spirit.remaining - top.candidate.resources.spirit.remaining)
  assert.ok(alone.vsTop.spareSpiritDelta > 0)
  assert.ok(alone.vsTop.bossDpsPercent < 0)

  // First Freeze deltas compare seconds when both armies have modeled buildup (both boss and pack).
  const freezing = { ...result, rows: result.rows.filter(row => row.firstFreeze?.seconds != null && row.freezeControl.multipleMobs.firstFreeze?.seconds != null) }
  const [freezeTop, other] = freezing.rows
  const freezeCompare = compareCustomArmy(freezing, other.candidate.allocations)
  near(freezeCompare.vsTop.firstFreezeDelta, other.firstFreeze.seconds - freezeTop.firstFreeze.seconds)
  near(freezeCompare.vsTop.packFirstFreezeDelta, other.freezeControl.multipleMobs.firstFreeze.seconds - freezeTop.freezeControl.multipleMobs.firstFreeze.seconds)
  const noFreezeTop = {
    ...result,
    rows: [
      {
        ...result.rows[0],
        firstFreeze: { ...result.rows[0].firstFreeze, seconds: null },
        freezeControl: {
          ...result.rows[0].freezeControl,
          multipleMobs: { ...result.rows[0].freezeControl.multipleMobs, firstFreeze: { ...result.rows[0].freezeControl.multipleMobs.firstFreeze, seconds: null } },
        },
      },
      ...result.rows.slice(1),
    ],
  }
  const noFreezeCompare = compareCustomArmy(noFreezeTop, other.candidate.allocations)
  assert.equal(noFreezeCompare.vsTop.firstFreezeDelta, null, 'A #1 without modeled Boss Freeze has no shared baseline')
  assert.equal(noFreezeCompare.vsTop.packFirstFreezeDelta, null, 'A #1 without modeled Pack Freeze has no shared baseline')

  // Pack-ranked comparison exposes accurate Pack First Freeze delta against Pack #1.
  const packResult = compareMinionOptions(defaultPublicJournal, research, { metric: 'multipleMobs', objective: 'dpsControl', overrides: publicDefaultInputs })
  const packFreezing = packResult.rows.filter(row => row.freezeControl.multipleMobs.firstFreeze?.seconds != null)
  assert.ok(packFreezing.length >= 2)
  const packOther = compareCustomArmy(packResult, packFreezing[1].candidate.allocations)
  near(packOther.vsTop.packFirstFreezeDelta, packFreezing[1].freezeControl.multipleMobs.firstFreeze.seconds - packResult.rows[0].freezeControl.multipleMobs.firstFreeze.seconds)
  assert.notEqual(packOther.freezeControl.multipleMobs.firstFreeze.seconds, packOther.firstFreeze.seconds, 'Pack First Freeze differs from Boss First Freeze')
})

test('infeasible armies return structured reasons with no Fit score', () => {
  const check = (comparison, allocations, reasons, messages) => {
    const custom = compareCustomArmy(comparison, allocations)
    assert.equal(custom.status, 'infeasible')
    assert.equal(custom.candidate, null)
    assert.equal(custom.fitScore, null)
    assert.ok(!('safetyScore' in custom) && !('vsTop' in custom) && !('matchedRank' in custom))
    assert.deepEqual(custom.reasons, reasons)
    assert.deepEqual(custom.messages, messages)
    return custom
  }
  const over = check(result, [warrior(10)], ['Spirit budget'], ['Spirit budget: reserves more than 100 Spirit'])
  assert.equal(over.preview.fitScore, null)
  assert.equal(over.preview.spirit.budget, 100)
  assert.ok(over.preview.spirit.max > 100)
  assert.equal(over.preview.spirit.remaining, 100 - over.preview.spirit.max)
  assert.ok(over.preview.damage.singleTarget > 0 && over.preview.capacity.available > 0)
  // Ten Warriors with two free (Rattling Sceptre): the preview spends the same Spirit as eight paid Warriors.
  const rattling = unranked(prepareMinionComparison(defaultPublicJournal, research, { overrides: fixedInputs }))
  const overRattling = check(rattling, [warrior(10)], ['Spirit budget'], ['Spirit budget: reserves more than 100 Spirit'])
  const eight = evaluateMusterCandidate({ ...rattling.snapshot, resources: { ...rattling.snapshot.resources, spirit: { ...rattling.snapshot.resources.spirit, value: 1000 } } }, rattling.assumptions, [warrior(10)]).candidate
  assert.equal(overRattling.preview.spirit.max, eight.resources.spirit.max)
  assert.deepEqual(overRattling.preview.damage, eight.metrics.damage)

  assert.equal(check(result, [warrior(2, ['Controlled Destruction'])], ['Incompatible support: warrior'], ['Incompatible support: Skeletal Warrior cannot use one of its selected supports']).preview, null)
  assert.equal(check(result, [warrior(2, ['Cold Attunement', 'Fire Attunement'])], ['Support families/model exclusions: warrior'], ['Skeletal Warrior: two supports share a gem family or more than one Attunement is selected']).preview, null)
  check(result, [{ group: 'hound', count: 1, supports: ['Muster'] }], ['Unavailable group: hound', 'Incompatible support: hound'], ['Infernal Hound is outside the current minion pool or locked at these inputs', 'Incompatible support: Infernal Hound cannot use one of its selected supports'])
  check(rattling, [warrior(1)], ['Count bounds: warrior'], ['Skeletal Warrior: count must be from 2 to 255'])
  check(result, [warrior(2, ['Heft', 'Brutality I', 'Heavy Swing', 'Muster', 'Maim'])], ['Support socket limit (4): warrior'], ['Skeletal Warrior: more supports than 4 sockets'])
  check(result, [warrior(Number.NaN)], ['Invalid allocation: warrior'], ['Skeletal Warrior: enter a whole-number count'])
  check(result, [{ group: 'not-a-minion', count: 1, supports: [] }], ['Invalid allocation: not-a-minion'], ['not-a-minion: enter a whole-number count'])
  check(result, [warrior(2), warrior(3)], ['Duplicate skill group'], ['The same minion appears in more than one row'])

  const companions = unranked(prepareMinionComparison(defaultPublicJournal, research, { overrides: { ...publicDefaultInputs, spirit: 400, effective_level: 20, groups: { ...publicDefaultInputs.groups, 'wolf-pack': { summoned: true }, 'rhoa-companion': { summoned: true } } } }))
  const pair = [{ group: 'wolf-pack', count: 1, supports: [] }, { group: 'rhoa-companion', count: 1, supports: [] }]
  assert.equal(check(companions, pair, ['Default Companion limit: one Companion'], ['Default Companion limit: one Companion']).preview.fitScore, null)
  assert.equal(compareCustomArmy(companions, pair.slice(0, 1)).status, 'feasible')

  const excluded = unranked(prepareMinionComparison(defaultPublicJournal, research, { overrides: { ...publicDefaultInputs, excluded_supports: ['Heft'] } }))
  check(excluded, [warrior(2, ['Heft'])], ['Excluded support: warrior'], ['Excluded support: Skeletal Warrior uses a support excluded from the support pool'])
  assert.equal(compareCustomArmy(excluded, [warrior(2, ['Brutality I'])]).status, 'feasible')

  const pinned = unranked(prepareMinionComparison(defaultPublicJournal, research, { overrides: { ...publicDefaultInputs, required_groups: ['sniper'] } }))
  check(pinned, [warrior(2)], ['Required skill groups'], ['Required minion missing: Skeletal Sniper'])
  assert.equal(compareCustomArmy(pinned, [warrior(2), { group: 'sniper', count: 1, supports: [] }]).status, 'feasible')
})

test('empty or zero-count sandboxes are empty, not errors', () => {
  for (const allocations of [[], [warrior(0)], [warrior(0, ['Heft'])]]) {
    const custom = compareCustomArmy(result, allocations)
    assert.equal(custom.status, 'empty')
    assert.deepEqual(custom.reasons, [])
    assert.equal(custom.fitScore, null)
  }
  // Zero-count rows are dropped, so they cannot hide a feasible army.
  assert.equal(compareCustomArmy(result, [...result.rows[0].candidate.allocations, { group: 'sniper', count: 0, supports: ['Heft'] }]).matchedRank, 1)
})

test('public defaults credit Frost Mage pack Freeze against ordinary-monster Poise', () => {
  // Level-24 default: boss 791 × 6 = 4746, pack 791 (REFERENCES.md, Freeze).
  assert.equal(result.assumptions.freeze_threshold, 4746)
  assert.equal(result.assumptions.pack_freeze_threshold, 791)
  const mages = result.rows.filter(row => row.candidate.allocations.some(a => a.group === 'frost-mage'))
  assert.ok(mages.length > 0)
  for (const row of mages) {
    const { singleTarget, multipleMobs } = row.freezeControl
    // Per-target pressure differs, so compare against the shared-threshold projection of the same pack pressure.
    const shared = multipleMobs.firstFreeze.seconds * 4746 / 791
    assert.ok(Math.abs(shared - 4746 / (2.1 * row.candidate.metrics.freezePressure.multipleMobs / result.assumptions.pack_targets)) < 1e-9)
    assert.ok(multipleMobs.score >= singleTarget.score || multipleMobs.firstFreeze.seconds < singleTarget.firstFreeze.seconds)
  }
  assert.ok(result.rows[0].candidate.allocations.some(a => a.group === 'frost-mage') && result.rows[0].controlScore > 0, 'A Frost Mage army with pack control ranks first')
})
