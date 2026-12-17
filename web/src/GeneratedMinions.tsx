import { batch, createContext, createEffect, createMemo, createSignal, createUniqueId, For, Index, on, onCleanup, onMount, Show, splitProps, untrack, useContext, type JSX } from 'solid-js'
import { minions } from './data'
import { gameIcons as icons } from './icons'
import { bossPresetUnmodeledNote, formatBossPresetResistances, getBossPresetDefinition, isBossPresetId, mapBossPresets, pinnacleBossPresets, resolveBossPreset } from './boss-presets'
import { armourBreakHorizonRange, armyIceArmourMultiplier, ascendancyBaseClasses, ascendancyClassLabels, ascendancyOverrideForClass, blackenedHeartMagnitudePer100Mana, calculateArmyArmourBreak, countActiveMapModifiers, defaultArmourBreakHorizonSeconds, defaultRageMode, effectiveGemLevelWithSupports, effectiveMapElementalResistance, effectiveMapFreezeThreshold, hasMinionMastery, minionActorCount, armyCode, defaultFreezeWindow, defaultRankingObjective, disciplineExtraShield, disciplineLevelRange, formatAscendancyNodeBadge, formatAscendancyScoredSummary, formatAscendancySummary, formatMapModifiersSummary, formatSceptreMods, formatSceptreModsBadge, freezeThresholdSummary, getAscendancyMeta, iceArmourBaseMaxUptime, infernalistNodes, lichMaxManaLimit, lichNodes, mapIncomingDpsMultiplier, mapLifeMultiplier, mapModifierLimits, mapModifierPresets, mapModifierTierHints, maxEffectiveGemLevel, normalizeMapModifiers, packCoverageSummary, packFormationLabels, rankingObjectives, sceptreModLimits, unholyMightBaseGainPercent, unscoredAscendancyNotes, type ArmyArmourBreak, type AscendancyClass, type AscendancyOverrides, type DamageMetric, type HitRange, type InfernalistAscendancyOverrides, type InfernalistNodeKey, type LichAscendancyOverrides, type LichNodeKey, type MapModifierKey, type MapModifiers, type MinionUnit, type RageMode, type RankingObjective, type SceptreMods } from './minion-budget'
import { attributionLine, attributionSummary, attributionTags, compareCustomArmy, comparisonCaseLabels, fitBreakdownLine, prepareMinionComparison, rankingObjectiveLabel, type compareMinionOptions, type ComparisonProgress, type MinionComparisonCase, type MinionComparisonOptions } from './minion-comparison'
import type { MinionAllocation } from './minion-search'
import { comparisonCacheKey, defaultComparisonCacheSize, LruCache, stabilityCacheKey } from './comparison-cache'
import { applyProgressionStageOverrides, attributeIndex, attributeLabels, attributeShortLabels, candidateAttributeUsage, candidateSkillInventoryUsage, candidateSupportInventoryUsage, canonicalAscendancy, canonicalAttributeLimits, canonicalMapModifiers, canonicalProgressionStage, canonicalSceptreMods, canonicalUniqueIds, defaultGemLevel, defaultGemQuality, defaultProgressionStage, defaultPublicJournal, defaultRequireFullSupports, defaultSupportSockets, formatAttributeLimits, formatAttributeUsage, formatAttributeUsageDetail, formatGroupSpiritBadge, formatSkillGemAssignments, formatSkillInventory, formatSkillInventoryUsage, formatSpectreBindLocation, formatSpiritBreakpoints, formatSupportInventory, formatSupportInventoryUsage, fullSupportsLimitIssue, getProgressionStage, isProgressionStage, isUndeadMinion, isUnlimitedSkillCount, isUnlimitedSupportCount, matchesProgressionStagePreset, nextSpiritBreakpoints, normalizeAscendancy, normalizeAttributeLimits, normalizePlanningMapModifiers, normalizeSceptreMods, normalizeSkillGemsByLevel, normalizeSupportGemsByLevel, omitDisabledMinionOverrides, progressionStages, reservationEfficiency, reservationGroupSummary, reservationPassives, reservationScopeLabels, reservationModifierText, reservationSummary, retiredReservationPassives, searchConstraintSummary, skillGemBudgetSummary, skillGemLevels, skillInventoryTotal, supportAttributes, supportGemBudgetSummary, supportGemLevels, supportInventoryTotal, supportSocketRange, supportSocketSummary, type Attribute, type AttributeLimits, type AttributeLimitTuple, type CustomReservationModifier, type PlanningOverrides, type PlanningSnapshot, type ProgressionStage, type SkillGemLevel, type SkillGemLevelCount, type SkillGemsByLevel, type SupportGemLevel, type SupportGemLevelCount, type SupportGemsByLevel, type UniqueItemId } from './minion-planning'
import { bruteCoverageWarning, clericCoverageWarning, ravenousSwarmCoverageWarning, rhoaCoverageWarning, spectreCoverageWarnings, wolfCoverageWarning, stormCoverageWarning, minionActionSummary, minionDeliveryDetails } from './minion-delivery'
import { calculateSpiritTotal, type SpiritHelperInputs } from './spirit-helper'
import { encodeShareUrl, legacyPreV4GemLevelBonus, legacyPreV4Spirit, legacyV1FreeWarriors, legacyV2FreeWarriors, publicDefaultBudget as defaultBudget, publicDefaultInputs as initialDefaultInputs, publicDefaultLevels as defaultLevels, type ShareDecodeResult, type ShareState } from './share-url'
import { buildWrongNumberIssueUrl, formatBrowserContext, readConfiguredIssuesUrl, REPO_URL, resolveIssuesUrl } from './issue-link'
import { clearUniquesFromOverrides, findUniqueSceptreConflict, formatUniqueItemsBadge, formatUniqueItemsSummary, formatUniqueSceptreOverlapWarning, formatUniqueSceptreStageSkipNotice, formatUniqueSceptreSwitchNotice, isUniqueItemId, toggleUniqueInOverrides, uniqueItemsByUiGroup } from './unique-items'
import { exportGggBuild } from './ggg-build'
import { exportLineupToPobCode, importPobCode, type PobImportSuccess } from './pob-code'
import type { ComparisonRequest, ComparisonResponse, StabilityRequest } from './minion-comparison.worker'
import { CalculationTrace, type LineupIssueUrl } from './CalculationTrace'
import { compactTraceLines } from './minion-trace'
import { buildSuperCopyMarkdown } from './super-copy'
import { formatPresetRank, planDistinctPresetCases, stabilityDisclaimer, summarizeRankingStability, type RankingStabilitySummary } from './ranking-stability'
import { AreaPowerDrawer } from './AreaPowerDrawer'
import {
  comparePowerLevels,
  defaultHoldThresholdSeconds,
  defaultRareKillThresholdSeconds,
  formatAreaSeconds,
  formatPowerCeilings,
  formatPowerDetail,
  formatPowerHeadline,
  formatPowerLimiter,
  formatThresholdSeconds,
  holdThresholdRange,
  rareKillThresholdRange,
  summarizePowerLevel,
  type PowerLevelSummary,
} from './area-power'
import { estimateAreaCadence, estimateBossEncounter, formatExpectedHits, formatOverkillPercent, type BossEncounterEstimate, type DiscreteKillTimeResult } from './cadence-kill-time'
import { monsterTableLevelRange } from './monster-tables'
import RecommendedSupportsTooltip from './RecommendedSupportsTooltip'
import { buildModeledSupportIndex, getRecommendedSupportsForSkill, type RecommendedSkillInput } from './recommended-supports'

type Comparison = ReturnType<typeof compareMinionOptions>
type GroupOverride = NonNullable<PlanningOverrides['groups']>[string]
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const range = (min: number, max: number) => min === max ? number.format(min) : `${number.format(min)}–${number.format(max)}`
const encounterLabels = { averageDps: 'Average DPS', singleTarget: 'Boss DPS', multipleMobs: 'Pack DPS' }
const encounterShortLabels = { averageDps: 'Avg DPS', singleTarget: 'Boss DPS', multipleMobs: 'Pack DPS' }
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const percent = (uptime: number) => Number((100 * uptime).toPrecision(15))
const optionalPercent = (uptime: number | undefined) => uptime === undefined ? '' : percent(uptime)
const freezeTime = (seconds: number | null) => seconds === null ? 'No modeled buildup' : `~${decimal.format(seconds)}s`
const selectableSkills = minions.planning_catalog.skills.filter(skill => !skill.disabled_reason)
const hiddenSkills = minions.planning_catalog.skills.filter(skill => skill.disabled_reason)

export const savedInputsKey = 'path-of-summoner:inputs:v1'
export const savedInputsVersionKey = 'path-of-summoner:inputs-version'
const savedInputsVersionValue = '4'
export const stepsOpenKey = 'path-of-summoner:steps-open:v1'
// Quiet period after the last draft edit before valid, changed inputs apply automatically.
export const autoCompareDelayMs = 500
// Minimum visible feedback duration on every explicit Compare click.
export const compareFeedbackMinMs = 1000
export const downloadRevokeDelayMs = 1000
// Brief pause after primary #1..#10 render before starting the background sensitivity stability pass.
export const stabilityStartDelayMs = 40
// Some browsers cancel a download whose blob URL is revoked during the click, so revocation waits briefly and flushes on unmount.
function useBlobDownload() {
  const pendingDownloads = new Map<ReturnType<typeof setTimeout>, string>()
  onCleanup(() => {
    for (const [timer, url] of pendingDownloads) {
      clearTimeout(timer)
      URL.revokeObjectURL(url)
    }
    pendingDownloads.clear()
  })
  return (filename: string, contents: string, mimeType: string) => {
    const url = URL.createObjectURL(new Blob([contents], { type: mimeType }))
    try {
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
    } catch (e) {
      URL.revokeObjectURL(url)
      throw e
    }
    const timer = setTimeout(() => {
      pendingDownloads.delete(timer)
      URL.revokeObjectURL(url)
    }, downloadRevokeDelayMs)
    pendingDownloads.set(timer, url)
  }
}
const formatLocalTime = (date = new Date()) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
export const spectreEstimateChipLabel = 'Spectre · 1.0 estimate'
export const spectreEstimateDetail = "Spell damage uses 1.0 Summon Spectre ×1.25 without the pre-1.0 attack ratio. Attack Spectres keep pinned 1.0 actor tables and estimated attack scaling. Vaal Guard (32), Plague Harvester (60) and Forgotten Stag (65) use GhazzyTV 1.0 creator-observation Spirit defaults (2026-12-13, base vs build-reduced unknown), while other Spectres keep pre-1.0 costs."
export const spectreEstimateCopyNote = `Note: ${spectreEstimateChipLabel}. ${spectreEstimateDetail}`
export const automaticAttacksScopeNote = "Scores count only the minions' own automatic attacks. Command skills you trigger are not included."
export const hasBindSpectre = (candidate: Pick<Comparison['rows'][number]['candidate'], 'allocations'>, snapshot: PlanningSnapshot) =>
  candidate.allocations.some(a => a.count > 0 && snapshot.groups.find(g => g.id === a.group)?.species != null)
type StepsOpenState = { step1: boolean; step2: boolean }
type StoredStepsOpen = { state: StepsOpenState; hasStoredPreference: boolean }
function readStepsOpenPreference(): StoredStepsOpen {
  try {
    const raw = globalThis.localStorage?.getItem(stepsOpenKey)
    if (raw == null) return { state: { step1: true, step2: true }, hasStoredPreference: false }
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { state: { step1: true, step2: true }, hasStoredPreference: false }
    const hasStep2 = typeof parsed.step2 === 'boolean'
    return {
      state: {
        step1: typeof parsed.step1 === 'boolean' ? parsed.step1 : true,
        step2: hasStep2 ? parsed.step2 : true,
      },
      hasStoredPreference: hasStep2,
    }
  } catch {
    return { state: { step1: true, step2: true }, hasStoredPreference: false }
  }
}
function writeStepsOpen(state: StepsOpenState) {
  try {
    globalThis.localStorage?.setItem(stepsOpenKey, JSON.stringify(state))
  } catch {
    // Ignore denied or full storage so card collapse/expand never throws.
  }
}
// Keep the address bar on the applied setup. Query-free when everything is default.
function replaceShareUrl(query: string) {
  try {
    const { location, history } = globalThis
    if (!location || !history) return
    const next = `${location.pathname}${query}${location.hash}`
    if (next !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(null, '', next)
  } catch {
    // Sandboxed frames can refuse history updates. The calculator keeps working.
  }
}
const shareLink = (query: string) => `${globalThis.location.origin}${globalThis.location.pathname}${query}${globalThis.location.hash}`
const activeShareLink = (query: string) => globalThis.location ? `${globalThis.location.origin}${globalThis.location.pathname}${query}` : (query || '/')
const inputKey = (inputs: PlanningOverrides) => JSON.stringify(inputs, (_key, value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))) : value)
const currentOverrides = ({ stage, attributes, sceptre_mods, ascendancy, map_mods, uniques, purchases, groups, ...rest }: PlanningOverrides): PlanningOverrides => {
  const cleanedGroups = Object.fromEntries(Object.entries(groups ?? {}).map(([id, { base_level, quality, ...settings }]) => [id, settings]))
  const cleanedAttributes = canonicalAttributeLimits(attributes)
  let cleanedStage: ProgressionStage | undefined = stage
  try {
    const validated = canonicalProgressionStage(stage)
    cleanedStage = validated === defaultProgressionStage ? undefined : validated
  } catch { cleanedStage = stage }
  let cleanedSceptreMods: SceptreMods | undefined = sceptre_mods
  try { cleanedSceptreMods = canonicalSceptreMods(sceptre_mods) } catch { cleanedSceptreMods = sceptre_mods }
  let cleanedAscendancy: AscendancyOverrides | undefined = ascendancy
  try { cleanedAscendancy = canonicalAscendancy(ascendancy) } catch { cleanedAscendancy = ascendancy }
  let cleanedMapMods: MapModifiers | undefined = map_mods
  try { cleanedMapMods = canonicalMapModifiers(map_mods) } catch { cleanedMapMods = map_mods }
  let cleanedUniques: string[] | undefined = uniques
  try { cleanedUniques = canonicalUniqueIds(uniques) } catch { cleanedUniques = uniques }
  const extra = { ...(cleanedStage ? { stage: cleanedStage } : {}), ...(cleanedAttributes ? { attributes: cleanedAttributes } : {}), ...(cleanedSceptreMods ? { sceptre_mods: cleanedSceptreMods } : {}), ...(cleanedAscendancy ? { ascendancy: cleanedAscendancy } : {}), ...(cleanedMapMods ? { map_mods: cleanedMapMods } : {}), ...(cleanedUniques ? { uniques: cleanedUniques } : {}) }
  if (rest.warrior_follows_common_level !== true && rest.warrior_sceptre_level !== undefined) {
    const { effective_level: _ignored, ...restWarrior } = cleanedGroups.warrior ?? {}
    if (Object.keys(restWarrior).length) cleanedGroups.warrior = restWarrior
    else delete cleanedGroups.warrior
    return { ...rest, ...extra, ...(Object.keys(cleanedGroups).length ? { groups: cleanedGroups } : {}) }
  }
  // Preserve the former shared Warrior level once when loading older inputs.
  return { ...rest, ...extra, groups: { ...cleanedGroups, warrior: { ...cleanedGroups.warrior, effective_level: cleanedGroups.warrior?.effective_level ?? (rest.effective_level ?? defaultGemLevel) + (rest.gem_level_bonus ?? 0) } } }
}
// Migrate a legacy final Warrior level once to warrior_sceptre_level when representable (effective_level > gem_level_bonus),
// preserving the exact effective Warrior level. Unrepresentable legacy levels (effective_level <= gem_level_bonus) stay final until edited.
function migrateLegacyWarriorLevel(inputs: PlanningOverrides): PlanningOverrides {
  if (inputs.warrior_follows_common_level === true || inputs.warrior_sceptre_level !== undefined) return inputs
  const legacyLevel = inputs.groups?.warrior?.effective_level
  if (legacyLevel === undefined) return inputs
  const bonus = inputs.gem_level_bonus ?? defaultBudget.gem_level_bonus
  if (!Number.isSafeInteger(legacyLevel) || !Number.isSafeInteger(bonus) || legacyLevel <= bonus || legacyLevel - bonus > 20) return inputs
  const { effective_level: _removed, ...restWarrior } = inputs.groups!.warrior!
  const nextGroups = { ...inputs.groups }
  if (Object.keys(restWarrior).length) nextGroups.warrior = restWarrior
  else delete nextGroups.warrior
  const next: PlanningOverrides = { ...inputs, warrior_follows_common_level: false, warrior_sceptre_level: legacyLevel - bonus }
  if (Object.keys(nextGroups).length) next.groups = nextGroups
  else delete next.groups
  return next
}
const planningLabels: Record<string, string> = {
  stage: 'Starting stage assumption',
  spirit: 'Total Spirit', free_warriors_from_sceptre: 'Free Warriors from sceptre', discipline_level: 'Discipline aura (Stoic Sceptre)', sceptre_mods: 'Sceptre ally mods', ascendancy: 'Ascendancy', map_mods: 'Map modifiers', uniques: 'Unique items', support_sockets: 'Default support sockets per skill', max_support_gems: 'Support gem limit', support_gems_by_level: 'Support gems by level', skill_gems_by_level: 'Skill gems by level', attributes: 'Support attribute limits', require_full_supports: 'Require full support sets', loyal_pack: 'Loyal Pack (+2 Infernal Hounds)', effective_level: 'Gem level', quality: 'Common gem quality',
  gem_level_bonus: '+ Minion skill levels',
  warrior_follows_common_level: 'Warrior follows Gem level + Minion skill levels',
  warrior_sceptre_level: 'Warrior sceptre level',
  bones_of_ullr_efficiency_percent: 'Bones of Ullr efficiency',
  'target.boss_preset': 'Endgame boss preset', 'target.level': 'Enemy level', 'target.armour': 'Enemy armour', 'target.life': 'Target Life',
  cold_resistance: 'Effective Cold resistance', fire_resistance: 'Effective Fire resistance', lightning_resistance: 'Effective Lightning resistance', chaos_resistance: 'Effective Chaos resistance',
  warrior_attack_uptime: 'Melee uptime', ranged_firing_uptime: 'Ranged uptime', lightning_firing_uptime: 'Lightning Wraith firing uptime', shock_uptime: 'Assumed Shock uptime', ice_armour_uptime: 'Ice Armour uptime (opt-in)', armour_break_horizon_seconds: 'Fight horizon (Armour Break & Rage)', armour_break_uptime: 'Armour Break uptime override', rage_mode: 'Rage mode',
  uptime_basis: 'Firing basis', pack_targets: 'Pack targets', freeze_threshold: 'Target Freeze threshold', pack_freeze_threshold: 'Pack Freeze threshold', freeze_window: 'Freeze usefulness window',
  pack_formation: 'Pack formation', pack_radius_metres: 'Pack radius (m)', unknown_pack_coverage: 'Unknown Wraith coverage', pierce_followthrough: 'Aligned Pierce follow-up',
  enemy_cold_resistance: 'Effective Cold resistance', base_spirit: 'Base Spirit reservation', unlocked: 'Unlocked', summoned: 'Available', present: 'Present', acting: 'Able to act',
  source: 'Source', patch: 'Patch', confidence: 'Confidence', note: 'Note',
}
function planningValues(inputs: object, path: string[] = []): { label: string; value: string }[] {
  return Object.entries(inputs).flatMap(([key, value]) => {
    if (value === undefined) return []
    if (key === 'reservation_efficiency') {
      const efficiency = value as NonNullable<PlanningOverrides['reservation_efficiency']>
      return [
        ...(efficiency.passives ?? []).map(id => {
          const preset = reservationPassives.find(p => p.node_id === id)
          if (preset) return { label: 'Reservation passive', value: reservationModifierText({ ...preset, id: `passive:${id}` }) }
          const retired = retiredReservationPassives.find(p => p.node_id === id)
          return { label: 'Reservation passive (inactive in 1.0.0)', value: `${retired?.name ?? `Node ${id}`}: 0% for modeled minions (non-Minion Skills only in 1.0.0)` }
        }),
        ...(efficiency.custom ?? []).map(row => ({ label: 'Custom reservation', value: reservationModifierText(row) })),
      ]
    }
    if (key === 'discipline_level') {
      const level = value as number
      if (typeof level === 'number' && Number.isSafeInteger(level) && level >= disciplineLevelRange[0] && level <= disciplineLevelRange[1]) {
        return [{ label: planningLabels.discipline_level, value: `Discipline Lv ${level} (+${number.format(disciplineExtraShield(level))} ES, 0 Spirit)` }]
      }
      return [{ label: planningLabels.discipline_level, value: String(value) }]
    }
    if (key === 'sceptre_mods') {
      try {
        const normalized = normalizeSceptreMods(value)
        return normalized ? [{ label: planningLabels.sceptre_mods, value: formatSceptreMods(normalized) }] : []
      } catch {
        return [{ label: planningLabels.sceptre_mods, value: 'Invalid value' }]
      }
    }
    if (key === 'ascendancy') {
      try {
        const normalized = normalizeAscendancy(value)
        return normalized ? [{ label: planningLabels.ascendancy, value: formatAscendancySummary(normalized) }] : []
      } catch {
        return [{ label: planningLabels.ascendancy, value: 'Invalid value' }]
      }
    }
    if (key === 'map_mods') {
      try {
        const normalized = normalizePlanningMapModifiers(value)
        return normalized ? [{ label: planningLabels.map_mods, value: formatMapModifiersSummary(normalized) }] : []
      } catch {
        return [{ label: planningLabels.map_mods, value: 'Invalid value' }]
      }
    }
    if (key === 'uniques') {
      try {
        const normalized = canonicalUniqueIds(value as string[])
        return normalized ? [{ label: planningLabels.uniques, value: formatUniqueItemsSummary(normalized) }] : []
      } catch {
        return [{ label: planningLabels.uniques, value: 'Invalid value' }]
      }
    }
    if (key === 'max_support_gems' && !path.length) {
      const byLevel = (inputs as PlanningOverrides).support_gems_by_level
      if (byLevel && supportGemLevels.some(level => byLevel[level] !== undefined)) return []
    }
    if (key === 'support_gems_by_level') {
      try {
        const normalized = normalizeSupportGemsByLevel(value)
        return normalized ? [{ label: 'Support gems by level', value: formatSupportInventory(normalized) }] : []
      } catch {
        return [{ label: 'Support gems by level', value: 'Invalid value' }]
      }
    }
    if (key === 'skill_gems_by_level') {
      try {
        const normalized = normalizeSkillGemsByLevel(value)
        return normalized ? [{ label: 'Skill gems by level', value: formatSkillInventory(normalized) }] : []
      } catch {
        return [{ label: 'Skill gems by level', value: 'Invalid value' }]
      }
    }
    if (key === 'attributes') {
      try {
        const normalized = normalizeAttributeLimits(value)
        return normalized ? [{ label: 'Support attribute limits', value: formatAttributeLimits(normalized) }] : []
      } catch {
        return [{ label: 'Support attribute limits', value: 'Invalid value' }]
      }
    }
    if (key === 'required_groups' || key === 'excluded_supports') {
      const names = (value as string[]).map(id => key === 'required_groups' ? minions.planning_catalog.skills.find(s => s.id === id)?.name ?? id : id)
      return names.length ? [{ label: key === 'required_groups' ? 'Pinned minions' : 'Excluded supports', value: names.join(', ') }] : []
    }
    const fullPath = [...path, key]
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return planningValues(value, fullPath)
    const group = fullPath[0] === 'groups' ? minions.planning_catalog.skills.find(s => s.id === fullPath[1])?.name : undefined
    const field = group && key === 'effective_level' ? 'Effective level'
      : group && key === 'support_sockets' ? 'Support sockets'
      : planningLabels[fullPath.join('.')] ?? planningLabels[key] ?? key
    const label = `${group ? `${group} · ` : ''}${fullPath.includes('evidence') ? 'Presence ' : ''}${field}`
    const formatBound = (n: number) => Number.isInteger(n) ? number.format(n) : String(n)
    const formatted = typeof value === 'boolean' ? value ? 'Yes' : 'No'
      : Array.isArray(value) ? (value.length === 2 && value.every(v => typeof v === 'number' && Number.isFinite(v))
        ? (value[0] === value[1] ? formatBound(value[0]) : `${formatBound(value[0])}–${formatBound(value[1])}`)
        : 'Invalid value')
      : key === 'stage' ? isProgressionStage(value) ? getProgressionStage(value).label : String(value)
      : key === 'boss_preset' ? isBossPresetId(value) ? getBossPresetDefinition(value).name : String(value)
      : key === 'uptime_basis' ? value === 'encounter' ? 'Whole encounter' : 'While able to act'
      : key === 'rage_mode' ? value === 'steady' ? 'Steady-state 30 Rage' : 'Ramped over fight horizon'
      : key === 'pack_formation' ? packFormationLabels[value as keyof typeof packFormationLabels]
      : key === 'unknown_pack_coverage' ? value === 'primary' ? 'First target only' : 'All targets within reach'
      : typeof value === 'number' ? !Number.isFinite(value) ? 'Invalid value'
        : key.endsWith('_uptime') || ['present', 'acting'].includes(key) ? `${percent(value)}%`
        : key === 'quality' || key.endsWith('_resistance') || key.endsWith('_percent') ? `${value}%`
        : key === 'freeze_window' || key === 'armour_break_horizon_seconds' ? `${value} seconds`
        : Number.isInteger(value) ? number.format(value) : String(value)
      : String(value)
    return [{ label, value: formatted }]
  })
}
function PlanningValues(props: { title: string; inputs: PlanningOverrides; emptyMessage: string }) {
  const values = createMemo(() => planningValues(props.inputs))
  return <details class="planning-values army-guidance" aria-label={props.title}>
    <summary>{props.title}</summary>
    <Show when={values().length} fallback={<p class="army-score-note">{props.emptyMessage}</p>}>
      <dl><For each={values()}>{entry => <div><dt>{entry.label}</dt><dd>{entry.value}</dd></div>}</For></dl>
    </Show>
  </details>
}
const searchLabels = { preparing: 'Preparing search', searching: 'Checking options', ranking: 'Ranking options', complete: 'Search complete' }
// Planning number fields report when the user clears them, so auto-compare waits instead of applying a fallback mid-edit.
const ClearedFields = createContext<{ report: (field: object, cleared: boolean) => void; has: (field: object) => boolean }>()
// A fallback is shown while the draft value is unset. Clearing a waitOnClear field keeps it blank until blur or apply.
function NumberInput(props: Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'value' | 'type' | 'onInput'> & {
  value: number | ''
  fallback?: number
  onValue: (value: number | undefined) => void
  waitOnClear?: boolean
}) {
  const [local, attributes] = splitProps(props, ['value', 'fallback', 'onValue', 'waitOnClear', 'onBlur'])
  const shown = (held = false) => local.value !== '' ? local.value : held ? '' : local.fallback ?? ''
  const initialValue = untrack(() => shown())
  const cleared = untrack(() => local.waitOnClear) ? useContext(ClearedFields) : undefined
  const field = {}
  onCleanup(() => cleared?.report(field, false))
  return <input {...attributes} type="number" placeholder={attributes.placeholder ?? (local.fallback === undefined ? undefined : String(local.fallback))} value={initialValue} ref={input => createEffect(() => {
    if (Number.isFinite(local.value)) cleared?.report(field, false)
    // Rewriting an equivalent number erases the browser's in-progress sign or decimal.
    const value = shown(cleared?.has(field))
    const number = value === '' ? NaN : value
    if (!Object.is(input.valueAsNumber, number) || value === '' && input.validity.badInput) input.value = Number.isFinite(number) ? String(number) : ''
  })} onBlur={event => {
    cleared?.report(field, false)
    if (typeof local.onBlur === 'function') local.onBlur(event)
  }} onInput={event => {
    const input = event.currentTarget
    batch(() => {
      local.onValue(input.value === '' && !input.validity.badInput ? undefined : input.valueAsNumber)
      cleared?.report(field, input.value === '' && !Number.isFinite(untrack(() => local.value)))
    })
  }} />
}
// Artwork provenance and icon mapping live in src/icons.ts and public/icons/sources.json.
const iconTints = new Map<string, string>()
function tintMinion(image: HTMLImageElement) {
  const card = image.closest<HTMLElement>('[data-minion]')
  if (!card) return
  let tint = iconTints.get(image.src)
  if (!tint) {
    let pixels: Uint8ClampedArray
    // Privacy-hardened browsers can block canvas reads. Cards then keep their default styling.
    try {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 16
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(image, 0, 0, 16, 16)
      pixels = context.getImageData(0, 0, 16, 16).data
    } catch { return }
    const rgb = [0, 0, 0]
    let total = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const channels = pixels.subarray(i, i + 3)
      // Favor visible, bright colors over transparent pixels and dark backgrounds.
      const weight = (Math.max(...channels) - Math.min(...channels)) * Math.max(...channels) * pixels[i + 3]
      for (let channel = 0; channel < 3; channel++) rgb[channel] += channels[channel] * weight
      total += weight
    }
    if (!total) return
    tint = `rgb(${rgb.map(value => Math.round(value / total)).join(' ')})`
    iconTints.set(image.src, tint)
  }
  card.style.setProperty('--card-tint', tint)
}
const GameIcon = (props: { name: string | undefined; tint?: boolean }) => <Show when={icons[props.name ?? '']}>{file => <img class="game-icon" src={`/icons/${file()}.webp`} alt="" width="24" height="24" loading="lazy" decoding="async" onLoad={props.tint ? event => tintMinion(event.currentTarget) : undefined} />}</Show>
const StatIcon = (props: { path: string }) => <svg class="stat-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d={props.path} /></svg>
const InputIcon = (props: { path: string }) => <svg class="input-icon" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d={props.path} /></svg>
const inputIconPaths = {
  spirit: 'M12 3c.5 3.5-3 5.5-3 9a5 5 0 0 0 10 0c0-2.5-1.5-4.5-3-6-.2 1.8-1.2 2.8-2.3 3C14 7 13.5 4.8 12 3Z',
  sceptre: 'M19 5l-2.5 2.5M14.5 9.5L4 20M14 4l6 6-4 1-3-3 1-4Z',
  ullr: 'M7 4v9l-2 2.5V19h14v-2.5l-5-2.5V4H7Z',
  gemLevel: 'M6 4h12l4 6-10 10L2 10l4-6ZM2 10h20M12 20l-4-10 4-6 4 6-4 10Z',
  gemBonus: 'M12 19V6M7 11l5-5 5 5M18 16v4M16 18h4',
  gemQuality: 'M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3Z',
  sockets: 'M8 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Zm15 0a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM8 12h8',
  supportLimit: 'M4 7h16M4 12h11M4 17h7',
  attributes: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3ZM12 12l8-4.5M12 12v9M12 12L4 7.5',
} as const
const actorCountNote = (unit: MinionUnit) =>
  unit.actors_per_count ? ` (${minionActorCount(unit)} ${unit.damage_profile === 'wolf_pack' ? 'wolves' : unit.damage_profile === 'hound' ? 'hounds' : unit.damage_profile === 'ravenous_swarm' ? 'swarms' : 'minions'})` : ''
// Catalog 1.0 table costs, GhazzyTV 1.0 creator observations (Vaal Guard 32, Plague Harvester 60, Forgotten Stag 65), and pre-1.0 costs for other Spectres are used by default. Players enter the base Spirit on their gem before efficiency.
const baseSpiritCaption = 'Catalog 1.0 table costs, GhazzyTV 1.0 creator observations (Vaal Guard 32, Plague Harvester 60, Forgotten Stag 65), and pre-1.0 costs for other Spectres are used by default. Enter the base Spirit shown on your skill gem before reservation efficiency. Bones of Ullr and passives apply on top.'
const defaultBaseSpiritCaption = (skill: PlanningSnapshot['groups'][number]['skill']) =>
  skill.species !== null
    ? skill.reservation.source === 'ghazzy_10_spectres'
      ? 'Blank uses 1.0 creator observation (base vs build-reduced unknown)'
      : 'Blank uses pre-1.0 Spectre cost'
    : skill.reservation.constant
      ? 'Blank uses fixed Spirit cost'
      : 'Blank uses 1.0 table cost'
const catalogBaseSpirit = (skill: PlanningSnapshot['groups'][number]['skill'], level: number) => {
  if (skill.reservation.constant) return range(...skill.reservation.constant)
  const { levels, costs } = skill.reservation
  if (levels && costs && Number.isInteger(level) && level >= levels[0] && level <= levels[1]) {
    const cost = costs[level - levels[0]]
    return range(cost, cost)
  }
  return ''
}
const notableReservationPassives = reservationPassives.filter(p => p.kind === 'notable')
const smallReservationPassives = reservationPassives.filter(p => p.kind === 'small')
const poolCommandNotes: Record<string, string> = {
  sniper: 'Gas Arrow command not scored',
  arsonist: 'Explosive Demise command not scored',
  'frost-mage': 'Ice Armour command off by default (opt-in Durability in Advanced)',
  'storm-mage': 'Death Storm command not scored',
  reaver: 'Enrage command and intrinsic Rage speed not scored',
  brute: 'Basic attacks only · Shattering Roar command and stun payoff not scored',
}
const isGroupIncluded = (group: PlanningSnapshot['groups'][number]) =>
  group.eligible && (group.inputs.summoned.value ?? (group.skill.grant !== 'ascendancy'))
const canUnlockAscendancy = (group: PlanningSnapshot['groups'][number]) =>
  group.skill.grant === 'ascendancy' && group.missing.length === 1 && group.missing[0] === 'ascendancy grant'
const canShowLevelControl = (group: PlanningSnapshot['groups'][number]) =>
  group.eligible || !group.missing.some(reason => reason.startsWith('common gem level') || reason.startsWith('an owned skill gem') || reason === 'ascendancy grant' || reason === 'ordinary attack/pool model')
function PoolLevelControl(props: {
  id: string
  label: string
  level: number
  isCustom: boolean
  autoLevel: number
  isWarrior?: boolean
  sceptreLevel?: number
  legacyFinal?: boolean
  gemLevelBonus?: number
  usesSkillInventory?: boolean
  mixed?: boolean
  onSet: (level: number) => void
  onReset: () => void
}) {
  const minLevel = 1
  const maxSceptreLevel = 20
  const maxEffectiveLevel = maxEffectiveGemLevel
  const bonus = () => props.gemLevelBonus ?? 0
  const warriorLimit = () => Math.min(maxSceptreLevel, Math.max(minLevel, maxEffectiveLevel - bonus()))
  const clamp = (value: number) => Math.min(props.isWarrior ? warriorLimit() : maxEffectiveLevel, Math.max(minLevel, value))
  const startSceptre = () => Math.max(minLevel, props.level - bonus())
  const stepBase = () => props.isWarrior
    ? (props.isCustom && props.sceptreLevel !== undefined ? props.sceptreLevel : startSceptre())
    : props.level
  const step = (delta: number) => props.onSet(clamp(stepBase() + delta))
  const lockCustom = () => {
    if (props.isWarrior) {
      const target = props.level > maxEffectiveLevel ? Math.max(minLevel, maxEffectiveLevel - bonus()) : startSceptre()
      props.onSet(clamp(target))
      return
    }
    props.onSet(clamp(props.level))
  }
  const decreaseDisabled = () => !props.mixed && (props.isWarrior && props.sceptreLevel !== undefined ? props.sceptreLevel <= minLevel : props.level <= minLevel)
  const increaseDisabled = () => !props.mixed && (props.isWarrior
    ? (stepBase() >= maxSceptreLevel || stepBase() + bonus() >= maxEffectiveLevel)
    : props.level >= maxEffectiveLevel)
  return <div class="minion-level-control" classList={{ 'is-custom': props.isCustom }} data-level-control={props.id}>
    <div class="minion-level-stepper" role="group" aria-label={props.isWarrior && props.sceptreLevel !== undefined ? `${props.label} sceptre level` : `${props.label} level`}>
      <button
        type="button"
        name={`${props.id}-level-decrease`}
        class="minion-level-step"
        aria-label={`Decrease ${props.label} level`}
        disabled={decreaseDisabled()}
        onClick={() => step(-1)}
      >−</button>
      <Show when={props.isCustom} fallback={
        <button
          type="button"
          name={`${props.id}-level-custom`}
          class="minion-level-readout is-auto"
          aria-label={`Set custom level for ${props.label}, currently Lv ${props.level} auto`}
          title={props.isWarrior
            ? `Following Gem level + Minion skill levels (Lv ${props.autoLevel}). Click to enter the level printed on your sceptre (+ Minion skill levels adds on top)`
            : props.usesSkillInventory
              ? `Uses owned skill gems (shown at best owned gem, Lv ${props.autoLevel}). Click to set a final custom level (include your + Minion skill levels)`
              : `Following Gem level + Minion skill levels (Lv ${props.autoLevel}). Click to set a final custom level (include your + Minion skill levels)`}
          onClick={lockCustom}
        >Lv {props.level} <span class="minion-level-auto">auto</span></button>
      }>
        <span
          class="minion-level-readout is-custom"
          data-level={props.level}
          data-sceptre-level={props.sceptreLevel}
          title={props.isWarrior
            ? props.sceptreLevel !== undefined
              ? bonus() > 0
                ? `Sceptre Lv ${props.sceptreLevel} + ${bonus()} Minion skill levels = Lv ${props.level}`
                : 'Sceptre printed level (+ Minion skill levels adds on top automatically)'
              : `Legacy final Warrior level (Lv ${props.level}). Edit or reset to use sceptre level + Minion skill levels`
            : 'Custom level is final: include your + Minion skill levels'}
        >{props.mixed ? 'Mixed' : props.isWarrior && props.sceptreLevel !== undefined ? `Sceptre Lv ${props.sceptreLevel}` : `Lv ${props.level}`}</span>
      </Show>
      <button
        type="button"
        name={`${props.id}-level-increase`}
        class="minion-level-step"
        aria-label={`Increase ${props.label} level`}
        disabled={increaseDisabled()}
        onClick={() => step(1)}
      >+</button>
    </div>
    <Show when={props.isCustom}>
      <button
        type="button"
        name={`${props.id}-level-reset`}
        class="minion-level-reset"
        aria-label={`Reset ${props.label} level to auto`}
        title={props.usesSkillInventory ? `Reset to owned skill gems (Lv ${props.autoLevel})` : `Reset to auto (Lv ${props.autoLevel})`}
        onClick={() => props.onReset()}
      >↺</button>
    </Show>
  </div>
}
function MinionPool(props: {
  snapshot?: PlanningSnapshot
  loyalPack: boolean
  pinned: string[]
  commonCombatLevel: number
  gemLevelBonus: number
  defaultSupportSockets: number
  hasCustomLevels: boolean
  hasCustomSockets: boolean
  hasFinalCustomLevels: boolean
  hasWarriorSceptreCustom: boolean
  hasSkillInventory: boolean
  levelStateFor: (id: string) => { level: number; isCustom: boolean; autoLevel: number; sceptreLevel?: number; legacyFinal?: boolean }
  customSocketsFor: (id: string) => number | undefined
  spectreLevelState: { level: number; isCustom: boolean; autoLevel: number; mixed: boolean }
  onSetLevel: (id: string, level: number) => void
  onResetLevel: (id: string) => void
  onSetSockets: (id: string, sockets: number | undefined) => void
  onSetSpectreLevel: (level: number) => void
  onResetSpectreLevel: () => void
  onResetAllLevels: () => void
  onResetAllSockets: () => void
  onInclude: (id: string, included: boolean) => void
  onIncludeAll: (ids: string[], included: boolean) => void
  onLoyalPack: (enabled: boolean) => void
  onPin: (id: string, pinned: boolean) => void
}) {
  const [showUnavailable, setShowUnavailable] = createSignal(false)
  const eligibleGroups = () => props.snapshot?.eligibleGroups ?? []
  const eligibleIds = () => eligibleGroups().map(group => group.id)
  const enableAllDisabled = () => !props.snapshot || eligibleGroups().every(isGroupIncluded)
  const disableAllDisabled = () => !props.snapshot || (!eligibleGroups().some(isGroupIncluded) && props.pinned.length === 0)
  return <details class="minion-pool army-guidance" aria-labelledby="minion-pool-title" open>
    <summary id="minion-pool-title">Minion pool</summary>
    <p class="army-score-note">Choose what the search may use and adjust individual gem levels or support sockets. Pin a minion to require it in every ranked lineup. Disable all clears any pins. Lineups update once you pause editing.</p>
    <div class="minion-pool-actions">
      <button type="button" name="minion-pool-enable-all" class="journal-button" disabled={enableAllDisabled()} onClick={() => props.onIncludeAll(eligibleIds(), true)}>Enable all</button>
      <button type="button" name="minion-pool-disable-all" class="journal-button" disabled={disableAllDisabled()} onClick={() => props.onIncludeAll(eligibleIds(), false)}>Disable all</button>
      <Show when={props.hasCustomLevels}>
        <button type="button" name="reset-all-levels" class="journal-button" title="Also clears levels on locked minions" onClick={() => props.onResetAllLevels()}>Reset all levels</button>
      </Show>
      <Show when={props.hasCustomSockets}>
        <button type="button" name="reset-all-sockets" class="journal-button" title="Reset every minion back to the default support socket count" onClick={() => props.onResetAllSockets()}>Reset all sockets</button>
      </Show>
      <label class="army-ranking"><input name="show-unavailable-minions" type="checkbox" checked={showUnavailable()} onChange={event => setShowUnavailable(event.currentTarget.checked)} />Show unavailable</label>
    </div>
    <Show when={props.hasFinalCustomLevels}>
      <p class="minion-custom-level-hint">{props.hasWarriorSceptreCustom ? 'Other custom levels are final: include your + Minion skill levels.' : 'Custom level is final: include your + Minion skill levels.'}</p>
    </Show>
    <Show when={props.snapshot} fallback={<p class="army-score-note">Enter valid planning inputs to see the pool.</p>}>{snapshot => <div class="minion-pool-columns">
      <For each={[false, true]}>{spectres => {
        const groups = () => snapshot().groups.filter(group => (group.species !== null) === spectres)
        const visible = () => groups().filter(group => group.eligible || showUnavailable() || props.pinned.includes(group.id)).map(group => group.id)
        const showSpectreLevel = () => spectres && groups().some(canShowLevelControl)
        return <fieldset>
          <Show when={showSpectreLevel()} fallback={<legend>{spectres ? 'Spectres' : 'Minions'}</legend>}>
            <legend class="spectre-legend">
              <span class="spectre-legend-row">
                <span class="spectre-legend-title">Bind Spectre</span>
                <PoolLevelControl
                  id="bind-spectre"
                  label="Bind Spectre"
                  level={props.spectreLevelState.level}
                  isCustom={props.spectreLevelState.isCustom}
                  autoLevel={props.spectreLevelState.autoLevel}
                  usesSkillInventory={props.hasSkillInventory}
                  mixed={props.spectreLevelState.mixed}
                  onSet={level => props.onSetSpectreLevel(level)}
                  onReset={() => props.onResetSpectreLevel()}
                />
              </span>
            </legend>
          </Show>
          <Show when={visible().length} fallback={<p class="army-score-note">No available {spectres ? 'Spectres' : 'minions'} at these inputs.</p>}>
            <div><For each={visible()}>{id => {
              const group = () => groups().find(group => group.id === id)!
              const included = () => isGroupIncluded(group())
              const pinned = () => props.pinned.includes(id)
              const levelState = () => props.levelStateFor(id)
              const customSockets = () => props.customSocketsFor(id)
              const showLevel = () => !spectres && canShowLevelControl(group())
              const bindLocation = () => spectres ? formatSpectreBindLocation(group().skill.bind_location) : null
              const bindLocationId = `${id}-bind-location`
              const describedBy = () => [!group().eligible && `${id}-requirements`, bindLocation() && bindLocationId].filter(Boolean).join(' ') || undefined
              return <>
                <div class="minion-pool-row" classList={{ 'is-pinned': pinned() }}>
                <label class="minion-pool-option" classList={{ 'is-unavailable': !group().eligible }}>
                  <input name={`${id}-presence`} type="checkbox" form="minion-planning" aria-label={`Allow ${group().skill.name}`} aria-describedby={describedBy()} checked={included()} disabled={!group().eligible && !canUnlockAscendancy(group())} onChange={event => props.onInclude(id, event.currentTarget.checked)} />
                  <GameIcon name={group().skill.name} />
                  <span>{group().skill.name}
                    <Show when={group().eligible && formatGroupSpiritBadge(snapshot(), group())}>{badge => <span class="minion-cost-badge" title={`${reservationGroupSummary(snapshot(), group())}${props.hasSkillInventory && group().usesSkillGem && !levelState().isCustom ? ' · shown at best owned skill gem' : ''}`}>{badge()}</span>}</Show>
                    <Show when={bindLocation()}>{location => <span id={bindLocationId} class="spectre-bind-location" data-bind-location={id}>{location()}</span>}</Show>
                    <Show when={poolCommandNotes[id]}>{note => <small>{note()}</small>}</Show><Show when={id === 'hound' && group().eligible}><small>{props.loyalPack && group().inputs.summoned.value === true ? '3 hounds (Loyal Pack)' : '1 hound'} · Infernalist · Instability command and Ignite aura not scored</small></Show><Show when={id === 'wolf-pack'}><small>{group().actorsPerCount === null ? 'Wolf count unavailable' : `${group().actorsPerCount} wolves per pack`} · Companion · basic attacks only</small></Show><Show when={id === 'cleric'}><small>Muster + capacity only · healing and revival unmodeled</small></Show><Show when={id === 'rhoa-companion'}><small>Opt-in unmounted attacks · riding unmodeled</small></Show><Show when={id === 'ravenous-swarm'}><small>{group().actorsPerCount === null ? 'Swarm count unavailable' : `${group().actorsPerCount} swarms per cast`} · Opt-in · hits + Poison + Armour Break · 0 HP pool</small></Show><Show when={id === 'vaal-guard'}><small>Opt-in · Explosive Grenade only · 1.0 estimate</small></Show><Show when={id === 'gargantuan-wasp'}><small>Opt-in · combo scored as one hit · 1.0 estimate</small></Show><Show when={id === 'plague-harvester'}><small>Opt-in · combo scored as one hit · 1.0 estimate</small></Show><Show when={id === 'powered-zealot'}><small>Opt-in · 1 Spark hit/cast estimate · rotation unmodeled</small></Show><Show when={id === 'unearthed-runecaster'}><small>Opt-in · Basic Spell only · Rune Blast unscored</small></Show><Show when={id === 'faridun-impaler'}><small>Opt-in · Basic Attack only · 10 skills + Bleed unscored</small></Show><Show when={id === 'forgotten-stag'}><small>Opt-in · Basic Attack only · Corrupted Blood and skills unscored</small></Show><Show when={!group().eligible}><small id={`${id}-requirements`}>{canUnlockAscendancy(group()) ? 'Requires Infernalist ascendancy — check to unlock, or pick Infernalist in Step 0.' : `Requires ${group().missing.join(' and ')}.`}</small></Show><Show when={pinned() && !included()}><small class="minion-pin-warning" id={`${id}-pin-warning`}>Pinned but not available. Unpin it or enable it to get lineups.</small></Show></span>
                </label>
                <div class="minion-pool-controls">
                  <Show when={showLevel()}>
                    <PoolLevelControl
                      id={id}
                      label={group().skill.name}
                      level={levelState().level}
                      isCustom={levelState().isCustom}
                      autoLevel={levelState().autoLevel}
                      isWarrior={id === 'warrior'}
                      sceptreLevel={levelState().sceptreLevel}
                      legacyFinal={levelState().legacyFinal}
                      gemLevelBonus={props.gemLevelBonus}
                      usesSkillInventory={props.hasSkillInventory && group().usesSkillGem}
                      onSet={level => props.onSetLevel(id, level)}
                      onReset={() => props.onResetLevel(id)}
                    />
                  </Show>
                  <select
                    name={`${id}-support-sockets`}
                    class="minion-sockets-select"
                    classList={{ 'is-custom': customSockets() !== undefined }}
                    aria-label={`Support sockets for ${group().skill.name}`}
                    title="Support sockets for this skill. Choose Default to follow the Default support sockets per skill setting, or pick 2 to 5 sockets."
                    value={customSockets() === undefined ? '' : String(customSockets())}
                    onChange={event => {
                      const raw = event.currentTarget.value
                      props.onSetSockets(id, raw === '' ? undefined : Number(raw))
                    }}
                  >
                    <option value="" selected={customSockets() === undefined}>Default ({props.defaultSupportSockets})</option>
                    <option value="2" selected={customSockets() === 2}>2 sockets</option>
                    <option value="3" selected={customSockets() === 3}>3 sockets</option>
                    <option value="4" selected={customSockets() === 4}>4 sockets</option>
                    <option value="5" selected={customSockets() === 5}>5 sockets</option>
                  </select>
                  <Show when={recommendedSupportsFor(group().skill)}>{recData => (
                    <RecommendedSupportsTooltip
                      id={id}
                      minionName={group().skill.name}
                      data={recData()}
                      variant="pool"
                    />
                  )}</Show>
                  {/* A pinned minion stays unpinnable even when locked, so a stale pin never blocks editing. */}
                  <button type="button" name={`${id}-pin`} class="minion-pin" aria-pressed={pinned()} aria-label={`${pinned() ? 'Unpin' : 'Pin'} ${group().skill.name}`} aria-describedby={pinned() && !included() ? `${id}-pin-warning` : undefined} title="Require at least one in every ranked lineup" disabled={!pinned() && !included()} onClick={() => props.onPin(id, !pinned())}>{pinned() ? 'Pinned' : 'Pin'}</button>
                </div>
                <Show when={group().skill.context_tip}>{tip => <p class="minion-context-tip" classList={{ 'is-unavailable': !group().eligible }} data-context-tip={id}>{tip()}</p>}</Show>
                <Show when={id === 'warrior' && showLevel()}>
                  <p class="minion-warrior-level-tip">
                    <Show when={levelState().sceptreLevel !== undefined && props.gemLevelBonus > 0}>
                      <strong class="minion-warrior-scored">Scores as Lv {levelState().level} (Sceptre Lv {levelState().sceptreLevel} + {props.gemLevelBonus}).</strong>{' '}
                    </Show>
                    <Show when={levelState().legacyFinal} fallback={
                      <>Enter the level printed on your sceptre. Your + Minion skill levels adds on top automatically{levelState().sceptreLevel !== undefined && props.gemLevelBonus > 0 ? '.' : ' (Level 2 with +1 scores as Level 3).'}</>
                    }>
                      <>Legacy final Warrior level (Lv {levelState().level}). Edit or reset to use sceptre level + Minion skill levels.</>
                    </Show>
                  </p>
                </Show>
                </div>
                <Show when={id === 'hound' && group().eligible && group().inputs.summoned.value === true}>
                  <label class="minion-pool-option minion-pool-suboption">
                    <input name="loyal-pack" type="checkbox" form="minion-planning" aria-label="Loyal Pack (+2 Infernal Hounds)" checked={props.loyalPack} onChange={event => props.onLoyalPack(event.currentTarget.checked)} />
                    <span>Loyal Pack (+2 Infernal Hounds)<small>3 Infernal Hounds total · 0 Spirit · shares one support setup</small></span>
                  </label>
                </Show>
              </>
            }}</For></div>
          </Show>
        </fieldset>
      }}</For>
    </div>}</Show>
  </details>
}
// Scored supports change ranked metrics. Utility supports only fill spare slots with unscored effects.
const supportGroups = [
  { label: 'Scored', supports: minions.planning_catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name) },
  { label: 'Utility', supports: minions.planning_catalog.supports.filter(s => !Object.values(s.coverage).includes('scored')).map(s => s.name) },
]
const allSupportNames = minions.planning_catalog.supports.map(s => s.name)
const supportTotal = allSupportNames.length
const modeledSupportIndex = buildModeledSupportIndex(minions.planning_catalog.supports)
const recommendedSupportsFor = (skill: RecommendedSkillInput) =>
  getRecommendedSupportsForSkill(skill, modeledSupportIndex)

const supportByName = new Map(minions.planning_catalog.supports.map(s => [s.name, s]))
const attributeCostRange = Object.fromEntries(supportAttributes.map(attr => {
  const costs = minions.planning_catalog.supports.filter(s => s.attribute === attr).map(s => s.attribute_cost)
  return [attr, { min: Math.min(...costs), max: Math.max(...costs) }]
})) as Record<Attribute, { min: number; max: number }>
export const supportPoolSummary = (excluded: number) =>
  excluded >= supportTotal
    ? `0 of ${supportTotal} supports · all excluded`
    : excluded
      ? `${supportTotal - excluded} of ${supportTotal} supports · ${excluded} excluded`
      : `All ${supportTotal} supports`
function SupportPool(props: { excluded: string[]; pinned: number; attributeLimits?: AttributeLimitTuple | null; onExcluded: (excluded: string[]) => void; onClearPins: () => void }) {
  const toggle = (name: string, allowed: boolean) => props.onExcluded(allowed ? props.excluded.filter(n => n !== name) : [...props.excluded, name])
  const utility = supportGroups[1].supports
  const allExcluded = () => allSupportNames.length > 0 && allSupportNames.every(name => props.excluded.includes(name))
  const unmetAttributeNote = (name: string) => {
    const limits = props.attributeLimits
    if (!limits) return null
    const support = supportByName.get(name)
    if (!support) return null
    const limit = limits[attributeIndex(support.attribute)]
    return limit !== null && support.attribute_cost > limit ? `needs ${support.attribute_cost} ${attributeShortLabels[support.attribute]}` : null
  }
  return <details class="support-pool army-guidance" aria-labelledby="support-pool-title">
    <summary id="support-pool-title">Support pool <span class="support-pool-count">{supportPoolSummary(props.excluded.length)}</span></summary>
    <p class="army-score-note">Unchecked supports never appear in ranked lineups or utility fills. Excluding Muster skips every Muster scenario.</p>
    <div class="support-pool-actions">
      <button type="button" name="support-pool-select-all" class="journal-button" disabled={!props.excluded.length} onClick={() => props.onExcluded([])}>Select all</button>
      <button type="button" name="support-pool-exclude-all" class="journal-button" disabled={allExcluded()} onClick={() => props.onExcluded(allSupportNames)}>Exclude all</button>
      <button type="button" name="exclude-utility-supports" class="journal-button" disabled={utility.every(name => props.excluded.includes(name))} onClick={() => props.onExcluded([...new Set([...props.excluded, ...utility])])}>Exclude utility</button>
      <Show when={props.pinned}><button type="button" name="clear-pins" class="journal-button" onClick={() => props.onClearPins()}>Clear pins ({props.pinned})</button></Show>
    </div>
    <div class="support-pool-columns">
      <For each={supportGroups}>{group => <fieldset><legend>{group.label}</legend>
        <div><For each={group.supports}>{name => {
          const support = supportByName.get(name)
          const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
          const unmetId = `support-${slug}-unmet`
          const unmet = () => unmetAttributeNote(name)
          return <label class="support-pool-option" classList={{ 'is-attribute-blocked': Boolean(unmet()) }}>
            <input name={`support-${slug}`} type="checkbox" form="minion-planning" aria-label={`Allow ${name}`} aria-describedby={unmet() ? unmetId : undefined} checked={!props.excluded.includes(name)} onChange={event => toggle(name, event.currentTarget.checked)} />
            <GameIcon name={name} />
            <span class="support-pool-label">
              <span>{name}</span>
              <Show when={support}>{info => <small class="support-pool-meta">Tier {info().tier} · +{info().attribute_cost} {attributeShortLabels[info().attribute]}</small>}</Show>
            </span>
            <Show when={unmet()}>{note => <span id={unmetId} class="support-unmet-tag">{note()}</span>}</Show>
          </label>
        }}</For></div>
      </fieldset>}</For>
    </div>
  </details>
}
const duration = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}
function arrangedLineup(groups: { supports: string[]; sockets: number }[]) {
  const counts = new Map<string, number>()
  for (const group of groups) for (const name of group.supports) counts.set(name, (counts.get(name) ?? 0) + 1)
  const remaining = groups.map((_, i) => i), lineup: { index: number; supports: (string | undefined)[] }[] = []
  // ponytail: pair strongest overlaps first; use wider clusters if larger rosters need them.
  while (remaining.length) {
    let pair = remaining.slice(0, 1), shared = -1
    for (let a = 0; a < remaining.length; a++) for (let b = a + 1; b < remaining.length; b++) {
      const overlap = groups[remaining[a]].supports.filter(name => groups[remaining[b]].supports.includes(name)).length
      if (overlap > shared) { pair = [remaining[a], remaining[b]]; shared = overlap }
    }
    const common = (name: string) => pair.every(i => groups[i].supports.includes(name))
    const order = [...new Set(pair.flatMap(i => groups[i].supports))].sort((a, b) => Number(common(b)) - Number(common(a)) || counts.get(b)! - counts.get(a)! || a.localeCompare(b))
    for (const index of pair) {
      const supports = order.filter(name => groups[index].supports.includes(name))
      const empty = Math.max(0, groups[index].sockets - supports.length)
      lineup.push({ index, supports: [...supports, ...Array<undefined>(empty).fill(undefined)] })
      remaining.splice(remaining.indexOf(index), 1)
    }
  }
  return lineup
}

// Sandbox rows keep one entry per support socket. Empty strings are empty slots.
type SandboxRow = { group: string; count: number; supports: string[] }
const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const roundedFit = (score: number) => Math.round(score * 10) / 10
const signed = (value: number, format = number) => {
  const magnitude = format.format(Math.abs(value))
  return magnitude === '0' ? '0' : `${value > 0 ? '+' : '−'}${magnitude}`
}
const percentVsTop = (value: number | null | undefined) => value === undefined ? 'No ranked #1' : value === null ? 'No #1 baseline' : `${signed(value, oneDecimal)}% vs #1`
const freezeVsTop = (delta: number | null | undefined) => {
  if (delta === undefined) return 'No ranked #1'
  if (delta === null) return 'No shared Freeze baseline'
  const magnitude = decimal.format(Math.abs(delta))
  return magnitude === '0' ? 'Same as #1' : `${magnitude}s ${delta > 0 ? 'slower' : 'faster'} vs #1`
}
function formatArmourBreak(armourBreak: ArmyArmourBreak) {
  const rate = `${decimal.format(armourBreak.armourBreakPerSecond)}/s`
  const uptimeText = `${decimal.format(percent(armourBreak.uptime))}%`
  const breakTime = armourBreak.timeToFullBreakSeconds === null
    ? '0 target Armour'
    : `breaks ${number.format(armourBreak.enemyArmour)} Armour in ${decimal.format(armourBreak.timeToFullBreakSeconds)} s`
  const modeText = armourBreak.source === 'derived'
    ? `derived: ${uptimeText} over ${armourBreak.horizonSeconds} s horizon`
    : `manual: ${uptimeText} uptime`
  const statusText = armourBreak.active
    ? `0 Armour + 25% Physical hit damage taken (${modeText})`
    : `inactive (${armourBreak.enemyArmour <= 0 ? 'target Armour is 0' : modeText})`
  const detailText = `${rate} (${breakTime}) · Rare/Unique 1x rate · ${statusText}`
  const copyLine = `Armour Break: ${rate} (${breakTime} · Rare/Unique 1x rate · ${statusText})`
  const compactSummary = armourBreak.timeToFullBreakSeconds === null
    ? '0 target Armour · inactive'
    : `${decimal.format(armourBreak.timeToFullBreakSeconds)} s break · ${armourBreak.active ? `${uptimeText} ${armourBreak.source === 'derived' ? `derived (${armourBreak.horizonSeconds} s)` : 'manual'}` : `inactive (${armourBreak.source === 'derived' ? `${armourBreak.horizonSeconds} s horizon` : `${uptimeText} manual`})`}`
  return { rate, breakTime, modeText, statusText, detailText, copyLine, compactSummary }
}

function openAreaPowerAssumption() {
  const faq = globalThis.document?.getElementById('faq-area-power')
  if (faq && 'open' in faq) (faq as HTMLDetailsElement).open = true
  faq?.scrollIntoView?.({ block: 'start' })
}

function PowerHeadlineBar(props: { power: PowerLevelSummary; compact?: boolean }) {
  const damageCeiling = () => {
    const o = props.power.offence
    if (!o.hasDamage) return 'none'
    if (o.maxAreaLevel === null) return '< L1'
    return `L${o.maxAreaLevel}${o.reachesCap ? '+' : ''}`
  }
  const holdingCeiling = () => {
    const h = props.power.holding
    if (!h.hasCapacity) return 'none'
    if (h.maxAreaLevel === null) return '< L1'
    return `L${h.maxAreaLevel}${h.reachesCap ? '+' : ''}`
  }
  return <div
    class="power-headline-bar"
    classList={{ 'is-compact': Boolean(props.compact) }}
    data-power-level={props.power.powerAreaLevel ?? ''}
    data-power-limiter={props.power.limitingSide}
    title={formatPowerDetail(props.power)}
  >
    <div class="power-headline-main">
      <strong class="power-headline-value">{formatPowerHeadline(props.power)}</strong>
      <span
        class="power-limiter-tag"
        classList={{
          'is-damage': props.power.limitingSide === 'damage',
          'is-holding': props.power.limitingSide === 'holding',
          'is-both': props.power.limitingSide === 'both',
        }}
      >{formatPowerLimiter(props.power)}</span>
    </div>
    <div class="power-headline-meta">
      <span class="power-ceilings">
        Damage {damageCeiling()} · Holding {holdingCeiling()}
      </span>
      <a
        class="power-confidence-link"
        href="#faq-area-power"
        title="Low-medium confidence: monster DPS assumption. Click to read how area-level kill time and baseline minion hold work."
        onClick={openAreaPowerAssumption}
      >
        Low-medium confidence: monster DPS assumption
      </a>
    </div>
  </div>
}

function BossEncounterBar(props: { estimate: BossEncounterEstimate; compact?: boolean }) {
  const boss = () => props.estimate.bossPreset
  const breakPart = () => {
    const ab = props.estimate.armourBreak
    if (ab.armourBreakPerSecond > 0 && ab.timeToFullBreakSeconds !== null) {
      return `Breaks ${number.format(Math.round(props.estimate.effectiveArmour))} Armour in ${decimal.format(ab.timeToFullBreakSeconds)}s`
    }
    return `Armour ${number.format(Math.round(props.estimate.effectiveArmour))}`
  }
  return <div
    class="boss-encounter-bar"
    classList={{ 'is-compact': Boolean(props.compact) }}
    data-boss-preset={boss().id}
    title={`${boss().sourceNote} ${boss().unmodeledNote}`}
  >
    <div class="boss-encounter-main">
      <strong class="boss-encounter-name">{boss().name} (L{boss().level})</strong>
      <span class="boss-encounter-kill">
        Kill {formatAreaSeconds(props.estimate.continuousKillSeconds)}
        <Show when={props.estimate.cadence.discreteSeconds !== null}>
          {' '}({formatAreaSeconds(props.estimate.cadence.discreteSeconds)} discrete · {formatExpectedHits(props.estimate.cadence.expectedHits)})
        </Show>
      </span>
    </div>
    <div class="boss-encounter-meta">
      <span>{breakPart()}</span>
      <span aria-hidden="true"> · </span>
      <span>
        Boss hold {props.estimate.availableCapacity > 0 ? formatAreaSeconds(props.estimate.bossHoldSeconds) : '0s'} (low-confidence baseline · excludes boss skills & phases)
      </span>
    </div>
  </div>
}

function CustomArmySandbox(props: {
  result: Comparison
  rows: SandboxRow[]
  open: boolean
  onRows: (rows: SandboxRow[]) => void
  onOpen: (open: boolean) => void
  onLoad: (allocations: readonly MinionAllocation[]) => void
  rareKillThresholdSeconds: number
  onRareKillThresholdChange: (value: number) => void
  holdThresholdSeconds: number
  onHoldThresholdChange: (value: number) => void
  ref?: (element: HTMLDetailsElement) => void
}) {
  const snapshot = () => props.result.snapshot
  const groupFor = (id: string) => snapshot().groups.find(g => g.id === id)
  const supportFor = (name: string) => snapshot().catalog.supports.find(s => s.name === name || s.aliases.includes(name))
  const socketsFor = (id: string) => groupFor(id)?.inputs.supportSockets.value ?? snapshot().resources.supportSockets
  const comparison = createMemo(() => compareCustomArmy(props.result, props.rows.map(row => ({ group: row.group, count: row.count, supports: row.supports.filter(Boolean) }))))
  const feasible = () => { const c = comparison(); return c.status === 'feasible' ? c : undefined }
  const feasiblePower = createMemo(() => {
    const c = feasible()
    if (!c) return null
    return summarizePowerLevel(
      {
        units: c.candidate.units,
        assumptions: props.result.assumptions,
        extraShield: props.result.snapshot.resources.extraShield,
      },
      {
        rareKillThresholdSeconds: props.rareKillThresholdSeconds,
        holdThresholdSeconds: props.holdThresholdSeconds,
      },
      c.capacity.available,
    )
  })
  const infeasible = () => { const c = comparison(); return c.status === 'infeasible' ? c : undefined }
  const top = () => props.result.rows[0]
  const blankRow = (group: PlanningSnapshot['groups'][number]): SandboxRow => ({ group: group.id, count: Math.max(1, group.freeCount), supports: Array<string>(socketsFor(group.id)).fill('') })
  const unused = () => snapshot().eligibleGroups.filter(g => !props.rows.some(row => row.group === g.id))
  const update = (index: number, row: SandboxRow) => props.onRows(props.rows.map((r, i) => i === index ? row : r))
  // Compatible supports for one slot, skipping repeats, shared gem families and a second Attunement in the same row.
  const supportChoices = (row: SandboxRow, slot: number) => {
    const group = groupFor(row.group)
    if (!group) return []
    const others = row.supports.filter((name, i) => i !== slot && name).map(supportFor).filter(s => s !== undefined)
    return snapshot().catalog.supports.filter(s => s.name === row.supports[slot] || s.compatible_groups.includes(group.id) && (s.name !== 'Muster' || isUndeadMinion(group.skill))
      && !others.some(o => o.name === s.name || o.family === s.family || Boolean(s.model_exclusion_group) && o.model_exclusion_group === s.model_exclusion_group))
  }
  const [pobCopyStatus, setPobCopyStatus] = createSignal('')
  const copySandboxPob = async () => {
    setPobCopyStatus('Copying…')
    try {
      const active = props.rows.filter(r => Number.isSafeInteger(r.count) && r.count > 0)
      const evaluated = feasible()
      const evaluatedLevelByGroup = new Map<string, number>()
      if (evaluated) {
        evaluated.candidate.allocations.forEach((alloc, idx) => {
          const level = evaluated.candidate.units[idx]?.effective_level
          if (level !== undefined) evaluatedLevelByGroup.set(alloc.group, level)
        })
      }
      const code = await exportLineupToPobCode({
        allocations: active.map(r => {
          const level = evaluatedLevelByGroup.get(r.group)
          return { group: r.group, count: r.count, supports: r.supports.filter(Boolean), ...(level === undefined ? {} : { level }) }
        }),
        snapshot: snapshot(),
        commonLevel: props.result.commonGemLevel,
        quality: snapshot().groups[0]?.inputs.quality.value ?? defaultGemQuality,
        label: 'Custom army',
      })
      await navigator.clipboard.writeText(code)
      setPobCopyStatus('PoB2 code copied.')
    } catch {
      setPobCopyStatus('PoB2 copy failed. Please try again.')
    }
  }
  const badge = () => {
    const c = comparison()
    if (c.status === 'infeasible') return 'Not feasible'
    if (c.status === 'empty') return ''
    if (c.matchedRank) return `Matches #${c.matchedRank} · Score ${roundedFit(c.fitScore)}`
    return top() ? `Score ${roundedFit(c.fitScore)} vs #1 ${roundedFit(top()!.fitScore)}` : `Score ${roundedFit(c.fitScore)}`
  }
  return <details class="custom-army-sandbox army-guidance" ref={props.ref} open={props.open} onToggle={event => props.onOpen(event.currentTarget.open)}>
    <summary><span class="sandbox-title">Check my current army</span><Show when={badge()}>{text => <span class="sandbox-badge" classList={{ 'is-infeasible': comparison().status === 'infeasible' }}>{text()}</span>}</Show></summary>
    <div class="sandbox-body">
      <p class="army-score-note">Enter the minions and supports you run now, or load a ranked army and tweak it. Scores use the same inputs and reference as the ranked list. Edits stay in this panel and never rerun the search.</p>
      <Show when={props.rows.length} fallback={<p class="army-score-note">No minions yet. Add one or load a ranked army.</p>}>
        <div class="sandbox-rows"><Index each={props.rows}>{(row, index) => {
          const group = () => groupFor(row().group)
          const name = () => group()?.skill.name ?? row().group
          const slots = () => Array.from({ length: Math.max(socketsFor(row().group), row().supports.length) }, (_, slot) => slot)
          return <fieldset class="sandbox-row" data-group={row().group}>
            <legend class="sr-only">{name()}</legend>
            <label class="sandbox-field sandbox-minion"><span>Minion</span>
              <select name={`sandbox-group-${index}`} value={row().group} onChange={event => { const next = groupFor(event.currentTarget.value); if (next) update(index, blankRow(next)) }}>
                <For each={snapshot().groups.filter(g => g.eligible || g.id === row().group)}>{g => <option value={g.id} selected={g.id === row().group} disabled={g.id !== row().group && props.rows.some(r => r.group === g.id)}>{g.skill.name}</option>}</For>
              </select>
            </label>
            <label class="sandbox-field sandbox-count"><span>Count</span>
              <input type="number" name={`sandbox-count-${index}`} inputmode="numeric" min={Math.max(1, group()?.freeCount ?? 0)} max={group()?.skill.max_count} step="1" value={Number.isFinite(row().count) ? row().count : ''} onInput={event => update(index, { ...row(), count: event.currentTarget.valueAsNumber })} />
            </label>
            <div class="sandbox-supports" role="group" aria-label={`${name()} supports`}><Index each={slots()}>{slot => <label class="sandbox-field sandbox-support-field"><span>Support {slot() + 1}</span><select name={`sandbox-support-${index}-${slot()}`} aria-label={`${name()} support ${slot() + 1}`} value={row().supports[slot()] ?? ''} onChange={event => {
              const supports = [...row().supports]
              supports[slot()] = event.currentTarget.value
              update(index, { ...row(), supports })
            }}>
              <option value="" selected={!row().supports[slot()]}>Empty</option>
              <For each={supportChoices(row(), slot())}>{s => {
                const tags: string[] = []
                if (snapshot().resources.excludedSupports.includes(s.name)) tags.push('excluded')
                const lim = snapshot().resources.attributeLimits?.[attributeIndex(s.attribute)] ?? null
                if (lim !== null && s.attribute_cost > lim) tags.push(`needs ${s.attribute_cost} ${attributeShortLabels[s.attribute]}`)
                return <option value={s.name} selected={s.name === row().supports[slot()]}>{tags.length ? `${s.name} (${tags.join(', ')})` : s.name}</option>
              }}</For>
            </select></label>}</Index></div>
            <button type="button" name={`sandbox-remove-${index}`} class="journal-button sandbox-remove" aria-label={`Remove ${name()}`} onClick={() => props.onRows(props.rows.filter((_, i) => i !== index))}>Remove</button>
          </fieldset>
        }}</Index></div>
      </Show>
      <div class="sandbox-actions">
        <button type="button" name="sandbox-add" class="journal-button" disabled={!unused().length} onClick={() => props.onRows([...props.rows, blankRow(unused()[0])])}>Add minion</button>
        <Show when={top()}>{row => <button type="button" name="sandbox-load-top" class="journal-button" onClick={() => props.onLoad(row().candidate.allocations)}>Load #1</button>}</Show>
        <Show when={props.rows.length}><button type="button" name="sandbox-copy-pob" class="journal-button" disabled={pobCopyStatus() === 'Copying…'} onClick={copySandboxPob}>{pobCopyStatus() === 'PoB2 code copied.' ? 'PoB copied' : 'Copy PoB'}</button></Show>
        <Show when={props.rows.length}><button type="button" name="sandbox-clear" class="journal-button" onClick={() => props.onRows([])}>Clear</button></Show>
        <Show when={pobCopyStatus()}><span class="pob-copy-status" role="status" aria-live="polite" classList={{ 'sr-only': pobCopyStatus() !== 'PoB2 copy failed. Please try again.' }}>{pobCopyStatus()}</span></Show>
      </div>
      <div class="sandbox-result" role="status" aria-live="polite">
        <Show when={feasible()}>{c => {
          const sandboxBossEncounter = createMemo(() => {
            const bp = props.result.target.bossPreset
            if (!bp) return null
            return estimateBossEncounter({
              bossPreset: bp,
              units: c().candidate.units,
              assumptions: props.result.assumptions,
              extraShield: props.result.snapshot.resources.extraShield,
              armourSource: props.result.target.armourSource === 'supplied' ? 'supplied' : 'boss preset',
              precomputedAvailableCapacity: c().capacity.available,
              precomputedArmourBreak: c().armourBreak,
            })
          })
          return <>
          <Show when={feasiblePower()}>{power => <PowerHeadlineBar power={power()} compact />}</Show>
          <Show when={sandboxBossEncounter()}>{bossEst => <BossEncounterBar estimate={bossEst()} compact />}</Show>
          <dl class="sandbox-stats">
            <div><dt>Score</dt><dd><strong>{roundedFit(c().fitScore)}</strong><small>{c().matchedRank ? `Matches #${c().matchedRank}` : top() ? `vs #1 ${roundedFit(top()!.fitScore)}` : 'No ranked #1'} · vs best for these inputs</small></dd></div>
            <div><dt>Boss DPS</dt><dd><strong>{number.format(c().candidate.metrics.damage.singleTarget)}</strong><small>{percentVsTop(c().vsTop?.bossDpsPercent)}</small></dd></div>
            <div><dt>Pack DPS</dt><dd><strong>{number.format(c().candidate.metrics.damage.multipleMobs)}</strong><small>{percentVsTop(c().vsTop?.packDpsPercent)}</small></dd></div>
            <Show when={props.result.metric === 'averageDps'}><div><dt>Average DPS</dt><dd><strong>{number.format(c().candidate.metrics.damage.averageDps)}</strong><small>{percentVsTop(c().vsTop?.averageDpsPercent)}</small></dd></div></Show>
            <div><dt>Spirit</dt><dd><strong>{range(c().candidate.resources.spirit.min, c().candidate.resources.spirit.max)} / {number.format(snapshot().resources.spirit.value ?? 0)}</strong><small>{number.format(c().candidate.resources.spirit.remaining)} spare{c().vsTop ? ` · ${signed(c().vsTop!.spareSpiritDelta)} vs #1` : ''}</small></dd></div>
            <Show when={props.result.metric !== 'multipleMobs'}>
              <div class="sandbox-first-freeze-boss"><dt>Boss First Freeze</dt><dd><strong>{c().firstFreeze ? freezeTime(c().firstFreeze!.seconds) : 'Threshold unknown'}</strong><small>{freezeVsTop(c().vsTop ? c().vsTop!.firstFreezeDelta : undefined)}</small></dd></div>
            </Show>
            <Show when={props.result.metric !== 'singleTarget'}>
              <div class="sandbox-first-freeze-pack"><dt>Pack First Freeze</dt><dd><strong>{c().freezeControl.multipleMobs.firstFreeze ? freezeTime(c().freezeControl.multipleMobs.firstFreeze!.seconds) : 'Threshold unknown'}</strong><small>{freezeVsTop(c().vsTop ? c().vsTop!.packFirstFreezeDelta : undefined)}</small></dd></div>
            </Show>
            <div><dt>Available minion HP pool</dt><dd><strong>{number.format(c().capacity.available)}</strong><small>{c().vsTop ? `${signed(c().vsTop!.capacityDelta)} vs #1` : 'No ranked #1'}</small></dd></div>
            <div><dt>Muster</dt><dd><strong>{c().candidate.scenario.supportedGroups.length ? `+${Math.round((c().candidate.scenario.multiplier - 1) * 100)}%` : 'Regular'}</strong><small>{c().candidate.scenario.supportedGroups.length ? `${c().candidate.scenario.revivingTypes.length} Undead ${c().candidate.scenario.revivingTypes.length === 1 ? 'type' : 'types'}` : 'No Muster bonus'}</small></dd></div>
            <Show when={c().armourBreak.armourBreakPerSecond > 0 ? formatArmourBreak(c().armourBreak) : null}>{ab =>
              <div class="sandbox-armour-break"><dt>Armour Break</dt><dd><strong>{ab().rate}</strong><small>{ab().compactSummary}</small></dd></div>
            }</Show>
            <Show when={candidateSkillInventoryUsage(snapshot(), c().candidate.allocations)}>{usage => <div><dt>Skill gems</dt><dd><strong>{Number.isFinite(usage().totalOwned) ? `${usage().totalUsed}/${usage().totalOwned}` : usage().totalUsed}</strong><small>{formatSkillInventoryUsage(usage())}{usage().assignments.length ? ` · ${formatSkillGemAssignments(usage())}` : ''}</small></dd></div>}</Show>
            <Show when={candidateAttributeUsage(snapshot(), c().candidate.allocations)}>{usage => <div><dt>Support attributes</dt><dd><strong>{formatAttributeUsage(usage())}</strong><small>Cumulative +5 per support</small></dd></div>}</Show>
          </dl>
          <p class="army-score-note">Feasible under current inputs. Score uses the ranked list's reference and the {rankingObjectives[props.result.objective ?? defaultRankingObjective].label} priority, so it compares directly with the cards below.</p>
          <p class="army-score-note fit-breakdown">{fitBreakdownLine(c(), props.result.objective)}</p>
          <Show when={c().armourBreak.armourBreakPerSecond > 0}>
            <p class="army-score-note sandbox-armour-break-detail"><strong>Armour Break:</strong> {formatArmourBreak(c().armourBreak).detailText}</p>
          </Show>
          <Show when={props.result.snapshot.resources.mapMods}>{mods => (
            <p class="army-score-note map-mods-detail"><strong>Map modifiers:</strong> {formatMapModifiersSummary(mods())}</p>
          )}</Show>
          <AreaPowerDrawer
            units={c().candidate.units}
            assumptions={props.result.assumptions}
            extraShield={props.result.snapshot.resources.extraShield}
            baseLevel={props.result.target.level}
            customTargetArmour={props.result.target.armourSource === 'supplied' ? props.result.assumptions.enemy_armour : undefined}
            bossPreset={props.result.target.bossPreset}
            bossArmourSource={props.result.target.armourSource === 'supplied' ? 'supplied' : 'boss preset'}
            rareKillThresholdSeconds={props.rareKillThresholdSeconds}
            onRareKillThresholdChange={props.onRareKillThresholdChange}
            holdThresholdSeconds={props.holdThresholdSeconds}
            onHoldThresholdChange={props.onHoldThresholdChange}
          />
        </>}}</Show>
        <Show when={infeasible()}>{c => <div class="sandbox-infeasible">
          <p><strong>Not feasible under current inputs</strong></p>
          <ul><For each={c().messages}>{message => <li>{message}</li>}</For></ul>
          <Show when={c().preview}>{preview => <>
            <p class="army-score-note">Unranked preview. No score because this army cannot rank under current inputs.</p>
            <dl class="sandbox-stats is-preview">
              <div><dt>Spirit</dt><dd><strong>{range(preview().spirit.min, preview().spirit.max)} / {preview().spirit.budget === null ? 'unknown' : number.format(preview().spirit.budget!)}</strong><small>{preview().spirit.remaining === null ? 'Budget unknown' : preview().spirit.remaining! < 0 ? `${number.format(-preview().spirit.remaining!)} over budget` : `${number.format(preview().spirit.remaining!)} spare`}</small></dd></div>
              <div><dt>Boss DPS</dt><dd><strong>{number.format(preview().damage.singleTarget)}</strong><small>Unranked</small></dd></div>
              <div><dt>Pack DPS</dt><dd><strong>{number.format(preview().damage.multipleMobs)}</strong><small>Unranked</small></dd></div>
              <div><dt>Available minion HP pool</dt><dd><strong>{number.format(preview().capacity.available)}</strong><small>Unranked</small></dd></div>
              <Show when={preview().armourBreak.armourBreakPerSecond > 0 ? formatArmourBreak(preview().armourBreak) : null}>{ab =>
                <div class="sandbox-armour-break"><dt>Armour Break</dt><dd><strong>{ab().rate}</strong><small>Unranked · {ab().breakTime}</small></dd></div>
              }</Show>
            </dl>
            <Show when={preview().armourBreak.armourBreakPerSecond > 0}>
              <p class="army-score-note sandbox-armour-break-detail"><strong>Armour Break:</strong> {formatArmourBreak(preview().armourBreak).detailText}</p>
            </Show>
          </>}</Show>
        </div>}</Show>
      </div>
    </div>
  </details>
}

export function GeneratedResults(props: { result: Comparison; stability?: RankingStabilitySummary; completedProgress?: JSX.Element; lineupIssueUrl?: LineupIssueUrl; shareUrl?: () => string | undefined; displayedShareUrl?: () => string | undefined; importedSandbox?: { id: number; rows: readonly MinionAllocation[] }; onImportedSandboxApplied?: (id: number) => void; onDisableFullSupports?: () => void }) {
  const result = () => props.result
  const downloadBlob = useBlobDownload()
  const groupFor = (id: string) => result().snapshot.groups.find(g => g.id === id)
  const lockedSkills = () => result().snapshot.groups.filter(g => g.missing.some(m => m.startsWith('common gem level') || m.startsWith('an owned skill gem')))
  const groupName = (id: string) => groupFor(id)?.skill.name ?? id
  const supportAttribute = (name: string | undefined) => result().snapshot.catalog.supports.find(s => s.name === name)?.attribute
  const damageExplanation = () => `${encounterLabels[result().metric]}: Estimated damage per second ${result().metric === 'averageDps' ? `averaged between one boss and a pack of ${result().assumptions.pack_targets} enemies` : result().metric === 'singleTarget' ? 'against one boss' : `combined across ${result().assumptions.pack_targets} pack enemies`}. Includes target defenses, assumed Shock and declared minion activity.`
  const targetSummary = () => {
    const mapMods = result().assumptions.map_mods ?? result().snapshot.resources.mapMods ?? undefined
    const cold = effectiveMapElementalResistance(result().assumptions.enemy_cold_resistance ?? 0, mapMods)
    const fire = effectiveMapElementalResistance(result().assumptions.enemy_fire_resistance ?? 0, mapMods)
    const lightning = effectiveMapElementalResistance(result().assumptions.enemy_lightning_resistance ?? 0, mapMods)
    const chaos = result().assumptions.enemy_chaos_resistance ?? 0
    const baseLife = result().assumptions.enemy_life
    const lifeMult = mapLifeMultiplier(mapMods)
    const lifeText = baseLife === undefined
      ? 'unknown'
      : lifeMult > 1
        ? `${baseLife} (effective ${decimal.format(baseLife * lifeMult)} with +${mapMods!.monster_more_life_pct}% map Life)`
        : String(baseLife)
    return `${result().target.name} · enemy level ${result().target.level ?? 'unknown'} (${result().target.levelSource}) · armour ${result().assumptions.enemy_armour ?? 'unknown'} · Cold / Fire / Lightning ${cold}% / ${fire}% / ${lightning}% · Chaos ${chaos}% · Life ${lifeText}`
  }
  const combatSummary = () => {
    const abUptime = result().assumptions.armour_break_uptime
    const abHorizon = result().assumptions.armour_break_horizon_seconds ?? defaultArmourBreakHorizonSeconds
    const rageMode = result().assumptions.rage_mode ?? defaultRageMode
    const abPart = abUptime !== undefined
      ? ` · manual ${percent(abUptime)}% Armour Break uptime`
      : abHorizon !== defaultArmourBreakHorizonSeconds
        ? ` · Fight horizon ${abHorizon} s (derived Armour Break & Rage)`
        : ''
    const ragePart = rageMode === 'steady'
      ? ' · Rage: steady-state 30 Rage'
      : ` · Rage: ramped (${abHorizon} s horizon)`
    return `${percent(result().assumptions.warrior_attack_uptime)}% melee · ${percent(result().assumptions.ranged_firing_uptime ?? 1)}% ranged · ${percent(result().assumptions.lightning_firing_uptime ?? 1)}% Lightning Wraith firing · ${percent(result().assumptions.shock_uptime)}% assumed Shock${(result().assumptions.ice_armour_uptime ?? 0) > 0 ? ` · ${percent(result().assumptions.ice_armour_uptime!)}% opt-in Ice Armour (Durability only)` : ''}${abPart}${ragePart} · ${result().assumptions.pack_targets} pack targets · firing basis: ${result().assumptions.uptime_basis === 'encounter' ? 'whole encounter' : 'conditional on ability to act'}`
  }
  const controlSummary = () => `${result().assumptions.freeze_window ?? defaultFreezeWindow}s declared window · ${freezeThresholdSummary(result().assumptions)} · ${result().assumptions.enemy_life === undefined ? 'Life unknown. Kill-before-Freeze unmodeled' : 'Life limits the window to estimated kill time'} · full credit in the first half, zero at the end`
  const sockets = () => supportSocketSummary(result().snapshot)
  const socketRulesNote = () => {
    const summary = sockets()
    const socketText = summary.mixed ? `${summary.min}–${summary.max} support sockets per active skill (per-skill overrides).` : `${summary.max} support sockets per active skill.`
    const excludedCount = result().snapshot.resources.excludedSupports.length
    const poolText = excludedCount >= supportTotal
      ? `0 of ${supportTotal} modeled supports are available (all excluded).`
      : excludedCount
        ? `${supportTotal - excludedCount} of ${supportTotal} modeled supports are available.`
        : 'All supports in the modeled pool are available.'
    return `${socketText} Partial support sets are allowed by default (0–${summary.max} per skill). Turn on Require full support sets to fill every socket on each active skill. Copies of the same minion share one set. The support gem limit counts filled slots across all skills, or enter owned uncut gems under Support gems by level to match support tiers (a Level N gem cuts any support of Tier N or lower). Optional Strength, Dexterity and Intelligence limits enforce the cumulative +5 per socketed support rule across the lineup (blank leaves attributes unconstrained). ${poolText} Optional Skill gems by level matches Uncut Skill Gem minions and Bind Spectre species (one Level 7+ gem per Spectre species) to your owned gems (blank uses Gem level). Active skill gem and equipment requirements, and supports on non-minion skills are ignored.`
  }
  const allSupportsExcludedBareNote = () => result().completion === 'complete'
    && result().rows.length > 0
    && result().snapshot.resources.allowedSupports.length === 0
  const pinDiagnostics = () => result().diagnostics.filter(d => d.scope === 'pins')
  const retiredReservationDiagnostics = () => result().diagnostics.filter(d => d.code === 'retired-reservation-passive')
  const fullSupportsDiagnostics = () => result().completion === 'complete' && !result().rows.length
    ? result().diagnostics.filter(d => d.code === 'full-supports-limit' || d.code === 'full-supports-pool')
    : []
  const noLineupDiagnostics = () => result().completion === 'complete' && !result().rows.length
    ? result().diagnostics.filter(d => d.code === 'no-enabled-minions' || d.code === 'insufficient-spirit' || d.code === 'insufficient-skill-gems')
    : []
  const emptyDomainDiagnostics = () => result().completion === 'complete' && !result().rows.length
    ? result().diagnostics.filter(d => d.code === 'empty-domain')
    : []
  // Local sandbox state only. It never touches draft inputs, storage, share URLs or the worker.
  const [sandboxRows, setSandboxRows] = createSignal<SandboxRow[]>([])
  const [sandboxOpen, setSandboxOpen] = createSignal(false)
  const [resultsOrder, setResultsOrder] = createSignal<'score' | 'power' | 'discreteNormal' | 'discreteRare'>('score')
  const [rareKillThreshold, setRareKillThreshold] = createSignal(defaultRareKillThresholdSeconds)
  const [rareThresholdText, setRareThresholdText] = createSignal(String(defaultRareKillThresholdSeconds))
  const [holdThreshold, setHoldThreshold] = createSignal(defaultHoldThresholdSeconds)
  const [holdThresholdText, setHoldThresholdText] = createSignal(String(defaultHoldThresholdSeconds))
  createEffect(() => {
    const active = rareKillThreshold()
    const current = untrack(rareThresholdText).trim()
    if (current !== '' && Number(current) === active) return
    setRareThresholdText(String(active))
  })
  createEffect(() => {
    const active = holdThreshold()
    const current = untrack(holdThresholdText).trim()
    if (current !== '' && Number(current) === active) return
    setHoldThresholdText(String(active))
  })
  const handleRareThresholdInput = (raw: string) => {
    setRareThresholdText(raw)
    const trimmed = raw.trim()
    if (!trimmed) return
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < rareKillThresholdRange[0] || parsed > rareKillThresholdRange[1]) return
    setRareKillThreshold(parsed)
  }
  const handleHoldThresholdInput = (raw: string) => {
    setHoldThresholdText(raw)
    const trimmed = raw.trim()
    if (!trimmed) return
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < holdThresholdRange[0] || parsed > holdThresholdRange[1]) return
    setHoldThreshold(parsed)
  }
  const activeAreaLevel = createMemo(() => {
    const raw = result().target.level ?? result().assumptions.enemy_level ?? 12
    return Number.isSafeInteger(raw) && raw >= monsterTableLevelRange[0] && raw <= monsterTableLevelRange[1] ? raw : 12
  })
  const customTargetArmour = createMemo(() =>
    result().target.armourSource === 'supplied' ? result().assumptions.enemy_armour : undefined
  )
  const scoreIndexById = createMemo(() => new Map(result().rows.map((row, i) => [row.candidate.id, i])))
  const powerById = createMemo(() => {
    const rareSec = rareKillThreshold()
    const holdSec = holdThreshold()
    const assumptions = result().assumptions
    const extraShield = result().snapshot.resources.extraShield
    return new Map(result().rows.map(row => [
      row.candidate.id,
      summarizePowerLevel(
        { units: row.candidate.units, assumptions, extraShield },
        { rareKillThresholdSeconds: rareSec, holdThresholdSeconds: holdSec },
        row.capacity.available,
      ),
    ]))
  })
  const cadenceById = createMemo(() => {
    const order = resultsOrder()
    if (order !== 'discreteNormal' && order !== 'discreteRare') return new Map<string, DiscreteKillTimeResult>()
    const rarity = order === 'discreteNormal' ? 'normal' : 'rare'
    const level = activeAreaLevel()
    const overrideArmour = customTargetArmour()
    return new Map(result().rows.map(row => [
      row.candidate.id,
      estimateAreaCadence(
        {
          units: row.candidate.units,
          assumptions: result().assumptions,
          extraShield: result().snapshot.resources.extraShield,
          overrideArmour,
        },
        level,
      ).byRarity[rarity],
    ]))
  })
  const orderedRows = createMemo(() => {
    const rows = result().rows
    const order = resultsOrder()
    if (order === 'score') return rows
    const indexMap = scoreIndexById()
    if (order === 'power') {
      const powers = powerById()
      return [...rows].sort((a, b) => {
        const pa = powers.get(a.candidate.id)
        const pb = powers.get(b.candidate.id)
        if (pa && pb) {
          const cmp = comparePowerLevels(pa, pb)
          if (cmp !== 0) return cmp
        }
        return (indexMap.get(a.candidate.id) ?? 0) - (indexMap.get(b.candidate.id) ?? 0)
      })
    }
    const byId = cadenceById()
    return [...rows].sort((a, b) => {
      const ta = byId.get(a.candidate.id)?.discreteSeconds ?? Infinity
      const tb = byId.get(b.candidate.id)?.discreteSeconds ?? Infinity
      if (ta !== tb) return ta - tb
      return (indexMap.get(a.candidate.id) ?? 0) - (indexMap.get(b.candidate.id) ?? 0)
    })
  })
  let sandbox: HTMLDetailsElement | undefined
  const loadSandbox = (allocations: readonly MinionAllocation[], scroll = true) => {
    const active = allocations.filter(a => a.count > 0)
    const lineup = arrangedLineup(active.map(a => ({ supports: a.supports, sockets: groupFor(a.group)?.inputs.supportSockets.value ?? result().snapshot.resources.supportSockets })))
    setSandboxRows(lineup.map(({ index, supports }) => ({
      group: active[index].group,
      count: active[index].count,
      supports: supports.map(name => name ?? ''),
    })))
    setSandboxOpen(true)
    if (scroll) sandbox?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }
  let appliedImportedSandboxId = 0
  createEffect(() => {
    const incoming = props.importedSandbox
    if (!incoming || incoming.id === appliedImportedSandboxId) return
    appliedImportedSandboxId = incoming.id
    if (incoming.rows.length) loadSandbox(incoming.rows, false)
    props.onImportedSandboxApplied?.(incoming.id)
  })
  return <>
    <p class="generated-status" role="status">
      {result().completion === 'unavailable'
        ? 'Supply total Spirit to compare options.'
        : !result().rows.length
          ? 'No feasible lineups for these inputs'
          : `${result().rows.length} ${result().rows.length === 1 ? 'lineup' : 'lineups'} for ${number.format(result().snapshot.resources.spirit.value ?? 0)} Spirit · ${result().includeSupportVariants ? 'support variants included' : 'best supports per composition'} · exact support search`}
      <Show when={result().target.bossPreset}>{bp => <>
        <span aria-hidden="true"> · </span>
        <span class="results-boss-badge">Boss: {bp().name} (L{bp().level})</span>
      </>}</Show>
      <Show when={result().case !== 'default'}>
        <span aria-hidden="true"> · </span>
        <span class="results-preset-badge">Preset: {comparisonCaseLabels[result().case]}</span>
      </Show>
    </p>
    <Show when={allSupportsExcludedBareNote()}>
      <p class="generated-limit" role="status">All supports are excluded. Lineups are ranked bare with no support gems.</p>
    </Show>
    <For each={pinDiagnostics()}>{d => <p class="generated-limit">{d.message}</p>}</For>
    <For each={retiredReservationDiagnostics()}>{d => <p class="generated-limit" role="status">{d.message}</p>}</For>
    <For each={fullSupportsDiagnostics()}>{d => <p class="generated-limit no-lineup-fix" role="status">
      <span>{d.message}</span>
      <Show when={props.onDisableFullSupports}>{disable => <>
        {' '}<button type="button" name="disable-full-supports" class="journal-button" onClick={disable()}>Turn off Require full support sets</button>
      </>}</Show>
    </p>}</For>
    <For each={noLineupDiagnostics()}>{d => <p class="generated-limit">{d.message}</p>}</For>
    <For each={emptyDomainDiagnostics()}>{d => <p class="generated-limit">{d.message}</p>}</For>
    <Show when={result().completion === 'complete' && !result().rows.length && !pinDiagnostics().length && !fullSupportsDiagnostics().length && !noLineupDiagnostics().length && !emptyDomainDiagnostics().length}>
      <p class="generated-limit">No feasible proposals with these inputs. Check Inputs and model coverage below.</p>
    </Show>
    <details class="results-coverage-drawer army-guidance">
      <summary>Inputs and model coverage</summary>
      <div class="generated-detail">
        {props.completedProgress}
        <p class="army-score-note">{socketRulesNote()}</p>
        <p class="army-score-note">Target-adjusted hits. Score combines modeled DPS, Durability (minion HP pools) and timely first Freeze. Player survival and Freeze uptime remain unmeasured.</p>
        <p class="army-score-note">{result().snapshot.resources.requireFullSupports ? `Every selected skill has ${sockets().mixed ? `${sockets().min}–${sockets().max}` : sockets().max} supports. Utility effects remain unscored.` : 'Numeric supports determine ranking. Utility fills spare slots afterward. Its benefits are unscored.'}</p>
        <Show when={searchConstraintSummary(result().snapshot)}>{summary => <p class="army-score-note search-constraints">{summary()}.</p>}</Show>
        <Show when={skillGemBudgetSummary(result().snapshot)}>{summary => <p class="army-score-note">{summary()}</p>}</Show>
        <p class="army-score-note">{supportGemBudgetSummary(result().snapshot)}</p>
        <Show when={result().snapshot.eligibleGroups.some(g => g.id === 'brute' && g.inputs.summoned.value !== false)}><p class="generated-limit">{bruteCoverageWarning}</p></Show>
        <Show when={result().snapshot.eligibleGroups.some(g => g.id === 'wolf-pack' && g.inputs.summoned.value === true)}><p class="generated-limit">{wolfCoverageWarning}</p></Show>
        <Show when={result().snapshot.eligibleGroups.some(g => g.id === 'rhoa-companion' && g.inputs.summoned.value === true)}><p class="generated-limit">{rhoaCoverageWarning}</p></Show>
        <Show when={result().snapshot.eligibleGroups.some(g => g.id === 'ravenous-swarm' && g.inputs.summoned.value === true)}><p class="generated-limit">{ravenousSwarmCoverageWarning}</p></Show>
        <For each={Object.entries(spectreCoverageWarnings).filter(([id]) => result().snapshot.eligibleGroups.some(g => g.id === id && g.inputs.summoned.value === true))}>{([, warning]) => <p class="generated-limit">{warning}</p>}</For>
        <Show when={result().snapshot.eligibleGroups.some(g => g.id === 'storm-mage' && g.inputs.summoned.value !== false)}><p class="generated-limit">{stormCoverageWarning}</p></Show>
        <Show when={result().snapshot.eligibleGroups.some(g => g.id === 'cleric' && g.inputs.summoned.value !== false)}><p class="generated-limit">{clericCoverageWarning}</p></Show>
        <For each={result().diagnostics.filter(d => d.code === 'assumed-enemy-level' || d.code === 'muster-excluded')}>{d => <p class="generated-limit">{d.message}</p>}</For>
        <Show when={lockedSkills().length}><p class="generated-limit">Requires higher gem level: {lockedSkills().map(g => `${g.skill.name} (${g.skill.min_cut_level})`).join(', ')}.</p></Show>
        <Show when={result().snapshot.groups.some(g => g.missing.includes('ordinary attack/pool model'))}>
          <p class="generated-limit">Outside the modeled roster: {result().snapshot.groups.filter(g => g.missing.includes('ordinary attack/pool model')).map(g => g.skill.name).join(', ')}. Their damage, Durability and Muster types receive no assumed credit.</p>
        </Show>
        <p><strong>Active case:</strong> {comparisonCaseLabels[result().case]} · {encounterLabels[result().metric]} · Priority {rankingObjectiveLabel(result().objective)} · {combatSummary()}.</p>
        <p>Presets rerun the full search. Damage and capacity use each case's own maxima, so compare compositions and raw DPS across cases, not scores.</p>
        <p><strong>Target:</strong> {targetSummary()}. Pack totals assume every target shares these defenses.</p>
        <p><strong>Pack coverage:</strong> {packCoverageSummary(result().assumptions)}. Boss/pack average mixes one-target DPS and combined pack DPS equally.</p>
        <p><strong>Timely control:</strong> {controlSummary()}. Pack control uses buildup and DPS divided by target count, against the pack threshold. A supplied Freeze threshold applies to boss and pack. Average mixes boss/pack control equally. Unknown threshold earns zero credit. Timing assumes constant average buildup, omitting hit timing, decay, immunity and repeated Freeze. It is not Freeze uptime.</p>
        <p><strong>Presence:</strong> Present is the mean fraction each selected minion exists. Able to act is a fraction of the whole encounter, bounded by presence. Firing multiplies acting only in conditional mode. Omitted presence assumes 100%. Omitted ability follows presence. Configured reviving types retain Muster credit while dead. Zero-present groups provide no automatic Shock. Shock reliability and correlation are unmodeled. Counts still reserve full Spirit.</p>
        <p><strong>Spirit:</strong> {result().snapshot.resources.spirit.value ?? 'Unknown'} ({result().snapshot.resources.spirit.kind}).</p>
        <p><strong>Gem level:</strong> {result().commonGemLevel} before bonuses. + Minion skill levels: +{result().gemLevelBonus}. Combat-level overrides do not unlock skills.</p>
        <p><strong>Support sockets:</strong> {sockets().mixed ? `${sockets().min}–${sockets().max} per skill (per-skill overrides)` : `${sockets().max} per active skill`} (PoE2 range {supportSocketRange[0]}–{supportSocketRange[1]}).</p>
        <Show when={result().snapshot.resources.loyalPack && result().snapshot.eligibleGroups.some(g => g.id === 'hound' && g.inputs.summoned.value === true)}><p><strong>Loyal Pack:</strong> Allocated (+2 Infernal Hounds, 3 total sharing one skill setup at 0 Spirit).</p></Show>
        <p><strong>Reservation efficiency:</strong> {reservationSummary(result().snapshot).join(' · ')}.</p>
        <ul class="generated-inputs"><For each={result().snapshot.groups}>{g => <li>{reservationGroupSummary(result().snapshot, g)}. {g.freeCount ? `${g.freeCount} free allocations stay free.` : ''}</li>}</For></ul>
        <ul class="generated-inputs"><For each={result().snapshot.groups}>{g => <li><strong>{g.skill.name}</strong>: effective level {g.inputs.effectiveLevel.value ?? 'unknown'} ({g.inputs.effectiveLevel.kind}), quality {g.inputs.quality.value ?? 'unknown'} ({g.inputs.quality.kind}), support sockets {g.inputs.supportSockets.value ?? 'unknown'} ({g.inputs.supportSockets.kind}), base Spirit {g.inputs.baseSpirit.value ? range(...g.inputs.baseSpirit.value) : 'unknown'} ({g.inputs.baseSpirit.kind}), summoned {g.inputs.summoned.value === null ? 'unconfirmed' : g.inputs.summoned.value ? 'yes' : 'no'} ({g.inputs.summoned.kind}), present {percent(g.inputs.presence.value!.present)}%, able to act {percent(g.inputs.presence.value!.acting)}% ({g.inputs.presence.kind}).</li>}</For></ul>
        <details><summary>Reach & action timing</summary>
          <p>Source records describe nominal mechanics. Raw actor range is a weapon field, separate from firing distance, AI acquisition and impact radius. Known impact radii affect pack coverage. Firing distance and travel remain unscored. Unknown reach uses the declared sensitivity bound. Patch {result().snapshot.catalog.source.game_patch} · source {result().snapshot.catalog.source.commit}.</p>
          <For each={result().snapshot.groups}>{g => <details>
            <summary>{g.skill.name}</summary>
            <p><strong>Automatic skill:</strong> {g.skill.delivery.skill} · {g.skill.delivery.components.join(' + ')}. One action per cycle.</p>
            <ul class="generated-inputs"><For each={minionDeliveryDetails(result().snapshot.catalog, g.skill)}>{entry => <li>
              <strong>{entry.label}:</strong> {entry.text}<br />
              <small>{entry.kind} · {entry.confidence} confidence · <a href={entry.source} target="_blank" rel="noopener noreferrer">Source ↗</a>. {entry.note}</small>
            </li>}</For></ul>
          </details>}</For>
        </details>
        <details><summary>Search details & exclusions</summary>
          <p>{result().statistics.feasibleScenarios} feasible scenarios / {result().statistics.scenarios} prepared · {result().statistics.passes} passes · {number.format(result().statistics.prunedBranches)} branches skipped by safe bounds · {number.format(result().statistics.elapsedMs)} ms. Common reference: {number.format(result().reference.damage)} DPS, {number.format(result().reference.durability)} minion pool. Maximum raw Freeze pressure: {number.format(result().reference.freezePressure)} (diagnostic only).</p>
          <ul class="generated-inputs"><For each={result().diagnostics}>{d => <li><strong>{d.scope}:</strong> {d.message}</li>}</For></ul>
        </details>
      </div>
    </details>
    <Show when={result().completion === 'complete'}>
      <CustomArmySandbox
        result={result()}
        rows={sandboxRows()}
        open={sandboxOpen()}
        onRows={setSandboxRows}
        onOpen={setSandboxOpen}
        onLoad={loadSandbox}
        rareKillThresholdSeconds={rareKillThreshold()}
        onRareKillThresholdChange={setRareKillThreshold}
        holdThresholdSeconds={holdThreshold()}
        onHoldThresholdChange={setHoldThreshold}
        ref={element => { sandbox = element }}
      />
    </Show>
    <Show when={result().rows.length > 0}>
      <div class="results-order-bar">
        <label class="results-order-control" for="results-order">Results order
          <select
            id="results-order"
            name="results-order"
            aria-label="Results order"
            value={resultsOrder()}
            onChange={event => setResultsOrder(event.currentTarget.value as 'score' | 'power' | 'discreteNormal' | 'discreteRare')}
          >
            <option value="score">Score (default, average DPS)</option>
            <option value="power">Highest Power level</option>
            <option value="discreteNormal">Fastest Normal kill (discrete)</option>
            <option value="discreteRare">Fastest Rare kill (discrete)</option>
          </select>
        </label>
        <div class="power-threshold-controls" role="group" aria-label="Power level thresholds">
          <label class="power-threshold-field" for="power-rare-threshold" title={`Rare kill-time target in seconds (default ${defaultRareKillThresholdSeconds} s, range ${rareKillThresholdRange[0]}–${rareKillThresholdRange[1]} s)`}>
            <span>Rare ≤</span>
            <input
              id="power-rare-threshold"
              name="power-rare-threshold"
              type="number"
              min={rareKillThresholdRange[0]}
              max={rareKillThresholdRange[1]}
              step="0.5"
              aria-label="Rare kill-time target (s)"
              value={rareThresholdText()}
              onInput={event => handleRareThresholdInput(event.currentTarget.value)}
              onBlur={() => setRareThresholdText(String(rareKillThreshold()))}
            />
            <span>s</span>
          </label>
          <label class="power-threshold-field" for="power-hold-threshold" title={`Minion hold target in seconds (default ${defaultHoldThresholdSeconds} s, range ${holdThresholdRange[0]}–${holdThresholdRange[1]} s)`}>
            <span>Hold ≥</span>
            <input
              id="power-hold-threshold"
              name="power-hold-threshold"
              type="number"
              min={holdThresholdRange[0]}
              max={holdThresholdRange[1]}
              step="1"
              aria-label="Minion hold target (s)"
              value={holdThresholdText()}
              onInput={event => handleHoldThresholdInput(event.currentTarget.value)}
              onBlur={() => setHoldThresholdText(String(holdThreshold()))}
            />
            <span>s</span>
          </label>
        </div>
        <Show when={resultsOrder() !== 'score'}>
          <p class="results-order-note">
            {resultsOrder() === 'power'
              ? `Re-orders these top ${result().rows.length} lineups by highest Power level (min of Rare ≤ ${formatThresholdSeconds(rareKillThreshold())} s damage ceiling and hold ≥ ${formatThresholdSeconds(holdThreshold())} s holding ceiling across L1–85) while preserving each card's Score rank. Average DPS remains the default ranking basis.`
              : `Re-orders these top ${result().rows.length} lineups by modeled discrete-hit ${resultsOrder() === 'discreteNormal' ? 'Normal (1×)' : 'Rare (8×)'} kill time at area level ${activeAreaLevel()}${customTargetArmour() !== undefined ? ` with custom Target armour ${decimal.format(customTargetArmour()!)}` : ''} while preserving each card's Score rank (rate-weighted periodic hit mixture, half-interval first-hit wait, uniform hit rolls, continuous Poison DoT starting at the first hit). Average DPS remains the default ranking basis.`}
          </p>
        </Show>
      </div>
    </Show>
    <div class="army-list" id="generated-minion-options">
      <For each={orderedRows()}>{(row, index) => {
        const candidate = row.candidate
        const scoreIndex = () => scoreIndexById().get(candidate.id) ?? index()
        const scoreRank = () => scoreIndex() + 1
        const stabilityVerdict = () => props.stability && props.stability.testedPresets > 0 ? props.stability.rows[scoreIndex()] : undefined
        const cadence = () => cadenceById().get(candidate.id) ?? null
        const power = () => powerById().get(candidate.id) ?? summarizePowerLevel(
          { units: candidate.units, assumptions: result().assumptions, extraShield: result().snapshot.resources.extraShield },
          { rareKillThresholdSeconds: rareKillThreshold(), holdThresholdSeconds: holdThreshold() },
          row.capacity.available,
        )
        const fitScore = Math.round(row.fitScore * 10) / 10
        const durabilityScore = Math.round(row.durabilityScore * 10) / 10
        const controlScore = Math.round(row.controlScore)
        const controlDisplayScore = Math.round(row.controlScore * 10) / 10
        const objectiveWeights = rankingObjectives[result().objective ?? defaultRankingObjective]
        const minionCount = candidate.units.reduce((n, unit) => n + minionActorCount(unit), 0)
        const lineup = arrangedLineup(candidate.allocations.map(a => ({ supports: a.supports, sockets: groupFor(a.group)?.inputs.supportSockets.value ?? result().snapshot.resources.supportSockets })))
        const skillGems = candidate.allocations.filter(a => !groupFor(a.group)!.skill.grant).length
        const supportGems = candidate.allocations.reduce((total, a) => total + a.supports.length, 0)
        const skillInventoryUsage = candidateSkillInventoryUsage(result().snapshot, candidate.allocations)
        const inventoryUsage = candidateSupportInventoryUsage(result().snapshot, candidate.allocations)
        const attributeUsage = candidateAttributeUsage(result().snapshot, candidate.allocations)
        const totalSpirit = result().snapshot.resources.spirit.value ?? 0
        const spiritUsed = candidate.resources.spirit.max
        const spiritRemaining = candidate.resources.spirit.remaining
        const spiritFillPercent = totalSpirit > 0 ? Math.min(100, Math.max(0, Math.round((spiritUsed / totalSpirit) * 1000) / 10)) : 0
        const spiritUsageText = `${range(candidate.resources.spirit.min, spiritUsed)} / ${number.format(totalSpirit)} Spirit`
        const spiritRemainingText = candidate.resources.spirit.min < spiritUsed ? `at least ${number.format(spiritRemaining)} remaining` : `${number.format(spiritRemaining)} remaining`
        const spectreIncluded = hasBindSpectre(candidate, result().snapshot)
        const iceArmourMultiplier = armyIceArmourMultiplier(candidate.units, result().assumptions)
        const armourBreak = calculateArmyArmourBreak(candidate.units, 1, result().assumptions)
        const armourBreakSummary = armourBreak.armourBreakPerSecond > 0 ? formatArmourBreak(armourBreak) : null
        const armourBreakCopyLine = armourBreakSummary?.copyLine ?? null
        const bossEncounter = result().target.bossPreset
          ? estimateBossEncounter({
              bossPreset: result().target.bossPreset!,
              units: candidate.units,
              assumptions: result().assumptions,
              extraShield: result().snapshot.resources.extraShield,
              armourSource: result().target.armourSource === 'supplied' ? 'supplied' : 'boss preset',
              precomputedHits: row.hitComponents,
              precomputedAvailableCapacity: row.capacity.available,
              precomputedArmourBreak: armourBreak,
            })
          : null
        const breakpoints = formatSpiritBreakpoints(nextSpiritBreakpoints(result().snapshot, candidate.allocations, spiritRemaining))
        const [copyStatus, setCopyStatus] = createSignal('')
        const [superCopyStatus, setSuperCopyStatus] = createSignal('')
        const [inspectedAreaLevel, setInspectedAreaLevel] = createSignal<number | undefined>(undefined)
        const [pobCopyStatus, setPobCopyStatus] = createSignal('')
        const [buildExportStatus, setBuildExportStatus] = createSignal('')
        const [buildExportError, setBuildExportError] = createSignal(false)
        const [spectreNoteOpen, setSpectreNoteOpen] = createSignal(false)
        const spectreNoteId = createUniqueId()
        const lineupCode = armyCode(candidate.units)
        const compactTrace = createMemo(() => props.lineupIssueUrl
          ? compactTraceLines(result(), candidate, scoreRank(), lineupCode)
          : undefined)
        const cardIssueHref = createMemo(() => {
          const trace = compactTrace()
          return trace ? props.lineupIssueUrl?.(`#${scoreRank()} (${lineupCode})`, trace) ?? null : null
        })
        const downloadGggBuild = () => {
          try {
            const exported = exportGggBuild(
              {
                allocations: lineup.map(({ index }) => ({
                  group: candidate.allocations[index].group,
                  count: candidate.allocations[index].count,
                  supports: candidate.allocations[index].supports,
                  level: candidate.units[index].effective_level,
                })),
                spiritUsed: candidate.resources.spirit,
              },
              {
                snapshot: result().snapshot,
                rank: scoreRank(),
                commonLevel: result().commonGemLevel,
                shareUrl: props.shareUrl?.(),
              },
            )
            downloadBlob(exported.filename, exported.json, 'application/json')
            const omittedNote = exported.omittedGrantedSkills.length
              ? ` (${exported.omittedGrantedSkills.join(' and ')} noted in description)`
              : ''
            setBuildExportError(false)
            setBuildExportStatus(`Downloaded ${exported.filename} for PoE2 Build Planner${omittedNote} · Place in Documents/My Games/Path of Exile 2/BuildPlanner or upload at pathofexile2.com/my-account/builds`)
          } catch {
            setBuildExportError(true)
            setBuildExportStatus('Build Planner download failed. Please try again.')
          }
        }
        const copyPob = async () => {
          setPobCopyStatus('Copying…')
          try {
            const code = await exportLineupToPobCode({
              allocations: lineup.map(({ index }) => ({
                group: candidate.allocations[index].group,
                count: candidate.allocations[index].count,
                supports: candidate.allocations[index].supports,
                level: candidate.units[index].effective_level,
              })),
              snapshot: result().snapshot,
              commonLevel: result().commonGemLevel,
              quality: result().snapshot.groups[0]?.inputs.quality.value ?? defaultGemQuality,
              label: `#${scoreRank()} (${armyCode(candidate.units)})`,
            })
            await navigator.clipboard.writeText(code)
            setPobCopyStatus('PoB2 code copied.')
          } catch { setPobCopyStatus('PoB2 copy failed. Please try again.') }
        }
        const copy = async () => {
          setCopyStatus('Copying…')
          try {
            const skillPart = skillInventoryUsage
              ? Number.isFinite(skillInventoryUsage.totalOwned)
                ? `${skillInventoryUsage.totalUsed}/${skillInventoryUsage.totalOwned} skill gems (${formatSkillInventoryUsage(skillInventoryUsage)}${skillInventoryUsage.assignments.length ? ` · ${formatSkillGemAssignments(skillInventoryUsage)}` : ''})`
                : `${skillInventoryUsage.totalUsed} skill gems (${formatSkillInventoryUsage(skillInventoryUsage)}${skillInventoryUsage.assignments.length ? ` · ${formatSkillGemAssignments(skillInventoryUsage)}` : ''})`
              : `${skillGems} skill gems`
            const supportPart = inventoryUsage
              ? Number.isFinite(inventoryUsage.totalOwned)
                ? `${supportGems}/${inventoryUsage.totalOwned} support gems (${formatSupportInventoryUsage(inventoryUsage)})`
                : `${supportGems} support gems (${formatSupportInventoryUsage(inventoryUsage)})`
              : `${supportGems} support gems`
            const disciplineLevel = result().snapshot.resources.disciplineLevel
            const activeSceptreMods = result().snapshot.resources.sceptreMods
            const activeAscendancy = result().snapshot.resources.ascendancy
            const activeAscendancyMeta = activeAscendancy ? getAscendancyMeta(activeAscendancy.class) : null
            const activeAscendancyScored = activeAscendancy ? formatAscendancyScoredSummary(activeAscendancy.config) : ''
            const activeAscendancyUnscored = activeAscendancy ? unscoredAscendancyNotes(activeAscendancy.config) : []
            const contents = [
              `PoE2 minion combination #${scoreRank()} (${armyCode(candidate.units)}) · ${result().case}`,
              `Spirit: ${range(candidate.resources.spirit.min, candidate.resources.spirit.max)} / ${result().snapshot.resources.spirit.value} (${number.format(candidate.resources.spirit.remaining)} spare)`,
              ...(disciplineLevel !== null ? [`Sceptre aura: Discipline Lv ${disciplineLevel} (+${number.format(result().snapshot.resources.extraShield)} ES, 0 Spirit)`] : []),
              ...(iceArmourMultiplier > 1 ? [`Ice Armour (opt-in command): ×${decimal.format(iceArmourMultiplier)} Durability (${percent(result().assumptions.ice_armour_uptime ?? 0)}% uptime, 40% less Hit damage taken, 4 m area assumed, retaliation and cast time unscored)`] : []),
              ...(activeSceptreMods ? [`Sceptre ally mods: ${formatSceptreMods(activeSceptreMods)}`] : []),
              ...(result().snapshot.resources.uniques.length ? [`Unique items: ${formatUniqueItemsSummary(result().snapshot.resources.uniques)}`] : []),
              ...(activeAscendancyScored ? [`Ascendancy: ${activeAscendancyScored}`] : activeAscendancyMeta && activeAscendancyMeta.modelingStatus !== 'modeled' ? [`Ascendancy: ${activeAscendancyMeta.label} (${activeAscendancyMeta.baseClassLabel}) — ${activeAscendancyMeta.shortNotice}`] : []),
              ...(activeAscendancyUnscored.length && activeAscendancy ? [`Unscored ${ascendancyClassLabels[activeAscendancy.class]} nodes: ${activeAscendancyUnscored.join(' · ')}`] : []),
              ...(result().snapshot.resources.mapMods ? [`Map modifiers: ${formatMapModifiersSummary(result().snapshot.resources.mapMods)}`] : []),
              ...(bossEncounter ? [`Boss encounter (${bossEncounter.bossPreset.name}, L${bossEncounter.bossPreset.level}): kill ${formatAreaSeconds(bossEncounter.continuousKillSeconds)} continuous / ${formatAreaSeconds(bossEncounter.cadence.discreteSeconds)} discrete (${formatExpectedHits(bossEncounter.cadence.expectedHits)}, ${formatOverkillPercent(bossEncounter.cadence.overkillWastePercent)} overkill) · low-confidence boss hold ${bossEncounter.availableCapacity > 0 ? formatAreaSeconds(bossEncounter.bossHoldSeconds) : '0s'} (excludes boss skills, phases and Atlas +1..+4 tiers)`] : []),
              ...(armourBreakCopyLine ? [armourBreakCopyLine] : []),
              ...reservationSummary(result().snapshot),
              `Gems: ${skillPart} · ${supportPart}`,
              ...(attributeUsage ? [`Support attributes: ${formatAttributeUsage(attributeUsage)}`] : []),
              ...(skillGemBudgetSummary(result().snapshot) ? [skillGemBudgetSummary(result().snapshot)!] : []),
              supportGemBudgetSummary(result().snapshot),
              ...(searchConstraintSummary(result().snapshot) ? [searchConstraintSummary(result().snapshot)!] : []),
              `Gem levels: Gem level ${result().commonGemLevel} · + Minion skill levels: +${result().gemLevelBonus}. Per-minion levels below include bonuses and overrides.`,
              `${encounterLabels[result().metric]}: ${number.format(candidate.metrics.damage[result().metric])} · Score: ${fitScore}/100 (relative)`,
              ...(stabilityVerdict() ? [`Preset stability: ${stabilityVerdict()!.stability.stabilityLabel}${stabilityVerdict()!.isNearTie ? ` · ${stabilityVerdict()!.nearTieLabel} (${stabilityVerdict()!.nearTieReason})` : ''}. ${stabilityDisclaimer}`] : []),
              `${formatPowerHeadline(power())} (${formatPowerLimiter(power())} · ${formatPowerCeilings(power())}, low-med confidence)`,
              `Priority: ${rankingObjectiveLabel(result().objective)} · ${fitBreakdownLine(row, result().objective)}`,
              `Target: ${targetSummary()}`,
              `Combat: ${combatSummary()}`,
              `Pack coverage: ${packCoverageSummary(result().assumptions)}`,
              `Control: ${controlScore}/100 · ${controlSummary()}`,
              ...(spectreIncluded ? [spectreEstimateCopyNote] : []),
              ...(candidate.allocations.some(a => a.group === 'brute') ? [bruteCoverageWarning] : []),
              ...(candidate.allocations.some(a => a.group === 'wolf-pack') ? [wolfCoverageWarning] : []),
              ...(candidate.allocations.some(a => a.group === 'rhoa-companion') ? [rhoaCoverageWarning] : []),
              ...(candidate.allocations.some(a => a.group === 'ravenous-swarm') ? [ravenousSwarmCoverageWarning] : []),
              ...Object.entries(spectreCoverageWarnings).filter(([id]) => candidate.allocations.some(a => a.group === id)).map(([, warning]) => warning),
              ...(candidate.allocations.some(a => a.group === 'storm-mage') ? [stormCoverageWarning] : []),
              ...(candidate.allocations.some(a => a.group === 'cleric') ? [clericCoverageWarning] : []),
              `Capacity: ${number.format(row.capacity.raw)} full-count raw / ${number.format(row.capacity.available)} available (not current HP)`,
              'Configured reviving types retain Muster credit while dead. Shock reliability and correlation are unmodeled.',
              candidate.scenario.supportedGroups.length ? `Muster: +${Math.round((candidate.scenario.multiplier - 1) * 100)}% (${candidate.scenario.revivingTypes.length} types)` : 'Regular supports. No Muster bonus.',
              '',
              ...lineup.map(({ index, supports }) => {
                const allocation = candidate.allocations[index]
                const unit = candidate.units[index]
                const skill = groupFor(allocation.group)!.skill
                const combatLevel = unit.effective_level === undefined ? undefined : effectiveGemLevelWithSupports(unit.effective_level, allocation.supports)
                const masteryNote = hasMinionMastery(allocation.supports) && unit.effective_level !== undefined
                  ? (combatLevel! > unit.effective_level ? ` (base ${unit.effective_level} + 1 from Minion Mastery)` : ` (Minion Mastery capped at Lv ${maxEffectiveGemLevel})`)
                  : ''
                const gemNote = allocation.skillGemLevel !== undefined ? ` · Lv ${allocation.skillGemLevel} skill gem` : ''
                return `${unit.count} × ${unit.name}${actorCountNote(unit)} · level ${combatLevel}${masteryNote}${gemNote} · quality ${unit.quality}%${result().snapshot.resources.reservationModifiers.length > 1 ? ` · ${reservationEfficiency(skill, result().snapshot.resources.reservationModifiers)}% efficiency` : ''} · present ${percent(unit.presence!.present!)}% · able to act ${percent(unit.presence!.acting!)}%\nSupports: ${supports.map(name => name ?? 'Empty slot').join(' | ')}\nShare: ${attributionLine(row, index, result().metric)}\n${minionActionSummary(skill, allocation.supports, result().assumptions.sceptre_mods)}`
              }),
            ].join('\n')
            await navigator.clipboard.writeText(contents)
            setCopyStatus('Copied to clipboard.')
          } catch { setCopyStatus('Copy failed. Please try again.') }
        }
        const superCopy = async () => {
          setSuperCopyStatus('Copying…')
          try {
            const markdown = buildSuperCopyMarkdown({
              result: result(),
              rowIndex: scoreIndex(),
              shareUrl: props.displayedShareUrl?.() ?? props.shareUrl?.(),
              rareKillThresholdSeconds: rareKillThreshold(),
              holdThresholdSeconds: holdThreshold(),
              inspectedAreaLevel: inspectedAreaLevel(),
              stability: props.stability,
            })
            await navigator.clipboard.writeText(markdown)
            setSuperCopyStatus('Super copied')
          } catch { setSuperCopyStatus('Super copy failed. Please try again.') }
        }
        return <article class="army-card generated-card" classList={{ 'top-scored': scoreIndex() === 0 }} data-candidate-id={candidate.id} data-score={row.fitScore}>
          <details>
            <summary class="list-heading army-heading">
              <div class="army-position"><span class="army-rank">#{String(scoreRank()).padStart(2, '0')}<span class="sr-only"> generated option</span></span><div class="army-score" aria-label={`Score ${fitScore} out of 100`} title="Relative 1–100 Score vs the best option for these inputs. Compare absolute Power across different inputs."><span class="army-score-label">Score</span><strong>{fitScore}</strong><span class="army-score-relative">vs the best option for these inputs</span></div></div>
              <div class="army-overview">
                <div class="army-identity">
                  <span class="generated-mechanic">{candidate.scenario.supportedGroups.length ? `Muster +${Math.round((candidate.scenario.multiplier - 1) * 100)}%` : 'Regular'}</span>
                  <Show when={stabilityVerdict()?.isNearTie}>
                    <span
                      class="near-tie-badge"
                      data-near-tie="true"
                      title={`${stabilityVerdict()!.nearTieReason}. ${stabilityDisclaimer}`}
                    >
                      {stabilityVerdict()!.nearTieLabel}
                    </span>
                  </Show>
                  <Show when={stabilityVerdict()}>{verdict => (
                    <span
                      class="stability-badge"
                      classList={{
                        'is-stable': verdict().stability.holdsRank,
                        'is-sensitive': !verdict().stability.holdsRank && verdict().stability.testedPresets > 1,
                        'is-single-preset': verdict().stability.testedPresets <= 1,
                      }}
                      data-stability-state={verdict().stability.testedPresets <= 1 ? 'single' : verdict().stability.holdsRank ? 'holds' : 'depends'}
                      title={`${verdict().stability.stabilityLabel}. ${stabilityDisclaimer}`}
                    >
                      {verdict().stability.stabilityLabel}
                    </span>
                  )}</Show>
                  <Show when={cadence()}>{c => (
                    <span class="cadence-order-chip">
                      {resultsOrder() === 'discreteNormal' ? 'Discrete Normal' : 'Discrete Rare'} #{index() + 1}: {formatAreaSeconds(c().discreteSeconds)}
                      {c().discreteSeconds === null ? '' : ` · ${number.format(Math.round(c().effectiveDpsAfterOverkill))} eff DPS`}
                    </span>
                  )}</Show>
                </div>
                <h4 class="army-mix"><For each={lineup}>{entry => {
                  const unit = candidate.units[entry.index]
                  const allocation = candidate.allocations[entry.index]
                  const combatLevel = unit.effective_level === undefined ? undefined : effectiveGemLevelWithSupports(unit.effective_level, allocation.supports)
                  const tip = groupFor(allocation.group)?.skill.context_tip
                  return <span class="minion-type" data-minion={unit.name} title={tip || undefined}><GameIcon name={unit.name} tint /><strong>{unit.count}</strong><span>{unit.name}{actorCountNote(unit)}<span class="minion-type-level"> · Lv {combatLevel}</span></span></span>
                }}</For><Show when={!candidate.units.length}><span class="minion-type">No minions</span></Show></h4>
              </div>
            </summary>
            <div class="generated-detail">
              <p class="fit-breakdown" title={`Priority: ${rankingObjectiveLabel(result().objective)}. Weights are your ranking preference, not measured survival.`}>{fitBreakdownLine(row, result().objective)}</p>
              <Show when={stabilityVerdict()}>{verdict => (
                <div class="ranking-stability-detail" data-stability-breakdown>
                  <p class="ranking-stability-heading">
                    <strong>Preset rank stability:</strong> {verdict().stability.stabilityLabel}
                    <Show when={verdict().isNearTie}>
                      {' · '}
                      <span class="ranking-stability-neartie">{verdict().nearTieLabel} ({verdict().nearTieReason})</span>
                    </Show>
                  </p>
                  <Show when={result().includeSupportVariants}>
                    <p class="army-score-note">Preset stability tracks each minion composition using its best supports across sensitivity presets.</p>
                  </Show>
                  <ul class="ranking-stability-presets">
                    <For each={verdict().stability.presets}>{entry => (
                      <li classList={{ 'is-active-preset': entry.isActive, 'is-outside-top10': entry.rank === null }}>
                        <span class="ranking-stability-preset-label">{entry.label}{entry.isActive ? ' (active)' : ''}</span>
                        <span class="ranking-stability-preset-rank">{formatPresetRank(entry.rank)}</span>
                      </li>
                    )}</For>
                  </ul>
                  <Show when={props.stability && props.stability.testedPresets > 1} fallback={<p class="army-score-note">{stabilityDisclaimer}</p>}>
                    <p class="army-score-note">Near-tie band for this search: {decimal.format(props.stability!.nearTieBand)} pts (median within-case margin shift across {props.stability!.testedPresets} distinct presets). {stabilityDisclaimer}</p>
                  </Show>
                </div>
              )}</Show>
              <Show when={result().snapshot.resources.disciplineLevel !== null}><p class="discipline-detail"><strong>Sceptre aura:</strong> Discipline Lv {result().snapshot.resources.disciplineLevel} (+{number.format(result().snapshot.resources.extraShield)} ES) · Total ES to minions in Presence · 0 Spirit natively</p></Show>
              <Show when={iceArmourMultiplier > 1}><p class="ice-armour-detail"><strong>Ice Armour (opt-in command):</strong> ×{decimal.format(iceArmourMultiplier)} Durability ({percent(result().assumptions.ice_armour_uptime ?? 0)}% uptime · 40% less Hit damage taken) · 4 m area assumed · DPS, Freeze, retaliation and DoT unscored</p></Show>
              <Show when={result().snapshot.resources.sceptreMods}>{mods => <p class="sceptre-mods-detail"><strong>Sceptre ally mods:</strong> {formatSceptreMods(mods())} · Presence mods assume minions stay in your Presence</p>}</Show>
              <Show when={result().snapshot.resources.uniques.length > 0}><p class="unique-items-detail"><strong>Unique items:</strong> {formatUniqueItemsSummary(result().snapshot.resources.uniques)} · rolled midpoints applied to inputs above</p></Show>
              <Show when={result().snapshot.resources.ascendancy && formatAscendancyScoredSummary(result().snapshot.resources.ascendancy!.config)}>{summary => <p class="ascendancy-detail"><strong>Ascendancy:</strong> {summary()}{result().snapshot.resources.ascendancy!.class === 'lich' ? ' · additive Gain as Extra · user uptime' : ' · stacks additively with sceptre mods'}</p>}</Show>
              <Show when={(() => {
                const asc = result().snapshot.resources.ascendancy
                if (!asc) return null
                const meta = getAscendancyMeta(asc.class)
                return meta.modelingStatus === 'unmodeled-minion-spirit' ? meta : null
              })()}>{meta => (
                <p class="ascendancy-unscored-detail"><strong>Ascendancy:</strong> {meta().label} ({meta().baseClassLabel}) — {meta().shortNotice} (0% numeric change)</p>
              )}</Show>
              <Show when={result().snapshot.resources.ascendancy && unscoredAscendancyNotes(result().snapshot.resources.ascendancy!.config).length > 0}><p class="ascendancy-unscored-detail"><strong>Unscored {ascendancyClassLabels[result().snapshot.resources.ascendancy!.class]} nodes:</strong> {unscoredAscendancyNotes(result().snapshot.resources.ascendancy!.config).join(' · ')}</p></Show>
              <Show when={result().snapshot.resources.mapMods}>{mods => <p class="map-mods-detail"><strong>Map modifiers:</strong> {formatMapModifiersSummary(mods())}</p>}</Show>
              <Show when={armourBreakSummary}>{ab => <p class="armour-break-detail"><strong>Armour Break:</strong> {ab().detailText}</p>}</Show>
              <Show when={skillInventoryUsage}>{usage => <p class="skill-inventory-detail"><strong>Skill gems used:</strong> {formatSkillInventoryUsage(usage())} ({Number.isFinite(usage().totalOwned) ? `${usage().totalUsed} of ${usage().totalOwned} owned` : `${usage().totalUsed} total`}){usage().assignments.length ? ` · ${formatSkillGemAssignments(usage())}` : ''}</p>}</Show>
              <Show when={inventoryUsage}>{usage => <p class="support-inventory-detail"><strong>Support gems used:</strong> {formatSupportInventoryUsage(usage())} ({Number.isFinite(usage().totalOwned) ? `${usage().totalUsed} of ${usage().totalOwned} owned` : `${usage().totalUsed} total`})</p>}</Show>
              <Show when={attributeUsage}>{usage => <p class="support-attribute-detail"><strong>Support attributes used:</strong> {formatAttributeUsageDetail(usage())}</p>}</Show>
              <Show when={candidate.scenario.supportedGroups.length} fallback={<p>Regular supports. No Muster bonus.</p>}><p><strong>Muster:</strong> {candidate.scenario.revivingTypes.length} distinct Undead reviving types → {Math.round((candidate.scenario.multiplier - 1) * 100)}% more damage on {candidate.scenario.supportedGroups.map(groupName).join(', ')}. Spectre species share one type. Extra copies add no type bonus.</p></Show>
              <ul class="generated-lineup"><For each={lineup}>{entry => {
                const allocation = candidate.allocations[entry.index]
                const unit = candidate.units[entry.index]
                const group = groupFor(allocation.group)!
                const combatLevel = unit.effective_level === undefined ? undefined : effectiveGemLevelWithSupports(unit.effective_level, allocation.supports)
                const masterySuffix = hasMinionMastery(allocation.supports) && unit.effective_level !== undefined
                  ? (combatLevel! > unit.effective_level ? ' (+1 from Minion Mastery)' : ` (Minion Mastery capped at Lv ${maxEffectiveGemLevel})`)
                  : ''
                return <li data-minion={group.skill.name}>
                  <div class="generated-lineup-head">
                    <strong><GameIcon name={group.skill.name} tint />{allocation.count} × {group.skill.name}{actorCountNote(unit)}</strong>
                    <Show when={recommendedSupportsFor(group.skill)}>{recData => (
                      <RecommendedSupportsTooltip
                        id={allocation.group}
                        minionName={group.skill.name}
                        data={recData()}
                        pickedSupports={entry.supports}
                        variant="lineup"
                      />
                    )}</Show>
                  </div>
                  <small>Level {combatLevel}{masterySuffix}{allocation.skillGemLevel !== undefined ? ` · Lv ${allocation.skillGemLevel} skill gem` : ''} · quality {group.inputs.quality.value ?? 'unreported'} · {group.inputs.supportSockets.value} planned sockets</small>
                  <Show when={group.skill.context_tip}>{tip => <p class="minion-context-tip lineup-context-tip" data-context-tip={allocation.group}>{tip()}</p>}</Show>
                  <div class="minion-attribution" data-group={allocation.group}>
                    <p><span>{attributionSummary(row, entry.index, result().metric)}</span><For each={attributionTags(row.unitBreakdowns[entry.index])}>{tag => <span class="attribution-tag">{tag}</span>}</For></p>
                    <div class="attribution-track" aria-hidden="true" title={`${encounterLabels[result().metric]} share`}><div class="attribution-fill" style={{ width: `${Math.round(row.unitBreakdowns[entry.index].damageShare[result().metric] * 1000) / 10}%` }} /></div>
                  </div>
                  <ul class="generated-supports" aria-label={`${group.skill.name} proposed supports`} data-slots={entry.supports.length}><For each={entry.supports}>{name => <li data-attribute={supportAttribute(name)} classList={{ 'empty-support': !name }}><GameIcon name={name} />{name ?? 'Empty slot'}</li>}</For></ul>
                </li>
              }}</For></ul>
              <Show when={breakpoints.additions || breakpoints.passives}><div class="spirit-breakpoints" title="Spirit only. Adding a minion may change supports and ranking, which this does not rerun.">
                <Show when={breakpoints.additions}>{line => <p>{line()}</p>}</Show>
                <Show when={breakpoints.passives}>{line => <p>{line()}</p>}</Show>
              </div></Show>
              <Show when={row.utilitySupports.length}><p><strong>Utility suggestions (unscored):</strong> {row.utilitySupports.map(s => `${groupName(s.group)}: ${s.name} (${s.effects.join(', ')})`).join(' · ')}.</p></Show>
              <Show when={candidate.allocations.some(a => a.group === 'ravenous-swarm')}><p class="generated-limit">{ravenousSwarmCoverageWarning}</p></Show>
              <AreaPowerDrawer
                units={candidate.units}
                assumptions={result().assumptions}
                extraShield={result().snapshot.resources.extraShield}
                baseLevel={result().target.level}
                customTargetArmour={customTargetArmour()}
                bossPreset={result().target.bossPreset}
                bossArmourSource={result().target.armourSource === 'supplied' ? 'supplied' : 'boss preset'}
                rareKillThresholdSeconds={rareKillThreshold()}
                onRareKillThresholdChange={setRareKillThreshold}
                holdThresholdSeconds={holdThreshold()}
                onHoldThresholdChange={setHoldThreshold}
                onInspectedLevelChange={setInspectedAreaLevel}
              />
              <details class="theorycrafter-details"><summary>Details for theorycrafters</summary>
                <div class="theorycrafter-body">
                  <ul class="generated-inputs"><For each={lineup}>{entry => {
                    const allocation = candidate.allocations[entry.index]
                    const group = groupFor(allocation.group)!
                    return <li>{reservationGroupSummary(result().snapshot, group, allocation.skillGemLevel, allocation.supports)} · present {percent(group.inputs.presence.value!.present)}% · able to act {percent(group.inputs.presence.value!.acting)}%</li>
                  }}</For></ul>
                  <dl class="generated-raw">
                    <div><dt>Boss DPS before defenses & Shock</dt><dd>{number.format(row.rawDamage.singleTarget)}</dd></div><div><dt>Boss DPS</dt><dd>{number.format(candidate.metrics.damage.singleTarget)}</dd></div><div><dt>Pack DPS ({result().assumptions.pack_targets} targets)</dt><dd>{number.format(candidate.metrics.damage.multipleMobs)}</dd></div><div><dt>Average DPS</dt><dd>{number.format(candidate.metrics.damage.averageDps)}</dd></div><div><dt>Raw minion HP pool</dt><dd>{number.format(row.capacity.raw)}</dd></div><div><dt>Available minion HP pool</dt><dd>{number.format(row.capacity.available)}</dd></div><div><dt>Freeze pressure</dt><dd>{number.format(candidate.metrics.freezePressure[result().metric])}</dd></div><div><dt>Timely control</dt><dd>{controlScore} / 100</dd></div><div><dt>DPS / Durability scores</dt><dd>{number.format(row.dpsScore)} / {number.format(row.durabilityScore)}</dd></div>
                  </dl>
                  <p class="army-score-note">Minion HP pool is a native pool and support proxy, weighted by presence for Durability scoring. It is not current HP, death probability or measured player survival.</p>
                  <p class="army-score-note">Scores are rounded for display. Ranking uses full precision.</p>
                  <Show when={row.firstFreeze}><dl class="generated-raw"><div><dt>First Freeze · one target</dt><dd>{freezeTime(row.firstFreeze!.seconds)}</dd></div><div><dt>Average buildup / second · one target</dt><dd>{decimal.format(row.firstFreeze!.buildupPerSecond)}%</dd></div><div><dt>First Freeze · average pack target</dt><dd>{freezeTime(row.freezeControl.multipleMobs.firstFreeze!.seconds)}</dd></div><div><dt>Useful window · boss / pack</dt><dd>{decimal.format(row.freezeControl.singleTarget.window)}s / {decimal.format(row.freezeControl.multipleMobs.window)}s</dd></div></dl><p class="army-score-note">Provisional constant-rate projection and timing preference. Not sustained Freeze uptime.</p></Show>
                  <p>Action rates describe each minion while acting, before uptime. Hit components share one action. First-hit windup and travel remain unknown. Reach records are under Inputs and model coverage.</p>
                  <p>Pierce I scores aligned Mage, Sniper or Unearthed Runecaster direct follow-ups at 20% less damage and Pierce II removes the post-pierce penalty (100% damage). No extra explosions or Arsonist pierce benefit are assumed. Magnified Area I increases area by 35% and Magnified Area II by 45%, with rounded radius. Unknown Frost Wraith and Ravenous Swarm attack radii grant no area-support benefit.</p>
                  <ul class="generated-inputs">
                    <For each={row.hitComponents}>{hit => <li><strong>{hit.unit} · {hit.component}:</strong> {decimal.format(hit.packTargets)} expected pack targets{hit.impactRadiusMetres === undefined ? '' : ` · ${hit.impactRadiusMetres} m impact radius`}{hit.packOnly ? ' · pack only, 20% less damage' : ''}{hit.poison ? ` · ${Math.round(hit.poison.chance * 100)}% Poison chance, ${decimal.format(hit.poison.duration)} s Poison${(hit.poison.maxStacks ?? 1) > 1 ? `, max ${hit.poison.maxStacks} stacks` : ''}` : ''}.</li>}</For>
                    <For each={candidate.allocations}>{a => { const skill = groupFor(a.group)!.skill
                      return <li><strong>{skill.name} action timing:</strong> {minionActionSummary(skill, a.supports, result().assumptions.sceptre_mods)}</li>
                    }}</For>
                  </ul>
                  <CalculationTrace context={result()} candidate={candidate} rank={scoreRank()} code={lineupCode} issueUrl={props.lineupIssueUrl} />
                </div>
              </details>
            </div>
          </details>
          <PowerHeadlineBar power={power()} />
          <Show when={bossEncounter}>{est => <BossEncounterBar estimate={est()} />}</Show>
          <div class="spirit-budget-bar" data-spirit-used={spiritUsed} data-spirit-total={totalSpirit} data-spirit-remaining={spiritRemaining}>
            <div class="spirit-budget-meta">
              <span class="spirit-budget-used">{spiritUsageText}</span>
              <span class="spirit-budget-remaining" classList={{ over: spiritRemaining < 0 }}>{spiritRemainingText}</span>
            </div>
            <div class="spirit-budget-track" role="meter" aria-label="Spirit budget" aria-valuetext={`${spiritUsageText} · ${spiritRemainingText}`} aria-valuemin={0} aria-valuemax={Math.max(1, totalSpirit)} aria-valuenow={Math.min(Math.max(0, spiritUsed), Math.max(1, totalSpirit))}>
              <div class="spirit-budget-fill" style={{ width: `${spiritFillPercent}%` }} />
            </div>
          </div>
          <div class="combination-bar">
            <dl class="generated-stats">
              <div title={damageExplanation()}><dt class="sr-only">{encounterLabels[result().metric]}</dt><dd><StatIcon path="M13 2 3 14h8l-1 8 11-12h-8l1-8Z" /><strong>{number.format(candidate.metrics.damage[result().metric])}</strong><span class="army-stat-unit">{encounterShortLabels[result().metric]}</span></dd></div>
              <Show when={objectiveWeights.durability > 0}>
                <div title="Durability score: Available minion HP pool compared to the highest minion HP pool found in this search, weighted by presence. Higher is better within this comparison. This score does not predict survival probability."><dt class="sr-only">Durability</dt><dd><StatIcon path="M12 2 20 5v6c0 5-3 8-8 11-5-3-8-6-8-11V5l8-3Z" /><strong>{durabilityScore}</strong><span class="army-stat-unit">/100 Durability</span></dd></div>
              </Show>
              <Show when={objectiveWeights.timelyControl > 0}>
                <div title="Control score: Timely first-Freeze credit against the active target and Freeze window. Full credit in the first half of the window, fading to zero at the end. Unknown threshold earns zero credit. Not sustained Freeze uptime."><dt class="sr-only">Control</dt><dd><StatIcon path="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93 4.93 19.07" /><strong>{controlDisplayScore}</strong><span class="army-stat-unit">/100 Control</span></dd></div>
              </Show>
              <div title="Minions: Total selected minions in this combination, including free summons. Presence is modeled separately."><dt class="sr-only">Minions</dt><dd><StatIcon path="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /><strong>{minionCount}</strong><span class="army-stat-unit">{minionCount === 1 ? 'minion' : 'minions'}</span></dd></div>
              <Show when={attributeUsage}>{usage =>
                <div class="support-attribute-stat" data-support-attributes={formatAttributeUsage(usage())} title={`Cumulative support gem attributes used versus your limits (${formatAttributeUsageDetail(usage())}). Each socketed support adds +5 to its attribute across the lineup. Supports on non-minion skills are not included.`}>
                  <dt class="sr-only">Support attributes</dt>
                  <dd><strong>{formatAttributeUsage(usage())}</strong><span class="army-stat-unit">attributes</span></dd>
                </div>
              }</Show>
              <Show when={skillInventoryUsage} fallback={
                <div title="Skill gems: One gem per selected skill or bound Spectre species. Sceptre- and ascendancy-granted skills need no gem. Total for this setup. Owned gems are not deducted."><dt class="sr-only">Skill gems</dt><dd><strong>{skillGems}</strong><span class="army-stat-unit">skill gems</span></dd></div>
              }>{usage =>
                <div class="skill-inventory-stat" data-skill-inventory={formatSkillInventoryUsage(usage())} title={`Uncut Skill Gems used versus owned by level (${formatSkillInventoryUsage(usage())}). Ravenous Swarm, Wolf Pack, Rhoa Companion (Spirit gems), sceptre Warriors, and Infernal Hound do not use these gems.`}>
                  <dt class="sr-only">Skill gems</dt>
                  <dd><strong>{Number.isFinite(usage().totalOwned) ? `${usage().totalUsed}/${usage().totalOwned}` : usage().totalUsed}</strong><span class="army-stat-unit">skill gems</span><span class="support-inventory-levels">{formatSkillInventoryUsage(usage())}</span></dd>
                </div>
              }</Show>
              <Show when={inventoryUsage} fallback={
                <div title="Support gems: One copy per filled support slot, including repeated supports on different skills and granted skills. Empty slots need no gem. Copies of the same minion share one set. Owned gems are not deducted."><dt class="sr-only">Support gems</dt><dd><strong>{supportGems}</strong><span class="army-stat-unit">support gems</span></dd></div>
              }>{usage =>
                <div class="support-inventory-stat" data-support-inventory={formatSupportInventoryUsage(usage())} title={`Support gems used versus owned by level (${formatSupportInventoryUsage(usage())}). Higher-level uncut gems can cut lower-tier supports.`}>
                  <dt class="sr-only">Support gems</dt>
                  <dd><strong>{Number.isFinite(usage().totalOwned) ? `${supportGems}/${usage().totalOwned}` : supportGems}</strong><span class="army-stat-unit">support gems</span><span class="support-inventory-levels">{formatSupportInventoryUsage(usage())}</span></dd>
                </div>
              }</Show>
            </dl>
            <div class="combination-actions">
              <span role="status" aria-live="polite" classList={{ 'sr-only': copyStatus() !== 'Copy failed. Please try again.' }}>{copyStatus()}</span>
              <span role="status" aria-live="polite" classList={{ 'sr-only': superCopyStatus() !== 'Super copy failed. Please try again.' }}>{superCopyStatus()}</span>
              <span role="status" aria-live="polite" classList={{ 'sr-only': pobCopyStatus() !== 'PoB2 copy failed. Please try again.' }}>{pobCopyStatus()}</span>
              <Show when={spectreIncluded}><button type="button" name="spectre-estimate" class="spectre-estimate-chip" title={spectreEstimateDetail} aria-expanded={spectreNoteOpen()} aria-controls={spectreNoteId} onClick={() => setSpectreNoteOpen(open => !open)}>{spectreEstimateChipLabel}</button></Show>
              <button type="button" name="copy-combination" class="journal-button" aria-label={`Copy combination ${scoreRank()}`} title="Copy combination summary" disabled={copyStatus() === 'Copying…'} onClick={copy}><StatIcon path={copyStatus() === 'Copied to clipboard.' ? 'M5 12l4 4L19 6' : 'M9 9h12v12H9V9ZM5 15H3V3h12v2'} /><span class="copy-label">{copyStatus() === 'Copied to clipboard.' ? 'Copied' : 'Copy'}</span></button>
              <button type="button" name="super-copy-combination" class="journal-button" aria-label={`Super copy full reasoning for combination ${scoreRank()}`} title="Copy full Markdown reasoning with inputs, formulas with numbers, assumptions, and sources" disabled={superCopyStatus() === 'Copying…'} onClick={superCopy}><StatIcon path={superCopyStatus() === 'Super copied' ? 'M5 12l4 4L19 6' : 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6ZM14 2v6h6M8 13h8M8 17h6M8 9h2'} /><span class="copy-label">{superCopyStatus() === 'Super copied' ? 'Super copied' : 'Super copy'}</span></button>
              <button type="button" name="copy-pob-code" class="journal-button" aria-label={`Copy PoB2 code for combination ${scoreRank()}`} title="Copy minimal Path of Building PoE2 code for this lineup" disabled={pobCopyStatus() === 'Copying…'} onClick={copyPob}><StatIcon path={pobCopyStatus() === 'PoB2 code copied.' ? 'M5 12l4 4L19 6' : 'M16 18l6-6-6-6M8 6l-6 6 6 6'} /><span class="copy-label">{pobCopyStatus() === 'PoB2 code copied.' ? 'PoB copied' : 'Copy PoB'}</span></button>
              <button type="button" name="download-ggg-build" class="journal-button" aria-label={`Download .build for combination ${scoreRank()}`} title="Download .build for PoE2 in-game Build Planner (place in Documents/My Games/Path of Exile 2/BuildPlanner or upload at pathofexile2.com/my-account/builds)" onClick={downloadGggBuild}><StatIcon path="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6ZM14 2v6h6M12 18v-6M9.5 15.5 12 18l2.5-2.5" /><span class="copy-label">Download .build</span></button>
              <button type="button" name="load-into-sandbox" class="journal-button" aria-label={`Load combination ${scoreRank()} into sandbox`} title="Load into Check my current army to tweak counts or supports" onClick={() => loadSandbox(candidate.allocations)}><StatIcon path="M12 3v12M7 10l5 5 5-5M5 21h14" /><span class="copy-label">Load into sandbox</span></button>
            </div>
            <p class="build-export-status" classList={{ 'sr-only': !buildExportStatus(), 'is-error': buildExportError() }} role="status" aria-live="polite">{buildExportStatus()}</p>
            <Show when={spectreIncluded}><p id={spectreNoteId} class="spectre-estimate-note" hidden={!spectreNoteOpen()}>{spectreEstimateDetail}</p></Show>
            <Show when={cardIssueHref()}>{href =>
              <div class="card-issue-row">
                <a
                  class="card-issue-link"
                  href={href()}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Report a problem with lineup #${scoreRank()} on GitHub (free GitHub account required)`}
                  title="Opens a prefilled GitHub issue form for this lineup (free GitHub account required)"
                >Report a problem</a>
                <span class="card-issue-hint">(opens GitHub · free account required)</span>
              </div>
            }</Show>
          </div>
        </article>
      }}</For>
    </div>
  </>
}

export default function GeneratedMinions(props: {
  metric: DamageMetric
  objective?: RankingObjective
  case: MinionComparisonCase
  onMetricChange?: (metric: DamageMetric) => void
  onObjectiveChange?: (objective: RankingObjective) => void
  onCaseChange?: (scenario: MinionComparisonCase) => void
  forceStepsOpen?: boolean
  share?: ShareDecodeResult
  compareFeedbackMinMs?: number
  stabilityDelayMs?: number | null
  issuesUrl?: string | null
}) {
  const shared = untrack(() => props.share?.state)
  const sharedVersion = untrack(() => props.share?.version)
  const objective = () => props.objective ?? defaultRankingObjective
  const initialStepsPref = untrack(() => readStepsOpenPreference())
  const [stepsOpen, setStepsOpen] = createSignal<StepsOpenState>(props.forceStepsOpen ? { step1: true, step2: true } : initialStepsPref.state)
  let step2Element: HTMLDetailsElement | undefined
  let reservationDrawerElement: HTMLDetailsElement | undefined
  let ascendancySelectElement: HTMLSelectElement | undefined
  let step2AutoCollapseDone = Boolean(untrack(() => props.forceStepsOpen)) || initialStepsPref.hasStoredPreference
  let ignoredRestoredStep2Signature: string | undefined
  const markStep2Interacted = () => { step2AutoCollapseDone = true }
  createEffect(() => {
    if (props.forceStepsOpen) {
      step2AutoCollapseDone = true
      setStepsOpen({ step1: true, step2: true })
    }
  })
  const toggleStep = (step: keyof StepsOpenState, open: boolean) => {
    const current = stepsOpen()
    if (current[step] === open) return
    if (step === 'step2') step2AutoCollapseDone = true
    const next = { ...current, [step]: open }
    setStepsOpen(next)
    if (!props.forceStepsOpen) writeStepsOpen(next)
  }
  // A valid shared link supplies the draft and applied inputs. Saved browser inputs stay untouched until Save inputs.
  // Only legacy v=1 links migrate fixed Warrior levels into warrior_sceptre_level. v=2 and later preserve explicit wlvl verbatim.
  const sharedOverrides = shared
    ? (sharedVersion === '1' ? migrateLegacyWarriorLevel(structuredClone(shared.overrides)) : structuredClone(shared.overrides))
    : undefined
  const [draft, setDraft] = createSignal<PlanningOverrides>(sharedOverrides ? structuredClone(sharedOverrides) : { ...defaultLevels })
  const [overrides, setOverrides] = createSignal<PlanningOverrides>(structuredClone(sharedOverrides ?? initialDefaultInputs))
  const [stoicSelected, setStoicSelected] = createSignal(sharedOverrides?.discipline_level !== undefined)
  const [disciplineEnabled, setDisciplineEnabled] = createSignal(sharedOverrides?.discipline_level !== undefined)
  const [includeSupportVariants, setIncludeSupportVariants] = createSignal(shared?.includeSupportVariants ?? false)
  const [shareStatus, setShareStatus] = createSignal('')
  const [savedInputNotices, setSavedInputNotices] = createSignal<string[]>([])
  const [shareError, setShareError] = createSignal(untrack(() => props.share?.error ?? ''))
  const [spiritHelper, setSpiritHelper] = createSignal<SpiritHelperInputs>({})
  const [pobCode, setPobCode] = createSignal('')
  const [pobImporting, setPobImporting] = createSignal(false)
  const [pobImportError, setPobImportError] = createSignal('')
  const [pobImportResult, setPobImportResult] = createSignal<PobImportSuccess>()
  const [importedSandbox, setImportedSandbox] = createSignal<{ id: number; rows: readonly MinionAllocation[] }>()
  let nextImportedSandboxId = 0
  const [result, setResult] = createSignal<Comparison>()
  const [stability, setStability] = createSignal<RankingStabilitySummary>()
  const [loading, setLoading] = createSignal(true)
  const [cancelled, setCancelled] = createSignal(false)
  const [searchRun, setSearchRun] = createSignal(0)
  const [progress, setProgress] = createSignal<ComparisonProgress>()
  const [elapsedMs, setElapsedMs] = createSignal(0)
  const [error, setError] = createSignal('')
  const [inputError, setInputError] = createSignal('')
  const [savedInputs, setSavedInputs] = createSignal<string>()
  // True only while this browser holds saved inputs that could be read but not restored.
  const [corruptSavedInputs, setCorruptSavedInputs] = createSignal(false)
  const savedValues = createMemo(() => JSON.parse(savedInputs() ?? '{}') as PlanningOverrides)
  // Clearing removes the key and any emptied group, so a cleared draft matches untouched inputs.
  const withoutGroupKeys = (groups: PlanningOverrides['groups'], ids: string[], key: keyof GroupOverride) => Object.fromEntries(Object.entries(groups ?? {}).flatMap(([id, group]) => {
    if (!ids.includes(id)) return [[id, group]]
    const { [key]: _removed, ...rest } = group
    return Object.keys(rest).length ? [[id, rest]] : []
  }))
  const withSavedDefaults = (inputs: PlanningOverrides): PlanningOverrides => {
    let next = inputs
    for (const key of ['spirit', 'free_warriors_from_sceptre', 'bones_of_ullr_efficiency_percent', 'gem_level_bonus'] as const) if (next[key] === undefined) next = { ...next, [key]: savedValues()[key] ?? defaultBudget[key] }
    if (next.warrior_follows_common_level) {
      const level = (next.effective_level ?? defaultGemLevel) + next.gem_level_bonus!
      const { warrior_sceptre_level: _ignored, ...cleaned } = next
      const base = next.warrior_sceptre_level !== undefined ? cleaned : next
      return base.groups?.warrior?.effective_level === level ? base : { ...base, groups: { ...base.groups, warrior: { ...base.groups?.warrior, effective_level: level } } }
    }
    if (next.warrior_sceptre_level !== undefined) {
      if (next.groups?.warrior?.effective_level === undefined) return next
      const groups = withoutGroupKeys(next.groups, ['warrior'], 'effective_level')
      const { groups: _oldGroups, ...rest } = next
      return Object.keys(groups).length ? { ...rest, groups } : rest
    }
    const level = next.groups?.warrior?.effective_level ?? savedValues().groups?.warrior?.effective_level ?? defaultGemLevel
    return next.groups?.warrior?.effective_level === level ? next : { ...next, groups: { ...next.groups, warrior: { ...next.groups?.warrior, effective_level: level } } }
  }
  const currentInputs = createMemo(() => withSavedDefaults(draft()))
  const hasUnapplied = createMemo(() => inputKey(currentInputs()) !== inputKey(overrides()))
  const hasUnsaved = createMemo(() =>
    savedInputs() !== undefined
      ? inputKey(currentInputs()) !== inputKey(savedValues())
      : inputKey(currentInputs()) !== inputKey(initialDefaultInputs),
  )
  const showFloatingActions = createMemo(() => hasUnsaved())
  const minCompareFeedbackMs = () => props.compareFeedbackMinMs ?? compareFeedbackMinMs
  const stabilityDelayMs = () => props.stabilityDelayMs === undefined ? stabilityStartDelayMs : props.stabilityDelayMs
  const [comparing, setComparing] = createSignal(false)
  const [compareFeedback, setCompareFeedback] = createSignal('')
  interface PendingCompare {
    timer?: ReturnType<typeof setTimeout>
    minElapsed: boolean
    searchDone: boolean
    inputsChanged: boolean
    previousResult: Comparison | undefined
    pendingResult: Comparison | undefined
    pendingShare: ShareState | undefined
    pendingOptions?: MinionComparisonOptions
    pendingBypassCache?: boolean
    pendingError: string | undefined
    hasPendingResult: boolean
  }
  let pendingCompare: PendingCompare | undefined
  let compareEffectPending = false
  const cancelCompareFeedback = (clearStatus = false) => {
    if (pendingCompare?.timer !== undefined) clearTimeout(pendingCompare.timer)
    pendingCompare = undefined
    setComparing(false)
    if (clearStatus) setCompareFeedback('')
  }
  onCleanup(() => cancelCompareFeedback())
  const [clearedFields, setClearedFields] = createSignal<ReadonlySet<object>>(new Set())
  const reportCleared = (field: object, cleared: boolean) => {
    if (untrack(clearedFields).has(field) === cleared) return
    setClearedFields(previous => {
      const next = new Set(previous)
      if (cleared) next.add(field); else next.delete(field)
      return next
    })
  }
  let autoCompareTimer: ReturnType<typeof setTimeout> | undefined
  const clearAutoCompare = () => {
    if (autoCompareTimer === undefined) return
    clearTimeout(autoCompareTimer)
    autoCompareTimer = undefined
  }
  onCleanup(clearAutoCompare)
  const gemLevel = () => draft().effective_level ?? defaultGemLevel
  const gemQuality = () => draft().quality ?? defaultGemQuality
  const supportSockets = () => draft().support_sockets ?? defaultSupportSockets
  const requireFullSupports = () => draft().require_full_supports ?? defaultRequireFullSupports
  const gemLevelBonus = () => currentInputs().gem_level_bonus ?? defaultBudget.gem_level_bonus
  const warriorLevel = () => {
    const inputs = currentInputs()
    const bonus = inputs.gem_level_bonus ?? defaultBudget.gem_level_bonus
    if (inputs.warrior_follows_common_level) return (inputs.effective_level ?? defaultGemLevel) + bonus
    if (inputs.warrior_sceptre_level !== undefined) return inputs.warrior_sceptre_level + bonus
    return inputs.groups?.warrior?.effective_level ?? (inputs.effective_level ?? defaultGemLevel) + bonus
  }
  const freeWarriors = () => currentInputs().free_warriors_from_sceptre ?? defaultBudget.free_warriors_from_sceptre
  const isCustomFreeWarriors = () => {
    const count = freeWarriors()
    return typeof count === 'number' && Number.isFinite(count) && count !== 0 && count !== 2
  }
  type SceptreType = 'rattling' | 'stoic' | 'other'
  const disciplineLevel = () => draft().discipline_level
  const isValidDisciplineLevel = (level: number | undefined): level is number =>
    typeof level === 'number' && Number.isSafeInteger(level) && level >= disciplineLevelRange[0] && level <= disciplineLevelRange[1]
  const disciplineActive = () => disciplineEnabled() || disciplineLevel() !== undefined
  const sceptreType = (): SceptreType => {
    if (disciplineActive()) return 'stoic'
    if (freeWarriors() > 0) return 'rattling'
    if (stoicSelected()) return 'stoic'
    return 'other'
  }
  const defaultDisciplineLevel = () => {
    const level = gemLevel()
    return typeof level === 'number' && Number.isFinite(level)
      ? Math.min(disciplineLevelRange[1], Math.max(disciplineLevelRange[0], Math.round(level)))
      : 5
  }
  const selectSceptre = (type: SceptreType) => {
    batch(() => {
      setUniqueSceptreNotice('')
      setStageSceptreNotice('')
      if (type === 'rattling') {
        setStoicSelected(false)
        setDisciplineEnabled(false)
        setDraft(previous => {
          const { discipline_level: _disc, ...rest } = previous
          return { ...rest, free_warriors_from_sceptre: 2 }
        })
      } else if (type === 'stoic') {
        setStoicSelected(true)
        setDraft(previous => ({ ...previous, free_warriors_from_sceptre: 0 }))
      } else {
        setStoicSelected(false)
        setDisciplineEnabled(false)
        setDraft(previous => {
          const { discipline_level: _disc, ...rest } = previous
          return { ...rest, free_warriors_from_sceptre: 0 }
        })
      }
    })
  }
  const toggleDiscipline = (checked: boolean) => {
    batch(() => {
      setStoicSelected(true)
      setDisciplineEnabled(checked)
      if (checked) {
        setDraft(previous => ({
          ...previous,
          free_warriors_from_sceptre: 0,
          discipline_level: isValidDisciplineLevel(previous.discipline_level) ? previous.discipline_level : defaultDisciplineLevel(),
        }))
      } else {
        setDraft(previous => {
          const { discipline_level: _disc, ...rest } = previous
          return rest
        })
      }
    })
  }
  type SceptreScalarKey = 'ally_damage_percent' | 'ally_attack_speed_percent' | 'ally_cast_speed_percent' | 'minion_life_percent'
  type SceptreAddedKey = 'ally_added_attack_physical' | 'ally_added_attack_fire' | 'ally_added_attack_cold' | 'ally_added_attack_lightning'
  const [sceptreAddedHalf, setSceptreAddedHalf] = createSignal<Partial<Record<SceptreAddedKey, { min?: number; max?: number }>>>({})
  const sceptreModsDraft = () => draft().sceptre_mods
  const sceptreModsBadgeText = createMemo(() => {
    const raw = sceptreModsDraft()
    if (!raw) return ''
    try { return formatSceptreModsBadge(normalizeSceptreMods(raw)) } catch { return 'Invalid' }
  })
  const hasAnySceptreModInput = () => {
    const raw = sceptreModsDraft()
    if (raw && Object.keys(raw).length > 0) return true
    return Object.keys(sceptreAddedHalf()).length > 0
  }
  const setSceptreScalar = (key: SceptreScalarKey, value: number | undefined) => {
    setDraft(previous => {
      const next: SceptreMods = { ...(previous.sceptre_mods ?? {}) }
      if (value === undefined || value === 0) delete next[key]
      else next[key] = value
      if (!Object.keys(next).length) {
        const { sceptre_mods: _removed, ...rest } = previous
        return rest
      }
      return { ...previous, sceptre_mods: next }
    })
  }
  const sceptreAddedValue = (key: SceptreAddedKey, side: 0 | 1): number | '' => {
    const half = sceptreAddedHalf()[key]
    if (half) {
      const v = side === 0 ? half.min : half.max
      return v === undefined ? '' : v
    }
    const range = sceptreModsDraft()?.[key]
    return range ? range[side] : ''
  }
  const setSceptreAdded = (key: SceptreAddedKey, side: 0 | 1, value: number | undefined) => {
    batch(() => {
      const existingHalf = sceptreAddedHalf()[key]
      const existingRange = sceptreModsDraft()?.[key]
      const currentMin = existingHalf ? existingHalf.min : existingRange?.[0]
      const currentMax = existingHalf ? existingHalf.max : existingRange?.[1]
      const nextMin = side === 0 ? value : currentMin
      const nextMax = side === 1 ? value : currentMax
      const cleared = (nextMin === undefined || nextMin === 0) && (nextMax === undefined || nextMax === 0)
      setSceptreAddedHalf(prev => {
        const copy = { ...prev }
        if (cleared || (nextMin !== undefined && nextMax !== undefined)) delete copy[key]
        else copy[key] = { min: nextMin, max: nextMax }
        return copy
      })
      setDraft(previous => {
        const next: SceptreMods = { ...(previous.sceptre_mods ?? {}) }
        if (cleared) delete next[key]
        else next[key] = [nextMin ?? 0, nextMax ?? 0] as HitRange
        if (!Object.keys(next).length) {
          const { sceptre_mods: _removed, ...rest } = previous
          return rest
        }
        return { ...previous, sceptre_mods: next }
      })
    })
  }
  const clearSceptreMods = () => {
    batch(() => {
      setSceptreAddedHalf({})
      setDraft(previous => {
        const { sceptre_mods: _removed, ...rest } = previous
        return rest
      })
    })
  }
  const selectedUniques = createMemo<UniqueItemId[]>(() => (draft().uniques ?? []).filter(isUniqueItemId))
  const uniqueItemsBadgeText = createMemo(() => formatUniqueItemsBadge(selectedUniques()))
  const [uniqueSceptreNotice, setUniqueSceptreNotice] = createSignal('')
  const [stageSceptreNotice, setStageSceptreNotice] = createSignal('')
  const activeUniqueSceptreConflict = createMemo(() => findUniqueSceptreConflict(selectedUniques()))
  const uniqueSceptreOverlapWarning = createMemo(() => {
    const conflict = activeUniqueSceptreConflict()
    if (!conflict || sceptreType() === 'other') return ''
    return formatUniqueSceptreOverlapWarning(conflict)
  })
  const toggleUniqueItem = (id: UniqueItemId, checked: boolean) => {
    batch(() => {
      const current = draft()
      const hadNonOtherSceptre = sceptreType() !== 'other'
      const outcome = toggleUniqueInOverrides(current, id, checked, {
        spirit: defaultBudget.spirit,
        gem_level_bonus: defaultBudget.gem_level_bonus,
        bones_of_ullr_efficiency_percent: defaultBudget.bones_of_ullr_efficiency_percent,
        free_warriors_from_sceptre: defaultBudget.free_warriors_from_sceptre,
      })
      const next = outcome.overrides
      const touchedAddedKeys: SceptreAddedKey[] = []
      for (const entry of [...outcome.added, ...outcome.removed]) {
        if (entry.effects.ally_added_attack_fire) touchedAddedKeys.push('ally_added_attack_fire')
        if (entry.effects.ally_added_attack_cold) touchedAddedKeys.push('ally_added_attack_cold')
        if (entry.effects.ally_added_attack_lightning) touchedAddedKeys.push('ally_added_attack_lightning')
      }
      if (touchedAddedKeys.length) {
        setSceptreAddedHalf(prev => {
          const copy = { ...prev }
          for (const key of touchedAddedKeys) delete copy[key]
          return copy
        })
      }
      const nextConflict = outcome.sceptreConflict
      if (nextConflict && outcome.conflictTriggeredByAdd && (outcome.switchedSceptreToOther || hadNonOtherSceptre)) {
        setStoicSelected(false)
        setDisciplineEnabled(false)
        next.free_warriors_from_sceptre = 0
        delete next.discipline_level
        setStageSceptreNotice('')
        setUniqueSceptreNotice(formatUniqueSceptreSwitchNotice(nextConflict))
      } else if (!nextConflict) {
        setUniqueSceptreNotice('')
        setStageSceptreNotice('')
      } else if (uniqueSceptreNotice() && outcome.conflictTriggeredByAdd) {
        setStageSceptreNotice('')
        setUniqueSceptreNotice(formatUniqueSceptreSwitchNotice(nextConflict))
      } else if (stageSceptreNotice()) {
        setStageSceptreNotice(formatUniqueSceptreStageSkipNotice(nextConflict))
      }
      setDraft(next)
    })
  }
  const clearUniqueItems = () => {
    batch(() => {
      setSceptreAddedHalf({})
      setUniqueSceptreNotice('')
      setStageSceptreNotice('')
      setDraft(previous => clearUniquesFromOverrides(previous, {
        spirit: defaultBudget.spirit,
        gem_level_bonus: defaultBudget.gem_level_bonus,
        bones_of_ullr_efficiency_percent: defaultBudget.bones_of_ullr_efficiency_percent,
      }).overrides)
    })
  }
  const ascendancyDraft = () => draft().ascendancy
  const activeAscendancyMeta = createMemo(() => {
    const raw = ascendancyDraft()
    return raw ? getAscendancyMeta(raw.class) : null
  })
  const ascendancyNodeBadgeText = createMemo(() => {
    const raw = ascendancyDraft()
    if (!raw) return ''
    try { return formatAscendancyNodeBadge(normalizeAscendancy(raw)) } catch { return 'Invalid' }
  })
  const selectAscendancyClass = (nextClass: AscendancyClass | 'none') => {
    setDraft(previous => {
      if (nextClass === 'none' && previous.ascendancy === undefined) return previous
      if (nextClass !== 'none' && previous.ascendancy?.class === nextClass) return previous
      const leavingInfernalist = previous.ascendancy?.class === 'infernalist' && nextClass !== 'infernalist'
      let next: PlanningOverrides
      if (nextClass === 'none') {
        const { ascendancy: _removed, ...rest } = previous
        next = rest
      } else {
        next = { ...previous, ascendancy: ascendancyOverrideForClass(nextClass) }
      }
      if (leavingInfernalist && next.groups?.hound?.unlocked !== true) {
        if (next.loyal_pack !== undefined) {
          const { loyal_pack: _removedLoyalPack, ...rest } = next
          next = rest
        }
        if (next.groups?.hound?.summoned !== undefined) {
          const cleanedGroups = withoutGroupKeys(next.groups, ['hound'], 'summoned')
          const { groups: _oldGroups, ...rest } = next
          next = Object.keys(cleanedGroups).length ? { ...rest, groups: cleanedGroups } : rest
        }
      }
      return next
    })
  }
  const toggleInfernalistNode = (key: InfernalistNodeKey, enabled: boolean) => {
    setDraft(previous => {
      const current: InfernalistAscendancyOverrides = previous.ascendancy?.class === 'infernalist'
        ? { ...previous.ascendancy }
        : { class: 'infernalist' }
      if (enabled) current[key] = true
      else delete current[key]
      return { ...previous, ascendancy: current }
    })
  }
  const lichDraft = (): LichAscendancyOverrides | null => {
    const asc = ascendancyDraft()
    return asc?.class === 'lich' ? asc : null
  }
  const toggleLichNode = (key: LichNodeKey, enabled: boolean) => {
    setDraft(previous => {
      const current: LichAscendancyOverrides = previous.ascendancy?.class === 'lich'
        ? { ...previous.ascendancy }
        : { class: 'lich' }
      if (enabled) {
        current[key] = true
      } else {
        delete current[key]
        if (key === 'necromantic_conduit') delete current.necromantic_conduit_uptime
        if (key === 'blackened_heart') delete current.max_mana
      }
      return { ...previous, ascendancy: current }
    })
  }
  const setLichUptimePercent = (value: number | undefined) => {
    setDraft(previous => {
      const current: LichAscendancyOverrides = previous.ascendancy?.class === 'lich'
        ? { ...previous.ascendancy }
        : { class: 'lich', necromantic_conduit: true }
      if (value === undefined || value === 0) delete current.necromantic_conduit_uptime
      else current.necromantic_conduit_uptime = value / 100
      return { ...previous, ascendancy: current }
    })
  }
  const setLichMaxMana = (value: number | undefined) => {
    setDraft(previous => {
      const current: LichAscendancyOverrides = previous.ascendancy?.class === 'lich'
        ? { ...previous.ascendancy }
        : { class: 'lich', blackened_heart: true }
      if (value === undefined || value === 0) delete current.max_mana
      else current.max_mana = value
      return { ...previous, ascendancy: current }
    })
  }
  const lichUptimeFraction = () => {
    const u = lichDraft()?.necromantic_conduit ? lichDraft()?.necromantic_conduit_uptime : undefined
    return typeof u === 'number' && Number.isFinite(u) && u >= 0 && u <= 1 ? u : 0
  }
  const lichMaxManaValid = () => {
    const m = lichDraft()?.blackened_heart ? lichDraft()?.max_mana : undefined
    return typeof m === 'number' && Number.isSafeInteger(m) && m >= 0 && m <= lichMaxManaLimit ? m : 0
  }
  const lichMagnitudePercent = () => Math.floor(lichMaxManaValid() / 100) * blackenedHeartMagnitudePer100Mana
  const lichFullChaosPercent = () => Math.round(unholyMightBaseGainPercent * (1 + lichMagnitudePercent() / 100) * 100) / 100
  const lichEffectiveChaosPercent = () => Math.round(lichFullChaosPercent() * lichUptimeFraction() * 100) / 100
  const clearAscendancy = () => {
    selectAscendancyClass('none')
    if (typeof ascendancySelectElement?.focus === 'function') ascendancySelectElement.focus()
  }
  const activeStageState = createMemo(() => {
    const inputs = currentInputs()
    const rawStage = draft().stage
    if (rawStage !== undefined && isProgressionStage(rawStage)) {
      const preset = getProgressionStage(rawStage)
      return { id: preset.id, preset, customized: !matchesProgressionStagePreset(preset.id, inputs) }
    }
    if (matchesProgressionStagePreset(defaultProgressionStage, inputs)) {
      const preset = getProgressionStage(defaultProgressionStage)
      return { id: preset.id, preset, customized: false }
    }
    return { id: null as ProgressionStage | null, preset: null, customized: true }
  })
  const selectProgressionStage = (stageId: ProgressionStage) => {
    batch(() => {
      setStoicSelected(false)
      setDisciplineEnabled(false)
      const sceptreConflict = findUniqueSceptreConflict((draft().uniques ?? []).filter(isUniqueItemId))
      setUniqueSceptreNotice('')
      setStageSceptreNotice(sceptreConflict ? formatUniqueSceptreStageSkipNotice(sceptreConflict) : '')
      setDraft(previous => applyProgressionStageOverrides(previous, stageId, { omitDefaultStage: true }))
    })
  }
  const mapModsDraft = () => draft().map_mods
  const mapModsNormalized = createMemo(() => {
    const raw = mapModsDraft()
    if (!raw) return { valid: true as const, mods: undefined }
    try { return { valid: true as const, mods: normalizeMapModifiers(raw) } } catch { return { valid: false as const, mods: undefined } }
  })
  const mapModsActiveCount = createMemo(() => {
    const state = mapModsNormalized()
    return state.valid ? countActiveMapModifiers(state.mods) : -1
  })
  const mapModsBadgeText = createMemo(() => {
    const state = mapModsNormalized()
    if (!state.valid) return 'Invalid'
    const count = countActiveMapModifiers(state.mods)
    if (count === 0) return ''
    return `${count} active · ${formatMapModifiersSummary(state.mods)}`
  })
  const mapModsStep1Badge = createMemo(() => {
    const state = mapModsNormalized()
    if (!state.valid) return 'Invalid map mods'
    const summary = formatMapModifiersSummary(state.mods)
    return summary ? `Map: ${summary}` : ''
  })
  const bossPresetDraft = () => draft().target?.boss_preset
  const activeBossPresetDraft = createMemo(() => {
    const id = bossPresetDraft()
    if (!id || !isBossPresetId(id)) return null
    const overrideLevel = draft().target?.level
    const validLevel = typeof overrideLevel === 'number' && Number.isSafeInteger(overrideLevel) && overrideLevel >= 1 && overrideLevel <= 85
      ? overrideLevel
      : undefined
    return resolveBossPreset(id, validLevel)
  })
  const bossPresetBadgeText = createMemo(() => {
    const bp = activeBossPresetDraft()
    return bp ? `${bp.shortName} · L${bp.level}` : ''
  })
  const setBossPreset = (rawId: string) => setDraft(previous => {
    const nextTarget = { ...previous.target }
    if (!rawId) {
      delete nextTarget.boss_preset
    } else if (isBossPresetId(rawId)) {
      nextTarget.boss_preset = rawId
    }
    const cleanTarget = Object.fromEntries(Object.entries(nextTarget).filter(([, v]) => v !== undefined)) as NonNullable<PlanningOverrides['target']>
    if (Object.keys(cleanTarget).length) return { ...previous, target: cleanTarget }
    const { target: _removed, ...rest } = previous
    return rest
  })
  const clearBossPreset = () => setBossPreset('')
  const hasAnyMapModInput = () => {
    const raw = mapModsDraft()
    return Boolean(raw && Object.keys(raw).length > 0)
  }
  const setMapModField = (key: MapModifierKey, value: number | undefined) => {
    setDraft(previous => {
      const next: MapModifiers = { ...(previous.map_mods ?? {}) }
      if (value === undefined || value === 0) delete next[key]
      else next[key] = value
      if (!Object.keys(next).length) {
        const { map_mods: _removed, ...rest } = previous
        return rest
      }
      return { ...previous, map_mods: next }
    })
  }
  const applyMapModPreset = (presetMods: Readonly<MapModifiers>) => {
    setDraft(previous => ({
      ...previous,
      map_mods: { ...(previous.map_mods ?? {}), ...presetMods },
    }))
  }
  const clearMapMods = () => {
    setDraft(previous => {
      const { map_mods: _removed, ...rest } = previous
      return rest
    })
  }
  const ullrEfficiency = () => currentInputs().bones_of_ullr_efficiency_percent ?? defaultBudget.bones_of_ullr_efficiency_percent
  let cancelSearch = () => {}
  const setGroup = (id: string, change: GroupOverride) => setDraft(previous => ({ ...previous, groups: { ...previous.groups, [id]: { ...previous.groups?.[id], ...change } } }))
  const setGroupValue = <K extends keyof GroupOverride>(id: string, key: K, value: GroupOverride[K] | undefined) => value === undefined
    ? setDraft(previous => {
      const groups = withoutGroupKeys(previous.groups, [id], key)
      const { groups: _oldGroups, ...rest } = previous
      return Object.keys(groups).length ? { ...rest, groups } : rest
    })
    : setGroup(id, { [key]: value })
  const allSkillIds = selectableSkills.map(s => s.id)
  const customSocketsFor = (id: string) => draft().groups?.[id]?.support_sockets
  const hasCustomSockets = () => allSkillIds.some(id => draft().groups?.[id]?.support_sockets !== undefined)
  const setPoolGroupSockets = (id: string, sockets: number | undefined) => setGroupValue(id, 'support_sockets', sockets)
  const resetAllSockets = () => setDraft(previous => {
    const groups = withoutGroupKeys(previous.groups, allSkillIds, 'support_sockets')
    const { groups: _oldGroups, ...rest } = previous
    return Object.keys(groups).length ? { ...rest, groups } : rest
  })
  const allModeledLevelSkillIds = selectableSkills.filter(s => s.model_levels !== null).map(s => s.id)
  const spectreSkillIds = selectableSkills.filter(s => s.species !== null && s.model_levels !== null).map(s => s.id)
  const commonCombatLevel = () => gemLevel() + gemLevelBonus()
  const isWarriorCustomLevel = () => draft().warrior_follows_common_level !== true
  const hasWarriorSceptreCustom = () => isWarriorCustomLevel() && draft().warrior_sceptre_level !== undefined
  const hasFinalCustomLevels = () =>
    (isWarriorCustomLevel() && draft().warrior_sceptre_level === undefined) ||
    allModeledLevelSkillIds.some(id => id !== 'warrior' && draft().groups?.[id]?.effective_level !== undefined)
  const hasCustomLevels = () =>
    isWarriorCustomLevel() ||
    allModeledLevelSkillIds.some(id => id !== 'warrior' && draft().groups?.[id]?.effective_level !== undefined)
  const levelStateFor = (id: string) => {
    const common = commonCombatLevel()
    if (id === 'warrior') {
      const isCustom = isWarriorCustomLevel()
      const sceptreLevel = isCustom ? draft().warrior_sceptre_level : undefined
      return { level: warriorLevel(), isCustom, autoLevel: common, ...(sceptreLevel !== undefined ? { sceptreLevel } : isCustom ? { legacyFinal: true } : {}) }
    }
    const group = poolSnapshot()?.groups.find(g => g.id === id)
    const autoLevel = hasSkillInventory() && group?.usesSkillGem && group.inputs.effectiveLevel.value !== null
      ? group.inputs.effectiveLevel.value
      : common
    const custom = draft().groups?.[id]?.effective_level
    if (custom !== undefined) return { level: custom, isCustom: true, autoLevel }
    return { level: autoLevel, isCustom: false, autoLevel }
  }
  const spectreLevelState = () => {
    const common = commonCombatLevel()
    const inventorySpectreLevel = hasSkillInventory()
      ? poolSnapshot()?.groups.find(g => g.species !== null && g.usesSkillGem && g.inputs.effectiveLevel.value !== null)?.inputs.effectiveLevel.value ?? null
      : null
    const autoLevel = inventorySpectreLevel ?? common
    const raw = spectreSkillIds.map(id => draft().groups?.[id]?.effective_level)
    const customLevels = raw.filter((v): v is number => v !== undefined)
    if (!customLevels.length) return { level: autoLevel, isCustom: false, autoLevel, mixed: false }
    const uniqueResolved = [...new Set(raw.map(v => v ?? autoLevel))]
    return { level: customLevels[0], isCustom: true, autoLevel, mixed: uniqueResolved.length > 1 }
  }
  const setPoolGroupLevel = (id: string, level: number) => {
    if (id === 'warrior') {
      setDraft(previous => {
        const groups = withoutGroupKeys(previous.groups, ['warrior'], 'effective_level')
        const { groups: _oldGroups, ...rest } = previous
        return {
          ...rest,
          warrior_follows_common_level: false,
          warrior_sceptre_level: level,
          ...(Object.keys(groups).length ? { groups } : {}),
        }
      })
      return
    }
    setGroup(id, { effective_level: level })
  }
  const resetPoolGroupLevel = (id: string) => {
    if (id === 'warrior') {
      setDraft(previous => {
        const { warrior_sceptre_level: _removed, groups: _oldGroups, ...rest } = previous
        const groups = withoutGroupKeys(previous.groups, ['warrior'], 'effective_level')
        return {
          ...rest,
          warrior_follows_common_level: true,
          ...(Object.keys(groups).length ? { groups } : {}),
        }
      })
      return
    }
    setGroupValue(id, 'effective_level', undefined)
  }
  const setSpectreLevel = (level: number) => setDraft(previous => {
    const groups = { ...previous.groups }
    for (const id of spectreSkillIds) groups[id] = { ...groups[id], effective_level: level }
    return { ...previous, groups }
  })
  const resetSpectreLevel = () => setDraft(previous => ({ ...previous, groups: withoutGroupKeys(previous.groups, spectreSkillIds, 'effective_level') }))
  const resetAllLevels = () => setDraft(previous => {
    const { warrior_sceptre_level: _removed, groups: _oldGroups, ...rest } = previous
    const groups = withoutGroupKeys(previous.groups, allModeledLevelSkillIds, 'effective_level')
    return {
      ...rest,
      warrior_follows_common_level: true,
      ...(Object.keys(groups).length ? { groups } : {}),
    }
  })
  const baseSpiritSkills = selectableSkills
  const customBaseSpiritCount = () => baseSpiritSkills.filter(skill => draft().groups?.[skill.id]?.base_spirit !== undefined).length
  const resetBaseSpirit = () => setDraft(previous => ({ ...previous, groups: withoutGroupKeys(previous.groups, baseSpiritSkills.map(skill => skill.id), 'base_spirit') }))
  const setPresence = (id: string, field: 'present' | 'acting', value: number | undefined) => {
    const { evidence, ...presence } = draft().groups?.[id]?.presence ?? {}
    setGroup(id, { presence: { ...presence, [field]: value === undefined ? undefined : value / 100 } })
  }
  const pinnedGroups = () => draft().required_groups ?? []
  const excludedSupports = () => draft().excluded_supports ?? []
  // Empty constraint lists are omitted, so clearing them matches untouched default inputs.
  const withList = (previous: PlanningOverrides, key: 'required_groups' | 'excluded_supports', values: string[]): PlanningOverrides => {
    const { [key]: _old, ...rest } = previous
    return values.length ? { ...rest, [key]: [...new Set(values)].sort() } : rest
  }
  const setCombat = (change: NonNullable<PlanningOverrides['combat']>) => setDraft(previous => ({ ...previous, combat: { ...previous.combat, ...change } }))
  const setReservation = (change: NonNullable<PlanningOverrides['reservation_efficiency']>) => setDraft(previous => {
    const next = { ...previous.reservation_efficiency, ...change }
    if (!next.passives?.length) delete next.passives
    if (!next.custom?.length) delete next.custom
    if (!next.passives && !next.custom) {
      const { reservation_efficiency: _removed, ...rest } = previous
      return rest
    }
    return { ...previous, reservation_efficiency: next }
  })
  const editReservation = (id: string, change: Partial<CustomReservationModifier>) => setReservation({ custom: draft().reservation_efficiency!.custom!.map(row => row.id === id ? { ...row, ...change } : row) })
  const addReservation = () => {
    const rows = draft().reservation_efficiency?.custom ?? []
    let index = 1
    while (rows.some(row => row.id === `custom-${index}`)) index++
    setReservation({ custom: [...rows, { id: `custom-${index}`, name: `Custom modifier ${index}`, percent: 0, scope: 'minion' }] })
  }
  const setTarget = (change: NonNullable<PlanningOverrides['target']>) => setDraft(previous => {
    const combat = { ...previous.combat }
    if (Object.hasOwn(change, 'cold_resistance')) delete combat.enemy_cold_resistance
    if (Object.hasOwn(change, 'freeze_threshold')) delete combat.freeze_threshold
    return { ...previous, target: { ...previous.target, ...change }, ...(previous.combat ? { combat } : {}) }
  })
  const prepareDraft = (inputs: PlanningOverrides) => {
    if (inputs.effective_level === undefined) throw new Error('Gem level is required.')
    if (disciplineEnabled() && inputs.discipline_level === undefined) throw new Error('Discipline level is required.')
    return prepareMinionComparison(defaultPublicJournal, minions, { metric: props.metric, objective: objective(), case: props.case, overrides: inputs })
  }
  const draftComparison = createMemo(() => { try { return prepareDraft(currentInputs()) } catch { return undefined } })
  const defaultVisibleSkillLevels: readonly SkillGemLevel[] = [1, 2, 3, 4, 5]
  const [hiddenDefaultSkillLevels, setHiddenDefaultSkillLevels] = createSignal<ReadonlySet<SkillGemLevel>>(new Set())
  const [addedExtraSkillLevels, setAddedExtraSkillLevels] = createSignal<ReadonlySet<SkillGemLevel>>(new Set())
  const hasSkillInventory = createMemo(() => {
    const map = draft().skill_gems_by_level
    return map !== undefined && skillGemLevels.some(level => map[level] !== undefined)
  })
  const stageHintPreset = createMemo(() => {
    const state = activeStageState()
    if (state.customized || !state.preset) return null
    if (draft().effective_level === undefined) return null
    const expectedSceptre = activeUniqueSceptreConflict() ? 'other' : 'rattling'
    if (sceptreType() !== expectedSceptre) return null
    return state.preset
  })
  const defaultsHint = createMemo(() => {
    const preset = stageHintPreset()
    if (!preset) return null
    const sceptreText = activeUniqueSceptreConflict()
      ? 'Other / no sceptre (0 free Warriors)'
      : `Rattling Sceptre (${preset.free_warriors_from_sceptre} free Warriors)`
    const levelBonus = `+${preset.gem_level_bonus} minion level${preset.gem_level_bonus === 1 ? '' : 's'}`
    return {
      stageId: preset.id,
      text: `${preset.label} starting assumptions. Starts at ${preset.spirit} Spirit, gem level ${preset.effective_level}, ${levelBonus}, and ${sceptreText}. All values stay editable.`,
    }
  })
  const spiritHintText = createMemo(() => {
    const base = "Your character's total Spirit available for minions."
    const preset = stageHintPreset()
    if (!preset) return base
    const source = preset.id === defaultProgressionStage ? 'early campaign default' : `${preset.label} preset`
    return `${base} Starts at ${preset.spirit} (${source}).`
  })
  const gemLevelHintText = createMemo(() => {
    if (hasSkillInventory()) {
      return 'Used for Uncut Spirit Gems (Ravenous Swarm, Wolf Pack, Rhoa Companion), Warrior (when following) and enemy-level estimate. Uncut Skill Gem minions use Skill gems by level below.'
    }
    const base = "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked."
    const preset = stageHintPreset()
    if (!preset) return base
    const source = preset.id === defaultProgressionStage ? 'early campaign default' : `${preset.label} preset`
    return `${base} Starts at ${preset.effective_level} (${source}).`
  })
  const canClearSkillInventory = createMemo(() =>
    hasSkillInventory() || hiddenDefaultSkillLevels().size > 0 || addedExtraSkillLevels().size > 0,
  )
  const draftSkillInventory = createMemo(() => {
    try { return normalizeSkillGemsByLevel(draft().skill_gems_by_level) } catch { return null }
  })
  const visibleSkillLevels = createMemo(() => {
    const map = draft().skill_gems_by_level
    const hidden = hiddenDefaultSkillLevels()
    const extra = addedExtraSkillLevels()
    return skillGemLevels.filter(level =>
      (defaultVisibleSkillLevels.includes(level) && !hidden.has(level))
      || extra.has(level)
      || map?.[level] !== undefined,
    )
  })
  const availableSkillLevels = createMemo(() => {
    const visible = new Set(visibleSkillLevels())
    return skillGemLevels.filter(level => !visible.has(level))
  })
  const [addSkillLevel, setAddSkillLevel] = createSignal<SkillGemLevel>(6)
  const selectedAddSkillLevel = createMemo<SkillGemLevel>(() => {
    const available = availableSkillLevels()
    if (!available.length) return 1
    const preferred = addSkillLevel()
    if (available.includes(preferred)) return preferred
    return available.find(level => level > preferred) ?? available[0]
  })
  const sidebarSkillInventory = createMemo(() => {
    const inv = draftSkillInventory()
    if (!inv) return 'Invalid inventory'
    const parts = skillGemLevels.flatMap((level, i) =>
      inv[i] === Infinity ? [`Lv${level} unlimited`] : inv[i] > 0 ? [`Lv${level} ×${inv[i]}`] : [],
    )
    return parts.length ? parts.join(' · ') : '0 gems'
  })
  const hasSupportInventory = createMemo(() => {
    const map = draft().support_gems_by_level
    return map !== undefined && supportGemLevels.some(level => map[level] !== undefined)
  })
  const draftSupportInventory = createMemo(() => {
    try { return normalizeSupportGemsByLevel(draft().support_gems_by_level) } catch { return null }
  })
  const draftSupportTotal = createMemo(() => {
    const inv = draftSupportInventory()
    if (!inv) return null
    const total = supportInventoryTotal(inv)
    return Number.isFinite(total) ? total : null
  })
  const sidebarSupportInventory = createMemo(() => {
    const inv = draftSupportInventory()
    if (!inv) return 'Invalid inventory'
    const parts = supportGemLevels.flatMap((level, i) =>
      inv[i] === Infinity ? [`Lv${level} unlimited`] : inv[i] > 0 ? [`Lv${level} ×${inv[i]}`] : [],
    )
    return parts.length ? parts.join(' · ') : '0 gems'
  })
  const hasAttributeLimits = createMemo(() => {
    const map = draft().attributes
    return map !== undefined && supportAttributes.some(attr => map[attr] !== undefined)
  })
  const draftAttributeLimits = createMemo(() => {
    try { return normalizeAttributeLimits(draft().attributes) } catch { return null }
  })
  const sidebarAttributeLimits = createMemo(() => {
    const limits = draftAttributeLimits()
    return limits ? formatAttributeLimits(limits) : 'Invalid limits'
  })
  const blockedAttributeWarnings = createMemo(() => {
    const limits = draftAttributeLimits()
    if (!limits) return []
    return supportAttributes.flatMap((attr, i) => {
      const limit = limits[i]
      if (limit === null) return []
      const blocked = minions.planning_catalog.supports.filter(s => s.attribute === attr && s.attribute_cost > limit)
      if (!blocked.length) return []
      const minCost = Math.min(...blocked.map(s => s.attribute_cost))
      const maxCost = Math.max(...blocked.map(s => s.attribute_cost))
      const costText = minCost === maxCost ? `+${minCost} ${attributeShortLabels[attr]} each` : `+${minCost}–${maxCost} ${attributeShortLabels[attr]}`
      return [`${attributeLabels[attr]} ${limit} blocks ${blocked.map(s => s.name).join(', ')} (needs ${costText}).`]
    })
  })
  const fullSupportsLimitWarning = createMemo(() => {
    if (!requireFullSupports()) return null
    const inv = draftSupportInventory()
    const comparison = draftComparison()
    if (comparison) {
      const issue = fullSupportsLimitIssue(comparison.snapshot)
      if (!issue) return null
      const raise = issue.source === 'attributes'
        ? 'raise your attribute limits'
        : inv !== null ? 'add support gems by level' : 'raise this limit'
      return issue.kind === 'pinned'
        ? `${issue.message} Turn off Require full support sets, unpin a minion or ${raise}.`
        : `${issue.message} Turn off Require full support sets or ${raise}.`
    }
    const limit = inv !== null ? supportInventoryTotal(inv) : draft().max_support_gems
    const raise = inv !== null ? 'add support gems by level' : 'raise this limit'
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0) return null
    const sockets = supportSockets()
    if (limit < sockets) {
      const capPhrase = inv !== null ? `your support gem inventory has ${limit}` : `your support gem limit is ${limit}`
      return `Full support sets need ${sockets} support gems per minion, but ${capPhrase}. Turn off Require full support sets or ${raise}.`
    }
    return null
  })
  // Only valid, changed drafts without cleared fields auto-apply. Invalid drafts keep the last results and stay quiet until Compare.
  const hasClearedFields = createMemo(() => clearedFields().size > 0)
  const autoComparable = () => hasUnapplied() && !hasClearedFields() && draftComparison() !== undefined
  // User edits restart the quiet period. Mount, restore, Save and Reset never arm it because they leave nothing unapplied.
  createEffect(on([draft, hasClearedFields], () => {
    clearAutoCompare()
    if (!untrack(autoComparable)) return
    autoCompareTimer = setTimeout(() => {
      autoCompareTimer = undefined
      if (autoComparable()) apply(draft())
    }, autoCompareDelayMs)
  }, { defer: true }))
  const step2SignatureOf = (inputs: PlanningOverrides) => {
    const { stage: _stage, spirit: _spirit, free_warriors_from_sceptre: _free, discipline_level: _disc, sceptre_mods: _smods, ascendancy: _asc, map_mods: _mmods, uniques: _uniques, bones_of_ullr_efficiency_percent: _ullr, ...step2Fields } = inputs
    return inputKey(step2Fields)
  }
  const step2DraftSignature = createMemo(() => step2SignatureOf(draft()))
  createEffect(on(step2DraftSignature, signature => {
    if (ignoredRestoredStep2Signature !== undefined && signature === ignoredRestoredStep2Signature) {
      ignoredRestoredStep2Signature = undefined
      return
    }
    ignoredRestoredStep2Signature = undefined
    step2AutoCollapseDone = true
  }, { defer: true }))
  const hasInvalidStep2Input = () => {
    if (draftComparison() === undefined || hasClearedFields() || Boolean(inputError())) return true
    if (step2Element && typeof step2Element.querySelector === 'function') {
      if (step2Element.querySelector(':invalid')) return true
      const active = typeof document !== 'undefined' ? document.activeElement : null
      if (active && step2Element.contains(active)) return true
    }
    return false
  }
  createEffect(() => {
    const current = result()
    if (step2AutoCollapseDone || props.forceStepsOpen) return
    if (!current || current.completion !== 'complete' || current.rows.length === 0) return
    step2AutoCollapseDone = true
    if (untrack(hasInvalidStep2Input)) return
    setStepsOpen(previous => previous.step2 ? { ...previous, step2: false } : previous)
  })
  // An invalid custom base Spirit keeps the pool, and the field being corrected, on screen with catalog costs.
  const poolSnapshot = createMemo(() => {
    const valid = draftComparison()?.snapshot
    if (valid) return valid
    const inputs = currentInputs()
    const validCost = (base: unknown) => Array.isArray(base) && base.length === 2 && base.every(v => Number.isSafeInteger(v) && v >= 0) && base[0] <= base[1]
    if (Object.values(inputs.groups ?? {}).every(group => group.base_spirit === undefined || validCost(group.base_spirit))) return undefined
    const groups = Object.fromEntries(Object.entries(inputs.groups ?? {}).map(([id, { base_spirit, ...group }]) => [id, validCost(base_spirit) ? { ...group, base_spirit } : group]))
    try { return prepareDraft({ ...inputs, groups }).snapshot } catch { return undefined }
  })
  const draftTarget = () => draftComparison()?.assumptions
  const draftSocketSummary = createMemo(() => {
    const snapshot = draftComparison()?.snapshot ?? poolSnapshot()
    if (snapshot) return supportSocketSummary(snapshot)
    const fallback = supportSockets()
    return { min: fallback, max: fallback, mixed: false }
  })
  const sidebarSocketsLabel = createMemo(() => {
    const summary = draftSocketSummary()
    return summary.mixed ? `${summary.min}–${summary.max} sockets` : `${summary.max} sockets`
  })
  const enabledMinionCount = createMemo(() => {
    const snapshot = draftComparison()?.snapshot
    if (!snapshot) return null
    return snapshot.groups.filter(isGroupIncluded).length
  })
  const activeReservationPassives = createMemo(() => {
    const selected = draft().reservation_efficiency?.passives ?? []
    return reservationPassives.filter(p => selected.includes(p.node_id))
  })
  const gearReservationBadge = createMemo(() => {
    const parts: string[] = []
    if (Number.isInteger(ullrEfficiency()) && ullrEfficiency() > 0) parts.push(`${number.format(ullrEfficiency())}%`)
    const count = activeReservationPassives().length
    if (count > 0) parts.push(`${count} ${count === 1 ? 'passive' : 'passives'}`)
    return parts.join(' · ')
  })
  const toggleReservationPassive = (nodeId: number, checked: boolean) => {
    const existing = draft().reservation_efficiency?.passives ?? []
    const next = checked ? (existing.includes(nodeId) ? existing : [...existing, nodeId]) : existing.filter(id => id !== nodeId)
    setReservation({ passives: next })
  }
  const step1Summary = createMemo(() => {
    const inputs = currentInputs()
    const parts: string[] = []
    const spirit = inputs.spirit
    parts.push(typeof spirit === 'number' && Number.isFinite(spirit) && spirit >= 0 ? `${number.format(spirit)} Spirit` : 'Spirit unset')
    const warriorEnabled = draft().groups?.warrior?.summoned !== false
    const freeWarriors = inputs.free_warriors_from_sceptre
    if (warriorEnabled && typeof freeWarriors === 'number' && Number.isFinite(freeWarriors) && freeWarriors > 0) {
      parts.push(`${number.format(freeWarriors)} free ${freeWarriors === 1 ? 'Warrior' : 'Warriors'}`)
    }
    const disc = inputs.discipline_level
    if (isValidDisciplineLevel(disc)) {
      parts.push(`Discipline Lv ${disc} (+${number.format(disciplineExtraShield(disc))} ES)`)
    } else if (disciplineActive()) {
      parts.push(disc === undefined ? 'Discipline level unset' : 'Invalid Discipline level')
    }
    const smodsBadge = sceptreModsBadgeText()
    if (smodsBadge) parts.push(smodsBadge)
    const uniqBadge = uniqueItemsBadgeText()
    if (uniqBadge) parts.push(uniqBadge)
    const mapBadge = mapModsStep1Badge()
    if (mapBadge) parts.push(mapBadge)
    const bossBadge = bossPresetBadgeText()
    if (bossBadge) parts.push(`Boss: ${bossBadge}`)
    const ullr = ullrEfficiency()
    if (Number.isFinite(ullr) && ullr > 0) parts.push(`${decimal.format(ullr)}% Ullr`)
    const passiveCount = activeReservationPassives().length
    if (passiveCount > 0) parts.push(`${passiveCount} reservation ${passiveCount === 1 ? 'passive' : 'passives'}`)
    return parts.join(' · ')
  })
  const step2Summary = createMemo(() => {
    const parts: string[] = []
    const level = draft().effective_level
    const bonus = gemLevelBonus()
    if (typeof level === 'number' && Number.isFinite(level) && level >= 1) {
      parts.push(`Gem level ${number.format(level)}${Number.isFinite(bonus) && bonus > 0 ? ` (+${number.format(bonus)})` : ''}`)
    } else {
      parts.push('Gem level unset')
    }
    parts.push(sidebarSocketsLabel())
    if (hasSkillInventory()) parts.push(`Skill gems ${sidebarSkillInventory()}`)
    if (hasSupportInventory()) parts.push(sidebarSupportInventory())
    if (hasAttributeLimits()) parts.push(sidebarAttributeLimits())
    const count = enabledMinionCount()
    if (count !== null) parts.push(`${count} ${count === 1 ? 'minion' : 'minions'} enabled`)
    if (pinnedGroups().length) parts.push(`${pinnedGroups().length} pinned`)
    if (excludedSupports().length) parts.push(excludedSupports().length >= supportTotal ? 'all supports off' : `${excludedSupports().length} ${excludedSupports().length === 1 ? 'support' : 'supports'} off`)
    return parts.join(' · ')
  })
  const sidebarSpirit = createMemo(() => {
    const inputs = currentInputs()
    const spirit = inputs.spirit
    const validSpirit = typeof spirit === 'number' && Number.isFinite(spirit) && spirit >= 0
    const spiritText = validSpirit ? `${number.format(spirit)} Spirit` : 'Spirit unset'
    const warriorEnabled = draft().groups?.warrior?.summoned !== false
    const count = inputs.free_warriors_from_sceptre
    const disc = inputs.discipline_level
    const discText = isValidDisciplineLevel(disc) ? `Discipline Lv ${disc} (+${number.format(disciplineExtraShield(disc))} ES)` : ''
    let freeText = ''
    if (validSpirit) {
      if (discText) {
        if (warriorEnabled && typeof count === 'number' && Number.isFinite(count) && count > 0) {
          const warriorNote = count === 2 ? 'Rattling Sceptre (2 free Warriors)' : `Custom: ${number.format(count)} free ${count === 1 ? 'Warrior' : 'Warriors'}`
          freeText = `${warriorNote} · ${discText}`
        } else {
          freeText = `Stoic Sceptre · ${discText}`
        }
      } else if (sceptreType() === 'stoic' && count === 0) {
        freeText = disciplineActive()
          ? (disc === undefined ? 'Stoic Sceptre · Discipline level unset' : 'Stoic Sceptre · Invalid Discipline level')
          : 'Stoic Sceptre (Discipline off)'
      } else if (warriorEnabled && typeof count === 'number' && Number.isFinite(count) && count >= 0) {
        freeText = count === 2
          ? 'Rattling Sceptre (2 free Warriors)'
          : count === 0
            ? 'No Warrior sceptre'
            : `Custom: ${number.format(count)} free ${count === 1 ? 'Warrior' : 'Warriors'}`
      }
    }
    return { spiritText, freeText }
  })
  const sidebarGemLevel = createMemo(() => {
    const level = draft().effective_level
    const bonus = gemLevelBonus()
    if (typeof level !== 'number' || !Number.isFinite(level) || level < 1) return 'Unset'
    return `Level ${number.format(level)}${Number.isFinite(bonus) && bonus > 0 ? ` +${number.format(bonus)}` : ''}`
  })
  const sidebarMinions = createMemo(() => {
    const count = enabledMinionCount()
    if (count === null) return 'Invalid inputs'
    return `${count} enabled${pinnedGroups().length ? ` · ${pinnedGroups().length} pinned` : ''}`
  })
  const sidebarStatus = createMemo(() =>
    hasUnapplied() ? 'Inputs changed'
      : hasUnsaved() ? 'Applied, not saved'
      : savedInputs() !== undefined ? 'Saved'
      : 'Default setup',
  )
  const sidebarTopBadge = createMemo(() =>
    loading() ? 'Updating…' : hasUnapplied() ? 'Pending changes' : '',
  )
  const spiritValue = () => draft().spirit !== undefined ? draft().spirit : (currentInputs().spirit ?? defaultBudget.spirit)
  const spiritDecreaseDisabled = () => {
    const current = spiritValue()
    return typeof current === 'number' && Number.isFinite(current) && current <= 0
  }
  const stepSpirit = (delta: -1 | 1) => {
    const current = spiritValue()
    const base = typeof current === 'number' && Number.isFinite(current) ? current : (savedValues().spirit ?? defaultBudget.spirit)
    const next = delta < 0
      ? Math.max(0, Number.isInteger(base) ? base - 1 : Math.floor(base))
      : Math.max(0, Number.isInteger(base) ? base + 1 : Math.ceil(base))
    setDraft(previous => ({ ...previous, spirit: next }))
  }
  const gemLevelDecreaseDisabled = () => {
    const current = draft().effective_level
    return typeof current === 'number' && Number.isFinite(current) && current <= 1
  }
  const gemLevelIncreaseDisabled = () => {
    const current = draft().effective_level
    return typeof current === 'number' && Number.isFinite(current) && current >= 20
  }
  const stepGemLevel = (delta: -1 | 1) => {
    const current = draft().effective_level
    const base = typeof current === 'number' && Number.isFinite(current) ? current : defaultGemLevel
    const raw = delta < 0
      ? (Number.isInteger(base) ? base - 1 : Math.floor(base))
      : (Number.isInteger(base) ? base + 1 : Math.ceil(base))
    setLevels({ effective_level: Math.min(20, Math.max(1, raw)) })
  }
  const supportLimitDecreaseDisabled = () => {
    const current = draft().max_support_gems
    return current === undefined || (typeof current === 'number' && Number.isFinite(current) && current <= 0)
  }
  const stepSupportLimit = (delta: -1 | 1) => {
    const current = draft().max_support_gems
    if (current === undefined || !Number.isFinite(current)) {
      if (delta > 0) setDraft(previous => ({ ...previous, max_support_gems: 1 }))
      return
    }
    const next = delta < 0
      ? Math.max(0, Number.isInteger(current) ? current - 1 : Math.floor(current))
      : Math.max(0, Number.isInteger(current) ? current + 1 : Math.ceil(current))
    setDraft(previous => ({ ...previous, max_support_gems: next }))
  }
  const lastFiniteSkillCounts = new Map<SkillGemLevel, number>()
  const setSkillLevel = (level: SkillGemLevel, value: SkillGemLevelCount | undefined) => {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) lastFiniteSkillCounts.set(level, value)
    else if (value === undefined) lastFiniteSkillCounts.delete(level)
    setDraft(previous => {
      const currentValue = previous.skill_gems_by_level?.[level]
      if (Object.is(currentValue, value)) return previous
      const nextMap: SkillGemsByLevel = { ...previous.skill_gems_by_level }
      if (value === undefined) delete nextMap[level]
      else nextMap[level] = value
      const hasAny = skillGemLevels.some(l => nextMap[l] !== undefined)
      const next: PlanningOverrides = { ...previous }
      if (hasAny) next.skill_gems_by_level = nextMap
      else delete next.skill_gems_by_level
      return next
    })
  }
  const setSkillLevelFromInput = (level: SkillGemLevel, value: number | undefined) => {
    batch(() => {
      if (value === undefined && !defaultVisibleSkillLevels.includes(level)) {
        setAddedExtraSkillLevels(previous => {
          if (previous.has(level)) return previous
          const next = new Set(previous)
          next.add(level)
          return next
        })
      }
      setSkillLevel(level, value)
    })
  }
  const toggleSkillLevelUnlimited = (level: SkillGemLevel) => {
    const current = draft().skill_gems_by_level?.[level]
    if (isUnlimitedSkillCount(current)) {
      setSkillLevel(level, lastFiniteSkillCounts.get(level) ?? 1)
    } else {
      if (typeof current === 'number' && Number.isFinite(current) && current > 0) lastFiniteSkillCounts.set(level, current)
      setSkillLevel(level, 'unlimited')
    }
  }
  const stepSkillLevel = (level: SkillGemLevel, delta: -1 | 1) => {
    const current = draft().skill_gems_by_level?.[level]
    if (typeof current !== 'number' || !Number.isFinite(current)) {
      if (delta > 0 && !isUnlimitedSkillCount(current)) setSkillLevel(level, 1)
      return
    }
    const next = delta < 0
      ? (Number.isInteger(current) ? current - 1 : Math.floor(current))
      : (Number.isInteger(current) ? current + 1 : Math.ceil(current))
    setSkillLevel(level, Math.max(0, next))
  }
  const addSkillLevelRow = () => {
    const level = selectedAddSkillLevel()
    if (!availableSkillLevels().includes(level)) return
    const remaining = availableSkillLevels().filter(l => l !== level)
    batch(() => {
      if (defaultVisibleSkillLevels.includes(level)) {
        setHiddenDefaultSkillLevels(previous => {
          if (!previous.has(level)) return previous
          const next = new Set(previous)
          next.delete(level)
          return next
        })
      } else {
        setAddedExtraSkillLevels(previous => {
          if (previous.has(level)) return previous
          const next = new Set(previous)
          next.add(level)
          return next
        })
      }
      setSkillLevel(level, 1)
      if (remaining.length) setAddSkillLevel(remaining.find(l => l > level) ?? remaining[0])
    })
  }
  const removeSkillLevelRow = (level: SkillGemLevel) => {
    batch(() => {
      if (defaultVisibleSkillLevels.includes(level)) {
        setHiddenDefaultSkillLevels(previous => {
          if (previous.has(level)) return previous
          const next = new Set(previous)
          next.add(level)
          return next
        })
      } else {
        setAddedExtraSkillLevels(previous => {
          if (!previous.has(level)) return previous
          const next = new Set(previous)
          next.delete(level)
          return next
        })
      }
      setSkillLevel(level, undefined)
    })
  }
  const resetSkillLevelVisibility = () => {
    lastFiniteSkillCounts.clear()
    setHiddenDefaultSkillLevels(new Set<SkillGemLevel>())
    setAddedExtraSkillLevels(new Set<SkillGemLevel>())
    setAddSkillLevel(6)
  }
  const clearSkillInventory = () => {
    batch(() => {
      resetSkillLevelVisibility()
      setDraft(previous => {
        if (previous.skill_gems_by_level === undefined) return previous
        const next: PlanningOverrides = { ...previous }
        delete next.skill_gems_by_level
        return next
      })
    })
  }
  const openSkillInventory = () => {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
    const target = document.getElementById('skill-gems-by-level')
    if (!target) return
    revealDetailsFor(target)
    const behavior = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    target.scrollIntoView?.({ behavior, block: 'start' })
    target.querySelector<HTMLElement>('input, select, button')?.focus?.({ preventScroll: true })
  }
  const setSupportLevel = (level: SupportGemLevel, value: SupportGemLevelCount | undefined) => setDraft(previous => {
    const nextMap: SupportGemsByLevel = { ...previous.support_gems_by_level }
    if (value === undefined) delete nextMap[level]
    else nextMap[level] = value
    const hasAny = supportGemLevels.some(l => nextMap[l] !== undefined)
    const next: PlanningOverrides = { ...previous }
    if (hasAny) next.support_gems_by_level = nextMap
    else delete next.support_gems_by_level
    return next
  })
  const toggleSupportLevelUnlimited = (level: SupportGemLevel) => {
    const current = draft().support_gems_by_level?.[level]
    setSupportLevel(level, isUnlimitedSupportCount(current) ? undefined : 'unlimited')
  }
  const stepSupportLevel = (level: SupportGemLevel, delta: -1 | 1) => {
    const current = draft().support_gems_by_level?.[level]
    if (typeof current !== 'number' || !Number.isFinite(current)) {
      if (delta > 0 && !isUnlimitedSupportCount(current)) setSupportLevel(level, 1)
      return
    }
    const next = delta < 0
      ? (Number.isInteger(current) ? current - 1 : Math.floor(current))
      : (Number.isInteger(current) ? current + 1 : Math.ceil(current))
    setSupportLevel(level, Math.max(0, next))
  }
  const clearSupportInventory = () => setDraft(previous => {
    const next: PlanningOverrides = { ...previous }
    delete next.support_gems_by_level
    return next
  })
  const openSupportInventory = () => {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
    const target = document.getElementById('support-gems-by-level')
    if (!target) return
    revealDetailsFor(target)
    const behavior = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    target.scrollIntoView?.({ behavior, block: 'start' })
    target.querySelector<HTMLElement>('input, button')?.focus?.({ preventScroll: true })
  }
  const setAttributeLimit = (attribute: Attribute, value: number | undefined) => setDraft(previous => {
    const nextMap: AttributeLimits = { ...previous.attributes }
    if (value === undefined) delete nextMap[attribute]
    else nextMap[attribute] = value
    const hasAny = supportAttributes.some(attr => nextMap[attr] !== undefined)
    const next: PlanningOverrides = { ...previous }
    if (hasAny) next.attributes = nextMap
    else delete next.attributes
    return next
  })
  const clearAttributeLimits = () => setDraft(previous => {
    const next: PlanningOverrides = { ...previous }
    delete next.attributes
    return next
  })
  const openAttributeLimits = () => {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
    const target = document.getElementById('support-attribute-limits')
    if (!target) return
    revealDetailsFor(target)
    const behavior = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    target.scrollIntoView?.({ behavior, block: 'start' })
    target.querySelector<HTMLElement>('input, button')?.focus?.({ preventScroll: true })
  }
  const submitSidebarOnEnter: JSX.EventHandler<HTMLInputElement, KeyboardEvent> = event => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (typeof event.currentTarget.reportValidity === 'function' && !event.currentTarget.reportValidity()) return
    if (comparing()) return
    const form = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('minion-planning') as HTMLFormElement | null
      : null
    if (form && typeof form.requestSubmit === 'function') {
      form.requestSubmit()
      return
    }
    apply(draft(), false, true)
  }
  const openMinionPool = () => {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
    const summary = document.getElementById('minion-pool-title')
    const pool = (summary?.closest?.('details') ?? document.querySelector?.<HTMLDetailsElement>('.minion-pool')) as HTMLDetailsElement | null
    if (!pool) return
    revealDetailsFor(pool)
    pool.open = true
    const behavior = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    pool.scrollIntoView?.({ behavior, block: 'start' })
    ;(summary ?? pool.querySelector<HTMLElement>('summary, input, button'))?.focus?.({ preventScroll: true })
  }
  const jumpToTopLineup = (event: MouseEvent) => {
    const target = typeof document !== 'undefined' ? document.getElementById('generated-minion-options') : null
    if (!target) return
    event.preventDefault()
    const behavior = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    target.scrollIntoView?.({ behavior, block: 'start' })
    const focusable = target.querySelector<HTMLElement>('summary, button, a, [tabindex]')
    focusable?.focus?.({ preventScroll: true })
  }
  const revealDetailsFor = (element: Element) => {
    for (let details = element.closest('details'); details; details = details.parentElement?.closest('details') ?? null) {
      details.open = true
      const step = details.dataset?.step
      if (step === 'step2') markStep2Interacted()
      if (step === 'step1' || step === 'step2') setStepsOpen(previous => previous[step] ? previous : { ...previous, [step]: true })
    }
  }
  const focusFirstInvalid = () => {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
    const form = document.getElementById('minion-planning') as HTMLFormElement | null
    if (!form || typeof form.querySelector !== 'function') return
    const invalid = form.querySelector<HTMLElement>(':invalid')
    if (invalid) {
      revealDetailsFor(invalid)
      invalid.focus?.()
    }
  }
  const scrollResultsIntoViewIfNeeded = () => {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function' || typeof window === 'undefined') return
    const target = document.getElementById('generated-minion-options')
    if (!target || typeof target.getBoundingClientRect !== 'function') return
    const rect = target.getBoundingClientRect()
    const viewportHeight = window.innerHeight || document.documentElement?.clientHeight || 0
    const visible = rect.top >= 0 && rect.top < viewportHeight * 0.85
    if (!visible) {
      const behavior = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
      target.scrollIntoView?.({ behavior, block: 'start' })
    }
  }
  const tryCompletePendingCompare = (pending: PendingCompare) => {
    if (pendingCompare !== pending || !pending.minElapsed || !pending.searchDone) return
    pendingCompare = undefined
    if (pending.timer !== undefined) clearTimeout(pending.timer)
    let revealedResult: Comparison | undefined
    let revealedOptions: MinionComparisonOptions | undefined
    let revealedBypass = false
    batch(() => {
      if (pending.pendingError !== undefined) {
        cancelStability(true)
        setResult(undefined)
        setError(pending.pendingError)
        setLoading(false)
        setComparing(false)
        setCompareFeedback('')
        return
      }
      const nextResult = pending.hasPendingResult ? pending.pendingResult : result()
      if (pending.hasPendingResult) {
        revealedResult = pending.pendingResult
        revealedOptions = pending.pendingOptions
        revealedBypass = Boolean(pending.pendingBypassCache)
        setResult(pending.pendingResult)
        if (pending.pendingShare) setDisplayedShare(pending.pendingShare)
        setError('')
        setCancelled(false)
        setProgress(undefined)
        setLoading(false)
      }
      const updated = pending.inputsChanged || !pending.previousResult || pending.previousResult !== nextResult
      setComparing(false)
      setCompareFeedback(`Compared ${formatLocalTime()} · ${updated ? 'results updated' : 'results unchanged'}`)
    })
    if (revealedResult && revealedOptions) {
      scheduleStability(revealedResult, revealedOptions, revealedBypass)
    }
    scrollResultsIntoViewIfNeeded()
  }
  // Explicit per-skill levels survive common level edits. Blank per-skill levels follow the common level + bonus.
  const setLevels = (change: Pick<PlanningOverrides, 'effective_level' | 'gem_level_bonus'>) => setDraft(previous => ({ ...previous, ...change }))
  const apply = (next: PlanningOverrides, save = false, explicitCompare = false) => {
    clearAutoCompare()
    try {
      next = withSavedDefaults(next)
      prepareDraft(next)
      const serialized = JSON.stringify(next)
      const applied = structuredClone(next)
      if (save) {
        let previousVersion: string | null | undefined
        let previousPayload: string | null | undefined
        let capturedPrevious = false
        try {
          previousVersion = localStorage.getItem(savedInputsVersionKey)
          previousPayload = localStorage.getItem(savedInputsKey)
          capturedPrevious = true
          localStorage.setItem(savedInputsVersionKey, savedInputsVersionValue)
          localStorage.setItem(savedInputsKey, serialized)
        } catch {
          if (capturedPrevious) {
            try {
              if (previousVersion == null) localStorage.removeItem(savedInputsVersionKey)
              else if (localStorage.getItem(savedInputsVersionKey) !== previousVersion) localStorage.setItem(savedInputsVersionKey, previousVersion)
            } catch {}
            try {
              if (previousPayload == null) localStorage.removeItem(savedInputsKey)
              else if (localStorage.getItem(savedInputsKey) !== previousPayload) localStorage.setItem(savedInputsKey, previousPayload)
            } catch {}
          }
          setInputError('This browser could not save your inputs. Compare still works without saving.')
          return
        }
      }
      if (explicitCompare) {
        const inputsChanged = inputKey(overrides()) !== inputKey(next)
        const previousResult = result()
        const minMs = minCompareFeedbackMs()
        cancelCompareFeedback(false)
        const pending: PendingCompare = {
          minElapsed: minMs <= 0,
          searchDone: false,
          inputsChanged,
          previousResult,
          pendingResult: undefined,
          pendingShare: undefined,
          pendingError: undefined,
          hasPendingResult: false,
        }
        pendingCompare = pending
        if (minMs > 0) {
          pending.timer = setTimeout(() => {
            pending.timer = undefined
            pending.minElapsed = true
            if (pendingCompare === pending && !pending.searchDone) setResult(undefined)
            tryCompletePendingCompare(pending)
          }, minMs)
        }
        compareEffectPending = true
        try {
          batch(() => {
            setComparing(true)
            setCompareFeedback('')
            if (clearedFields().size) setClearedFields(new Set<object>())
            setInputError('')
            setOverrides(applied)
          })
        } finally {
          compareEffectPending = false
        }
        return
      }
      // One batch keeps the draft, cleared fields and applied inputs consistent before auto-compare reacts.
      batch(() => {
        if (save) {
          setSavedInputs(serialized)
          setCorruptSavedInputs(false)
          setDraft(next)
        }
        if (clearedFields().size) setClearedFields(new Set<object>())
        setInputError('')
        if (!save || inputKey(overrides()) !== inputKey(next)) setOverrides(applied)
      })
    } catch (e) {
      if (explicitCompare) cancelCompareFeedback(true)
      setInputError(e instanceof Error ? e.message : 'Invalid planning inputs.')
      focusFirstInvalid()
    }
  }
  const downloadBlob = useBlobDownload()
  const downloadPlanning = (format: 'json' | 'yaml', contents: string) => {
    downloadBlob(`minion-planning.${format}`, contents, format === 'json' ? 'application/json' : 'application/yaml')
    setInputError('')
  }
  const exportPlanning = (format: 'json' | 'yaml') => {
    try {
      const inputs = currentInputs()
      prepareDraft(inputs)
      if (format === 'json') {
        downloadPlanning('json', JSON.stringify(inputs, null, 2))
        return
      }
      return import('yaml')
        .then(({ stringify }) => downloadPlanning('yaml', stringify(inputs)))
        .catch(e => { setInputError(e instanceof Error ? e.message : 'The planning file could not be exported.') })
    } catch (e) { setInputError(e instanceof Error ? e.message : 'The planning file could not be exported.') }
  }
  const setSpiritField = <K extends keyof SpiritHelperInputs>(field: K, value: number | undefined) =>
    setSpiritHelper(previous => ({ ...previous, [field]: value }))
  const spiritHelperResult = createMemo(() => {
    try { return { ok: true as const, breakdown: calculateSpiritTotal(spiritHelper()), error: '' } }
    catch (e) { return { ok: false as const, breakdown: undefined, error: e instanceof Error ? e.message : 'Enter valid Spirit values.' } }
  })
  const applySpiritHelper = () => {
    const summary = spiritHelperResult()
    if (summary.ok) setDraft(previous => ({ ...previous, spirit: summary.breakdown.total }))
  }
  const runPobImport = async () => {
    setPobImporting(true)
    setPobImportError('')
    try {
      const imported = await importPobCode(pobCode(), minions, currentInputs())
      if (!imported.ok) {
        setPobImportResult(undefined)
        setPobImportError(imported.error)
        return
      }
      batch(() => {
        setPobImportResult(imported)
        setPobImportError('')
        const hasDisc = imported.overrides.discipline_level !== undefined
        setStoicSelected(hasDisc)
        setDisciplineEnabled(hasDisc)
        setSceptreAddedHalf({})
        setUniqueSceptreNotice('')
        setStageSceptreNotice('')
        resetSkillLevelVisibility()
        setDraft(structuredClone(imported.overrides))
        setImportedSandbox(imported.sandboxRows.length ? { id: ++nextImportedSandboxId, rows: imported.sandboxRows } : undefined)
        apply(imported.overrides)
      })
    } catch (e) {
      setPobImportResult(undefined)
      setPobImportError(e instanceof Error ? e.message : 'Could not import this PoB2 code.')
    } finally {
      setPobImporting(false)
    }
  }
  const clearPobImport = () => {
    batch(() => {
      setPobCode('')
      setPobImportError('')
      setPobImportResult(undefined)
    })
  }
  const disableFullSupports = () => {
    const next: PlanningOverrides = { ...draft(), require_full_supports: false }
    batch(() => {
      setDraft(next)
      apply(next)
    })
  }
  const reset = () => {
    try {
      globalThis.localStorage?.removeItem(savedInputsKey)
      globalThis.localStorage?.removeItem(savedInputsVersionKey)
    }
    catch { setInputError('Saved inputs could not be cleared in this browser.'); return }
    cancelCompareFeedback(true)
    batch(() => {
      setSavedInputs(undefined)
      setSavedInputNotices([])
      setCorruptSavedInputs(false)
      setSpiritHelper({})
      setPobCode('')
      setPobImportError('')
      setPobImportResult(undefined)
      setImportedSandbox(undefined)
      setStoicSelected(false)
      setDisciplineEnabled(false)
      setSceptreAddedHalf({})
      setUniqueSceptreNotice('')
      setStageSceptreNotice('')
      resetSkillLevelVisibility()
      setDraft({ ...defaultLevels })
      apply({ ...defaultLevels })
    })
  }
  const clearSavedInputs = () => {
    try {
      globalThis.localStorage?.removeItem(savedInputsKey)
      globalThis.localStorage?.removeItem(savedInputsVersionKey)
    }
    catch { setInputError('Saved inputs could not be cleared in this browser.'); return }
    batch(() => {
      setCorruptSavedInputs(false)
      setInputError('')
    })
  }
  onMount(() => {
    let stored: string | null | undefined
    try {
      stored = globalThis.localStorage?.getItem(savedInputsKey)
      if (stored == null) return
      const storedVersion = globalThis.localStorage?.getItem(savedInputsVersionKey)
      const isV4SavedInputs = storedVersion === savedInputsVersionValue
      const isV2SavedInputs = storedVersion === '2'
      const isLegacySavedInputs = !isV4SavedInputs && storedVersion !== '3' && !isV2SavedInputs
      const restored = JSON.parse(stored)
      prepareMinionComparison(defaultPublicJournal, minions, { metric: props.metric, case: 'default', overrides: restored })
      const filtered = omitDisabledMinionOverrides(restored, minions.planning_catalog)
      const cleaned = currentOverrides(filtered.overrides)
      // Unversioned and v1 records had Infernal Hound available by default.
      const migratedGroups = isLegacySavedInputs
        && cleaned.ascendancy?.class !== 'infernalist'
        && cleaned.groups?.hound?.unlocked === undefined
        ? { ...cleaned.groups, hound: { ...cleaned.groups?.hound, unlocked: true } }
        : cleaned.groups
      const migratedBase: PlanningOverrides = {
        effective_level: defaultGemLevel,
        ...(!isV4SavedInputs ? {
          spirit: legacyPreV4Spirit,
          gem_level_bonus: legacyPreV4GemLevelBonus,
          free_warriors_from_sceptre: isV2SavedInputs ? legacyV2FreeWarriors : legacyV1FreeWarriors,
        } : {}),
        ...cleaned,
        ...(migratedGroups ? { groups: migratedGroups } : {}),
      }
      const next = withSavedDefaults(isLegacySavedInputs ? migrateLegacyWarriorLevel(migratedBase) : migratedBase)
      if (!shared) ignoredRestoredStep2Signature = step2SignatureOf(next)
      batch(() => {
        setSavedInputs(JSON.stringify(next))
        if (shared) return
        setSavedInputNotices(filtered.omitted.map(skill => `${skill.name} was omitted from your saved inputs because it is currently hidden in the calculator.`))
        const hasDisc = next.discipline_level !== undefined
        setStoicSelected(hasDisc)
        setDisciplineEnabled(hasDisc)
        setSceptreAddedHalf({})
        setUniqueSceptreNotice('')
        setStageSceptreNotice('')
        setDraft(next)
        setOverrides(structuredClone(next))
      })
    } catch (e) {
      if (shared) return
      setInputError(`Saved inputs could not be restored: ${e instanceof Error ? e.message : 'Invalid saved inputs.'}`)
      // Denied storage has nothing to clear. Unreadable saved data can be removed with one click.
      if (stored != null) setCorruptSavedInputs(true)
    }
  })
  const encodeShare = (state: ShareState) => encodeShareUrl(state, minions)
  const appliedShare = (): ShareState => ({ overrides: overrides(), metric: props.metric, objective: objective(), case: props.case, includeSupportVariants: includeSupportVariants() })
  const [displayedShare, setDisplayedShare] = createSignal<ShareState>(appliedShare())
  const appliedShareUrl = () => {
    try {
      return globalThis.location ? shareLink(encodeShare(appliedShare())) : undefined
    } catch {
      return undefined
    }
  }
  const displayedShareUrl = createMemo(() => activeShareLink(encodeShare(displayedShare())))
  const configuredIssuesUrl = createMemo(() => resolveIssuesUrl(props.issuesUrl === undefined ? readConfiguredIssuesUrl() : props.issuesUrl))
  const readViewport = () => ({
    width: typeof globalThis.innerWidth === 'number' ? globalThis.innerWidth : undefined,
    height: typeof globalThis.innerHeight === 'number' ? globalThis.innerHeight : undefined,
  })
  const [viewport, setViewport] = createSignal(readViewport())
  onMount(() => {
    if (typeof globalThis.addEventListener !== 'function') return
    const onResize = () => setViewport(readViewport())
    globalThis.addEventListener('resize', onResize)
    onCleanup(() => globalThis.removeEventListener('resize', onResize))
  })
  const wrongNumberIssueUrl = createMemo(() => {
    const base = configuredIssuesUrl()
    if (!base) return null
    const query = encodeShare(appliedShare())
    return buildWrongNumberIssueUrl(base, {
      shareLink: activeShareLink(query),
      gamePatch: minions.planning_catalog.source.game_patch,
      browser: formatBrowserContext(globalThis.navigator, viewport()),
    })
  })
  const lineupIssueUrl: LineupIssueUrl = (lineup, trace) => {
    const base = configuredIssuesUrl()
    if (!base) return null
    return buildWrongNumberIssueUrl(base, {
      shareLink: displayedShareUrl(),
      gamePatch: minions.planning_catalog.source.game_patch,
      browser: formatBrowserContext(globalThis.navigator, viewport()),
      lineup, trace,
    })
  }
  // Initial render leaves the arriving URL alone. Later applied changes (never unapplied drafts) replace it.
  createEffect((initial: boolean) => {
    const query = encodeShare(appliedShare())
    if (!initial) { replaceShareUrl(query); setShareStatus(''); setShareError('') }
    return false
  }, true)
  const copyShareLink = async () => {
    try {
      const shareState = result() ? displayedShare() : appliedShare()
      const query = encodeShareUrl(shareState, minions, { explicitDefault: true })
      if (!comparing()) replaceShareUrl(query)
      await navigator.clipboard.writeText(shareLink(query))
      setShareStatus(hasUnapplied()
        ? 'Share link copied for the last compared inputs. Compare to include your edits.'
        : comparing()
          ? 'Share link copied for the displayed lineup.'
          : 'Share link copied.')
    } catch { setShareStatus('Could not copy share link.') }
  }
  let warmWorker: Worker | undefined
  let workerBusy = false
  let stabilityBusy = false
  let nextRequestId = 0
  let activeRequestId = 0
  let activeStabilityRequestId = 0
  let activeStabilityKey = ''
  let activeTimer: ReturnType<typeof setInterval> | undefined
  let stabilityTimer: ReturnType<typeof setTimeout> | undefined
  let lastSearchRun = 0
  const resultCache = new LruCache<string, Comparison>(defaultComparisonCacheSize)
  const stabilityCache = new LruCache<string, RankingStabilitySummary>(defaultComparisonCacheSize)
  const presetResultCache = new LruCache<string, Comparison>(defaultComparisonCacheSize * 2)
  const clearTimer = () => {
    if (activeTimer !== undefined) {
      clearInterval(activeTimer)
      activeTimer = undefined
    }
  }
  const clearStabilityTimer = () => {
    if (stabilityTimer !== undefined) {
      clearTimeout(stabilityTimer)
      stabilityTimer = undefined
    }
  }
  const abortWorker = () => {
    workerBusy = false
    stabilityBusy = false
    if (warmWorker) {
      warmWorker.onmessage = null
      warmWorker.onerror = null
      warmWorker.onmessageerror = null
      warmWorker.terminate()
      warmWorker = undefined
    }
  }
  const cancelStability = (clearSummary = true) => {
    clearStabilityTimer()
    activeStabilityRequestId = 0
    activeStabilityKey = ''
    if (stabilityBusy) abortWorker()
    if (clearSummary) setStability(undefined)
  }
  const scheduleStability = (activeRes: Comparison, options: MinionComparisonOptions, bypassCache = false) => {
    cancelStability(true)
    const delayMs = stabilityDelayMs()
    if (delayMs === null) return
    if (activeRes.completion !== 'complete' || activeRes.rows.length === 0) return
    const summaryKey = comparisonCacheKey(options, defaultPublicJournal, minions)
    const activePresetKey = stabilityCacheKey(options, defaultPublicJournal, minions)
    if (!options.includeSupportVariants) presetResultCache.set(activePresetKey, activeRes)
    if (!bypassCache) {
      const cachedSummary = stabilityCache.get(summaryKey)
      if (cachedSummary !== undefined) {
        setStability(cachedSummary)
        return
      }
    }
    let plan: ReturnType<typeof planDistinctPresetCases>
    try {
      plan = planDistinctPresetCases(defaultPublicJournal, minions, options)
    } catch {
      return
    }
    if (plan.skippedIncompatible.length > 0) return
    const presetResults = new Map<MinionComparisonCase, Comparison>()
    const missingCases: MinionComparisonCase[] = []
    for (const caseKey of plan.distinctCases) {
      if (caseKey === activeRes.case && !options.includeSupportVariants) {
        presetResults.set(caseKey, activeRes)
        continue
      }
      if (!bypassCache) {
        const presetKey = stabilityCacheKey({ ...options, case: caseKey }, defaultPublicJournal, minions)
        const cachedPreset = resultCache.get(presetKey) ?? presetResultCache.get(presetKey)
        if (cachedPreset !== undefined && cachedPreset.completion === 'complete') {
          presetResults.set(caseKey, cachedPreset)
          continue
        }
      }
      missingCases.push(caseKey)
    }
    if (missingCases.length === 0) {
      const orderedPresets = plan.distinctCases
        .map(caseKey => presetResults.get(caseKey))
        .filter((entry): entry is Comparison => entry !== undefined)
      if (orderedPresets.length !== plan.distinctCases.length) return
      const summary = summarizeRankingStability(activeRes, orderedPresets)
      stabilityCache.set(summaryKey, summary)
      setStability(summary)
      return
    }
    const requestId = ++nextRequestId
    activeStabilityRequestId = requestId
    activeStabilityKey = summaryKey
    const startStabilityWorker = () => {
      stabilityTimer = undefined
      if (activeStabilityRequestId !== requestId || activeStabilityKey !== summaryKey) return
      if (activeRequestId !== 0 || workerBusy || result() !== activeRes) return
      const request: StabilityRequest = {
        kind: 'stability',
        journal: defaultPublicJournal,
        research: minions,
        options: { ...options, includeSupportVariants: false },
        cases: missingCases,
        requestId,
      }
      const receiveStability = (data: ComparisonResponse) => {
        if (requestId !== activeStabilityRequestId || activeStabilityKey !== summaryKey) return
        if (data.requestId !== undefined && data.requestId !== requestId) return
        if ('progress' in data || 'result' in data) return
        if ('stability' in data) {
          activeStabilityRequestId = 0
          stabilityBusy = false
          if (warmWorker) {
            warmWorker.onmessage = null
            warmWorker.onerror = null
            warmWorker.onmessageerror = null
          }
          if (result() !== activeRes) return
          const returnedByCase = new Map<MinionComparisonCase, Comparison>()
          for (const entry of data.stability) {
            if (entry.result.completion !== 'complete') return
            returnedByCase.set(entry.caseKey, entry.result)
            const presetKey = stabilityCacheKey({ ...options, case: entry.caseKey }, defaultPublicJournal, minions)
            presetResultCache.set(presetKey, entry.result)
          }
          for (const caseKey of missingCases) {
            const fetched = returnedByCase.get(caseKey)
            if (!fetched) return
            presetResults.set(caseKey, fetched)
          }
          const orderedPresets = plan.distinctCases
            .map(caseKey => presetResults.get(caseKey))
            .filter((entry): entry is Comparison => entry !== undefined)
          if (orderedPresets.length !== plan.distinctCases.length) return
          const summary = summarizeRankingStability(activeRes, orderedPresets)
          stabilityCache.set(summaryKey, summary)
          setStability(summary)
        } else {
          activeStabilityRequestId = 0
          abortWorker()
        }
      }
      try {
        if (!warmWorker) warmWorker = new Worker(new URL('./minion-comparison.worker.ts', import.meta.url), { type: 'module' })
        stabilityBusy = true
        warmWorker.onmessage = ({ data }: MessageEvent<ComparisonResponse>) => receiveStability(data)
        warmWorker.onerror = () => receiveStability({ kind: 'stability', error: 'Preset stability worker failed.', requestId })
        warmWorker.onmessageerror = () => receiveStability({ kind: 'stability', error: 'Preset stability result could not be read.', requestId })
        warmWorker.postMessage(request)
      } catch {
        activeStabilityRequestId = 0
        abortWorker()
      }
    }
    stabilityTimer = setTimeout(startStabilityWorker, Math.max(0, delayMs))
  }
  onCleanup(() => {
    activeRequestId = 0
    clearTimer()
    cancelStability(true)
    abortWorker()
    resultCache.clear()
    stabilityCache.clear()
    presetResultCache.clear()
  })
  createEffect(() => {
    const run = searchRun()
    const bypassCache = run !== lastSearchRun
    lastSearchRun = run
    const options: MinionComparisonOptions = { metric: props.metric, objective: objective(), case: props.case, includeSupportVariants: includeSupportVariants(), overrides: overrides() }
    const requestShare: ShareState = { overrides: options.overrides ?? {}, metric: props.metric, objective: options.objective!, case: props.case, includeSupportVariants: Boolean(options.includeSupportVariants) }
    const cacheKey = comparisonCacheKey(options, defaultPublicJournal, minions)
    const fromExplicitCompare = compareEffectPending
    compareEffectPending = false
    if (!fromExplicitCompare) cancelCompareFeedback(true)
    clearTimer()
    const holdReveal = fromExplicitCompare && Boolean(pendingCompare) && !pendingCompare!.minElapsed
    cancelStability(!holdReveal)
    if (!bypassCache) {
      const cached = resultCache.get(cacheKey)
      if (cached !== undefined) {
        ++nextRequestId
        activeRequestId = 0
        if (workerBusy || stabilityBusy) abortWorker()
        cancelSearch = () => {}
        if (fromExplicitCompare && pendingCompare) {
          pendingCompare.pendingResult = cached
          pendingCompare.pendingShare = requestShare
          pendingCompare.pendingOptions = options
          pendingCompare.pendingBypassCache = false
          pendingCompare.hasPendingResult = true
          pendingCompare.searchDone = true
          tryCompletePendingCompare(pendingCompare)
          return
        }
        batch(() => {
          setResult(cached)
          setDisplayedShare(requestShare)
          setError('')
          setCancelled(false)
          setProgress(undefined)
          setElapsedMs(0)
          setLoading(false)
        })
        scheduleStability(cached, options, false)
        return
      }
    }
    const requestId = ++nextRequestId
    activeRequestId = requestId
    if (workerBusy || stabilityBusy) abortWorker()
    const request: ComparisonRequest = { journal: defaultPublicJournal, research: minions, options, requestId }
    if (!holdReveal) setResult(undefined)
    setError('')
    setLoading(true)
    setCancelled(false)
    setProgress(undefined)
    setElapsedMs(0)
    const started = performance.now()
    activeTimer = setInterval(() => setElapsedMs(performance.now() - started), 1000)
    const receive = (data: ComparisonResponse) => {
      if (requestId !== activeRequestId) return
      if (data.requestId !== undefined && data.requestId !== requestId) return
      if ('progress' in data) { setProgress(data.progress); return }
      if ('stability' in data) return
      clearTimer()
      setElapsedMs(performance.now() - started)
      if ('result' in data) {
        activeRequestId = 0
        workerBusy = false
        if (warmWorker) {
          warmWorker.onmessage = null
          warmWorker.onerror = null
          warmWorker.onmessageerror = null
        }
        resultCache.set(cacheKey, data.result)
        if (!options.includeSupportVariants) {
          presetResultCache.set(stabilityCacheKey(options, defaultPublicJournal, minions), data.result)
        }
        if (fromExplicitCompare && pendingCompare) {
          pendingCompare.pendingResult = data.result
          pendingCompare.pendingShare = requestShare
          pendingCompare.pendingOptions = options
          pendingCompare.pendingBypassCache = bypassCache
          pendingCompare.hasPendingResult = true
          pendingCompare.searchDone = true
          if (pendingCompare.minElapsed) tryCompletePendingCompare(pendingCompare)
          return
        }
        batch(() => {
          setResult(data.result)
          setDisplayedShare(requestShare)
        })
        setLoading(false)
        scheduleStability(data.result, options, bypassCache)
        return
      } else {
        activeRequestId = 0
        abortWorker()
        if (fromExplicitCompare && pendingCompare) {
          pendingCompare.pendingError = data.error
          pendingCompare.searchDone = true
          if (pendingCompare.minElapsed) tryCompletePendingCompare(pendingCompare)
          return
        }
        setError(data.error)
      }
      setLoading(false)
    }
    cancelSearch = () => {
      clearAutoCompare()
      cancelStability(holdReveal)
      const hadHeldPending = holdReveal && Boolean(pendingCompare)
      cancelCompareFeedback(true)
      if (requestId !== activeRequestId && !hadHeldPending) return
      if (requestId === activeRequestId) {
        activeRequestId = 0
        clearTimer()
        abortWorker()
      }
      batch(() => {
        if (holdReveal) setResult(undefined)
        setElapsedMs(performance.now() - started)
        setCancelled(true)
        setLoading(false)
      })
    }
    try {
      if (!warmWorker) warmWorker = new Worker(new URL('./minion-comparison.worker.ts', import.meta.url), { type: 'module' })
      workerBusy = true
      warmWorker.onmessage = ({ data }: MessageEvent<ComparisonResponse>) => receive(data)
      warmWorker.onerror = (event?: ErrorEvent) => {
        const detail = event?.message?.trim().replace(/\.$/, '')
        receive({ error: detail ? `The comparison worker failed: ${detail}. Try Search again or reload the page.` : 'The comparison worker failed. Try Search again or reload the page.', requestId })
      }
      warmWorker.onmessageerror = () => receive({ error: 'The comparison result could not be read. Try Search again or reload the page.', requestId })
      warmWorker.postMessage(request)
    } catch (e) { receive({ error: e instanceof Error ? e.message : 'The comparison worker could not start.', requestId }) }
    onCleanup(() => {
      clearTimer()
      cancelStability(false)
      if (activeRequestId === requestId) activeRequestId = 0
      if (workerBusy || stabilityBusy) abortWorker()
    })
  })
  const showLiveProgress = () => (loading() || cancelled() || Boolean(error())) && result()?.completion !== 'unavailable'
  const showCompletedProgress = () => !loading() && !cancelled() && !error() && Boolean(result()) && result()!.completion !== 'unavailable'
  const topLineupComposition = () => {
    const top = result()?.rows[0]
    if (!top) return ''
    return top.candidate.units.length
      ? top.candidate.units.map(unit => `${unit.count} × ${unit.name}`).join(' + ')
      : 'No minions'
  }
  const topLineupEmptyText = () => error() ? 'Search stopped' : loading() ? 'Searching…' : cancelled() ? 'Search cancelled' : 'No feasible lineup'
  return <ClearedFields.Provider value={{ report: reportCleared, has: field => clearedFields().has(field) }}><div class="generated-comparison" classList={{ 'has-floating-bar': showFloatingActions() }}>
    <For each={[...(props.share?.notices ?? []), ...savedInputNotices()]}>{notice => <p class="army-score-note" role="status">{notice}</p>}</For>
    <Show when={shareError()}>{message => <p class="generated-limit share-link-error" role="alert">Shared link could not be loaded. {message()} Showing {savedInputs() === undefined ? 'the default setup' : 'your saved inputs'} instead.</p>}</Show>
    <div class="calculator-layout">
        <section class="mobile-top-shortcut" aria-label="Current #1 lineup">
          <div class="mobile-top-shortcut-main">
            <span class="eyebrow">Current #1</span>
            <Show when={result()?.rows[0]} fallback={
              <span class="mobile-top-shortcut-empty" classList={{ 'is-error': Boolean(error()) }}>{topLineupEmptyText()}</span>
            }>{top => <>
              <span class="mobile-top-shortcut-composition">{topLineupComposition()}</span>
              <span class="mobile-top-shortcut-fit">Score {roundedFit(top().fitScore)}</span>
              <Show when={sidebarTopBadge()}>{badge => <span class="mobile-top-shortcut-badge">{badge()}</span>}</Show>
            </>}</Show>
          </div>
          <Show when={result()?.rows[0]}>
            <a class="mobile-top-shortcut-jump" href="#generated-minion-options" onClick={jumpToTopLineup}>Jump to #1</a>
          </Show>
        </section>
        <form id="minion-planning" on:invalid={{ capture: true, handleEvent(event) {
          revealDetailsFor(event.target as HTMLElement)
        } }} onSubmit={event => {
          event.preventDefault()
          const save = (event.submitter as HTMLButtonElement | null)?.name === 'save-inputs'
          apply(draft(), save, !save)
        }}>
          <section class="planner-step planner-step-0" data-step="step0" aria-labelledby="step-ascendancy-title">
            <div class="step-heading step0-heading">
              <div class="step-heading-main step0-heading-main">
                <h2 id="step-ascendancy-title"><span class="step-number">0.</span> Choose your ascendancy</h2>
                <span class="step0-current-badge" data-ascendancy-badge>
                  {activeAscendancyMeta() ? `${activeAscendancyMeta()!.baseClassLabel} · ${activeAscendancyMeta()!.label}` : 'Not ascended yet'}
                </span>
              </div>
            </div>
            <div class="step-body step0-body">
              <div class="step0-picker-row">
                <div class="step0-quick-picks" role="group" aria-label="Quick ascendancy choices">
                  <button
                    type="button"
                    name="ascendancy-quick-none"
                    class="step0-chip"
                    classList={{ active: !ascendancyDraft() }}
                    aria-pressed={!ascendancyDraft()}
                    onClick={() => selectAscendancyClass('none')}
                  >Not ascended yet</button>
                  <button
                    type="button"
                    name="ascendancy-quick-infernalist"
                    class="step0-chip"
                    classList={{ active: ascendancyDraft()?.class === 'infernalist' }}
                    aria-pressed={ascendancyDraft()?.class === 'infernalist'}
                    onClick={() => selectAscendancyClass('infernalist')}
                  >Infernalist</button>
                  <button
                    type="button"
                    name="ascendancy-quick-lich"
                    class="step0-chip"
                    classList={{ active: ascendancyDraft()?.class === 'lich' }}
                    aria-pressed={ascendancyDraft()?.class === 'lich'}
                    onClick={() => selectAscendancyClass('lich')}
                  >Lich</button>
                </div>
                <label class="step0-select-field">
                  <span class="sr-only">Class and ascendancy</span>
                  <select
                    name="ascendancy-class"
                    class="step0-select"
                    aria-label="Choose your ascendancy"
                    value={ascendancyDraft()?.class ?? ''}
                    ref={select => {
                      ascendancySelectElement = select
                      createEffect(() => {
                        const next = ascendancyDraft()?.class ?? ''
                        if (select.value !== next) select.value = next
                      })
                    }}
                    onChange={event => selectAscendancyClass((event.currentTarget.value || 'none') as AscendancyClass | 'none')}
                  >
                    <option value="" selected={!ascendancyDraft()}>Not ascended yet</option>
                    <For each={ascendancyBaseClasses}>{group => (
                      <optgroup label={group.label}>
                        <For each={group.ascendancies}>{asc => (
                          <option value={asc.id} selected={ascendancyDraft()?.class === asc.id}>{asc.selectLabel}</option>
                        )}</For>
                      </optgroup>
                    )}</For>
                  </select>
                </label>
              </div>
              <div class="step0-stage-block" data-stage-picker>
                <div class="step0-stage-row">
                  <span id="step0-stage-label" class="step0-stage-label">Where are you?</span>
                  <div class="step0-stage-picks" role="group" aria-labelledby="step0-stage-label">
                    <For each={progressionStages}>{stage => {
                      const isSelected = () => activeStageState().id === stage.id
                      const isEdited = () => isSelected() && activeStageState().customized
                      return (
                        <button
                          type="button"
                          name={`stage-${stage.id}`}
                          data-stage={stage.id}
                          class="step0-chip step0-stage-chip"
                          classList={{ active: isSelected(), 'is-edited': isEdited() }}
                          aria-pressed={isSelected()}
                          title={`Starting assumptions: ${stage.assumptionSummary}`}
                          onClick={() => selectProgressionStage(stage.id)}
                        >{stage.label}</button>
                      )
                    }}</For>
                  </div>
                  <Show when={activeStageState().customized}>
                    <span class="step0-stage-edited-badge" data-stage-status>
                      {activeStageState().preset ? `${activeStageState().preset!.label} (edited)` : 'Customized'}
                    </span>
                  </Show>
                </div>
                <p class="step0-stage-caption" data-stage-caption>
                  <Show
                    when={activeStageState().preset}
                    fallback={<>Customized — starting assumptions were edited below. Pick a stage above to load its starting values.</>}
                  >{preset => (
                    <Show
                      when={!activeStageState().customized}
                      fallback={<>{preset().label} (edited) — started from {preset().assumptionSummary}. Your edits below are kept.</>}
                    >
                      Starting assumptions: {preset().assumptionSummary}. All values stay editable below.
                    </Show>
                  )}</Show>
                </p>
                <Show when={stageSceptreNotice()}>
                  {notice => <p class="unique-sceptre-notice step0-stage-sceptre-notice" data-stage-sceptre-notice role="status">{notice()}</p>}
                </Show>
              </div>
              <Show when={ascendancyDraft()?.class === 'infernalist'}>
                <details class="ascendancy-drawer army-guidance step0-nodes-drawer" open>
                  <summary>Infernalist nodes<Show when={ascendancyNodeBadgeText()}><span class="per-skill-count"> · {ascendancyNodeBadgeText()}</span></Show></summary>
                  <div class="generated-detail">
                    <Show
                      when={draft().groups?.hound?.unlocked !== false}
                      fallback={
                        <p class="ascendancy-unlock-note" data-hound-lock-state="locked-override">
                          <strong>Infernal Hound is locked by a saved override</strong> in Step 2. Turn on Show unavailable in the Step 2 Minion pool to reveal and re-enable it.
                        </p>
                      }
                    >
                      <p class="ascendancy-unlock-note" data-hound-lock-state="unlocked">
                        <strong>Infernal Hound unlocked</strong> in the Step 2 Minion pool. Check it there if you want the search to include it.
                      </p>
                    </Show>
                    <div class="ascendancy-group">
                      <p class="ascendancy-group-heading">Scored minion-scaling nodes</p>
                      <div class="ascendancy-toggles">
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-minion-damage"
                            type="checkbox"
                            checked={ascendancyDraft()?.class === 'infernalist' && (ascendancyDraft() as InfernalistAscendancyOverrides).minion_damage_node === true}
                            onChange={event => toggleInfernalistNode('minion_damage_node', event.currentTarget.checked)}
                          />
                          <span>{infernalistNodes.minion_damage_node.label}<small>Node {infernalistNodes.minion_damage_node.nodeId} · Stacks additively with sceptre Allies increased Damage.</small></span>
                        </label>
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-minion-life"
                            type="checkbox"
                            checked={ascendancyDraft()?.class === 'infernalist' && (ascendancyDraft() as InfernalistAscendancyOverrides).minion_life_node === true}
                            onChange={event => toggleInfernalistNode('minion_life_node', event.currentTarget.checked)}
                          />
                          <span>{infernalistNodes.minion_life_node.label}<small>Node {infernalistNodes.minion_life_node.nodeId} · Targetable minion Life only, additive with sceptre Minions increased max Life (never Discipline ES or Ravenous Swarm).</small></span>
                        </label>
                      </div>
                    </div>
                    <p class="ascendancy-callout"><strong>Already modeled elsewhere (not double-counted):</strong> Beidat's Will (+1 Spirit per 25 Max Life, 33% Life reserved) lives in the Step 1 Spirit helper. Loyal Hellhound and Loyal Pack (+2 Infernal Hounds) live in the Step 2 Minion pool.</p>
                    <div class="ascendancy-group">
                      <p class="ascendancy-group-heading">Unscored Infernalist nodes <span class="ascendancy-unscored-badge">unscored</span></p>
                      <div class="ascendancy-toggles">
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-vassal-of-ktash"
                            type="checkbox"
                            checked={ascendancyDraft()?.class === 'infernalist' && (ascendancyDraft() as InfernalistAscendancyOverrides).vassal_of_ktash === true}
                            onChange={event => toggleInfernalistNode('vassal_of_ktash', event.currentTarget.checked)}
                          />
                          <span>{infernalistNodes.vassal_of_ktash.label} <span class="ascendancy-unscored-badge">unscored</span><small>Node {infernalistNodes.vassal_of_ktash.nodeId} · Grants Demon Magus (pending full 1.0 stats).</small></span>
                        </label>
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-infernal-covenant"
                            type="checkbox"
                            checked={ascendancyDraft()?.class === 'infernalist' && (ascendancyDraft() as InfernalistAscendancyOverrides).infernal_covenant === true}
                            onChange={event => toggleInfernalistNode('infernal_covenant', event.currentTarget.checked)}
                          />
                          <span>{infernalistNodes.infernal_covenant.label} <span class="ascendancy-unscored-badge">unscored</span><small>Node {infernalistNodes.infernal_covenant.nodeId} · Choice of castable Covenant skills (K'Tash drains ES, Beidat costs and drains Mana, Ghorr drains Life), zero invented uptime.</small></span>
                        </label>
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-minion-revive-speed"
                            type="checkbox"
                            checked={ascendancyDraft()?.class === 'infernalist' && (ascendancyDraft() as InfernalistAscendancyOverrides).minion_revive_speed === true}
                            onChange={event => toggleInfernalistNode('minion_revive_speed', event.currentTarget.checked)}
                          />
                          <span>{infernalistNodes.minion_revive_speed.label} <span class="ascendancy-unscored-badge">unscored</span><small>Node {infernalistNodes.minion_revive_speed.nodeId} · Revive timing is unmodeled.</small></span>
                        </label>
                      </div>
                    </div>
                    <div class="sceptre-mods-footer">
                      <p class="sceptre-note">Verified against GGG 1.0.0 preview passive tree export (73854d1d34). Pre-1.0 Bringer of Flame and Seething Body are absent in 1.0.0.</p>
                      <button type="button" name="clear-ascendancy" class="journal-button" onClick={clearAscendancy}>Clear ascendancy</button>
                    </div>
                  </div>
                </details>
              </Show>
              <Show when={ascendancyDraft()?.class === 'lich'}>
                <details class="ascendancy-drawer army-guidance step0-nodes-drawer" open>
                  <summary>Lich nodes<Show when={ascendancyNodeBadgeText()}><span class="per-skill-count"> · {ascendancyNodeBadgeText()}</span></Show></summary>
                  <div class="generated-detail">
                    <div class="ascendancy-group">
                      <p class="ascendancy-group-heading">Scored conditional minion-scaling nodes</p>
                      <div class="ascendancy-toggles">
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-necromantic-conduit"
                            type="checkbox"
                            checked={lichDraft()?.necromantic_conduit === true}
                            onChange={event => toggleLichNode('necromantic_conduit', event.currentTarget.checked)}
                          />
                          <span>{lichNodes.necromantic_conduit.label}<small>Node {lichNodes.necromantic_conduit.nodeId} · Unholy Might grants 30% of Damage gained as Extra Chaos (additive with Attunement and Brutality, zero gain-of-gain). Lose 5% of maximum Mana per second.</small></span>
                        </label>
                        <Show when={lichDraft()?.necromantic_conduit === true}>
                          <div class="ascendancy-subpanel">
                            <div class="ascendancy-subpanel-row">
                              <label>
                                <span>Unholy Might uptime (%)</span>
                                <NumberInput
                                  name="ascendancy-necromantic-conduit-uptime"
                                  waitOnClear
                                  min="0"
                                  max="100"
                                  step="any"
                                  value={optionalPercent(lichDraft()?.necromantic_conduit_uptime)}
                                  fallback={0}
                                  onValue={setLichUptimePercent}
                                />
                              </label>
                              <div class="ascendancy-presets" aria-label="Unholy Might uptime presets">
                                <button type="button" name="ascendancy-nc-uptime-50" class="journal-button ascendancy-preset" onClick={() => setLichUptimePercent(50)}>50%</button>
                                <button type="button" name="ascendancy-nc-uptime-75" class="journal-button ascendancy-preset" onClick={() => setLichUptimePercent(75)}>75%</button>
                                <button type="button" name="ascendancy-nc-uptime-100" class="journal-button ascendancy-preset" onClick={() => setLichUptimePercent(100)}>100%</button>
                              </div>
                            </div>
                            <p class="ascendancy-subpanel-note">Above Low Mana (35%) and in Presence — explicit user input, never assumed.</p>
                            <Show when={lichUptimeFraction() === 0}>
                              <p class="ascendancy-warning-note">Uptime is 0% — enter your expected uptime above or pick 50%, 75% or 100% to score Unholy Might.</p>
                            </Show>
                          </div>
                        </Show>
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-blackened-heart"
                            type="checkbox"
                            checked={lichDraft()?.blackened_heart === true}
                            onChange={event => toggleLichNode('blackened_heart', event.currentTarget.checked)}
                          />
                          <span>{lichNodes.blackened_heart.label}<small>Node {lichNodes.blackened_heart.nodeId} · +4% increased Unholy Might magnitude per 100 whole Max Mana.</small></span>
                        </label>
                        <Show when={lichDraft()?.blackened_heart === true}>
                          <div class="ascendancy-subpanel">
                            <div class="ascendancy-subpanel-row">
                              <label>
                                <span>Maximum Mana</span>
                                <NumberInput
                                  name="ascendancy-max-mana"
                                  waitOnClear
                                  min="0"
                                  max={lichMaxManaLimit}
                                  step="1"
                                  inputmode="numeric"
                                  value={lichDraft()?.max_mana ?? ''}
                                  fallback={0}
                                  onValue={setLichMaxMana}
                                />
                              </label>
                              <span class="ascendancy-readout">
                                +{lichMagnitudePercent()}% magnitude → +{lichFullChaosPercent()}% Extra Chaos at 100% uptime{lichUptimeFraction() > 0 && lichUptimeFraction() < 1 ? ` (+${lichEffectiveChaosPercent()}% at ${percent(lichUptimeFraction())}% uptime)` : ''}
                              </span>
                            </div>
                            <Show when={lichUptimeFraction() === 0}>
                              <p class="ascendancy-warning-note">Blackened Heart applies only when Necromantic Conduit is active with uptime above 0%.</p>
                            </Show>
                          </div>
                        </Show>
                      </div>
                    </div>
                    <div class="ascendancy-group">
                      <p class="ascendancy-group-heading">Unscored Lich nodes <span class="ascendancy-unscored-badge">unscored</span></p>
                      <div class="ascendancy-toggles">
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-rupture-the-soul"
                            type="checkbox"
                            checked={lichDraft()?.rupture_the_soul === true}
                            onChange={event => toggleLichNode('rupture_the_soul', event.currentTarget.checked)}
                          />
                          <span>{lichNodes.rupture_the_soul.label} <span class="ascendancy-unscored-badge">unscored</span><small>Node {lichNodes.rupture_the_soul.nodeId} · Pack on-kill explosions and Curses are unmodeled.</small></span>
                        </label>
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-incessant-cacophony"
                            type="checkbox"
                            checked={lichDraft()?.incessant_cacophony === true}
                            onChange={event => toggleLichNode('incessant_cacophony', event.currentTarget.checked)}
                          />
                          <span>{lichNodes.incessant_cacophony.label} <span class="ascendancy-unscored-badge">unscored</span><small>Node {lichNodes.incessant_cacophony.nodeId} · Curses are unmodeled.</small></span>
                        </label>
                        <label class="planning-toggle ascendancy-toggle">
                          <input
                            name="ascendancy-crystalline-phylactery"
                            type="checkbox"
                            checked={lichDraft()?.crystalline_phylactery === true}
                            onChange={event => toggleLichNode('crystalline_phylactery', event.currentTarget.checked)}
                          />
                          <span>{lichNodes.crystalline_phylactery.label} <span class="ascendancy-unscored-badge">unscored</span><small>Node {lichNodes.crystalline_phylactery.nodeId} · Socketed jewels are unmodeled.</small></span>
                        </label>
                      </div>
                    </div>
                    <div class="sceptre-mods-footer">
                      <p class="sceptre-note">Verified against GGG 1.0.0 preview passive tree export (73854d1d34) and PoB2 dcfa74d1. Lich has no generic minion damage, life or Spirit small nodes in 1.0.0.</p>
                      <button type="button" name="clear-ascendancy" class="journal-button" onClick={clearAscendancy}>Clear ascendancy</button>
                    </div>
                  </div>
                </details>
              </Show>
              <Show when={activeAscendancyMeta()?.modelingStatus !== 'modeled' ? activeAscendancyMeta() : null}>{meta => (
                <div
                  class="ascendancy-notice"
                  classList={{
                    'is-unmodeled': meta().modelingStatus === 'unmodeled-minion-spirit',
                    'is-neutral': meta().modelingStatus === 'none',
                  }}
                  role="status"
                  data-ascendancy-status={meta().modelingStatus}
                >
                  <p><strong>{meta().label} ({meta().baseClassLabel}):</strong> {meta().notice}</p>
                  <button type="button" name="clear-ascendancy" class="journal-button" onClick={clearAscendancy}>Clear ascendancy</button>
                </div>
              )}</Show>
            </div>
          </section>
          <details class="planner-step planner-step-collapsible" data-step="step1" open={stepsOpen().step1} onToggle={event => toggleStep('step1', event.currentTarget.open)} aria-labelledby="step-spirit-title">
            <summary class="step-heading step-summary">
              <div class="step-heading-main">
                <h2 id="step-spirit-title"><span class="step-number">1.</span> Your Spirit</h2>
                <span class="step-collapsed-summary">{step1Summary()}</span>
              </div>
            </summary>
            <div class="step-body">
              <p class="step-lede">Set your Spirit pool and sceptre type, or expand gear options below.</p>
              <Show when={defaultsHint()}>
                {hint => <p class="defaults-hint" data-defaults-hint={hint().stageId}>{hint().text}</p>}
              </Show>
              <div class="planning-fields planning-basics">
                <label><span class="field-label"><InputIcon path={inputIconPaths.spirit} />Total Spirit</span>
                  <NumberInput name="spirit" waitOnClear min="0" step="1" placeholder={String(defaultBudget.spirit)} value={draft().spirit ?? ''} fallback={savedValues().spirit ?? defaultBudget.spirit} onValue={value => setDraft(previous => ({ ...previous, spirit: value }))} />
                  <small data-spirit-hint>{spiritHintText()}</small>
                  <Show when={Number.isFinite(draft().spirit) && draft().spirit! > 1000}><small class="spirit-high-hint" id="spirit-high-hint">High Spirit budgets above 1,000 can take longer to search. Narrowing the minion pool or pinning key minions keeps searches fast.</small></Show>
                </label>
              </div>
              <fieldset class="sceptre-group">
                <legend><span class="field-label"><InputIcon path={inputIconPaths.sceptre} />Your sceptre</span></legend>
                <div class="sceptre-choices">
                  <label class="sceptre-choice" classList={{ active: sceptreType() === 'rattling' }}>
                    <input name="sceptre-type" type="radio" value="rattling" checked={sceptreType() === 'rattling'} onChange={() => selectSceptre('rattling')} />
                    <span><strong>Rattling Sceptre</strong><small>2 free Warriors</small></span>
                  </label>
                  <label class="sceptre-choice" classList={{ active: sceptreType() === 'stoic' }}>
                    <input name="sceptre-type" type="radio" value="stoic" checked={sceptreType() === 'stoic'} onChange={() => selectSceptre('stoic')} />
                    <span><strong>Stoic Sceptre</strong><small>Optional Discipline ES</small></span>
                  </label>
                  <label class="sceptre-choice" classList={{ active: sceptreType() === 'other' }}>
                    <input name="sceptre-type" type="radio" value="other" checked={sceptreType() === 'other'} onChange={() => selectSceptre('other')} />
                    <span><strong>Other / no sceptre</strong><small>0 free Warriors</small></span>
                  </label>
                </div>
                <Show when={sceptreType() === 'rattling'}>
                  <p class="sceptre-note">Any sceptre that grants Skeletal Warrior counts. Applies while Skeletal Warrior is enabled in Step 2.</p>
                </Show>
                <Show when={sceptreType() === 'stoic'}>
                  <div class="sceptre-discipline">
                    <label class="planning-toggle">
                      <input
                        name="discipline-aura"
                        type="checkbox"
                        checked={disciplineActive()}
                        onChange={event => toggleDiscipline(event.currentTarget.checked)}
                      />
                      <span>Discipline aura (0 Spirit)<small>Adds flat Total Energy Shield to minions assumed in your Presence.</small></span>
                    </label>
                    <Show when={disciplineActive()}>
                      <div class="sceptre-discipline-level">
                        <label>
                          <span>Discipline level</span>
                          <NumberInput
                            name="discipline-level"
                            waitOnClear
                            min={String(disciplineLevelRange[0])}
                            max={String(disciplineLevelRange[1])}
                            step="1"
                            required
                            inputmode="numeric"
                            aria-label="Discipline level"
                            value={draft().discipline_level ?? ''}
                            onValue={value => setDraft(previous => ({ ...previous, discipline_level: value }))}
                          />
                        </label>
                        <Show when={isValidDisciplineLevel(disciplineLevel())}>
                          <span class="sceptre-discipline-readout">+{number.format(disciplineExtraShield(disciplineLevel()!))} Total ES to minions in Presence · 0 Spirit natively</span>
                        </Show>
                      </div>
                    </Show>
                    <p class="sceptre-note">Discipline reserves 0 Spirit natively (persistent supports like Clarity or Vitality are unmodeled), applies to minions assumed in your Presence, and is not raised by + Minion skill levels.</p>
                  </div>
                </Show>
                <Show when={sceptreType() === 'other'}>
                  <p class="sceptre-note">No free Skeletal Warriors and no Discipline aura.</p>
                </Show>
                <Show when={isCustomFreeWarriors()}>
                  <div class="sceptre-custom-count" role="status">
                    <span>Custom count: {number.format(freeWarriors())} free {freeWarriors() === 1 ? 'Warrior' : 'Warriors'}</span>
                    <button type="button" name="reset-free-warriors" class="journal-button" onClick={() => selectSceptre('rattling')}>Reset to 2</button>
                  </div>
                </Show>
              </fieldset>
              <details class="unique-items-drawer army-guidance">
                <summary>Unique items (optional)<Show when={uniqueItemsBadgeText()}><span class="per-skill-count"> · {uniqueItemsBadgeText()}</span></Show></summary>
                <div class="generated-detail">
                  <p class="unique-items-intro">Choosing a unique adds its conservative rolled-range midpoint to the matching Step 1 and Step 2 inputs. You can edit the totals after choosing a unique.</p>
                  <p class="unique-items-hint">Stage presets include Spirit and + Minion skill levels from rare gear. When a unique Body Armour, Amulet, or Helmet replaces a rare, subtract any Spirit or minion level roll from the old item that is already in your totals. Count the unique’s Spirit once if you also use the Spirit helper.</p>
                  <Show when={uniqueSceptreNotice()}>
                    {notice => <p class="unique-sceptre-notice" role="status">{notice()}</p>}
                  </Show>
                  <Show when={uniqueSceptreOverlapWarning()}>
                    {warning => <p class="unique-sceptre-warning" role="status">{warning()}</p>}
                  </Show>
                  <div class="unique-slot-groups">
                    <For each={uniqueItemsByUiGroup}>{group => (
                      <fieldset class="unique-slot-group" data-unique-slot-group={group.group}>
                        <legend>{group.label}</legend>
                        <div class="unique-item-list">
                          <For each={group.items}>{item => {
                            const checked = () => selectedUniques().includes(item.id)
                            return (
                              <div class="unique-item-row" classList={{ 'is-selected': checked() }} data-unique-id={item.id}>
                                <label class="unique-item-check">
                                  <input
                                    name={`unique-item-${item.id}`}
                                    type="checkbox"
                                    checked={checked()}
                                    onChange={event => toggleUniqueItem(item.id, event.currentTarget.checked)}
                                  />
                                  <span class="unique-item-copy">
                                    <span class="unique-item-title">
                                      <strong>{item.name}</strong>
                                      <span class="unique-item-base"> · {item.baseType}</span>
                                    </span>
                                    <span class="unique-item-range">{item.rolledRangeText}</span>
                                    <Show when={item.unscoredNote}>
                                      {note => <small class="unique-item-unscored">{note()}</small>}
                                    </Show>
                                  </span>
                                </label>
                                <a
                                  class="unique-item-source"
                                  href={item.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={`${item.name} source (${item.sourceLabel})`}
                                >
                                  {item.sourceLabel}
                                </a>
                              </div>
                            )
                          }}</For>
                        </div>
                      </fieldset>
                    )}</For>
                  </div>
                  <div class="sceptre-mods-footer unique-items-footer">
                    <p class="sceptre-note">
                      1.0.0 Class A uniques only (all 21 expressible entries). Uniques requiring new mechanics are tracked in{' '}
                      <a href={`${REPO_URL}/blob/main/REFERENCES.md#content-update-100--minion-and-spirit-uniques-inventory-pos-xzwf-checked-2026-12-15`} target="_blank" rel="noopener noreferrer">REFERENCES.md</a>.
                    </p>
                    <Show when={selectedUniques().length > 0}>
                      <button type="button" name="clear-unique-items" class="journal-button" onClick={clearUniqueItems}>Clear</button>
                    </Show>
                  </div>
                </div>
              </details>
              <details class="sceptre-mods-drawer army-guidance">
                <summary>Sceptre ally mods (optional)<Show when={sceptreModsBadgeText()}><span class="per-skill-count"> · {sceptreModsBadgeText()}</span></Show></summary>
                <div class="generated-detail">
                  <div class="planning-fields sceptre-mods-grid">
                    <label>Allies increased Damage %
                      <NumberInput name="sceptre-ally-damage" waitOnClear min="0" max={String(sceptreModLimits.ally_damage_percent)} step="1" inputmode="decimal" placeholder="0" value={sceptreModsDraft()?.ally_damage_percent ?? ''} onValue={value => setSceptreScalar('ally_damage_percent', value)} />
                      <small>Scales all minion hits, Poison and Freeze.</small>
                    </label>
                    <label>Allies increased Attack Speed %
                      <NumberInput name="sceptre-ally-attack-speed" waitOnClear min="0" max={String(sceptreModLimits.ally_attack_speed_percent)} step="1" inputmode="decimal" placeholder="0" value={sceptreModsDraft()?.ally_attack_speed_percent ?? ''} onValue={value => setSceptreScalar('ally_attack_speed_percent', value)} />
                      <small>Attack minions only, additive with Rapid Attacks I and II.</small>
                    </label>
                    <label>Allies increased Cast Speed %
                      <NumberInput name="sceptre-ally-cast-speed" waitOnClear min="0" max={String(sceptreModLimits.ally_cast_speed_percent)} step="1" inputmode="decimal" placeholder="0" value={sceptreModsDraft()?.ally_cast_speed_percent ?? ''} onValue={value => setSceptreScalar('ally_cast_speed_percent', value)} />
                      <small>Spell minions only, additive with Rapid Casting I and II.</small>
                    </label>
                    <label>Minions increased max Life %
                      <NumberInput name="sceptre-minion-life" waitOnClear min="0" max={String(sceptreModLimits.minion_life_percent)} step="1" inputmode="decimal" placeholder="0" value={sceptreModsDraft()?.minion_life_percent ?? ''} onValue={value => setSceptreScalar('minion_life_percent', value)} />
                      <small>Targetable minion Life only, not Energy Shield.</small>
                    </label>
                  </div>
                  <div class="sceptre-mods-added-grid">
                    <fieldset class="sceptre-mods-range">
                      <legend>Allies added Attack Physical</legend>
                      <div class="sceptre-mods-range-inputs">
                        <NumberInput name="sceptre-added-phys-min" waitOnClear min="0" max="10000" step="1" inputmode="decimal" placeholder="Min" aria-label="Allies added Attack Physical min" value={sceptreAddedValue('ally_added_attack_physical', 0)} onValue={value => setSceptreAdded('ally_added_attack_physical', 0, value)} />
                        <span class="sceptre-mods-range-sep" aria-hidden="true">to</span>
                        <NumberInput name="sceptre-added-phys-max" waitOnClear min="0" max="10000" step="1" inputmode="decimal" placeholder="Max" aria-label="Allies added Attack Physical max" value={sceptreAddedValue('ally_added_attack_physical', 1)} onValue={value => setSceptreAdded('ally_added_attack_physical', 1, value)} />
                      </div>
                    </fieldset>
                    <fieldset class="sceptre-mods-range">
                      <legend>Allies added Attack Fire</legend>
                      <div class="sceptre-mods-range-inputs">
                        <NumberInput name="sceptre-added-fire-min" waitOnClear min="0" max="10000" step="1" inputmode="decimal" placeholder="Min" aria-label="Allies added Attack Fire min" value={sceptreAddedValue('ally_added_attack_fire', 0)} onValue={value => setSceptreAdded('ally_added_attack_fire', 0, value)} />
                        <span class="sceptre-mods-range-sep" aria-hidden="true">to</span>
                        <NumberInput name="sceptre-added-fire-max" waitOnClear min="0" max="10000" step="1" inputmode="decimal" placeholder="Max" aria-label="Allies added Attack Fire max" value={sceptreAddedValue('ally_added_attack_fire', 1)} onValue={value => setSceptreAdded('ally_added_attack_fire', 1, value)} />
                      </div>
                    </fieldset>
                    <fieldset class="sceptre-mods-range">
                      <legend>Allies added Attack Cold</legend>
                      <div class="sceptre-mods-range-inputs">
                        <NumberInput name="sceptre-added-cold-min" waitOnClear min="0" max="10000" step="1" inputmode="decimal" placeholder="Min" aria-label="Allies added Attack Cold min" value={sceptreAddedValue('ally_added_attack_cold', 0)} onValue={value => setSceptreAdded('ally_added_attack_cold', 0, value)} />
                        <span class="sceptre-mods-range-sep" aria-hidden="true">to</span>
                        <NumberInput name="sceptre-added-cold-max" waitOnClear min="0" max="10000" step="1" inputmode="decimal" placeholder="Max" aria-label="Allies added Attack Cold max" value={sceptreAddedValue('ally_added_attack_cold', 1)} onValue={value => setSceptreAdded('ally_added_attack_cold', 1, value)} />
                      </div>
                    </fieldset>
                    <fieldset class="sceptre-mods-range">
                      <legend>Allies added Attack Lightning</legend>
                      <div class="sceptre-mods-range-inputs">
                        <NumberInput name="sceptre-added-lightning-min" waitOnClear min="0" max="10000" step="1" inputmode="decimal" placeholder="Min" aria-label="Allies added Attack Lightning min" value={sceptreAddedValue('ally_added_attack_lightning', 0)} onValue={value => setSceptreAdded('ally_added_attack_lightning', 0, value)} />
                        <span class="sceptre-mods-range-sep" aria-hidden="true">to</span>
                        <NumberInput name="sceptre-added-lightning-max" waitOnClear min="0" max="10000" step="1" inputmode="decimal" placeholder="Max" aria-label="Allies added Attack Lightning max" value={sceptreAddedValue('ally_added_attack_lightning', 1)} onValue={value => setSceptreAdded('ally_added_attack_lightning', 1, value)} />
                      </div>
                    </fieldset>
                  </div>
                  <div class="sceptre-mods-footer">
                    <p class="sceptre-note">Presence mods assume minions stay in your Presence. Minions increased max Life applies unconditionally to targetable minion Life. Ally Elemental Resistances, Accuracy, Crit and Life Regeneration remain unscored.</p>
                    <Show when={hasAnySceptreModInput()}>
                      <button type="button" name="clear-sceptre-mods" class="journal-button" onClick={clearSceptreMods}>Clear sceptre mods</button>
                    </Show>
                  </div>
                </div>
              </details>
              <details class="boss-preset-drawer army-guidance">
                <summary>Endgame boss preset (optional)<Show when={bossPresetBadgeText()}><span class="per-skill-count"> · {bossPresetBadgeText()}</span></Show></summary>
                <div class="generated-detail">
                  <div class="planning-fields boss-preset-controls">
                    <label>Target boss preset
                      <select
                        name="boss-preset"
                        value={bossPresetDraft() ?? ''}
                        onChange={event => setBossPreset(event.currentTarget.value)}
                      >
                        <option value="">Generic target (inferred from Gem level)</option>
                        <optgroup label="Map bosses">
                          <For each={mapBossPresets}>{preset => (
                            <option value={preset.id}>{preset.name} (L{preset.defaultLevel})</option>
                          )}</For>
                        </optgroup>
                        <optgroup label="Pinnacle bosses">
                          <For each={pinnacleBossPresets}>{preset => (
                            <option value={preset.id}>{preset.name} (L{preset.defaultLevel})</option>
                          )}</For>
                        </optgroup>
                      </select>
                      <small>Pinned PoE2 1.0.0.1 monster stats. Composes with Map modifiers and individual Target overrides under Advanced assumptions.</small>
                    </label>
                  </div>
                  <Show when={activeBossPresetDraft()} fallback={
                    <p class="sceptre-note">Default generic target uses inferred area level, table Armour, 30/30/30/0 elemental resistances and 6× Unique Poise. Choose a preset to rank against pinned 1.0.0.1 map or pinnacle bosses.</p>
                  }>{bp => {
                    const activeMap = () => mapModsNormalized().valid ? mapModsNormalized().mods : undefined
                    const lifeMult = () => mapLifeMultiplier(activeMap())
                    const incomingMult = () => mapIncomingDpsMultiplier(activeMap())
                    const isFiniteNonNeg = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
                    const isFinitePositive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
                    const isFiniteRes = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -100 && v <= 100
                    const customArmour = () => {
                      const v = draft().target?.armour
                      return isFiniteNonNeg(v) ? v : undefined
                    }
                    const customCold = () => {
                      const v = draft().target?.cold_resistance ?? draft().combat?.enemy_cold_resistance
                      return isFiniteRes(v) ? v : undefined
                    }
                    const customFire = () => {
                      const v = draft().target?.fire_resistance
                      return isFiniteRes(v) ? v : undefined
                    }
                    const customLtng = () => {
                      const v = draft().target?.lightning_resistance
                      return isFiniteRes(v) ? v : undefined
                    }
                    const customChaos = () => {
                      const v = draft().target?.chaos_resistance
                      return isFiniteRes(v) ? v : undefined
                    }
                    const customPoise = () => {
                      const v = draft().target?.freeze_threshold ?? draft().combat?.freeze_threshold
                      return isFinitePositive(v) ? v : undefined
                    }
                    const effArmour = () => customArmour() ?? bp().armour
                    const effCold = () => effectiveMapElementalResistance(customCold() ?? bp().resistances.cold, activeMap())
                    const effFire = () => effectiveMapElementalResistance(customFire() ?? bp().resistances.fire, activeMap())
                    const effLtng = () => effectiveMapElementalResistance(customLtng() ?? bp().resistances.lightning, activeMap())
                    const effChaos = () => customChaos() ?? bp().resistances.chaos
                    const effPoise = () => effectiveMapFreezeThreshold(customPoise() ?? bp().freezeThreshold, activeMap())
                    const hasResOverride = () => customCold() !== undefined || customFire() !== undefined || customLtng() !== undefined || customChaos() !== undefined
                    const resSubtitle = () => {
                      const hasMapRes = Boolean(activeMap()?.monster_elemental_resistance_pct)
                      if (hasResOverride() && hasMapRes) return `Custom override + map res (preset ${formatBossPresetResistances(bp().resistances)})`
                      if (hasResOverride()) return `Custom override (preset ${formatBossPresetResistances(bp().resistances)})`
                      if (hasMapRes) return `Base ${formatBossPresetResistances(bp().resistances)} + map res`
                      return bp().resistanceSource
                    }
                    const poiseSubtitle = () => {
                      const hasMapAil = Boolean(activeMap()?.monster_ailment_threshold_pct)
                      if (customPoise() !== undefined && hasMapAil) return `Custom override ${number.format(customPoise()!)} + map Ailment (preset ${number.format(bp().freezeThreshold)})`
                      if (customPoise() !== undefined) return `Custom override (preset ${number.format(bp().freezeThreshold)})`
                      if (hasMapAil) return `Base ${number.format(bp().freezeThreshold)} + map Ailment`
                      return `6× Unique × ${bp().poiseMultiplierPct}% · Pack stays L${bp().level} Normal`
                    }
                    return <>
                      <dl class="boss-preset-stats" data-boss-preset-preview={bp().id}>
                        <div>
                          <dt>Level</dt>
                          <dd><strong>L{bp().level}</strong><small>{bp().level !== bp().defaultLevel ? `Override (benchmark L${bp().defaultLevel})` : bp().defaultLevelNote}</small></dd>
                        </div>
                        <div>
                          <dt>Boss Life</dt>
                          <dd><strong>{number.format(Math.round(bp().life * lifeMult()))}</strong><small>{lifeMult() > 1 ? `Base ${number.format(bp().life)} × ${decimal.format(lifeMult())} map Life` : `29× Unique × ${bp().lifeMultiplierPct}%`}</small></dd>
                        </div>
                        <div>
                          <dt>Boss Armour</dt>
                          <dd><strong>{number.format(effArmour())}</strong><small>{customArmour() !== undefined ? `Custom override (preset ${number.format(bp().armour)})` : `+${bp().armourBonusPct}% MonsterTypes Armour`}</small></dd>
                        </div>
                        <div>
                          <dt>Effective resistances</dt>
                          <dd><strong>Cold {effCold()}% · Fire {effFire()}% · Ltng {effLtng()}% · Chaos {effChaos()}%</strong><small>{resSubtitle()}</small></dd>
                        </div>
                        <div>
                          <dt>Boss Freeze Poise</dt>
                          <dd><strong>{number.format(Math.round(effPoise()))}</strong><small>{poiseSubtitle()}</small></dd>
                        </div>
                        <div>
                          <dt>Baseline boss DPS</dt>
                          <dd><strong>{decimal.format(bp().baselineBossDps * incomingMult())}/s</strong><small>Low-confidence 0.65× × {bp().damageMultiplierPct}%{incomingMult() > 1 ? ` × ${decimal.format(incomingMult())} map` : ''}</small></dd>
                        </div>
                      </dl>
                      <div class="sceptre-mods-footer">
                        <p class="sceptre-note">{bp().sourceNote} {bossPresetUnmodeledNote}</p>
                        <button type="button" name="clear-boss-preset" class="journal-button" onClick={clearBossPreset}>Clear boss preset</button>
                      </div>
                    </>
                  }}</Show>
                </div>
              </details>
              <details class="map-mods-drawer army-guidance">
                <summary>Map modifiers (optional)<Show when={mapModsBadgeText()}><span class="per-skill-count"> · {mapModsBadgeText()}</span></Show></summary>
                <div class="generated-detail">
                  <div class="map-mods-presets" role="group" aria-label="T15 / T4 Waystone individual stat presets">
                    <span class="map-mods-presets-label">T4 Waystone stat presets:</span>
                    <For each={mapModifierPresets}>{preset => (
                      <button
                        type="button"
                        name={`map-mod-preset-${preset.id}`}
                        class="journal-button map-mod-preset"
                        onClick={() => applyMapModPreset(preset.mods)}
                      >{preset.label}</button>
                    )}</For>
                    <Show when={hasAnyMapModInput()}>
                      <button type="button" name="clear-map-mods" class="journal-button map-mod-clear" onClick={clearMapMods}>Clear map mods</button>
                    </Show>
                  </div>
                  <div class="planning-fields map-mods-grid">
                    <label>Monster Elemental Resistances %
                      <NumberInput name="map-mod-ele-res" waitOnClear min="0" max={String(mapModifierLimits.monster_elemental_resistance_pct)} step="1" inputmode="numeric" placeholder="0" value={mapModsDraft()?.monster_elemental_resistance_pct ?? ''} onValue={value => setMapModField('monster_elemental_resistance_pct', value)} />
                      <small>{mapModifierTierHints.monster_elemental_resistance_pct}</small>
                    </label>
                    <label>More Monster Life %
                      <NumberInput name="map-mod-life" waitOnClear min="0" max={String(mapModifierLimits.monster_more_life_pct)} step="1" inputmode="numeric" placeholder="0" value={mapModsDraft()?.monster_more_life_pct ?? ''} onValue={value => setMapModField('monster_more_life_pct', value)} />
                      <small>{mapModifierTierHints.monster_more_life_pct}</small>
                    </label>
                    <label>Increased Ailment Threshold %
                      <NumberInput name="map-mod-ailment" waitOnClear min="0" max={String(mapModifierLimits.monster_ailment_threshold_pct)} step="1" inputmode="numeric" placeholder="0" value={mapModsDraft()?.monster_ailment_threshold_pct ?? ''} onValue={value => setMapModField('monster_ailment_threshold_pct', value)} />
                      <small>{mapModifierTierHints.monster_ailment_threshold_pct}</small>
                    </label>
                    <label>Reduced Extra Crit Damage %
                      <NumberInput name="map-mod-crit-red" waitOnClear min="0" max={String(mapModifierLimits.monster_reduced_extra_crit_pct)} step="1" inputmode="numeric" placeholder="0" value={mapModsDraft()?.monster_reduced_extra_crit_pct ?? ''} onValue={value => setMapModField('monster_reduced_extra_crit_pct', value)} />
                      <small>{mapModifierTierHints.monster_reduced_extra_crit_pct}</small>
                    </label>
                    <label>Increased Monster Damage %
                      <NumberInput name="map-mod-dmg" waitOnClear min="0" max={String(mapModifierLimits.monster_damage_pct)} step="1" inputmode="numeric" placeholder="0" value={mapModsDraft()?.monster_damage_pct ?? ''} onValue={value => setMapModField('monster_damage_pct', value)} />
                      <small>{mapModifierTierHints.monster_damage_pct}</small>
                    </label>
                    <label>Monster Attack & Cast Speed %
                      <NumberInput name="map-mod-speed" waitOnClear min="0" max={String(mapModifierLimits.monster_speed_pct)} step="1" inputmode="numeric" placeholder="0" value={mapModsDraft()?.monster_speed_pct ?? ''} onValue={value => setMapModField('monster_speed_pct', value)} />
                      <small>{mapModifierTierHints.monster_speed_pct}</small>
                    </label>
                    <label>Extra Damage as Element / Chaos %
                      <NumberInput name="map-mod-extra-dmg" waitOnClear min="0" max={String(mapModifierLimits.monster_extra_damage_pct)} step="1" inputmode="numeric" placeholder="0" value={mapModsDraft()?.monster_extra_damage_pct ?? ''} onValue={value => setMapModField('monster_extra_damage_pct', value)} />
                      <small>{mapModifierTierHints.monster_extra_damage_pct}</small>
                    </label>
                  </div>
                  <Show when={mapModsActiveCount() > 0 && mapModsNormalized().mods}>{mods => (
                    <p class="map-mods-live-summary">
                      <strong>Active multipliers:</strong> Life ×{decimal.format(mapLifeMultiplier(mods()))} · Incoming monster DPS ×{decimal.format(mapIncomingDpsMultiplier(mods()))}
                    </p>
                  )}</Show>
                  <div class="sceptre-mods-footer">
                    <p class="sceptre-note">Individual combat stats from pinned 1.0.0.1 Waystone affixes (whole percentages, all default 0). PoE2 1.0.0.1 Waystones have no damage reflect or ailment immunity. Unmodeled: Monster Effectiveness / Toughness on Waystone affixes (such as of the Unwavering and Infernal, which also reduce damage taken), Monsters are Armoured (enter exact Target armour under Advanced assumptions), Extra Energy Shield, Curse zones, Ground effects and monster Elemental Penetration. Incoming DPS mods scale generic unmitigated baseline attacker DPS (minion elemental and chaos resistances remain unmodeled).</p>
                    <Show when={hasAnyMapModInput()}>
                      <button type="button" name="clear-map-mods-footer" class="journal-button" onClick={clearMapMods}>Clear map mods</button>
                    </Show>
                  </div>
                </div>
              </details>
              <details class="gear-reservation army-guidance" ref={el => { reservationDrawerElement = el }}>
                <summary>Bones of Ullr & gear reservation<Show when={gearReservationBadge()}>{badge => <span class="per-skill-count"> · {badge()}</span>}</Show></summary>
                <div class="generated-detail">
                  <div class="planning-fields">
                    <label><span class="field-label"><InputIcon path={inputIconPaths.ullr} />Bones of Ullr efficiency %</span>
                      <span class="planning-slider-control">
                        <Show when={ullrEfficiency() >= 0 && ullrEfficiency() <= 30 && Number.isInteger(ullrEfficiency())}><input name="bones-of-ullr-slider" type="range" min="0" max="30" step="1" aria-label="Bones of Ullr efficiency slider" value={ullrEfficiency()} onInput={event => setDraft(previous => ({ ...previous, bones_of_ullr_efficiency_percent: Number(event.currentTarget.value) }))} /></Show>
                        <NumberInput name="bones-of-ullr-efficiency" waitOnClear min="0" step="1" inputmode="numeric" aria-label="Bones of Ullr efficiency" placeholder={String(defaultBudget.bones_of_ullr_efficiency_percent)} value={draft().bones_of_ullr_efficiency_percent ?? ''} onValue={value => setDraft(previous => ({ ...previous, bones_of_ullr_efficiency_percent: value }))} />
                      </span>
                      <small>Optional Undead Spirit reservation efficiency (20–30% roll). Leave at 0% if unequipped.</small>
                    </label>
                  </div>
                  <div class="reservation-passive-groups">
                    <fieldset class="reservation-passive-group">
                      <legend>Passive tree notables</legend>
                      <div class="reservation-presets"><For each={notableReservationPassives}>{preset => <label class="planning-toggle">
                        <input name={`reservation-passive-${preset.node_id}`} type="checkbox" checked={draft().reservation_efficiency?.passives?.includes(preset.node_id) ?? false} onChange={event => toggleReservationPassive(preset.node_id, event.currentTarget.checked)} />
                        <span>{preset.shortLabel}<small>+{preset.percent}% · {reservationScopeLabels[preset.scope]}</small></span>
                      </label>}</For></div>
                    </fieldset>
                    <fieldset class="reservation-passive-group">
                      <legend>Passive tree small nodes</legend>
                      <div class="reservation-presets"><For each={smallReservationPassives}>{preset => <label class="planning-toggle">
                        <input name={`reservation-passive-${preset.node_id}`} type="checkbox" checked={draft().reservation_efficiency?.passives?.includes(preset.node_id) ?? false} onChange={event => toggleReservationPassive(preset.node_id, event.currentTarget.checked)} />
                        <span>{preset.shortLabel}<small>+{preset.percent}% · {reservationScopeLabels[preset.scope]}</small></span>
                      </label>}</For></div>
                    </fieldset>
                    <For each={retiredReservationPassives.filter(p => draft().reservation_efficiency?.passives?.includes(p.node_id))}>{retired => <p class="generated-limit" role="status">
                      <span>{retired.name} (node {retired.node_id}): {retired.reason}</span>{' '}
                      <button type="button" name={`remove-retired-passive-${retired.node_id}`} class="journal-button" onClick={() => setReservation({ passives: (draft().reservation_efficiency?.passives ?? []).filter(id => id !== retired.node_id) })}>Remove</button>
                    </p>}</For>
                    <Show when={activeReservationPassives().length > 0}>
                      <div class="reservation-passive-actions">
                        <button type="button" name="clear-reservation-passives" class="journal-button" onClick={() => {
                          setReservation({ passives: [] })
                          if (reservationDrawerElement && typeof reservationDrawerElement.querySelector === 'function') {
                            const nextFocus = reservationDrawerElement.querySelector<HTMLElement>('input[name^="reservation-passive-"], input[name="bones-of-ullr-efficiency"], summary')
                            nextFocus?.focus()
                          }
                        }}>Clear passives</button>
                      </div>
                    </Show>
                    <p class="army-score-note">Verified against GGG's tagged 1.0.0 passive tree export (tag 1.0.0, 73854d1d34). Only the stated efficiency effect is included. Other node effects and prerequisites are unmodeled. In 1.0.0, The Soul Meridian affects non-Minion Skills only and gives modeled minions 0%.</p>
                  </div>
                </div>
              </details>
              <details class="spirit-helper army-guidance">
            <summary>Calculate Spirit from gear and campaign<Show when={spiritHelperResult().ok && spiritHelperResult().breakdown!.total > 0}><span class="per-skill-count"> · {number.format(spiritHelperResult().breakdown!.total)} Spirit</span></Show></summary>
            <div class="generated-detail">
              <p>Sum your flat Spirit sources and optional Infernalist Life conversion. Leave unused slots blank or at 0.</p>
              <div class="planning-fields spirit-helper-fields">
                <label>Campaign Spirit
                  <NumberInput form="spirit-helper-form" name="spirit-helper-campaign" min="0" step="1" placeholder="0" value={spiritHelper().campaign ?? ''} onValue={value => setSpiritField('campaign', value)} />
                  <small>Flat Spirit from campaign rewards.</small>
                </label>
                <label>Sceptre
                  <NumberInput form="spirit-helper-form" name="spirit-helper-sceptre" min="0" step="1" placeholder="0" value={spiritHelper().sceptre ?? ''} onValue={value => setSpiritField('sceptre', value)} />
                  <small>Total Spirit printed on your Sceptre.</small>
                </label>
                <label>Amulet
                  <NumberInput form="spirit-helper-form" name="spirit-helper-amulet" min="0" step="1" placeholder="0" value={spiritHelper().amulet ?? ''} onValue={value => setSpiritField('amulet', value)} />
                  <small>Flat Spirit from your Amulet.</small>
                </label>
                <label>Body Armour
                  <NumberInput form="spirit-helper-form" name="spirit-helper-body-armour" min="0" step="1" placeholder="0" value={spiritHelper().bodyArmour ?? ''} onValue={value => setSpiritField('bodyArmour', value)} />
                  <small>Flat Spirit from your Body Armour.</small>
                </label>
                <label>Helmet
                  <NumberInput form="spirit-helper-form" name="spirit-helper-helmet" min="0" step="1" placeholder="0" value={spiritHelper().helmet ?? ''} onValue={value => setSpiritField('helmet', value)} />
                  <small>Flat Spirit from your Helmet.</small>
                </label>
                <label>Beidat's Will (Max Life)
                  <NumberInput form="spirit-helper-form" name="spirit-helper-beidats-will" min="0" step="1" placeholder="0" value={spiritHelper().beidatsWillMaxLife ?? ''} onValue={value => setSpiritField('beidatsWillMaxLife', value)} />
                  <small>1.0.0 rate: 1 Spirit per 25 max Life. Reserves 33% max Life.</small>
                </label>
                <label>Other Spirit
                  <NumberInput form="spirit-helper-form" name="spirit-helper-other" min="0" step="1" placeholder="0" value={spiritHelper().other ?? ''} onValue={value => setSpiritField('other', value)} />
                  <small>Jewels, rings, passives or other flat Spirit.</small>
                </label>
              </div>
              <div class="spirit-helper-summary">
                <Show when={spiritHelperResult().ok} fallback={<p class="generated-limit" role="alert">{spiritHelperResult().error}</p>}>
                  <div class="spirit-helper-total">
                    <span>Computed total</span>
                    <strong>{number.format(spiritHelperResult().breakdown!.total)} Spirit</strong>
                    <Show when={spiritHelperResult().breakdown!.beidatsWill > 0}>
                      <small>Beidat's Will: +{number.format(spiritHelperResult().breakdown!.beidatsWill)} Spirit</small>
                    </Show>
                  </div>
                </Show>
                <button type="button" name="use-spirit-total" class="journal-button" disabled={!spiritHelperResult().ok || spiritHelperResult().breakdown!.total === 0} onClick={applySpiritHelper}>Use this total</button>
              </div>
            </div>
          </details>
          <details class="pob-import army-guidance">
            <summary>Import from Path of Building (PoB2)</summary>
            <div class="generated-detail">
              <p>Paste a Path of Building PoE2 code to prefill Spirit, gem levels, quality, support sockets, reservation passives and your current minions. Decoded locally in your browser.</p>
              <label class="pob-import-field">PoB2 build code
                <textarea name="pob-import-code" form="pob-import-form" rows="3" spellcheck={false} placeholder="Paste a PoB2 code from Import/Export Build → Generate → Copy" value={pobCode()} onInput={event => {
                  setPobCode(event.currentTarget.value)
                  if (pobImportError()) setPobImportError('')
                }} />
              </label>
              <div class="pob-import-actions">
                <button type="button" name="import-pob-code" class="journal-button" disabled={pobImporting() || !pobCode().trim()} onClick={runPobImport}>{pobImporting() ? 'Importing…' : 'Import PoB2 code'}</button>
                <Show when={pobCode() || pobImportResult() || pobImportError()}><button type="button" name="clear-pob-import" class="journal-button" onClick={clearPobImport}>Clear</button></Show>
              </div>
              <Show when={pobImportError()}><p class="generated-limit" role="alert">{pobImportError()}</p></Show>
              <Show when={pobImportResult()}>{report => <div class="pob-import-report" role="status" aria-live="polite">
                <p class="pob-import-heading"><strong>Imported from PoB2</strong><Show when={report().buildMeta.className || report().buildMeta.level}> · {[report().buildMeta.className ? `${report().buildMeta.className}${report().buildMeta.ascendClassName ? ` (${report().buildMeta.ascendClassName})` : ''}` : '', report().buildMeta.level ? `level ${report().buildMeta.level}` : ''].filter(Boolean).join(', ')}</Show></p>
                <Show when={report().importedSummary.length}><ul class="generated-inputs"><For each={report().importedSummary}>{line => <li>{line}</li>}</For></ul></Show>
                <Show when={report().sandboxRows.length}><p class="army-score-note">Your mapped minions and supports were loaded into Check my current army below (counts from PoB's Count field, please check).</p></Show>
                <Show when={report().warnings.length}><div class="pob-import-warnings"><For each={report().warnings}>{warning => <p class="generated-limit">{warning}</p>}</For></div></Show>
                <Show when={report().ignored.length}><div class="pob-import-ignored">
                  <p class="eyebrow">Ignored from this PoB</p>
                  <ul class="generated-inputs"><For each={report().ignored}>{item => <li>{item}</li>}</For></ul>
                </div></Show>
              </div>}</Show>
            </div>
          </details>
        </div>
      </details>

      <details class="planner-step planner-step-collapsible" data-step="step2" ref={element => { step2Element = element }} open={stepsOpen().step2} onToggle={event => toggleStep('step2', event.currentTarget.open)} aria-labelledby="step-options-title">
        <summary class="step-heading step-summary">
          <div class="step-heading-main">
            <h2 id="step-options-title"><span class="step-number">2.</span> Your unlocked minions and options</h2>
            <span class="step-collapsed-summary">{step2Summary()}</span>
          </div>
        </summary>
        <div class="step-body" onFocusIn={markStep2Interacted} onPointerDown={markStep2Interacted}>
          <p class="step-lede">Set gem levels, support sockets and available minions. Lineups update once you pause editing or press Compare. Save inputs keeps them in this browser.</p>
          <For each={hiddenSkills}>{skill => <p class="army-score-note">{skill.disabled_reason}.</p>}</For>
          <div class="planning-fields planning-options-grid">
            <label class="planning-option-third"><span class="field-label"><InputIcon path={inputIconPaths.gemLevel} />Gem level</span>
              <span class="planning-slider-control">
                <Show when={gemLevel() >= 1 && gemLevel() <= 20 && Number.isInteger(gemLevel())}><input name="gem-level-slider" type="range" min="1" max="20" step="1" aria-label="Gem level slider" value={gemLevel()} onInput={event => setLevels({ effective_level: Number(event.currentTarget.value) })} /></Show>
                <NumberInput name="effective-level" min="1" max="20" step="1" required aria-label="Gem level" value={draft().effective_level ?? ''} onValue={value => setLevels({ effective_level: value })} />
              </span>
              <small data-gem-level-hint>{gemLevelHintText()}<Show when={props.case === 'conservative'}> Conservative uses level 7 Spectres.</Show></small>
            </label>
            <label class="planning-option-third"><span class="field-label"><InputIcon path={inputIconPaths.gemBonus} />+ Minion skill levels</span>
              <span class="planning-slider-control">
                <Show when={gemLevelBonus() >= 0 && gemLevelBonus() <= 10 && Number.isInteger(gemLevelBonus())}><input name="gem-level-bonus-slider" type="range" min="0" max="10" step="1" aria-label="+ Minion skill levels slider" value={gemLevelBonus()} onInput={event => setLevels({ gem_level_bonus: Number(event.currentTarget.value) })} /></Show>
                <NumberInput name="gem-level-bonus" waitOnClear min="0" step="1" aria-label="+ Minion skill levels" placeholder={String(defaultBudget.gem_level_bonus)} value={draft().gem_level_bonus ?? ''} fallback={savedValues().gem_level_bonus ?? defaultBudget.gem_level_bonus} onValue={value => setLevels({ gem_level_bonus: value })} />
              </span>
              <small>Enter the bonus from your gear. It adds to each minion’s level without unlocking skills.</small>
            </label>
            <label class="planning-option-third"><span class="gem-slider-label"><span class="field-label"><InputIcon path={inputIconPaths.gemQuality} />Common gem quality %</span><Show when={gemQuality() > 20 && gemQuality() <= 23 && Number.isInteger(gemQuality())}><span class="gem-corruption-label">Corrupt / bonus</span></Show></span>
              <span class="planning-slider-control" classList={{ 'is-corrupted': gemQuality() > 20 }}>
                <Show when={gemQuality() >= 0 && gemQuality() <= 23 && Number.isInteger(gemQuality())}><input name="gem-quality-slider" type="range" min="0" max="23" step="1" aria-label="Common gem quality slider" value={gemQuality()} onInput={event => setDraft(previous => ({ ...previous, quality: Number(event.currentTarget.value) }))} /></Show>
                <NumberInput name="quality" waitOnClear min="0" step="1" aria-label="Common gem quality" value={draft().quality ?? ''} fallback={defaultGemQuality} onValue={value => setDraft(previous => ({ ...previous, quality: value }))} />
              </span>
              <small>Applied to all minions. Values over 20% reflect corruption or bonuses.</small>
            </label>
            <label><span class="field-label"><InputIcon path={inputIconPaths.sockets} />Default support sockets per skill</span>
              <select name="support-sockets" value={String(supportSockets())} onChange={event => setDraft(previous => ({ ...previous, support_sockets: Number(event.currentTarget.value) }))}>
                <option value="2">2 sockets (Uncut gem)</option>
                <option value="3">3 sockets (Lesser Jeweller's)</option>
                <option value="4">4 sockets (Greater Jeweller's)</option>
                <option value="5">5 sockets (Perfect Jeweller's)</option>
              </select>
              <small>Applies to every minion set to Default in the Minion pool. Override individual minions below.</small>
            </label>
            <label><span class="field-label"><InputIcon path={inputIconPaths.supportLimit} />Support gem limit</span>
              <NumberInput name="max-support-gems" min="0" step="1" placeholder="Unlimited" disabled={hasSupportInventory()} value={hasSupportInventory() ? (draftSupportTotal() ?? '') : (draft().max_support_gems ?? '')} onValue={value => setDraft(previous => ({ ...previous, max_support_gems: value }))} />
              <small>{hasSupportInventory() ? (draftSupportInventory() && draftSupportTotal() === null ? 'Replaced by Support gems by level below (includes unlimited levels). Clear those levels to use a flat total.' : 'Replaced by Support gems by level below (total = sum). Clear those counts to use a flat total.') : 'Optional cap on total filled support slots across all skills.'}</small>
              <Show when={fullSupportsLimitWarning()}>{warning => <small class="support-limit-warning" role="status">{warning()}</small>}</Show>
            </label>
          </div>
          <fieldset id="skill-gems-by-level" class="support-inventory skill-inventory">
            <legend>
              <span class="field-label"><InputIcon path={inputIconPaths.gemLevel} />Skill gems by level</span>
              <Show when={canClearSkillInventory()}>
                <button type="button" name="clear-skill-inventory" class="support-inventory-clear" aria-label="Clear Skill gems by level" onClick={clearSkillInventory}>Clear</button>
              </Show>
            </legend>
            <div class="skill-inventory-controls">
              <Show when={visibleSkillLevels().length}>
                <div class="support-inventory-grid skill-inventory-grid">
                  <For each={visibleSkillLevels()}>{level => {
                    const count = () => draft().skill_gems_by_level?.[level]
                    const unlimited = () => isUnlimitedSkillCount(count())
                    const decreaseDisabled = () => {
                      const current = count()
                      return current === undefined || isUnlimitedSkillCount(current) || (typeof current === 'number' && Number.isFinite(current) && current <= 0)
                    }
                    return <div class="support-inventory-row skill-inventory-row" data-skill-level={level} classList={{ 'is-set': count() !== undefined, 'is-unlimited': unlimited() }}>
                      <div class="support-inventory-row-head skill-inventory-row-head">
                        <span class="support-inventory-label">Lv {level}</span>
                        <div class="skill-inventory-row-actions">
                          <button type="button" name={`skill-level-${level}-unlimited`} class="support-inventory-unlimited" classList={{ 'is-active': unlimited() }} aria-pressed={unlimited()} aria-label={`Unlimited Level ${level} skill gems`} title={unlimited() ? `Turn off unlimited for Level ${level} skill gems` : `Mark Level ${level} skill gems as unlimited`} onClick={() => toggleSkillLevelUnlimited(level)}><span aria-hidden="true">∞</span> Unlimited</button>
                          <button type="button" name={`skill-level-${level}-remove`} class="skill-inventory-remove" aria-label={`Remove Level ${level} skill gems`} title={`Remove Level ${level}`} onClick={event => {
                            const container = event?.currentTarget?.closest?.('fieldset')
                            const currentLevels = visibleSkillLevels()
                            const idx = currentLevels.indexOf(level)
                            const nextLevel = currentLevels[idx + 1] ?? currentLevels[idx - 1]
                            removeSkillLevelRow(level)
                            queueMicrotask(() => {
                              if (!container) return
                              const target = (nextLevel !== undefined
                                ? container.querySelector<HTMLElement>(`button[name="skill-level-${nextLevel}-remove"]`)
                                : null)
                                ?? container.querySelector<HTMLElement>('select[name="skill-level-add-select"], button[name="skill-level-add"]')
                              target?.focus()
                            })
                          }}>×</button>
                        </div>
                      </div>
                      <div class="sidebar-stepper support-inventory-stepper" role="group" aria-label={`Level ${level} skill gems`}>
                        <button type="button" name={`skill-level-${level}-decrease`} class="sidebar-step" aria-label={`Decrease Level ${level} skill gems`} disabled={decreaseDisabled()} onClick={() => stepSkillLevel(level, -1)}>−</button>
                        <div class="sidebar-stepper-value">
                          <NumberInput name={`skill-level-${level}`} class="sidebar-stepper-input" min="0" step="1" inputmode="numeric" aria-label={`Level ${level} skill gems`} placeholder={unlimited() ? '∞' : '—'} value={typeof count() === 'number' ? count() as number : ''} onValue={value => setSkillLevelFromInput(level, value)} />
                        </div>
                        <button type="button" name={`skill-level-${level}-increase`} class="sidebar-step" aria-label={`Increase Level ${level} skill gems`} disabled={unlimited()} onClick={() => stepSkillLevel(level, 1)}>+</button>
                      </div>
                    </div>
                  }}</For>
                </div>
              </Show>
              <Show when={availableSkillLevels().length}>
                <div class="skill-inventory-add">
                  <label class="skill-inventory-add-label">
                    <span class="sr-only">Skill gem level to add</span>
                    <select name="skill-level-add-select" class="skill-inventory-select" aria-label="Skill gem level to add" value={String(selectedAddSkillLevel())} onChange={event => setAddSkillLevel(Number(event.currentTarget.value) as SkillGemLevel)}>
                      <For each={availableSkillLevels()}>{level => <option value={String(level)} selected={level === selectedAddSkillLevel()}>Lv {level}</option>}</For>
                    </select>
                  </label>
                  <button type="button" name="skill-level-add" class="journal-button" onClick={addSkillLevelRow}>Add level</button>
                </div>
              </Show>
            </div>
            <small class="support-inventory-hint">
              {draftSkillInventory()
                ? `Using owned skill gems: ${formatSkillInventory(draftSkillInventory()!)}. One skill gem summons one minion type (one Level 7+ gem per Spectre species). Ravenous Swarm, Wolf Pack, Rhoa Companion (Spirit gems), sceptre Warriors, and Infernal Hound do not use these gems.`
                : hasSkillInventory()
                  ? 'Enter whole numbers of 0 or more or mark a level Unlimited.'
                  : 'Optional uncut skill gems you own (Lv 1–Lv 20). Blank uses Gem level above. Mark any level Unlimited if you have plenty of it. One skill gem summons one minion type (one Level 7+ gem per Spectre species). Ravenous Swarm, Wolf Pack, Rhoa Companion (Spirit gems), sceptre Warriors, and Infernal Hound do not use these gems.'}
            </small>
          </fieldset>
          <div class="support-constraints-grid">
            <fieldset id="support-gems-by-level" class="support-inventory">
              <legend>
                <span class="field-label"><InputIcon path={inputIconPaths.supportLimit} />Support gems by level</span>
                <Show when={hasSupportInventory()}>
                  <button type="button" name="clear-support-inventory" class="support-inventory-clear" aria-label="Clear Support gems by level" onClick={clearSupportInventory}>Clear</button>
                </Show>
              </legend>
              <div class="support-inventory-grid">
                <For each={supportGemLevels}>{level => {
                  const count = () => draft().support_gems_by_level?.[level]
                  const unlimited = () => isUnlimitedSupportCount(count())
                  const decreaseDisabled = () => {
                    const current = count()
                    return current === undefined || isUnlimitedSupportCount(current) || (typeof current === 'number' && Number.isFinite(current) && current <= 0)
                  }
                  return <div class="support-inventory-row" data-support-level={level} classList={{ 'is-set': count() !== undefined, 'is-unlimited': unlimited() }}>
                    <div class="support-inventory-row-head">
                      <span class="support-inventory-label">Level {level}</span>
                      <button type="button" name={`support-level-${level}-unlimited`} class="support-inventory-unlimited" classList={{ 'is-active': unlimited() }} aria-pressed={unlimited()} aria-label={`Unlimited Level ${level} support gems`} title={unlimited() ? `Turn off unlimited for Level ${level} support gems` : `Mark Level ${level} support gems as unlimited`} onClick={() => toggleSupportLevelUnlimited(level)}><span aria-hidden="true">∞</span> Unlimited</button>
                    </div>
                    <div class="sidebar-stepper support-inventory-stepper" role="group" aria-label={`Level ${level} support gems`}>
                      <button type="button" name={`support-level-${level}-decrease`} class="sidebar-step" aria-label={`Decrease Level ${level} support gems`} disabled={decreaseDisabled()} onClick={() => stepSupportLevel(level, -1)}>−</button>
                      <div class="sidebar-stepper-value">
                        <NumberInput name={`support-level-${level}`} class="sidebar-stepper-input" min="0" step="1" inputmode="numeric" aria-label={`Level ${level} support gems`} placeholder={unlimited() ? '∞' : '—'} value={typeof count() === 'number' ? count() as number : ''} onValue={value => setSupportLevel(level, value)} />
                      </div>
                      <button type="button" name={`support-level-${level}-increase`} class="sidebar-step" aria-label={`Increase Level ${level} support gems`} disabled={unlimited()} onClick={() => stepSupportLevel(level, 1)}>+</button>
                    </div>
                  </div>
                }}</For>
              </div>
              <small class="support-inventory-hint">
                {draftSupportInventory()
                  ? `Using owned gems: ${formatSupportInventory(draftSupportInventory()!)}. Each support of Tier k uses a gem of Level k or higher.`
                  : hasSupportInventory()
                    ? 'Enter whole numbers of 0 or more or mark a level Unlimited.'
                    : 'Optional uncut support gems you own (Lv1–Lv5). Blank keeps Support gem limit above. Mark any level Unlimited if you have plenty of it. A Level N gem cuts any support of Tier N or lower.'}
              </small>
            </fieldset>
            <fieldset id="support-attribute-limits" class="support-inventory support-attributes">
              <legend>
                <span class="field-label"><InputIcon path={inputIconPaths.attributes} />Support attribute limits</span>
                <Show when={hasAttributeLimits()}>
                  <button type="button" name="clear-attribute-limits" class="support-inventory-clear" aria-label="Clear Support attribute limits" onClick={clearAttributeLimits}>Clear</button>
                </Show>
              </legend>
              <div class="support-attributes-grid">
                <For each={supportAttributes}>{attr => {
                  const value = () => draft().attributes?.[attr]
                  const validValue = () => {
                    const current = value()
                    return typeof current === 'number' && Number.isSafeInteger(current) && current >= 0 ? current : null
                  }
                  const { min: minCost, max: maxCost } = attributeCostRange[attr]
                  const costBadge = minCost === maxCost ? `+${minCost} each` : `+${minCost}–${maxCost} each`
                  const capacity = () => {
                    const current = validValue()
                    return current === null ? null : Math.floor(current / minCost)
                  }
                  return <label class="support-attribute-row" data-attribute={attr} classList={{ 'is-set': value() !== undefined, 'is-blocked': capacity() === 0 }}>
                    <span class="support-attribute-head">
                      <span class="support-inventory-label">{attributeLabels[attr]}</span>
                      <span class="support-attribute-capacity">{capacity() === null ? costBadge : capacity() === 0 ? '0 fit' : `max ${capacity()}`}</span>
                    </span>
                    <NumberInput name={`attribute-${attr}`} class="support-attribute-input" min="0" step="1" inputmode="numeric" aria-label={`${attributeLabels[attr]} limit for supports`} placeholder="No limit" value={value() ?? ''} onValue={next => setAttributeLimit(attr, next)} />
                  </label>
                }}</For>
              </div>
              <small class="support-inventory-hint">
                {draftAttributeLimits()
                  ? `Active limits: ${formatAttributeLimits(draftAttributeLimits()!)}. Enter your character's Strength, Dexterity and Intelligence. Subtract 5 for each support on non-minion skills.`
                  : "Enter your character's Strength, Dexterity and Intelligence. Subtract 5 for each support on non-minion skills."}
              </small>
              <For each={blockedAttributeWarnings()}>{warning => <small class="support-limit-warning support-attribute-warning" role="status">{warning}</small>}</For>
            </fieldset>
          </div>
          <div class="planning-toggle-bar">
            <label class="planning-toggle"><input name="require-full-supports" type="checkbox" checked={requireFullSupports()} onChange={event => setDraft(previous => ({ ...previous, require_full_supports: event.currentTarget.checked }))} /><span>Require full support sets ({draftSocketSummary().mixed ? `${draftSocketSummary().min}–${draftSocketSummary().max} per skill · per-minion overrides` : `${draftSocketSummary().max} per skill`})<small>Off by default to allow 0–{draftSocketSummary().max} supports per skill. {draftSocketSummary().mixed ? 'Turn on to require every active skill to fill all of its configured sockets.' : `Turn on to require all ${draftSocketSummary().max} sockets filled on every active skill.`}</small></span></label>
          </div>

          <MinionPool
            snapshot={poolSnapshot()}
            loyalPack={draft().loyal_pack ?? false}
            pinned={pinnedGroups()}
            commonCombatLevel={commonCombatLevel()}
            gemLevelBonus={gemLevelBonus()}
            defaultSupportSockets={supportSockets()}
            hasCustomLevels={hasCustomLevels()}
            hasCustomSockets={hasCustomSockets()}
            hasFinalCustomLevels={hasFinalCustomLevels()}
            hasWarriorSceptreCustom={hasWarriorSceptreCustom()}
            hasSkillInventory={hasSkillInventory()}
            levelStateFor={levelStateFor}
            customSocketsFor={customSocketsFor}
            spectreLevelState={spectreLevelState()}
            onSetLevel={setPoolGroupLevel}
            onResetLevel={resetPoolGroupLevel}
            onSetSockets={setPoolGroupSockets}
            onSetSpectreLevel={setSpectreLevel}
            onResetSpectreLevel={resetSpectreLevel}
            onResetAllLevels={resetAllLevels}
            onResetAllSockets={resetAllSockets}
            onInclude={(id, included) => setDraft(previous => {
              const nextGroup: GroupOverride = { ...previous.groups?.[id], summoned: included }
              if (id === 'hound' && included && (previous.ascendancy?.class !== 'infernalist' || previous.groups?.hound?.unlocked === false)) nextGroup.unlocked = true
              let next: PlanningOverrides = { ...previous, groups: { ...previous.groups, [id]: nextGroup } }
              if (id === 'hound' && !included) delete next.loyal_pack
              // An excluded minion cannot stay required.
              if (!included && next.required_groups?.includes(id)) next = withList(next, 'required_groups', next.required_groups.filter(group => group !== id))
              return next
            })}
            onIncludeAll={(ids, included) => setDraft(previous => {
              let next: PlanningOverrides = { ...previous }
              if (ids.length) {
                const groups = { ...previous.groups }
                for (const id of ids) groups[id] = { ...groups[id], summoned: included }
                next.groups = groups
              }
              if (!included) {
                if (ids.includes('hound')) delete next.loyal_pack
                next = withList(next, 'required_groups', [])
              }
              return next
            })}
            onLoyalPack={enabled => setDraft(previous => ({ ...previous, loyal_pack: enabled }))}
            onPin={(id, pin) => setDraft(previous => withList(previous, 'required_groups', pin ? [...previous.required_groups ?? [], id] : (previous.required_groups ?? []).filter(group => group !== id)))}
          />

          <SupportPool excluded={excludedSupports()} pinned={pinnedGroups().length} attributeLimits={draftAttributeLimits()} onExcluded={excluded => setDraft(previous => withList(previous, 'excluded_supports', excluded))} onClearPins={() => setDraft(previous => withList(previous, 'required_groups', []))} />

          <details class="army-method army-guidance generated-advanced">
            <summary>Advanced assumptions</summary>
            <div class="generated-detail">
              <div class="advanced-options">
                <p class="eyebrow">Skill & target overrides</p>
                <div class="planning-fields planning-options-grid">
                  <label>Enemy level
                    <NumberInput name="enemy-level" min="1" max="85" step="1" placeholder={String(draftTarget()?.enemy_level ?? 'Unknown')} value={draft().target?.level ?? ''} onValue={value => setTarget({ level: value })} />
                    <small>Optional area level. Leave blank to estimate from gem level (holds at inferred default 81 for gem levels 19–20).</small>
                  </label>
                  <label for="army-scenario">Sensitivity preset
                    <select id="army-scenario" value={props.case} onChange={event => props.onCaseChange?.(event.currentTarget.value as MinionComparisonCase)}>
                      <For each={Object.entries(comparisonCaseLabels)}>{([value, label]) => <option value={value}>{label}</option>}</For>
                    </select>
                    <small>Reruns search with alternate uptime or Spectre assumptions.</small>
                  </label>
                </div>
              </div>
              <details class="calibration-inputs custom-base-spirit">
                <summary>Custom base Spirit on your gems<Show when={customBaseSpiritCount()}>{count => <span class="per-skill-count"> · {count()} custom</span>}</Show></summary>
                <p>{baseSpiritCaption}</p>
                <div class="planning-fields">
                  <For each={baseSpiritSkills}>{skill => {
                    const baseSpirit = () => draft().groups?.[skill.id]?.base_spirit
                    const singleBaseSpirit = () => { const base = baseSpirit(); return base && Object.is(base[0], base[1]) ? base[0] : '' }
                    const importedBaseRange = () => { const base = baseSpirit(); return base && Number.isFinite(base[0]) && Number.isFinite(base[1]) && base[0] !== base[1] ? base : null }
                    const effectiveLevel = () => skill.id === 'warrior' ? warriorLevel() : draft().groups?.[skill.id]?.effective_level ?? commonCombatLevel()
                    const baseSpiritPlaceholder = () => { const imported = importedBaseRange(); return imported ? range(...imported) : catalogBaseSpirit(skill, effectiveLevel()) }
                    return <label>{skill.name}
                      <NumberInput name={`${skill.id}-base-spirit`} form="minion-planning" waitOnClear min="0" step="1" inputmode="numeric" aria-label={`${skill.name} base Spirit`} placeholder={baseSpiritPlaceholder()} value={singleBaseSpirit()} onValue={value => setGroupValue(skill.id, 'base_spirit', value === undefined ? undefined : [value, value])} />
                      <small>{importedBaseRange() ? 'Imported range · type a single cost to replace' : defaultBaseSpiritCaption(skill)}</small>
                    </label>
                  }}</For>
                </div>
                <div class="planning-actions"><button type="button" name="reset-base-spirit" class="journal-button" disabled={!customBaseSpiritCount()} onClick={resetBaseSpirit}>Reset base Spirit costs</button></div>
              </details>
              <details class="calibration-inputs">
                <summary>Spirit reservation efficiency</summary>
                <p>Named passive tree presets live under Bones of Ullr & gear reservation in Step 1. Add custom reservation efficiency sources below (one entry per source). These controls model increased or reduced efficiency only.</p>
                <div class="reservation-custom"><Index each={draft().reservation_efficiency?.custom ?? []}>{(row, index) => <fieldset class="reservation-row">
                  <legend>Custom modifier {index + 1}</legend>
                  <div class="planning-fields">
                    <label>Source name<input name={`reservation-${row().id}-name`} type="text" required value={row().name} onInput={event => editReservation(row().id, { name: event.currentTarget.value })} /></label>
                    <label>Efficiency %<NumberInput name={`reservation-${row().id}-percent`} step="any" required value={row().percent} onValue={value => editReservation(row().id, { percent: value ?? NaN })} /><small>Positive = increased. Negative = reduced.</small></label>
                    <label>Applies to<select name={`reservation-${row().id}-scope`} value={row().scope} onChange={event => editReservation(row().id, { scope: event.currentTarget.value as CustomReservationModifier['scope'], group: event.currentTarget.value === 'group' ? selectableSkills[0].id : undefined })}><For each={Object.entries(reservationScopeLabels)}>{([value, label]) => <option value={value}>{label}</option>}</For></select></label>
                    <Show when={row().scope === 'group'}><label>Selected skill<select name={`reservation-${row().id}-group`} value={row().group} onChange={event => editReservation(row().id, { group: event.currentTarget.value })}><For each={selectableSkills}>{skill => <option value={skill.id}>{skill.name}</option>}</For></select></label></Show>
                  </div>
                  <div class="planning-actions"><button type="button" name={`remove-reservation-${row().id}`} class="journal-button" aria-label={`Remove ${row().name}`} onClick={() => setReservation({ custom: draft().reservation_efficiency!.custom!.filter(other => other.id !== row().id) })}>Remove</button></div>
                </fieldset>}</Index></div>
                <button type="button" name="add-reservation-modifier" class="journal-button" onClick={addReservation}>Add custom modifier</button>
                <p class="army-score-note">Use the value and scope from your source. More / less efficiency, reduced reservation cost and Mana Cost Efficiency need different calculations. Other source conditions or penalties remain unmodeled.</p>
                <Show when={draftComparison()}>{context => <ul class="generated-inputs"><For each={reservationSummary(context().snapshot).slice(1)}>{summary => <li>{summary}</li>}</For></ul>}</Show>
              </details>
              <details class="calibration-inputs">
                <summary>Pack coverage</summary>
                <p>Spacing cases are assumptions. Other targets fill a disk around impact. Unknown Wraith reach and wide Arc chain layouts use a declared bound. These inputs do not change firing uptime.</p>
                <div class="planning-fields">
                  <label>Pack targets<NumberInput name="pack-targets" waitOnClear min="1" step="1" value={draft().combat?.pack_targets ?? ''} fallback={minions.damage_assumptions.pack_targets} onValue={value => setCombat({ pack_targets: value })} /><small>Combined damage across this many enemies</small></label>
                  <label>Pack formation<select name="pack-formation" value={draft().combat?.pack_formation ?? minions.damage_assumptions.pack_formation ?? 'ideal'} onChange={event => setCombat({ pack_formation: event.currentTarget.value as 'ideal' | 'compact' | 'spread' })}><For each={Object.entries(packFormationLabels)}>{([value, label]) => <option value={value}>{label}</option>}</For></select><small>Ideal preserves full area coverage</small></label>
                  <label>Custom pack radius · metres<NumberInput name="pack-radius" min="0" step="any" placeholder="Use formation" value={draft().combat?.pack_radius_metres ?? ''} onValue={value => setCombat({ pack_radius_metres: value })} /><small>Optional positive radius overrides formation</small></label>
                  <label>Wraith / uncertain chain coverage<select name="unknown-pack-coverage" value={draft().combat?.unknown_pack_coverage ?? ''} onChange={event => setCombat({ unknown_pack_coverage: (event.currentTarget.value || undefined) as 'primary' | 'all' | undefined })}><option value="">Formation default</option><option value="primary">First target only</option><option value="all">All targets within reach</option></select><small>Wide layouts default to first target. Storm Mage caps at 3, Lightning Wraith at 11</small></label>
                </div>
                <label class="planning-toggle"><input name="pierce-followthrough" type="checkbox" checked={draft().combat?.pierce_followthrough ?? minions.damage_assumptions.pierce_followthrough ?? false} onChange={event => setCombat({ pierce_followthrough: event.currentTarget.checked })} /><span>Aligned Pierce follow-up<small>Assume a second enemy behind each Mage, Sniper or Unearthed Runecaster projectile within travel reach</small></span></label>
              </details>
              <details class="calibration-inputs">
                <summary>Target defenses & combat uptime</summary>
                <p>These are unmeasured assumptions. Choose Default / custom inputs to use your saved uptime values. Sensitivity presets override them.</p>
                <div class="planning-fields">
                  <label>Firing basis<select name="uptime-basis" value={draft().combat?.uptime_basis ?? 'conditional'} onChange={event => setCombat({ uptime_basis: event.currentTarget.value as 'conditional' | 'encounter' })}><option value="conditional">While able to act</option><option value="encounter">Whole encounter</option></select><small>Use whole encounter for aggregate firing measurements. Availability is already included.</small></label>
                  <label>Melee uptime %<NumberInput name="melee-uptime" waitOnClear min="0" max="100" step="any" value={optionalPercent(draft().combat?.warrior_attack_uptime)} fallback={percent(minions.damage_assumptions.warrior_attack_uptime)} onValue={value => setCombat({ warrior_attack_uptime: value === undefined ? undefined : value / 100 })} /><small>Warriors, Reavers, Brutes, Hound, Wolf Pack, Rhoa, Ravenous Swarm and melee Spectres</small></label>
                  <label>Ranged uptime %<NumberInput name="ranged-uptime" waitOnClear min="0" max="100" step="any" value={optionalPercent(draft().combat?.ranged_firing_uptime)} fallback={percent(minions.damage_assumptions.ranged_firing_uptime ?? 1)} onValue={value => setCombat({ ranged_firing_uptime: value === undefined ? undefined : value / 100, lightning_firing_uptime: value === undefined ? undefined : value / 100 })} /><small>Editing sets every ranged minion</small></label>
                  <label>Shock uptime %<NumberInput name="shock-uptime" waitOnClear min="0" max="100" step="any" value={optionalPercent(draft().combat?.shock_uptime)} fallback={percent(minions.damage_assumptions.shock_uptime)} onValue={value => setCombat({ shock_uptime: value === undefined ? undefined : value / 100 })} /><small>Requires a firing minion with modeled native Lightning hits</small></label>
                  <div class="planning-field">
                    <label>Ice Armour uptime % (opt-in)<NumberInput name="ice-armour-uptime" waitOnClear min="0" max="100" step="any" value={optionalPercent(draft().combat?.ice_armour_uptime)} fallback={percent(minions.damage_assumptions.ice_armour_uptime ?? 0)} onValue={value => setCombat({ ice_armour_uptime: value === undefined ? undefined : value / 100 })} /></label>
                    <div class="ice-armour-presets">
                      <button type="button" name="ice-armour-recast" class="journal-button ice-armour-preset" onClick={() => setCombat({ ice_armour_uptime: Number(iceArmourBaseMaxUptime.toFixed(3)) })}>66.7% (4/6 recast)</button>
                      <Show when={(draft().combat?.ice_armour_uptime ?? 0) > 0}>
                        <button type="button" name="ice-armour-off" class="journal-button ice-armour-preset" onClick={() => setCombat({ ice_armour_uptime: undefined })}>Off</button>
                      </Show>
                    </div>
                    <small>Requires an active Skeletal Frost Mage. 40% less Hit damage taken (4 s / 6 s = 66.7% max base recast). Durability only, 4 m area assumed, retaliation and cast time unscored.</small>
                  </div>
                  <label>Fight horizon (Armour Break & Rage) · seconds<NumberInput name="armour-break-horizon" min={armourBreakHorizonRange[0]} max={armourBreakHorizonRange[1]} step="any" placeholder={String(minions.damage_assumptions.armour_break_horizon_seconds ?? defaultArmourBreakHorizonSeconds)} value={draft().combat?.armour_break_horizon_seconds ?? ''} onValue={value => setCombat({ armour_break_horizon_seconds: value })} /><small>Shared encounter horizon (default 15 s). Derives Fully Broken Armour uptime as max(0, 1 − break time / horizon) at Rare/Unique 1x rate and ramps Rage hit-by-hit per actor from 0 Rage on hit 1 over the horizon.</small></label>
                  <label>Rage mode<select name="rage-mode" value={draft().combat?.rage_mode ?? defaultRageMode} onChange={event => setCombat({ rage_mode: event.currentTarget.value === defaultRageMode ? undefined : event.currentTarget.value as RageMode })}><option value="ramped">Ramped over fight horizon (default)</option><option value="steady">Steady-state 30 Rage</option></select><small>Default ramps Rage per actor from 0 on hit 1 (Rage I: 3/hit, Rage II: 5/hit, 30 cap, 0.5 s ICD, 4 s delay and 5/s decay, modeling assumptions: subsequent hits benefit, uniform hit spacing and fresh-pull start) and uses ramped hits for First Freeze. Switch to steady-state 30 Rage (×1.30) to compare sustained-cap damage.</small></label>
                  <label>Armour Break uptime % (override)<NumberInput name="armour-break-uptime" min="0" max="100" step="any" placeholder="Auto (derived)" value={optionalPercent(draft().combat?.armour_break_uptime)} onValue={value => setCombat({ armour_break_uptime: value === undefined ? undefined : value / 100 })} /><small>Optional. Leave blank for derived mode, or enter 0–100% to fix manual steady-state uptime. Requires positive target Armour and an active Armour Breaker (such as Ravenous Swarm). Applies 0 Armour and 25% Physical hit damage taken uniformly across Boss and Pack Physical hits.</small></label>
                  <label>Freeze usefulness window · seconds<NumberInput name="freeze-window" min="0" step="any" placeholder={String(minions.damage_assumptions.freeze_window ?? defaultFreezeWindow)} value={draft().combat?.freeze_window ?? ''} onValue={value => setCombat({ freeze_window: value })} /><small>Full credit in the first half. Zero at the end.</small></label>
                </div>
                <div class="planning-fields" style={{ 'margin-top': '0.8rem' }}>
                  <label>Target Freeze threshold<NumberInput name="freeze-threshold" min="0" step="any" placeholder={String(draftTarget()?.freeze_threshold ?? 'Unknown')} value={draft().target?.freeze_threshold ?? draft().combat?.freeze_threshold ?? ''} onValue={value => setTarget({ freeze_threshold: value })} /><small>Optional calibration for your target's first Freeze. Blank uses Unique boss Poise × 6 and base Poise for Normal pack monsters. A value applies to boss and pack.</small></label>
                  <label>Enemy armour<NumberInput name="enemy-armour" min="0" step="any" placeholder={String(draftTarget()?.enemy_armour ?? 'Unknown')} value={draft().target?.armour ?? ''} onValue={value => setTarget({ armour: value })} /><small>Blank uses the target default. Reduction depends on each hit.</small></label>
                  <label>Target Life<NumberInput name="enemy-life" min="0" step="any" placeholder="Unknown" value={draft().target?.life ?? ''} onValue={value => setTarget({ life: value })} /><small>Optional. Limits useful Freeze to estimated kill time. Boss preset kill time uses the boss preset Life.</small></label>
                  <For each={['cold', 'fire', 'lightning'] as const}>{type => <label>Effective {type[0].toUpperCase() + type.slice(1)} resistance %<NumberInput name={`enemy-${type}-resistance`} min="-100" max="100" step="any" placeholder={String(draftTarget()?.[`enemy_${type}_resistance`] ?? 30)} value={draft().target?.[`${type}_resistance`] ?? (type === 'cold' ? draft().combat?.enemy_cold_resistance : undefined) ?? ''} onValue={value => setTarget({ [`${type}_resistance`]: value })} /><small>Blank uses the target default.{type === 'cold' ? ' Also affects Freeze.' : ''}</small></label>}</For>
                  <label>Effective Chaos resistance %<NumberInput name="enemy-chaos-resistance" min="-100" max="100" step="any" placeholder={String(draftTarget()?.enemy_chaos_resistance ?? 0)} value={draft().target?.chaos_resistance ?? ''} onValue={value => setTarget({ chaos_resistance: value })} /><small>Blank uses the target default. Affects Poison and Chaos hits.</small></label>
                </div>
              </details>
              <details class="calibration-inputs">
                <summary>Minion presence & ability</summary>
                <p>Optional encounter fractions for each selected minion. Blank presence assumes 100%. Blank ability follows presence. Ability must be no greater than presence. These inputs do not refund Spirit or estimate deaths.</p>
                <div class="presence-fields"><For each={selectableSkills.filter(s => s.model_levels !== null)}>{skill => <fieldset><legend>{skill.name}</legend><div class="planning-fields">
                  <label>Present %<NumberInput name={`${skill.id}-present`} min="0" max="100" step="any" placeholder="100" value={optionalPercent(draft().groups?.[skill.id]?.presence?.present)} onValue={value => setPresence(skill.id, 'present', value)} /><small>Exists, including idle time</small></label>
                  <label>Able to act %<NumberInput name={`${skill.id}-acting`} min="0" max="100" step="any" placeholder={String(percent(draft().groups?.[skill.id]?.presence?.present ?? 1))} value={optionalPercent(draft().groups?.[skill.id]?.presence?.acting)} onValue={value => setPresence(skill.id, 'acting', value)} /><small>Whole encounter. Blank follows presence</small></label>
                </div></fieldset>}</For></div>
              </details>
              <div class="planning-actions"><button type="button" name="export-planning-json" class="journal-button" onClick={() => exportPlanning('json')}>Export JSON</button><button type="button" name="export-planning-yaml" class="journal-button" onClick={() => exportPlanning('yaml')}>Export YAML</button></div>
            </div>
          </details>

          <PlanningValues title="Current overrides" inputs={currentInputs()} emptyMessage="No overrides set." />
        </div>
      </details>

    </form>
    <aside class="setup-sidebar" aria-label="Setup summary">
      <section class="setup-sidebar-section" aria-label="Active setup">
        <p class="eyebrow">Setup summary</p>
        <dl class="setup-sidebar-summary">
          <div>
            <dt>Spirit</dt>
            <dd>
              <span class="setup-sidebar-static">{sidebarSpirit().spiritText}</span>
              <div class="sidebar-stepper setup-sidebar-quick" role="group" aria-label="Total Spirit">
                <button type="button" name="sidebar-spirit-decrease" class="sidebar-step" aria-label="Decrease Total Spirit" disabled={spiritDecreaseDisabled()} onClick={() => stepSpirit(-1)}>−</button>
                <div class="sidebar-stepper-value">
                  <NumberInput name="sidebar-spirit" class="sidebar-stepper-input" waitOnClear min="0" step="1" inputmode="numeric" aria-label="Total Spirit" placeholder={String(savedValues().spirit ?? defaultBudget.spirit)} value={draft().spirit ?? ''} fallback={savedValues().spirit ?? defaultBudget.spirit} onKeyDown={submitSidebarOnEnter} onValue={value => setDraft(previous => ({ ...previous, spirit: value }))} />
                </div>
                <button type="button" name="sidebar-spirit-increase" class="sidebar-step" aria-label="Increase Total Spirit" onClick={() => stepSpirit(1)}>+</button>
              </div>
              <Show when={sidebarSpirit().freeText}>{free => <small>{free()}</small>}</Show>
            </dd>
          </div>
          <div>
            <dt>Gem level</dt>
            <dd>
              <span class="setup-sidebar-static">{sidebarGemLevel()}</span>
              <div class="sidebar-level-row setup-sidebar-quick">
                <div class="sidebar-stepper" role="group" aria-label="Gem level">
                  <button type="button" name="sidebar-gem-level-decrease" class="sidebar-step" aria-label="Decrease Gem level" disabled={gemLevelDecreaseDisabled()} onClick={() => stepGemLevel(-1)}>−</button>
                  <label class="sidebar-stepper-value">
                    <span class="sidebar-stepper-prefix" aria-hidden="true">Lv</span>
                    <NumberInput name="sidebar-gem-level" class="sidebar-stepper-input" min="1" max="20" step="1" required inputmode="numeric" aria-label="Gem level" value={draft().effective_level ?? ''} onKeyDown={submitSidebarOnEnter} onValue={value => setLevels({ effective_level: value })} />
                  </label>
                  <button type="button" name="sidebar-gem-level-increase" class="sidebar-step" aria-label="Increase Gem level" disabled={gemLevelIncreaseDisabled()} onClick={() => stepGemLevel(1)}>+</button>
                </div>
                <label class="sidebar-bonus-field" title="+ Minion skill levels from gear">
                  <span class="sidebar-stepper-prefix" aria-hidden="true">+</span>
                  <NumberInput name="sidebar-gem-level-bonus" class="sidebar-stepper-input" waitOnClear min="0" step="1" inputmode="numeric" aria-label="+ Minion skill levels" placeholder={String(savedValues().gem_level_bonus ?? defaultBudget.gem_level_bonus)} value={draft().gem_level_bonus ?? ''} fallback={savedValues().gem_level_bonus ?? defaultBudget.gem_level_bonus} onKeyDown={submitSidebarOnEnter} onValue={value => setLevels({ gem_level_bonus: value })} />
                </label>
              </div>
            </dd>
          </div>
          <div>
            <dt><span class="setup-sidebar-static">Sockets</span><span class="setup-sidebar-quick">Supports</span></dt>
            <dd>
              <span class="setup-sidebar-static">{sidebarSocketsLabel()}{hasSupportInventory() ? ` · ${sidebarSupportInventory()}` : ''}</span>
              <Show when={hasSupportInventory()} fallback={
                <>
                  <div class="sidebar-stepper setup-sidebar-quick" role="group" aria-label="Support gem limit">
                    <button type="button" name="sidebar-support-limit-decrease" class="sidebar-step" aria-label="Decrease Support gem limit" disabled={supportLimitDecreaseDisabled()} onClick={() => stepSupportLimit(-1)}>−</button>
                    <div class="sidebar-stepper-value">
                      <NumberInput name="sidebar-support-limit" class="sidebar-stepper-input" min="0" step="1" inputmode="numeric" aria-label="Support gem limit" placeholder="Unlimited" value={draft().max_support_gems ?? ''} onKeyDown={submitSidebarOnEnter} onValue={value => setDraft(previous => ({ ...previous, max_support_gems: value }))} />
                    </div>
                    <button type="button" name="sidebar-support-limit-increase" class="sidebar-step" aria-label="Increase Support gem limit" onClick={() => stepSupportLimit(1)}>+</button>
                  </div>
                  <small class="setup-sidebar-note setup-sidebar-quick">limit · {sidebarSocketsLabel()}</small>
                </>
              }>
                <button type="button" name="sidebar-open-support-inventory" class="setup-sidebar-pool-link setup-sidebar-quick" aria-label={`Edit Support gems by level (${sidebarSupportInventory()})`} onClick={openSupportInventory}>
                  <span>{sidebarSupportInventory()}</span>
                  <span class="setup-sidebar-pool-arrow" aria-hidden="true">→</span>
                </button>
                <small class="setup-sidebar-note setup-sidebar-quick">by level · {sidebarSocketsLabel()}</small>
              </Show>
              <Show when={fullSupportsLimitWarning()}>{warning => <small class="setup-sidebar-warning setup-sidebar-quick">{warning()}</small>}</Show>
            </dd>
          </div>
          <div>
            <dt>Minions</dt>
            <dd classList={{ 'is-invalid': enabledMinionCount() === null }}>
              <span class="setup-sidebar-static">{sidebarMinions()}</span>
              <button type="button" name="sidebar-open-minion-pool" class="setup-sidebar-pool-link setup-sidebar-quick" classList={{ 'is-invalid': enabledMinionCount() === null }} aria-label={`Open Minion pool (${sidebarMinions()})`} onClick={openMinionPool}>
                <span>{sidebarMinions()}</span>
                <span class="setup-sidebar-pool-arrow" aria-hidden="true">→</span>
              </button>
            </dd>
          </div>
          <Show when={hasSkillInventory()}>
            <div>
              <dt>Skill gems</dt>
              <dd classList={{ 'is-invalid': draftSkillInventory() === null }}>
                <span class="setup-sidebar-static">{sidebarSkillInventory()}</span>
                <button type="button" name="sidebar-open-skill-inventory" class="setup-sidebar-pool-link setup-sidebar-quick" classList={{ 'is-invalid': draftSkillInventory() === null }} aria-label={`Edit Skill gems by level (${sidebarSkillInventory()})`} onClick={openSkillInventory}>
                  <span>{sidebarSkillInventory()}</span>
                  <span class="setup-sidebar-pool-arrow" aria-hidden="true">→</span>
                </button>
              </dd>
            </div>
          </Show>
          <Show when={hasAttributeLimits()}>
            <div>
              <dt>Attributes</dt>
              <dd classList={{ 'is-invalid': draftAttributeLimits() === null }}>
                <span class="setup-sidebar-static">{sidebarAttributeLimits()}</span>
                <button type="button" name="sidebar-open-attribute-limits" class="setup-sidebar-pool-link setup-sidebar-quick" classList={{ 'is-invalid': draftAttributeLimits() === null }} aria-label={`Edit Support attribute limits (${sidebarAttributeLimits()})`} onClick={openAttributeLimits}>
                  <span>{sidebarAttributeLimits()}</span>
                  <span class="setup-sidebar-pool-arrow" aria-hidden="true">→</span>
                </button>
              </dd>
            </div>
          </Show>
          <Show when={activeAscendancyMeta()}>{meta => (
            <div>
              <dt>Ascendancy</dt>
              <dd>
                <span>{meta().label}</span>
                <Show when={meta().modelingStatus === 'unmodeled-minion-spirit'}>
                  <small>Effects not modeled yet</small>
                </Show>
              </dd>
            </div>
          )}</Show>
        </dl>
      </section>

      <div class="setup-sidebar-actions">
        <div class="setup-sidebar-state">
          <span class="setup-sidebar-status" classList={{ 'is-dirty': hasUnapplied() || hasUnsaved() }} role="status" aria-live="polite">{sidebarStatus()}</span>
          <span class="setup-sidebar-feedback compare-feedback-status" role="status" aria-live="polite">{compareFeedback()}</span>
        </div>
        <div class="setup-sidebar-buttons">
          <button type="submit" form="minion-planning" class="journal-button" disabled={comparing()} aria-busy={comparing() ? true : undefined}>{comparing() ? 'Comparing...' : 'Compare'}</button>
          <button type="submit" form="minion-planning" name="save-inputs" class="journal-button floating-save-button" disabled={comparing()}>Save</button>
        </div>
        <Show when={inputError()}><p class="generated-limit setup-sidebar-error" role="alert">{inputError()} Previous applied inputs remain active.</p></Show>
        <Show when={corruptSavedInputs()}><button type="button" name="clear-saved-inputs" class="journal-button setup-sidebar-clear" onClick={clearSavedInputs}>Clear saved inputs</button></Show>
        <div class="setup-sidebar-reset-row">
          <button type="button" class="journal-button setup-sidebar-reset" onClick={reset}>Reset default assumptions</button>
        </div>
      </div>

      <section class="setup-sidebar-top" aria-label="Current #1 lineup">
        <div class="setup-sidebar-top-heading">
          <p class="eyebrow">Current #1</p>
          <span class="setup-sidebar-priority setup-sidebar-static">{rankingObjectives[objective()].label}</span>
          <select name="sidebar-priority" class="setup-sidebar-priority-select setup-sidebar-quick" aria-label="Priority for score" title="Score weights are your ranking preference, not measured survival." value={objective()} onChange={event => props.onObjectiveChange?.(event.currentTarget.value as RankingObjective)}>
            <For each={Object.entries(rankingObjectives)}>{([value, weights]) => <option value={value} title={weights.description}>{weights.label}</option>}</For>
          </select>
        </div>
        <Show when={sidebarTopBadge()}>{badge => <span class="setup-sidebar-badge">{badge()}</span>}</Show>
        <Show when={result()?.rows[0]} fallback={
          <p class="setup-sidebar-empty" classList={{ 'is-error': Boolean(error()) }}>
            {topLineupEmptyText()}
          </p>
        }>{top => {
          const current = () => result()!
          const candidate = () => top().candidate
          const totalSpirit = () => current().snapshot.resources.spirit.value ?? 0
          return <>
            <ul class="setup-sidebar-composition">
              <For each={candidate().units} fallback={<li>No minions</li>}>{unit =>
                <li>{unit.count} × {unit.name}</li>
              }</For>
            </ul>
            <div class="setup-sidebar-metrics">
              <p class="setup-sidebar-metric"><strong>Score {roundedFit(top().fitScore)}</strong></p>
              <p class="setup-sidebar-metric">{encounterLabels[current().metric]} <strong>{number.format(candidate().metrics.damage[current().metric])}</strong></p>
              <p class="setup-sidebar-spirit">{range(candidate().resources.spirit.min, candidate().resources.spirit.max)} / {number.format(totalSpirit())} Spirit</p>
            </div>
            <a class="setup-sidebar-jump" href="#generated-minion-options" onClick={jumpToTopLineup}>Jump to #1</a>
          </>
        }}</Show>
      </section>
      <Show when={wrongNumberIssueUrl()}>{href =>
        <div class="setup-sidebar-footer">
          <a class="setup-sidebar-issue-link" href={href()} target="_blank" rel="noopener noreferrer">Number looks wrong</a>
        </div>
      }</Show>
    </aside>
    <section class="planner-step planner-results" aria-labelledby="step-lineups-title">
      <div class="step-heading">
        <h2 id="step-lineups-title"><span class="step-number">3.</span> Your best lineups</h2>
      </div>
      <div class="step-body">
        <p class="step-lede scope-note-inline">{automaticAttacksScopeNote}</p>
        <div class="lineups-toolbar">
          <div class="army-controls">
            <label class="army-ranking" for="army-ranking">Rank for
              <select id="army-ranking" value={props.metric} onChange={event => props.onMetricChange?.(event.currentTarget.value as DamageMetric)}>
                <option value="averageDps">Boss/pack average</option>
                <option value="singleTarget">Boss · Single target</option>
                <option value="multipleMobs">Nearby pack · Multiple mobs</option>
              </select>
            </label>
            <label class="army-ranking" for="army-objective" title="Score weights are your ranking preference, not measured survival.">Priority
              <select id="army-objective" aria-label="Priority for score" value={objective()} onChange={event => props.onObjectiveChange?.(event.currentTarget.value as RankingObjective)}>
                <For each={Object.entries(rankingObjectives)}>{([value, weights]) => <option value={value} title={weights.description}>{weights.label}</option>}</For>
              </select>
            </label>
          </div>
          <label class="army-ranking support-variants-toggle"><input name="support-variants" type="checkbox" role="switch" checked={includeSupportVariants()} onChange={event => setIncludeSupportVariants(event.currentTarget.checked)} />Show support variants</label>
          <div class="share-link-actions">
            <button type="button" name="copy-share-link" class="journal-button" onClick={copyShareLink}><StatIcon path="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />Copy share link</button>
            <span class="share-link-status" role="status" aria-live="polite">{shareStatus()}</span>
          </div>
        </div>
        <div aria-busy={loading()}>
          <Show when={showLiveProgress()}>
          <div class="search-progress">
            <div class="search-progress-heading"><strong role="status">{loading() ? searchLabels[progress()?.stage ?? 'preparing'] : cancelled() ? 'Search cancelled' : 'Search stopped'}</strong><span>{progress() || !loading() ? `${Math.min(99.99, Math.floor((progress()?.fraction ?? 0) * 10000) / 100)}%` : 'Starting…'}</span></div>
            {/* An absent attribute is indeterminate; the native value property rejects undefined. */}
            <progress max="1" {...{ 'attr:value': !loading() ? progress()?.fraction ?? 0 : progress()?.fraction }} aria-label="Minion search progress" />
            <dl class="search-times">
              <div><dt>Elapsed</dt><dd>{duration(elapsedMs())}</dd></div>
              <Show when={loading()}>
                <div><dt>Estimated total</dt><dd>{progress()?.estimatedTotalMs == null ? 'Estimating…' : `${duration(Math.max(elapsedMs(), progress()!.estimatedTotalMs!))}${elapsedMs() > progress()!.estimatedTotalMs! ? '+' : ''}`}</dd></div>
                <div><dt>Remaining</dt><dd>{progress()?.estimatedTotalMs == null ? 'Estimating…' : elapsedMs() >= progress()!.estimatedTotalMs! ? 'Updating…' : `~${duration(progress()!.estimatedTotalMs! - elapsedMs())}`}</dd></div>
              </Show>
            </dl>
            <div class="planning-actions"><button type="button" name="search-control" class="journal-button" onClick={() => {
              if (loading()) return cancelSearch()
              batch(() => {
                setError('')
                setSearchRun(previous => previous + 1)
              })
            }}>{loading() ? 'Cancel search' : 'Search again'}</button></div>
            <Show when={cancelled()}><p class="army-score-note">Search again starts from the beginning.</p></Show>
            <Show when={loading()}><p class="army-score-note">{progress()?.completedCandidates ? `${number.format(progress()!.completedCandidates)}${progress()?.totalCandidates == null ? '' : ` / ${number.format(progress()!.totalCandidates!)}`} options ${progress()?.stage === 'ranking' ? 'ranked' : 'checked'}. ` : ''}Progress and time estimates are approximate. You can keep using the page.</p></Show>
          </div>
          </Show>
          <Show when={error()}><p class="generated-limit" role="alert">{error()}</p></Show>
          <Show when={result()}>{value => <GeneratedResults result={value()} stability={stability()} lineupIssueUrl={configuredIssuesUrl() ? lineupIssueUrl : undefined} shareUrl={appliedShareUrl} displayedShareUrl={displayedShareUrl} importedSandbox={importedSandbox()} onImportedSandboxApplied={id => setImportedSandbox(previous => previous?.id === id ? undefined : previous)} onDisableFullSupports={disableFullSupports} completedProgress={
            <Show when={showCompletedProgress()}>
              <div class="search-progress">
                <div class="search-progress-heading"><strong role="status">Search complete</strong><span>100%</span></div>
                <progress max="1" {...{ 'attr:value': 1 }} aria-label="Minion search progress" />
                <dl class="search-times">
                  <div><dt>Elapsed</dt><dd>{duration(elapsedMs())}</dd></div>
                </dl>
              </div>
            </Show>
          } />}</Show>
        </div>
      </div>
    </section>

    <form id="spirit-helper-form" hidden onSubmit={event => { event.preventDefault(); applySpiritHelper() }} />
    <form id="pob-import-form" hidden onSubmit={event => { event.preventDefault(); void runPobImport() }} />
    </div>
    <Show when={showFloatingActions()}>
      <div class="floating-action-bar" role="region" aria-label="Unsaved input changes">
        <span class="floating-action-status" role="status" aria-live="polite">Unsaved changes</span>
        <div class="floating-action-buttons">
          <button type="submit" form="minion-planning" name="save-inputs" class="journal-button floating-save-button" disabled={comparing()}>Save inputs</button>
        </div>
      </div>
    </Show>
  </div></ClearedFields.Provider>
}
