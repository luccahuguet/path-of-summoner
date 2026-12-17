import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { stringify } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { summarizePowerLevel } from './src/area-power.ts'
import { comparisonCacheKey } from './src/comparison-cache.ts'
import { compareMinionOptions } from './src/minion-comparison.ts'
import {
  applyProgressionStageOverrides,
  canonicalProgressionStage,
  defaultProgressionStage,
  defaultPublicJournal,
  formatProgressionStageSummary,
  getProgressionStage,
  isProgressionStage,
  matchesProgressionStagePreset,
  normalizeMinionPlanning,
  normalizeProgressionStage,
  progressionStageById,
  progressionStageIds,
  progressionStages,
  validateProgressionStage,
} from './src/minion-planning.ts'
import {
  decodeShareUrl,
  encodeShareUrl,
  legacyV1FreeWarriors,
  legacyV2FreeWarriors,
  publicDefaultBudget,
  publicDefaultInputs,
  shareVersion,
} from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'

const research = loadResolvedMinionCatalog()

test('progressionStages catalog exposes exact derived editable assumptions with zero semicolons and strict validation', () => {
  assert.deepEqual(progressionStageIds, ['early-campaign', 'late-campaign', 'early-maps', 'endgame'])
  assert.equal(defaultProgressionStage, 'early-campaign')
  assert.equal(progressionStages.length, 4)

  const expected = {
    'early-campaign': { label: 'Early campaign', effective_level: 7, gem_level_bonus: 1, spirit: 220, free_warriors_from_sceptre: 2 },
    'late-campaign': { label: 'Late campaign', effective_level: 13, gem_level_bonus: 3, spirit: 320, free_warriors_from_sceptre: 2 },
    'early-maps': { label: 'Early maps', effective_level: 15, gem_level_bonus: 5, spirit: 380, free_warriors_from_sceptre: 2 },
    endgame: { label: 'Endgame', effective_level: 19, gem_level_bonus: 8, spirit: 440, free_warriors_from_sceptre: 2 },
  }

  for (const id of progressionStageIds) {
    const preset = getProgressionStage(id)
    assert.equal(preset, progressionStageById[id])
    assert.equal(isProgressionStage(id), true)
    assert.equal(validateProgressionStage(id), id)
    assert.equal(normalizeProgressionStage(id), id)
    assert.equal(canonicalProgressionStage(id), id)
    assert.equal(preset.label, expected[id].label)
    assert.equal(preset.effective_level, expected[id].effective_level)
    assert.equal(preset.gem_level_bonus, expected[id].gem_level_bonus)
    assert.equal(preset.spirit, expected[id].spirit)
    assert.equal(preset.shortHint, `Lv ${expected[id].effective_level} · +${expected[id].gem_level_bonus} · ${expected[id].spirit} Spirit`)
    assert.equal(preset.free_warriors_from_sceptre, expected[id].free_warriors_from_sceptre)

    assert.ok(!preset.label.includes(';'), `${id} label has no semicolons`)
    assert.ok(!preset.shortHint.includes(';'), `${id} shortHint has no semicolons`)
    assert.ok(!preset.assumptionSummary.includes(';'), `${id} assumptionSummary has no semicolons`)
    assert.ok(!formatProgressionStageSummary(id, false).includes(';'), `${id} summary has no semicolons`)
    assert.ok(!formatProgressionStageSummary(id, true).includes(';'), `${id} edited summary has no semicolons`)

    const applied = applyProgressionStageOverrides({ discipline_level: 10, ascendancy: { class: 'lich' } }, id)
    assert.equal(applied.stage, id)
    assert.equal(applied.effective_level, preset.effective_level)
    assert.equal(applied.gem_level_bonus, preset.gem_level_bonus)
    assert.equal(applied.spirit, preset.spirit)
    assert.equal(applied.free_warriors_from_sceptre, 2)
    assert.equal(applied.discipline_level, undefined, `${id} clears Stoic Discipline when applying Rattling default`)
    assert.deepEqual(applied.ascendancy, { class: 'lich' }, `${id} preserves non-stage overrides`)
    assert.equal(matchesProgressionStagePreset(id, applied), true)
    assert.equal(matchesProgressionStagePreset(id, { ...applied, spirit: applied.spirit + 10 }), false)
    assert.equal(matchesProgressionStagePreset(id, { ...applied, free_warriors_from_sceptre: 0 }), false)
    assert.equal(matchesProgressionStagePreset(id, { ...applied, discipline_level: 8 }), false)
  }

  // omitDefaultStage omits stage only for early-campaign.
  const defaultApplied = applyProgressionStageOverrides({}, 'early-campaign', { omitDefaultStage: true })
  assert.equal(defaultApplied.stage, undefined)
  assert.equal(defaultApplied.effective_level, 7)
  assert.equal(defaultApplied.gem_level_bonus, 1)
  assert.equal(defaultApplied.spirit, 220)
  assert.equal(defaultApplied.free_warriors_from_sceptre, 2)

  // Sceptre-blocking uniques keep free_warriors_from_sceptre at 0 when applying any stage so impossible 2H/Shrine/dual-hand + Rattling setups never occur.
  for (const conflictingUniques of [['chober-chaber'], ['guiding-palm-fire'], ['trenchtimbre', 'prism-guardian']]) {
    const appliedConflict = applyProgressionStageOverrides({ uniques: conflictingUniques, discipline_level: 10 }, 'endgame')
    assert.deepEqual(appliedConflict.uniques, conflictingUniques)
    assert.equal(appliedConflict.stage, 'endgame')
    assert.equal(appliedConflict.effective_level, 19)
    assert.equal(appliedConflict.gem_level_bonus, 8)
    assert.equal(appliedConflict.spirit, 440)
    assert.equal(appliedConflict.free_warriors_from_sceptre, 0, `${conflictingUniques.join('+')} blocks Rattling free Warriors`)
    assert.equal(appliedConflict.discipline_level, undefined)
    assert.equal(matchesProgressionStagePreset('endgame', appliedConflict), true, `${conflictingUniques.join('+')} conflict-adjusted fw=0 matches Endgame preset`)
    assert.equal(matchesProgressionStagePreset('endgame', { ...appliedConflict, free_warriors_from_sceptre: 2 }), false, `${conflictingUniques.join('+')} with manual fw=2 does not match conflict-adjusted Endgame`)
    const earlyConflict = applyProgressionStageOverrides({ uniques: conflictingUniques }, 'early-campaign', { omitDefaultStage: true })
    assert.equal(matchesProgressionStagePreset('early-campaign', earlyConflict), true, `${conflictingUniques.join('+')} conflict-adjusted fw=0 matches Early campaign preset`)
    const snap = normalizeMinionPlanning(defaultPublicJournal, research, appliedConflict)
    assert.equal(snap.groups.find(g => g.id === 'warrior').freeCount, 0)
  }
  const nonConflictingApplied = applyProgressionStageOverrides({ uniques: ['bones-of-ullr'] }, 'endgame')
  assert.equal(nonConflictingApplied.free_warriors_from_sceptre, 2)

  // Invalid stage slugs are rejected cleanly everywhere.
  assert.equal(validateProgressionStage(undefined), undefined)
  assert.equal(normalizeProgressionStage(undefined), null)
  for (const bad of ['', 'campaign', 'maps', 'late_campaign', 'early-campaign ', 'none', null, 42]) {
    assert.equal(isProgressionStage(bad), false)
    assert.throws(() => validateProgressionStage(bad))
    assert.throws(() => normalizeMinionPlanning(defaultPublicJournal, research, { stage: bad }))
  }
})

