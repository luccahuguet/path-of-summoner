import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  bossPresetIds,
  bossPresets,
  formatBossPresetSummary,
  getBossPresetDefinition,
  isBossPresetId,
  mapBossPresets,
  pinnacleBossPresets,
  resolveBossPreset,
} from './src/boss-presets.ts'
import {
  calculateArmyDamage,
  calculateArmyHits,
  effectiveElementalHitResistance,
  effectiveMapElementalResistance,
  effectiveMapFreezeThreshold,
  mapIncomingDpsMultiplier,
  mapLifeMultiplier,
} from './src/minion-budget.ts'
import { estimateBossEncounter } from './src/cadence-kill-time.ts'
import { comparisonCacheKey } from './src/comparison-cache.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { searchMusterMinions } from './src/minion-muster.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'
import {
  monsterArmourAtLevel,
  monsterBaseLifeAtLevel,
  monsterBasePoiseAtLevel,
  monsterBaselineDpsAtLevel,
} from './src/monster-tables.ts'

const research = loadResolvedMinionCatalog()
const journal = createDefaultPlanningJournal()
const webDir = fileURLToPath(new URL('.', import.meta.url))

test('all 8 pinned 1.0.0.1 endgame boss presets match exact table formulas and expected values', () => {
  assert.equal(bossPresets.length, 8)
  assert.equal(mapBossPresets.length, 2)
  assert.equal(pinnacleBossPresets.length, 6)
  assert.deepEqual(bossPresetIds, [
    'map-boss-t15',
    'map-boss-t16',
    'arbiter-of-ash',
    'xesht',
    'olroth',
    'king-in-the-mists',
    'trialmaster',
    'zarokh',
  ])

  const expected = [
    { id: 'map-boss-t15', level: 79, life: 1931497, armour: 5902, freeze: 2647022, res: { cold: 30, fire: 30, lightning: 30, chaos: 0 }, dps: 526.81, row: null },
    { id: 'map-boss-t16', level: 82, life: 4778620, armour: 7149, freeze: 8883937, res: { cold: 30, fire: 30, lightning: 30, chaos: 0 }, dps: 855.17, row: null },
    { id: 'arbiter-of-ash', level: 82, life: 9461668, armour: 6450, freeze: 17554660, res: { cold: -15, fire: 45, lightning: 0, chaos: 0 }, dps: 1034.48, row: 2201 },
    { id: 'xesht', level: 82, life: 13762426, armour: 5375, freeze: 24164310, res: { cold: 15, fire: 15, lightning: 15, chaos: 0 }, dps: 689.66, row: 2193 },
    { id: 'olroth', level: 82, life: 3364148, armour: 9675, freeze: 9992652, res: { cold: 45, fire: 0, lightning: 0, chaos: 0 }, dps: 689.66, row: 534 },
    { id: 'king-in-the-mists', level: 82, life: 3583965, armour: 8869, freeze: 6652292, res: { cold: 0, fire: 0, lightning: 0, chaos: 0 }, dps: 432.18, row: 2006 },
    { id: 'trialmaster', level: 80, life: 6756638, armour: 7205, freeze: 12023377, res: { cold: 30, fire: 30, lightning: 30, chaos: 0 }, dps: 807.08, row: 2059 },
    { id: 'zarokh', level: 80, life: 6756638, armour: 4803, freeze: 12023377, res: { cold: 15, fire: 15, lightning: 15, chaos: 0 }, dps: 325.44, row: 947 },
  ]

  for (const exp of expected) {
    assert.equal(isBossPresetId(exp.id), true)
    const def = getBossPresetDefinition(exp.id)
    const resolved = resolveBossPreset(exp.id)
    assert.equal(resolved.level, exp.level)
    assert.equal(resolved.varietyRow, exp.row)
    assert.equal(resolved.life, exp.life, `${exp.id} Life`)
    assert.equal(resolved.armour, exp.armour, `${exp.id} Armour`)
    assert.equal(resolved.freezeThreshold, exp.freeze, `${exp.id} Freeze Poise`)
    assert.equal(resolved.packFreezeThreshold, monsterBasePoiseAtLevel(exp.level), `${exp.id} Pack Freeze stays Normal level Poise`)
    assert.deepEqual(resolved.resistances, exp.res, `${exp.id} Unique resistances`)
    assert.equal(Math.round(resolved.baselineBossDps * 100) / 100, exp.dps, `${exp.id} baseline Boss DPS`)

    // Cross-check directly against monster-tables.ts formulas
    assert.equal(resolved.life, Math.round(monsterBaseLifeAtLevel(exp.level) * 29 * (def.lifeMultiplierPct / 100)))
    assert.equal(resolved.freezeThreshold, Math.floor(monsterBasePoiseAtLevel(exp.level) * 6 * (def.poiseMultiplierPct / 100)))
    assert.equal(resolved.armour, Math.round(monsterArmourAtLevel(exp.level) * (1 + def.armourBonusPct / 100)))
    assert.ok(Math.abs(resolved.baselineBossDps - monsterBaselineDpsAtLevel(exp.level) * 0.65 * (def.damageMultiplierPct / 100)) < 1e-12)
    assert.ok(formatBossPresetSummary(resolved).includes(resolved.name))
  }

  // Level override re-evaluates all level-scaled boss stats cleanly.
  const arbiter84 = resolveBossPreset('arbiter-of-ash', 84)
  assert.equal(arbiter84.level, 84)
  assert.equal(arbiter84.life, Math.round(monsterBaseLifeAtLevel(84) * 29 * 9.9))
  assert.equal(arbiter84.armour, Math.round(monsterArmourAtLevel(84) * 1.2))
  assert.equal(arbiter84.freezeThreshold, Math.floor(monsterBasePoiseAtLevel(84) * 6 * 12.35))

  assert.equal(isBossPresetId('maven'), false)
  assert.throws(() => resolveBossPreset('maven'), /Unknown endgame boss preset/)
  assert.throws(() => resolveBossPreset('arbiter-of-ash', 86), /Area level must be an integer/)
})

