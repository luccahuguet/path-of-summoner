import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { comparisonCacheKey } from './src/comparison-cache.ts'
import { defaultFitWeights, defaultRankingObjective, isRankingObjective, rankingObjectives, rankingObjectiveWeights, scoreArmyMetrics } from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, fitBreakdownLine, prepareMinionComparison, rankedRowLimit, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal } from './src/minion-planning.ts'
import { createMinionRankingSearch, searchRegularMinions } from './src/minion-search.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { assumptionPool } from './oracle-pool.mjs'

// Public-journal fixtures only, so this suite runs the same in standalone public checkouts.
const research = loadResolvedMinionCatalog()
const objectives = Object.keys(rankingObjectives)
const metrics = ['averageDps', 'singleTarget', 'multipleMobs']
const subsets = values => values.reduce((rows, value) => [...rows, ...rows.map(row => [...row, value])], [[]])
// A calibrated target gives timely control a nonzero, objective-dependent share.
const target = { level: 60, armour: 300, cold_resistance: 20, fire_resistance: 20, lightning_resistance: 20, freeze_threshold: 400, life: 6000 }

function fixture({ names, supports, maxCounts = {}, spirit = 100, requireFullSupports = false, supportSockets, freeWarriors = 0, effectiveLevel = 12 }) {
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => supports.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = maxCounts[skill.id] ?? 2
  const groups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: names.includes(s.id) }]))
  const overrides = { spirit, effective_level: effectiveLevel, quality: 20, bones_of_ullr_efficiency_percent: 0, free_warriors_from_sceptre: freeWarriors, require_full_supports: requireFullSupports, ...(supportSockets === undefined ? {} : { support_sockets: supportSockets }), target, groups }
  const { snapshot, assumptions } = prepareMinionComparison(defaultPublicJournal, r, { overrides })
  return { r, snapshot, assumptions, overrides }
}

// Independent oracle: every count and support set, validated by fixed replay only.
function enumerate({ r, snapshot, assumptions }) {
  const groups = snapshot.groups.filter(g => g.eligible && g.inputs.summoned.value !== false)
  const pool = r.planning_catalog.supports.filter(s => s.name !== 'Deep Freeze')
  const full = snapshot.resources.requireFullSupports
  const options = groups.map(g => {
    const sockets = g.inputs.supportSockets.value
    const sets = subsets(pool.filter(s => s.compatible_groups.includes(g.id)).map(s => s.name)).filter(set => full ? set.length === sockets : set.length <= sockets)
    // Partial-support search without Target Life always includes active free sceptre Warriors (pos-p4iu).
    const rows = !full && assumptions.enemy_life === undefined && g.id === 'warrior' && g.grantAvailable && g.freeCount > 0 && g.freeCount <= g.skill.max_count ? [] : [null]
    for (let count = 1; count <= g.skill.max_count; count++) for (const supports of sets) rows.push({ group: g.id, count, supports })
    return rows
  })
  const candidates = [], share = assumptionPool()
  const visit = (index, allocations) => {
    if (index === options.length) {
      const { candidate } = evaluateMusterCandidate(snapshot, assumptions, allocations)
      if (candidate) candidates.push(share(candidate))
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
    assert.equal(row.fitScore, oracle.rows[i].fitScore, `${label} fit ${i}`)
    assert.equal(row.protectionScore, oracle.rows[i].protectionScore, `${label} protection ${i}`)
  })
}

const fixtures = [
  { label: 'Undead mix', names: ['warrior', 'sniper', 'frost-mage', 'lightning-wraith'], supports: ['Cold Attunement', 'Meat Shield I', 'Muster', 'Rapid Casting I'] },
  { label: 'Undead and hound', names: ['warrior', 'frost-mage', 'reaver', 'hound'], supports: ['Cold Attunement', 'Meat Shield I', 'Muster', 'Brutality I'], maxCounts: { hound: 1 } },
]