test('pure preset contract: stage causes zero hidden math or double-counting in rankings, DPS, Freeze, Durability, or Power Level', () => {
  const pool = Object.fromEntries(research.planning_catalog.skills.map(s => [
    s.id,
    { summoned: ['warrior', 'sniper', 'frost-mage', 'arsonist'].includes(s.id) },
  ]))

  const summarize = res => res.rows.map(r => ({
    allocations: r.candidate.allocations,
    spirit: r.candidate.resources.spirit,
    fitScore: r.fitScore,
    dpsScore: r.dpsScore,
    durabilityScore: r.durabilityScore,
    controlScore: r.controlScore,
    damage: r.candidate.metrics.damage,
    freezePressure: r.candidate.metrics.freezePressure,
    durability: r.candidate.metrics.durability,
    capacity: r.capacity,
    power: summarizePowerLevel({ units: r.candidate.units, assumptions: res.assumptions, extraShield: res.snapshot.resources.extraShield }),
  }))

  for (const preset of progressionStages) {
    const plainOverrides = {
      effective_level: preset.effective_level,
      gem_level_bonus: preset.gem_level_bonus,
      spirit: preset.spirit,
      free_warriors_from_sceptre: preset.free_warriors_from_sceptre,
      groups: pool,
    }
    const baseline = compareMinionOptions(defaultPublicJournal, research, { overrides: plainOverrides })
    const staged = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...plainOverrides, stage: preset.id } })

    assert.ok(baseline.rows.length > 0, `${preset.id} produces ranked lineups`)
    assert.equal(staged.snapshot.resources.stage, preset.id)
    assert.equal(baseline.snapshot.resources.stage, null)
    assert.deepEqual(staged.reference, baseline.reference, `${preset.id}: reference maxima are bit-for-bit identical`)
    assert.deepEqual(summarize(staged), summarize(baseline), `${preset.id}: all metrics and rankings are bit-for-bit identical with or without stage`)
  }

  // Setting stage: 'endgame' with manually edited early-campaign numbers MUST NOT override the edited numbers.
  const manualNumbers = { effective_level: 7, gem_level_bonus: 1, spirit: 220, free_warriors_from_sceptre: 0, groups: pool }
  const plainManual = compareMinionOptions(defaultPublicJournal, research, { overrides: manualNumbers })
  const editedEndgame = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...manualNumbers, stage: 'endgame' } })
  assert.deepEqual(editedEndgame.reference, plainManual.reference)
  assert.deepEqual(summarize(editedEndgame), summarize(plainManual))
})

