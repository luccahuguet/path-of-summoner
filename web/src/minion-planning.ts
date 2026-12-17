import {
  armourBreakHorizonRange,
  ascendancyBaseClasses,
  ascendancyCatalog,
  ascendancyCatalogById,
  ascendancyClasses,
  ascendancyClassLabels,
  ascendancyProvenanceNote,
  ascendancyProvenanceNoteFor,
  ascendancyTreePatch,
  ascendancyTreeSourceUrl,
  blackenedHeartMagnitudePer100Mana,
  calculateArmy,
  combineIncreasedDamagePercent,
  combineIncreasedMinionLifePercent,
  disciplineExtraShield,
  disciplineLevelRange,
  effectiveGemLevelWithSupports,
  formatAscendancyBadge,
  formatAscendancyNodeBadge,
  formatAscendancyScoredSummary,
  formatAscendancySummary,
  getAscendancyMeta,
  hasMinionMastery,
  hasNoModeledHits,
  isAscendancyClass,
  isRageMode,
  infernalistAlreadyModeledNodes,
  infernalistNodeKeys,
  infernalistNodes,
  infernalistScoredNodeKeys,
  infernalistUnscoredNodeKeys,
  lichAscendancyProvenanceNote,
  lichMaxManaLimit,
  lichNodeKeys,
  lichNodes,
  lichNumericKeys,
  lichScoredNodeKeys,
  lichUnscoredNodeKeys,
  maxEffectiveGemLevel,
  minionActionTiming,
  minionImpactRadius,
  minionSnapshotCommit,
  normalizeMapModifiers as validateMapModifiers,
  normalizeMinionPresence,
  pobGainAsExtraSourceUrl,
  pobUnholyMightSourceUrl,
  resolveAscendancy,
  unholyMightBaseGainPercent,
  unscoredAscendancyNotes,
  validateAscendancy,
  validateSceptreMods,
} from './minion-budget.ts'
import type { AscendancyBaseClassGroup, AscendancyCatalogEntry, AscendancyClass, AscendancyModelingStatus, AscendancyOverrides, AssumptionEvidence, BaseClassId, DamageAssumptions, InfernalistAscendancyOverrides, InfernalistNodeKey, LichAscendancyOverrides, LichNodeKey, MapModifiers, MinionPresence, ResolvedAscendancy, SceptreMods, UnmodeledAscendancyClass, UnmodeledAscendancyOverrides } from './minion-budget.ts'
export {
  ascendancyBaseClasses,
  ascendancyCatalog,
  ascendancyCatalogById,
  ascendancyClasses,
  ascendancyClassLabels,
  ascendancyProvenanceNote,
  ascendancyProvenanceNoteFor,
  ascendancyTreePatch,
  ascendancyTreeSourceUrl,
  blackenedHeartMagnitudePer100Mana,
  combineIncreasedDamagePercent,
  combineIncreasedMinionLifePercent,
  formatAscendancyBadge,
  formatAscendancyNodeBadge,
  formatAscendancyScoredSummary,
  formatAscendancySummary,
  getAscendancyMeta,
  infernalistAlreadyModeledNodes,
  infernalistNodeKeys,
  infernalistNodes,
  infernalistScoredNodeKeys,
  infernalistUnscoredNodeKeys,
  isAscendancyClass,
  lichAscendancyProvenanceNote,
  lichMaxManaLimit,
  lichNodeKeys,
  lichNodes,
  lichNumericKeys,
  lichScoredNodeKeys,
  lichUnscoredNodeKeys,
  pobGainAsExtraSourceUrl,
  pobUnholyMightSourceUrl,
  resolveAscendancy,
  unholyMightBaseGainPercent,
  unscoredAscendancyNotes,
}
export type { AscendancyBaseClassGroup, AscendancyCatalogEntry, AscendancyClass, AscendancyModelingStatus, AscendancyOverrides, BaseClassId, InfernalistAscendancyOverrides, InfernalistNodeKey, LichAscendancyOverrides, LichNodeKey, ResolvedAscendancy, UnmodeledAscendancyClass, UnmodeledAscendancyOverrides }
import { isBossPresetId, type BossPresetId } from './boss-presets.ts'
import { deliveryFields, type MinionDelivery } from './minion-delivery.ts'
import { canonicalUniqueIds, findUniqueSceptreConflict, isUniqueItemId, normalizeUniqueIds, type UniqueItemId } from './unique-items.ts'
export { canonicalUniqueIds, normalizeUniqueIds }
export type { UniqueItemId }

export type Attribute = 'strength' | 'dexterity' | 'intelligence'
export const supportAttributes = ['strength', 'dexterity', 'intelligence'] as const
export const attributeLabels: Record<Attribute, string> = { strength: 'Strength', dexterity: 'Dexterity', intelligence: 'Intelligence' }
export const attributeShortLabels: Record<Attribute, string> = { strength: 'Str', dexterity: 'Dex', intelligence: 'Int' }
export function supportWikiSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
export type AttributeLimits = Partial<Record<Attribute, number>>
export type AttributeLimitTuple = readonly [number | null, number | null, number | null]
export type AttributeCostTuple = readonly [number, number, number]
export const attributeIndex = (attribute: Attribute): 0 | 1 | 2 => attribute === 'strength' ? 0 : attribute === 'dexterity' ? 1 : 2
type Coverage = 'scored' | 'none' | 'unscored'
type Metrics = Record<'damage' | 'freeze' | 'durability', Coverage>
export interface SpectreBindLocation {
  act: 1 | 2 | 3 | 4 | 5 | 6 | null
  area: string
  note?: string | null
  source: string
  secondary_source?: string
  confidence: 'high' | 'medium' | 'low'
}

export function formatSpectreBindLocation(location: SpectreBindLocation | null | undefined): string | null {
  if (location == null) return null
  const place = location.act === null ? location.area : `Act ${location.act} · ${location.area}`
  const note = location.note
  return `Bind in ${place}${note ? ` (${note})` : ''}`
}

export interface PlanningCatalog {
  version: 1
  source: { commit: string; game_patch: string; files: Record<string, string> }
  skill_requirements: { character_levels: number[]; intelligence: number[] }
  limits: string[]
  skills: {
    id: string; name: string; gem: string; species: string | null; reviving_type: string
    profiles: string[]; tags: string[]; grant: 'sceptre' | 'ascendancy' | null
    min_cut_level: number | null; max_count: number; model_levels: [number, number] | null
    default_included?: boolean
    disabled_reason?: string | null
    bind_location?: SpectreBindLocation | null
    pack?: { sizes: number[]; quality_per_actor?: number | null }
    reservation: { scope: 'undead' | 'none'; levels: [number, number] | null; costs: number[] | null; constant: [number, number] | null; source: string; evidence?: AssumptionEvidence }
    coverage: Metrics; quality_coverage: Metrics; source: string; delivery: MinionDelivery
    // Optional short public context note resolved from data/minions.yml (anchored in REFERENCES.md).
    context_tip?: string
    // Sourced per-hit Poison for every modeled hit of this skill (REFERENCES.md#poison). Absent means no Poison.
    poison?: { chance: number; duration_seconds?: number; magnitude?: number; source: string; confidence: 'high' | 'medium' | 'low'; note: string }
  }[]
  supports: {
    name: string; aliases: string[]; tier: number; attribute: Attribute; attribute_cost: number
    family: string; compatible_groups: string[]; requires: string[]; excludes: string[]
    model_exclusion_group: string | null; coverage: Metrics; unscored_effects: string[]
    context: 'muster' | null; source: string
  }[]
}

interface SkillObservation {
  unlocked?: boolean; summoned?: boolean | null
  base_level?: number | null; effective_level?: number | null; quality?: number | null
}
export interface PlanningJournal {
  character: { level?: number | null; spirit: number | null; strength?: number | null; dexterity?: number | null; intelligence?: number | null }
  reservation: { bones_of_ullr_efficiency_percent: number }
  equipment?: Record<string, { granted_skill?: string }>
  current_minions: { free_warriors_from_sceptre: number; warrior_effective_level?: number | null; skeletal_frost_mages: SkillObservation }
  skills: {
    bind_spectre: SkillObservation & { bound_monster?: string | null }
    infernal_hound: SkillObservation
    skeletal_reaver?: SkillObservation
  }
}
export function createDefaultPlanningJournal(): PlanningJournal {
  return {
    character: { spirit: 100 },
    reservation: { bones_of_ullr_efficiency_percent: 0 },
    equipment: { sceptre: { granted_skill: 'Level 7 Skeletal Warrior Minion' } },
    current_minions: { free_warriors_from_sceptre: 0, warrior_effective_level: null, skeletal_frost_mages: {} },
    skills: {
      bind_spectre: { unlocked: true },
      infernal_hound: { unlocked: false, summoned: false },
      skeletal_reaver: { unlocked: true },
    },
  }
}
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}
export const defaultPublicJournal: PlanningJournal = deepFreeze(createDefaultPlanningJournal())
export interface PlanningResearch {
  planning_catalog: PlanningCatalog
  damage_assumptions: DamageAssumptions
  assumption_evidence: Record<string, AssumptionEvidence>
  model_assumptions: Record<string, AssumptionEvidence & { value: unknown }>
}
export type SupportGemLevel = 1 | 2 | 3 | 4 | 5
export const supportGemLevels = [1, 2, 3, 4, 5] as const
export type SupportGemLevelCount = number | 'unlimited'
export type SupportGemsByLevel = Partial<Record<SupportGemLevel, SupportGemLevelCount>>
export type SupportGemInventory = readonly [number, number, number, number, number]
export const isUnlimitedSupportCount = (value: unknown): value is 'unlimited' => value === 'unlimited'
export type SkillGemLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20
export const skillGemLevels = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const
export type SkillGemLevelCount = number | 'unlimited'
export type SkillGemsByLevel = Partial<Record<SkillGemLevel, SkillGemLevelCount>>
export type SkillGemInventory = readonly number[]
export const isUnlimitedSkillCount = (value: unknown): value is 'unlimited' => value === 'unlimited'

export const progressionStageIds = ['early-campaign', 'late-campaign', 'early-maps', 'endgame'] as const
export type ProgressionStage = typeof progressionStageIds[number]
export const defaultProgressionStage: ProgressionStage = 'early-campaign'

export interface ProgressionStagePreset {
  readonly id: ProgressionStage
  readonly label: string
  readonly shortHint: string
  readonly effective_level: number
  readonly gem_level_bonus: number
  readonly spirit: number
  readonly free_warriors_from_sceptre: number
  readonly assumptionSummary: string
}

// Editable starting modeling assumptions (REFERENCES.md#step-0-progression-stage-presets).
// Pure preset metadata: calculateArmy and search scoring never read stage or add hidden modifiers.
export const progressionStages: readonly ProgressionStagePreset[] = Object.freeze([
  Object.freeze({
    id: 'early-campaign',
    label: 'Early campaign',
    shortHint: 'Lv 7 · +1 · 220 Spirit',
    effective_level: 7,
    gem_level_bonus: 1,
    spirit: 220,
    free_warriors_from_sceptre: 2,
    assumptionSummary: 'Lv 7, +1 minion level, 220 Spirit, Rattling Sceptre (2 free Warriors)',
  }),
  Object.freeze({
    id: 'late-campaign',
    label: 'Late campaign',
    shortHint: 'Lv 13 · +3 · 320 Spirit',
    effective_level: 13,
    gem_level_bonus: 3,
    spirit: 320,
    free_warriors_from_sceptre: 2,
    assumptionSummary: 'Lv 13, +3 minion levels, 320 Spirit, Rattling Sceptre (2 free Warriors)',
  }),
  Object.freeze({
    id: 'early-maps',
    label: 'Early maps',
    shortHint: 'Lv 15 · +5 · 380 Spirit',
    effective_level: 15,
    gem_level_bonus: 5,
    spirit: 380,
    free_warriors_from_sceptre: 2,
    assumptionSummary: 'Lv 15, +5 minion levels, 380 Spirit, Rattling Sceptre (2 free Warriors)',
  }),
  Object.freeze({
    id: 'endgame',
    label: 'Endgame',
    shortHint: 'Lv 19 · +8 · 440 Spirit',
    effective_level: 19,
    gem_level_bonus: 8,
    spirit: 440,
    free_warriors_from_sceptre: 2,
    assumptionSummary: 'Lv 19, +8 minion levels, 440 Spirit, Rattling Sceptre (2 free Warriors)',
  }),
])

export const progressionStageById: Readonly<Record<ProgressionStage, ProgressionStagePreset>> = Object.freeze(
  Object.fromEntries(progressionStages.map(stage => [stage.id, stage])) as Record<ProgressionStage, ProgressionStagePreset>,
)

