import {
  firingUptimeScope,
  hasNativeLightningHit,
  minionFiringUptime,
  type DamageAssumptions,
  type DamageMetric,
  type RankingObjective,
} from './minion-budget.ts'
import {
  comparisonCaseLabels,
  prepareMinionComparison,
  type MinionComparisonCase,
  type MinionComparisonOptions,
  type MinionComparisonResearch,
} from './minion-comparison.ts'
import type { PlanningJournal, PlanningSnapshot } from './minion-planning.ts'
import type { MinionAllocation } from './minion-search.ts'

export const stabilityDisclaimer =
  'Preset stability reflects sensitivity across the declared assumption presets and is not a probability of survival or in-game accuracy.'

export const nearTiePillLabel = 'About as good as #1'

export interface StabilityRowInput {
  fitScore: number
  candidate: {
    id: string
    allocations: readonly Pick<MinionAllocation, 'group' | 'count'>[]
  }
}

export interface StabilityComparisonInput {
  case: MinionComparisonCase
  metric: DamageMetric
  objective: RankingObjective
  includeSupportVariants?: boolean
  assumptions: DamageAssumptions
  snapshot: PlanningSnapshot
  rows: readonly StabilityRowInput[]
}

export interface PresetRankEntry {
  caseKey: MinionComparisonCase
  label: string
  rank: number | null
  isActive: boolean
}

export interface PresetShiftEntry {
  caseKey: MinionComparisonCase
  label: string
  rank: number | null
}

export interface BeatsTopPreset {
  caseKey: MinionComparisonCase
  label: string
  rank: number
  topRank: number | null
}

export interface LineupPresetStability {
  testedPresets: number
  sameRankCount: number
  firstPlaceCount: number
  topThreeCount: number
  presets: PresetRankEntry[]
  shifts: PresetShiftEntry[]
  holdsRank: boolean
  stabilityLabel: string
  stabilityShortLabel: string
  primaryShiftSummary: string | null
}

export interface LineupStabilityVerdict {
  compositionKey: string
  activeRank: number
  activeCompositionRank: number
  gapFromTop: number
  isNearTie: boolean
  nearTieLabel: string
  nearTieReason: string
  beatsTopPresets: BeatsTopPreset[]
  stability: LineupPresetStability
}

export interface RankingStabilitySummary {
  activeCase: MinionComparisonCase
  testedPresets: number
  presetCases: MinionComparisonCase[]
  nearTieBand: number
  shiftSampleCount: number
  rows: LineupStabilityVerdict[]
  byComposition: Record<string, LineupStabilityVerdict>
}

export interface DistinctPresetPlan {
  activeCase: MinionComparisonCase
  distinctCases: MinionComparisonCase[]
  skippedDuplicates: { caseKey: MinionComparisonCase; matchesCase: MinionComparisonCase }[]
  skippedIncompatible: MinionComparisonCase[]
}

const allComparisonCases = Object.keys(comparisonCaseLabels) as MinionComparisonCase[]
const positiveShiftEpsilon = 1e-6
const nearTieEpsilon = 1e-9

const bandNumberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

function formatPoints(value: number): string {
  if (value <= 0) return '0'
  return bandNumberFormat.format(value)
}

export function formatPresetRank(rank: number | null): string {
  return rank === null ? 'outside top 10' : `#${rank}`
}

export function compositionKey(allocations: readonly Pick<MinionAllocation, 'group' | 'count'>[]): string {
  return allocations
    .filter(a => a.count > 0)
    .map(a => ({ group: a.group, count: a.count }))
    .sort((a, b) => (a.group < b.group ? -1 : a.group > b.group ? 1 : a.count - b.count))
    .map(a => `${a.count}×${a.group}`)
    .join(' + ')
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    )
  }
  return value
}