test('Arbiter -15% Cold resistance with Elemental Penetration preserves -15% and shifts rankings vs Olroth', () => {
  // PoE2 rule: Penetration cannot push below 0%, and already-negative resistance stays negative (never worsens to 0%).
  assert.equal(effectiveElementalHitResistance(-15, 30), -15)
  assert.equal(effectiveElementalHitResistance(0, 30), 0)
  assert.equal(effectiveElementalHitResistance(15, 30), 0)
  assert.equal(effectiveElementalHitResistance(45, 30), 15)

  const arbiterPrep = prepareMinionComparison(journal, research, {
    metric: 'singleTarget',
    objective: 'dps',
    overrides: {
      effective_level: 15,
      spirit: 200,
      target: { boss_preset: 'arbiter-of-ash' },
    },
  })
  assert.equal(arbiterPrep.target.name, 'The Arbiter of Ash')
  assert.equal(arbiterPrep.target.level, 82)
  assert.equal(arbiterPrep.target.levelSource, 'boss preset')
  assert.equal(arbiterPrep.target.armourSource, 'boss preset')
  assert.equal(arbiterPrep.assumptions.enemy_cold_resistance, -15)
  assert.equal(arbiterPrep.assumptions.enemy_fire_resistance, 45)
  assert.equal(arbiterPrep.assumptions.enemy_lightning_resistance, 0)
  assert.equal(arbiterPrep.assumptions.enemy_armour, 6450)
  assert.equal(arbiterPrep.assumptions.freeze_threshold, 17554660)
  assert.equal(arbiterPrep.assumptions.pack_freeze_threshold, monsterBasePoiseAtLevel(82))
  assert.equal(arbiterPrep.assumptions.enemy_life, undefined, 'enemy_life stays unset to preserve Pass 2 search pruning')

  // Frost Mage with and without Elemental Penetration against Arbiter (-15% Cold): identical DPS (never worsens to 0%)!
  const frostBase = { name: 'Skeletal Frost Mage', count: 1, base_spirit: [40, 40], role: 'Cold', damage_profile: 'mage_current', effective_level: 15, quality: 0, supports: [] }
  const frostPen = { ...frostBase, supports: ['Elemental Penetration'] }
  const dmgNoPen = calculateArmyDamage([frostBase], 15, arbiterPrep.assumptions, {}).singleTarget
  const dmgWithPen = calculateArmyDamage([frostPen], 15, arbiterPrep.assumptions, {}).singleTarget
  assert.equal(dmgWithPen, dmgNoPen, 'Elemental Penetration leaves Arbiter -15% Cold unchanged (1.15x factor preserved)')

  // Verify Cold factor is literally 1.15 on Arbiter even with Elemental Penetration socketed.
  const penHits = calculateArmyHits([frostPen], 15, arbiterPrep.assumptions, {}, true)
  assert.ok(Math.abs(penHits[0].trace.mitigation.nonCritical.factor.cold - 1.15) < 1e-12)

  // Against Arbiter (-15% Cold / 45% Fire) vs Olroth (45% Cold / 0% Fire / +80% Armour = 9,675):
  // Frost Mage deals dramatically more Boss DPS vs Arbiter than vs Olroth, while Arsonist does the opposite!
  const olrothPrep = prepareMinionComparison(journal, research, {
    metric: 'singleTarget',
    objective: 'dps',
    overrides: {
      effective_level: 15,
      spirit: 200,
      target: { boss_preset: 'olroth' },
    },
  })
  const arsonistUnit = { name: 'Skeletal Arsonist', count: 1, base_spirit: [40, 40], role: 'Fire', damage_profile: 'arsonist', effective_level: 15, quality: 0, supports: [] }
  const bruteUnit = { name: 'Skeletal Brute', count: 1, base_spirit: [60, 60], role: 'Physical', damage_profile: 'brute', effective_level: 20, quality: 0, supports: ['Heavy Swing', 'Brutality II', 'Feeding Frenzy II', 'Rage I'] }
  const frostArbiter = calculateArmyDamage([frostBase], 15, arbiterPrep.assumptions, {}).singleTarget
  const frostOlroth = calculateArmyDamage([frostBase], 15, olrothPrep.assumptions, {}).singleTarget
  const fireArbiter = calculateArmyDamage([arsonistUnit], 15, arbiterPrep.assumptions, {}).singleTarget
  const fireOlroth = calculateArmyDamage([arsonistUnit], 15, olrothPrep.assumptions, {}).singleTarget
  const physArbiter = calculateArmyDamage([bruteUnit], 20, arbiterPrep.assumptions, {}).singleTarget
  const physOlroth = calculateArmyDamage([bruteUnit], 20, olrothPrep.assumptions, {}).singleTarget
  assert.ok(Math.abs(frostArbiter / frostOlroth - 1.15 / 0.55) < 1e-9, 'Frost Mage scales by 1.15 / 0.55 between Arbiter (-15%) and Olroth (45%)')
  assert.ok(fireOlroth > fireArbiter * 1.5, 'Arsonist deals much higher DPS vs Olroth (0% Fire) than Arbiter (45% Fire)')
  assert.ok(physOlroth < physArbiter, 'Heavy Physical Brute deals less DPS against Olroth (+80% Armour = 9,675) than Arbiter (+20% Armour = 6,450)')

  // Full ranking comparison: Arbiter (-15% Cold) vs Olroth (45% Cold / +80% Armour) shifts both support loadouts and top-3 rankings!
  const arbiterRank = compareMinionOptions(journal, research, {
    metric: 'singleTarget',
    objective: 'dps',
    overrides: { effective_level: 15, spirit: 180, free_warriors_from_sceptre: 0, target: { boss_preset: 'arbiter-of-ash' } },
  })
  const olrothRank = compareMinionOptions(journal, research, {
    metric: 'singleTarget',
    objective: 'dps',
    overrides: { effective_level: 15, spirit: 180, free_warriors_from_sceptre: 0, target: { boss_preset: 'olroth' } },
  })
  const arbiterFrost = arbiterRank.rows[0].candidate.allocations.find(a => a.group === 'frost-mage')
  const olrothFrost = olrothRank.rows[0].candidate.allocations.find(a => a.group === 'frost-mage')
  assert.ok(arbiterFrost, 'Frost Mage leads on Arbiter (-15% Cold)')
  assert.ok(!arbiterFrost.supports.includes('Elemental Penetration'), 'Frost Mage does not waste a socket on Elemental Penetration vs -15% Cold Arbiter')
  assert.ok(olrothFrost?.supports.includes('Elemental Penetration'), 'Frost Mage requires Elemental Penetration vs 45% Cold Olroth')
  const top3Ids = result => result.rows.slice(0, 3).map(r => r.candidate.allocations.map(a => `${a.count}x${a.group}`).join('+'))
  assert.notDeepEqual(top3Ids(arbiterRank), top3Ids(olrothRank), 'Top-3 rankings shift between Arbiter (-15% Cold) and Olroth (45% Cold / +80% Armour)')
  assert.ok(arbiterRank.rows[0].candidate.metrics.damage.singleTarget > olrothRank.rows[0].candidate.metrics.damage.singleTarget * 1.3)
})