export const isProgressionStage = (value: unknown): value is ProgressionStage =>
  typeof value === 'string' && Object.hasOwn(progressionStageById, value)

export function getProgressionStage(id: ProgressionStage): ProgressionStagePreset {
  return progressionStageById[id]
}

export function validateProgressionStage(value: unknown): ProgressionStage | undefined {
  if (value === undefined) return undefined
  ensure(isProgressionStage(value), `Unknown progression stage: ${String(value)}`)
  return value
}

export function normalizeProgressionStage(value: unknown): ProgressionStage | null {
  return validateProgressionStage(value) ?? null
}

export function canonicalProgressionStage(value: ProgressionStage | undefined): ProgressionStage | undefined {
  return validateProgressionStage(value)
}

export function matchesProgressionStagePreset(
  stage: ProgressionStage,
  inputs: Pick<PlanningOverrides, 'effective_level' | 'gem_level_bonus' | 'spirit' | 'free_warriors_from_sceptre' | 'discipline_level'> & { uniques?: readonly string[] },
): boolean {
  const preset = progressionStageById[stage]
  const hasSceptreConflict = Boolean(findUniqueSceptreConflict((inputs.uniques ?? []).filter(isUniqueItemId)))
  const expectedFreeWarriors = hasSceptreConflict ? 0 : preset.free_warriors_from_sceptre
  return (inputs.effective_level ?? defaultGemLevel) === preset.effective_level
    && (inputs.gem_level_bonus ?? 0) === preset.gem_level_bonus
    && inputs.spirit === preset.spirit
    && inputs.free_warriors_from_sceptre === expectedFreeWarriors
    && inputs.discipline_level === undefined
}

export function applyProgressionStageOverrides<T extends PlanningOverrides>(
  current: T,
  stage: ProgressionStage,
  options?: { omitDefaultStage?: boolean },
): T {
  const preset = progressionStageById[stage]
  const { discipline_level: _disc, stage: _prevStage, ...rest } = current
  const hasSceptreConflict = Boolean(findUniqueSceptreConflict((current.uniques ?? []).filter(isUniqueItemId)))
  return {
    ...rest,
    ...(options?.omitDefaultStage && stage === defaultProgressionStage ? {} : { stage }),
    effective_level: preset.effective_level,
    gem_level_bonus: preset.gem_level_bonus,
    spirit: preset.spirit,
    free_warriors_from_sceptre: hasSceptreConflict ? 0 : preset.free_warriors_from_sceptre,
  } as T
}

export function formatProgressionStageSummary(stage: ProgressionStage, customized = false): string {
  const preset = progressionStageById[stage]
  return `${preset.label}${customized ? ' (edited)' : ''} (${preset.assumptionSummary})`
}

export interface PlanningOverrides {
  stage?: ProgressionStage // Editable starting-assumption preset provenance only. Never read by calculateArmy or search scoring.
  spirit?: number
  free_warriors_from_sceptre?: number
  discipline_level?: number
  sceptre_mods?: SceptreMods
  ascendancy?: AscendancyOverrides
  map_mods?: MapModifiers
  uniques?: string[] // Preset provenance metadata only. Picking a unique fills editable inputs above; calculateArmy never double-counts uniques.
  support_sockets?: number
  max_support_gems?: number
  support_gems_by_level?: SupportGemsByLevel
  skill_gems_by_level?: SkillGemsByLevel
  require_full_supports?: boolean
  loyal_pack?: boolean
  effective_level?: number // Common engraving level before bonuses, also the default combat level.
  gem_level_bonus?: number
  warrior_follows_common_level?: boolean
  warrior_sceptre_level?: number // Sceptre's printed Skeletal Warrior level before gem_level_bonus.
  quality?: number
  bones_of_ullr_efficiency_percent?: number
  reservation_efficiency?: { passives?: number[]; custom?: CustomReservationModifier[] }
  combat?: Partial<Pick<DamageAssumptions, 'uptime_basis' | 'warrior_attack_uptime' | 'ranged_firing_uptime' | 'lightning_firing_uptime' | 'shock_uptime' | 'ice_armour_uptime' | 'armour_break_uptime' | 'armour_break_horizon_seconds' | 'rage_mode' | 'pack_targets' | 'pack_formation' | 'pack_radius_metres' | 'unknown_pack_coverage' | 'pierce_followthrough' | 'freeze_threshold' | 'enemy_cold_resistance' | 'freeze_window'>>
  target?: { boss_preset?: BossPresetId; level?: number; armour?: number; cold_resistance?: number; fire_resistance?: number; lightning_resistance?: number; chaos_resistance?: number; freeze_threshold?: number; life?: number }
  attributes?: AttributeLimits // Optional cumulative support attribute limits (Str/Dex/Int), blank by default.
  groups?: Record<string, {
    base_level?: number; effective_level?: number; quality?: number; unlocked?: boolean; summoned?: boolean // Group quality is accepted for older files; ignored.
    support_sockets?: number
    base_spirit?: [number, number]
    presence?: Partial<MinionPresence> & { evidence?: AssumptionEvidence }
  }>
  purchases?: Record<string, number> // Legacy planning files only; ignored.
  required_groups?: string[] // Pinned skill IDs: every ranked lineup includes each at least once.
  excluded_supports?: string[] // Support names the search may never use.
}
export const reservationScopeLabels = { minion: 'All modeled minion skills', undead: 'Skills creating undead minions', companion: 'Companion skills', group: 'Selected skill' }
export interface CustomReservationModifier {
  id: string; name: string; percent: number; scope: keyof typeof reservationScopeLabels
  group?: string
  node_id?: number // Import adapters match node identity, never labels.
}
interface ReservationModifier extends CustomReservationModifier { source: string; evidence?: AssumptionEvidence }
export const orderReservationModifiers = (modifiers: ReservationModifier[]) => [...modifiers].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const reservationTreeSource = 'https://github.com/grindinggear/poe2-skilltree-export/blob/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json'
export const reservationTreePatch = '1.0.0 skill tree export (tag 1.0.0, 73854d1d34)'
export type ReservationPassiveKind = 'notable' | 'small'
export interface ReservationPassivePreset {
  readonly node_id: number
  readonly name: string
  readonly shortLabel: string
  readonly kind: ReservationPassiveKind
  readonly percent: number
  readonly scope: 'minion' | 'companion'
}
export const reservationPassives: readonly ReservationPassivePreset[] = [
  { node_id: 33240, name: 'Lord of Horrors', shortLabel: 'Lord of Horrors', kind: 'notable', percent: 12, scope: 'minion' },
  { node_id: 10315, name: 'Easy Going', shortLabel: 'Easy Going', kind: 'notable', percent: 25, scope: 'companion' },
  { node_id: 41753, name: 'Evocational Practitioner', shortLabel: 'Evocational Practitioner', kind: 'notable', percent: 5, scope: 'minion' },
  { node_id: 2745, name: 'The Noble Wolf', shortLabel: 'The Noble Wolf', kind: 'notable', percent: 5, scope: 'minion' },
  { node_id: 46171, name: 'Spirit Reservation Efficiency (46171)', shortLabel: 'Spirit Reservation Efficiency (46171)', kind: 'small', percent: 2, scope: 'minion' },
  { node_id: 49107, name: 'Spirit Reservation Efficiency (49107)', shortLabel: 'Spirit Reservation Efficiency (49107)', kind: 'small', percent: 2, scope: 'minion' },
  { node_id: 54562, name: 'Spirit Reservation Efficiency (54562)', shortLabel: 'Spirit Reservation Efficiency (54562)', kind: 'small', percent: 2, scope: 'minion' },
  { node_id: 44699, name: 'Companion Reservation (44699)', shortLabel: 'Companion Reservation (44699)', kind: 'small', percent: 8, scope: 'companion' },
] as const
export const retiredReservationPassives = [
  { node_id: 52971, name: 'The Soul Meridian', reason: 'Changed in Content Update 1.0.0 to non-Minion Skills only, so it gives modeled minions 0%.' },
] as const
export const isKnownReservationPassive = (id: number) =>
  reservationPassives.some(p => p.node_id === id) || retiredReservationPassives.some(p => p.node_id === id)
export const reservationScopeLabel = (modifier: CustomReservationModifier) => modifier.scope === 'group' ? modifier.group ?? 'Select a skill' : reservationScopeLabels[modifier.scope]
export const reservationModifierText = (modifier: CustomReservationModifier) => `${modifier.name}: ${Number.isFinite(modifier.percent) ? `${modifier.percent}%` : 'Invalid percentage'} ${modifier.scope === 'undead' ? 'undead reservation efficiency' : `reservation efficiency · ${reservationScopeLabel(modifier)}`}`
export const isUndeadMinion = (skill: Pick<PlanningCatalog['skills'][number], 'tags'>) => skill.tags.includes('undead')
// Verified 1.0.0 Uncut Skill Gem skills (8 skill types, one Lv7+ gem per distinct Bind Spectre species).
// Excludes Uncut Spirit Gems (Wolf Pack, Rhoa Companion, Ravenous Swarm) and granted skills (sceptre Warrior, Ascendancy Hound).
export const usesUncutSkillGem = (skill: Pick<PlanningCatalog['skills'][number], 'grant' | 'min_cut_level' | 'tags'>) =>
  skill.grant === null && skill.min_cut_level !== null && !skill.tags.includes('companion') && !skill.tags.includes('buff')
export const appliesReservation = (skill: Pick<PlanningCatalog['skills'][number], 'id' | 'tags' | 'reservation'>, modifier: CustomReservationModifier) =>
  modifier.scope === 'minion' ? skill.tags.includes('minion') : modifier.scope === 'undead' ? skill.reservation.scope === 'undead' : modifier.scope === 'companion' ? skill.tags.includes('companion') : modifier.scope === 'group' && modifier.group === skill.id

export function reservationEfficiency(skill: Pick<PlanningCatalog['skills'][number], 'id' | 'tags' | 'reservation'>, modifiers: ReservationModifier[]) {
  let total = 0
  // Stable source order keeps fractional addition and candidate ties independent of row order.
  for (const modifier of orderReservationModifiers(modifiers)) {
    ensure(typeof modifier.percent === 'number' && Number.isFinite(modifier.percent) && Object.hasOwn(reservationScopeLabels, modifier.scope), 'Invalid reservation efficiency modifier')
    if (appliesReservation(skill, modifier)) total += modifier.percent
  }
  ensure(Number.isFinite(total) && total > -100, `Reservation efficiency for ${skill.id} must be finite and greater than -100%`)
  return total
}

