import assert from 'node:assert/strict'
import { on, once } from 'node:events'
import test from 'node:test'
import { Worker } from 'node:worker_threads'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareMinionOptions, comparisonCaseLabels, prepareMinionComparison } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'
import {
  compositionKey,
  effectivePresetSignature,
  formatPresetRank,
  nearTiePillLabel,
  planDistinctPresetCases,
  stabilityDisclaimer,
  summarizeRankingStability,
} from './src/ranking-stability.ts'
import { publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'

const research = loadResolvedMinionCatalog()
const journal = createDefaultPlanningJournal()
const allCases = Object.keys(comparisonCaseLabels)

function runAllPresets(options) {
  const activeCase = options.case ?? 'default'
  const plan = planDistinctPresetCases(journal, research, options)
  const activeResult = compareMinionOptions(journal, research, options)
  const presetResults = plan.distinctCases.map(caseKey =>
    caseKey === activeCase && !options.includeSupportVariants
      ? activeResult
      : compareMinionOptions(journal, research, { ...options, case: caseKey, includeSupportVariants: false }),
  )
  return { plan, activeResult, presetResults, summary: summarizeRankingStability(activeResult, presetResults) }
}

async function runWorker(request) {
  const worker = new Worker(`
    const { parentPort } = require('node:worker_threads');
    globalThis.self = globalThis;
    globalThis.postMessage = data => parentPort.postMessage(data);
    import(${JSON.stringify(new URL('./src/minion-comparison.worker.ts', import.meta.url).href)}).then(() => {
      parentPort.on('message', data => self.onmessage({ data }));
      parentPort.postMessage('ready');
    });
  `, { eval: true })
  try {
    await once(worker, 'message')
    const messages = on(worker, 'message')
    worker.postMessage(request)
    for await (const [data] of messages) {
      if (!('progress' in data)) return data
    }
  } finally {
    await worker.terminate()
  }
}

test('compositionKey is stable across allocation ordering, zero counts, and support loadouts', () => {
  const a = compositionKey([
    { group: 'warrior', count: 2 },
    { group: 'frost-mage', count: 1 },
    { group: 'sniper', count: 0 },
  ])
  const b = compositionKey([
    { group: 'frost-mage', count: 1 },
    { group: 'warrior', count: 2 },
  ])
  assert.equal(a, b)
  assert.equal(a, '1×frost-mage + 2×warrior')
  assert.notEqual(
    compositionKey([{ group: 'frost-mage', count: 2 }]),
    compositionKey([{ group: 'frost-mage', count: 3 }]),
  )
})

test('effective-input deduplication collapses identical presets without inflating denominator and handles degenerate 1-preset inputs', () => {
  // At Lv 7 with 0% Shock, conservative (Lv 7 Spectres + 0% Shock) matches default identically.
  const noShockPlan = planDistinctPresetCases(journal, research, {
    overrides: { spirit: 100, effective_level: 7, combat: { shock_uptime: 0 } },
  })
  assert.equal(noShockPlan.distinctCases.length, 4)
  assert.equal(noShockPlan.distinctCases[0], 'default')
  assert.ok(!noShockPlan.distinctCases.includes('conservative'))
  assert.ok(noShockPlan.skippedDuplicates.some(d => d.caseKey === 'conservative' && d.matchesCase === 'default'))

  // With ranged + lightning uptime set to 75%, reducedUptime and rangedDowntime both match default.
  const ranged75Plan = planDistinctPresetCases(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      combat: { ranged_firing_uptime: 0.75, lightning_firing_uptime: 0.75 },
    },
  })
  assert.equal(ranged75Plan.distinctCases.length, 3)
  assert.deepEqual(ranged75Plan.distinctCases, ['default', 'conservative', 'equalUptime'])

  // When all preset overrides match current inputs, only 1 distinct preset remains -> clean non-1/1 label.
  const degenerateOptions = {
    overrides: {
      spirit: 100,
      effective_level: 7,
      combat: {
        shock_uptime: 0,
        warrior_attack_uptime: 0.75,
        ranged_firing_uptime: 0.75,
        lightning_firing_uptime: 0.75,
      },
    },
  }
  const { plan: singlePlan, summary: singleSummary, activeResult } = runAllPresets(degenerateOptions)
  assert.equal(singlePlan.distinctCases.length, 1)
  assert.equal(singleSummary.testedPresets, 1)
  assert.equal(singleSummary.nearTieBand, 0)
  assert.equal(singleSummary.rows[0].stability.holdsRank, false)
  assert.equal(singleSummary.rows[0].stability.stabilityLabel, 'All presets match current inputs')
  assert.doesNotMatch(singleSummary.rows[0].stability.stabilityLabel, /1\/1/)

  // Even if caller passes all 5 raw preset results manually, summarizeRankingStability deduplicates them itself.
  const rawAllFive = allCases.map(c => compareMinionOptions(journal, research, { ...degenerateOptions, case: c }))
  const dedupedSummary = summarizeRankingStability(activeResult, rawAllFive)
  assert.equal(dedupedSummary.testedPresets, 1)
  assert.equal(dedupedSummary.rows[0].stability.stabilityLabel, 'All presets match current inputs')

  // Verify effectivePresetSignature matches across identical presets even when active case is not default.
  const asConservative = planDistinctPresetCases(journal, research, {
    case: 'conservative',
    overrides: { spirit: 100, effective_level: 7, combat: { shock_uptime: 0 } },
  })
  assert.equal(asConservative.distinctCases[0], 'conservative', 'Active case always stays the anchor')
  assert.equal(asConservative.distinctCases.length, 4)
  assert.ok(!asConservative.distinctCases.includes('default'))
})