test('boss presets compose cleanly with pos-5s5p.2 Map modifiers and individual Target overrides', () => {
  const mapMods = {
    monster_elemental_resistance_pct: 40,
    monster_more_life_pct: 30,
    monster_ailment_threshold_pct: 79,
    monster_reduced_extra_crit_pct: 30,
    monster_damage_pct: 24,
    monster_speed_pct: 15,
    monster_extra_damage_pct: 24,
  }
  const baseResult = compareMinionOptions(journal, research, {
    metric: 'singleTarget',
    objective: 'balanced',
    overrides: {
      effective_level: 15,
      spirit: 120,
      free_warriors_from_sceptre: 0,
      groups: {
        warrior: { summoned: false },
        sniper: { summoned: false },
        reaver: { summoned: false },
        brute: { summoned: false },
        'storm-mage': { summoned: false },
        cleric: { summoned: false },
        'frost-wraith': { summoned: false },
        'lightning-wraith': { summoned: false },
        arsonist: { summoned: false },
        'frost-mage': { summoned: true },
      },
      target: { boss_preset: 'arbiter-of-ash' },
    },
  })
  const mappedResult = compareMinionOptions(journal, research, {
    metric: 'singleTarget',
    objective: 'balanced',
    overrides: {
      effective_level: 15,
      spirit: 120,
      free_warriors_from_sceptre: 0,
      groups: {
        warrior: { summoned: false },
        sniper: { summoned: false },
        reaver: { summoned: false },
        brute: { summoned: false },
        'storm-mage': { summoned: false },
        cleric: { summoned: false },
        'frost-wraith': { summoned: false },
        'lightning-wraith': { summoned: false },
        arsonist: { summoned: false },
        'frost-mage': { summoned: true },
      },
      target: { boss_preset: 'arbiter-of-ash' },
      map_mods: mapMods,
    },
  })

  const baseEst = estimateBossEncounter({
    bossPreset: baseResult.target.bossPreset,
    units: baseResult.rows[0].candidate.units,
    assumptions: baseResult.assumptions,
    extraShield: baseResult.snapshot.resources.extraShield,
  })
  const mappedEst = estimateBossEncounter({
    bossPreset: mappedResult.target.bossPreset,
    units: mappedResult.rows[0].candidate.units,
    assumptions: mappedResult.assumptions,
    extraShield: mappedResult.snapshot.resources.extraShield,
  })

  // Effective resistances: Arbiter (-15 / 45 / 0) + 40% map Ele Res capped at 75% => (25 / 75 / 40)
  assert.deepEqual(mappedEst.effectiveResistances, {
    cold: effectiveMapElementalResistance(-15, mapMods),
    fire: effectiveMapElementalResistance(45, mapMods),
    lightning: effectiveMapElementalResistance(0, mapMods),
    chaos: 0,
  })
  assert.deepEqual(mappedEst.effectiveResistances, { cold: 25, fire: 75, lightning: 40, chaos: 0 })

  // Map More Monster Life (+30%) scales boss effective Life cleanly.
  assert.equal(mappedEst.mapLifeMultiplier, mapLifeMultiplier(mapMods))
  assert.equal(mappedEst.effectiveLife, baseEst.effectiveLife * 1.3)

  // Map Ailment Threshold (+79%) scales boss Freeze Poise threshold cleanly.
  assert.equal(mappedEst.effectiveFreezeThreshold, effectiveMapFreezeThreshold(baseEst.bossPreset.freezeThreshold, mapMods))

  // Map incoming monster DPS (1.24 * 1.15 * 1.24 = 1.76824) scales boss hold baseline cleanly.
  assert.equal(mappedEst.mapIncomingDpsMultiplier, mapIncomingDpsMultiplier(mapMods))
  assert.ok(Math.abs(mappedEst.baselineBossDps - baseEst.baselineBossDps * mappedEst.mapIncomingDpsMultiplier) < 1e-9)
  assert.ok(mappedEst.bossHoldSeconds < baseEst.bossHoldSeconds)

  // With +40% map Ele Res pushing Arbiter Cold from -15% to +25%, Frost Mage now sockets Elemental Penetration!
  assert.ok(mappedResult.rows[0].candidate.allocations[0].supports.includes('Elemental Penetration'))

  // Individual target overrides (level, armour, cold_resistance) still override boss preset defaults cleanly.
  const overridden = prepareMinionComparison(journal, research, {
    overrides: {
      effective_level: 15,
      target: { boss_preset: 'olroth', level: 84, armour: 12000, cold_resistance: 10 },
    },
  })
  assert.equal(overridden.target.level, 84)
  assert.equal(overridden.target.levelSource, 'supplied')
  assert.equal(overridden.target.armourSource, 'supplied')
  assert.equal(overridden.assumptions.enemy_armour, 12000)
  assert.equal(overridden.assumptions.enemy_cold_resistance, 10)
  assert.equal(overridden.assumptions.enemy_fire_resistance, 0)
  assert.equal(overridden.target.bossPreset.life, resolveBossPreset('olroth', 84).life)
})