export function reservationSummary(snapshot: PlanningSnapshot) {
  return snapshot.resources.reservationModifiers.map(modifier => {
    const enabled = snapshot.eligibleGroups.filter(g => g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true) && appliesReservation(g.skill, modifier))
    const feedback = !enabled.length ? ' · No enabled skills in scope' : enabled.every(g => g.inputs.baseSpirit.value?.[1] === 0) ? ' · Enabled skills have no Spirit cost' : ''
    return `${reservationModifierText(modifier)}${feedback}`
  })
}
export function reservationGroupSummary(snapshot: PlanningSnapshot, group: PlanningSnapshot['groups'][number], skillGemLevel?: number, supports?: readonly string[]) {
  const efficiency = reservationEfficiency(group.skill, snapshot.resources.reservationModifiers)
  const base = baseSpiritForSkillGem(group, skillGemLevel, snapshot.resources.gemLevelBonus, supports)
  const cost = base && calculateArmy([{ name: group.skill.name, count: 1, base_spirit: base, role: 'Reservation summary' }], efficiency)
  return `${group.skill.name}: ${efficiency}% applicable efficiency · ${cost ? cost.min === cost.max ? cost.max : `${cost.min}–${cost.max}` : 'unknown'} Spirit per paid ${group.skill.pack ? 'pack' : 'allocation'}`
}
export type PlanningGroup = PlanningSnapshot['groups'][number]
const spiritRange = (min: number, max: number) => min === max ? `${max}` : `${min}–${max}`
// Live per-skill readout. Matches search: one calculateArmy row per paid allocation and max cost bounds the count.
export function groupSpiritAffordability(snapshot: PlanningSnapshot, group: PlanningGroup, modifiers = snapshot.resources.reservationModifiers, skillGemLevel?: number, supports?: readonly string[]) {
  const efficiency = reservationEfficiency(group.skill, modifiers)
  const base = baseSpiritForSkillGem(group, skillGemLevel, snapshot.resources.gemLevelBonus, supports)
  const freeCount = group.freeCount
  if (base === null) return { minCost: null, maxCost: null, freeCount, maxAffordable: null, efficiency }
  const { min: minCost, max: maxCost } = calculateArmy([{ name: group.skill.name, count: 1, base_spirit: base, role: 'Affordability' }], efficiency)
  const spirit = snapshot.resources.spirit.value
  const maxAffordable = maxCost === 0 ? group.skill.max_count : spirit === null ? null : Math.min(group.skill.max_count, freeCount + Math.floor(spirit / maxCost))
  return { minCost, maxCost, freeCount, maxAffordable, efficiency }
}
export function formatGroupSpiritBadge(snapshot: PlanningSnapshot, group: PlanningGroup) {
  const { minCost, maxCost, freeCount, maxAffordable } = groupSpiritAffordability(snapshot, group)
  if (maxCost === null) return null
  if (maxCost === 0) return '0 Spirit'
  const cost = `${freeCount ? `${freeCount} free + ` : ''}${spiritRange(minCost!, maxCost)} Spirit`
  return maxAffordable === null ? cost : `${cost} · max ${maxAffordable}`
}
export const defaultCompanionLimit = 1
const isCompanion = (group: PlanningGroup) => group.skill.tags.includes('companion')
// Spirit-only readout for a ranked lineup. Adding a minion may change support or score trade-offs that this does not rerank.
export function nextSpiritBreakpoints(snapshot: PlanningSnapshot, allocations: readonly { group: string; count: number; skillGemLevel?: number; supports?: readonly string[] }[], spareSpirit: number) {
  const active = allocations.filter(a => a.count > 0).map(a => ({ count: a.count, skillGemLevel: a.skillGemLevel, supports: a.supports, group: snapshot.groups.find(g => g.id === a.group)! }))
  const companions = active.reduce((n, a) => n + (isCompanion(a.group) ? a.count : 0), 0)
  const expandable = active.filter(a => a.count < a.group.skill.max_count && !(isCompanion(a.group) && companions >= defaultCompanionLimit))
  const additions = (modifiers: ReservationModifier[], spare: number) => expandable.flatMap(({ group, skillGemLevel, supports }) => {
    const { minCost, maxCost } = groupSpiritAffordability(snapshot, group, modifiers, skillGemLevel, supports)
    return maxCost ? [{ group: group.id, name: group.skill.name, minCost: minCost!, maxCost, extraSpiritNeeded: Math.max(0, maxCost - spare) }] : []
  }).sort((a, b) => a.extraSpiritNeeded - b.extraSpiritNeeded || a.name.localeCompare(b.name))
  const spent = (modifiers: ReservationModifier[]) => active.reduce((total, { count, skillGemLevel, supports, group }) => {
    const base = baseSpiritForSkillGem(group, skillGemLevel, snapshot.resources.gemLevelBonus, supports)!
    return total + calculateArmy([{ name: group.skill.name, count, free_count: group.freeCount, base_spirit: base, role: 'Breakpoint' }], reservationEfficiency(group.skill, modifiers)).max
  }, 0)
  const current = snapshot.resources.reservationModifiers, spentNow = spent(current)
  const currentAdditions = additions(current, spareSpirit)
  const currentlyAffordable = new Set(currentAdditions.filter(a => a.extraSpiritNeeded === 0).map(a => a.group))
  const evaluated = reservationPassives.filter(p => !current.some(m => m.id === `passive:${p.node_id}`)).flatMap(p => {
    const modifiers = [
      ...current.filter(m => m.node_id !== p.node_id),
      { id: `passive:${p.node_id}`, node_id: p.node_id, name: p.name, percent: p.percent, scope: p.scope, source: `breakpoint check: ${p.name}` },
    ]
    let spiritSaved: number, fits: string[]
    try {
      spiritSaved = spentNow - spent(modifiers)
      fits = additions(modifiers, spareSpirit + spiritSaved)
        .filter(a => a.extraSpiritNeeded === 0 && !currentlyAffordable.has(a.group))
        .map(a => a.name)
    } catch {
      return []
    }
    if (spiritSaved <= 0 && !fits.length) return []
    return [{ nodeId: p.node_id, name: p.name, kind: p.kind, scope: p.scope, percent: p.percent, spiritSaved, fits }]
  })
  const notableScopes = new Set(evaluated.filter(p => p.kind === 'notable').map(p => p.scope))
  const seenSmallBuckets = new Set<string>()
  const passives = evaluated.flatMap(p => {
    if (p.kind === 'small') {
      const bucket = `${p.scope}:${p.percent}:${p.spiritSaved}:${p.fits.join('\0')}`
      if (seenSmallBuckets.has(bucket)) return []
      seenSmallBuckets.add(bucket)
      if (!p.fits.length && notableScopes.has(p.scope)) return []
    }
    return [{ nodeId: p.nodeId, name: p.name, percent: p.percent, spiritSaved: p.spiritSaved, fits: p.fits }]
  })
  return { spare: spareSpirit, additions: currentAdditions, passives }
}
export function formatSpiritBreakpoints(breakpoints: ReturnType<typeof nextSpiritBreakpoints>) {
  const additions = breakpoints.additions.map(a => a.extraSpiritNeeded ? `+${a.extraSpiritNeeded} Spirit adds 1 ${a.name}` : `1 more ${a.name} fits now`)
  const passives = breakpoints.passives.map(p => `${p.name} (+${p.percent}%) ${p.spiritSaved > 0 ? `saves ${p.spiritSaved} Spirit` : 'lowers next cost'}${p.fits.length ? ` (fits +1 ${p.fits.join(' or ')})` : ''}`)
  return {
    additions: additions.length ? `Next Spirit breakpoints: ${breakpoints.spare} spare · ${additions.join(' · ')}` : null,
    passives: passives.length ? `Efficiency check: ${passives.join(' · ')}` : null,
  }
}
export interface PlanningInput<T> { value: T | null; kind: 'observed' | 'assumed' | 'override' | 'unknown'; source: string; evidence?: AssumptionEvidence }
export type PlanningSnapshot = ReturnType<typeof normalizeMinionPlanning>
export const defaultSupportSockets = 4
export const defaultRequireFullSupports = false
export const supportSocketRange = [2, 5] as const
const supportLevelKeys = ['1', '2', '3', '4', '5']
export const supportInventoryTotal = (inventory: SupportGemInventory) => inventory[0] + inventory[1] + inventory[2] + inventory[3] + inventory[4]
export function supportInventorySuffixes(inventory: SupportGemInventory): [number, number, number, number, number] {
  const s5 = inventory[4]
  const s4 = inventory[3] + s5
  const s3 = inventory[2] + s4
  const s2 = inventory[1] + s3
  const s1 = inventory[0] + s2
  return [s1, s2, s3, s4, s5]
}
export const isSupportInventoryAllUnlimited = (inventory: SupportGemInventory) => supportInventorySuffixes(inventory).every(v => v === Infinity)
// Exact greedy match from highest tier down: each tier-k support uses the lowest available gem of level >= k.
// Matches iff count(tier >= k) <= owned(level >= k) for every k in 1..5, and saves higher-level gems whenever lower ones suffice.
export function matchSupportInventory(tiers: Iterable<number>, inventory: SupportGemInventory): [number, number, number, number, number] | null {
  const needed = [0, 0, 0, 0, 0]
  for (const tier of tiers) {
    if (!integer(tier, 1) || tier > 5) return null
    needed[tier - 1]++
  }
  const remaining = [inventory[0], inventory[1], inventory[2], inventory[3], inventory[4]]
  const used: [number, number, number, number, number] = [0, 0, 0, 0, 0]
  for (let tier = 5; tier >= 1; tier--) {
    let rem = needed[tier - 1]
    for (let level = tier; level <= 5 && rem > 0; level++) {
      const take = Math.min(rem, remaining[level - 1])
      remaining[level - 1] -= take
      used[level - 1] += take
      rem -= take
    }
    if (rem > 0) return null
  }
  return used
}
export function normalizeSupportGemsByLevel(value: unknown): SupportGemInventory | null {
  if (value === undefined) return null
  ensure(object(value), 'Support gems by level must be an object')
  for (const key of Object.keys(value)) ensure(supportLevelKeys.includes(key), `Unsupported support gems by level field: ${key}`)
  let hasDefined = false
  let finiteSum = 0
  const counts: [number, number, number, number, number] = [0, 0, 0, 0, 0]
  for (const level of supportGemLevels) {
    const raw = value[String(level)]
    if (raw === undefined) continue
    hasDefined = true
    if (isUnlimitedSupportCount(raw)) {
      counts[level - 1] = Infinity
    } else {
      ensure(integer(raw), 'Support gems by level counts must be nonnegative whole numbers or "unlimited"')
      counts[level - 1] = raw
      finiteSum += raw
    }
  }
  if (!hasDefined) return null
  ensure(Number.isSafeInteger(finiteSum), 'Support gems by level total must be a safe whole number')
  return counts
}
export function canonicalSupportGemsByLevel(value: SupportGemsByLevel | undefined): SupportGemsByLevel | undefined {
  if (value === undefined) return undefined
  const entries = supportGemLevels.filter(level => value[level] !== undefined)
  if (!entries.length) return undefined
  const positive = entries.filter(level => value[level] === 'unlimited' || (value[level] as number) > 0)
  if (!positive.length) return { 1: 0 }
  return Object.fromEntries(positive.map(level => [level, value[level]!])) as SupportGemsByLevel
}
export function formatSupportInventory(inventory: SupportGemInventory) {
  const parts = supportGemLevels.flatMap((level, i) =>
    inventory[i] === Infinity ? [`Lv${level} unlimited`] : inventory[i] > 0 ? [`Lv${level} ×${inventory[i]}`] : [],
  )
  if (!parts.length) return '0 gems'
  const total = supportInventoryTotal(inventory)
  return Number.isFinite(total) ? `${parts.join(' · ')} (${total} total)` : parts.join(' · ')
}
export function candidateSupportInventoryUsage(snapshot: Pick<PlanningSnapshot, 'catalog' | 'resources'>, allocations: readonly { supports: readonly string[] }[]) {
  const owned = snapshot.resources.supportGemsByLevel
  if (!owned) return null
  const tierByName = new Map(snapshot.catalog.supports.flatMap(s => [s.name, ...s.aliases].map(name => [name, s.tier] as const)))
  const tiers: number[] = []
  for (const allocation of allocations) {
    for (const name of allocation.supports) {
      const tier = tierByName.get(name)
      if (tier === undefined) return null
      tiers.push(tier)
    }
  }
  const used = matchSupportInventory(tiers, owned)
  if (!used) return null
  const levels = supportGemLevels.map((level, i) => ({ level, used: used[i], owned: owned[i] })).filter(entry => entry.owned > 0 || entry.used > 0)
  return { used, owned, totalUsed: tiers.length, totalOwned: supportInventoryTotal(owned), levels }
}
export function formatSupportInventoryUsage(usage: NonNullable<ReturnType<typeof candidateSupportInventoryUsage>>) {
  if (!usage.levels.length) return '0/0'
  return usage.levels.map(({ level, used, owned }) =>
    owned === Infinity ? `Lv${level} unlimited (${used} used)` : `Lv${level} ${used}/${owned}`,
  ).join(' · ')
}
const skillLevelKeys = skillGemLevels.map(String)
export const skillInventoryTotal = (inventory: SkillGemInventory) => inventory.reduce((sum, count) => sum + count, 0)
export function skillInventorySuffixes(inventory: SkillGemInventory): number[] {
  const suffixes = new Array<number>(20).fill(0)
  let running = 0
  for (let i = 19; i >= 0; i--) {
    running += inventory[i]
    suffixes[i] = running
  }
  return suffixes
}
export function skillInventoryMaxLevel(inventory: SkillGemInventory) {
  for (let i = 19; i >= 0; i--) if (inventory[i] > 0) return i + 1
  return 0
}
export function skillInventoryOwnedLevels(inventory: SkillGemInventory): SkillGemLevel[] {
  const levels: SkillGemLevel[] = []
  for (const level of skillGemLevels) if (inventory[level - 1] > 0) levels.push(level)
  return levels
}
// Exact Hall's-condition matcher: highest min_cut_level first to lowest available owned gem >= min_cut_level.
// Returns the matched gem level per entry (parallel to input), or null if no valid 1-to-1 matching exists.
export function matchSkillInventory(minCutLevels: Iterable<number>, inventory: SkillGemInventory): number[] | null {
  const entries = [...minCutLevels].map((minCut, index) => ({ minCut, index }))
  if (entries.some(e => !integer(e.minCut, 1) || e.minCut > 20)) return null
  const remaining = [...inventory]
  const assigned = new Array<number>(entries.length)
  entries.sort((a, b) => b.minCut - a.minCut || a.index - b.index)
  for (const entry of entries) {
    let matched = 0
    for (let level = entry.minCut; level <= 20; level++) {
      if (remaining[level - 1] > 0) {
        remaining[level - 1]--
        matched = level
        break
      }
    }
    if (!matched) return null
    assigned[entry.index] = matched
  }
  return assigned
}
export function normalizeSkillGemsByLevel(value: unknown): SkillGemInventory | null {
  if (value === undefined) return null
  ensure(object(value), 'Skill gems by level must be an object')
  for (const key of Object.keys(value)) ensure(skillLevelKeys.includes(key), `Unsupported skill gems by level field: ${key}`)
  let hasDefined = false
  let finiteSum = 0
  const counts = new Array<number>(20).fill(0)
  for (const level of skillGemLevels) {
    const raw = value[String(level)]
    if (raw === undefined) continue
    hasDefined = true
    if (isUnlimitedSkillCount(raw)) {
      counts[level - 1] = Infinity
    } else {
      ensure(integer(raw), 'Skill gems by level counts must be nonnegative whole numbers or "unlimited"')
      counts[level - 1] = raw
      finiteSum += raw
    }
  }
  if (!hasDefined) return null
  ensure(Number.isSafeInteger(finiteSum), 'Skill gems by level total must be a safe whole number')
  return counts
}
export function canonicalSkillGemsByLevel(value: SkillGemsByLevel | undefined): SkillGemsByLevel | undefined {
  if (value === undefined) return undefined
  const entries = skillGemLevels.filter(level => value[level] !== undefined)
  if (!entries.length) return undefined
  const positive = entries.filter(level => value[level] === 'unlimited' || (value[level] as number) > 0)
  if (!positive.length) return { 1: 0 }
  return Object.fromEntries(positive.map(level => [level, value[level]!])) as SkillGemsByLevel
}
export function formatSkillInventory(inventory: SkillGemInventory) {
  const parts = skillGemLevels.flatMap((level, i) =>
    inventory[i] === Infinity ? [`Lv${level} unlimited`] : inventory[i] > 0 ? [`Lv${level} ×${inventory[i]}`] : [],
  )
  if (!parts.length) return '0 gems'
  const total = skillInventoryTotal(inventory)
  return Number.isFinite(total) ? `${parts.join(' · ')} (${total} total)` : parts.join(' · ')
}
export function baseSpiritForSkillAtLevel(skill: PlanningCatalog['skills'][number], level: number | null): [number, number] | null {
  const reservation = skill.reservation
  if (reservation.constant) return [...reservation.constant] as [number, number]
  if (level !== null && reservation.levels && reservation.costs && level >= reservation.levels[0] && level <= reservation.levels[1]) {
    const cost = reservation.costs[level - reservation.levels[0]]
    return [cost, cost]
  }
  return null
}
export const maxEngravingLevel = 20
export function effectiveLevelForSkillGem(group: Pick<PlanningGroup, 'skill' | 'inputs' | 'hasCustomEffectiveLevel'>, skillGemLevel: number | undefined, gemLevelBonus: number) {
  if (group.hasCustomEffectiveLevel || skillGemLevel === undefined) return group.inputs.effectiveLevel.value!
  return skillGemLevel + gemLevelBonus
}
export function isSkillGemLevelSupported(group: Pick<PlanningGroup, 'skill' | 'inputs' | 'hasCustomEffectiveLevel'>, skillGemLevel: number, gemLevelBonus: number) {
  const eff = effectiveLevelForSkillGem(group, skillGemLevel, gemLevelBonus)
  return group.skill.model_levels !== null && eff >= group.skill.model_levels[0] && eff <= group.skill.model_levels[1]
}
export function actorsPerCountForSkillGem(
  group: Pick<PlanningGroup, 'id' | 'skill' | 'inputs' | 'hasCustomEffectiveLevel'>,
  skillGemLevel: number | undefined,
  gemLevelBonus: number,
  loyalPack: boolean,
  supports?: readonly string[],
) {
  if (group.skill.pack) {
    const base = effectiveLevelForSkillGem(group, skillGemLevel, gemLevelBonus)
    if (base == null || !Number.isInteger(base) || base < 1 || base > maxEffectiveGemLevel) return null
    const level = effectiveGemLevelWithSupports(base, supports)
    return group.skill.model_levels && level >= group.skill.model_levels[0] && level <= group.skill.model_levels[1]
      ? group.skill.pack.sizes[level - group.skill.model_levels[0]] + (group.skill.pack.quality_per_actor ? Math.floor((group.inputs.quality.value ?? 0) / group.skill.pack.quality_per_actor) : 0)
      : null
  }
  return group.id === 'hound' && loyalPack ? 3 : 1
}
export function baseSpiritForSkillGem(
  group: Pick<PlanningGroup, 'skill' | 'inputs' | 'hasCustomEffectiveLevel' | 'hasCustomBaseSpirit'>,
  skillGemLevel: number | undefined,
  gemLevelBonus: number,
  supports?: readonly string[],
): [number, number] | null {
  if (group.hasCustomBaseSpirit) return group.inputs.baseSpirit.value
  if (skillGemLevel === undefined && !hasMinionMastery(supports)) return group.inputs.baseSpirit.value
  const baseLevel = effectiveLevelForSkillGem(group, skillGemLevel, gemLevelBonus)
  if (baseLevel == null || !Number.isInteger(baseLevel) || baseLevel < 1 || baseLevel > maxEffectiveGemLevel) return group.inputs.baseSpirit.value
  return baseSpiritForSkillAtLevel(group.skill, effectiveGemLevelWithSupports(baseLevel, supports))
}
export function candidateSkillInventoryUsage(
  snapshot: Pick<PlanningSnapshot, 'groups' | 'resources'>,
  allocations: readonly { group: string; count: number; skillGemLevel?: number }[],
) {
  const owned = snapshot.resources.skillGemsByLevel
  if (!owned) return null
  const used = new Array<number>(20).fill(0)
  const assignments: { group: string; name: string; skillGemLevel: number; effectiveLevel: number }[] = []
  const groupById = new Map(snapshot.groups.map(g => [g.id, g]))
  for (const allocation of allocations) {
    if (allocation.count <= 0) continue
    const group = groupById.get(allocation.group)
    if (!group || !group.usesSkillGem) continue
    const gemLevel = allocation.skillGemLevel
    if (gemLevel === undefined || !integer(gemLevel, 1) || gemLevel > 20) return null
    used[gemLevel - 1]++
    if (used[gemLevel - 1] > owned[gemLevel - 1]) return null
    assignments.push({
      group: group.id,
      name: group.skill.name,
      skillGemLevel: gemLevel,
      effectiveLevel: effectiveLevelForSkillGem(group, gemLevel, snapshot.resources.gemLevelBonus),
    })
  }
  const levels = skillGemLevels
    .map((level, i) => ({ level, used: used[i], owned: owned[i] }))
    .filter(entry => entry.owned > 0 || entry.used > 0)
  return {
    used,
    owned,
    totalUsed: assignments.length,
    totalOwned: skillInventoryTotal(owned),
    levels,
    assignments,
  }
}
export function formatSkillInventoryUsage(usage: NonNullable<ReturnType<typeof candidateSkillInventoryUsage>>) {
  if (!usage.levels.length) return '0/0'
  return usage.levels.map(({ level, used, owned }) =>
    owned === Infinity ? `Lv${level} unlimited (${used} used)` : `Lv${level} ${used}/${owned}`,
  ).join(' · ')
}
export function formatSkillGemAssignments(usage: NonNullable<ReturnType<typeof candidateSkillInventoryUsage>>) {
  return usage.assignments.map(a => `${a.name} (Lv${a.skillGemLevel} gem)`).join(', ')
}
export function skillGemBudgetSummary(snapshot: PlanningSnapshot) {
  const inventory = snapshot.resources.skillGemsByLevel
  return inventory !== null ? `Skill gems owned: ${formatSkillInventory(inventory)}` : null
}
export function normalizeSceptreMods(value: unknown): SceptreMods | null {
  return validateSceptreMods(value) ?? null
}
export function canonicalSceptreMods(value: SceptreMods | undefined): SceptreMods | undefined {
  return validateSceptreMods(value)
}
export function normalizeAscendancy(value: unknown): AscendancyOverrides | null {
  return validateAscendancy(value) ?? null
}
export function canonicalAscendancy(value: AscendancyOverrides | undefined): AscendancyOverrides | undefined {
  return validateAscendancy(value)
}
export function normalizePlanningMapModifiers(value: unknown): MapModifiers | null {
  return validateMapModifiers(value) ?? null
}
export function canonicalMapModifiers(value: MapModifiers | undefined): MapModifiers | undefined {
  return validateMapModifiers(value)
}
export function normalizeAttributeLimits(value: unknown): AttributeLimitTuple | null {
  if (value === undefined) return null
  keys(value, [...supportAttributes], 'attribute override')
  let hasDefined = false
  const limits: [number | null, number | null, number | null] = [null, null, null]
  for (let i = 0; i < supportAttributes.length; i++) {
    const raw = (value as Record<string, unknown>)[supportAttributes[i]]
    if (raw === undefined) continue
    hasDefined = true
    ensure(integer(raw), 'Invalid assumed attribute')
    limits[i] = raw
  }
  return hasDefined ? limits : null
}
export function canonicalAttributeLimits(value: AttributeLimits | undefined): AttributeLimits | undefined {
  if (value === undefined) return undefined
  const entries = supportAttributes.filter(attr => value[attr] !== undefined)
  if (!entries.length) return undefined
  return Object.fromEntries(entries.map(attr => [attr, value[attr]!])) as AttributeLimits
}
export function attributeCostsForSupports(supports: Iterable<{ attribute: Attribute; attribute_cost: number }>): [number, number, number] {
  const costs: [number, number, number] = [0, 0, 0]
  for (const s of supports) costs[attributeIndex(s.attribute)] += s.attribute_cost
  return costs
}
export function attributeLimitsFit(costs: AttributeCostTuple, limits: AttributeLimitTuple) {
  return (limits[0] === null || costs[0] <= limits[0])
    && (limits[1] === null || costs[1] <= limits[1])
    && (limits[2] === null || costs[2] <= limits[2])
}
export function attributeLimitExcess(costs: AttributeCostTuple, limits: AttributeLimitTuple) {
  return supportAttributes.flatMap((attribute, i) => limits[i] !== null && costs[i] > limits[i]!
    ? [{ attribute, label: attributeLabels[attribute], shortLabel: attributeShortLabels[attribute], used: costs[i], limit: limits[i]! }]
    : [])
}
export function formatAttributeLimits(limits: AttributeLimitTuple) {
  return supportAttributes.flatMap((attribute, i) => limits[i] !== null ? [`${attributeShortLabels[attribute]} ${limits[i]}`] : []).join(' · ')
}
export function candidateAttributeUsage(snapshot: Pick<PlanningSnapshot, 'catalog' | 'resources'>, allocations: readonly { supports: readonly string[] }[]) {
  const limits = snapshot.resources.attributeLimits
  if (!limits) return null
  const byName = new Map(snapshot.catalog.supports.flatMap(s => [s.name, ...s.aliases].map(name => [name, s] as const)))
  const used: [number, number, number] = [0, 0, 0]
  for (const allocation of allocations) {
    for (const name of allocation.supports) {
      const support = byName.get(name)
      if (!support) return null
      used[attributeIndex(support.attribute)] += support.attribute_cost
    }
  }
  const entries = supportAttributes.map((attribute, i) => ({
    attribute,
    label: attributeLabels[attribute],
    shortLabel: attributeShortLabels[attribute],
    used: used[i],
    limit: limits[i],
  }))
  return {
    used,
    limits,
    entries,
    constrained: entries.filter((entry): entry is typeof entry & { limit: number } => entry.limit !== null),
  }
}
export function formatAttributeUsage(usage: NonNullable<ReturnType<typeof candidateAttributeUsage>>) {
  return usage.constrained.map(({ shortLabel, used, limit }) => `${shortLabel} ${used}/${limit}`).join(' · ')
}
export function formatAttributeUsageDetail(usage: NonNullable<ReturnType<typeof candidateAttributeUsage>>) {
  const parts = usage.entries.flatMap(({ shortLabel, used, limit }) => limit !== null ? [`${shortLabel} ${used}/${limit}`] : used > 0 ? [`${shortLabel} ${used}`] : [])
  return parts.join(' · ')
}
export function supportAttributeBudgetSummary(snapshot: PlanningSnapshot) {
  const limits = snapshot.resources.attributeLimits
  return limits ? `Support attribute limits: ${formatAttributeLimits(limits)}` : null
}
export function supportSocketSummary(snapshot: PlanningSnapshot) {
  const active = snapshot.groups.filter(g => g.eligible && g.inputs.summoned.value !== false)
  if (active.length === 0) {
    const fallback = snapshot.resources.supportSockets
    return { min: fallback, max: fallback, mixed: false }
  }
  const counts = new Set(active.map(g => g.inputs.supportSockets.value ?? snapshot.resources.supportSockets))
  if (counts.size === 1) {
    const [sockets] = counts
    return { min: sockets, max: sockets, mixed: false }
  }
  const values = [...counts]
  return { min: Math.min(...values), max: Math.max(...values), mixed: true }
}
export function supportGemBudgetSummary(snapshot: PlanningSnapshot) {
  const { min, max, mixed } = supportSocketSummary(snapshot)
  const mode = snapshot.resources.requireFullSupports
    ? mixed ? `${min}–${max} supports per skill (per-skill sockets)` : `${max} supports per skill`
    : mixed ? `0–${max} supports per skill (per-skill sockets)` : `0–${max} supports per skill`
  const inventory = snapshot.resources.supportGemsByLevel
  if (inventory !== null) return `Support gems owned: ${formatSupportInventory(inventory)} · ${mode}`
  return `Support gem limit: ${snapshot.resources.maxSupportGems ?? 'Unlimited'} · ${mode}`
}
export function fullSupportsLimitIssue(snapshot: PlanningSnapshot) {
  const { maxSupportGems, supportGemsByLevel, attributeLimits, requireFullSupports, requiredGroups } = snapshot.resources
  if (!requireFullSupports) return null
  const active = snapshot.groups.filter(g => g.eligible && g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true))
  if (!active.length) return null
  const counts = active.map(g => g.inputs.supportSockets.value ?? snapshot.resources.supportSockets)
  const minSockets = Math.min(...counts)
  const maxSockets = Math.max(...counts)
  const pinned = requiredGroups.map(id => active.find(g => g.id === id)).filter((g): g is NonNullable<typeof g> => g !== undefined)
  const pinnedSockets = pinned.reduce((sum, g) => sum + (g.inputs.supportSockets.value ?? snapshot.resources.supportSockets), 0)
  const rawCap = supportGemsByLevel !== null ? supportInventoryTotal(supportGemsByLevel) : maxSupportGems
  const effectiveCap = rawCap !== null && Number.isFinite(rawCap) ? rawCap : null
  const capPhrase = supportGemsByLevel !== null ? `your support gem inventory has ${effectiveCap}` : `your support gem limit is ${effectiveCap}`
  if (effectiveCap !== null) {
    if (effectiveCap < minSockets) {
      const needed = minSockets === maxSockets ? `${minSockets}` : `at least ${minSockets}`
      return {
        code: 'full-supports-limit' as const,
        source: 'gems' as const,
        kind: 'per-minion' as const,
        neededSockets: minSockets,
        mixed: minSockets !== maxSockets,
        message: `Full support sets need ${needed} support gems per minion, but ${capPhrase}.`,
      }
    }
    if (pinned.length && effectiveCap < pinnedSockets) {
      return {
        code: 'full-supports-limit' as const,
        source: 'gems' as const,
        kind: 'pinned' as const,
        neededSockets: pinnedSockets,
        mixed: false,
        message: `Full support sets need ${pinnedSockets} support gems for your pinned minions, but ${capPhrase}.`,
      }
    }
  }
  if (attributeLimits !== null && attributeLimits.every(limit => limit !== null)) {
    const minCost = [Infinity, Infinity, Infinity]
    for (const s of snapshot.catalog.supports) {
      if (snapshot.resources.excludedSupports.includes(s.name)) continue
      const idx = attributeIndex(s.attribute)
      if (s.attribute_cost < minCost[idx]) minCost[idx] = s.attribute_cost
    }
    const attrCap = supportAttributes.reduce((sum, _, i) => sum + (Number.isFinite(minCost[i]) ? Math.floor(attributeLimits[i]! / minCost[i]) : 0), 0)
    const attrPhrase = `your support attribute limits (${formatAttributeLimits(attributeLimits)}) allow at most ${attrCap}`
    if (attrCap < minSockets) {
      const needed = minSockets === maxSockets ? `${minSockets}` : `at least ${minSockets}`
      return {
        code: 'full-supports-limit' as const,
        source: 'attributes' as const,
        kind: 'per-minion' as const,
        neededSockets: minSockets,
        mixed: minSockets !== maxSockets,
        message: `Full support sets need ${needed} support gems per minion, but ${attrPhrase}.`,
      }
    }
    if (pinned.length && attrCap < pinnedSockets) {
      return {
        code: 'full-supports-limit' as const,
        source: 'attributes' as const,
        kind: 'pinned' as const,
        neededSockets: pinnedSockets,
        mixed: false,
        message: `Full support sets need ${pinnedSockets} support gems for your pinned minions, but ${attrPhrase}.`,
      }
    }
  }
  return null
}
// One shared line for results, Copy and CLI. Null when the search is unconstrained.
export function searchConstraintSummary(snapshot: PlanningSnapshot) {
  const { requiredGroups, excludedSupports, attributeLimits } = snapshot.resources
  const parts = [
    ...(requiredGroups.length ? [`Pinned minions: ${requiredGroups.map(id => snapshot.groups.find(g => g.id === id)?.skill.name ?? id).join(', ')}`] : []),
    ...(excludedSupports.length ? [`Excluded supports (${excludedSupports.length} of ${snapshot.catalog.supports.length}): ${excludedSupports.join(', ')}`] : []),
    ...(attributeLimits ? [`Support attribute limits: ${formatAttributeLimits(attributeLimits)}`] : []),
  ]
  return parts.length ? parts.join(' · ') : null
}
export const defaultGemQuality = 0
export const defaultGemLevel = 7
const input = <T>(value: T | null | undefined, source: string, assumed = false): PlanningInput<T> => ({ value: value ?? null, kind: value == null ? 'unknown' : assumed ? 'assumed' : 'observed', source })
function ensure(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
const integer = (value: unknown, min = 0): value is number => Number.isSafeInteger(value) && (value as number) >= min
const validSupportSockets = (value: unknown): value is number => integer(value, supportSocketRange[0]) && value <= supportSocketRange[1]
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

export function omitDisabledMinionOverrides(overrides: PlanningOverrides, catalog: Pick<PlanningCatalog, 'skills'>) {
  const disabled = catalog.skills.filter(skill => skill.disabled_reason)
  const groups = object(overrides.groups) ? overrides.groups : undefined
  const pins = Array.isArray(overrides.required_groups) ? overrides.required_groups : undefined
  const custom = Array.isArray(overrides.reservation_efficiency?.custom) ? overrides.reservation_efficiency.custom : undefined
  const omitted = disabled.filter(({ id }) => (groups && Object.hasOwn(groups, id)) || pins?.includes(id)
    || custom?.some(row => row?.scope === 'group' && row.group === id))
  if (!omitted.length) return { overrides, omitted }

  const ids = new Set(omitted.map(skill => skill.id))
  return {
    overrides: {
      ...overrides,
      ...(groups && { groups: Object.fromEntries(Object.entries(groups).filter(([id]) => !ids.has(id))) }),
      ...(pins && { required_groups: pins.filter(id => !ids.has(id)) }),
      ...(custom && { reservation_efficiency: { ...overrides.reservation_efficiency, custom: custom.filter(row => row?.scope !== 'group' || row.group === undefined || !ids.has(row.group)) } }),
    },
    omitted,
  }
}
const strings = (value: unknown): value is string[] => Array.isArray(value) && [...value].every(v => typeof v === 'string' && v.trim()) && new Set(value).size === value.length
const range = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(v => integer(v)) && value[0] <= value[1]
const keys = (value: unknown, allowed: string[], label: string) => {
  if (value === undefined) return
  ensure(object(value), `${label} must be an object`)
  for (const key of Object.keys(value)) ensure(allowed.includes(key), `Unsupported ${label} field: ${key}`)
}
const validEvidence = (entry: unknown) => object(entry) && ['source', 'patch', 'note'].every(key => typeof entry[key] === 'string' && entry[key].trim()) && ['high', 'medium', 'low'].includes(entry.confidence as string)
function webUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !/^https?:\/\/[^/\s][^\s]*$/.test(value)) return false
  try {
    new URL(value)
    return true
  } catch {
    return false
  }
}

