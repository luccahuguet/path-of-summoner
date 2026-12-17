import { bossPresetProvenanceNote, resolveBossPreset, type ResolvedBossPreset } from './boss-presets.ts'
import { ascendancyProvenanceNoteFor, ascendancyTreePatch, ascendancyTreeSourceUrl, calculateArmy, calculateArmyArmourBreak, calculateArmyCapacity, defaultRankingObjective, mapModifiersProvenanceNote, rankingObjectiveWeights, resolveEffectiveMapModifiers, calculateArmyCapacityByUnit, calculateArmyHits, calculateArmyMetrics, calculateFreezeControl, campaignTarget, minionFiringUptime, resolveAscendancy, sceptreModsProvenanceNote, sceptreModSourceUrl, scoreArmyMetrics, summarizeArmyHits, summarizeHitsByUnit, unitEnablesIceArmour, unitEnablesShock, validateAscendancy, validateFreezeCalibration, validateSceptreMods } from './minion-budget.ts'
import type { ArmyArmourBreak, ArmyMetricBound, ArmyScenario, ArmyScoreReference, DamageAssumptions, DamageMetric, FreezeCalibration, HitComponent, RankingObjective } from './minion-budget.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, musterDamageMultiplier } from './minion-muster.ts'
import type { MusterCandidate } from './minion-muster.ts'
import { attributeCostsForSupports, attributeIndex, attributeLimitExcess, baseSpiritForSkillGem, defaultGemLevel, defaultGemQuality, formatAttributeLimits, formatSkillInventory, formatSupportInventory, fullSupportsLimitIssue, isUndeadMinion, nextSpiritBreakpoints, normalizeMinionPlanning, reservationEfficiency } from './minion-planning.ts'
import { minimumPinnedSkillSpirit, minimumSpiritSkillAssignment, unitFor } from './minion-search.ts'
import type { MinionAllocation } from './minion-search.ts'
import type { PlanningJournal, PlanningOverrides, PlanningResearch, PlanningSnapshot } from './minion-planning.ts'
import { compareCodeUnits, totalSupportGems } from './minion-search.ts'

export const comparisonCaseLabels = { default: 'Default / custom inputs', conservative: 'Level 7 Spectres · no Shock', reducedUptime: 'Lightning Wraith uptime 75%', rangedDowntime: 'All ranged uptime 75%', equalUptime: 'Melee and ranged uptime 75%' }
export type MinionComparisonCase = keyof typeof comparisonCaseLabels
export interface MinionComparisonResearch extends PlanningResearch {
  conservative_scenario: ArmyScenario
  reduced_uptime_scenario: ArmyScenario
  ranged_downtime_scenario: ArmyScenario
  equal_uptime_scenario: ArmyScenario
}
export interface MinionComparisonOptions {
  metric?: DamageMetric
  objective?: RankingObjective
  case?: MinionComparisonCase
  includeSupportVariants?: boolean
  overrides?: PlanningOverrides
  damageOverrides?: Partial<DamageAssumptions>
}
export interface ComparisonProgress {
  stage: 'preparing' | 'searching' | 'ranking' | 'complete'
  fraction: number
  completedCandidates: number
  totalCandidates: number | null
  elapsedMs: number
  estimatedTotalMs: number | null
}
type RankedCandidate = { candidate: MusterCandidate } & ReturnType<typeof scoreArmyMetrics>
// Ranked rows retained per comparison. Support-variant search relies on this limit.
export const rankedRowLimit = 10
const compare = (a: RankedCandidate, b: RankedCandidate) =>
  b.fitScore - a.fitScore
  || b.protectionScore - a.protectionScore
  || totalSupportGems(a.candidate) - totalSupportGems(b.candidate)
  || compareCodeUnits(a.candidate.id, b.candidate.id)

const isEmptyArmy = (candidate: Pick<MusterCandidate, 'allocations'>) =>
  Array.isArray(candidate.allocations) && !candidate.allocations.some(a => a.count > 0)

// The optional bound rejects only branches that cannot change this pass's answer.
// Producers ignoring it still replay the full exhaustive domain.
export function rankMinionCandidates(visit: (consume: (candidate: MusterCandidate) => void, canImprove: (upper: ArmyMetricBound) => boolean, reference?: ArmyScoreReference) => void, metric: DamageMetric = 'averageDps', includeSupportVariants = false, calibration: FreezeCalibration = {}, objective: RankingObjective = defaultRankingObjective) {
  if (typeof visit !== 'function') throw new Error('Candidate producer must be a function')
  rankingObjectiveWeights(objective)
  if (!['averageDps', 'singleTarget', 'multipleMobs'].includes(metric)) throw new Error('Ranking metric must be averageDps, singleTarget, or multipleMobs')
  if (typeof includeSupportVariants !== 'boolean') throw new Error('Include support variants must be a boolean')
  validateFreezeCalibration(calibration)
  // Pass 1 keeps every raw maximum for every objective, so protection and Safety scores
  // and custom armies share one reference. Zero-weight parts still break exact Fit ties.
  // Maximum DPS can shorten lifetime and reduce control. Ignore Life in bounds;
  // maximum Cold then bounds timeliness independently without pruning slower winners.
  const optimisticCalibration = { ...calibration, enemy_life: undefined }
  const compositionKey = (allocations: { group: string; count: number }[]) => JSON.stringify(allocations.map(a => [a.group, a.count]).sort())
  const key = (candidate: MusterCandidate) => includeSupportVariants ? candidate.id : compositionKey(candidate.allocations)
  const reference: ArmyScoreReference = { damage: 0, durability: 0, freezePressure: 0 }
  let evaluatedCandidates = 0, passes = 1
  visit(candidate => {
    if (isEmptyArmy(candidate)) return
    evaluatedCandidates++
    reference.damage = Math.max(reference.damage, candidate.metrics.damage[metric])
    reference.durability = Math.max(reference.durability, candidate.metrics.durability)
    reference.freezePressure = Math.max(reference.freezePressure, candidate.metrics.freezePressure[metric])
  }, upper => evaluatedCandidates === 0 || upper.damage[metric] > reference.damage || upper.durability > reference.durability || upper.freezePressure[metric] > reference.freezePressure)
  const referenceCandidates = evaluatedCandidates
  const rows: RankedCandidate[] = []
  const retained = new Map<string, RankedCandidate>()
  if (evaluatedCandidates) {
    passes++
    visit(candidate => {
      if (isEmptyArmy(candidate)) return
      evaluatedCandidates++
      const row = { candidate, ...scoreArmyMetrics(candidate.metrics, reference, metric, calibration, objective) }
      const identity = key(candidate)
      const duplicate = retained.get(identity)
      if (duplicate && compare(row, duplicate) >= 0) {
        if (candidate.id === duplicate.candidate.id && compareCodeUnits(candidate.scenario.id, duplicate.candidate.scenario.id) < 0) duplicate.candidate = candidate
        return
      }
      if (duplicate) rows.splice(rows.indexOf(duplicate), 1)
      if (rows.length === rankedRowLimit && compare(row, rows[rankedRowLimit - 1]) >= 0) return
      rows.push(row)
      retained.set(identity, row)
      rows.sort(compare)
      if (rows.length > rankedRowLimit) retained.delete(key(rows.pop()!.candidate))
    }, upper => {
      // At most ten retained compositions: compare count vectors without a key allocation.
      // A differently ordered producer gets the weaker global cutoff; actual candidates
      // still use canonical keys, so arbitrary allocation order cannot change the answer.
      const duplicate = !includeSupportVariants && upper.composition ? rows.find(({ candidate }) => candidate.allocations.length === upper.composition!.length && candidate.allocations.every((a, i) => a.group === upper.composition![i].group && a.count === upper.composition![i].count)) : undefined
      if (!duplicate && rows.length < rankedRowLimit) return true
      const cutoff = duplicate ?? rows[rankedRowLimit - 1]
      if (upper.fitScoreUpper !== undefined && upper.fitScoreUpper < cutoff.fitScore) return false
      const score = scoreArmyMetrics(upper, reference, metric, optimisticCalibration, objective)
      // Equal-score branches may contain fewer support gems, an earlier ID, or a canonical duplicate origin.
      return score.fitScore > cutoff.fitScore || score.fitScore === cutoff.fitScore && score.protectionScore >= cutoff.protectionScore
    }, reference)
  }
  return { rows, reference, statistics: { passes, evaluatedCandidates, referenceCandidates, rankedCandidates: evaluatedCandidates - referenceCandidates } }
}