test('exact brute-force search oracle parity holds with boss preset + Map modifiers active', () => {
  const options = {
    metric: 'averageDps',
    objective: 'balanced',
    overrides: {
      effective_level: 12,
      spirit: 80,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      max_support_gems: 3,
      groups: {
        warrior: { summoned: true },
        arsonist: { summoned: true },
        'frost-mage': { summoned: true },
        sniper: { summoned: false },
        reaver: { summoned: false },
        brute: { summoned: false },
        'storm-mage': { summoned: false },
        cleric: { summoned: false },
        'frost-wraith': { summoned: false },
        'lightning-wraith': { summoned: false },
      },
      target: { boss_preset: 'arbiter-of-ash' },
      map_mods: { monster_elemental_resistance_pct: 25, monster_ailment_threshold_pct: 50 },
    },
  }
  const fast = compareMinionOptions(journal, research, options)
  const prepared = prepareMinionComparison(journal, research, options)
  const numericSupports = prepared.snapshot.catalog.supports
    .filter(s => Object.values(s.coverage).includes('scored'))
    .map(s => s.name)
  const oracle = rankMinionCandidates(
    consume => {
      searchMusterMinions(prepared.snapshot, prepared.assumptions, consume, undefined, numericSupports)
    },
    'averageDps',
    false,
    prepared.assumptions,
    'balanced',
  )

  assert.equal(fast.rows.length, oracle.rows.length)
  assert.ok(fast.rows.length > 0)
  for (let i = 0; i < fast.rows.length; i++) {
    assert.deepEqual(
      fast.rows[i].candidate.allocations.map(a => [a.group, a.count]),
      oracle.rows[i].candidate.allocations.map(a => [a.group, a.count]),
      `Row #${i + 1} composition matches brute-force oracle`,
    )
    assert.ok(Math.abs(fast.rows[i].fitScore - oracle.rows[i].fitScore) < 1e-9, `Row #${i + 1} Fit matches oracle`)
  }
})

