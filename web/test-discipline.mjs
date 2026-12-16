import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  calculateArmyCapacity,
  calculateArmyCapacityByUnit,
  calculateArmyMetrics,
  disciplineExtraShield,
  disciplineLevelRange,
  disciplineTotalEsTable,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { defaultPublicJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { contributionInputs, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

const research = loadResolvedMinionCatalog()

test('disciplineExtraShield matches pinned 1.0.0 act_int.lua Lv 1-20 Total ES table and validates bounds', () => {
  const expected = [18, 20, 26, 32, 41, 51, 62, 74, 89, 104, 122, 140, 162, 185, 209, 235, 250, 278, 309, 328]
  assert.deepEqual([...disciplineLevelRange], [1, 20])
  assert.deepEqual([...disciplineTotalEsTable], expected)
  assert.equal(disciplineExtraShield(1), 18)
  assert.equal(disciplineExtraShield(5), 41)
  assert.equal(disciplineExtraShield(7), 62)
  assert.equal(disciplineExtraShield(20), 328)
  for (let lv = 1; lv <= 20; lv++) {
    assert.equal(disciplineExtraShield(lv), expected[lv - 1])
  }
  for (const invalid of [0, -1, 21, 1.5, NaN, Infinity]) {
    assert.throws(() => disciplineExtraShield(invalid), /Discipline level must be a whole number from 1 to 20/)
  }
})

test('normalizeMinionPlanning validates discipline_level, keeps 0 native Spirit, and ignores + Minion skill levels', () => {
  const base = normalizeMinionPlanning(defaultPublicJournal, research, { spirit: 100, free_warriors_from_sceptre: 0, effective_level: 7 })
  assert.equal(base.resources.disciplineLevel, null)
  assert.equal(base.resources.extraShield, 0)

  const stoicLv5 = normalizeMinionPlanning(defaultPublicJournal, research, {
    spirit: 100,
    free_warriors_from_sceptre: 0,
    discipline_level: 5,
    effective_level: 7,
    gem_level_bonus: 4,
  })
  assert.equal(stoicLv5.resources.spirit.value, 100, 'Discipline reserves 0 Spirit natively')
  assert.equal(stoicLv5.resources.disciplineLevel, 5, '+ Minion skill levels does not scale Discipline level')
  assert.equal(stoicLv5.resources.extraShield, 41, 'Lv 5 Discipline grants +41 Total ES even with +4 Minion skill levels')
  assert.equal(stoicLv5.diagnostics.some(d => d.code === 'sceptre-overlap'), false)

  // Both Rattling free Warriors and Stoic Discipline active emits a non-blocking diagnostic.
  const overlap = normalizeMinionPlanning(defaultPublicJournal, research, {
    spirit: 100,
    free_warriors_from_sceptre: 2,
    discipline_level: 7,
    effective_level: 7,
  })
  assert.equal(overlap.resources.extraShield, 62)
  assert.ok(overlap.diagnostics.some(d => d.scope === 'sceptre' && d.code === 'sceptre-overlap'))

  for (const invalid of [0, -2, 21, 5.5, NaN]) {
    assert.throws(
      () => normalizeMinionPlanning(defaultPublicJournal, research, { discipline_level: invalid }),
      /Discipline level must be a whole number from 1 to 20/,
    )
  }
})

test('Discipline extraShield applies before Meat Shield I, scales by actors and presence, and validates bounds', () => {
  const assumptions = research.damage_assumptions
  const sniper = {
    name: 'Skeletal Sniper',
    count: 2,
    base_spirit: [33, 33],
    role: 'Test',
    damage_profile: 'sniper',
    effective_level: 7,
    supports: [],
  }
  const sniperMeatShield = { ...sniper, supports: ['Meat Shield I'] }
  const sniperHalfPresent = { ...sniperMeatShield, presence: { present: 0.5, acting: 0.5 } }

  const baseCap = calculateArmyCapacity([sniper], 1, assumptions, {}, 0)
  const disc5Cap = calculateArmyCapacity([sniper], 1, assumptions, {}, 41)
  assert.equal(disc5Cap.raw - baseCap.raw, 2 * 41, '2 Snipers gain 2 × 41 raw capacity from Lv 5 Discipline')
  assert.equal(disc5Cap.available - baseCap.available, 2 * 41)

  // Meat Shield I divides (pool + extraShield) / 0.65.
  const msBase = calculateArmyCapacity([sniperMeatShield], 1, assumptions, {}, 0)
  const msDisc5 = calculateArmyCapacity([sniperMeatShield], 1, assumptions, {}, 41)
  assert.ok(Math.abs(msDisc5.raw - (msBase.raw + (2 * 41) / 0.65)) < 1e-9, 'Meat Shield I divides (pool + extraShield) / 0.65')

  // Presence scales available capacity without changing raw capacity.
  const halfCap = calculateArmyCapacity([sniperHalfPresent], 1, assumptions, {}, 41)
  assert.ok(Math.abs(halfCap.raw - msDisc5.raw) < 1e-9)
  assert.ok(Math.abs(halfCap.available - msDisc5.raw * 0.5) < 1e-9)

  // Multi-actor summons (Wolf Pack: 4 wolves at level 7) apply Discipline ES per actor.
  const wolves = {
    name: 'Wolf Pack',
    count: 1,
    actors_per_count: 4,
    base_spirit: [60, 60],
    role: 'Test',
    damage_profile: 'wolf_pack',
    effective_level: 7,
    supports: [],
  }
  const wolvesBase = calculateArmyCapacity([wolves], 1, assumptions, {}, 0)
  const wolvesDisc7 = calculateArmyCapacity([wolves], 1, assumptions, {}, 62)
  assert.equal(wolvesDisc7.raw - wolvesBase.raw, 4 * 62)

  // Zero-count units and untargetable minions (Ravenous Swarm, lifeMultiplier = 0) receive 0 Discipline ES.
  const zeroCount = { ...sniper, count: 0 }
  const zeroCountCap = calculateArmyCapacity([zeroCount], 1, assumptions, {}, 62)
  assert.equal(zeroCountCap.raw, 0)
  assert.equal(zeroCountCap.available, 0)
  const swarm = {
    name: 'Ravenous Swarm',
    count: 1,
    actors_per_count: 3,
    base_spirit: [30, 30],
    role: 'Test',
    damage_profile: 'ravenous_swarm',
    effective_level: 7,
    supports: [],
  }
  const swarmCap = calculateArmyCapacity([swarm], 1, assumptions, {}, 62)
  assert.equal(swarmCap.raw, 0, 'Untargetable Ravenous Swarm stays at 0 raw capacity with Discipline')
  assert.equal(swarmCap.available, 0, 'Untargetable Ravenous Swarm stays at 0 available capacity with Discipline')

  // Invalid extraShield rejects cleanly even on empty units.
  assert.throws(() => calculateArmyCapacityByUnit([], 1, assumptions, {}, -1), /Extra shield must be a nonnegative finite number/)
  assert.throws(() => calculateArmyCapacityByUnit([], 1, assumptions, {}, NaN), /Extra shield must be a nonnegative finite number/)
})

test('exact search, fixed evaluation, custom army comparison, attribution, and calculation trace agree with Discipline active', () => {
  const restrictedGroups = Object.fromEntries(research.planning_catalog.skills.map(skill => [
    skill.id,
    { summoned: skill.id === 'sniper' || skill.id === 'frost-mage' },
  ]))
  const baseOverrides = {
    spirit: 100,
    free_warriors_from_sceptre: 0,
    effective_level: 7,
    support_sockets: 2,
    groups: restrictedGroups,
  }
  const discOverrides = {
    ...baseOverrides,
    discipline_level: 5,
  }

  const withoutDisc = compareMinionOptions(defaultPublicJournal, research, { overrides: baseOverrides, objective: 'defensive' })
  const withDisc = compareMinionOptions(defaultPublicJournal, research, { overrides: discOverrides, objective: 'defensive' })

  assert.ok(withoutDisc.rows.length > 0 && withDisc.rows.length > 0)
  assert.equal(withDisc.snapshot.resources.disciplineLevel, 5)
  assert.equal(withDisc.snapshot.resources.extraShield, 41)
  assert.ok(withDisc.reference.durability > withoutDisc.reference.durability, 'Discipline raises search durability reference maximum')

  // Verify 0 native Spirit cost and exact brute-force / fixed-eval / attribution / trace parity on every ranked row.
  const prepared = prepareMinionComparison(defaultPublicJournal, research, { overrides: discOverrides, objective: 'defensive' })
  for (const row of withDisc.rows) {
    const { candidate } = row
    // Spirit cost is unchanged vs evaluating the same allocations without Discipline.
    const noDiscEval = evaluateMinionCandidate(withoutDisc.snapshot, withoutDisc.assumptions, candidate.allocations, {}, 'defensive')
    assert.ok(noDiscEval.candidate)
    assert.deepEqual(candidate.resources.spirit, noDiscEval.candidate.resources.spirit, 'Discipline reserves 0 Spirit natively')

    // Fixed evaluation with Discipline matches search metrics and capacity identically.
    const discEval = evaluateMinionCandidate(withDisc.snapshot, withDisc.assumptions, candidate.allocations, {}, 'defensive')
    assert.ok(discEval.candidate)
    assert.equal(discEval.candidate.metrics.durability, candidate.metrics.durability)
    assert.equal(row.capacity.available, candidate.metrics.durability)

    // Direct calculateArmyMetrics with extraShield=41 matches candidate durability.
    const direct = calculateArmyMetrics(candidate.units, 1, prepared.assumptions, {}, 41)
    assert.ok(Math.abs(direct.durability - candidate.metrics.durability) < 1e-9)
    assert.ok(candidate.metrics.durability > noDiscEval.candidate.metrics.durability, 'Discipline strictly increases durability for every targetable lineup')

    // Per-unit attribution capacities sum to army capacity.
    const sumRaw = row.unitBreakdowns.reduce((sum, u) => sum + u.capacity.raw, 0)
    const sumAvail = row.unitBreakdowns.reduce((sum, u) => sum + u.capacity.available, 0)
    assert.ok(Math.abs(sumRaw - row.capacity.raw) < 1e-9)
    assert.ok(Math.abs(sumAvail - row.capacity.available) < 1e-9)

    // Provenance records Discipline Lv 5 and act_int.lua#L5695-L5814.
    const discAssumption = candidate.assumptions.find(a => a.scope === 'Discipline')
    assert.ok(discAssumption, 'Candidate provenance includes Discipline')
    assert.deepEqual(discAssumption.value, { level: 5, extra_shield: 41 })
    assert.match(discAssumption.source, /act_int\.lua#L5695-L5814$/)
    assert.equal(discAssumption.confidence, 'high')
    assert.match(discAssumption.note, /0 Spirit natively/)
    assert.match(discAssumption.note, /\+ Minion skill levels/)

    // Candidate ID differs from non-Discipline ID.
    assert.notEqual(candidate.id, noDiscEval.candidate.id)
  }

  // Brute-force exhaustive regular search matches exact ranked #1 durability/metrics when Muster is excluded.
  const noMusterOverrides = { ...discOverrides, excluded_supports: ['Muster'] }
  const noMusterRanked = compareMinionOptions(defaultPublicJournal, research, { overrides: noMusterOverrides, objective: 'defensive' })
  let maxExhaustiveDurability = 0
  searchRegularMinions(noMusterRanked.snapshot, noMusterRanked.assumptions, { allowedSupports: noMusterRanked.snapshot.resources.allowedSupports }, c => {
    if (c.metrics.durability > maxExhaustiveDurability) maxExhaustiveDurability = c.metrics.durability
  })
  assert.ok(Math.abs(maxExhaustiveDurability - noMusterRanked.reference.durability) < 1e-9, 'Brute-force exhaustive search matches exact ranking durability maximum with Discipline')

  // Custom army comparison (feasible + infeasible preview) includes Discipline ES.
  const top = withDisc.rows[0]
  const feasibleCustom = compareCustomArmy(withDisc, top.candidate.allocations)
  assert.equal(feasibleCustom.status, 'feasible')
  assert.ok(Math.abs(feasibleCustom.capacity.available - top.capacity.available) < 1e-9)
  assert.equal(feasibleCustom.vsTop.capacityDelta, 0)

  const overSpiritPreview = compareCustomArmy(withDisc, [{ group: 'sniper', count: 10, supports: [] }])
  assert.equal(overSpiritPreview.status, 'infeasible')
  assert.ok(overSpiritPreview.preview)
  const expectedPreviewCap = calculateArmyCapacity(
    [{ name: 'Skeletal Sniper', count: 10, base_spirit: [41, 41], role: 'Preview', damage_profile: 'sniper', effective_level: 7, supports: [] }],
    1,
    withDisc.assumptions,
    {},
    41,
  )
  assert.equal(overSpiritPreview.preview.capacity.available, expectedPreviewCap.available)

  // Trace displays Discipline +41 ES and attributes Discipline source cleanly.
  const trace = traceLineup(withDisc, top.candidate)
  assert.ok(Math.abs(trace.metrics.durability - top.candidate.metrics.durability) < 1e-9)
  assert.ok(trace.units.every(u => u.pool.extraShield === 41))
  const sections = traceSections(withDisc, top.candidate, trace)
  const durabilitySection = sections.find(s => s.title === 'Durability')
  assert.ok(durabilitySection)
  assert.ok(durabilitySection.lines.some(line => line.value.includes('+ 41 ES (Discipline Lv 5)')))
  assert.ok(durabilitySection.lines.some(line => line.sources?.some(s => s.title === 'Discipline Lv 5' && s.kind === 'Imported')))
  const compact = compactTraceLines(withDisc, top.candidate, 1, 'TEST', trace)
  assert.ok(compact.some(line => line.includes('Discipline Lv 5 (+41 ES, 0 Spirit)')))

  // contributionInputs keys include extraShield cleanly.
  assert.equal(contributionInputs(top.candidate.units[0], withDisc.assumptions, 41)[4], 41)
  assert.equal(contributionInputs(top.candidate.units[0], withDisc.assumptions)[4], 0)
})

test('share URL encodes and decodes disc parameter with backward compatibility and strict validation', () => {
  // Default Rattling Sceptre omits disc and stays empty query.
  const defaultQuery = encodeShareUrl({
    overrides: publicDefaultInputs,
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(defaultQuery, '')

  // Stoic Sceptre with Discipline Lv 5 encodes fw=0&disc=5 (Rattling fw=2 is default in v=3) and round-trips cleanly.
  const stoicQuery = encodeShareUrl({
    overrides: { ...publicDefaultInputs, free_warriors_from_sceptre: 0, discipline_level: 5 },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(stoicQuery, '?v=3&fw=0&disc=5')
  const decodedStoic = decodeShareUrl(stoicQuery, research, defaultPublicJournal)
  assert.equal(decodedStoic.error, undefined)
  assert.equal(decodedStoic.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(decodedStoic.state.overrides.discipline_level, 5)
  assert.equal(encodeShareUrl(decodedStoic.state), stoicQuery)

  // Legacy ?v=2&disc=5 (created between pos-bc94 and pos-hyp7.1) preserves fw=0 and disc=5 with zero overlap.
  const decodedV2Stoic = decodeShareUrl('?v=2&disc=5', research, defaultPublicJournal)
  assert.equal(decodedV2Stoic.error, undefined)
  assert.equal(decodedV2Stoic.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(decodedV2Stoic.state.overrides.discipline_level, 5)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, decodedV2Stoic.state.overrides).diagnostics.some(d => d.code === 'sceptre-overlap'), false)

  // Legacy ?v=1&fw=0&disc=5 preserves fw=0 and disc=5 (no overlap).
  const decodedLegacyStoic = decodeShareUrl('?v=1&fw=0&disc=5', research, defaultPublicJournal)
  assert.equal(decodedLegacyStoic.error, undefined)
  assert.equal(decodedLegacyStoic.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(decodedLegacyStoic.state.overrides.discipline_level, 5)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, decodedLegacyStoic.state.overrides).diagnostics.some(d => d.code === 'sceptre-overlap'), false)

  // Legacy ?v=1&disc=5 (omitted fw) preserves the v=1 Rattling default (2 free Warriors) and triggers the sceptre-overlap diagnostic.
  const decodedLegacyOverlap = decodeShareUrl('?v=1&disc=5', research, defaultPublicJournal)
  assert.equal(decodedLegacyOverlap.error, undefined)
  assert.equal(decodedLegacyOverlap.state.overrides.free_warriors_from_sceptre, 2)
  assert.equal(decodedLegacyOverlap.state.overrides.discipline_level, 5)
  assert.ok(normalizeMinionPlanning(defaultPublicJournal, research, decodedLegacyOverlap.state.overrides).diagnostics.some(d => d.code === 'sceptre-overlap'))

  // Legacy ?v=1&fw=0 without disc decodes cleanly with discipline_level undefined.
  const decodedLegacyZero = decodeShareUrl('?v=1&fw=0', research, defaultPublicJournal)
  assert.equal(decodedLegacyZero.error, undefined)
  assert.equal(decodedLegacyZero.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(decodedLegacyZero.state.overrides.discipline_level, undefined)

  // Invalid disc parameters are rejected with plain sentences and zero semicolons.
  for (const bad of ['?v=1&fw=0&disc=0', '?v=1&fw=0&disc=21', '?v=1&fw=0&disc=abc', '?v=1&fw=0&disc=5.5', '?v=1&fw=0&disc=5&disc=7']) {
    const result = decodeShareUrl(bad, research, defaultPublicJournal)
    assert.ok(result.error, `Expected error for ${bad}`)
    assert.equal(result.state, undefined)
    assert.ok(!result.error.includes(';'), `Error for ${bad} contains no semicolons`)
  }
})

test('CLI minion-estimates.mjs reports Discipline Lv N (+X ES, 0 Spirit) when active', () => {
  const dir = mkdtempSync(join(tmpdir(), 'poe2-disc-cli-'))
  try {
    const planPath = join(dir, 'stoic.json')
    writeFileSync(planPath, JSON.stringify({
      spirit: 80,
      free_warriors_from_sceptre: 0,
      discipline_level: 5,
      effective_level: 7,
      support_sockets: 2,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [
        s.id,
        { summoned: s.id === 'sniper' || s.id === 'frost-mage' },
      ])),
    }))
    const output = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', planPath], { encoding: 'utf8' })
    assert.match(output, /Discipline Lv 5 \(\+41 ES, 0 Spirit\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