type MetricValues = Record<DamageMetric, number>
export interface MinionAttribution {
  group: string
  name: string
  damage: MetricValues
  damageShare: MetricValues
  freezePressure: MetricValues
  freezeShare: MetricValues
  capacity: { raw: number; available: number }
  capacityShare: number
  enablesShock: boolean
  enablesIceArmour: boolean
  enablesArmourBreak: boolean
  suppliesMusterType: boolean
  // Present only for a minion with positive Poison DPS. Already included in damage.
  poison?: MetricValues
}
const metricKeys = ['singleTarget', 'multipleMobs', 'averageDps'] as const
const shares = (values: MetricValues[]) => values.map(value => Object.fromEntries(metricKeys.map(key => {
  const total = values.reduce((sum, v) => sum + v[key], 0)
  return [key, total > 0 ? value[key] / total : 0]
})) as MetricValues)

// Additive per-minion split of already computed army totals, aligned with candidate.allocations.
// Shock multiplies every hit, so each minion keeps its Shocked share and the enabling minion is only tagged.
export function attributeMinions(snapshot: Pick<PlanningSnapshot, 'groups'> & { resources?: Partial<Pick<PlanningSnapshot['resources'], 'extraShield' | 'sceptreMods' | 'ascendancy' | 'mapMods'>> }, candidate: Pick<MusterCandidate, 'allocations' | 'units' | 'scenario'>, assumptions: DamageAssumptions, hits: HitComponent[]): MinionAttribution[] {
  const effectiveAssumptions = {
    ...assumptions,
    ...(assumptions.sceptre_mods === undefined && snapshot.resources?.sceptreMods ? { sceptre_mods: snapshot.resources.sceptreMods } : {}),
    ...(assumptions.ascendancy === undefined && snapshot.resources?.ascendancy ? { ascendancy: snapshot.resources.ascendancy.config } : {}),
    ...(assumptions.map_mods === undefined && snapshot.resources?.mapMods ? { map_mods: snapshot.resources.mapMods } : {}),
  }
  const damage = summarizeHitsByUnit(hits, candidate.units), freeze = summarizeHitsByUnit(hits, candidate.units, 'mitigated', true)
  const capacity = calculateArmyCapacityByUnit(candidate.units, 1, effectiveAssumptions, {}, snapshot.resources?.extraShield ?? 0)
  const damageShare = shares(damage), freezeShare = shares(freeze)
  // Dead-only armies fall back to full-count raw capacity so shares stay honest.
  const available = capacity.reduce((sum, c) => sum + c.available, 0), raw = capacity.reduce((sum, c) => sum + c.raw, 0)
  const muster = candidate.scenario.supportedGroups.length > 0
  const armourBreak = calculateArmyArmourBreak(candidate.units, 1, effectiveAssumptions, {})
  return candidate.allocations.map((a, i) => {
    const group = snapshot.groups.find(g => g.id === a.group)
    if (!group) throw new Error(`Unknown minion group: ${a.group}`)
    const { poison, ...unitDamage } = damage[i]
    return { group: a.group, name: candidate.units[i].name, damage: unitDamage, damageShare: damageShare[i], freezePressure: freeze[i], freezeShare: freezeShare[i], capacity: capacity[i],
      capacityShare: available > 0 ? capacity[i].available / available : raw > 0 ? capacity[i].raw / raw : 0,
      enablesShock: unitEnablesShock(candidate.units[i], assumptions),
      enablesIceArmour: unitEnablesIceArmour(candidate.units[i], assumptions),
      enablesArmourBreak: armourBreak.active && armourBreak.byUnit[i].armourBreakPerSecond > 0,
      suppliesMusterType: muster && isUndeadMinion(group.skill) && candidate.scenario.revivingTypes.includes(group.revivingType),
      ...(poison && (poison.singleTarget > 0 || poison.multipleMobs > 0) ? { poison } : {}),
    }
  })
}

const wholeNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const sharePercent = (share: number) => share > 0 && share < .005 ? '<1%' : `${Math.round(share * 100)}%`
type AttributedRow = { unitBreakdowns: MinionAttribution[]; capacity: { available: number }; candidate: { metrics: { freezePressure: MetricValues } } }
// One shared line for cards, Copy and CLI. Freeze is omitted when the army has none for the selected metric.
export function attributionSummary(row: AttributedRow, index: number, metric: DamageMetric) {
  const attribution = row.unitBreakdowns[index], capacityKey = row.capacity.available > 0 ? 'available' : 'raw'
  return [
    `Boss DPS ${wholeNumber.format(attribution.damage.singleTarget)} (${sharePercent(attribution.damageShare.singleTarget)})`,
    `Pack DPS ${wholeNumber.format(attribution.damage.multipleMobs)} (${sharePercent(attribution.damageShare.multipleMobs)})`,
    ...(attribution.poison ? [`Poison included: boss ${wholeNumber.format(attribution.poison.singleTarget)} · pack ${wholeNumber.format(attribution.poison.multipleMobs)}`] : []),
    ...(row.candidate.metrics.freezePressure[metric] > 0 ? [`Freeze ${sharePercent(attribution.freezeShare[metric])}`] : []),
    `${capacityKey === 'available' ? 'Available' : 'Raw'} capacity ${wholeNumber.format(attribution.capacity[capacityKey])} (${sharePercent(attribution.capacityShare)})`,
  ].join(' · ')
}
export const attributionTags = (attribution: MinionAttribution) => [...(attribution.enablesShock ? ['Enables assumed Shock'] : []), ...(attribution.enablesIceArmour ? ['Enables Ice Armour'] : []), ...(attribution.enablesArmourBreak ? ['Enables Armour Break'] : []), ...(attribution.suppliesMusterType ? ['Muster type'] : [])]
export const attributionLine = (row: AttributedRow, index: number, metric: DamageMetric) => [attributionSummary(row, index, metric), ...attributionTags(row.unitBreakdowns[index])].join(' · ')

const fitNumber = (value: number) => String(Math.round(value * 10) / 10)
// One plain formula line for cards and Copy. Zero-weight parts are omitted so each Priority reads cleanly.
export function fitBreakdownLine(row: Pick<ReturnType<typeof scoreArmyMetrics>, 'fitScore' | 'dpsScore' | 'durabilityScore' | 'controlScore'>, objective: RankingObjective = defaultRankingObjective) {
  const weights = rankingObjectiveWeights(objective)
  const parts = ([['DPS', row.dpsScore, weights.damage], ['Durability', row.durabilityScore, weights.durability], ['Control', row.controlScore, weights.timelyControl]] as const)
    .filter(([, , weight]) => weight > 0)
    .map(([label, score, weight]) => `${label} ${fitNumber(score)} × ${Math.round(weight * 100)}%`)
  return `Score ${fitNumber(row.fitScore)} = ${parts.join(' + ')}`
}
export function rankingObjectiveLabel(objective: RankingObjective = defaultRankingObjective) {
  const { label, description } = rankingObjectiveWeights(objective)
  return `${label} (${description})`
}