export function validatePlanningCatalog(catalog: PlanningCatalog) {
  ensure(object(catalog) && catalog.version === 1, 'Unsupported planning catalog version')
  ensure(object(catalog.source) && /^[a-f0-9]{40}$/.test(catalog.source.commit) && typeof catalog.source.game_patch === 'string' && catalog.source.game_patch.trim(), 'Missing catalog version provenance')
  ensure(catalog.source.commit === minionSnapshotCommit, 'Catalog source does not match the calculator snapshot')
  const externalCatalogSourceKeys = new Set(['ghazzy_10_spectres'])
  const validCatalogSourceEntry = ([key, value]: [string, unknown]) =>
    typeof value === 'string' && (
      externalCatalogSourceKeys.has(key)
        ? /^https:\/\/[^\s]+$/.test(value)
        : value.startsWith(`https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/${catalog.source.commit}/`)
    )
  ensure(object(catalog.source.files) && Object.entries(catalog.source.files).every(validCatalogSourceEntry), 'Invalid catalog sources')
  const source = (name: string) => ensure(Object.hasOwn(catalog.source.files, name), `Unknown catalog source: ${name}`)
  ensure(Array.isArray(catalog.skills) && catalog.skills.length && Array.isArray(catalog.supports) && catalog.supports.length, 'Missing catalog skills/supports')
  ensure(catalog.skills.every(object) && catalog.supports.every(object), 'Catalog skills/supports must be objects')
  ensure(new Set(catalog.skills.map(s => s.id)).size === catalog.skills.length && new Set(catalog.supports.map(s => s.name)).size === catalog.supports.length, 'Duplicate catalog identities')
  const profiles = catalog.skills.flatMap(s => s.profiles)
  ensure(new Set(profiles).size === profiles.length, 'Duplicate skill-profile aliases')
  ensure(object(catalog.skill_requirements) && Array.isArray(catalog.skill_requirements.character_levels) && Array.isArray(catalog.skill_requirements.intelligence) && catalog.skill_requirements.character_levels.length > 0 && catalog.skill_requirements.character_levels.length === catalog.skill_requirements.intelligence.length && [...catalog.skill_requirements.character_levels, ...catalog.skill_requirements.intelligence].every(v => integer(v)), 'Invalid skill requirements')
  ensure(strings(catalog.limits), 'Invalid catalog limits')
  const metrics = (value: Metrics) => ensure(object(value) && ['damage', 'freeze', 'durability'].every(k => ['scored', 'none', 'unscored'].includes(value[k as keyof Metrics])), 'Invalid metric coverage')
  for (const skill of catalog.skills) {
    ensure(typeof skill.id === 'string' && skill.id.trim() && typeof skill.name === 'string' && skill.name.trim() && typeof skill.gem === 'string' && skill.gem.trim() && typeof skill.reviving_type === 'string' && skill.reviving_type.trim(), 'Invalid skill identity')
    ensure(skill.species === null || typeof skill.species === 'string' && skill.species.trim(), 'Invalid Spectre species')
    const location = skill.bind_location
    if (location != null) {
      const label = `${skill.id} bind_location`
      keys(location, ['act', 'area', 'note', 'source', 'secondary_source', 'confidence'], label)
      ensure(skill.species !== null, `${label} is only allowed on Spectres`)
      ensure(location.act === null || integer(location.act, 1) && location.act <= 6, `Invalid ${label} act`)
      ensure(typeof location.area === 'string' && location.area.trim(), `Invalid ${label} area`)
      ensure(location.note == null || typeof location.note === 'string' && location.note.trim(), `Invalid ${label} note`)
      ensure(['high', 'medium', 'low'].includes(location.confidence), `Invalid ${label} confidence`)
      ensure(webUrl(location.source), `Invalid ${label} source URL`)
      ensure(location.secondary_source === undefined || webUrl(location.secondary_source), `Invalid ${label} secondary source URL`)
    }
    ensure(strings(skill.tags) && strings(skill.profiles) && [null, 'sceptre', 'ascendancy'].includes(skill.grant), 'Invalid skill tags/profiles/grant')
    ensure(integer(skill.max_count, 1) && (skill.min_cut_level === null || integer(skill.min_cut_level, 1)), 'Invalid skill bounds')
    ensure(skill.model_levels === null || range(skill.model_levels) && skill.model_levels[0] > 0, 'Invalid model level range')
    ensure(skill.default_included === undefined || typeof skill.default_included === 'boolean', 'Invalid default inclusion')
    ensure(skill.disabled_reason == null || typeof skill.disabled_reason === 'string' && skill.disabled_reason.trim() && !/;/.test(skill.disabled_reason), `Skill ${skill.id} disabled_reason must be a non-empty string without semicolons`)
    if (skill.pack !== undefined) ensure(object(skill.pack) && skill.model_levels && Array.isArray(skill.pack.sizes) && skill.pack.sizes.length === skill.model_levels[1] - skill.model_levels[0] + 1 && [...skill.pack.sizes].every(n => integer(n, 1)) && (skill.pack.quality_per_actor == null || integer(skill.pack.quality_per_actor, 1)), 'Invalid pack size table')
    const reservation = skill.reservation
    ensure(object(reservation) && ['undead', 'none'].includes(reservation.scope) && (reservation.levels === null || range(reservation.levels) && reservation.levels[0] > 0), 'Invalid reservation scope/range')
    ensure(reservation.constant === null || range(reservation.constant), 'Invalid constant reservation')
    ensure(reservation.costs === null || Array.isArray(reservation.costs) && reservation.levels && reservation.costs.length === reservation.levels[1] - reservation.levels[0] + 1 && [...reservation.costs].every(v => integer(v)), 'Invalid reservation level table')
    ensure(!(reservation.constant && reservation.costs), 'Ambiguous reservation source')
    metrics(skill.coverage); metrics(skill.quality_coverage); source(skill.source); source(reservation.source)
    if (reservation.evidence !== undefined) {
      keys(reservation.evidence, ['source', 'patch', 'confidence', 'note'], `${skill.id} reservation evidence`)
      ensure(validEvidence(reservation.evidence), `Invalid reservation evidence: ${skill.id}`)
    }
    if (skill.poison !== undefined) {
      const poison = skill.poison
      ensure(object(poison) && Object.keys(poison).every(key => ['chance', 'duration_seconds', 'magnitude', 'source', 'confidence', 'note'].includes(key)) && validEvidence({ ...poison, patch: catalog.source.game_patch }), `Invalid Poison evidence: ${skill.id}`)
      ensure(typeof poison.chance === 'number' && poison.chance > 0 && poison.chance <= 1 && (poison.duration_seconds === undefined || typeof poison.duration_seconds === 'number' && Number.isFinite(poison.duration_seconds) && poison.duration_seconds > 0) && (poison.magnitude === undefined || typeof poison.magnitude === 'number' && Number.isFinite(poison.magnitude) && poison.magnitude >= 0), `Invalid Poison values: ${skill.id}`)
      ensure(skill.profiles.every(profile => !hasNoModeledHits(profile)), `Poison requires a modeled hit: ${skill.id}`)
      source(poison.source.split('#')[0])
    }
    const delivery = skill.delivery
    ensure(object(delivery) && delivery.version === 1 && [delivery.actor, delivery.skill].every(value => typeof value === 'string' && value.trim()) && ['attack', 'cast'].includes(delivery.action) && skill.tags.includes(delivery.action === 'cast' ? 'spell' : 'attack') && strings(delivery.components) && delivery.components.length > 0 && skill.profiles.length > 0, 'Invalid minion delivery identity')
    ensure(object(delivery.values) && Object.keys(delivery.values).length === Object.keys(deliveryFields).length, 'Missing minion delivery fields')
    for (const key of Object.keys(deliveryFields) as (keyof typeof deliveryFields)[]) {
      const entry = delivery.values[key]
      ensure(validEvidence({ ...entry, patch: catalog.source.game_patch }) && ['sourced', 'measured', 'assumed', 'unknown'].includes(entry.kind), `Invalid delivery evidence: ${skill.id}.${key}`)
      ensure(entry.kind === 'unknown' ? entry.value === null : typeof entry.value === 'number' && Number.isFinite(entry.value) && entry.value > 0, `Invalid delivery value: ${skill.id}.${key}`)
      const [file, fragment, extra] = entry.source.split('#')
      source(file)
      const lines = fragment?.match(/^L(\d+)(?:-L(\d+))?$/)
      ensure(extra === undefined && (fragment === undefined || lines && integer(Number(lines[1]), 1) && (lines[2] === undefined || integer(Number(lines[2]), Number(lines[1])))), 'Invalid delivery source location')
    }
    ensure(skill.profiles.every(profile => minionImpactRadius(profile) === delivery.values.impact_radius_units.value), 'Delivery radius does not match calculator snapshot')
    // No-hit profiles have no calculator timing to match. Their delivery records stay informational.
    ensure(skill.profiles.every(profile => hasNoModeledHits(profile) || minionActionTiming(profile).baseInterval === delivery.values.base_interval_seconds.value), 'Delivery interval does not match calculator timing')
  }
  const ids = new Set(catalog.skills.map(s => s.id))
  const names = new Set<string>()
  for (const support of catalog.supports) {
    ensure(typeof support.name === 'string' && support.name.trim() && strings(support.aliases), 'Invalid support identity')
    for (const name of [support.name, ...support.aliases]) { ensure(!names.has(name), `Duplicate support alias: ${name}`); names.add(name) }
    ensure(integer(support.tier, 1) && support.tier <= 5 && ['strength', 'dexterity', 'intelligence'].includes(support.attribute) && integer(support.attribute_cost, 1), 'Invalid support requirements')
    ensure(typeof support.family === 'string' && support.family.trim() && strings(support.requires) && strings(support.excludes) && strings(support.compatible_groups) && support.compatible_groups.every(id => ids.has(id)), 'Invalid support compatibility/family')
    ensure(support.model_exclusion_group === null || typeof support.model_exclusion_group === 'string', 'Invalid model exclusion')
    ensure([null, 'muster'].includes(support.context) && strings(support.unscored_effects), 'Invalid contextual/utility coverage')
    metrics(support.coverage); source(support.source)
  }
}