test('share URL boss parameter round-trips cleanly, composes with target/mmods, rejects invalid IDs, and keeps defaults byte-identical', () => {
  // Default (unset boss_preset) emits exact empty query string.
  assert.equal(encodeShareUrl({ overrides: publicDefaultInputs, metric: 'averageDps', case: 'default', includeSupportVariants: false }, research), '')

  const state = {
    overrides: {
      ...publicDefaultInputs,
      target: { boss_preset: 'arbiter-of-ash', armour: 7000 },
      map_mods: { monster_elemental_resistance_pct: 40, monster_more_life_pct: 30 },
    },
    metric: 'singleTarget',
    objective: 'dps',
    case: 'default',
    includeSupportVariants: false,
  }
  const encoded = encodeShareUrl(state, research)
  assert.match(encoded, /[?&]boss=arbiter-of-ash(?:&|$)/)
  assert.match(encoded, /[?&]target=armour:7000(?:&|$)/)
  assert.match(encoded, /[?&]mmods=ele:40,life:30(?:&|$)/)

  const decoded = decodeShareUrl(encoded, research, journal)
  assert.equal(decoded.error, undefined)
  assert.equal(decoded.state.overrides.target.boss_preset, 'arbiter-of-ash')
  assert.equal(decoded.state.overrides.target.armour, 7000)
  assert.deepEqual(decoded.state.overrides.map_mods, { monster_elemental_resistance_pct: 40, monster_more_life_pct: 30 })
  assert.equal(encodeShareUrl(decoded.state, research), encoded, 'Re-encoded share URL is byte-identical')

  // Boss-only link omits target=...
  const bossOnly = encodeShareUrl({
    overrides: { ...publicDefaultInputs, target: { boss_preset: 'xesht' } },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  }, research)
  assert.equal(bossOnly, '?v=2&boss=xesht')
  const decodedBossOnly = decodeShareUrl(bossOnly, research, journal)
  assert.equal(decodedBossOnly.error, undefined)
  assert.equal(decodedBossOnly.state.overrides.target.boss_preset, 'xesht')

  // Reject unknown boss preset cleanly.
  const bad = decodeShareUrl('?v=1&boss=maven', research, journal)
  assert.equal(bad.hasParams, true)
  assert.match(bad.error, /Endgame boss preset is not a known option/)

  // Cache keys distinguish different boss presets and unset default.
  const kDefault = comparisonCacheKey({ overrides: { spirit: 100 } }, journal, research)
  const kArbiter = comparisonCacheKey({ overrides: { spirit: 100, target: { boss_preset: 'arbiter-of-ash' } } }, journal, research)
  const kOlroth = comparisonCacheKey({ overrides: { spirit: 100, target: { boss_preset: 'olroth' } } }, journal, research)
  assert.notEqual(kDefault, kArbiter)
  assert.notEqual(kArbiter, kOlroth)
})