test('Early campaign web defaults rank across all five sensitivity presets', () => {
  const { activeResult, summary } = runAllPresets({ overrides: publicDefaultInputs })
  assert.equal(activeResult.snapshot.resources.spirit.value, 220)
  assert.equal(activeResult.gemLevelBonus, 1)
  assert.equal(summary.testedPresets, 5)
  assert.ok(Number.isFinite(summary.nearTieBand) && summary.nearTieBand > 0)
  assert.equal(summary.rows[0].stability.stabilityLabel, 'Rank depends on assumptions (#3 under Level 7 Spectres · no Shock, +1 more)')
})

test('S1–S4 empirical near-tie band and rank stability match the passed gate contract', () => {
  // S1 former web defaults at Lv 7 and 100 Spirit with Rattling Sceptre
  const s1Web = runAllPresets({
    objective: 'balanced',
    overrides: { spirit: 100, effective_level: 7, free_warriors_from_sceptre: 2 },
  })
  assert.equal(s1Web.summary.testedPresets, 5)
  assert.ok(s1Web.summary.nearTieBand > 2.4 && s1Web.summary.nearTieBand < 3.0, `S1 web band ~2.67, got ${s1Web.summary.nearTieBand}`)
  assert.equal(s1Web.summary.rows[0].stability.holdsRank, true)
  assert.equal(s1Web.summary.rows[0].stability.stabilityLabel, 'Holds #1 across 5/5 presets')
  assert.ok(s1Web.summary.rows.every(r => !r.isNearTie), 'S1 has zero near-ties')

  // S1 Golden baseline (free_warriors_from_sceptre: 0)
  const s1Golden = runAllPresets({ objective: 'balanced' })
  assert.equal(s1Golden.summary.testedPresets, 5)
  assert.equal(s1Golden.summary.rows[0].stability.holdsRank, true)
  assert.equal(s1Golden.summary.rows[0].stability.stabilityLabel, 'Holds #1 across 5/5 presets')
  assert.ok(s1Golden.summary.rows.every(r => !r.isNearTie), 'S1 golden has zero near-ties')

  // S2 Mid Lv 10 / 180 Spirit with Level 4 campaign support inventory (pre-Tier 5 Minion Mastery):
  // With Rage II (Tier 4, 5/hit) on #1's 2 free Warriors under equalUptime (75% melee uptime), #1 now holds #1 across 5/5 presets
  // while #2 remains flagged About as good as #1 (within derived ~1.29 pt band) and #3 stays outside.
  const s2Web = runAllPresets({
    objective: 'balanced',
    overrides: { spirit: 180, effective_level: 10, free_warriors_from_sceptre: 2, support_gems_by_level: { 4: 'unlimited' } },
  })
  assert.equal(s2Web.summary.testedPresets, 5)
  assert.equal(s2Web.summary.rows[0].isNearTie, false)
  assert.equal(s2Web.summary.rows[0].stability.holdsRank, true)
  assert.equal(s2Web.summary.rows[0].stability.stabilityLabel, 'Holds #1 across 5/5 presets')
  assert.equal(s2Web.summary.rows[1].isNearTie, true, 'S2 #2 is flagged About as good as #1')
  assert.equal(s2Web.summary.rows[1].nearTieLabel, nearTiePillLabel)
  assert.match(s2Web.summary.rows[1].nearTieReason, /Within .* pts of #1/)
  assert.equal(s2Web.summary.rows[2].isNearTie, false, 'S2 #3 is not flagged')

  // S2 Mid Lv 10 / 180 Spirit with Level 3 campaign support inventory (locks out Tier 4 Rage II/Heavy Swing/Feeding Frenzy II):
  // #1 depends on assumptions and #2 beats #1 under alternate presets, while equalUptime falls back to Tier 1 Rage I.
  const s2Tier3 = runAllPresets({
    objective: 'balanced',
    overrides: { spirit: 180, effective_level: 10, free_warriors_from_sceptre: 2, support_gems_by_level: { 3: 'unlimited' } },
  })
  assert.equal(s2Tier3.summary.testedPresets, 5)
  assert.equal(s2Tier3.summary.rows[0].stability.holdsRank, false)
  assert.match(s2Tier3.summary.rows[0].stability.stabilityLabel, /^Rank depends on assumptions /)
  assert.equal(s2Tier3.summary.rows[1].isNearTie, true)
  assert.ok(s2Tier3.summary.rows[1].beatsTopPresets.length > 0, 'S2 Tier 3 #2 beats #1 in alternate presets')

  // Unconstrained S2 (with Tier 5 Minion Mastery on free Warriors strengthening #1's Durability): #1 holds #1 across 5/5 presets
  const s2Mastery = runAllPresets({
    objective: 'balanced',
    overrides: { spirit: 180, effective_level: 10, free_warriors_from_sceptre: 2 },
  })
  assert.equal(s2Mastery.summary.testedPresets, 5)
  assert.equal(s2Mastery.summary.rows[0].stability.holdsRank, true)
  assert.equal(s2Mastery.summary.rows[0].stability.stabilityLabel, 'Holds #1 across 5/5 presets')

  // S2 Golden baseline with Level 4 campaign supports: under ramped Rage default, #1 widens its margin past the derived band;
  // under optional steady-state 30-Rage mode, #2 sits within the derived near-tie band while #3 stays outside.
  const s2Golden = runAllPresets({
    objective: 'balanced',
    overrides: { spirit: 180, effective_level: 10, support_gems_by_level: { 4: 'unlimited' } },
  })
  assert.equal(s2Golden.summary.testedPresets, 5)
  assert.equal(s2Golden.summary.rows[0].stability.holdsRank, true)
  assert.equal(s2Golden.summary.rows[1].isNearTie, false, 'S2 golden #2 sits outside derived near-tie band under ramped Rage default')
  assert.equal(s2Golden.summary.rows[2].isNearTie, false, 'S2 golden #3 is outside near-tie band')
  const s2GoldenSteady = runAllPresets({
    objective: 'balanced',
    overrides: { spirit: 180, effective_level: 10, support_gems_by_level: { 4: 'unlimited' }, combat: { rage_mode: 'steady' } },
  })
  assert.equal(s2GoldenSteady.summary.rows[1].isNearTie, true, 'S2 golden #2 sits within derived near-tie band under steady-state Rage')
  assert.equal(s2GoldenSteady.summary.rows[2].isNearTie, false, 'S2 golden #3 stays outside near-tie band')

  // S3 Endgame Lv 20 / 300 Spirit + opt-in Spectres (#1 drops outside top 10 under conservative)
  const s3 = runAllPresets({
    objective: 'balanced',
    overrides: {
      effective_level: 20,
      spirit: 300,
      groups: {
        'vaal-guard': { summoned: true },
        'gargantuan-wasp': { summoned: true },
        'plague-harvester': { summoned: true },
        // pos-h645 hides Powered Zealot from rankings until pos-5s5p.10.
      },
    },
  })
  assert.equal(s3.summary.testedPresets, 5)
  assert.ok(s3.summary.nearTieBand > 0 && s3.summary.nearTieBand < 0.15, `S3 derived band ~0.06, got ${s3.summary.nearTieBand}`)
  assert.equal(s3.summary.rows[0].stability.holdsRank, false)
  assert.equal(
    s3.summary.rows[0].stability.stabilityLabel,
    'Rank depends on assumptions (outside top 10 under Level 7 Spectres · no Shock)',
  )
  const conservativeEntry = s3.summary.rows[0].stability.presets.find(p => p.caseKey === 'conservative')
  assert.equal(conservativeEntry?.rank, null, 'Omitted composition stores null rank, never an invented rank')
  assert.equal(formatPresetRank(conservativeEntry?.rank ?? null), 'outside top 10')

  // S4 Attribute-limited Lv 10 / 180 Spirit (#1 holds 5/5, #2 not flagged)
  const s4 = runAllPresets({
    objective: 'balanced',
    overrides: {
      effective_level: 10,
      spirit: 180,
      support_gems_by_level: { 1: 4, 2: 3, 3: 2 },
      attributes: { strength: 10, dexterity: 10, intelligence: 20 },
    },
  })
  assert.equal(s4.summary.testedPresets, 5)
  assert.equal(s4.summary.rows[0].stability.holdsRank, true)
  assert.equal(s4.summary.rows[0].stability.stabilityLabel, 'Holds #1 across 5/5 presets')
  assert.equal(s4.summary.rows[1].isNearTie, false, 'S4 #2 is not flagged as near-tie')

  // Zero semicolons across every generated string
  for (const summary of [s1Web.summary, s1Golden.summary, s2Web.summary, s2Golden.summary, s3.summary, s4.summary]) {
    assert.ok(!JSON.stringify(summary).includes(';'), 'No semicolons anywhere in stability verdicts')
  }
})

test('composition-level tracking is independent of support-variant mode', () => {
  const baseOptions = {
    objective: 'balanced',
    overrides: { spirit: 100, effective_level: 7, free_warriors_from_sceptre: 2 },
  }
  const grouped = runAllPresets({ ...baseOptions, includeSupportVariants: false })
  const variants = runAllPresets({ ...baseOptions, includeSupportVariants: true })

  assert.equal(variants.summary.testedPresets, grouped.summary.testedPresets)
  assert.equal(variants.summary.nearTieBand, grouped.summary.nearTieBand)
  assert.deepEqual(variants.summary.presetCases, grouped.summary.presetCases)

  // Every composition appearing in both views retains identical preset ranks and holdsRank status.
  for (const [compKey, variantVerdict] of Object.entries(variants.summary.byComposition)) {
    const groupedVerdict = grouped.summary.byComposition[compKey]
    if (!groupedVerdict) continue
    assert.deepEqual(variantVerdict.stability.presets, groupedVerdict.stability.presets)
    assert.equal(variantVerdict.stability.holdsRank, groupedVerdict.stability.holdsRank)
    assert.equal(variantVerdict.stability.stabilityLabel, groupedVerdict.stability.stabilityLabel)
  }
})

test('handles empty results, exact 0-gap ties, and beating #1 when #1 drops outside top 10', () => {
  const base = compareMinionOptions(journal, research, {
    overrides: { spirit: 100, effective_level: 7 },
  })
  const emptySummary = summarizeRankingStability({ ...base, rows: [] }, [])
  assert.equal(emptySummary.testedPresets, 0)
  assert.deepEqual(emptySummary.rows, [])

  // Synthetic exact 0-gap tie with zero margin shift still flags #2 as near-tie.
  const exactTieActive = {
    ...base,
    rows: [
      { fitScore: 80, candidate: { id: 'a', allocations: [{ group: 'frost-mage', count: 2 }] } },
      { fitScore: 80, candidate: { id: 'b', allocations: [{ group: 'warrior', count: 3 }] } },
    ],
  }
  const exactTieSummary = summarizeRankingStability(exactTieActive, [exactTieActive])
  assert.equal(exactTieSummary.nearTieBand, 0)
  assert.equal(exactTieSummary.rows[0].isNearTie, false)
  assert.equal(exactTieSummary.rows[1].isNearTie, true)
  assert.equal(exactTieSummary.rows[1].nearTieReason, 'Tied with #1 on Score')

  // Synthetic preset where active #1 drops outside top 10 while #2 stays in top 10:
  // #2 must be marked as beating #1 (isNearTie = true) even if gap > band.
  const alt = compareMinionOptions(journal, research, {
    case: 'conservative',
    overrides: { spirit: 100, effective_level: 7 },
  })
  assert.notEqual(effectivePresetSignature(base), effectivePresetSignature(alt))
  const activeWideGap = {
    ...base,
    rows: [
      { fitScore: 95, candidate: { id: 'top', allocations: [{ group: 'vaal-guard', count: 2 }] } },
      { fitScore: 70, candidate: { id: 'second', allocations: [{ group: 'frost-mage', count: 2 }] } },
    ],
  }
  const altDropsTop = {
    ...alt,
    rows: [
      { fitScore: 88, candidate: { id: 'second', allocations: [{ group: 'frost-mage', count: 2 }] } },
    ],
  }
  const dropSummary = summarizeRankingStability(activeWideGap, [activeWideGap, altDropsTop])
  assert.equal(dropSummary.testedPresets, 2)
  assert.equal(dropSummary.rows[0].stability.presets[1].rank, null)
  assert.match(dropSummary.rows[0].stability.stabilityLabel, /outside top 10 under Level 7 Spectres · no Shock/)
  assert.equal(dropSummary.rows[1].isNearTie, true)
  assert.equal(dropSummary.rows[1].beatsTopPresets.length, 1)
  assert.equal(dropSummary.rows[1].beatsTopPresets[0].topRank, null)
  assert.match(dropSummary.rows[1].nearTieReason, /Ranks ahead of #1 under Level 7 Spectres · no Shock/)
})

test('capability-aware deduplication ignores unused uptime and Shock knobs and flags incompatible presets', () => {
  const allDisabledExceptWarrior = Object.fromEntries(
    prepareMinionComparison(journal, research).snapshot.groups
      .filter(g => g.id !== 'warrior')
      .map(g => [g.id, { summoned: false }]),
  )
  // Codex reproducer: Level 7, 100 Spirit, only Warriors enabled, 75% melee uptime -> all 5 presets match!
  const warriorOnly75Options = {
    overrides: {
      spirit: 100,
      effective_level: 7,
      free_warriors_from_sceptre: 2,
      groups: allDisabledExceptWarrior,
      combat: { warrior_attack_uptime: 0.75 },
    },
  }
  const w75 = runAllPresets(warriorOnly75Options)
  assert.deepEqual(w75.plan.distinctCases, ['default'])
  assert.equal(w75.plan.skippedDuplicates.length, 4)
  assert.equal(w75.plan.skippedIncompatible.length, 0)
  assert.equal(w75.summary.testedPresets, 1)
  assert.equal(w75.summary.rows[0].stability.stabilityLabel, 'All presets match current inputs')

  // Warrior-only at default 50% melee uptime: only default (50%) and equalUptime (75%) differ for Warriors -> 2 distinct presets!
  const warriorOnly50Options = {
    overrides: {
      spirit: 100,
      effective_level: 7,
      free_warriors_from_sceptre: 2,
      groups: allDisabledExceptWarrior,
    },
  }
  const w50 = runAllPresets(warriorOnly50Options)
  assert.deepEqual(w50.plan.distinctCases, ['default', 'equalUptime'])
  assert.equal(w50.summary.testedPresets, 2)

  // Codex reproducer: Lightning Wraith at 50% whole-encounter firing + 50% acting fails 3 presets (75% > 50%).
  const incompatiblePlan = planDistinctPresetCases(journal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      groups: {
        'lightning-wraith': { summoned: true, presence: { present: 1, acting: 0.5 } },
      },
      combat: {
        uptime_basis: 'encounter',
        lightning_firing_uptime: 0.5,
        ranged_firing_uptime: 0.5,
        warrior_attack_uptime: 0.5,
      },
    },
  })
  assert.deepEqual(incompatiblePlan.skippedIncompatible, ['reducedUptime', 'rangedDowntime', 'equalUptime'])
  assert.deepEqual(incompatiblePlan.distinctCases, ['default', 'conservative'])
})