export function prepareMinionComparison(journal: PlanningJournal, research: MinionComparisonResearch, options: MinionComparisonOptions = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Comparison options must be an object')
  for (const key of Object.keys(options)) if (!['metric', 'objective', 'case', 'includeSupportVariants', 'overrides', 'damageOverrides'].includes(key)) throw new Error(`Unsupported comparison option: ${key}`)
  const objective = options.objective === undefined ? defaultRankingObjective : options.objective
  rankingObjectiveWeights(objective)
  const includeSupportVariants = options.includeSupportVariants ?? false
  if (options.includeSupportVariants !== undefined && typeof options.includeSupportVariants !== 'boolean') throw new Error('Include support variants must be a boolean')
  const metric = options.metric === undefined ? 'averageDps' : options.metric, selectedCase = options.case === undefined ? 'default' : options.case
  if (!['averageDps', 'singleTarget', 'multipleMobs'].includes(metric)) throw new Error('Ranking metric must be averageDps, singleTarget, or multipleMobs')
  if (typeof selectedCase !== 'string' || !Object.hasOwn(comparisonCaseLabels, selectedCase)) throw new Error(`Case must be ${Object.keys(comparisonCaseLabels).join(', ')}`)
  const suppliedDamage = options.damageOverrides === undefined ? {} : options.damageOverrides
  if (!suppliedDamage || typeof suppliedDamage !== 'object' || Array.isArray(suppliedDamage)) throw new Error('Damage overrides must be an object')
  const fields = ['uptime_basis', 'added_attack_cold', 'sceptre_mods', 'ascendancy', 'map_mods', 'spectre_effective_level', 'warrior_effective_level', 'arsonist_effective_level', 'warrior_attack_uptime', 'ranged_firing_uptime', 'lightning_firing_uptime', 'shock_uptime', 'ice_armour_uptime', 'armour_break_uptime', 'armour_break_horizon_seconds', 'rage_mode', 'pack_targets', 'pack_formation', 'pack_radius_metres', 'unknown_pack_coverage', 'pierce_followthrough', 'freeze_threshold', 'freeze_window', 'enemy_cold_resistance', 'enemy_fire_resistance', 'enemy_lightning_resistance', 'enemy_chaos_resistance', 'enemy_armour', 'enemy_level', 'enemy_life']
  for (const [key, value] of Object.entries(suppliedDamage)) {
    if (!fields.includes(key)) throw new Error(`Unsupported damage override: ${key}`)
    if (value !== undefined && key.endsWith('_effective_level') && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)) throw new Error(`Damage override ${key} must be a positive integer`)
  }
  const damage = Object.fromEntries(Object.entries(suppliedDamage).filter(([, value]) => value !== undefined)) as Partial<DamageAssumptions>
  const inputs = selectedCase === 'conservative' ? research.conservative_scenario : selectedCase === 'reducedUptime' ? research.reduced_uptime_scenario : selectedCase === 'rangedDowntime' ? research.ranged_downtime_scenario : selectedCase === 'equalUptime' ? research.equal_uptime_scenario : null
  if (selectedCase !== 'default' && !inputs) throw new Error(`Missing scenario: ${selectedCase}`)
  const scenarioOverrides = Object.fromEntries(
    Object.entries(inputs?.damage_overrides ?? {}).filter(([, value]) => value !== undefined),
  ) as Partial<DamageAssumptions>
  // Validate the original file/controls before merging; spreading malformed overrides must not hide them.
  let snapshot = normalizeMinionPlanning(journal, research, options.overrides)
  const overrides = { ...options.overrides, effective_level: options.overrides?.effective_level ?? defaultGemLevel }
  if (options.overrides?.effective_level === undefined) snapshot = normalizeMinionPlanning(journal, research, overrides)
  const quality = options.overrides?.quality ?? defaultGemQuality
  const combat = Object.fromEntries(Object.entries(options.overrides?.combat ?? {}).filter(([, value]) => value !== undefined))
  calculateArmyHits([], 1, { ...research.damage_assumptions, ...combat, ...damage, frost_mage_quality: quality, bind_spectre_quality: quality }, {}) // Target defaults must not hide malformed caller inputs.
  const targetInputs = Object.fromEntries(Object.entries(overrides.target ?? {}).filter(([, value]) => value !== undefined))
  const requirements = snapshot.catalog.skill_requirements.character_levels
  const gem = overrides.effective_level
  const bandMidpoint = (levelIndex: number) => levelIndex >= 1 && levelIndex < requirements.length
    ? Math.round((Math.max(1, requirements[levelIndex - 1]) + requirements[levelIndex] - 1) / 2)
    : null
  let lastValidInferredLevel: number | null = null
  let lastValidInferredGem = 0
  for (let g = 1; g < requirements.length; g++) {
    const candidate = bandMidpoint(g)
    if (candidate !== null && candidate >= 1 && candidate <= 85) {
      lastValidInferredLevel = candidate
      lastValidInferredGem = g
    }
  }
  const midpoint = bandMidpoint(gem)
  const directInferredLevel = midpoint !== null && midpoint >= 1 && midpoint <= 85 ? midpoint : null
  const heldInferredLevel = directInferredLevel === null && lastValidInferredLevel !== null && gem > lastValidInferredGem ? lastValidInferredLevel : null
  const inferredLevel = directInferredLevel ?? heldInferredLevel
  const suppliedLevel = scenarioOverrides.enemy_level ?? overrides.target?.level ?? damage.enemy_level
  const bossPresetId = overrides.target?.boss_preset
  const resolvedBossPreset: ResolvedBossPreset | null = bossPresetId === undefined ? null : resolveBossPreset(bossPresetId, suppliedLevel)
  const usingHeldDefault = resolvedBossPreset === null && suppliedLevel === undefined && directInferredLevel === null && heldInferredLevel !== null
  const assumedLevel = resolvedBossPreset === null && suppliedLevel === undefined && inferredLevel === null
  const level = resolvedBossPreset ? resolvedBossPreset.level : (suppliedLevel ?? inferredLevel ?? 80)
  // Old Cold-only files explicitly retain unmitigated assumptions for missing defenses.
  const legacyTarget = resolvedBossPreset === null && combat.enemy_cold_resistance !== undefined && !Object.keys(targetInputs).some(key => !['freeze_threshold', 'life'].includes(key)) && !['enemy_level', 'enemy_armour', 'enemy_fire_resistance', 'enemy_lightning_resistance', 'enemy_chaos_resistance'].some(key => Object.hasOwn(damage, key))
  // A supplied Freeze threshold declares the whole encounter's target, like supplied armour, so it also replaces the pack default.
  const suppliedThreshold = [targetInputs, combat, damage, scenarioOverrides].some(source => source !== undefined && Object.hasOwn(source, 'freeze_threshold'))
  const { pack_freeze_threshold: packThreshold, ...campaign } = campaignTarget(level)
  const targetDefaults = resolvedBossPreset
    ? {
        enemy_level: resolvedBossPreset.level,
        enemy_armour: resolvedBossPreset.armour,
        freeze_threshold: resolvedBossPreset.freezeThreshold,
        ...(suppliedThreshold ? {} : { pack_freeze_threshold: resolvedBossPreset.packFreezeThreshold }),
        enemy_cold_resistance: resolvedBossPreset.resistances.cold,
        enemy_fire_resistance: resolvedBossPreset.resistances.fire,
        enemy_lightning_resistance: resolvedBossPreset.resistances.lightning,
        enemy_chaos_resistance: resolvedBossPreset.resistances.chaos,
      }
    : {
        ...(legacyTarget ? { enemy_armour: 0 } : suppliedThreshold ? campaign : { ...campaign, pack_freeze_threshold: packThreshold }),
        enemy_cold_resistance: legacyTarget ? 0 : 30,
        enemy_fire_resistance: legacyTarget ? 0 : 30,
        enemy_lightning_resistance: legacyTarget ? 0 : 30,
        enemy_chaos_resistance: 0,
      }
  const targetOverrides = Object.fromEntries(
    Object.entries(targetInputs)
      .filter(([key]) => key !== 'boss_preset')
      .map(([key, value]) => [key === 'freeze_threshold' ? key : `enemy_${key}`, value]),
  )
  const hasDamageSceptreMods = Object.hasOwn(damage, 'sceptre_mods') && damage.sceptre_mods !== undefined
  const resolvedSceptreMods = hasDamageSceptreMods ? validateSceptreMods(damage.sceptre_mods) : snapshot.resources.sceptreMods ?? undefined
  if (hasDamageSceptreMods && resolvedSceptreMods === undefined && snapshot.resources.sceptreMods) {
    snapshot = { ...snapshot, resources: { ...snapshot.resources, sceptreMods: null } }
  }
  const hasDamageAscendancy = Object.hasOwn(damage, 'ascendancy') && damage.ascendancy !== undefined
  const resolvedAscendancy = hasDamageAscendancy ? validateAscendancy(damage.ascendancy) : snapshot.resources.ascendancy?.config ?? undefined
  if (hasDamageAscendancy) {
    snapshot = { ...snapshot, resources: { ...snapshot.resources, ascendancy: resolveAscendancy(resolvedAscendancy) } }
  }
  const hasDamageMapMods = Object.hasOwn(damage, 'map_mods') && damage.map_mods !== undefined
  const resolvedMapMods = resolveEffectiveMapModifiers(damage, snapshot.resources.mapMods)
  if (hasDamageMapMods) {
    snapshot = { ...snapshot, resources: { ...snapshot.resources, mapMods: resolvedMapMods ?? null } }
  }
  const { sceptre_mods: _rawSceptreMods, ascendancy: _rawAscendancy, map_mods: _rawMapMods, ...cleanDamage } = damage
  const assumptions: DamageAssumptions = {
    uptime_basis: 'conditional' as const,
    ...research.damage_assumptions,
    ...targetDefaults,
    ...combat,
    ...cleanDamage,
    ...targetOverrides,
    ...(resolvedSceptreMods ? { sceptre_mods: resolvedSceptreMods } : {}),
    ...(resolvedAscendancy ? { ascendancy: resolvedAscendancy } : {}),
    ...(resolvedMapMods ? { map_mods: resolvedMapMods } : {}),
    frost_mage_quality: quality,
    bind_spectre_quality: quality,
  }
  Object.assign(assumptions, scenarioOverrides)
  assumptions.frost_mage_quality = assumptions.bind_spectre_quality = quality
  calculateArmyHits([], 1, assumptions, {})
  const groups = { ...overrides.groups }
  let changed = false
  for (const skill of research.planning_catalog.skills) {
    if (skill.disabled_reason) continue
    const levelKey = skill.species ? 'spectre_effective_level' : skill.id === 'warrior' ? 'warrior_effective_level' : skill.id === 'arsonist' ? 'arsonist_effective_level' : null
    if (!levelKey) continue
    const value = scenarioOverrides[levelKey] ?? (groups[skill.id]?.effective_level === undefined && options.overrides?.effective_level === undefined && options.overrides?.gem_level_bonus === undefined ? damage[levelKey] : undefined)
    if (value !== undefined) { groups[skill.id] = { ...groups[skill.id], effective_level: value }; changed = true }
  }
  if (changed) {
    snapshot = normalizeMinionPlanning(journal, research, { ...overrides, groups })
    if (hasDamageSceptreMods && resolvedSceptreMods === undefined && snapshot.resources.sceptreMods) {
      snapshot = { ...snapshot, resources: { ...snapshot.resources, sceptreMods: null } }
    }
    if (hasDamageAscendancy) {
      snapshot = { ...snapshot, resources: { ...snapshot.resources, ascendancy: resolveAscendancy(resolvedAscendancy) } }
    }
    if (hasDamageMapMods) {
      snapshot = { ...snapshot, resources: { ...snapshot.resources, mapMods: resolvedMapMods ?? null } }
    }
  }
  for (const group of snapshot.eligibleGroups) if (group.inputs.summoned.value !== false && (group.skill.grant !== 'ascendancy' || group.inputs.summoned.value === true)) minionFiringUptime(group.skill.profiles[0], assumptions, group.inputs.presence.value!)
  // A source for a default is not evidence for a user's replacement value.
  const assumptionEvidence = { ...snapshot.assumptionEvidence }
  if (resolvedBossPreset) {
    const varietySource = resolvedBossPreset.varietyRow !== null
      ? `Pinned 1.0.0.1 monster variety row ${resolvedBossPreset.varietyRow} (${resolvedBossPreset.varietyId})`
      : `Pinned 1.0.0.1 ${resolvedBossPreset.name}`
    assumptionEvidence.boss_preset = {
      value: resolvedBossPreset.id,
      source: varietySource,
      patch: '1.0.0.1',
      confidence: 'high',
      note: `${resolvedBossPreset.sourceNote} ${bossPresetProvenanceNote} ${resolvedBossPreset.unmodeledNote}`,
    }
    for (const [key, value] of Object.entries(targetDefaults)) {
      const note = key === 'enemy_level'
        ? `${resolvedBossPreset.name} encounter level L${resolvedBossPreset.level} (${resolvedBossPreset.defaultLevelNote}). ${resolvedBossPreset.unmodeledNote}`
        : key === 'enemy_armour'
          ? `${resolvedBossPreset.name} Armour = round(DefaultMonsterStats.Armour[L${resolvedBossPreset.level}] × (1 + ${resolvedBossPreset.armourBonusPct}% MonsterTypes.Armour)). ${resolvedBossPreset.sourceNote}`
          : key === 'freeze_threshold'
            ? `${resolvedBossPreset.name} Boss Freeze Poise = floor(DefaultMonsterStats.PoiseThreshold[L${resolvedBossPreset.level}] × 6 MonsterUnique2 × ${resolvedBossPreset.poiseMultiplierPct}%). ${resolvedBossPreset.sourceNote}`
            : key === 'pack_freeze_threshold'
              ? 'Pack targets stay modeled as Normal monsters: level-based Poise with no rarity multiplier. Datamined Magic ×1.26 and Rare ×2.25 Poise multipliers remain unmodeled.'
              : `${resolvedBossPreset.name} Unique resistance (${resolvedBossPreset.resistanceSource}). ${resolvedBossPreset.sourceNote}`
      assumptionEvidence[key] = {
        value,
        source: key === 'pack_freeze_threshold'
          ? snapshot.catalog.source.files.misc
          : key.endsWith('_resistance')
            ? `${varietySource} + MonsterResistances`
            : key === 'enemy_armour'
              ? `${varietySource} + MonsterTypes`
              : `${varietySource} + DefaultMonsterStats`,
        patch: '1.0.0.1',
        confidence: key === 'pack_freeze_threshold' ? 'low' : 'high',
        note,
      }
    }
  } else {
    for (const [key, value] of Object.entries(targetDefaults)) {
      assumptionEvidence[key] = { value, source: key === 'enemy_level' && usingHeldDefault ? 'Inferred default target assumption' : key === 'enemy_level' && assumedLevel ? 'Default target assumption' : snapshot.catalog.source.files[key === 'enemy_level' ? 'skill_requirements' : key.endsWith('_resistance') ? 'target_config' : 'misc'], patch: snapshot.catalog.source.game_patch, confidence: 'low',
        note: legacyTarget ? 'Legacy Cold-only target: missing defenses are explicitly unmitigated assumptions, not verified zero defenses.' : key === 'enemy_chaos_resistance' ? 'Generic standard-boss model: fixed 0% effective Chaos resistance, not a universal campaign monster stat.' : key.endsWith('_resistance') ? 'Generic standard-boss model: fixed 30% effective elemental resistance, not a universal campaign monster stat.' : key === 'enemy_level' ? usingHeldDefault ? `Inferred default enemy level ${level}, held at the last supported requirement-band estimate because gem level ${gem} has no supported band in the 1–85 table. Set Enemy level to target a specific endgame map or boss.` : assumedLevel ? 'Assumed enemy level 80 because progression has no supported requirement-band estimate. Not measured or inferred progression. Supply Enemy level to override.' : 'Estimated from the midpoint of the common gem-level requirement band. Delayed upgrades can invalidate this progression proxy.' : key === 'freeze_threshold' ? 'Generic Unique boss assumption: level-based Poise × 6 (Unique modifier). Excludes the Map Boss ×3.13 and named-boss modifiers. Not verified for a particular boss.' : key === 'pack_freeze_threshold' ? 'Pack targets are modeled as Normal monsters: level-based Poise with no rarity multiplier. Datamined Magic ×1.26 and Rare ×2.25 Poise multipliers are unmodeled, so packs with them freeze more slowly than shown.' : 'Generic level-based monster armour. Not verified for a particular boss.' }
    }
  }
  for (const key of [...Object.keys(combat), ...Object.keys(cleanDamage)]) {
    assumptionEvidence[key] = { value: assumptions[key as keyof DamageAssumptions], source: 'Planning / caller override', patch: snapshot.catalog.source.game_patch, confidence: 'low', note: 'User-selected modeling input. Not measured combat behavior.' }
  }
  if (resolvedSceptreMods) {
    assumptionEvidence.sceptre_mods = {
      value: resolvedSceptreMods,
      source: sceptreModSourceUrl,
      patch: snapshot.catalog.source.game_patch,
      confidence: 'high',
      note: sceptreModsProvenanceNote,
    }
  }
  if (resolvedAscendancy) {
    assumptionEvidence.ascendancy = {
      value: resolvedAscendancy,
      source: ascendancyTreeSourceUrl,
      patch: ascendancyTreePatch,
      confidence: 'medium',
      note: ascendancyProvenanceNoteFor(resolvedAscendancy.class),
    }
  }
  if (resolvedMapMods) {
    assumptionEvidence.map_mods = {
      value: resolvedMapMods,
      source: 'Planning / caller override (pinned 1.0.0.1 Waystone Mods table)',
      patch: '1.0.0.1',
      confidence: 'high',
      note: mapModifiersProvenanceNote,
    }
  }
  for (const key of Object.keys(scenarioOverrides)) {
    if (key.endsWith('_quality')) continue
    assumptionEvidence[key] = { value: assumptions[key as keyof DamageAssumptions], source: 'data/minions.yml', patch: snapshot.catalog.source.game_patch, confidence: 'low', note: inputs!.note }
  }
  // No pack default applies to supplied or legacy thresholds, so drop its catalog evidence too.
  if (assumptions.pack_freeze_threshold === undefined) delete assumptionEvidence.pack_freeze_threshold
  for (const key of Object.keys(targetOverrides)) assumptionEvidence[key] = { value: assumptions[key as keyof DamageAssumptions], source: 'Planning target override', patch: snapshot.catalog.source.game_patch, confidence: 'low', note: 'User-selected target assumption. Not independently measured.' }
  assumptionEvidence.uptime_basis = { value: assumptions.uptime_basis, source: 'Declared firing basis', patch: snapshot.catalog.source.game_patch, confidence: 'low', note: (assumptions.uptime_basis === 'encounter' ? 'Whole-encounter firing already includes inability to act and is not multiplied by acting again.' : 'Firing is conditional on ability to act. Omitted basis declares an unmeasured assumption. Aggregate observations must explicitly choose encounter basis.') + ' Shock uptime remains a whole-encounter assumption, without presence correlation.' }
  const diagnostics = [...snapshot.diagnostics]
  if ((usingHeldDefault || assumedLevel) && !legacyTarget) diagnostics.push({ scope: 'target', code: 'assumed-enemy-level',
    message: usingHeldDefault
      ? `Holding inferred default enemy level ${level} because gem level ${gem} has no supported requirement band in the 1–85 table. Set Enemy level for a specific endgame map or boss.`
      : 'Using assumed enemy level 80 because this gem level has no supported progression estimate. Set Enemy level to match your area.',
  })
  if (assumptions.freeze_threshold === undefined) diagnostics.push({ scope: 'control', code: 'unknown-freeze-threshold', message: 'Freeze threshold is unknown. Timely control earns zero credit until calibrated.' })
  snapshot = { ...snapshot, assumptionEvidence, diagnostics }
  const suppliedArmour = overrides.target?.armour !== undefined || damage.enemy_armour !== undefined || Object.hasOwn(scenarioOverrides, 'enemy_armour')
  const target = {
    name: resolvedBossPreset ? resolvedBossPreset.name : legacyTarget ? 'Legacy target assumptions' : 'Generic campaign boss (assumption)',
    level: legacyTarget ? null : level,
    levelSource: legacyTarget ? 'unknown' : suppliedLevel !== undefined ? 'supplied' : resolvedBossPreset ? 'boss preset' : usingHeldDefault ? 'inferred default' : assumedLevel ? 'assumed default' : 'inferred from common gem level',
    armourSource: suppliedArmour ? ('supplied' as const) : legacyTarget ? ('legacy default' as const) : resolvedBossPreset ? ('boss preset' as const) : ('table' as const),
    bossPreset: resolvedBossPreset,
  }
  return { snapshot, assumptions, target, commonGemLevel: gem, gemLevelBonus: overrides.gem_level_bonus ?? 0, metric, objective, case: selectedCase, includeSupportVariants }
}

