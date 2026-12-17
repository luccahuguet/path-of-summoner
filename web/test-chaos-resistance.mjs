import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { estimateAreaPower } from './src/area-power.ts'
import { bossPresetIds, resolveBossPreset } from './src/boss-presets.ts'
import { estimateAreaCadence, estimateBossEncounter } from './src/cadence-kill-time.ts'
import { comparisonCacheKey, stabilityCacheKey } from './src/comparison-cache.ts'
import {
  calculateArmyArmourBreak,
  calculateArmyDamage,
  calculateArmyHits,
  calculateArmyMetrics,
  summarizePoison,
  poisonDps,
} from './src/minion-budget.ts'
import { compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'

const webDir = fileURLToPath(new URL('.', import.meta.url))
const research = loadResolvedMinionCatalog()
const journal = createDefaultPlanningJournal()
const swarmSkill = research.planning_catalog.skills.find(s => s.id === 'ravenous-swarm')
const baseShare = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
const shareState = (overrides, extra = {}) => ({ ...baseShare, ...extra, overrides })

function approxEqual(actual, expected, tol = 1e-6, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label ? `${label}: ` : ''}expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`,
  )
}

test('PlanningOverrides.target.chaos_resistance validation accepts -100..100 and rejects invalid values', () => {
  for (const valid of [-100, -50, -25.5, 0, 25.5, 50, 75, 100]) {
    const snap = normalizeMinionPlanning(journal, research, { target: { chaos_resistance: valid } })
    assert.ok(snap.groups.length > 0)
    const prepared = prepareMinionComparison(journal, research, { overrides: { target: { chaos_resistance: valid } } })
    assert.equal(prepared.assumptions.enemy_chaos_resistance, valid)
    assert.equal(prepared.snapshot.assumptionEvidence.enemy_chaos_resistance?.value, valid)
    assert.equal(prepared.snapshot.assumptionEvidence.enemy_chaos_resistance?.source, 'Planning target override')
  }

  // Omitted / undefined defaults cleanly to 0% with Standard Boss provenance.
  const defaultPrep = prepareMinionComparison(journal, research)
  assert.equal(defaultPrep.assumptions.enemy_chaos_resistance, 0)
  assert.equal(defaultPrep.snapshot.assumptionEvidence.enemy_chaos_resistance?.value, 0)
  assert.match(defaultPrep.snapshot.assumptionEvidence.enemy_chaos_resistance?.note ?? '', /0% effective Chaos resistance/)

  const undefPrep = prepareMinionComparison(journal, research, { overrides: { target: { chaos_resistance: undefined } } })
  assert.equal(undefPrep.assumptions.enemy_chaos_resistance, 0)

  // Invalid values are rejected by both normalizeMinionPlanning and prepareMinionComparison.
  for (const bad of [-101, -100.01, 100.01, 101, NaN, Infinity, -Infinity, null, '0', '50', true, {}]) {
    assert.throws(
      () => normalizeMinionPlanning(journal, research, { target: { chaos_resistance: bad } }),
      /Invalid target override: chaos_resistance/,
      `normalizeMinionPlanning must reject ${String(bad)}`,
    )
    assert.throws(
      () => prepareMinionComparison(journal, research, { overrides: { target: { chaos_resistance: bad } } }),
      /Invalid target override: chaos_resistance/,
      `prepareMinionComparison must reject ${String(bad)}`,
    )
  }

  // Malformed damageOverrides.enemy_chaos_resistance is not hidden by valid target.chaos_resistance.
  assert.throws(
    () => prepareMinionComparison(journal, research, {
      overrides: { target: { chaos_resistance: 25 } },
      damageOverrides: { enemy_chaos_resistance: NaN },
    }),
    /Enemy Chaos resistance/,
  )
})

test('target.chaos_resistance overrides default 0%, boss presets, and damageOverrides cleanly', () => {
  // Precedence over damageOverrides.enemy_chaos_resistance (same rule as cold/fire/lightning).
  const overDamage = prepareMinionComparison(journal, research, {
    overrides: { target: { chaos_resistance: 40 } },
    damageOverrides: { enemy_chaos_resistance: 10 },
  })
  assert.equal(overDamage.assumptions.enemy_chaos_resistance, 40)

  // Every boss preset defaults to its pinned Chaos resistance (0%) when unset, and honors explicit target.chaos_resistance.
  for (const presetId of bossPresetIds) {
    const def = resolveBossPreset(presetId)
    const presetDefault = prepareMinionComparison(journal, research, {
      overrides: { target: { boss_preset: presetId } },
    })
    assert.equal(presetDefault.assumptions.enemy_chaos_resistance, def.resistances.chaos)

    const presetOverride = prepareMinionComparison(journal, research, {
      overrides: { target: { boss_preset: presetId, chaos_resistance: 50 } },
    })
    assert.equal(presetOverride.assumptions.enemy_chaos_resistance, 50)
    assert.equal(presetOverride.assumptions.enemy_cold_resistance, def.resistances.cold)
    assert.equal(presetOverride.assumptions.enemy_fire_resistance, def.resistances.fire)
    assert.equal(presetOverride.assumptions.enemy_lightning_resistance, def.resistances.lightning)
    assert.equal(presetOverride.snapshot.assumptionEvidence.enemy_chaos_resistance?.source, 'Planning target override')
  }

  // Negative Chaos resistance override against a boss preset works too.
  const negBoss = prepareMinionComparison(journal, research, {
    overrides: { target: { boss_preset: 'arbiter-of-ash', chaos_resistance: -30 } },
  })
  assert.equal(negBoss.assumptions.enemy_chaos_resistance, -30)
  assert.equal(negBoss.assumptions.enemy_cold_resistance, -15)
  assert.equal(negBoss.assumptions.enemy_fire_resistance, 45)
})

test('target.chaos_resistance scales Ravenous Swarm Poison DoT, Corrosion Armour Break speed, and Lich Extra Chaos hits while leaving Phys/Elem/Freeze unchanged and ignoring map ele res and Elemental Penetration', () => {
  const swarmUnit = {
    name: 'Ravenous Swarm',
    count: 1,
    actors_per_count: 3,
    base_spirit: [30, 30],
    role: 'Swarm',
    damage_profile: 'ravenous_swarm',
    effective_level: 10,
    quality: 0,
    supports: ['Corrosion'],
    poison: {
      chance: swarmSkill.poison.chance,
      duration: swarmSkill.poison.duration_seconds,
      magnitude: swarmSkill.poison.magnitude,
    },
  }
  const warriorUnit = {
    name: 'Skeletal Warrior',
    count: 2,
    base_spirit: [22, 22],
    role: 'Melee',
    damage_profile: 'warrior',
    effective_level: 10,
    quality: 0,
    supports: ['Brutality II'],
  }
  const frostMageProfile = research.planning_catalog.skills.find(s => s.id === 'frost-mage').profiles[0]
  const frostMageUnit = {
    name: 'Skeletal Frost Mage',
    count: 2,
    base_spirit: [43, 43],
    role: 'Cold caster',
    damage_profile: frostMageProfile,
    effective_level: 10,
    quality: 0,
    supports: ['Cold Attunement', 'Elemental Penetration'],
  }

  const prepAt = (chaosRes, extraOverrides = {}) => prepareMinionComparison(journal, research, {
    overrides: {
      effective_level: 10,
      combat: { shock_uptime: 0 },
      ...extraOverrides,
      target: {
        level: 38,
        armour: 500,
        cold_resistance: 30,
        fire_resistance: 30,
        lightning_resistance: 30,
        ...(extraOverrides.target ?? {}),
        ...(chaosRes === undefined ? {} : { chaos_resistance: chaosRes }),
      },
    },
  }).assumptions

  // 1. Ravenous Swarm Poison Chaos DoT and Corrosion Armour Break speed scale strictly with (1 - chaosRes / 100).
  const a0 = prepAt(0)
  const a50 = prepAt(50)
  const aNeg50 = prepAt(-50)
  const a100 = prepAt(100)

  const poisonAt = a => poisonDps(summarizePoison(calculateArmyHits([swarmUnit], 10, a, {}), 'mitigated')).singleTarget
  const p0 = poisonAt(a0)
  const p50 = poisonAt(a50)
  const pNeg50 = poisonAt(aNeg50)
  const p100 = poisonAt(a100)
  assert.ok(p0 > 0, 'Ravenous Swarm deals positive Poison DPS at 0% Chaos res')
  approxEqual(p50, p0 * 0.5, 1e-9, '50% Chaos res halves Poison DPS')
  approxEqual(pNeg50, p0 * 1.5, 1e-9, '-50% Chaos res multiplies Poison DPS by 1.5')
  approxEqual(p100, 0, 1e-12, '100% Chaos res zeroes Poison DPS')

  // Corrosion breaks Armour equal to 30% of effective Poison damage dealt on top of native hit break.
  const ab0 = calculateArmyArmourBreak([swarmUnit], 10, a0, {})
  const ab50 = calculateArmyArmourBreak([swarmUnit], 10, a50, {})
  const abNeg50 = calculateArmyArmourBreak([swarmUnit], 10, aNeg50, {})
  const ab100 = calculateArmyArmourBreak([swarmUnit], 10, a100, {})
  const nativeOnly = calculateArmyArmourBreak([{ ...swarmUnit, supports: [] }], 10, a0, {})
  approxEqual(ab100.armourBreakPerSecond, nativeOnly.armourBreakPerSecond, 1e-9, '100% Chaos res removes Corrosion Armour Break while preserving native hit break')
  approxEqual(ab0.armourBreakPerSecond - nativeOnly.armourBreakPerSecond, p0 * 0.3, 1e-9, 'Corrosion adds 30% of Poison DPS at 0% Chaos res')
  approxEqual(ab50.armourBreakPerSecond - nativeOnly.armourBreakPerSecond, p50 * 0.3, 1e-9, 'Corrosion adds 30% of halved Poison DPS at 50% Chaos res')
  approxEqual(abNeg50.armourBreakPerSecond - nativeOnly.armourBreakPerSecond, pNeg50 * 0.3, 1e-9, 'Corrosion adds 30% of 1.5x Poison DPS at -50% Chaos res')
  assert.ok(abNeg50.timeToFullBreakSeconds < ab0.timeToFullBreakSeconds && ab0.timeToFullBreakSeconds < ab50.timeToFullBreakSeconds && ab50.timeToFullBreakSeconds < ab100.timeToFullBreakSeconds)

  // 2. Lich Unholy Might Extra Chaos hits scale strictly with (1 - chaosRes / 100) and bypass Armour.
  const lichAsc = { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1, blackened_heart: true, max_mana: 1000 }
  const lichWarrior = { ...warriorUnit, supports: ['Elemental Penetration'] }
  const lichHits = chaosRes => calculateArmyHits([lichWarrior], 10, prepAt(chaosRes, { ascendancy: lichAsc }), {})[0]
  const lh0 = lichHits(0)
  const lh50 = lichHits(50)
  const lhNeg50 = lichHits(-50)
  const lh100 = lichHits(100)
  const chaosMean = h => (h.nonCritical.mitigated.chaos[0] + h.nonCritical.mitigated.chaos[1]) / 2
  const physMean = h => (h.nonCritical.mitigated.physical[0] + h.nonCritical.mitigated.physical[1]) / 2
  assert.ok(chaosMean(lh0) > 0, 'Lich Unholy Might adds positive Extra Chaos damage')
  approxEqual(chaosMean(lh50), chaosMean(lh0) * 0.5, 1e-9, '50% Chaos res halves Lich Extra Chaos hit')
  approxEqual(chaosMean(lhNeg50), chaosMean(lh0) * 1.5, 1e-9, '-50% Chaos res boosts Lich Extra Chaos hit by 1.5x')
  approxEqual(chaosMean(lh100), 0, 1e-12, '100% Chaos res zeroes Lich Extra Chaos hit')
  approxEqual(physMean(lh50), physMean(lh0), 1e-9, 'Chaos res does not change Physical hit')
  approxEqual(physMean(lhNeg50), physMean(lh0), 1e-9, 'Negative Chaos res does not change Physical hit')

  // 3. Pure Physical / Elemental non-Poison hits and Cold Freeze buildup are strictly unchanged by target.chaos_resistance.
  const baseWarriorDmg = calculateArmyDamage([warriorUnit], 10, a0, {})
  const baseFmMetrics = calculateArmyMetrics([frostMageUnit], 10, a0, {})
  for (const chaosRes of [-100, -50, 0, 50, 100]) {
    const a = prepAt(chaosRes)
    const wDmg = calculateArmyDamage([warriorUnit], 10, a, {})
    const fmMetrics = calculateArmyMetrics([frostMageUnit], 10, a, {})
    approxEqual(wDmg.averageDps, baseWarriorDmg.averageDps, 1e-12, `Warrior DPS unchanged at Chaos ${chaosRes}%`)
    approxEqual(fmMetrics.damage.averageDps, baseFmMetrics.damage.averageDps, 1e-12, `Frost Mage DPS unchanged at Chaos ${chaosRes}%`)
    approxEqual(fmMetrics.freezePressure.singleTarget, baseFmMetrics.freezePressure.singleTarget, 1e-12, `Frost Mage Boss Freeze unchanged at Chaos ${chaosRes}%`)
    approxEqual(fmMetrics.freezePressure.multipleMobs, baseFmMetrics.freezePressure.multipleMobs, 1e-12, `Frost Mage Pack Freeze unchanged at Chaos ${chaosRes}%`)
  }

  // 4. Waystone map_mods.monster_elemental_resistance_pct and Elemental Penetration NEVER touch Chaos resistance!
  const aMapEle = prepAt(25, {
    ascendancy: lichAsc,
    map_mods: { monster_elemental_resistance_pct: 40 },
  })
  const aNoMapEle = prepAt(25, { ascendancy: lichAsc })
  const swarmWithPen = { ...swarmUnit, supports: ['Elemental Penetration'] }
  const swarmNoPen = { ...swarmUnit, supports: [] }
  approxEqual(
    poisonDps(summarizePoison(calculateArmyHits([swarmWithPen], 10, aMapEle, {}), 'mitigated')).singleTarget,
    poisonDps(summarizePoison(calculateArmyHits([swarmNoPen], 10, aNoMapEle, {}), 'mitigated')).singleTarget,
    1e-9,
    'Map Elemental Resistance and Elemental Penetration leave Poison Chaos DoT untouched',
  )
  const lichMapHit = calculateArmyHits([lichWarrior], 10, aMapEle, {})[0]
  const lichNoMapHit = calculateArmyHits([lichWarrior], 10, aNoMapEle, {})[0]
  const lichNoPenHit = calculateArmyHits([{ ...lichWarrior, supports: [] }], 10, aNoMapEle, {})[0]
  approxEqual(chaosMean(lichMapHit), chaosMean(lichNoMapHit), 1e-9, 'Map Elemental Resistance leaves Lich Extra Chaos untouched')
  approxEqual(chaosMean(lichNoMapHit), chaosMean(lichNoPenHit), 1e-9, 'Elemental Penetration leaves Lich Extra Chaos untouched')
})

test('Area Power, discrete cadence, boss encounter, trace, Super copy, comparison cache, and share URL round-trip target.chaos_resistance cleanly', () => {
  const overrides50 = {
    ...publicDefaultInputs,
    effective_level: 10,
    spirit: 120,
    ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 },
    target: { boss_preset: 'arbiter-of-ash', chaos_resistance: 50 },
    groups: { 'ravenous-swarm': { summoned: true }, warrior: { effective_level: 10 } },
    required_groups: ['ravenous-swarm'],
  }
  const overridesNeg50 = {
    ...overrides50,
    target: { boss_preset: 'arbiter-of-ash', chaos_resistance: -50 },
  }

  // Comparison cache keys must distinguish unset vs 0 vs 50 vs -50.
  const kUnset = comparisonCacheKey({ overrides: { ...overrides50, target: { boss_preset: 'arbiter-of-ash' } } }, journal, research)
  const kZero = comparisonCacheKey({ overrides: { ...overrides50, target: { boss_preset: 'arbiter-of-ash', chaos_resistance: 0 } } }, journal, research)
  const k50 = comparisonCacheKey({ overrides: overrides50 }, journal, research)
  const kNeg50 = comparisonCacheKey({ overrides: overridesNeg50 }, journal, research)
  assert.equal(new Set([kUnset, kZero, k50, kNeg50]).size, 4, 'comparisonCacheKey distinguishes every target.chaos_resistance value')
  assert.notEqual(
    stabilityCacheKey({ overrides: overrides50 }, journal, research),
    stabilityCacheKey({ overrides: overridesNeg50 }, journal, research),
    'stabilityCacheKey distinguishes target.chaos_resistance values',
  )

  // Full exact comparison under 50% vs -50% Chaos res.
  const res50 = compareMinionOptions(journal, research, { overrides: overrides50 })
  const resNeg50 = compareMinionOptions(journal, research, { overrides: overridesNeg50 })
  assert.equal(res50.assumptions.enemy_chaos_resistance, 50)
  assert.equal(resNeg50.assumptions.enemy_chaos_resistance, -50)
  assert.ok(resNeg50.rows[0].candidate.metrics.damage.singleTarget > res50.rows[0].candidate.metrics.damage.singleTarget, 'Lower Chaos res increases Lich + Swarm Boss DPS')

  // Area Power, discrete cadence, and Boss encounter all reflect target.chaos_resistance.
  const topUnits = res50.rows[0].candidate.units
  const ap50 = estimateAreaPower({ units: topUnits, assumptions: res50.assumptions, extraShield: 0, baseLevel: 82 })
  const apNeg50 = estimateAreaPower({ units: topUnits, assumptions: resNeg50.assumptions, extraShield: 0, baseLevel: 82 })
  assert.equal(ap50.resistances.chaos, 50)
  assert.equal(apNeg50.resistances.chaos, -50)
  assert.ok(apNeg50.rows.find(r => r.level === 82).singleTargetDps > ap50.rows.find(r => r.level === 82).singleTargetDps)

  const cad50 = estimateAreaCadence({ units: topUnits, assumptions: res50.assumptions, extraShield: 0 }, 82)
  const cadNeg50 = estimateAreaCadence({ units: topUnits, assumptions: resNeg50.assumptions, extraShield: 0 }, 82)
  assert.ok(cadNeg50.poisonDps > cad50.poisonDps, 'Discrete cadence Poison DPS scales with target.chaos_resistance')
  assert.ok(cadNeg50.byRarity.rare.discreteSeconds < cad50.byRarity.rare.discreteSeconds, 'Lower Chaos res speeds up discrete Rare kill time')

  const boss50 = estimateBossEncounter({ bossPreset: res50.target.bossPreset, units: topUnits, assumptions: res50.assumptions, extraShield: 0 })
  const bossNeg50 = estimateBossEncounter({ bossPreset: resNeg50.target.bossPreset, units: topUnits, assumptions: resNeg50.assumptions, extraShield: 0 })
  assert.equal(boss50.effectiveResistances.chaos, 50)
  assert.equal(bossNeg50.effectiveResistances.chaos, -50)
  assert.ok(bossNeg50.continuousKillSeconds < boss50.continuousKillSeconds)

  // Trace and Super copy reflect explicit Chaos resistance with zero semicolons.
  const trace50 = traceLineup(res50, res50.rows[0].candidate)
  const sections50 = traceSections(res50, res50.rows[0].candidate, trace50)
  const flatTrace = JSON.stringify(sections50)
  assert.ok(flatTrace.includes('Enemy Chaos resistance') && flatTrace.includes('50%'))
  assert.ok(!flatTrace.includes(';'), 'Trace sections contain zero semicolons')

  const compact50 = compactTraceLines(res50, res50.rows[0].candidate, 1, 'TST', trace50).join('\n')
  assert.ok(compact50.includes('Cold / Fire / Lightning -15% / 45% / 0% · Chaos 50%'))
  assert.ok(!compact50.includes(';'), 'Compact trace contains zero semicolons')

  const superMd = buildSuperCopyMarkdown({
    result: res50,
    rowIndex: 0,
    shareUrl: `https://summoner.example/${encodeShareUrl(shareState(overrides50), research)}`,
  })
  assert.ok(superMd.includes('- **Enemy Resistances**: Cold -15% · Fire 45% · Lightning 0% · Chaos 50%'))
  assert.ok(!superMd.includes(';'), 'Super copy Markdown contains zero semicolons')

  // Share URL round-trips target.chaos_resistance cleanly and omits it when unset.
  assert.equal(encodeShareUrl(shareState(publicDefaultInputs), research), '', 'Default share URL remains byte-identical empty string')
  assert.equal(encodeShareUrl(shareState({ ...publicDefaultInputs, target: {} }), research), '', 'Empty target omits query')

  for (const chaosRes of [-100, -25.5, 0, 50, 100]) {
    const st = shareState({ ...publicDefaultInputs, target: { chaos_resistance: chaosRes } })
    const q = encodeShareUrl(st, research)
    assert.equal(q, `?v=4&target=chaos_resistance:${chaosRes}`)
    const dec = decodeShareUrl(q, research)
    assert.equal(dec.error, undefined)
    assert.deepEqual(dec.state.overrides, canonicalShareOverrides(st.overrides))
    assert.equal(encodeShareUrl(dec.state, research), q)
  }

  // Combined target params stay sorted and deterministic.
  const combo = shareState({
    ...publicDefaultInputs,
    target: { boss_preset: 'arbiter-of-ash', armour: 500, cold_resistance: 10, chaos_resistance: -30 },
  })
  const comboQ = encodeShareUrl(combo, research)
  assert.equal(comboQ, '?v=4&boss=arbiter-of-ash&target=armour:500,chaos_resistance:-30,cold_resistance:10')
  const comboDec = decodeShareUrl(comboQ, research)
  assert.equal(comboDec.error, undefined)
  assert.deepEqual(comboDec.state.overrides, canonicalShareOverrides(combo.overrides))

  // Out-of-range share URLs reject cleanly.
  assert.ok(decodeShareUrl('?v=1&target=chaos_resistance:101', research).error)
  assert.ok(decodeShareUrl('?v=1&target=chaos_resistance:-101', research).error)
  assert.ok(decodeShareUrl('?v=1&target=chaos_resistance:abc', research).error)
})