test('the shared weight contract is nonnegative, sums to one and keeps Balanced as the default', () => {
  assert.equal(defaultRankingObjective, 'balanced')
  assert.deepEqual(objectives, ['balanced', 'dps', 'dpsControl', 'defensive'])
  for (const objective of objectives) {
    const weights = rankingObjectiveWeights(objective)
    assert.equal(weights, rankingObjectives[objective])
    assert.ok([weights.damage, weights.durability, weights.timelyControl].every(w => w >= 0), `${objective} weights are nonnegative`)
    assert.ok(Math.abs(weights.damage + weights.durability + weights.timelyControl - 1) < 1e-12, `${objective} weights sum to 1`)
    assert.ok(!`${weights.label}${weights.description}`.includes(';'))
    assert.equal(isRankingObjective(objective), true)
  }
  assert.deepEqual({ ...rankingObjectives.balanced }, { label: 'Balanced', description: '60% DPS · 20% durability · 20% Freeze', damage: 0.6, durability: 0.2, timelyControl: 0.2 })
  assert.deepEqual({ ...rankingObjectives.dps }, { label: 'Pure DPS', description: '100% DPS', damage: 1, durability: 0, timelyControl: 0 })
  assert.deepEqual({ ...rankingObjectives.dpsControl }, { label: 'DPS + Freeze control', description: '75% DPS · 25% Freeze', damage: 0.75, durability: 0, timelyControl: 0.25 })
  assert.deepEqual({ ...rankingObjectives.defensive }, { label: 'Defensive', description: '40% DPS · 35% durability · 25% Freeze', damage: 0.4, durability: 0.35, timelyControl: 0.25 })
  assert.deepEqual({ ...defaultFitWeights }, { damage: 0.6, durability: 0.2, timelyControl: 0.2 })
  assert.equal(rankingObjectiveWeights(), rankingObjectives.balanced)
  for (const value of ['', 'Balanced', 'toString', '__proto__', 'hasOwnProperty', null, 1, {}]) assert.equal(isRankingObjective(value), false, String(value))
})

test('Fit is the weighted sum of unchanged component scores and Balanced keeps exact legacy arithmetic', () => {
  const metricsFor = (damage, durability, freeze) => ({ damage: { singleTarget: damage, multipleMobs: damage * 2, averageDps: damage * 1.5 }, freezePressure: { singleTarget: freeze, multipleMobs: freeze * 2, averageDps: freeze * 1.5 }, durability })
  const reference = { damage: 1000, durability: 500, freezePressure: 300 }
  const calibration = { freeze_threshold: 400, freeze_window: 5, pack_targets: 3 }
  for (const metric of metrics) for (const sample of [metricsFor(700, 200, 150), metricsFor(1000, 500, 300), metricsFor(0, 0, 0), metricsFor(333.3, 77.7, 12.5)]) {
    const balanced = scoreArmyMetrics(sample, reference, metric, calibration)
    // The former inline formula with the former constants.
    assert.equal(balanced.fitScore, 0.6 * balanced.dpsScore + 0.2 * balanced.durabilityScore + 0.2 * balanced.controlScore)
    assert.deepEqual(scoreArmyMetrics(sample, reference, metric, calibration, 'balanced'), balanced)
    for (const objective of objectives) {
      const scores = scoreArmyMetrics(sample, reference, metric, calibration, objective), w = rankingObjectives[objective]
      for (const key of ['dpsScore', 'durabilityScore', 'controlScore', 'protectionScore', 'safetyScore']) assert.equal(scores[key], balanced[key], `${objective} keeps ${key}`)
      assert.equal(scores.fitScore, w.damage * scores.dpsScore + w.durability * scores.durabilityScore + w.timelyControl * scores.controlScore)
    }
    assert.equal(scoreArmyMetrics(sample, reference, metric, calibration, 'dps').fitScore, balanced.dpsScore)
  }
})