export function effectivePresetSignature(prepared: {
  metric: DamageMetric
  objective: RankingObjective
  assumptions: DamageAssumptions
  snapshot: PlanningSnapshot
}): string {
  const eligibleActiveGroups = prepared.snapshot.groups
    .filter(g => g.eligible && g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true))

  const usedUptimeScopes = new Set(
    eligibleActiveGroups.map(g => firingUptimeScope(g.skill.profiles[0] ?? '')),
  )
  const hasAnyFiringScope =
    usedUptimeScopes.has('warrior_attack_uptime')
    || usedUptimeScopes.has('ranged_firing_uptime')
    || usedUptimeScopes.has('lightning_firing_uptime')
  const canApplyShock = eligibleActiveGroups.some(g => {
    const profile = g.skill.profiles[0] ?? ''
    if (!hasNativeLightningHit(profile)) return false
    try {
      return minionFiringUptime(profile, prepared.assumptions, g.inputs.presence.value!) > 0
    } catch {
      return true
    }
  })

  // Fallback level fields on assumptions are resolved onto every active group's inputs.effectiveLevel,
  // and uptime / Shock knobs that no eligible active minion consumes cannot alter rankings.
  const {
    spectre_effective_level: _spectreFallback,
    warrior_effective_level: _warriorFallback,
    arsonist_effective_level: _arsonistFallback,
    warrior_attack_uptime: rawWarriorUptime,
    ranged_firing_uptime: rawRangedUptime,
    lightning_firing_uptime: rawLightningUptime,
    shock_uptime: rawShockUptime,
    uptime_basis: rawUptimeBasis,
    ...restAssumptions
  } = prepared.assumptions

  const effectiveAssumptions: Record<string, unknown> = {
    ...restAssumptions,
    ...(usedUptimeScopes.has('warrior_attack_uptime') ? { warrior_attack_uptime: rawWarriorUptime } : {}),
    ...(usedUptimeScopes.has('ranged_firing_uptime') ? { ranged_firing_uptime: rawRangedUptime ?? 1 } : {}),
    ...(usedUptimeScopes.has('lightning_firing_uptime') ? { lightning_firing_uptime: rawLightningUptime ?? 1 } : {}),
    ...(canApplyShock ? { shock_uptime: rawShockUptime } : {}),
    ...(hasAnyFiringScope ? { uptime_basis: rawUptimeBasis ?? 'conditional' } : {}),
  }

  const activeGroups = eligibleActiveGroups
    .map(g => ({
      id: g.id,
      freeCount: g.freeCount,
      effectiveLevel: g.inputs.effectiveLevel.value,
      quality: g.inputs.quality.value,
      supportSockets: g.inputs.supportSockets.value,
      baseSpirit: g.inputs.baseSpirit.value,
      presence: g.inputs.presence.value,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const resources = prepared.snapshot.resources
  const effectiveResources = {
    spirit: resources.spirit.value,
    freeWarriorsFromSceptre: resources.freeWarriorsFromSceptre.value,
    disciplineLevel: resources.disciplineLevel,
    extraShield: resources.extraShield,
    sceptreMods: resources.sceptreMods,
    ascendancy: resources.ascendancy?.config ?? null,
    supportSockets: resources.supportSockets,
    maxSupportGems: resources.maxSupportGems,
    supportGemsByLevel: resources.supportGemsByLevel,
    skillGemsByLevel: resources.skillGemsByLevel,
    attributeLimits: resources.attributeLimits,
    requireFullSupports: resources.requireFullSupports,
    loyalPack: resources.loyalPack,
    requiredGroups: [...resources.requiredGroups].sort(),
    excludedSupports: [...resources.excludedSupports].sort(),
    reservationModifiers: resources.reservationModifiers
      .map(m => ({ scope: m.scope, group: m.group ?? null, percent: m.percent }))
      .sort((a, b) =>
        (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0)
        || ((a.group ?? '') < (b.group ?? '') ? -1 : (a.group ?? '') > (b.group ?? '') ? 1 : 0)
        || (a.percent - b.percent),
      ),
  }

  return JSON.stringify(
    canonicalize({
      metric: prepared.metric,
      objective: prepared.objective,
      assumptions: effectiveAssumptions,
      groups: activeGroups,
      resources: effectiveResources,
    }),
  )
}

export function planDistinctPresetCases(
  journal: PlanningJournal,
  research: MinionComparisonResearch,
  options: MinionComparisonOptions = {},
): DistinctPresetPlan {
  const activeCase = options.case ?? 'default'
  const orderedCases: MinionComparisonCase[] = [
    activeCase,
    ...allComparisonCases.filter(c => c !== activeCase),
  ]
  const seenSignatures = new Map<string, MinionComparisonCase>()
  const distinctCases: MinionComparisonCase[] = []
  const skippedDuplicates: { caseKey: MinionComparisonCase; matchesCase: MinionComparisonCase }[] = []
  const skippedIncompatible: MinionComparisonCase[] = []

  for (const caseKey of orderedCases) {
    try {
      const prepared = prepareMinionComparison(journal, research, {
        ...options,
        case: caseKey,
        includeSupportVariants: false,
      })
      const sig = effectivePresetSignature(prepared)
      const existing = seenSignatures.get(sig)
      if (existing !== undefined) {
        skippedDuplicates.push({ caseKey, matchesCase: existing })
        continue
      }
      seenSignatures.set(sig, caseKey)
      distinctCases.push(caseKey)
    } catch (error) {
      if (caseKey === activeCase) throw error
      skippedIncompatible.push(caseKey)
    }
  }

  return { activeCase, distinctCases, skippedDuplicates, skippedIncompatible }
}

function collapseToBestByComposition(rows: readonly StabilityRowInput[]): { key: string; row: StabilityRowInput; rank: number }[] {
  const seen = new Set<string>()
  const out: { key: string; row: StabilityRowInput; rank: number }[] = []
  for (const row of rows) {
    const key = compositionKey(row.candidate.allocations)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key, row, rank: out.length + 1 })
  }
  return out
}

