import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { parseArgs } from 'node:util'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { formatUniqueItemsSummary } from './src/unique-items.ts'
import { attributionLine, compareMinionOptions, comparisonCaseLabels, fitBreakdownLine, rankingObjectiveLabel } from './src/minion-comparison.ts'
import { armyIceArmourMultiplier, ascendancyClassLabels, calculateArmyArmourBreak, defaultArmourBreakHorizonSeconds, defaultFreezeWindow, defaultRageMode, effectiveGemLevelWithSupports, effectiveMapElementalResistance, formatAscendancyScoredSummary, formatMapModifiersSummary, formatSceptreMods, freezeThresholdSummary, getAscendancyMeta, hasMinionMastery, isRageMode, isRankingObjective, mapIncomingDpsMultiplier, mapLifeMultiplier, maxEffectiveGemLevel, minionActorCount, normalizeMapModifiers, packCoverageSummary, rageModes, rankingObjectives, unscoredAscendancyNotes } from './src/minion-budget.ts'
import {
  defaultHoldThresholdSeconds,
  defaultRareKillThresholdSeconds,
  estimateAreaPower,
  formatAreaSeconds,
  formatHoldingSummaryLine,
  formatPowerDetail,
  formatPowerHeadline,
  formatPowerLimiter,
  formatRareKillSummaryLine,
  selectCompactAreaLevels,
  validateHoldThreshold,
  validateRareKillThreshold,
} from './src/area-power.ts'
import { bossPresetIds, formatBossPresetSummary, isBossPresetId } from './src/boss-presets.ts'
import { estimateAreaCadence, estimateBossEncounter, formatExpectedHits, formatOverkillPercent } from './src/cadence-kill-time.ts'
import { bruteCoverageWarning, clericCoverageWarning, ravenousSwarmCoverageWarning, rhoaCoverageWarning, spectreCoverageWarnings, wolfCoverageWarning, stormCoverageWarning, minionActionSummary, minionDeliveryDetails } from './src/minion-delivery.ts'
import { applyProgressionStageOverrides, candidateAttributeUsage, candidateSkillInventoryUsage, candidateSupportInventoryUsage, createDefaultPlanningJournal, formatAttributeUsage, formatProgressionStageSummary, formatSkillGemAssignments, formatSkillInventoryUsage, formatSupportInventoryUsage, isProgressionStage, matchesProgressionStagePreset, progressionStageIds, reservationGroupSummary, reservationSummary, searchConstraintSummary, skillGemBudgetSummary, supportGemBudgetSummary, supportSocketSummary } from './src/minion-planning.ts'

