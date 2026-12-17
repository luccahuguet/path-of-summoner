import {
  defaultHoldThresholdSeconds,
  defaultRareKillThresholdSeconds,
  estimateAreaPower,
  formatAreaSeconds,
  formatPowerCeilings,
  formatPowerHeadline,
  formatPowerLimiter,
  formatThresholdSeconds,
  summarizePowerLevel,
  type PowerLevelSummary,
} from './area-power.ts'
import {
  estimateAreaCadence,
  estimateBossEncounter,
  formatExpectedHits,
  formatOverkillPercent,
} from './cadence-kill-time.ts'
import { REPO_URL } from './issue-link.ts'
import {
  armyCode,
  ascendancyClassLabels,
  defaultArmourBreakHorizonSeconds,
  defaultFreezeWindow,
  defaultRageMode,
  defaultRankingObjective,
  effectiveGemLevelWithSupports,
  effectiveMapCritMultiplier,
  effectiveMapElementalResistance,
  formatAscendancyScoredSummary,
  formatAscendancySummary,
  formatMapModifiersSummary,
  getAscendancyMeta,
  hasMinionMastery,
  maxEffectiveGemLevel,
  formatSceptreMods,
  freezeThresholdSummary,
  mapIncomingDpsMultiplier,
  mapLifeMultiplier,
  minionActorCount,
  normalizeMapModifiers,
  packCoverageSummary,
  packFormationLabels,
  rankingObjectiveWeights,
  unscoredAscendancyNotes,
  type DamageMetric,
  type LichAscendancyOverrides,
  type MinionUnit,
} from './minion-budget.ts'
import {
  attributionLine,
  comparisonCaseLabels,
  fitBreakdownLine,
  rankingObjectiveLabel,
  type compareMinionOptions,
} from './minion-comparison.ts'
import {
  bruteCoverageWarning,
  clericCoverageWarning,
  minionActionSummary,
  ravenousSwarmCoverageWarning,
  rhoaCoverageWarning,
  spectreCoverageWarnings,
  stormCoverageWarning,
  wolfCoverageWarning,
} from './minion-delivery.ts'
import {
  candidateAttributeUsage,
  candidateSkillInventoryUsage,
  candidateSupportInventoryUsage,
  defaultGemQuality,
  defaultProgressionStage,
  formatAttributeLimits,
  formatAttributeUsage,
  formatAttributeUsageDetail,
  formatProgressionStageSummary,
  formatSkillGemAssignments,
  formatSkillInventory,
  formatSkillInventoryUsage,
  formatSupportInventory,
  formatSupportInventoryUsage,
  matchesProgressionStagePreset,
  reservationEfficiency,
  reservationSummary,
  searchConstraintSummary,
  skillGemBudgetSummary,
  supportGemBudgetSummary,
  supportSocketSummary,
} from './minion-planning.ts'
import { compareCodeUnits, totalSupportGems } from './minion-search.ts'
import {
  collectTraceSources,
  traceLineup,
  traceNumber,
  traceSections,
  traceSourceKey,
  type TraceSection,
  type TraceSource,
  type TraceSourceKind,
} from './minion-trace.ts'
import { monsterRarities, monsterTableLevelRange, type MonsterRarity } from './monster-tables.ts'
import {
  formatPresetRank,
  stabilityDisclaimer,
  type RankingStabilitySummary,
} from './ranking-stability.ts'
import {
  formatUniqueItemsSummary,
  getUniqueItem,
  type UniqueItemEntry,
} from './unique-items.ts'

export type SuperCopyComparison = ReturnType<typeof compareMinionOptions>

export interface SuperCopyInput {
  result: SuperCopyComparison
  rowIndex: number
  shareUrl?: string | null
  appCommit?: string
  rareKillThresholdSeconds?: number
  holdThresholdSeconds?: number
  inspectedAreaLevel?: number
  stability?: RankingStabilitySummary
}

export const REFERENCES_URL = `${REPO_URL}/blob/main/REFERENCES.md`
export const PINNED_MONSTER_PATCH = '1.0.0.1'

const wholeFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const twoDecimalFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const fixedTwoFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fourDecimalFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 })
const exactInputFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 })
const scorePrecisionDigits = (gap: number) => {
  const abs = Math.abs(gap)
  if (abs === 0 || abs >= 0.01) return 2
  return Math.min(15, Math.max(2, Math.ceil(-Math.log10(abs)) + 1))
}
const formatFixedDigits = (value: number, digits: number) =>
  new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
const formatFullScore = (value: number) => String(value)

const packFormationNames: Record<keyof typeof packFormationLabels, string> = {
  ideal: 'Ideal',
  compact: 'Compact',
  spread: 'Spread',
}

const encounterLabels: Record<DamageMetric, string> = {
  averageDps: 'Average DPS (Boss/pack average)',
  singleTarget: 'Boss DPS (singleTarget)',
  multipleMobs: 'Pack DPS (multipleMobs)',
}

const rarityLabels: Record<MonsterRarity, string> = {
  normal: 'Normal (1×)',
  magic: 'Magic (2.48×)',
  rare: 'Rare (8×)',
  unique: 'Generic Unique (29×)',
}

const sourceGroupTitles: readonly { kind: TraceSourceKind; heading: string }[] = [
  { kind: 'Imported', heading: 'Imported / Pinned Game Data' },
  { kind: '1.0 note', heading: 'Official Patch Notes' },
  { kind: 'Your input', heading: 'Your Inputs' },
  { kind: 'Assumption', heading: 'Modeling Assumptions' },
]

const spectreEstimateDetail = 'Spell damage uses 1.0 Summon Spectre ×1.25 without the pre-1.0 attack ratio. Attack Spectres keep pinned 1.0 actor tables and estimated attack scaling. Vaal Guard (32), Plague Harvester (60) and Forgotten Stag (65) use GhazzyTV 1.0 creator-observation Spirit defaults (2026-12-13, base vs build-reduced unknown), while other Spectres keep pre-1.0 costs.'
const automaticAttacksScopeNote = "Scores count only the minions' own automatic attacks. Command skills you trigger are not included."

export function defaultAppCommit(): string {
  try {
    if (typeof __APP_COMMIT__ === 'string' && __APP_COMMIT__.trim()) {
      return __APP_COMMIT__.trim()
    }
  } catch {
    // Node unit tests run without Vite define replacements.
  }
  return 'dev'
}

function formatPercentValue(fraction: number): string {
  return `${twoDecimalFormat.format(100 * fraction)}%`
}

function formatRange(min: number, max: number): string {
  return min === max ? wholeFormat.format(min) : `${wholeFormat.format(min)}–${wholeFormat.format(max)}`
}

function formatSignedNumber(delta: number, formatter: Intl.NumberFormat = twoDecimalFormat): string {
  if (Object.is(delta, -0) || delta === 0) return '0'
  return `${delta > 0 ? '+' : '−'}${formatter.format(Math.abs(delta))}`
}

function formatSignedScoreDelta(delta: number): string {
  if (Object.is(delta, -0) || delta === 0) return '0.00'
  const abs = Math.abs(delta)
  const sign = delta > 0 ? '+' : '−'
  const digits = scorePrecisionDigits(abs)
  return `${sign}${formatFixedDigits(abs, digits)}`
}

function formatPercentDelta(current: number, baseline: number): string {
  if (baseline === 0) {
    if (current === 0) return '0%'
    return 'from 0'
  }
  const pct = ((current - baseline) / Math.abs(baseline)) * 100
  return `${formatSignedNumber(pct, twoDecimalFormat)}%`
}

function formatFreezeSeconds(seconds: number | null | undefined): string {
  return seconds == null ? 'No modeled buildup' : `${twoDecimalFormat.format(seconds)}s`
}

function formatUnitLevel(unit: MinionUnit): string {
  if (unit.effective_level == null) return 'unknown'
  const effective = effectiveGemLevelWithSupports(unit.effective_level, unit.supports)
  if (!hasMinionMastery(unit.supports)) return String(effective)
  return effective > unit.effective_level
    ? `${effective} (base ${unit.effective_level} + 1 from Minion Mastery)`
    : `${effective} (Minion Mastery capped at Lv ${maxEffectiveGemLevel})`
}