function median(sortedAsc: readonly number[]): number {
  const n = sortedAsc.length
  if (n === 0) return 0
  const mid = Math.floor(n / 2)
  return n % 2 === 1 ? sortedAsc[mid] : (sortedAsc[mid - 1] + sortedAsc[mid]) / 2
}

function formatPresetList(labels: readonly string[]): string {
  if (labels.length === 0) return ''
  if (labels.length === 1) return labels[0]
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`
  return `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`
}

function selectPrimaryShift(shifts: readonly PresetShiftEntry[], activeRank: number): PresetShiftEntry | null {
  if (shifts.length === 0) return null
  let best = shifts[0]
  const severity = (entry: PresetShiftEntry) => (entry.rank === null ? Number.POSITIVE_INFINITY : Math.abs(entry.rank - activeRank))
  let bestScore = severity(best)
  for (let i = 1; i < shifts.length; i++) {
    const score = severity(shifts[i])
    if (score > bestScore) {
      best = shifts[i]
      bestScore = score
    }
  }
  return best
}

export function summarizeRankingStability(
  activeResult: StabilityComparisonInput,
  presetResults: readonly StabilityComparisonInput[],
): RankingStabilitySummary {
  const activeCase = activeResult.case
  if (activeResult.rows.length === 0) {
    return {
      activeCase,
      testedPresets: 0,
      presetCases: [],
      nearTieBand: 0,
      shiftSampleCount: 0,
      rows: [],
      byComposition: {},
    }
  }

  // Anchor on the active case at composition level (includeSupportVariants: false).
  const activeCompositionCandidate =
    activeResult.includeSupportVariants === false
      ? activeResult
      : presetResults.find(p => p.case === activeCase && p.includeSupportVariants === false) ?? activeResult

  const activeAnchorSignature = effectivePresetSignature(activeCompositionCandidate)
  const activeCompRows = collapseToBestByComposition(activeCompositionCandidate.rows)
  const activeCompByKey = new Map(activeCompRows.map(entry => [entry.key, entry]))

  interface DistinctPreset {
    caseKey: MinionComparisonCase
    label: string
    isActive: boolean
    byKey: Map<string, { key: string; row: StabilityRowInput; rank: number }>
  }

  const distinctPresets: DistinctPreset[] = [
    {
      caseKey: activeCase,
      label: comparisonCaseLabels[activeCase],
      isActive: true,
      byKey: activeCompByKey,
    },
  ]

  const seenCases = new Set<MinionComparisonCase>([activeCase])
  const seenSignatures = new Set<string>([activeAnchorSignature])

  for (const preset of presetResults) {
    if (seenCases.has(preset.case)) continue
    const sig = effectivePresetSignature(preset)
    if (seenSignatures.has(sig)) continue
    seenCases.add(preset.case)
    seenSignatures.add(sig)
    const collapsed = collapseToBestByComposition(preset.rows)
    distinctPresets.push({
      caseKey: preset.case,
      label: comparisonCaseLabels[preset.case],
      isActive: false,
      byKey: new Map(collapsed.map(entry => [entry.key, entry])),
    })
  }

  const topKey = activeCompRows[0].key
  const activeTopScore = activeCompRows[0].row.fitScore

  // Derive near-tie band as median of strictly positive within-case margin shifts.
  // Never compares raw independently normalized Fit scores across cases.
  const marginShifts: number[] = []
  for (const preset of distinctPresets) {
    if (preset.isActive) continue
    const altTop = preset.byKey.get(topKey)
    if (!altTop) continue
    for (let i = 1; i < activeCompRows.length; i++) {
      const comp = activeCompRows[i]
      if (comp.key === topKey) continue
      const altEntry = preset.byKey.get(comp.key)
      if (!altEntry) continue
      const gapActive = activeTopScore - comp.row.fitScore
      const marginAlt = altTop.row.fitScore - altEntry.row.fitScore
      const shift = Math.abs(gapActive - marginAlt)
      if (shift > positiveShiftEpsilon) marginShifts.push(shift)
    }
  }
  marginShifts.sort((a, b) => a - b)
  const nearTieBand = median(marginShifts)

  const testedPresets = distinctPresets.length
  const activeTopRowScore = activeResult.rows[0].fitScore
  const byComposition: Record<string, LineupStabilityVerdict> = {}

  const rows: LineupStabilityVerdict[] = activeResult.rows.map((row, rowIndex) => {
    const key = compositionKey(row.candidate.allocations)
    const activeRank = rowIndex + 1
    const activeCompRank = activeCompByKey.get(key)?.rank ?? activeRank
    const gapFromTop = Math.max(0, activeTopRowScore - row.fitScore)

    const presets: PresetRankEntry[] = distinctPresets.map(preset => ({
      caseKey: preset.caseKey,
      label: preset.label,
      rank: preset.byKey.get(key)?.rank ?? null,
      isActive: preset.isActive,
    }))

    let sameRankCount = 0
    let firstPlaceCount = 0
    let topThreeCount = 0
    const shifts: PresetShiftEntry[] = []
    const beatsTopPresets: BeatsTopPreset[] = []

    for (let pIndex = 0; pIndex < distinctPresets.length; pIndex++) {
      const preset = distinctPresets[pIndex]
      const entry = presets[pIndex]
      if (entry.rank === activeCompRank) sameRankCount++
      else shifts.push({ caseKey: entry.caseKey, label: entry.label, rank: entry.rank })
      if (entry.rank === 1) firstPlaceCount++
      if (entry.rank !== null && entry.rank <= 3) topThreeCount++

      if (!preset.isActive && key !== topKey && entry.rank !== null) {
        const altTopRank = preset.byKey.get(topKey)?.rank ?? null
        if (altTopRank === null || entry.rank < altTopRank) {
          beatsTopPresets.push({
            caseKey: preset.caseKey,
            label: preset.label,
            rank: entry.rank,
            topRank: altTopRank,
          })
        }
      }
    }

    const withinBand = gapFromTop <= nearTieBand + nearTieEpsilon
    const isNearTie = rowIndex > 0 && (beatsTopPresets.length > 0 || withinBand)
    const nearTieLabel = isNearTie ? nearTiePillLabel : ''

    let nearTieReason = ''
    if (isNearTie) {
      const beatLabels = formatPresetList(beatsTopPresets.map(b => b.label))
      const isExactTie = gapFromTop <= nearTieEpsilon
      if (beatsTopPresets.length > 0 && withinBand) {
        nearTieReason = isExactTie
          ? `Tied with #1 on Score and ranks ahead of #1 under ${beatLabels}`
          : `Within ${formatPoints(nearTieBand)} pts of #1 (derived from sensitivity preset shifts) and ranks ahead of #1 under ${beatLabels}`
      } else if (beatsTopPresets.length > 0) {
        nearTieReason = `Ranks ahead of #1 under ${beatLabels}`
      } else if (isExactTie && nearTieBand <= positiveShiftEpsilon) {
        nearTieReason = 'Tied with #1 on Score'
      } else {
        nearTieReason = `Within ${formatPoints(nearTieBand)} pts of #1 (derived from sensitivity preset shifts)`
      }
    }

    const holdsRank = testedPresets > 1 && sameRankCount === testedPresets
    const primaryShift = holdsRank || testedPresets <= 1 ? null : selectPrimaryShift(shifts, activeCompRank)
    const primaryShiftSummary = primaryShift
      ? `${formatPresetRank(primaryShift.rank)} under ${primaryShift.label}`
      : null

    const variantDiffersFromComposition = activeCompRank !== activeRank
    let stabilityLabel: string
    let stabilityShortLabel: string
    if (testedPresets <= 1) {
      stabilityLabel = variantDiffersFromComposition
        ? `Composition #${activeCompRank} · all presets match current inputs`
        : 'All presets match current inputs'
      stabilityShortLabel = stabilityLabel
    } else if (holdsRank) {
      stabilityLabel = variantDiffersFromComposition
        ? `Composition holds #${activeCompRank} across ${testedPresets}/${testedPresets} presets`
        : `Holds #${activeCompRank} across ${testedPresets}/${testedPresets} presets`
      stabilityShortLabel = stabilityLabel
    } else {
      const extraCount = shifts.length > 1 ? `, +${shifts.length - 1} more` : ''
      stabilityLabel = variantDiffersFromComposition
        ? `Composition rank (#${activeCompRank}) depends on assumptions (${primaryShiftSummary}${extraCount})`
        : `Rank depends on assumptions (${primaryShiftSummary}${extraCount})`
      stabilityShortLabel = variantDiffersFromComposition
        ? 'Composition rank depends on assumptions'
        : 'Rank depends on assumptions'
    }

    const verdict: LineupStabilityVerdict = {
      compositionKey: key,
      activeRank,
      activeCompositionRank: activeCompRank,
      gapFromTop,
      isNearTie,
      nearTieLabel,
      nearTieReason,
      beatsTopPresets,
      stability: {
        testedPresets,
        sameRankCount,
        firstPlaceCount,
        topThreeCount,
        presets,
        shifts,
        holdsRank,
        stabilityLabel,
        stabilityShortLabel,
        primaryShiftSummary,
      },
    }

    if (!(key in byComposition)) byComposition[key] = verdict
    return verdict
  })

  return {
    activeCase,
    testedPresets,
    presetCases: distinctPresets.map(p => p.caseKey),
    nearTieBand,
    shiftSampleCount: marginShifts.length,
    rows,
    byComposition,
  }
}