function explainNoLineups(snapshot: PlanningSnapshot, existing: readonly { scope: string; code: string; message: string }[]) {
  if (existing.some(d => d.scope === 'pins')) return []
  const limitIssue = fullSupportsLimitIssue(snapshot)
  if (limitIssue) return [{ scope: 'supports', code: limitIssue.code, message: limitIssue.message }]
  const active = snapshot.groups.filter(g => g.eligible && g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true))
  if (!active.length) {
    if (snapshot.resources.skillGemsByLevel !== null && snapshot.groups.some(g => g.usesSkillGem && !g.eligible && g.inputs.summoned.value !== false)) {
      return [{ scope: 'search', code: 'insufficient-skill-gems', message: `No enabled minions are available with your owned skill gems (${formatSkillInventory(snapshot.resources.skillGemsByLevel)}). Add skill gems, enable a sceptre Warrior, Companion or Ravenous Swarm, or clear Skill gems by level.` }]
    }
    if (snapshot.eligibleGroups.length) return [{ scope: 'search', code: 'no-enabled-minions', message: 'No minions are enabled in the minion pool. Enable at least one minion to compare lineups.' }]
    return existing.some(d => d.code === 'empty-domain') ? [] : [{ scope: 'search', code: 'empty-domain', message: 'No feasible lineups under the declared inputs and resources.' }]
  }
  const spirit = snapshot.resources.spirit.value
  if (spirit !== null && snapshot.resources.skillGemsByLevel !== null && snapshot.resources.requiredGroups.length) {
    const pinnedMin = minimumPinnedSkillSpirit(snapshot, snapshot.resources.requiredGroups)
    if (pinnedMin !== null && pinnedMin > spirit) {
      return [{ scope: 'pins', code: 'pinned-spirit', message: `Pinned minions require at least ${pinnedMin} Spirit at your owned skill gem levels (${formatSkillInventory(snapshot.resources.skillGemsByLevel)}), available Spirit is ${spirit}.` }]
    }
  }
  const masterySupport = snapshot.catalog.supports.find(s => s.name === 'Minion Mastery')
  const masteryCanRun = masterySupport !== undefined
    && !snapshot.resources.excludedSupports.includes('Minion Mastery')
    && (snapshot.resources.supportGemsByLevel === null || snapshot.resources.supportGemsByLevel[masterySupport.tier - 1] > 0)
    && (snapshot.resources.maxSupportGems === null || snapshot.resources.maxSupportGems >= 1)
    && (snapshot.resources.attributeLimits === null || snapshot.resources.attributeLimits[attributeIndex(masterySupport.attribute)] === null || snapshot.resources.attributeLimits[attributeIndex(masterySupport.attribute)]! >= masterySupport.attribute_cost)
  const minSpirit = (g: PlanningSnapshot['groups'][number]) => {
    if (g.freeCount >= 1) return 0
    const eff = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
    const baseCost = calculateArmy([{ name: g.skill.name, count: 1, free_count: 0, base_spirit: g.inputs.baseSpirit.value!, role: 'Spirit floor' }], eff).max
    if (!masteryCanRun || !masterySupport!.compatible_groups.includes(g.id) || g.hasCustomBaseSpirit || (g.inputs.supportSockets.value ?? snapshot.resources.supportSockets) < 1) return baseCost
    const masteryBase = baseSpiritForSkillGem(g, undefined, snapshot.resources.gemLevelBonus, ['Minion Mastery'])
    if (!masteryBase) return baseCost
    const masteryCost = calculateArmy([{ name: g.skill.name, count: 1, free_count: 0, base_spirit: masteryBase, role: 'Spirit floor with Minion Mastery' }], eff).max
    return Math.min(baseCost, masteryCost)
  }
  const affordable = spirit === null ? active : active.filter(g => minSpirit(g) <= spirit)
  if (spirit !== null && !affordable.length) {
    const cheapest = Math.min(...active.map(minSpirit))
    return [{ scope: 'search', code: 'insufficient-spirit', message: `No enabled minion fits in ${spirit} Spirit. The cheapest enabled minion requires ${cheapest} Spirit.` }]
  }
  if (snapshot.resources.requireFullSupports) {
    const hasSupportSetFailure = (id: string) => existing.some(d => d.scope === id && d.code === 'no-full-support-set')
    const pinned = snapshot.resources.requiredGroups.map(id => active.find(g => g.id === id)).filter((g): g is NonNullable<typeof g> => g !== undefined)
    const blockedPin = pinned.find(g => hasSupportSetFailure(g.id))
    const constraintParts = [
      ...(snapshot.resources.supportGemsByLevel ? ['at your owned support gem levels'] : []),
      ...(snapshot.resources.attributeLimits ? [`under your attribute limits (${formatAttributeLimits(snapshot.resources.attributeLimits)})`] : []),
    ]
    const constraintNote = constraintParts.length ? ` ${constraintParts.join(' and ')}` : ''
    if (blockedPin) {
      const sockets = blockedPin.inputs.supportSockets.value ?? snapshot.resources.supportSockets
      return [{ scope: 'supports', code: 'full-supports-pool', message: `Full support sets need ${sockets} compatible supports for ${blockedPin.skill.name}, but too few supports are available in the support pool${constraintNote}.` }]
    }
    if (affordable.length && affordable.every(g => hasSupportSetFailure(g.id))) {
      const counts = affordable.map(g => g.inputs.supportSockets.value ?? snapshot.resources.supportSockets)
      const minSockets = Math.min(...counts), maxSockets = Math.max(...counts)
      const needed = minSockets === maxSockets ? `${minSockets}` : `at least ${minSockets}`
      return [{ scope: 'supports', code: 'full-supports-pool', message: `Full support sets need ${needed} compatible supports per minion, but too few supports are available in the support pool${constraintNote}.` }]
    }
  }
  return existing.some(d => d.code === 'empty-domain') ? [] : [{ scope: 'search', code: 'empty-domain', message: 'No feasible lineups under the declared inputs and resources.' }]
}