function actorCountNote(unit: MinionUnit): string {
  if (!unit.actors_per_count) return ''
  const noun = unit.damage_profile === 'wolf_pack'
    ? 'wolves'
    : unit.damage_profile === 'hound'
      ? 'hounds'
      : unit.damage_profile === 'ravenous_swarm'
        ? 'swarms'
        : 'minions'
  return ` (${minionActorCount(unit)} ${noun})`
}

function formatPowerShort(power: PowerLevelSummary): string {
  if (power.powerAreaLevel !== null) {
    return `L${power.powerAreaLevel}${power.reachesCap ? '+' : ''} (${formatPowerLimiter(power)})`
  }
  if (!power.offence.hasDamage || !power.holding.hasCapacity) return 'none'
  return `below L1 (${formatPowerLimiter(power)})`
}

function formatSourceLink(source: string): string {
  const trimmed = source.trim()
  if (/^https:\/\//.test(trimmed)) return `[Source](${trimmed})`
  if (!trimmed) return `[REFERENCES.md](${REFERENCES_URL})`
  return `${trimmed} ([REFERENCES.md](${REFERENCES_URL}))`
}

function renderTraceSections(
  sections: readonly TraceSection[],
  sourceNumbers: ReadonlyMap<string, number>,
  depth = 0,
): string[] {
  const out: string[] = []
  for (const section of sections) {
    const level = Math.min(6, 3 + depth)
    const headingPrefix = '#'.repeat(level)
    const headingText = section.summary ? `${section.title} — ${section.summary}` : section.title
    out.push(`${headingPrefix} ${headingText}`)
    for (const line of section.lines) {
      const tags = (line.sources ?? [])
        .map(source => {
          const id = sourceNumbers.get(traceSourceKey(source))
          return id !== undefined ? `[${source.kind} #${id}]` : `[${source.kind}]`
        })
        .join(' ')
      out.push(`- **${line.label}**: ${line.value}${tags ? ` ${tags}` : ''}`)
    }
    if (section.sections?.length) {
      out.push('')
      out.push(...renderTraceSections(section.sections, sourceNumbers, depth + 1))
    }
    out.push('')
  }
  return out
}

function describeSceptreSetup(result: SuperCopyComparison): string {
  const { freeWarriorsFromSceptre, disciplineLevel, extraShield } = result.snapshot.resources
  const freeWarriors = freeWarriorsFromSceptre.value ?? 0
  const parts: string[] = []
  if (freeWarriors > 0) {
    parts.push(`Rattling Sceptre (${freeWarriors} free Skeletal ${freeWarriors === 1 ? 'Warrior' : 'Warriors'})`)
  } else if (disciplineLevel !== null) {
    parts.push(`Stoic Sceptre (Discipline Lv ${disciplineLevel}, +${wholeFormat.format(extraShield)} ES, 0 Spirit)`)
  } else {
    parts.push('Other / no sceptre (0 free Warriors, Discipline off)')
  }
  if (freeWarriors > 0 && disciplineLevel !== null) {
    parts.push(`Discipline Lv ${disciplineLevel} (+${wholeFormat.format(extraShield)} ES, 0 Spirit)`)
  }
  return parts.join(' · ')
}

function describeProgressionStage(result: SuperCopyComparison): string {
  const { stage, spirit, freeWarriorsFromSceptre, disciplineLevel, gemLevelBonus, uniques } = result.snapshot.resources
  const currentInputs = {
    effective_level: result.commonGemLevel,
    gem_level_bonus: gemLevelBonus,
    spirit: spirit.value ?? undefined,
    free_warriors_from_sceptre: freeWarriorsFromSceptre.value ?? undefined,
    discipline_level: disciplineLevel ?? undefined,
    uniques,
  }
  if (stage !== null) {
    const customized = !matchesProgressionStagePreset(stage, currentInputs)
    return `${formatProgressionStageSummary(stage, customized)} — editable starting assumption only, never applied as a hidden modifier`
  }
  if (matchesProgressionStagePreset(defaultProgressionStage, currentInputs)) {
    return `${formatProgressionStageSummary(defaultProgressionStage, false)} — default editable starting assumption only, never applied as a hidden modifier`
  }
  return 'Custom / none specified (editable inputs directly)'
}

function describeAscendancy(result: SuperCopyComparison): string[] {
  const asc = result.snapshot.resources.ascendancy
  if (!asc) return ['- **Ascendancy**: Not ascended yet (None)']
  const meta = getAscendancyMeta(asc.class)
  if (meta.modelingStatus !== 'modeled') {
    return [
      `- **Ascendancy**: ${meta.label} (${meta.baseClassLabel})`,
      `- **Ascendancy model status**: ${meta.notice}`,
    ]
  }
  const classLabel = ascendancyClassLabels[asc.class]
  const scored = formatAscendancyScoredSummary(asc.config)
  const unscored = unscoredAscendancyNotes(asc.config)
  const lines = [
    `- **Ascendancy**: ${classLabel} (${formatAscendancySummary(asc.config)})`,
    `- **Ascendancy scored nodes**: ${scored || 'None'}`,
    `- **Ascendancy unscored nodes**: ${unscored.length ? unscored.join(' · ') : 'None'}`,
  ]
  if (asc.class === 'lich') {
    const cfg = asc.config as LichAscendancyOverrides
    const uptime = cfg.necromantic_conduit_uptime ?? 0
    const maxMana = cfg.max_mana ?? 0
    lines.push(`- **Lich parameters**: Necromantic Conduit uptime ${formatPercentValue(uptime)} · Maximum Mana ${wholeFormat.format(maxMana)}`)
  }
  return lines
}

function buildWhyItBeatLines(
  result: SuperCopyComparison,
  rowIndex: number,
  rank: number,
  power: PowerLevelSummary,
  rareKillThresholdSeconds: number,
  holdThresholdSeconds: number,
): string[] {
  const row = result.rows[rowIndex]
  const nextRow = result.rows[rowIndex + 1] ?? null
  const lines: string[] = [
    'This section explains the exact ranking gap against the next lineup in Score order, including weighted Priority contributions, raw metric differences, and lineup changes.',
    '',
  ]

  if (!nextRow) {
    lines.push(`This is the last ranked lineup (#${rank} of ${result.rows.length}) returned by this search, so there is no lower-ranked lineup to compare against.`)
    return lines
  }

  const nextRank = rank + 1
  const nextCandidate = nextRow.candidate
  const nextCode = armyCode(nextCandidate.units)
  const nextComposition = nextCandidate.units
    .map(u => `${u.count} × ${u.name}${actorCountNote(u)} (Lv ${formatUnitLevel(u)})`)
    .join(', ')
  const objective = result.objective ?? defaultRankingObjective
  const weights = rankingObjectiveWeights(objective)
  const scoreGap = row.fitScore - nextRow.fitScore

  lines.push(`- **Next ranked lineup**: #${nextRank} (${nextCode}) — ${nextComposition}`)

  if (scoreGap > 0) {
    const digits = scorePrecisionDigits(scoreGap)
    lines.push(`- **Score gap**: ${formatSignedScoreDelta(scoreGap)} points (${formatFixedDigits(row.fitScore, digits)} vs ${formatFixedDigits(nextRow.fitScore, digits)})`)
  } else {
    const rowSupports = totalSupportGems(row.candidate)
    const nextSupports = totalSupportGems(nextCandidate)
    const tiedScoreText = formatFullScore(row.fitScore)
    if (row.protectionScore !== nextRow.protectionScore) {
      const protDiff = row.protectionScore - nextRow.protectionScore
      const protDigits = scorePrecisionDigits(protDiff)
      lines.push(`- **Score gap (tie-break)**: Exact Score tie at ${tiedScoreText} — won tie-break on higher protectionScore (${formatFixedDigits(row.protectionScore, protDigits)} vs ${formatFixedDigits(nextRow.protectionScore, protDigits)}, ${formatSignedScoreDelta(protDiff)})`)
    } else if (rowSupports !== nextSupports) {
      lines.push(`- **Score gap (tie-break)**: Exact Score tie at ${tiedScoreText} and equal protectionScore (${formatFullScore(row.protectionScore)}) — won tie-break on fewer support gems (${rowSupports} vs ${nextSupports})`)
    } else {
      const idCmp = compareCodeUnits(row.candidate.id, nextCandidate.id)
      lines.push(`- **Score gap (tie-break)**: Exact Score tie at ${tiedScoreText}, equal protectionScore (${formatFullScore(row.protectionScore)}), and equal support gems (${rowSupports}) — won tie-break on canonical candidate ID (${idCmp <= 0 ? `"${row.candidate.id}" before "${nextCandidate.id}"` : `"${row.candidate.id}" vs "${nextCandidate.id}"`})`)
    }
  }

  const components = [
    {
      label: 'DPS',
      weight: weights.damage,
      rawDelta: row.dpsScore - nextRow.dpsScore,
      weightedDelta: weights.damage * (row.dpsScore - nextRow.dpsScore),
      current: row.dpsScore,
      next: nextRow.dpsScore,
    },
    {
      label: 'Durability',
      weight: weights.durability,
      rawDelta: row.durabilityScore - nextRow.durabilityScore,
      weightedDelta: weights.durability * (row.durabilityScore - nextRow.durabilityScore),
      current: row.durabilityScore,
      next: nextRow.durabilityScore,
    },
    {
      label: 'Control',
      weight: weights.timelyControl,
      rawDelta: row.controlScore - nextRow.controlScore,
      weightedDelta: weights.timelyControl * (row.controlScore - nextRow.controlScore),
      current: row.controlScore,
      next: nextRow.controlScore,
    },
  ]

  const activeDrivers = [...components]
    .filter(c => c.weight > 0 && Math.abs(c.weightedDelta) > 1e-12)
    .sort((a, b) => Math.abs(b.weightedDelta) - Math.abs(a.weightedDelta))

  if (activeDrivers.length) {
    const topSummary = activeDrivers
      .map(c => `${c.label} ${formatSignedScoreDelta(c.weightedDelta)}`)
      .join(', ')
    lines.push(`- **Top differing factors (${weights.label} Priority)**: ${topSummary}`)
  }

  lines.push('')
  lines.push('### Weighted Score Component Deltas')
  for (const c of components) {
    const weightPct = `${Math.round(c.weight * 100)}%`
    if (c.weight === 0) {
      lines.push(`- **${c.label}**: ${traceNumber(c.current)} vs ${traceNumber(c.next)} (${formatSignedScoreDelta(c.rawDelta)} raw, 0% weight under ${weights.label} Priority)`)
    } else {
      lines.push(`- **${c.label} (${weightPct} weight)**: ${traceNumber(c.current)} vs ${traceNumber(c.next)} (${formatSignedScoreDelta(c.rawDelta)} × ${weightPct} = ${formatSignedScoreDelta(c.weightedDelta)} weighted points)`)
    }
  }

  const nextPower = summarizePowerLevel(
    {
      units: nextCandidate.units,
      assumptions: result.assumptions,
      extraShield: result.snapshot.resources.extraShield,
    },
    { rareKillThresholdSeconds, holdThresholdSeconds },
    nextRow.capacity.available,
  )

  const curDmg = row.candidate.metrics.damage
  const nxtDmg = nextCandidate.metrics.damage
  const bossFreezeCur = row.freezeControl.singleTarget.firstFreeze?.seconds ?? null
  const bossFreezeNxt = nextRow.freezeControl.singleTarget.firstFreeze?.seconds ?? null
  const packFreezeCur = row.freezeControl.multipleMobs.firstFreeze?.seconds ?? null
  const packFreezeNxt = nextRow.freezeControl.multipleMobs.firstFreeze?.seconds ?? null

  const freezeDiffText = (cur: number | null, nxt: number | null) => {
    if (cur === null && nxt === null) return 'Neither models Freeze buildup'
    if (cur !== null && nxt === null) return `${formatFreezeSeconds(cur)} vs none (gained Freeze)`
    if (cur === null && nxt !== null) return `None vs ${formatFreezeSeconds(nxt)} (lost Freeze)`
    const delta = cur! - nxt!
    if (Math.abs(delta) < 1e-9) return `${formatFreezeSeconds(cur)} vs ${formatFreezeSeconds(nxt)} (same)`
    return `${formatFreezeSeconds(cur)} vs ${formatFreezeSeconds(nxt)} (${twoDecimalFormat.format(Math.abs(delta))}s ${delta < 0 ? 'faster' : 'slower'})`
  }

  lines.push('')
  lines.push('### Raw Metric Deltas')
  lines.push(`- **Boss DPS**: ${traceNumber(curDmg.singleTarget)} vs ${traceNumber(nxtDmg.singleTarget)} (${formatSignedNumber(curDmg.singleTarget - nxtDmg.singleTarget)}, ${formatPercentDelta(curDmg.singleTarget, nxtDmg.singleTarget)})`)
  lines.push(`- **Pack DPS**: ${traceNumber(curDmg.multipleMobs)} vs ${traceNumber(nxtDmg.multipleMobs)} (${formatSignedNumber(curDmg.multipleMobs - nxtDmg.multipleMobs)}, ${formatPercentDelta(curDmg.multipleMobs, nxtDmg.multipleMobs)})`)
  lines.push(`- **Average DPS**: ${traceNumber(curDmg.averageDps)} vs ${traceNumber(nxtDmg.averageDps)} (${formatSignedNumber(curDmg.averageDps - nxtDmg.averageDps)}, ${formatPercentDelta(curDmg.averageDps, nxtDmg.averageDps)})`)
  lines.push(`- **Available minion HP pool**: ${traceNumber(row.capacity.available)} vs ${traceNumber(nextRow.capacity.available)} (${formatSignedNumber(row.capacity.available - nextRow.capacity.available)}, ${formatPercentDelta(row.capacity.available, nextRow.capacity.available)})`)
  lines.push(`- **First Freeze (boss)**: ${freezeDiffText(bossFreezeCur, bossFreezeNxt)}`)
  lines.push(`- **First Freeze (pack)**: ${freezeDiffText(packFreezeCur, packFreezeNxt)}`)
  lines.push(`- **Absolute Power ceiling**: ${formatPowerShort(power)} vs ${formatPowerShort(nextPower)}`)
  lines.push(`- **Spirit used**: ${formatRange(row.candidate.resources.spirit.min, row.candidate.resources.spirit.max)} vs ${formatRange(nextCandidate.resources.spirit.min, nextCandidate.resources.spirit.max)} (${formatSignedNumber(row.candidate.resources.spirit.max - nextCandidate.resources.spirit.max, wholeFormat)} max Spirit)`)

  lines.push('')
  lines.push('### Lineup & Support Differences')
  const groupName = (id: string) => result.snapshot.groups.find(g => g.id === id)?.skill.name ?? id
  const curByGroup = new Map(row.candidate.allocations.map(a => [a.group, a]))
  const nxtByGroup = new Map(nextCandidate.allocations.map(a => [a.group, a]))
  const allGroups = [...new Set([...curByGroup.keys(), ...nxtByGroup.keys()])]
  const diffs: string[] = []
  for (const id of allGroups) {
    const cur = curByGroup.get(id)
    const nxt = nxtByGroup.get(id)
    const name = groupName(id)
    if (cur && !nxt) {
      diffs.push(`- **Added ${name}**: ${cur.count} × ${name} (supports: ${cur.supports.length ? cur.supports.join(', ') : 'none'})`)
    } else if (!cur && nxt) {
      diffs.push(`- **Removed ${name}**: #${nextRank} had ${nxt.count} × ${name} (supports: ${nxt.supports.length ? nxt.supports.join(', ') : 'none'})`)
    } else if (cur && nxt) {
      const parts: string[] = []
      if (cur.count !== nxt.count) {
        parts.push(`count ${cur.count} vs ${nxt.count} (${formatSignedNumber(cur.count - nxt.count, wholeFormat)})`)
      }
      const addedSupports = cur.supports.filter(s => !nxt.supports.includes(s))
      const removedSupports = nxt.supports.filter(s => !cur.supports.includes(s))
      if (addedSupports.length) parts.push(`added supports: ${addedSupports.join(', ')}`)
      if (removedSupports.length) parts.push(`dropped supports: ${removedSupports.join(', ')}`)
      if (cur.skillGemLevel !== nxt.skillGemLevel) {
        parts.push(`skill gem level ${cur.skillGemLevel ?? 'auto'} vs ${nxt.skillGemLevel ?? 'auto'}`)
      }
      if (parts.length) {
        diffs.push(`- **Changed ${name}**: ${parts.join(' · ')}`)
      }
    }
  }
  if (diffs.length) {
    lines.push(...diffs)
  } else {
    lines.push('- Same minion counts and support gems (difference is scenario or tie-break only).')
  }

  return lines
}

export function buildSuperCopyMarkdown(input: SuperCopyInput): string {
  const { result, rowIndex } = input
  if (!Number.isSafeInteger(rowIndex) || rowIndex < 0 || rowIndex >= result.rows.length) {
    throw new Error(`Invalid rowIndex ${rowIndex} for ${result.rows.length} ranked rows`)
  }
  const row = result.rows[rowIndex]
  const candidate = row.candidate
  const rank = rowIndex + 1
  const code = armyCode(candidate.units)
  const snapshot = result.snapshot
  const assumptions = result.assumptions
  const objective = result.objective ?? defaultRankingObjective
  const weights = rankingObjectiveWeights(objective)
  const appCommit = (input.appCommit && input.appCommit.trim()) ? input.appCommit.trim() : defaultAppCommit()
  const rareSec = input.rareKillThresholdSeconds ?? defaultRareKillThresholdSeconds
  const holdSec = input.holdThresholdSeconds ?? defaultHoldThresholdSeconds

  // Reuse the exact scoring trace engine without recomputing formulas.
  const trace = traceLineup(result, candidate)
  const sections = traceSections(result, candidate, trace)
  const traceSources = collectTraceSources(sections)
  const sourceNumbers = new Map(traceSources.map(entry => [entry.key, entry.index]))

  const rawBaseAreaLevel = result.target.level ?? assumptions.enemy_level ?? 12
  const baseAreaLevel = Number.isSafeInteger(rawBaseAreaLevel)
    && rawBaseAreaLevel >= monsterTableLevelRange[0]
    && rawBaseAreaLevel <= monsterTableLevelRange[1]
    ? rawBaseAreaLevel
    : 12
  const rawInspected = input.inspectedAreaLevel
  const activeAreaLevel = rawInspected !== undefined
    && Number.isSafeInteger(rawInspected)
    && rawInspected >= monsterTableLevelRange[0]
    && rawInspected <= monsterTableLevelRange[1]
    ? rawInspected
    : baseAreaLevel
  const customTargetArmour = result.target.armourSource === 'supplied' ? assumptions.enemy_armour : undefined
  const areaPower = estimateAreaPower({
    units: candidate.units,
    assumptions,
    extraShield: snapshot.resources.extraShield,
    overrideArmour: customTargetArmour,
    baseLevel: baseAreaLevel,
    minLevel: Math.min(baseAreaLevel, activeAreaLevel),
    maxLevel: Math.max(baseAreaLevel, activeAreaLevel),
    rareKillThresholdSeconds: rareSec,
    holdThresholdSeconds: holdSec,
  })
  const areaRow = areaPower.rows.find(entry => entry.level === activeAreaLevel) ?? areaPower.rows[0]
  const areaCadence = estimateAreaCadence(
    {
      units: candidate.units,
      assumptions,
      extraShield: snapshot.resources.extraShield,
      overrideArmour: activeAreaLevel === baseAreaLevel ? customTargetArmour : undefined,
    },
    activeAreaLevel,
  )

  const sockets = supportSocketSummary(snapshot)
  const skillInventoryUsage = candidateSkillInventoryUsage(snapshot, candidate.allocations)
  const supportInventoryUsage = candidateSupportInventoryUsage(snapshot, candidate.allocations)
  const attributeUsage = candidateAttributeUsage(snapshot, candidate.allocations)
  const commonQuality = snapshot.groups[0]?.inputs.quality.value ?? defaultGemQuality
  const activeSceptreMods = assumptions.sceptre_mods ?? snapshot.resources.sceptreMods
  const activeMapMods = normalizeMapModifiers(assumptions.map_mods ?? snapshot.resources.mapMods ?? undefined)
  const mapModsSummary = formatMapModifiersSummary(activeMapMods)
  const mapLifeMult = mapLifeMultiplier(activeMapMods)
  const mapIncomingMult = mapIncomingDpsMultiplier(activeMapMods)
  const mapCritMult = effectiveMapCritMultiplier(2, activeMapMods)
  const totalSpirit = snapshot.resources.spirit.value ?? 0
  const spiritUsedText = `${formatRange(candidate.resources.spirit.min, candidate.resources.spirit.max)} / ${wholeFormat.format(totalSpirit)} Spirit (${wholeFormat.format(candidate.resources.spirit.remaining)} spare)`
  const abUptime = assumptions.armour_break_uptime
  const abHorizon = assumptions.armour_break_horizon_seconds ?? defaultArmourBreakHorizonSeconds
  const rageMode = assumptions.rage_mode ?? defaultRageMode
  const iceArmourUptime = assumptions.ice_armour_uptime ?? 0
  const packFormationKey = (assumptions.pack_formation ?? 'ideal') as keyof typeof packFormationLabels
  const packFormationText = packFormationNames[packFormationKey] ?? String(assumptions.pack_formation ?? 'ideal')
  const catalogPatch = snapshot.catalog.source.game_patch
  const pobCommit = snapshot.catalog.source.commit.slice(0, 8)
  const shareUrlText = input.shareUrl && input.shareUrl.trim() ? input.shareUrl.trim() : 'Not available (offline or CLI call)'

  const lines: string[] = []

  // Top title
  lines.push(`# Summoner of Exile — Lineup #${rank} (${code})`)
  lines.push('')
  lines.push('Self-contained calculation report for independent verification. Every number below comes directly from the scoring engine, calculation trace, and pinned game-data tables that ranked this lineup.')
  lines.push('')

  // Section 1: Header & Inputs
  lines.push('## 1. Header & Inputs')
  lines.push('')
  lines.push('This section lists the exact build version, share link, resource budget, active assumptions, target defenses, and selected minion groups used to evaluate this lineup.')
  lines.push('')
  lines.push('### Version & Share Link')
  lines.push(`- **Build version**: site commit \`${appCommit}\` · pinned game patch \`${PINNED_MONSTER_PATCH}\` (catalog \`${catalogPatch}\`) · PoB2 commit \`${pobCommit}\``)
  lines.push(`- **Share link**: ${shareUrlText}`)
  lines.push(`- **Evidence index**: [REFERENCES.md](${REFERENCES_URL})`)
  lines.push('')
  lines.push('### Ranking Setup')
  lines.push(`- **Priority**: ${rankingObjectiveLabel(objective)} (DPS ${formatPercentValue(weights.damage)} · Durability ${formatPercentValue(weights.durability)} · Control ${formatPercentValue(weights.timelyControl)})`)
  lines.push(`- **Encounter metric**: ${encounterLabels[result.metric]}`)
  lines.push(`- **Sensitivity case**: ${comparisonCaseLabels[result.case]} (\`${result.case}\`)`)
  lines.push(`- **Support variants**: ${result.includeSupportVariants ? 'Included' : 'Best support set per composition'}`)
  lines.push('')
  lines.push('### Spirit, Sceptre & Ascendancy')
  lines.push(`- **Starting stage assumption**: ${describeProgressionStage(result)}`)
  lines.push(`- **Spirit budget**: ${spiritUsedText} (input kind: ${snapshot.resources.spirit.kind})`)
  lines.push(`- **Reservation efficiency**: ${reservationSummary(snapshot).join(' · ')}`)
  lines.push(`- **Sceptre setup**: ${describeSceptreSetup(result)}`)
  lines.push(`- **Sceptre ally/minion mods**: ${activeSceptreMods ? formatSceptreMods(activeSceptreMods) : 'None'}`)
  const equippedUniques = (snapshot.resources.uniques ?? [])
    .map(id => getUniqueItem(id))
    .filter((u): u is UniqueItemEntry => u !== undefined)
  if (equippedUniques.length) {
    lines.push(`- **Unique items (preset provenance)**: ${formatUniqueItemsSummary(snapshot.resources.uniques)} — conservative rolled-range midpoints applied directly to editable inputs above, never double-counted`)
  }
  lines.push(...describeAscendancy(result))
  lines.push(`- **Loyal Pack**: ${snapshot.resources.loyalPack ? 'Enabled (+2 Infernal Hounds, 3 total sharing one skill setup at 0 Spirit)' : 'Off'}`)
  lines.push('')
  lines.push('### Gems, Sockets & Constraints')
  lines.push(`- **Gem levels & quality**: Gem level ${result.commonGemLevel} · + Minion skill levels +${result.gemLevelBonus} · Common quality ${commonQuality}%`)
  const perSkillSocketOverrides = sockets.mixed
    ? snapshot.groups
        .filter(g => g.inputs.supportSockets.value !== null)
        .map(g => `${g.skill.name}: ${g.inputs.supportSockets.value}`)
        .join(', ')
    : ''
  lines.push(`- **Support sockets**: ${sockets.mixed ? `${sockets.min}–${sockets.max} per skill (${perSkillSocketOverrides})` : `${sockets.max} per active skill`} · Require full support sets: ${snapshot.resources.requireFullSupports ? 'Yes' : 'No'}`)
  lines.push(`- **Skill gems by level**: ${snapshot.resources.skillGemsByLevel ? formatSkillInventory(snapshot.resources.skillGemsByLevel) : 'Unconstrained (uses Gem level)'}${skillInventoryUsage ? ` (used: ${formatSkillInventoryUsage(skillInventoryUsage)}${skillInventoryUsage.assignments.length ? ` · ${formatSkillGemAssignments(skillInventoryUsage)}` : ''})` : ''}`)
  if (skillGemBudgetSummary(snapshot)) {
    lines.push(`- **Skill gem budget rule**: ${skillGemBudgetSummary(snapshot)}`)
  }
  lines.push(`- **Support gems by level / limit**: ${snapshot.resources.supportGemsByLevel ? formatSupportInventory(snapshot.resources.supportGemsByLevel) : snapshot.resources.maxSupportGems !== null ? `Max ${snapshot.resources.maxSupportGems} filled support gems` : 'Unconstrained'}${supportInventoryUsage ? ` (used: ${formatSupportInventoryUsage(supportInventoryUsage)})` : ''} · ${supportGemBudgetSummary(snapshot)}`)
  lines.push(`- **Support attribute limits**: ${snapshot.resources.attributeLimits ? formatAttributeLimits(snapshot.resources.attributeLimits) : 'Unconstrained'}${attributeUsage ? ` (used: ${formatAttributeUsage(attributeUsage)} · ${formatAttributeUsageDetail(attributeUsage)})` : ''}`)
  const enabledPoolNames = snapshot.groups
    .filter(g => g.eligible && g.inputs.summoned.value !== false && (g.inputs.summoned.value === true || g.skill.grant !== 'ascendancy'))
    .map(g => g.skill.name)
  const disabledPoolNames = snapshot.groups
    .filter(g => g.eligible && !enabledPoolNames.includes(g.skill.name))
    .map(g => g.skill.name)
  const lockedPoolNames = snapshot.groups
    .filter(g => !g.eligible)
    .map(g => g.skill.name)
  lines.push(`- **Minion pool**: Enabled (${enabledPoolNames.length}): ${enabledPoolNames.length ? enabledPoolNames.join(', ') : 'None'}${disabledPoolNames.length ? ` · Disabled (${disabledPoolNames.length}): ${disabledPoolNames.join(', ')}` : ''}${lockedPoolNames.length ? ` · Locked/unavailable (${lockedPoolNames.length}): ${lockedPoolNames.join(', ')}` : ''}`)
  lines.push(`- **Search constraints**: ${searchConstraintSummary(snapshot) ?? 'None (no pinned minions or excluded supports)'}`)
  lines.push('')
  lines.push('### Target, Combat & Area Power Settings')
  lines.push(`- **Target enemy**: ${result.target.name} · Enemy level ${result.target.level ?? 'unknown'} (${result.target.levelSource})`)
  if (result.target.bossPreset) {
    const bp = result.target.bossPreset
    const varietyTag = bp.varietyRow !== null ? `monster variety row ${bp.varietyRow} (${bp.varietyId})` : bp.name
    lines.push(`- **Endgame boss preset (1.0.0.1)**: ${bp.name} (\`${bp.id}\`) · ${varietyTag} · Base Life ${wholeFormat.format(bp.life)} (29× Unique × ${bp.lifeMultiplierPct}%) · Armour ${wholeFormat.format(bp.armour)} (+${bp.armourBonusPct}%) · Freeze Poise ${wholeFormat.format(bp.freezeThreshold)} (6× Unique × ${bp.poiseMultiplierPct}%) · Baseline boss DPS ${twoDecimalFormat.format(bp.baselineBossDps)} (low-confidence 0.65× Unique × ${bp.damageMultiplierPct}%)`)
    lines.push(`- **Boss preset provenance & limits**: ${bp.sourceNote} ${bp.unmodeledNote}`)
  }
  lines.push(`- **Enemy Armour**: ${exactInputFormat.format(assumptions.enemy_armour ?? 0)} (${result.target.armourSource === 'supplied' ? 'user override' : result.target.armourSource})`)
  const effColdRes = effectiveMapElementalResistance(assumptions.enemy_cold_resistance ?? 0, activeMapMods)
  const effFireRes = effectiveMapElementalResistance(assumptions.enemy_fire_resistance ?? 0, activeMapMods)
  const effLightningRes = effectiveMapElementalResistance(assumptions.enemy_lightning_resistance ?? 0, activeMapMods)
  const mapResSuffix = activeMapMods?.monster_elemental_resistance_pct
    ? ` (includes +${exactInputFormat.format(activeMapMods.monster_elemental_resistance_pct)}% map mod, 75% base monster cap)`
    : ''
  lines.push(`- **Enemy Resistances**: Cold ${effColdRes}% · Fire ${effFireRes}% · Lightning ${effLightningRes}% · Chaos ${assumptions.enemy_chaos_resistance ?? 0}%${mapResSuffix}`)
  const mapModDetails = activeMapMods
    ? [
        ...(mapLifeMult > 1 ? [`Life ×${twoDecimalFormat.format(mapLifeMult)}`] : []),
        ...(activeMapMods.monster_ailment_threshold_pct ? [`Ailment Threshold ×${twoDecimalFormat.format(1 + activeMapMods.monster_ailment_threshold_pct / 100)}`] : []),
        ...(activeMapMods.monster_reduced_extra_crit_pct ? [`Crit multiplier ×${twoDecimalFormat.format(mapCritMult)}`] : []),
        ...(mapIncomingMult > 1 ? [`Incoming monster DPS ×${twoDecimalFormat.format(mapIncomingMult)}`] : []),
      ]
    : []
  lines.push(`- **Map modifiers**: ${mapModsSummary ? `${mapModsSummary}${mapModDetails.length ? ` (${mapModDetails.join(' · ')})` : ''}` : 'None'}`)
  lines.push(`- **Enemy Life**: ${assumptions.enemy_life !== undefined ? `${exactInputFormat.format(assumptions.enemy_life)}${mapLifeMult > 1 ? ` (${exactInputFormat.format(assumptions.enemy_life * mapLifeMult)} after ×${twoDecimalFormat.format(mapLifeMult)} map Life)` : ''}` : 'Not set (kill-before-Freeze unmodeled)'}`)
  lines.push(`- **Freeze thresholds & window**: ${freezeThresholdSummary(assumptions)} · Declared window ${assumptions.freeze_window ?? defaultFreezeWindow}s`)
  lines.push(`- **Combat uptimes**: Melee ${formatPercentValue(assumptions.warrior_attack_uptime)} · Ranged ${formatPercentValue(assumptions.ranged_firing_uptime ?? 1)} · Lightning Wraith firing ${formatPercentValue(assumptions.lightning_firing_uptime ?? 1)} · Assumed Shock ${formatPercentValue(assumptions.shock_uptime)} · Firing basis: ${assumptions.uptime_basis === 'encounter' ? 'whole encounter' : 'conditional on ability to act'}`)
  if (assumptions.added_attack_cold && (assumptions.added_attack_cold[0] > 0 || assumptions.added_attack_cold[1] > 0)) {
    lines.push(`- **Added Cold damage to Attacks**: ${exactInputFormat.format(assumptions.added_attack_cold[0])}–${exactInputFormat.format(assumptions.added_attack_cold[1])} Cold`)
  }
  lines.push(`- **Fight horizon (Armour Break & Rage)**: ${abHorizon}s`)
  lines.push(`- **Armour Break mode**: ${abUptime !== undefined ? `Manual override (${formatPercentValue(abUptime)} uptime)` : `Derived over ${abHorizon}s fight horizon`}`)
  lines.push(`- **Rage mode**: ${rageMode === 'steady' ? 'Steady-state 30 Rage (optional toggle, ×1.30 more Attack Damage from hit 1 and on First Freeze)' : `Ramped over ${abHorizon}s fight horizon (default, 0 Rage on hit 1, per-actor pools, 0.5 s ICD, 4 s delay / 5 Rage/s decay, subsequent hits benefit, uniform hit spacing and fresh-pull start assumed)`}`)
  lines.push(`- **Opt-in Ice Armour**: ${iceArmourUptime > 0 ? `${formatPercentValue(iceArmourUptime)} uptime (Durability only, 40% less Hit damage taken)` : 'Off (0%)'}`)
  lines.push(`- **Pack settings**: ${assumptions.pack_targets} targets · Formation: ${packFormationText} · ${packCoverageSummary(assumptions)}`)
  const inspectedNote = activeAreaLevel !== baseAreaLevel
    ? ` (inspected in Area Power drawer · target base level L${baseAreaLevel})`
    : result.target.level === null
      ? ' (fallback area level because target level is legacy/unknown)'
      : ''
  lines.push(`- **Area Power thresholds**: Rare kill target ≤ ${formatThresholdSeconds(rareSec)}s · Minion hold target ≥ ${formatThresholdSeconds(holdSec)}s · Evaluated area level L${activeAreaLevel}${inspectedNote}`)
  lines.push('')
  lines.push('### Selected Minion Groups')
  for (let i = 0; i < candidate.allocations.length; i++) {
    const alloc = candidate.allocations[i]
    const unit = candidate.units[i]
    const group = snapshot.groups.find(g => g.id === alloc.group)
    const eff = group ? reservationEfficiency(group.skill, snapshot.resources.reservationModifiers) : 0
    const presentPct = formatPercentValue(unit.presence?.present ?? 1)
    const actingPct = formatPercentValue(unit.presence?.acting ?? unit.presence?.present ?? 1)
    const gemNote = alloc.skillGemLevel !== undefined ? ` · Lv ${alloc.skillGemLevel} skill gem` : ''
    const supportsText = alloc.supports.length ? alloc.supports.join(', ') : 'None'
    const effNote = snapshot.resources.reservationModifiers.length > 1 ? ` · ${eff}% reservation efficiency` : ''
    lines.push(`- **${unit.count} × ${unit.name}${actorCountNote(unit)}**: effective level ${formatUnitLevel(unit)}${gemNote} · quality ${unit.quality ?? 0}% · present ${presentPct} · able to act ${actingPct}${effNote} · supports: ${supportsText}`)
    if (group) {
      lines.push(`  - Attribution: ${attributionLine(row, i, result.metric)}`)
      lines.push(`  - Action timing: ${minionActionSummary(group.skill, alloc.supports, activeSceptreMods ?? undefined)}`)
    }
  }
  lines.push('')

  // Section 2: Result Summary
  lines.push('## 2. Result Summary')
  lines.push('')
  lines.push('This section reports the exact headline numbers shown on the ranked card, including relative Score, DPS breakdown, Control and First Freeze, Durability pool, Armour Break, Muster, absolute Power ceilings, and active-area kill, hold, and discrete-hit cadence estimates.')
  lines.push('')
  lines.push(`- **Relative Score**: ${Math.round(row.fitScore * 10) / 10} / 100 (full precision: ${formatFullScore(trace.scores.fitScore)}) · ${fitBreakdownLine(row, objective)}`)
  const stabilityVerdict = input.stability && input.stability.testedPresets > 0 ? input.stability.rows[rowIndex] : undefined
  if (stabilityVerdict && input.stability) {
    if (rowIndex === 0) {
      lines.push(`- **Near-tie band**: ${twoDecimalFormat.format(input.stability.nearTieBand)} pts (derived median within-case margin shift across ${input.stability.testedPresets} distinct sensitivity presets)`)
    } else if (stabilityVerdict.isNearTie) {
      lines.push(`- **Near-tie verdict**: ${stabilityVerdict.nearTieLabel} — ${stabilityVerdict.nearTieReason} (gap ${twoDecimalFormat.format(stabilityVerdict.gapFromTop)} pts vs derived ${twoDecimalFormat.format(input.stability.nearTieBand)} pt band)`)
    } else {
      lines.push(`- **Near-tie verdict**: Not a near-tie (gap ${twoDecimalFormat.format(stabilityVerdict.gapFromTop)} pts vs derived ${twoDecimalFormat.format(input.stability.nearTieBand)} pt band across ${input.stability.testedPresets} distinct presets)`)
    }
    const presetBreakdown = stabilityVerdict.stability.presets
      .map(p => `${p.label}${p.isActive ? ' [active]' : ''}: ${formatPresetRank(p.rank)}`)
      .join(' · ')
    const compositionScopePrefix = stabilityVerdict.activeCompositionRank !== stabilityVerdict.activeRank
      ? `active variant #${stabilityVerdict.activeRank} of composition #${stabilityVerdict.activeCompositionRank} · `
      : ''
    lines.push(`- **Preset rank stability**: ${stabilityVerdict.stability.stabilityLabel} (${compositionScopePrefix}${presetBreakdown})`)
  }
  lines.push(`- **Search reference maxima**: Best ${encounterLabels[result.metric]} ${traceNumber(result.reference.damage)} · Best Available minion HP pool ${traceNumber(result.reference.durability)}`)
  lines.push(`- **Active DPS (${encounterLabels[result.metric]})**: ${traceNumber(trace.metrics.damage[result.metric])}`)
  lines.push(`- **DPS breakdown**: Boss DPS ${traceNumber(trace.metrics.damage.singleTarget)} · Pack DPS (${assumptions.pack_targets} targets) ${traceNumber(trace.metrics.damage.multipleMobs)} · Average DPS ${traceNumber(trace.metrics.damage.averageDps)} · Boss DPS before defenses & Shock ${traceNumber(row.rawDamage.singleTarget)}`)
  lines.push(`- **Control & First Freeze**: Control ${traceNumber(trace.scores.controlScore)} / 100 (boss ${traceNumber(trace.freeze.singleTarget.score)} · pack ${traceNumber(trace.freeze.multipleMobs.score)}) · Boss First Freeze ${formatFreezeSeconds(trace.freeze.singleTarget.firstFreeze?.seconds)} (window ${traceNumber(trace.freeze.singleTarget.window)}s) · Pack First Freeze ${formatFreezeSeconds(trace.freeze.multipleMobs.firstFreeze?.seconds)} (window ${traceNumber(trace.freeze.multipleMobs.window)}s)`)
  lines.push(`- **Durability & Minion HP Pool**: Durability ${traceNumber(trace.scores.durabilityScore)} / 100 · Raw HP pool ${traceNumber(row.capacity.raw)} · Available HP pool ${traceNumber(trace.metrics.durability)}${trace.iceArmour > 1 ? ` (includes Ice Armour ×${twoDecimalFormat.format(trace.iceArmour)})` : ''}`)
  if (trace.armourBreak.armourBreakPerSecond > 0) {
    const ab = trace.armourBreak
    const timeText = ab.timeToFullBreakSeconds === null
      ? '0 target Armour'
      : `breaks ${exactInputFormat.format(ab.enemyArmour)} Armour in ${traceNumber(ab.timeToFullBreakSeconds)}s`
    const modeText = ab.source === 'derived'
      ? `derived ${formatPercentValue(ab.uptime)} over ${ab.horizonSeconds}s horizon`
      : `manual ${formatPercentValue(ab.uptime)} uptime`
    lines.push(`- **Armour Break**: ${traceNumber(ab.armourBreakPerSecond)}/s (${timeText} at Rare/Unique 1x rate) · ${ab.active ? `Active: 0 Armour + 25% Physical hit damage taken (${modeText})` : `Inactive (${ab.enemyArmour <= 0 ? 'target Armour is 0' : modeText})`}`)
  }
  const rageSummaryParts = trace.units.flatMap(({ unit, hits }) => {
    const rage = hits.find(h => h.hit.trace?.rage)?.hit.trace?.rage
    if (!rage) return []
    if (rage.steadyState) {
      return [`${unit.name}: ${rage.label} ×${fourDecimalFormat.format(rage.damageMultiplier)} (steady-state ${traceNumber(rage.maxRage)} Rage, ${traceNumber(rage.ragePerHit)}/hit)`]
    }
    const capPart = rage.timeToMaxSeconds === null ? 'never caps (decay)' : `caps at ${traceNumber(rage.timeToMaxSeconds)}s`
    const flags = [
      ...(rage.decayActive ? ['decay active'] : []),
      ...(rage.icdLimited ? ['0.5s ICD active'] : []),
    ]
    return [`${unit.name}: ${rage.label} ×${fourDecimalFormat.format(rage.damageMultiplier)} (ramped avg ${traceNumber(rage.averageRage)}/${traceNumber(rage.maxRage)} Rage over ${traceNumber(rage.horizonSeconds)}s · ${traceNumber(rage.expectedHits)} hits/actor · ${capPart}${flags.length ? ` · ${flags.join(' · ')}` : ''})`]
  })
  if (rageSummaryParts.length) {
    lines.push(`- **Rage (${rageMode === 'steady' ? 'steady-state 30 Rage' : `ramped over ${abHorizon}s fight horizon`})**: ${rageSummaryParts.join(' · ')}`)
  }
  if (candidate.scenario.supportedGroups.length > 0) {
    const groupNames = candidate.scenario.supportedGroups.map(id => snapshot.groups.find(g => g.id === id)?.skill.name ?? id)
    lines.push(`- **Muster**: ×${twoDecimalFormat.format(candidate.scenario.multiplier)} (+${Math.round((candidate.scenario.multiplier - 1) * 100)}%) from ${candidate.scenario.revivingTypes.length} Undead reviving types (${candidate.scenario.revivingTypes.join(', ')}) supporting ${groupNames.join(', ')}`)
  } else {
    lines.push(`- **Muster**: Regular supports (×1.00, no Muster bonus · Undead reviving types in lineup: ${candidate.scenario.revivingTypes.length ? candidate.scenario.revivingTypes.join(', ') : 'none'})`)
  }
  lines.push(`- **Absolute Power level**: ${formatPowerHeadline(areaPower.powerLevel)} (${formatPowerLimiter(areaPower.powerLevel)}) · ${formatPowerCeilings(areaPower.powerLevel)} · thresholds: Rare ≤ ${formatThresholdSeconds(rareSec)}s, Hold ≥ ${formatThresholdSeconds(holdSec)}s`)
  if (result.target.bossPreset) {
    const bossEst = estimateBossEncounter({
      bossPreset: result.target.bossPreset,
      units: candidate.units,
      assumptions,
      extraShield: snapshot.resources.extraShield,
      armourSource: result.target.armourSource === 'supplied' ? 'supplied' : 'boss preset',
      precomputedHits: row.hitComponents,
      precomputedAvailableCapacity: row.capacity.available,
      precomputedArmourBreak: trace.armourBreak,
    })
    const bossBreakPart = bossEst.armourBreak.armourBreakPerSecond > 0 && bossEst.armourBreak.timeToFullBreakSeconds !== null
      ? ` · Armour Break ${traceNumber(bossEst.armourBreak.timeToFullBreakSeconds)}s vs ${exactInputFormat.format(bossEst.effectiveArmour)} Armour`
      : ''
    const bossMapPart = bossEst.mapLifeMultiplier > 1 || bossEst.mapIncomingDpsMultiplier > 1
      ? ` · Map multipliers: ${[...(bossEst.mapLifeMultiplier > 1 ? [`Life ×${twoDecimalFormat.format(bossEst.mapLifeMultiplier)}`] : []), ...(bossEst.mapIncomingDpsMultiplier > 1 ? [`Incoming DPS ×${twoDecimalFormat.format(bossEst.mapIncomingDpsMultiplier)}`] : [])].join(' · ')}`
      : ''
    lines.push(`- **Endgame boss kill & hold (${bossEst.bossPreset.name}, L${bossEst.bossPreset.level})**: Effective Life ${wholeFormat.format(Math.round(bossEst.effectiveLife))}${bossMapPart} · Continuous kill ${formatAreaSeconds(bossEst.continuousKillSeconds)} · Discrete ${formatAreaSeconds(bossEst.cadence.discreteSeconds)} (${formatExpectedHits(bossEst.cadence.expectedHits)}, ${formatOverkillPercent(bossEst.cadence.overkillWastePercent)} overkill)${bossBreakPart} · Low-confidence boss hold ${bossEst.availableCapacity > 0 ? formatAreaSeconds(bossEst.bossHoldSeconds) : '0s'} (Available HP ${traceNumber(bossEst.availableCapacity)} ÷ ${twoDecimalFormat.format(bossEst.baselineBossDps)} baseline boss DPS, excludes boss skill multipliers, slams, phases and Atlas +1..+4 tiers)`)
  }
  const areaMapMultNote = mapLifeMult > 1 || mapIncomingMult > 1
    ? ` · Map multipliers: ${[...(mapLifeMult > 1 ? [`Life ×${twoDecimalFormat.format(mapLifeMult)}`] : []), ...(mapIncomingMult > 1 ? [`Incoming DPS ×${twoDecimalFormat.format(mapIncomingMult)}`] : [])].join(' · ')}`
    : ''
  lines.push(`- **Active area L${areaRow.level} continuous kill & hold**: Armour ${exactInputFormat.format(areaRow.enemyArmour)} (${areaRow.armourSource})${areaMapMultNote} · Single-target DPS ${traceNumber(areaRow.singleTargetDps)} · Normal ${formatAreaSeconds(areaRow.killSeconds.normal)} · Magic ${formatAreaSeconds(areaRow.killSeconds.magic)} · Rare ${formatAreaSeconds(areaRow.killSeconds.rare)} · Generic Unique ${formatAreaSeconds(areaRow.killSeconds.unique)} · Baseline hold ${formatAreaSeconds(areaRow.baselineHoldSeconds)} (Available HP ${traceNumber(areaRow.availableCapacity)} ÷ ${traceNumber(areaRow.baselineMonsterDps)} baseline attacker DPS)`)

  const firstHitSummary = areaCadence.totalHitRate > 0
    ? `${twoDecimalFormat.format(areaCadence.totalHitRate)} hits/s · expected first-hit wait ${formatAreaSeconds(0.5 / areaCadence.totalHitRate)}`
    : areaCadence.poisonDps > 0
      ? 'Continuous Poison DoT only'
      : 'No modeled hits'
  lines.push(`- **Active area L${areaCadence.level} discrete-hit cadence**: ${firstHitSummary}${areaCadence.poisonDps > 0 ? ` · Poison ${traceNumber(areaCadence.poisonDps)} DPS` : ''}`)
  for (const rarity of monsterRarities) {
    const c = areaCadence.byRarity[rarity]
    const effPart = c.cadenceEfficiency === null ? '' : ` · ${Math.round(c.cadenceEfficiency * 100)}% cadence efficiency`
    lines.push(`  - **${rarityLabels[rarity]}** (Life ${wholeFormat.format(c.targetLife)}): discrete ${formatAreaSeconds(c.discreteSeconds)} vs continuous ${formatAreaSeconds(c.continuousSeconds)} · effective DPS ${traceNumber(c.effectiveDpsAfterOverkill)} · ${formatExpectedHits(c.expectedHits)} · overkill waste ${formatOverkillPercent(c.overkillWastePercent)}${effPart}`)
  }
  lines.push('')

  // Section 3: Why It Beat the Next Lineup
  lines.push(result.rows[rowIndex + 1] ? `## 3. Why It Beat Lineup #${rank + 1}` : '## 3. Why It Beat the Next Lineup')
  lines.push('')
  lines.push(...buildWhyItBeatLines(result, rowIndex, rank, areaPower.powerLevel, rareSec, holdSec))
  lines.push('')

  // Section 4: Formulas With Numbers Filled In (Untruncated)
  lines.push('## 4. Formulas With Numbers Filled In')
  lines.push('')
  lines.push('This section reproduces the complete calculation trace from the scoring engine without truncation, showing every per-minion hit step, army aggregation, Freeze calculation, Durability pool, and Score formula with numbers filled in.')
  lines.push('')
  lines.push(...renderTraceSections(sections, sourceNumbers))

  // Section 5: Assumptions, Evidence & Sources (Separated by Kind)
  lines.push('## 5. Assumptions, Evidence & Sources')
  lines.push('')
  lines.push('This section separates every citation and modeling parameter into pinned game data, official patch notes, your own inputs, and modeling assumptions, with confidence ratings and direct links to source files or REFERENCES.md.')
  lines.push('')

  const extraSources: TraceSource[] = [
    {
      kind: 'Imported',
      title: `Monster level tables (L1–85 Life, Armour, rarity multipliers)`,
      source: REFERENCES_URL,
      patch: PINNED_MONSTER_PATCH,
      confidence: 'high',
      note: `Pinned PoE2 ${PINNED_MONSTER_PATCH} monster Life (Normal 1×, Magic 2.48×, Rare 8×, Generic Unique 29×) and Armour tables matching PoB2 commit ${pobCommit} Misc.lua.`,
    },
    {
      kind: 'Assumption',
      title: 'Area Power baseline monster DPS & hold time',
      source: REFERENCES_URL,
      patch: PINNED_MONSTER_PATCH,
      confidence: 'low-medium',
      note: 'Divides targetable Available minion HP pool by 1× DefaultMonsterStats Damage from PoE2 1.0.0.1 tables, treating that value as per-second single-attacker DPS even though game data does not prove per-second versus per-hit units. Offence and minion-pool estimate only, never a survival guarantee.',
    },
    {
      kind: 'Assumption',
      title: 'Discrete-hit kill time & overkill cadence model',
      source: REFERENCES_URL,
      patch: PINNED_MONSTER_PATCH,
      confidence: 'medium',
      note: 'Deterministic solver over mitigated single-target hit ranges assuming a single rate-weighted periodic hit mixture, half-interval first-hit wait, uniform hit rolls, continuous Poison DoT starting at the first hit, and single-target focus (pack AI focus-splitting unmodeled).',
    },
    {
      kind: 'Your input',
      title: `Area Power thresholds (Rare ≤ ${formatThresholdSeconds(rareSec)}s · Hold ≥ ${formatThresholdSeconds(holdSec)}s)`,
      source: 'Area Power threshold controls',
      patch: PINNED_MONSTER_PATCH,
      confidence: 'low',
      note: `User-selected Rare kill-time target (default ${defaultRareKillThresholdSeconds}s) and Minion hold target (default ${defaultHoldThresholdSeconds}s) for absolute Power ceilings.`,
    },
    ...(stabilityVerdict && input.stability
      ? [{
          kind: 'Assumption' as const,
          title: `Derived near-tie band (${twoDecimalFormat.format(input.stability.nearTieBand)} pts) & sensitivity preset stability`,
          source: REFERENCES_URL,
          patch: catalogPatch,
          confidence: 'medium',
          note: `Median strictly positive within-case margin shift across ${input.stability.testedPresets} distinct composition-level sensitivity presets without averaging cross-case scores or inventing ranks for omitted lineups. ${stabilityDisclaimer}`,
        }]
      : []),
    ...equippedUniques.map(u => ({
      kind: 'Imported' as const,
      title: `Unique item: ${u.name} (${u.baseType})`,
      source: u.sourceUrl,
      patch: u.patch,
      confidence: u.confidence,
      note: `${u.rolledRangeText}. Conservative midpoint (${u.midpointSummary}) filled into editable inputs without double-counting.${u.unscoredNote ? ` ${u.unscoredNote}` : ''}`,
    })),
  ]

  const allSources = [
    ...traceSources.map(entry => ({ index: entry.index, source: entry.source })),
    ...extraSources.map((source, offset) => ({ index: traceSources.length + offset + 1, source })),
  ]

  for (const { kind, heading } of sourceGroupTitles) {
    lines.push(`### ${heading}`)
    const matching = allSources.filter(entry => entry.source.kind === kind)
    if (!matching.length) {
      lines.push('- None triggered for this lineup.')
    } else {
      for (const { index, source } of matching) {
        lines.push(`- **[#${index}] ${source.title}** · confidence: \`${source.confidence}\` · patch: \`${source.patch}\` · ${formatSourceLink(source.source)} — ${source.note}`)
      }
    }
    lines.push('')
  }

  // Active unscored caveats & scope limits
  const caveats: string[] = [
    automaticAttacksScopeNote,
    'Area Power and hold time are offence and minion-pool estimates only (low-medium confidence monster-DPS assumption), never guaranteed player or minion survivability. Generic Unique uses the 29× rarity Life multiplier while real bosses vary widely. Excludes player defences, minion resistances, monster variety multipliers, multi-attacker packs and AoE, pack AI focus-splitting, Cleric heals and revives, aggro, body-blocking, map mods, and player damage.',
    ...(stabilityVerdict ? [stabilityDisclaimer] : []),
  ]
  const hasSpectre = candidate.allocations.some(a => a.count > 0 && snapshot.groups.find(g => g.id === a.group)?.species != null)
  if (hasSpectre) {
    caveats.push(`Spectre 1.0 estimate: ${spectreEstimateDetail}`)
  }
  const activeGroupIds = new Set(candidate.allocations.filter(a => a.count > 0).map(a => a.group))
  if (activeGroupIds.has('brute')) caveats.push(bruteCoverageWarning)
  if (activeGroupIds.has('wolf-pack')) caveats.push(wolfCoverageWarning)
  if (activeGroupIds.has('rhoa-companion')) caveats.push(rhoaCoverageWarning)
  if (activeGroupIds.has('ravenous-swarm')) caveats.push(ravenousSwarmCoverageWarning)
  for (const [id, warning] of Object.entries(spectreCoverageWarnings)) {
    if (activeGroupIds.has(id)) caveats.push(warning)
  }
  if (activeGroupIds.has('storm-mage')) caveats.push(stormCoverageWarning)
  if (activeGroupIds.has('cleric')) caveats.push(clericCoverageWarning)
  if (snapshot.resources.ascendancy) {
    const unscoredNodes = unscoredAscendancyNotes(snapshot.resources.ascendancy.config)
    if (unscoredNodes.length) {
      caveats.push(`Unscored ${ascendancyClassLabels[snapshot.resources.ascendancy.class]} nodes: ${unscoredNodes.join(' · ')}`)
    }
  }
  const uniqueCaveats = equippedUniques
    .filter(u => u.unscoredNote)
    .map(u => `${u.name}: ${u.unscoredNote}`)
  if (uniqueCaveats.length) {
    caveats.push(`Unscored unique item effects: ${uniqueCaveats.join(' · ')}`)
  }
  if (row.utilitySupports.length) {
    const utilText = row.utilitySupports
      .map(s => `${snapshot.groups.find(g => g.id === s.group)?.skill.name ?? s.group}: ${s.name} (${s.effects.join(', ')})`)
      .join(' · ')
    caveats.push(`Unscored utility supports filled in spare slots: ${utilText}`)
  }
  if (rageSummaryParts.length) {
    caveats.push(
      rageMode === 'steady'
        ? 'Rage mode is set to optional steady-state 30 Rage (×1.30 more Attack Damage from hit 1 and on First Freeze), ignoring initial ramp-up and decay. Each minion actor has its own Rage pool. Skeletal Reaver intrinsic per-Rage Attack Speed and quality Rage effect stay separate and unscored.'
        : 'Ramped Rage modeling assumptions: only subsequent hits benefit from Rage granted by earlier hits (hit 1 lands at 0 Rage), uniform hit spacing dt = 1 / effectiveHitRatePerActor, fresh-pull start at 0 Rage for both DPS and First Freeze, and independent per-actor Rage pools (0.5 s ICD, 4 s delay and 5 Rage/s decay). Skeletal Reaver intrinsic per-Rage Attack Speed and quality Rage effect stay separate and unscored.',
    )
  }
  if (iceArmourUptime > 0) {
    caveats.push('Opt-in Ice Armour assumes 4 m area coverage across targetable minions and leaves 1 s Frost Mage cast-time displacement, Damage over Time, Cold retaliation damage, and counts-as-Frozen interactions unscored.')
  }

  lines.push('### Active Unscored Caveats & Scope Limits')
  lines.push(`- **Full evidence and open questions**: [REFERENCES.md](${REFERENCES_URL})`)
  for (const caveat of caveats) {
    lines.push(`- ${caveat}`)
  }

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}