test('share URL v=4 restores Rattling default, encodes stage cleanly, and keeps 100% v=1 and v=2 backward compatibility', () => {
  assert.equal(shareVersion, '4')
  assert.equal(legacyV1FreeWarriors, 2)
  assert.equal(legacyV2FreeWarriors, 0)
  assert.equal(publicDefaultBudget.free_warriors_from_sceptre, 2)
  assert.equal(defaultPublicJournal.skills.infernal_hound.unlocked, false)

  // Default public setup omits all params in address bar and emits ?v=4 on explicitDefault (Copy share link).
  const baseState = { overrides: publicDefaultInputs, metric: 'averageDps', case: 'default', includeSupportVariants: false }
  assert.equal(encodeShareUrl(baseState, research), '')
  assert.equal(encodeShareUrl(baseState, research, { explicitDefault: true }), '?v=4')
  assert.equal(encodeShareUrl({ ...baseState, overrides: { ...publicDefaultInputs, stage: 'early-campaign' } }, research), '')
  assert.equal(encodeShareUrl({ ...baseState, overrides: { ...publicDefaultInputs, stage: 'early-campaign' } }, research, { explicitDefault: true }), '?v=4')

  // Decoding ?v=4 and ?v=4&stage=early-campaign yields Rattling default (fw=2), Hound locked, stage omitted.
  for (const query of ['?v=4', '?v=4&stage=early-campaign']) {
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined, `${query} decodes cleanly`)
    assert.equal(decoded.state.overrides.free_warriors_from_sceptre, 2)
    assert.equal(decoded.state.overrides.spirit, 220)
    assert.equal(decoded.state.overrides.effective_level, 7)
    assert.equal(decoded.state.overrides.gem_level_bonus, 1)
    assert.equal(decoded.state.overrides.stage, undefined)
    const snap = normalizeMinionPlanning(defaultPublicJournal, research, decoded.state.overrides)
    assert.equal(snap.groups.find(g => g.id === 'hound').eligible, false, `${query} keeps Infernal Hound locked`)
  }

  // Non-default stages round-trip cleanly in v=4.
  const stageUrls = [
    ['late-campaign', '?v=4&stage=late-campaign&spirit=320&lvl=13&bonus=3'],
    ['early-maps', '?v=4&stage=early-maps&spirit=380&lvl=15&bonus=5'],
    ['endgame', '?v=4&stage=endgame&spirit=440&lvl=19&bonus=8'],
  ]
  for (const [stageId, expectedUrl] of stageUrls) {
    const overrides = applyProgressionStageOverrides({ ...publicDefaultInputs }, stageId)
    const encoded = encodeShareUrl({ ...baseState, overrides }, research)
    assert.equal(encoded, expectedUrl, `${stageId} encodes cleanly`)
    const decoded = decodeShareUrl(encoded, research)
    assert.equal(decoded.error, undefined, `${stageId} decodes cleanly`)
    assert.equal(decoded.state.overrides.stage, stageId)
    assert.equal(decoded.state.overrides.free_warriors_from_sceptre, 2)
    assert.equal(encodeShareUrl(decoded.state, research), expectedUrl, `${stageId} re-encodes byte-identically`)
  }

  // Edited stage (e.g. Early maps + custom Spirit + Stoic Discipline) round-trips cleanly.
  const editedOverrides = {
    ...applyProgressionStageOverrides({ ...publicDefaultInputs }, 'early-maps'),
    spirit: 310,
    free_warriors_from_sceptre: 0,
    discipline_level: 12,
  }
  const editedEncoded = encodeShareUrl({ ...baseState, overrides: editedOverrides }, research)
  assert.equal(editedEncoded, '?v=4&stage=early-maps&spirit=310&fw=0&disc=12&lvl=15&bonus=5')
  const editedDecoded = decodeShareUrl(editedEncoded, research)
  assert.equal(editedDecoded.error, undefined)
  assert.equal(editedDecoded.state.overrides.stage, 'early-maps')
  assert.equal(editedDecoded.state.overrides.spirit, 310)
  assert.equal(editedDecoded.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(editedDecoded.state.overrides.discipline_level, 12)
  assert.equal(encodeShareUrl(editedDecoded.state, research), editedEncoded)

  // CRITICAL regression tests: v=2 links created between pos-bc94 and pos-hyp7.1 MUST decode to exact v=2 state!
  const v2Neutral = decodeShareUrl('?v=2', research)
  assert.equal(v2Neutral.error, undefined)
  assert.equal(v2Neutral.state.overrides.free_warriors_from_sceptre, 0, '?v=2 decodes omitted fw to 0 (not 2)')
  assert.equal(v2Neutral.state.overrides.spirit, 100)
  assert.equal(v2Neutral.state.overrides.effective_level, 7)
  assert.equal(v2Neutral.state.overrides.stage, undefined)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, v2Neutral.state.overrides).groups.find(g => g.id === 'hound').eligible, false)
  assert.equal(encodeShareUrl(v2Neutral.state, research), '?v=4&spirit=100&fw=0&bonus=0', 're-encoding ?v=2 under v=4 preserves legacy defaults explicitly')

  const v2Spirit = decodeShareUrl('?v=2&spirit=150', research)
  assert.equal(v2Spirit.error, undefined)
  assert.equal(v2Spirit.state.overrides.spirit, 150)
  assert.equal(v2Spirit.state.overrides.free_warriors_from_sceptre, 0, '?v=2&spirit=150 decodes omitted fw to 0')
  assert.equal(v2Spirit.state.overrides.stage, undefined)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, v2Spirit.state.overrides).groups.find(g => g.id === 'hound').eligible, false)

  const v2Disc = decodeShareUrl('?v=2&disc=5', research)
  assert.equal(v2Disc.error, undefined)
  assert.equal(v2Disc.state.overrides.free_warriors_from_sceptre, 0, '?v=2&disc=5 decodes omitted fw to 0')
  assert.equal(v2Disc.state.overrides.discipline_level, 5)
  const v2DiscSnap = normalizeMinionPlanning(defaultPublicJournal, research, v2Disc.state.overrides)
  assert.equal(v2DiscSnap.diagnostics.some(d => d.code === 'sceptre-overlap'), false, '?v=2&disc=5 has zero sceptre-overlap warning')

  const v2Rattling = decodeShareUrl('?v=2&fw=2', research)
  assert.equal(v2Rattling.error, undefined)
  assert.equal(v2Rattling.state.overrides.free_warriors_from_sceptre, 2, '?v=2&fw=2 preserves explicit fw=2')
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, v2Rattling.state.overrides).groups.find(g => g.id === 'hound').eligible, false)

  const v2InfHound = decodeShareUrl('?v=2&asc=inf&on=hound', research)
  assert.equal(v2InfHound.error, undefined)
  assert.equal(v2InfHound.state.overrides.free_warriors_from_sceptre, 0, '?v=2&asc=inf&on=hound preserves fw=0')
  assert.deepEqual(v2InfHound.state.overrides.ascendancy, { class: 'infernalist' })
  assert.equal(v2InfHound.state.overrides.groups.hound.summoned, true)
  const v2InfSnap = normalizeMinionPlanning(defaultPublicJournal, research, v2InfHound.state.overrides)
  assert.equal(v2InfSnap.groups.find(g => g.id === 'hound').eligible, true)

  // Legacy v=1 links preserve fw=2 and legacy Hound unlock.
  const v1Disc = decodeShareUrl('?v=1&disc=5', research)
  assert.equal(v1Disc.error, undefined)
  assert.equal(v1Disc.state.overrides.free_warriors_from_sceptre, 2, '?v=1&disc=5 restores fw=2')
  assert.equal(v1Disc.state.overrides.discipline_level, 5)
  assert.equal(v1Disc.state.overrides.groups.hound.unlocked, true, '?v=1&disc=5 restores legacy Hound availability')
  assert.equal(v1Disc.state.overrides.stage, undefined)
  const v1DiscSnap = normalizeMinionPlanning(defaultPublicJournal, research, v1Disc.state.overrides)
  assert.equal(v1DiscSnap.diagnostics.some(d => d.code === 'sceptre-overlap'), true)

  // Invalid stage tokens and unsupported versions fail cleanly without semicolons.
  for (const bad of ['?v=3&stage=bogus', '?v=3&stage=', '?v=3&stage=early-maps&stage=endgame', '?v=5&spirit=100', '?v=4&stage=bogus']) {
    const res = decodeShareUrl(bad, research)
    assert.equal(res.hasParams, true)
    assert.ok(res.error, `${bad} returns validation error`)
    assert.ok(!res.error.includes(';'), `${bad} error has no semicolons`)
  }
})