// Resolve recorded quality for direct calculator/search callers.
export function journalDamageAssumptions(journal: PlanningJournal, assumptions: DamageAssumptions): DamageAssumptions {
  return { ...assumptions, frost_mage_quality: journal.current_minions.skeletal_frost_mages.quality ?? 0, bind_spectre_quality: journal.skills.bind_spectre.quality ?? 0 }
}
export function normalizeMinionPlanning(journal: PlanningJournal, research: PlanningResearch, overrides: PlanningOverrides = {}) {
  const catalog = research.planning_catalog
  validatePlanningCatalog(catalog)
  for (const evidence of [research.assumption_evidence, research.model_assumptions]) {
    ensure(object(evidence), 'Assumption evidence must be an object')
    for (const entry of Object.values(evidence)) ensure(validEvidence(entry), 'Invalid assumption evidence')
  }
  for (const key of Object.keys(research.damage_assumptions)) ensure(Object.hasOwn(research.assumption_evidence, key), `Missing assumption evidence: ${key}`)
  for (const entry of Object.values(research.model_assumptions)) ensure(Object.hasOwn(entry, 'value') && entry.value !== undefined, 'Missing model assumption value')
  keys(overrides, ['stage', 'spirit', 'free_warriors_from_sceptre', 'discipline_level', 'sceptre_mods', 'ascendancy', 'map_mods', 'uniques', 'support_sockets', 'max_support_gems', 'support_gems_by_level', 'skill_gems_by_level', 'require_full_supports', 'loyal_pack', 'effective_level', 'gem_level_bonus', 'warrior_follows_common_level', 'warrior_sceptre_level', 'quality', 'bones_of_ullr_efficiency_percent', 'reservation_efficiency', 'combat', 'target', 'attributes', 'groups', 'purchases', 'required_groups', 'excluded_supports'], 'planning override')
  overrides = omitDisabledMinionOverrides(overrides, catalog).overrides
  keys(overrides.target, ['boss_preset', 'level', 'armour', 'cold_resistance', 'fire_resistance', 'lightning_resistance', 'chaos_resistance', 'freeze_threshold', 'life'], 'target override')
  for (const [key, value] of Object.entries(overrides.target ?? {})) {
    if (value === undefined) continue
    if (key === 'boss_preset') {
      ensure(isBossPresetId(value), `Invalid target override: ${key}`)
      continue
    }
    ensure(typeof value === 'number' && Number.isFinite(value) && (key === 'level' ? integer(value, 1) && value <= 85 : key === 'armour' ? value >= 0 : ['freeze_threshold', 'life'].includes(key) ? value > 0 : value >= -100 && value <= 100), `Invalid target override: ${key}`)
  }
  keys(overrides.combat, ['uptime_basis', 'warrior_attack_uptime', 'ranged_firing_uptime', 'lightning_firing_uptime', 'shock_uptime', 'ice_armour_uptime', 'armour_break_uptime', 'armour_break_horizon_seconds', 'rage_mode', 'pack_targets', 'pack_formation', 'pack_radius_metres', 'unknown_pack_coverage', 'pierce_followthrough', 'freeze_threshold', 'enemy_cold_resistance', 'freeze_window'], 'combat override')
  for (const [key, value] of Object.entries(overrides.combat ?? {})) {
    if (value === undefined) continue
    ensure(key === 'rage_mode' ? isRageMode(value) : key === 'pack_formation' ? typeof value === 'string' && ['ideal', 'compact', 'spread'].includes(value) : key === 'unknown_pack_coverage' ? typeof value === 'string' && ['primary', 'all'].includes(value) : key === 'pierce_followthrough' ? typeof value === 'boolean' : key === 'uptime_basis' ? ['conditional', 'encounter'].includes(value as string) : typeof value === 'number' && Number.isFinite(value) && (key.endsWith('_uptime') ? value >= 0 && value <= 1 : key === 'armour_break_horizon_seconds' ? value >= armourBreakHorizonRange[0] && value <= armourBreakHorizonRange[1] : key === 'pack_targets' ? integer(value, 1) : ['freeze_threshold', 'freeze_window', 'pack_radius_metres'].includes(key) ? value > 0 : value >= -100 && value <= 100), `Invalid combat override: ${key}`)
  }
  ensure(overrides.effective_level === undefined || (integer(overrides.effective_level, 1) && overrides.effective_level <= maxEngravingLevel), 'Invalid assumed shared effective level (must be 1 to 20)')
  const commonGemLevel = overrides.effective_level ?? defaultGemLevel
  ensure(overrides.gem_level_bonus === undefined || integer(overrides.gem_level_bonus), 'Invalid assumed gem level bonus')
  const gemLevelBonus = overrides.gem_level_bonus ?? 0
  ensure(overrides.warrior_follows_common_level === undefined || typeof overrides.warrior_follows_common_level === 'boolean', 'Invalid Warrior follow common level setting')
  ensure(overrides.warrior_sceptre_level === undefined || integer(overrides.warrior_sceptre_level, 1) && overrides.warrior_sceptre_level <= 20, 'Invalid Warrior sceptre level')
  const warriorSceptreCombatLevel = overrides.warrior_sceptre_level === undefined ? undefined : overrides.warrior_sceptre_level + gemLevelBonus
  ensure(warriorSceptreCombatLevel === undefined || integer(warriorSceptreCombatLevel, 1), 'Invalid Warrior sceptre combat level')
  const commonCombatLevel = commonGemLevel + gemLevelBonus
  ensure(integer(commonCombatLevel, 1), 'Invalid assumed common combat level')
  const sharedLevel = overrides.effective_level === undefined && overrides.gem_level_bonus === undefined ? undefined : commonCombatLevel
  ensure(overrides.quality === undefined || integer(overrides.quality), 'Invalid assumed common gem quality')
  const attributeLimits = normalizeAttributeLimits(overrides.attributes)
  keys(overrides.groups, catalog.skills.map(s => s.id), 'group override')
  ensure(overrides.purchases === undefined || object(overrides.purchases), 'Invalid legacy purchase plan')
  const identities = (value: unknown, known: string[], list: string, item: string) => {
    if (value === undefined) return []
    ensure(Array.isArray(value) && [...value].every(v => typeof v === 'string'), `${list} must be a list of names`)
    for (const v of value as string[]) ensure(known.includes(v), `Unknown ${item}: ${v}`)
    return [...new Set(value as string[])].sort()
  }
  const requiredGroups = identities(overrides.required_groups, catalog.skills.map(s => s.id), 'Pinned minions', 'pinned minion')
  const excludedSupports = identities(overrides.excluded_supports, catalog.supports.map(s => s.name), 'Excluded supports', 'excluded support')
  const allowedSupports = catalog.supports.map(s => s.name).filter(name => !excludedSupports.includes(name))
  const diagnostics: { scope: string; code: string; message: string }[] = []
  const diagnostic = (scope: string, code: string, message: string) => diagnostics.push({ scope, code, message })
  const numericInput = (observed: number | null | undefined, assumed: number | undefined, source: string, min = 0) => {
    ensure(observed == null || integer(observed, min), `Invalid observed ${source}`)
    ensure(assumed === undefined || integer(assumed, min), `Invalid assumed ${source}`)
    return assumed === undefined ? input(observed, source) : input(assumed, `planning override: ${source}`, true)
  }
  const spirit = numericInput(journal.character.spirit, overrides.spirit, 'total Spirit')
  ensure(overrides.support_sockets === undefined || validSupportSockets(overrides.support_sockets), 'Support sockets must be a whole number from 2 to 5')
  const supportSockets = overrides.support_sockets ?? defaultSupportSockets
  ensure(overrides.max_support_gems === undefined || integer(overrides.max_support_gems), 'Support gem limit must be a nonnegative whole number')
  const supportGemsByLevel = normalizeSupportGemsByLevel(overrides.support_gems_by_level)
  const skillGemsByLevel = normalizeSkillGemsByLevel(overrides.skill_gems_by_level)
  const maxOwnedSkillGem = skillGemsByLevel !== null ? skillInventoryMaxLevel(skillGemsByLevel) : 0
  const supportTotal = supportGemsByLevel !== null ? supportInventoryTotal(supportGemsByLevel) : null
  const maxSupportGems = supportTotal !== null ? (Number.isFinite(supportTotal) ? supportTotal : null) : (overrides.max_support_gems ?? null)
  ensure(overrides.require_full_supports === undefined || typeof overrides.require_full_supports === 'boolean', 'Require full supports must be a boolean')
  const requireFullSupports = overrides.require_full_supports ?? defaultRequireFullSupports
  ensure(overrides.loyal_pack === undefined || typeof overrides.loyal_pack === 'boolean', 'Loyal Pack must be a boolean')
  const loyalPack = overrides.loyal_pack ?? false
  if (spirit.value === null) diagnostic('resources', 'unknown-spirit', 'Total Spirit must be supplied before affordability checks.')
  ensure(integer(journal.reservation.bones_of_ullr_efficiency_percent), 'Invalid observed Ullr efficiency')
  const ullr = overrides.bones_of_ullr_efficiency_percent
  ensure(ullr === undefined || integer(ullr), 'Bones of Ullr efficiency must be a nonnegative whole number')
  const reservationModifiers: ReservationModifier[] = [{ id: 'bones-of-ullr', name: 'Bones of Ullr', scope: 'undead', percent: ullr ?? journal.reservation.bones_of_ullr_efficiency_percent, source: ullr === undefined ? 'journal.reservation.bones_of_ullr_efficiency_percent' : 'planning override: Bones of Ullr efficiency' }]
  const efficiency = overrides.reservation_efficiency
  keys(efficiency, ['passives', 'custom'], 'reservation efficiency')
  const passives = efficiency?.passives ?? []
  ensure(efficiency?.passives === undefined || Array.isArray(efficiency.passives) && [...passives].every(id => isKnownReservationPassive(id)) && new Set(passives).size === passives.length, 'Invalid or duplicate reservation passive IDs')
  for (const preset of reservationPassives.filter(p => passives.includes(p.node_id))) {
    reservationModifiers.push({
      id: `passive:${preset.node_id}`,
      node_id: preset.node_id,
      name: preset.name,
      percent: preset.percent,
      scope: preset.scope,
      source: `planning override: ${preset.name}`,
      evidence: {
        source: reservationTreeSource,
        patch: reservationTreePatch,
        confidence: 'high',
        note: 'Declared efficiency effect only. Verified in GGG tagged 1.0.0 skill tree JSON export (tag 1.0.0, commit 73854d1d34, verified 2026-12-14). Allocation, prerequisites and other node effects are not verified.',
      },
    })
  }
  for (const retired of retiredReservationPassives.filter(p => passives.includes(p.node_id))) {
    diagnostic('reservation', 'retired-reservation-passive', `${retired.name} (node ${retired.node_id}) no longer affects Minion Skills in Content Update 1.0.0 (non-Minion Skills only). This saved or shared selection applies 0% efficiency to modeled minions.`)
  }
  ensure(efficiency?.custom === undefined || Array.isArray(efficiency.custom), 'Custom reservation modifiers must be an array')
  const ids = new Set<string>(), nodes = new Set<number>()
  const originalPresetNodeIds = new Set([33240, 10315])
  for (const row of efficiency?.custom ?? []) {
    keys(row, ['id', 'name', 'percent', 'scope', 'group', 'node_id'], 'custom reservation modifier')
    ensure(object(row) && typeof row.id === 'string' && row.id.trim() && row.id !== 'bones-of-ullr' && !row.id.startsWith('passive:') && !ids.has(row.id), 'Invalid or duplicate custom reservation ID')
    ensure(typeof row.name === 'string' && row.name.trim(), 'Custom reservation modifier needs a name/source')
    ensure(typeof row.percent === 'number' && Number.isFinite(row.percent), 'Custom reservation efficiency must be a finite percentage')
    ensure(typeof row.scope === 'string' && Object.hasOwn(reservationScopeLabels, row.scope), 'Invalid custom reservation scope')
    ensure(row.scope === 'group' ? catalog.skills.some(s => s.id === row.group) : row.group === undefined, 'Custom reservation group must match its selected-skill scope')
    ensure(row.node_id === undefined || integer(row.node_id, 1) && !nodes.has(row.node_id), 'Invalid or duplicate reservation node identity')
    ensure(row.node_id === undefined || !originalPresetNodeIds.has(row.node_id), 'Use the named reservation checkbox for this passive instead of a custom duplicate')
    ids.add(row.id)
    if (row.node_id !== undefined) nodes.add(row.node_id)
    const promotedPreset = row.node_id !== undefined ? reservationPassives.find(p => p.node_id === row.node_id) : undefined
    if (promotedPreset && passives.includes(promotedPreset.node_id)) {
      diagnostic('reservation', 'deduped-custom-reservation-passive', `Custom reservation row ${row.name} (node ${row.node_id}) matches selected preset ${promotedPreset.name} and was counted once.`)
      continue
    }
    reservationModifiers.push({ ...row, source: `planning override: ${row.name}` })
  }
  reservationModifiers.splice(1, reservationModifiers.length - 1, ...orderReservationModifiers(reservationModifiers.slice(1)))

  const mage = journal.current_minions.skeletal_frost_mages, bind = journal.skills.bind_spectre
  numericInput(bind.quality, undefined, 'Bind Spectre quality')
  const warriorMaxCount = catalog.skills.find(s => s.id === 'warrior')?.max_count
  ensure(integer(journal.current_minions.free_warriors_from_sceptre) && (warriorMaxCount === undefined || journal.current_minions.free_warriors_from_sceptre <= warriorMaxCount), `Invalid free Warrior count${warriorMaxCount === undefined ? '' : ` (maximum ${warriorMaxCount})`}`)
  ensure(overrides.free_warriors_from_sceptre === undefined || integer(overrides.free_warriors_from_sceptre) && (warriorMaxCount === undefined || overrides.free_warriors_from_sceptre <= warriorMaxCount), `Invalid assumed free Warriors from sceptre${warriorMaxCount === undefined ? '' : ` (maximum ${warriorMaxCount})`}`)
  const freeWarriorsFromSceptre = overrides.free_warriors_from_sceptre === undefined
    ? input(journal.current_minions.free_warriors_from_sceptre, 'journal.current_minions.free_warriors_from_sceptre')
    : input(overrides.free_warriors_from_sceptre, 'planning override: free Warriors from sceptre', true)
  ensure(overrides.discipline_level === undefined || integer(overrides.discipline_level, disciplineLevelRange[0]) && overrides.discipline_level <= disciplineLevelRange[1], `Discipline level must be a whole number from ${disciplineLevelRange[0]} to ${disciplineLevelRange[1]}`)
  const disciplineLevel = overrides.discipline_level ?? null
  const extraShield = disciplineLevel === null ? 0 : disciplineExtraShield(disciplineLevel)
  const sceptreMods = normalizeSceptreMods(overrides.sceptre_mods)
  const ascendancy = resolveAscendancy(normalizeAscendancy(overrides.ascendancy))
  const mapMods = normalizePlanningMapModifiers(overrides.map_mods)
  // Validated preset provenance only. Never read by calculateArmy or search scoring.
  const stage: ProgressionStage | null = normalizeProgressionStage(overrides.stage)
  const uniques: UniqueItemId[] = normalizeUniqueIds(overrides.uniques)
  if (disciplineLevel !== null && freeWarriorsFromSceptre.value !== null && freeWarriorsFromSceptre.value > 0) {
    diagnostic('sceptre', 'sceptre-overlap', 'Discipline aura (Stoic Sceptre) and free sceptre Warriors (Rattling Sceptre) are both active. In one weapon set, a single sceptre grants only one of them.')
  }
  const groups = catalog.skills.filter(skill => !skill.disabled_reason).map(skill => {
    keys(overrides.groups?.[skill.id], ['base_level', 'effective_level', 'quality', 'unlocked', 'summoned', 'support_sockets', 'base_spirit', 'presence'], `group ${skill.id}`)
    const change = overrides.groups?.[skill.id] ?? {}
    ensure(change.unlocked === undefined || typeof change.unlocked === 'boolean', `Invalid ${skill.id} unlocked override`)
    ensure(change.support_sockets === undefined || validSupportSockets(change.support_sockets), `Support sockets for ${skill.id} must be a whole number from 2 to 5`)
    const groupSupportSockets: PlanningInput<number> = change.support_sockets !== undefined
      ? { value: change.support_sockets, kind: 'override', source: `planning override: ${skill.id} support sockets` }
      : overrides.support_sockets !== undefined
        ? { value: supportSockets, kind: 'override', source: 'planning override: support sockets' }
        : { value: defaultSupportSockets, kind: 'assumed', source: 'planning default: 4 support sockets (PoE2 range 2–5)' }
    keys(change.presence, ['present', 'acting', 'evidence'], `${skill.id} presence`)
    const { evidence: presenceEvidence, ...fractions } = change.presence ?? {}
    if (presenceEvidence !== undefined) {
      keys(presenceEvidence, ['source', 'patch', 'confidence', 'note'], `${skill.id} presence evidence`)
      ensure(validEvidence(presenceEvidence), `Invalid ${skill.id} presence evidence`)
    }
    const presence = input(normalizeMinionPresence(fractions), change.presence === undefined ? 'Unmeasured default: full presence and ability' : `planning override: ${skill.id} presence`, true)
    presence.evidence = presenceEvidence ? { ...presenceEvidence } : { source: presence.source, patch: catalog.source.game_patch, confidence: 'low', note: 'Declared mean per-unit encounter fractions: present means exists. Acting means able to act. No death, revival, independent-copy or joint-presence model.' }
    let observation: SkillObservation = {}, assumedLevel: number | undefined
    if (skill.id === 'frost-mage') observation = mage
    else if (skill.id === 'warrior') {
      observation = { effective_level: journal.current_minions.warrior_effective_level, base_level: Number(journal.equipment?.sceptre?.granted_skill?.match(/^Level (\d+) Skeletal Warrior Minion$/)?.[1]) || null }
      assumedLevel = research.damage_assumptions.warrior_effective_level
    } else if (skill.species) {
      observation = skill.species === bind.bound_monster ? bind : { unlocked: bind.unlocked }
      assumedLevel = research.damage_assumptions.spectre_effective_level
    } else if (skill.id === 'reaver') observation = journal.skills.skeletal_reaver ?? {}
    else if (skill.id === 'hound') observation = journal.skills.infernal_hound
    else if (skill.id === 'arsonist') assumedLevel = research.damage_assumptions.arsonist_effective_level
    for (const key of ['unlocked', 'summoned'] as const) ensure(observation[key] == null || typeof observation[key] === 'boolean', `Invalid ${skill.id} ${key}`)
    ensure(change.summoned === undefined || typeof change.summoned === 'boolean', `Invalid ${skill.id} summoned override`)
    const usesSkillGem = usesUncutSkillGem(skill)
    const followsCommonLevel = skill.id === 'warrior' && overrides.warrior_follows_common_level === true
    const usesSceptreLevel = skill.id === 'warrior' && !followsCommonLevel && warriorSceptreCombatLevel !== undefined
    const hasCustomEffectiveLevel = change.effective_level !== undefined || usesSceptreLevel
    const hasCustomBaseSpirit = change.base_spirit !== undefined
    if (followsCommonLevel || usesSceptreLevel) ensure(change.effective_level === undefined || integer(change.effective_level, 1), 'Invalid assumed warrior effective level')
    const levelOverride = followsCommonLevel
      ? commonCombatLevel
      : usesSceptreLevel
        ? warriorSceptreCombatLevel
        : change.effective_level === undefined
          ? sharedLevel
          : change.effective_level
    let effectiveLevel = numericInput(observation.effective_level, levelOverride, `${skill.id} effective level`, 1)
    if (followsCommonLevel) effectiveLevel.source = 'planning override: Warrior follows common gem level + bonus'
    else if (usesSceptreLevel) {
      effectiveLevel.source = gemLevelBonus > 0
        ? `planning override: sceptre Warrior level ${overrides.warrior_sceptre_level} + ${gemLevelBonus} bonus`
        : `planning override: sceptre Warrior level ${overrides.warrior_sceptre_level}`
    }
    if (skillGemsByLevel !== null && usesSkillGem && !hasCustomEffectiveLevel && maxOwnedSkillGem > 0 && skill.model_levels) {
      const minCut = skill.min_cut_level ?? 1
      const [minModelLv, maxModelLv] = skill.model_levels
      const ownedAboveMinCut = skillGemLevels.filter(lv => lv >= minCut && skillGemsByLevel[lv - 1] > 0)
      const supportedOwned = ownedAboveMinCut.filter(lv => lv + gemLevelBonus >= minModelLv && lv + gemLevelBonus <= maxModelLv)
      const unsupportedOwned = ownedAboveMinCut.filter(lv => lv + gemLevelBonus > maxModelLv)
      if (supportedOwned.length > 0) {
        const highestSupported = supportedOwned[supportedOwned.length - 1]
        effectiveLevel = input(highestSupported + gemLevelBonus, 'planning override: owned uncut skill gems by level', true)
        if (unsupportedOwned.length > 0) {
          diagnostic(
            skill.id,
            'unsupported-skill-gem-level',
            `Owned Lv ${unsupportedOwned.join(', Lv ')} skill gem with +${gemLevelBonus} bonus exceeds supported effective level ${skill.model_levels.join('–')} for ${skill.name} and is excluded. Lower supported owned gems still apply.`,
          )
        }
      } else {
        effectiveLevel = input(maxOwnedSkillGem + gemLevelBonus, 'planning override: owned uncut skill gems by level', true)
      }
    }
    if (effectiveLevel.value === null && assumedLevel !== undefined) {
      ensure(integer(assumedLevel, 1), `Invalid research ${skill.id} level`)
      effectiveLevel = input(assumedLevel, `research.damage_assumptions: ${skill.id}`, true)
    }
    ensure(change.quality === undefined || integer(change.quality), `Invalid legacy ${skill.id} quality`)
    const quality = numericInput(observation.quality, overrides.quality ?? defaultGemQuality, `${skill.id} quality`)
    if (overrides.quality === undefined) quality.source = 'planning default: common gem quality'
    const defaultInclusion = observation.summoned == null && skill.default_included !== undefined
    const summoned = change.summoned === undefined ? input(observation.summoned ?? skill.default_included, defaultInclusion ? `catalog: ${skill.id} default inclusion` : `journal: ${skill.id} summoned`, defaultInclusion) : input(change.summoned, `planning override: ${skill.id} summoned`, true)
    const level = effectiveLevel.value
    const reservation = skill.reservation
    const baseCost = reservation.constant ?? (level !== null && reservation.levels && reservation.costs && level >= reservation.levels[0] && level <= reservation.levels[1] ? [reservation.costs[level - reservation.levels[0]], reservation.costs[level - reservation.levels[0]]] as [number, number] : null)
    ensure(change.base_spirit === undefined || range(change.base_spirit), `Invalid ${skill.id} base reservation override`)
    const baseSpirit = input(change.base_spirit ?? baseCost, change.base_spirit ? `planning override: ${skill.id} base Spirit` : `catalog: ${reservation.source}`, true)
    if (change.base_spirit === undefined && reservation.evidence) baseSpirit.evidence = { ...reservation.evidence }
    const applicableEfficiency = reservationEfficiency(skill, reservationModifiers)
    if (baseSpirit.value) calculateArmy([{ name: skill.name, count: 1, base_spirit: baseSpirit.value, role: 'Reservation validation' }], applicableEfficiency)
    const grantAvailable = skill.grant === 'sceptre'
      ? observation.base_level != null
      : skill.grant === 'ascendancy' && (
        change.unlocked === true
        || (change.unlocked !== false && (observation.unlocked === true || (skill.id === 'hound' && ascendancy?.class === 'infernalist')))
      )
    const missing: string[] = []
    if (skill.min_cut_level !== null) {
      if (skillGemsByLevel !== null && usesSkillGem) {
        if (maxOwnedSkillGem < skill.min_cut_level) missing.push(`an owned skill gem of level ${skill.min_cut_level}+ to engrave ${skill.gem} (highest owned: ${maxOwnedSkillGem > 0 ? `Lv ${maxOwnedSkillGem}` : 'none'})`)
      } else if (commonGemLevel < skill.min_cut_level) {
        missing.push(`common gem level ${skill.min_cut_level} to engrave ${skill.gem} (current: ${commonGemLevel})`)
      }
    }
    if (skill.grant === 'ascendancy' && !grantAvailable) missing.push('ascendancy grant')
    if (skill.model_levels === null || Object.values(skill.coverage).some(c => c === 'unscored')) missing.push('ordinary attack/pool model')
    if (level === null) missing.push('effective level')
    else if (skill.model_levels && (level < skill.model_levels[0] || level > skill.model_levels[1])) missing.push(`supported effective level ${skill.model_levels.join('–')}`)
    if (baseSpirit.value === null) missing.push('base reservation')
    for (const reason of missing) diagnostic(skill.id, 'incomplete-group', `Missing ${reason}. This does not invalidate candidates without ${skill.name}.`)
    return {
      id: skill.id, skill, gem: skill.gem, species: skill.species, revivingType: skill.reviving_type,
      usesSkillGem, hasCustomEffectiveLevel, hasCustomBaseSpirit,
      actorsPerCount: skill.pack ? level !== null && skill.model_levels && level >= skill.model_levels[0] && level <= skill.model_levels[1] ? skill.pack.sizes[level - skill.model_levels[0]] + (skill.pack.quality_per_actor ? Math.floor(quality.value! / skill.pack.quality_per_actor) : 0) : null : skill.id === 'hound' && loyalPack ? 3 : 1,
      observed: { unlocked: observation.unlocked ?? null, summoned: input(observation.summoned, `journal: ${skill.id} summoned`) },
      inputs: { effectiveLevel, quality, summoned, baseSpirit, presence, supportSockets: groupSupportSockets },
      grantAvailable,
      freeCount: skill.id === 'warrior' && grantAvailable ? freeWarriorsFromSceptre.value! : 0,
      eligible: missing.length === 0, missing,
    }
  })
  for (const message of catalog.limits) diagnostic('model', 'coverage-limit', message)
  // Pins are user constraints. An unmet pin empties the search rather than silently unpinning.
  const pinned = requiredGroups.map(id => groups.find(g => g.id === id)!)
  for (const g of pinned) {
    const name = g.skill.name
    if (!g.eligible) diagnostic('pins', 'pinned-unavailable', `Pinned ${name} is unavailable. It requires ${g.missing.join(' and ')}. Unpin it or adjust the inputs.`)
    else if (g.inputs.summoned.value === false || g.skill.grant === 'ascendancy' && g.inputs.summoned.value !== true) diagnostic('pins', 'pinned-disabled', `Pinned ${name} is not enabled in the minion pool. Enable or unpin it.`)
  }
  const pinnedCompanions = pinned.filter(g => g.skill.tags.includes('companion'))
  if (pinnedCompanions.length > defaultCompanionLimit) diagnostic('pins', 'pinned-companions', `Pinned ${pinnedCompanions.map(g => g.skill.name).join(' and ')} exceed the default limit of one Companion. Unpin all but one.`)
  if (skillGemsByLevel !== null) {
    const pinnedSkillGems = pinned.filter(g => g.eligible && g.usesSkillGem)
    if (pinnedSkillGems.length && matchSkillInventory(pinnedSkillGems.map(g => g.skill.min_cut_level!), skillGemsByLevel) === null) {
      diagnostic('pins', 'pinned-skill-gems', `Pinned ${pinnedSkillGems.map(g => g.skill.name).join(', ')} cannot fit in your owned skill gems (${formatSkillInventory(skillGemsByLevel)}). Each distinct Uncut Skill Gem skill or Bind Spectre species needs its own gem at or above its unlock level. Unpin a minion or add skill gems.`)
    }
  }
  if (spirit.value !== null && pinned.every(g => g.inputs.baseSpirit.value !== null)) {
    const masterySupport = catalog.supports.find(s => s.name === 'Minion Mastery')
    const masteryAllowed = masterySupport !== undefined && !excludedSupports.includes('Minion Mastery')
    const maxMasteryByGems = !masteryAllowed ? 0
      : supportGemsByLevel !== null ? supportGemsByLevel[masterySupport.tier - 1]
        : (maxSupportGems ?? Infinity)
    const maxMasteryByAttr = !masteryAllowed ? 0
      : attributeLimits !== null && attributeLimits[attributeIndex(masterySupport.attribute)] !== null
        ? Math.floor(attributeLimits[attributeIndex(masterySupport.attribute)]! / masterySupport.attribute_cost)
        : Infinity
    const maxMasteryCopies = Math.min(maxMasteryByGems, maxMasteryByAttr)
    const savings: number[] = []
    let baseMinimum = 0
    for (const g of pinned) {
      const efficiency = reservationEfficiency(g.skill, reservationModifiers)
      const baseCost = calculateArmy([{ name: g.skill.name, count: Math.max(1, g.freeCount), free_count: g.freeCount, base_spirit: g.inputs.baseSpirit.value!, role: 'Pinned minimum' }], efficiency).max
      baseMinimum += baseCost
      if (maxMasteryCopies > 0 && masterySupport && masterySupport.compatible_groups.includes(g.id) && !g.hasCustomBaseSpirit && g.freeCount === 0 && (g.inputs.supportSockets.value ?? supportSockets) >= 1) {
        const masteryBase = baseSpiritForSkillGem(g, undefined, gemLevelBonus, ['Minion Mastery'])
        if (masteryBase !== null) {
          const masteryCost = calculateArmy([{ name: g.skill.name, count: 1, free_count: 0, base_spirit: masteryBase, role: 'Pinned minimum with Minion Mastery' }], efficiency).max
          if (masteryCost < baseCost) savings.push(baseCost - masteryCost)
        }
      }
    }
    savings.sort((a, b) => b - a)
    const maxSaving = savings.slice(0, maxMasteryCopies).reduce((sum, s) => sum + s, 0)
    const minimum = baseMinimum - maxSaving
    if (minimum > spirit.value) diagnostic('pins', 'pinned-spirit', `Pinned minions require at least ${minimum} Spirit, available Spirit is ${spirit.value}.`)
  }
  diagnostic('presence', 'buff-correlation-unmodeled', 'Configured reviving types retain Muster credit at zero living presence. Zero-present groups provide no automatic Shock. Shock reliability and correlation are unmodeled. Spirit uses selected integer counts throughout.')
  return {
    catalog, assumptionEvidence: Object.fromEntries(Object.entries(research.assumption_evidence).map(([key, evidence]) => {
      const value = research.damage_assumptions[key as keyof DamageAssumptions]
      return [key, value === undefined ? { ...evidence } : { ...evidence, value }] as [string, AssumptionEvidence & { value?: DamageAssumptions[keyof DamageAssumptions] | BossPresetId }]
    })), modelAssumptions: research.model_assumptions, resources: { stage, spirit, freeWarriorsFromSceptre, disciplineLevel, extraShield, sceptreMods, ascendancy, mapMods, uniques, supportSockets, maxSupportGems, supportGemsByLevel, skillGemsByLevel, gemLevelBonus, attributeLimits, requireFullSupports, loyalPack, reservationModifiers, requiredGroups, excludedSupports, allowedSupports }, groups,
    eligibleGroups: groups.filter(g => g.eligible),
    diagnostics,
  }
}
