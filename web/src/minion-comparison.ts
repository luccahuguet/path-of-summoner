import { calculateArmyCapacity, calculateArmyCapacityByUnit, calculateArmyHits, calculateArmyMetrics, calculateFreezeControl, campaignTarget, minionFiringUptime, scoreArmyMetrics, summarizeArmyHits, summarizeHitsByUnit, unitEnablesShock, validateFreezeCalibration } from './minion-budget.ts'
import type { ArmyMetricBound, ArmyScenario, ArmyScoreReference, DamageAssumptions, DamageMetric, FreezeCalibration, HitComponent } from './minion-budget.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './minion-muster.ts'
import type { MusterCandidate } from './minion-muster.ts'
import { defaultGemLevel, defaultGemQuality, isUndeadMinion, normalizeMinionPlanning } from './minion-planning.ts'
import type { PlanningJournal, PlanningOverrides, PlanningResearch, PlanningSnapshot } from './minion-planning.ts'
import { compareCodeUnits } from './minion-search.ts'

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
const compare = (a: RankedCandidate, b: RankedCandidate) => b.fitScore - a.fitScore || b.protectionScore - a.protectionScore || compareCodeUnits(a.candidate.id, b.candidate.id)

// The optional bound rejects only branches that cannot change this pass's answer.
// Producers ignoring it still replay the full exhaustive domain.
export function rankMinionCandidates(visit: (consume: (candidate: MusterCandidate) => void, canImprove: (upper: ArmyMetricBound) => boolean, reference?: ArmyScoreReference) => void, metric: DamageMetric = 'averageDps', includeSupportVariants = false, calibration: FreezeCalibration = {}) {
  if (typeof visit !== 'function') throw new Error('Candidate producer must be a function')
  if (!['averageDps', 'singleTarget', 'multipleMobs'].includes(metric)) throw new Error('Ranking metric must be averageDps, singleTarget, or multipleMobs')
  if (typeof includeSupportVariants !== 'boolean') throw new Error('Include support variants must be a boolean')
  validateFreezeCalibration(calibration)
  // Maximum DPS can shorten lifetime and reduce control. Ignore Life in bounds;
  // maximum Cold then bounds timeliness independently without pruning slower winners.
  const optimisticCalibration = { ...calibration, enemy_life: undefined }
  const compositionKey = (allocations: { group: string; count: number }[]) => JSON.stringify(allocations.map(a => [a.group, a.count]).sort())
  const key = (candidate: MusterCandidate) => includeSupportVariants ? candidate.id : compositionKey(candidate.allocations)
  const reference: ArmyScoreReference = { damage: 0, durability: 0, freezePressure: 0 }
  let evaluatedCandidates = 0, passes = 1
  visit(candidate => {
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
      evaluatedCandidates++
      const row = { candidate, ...scoreArmyMetrics(candidate.metrics, reference, metric, calibration) }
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
      const score = scoreArmyMetrics(upper, reference, metric, optimisticCalibration)
      // Equal-score branches may contain an earlier ID or canonical duplicate origin.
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
  suppliesMusterType: boolean
}
const metricKeys = ['singleTarget', 'multipleMobs', 'averageDps'] as const
const shares = (values: MetricValues[]) => values.map(value => Object.fromEntries(metricKeys.map(key => {
  const total = values.reduce((sum, v) => sum + v[key], 0)
  return [key, total > 0 ? value[key] / total : 0]
})) as MetricValues)

// Additive per-minion split of already computed army totals, aligned with candidate.allocations.
// Shock multiplies every hit, so each minion keeps its Shocked share and the enabling minion is only tagged.
export function attributeMinions(snapshot: Pick<PlanningSnapshot, 'groups'>, candidate: Pick<MusterCandidate, 'allocations' | 'units' | 'scenario'>, assumptions: DamageAssumptions, hits: HitComponent[]): MinionAttribution[] {
  const damage = summarizeHitsByUnit(hits, candidate.units), freeze = summarizeHitsByUnit(hits, candidate.units, 'mitigated', true)
  const capacity = calculateArmyCapacityByUnit(candidate.units, 1, assumptions, {})
  const damageShare = shares(damage), freezeShare = shares(freeze)
  // Dead-only armies fall back to full-count raw capacity so shares stay honest.
  const available = capacity.reduce((sum, c) => sum + c.available, 0), raw = capacity.reduce((sum, c) => sum + c.raw, 0)
  const muster = candidate.scenario.supportedGroups.length > 0
  return candidate.allocations.map((a, i) => {
    const group = snapshot.groups.find(g => g.id === a.group)
    if (!group) throw new Error(`Unknown minion group: ${a.group}`)
    return { group: a.group, name: candidate.units[i].name, damage: damage[i], damageShare: damageShare[i], freezePressure: freeze[i], freezeShare: freezeShare[i], capacity: capacity[i],
      capacityShare: available > 0 ? capacity[i].available / available : raw > 0 ? capacity[i].raw / raw : 0,
      enablesShock: unitEnablesShock(candidate.units[i], assumptions),
      suppliesMusterType: muster && isUndeadMinion(group.skill) && candidate.scenario.revivingTypes.includes(group.revivingType),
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
    ...(row.candidate.metrics.freezePressure[metric] > 0 ? [`Freeze ${sharePercent(attribution.freezeShare[metric])}`] : []),
    `${capacityKey === 'available' ? 'Available' : 'Raw'} capacity ${wholeNumber.format(attribution.capacity[capacityKey])} (${sharePercent(attribution.capacityShare)})`,
  ].join(' · ')
}
export const attributionTags = (attribution: MinionAttribution) => [...(attribution.enablesShock ? ['Enables assumed Shock'] : []), ...(attribution.suppliesMusterType ? ['Muster type'] : [])]
export const attributionLine = (row: AttributedRow, index: number, metric: DamageMetric) => [attributionSummary(row, index, metric), ...attributionTags(row.unitBreakdowns[index])].join(' · ')

export function prepareMinionComparison(journal: PlanningJournal, research: MinionComparisonResearch, options: MinionComparisonOptions = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Comparison options must be an object')
  for (const key of Object.keys(options)) if (!['metric', 'case', 'includeSupportVariants', 'overrides', 'damageOverrides'].includes(key)) throw new Error(`Unsupported comparison option: ${key}`)
  const includeSupportVariants = options.includeSupportVariants ?? false
  if (options.includeSupportVariants !== undefined && typeof options.includeSupportVariants !== 'boolean') throw new Error('Include support variants must be a boolean')
  const metric = options.metric === undefined ? 'averageDps' : options.metric, selectedCase = options.case === undefined ? 'default' : options.case
  if (!['averageDps', 'singleTarget', 'multipleMobs'].includes(metric)) throw new Error('Ranking metric must be averageDps, singleTarget, or multipleMobs')
  if (typeof selectedCase !== 'string' || !Object.hasOwn(comparisonCaseLabels, selectedCase)) throw new Error(`Case must be ${Object.keys(comparisonCaseLabels).join(', ')}`)
  const suppliedDamage = options.damageOverrides === undefined ? {} : options.damageOverrides
  if (!suppliedDamage || typeof suppliedDamage !== 'object' || Array.isArray(suppliedDamage)) throw new Error('Damage overrides must be an object')
  const fields = ['uptime_basis', 'added_attack_cold', 'spectre_effective_level', 'warrior_effective_level', 'arsonist_effective_level', 'warrior_attack_uptime', 'ranged_firing_uptime', 'lightning_firing_uptime', 'shock_uptime', 'pack_targets', 'pack_formation', 'pack_radius_metres', 'unknown_pack_coverage', 'pierce_followthrough', 'freeze_threshold', 'freeze_window', 'enemy_cold_resistance', 'enemy_fire_resistance', 'enemy_lightning_resistance', 'enemy_armour', 'enemy_level', 'enemy_life']
  for (const [key, value] of Object.entries(suppliedDamage)) {
    if (!fields.includes(key)) throw new Error(`Unsupported damage override: ${key}`)
    if (value !== undefined && key.endsWith('_effective_level') && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)) throw new Error(`Damage override ${key} must be a positive integer`)
  }
  const damage = Object.fromEntries(Object.entries(suppliedDamage).filter(([, value]) => value !== undefined)) as Partial<DamageAssumptions>
  const inputs = selectedCase === 'conservative' ? research.conservative_scenario : selectedCase === 'reducedUptime' ? research.reduced_uptime_scenario : selectedCase === 'rangedDowntime' ? research.ranged_downtime_scenario : selectedCase === 'equalUptime' ? research.equal_uptime_scenario : null
  if (selectedCase !== 'default' && !inputs) throw new Error(`Missing scenario: ${selectedCase}`)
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
  const midpoint = gem < requirements.length ? Math.round((Math.max(1, requirements[gem - 1]) + requirements[gem] - 1) / 2) : null
  const inferredLevel = midpoint !== null && midpoint >= 1 && midpoint <= 85 ? midpoint : null
  const suppliedLevel = overrides.target?.level ?? damage.enemy_level
  const assumedLevel = suppliedLevel === undefined && inferredLevel === null
  const level = suppliedLevel ?? inferredLevel ?? 80
  // Old Cold-only files explicitly retain unmitigated assumptions for missing defenses.
  const legacyTarget = combat.enemy_cold_resistance !== undefined && !Object.keys(targetInputs).some(key => !['freeze_threshold', 'life'].includes(key)) && !['enemy_level', 'enemy_armour', 'enemy_fire_resistance', 'enemy_lightning_resistance'].some(key => Object.hasOwn(damage, key))
  const targetDefaults = {
    ...(legacyTarget ? { enemy_armour: 0 } : campaignTarget(level)),
    enemy_cold_resistance: legacyTarget ? 0 : 30,
    enemy_fire_resistance: legacyTarget ? 0 : 30,
    enemy_lightning_resistance: legacyTarget ? 0 : 30,
  }
  const targetOverrides = Object.fromEntries(Object.entries(targetInputs).map(([key, value]) => [key === 'freeze_threshold' ? key : `enemy_${key}`, value]))
  const assumptions = { uptime_basis: 'conditional' as const, ...research.damage_assumptions, ...targetDefaults, ...combat, ...damage, ...targetOverrides, frost_mage_quality: quality, bind_spectre_quality: quality }
  Object.assign(assumptions, inputs?.damage_overrides)
  assumptions.frost_mage_quality = assumptions.bind_spectre_quality = quality
  calculateArmyHits([], 1, assumptions, {})
  const groups = { ...overrides.groups }
  let changed = false
  for (const skill of research.planning_catalog.skills) {
    const levelKey = skill.species ? 'spectre_effective_level' : skill.id === 'warrior' ? 'warrior_effective_level' : skill.id === 'arsonist' ? 'arsonist_effective_level' : null
    if (!levelKey) continue
    const value = inputs?.damage_overrides[levelKey] ?? (groups[skill.id]?.effective_level === undefined && options.overrides?.effective_level === undefined && options.overrides?.gem_level_bonus === undefined ? damage[levelKey] : undefined)
    if (value !== undefined) { groups[skill.id] = { ...groups[skill.id], effective_level: value }; changed = true }
  }
  if (changed) snapshot = normalizeMinionPlanning(journal, research, { ...overrides, groups })
  for (const group of snapshot.eligibleGroups) if (group.inputs.summoned.value !== false && (group.skill.grant !== 'ascendancy' || group.inputs.summoned.value === true)) minionFiringUptime(group.skill.profiles[0], assumptions, group.inputs.presence.value!)
  // A source for a default is not evidence for a user's replacement value.
  const assumptionEvidence = { ...snapshot.assumptionEvidence }
  for (const [key, value] of Object.entries(targetDefaults)) {
    assumptionEvidence[key] = { value, source: key === 'enemy_level' && assumedLevel ? 'Default target assumption' : snapshot.catalog.source.files[key === 'enemy_level' ? 'skill_requirements' : key.endsWith('_resistance') ? 'target_config' : 'misc'], patch: snapshot.catalog.source.game_patch, confidence: 'low',
      note: legacyTarget ? 'Legacy Cold-only target: missing defenses are explicitly unmitigated assumptions, not verified zero defenses.' : key.endsWith('_resistance') ? 'Generic standard-boss model: fixed 30% effective elemental resistance, not a universal campaign monster stat.' : key === 'enemy_level' ? assumedLevel ? 'Assumed enemy level 80 because progression has no supported requirement-band estimate. Not measured or inferred progression. Supply Enemy level to override.' : 'Estimated from the midpoint of the common engraving-level requirement band. Delayed upgrades can invalidate this progression proxy.' : key === 'freeze_threshold' ? 'Generic campaign Unique assumption: level-based Poise × 6, excluding map/named modifiers. Not verified for a particular boss.' : 'Generic level-based monster armour. Not verified for a particular boss.' }
  }
  for (const key of [...Object.keys(combat), ...Object.keys(damage)]) {
    assumptionEvidence[key] = { value: assumptions[key as keyof DamageAssumptions], source: 'Planning / caller override', patch: snapshot.catalog.source.game_patch, confidence: 'low', note: 'User-selected modeling input. Not measured combat behavior.' }
  }
  for (const key of Object.keys(inputs?.damage_overrides ?? {})) {
    if (key.endsWith('_quality')) continue
    assumptionEvidence[key] = { value: assumptions[key as keyof DamageAssumptions], source: 'data/minions.yml', patch: snapshot.catalog.source.game_patch, confidence: 'low', note: inputs!.note }
  }
  for (const key of Object.keys(targetOverrides)) assumptionEvidence[key] = { value: assumptions[key as keyof DamageAssumptions], source: 'Planning target override', patch: snapshot.catalog.source.game_patch, confidence: 'low', note: 'User-selected target assumption. Not independently measured.' }
  assumptionEvidence.uptime_basis = { value: assumptions.uptime_basis, source: 'Declared firing basis', patch: snapshot.catalog.source.game_patch, confidence: 'low', note: (assumptions.uptime_basis === 'encounter' ? 'Whole-encounter firing already includes inability to act and is not multiplied by acting again.' : 'Firing is conditional on ability to act. Omitted basis declares an unmeasured assumption. Aggregate observations must explicitly choose encounter basis.') + ' Shock uptime remains a whole-encounter assumption, without presence correlation.' }
  const diagnostics = [...snapshot.diagnostics]
  if (assumedLevel && !legacyTarget) diagnostics.push({ scope: 'target', code: 'assumed-enemy-level',
    message: 'Using assumed enemy level 80 because this gem level has no supported progression estimate. Set Enemy level to match your area.',
  })
  if (assumptions.freeze_threshold === undefined) diagnostics.push({ scope: 'control', code: 'unknown-freeze-threshold', message: 'Freeze threshold is unknown. Timely control earns zero credit until calibrated.' })
  snapshot = { ...snapshot, assumptionEvidence, diagnostics }
  const target = { name: legacyTarget ? 'Legacy target assumptions' : 'Generic campaign boss (assumption)', level: legacyTarget ? null : level, levelSource: legacyTarget ? 'unknown' : suppliedLevel !== undefined ? 'supplied' : assumedLevel ? 'assumed default' : 'inferred from common gem level' }
  return { snapshot, assumptions, target, commonGemLevel: gem, gemLevelBonus: overrides.gem_level_bonus ?? 0, metric, case: selectedCase, includeSupportVariants }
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
  const { snapshot, assumptions, metric } = context
  const numericSupports = snapshot.catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
  // Excluded supports never fill spare slots. The search layer applies the same exclusions to ranking.
  const utility = snapshot.catalog.supports.filter(s => !numericSupports.includes(s.name) && !snapshot.resources.excludedSupports.includes(s.name)).sort((a, b) => a.name.localeCompare(b.name))
  const fullSupportSets = snapshot.resources.requireFullSupports
  // Full sets include utility before ranking. Partial sets rank numeric supports first.
  const visitSearch = createMusterRankingSearch(snapshot, assumptions, fullSupportSets ? undefined : numericSupports, metric, !context.includeSupportVariants, fullSupportSets, context.includeSupportVariants ? rankedRowLimit : undefined).batch
  let search!: ReturnType<typeof visitSearch>
  let pass = 0
  let prunedBranches = 0
  const ranked = rankMinionCandidates((consume, canImprove, reference) => {
    const stage = ++pass === 1 ? 'searching' : 'ranking'
    completedCandidates = 0
    report((pass - 1) / 2, stage, true)
    search = visitSearch(candidate => {
      completedCandidates++
      consume(candidate)
    }, onProgress ? value => report((pass - 1 + value) / 2, stage) : undefined, canImprove, pass === 1 ? metric : undefined, reference)
    prunedBranches += search.statistics.prunedBranches
    report(pass / 2, stage, true)
  }, metric, context.includeSupportVariants, assumptions)
  const rows = ranked.rows.map(row => {
    let candidate = row.candidate
    const numericMetrics = JSON.stringify(candidate.metrics)
    const choices = candidate.allocations.flatMap((a, index) => {
      const slots = snapshot.groups.find(g => g.id === a.group)!.inputs.supportSockets.value!
      if (a.supports.length >= slots) return []
      const freezePressure = calculateArmyMetrics([candidate.units[index]], 1, assumptions, {}).freezePressure.singleTarget
      return utility.filter(s => s.compatible_groups.includes(a.group) && (s.name !== 'Deep Freeze' || freezePressure > 0)).map(support => ({ group: a.group, support }))
    }).sort((a, b) => a.group.localeCompare(b.group) || a.support.name.localeCompare(b.support.name))
    // ponytail: deterministic utility fill; model utility benefits before optimizing their allocation.
    for (const { group, support } of choices) {
      const slots = snapshot.groups.find(g => g.id === group)!.inputs.supportSockets.value!
      if (candidate.allocations.find(a => a.group === group)!.supports.length >= slots) continue
      const proposal = evaluateMusterCandidate(snapshot, assumptions, candidate.allocations.map(a => a.group === group ? { ...a, supports: [...a.supports, support.name] } : a))
      if (proposal.candidate && JSON.stringify(proposal.candidate.metrics) === numericMetrics) {
        candidate = proposal.candidate
      }
    }
    const utilitySupports = candidate.allocations.flatMap(a => utility.filter(s => a.supports.includes(s.name)).map(s => ({ group: a.group, name: s.name, effects: [...s.unscored_effects] })))
    const hitComponents = calculateArmyHits(candidate.units, 1, assumptions, {})
    const freezeControl = calculateFreezeControl(candidate.metrics, assumptions)
    const unitBreakdowns = attributeMinions(snapshot, candidate, assumptions, hitComponents)
    return { ...row, candidate, utilitySupports, hitComponents, unitBreakdowns, rawDamage: summarizeArmyHits(hitComponents, 'raw'), capacity: calculateArmyCapacity(candidate.units, 1, assumptions, {}), freezeControl, firstFreeze: freezeControl.singleTarget.firstFreeze }
  })
  const diagnostics = [...new Map([...search.diagnostics, ...search.scenarios[0].diagnostics].map(d => [JSON.stringify(d), d])).values()]
  report(1, 'complete', true)
  return { ...context, rows, reference: ranked.reference, diagnostics, scenarios: search.scenarios, completion: search.completion,
    statistics: { ...search.statistics, ...ranked.statistics, prunedBranches, elapsedMs: performance.now() - started },
  }
}