test('Super copy, comparisonCacheKey, YAML planning files, and CLI handle progression stages cleanly with zero semicolons', () => {
  const pool = Object.fromEntries(research.planning_catalog.skills.map(s => [
    s.id,
    { summoned: s.id === 'warrior' || s.id === 'sniper' },
  ]))

  // Cache key distinguishes stages.
  const keys = [
    comparisonCacheKey({ overrides: {} }, defaultPublicJournal, research),
    ...progressionStageIds.map(id => comparisonCacheKey({ overrides: { stage: id } }, defaultPublicJournal, research)),
  ]
  assert.equal(new Set(keys).size, 5)

  // Super copy labels exact and edited stage assumptions cleanly with zero semicolons.
  const earlyMapsExact = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { ...applyProgressionStageOverrides({ groups: pool }, 'early-maps') },
  })
  const mdExact = buildSuperCopyMarkdown({ result: earlyMapsExact, rowIndex: 0 })
  assert.ok(!mdExact.includes(';'), 'Super copy exact stage has no semicolons')
  assert.ok(mdExact.includes('- **Starting stage assumption**: Early maps (Lv 15, +5 minion levels, 380 Spirit, Rattling Sceptre (2 free Warriors)) — editable starting assumption only, never applied as a hidden modifier'))

  const earlyMapsEdited = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { ...applyProgressionStageOverrides({ groups: pool }, 'early-maps'), spirit: 310 },
  })
  const mdEdited = buildSuperCopyMarkdown({ result: earlyMapsEdited, rowIndex: 0 })
  assert.ok(!mdEdited.includes(';'), 'Super copy edited stage has no semicolons')
  assert.ok(mdEdited.includes('- **Starting stage assumption**: Early maps (edited) (Lv 15, +5 minion levels, 380 Spirit, Rattling Sceptre (2 free Warriors)) — editable starting assumption only, never applied as a hidden modifier'))

  // CLI --stage and YAML planning file round-trip.
  const dir = mkdtempSync(join(tmpdir(), 'soe-stage-cli-'))
  try {
    const cliPath = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
    const poolPath = join(dir, 'pool.yml')
    writeFileSync(poolPath, stringify({ groups: pool }), 'utf8')

    const outStageFlag = execFileSync(process.execPath, [cliPath, '--planning', poolPath, '--stage', 'late-campaign'], {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
    })
    assert.ok(outStageFlag.includes('Starting stage assumption: Late campaign (Lv 13, +3 minion levels, 320 Spirit, Rattling Sceptre (2 free Warriors)). Editable starting values only, never applied as a hidden modifier.'))
    assert.ok(outStageFlag.includes('Common engraving level before bonuses: 13. Shared gem level bonus: +3.'))

    const editedPath = join(dir, 'edited.yml')
    writeFileSync(editedPath, stringify({
      stage: 'late-campaign',
      effective_level: 13,
      gem_level_bonus: 2,
      spirit: 225,
      free_warriors_from_sceptre: 2,
      groups: pool,
    }), 'utf8')
    const outEditedYaml = execFileSync(process.execPath, [cliPath, '--planning', editedPath], {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
    })
    assert.ok(outEditedYaml.includes('Starting stage assumption: Late campaign (edited) (Lv 13, +3 minion levels, 320 Spirit, Rattling Sceptre (2 free Warriors)).'))

    assert.throws(() => execFileSync(process.execPath, [cliPath, '--stage', 'bogus'], {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
      stdio: 'pipe',
    }))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