export function compareMinionOptions(journal: PlanningJournal, research: MinionComparisonResearch, options: MinionComparisonOptions = {}, onProgress?: (progress: ComparisonProgress) => void) {
  if (onProgress !== undefined && typeof onProgress !== 'function') throw new Error('Progress consumer must be a function')
  const started = performance.now()
  let lastReport = -Infinity, fraction = 0, completedCandidates = 0
  const report = (value: number, stage: ComparisonProgress['stage'], force = false) => {
    if (!onProgress) return
    const now = performance.now()
    if (!force && now - lastReport < 250) return
    lastReport = now
    fraction = Math.max(fraction, Math.min(1, value))
    const elapsedMs = now - started
    onProgress({ stage, fraction, completedCandidates, totalCandidates: stage === 'complete' ? completedCandidates : null, elapsedMs,
      estimatedTotalMs: stage === 'complete' ? elapsedMs : fraction >= 0.001 && elapsedMs >= 1000 ? elapsedMs / fraction : null,
    })
  }
  report(0, 'preparing', true)
  // Callbacks cannot change a running comparison through caller-owned catalog/input aliases.
  const context = structuredClone(prepareMinionComparison(journal, research, options))
  const { snapshot, assumptions, metric, objective } = context
  const numericSupports = snapshot.catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
  // Excluded supports never fill spare slots. The search layer applies the same exclusions to ranking.
  const utility = snapshot.catalog.supports.filter(s => !numericSupports.includes(s.name) && !snapshot.resources.excludedSupports.includes(s.name)).sort((a, b) => a.name.localeCompare(b.name))
  const fullSupportSets = snapshot.resources.requireFullSupports
  // Full sets include utility before ranking. Partial sets rank numeric supports first.
  const visitSearch = createMusterRankingSearch(snapshot, assumptions, fullSupportSets ? undefined : numericSupports, metric, !context.includeSupportVariants, fullSupportSets, context.includeSupportVariants ? rankedRowLimit : undefined, objective).batch
  let search!: ReturnType<typeof visitSearch>
  let pass = 0
  let prunedBranches = 0
  const ranked = rankMinionCandidates((consume, canImprove, reference) => {
    const stage = ++pass === 1 ? 'searching' : 'ranking'
    completedCandidates = 0
    report((pass - 1) / 2, stage, true)
    search = visitSearch(candidate => {
      if (isEmptyArmy(candidate)) return
      completedCandidates++
      consume(candidate)
    }, onProgress ? value => report((pass - 1 + value) / 2, stage) : undefined, canImprove, pass === 1 ? metric : undefined, reference)
    prunedBranches += search.statistics.prunedBranches
    report(pass / 2, stage, true)
  }, metric, context.includeSupportVariants, assumptions, objective)
  const rows = ranked.rows.map(row => {
    let candidate = row.candidate
    const numericMetrics = JSON.stringify(candidate.metrics)
    const choices = candidate.allocations.flatMap((a, index) => {
      const slots = snapshot.groups.find(g => g.id === a.group)!.inputs.supportSockets.value!
      if (a.supports.length >= slots) return []
      const unit = candidate.units[index]
      const freezePressure = calculateArmyMetrics([unit], 1, assumptions, {}, snapshot.resources.extraShield).freezePressure.singleTarget
      return utility.filter(s =>
        s.compatible_groups.includes(a.group)
        && (s.name !== 'Deep Freeze' || freezePressure > 0),
      ).map(support => ({ group: a.group, support }))
    }).sort((a, b) => a.group.localeCompare(b.group) || a.support.name.localeCompare(b.support.name))
    // ponytail: deterministic utility fill; model utility benefits before optimizing their allocation.
    for (const { group, support } of choices) {
      const currentAlloc = candidate.allocations.find(a => a.group === group)!
      const slots = snapshot.groups.find(g => g.id === group)!.inputs.supportSockets.value!
      if (currentAlloc.supports.length >= slots) continue
      const proposal = evaluateMusterCandidate(snapshot, assumptions, candidate.allocations.map(a => a.group === group ? { ...a, supports: [...a.supports, support.name] } : a), objective)
      if (proposal.candidate && JSON.stringify(proposal.candidate.metrics) === numericMetrics) {
        candidate = proposal.candidate
      }
    }
    const utilitySupports = candidate.allocations.flatMap(a => utility.filter(s => a.supports.includes(s.name)).map(s => ({ group: a.group, name: s.name, effects: [...s.unscored_effects] })))
    const hitComponents = calculateArmyHits(candidate.units, 1, assumptions, {})
    const freezeControl = calculateFreezeControl(candidate.metrics, assumptions)
    const unitBreakdowns = attributeMinions(snapshot, candidate, assumptions, hitComponents)
    return { ...row, candidate, utilitySupports, hitComponents, unitBreakdowns, rawDamage: summarizeArmyHits(hitComponents, 'raw'), capacity: calculateArmyCapacity(candidate.units, 1, assumptions, {}, snapshot.resources.extraShield), freezeControl, firstFreeze: freezeControl.singleTarget.firstFreeze }
  })
  const baseDiagnostics = [...search.diagnostics, ...search.scenarios[0].diagnostics]
  const extraDiagnostics = search.completion === 'complete' && !rows.length ? explainNoLineups(snapshot, baseDiagnostics) : []
  const diagnostics = [...new Map([...baseDiagnostics, ...extraDiagnostics].map(d => [JSON.stringify(d), d])).values()]
  report(1, 'complete', true)
  return { ...context, rows, reference: ranked.reference, diagnostics, scenarios: search.scenarios, completion: search.completion,
    statistics: { ...search.statistics, ...ranked.statistics, prunedBranches, elapsedMs: performance.now() - started },
  }
}