const build = createDefaultPlanningJournal()
const research = loadResolvedMinionCatalog()
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    planning: { type: 'string' },
    stage: { type: 'string' },
    objective: { type: 'string', default: 'balanced' },
    'support-variants': { type: 'boolean', default: false },
    'area-levels': { type: 'boolean', default: false },
    'rare-kill-seconds': { type: 'string' },
    'hold-seconds': { type: 'string' },
    'map-ele-res': { type: 'string' },
    'map-life': { type: 'string' },
    'map-ailment': { type: 'string' },
    'map-crit-red': { type: 'string' },
    'map-dmg': { type: 'string' },
    'map-speed': { type: 'string' },
    'map-extra-dmg': { type: 'string' },
    'boss-preset': { type: 'string' },
    'target-chaos-res': { type: 'string' },
    'rage-mode': { type: 'string' },
  },
})
assert.ok(positionals.length <= 4, 'Expected at most Spectre level, Shock uptime, metric, and case')
const rareKillThreshold = values['rare-kill-seconds'] === undefined ? defaultRareKillThresholdSeconds : validateRareKillThreshold(Number(values['rare-kill-seconds']))
const holdThreshold = values['hold-seconds'] === undefined ? defaultHoldThresholdSeconds : validateHoldThreshold(Number(values['hold-seconds']))
const rawOverrides = values.planning === undefined ? {} : parse(readFileSync(values.planning, 'utf8'))
const cliMapModFlags = [
  ['map-ele-res', 'monster_elemental_resistance_pct'],
  ['map-life', 'monster_more_life_pct'],
  ['map-ailment', 'monster_ailment_threshold_pct'],
  ['map-crit-red', 'monster_reduced_extra_crit_pct'],
  ['map-dmg', 'monster_damage_pct'],
  ['map-speed', 'monster_speed_pct'],
  ['map-extra-dmg', 'monster_extra_damage_pct'],
]
const cliMapMods = {}
let hasCliMapMods = false
for (const [flag, field] of cliMapModFlags) {
  if (values[flag] === undefined) continue
  hasCliMapMods = true
  cliMapMods[field] = Number(values[flag])
}
if (hasCliMapMods) {
  assert.ok(rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides), 'Planning overrides must be a mapping object')
  if (rawOverrides.map_mods !== undefined) normalizeMapModifiers(rawOverrides.map_mods)
}
const cliBossPreset = values['boss-preset']
if (cliBossPreset !== undefined) {
  assert.ok(isBossPresetId(cliBossPreset), `Boss preset must be one of ${bossPresetIds.join(', ')}`)
  assert.ok(rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides), 'Planning overrides must be a mapping object')
  if (rawOverrides.target !== undefined) {
    assert.ok(rawOverrides.target && typeof rawOverrides.target === 'object' && !Array.isArray(rawOverrides.target), 'Target overrides must be a mapping object')
    if (rawOverrides.target.boss_preset !== undefined) {
      assert.ok(isBossPresetId(rawOverrides.target.boss_preset), `Planning target boss_preset must be one of ${bossPresetIds.join(', ')}`)
    }
  }
}
const cliTargetChaosResRaw = values['target-chaos-res']
let cliTargetChaosRes
if (cliTargetChaosResRaw !== undefined) {
  assert.ok(cliTargetChaosResRaw.trim() !== '', 'Target Chaos resistance must be a finite number from -100 to 100')
  cliTargetChaosRes = Number(cliTargetChaosResRaw)
  assert.ok(Number.isFinite(cliTargetChaosRes) && cliTargetChaosRes >= -100 && cliTargetChaosRes <= 100, 'Target Chaos resistance must be a finite number from -100 to 100')
  assert.ok(rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides), 'Planning overrides must be a mapping object')
  if (rawOverrides.target !== undefined) {
    assert.ok(rawOverrides.target && typeof rawOverrides.target === 'object' && !Array.isArray(rawOverrides.target), 'Target overrides must be a mapping object')
    if (rawOverrides.target.chaos_resistance !== undefined) {
      const rawChaos = rawOverrides.target.chaos_resistance
      assert.ok(typeof rawChaos === 'number' && Number.isFinite(rawChaos) && rawChaos >= -100 && rawChaos <= 100, 'Planning target chaos_resistance must be a finite number from -100 to 100')
    }
  }
}
const cliRageMode = values['rage-mode']
if (cliRageMode !== undefined) {
  assert.ok(isRageMode(cliRageMode), `Rage mode must be one of ${rageModes.join(', ')}`)
  assert.ok(rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides), 'Planning overrides must be a mapping object')
  if (rawOverrides.combat !== undefined) {
    assert.ok(rawOverrides.combat && typeof rawOverrides.combat === 'object' && !Array.isArray(rawOverrides.combat), 'Combat overrides must be a mapping object')
    if (rawOverrides.combat.rage_mode !== undefined) {
      assert.ok(isRageMode(rawOverrides.combat.rage_mode), `Planning combat rage_mode must be one of ${rageModes.join(', ')}`)
    }
  }
}
const cliStage = values.stage
if (cliStage !== undefined) {
  assert.ok(isProgressionStage(cliStage), `Progression stage must be one of ${progressionStageIds.join(', ')}`)
  assert.ok(rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides), 'Planning overrides must be a mapping object')
}
const hasCliTarget = cliBossPreset !== undefined || cliTargetChaosRes !== undefined
const stagedOverrides = cliStage !== undefined ? applyProgressionStageOverrides(rawOverrides, cliStage) : rawOverrides
const overrides = hasCliMapMods || hasCliTarget || cliRageMode !== undefined
  ? {
      ...stagedOverrides,
      ...(hasCliMapMods ? { map_mods: { ...(stagedOverrides.map_mods ?? {}), ...cliMapMods } } : {}),
      ...(hasCliTarget ? {
        target: {
          ...(stagedOverrides.target ?? {}),
          ...(cliBossPreset !== undefined ? { boss_preset: cliBossPreset } : {}),
          ...(cliTargetChaosRes !== undefined ? { chaos_resistance: cliTargetChaosRes } : {}),
        },
      } : {}),
      ...(cliRageMode !== undefined ? { combat: { ...(stagedOverrides.combat ?? {}), rage_mode: cliRageMode } } : {}),
    }
  : stagedOverrides
const metric = positionals[2] ?? 'averageDps'
const selectedCase = positionals[3] ?? 'default'
assert.ok(Object.hasOwn(comparisonCaseLabels, selectedCase), `Case must be ${Object.keys(comparisonCaseLabels).join(', ')}`)
assert.ok(isRankingObjective(values.objective), `Objective must be ${Object.keys(rankingObjectives).join(', ')}`)
const generated = compareMinionOptions(build, research, { metric, objective: values.objective, case: selectedCase, includeSupportVariants: values['support-variants'], overrides, damageOverrides: {
  ...(positionals[0] === undefined ? {} : { spectre_effective_level: Number(positionals[0]) }),
  ...(positionals[1] === undefined ? {} : { shock_uptime: Number(positionals[1]) }),
} })