test('trace, Super Copy, and CLI --boss-preset cite pinned 1.0.0.1 MonsterVarieties provenance and Boss kill/hold readouts', () => {
  const result = compareMinionOptions(journal, research, {
    metric: 'singleTarget',
    objective: 'balanced',
    overrides: {
      effective_level: 15,
      spirit: 120,
      free_warriors_from_sceptre: 0,
      groups: {
        warrior: { summoned: false },
        sniper: { summoned: false },
        reaver: { summoned: false },
        brute: { summoned: false },
        'storm-mage': { summoned: false },
        cleric: { summoned: false },
        'frost-wraith': { summoned: false },
        'lightning-wraith': { summoned: false },
        arsonist: { summoned: false },
        'frost-mage': { summoned: true },
        'ravenous-swarm': { summoned: true },
      },
      target: { boss_preset: 'arbiter-of-ash' },
    },
  })

  const row = result.rows[0]
  const trace = traceLineup(result, row.candidate)
  const sections = traceSections(result, row.candidate, trace)
  const sources = collectTraceSources(sections)
  const armySection = sections.find(s => s.title === 'Army damage')
  const freezeSection = sections.find(s => s.title === 'Freeze')
  assert.ok(armySection.lines.some(line => line.label === 'Endgame boss preset' && line.value.includes('The Arbiter of Ash (L82)')))
  assert.ok(freezeSection.lines.some(line => line.label === 'Freeze threshold · boss' && line.value.includes('17,554,660') && line.value.includes('Arbiter of Ash')))
  assert.ok(sources.some(s => s.source.kind === 'Imported' && s.source.source.includes('monster variety row 2201') && s.source.source.includes('DemonClawBoss')))

  const compact = compactTraceLines(result, row.candidate, 1, 'TST', trace)
  assert.ok(compact.some(line => line.includes('Boss preset: The Arbiter of Ash (L82, monster variety row 2201)')))

  const md = buildSuperCopyMarkdown({ result, rowIndex: 0 })
  assert.match(md, /\*\*Endgame boss preset \(1\.0\.0\.1\)\*\*: The Arbiter of Ash \(`arbiter-of-ash`\)/)
  assert.match(md, /monster variety row 2201 \(DemonClawBoss\)/)
  assert.match(md, /\*\*Endgame boss kill & hold \(The Arbiter of Ash, L82\)\*\*:/)
  assert.match(md, /Low-confidence boss hold/)
  assert.match(md, /Atlas difficulty tiers/)

  // CLI --boss-preset arbiter-of-ash works end to end and rejects invalid preset IDs.
  const cliOut = execFileSync(process.execPath, ['minion-estimates.mjs', '--boss-preset', 'arbiter-of-ash', '15', '0', 'singleTarget'], {
    cwd: webDir,
    encoding: 'utf8',
  })
  assert.match(cliOut, /Target: The Arbiter of Ash/)
  assert.match(cliOut, /Freeze-cap Target Life unknown \(kill-before-Freeze unmodeled\)/)
  assert.match(cliOut, /Endgame boss preset \(1\.0\.0\.1\): The Arbiter of Ash \(L82\)/)
  assert.match(cliOut, /monster variety row 2201 \(DemonClawBoss\)/)
  assert.match(cliOut, /#1 Boss encounter \(The Arbiter of Ash, L82, Life 9461668\):/)

  assert.throws(() => {
    execFileSync(process.execPath, ['minion-estimates.mjs', '--boss-preset', 'sirus'], {
      cwd: webDir,
      encoding: 'utf8',
      stdio: 'pipe',
    })
  })
})

test('Unique resistance level breakpoints (L63, L75 vs L76) resolve before overrides, map mods, and penetration', () => {
  // Pinned 1.0.0.1 MonsterResistances.datc64 MinorFireResist / MinorColdResist Unique curve:
  // L1-63 = 15%, L64-75 = 20%, L76+ = 45%. MinorColdVuln stays -15% at all levels.
  const arb63 = resolveBossPreset('arbiter-of-ash', 63)
  const arb75 = resolveBossPreset('arbiter-of-ash', 75)
  const arb76 = resolveBossPreset('arbiter-of-ash', 76)
  assert.deepEqual(arb63.resistances, { cold: -15, fire: 15, lightning: 0, chaos: 0 })
  assert.deepEqual(arb75.resistances, { cold: -15, fire: 20, lightning: 0, chaos: 0 })
  assert.deepEqual(arb76.resistances, { cold: -15, fire: 45, lightning: 0, chaos: 0 })
  assert.match(arb75.resistanceSource, /\+20% Fire/)
  assert.match(arb76.resistanceSource, /\+45% Fire/)

  const olr63 = resolveBossPreset('olroth', 63)
  const olr75 = resolveBossPreset('olroth', 75)
  const olr76 = resolveBossPreset('olroth', 76)
  assert.deepEqual(olr63.resistances, { cold: 15, fire: 0, lightning: 0, chaos: 0 })
  assert.deepEqual(olr75.resistances, { cold: 20, fire: 0, lightning: 0, chaos: 0 })
  assert.deepEqual(olr76.resistances, { cold: 45, fire: 0, lightning: 0, chaos: 0 })

  // Through prepareMinionComparison + map modifiers + explicit override precedence:
  const prep75 = prepareMinionComparison(journal, research, {
    overrides: {
      effective_level: 15,
      spirit: 120,
      target: { boss_preset: 'arbiter-of-ash', level: 75 },
      map_mods: { monster_elemental_resistance_pct: 40 },
    },
  })
  assert.equal(prep75.assumptions.enemy_level, 75)
  assert.equal(prep75.assumptions.enemy_fire_resistance, 20)
  assert.equal(prep75.assumptions.enemy_cold_resistance, -15)
  assert.equal(effectiveMapElementalResistance(prep75.assumptions.enemy_fire_resistance, prep75.assumptions.map_mods), 60)
  assert.equal(effectiveElementalHitResistance(60, 30), 30)

  const prep76 = prepareMinionComparison(journal, research, {
    overrides: {
      effective_level: 15,
      spirit: 120,
      target: { boss_preset: 'arbiter-of-ash', level: 76 },
      map_mods: { monster_elemental_resistance_pct: 40 },
    },
  })
  assert.equal(prep76.assumptions.enemy_fire_resistance, 45)
  assert.equal(effectiveMapElementalResistance(prep76.assumptions.enemy_fire_resistance, prep76.assumptions.map_mods), 75)
  assert.equal(effectiveElementalHitResistance(75, 30), 45)

  // Explicit Fire resistance override still overrides the level-resolved 20% value.
  const prepOverride = prepareMinionComparison(journal, research, {
    overrides: {
      effective_level: 15,
      spirit: 120,
      target: { boss_preset: 'arbiter-of-ash', level: 75, fire_resistance: 5 },
    },
  })
  assert.equal(prepOverride.assumptions.enemy_fire_resistance, 5)
})

test('estimateBossEncounter and prepareMinionComparison share resolved defenses and effective level', () => {
  const frostUnit = [{
    name: 'Skeletal Frost Mage',
    count: 1,
    damage_profile: 'mage_current',
    effective_level: 15,
    quality: 0,
    supports: [],
  }]
  const arbiter = resolveBossPreset('arbiter-of-ash')
  // Omitting enemy_*_resistance in assumptions must still evaluate hits against Arbiter's -15% Cold, matching explicit -15%.
  const baseAssumptions = {
    warrior_attack_uptime: 0.5,
    ranged_firing_uptime: 1,
    shock_uptime: 0,
    pack_targets: 4,
    frost_mage_quality: 0,
    bind_spectre_quality: 0,
  }
  const omittedRes = estimateBossEncounter({ bossPreset: arbiter, units: frostUnit, assumptions: baseAssumptions })
  const explicitRes = estimateBossEncounter({
    bossPreset: arbiter,
    units: frostUnit,
    assumptions: {
      ...baseAssumptions,
      enemy_level: 82,
      enemy_armour: arbiter.armour,
      enemy_cold_resistance: -15,
      enemy_fire_resistance: 45,
      enemy_lightning_resistance: 0,
      enemy_chaos_resistance: 0,
      freeze_threshold: arbiter.freezeThreshold,
    },
  })
  const defaultCold30Dps = calculateArmyDamage(frostUnit, 15, { ...baseAssumptions, enemy_cold_resistance: 30 }, {}).singleTarget
  assert.equal(omittedRes.effectiveResistances.cold, -15)
  assert.ok(Math.abs(omittedRes.singleTargetDps - explicitRes.singleTargetDps) < 1e-9, 'Omitted resistances match explicit Arbiter -15% Cold DPS')
  assert.ok(omittedRes.singleTargetDps > defaultCold30Dps * 1.1, 'Must not silently fall back to 30% Cold resistance')

  // If assumptions carry a different enemy_level (e.g. L74), estimateBossEncounter re-resolves the boss preset at L74.
  const est74 = estimateBossEncounter({
    bossPreset: arbiter,
    units: frostUnit,
    assumptions: { ...baseAssumptions, enemy_level: 74 },
  })
  assert.equal(est74.bossPreset.level, 74)
  assert.equal(est74.effectiveResistances.fire, 20)
  assert.equal(est74.effectiveLife, resolveBossPreset('arbiter-of-ash', 74).life)

  // Custom damageOverrides.enemy_level propagates into prepareMinionComparison target.bossPreset (no L74 vs L82 split),
  // and undefined entries in scenario damage_overrides never erase preset resistances.
  const customResearch = structuredClone(research)
  customResearch.conservative_scenario = {
    ...customResearch.conservative_scenario,
    damage_overrides: {
      ...customResearch.conservative_scenario.damage_overrides,
      enemy_level: 74,
      enemy_cold_resistance: undefined,
    },
  }
  const prep = prepareMinionComparison(journal, customResearch, {
    case: 'conservative',
    overrides: { effective_level: 15, spirit: 120, target: { boss_preset: 'arbiter-of-ash' } },
  })
  assert.equal(prep.target.level, 74)
  assert.equal(prep.target.levelSource, 'supplied')
  assert.equal(prep.target.bossPreset.level, 74)
  assert.equal(prep.target.bossPreset.resistances.fire, 20)
  assert.equal(prep.assumptions.enemy_level, 74)
  assert.equal(prep.assumptions.enemy_fire_resistance, 20)
  assert.equal(prep.assumptions.enemy_cold_resistance, -15)
  const rankingHits = calculateArmyHits(frostUnit, 15, prep.assumptions, {})
  const encounterFromRanking = estimateBossEncounter({
    bossPreset: prep.target.bossPreset,
    units: frostUnit,
    assumptions: prep.assumptions,
    precomputedHits: rankingHits,
  })
  const encounterFresh = estimateBossEncounter({
    bossPreset: prep.target.bossPreset,
    units: frostUnit,
    assumptions: prep.assumptions,
  })
  assert.ok(Math.abs(encounterFromRanking.singleTargetDps - encounterFresh.singleTargetDps) < 1e-9)
})

test('CLI --boss-preset rejects invalid YAML target.boss_preset and explicitly overrides valid YAML target.boss_preset', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pos-boss-cli-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const badYaml = join(dir, 'bad-boss.yml')
  writeFileSync(badYaml, 'spirit: 120\ntarget:\n  boss_preset: 123\n')
  assert.throws(() => {
    execFileSync(process.execPath, ['minion-estimates.mjs', '--planning', badYaml, '--boss-preset', 'xesht'], {
      cwd: webDir,
      encoding: 'utf8',
      stdio: 'pipe',
    })
  }, /Planning target boss_preset must be one of/)

  const badNameYaml = join(dir, 'bad-boss-name.yml')
  writeFileSync(badNameYaml, 'spirit: 120\ntarget:\n  boss_preset: maven\n')
  assert.throws(() => {
    execFileSync(process.execPath, ['minion-estimates.mjs', '--planning', badNameYaml, '--boss-preset', 'xesht'], {
      cwd: webDir,
      encoding: 'utf8',
      stdio: 'pipe',
    })
  }, /Planning target boss_preset must be one of/)

  const validYaml = join(dir, 'valid-boss.yml')
  writeFileSync(validYaml, 'spirit: 120\ntarget:\n  boss_preset: arbiter-of-ash\n')
  const out = execFileSync(process.execPath, ['minion-estimates.mjs', '--planning', validYaml, '--boss-preset', 'xesht', '15', '0', 'singleTarget'], {
    cwd: webDir,
    encoding: 'utf8',
  })
  assert.match(out, /Target: Xesht, We That Are One/)
  assert.match(out, /Endgame boss preset \(1\.0\.0\.1\): Xesht, We That Are One \(L82\)/)
})