type Comparison = ReturnType<typeof compareMinionOptions>
export interface CustomArmyPreview {
  spirit: { min: number; max: number; budget: number | null; remaining: number | null }
  damage: MetricValues
  capacity: { raw: number; available: number }
  armourBreak: ArmyArmourBreak
  fitScore: null
}
export interface CustomArmyVsTop {
  bossDpsDelta: number; bossDpsPercent: number | null
  packDpsDelta: number; packDpsPercent: number | null
  averageDpsDelta: number; averageDpsPercent: number | null
  fitDelta: number
  spareSpiritDelta: number
  firstFreezeDelta: number | null
  packFirstFreezeDelta: number | null
  capacityDelta: number
}
const allocationKey = (allocations: readonly MinionAllocation[]) =>
  JSON.stringify(allocations.filter(a => a.count > 0).map(a => [a.group, a.count, [...a.supports].sort(), a.skillGemLevel ?? null] as const).sort((a, b) => a[0].localeCompare(b[0])))
const percentChange = (value: number, top: number) => top !== 0 ? 100 * (value - top) / Math.abs(top) : value === top ? 0 : null
// These codes mean the counts, gem matching, or supports themselves are invalid, so even an unranked preview would mislead.
const unpreviewable = ['Invalid allocation', 'Count bounds', 'Skill gem inventory', 'Support socket limit', 'Unknown support', 'Support families/model exclusions', 'Incompatible support', 'Unresolved contextual support']