test('pruned regular and Muster searches match brute-force enumeration for every objective and metric', () => {
  for (const spec of fixtures) {
    const f = fixture(spec)
    const share = assumptionPool(), regular = []
    searchRegularMinions(f.snapshot, f.assumptions, {}, candidate => regular.push(share(candidate)))
    const oracle = enumerate(f)
    assert.ok(oracle.length > rankedRowLimit, `${spec.label} oracle has more candidates than ranked rows (${oracle.length})`)
    assert.ok(oracle.some(c => c.scenario.supportedGroups.length), `${spec.label} oracle includes Muster armies`)
    for (const objective of objectives) for (const metric of metrics) for (const variants of [false, true]) {
      const label = `${spec.label} ${objective} ${metric} variants ${variants}`
      // Regular search: the default producer, no Muster contexts.
      const regularExpected = rankMinionCandidates(consume => regular.forEach(consume), metric, variants, f.assumptions, objective)
      const regularSearch = createMinionRankingSearch(f.snapshot, f.assumptions, metric, !variants, false, variants ? rankedRowLimit : undefined, objective)
      assertRanking(rankMinionCandidates((consume, canImprove, reference) => regularSearch({}, consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, f.assumptions, objective), regularExpected, `regular ${label}`)
      // Muster: both the scenario replay and the configured-type context batch.
      const expected = rankMinionCandidates(consume => oracle.forEach(consume), metric, variants, f.assumptions, objective)
      const muster = createMusterRankingSearch(f.snapshot, f.assumptions, undefined, metric, !variants, false, variants ? rankedRowLimit : undefined, objective)
      assertRanking(rankMinionCandidates((consume, canImprove, reference) => muster(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, f.assumptions, objective), expected, `muster ${label}`)
      assertRanking(rankMinionCandidates((consume, canImprove, reference) => muster.batch(consume, undefined, canImprove, reference ? undefined : metric, reference), metric, variants, f.assumptions, objective), expected, `contexts ${label}`)
      // The public entry point uses the same contract.
      const result = compareMinionOptions(defaultPublicJournal, f.r, { overrides: f.overrides, metric, objective, includeSupportVariants: variants })
      assert.equal(result.objective, objective)
      assert.deepEqual(result.reference, expected.reference, `${label} public reference`)
      assert.deepEqual(result.rows.map(row => [row.fitScore, row.protectionScore, row.dpsScore, row.durabilityScore, row.controlScore]), expected.rows.map(row => [row.fitScore, row.protectionScore, row.dpsScore, row.durabilityScore, row.controlScore]), `${label} public scores`)
    }
  }
})

test('every objective shares the pass 1 reference, so protection and Safety stay consistent', () => {
  const f = fixture(fixtures[0])
  for (const metric of metrics) {
    const references = objectives.map(objective => compareMinionOptions(defaultPublicJournal, f.r, { overrides: f.overrides, metric, objective }).reference)
    for (const reference of references) assert.deepEqual(reference, references[0], `${metric} reference`)
    assert.ok(references[0].damage > 0 && references[0].durability > 0 && references[0].freezePressure > 0, `${metric} reference is populated`)
  }
})

test('switching objectives changes rankings on a damage versus durability trade-off', () => {
  const f = fixture(fixtures[0])
  const run = objective => compareMinionOptions(defaultPublicJournal, f.r, { overrides: f.overrides, metric: 'singleTarget', objective })
  const dps = run('dps'), defensive = run('defensive'), balanced = run('balanced')
  assert.notEqual(dps.rows[0].candidate.id, defensive.rows[0].candidate.id, 'Pure DPS and Defensive pick different #1 armies')
  assert.ok(dps.rows[0].dpsScore >= defensive.rows[0].dpsScore, 'Pure DPS #1 has at least the Defensive #1 DPS')
  assert.ok(defensive.rows[0].durabilityScore > dps.rows[0].durabilityScore, 'Defensive #1 is more durable than Pure DPS #1')
  assert.equal(dps.rows[0].dpsScore, 100, 'Pure DPS #1 is the maximum damage army')
  for (const row of dps.rows) assert.equal(row.fitScore, row.dpsScore)
  assert.match(fitBreakdownLine(dps.rows[0], 'dps'), /^Score 100 = DPS 100 × 100%$/)
  assert.equal(fitBreakdownLine({ fitScore: 87.64, dpsScore: 87.64, durabilityScore: 50, controlScore: 0 }, 'dps'), 'Score 87.6 = DPS 87.6 × 100%')
  assert.match(fitBreakdownLine(balanced.rows[0], 'balanced'), /^Score \d+(\.\d)? = DPS \d+(\.\d)? × 60% \+ Durability \d+(\.\d)? × 20% \+ Control \d+(\.\d)? × 20%$/)
  assert.match(fitBreakdownLine(defensive.rows[0], 'defensive'), /^Score \d+(\.\d)? = DPS \d+(\.\d)? × 40% \+ Durability \d+(\.\d)? × 35% \+ Control \d+(\.\d)? × 25%$/)
  assert.match(fitBreakdownLine(defensive.rows[0], 'dpsControl'), /^Score \d+(\.\d)? = DPS \d+(\.\d)? × 75% \+ Control \d+(\.\d)? × 25%$/)
  assert.equal(fitBreakdownLine({ fitScore: 94.24, dpsScore: 98.4, durabilityScore: 84.2, controlScore: 93.1 }), 'Score 94.2 = DPS 98.4 × 60% + Durability 84.2 × 20% + Control 93.1 × 20%')
  for (const objective of objectives) {
    assert.ok(!fitBreakdownLine(balanced.rows[0], objective).includes(';'))
    const result = run(objective)
    const fitAssumption = result.rows[0].candidate.assumptions.find(entry => entry.scope === 'fit_weights')
    const w = rankingObjectives[objective]
    assert.deepEqual(fitAssumption.value, { damage: w.damage, durability: w.durability, timely_control: w.timelyControl }, `${objective} candidate fit_weights`)
    assert.ok(fitAssumption.note.includes(w.label), `${objective} candidate fit_weights note`)
  }
  assert.throws(() => fitBreakdownLine(balanced.rows[0], 'safe'), /Ranking objective must be/)
})

test('full-support-set mode and Pure DPS equal-Fit tie-breaks match exhaustive search', () => {
  const f = fixture({
    names: ['warrior', 'frost-mage', 'cleric'],
    supports: ['Feeding Frenzy I', 'Meat Shield I', 'Cold Mastery', 'Minion Mastery', 'Muster'],
    spirit: 100, freeWarriors: 2, supportSockets: 2, requireFullSupports: true, effectiveLevel: 14,
  })
  const fullPool = enumerate(f)
  assert.ok(fullPool.length > 0, 'Full-set fixture has legal candidates')
  for (const objective of ['dps', 'defensive']) for (const includeSupportVariants of [false, true]) {
    const oracle = rankMinionCandidates(consume => { for (const c of fullPool) consume(c) }, 'singleTarget', includeSupportVariants, f.assumptions, objective)
    const actual = compareMinionOptions(defaultPublicJournal, f.r, { overrides: f.overrides, metric: 'singleTarget', objective, includeSupportVariants })
    assertRanking(actual, oracle, `full-sets ${objective} variants=${includeSupportVariants}`)
  }
  // Under Pure DPS, Cleric adds 0 DPS so armies differing only in Cleric tie on Fit and must break ties by Protection.
  const tieFixture = fixture({
    names: ['warrior', 'cleric'],
    supports: ['Feeding Frenzy I', 'Meat Shield I'],
    spirit: 100, freeWarriors: 2, supportSockets: 2, requireFullSupports: false, effectiveLevel: 14,
  })
  const tiePool = enumerate(tieFixture)
  const oracleTie = rankMinionCandidates(consume => { for (const c of tiePool) consume(c) }, 'singleTarget', true, tieFixture.assumptions, 'dps')
  const actualTie = compareMinionOptions(defaultPublicJournal, tieFixture.r, { overrides: tieFixture.overrides, metric: 'singleTarget', objective: 'dps', includeSupportVariants: true })
  assert.ok(actualTie.rows.length >= 2 && actualTie.rows[0].fitScore === actualTie.rows[1].fitScore, 'Fixture exercises equal-Fit ties under Pure DPS')
  assert.ok(actualTie.rows[0].protectionScore > actualTie.rows[1].protectionScore, 'Equal-Fit Pure DPS ties order by higher Protection')
  assertRanking(actualTie, oracleTie, 'Pure DPS equal-Fit tie-break')

  // Partial-mode utility fill replaces candidate via evaluateMusterCandidate and must preserve the active Priority's fit_weights.
  const utilityFixture = fixture({
    names: ['warrior', 'frost-mage'],
    supports: ['Feeding Frenzy I', 'Cold Mastery', 'Elemental Army'],
    spirit: 60, freeWarriors: 2, supportSockets: 4, requireFullSupports: false,
  })
  const utilityResult = compareMinionOptions(defaultPublicJournal, utilityFixture.r, {
    metric: 'singleTarget', objective: 'dps', overrides: utilityFixture.overrides,
  })
  const filledRows = utilityResult.rows.filter(row => row.utilitySupports.length > 0)
  assert.ok(filledRows.length > 0, 'Partial-mode fixture produces utility-filled rows')
  for (const row of filledRows) {
    const fitAssumption = row.candidate.assumptions.find(entry => entry.scope === 'fit_weights')
    assert.deepEqual(fitAssumption.value, { damage: 1, durability: 0, timely_control: 0 }, 'Utility-filled row keeps Pure DPS fit_weights')
    assert.ok(fitAssumption.note.includes('Pure DPS'), 'Utility-filled row keeps Pure DPS label')
  }
})

test('compareCustomArmy scores under the result objective identically to #1', () => {
  const f = fixture(fixtures[0])
  for (const objective of objectives) for (const metric of metrics) {
    const result = compareMinionOptions(defaultPublicJournal, f.r, { overrides: f.overrides, metric, objective })
    const top = result.rows[0]
    const custom = compareCustomArmy(result, top.candidate.allocations)
    assert.equal(custom.status, 'feasible')
    assert.equal(custom.matchedRank, 1)
    for (const key of ['fitScore', 'dpsScore', 'durabilityScore', 'controlScore', 'protectionScore', 'safetyScore']) assert.equal(custom[key], top[key], `${objective} ${metric} ${key}`)
    assert.equal(custom.vsTop.fitDelta, 0)
    // A lower-ranked army scores with the same objective weights.
    const other = result.rows.findLast(row => row.candidate.allocations.length), otherCustom = compareCustomArmy(result, other.candidate.allocations)
    assert.equal(otherCustom.fitScore, other.fitScore, `${objective} ${metric} lower row`)
    const w = rankingObjectives[objective]
    assert.equal(otherCustom.fitScore, w.damage * otherCustom.dpsScore + w.durability * otherCustom.durabilityScore + w.timelyControl * otherCustom.controlScore)
  }
})

test('cache keys separate objectives and share links round-trip obj', () => {
  const key = options => comparisonCacheKey(options, defaultPublicJournal, research)
  assert.equal(key({}), key({ objective: 'balanced' }), 'Omitted objective is Balanced')
  assert.equal(new Set(objectives.map(objective => key({ objective }))).size, objectives.length, 'Each objective has its own cache entry')

  const base = { overrides: publicDefaultInputs, metric: 'averageDps', case: 'default', includeSupportVariants: false }
  assert.equal(encodeShareUrl(base), '', 'An omitted objective encodes nothing')
  assert.equal(encodeShareUrl({ ...base, objective: 'balanced' }), '', 'Balanced is omitted')
  for (const objective of ['dps', 'dpsControl', 'defensive']) {
    const query = encodeShareUrl({ ...base, objective })
    assert.equal(query, `?v=2&obj=${objective}`)
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined)
    assert.equal(decoded.state.objective, objective)
    assert.equal(encodeShareUrl(decoded.state), query)
  }
  assert.equal(encodeShareUrl({ ...base, metric: 'singleTarget', objective: 'defensive', case: 'conservative' }), '?v=2&metric=singleTarget&obj=defensive&case=conservative', 'obj sits right after metric')
  assert.equal(decodeShareUrl('?v=1&spirit=150', research).state.objective, 'balanced', 'Decoded state always carries an objective')
  for (const bad of ['?v=1&obj=safe', '?v=1&obj=', '?v=1&obj=Balanced', '?v=1&obj=toString']) {
    const decoded = decodeShareUrl(bad, research)
    assert.equal(decoded.state, undefined, bad)
    assert.equal(decoded.error, 'Priority is not a known option.', bad)
  }
  assert.match(decodeShareUrl('?v=1&obj=dps&obj=defensive', research).error, /obj setting appears more than once/)
  assert.throws(() => encodeShareUrl({ ...base, objective: 'safe' }), /Priority is not a known option/)
  assert.throws(() => encodeShareUrl({ ...base, objective: null }), /Priority is not a known option/)
})

test('invalid objectives fail cleanly at every public entry point', () => {
  const metrics0 = { damage: { singleTarget: 1, multipleMobs: 1, averageDps: 1 }, freezePressure: { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, durability: 1 }
  const reference = { damage: 1, durability: 1, freezePressure: 1 }
  for (const bad of ['safe', 'Balanced', '', 'toString', 1, null]) {
    assert.throws(() => scoreArmyMetrics(metrics0, reference, 'averageDps', {}, bad), /Ranking objective must be balanced, dps, dpsControl, defensive/)
    assert.throws(() => rankingObjectiveWeights(bad), /Ranking objective must be/)
    assert.throws(() => rankMinionCandidates(() => {}, 'averageDps', false, {}, bad), /Ranking objective must be/)
    assert.throws(() => compareMinionOptions(defaultPublicJournal, research, { objective: bad }), /Ranking objective must be/)
    assert.throws(() => prepareMinionComparison(defaultPublicJournal, research, { objective: bad }), /Ranking objective must be/)
  }
  const f = fixture(fixtures[0])
  assert.throws(() => createMinionRankingSearch(f.snapshot, f.assumptions, 'averageDps', true, false, undefined, 'safe'), /Ranking objective must be/)
  assert.throws(() => createMusterRankingSearch(f.snapshot, f.assumptions, undefined, 'averageDps', true, false, undefined, 'safe'), /Ranking objective must be/)
  assert.equal(prepareMinionComparison(defaultPublicJournal, research, {}).objective, 'balanced')
})