const sockets = supportSocketSummary(generated.snapshot)
for (const skill of research.planning_catalog.skills) if (skill.disabled_reason) console.log(`${skill.disabled_reason}.`)
const socketSummary = sockets.mixed ? `${sockets.min}–${sockets.max} support sockets per active group (per-skill overrides)` : `${sockets.max} support sockets per active group`
console.log(`Generated top ten for ${metric}, ${generated.case}; ${socketSummary}:`)
console.log(`Priority: ${rankingObjectiveLabel(generated.objective)}. Score weights are user ranking preferences, not measured survival probabilities.`)
console.log(`Common engraving level before bonuses: ${generated.commonGemLevel}. Shared gem level bonus: +${generated.gemLevelBonus}. Effective-level overrides do not unlock skills.`)
const skillBudget = skillGemBudgetSummary(generated.snapshot)
if (skillBudget) console.log(skillBudget)
console.log(supportGemBudgetSummary(generated.snapshot))
const constraints = searchConstraintSummary(generated.snapshot)
if (constraints) console.log(`Search constraints: ${constraints}.`)
if (generated.snapshot.resources.stage !== null) {
  const activeStage = generated.snapshot.resources.stage
  const customized = !matchesProgressionStagePreset(activeStage, {
    effective_level: generated.commonGemLevel,
    gem_level_bonus: generated.gemLevelBonus,
    spirit: generated.snapshot.resources.spirit.value ?? undefined,
    free_warriors_from_sceptre: generated.snapshot.resources.freeWarriorsFromSceptre.value ?? undefined,
    discipline_level: generated.snapshot.resources.disciplineLevel ?? undefined,
    uniques: generated.snapshot.resources.uniques,
  })
  console.log(`Starting stage assumption: ${formatProgressionStageSummary(activeStage, customized)}. Editable starting values only, never applied as a hidden modifier.`)
}
if (generated.snapshot.resources.disciplineLevel !== null) console.log(`Stoic Sceptre aura: Discipline Lv ${generated.snapshot.resources.disciplineLevel} (+${generated.snapshot.resources.extraShield} ES, 0 Spirit). Applies to minions assumed in your Presence, not raised by + Minion skill levels, persistent supports unmodeled.`)
if (generated.snapshot.resources.sceptreMods) console.log(`Sceptre ally mods: ${formatSceptreMods(generated.snapshot.resources.sceptreMods)}. Presence mods assume minions stay in your Presence. Minions increased max Life applies unconditionally to targetable minion Life only. Ally Elemental Resistances remain unscored.`)
if (generated.snapshot.resources.uniques.length) console.log(`Unique items (preset provenance): ${formatUniqueItemsSummary(generated.snapshot.resources.uniques)}. Conservative rolled-range midpoints applied to editable inputs above, never double-counted.`)
if (generated.snapshot.resources.ascendancy) {
  const asc = generated.snapshot.resources.ascendancy
  const meta = getAscendancyMeta(asc.class)
  const scoredLine = formatAscendancyScoredSummary(asc.config)
  if (scoredLine) {
    const provenanceSuffix = asc.class === 'lich'
      ? 'Additive with Gain as Extra supports (1.0.0 preview 73854d1d34 + PoB2 dcfa74d1).'
      : 'Stacks additively with sceptre mods (1.0.0 preview 73854d1d34).'
    console.log(`Ascendancy: ${scoredLine}. ${provenanceSuffix}`)
  } else if (meta.modelingStatus === 'modeled') {
    console.log(`Ascendancy: ${ascendancyClassLabels[asc.class]} (no scored minion nodes selected).`)
  } else {
    console.log(`Ascendancy: ${meta.label} (${meta.baseClassLabel}) — ${meta.notice}`)
  }
  const unscoredNotes = unscoredAscendancyNotes(asc.config)
  if (unscoredNotes.length) console.log(`Unscored ${ascendancyClassLabels[asc.class]} nodes: ${unscoredNotes.join(' · ')}.`)
}
const activeMapMods = normalizeMapModifiers(generated.assumptions.map_mods ?? generated.snapshot.resources.mapMods ?? undefined)
const activeMapSummary = formatMapModifiersSummary(activeMapMods)
const activeMapLifeMult = mapLifeMultiplier(activeMapMods)
const activeMapIncomingMult = mapIncomingDpsMultiplier(activeMapMods)
if (activeMapSummary) {
  const multParts = [
    ...(activeMapLifeMult > 1 ? [`Life ×${Math.round(activeMapLifeMult * 100) / 100}`] : []),
    ...(activeMapIncomingMult > 1 ? [`Incoming monster DPS ×${Math.round(activeMapIncomingMult * 100) / 100}`] : []),
  ]
  console.log(`Map modifiers (1.0.0.1 Waystone): ${activeMapSummary}${multParts.length ? ` (${multParts.join(' · ')})` : ''}.`)
}
if (generated.snapshot.resources.loyalPack && generated.snapshot.eligibleGroups.some(g => g.id === 'hound' && g.inputs.summoned.value === true)) console.log('Loyal Pack: allocated (3 Infernal Hounds total sharing one skill setup at 0 Spirit).')
for (const summary of reservationSummary(generated.snapshot)) console.log(summary)
for (const g of generated.snapshot.groups) console.log(reservationGroupSummary(generated.snapshot, g))
console.log(`Modeled support pool (${generated.snapshot.catalog.supports.length}): ${generated.snapshot.catalog.supports.map(s => s.name).join(', ')}. Ordinary automatic hits only; commands, Reaver intrinsic Rage speed and burning/ignite remain unscored.`)
if (generated.snapshot.eligibleGroups.some(g => g.id === 'brute' && g.inputs.summoned.value !== false)) console.log(bruteCoverageWarning)
if (generated.snapshot.eligibleGroups.some(g => g.id === 'wolf-pack' && g.inputs.summoned.value === true)) console.log(wolfCoverageWarning)
if (generated.snapshot.eligibleGroups.some(g => g.id === 'rhoa-companion' && g.inputs.summoned.value === true)) console.log(rhoaCoverageWarning)
if (generated.snapshot.eligibleGroups.some(g => g.id === 'ravenous-swarm' && g.inputs.summoned.value === true)) console.log(ravenousSwarmCoverageWarning)
for (const [id, warning] of Object.entries(spectreCoverageWarnings)) if (generated.snapshot.eligibleGroups.some(g => g.id === id && g.inputs.summoned.value === true)) console.log(warning)
if (generated.snapshot.eligibleGroups.some(g => g.id === 'storm-mage' && g.inputs.summoned.value !== false)) console.log(stormCoverageWarning)
if (generated.snapshot.eligibleGroups.some(g => g.id === 'cleric' && g.inputs.summoned.value !== false)) console.log(clericCoverageWarning)
console.log(generated.includeSupportVariants ? 'Support variants included.' : 'Best support configuration per minion composition (types and counts).')
console.log(`Search ${generated.completion} within the support domain: ${generated.statistics.countVectors} count vectors checked in the ranking pass, ${generated.statistics.feasibleScenarios}/${generated.statistics.scenarios} feasible scenarios, ${generated.statistics.evaluatedCandidates} contenders over ${generated.statistics.passes} passes, ${generated.statistics.prunedBranches} branches safely pruned, ${Math.round(generated.statistics.elapsedMs)} ms.`)
console.log(generated.snapshot.resources.requireFullSupports ? `Every selected skill has ${sockets.mixed ? 'its configured' : sockets.max} supports. Utility effects remain unscored.` : 'Numeric supports determine ranking. Utility fills spare slots within the remaining support budget; its benefits are unscored.')
console.log(`Shared feasible-candidate maxima: DPS ${generated.reference.damage}, durability ${generated.reference.durability}, Freeze ${generated.reference.freezePressure}.`)
const iceArmourUptime = generated.assumptions.ice_armour_uptime ?? 0
const armourBreakUptime = generated.assumptions.armour_break_uptime
const armourBreakHorizon = generated.assumptions.armour_break_horizon_seconds ?? defaultArmourBreakHorizonSeconds
const rageMode = generated.assumptions.rage_mode ?? defaultRageMode
const armourBreakCombatPart = armourBreakUptime !== undefined
  ? `, manual ${Number((armourBreakUptime * 100).toPrecision(15))}% Armour Break uptime`
  : armourBreakHorizon !== defaultArmourBreakHorizonSeconds
    ? `, Armour Break ${armourBreakHorizon} s horizon (derived)`
    : ''