// Plain-English text for evaluateMinionCandidate reason codes, naming minions instead of ids.
function describeReason(snapshot: PlanningSnapshot, reason: string, active: MinionAllocation[]) {
  const split = reason.indexOf(': ')
  const code = split < 0 ? reason : reason.slice(0, split), id = split < 0 ? '' : reason.slice(split + 2)
  const group = snapshot.groups.find(g => g.id === id)
  const name = group?.skill.name ?? id
  if (code === 'Invalid allocation') return `${name}: enter a whole-number count`
  if (code === 'Unavailable group') return `${name} is outside the current minion pool or locked at these inputs`
  if (code === 'Count bounds' && group) return `${name}: count must be from ${Math.max(1, group.freeCount)} to ${group.skill.max_count}`
  if (code.startsWith('Support socket limit')) return `${name}: more supports than ${code.match(/\d+/)?.[0] ?? 'its'} sockets`
  if (code === 'Unknown support') return `${name}: unknown support gem`
  if (code === 'Support families/model exclusions') return `${name}: two supports share a gem family or more than one Attunement is selected`
  if (code === 'Incompatible support') return `Incompatible support: ${name} cannot use one of its selected supports`
  if (code === 'Excluded support') return `Excluded support: ${name} uses a support excluded from the support pool`
  if (code === 'Unresolved contextual support') return `${name}: Muster has no modeled context here`
  if (code === 'Skill gem inventory') return `Skill gems exceed owned inventory (${snapshot.resources.skillGemsByLevel ? formatSkillInventory(snapshot.resources.skillGemsByLevel) : 'by level'}). Each distinct Uncut Skill Gem skill or Bind Spectre species needs its own gem at or above its unlock level`
  if (code === 'Invalid skill gem level') return `${name}: invalid skill gem level for owned inventory`
  if (code === 'Support gem inventory') return `Support gems exceed owned inventory (${snapshot.resources.supportGemsByLevel ? formatSupportInventory(snapshot.resources.supportGemsByLevel) : 'by level'})`
  if (code === 'Support gem budget') return `More support gems than the support gem limit (${snapshot.resources.maxSupportGems})`
  if (code === 'Support attribute limits') {
    const limits = snapshot.resources.attributeLimits
    if (limits) {
      const byName = new Map(snapshot.catalog.supports.flatMap(s => [s.name, ...s.aliases].map(alias => [alias, s] as const)))
      const supports = active.flatMap(a => a.supports.map(s => byName.get(s)).filter((s): s is NonNullable<typeof s> => s !== undefined))
      const excess = attributeLimitExcess(attributeCostsForSupports(supports), limits)
      if (excess.length) return `Support attribute requirements not met: needs ${excess.map(e => `${e.used} ${e.shortLabel} (limit ${e.limit})`).join(', ')}`
      return `Support gems exceed attribute limits (${formatAttributeLimits(limits)})`
    }
    return 'Support gems exceed attribute limits'
  }
  if (code === 'Duplicate skill group') return 'The same minion appears in more than one row'
  if (code === 'Default Companion limit') return 'Default Companion limit: one Companion'
  if (code === 'Unknown total Spirit') return 'Total Spirit is unknown'
  if (code === 'Spirit budget') return `Spirit budget: reserves more than ${snapshot.resources.spirit.value} Spirit`
  if (code === 'Required skill groups') {
    const missing = snapshot.resources.requiredGroups.filter(id => !active.some(a => a.group === id))
    return `Required minion missing: ${missing.map(id => snapshot.groups.find(g => g.id === id)?.skill.name ?? id).join(', ')}`
  }
  return reason
}