test('CLI minion-estimates.mjs displays Chaos resistance and supports --planning target.chaos_resistance and --target-chaos-res', () => {
  // Default CLI prints Chaos 0%.
  const defaultOut = execFileSync(process.execPath, ['minion-estimates.mjs'], { cwd: webDir, encoding: 'utf8' })
  assert.ok(defaultOut.includes('Cold / Fire / Lightning 30% / 30% / 30%, Chaos 0%'))

  // --target-chaos-res flag works standalone and alongside --boss-preset and --map-ele-res.
  const flagOut = execFileSync(
    process.execPath,
    ['minion-estimates.mjs', '--boss-preset', 'arbiter-of-ash', '--map-ele-res', '40', '--target-chaos-res', '50'],
    { cwd: webDir, encoding: 'utf8' },
  )
  assert.ok(flagOut.includes('Cold / Fire / Lightning 25% / 75% / 40%, Chaos 50%'), 'Map Ele Res affects Cold/Fire/Lightning only, leaving Chaos 50% untouched')

  // --planning YAML target.chaos_resistance works and --target-chaos-res overrides valid YAML with CLI precedence.
  const dir = mkdtempSync(join(tmpdir(), 'pos-chaos-cli-'))
  try {
    const planPath = join(dir, 'plan.yml')
    writeFileSync(planPath, 'spirit: 100\neffective_level: 7\ntarget:\n  chaos_resistance: -25\n', 'utf8')
    const yamlOut = execFileSync(process.execPath, ['minion-estimates.mjs', '--planning', planPath], { cwd: webDir, encoding: 'utf8' })
    assert.ok(yamlOut.includes('Cold / Fire / Lightning 30% / 30% / 30%, Chaos -25%'))

    const cliOverYaml = execFileSync(
      process.execPath,
      ['minion-estimates.mjs', '--planning', planPath, '--target-chaos-res', '60'],
      { cwd: webDir, encoding: 'utf8' },
    )
    assert.ok(cliOverYaml.includes('Cold / Fire / Lightning 30% / 30% / 30%, Chaos 60%'))

    // Invalid planning YAML chaos_resistance is still rejected even when --target-chaos-res is passed.
    const badYaml = join(dir, 'bad.yml')
    writeFileSync(badYaml, 'spirit: 100\ntarget:\n  chaos_resistance: 150\n', 'utf8')
    assert.throws(
      () => execFileSync(process.execPath, ['minion-estimates.mjs', '--planning', badYaml, '--target-chaos-res', '20'], { cwd: webDir, encoding: 'utf8', stdio: 'pipe' }),
    )

    // Invalid CLI --target-chaos-res values are rejected.
    for (const bad of ['101', '-101', '', 'abc']) {
      assert.throws(
        () => execFileSync(process.execPath, ['minion-estimates.mjs', '--target-chaos-res', bad], { cwd: webDir, encoding: 'utf8', stdio: 'pipe' }),
        `CLI must reject --target-chaos-res ${JSON.stringify(bad)}`,
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