test('support-variant mode explicitly labels composition rank when it differs from variant rank', () => {
  const options = {
    objective: 'balanced',
    includeSupportVariants: true,
    overrides: { spirit: 180, effective_level: 10, free_warriors_from_sceptre: 2, support_gems_by_level: { 4: 'unlimited' } },
  }
  const { activeResult, summary } = runAllPresets(options)
  const variantRowIdx = summary.rows.findIndex(r => r.activeRank !== r.activeCompositionRank)
  assert.ok(variantRowIdx > 0, 'Support-variant mode includes a card whose variant rank differs from its composition rank')
  const verdict = summary.rows[variantRowIdx]
  assert.match(verdict.stability.stabilityLabel, /^Composition (holds #|rank \(#)/)
  assert.doesNotMatch(verdict.stability.stabilityLabel, /;/)

  const md = buildSuperCopyMarkdown({
    result: activeResult,
    rowIndex: variantRowIdx,
    appCommit: 'var1234',
    stability: summary,
  })
  assert.ok(
    md.includes(`active variant #${verdict.activeRank} of composition #${verdict.activeCompositionRank}`),
    'Super copy distinguishes variant rank from composition rank',
  )
  assert.ok(!md.includes(';'))

  // Single-preset deduplicated support-variant view also identifies composition rank when it differs from variant rank.
  const allDisabledExceptWarrior = Object.fromEntries(
    prepareMinionComparison(journal, research).snapshot.groups
      .filter(g => g.id !== 'warrior')
      .map(g => [g.id, { summoned: false }]),
  )
  const singlePresetVariants = runAllPresets({
    objective: 'balanced',
    includeSupportVariants: true,
    overrides: {
      spirit: 100,
      effective_level: 7,
      free_warriors_from_sceptre: 2,
      groups: allDisabledExceptWarrior,
      combat: { warrior_attack_uptime: 0.75 },
    },
  })
  assert.equal(singlePresetVariants.summary.testedPresets, 1)
  const singleVarIdx = singlePresetVariants.summary.rows.findIndex(r => r.activeRank !== r.activeCompositionRank)
  assert.ok(singleVarIdx > 0, 'Single-preset Warrior-only support-variant view has a card whose variant rank differs from composition rank')
  const singleVerdict = singlePresetVariants.summary.rows[singleVarIdx]
  assert.equal(
    singleVerdict.stability.stabilityLabel,
    `Composition #${singleVerdict.activeCompositionRank} · all presets match current inputs`,
  )
  assert.equal(singleVerdict.stability.stabilityShortLabel, singleVerdict.stability.stabilityLabel)
})

test('worker handles stability batch requests (enforcing includeSupportVariants: false) and Super copy includes near-tie and preset stability cleanly', async () => {
  const options = {
    objective: 'balanced',
    includeSupportVariants: true,
    overrides: { spirit: 180, effective_level: 10, free_warriors_from_sceptre: 2, support_gems_by_level: { 4: 'unlimited' } },
  }
  const activeResult = compareMinionOptions(journal, research, { ...options, includeSupportVariants: false })
  const plan = planDistinctPresetCases(journal, research, options)
  const alternateCases = plan.distinctCases.filter(c => c !== 'default')

  const response = await runWorker({
    kind: 'stability',
    journal,
    research,
    options,
    cases: alternateCases,
    requestId: 77,
  })
  assert.equal(response.requestId, 77)
  assert.ok(Array.isArray(response.stability))
  assert.equal(response.stability.length, alternateCases.length)
  for (const entry of response.stability) {
    assert.equal(entry.result.includeSupportVariants, false, `Worker stability preset ${entry.caseKey} must enforce includeSupportVariants: false`)
  }

  const summary = summarizeRankingStability(activeResult, [
    activeResult,
    ...response.stability.map(entry => entry.result),
  ])
  assert.equal(summary.testedPresets, 5)
  assert.equal(summary.rows[1].isNearTie, true)

  const md = buildSuperCopyMarkdown({
    result: activeResult,
    rowIndex: 1,
    shareUrl: 'https://summoner-of-exile.vercel.app/?v=1&spirit=180&lvl=10',
    appCommit: 'abc1234',
    stability: summary,
  })
  assert.ok(!md.includes(';'), 'Super copy with stability has zero semicolons')
  assert.ok(md.includes('**Near-tie verdict**: About as good as #1'))
  assert.ok(md.includes('**Preset rank stability**:'))
  assert.ok(md.includes('Melee and ranged uptime 75%: #2'))
  assert.ok(md.includes(stabilityDisclaimer))
})