// Unranked Spirit, DPS and capacity for a draft the search would reject. Never carries a Fit score.
function previewArmy(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, active: MinionAllocation[]): CustomArmyPreview | null {
  try {
    const resolved = minimumSpiritSkillAssignment(snapshot, active)
    if (!resolved) return null
    const supports = new Map(snapshot.catalog.supports.flatMap(s => [s.name, ...s.aliases].map(name => [name, s.name] as const)))
    const groups = resolved.map(a => snapshot.groups.find(g => g.id === a.group))
    if (groups.some(g => !g || g.inputs.baseSpirit.value === null)) return null
    // Same Muster context as evaluateMusterCandidate: Undead groups with Muster, counting distinct Undead reviving types.
    const supported = resolved.filter((a, i) => isUndeadMinion(groups[i]!.skill) && a.supports.some(name => supports.get(name) === 'Muster')).map(a => a.group)
    const multiplier = supported.length ? musterDamageMultiplier([...new Set(groups.filter(g => isUndeadMinion(g!.skill)).map(g => g!.revivingType))]) : 1
    const spirit = { min: 0, max: 0 }
    const units = resolved.map((a, i) => {
      const g = groups[i]!
      const unit = unitFor(g, { ...a, supports: a.supports.map(name => supports.get(name)!) }, supported.includes(g.id) ? { damageMultipliers: { [g.id]: multiplier } } : {}, snapshot.resources.gemLevelBonus)
      const cost = calculateArmy([unit], reservationEfficiency(g.skill, snapshot.resources.reservationModifiers))
      spirit.min += cost.min
      spirit.max += cost.max
      return unit
    })
    const extraShield = snapshot.resources.extraShield ?? 0
    const metrics = calculateArmyMetrics(units, 1, assumptions, {}, extraShield), capacity = calculateArmyCapacity(units, 1, assumptions, {}, extraShield)
    const armourBreak = calculateArmyArmourBreak(units, 1, assumptions, {})
    if (![...Object.values(metrics.damage), capacity.raw, capacity.available, spirit.min, spirit.max].every(Number.isFinite)) return null
    const budget = snapshot.resources.spirit.value
    return { spirit: { ...spirit, budget, remaining: budget === null ? null : budget - spirit.max }, damage: { ...metrics.damage }, capacity, armourBreak, fitScore: null }
  } catch { return null }
}

// Scores a player-entered army against the active comparison without searching.
// Feasible armies share the ranked rows' reference and scoring. Infeasible drafts get reasons only, never a Fit score.
export function compareCustomArmy(result: Pick<Comparison, 'snapshot' | 'assumptions' | 'reference' | 'metric' | 'objective' | 'rows'>, allocations: readonly MinionAllocation[]) {
  const { snapshot, assumptions } = result
  const disabled = new Set(snapshot.catalog.skills.filter(skill => skill.disabled_reason).map(skill => skill.id))
  const active = (Array.isArray(allocations) ? allocations : []).filter(a => a && a.count !== 0 && !disabled.has(a.group))
  if (!active.length) return { status: 'empty' as const, candidate: null, reasons: [] as string[], messages: [] as string[], preview: null, fitScore: null }
  const invalid = active.filter(a => typeof a.group !== 'string' || !snapshot.groups.some(g => g.id === a.group) || !Number.isSafeInteger(a.count) || a.count < 0
    || !Array.isArray(a.supports) || a.supports.some((name: unknown) => typeof name !== 'string') || new Set(a.supports).size !== a.supports.length)
  let evaluated: { candidate: MusterCandidate | null; reasons: string[] }
  if (invalid.length) evaluated = { candidate: null, reasons: [...new Set(invalid.map(a => `Invalid allocation: ${a.group}`))] }
  else {
    try { evaluated = evaluateMusterCandidate(snapshot, assumptions, active.map(a => ({ group: a.group, count: a.count, supports: [...a.supports] })), result.objective, { metric: result.metric, reference: result.reference }) }
    catch (error) { evaluated = { candidate: null, reasons: [error instanceof Error ? error.message : String(error)] } }
  }
  if (!evaluated.candidate) {
    const reasons = evaluated.reasons
    const preview = reasons.some(reason => unpreviewable.some(code => reason.startsWith(code))) ? null : previewArmy(snapshot, assumptions, active)
    return { status: 'infeasible' as const, candidate: null, reasons, messages: reasons.map(reason => describeReason(snapshot, reason, active)), preview, fitScore: null }
  }
  const candidate = evaluated.candidate
  const scores = scoreArmyMetrics(candidate.metrics, result.reference, result.metric, assumptions, result.objective)
  const hitComponents = calculateArmyHits(candidate.units, 1, assumptions, {})
  const freezeControl = calculateFreezeControl(candidate.metrics, assumptions)
  const armourBreak = calculateArmyArmourBreak(candidate.units, 1, assumptions, {})
  const capacity = calculateArmyCapacity(candidate.units, 1, assumptions, {}, snapshot.resources.extraShield ?? 0)
  const firstFreeze = freezeControl.singleTarget.firstFreeze
  const packFirstFreeze = freezeControl.multipleMobs.firstFreeze
  const key = allocationKey(candidate.allocations)
  const matched = result.rows.findIndex(row => allocationKey(row.candidate.allocations) === key)
  const top = result.rows[0], damage = candidate.metrics.damage
  const topPackFirstFreeze = top?.freezeControl?.multipleMobs?.firstFreeze
  const vsTop: CustomArmyVsTop | null = top ? {
    bossDpsDelta: damage.singleTarget - top.candidate.metrics.damage.singleTarget, bossDpsPercent: percentChange(damage.singleTarget, top.candidate.metrics.damage.singleTarget),
    packDpsDelta: damage.multipleMobs - top.candidate.metrics.damage.multipleMobs, packDpsPercent: percentChange(damage.multipleMobs, top.candidate.metrics.damage.multipleMobs),
    averageDpsDelta: damage.averageDps - top.candidate.metrics.damage.averageDps, averageDpsPercent: percentChange(damage.averageDps, top.candidate.metrics.damage.averageDps),
    fitDelta: scores.fitScore - top.fitScore,
    spareSpiritDelta: candidate.resources.spirit.remaining - top.candidate.resources.spirit.remaining,
    firstFreezeDelta: firstFreeze?.seconds != null && top.firstFreeze?.seconds != null ? firstFreeze.seconds - top.firstFreeze.seconds : null,
    packFirstFreezeDelta: packFirstFreeze?.seconds != null && topPackFirstFreeze?.seconds != null ? packFirstFreeze.seconds - topPackFirstFreeze.seconds : null,
    capacityDelta: capacity.available - top.capacity.available,
  } : null
  return {
    status: 'feasible' as const, candidate, reasons: [] as string[], messages: [] as string[], preview: null, ...scores,
    hitComponents, rawDamage: summarizeArmyHits(hitComponents, 'raw'), capacity, freezeControl, firstFreeze, armourBreak,
    unitBreakdowns: attributeMinions(snapshot, candidate, assumptions, hitComponents),
    breakpoints: nextSpiritBreakpoints(snapshot, candidate.allocations, candidate.resources.spirit.remaining),
    matchedRank: matched < 0 ? null : matched + 1, vsTop,
  }
}
export type CustomArmyComparison = ReturnType<typeof compareCustomArmy>