const rageModeCombatPart = rageMode === 'steady'
  ? ', Rage mode: steady-state 30 Rage'
  : `, Rage mode: ramped over ${armourBreakHorizon} s fight horizon`
console.log(`Generated combat inputs: ${generated.assumptions.warrior_attack_uptime * 100}% melee, ${(generated.assumptions.ranged_firing_uptime ?? 1) * 100}% ranged, ${(generated.assumptions.lightning_firing_uptime ?? 1) * 100}% Lightning Wraith firing, ${generated.assumptions.shock_uptime * 100}% assumed Shock${iceArmourUptime > 0 ? `, ${Number((iceArmourUptime * 100).toPrecision(15))}% opt-in Ice Armour (Durability only, active Frost Mage required, 4 m area assumed, retaliation and cast time unscored)` : ''}${armourBreakCombatPart}${rageModeCombatPart}; ${generated.assumptions.pack_targets} pack targets. Firing basis: ${generated.assumptions.uptime_basis}. Levels/quality come from the normalized per-group inputs.`)
console.log(`Pack coverage: ${packCoverageSummary(generated.assumptions)}. Boss/pack average mixes one-target DPS and combined pack DPS equally.`)
const effColdRes = effectiveMapElementalResistance(generated.assumptions.enemy_cold_resistance ?? 0, activeMapMods)
const effFireRes = effectiveMapElementalResistance(generated.assumptions.enemy_fire_resistance ?? 0, activeMapMods)
const effLightningRes = effectiveMapElementalResistance(generated.assumptions.enemy_lightning_resistance ?? 0, activeMapMods)
const effChaosRes = generated.assumptions.enemy_chaos_resistance ?? 0
const targetLifeText = generated.assumptions.enemy_life === undefined
  ? 'unknown (kill-before-Freeze unmodeled)'
  : activeMapLifeMult > 1
    ? `${generated.assumptions.enemy_life} (effective ${Math.round(generated.assumptions.enemy_life * activeMapLifeMult * 100) / 100} with +${activeMapMods.monster_more_life_pct}% map Life)`
    : String(generated.assumptions.enemy_life)
const targetLifeLabel = generated.target.bossPreset ? 'Freeze-cap Target Life' : 'Life'
console.log(`Target: ${generated.target.name}; enemy level ${generated.target.level ?? 'unknown'} (${generated.target.levelSource}); armour ${generated.assumptions.enemy_armour}; Cold / Fire / Lightning ${effColdRes}% / ${effFireRes}% / ${effLightningRes}%, Chaos ${effChaosRes}%; ${targetLifeLabel} ${targetLifeText}. Pack targets share these assumed defenses. DPS includes resistance, hit-size armour and assumed Shock.`)
if (generated.target.bossPreset) {
  const bp = generated.target.bossPreset
  console.log(`Endgame boss preset (1.0.0.1): ${formatBossPresetSummary(bp)}. ${bp.sourceNote} ${bp.unmodeledNote}`)
}
console.log(`Freeze calibration: ${freezeThresholdSummary(generated.assumptions)}, ${effColdRes}% Cold resistance; ${generated.assumptions.freeze_window ?? defaultFreezeWindow}s declared window. Full control credit in the first half, linearly fading to zero at the end; known Life shortens the window to per-target kill time. Pack uses combined DPS/buildup divided by targets; Average mixes boss/pack control equally. Constant average buildup, first Freeze only; excludes hit timing, decay, immunity and repeat-Freeze resistance. Raw Freeze maximum is diagnostic, not a control denominator. Case scores are not directly comparable.`)
for (const diagnostic of generated.diagnostics) console.log(`${diagnostic.scope}: ${diagnostic.message}`)
console.log(`Reach and action timing metadata: patch ${generated.snapshot.catalog.source.game_patch}, source ${generated.snapshot.catalog.source.commit}. Actor range, firing distance, AI acquisition and impact radius are separate. Known impact radii affect pack coverage. Firing distance and travel remain unscored. Unknown reach uses the declared sensitivity bound. Action rates are per minion while acting, before uptime. First-hit windup and travel remain unknown.`)
for (const { skill } of generated.snapshot.groups) {
  console.log(`${skill.name}: ${skill.delivery.skill}. ${skill.delivery.components.join(' + ')}. One action per cycle.`)
  for (const entry of minionDeliveryDetails(generated.snapshot.catalog, skill)) console.log(`  ${entry.label}: ${entry.text} (${entry.kind}, ${entry.confidence} confidence). ${entry.note} Source: ${entry.source}`)
}
if (!generated.rows.length) {
  const reason = generated.diagnostics.find(d => ['full-supports-limit', 'full-supports-pool', 'no-enabled-minions', 'insufficient-spirit', 'insufficient-skill-gems'].includes(d.code) || d.scope === 'pins')
  console.log(reason ? `No feasible lineups: ${reason.message}` : 'No feasible generated proposals; supply the missing inputs/resources shown above.')
} else {
  const objectiveWeights = rankingObjectives[generated.objective]
  console.table(generated.rows.map(({ candidate, fitScore, dpsScore, durabilityScore, controlScore, firstFreeze, freezeControl, rawDamage, capacity }, index) => ({
    Rank: index + 1, Army: candidate.units.map(u => `${u.count} ${u.name}${u.actors_per_count ? ` (${minionActorCount(u)} ${u.damage_profile === 'wolf_pack' ? 'wolves' : u.damage_profile === 'hound' ? 'hounds' : u.damage_profile === 'ravenous_swarm' ? 'swarms' : 'minions'})` : ''}`).join(' + ') || 'No minions',
    Spirit: candidate.resources.spirit.max, Spare: candidate.resources.spirit.remaining,
    'Before defenses / Shock': Math.round(rawDamage.singleTarget),
    'Boss DPS': Math.round(candidate.metrics.damage.singleTarget), 'Pack DPS': Math.round(candidate.metrics.damage.multipleMobs),
    'Average DPS': Math.round(candidate.metrics.damage.averageDps), Freeze: Math.round(candidate.metrics.freezePressure[metric]),
    'Raw capacity': Math.round(capacity.raw), 'Available capacity': Math.round(capacity.available),
    Score: Math.round(fitScore * 10) / 10,
    'DPS /100': Math.round(dpsScore * 10) / 10,
    ...(objectiveWeights.durability > 0 ? { 'Durability /100': Math.round(durabilityScore * 10) / 10 } : {}),
    ...(objectiveWeights.timelyControl > 0 ? { 'Control /100': Math.round(controlScore * 10) / 10 } : {}),
    'First Freeze (s)': firstFreeze?.seconds == null ? 'No estimate' : Math.round(firstFreeze.seconds * 100) / 100,
    'Pack Freeze (s/target)': freezeControl.multipleMobs.firstFreeze?.seconds == null ? 'No estimate' : Math.round(freezeControl.multipleMobs.firstFreeze.seconds * 100) / 100,
  })))
}
for (const [index, row] of generated.rows.entries()) {
  const { candidate } = row
  for (const hit of row.hitComponents) console.log(`${hit.unit} ${hit.component}: ${hit.packTargets} expected pack targets${hit.impactRadiusMetres === undefined ? '' : `, ${hit.impactRadiusMetres} m impact radius`}${hit.packOnly ? ', pack only, 20% less damage' : ''}${hit.poison ? `, ${Math.round(hit.poison.chance * 100)}% Poison chance, ${hit.poison.duration} s Poison` : ''}.`)
  console.log(`#${index + 1} supports: ${candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`)
  const masteryLines = candidate.allocations.flatMap((a, i) => {
    const u = candidate.units[i]
    if (!hasMinionMastery(a.supports) || u.effective_level === undefined) return []
    const eff = effectiveGemLevelWithSupports(u.effective_level, a.supports)
    return [eff > u.effective_level ? `${a.group} Lv ${eff} (base ${u.effective_level} + 1)` : `${a.group} Lv ${eff} (capped at Lv ${maxEffectiveGemLevel})`]
  })
  if (masteryLines.length) console.log(`#${index + 1} Minion Mastery effective levels: ${masteryLines.join(' · ')}`)
  const skillUsage = candidateSkillInventoryUsage(generated.snapshot, candidate.allocations)
  if (skillUsage) console.log(`#${index + 1} skill gems used: ${formatSkillInventoryUsage(skillUsage)} (${Number.isFinite(skillUsage.totalOwned) ? `${skillUsage.totalUsed}/${skillUsage.totalOwned}` : `${skillUsage.totalUsed} total`})${skillUsage.assignments.length ? ` · ${formatSkillGemAssignments(skillUsage)}` : ''}`)
  const inventoryUsage = candidateSupportInventoryUsage(generated.snapshot, candidate.allocations)
  if (inventoryUsage) console.log(`#${index + 1} support gems used: ${formatSupportInventoryUsage(inventoryUsage)} (${Number.isFinite(inventoryUsage.totalOwned) ? `${inventoryUsage.totalUsed}/${inventoryUsage.totalOwned}` : `${inventoryUsage.totalUsed} total`})`)
  const attributeUsage = candidateAttributeUsage(generated.snapshot, candidate.allocations)
  if (attributeUsage) console.log(`#${index + 1} support attributes used: ${formatAttributeUsage(attributeUsage)}`)
  console.log(`#${index + 1} ${fitBreakdownLine(row, generated.objective)}`)
  for (const [i, a] of candidate.allocations.entries()) console.log(`#${index + 1} ${a.group} share: ${attributionLine(row, i, generated.metric)}`)
  for (const a of candidate.allocations) console.log(`${a.group} action timing: ${minionActionSummary(generated.snapshot.groups.find(g => g.id === a.group).skill, a.supports, generated.assumptions.sceptre_mods)}`)
  console.log(`Presence / able to act (whole-encounter fractions): ${candidate.allocations.map((a, i) => `${a.group} ${candidate.units[i].presence.present} / ${candidate.units[i].presence.acting}`).join('; ') || 'none'}. Counts reserve full Spirit. Capacity is not current HP or death probability.`)
  if (row.utilitySupports.length) console.log(`Utility suggestions (unscored): ${row.utilitySupports.map(s => `${s.group}: ${s.name} (${s.effects.join(', ')})`).join('; ')}.`)
  const iceArmour = armyIceArmourMultiplier(candidate.units, generated.assumptions)
  if (iceArmour > 1) console.log(`#${index + 1} Ice Armour (opt-in command): ×${Math.round(iceArmour * 10000) / 10000} Durability (${Number((iceArmourUptime * 100).toPrecision(15))}% uptime, 40% less Hit damage taken, 4 m area assumed, DPS/Freeze/retaliation/DoT unscored).`)
  const armourBreak = calculateArmyArmourBreak(candidate.units, 1, generated.assumptions, {})
  if (armourBreak.armourBreakPerSecond > 0) {
    const rate = Math.round(armourBreak.armourBreakPerSecond * 100) / 100
    const timeText = armourBreak.timeToFullBreakSeconds === null
      ? 'target Armour is 0'
      : `breaks ${Math.round(armourBreak.enemyArmour)} Armour in ${Math.round(armourBreak.timeToFullBreakSeconds * 100) / 100} s`
    const uptimePct = Math.round(armourBreak.uptime * 1000) / 10
    const modeText = armourBreak.source === 'derived'
      ? `derived: ${uptimePct}% over ${armourBreak.horizonSeconds} s horizon`
      : `manual: ${uptimePct}% uptime`
    const effectText = armourBreak.active
      ? `0 Armour + 25% Physical hit damage taken (${modeText})`
      : `inactive (${armourBreak.enemyArmour <= 0 ? 'target Armour is 0' : modeText})`
    console.log(`#${index + 1} Armour Break: ${rate}/s (${timeText}, Rare/Unique 1x rate, ${effectText}).`)
  }
  const rageHits = row.hitComponents.filter(h => h.rageRamp)
  if (rageHits.length) {
    const rageSummary = rageHits.map(h => {
      const r = h.rageRamp
      const cap = r.timeToMaxSeconds === null ? 'never caps (decay)' : `caps at ${Math.round(r.timeToMaxSeconds * 100) / 100}s`
      return `${h.unit}: ×${Math.round(r.damageMultiplier * 10000) / 10000} (avg ${Math.round(r.averageRage * 100) / 100}/${r.maxRage} Rage over ${r.horizonSeconds}s, ${Math.round(r.expectedHits * 100) / 100} hits/actor, ${cap})`
    })
    console.log(`#${index + 1} Rage (ramped): ${rageSummary.join(' · ')}.`)
  }
  if (candidate.scenario.supportedGroups.length) console.log(`Muster: ${candidate.scenario.revivingTypes.join(', ')}; ×${candidate.scenario.multiplier} on ${candidate.scenario.supportedGroups.join(', ')}.`)
  if (generated.target.bossPreset) {
    const bossEst = estimateBossEncounter({
      bossPreset: generated.target.bossPreset,
      units: candidate.units,
      assumptions: generated.assumptions,
      extraShield: generated.snapshot.resources.extraShield,
      armourSource: generated.target.armourSource === 'supplied' ? 'supplied' : 'boss preset',
      precomputedHits: row.hitComponents,
      precomputedAvailableCapacity: row.capacity.available,
      precomputedArmourBreak: armourBreak,
    })
    const breakPart = bossEst.armourBreak.armourBreakPerSecond > 0 && bossEst.armourBreak.timeToFullBreakSeconds !== null
      ? ` | Armour Break ${Math.round(bossEst.armourBreak.timeToFullBreakSeconds * 100) / 100}s vs ${Math.round(bossEst.effectiveArmour)} Armour`
      : ''
    console.log(`#${index + 1} Boss encounter (${bossEst.bossPreset.name}, L${bossEst.bossPreset.level}, Life ${Math.round(bossEst.effectiveLife)}): kill ${formatAreaSeconds(bossEst.continuousKillSeconds)} continuous / ${formatAreaSeconds(bossEst.cadence.discreteSeconds)} discrete (${formatExpectedHits(bossEst.cadence.expectedHits)}, ${formatOverkillPercent(bossEst.cadence.overkillWastePercent)} overkill)${breakPart} | low-confidence boss hold ${bossEst.availableCapacity > 0 ? formatAreaSeconds(bossEst.bossHoldSeconds) : '0s'} (vs ${Math.round(bossEst.baselineBossDps * 100) / 100} baseline boss DPS, excludes boss skills and phases).`)
  }
  if (values['area-levels']) {
    const customTargetArmour = generated.target.armourSource === 'supplied' ? generated.assumptions.enemy_armour : undefined
    const areaPower = estimateAreaPower({
      units: candidate.units,
      assumptions: generated.assumptions,
      extraShield: generated.snapshot.resources.extraShield,
      baseLevel: generated.target.level ?? undefined,
      rareKillThresholdSeconds: rareKillThreshold,
      holdThresholdSeconds: holdThreshold,
      overrideArmour: customTargetArmour,
    })
    console.log(`#${index + 1} ${formatPowerHeadline(areaPower.powerLevel)} (${formatPowerLimiter(areaPower.powerLevel)}): ${formatPowerDetail(areaPower.powerLevel)}`)
    const areaMapPart = activeMapSummary
      ? `, map mods: ${activeMapSummary} (Life ×${Math.round(areaPower.mapLifeMultiplier * 100) / 100}, incoming DPS ×${Math.round(areaPower.mapIncomingDpsMultiplier * 100) / 100})`
      : ''
    console.log(`#${index + 1} Area-level kill and hold estimate (offence and minion pool only, active resistances Cold ${areaPower.resistances.cold}% / Fire ${areaPower.resistances.fire}% / Lightning ${areaPower.resistances.lightning}% / Chaos ${areaPower.resistances.chaos}%${areaMapPart}): ${formatRareKillSummaryLine(areaPower.rareKillSummary)}. ${formatHoldingSummaryLine(areaPower.holdingSummary)}.`)
    if (customTargetArmour !== undefined) {
      console.log(`#${index + 1} Active area level L${areaPower.baseLevel} uses custom Target armour ${customTargetArmour} to match Boss DPS. Other area levels and the L1-85 Rare summary use table Armour.`)
    }
    const baseCadence = estimateAreaCadence({
      units: candidate.units,
      assumptions: generated.assumptions,
      extraShield: generated.snapshot.resources.extraShield,
      overrideArmour: customTargetArmour,
    }, areaPower.baseLevel)
    const normalCad = baseCadence.byRarity.normal
    const rareCad = baseCadence.byRarity.rare
    console.log(`#${index + 1} Discrete-hit cadence at L${baseCadence.level}${baseCadence.armourSource === 'override' ? ` (custom Target armour ${baseCadence.enemyArmour})` : ''} (steady-state staggered arrival, uniform hit rolls, continuous Poison DoT): Normal ${formatAreaSeconds(normalCad.discreteSeconds)} (${Math.round(normalCad.effectiveDpsAfterOverkill)} eff DPS, ${formatOverkillPercent(normalCad.overkillWastePercent)} overkill) | Rare ${formatAreaSeconds(rareCad.discreteSeconds)} (${Math.round(rareCad.effectiveDpsAfterOverkill)} eff DPS, ${formatOverkillPercent(rareCad.overkillWastePercent)} overkill).`)
    const compactLevels = selectCompactAreaLevels(areaPower.minLevel, areaPower.maxLevel, [areaPower.baseLevel, areaPower.rareKillSummary.maxAreaLevel, areaPower.holdingSummary.maxAreaLevel])
    const byLevel = new Map(areaPower.rows.map(r => [r.level, r]))
    console.table(compactLevels.map(level => {
      const r = byLevel.get(level)
      const cad = estimateAreaCadence({
        units: candidate.units,
        assumptions: generated.assumptions,
        extraShield: generated.snapshot.resources.extraShield,
        overrideArmour: level === areaPower.baseLevel ? customTargetArmour : undefined,
      }, level)
      return {
        Level: `L${r.level}`,
        Armour: r.armourSource === 'override' ? `${r.enemyArmour} (custom)` : r.enemyArmour,
        'Boss DPS': Math.round(r.singleTargetDps),
        'Normal (1x)': formatAreaSeconds(r.killSeconds.normal),
        'Normal discrete': formatAreaSeconds(cad.byRarity.normal.discreteSeconds),
        'Normal eff DPS': Math.round(cad.byRarity.normal.effectiveDpsAfterOverkill),
        'Magic (2.48x)': formatAreaSeconds(r.killSeconds.magic),
        'Rare (8x)': formatAreaSeconds(r.killSeconds.rare),
        'Rare discrete': formatAreaSeconds(cad.byRarity.rare.discreteSeconds),
        'Rare eff DPS': Math.round(cad.byRarity.rare.effectiveDpsAfterOverkill),
        'Generic Unique (29x)': formatAreaSeconds(r.killSeconds.unique),
        'Baseline hold (1x attacker)': r.availableCapacity > 0 ? formatAreaSeconds(r.baselineHoldSeconds) : '0s',
      }
    }))
  }
  console.log(`Assumptions: ${candidate.assumptions.map(a => `${a.scope}=${JSON.stringify(a.value)} (${a.source}; patch ${a.patch}; ${a.confidence} confidence; ${a.note})`).join('; ') || 'none'}`)
}
