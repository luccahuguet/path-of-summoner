import { calculateArmyCapacity, calculateArmyDamage, campaignTarget, effectiveMapElementalResistance, mapIncomingDpsMultiplier, mapLifeMultiplier, normalizeMapModifiers } from './minion-budget.ts'
import type { DamageAssumptions, MinionUnit, SupportProfiles } from './minion-budget.ts'
import { assertMonsterLevel, monsterBaselineDpsAtLevel, monsterLifeAtLevel, monsterTableLevelRange } from './monster-tables.ts'

export const defaultRareKillThresholdSeconds = 5
export const rareKillThresholdRange = [0.5, 120] as const
export const defaultHoldThresholdSeconds = 30
export const holdThresholdRange = [1, 600] as const
export const defaultAreaWindowBelow = 5
export const defaultAreaWindowAbove = 15

export type AreaArmourSource = 'table' | 'override'
export type PowerLimitingSide = 'damage' | 'holding' | 'both' | 'none'

export interface AreaLevelEvalOptions {
  units: readonly MinionUnit[]
  assumptions: DamageAssumptions
  extraShield?: number
  mageLevel?: number
  supportProfiles?: SupportProfiles
  overrideArmour?: number
}

export interface AreaPowerOptions extends AreaLevelEvalOptions {
  baseLevel?: number
  minLevel?: number
  maxLevel?: number
  rareKillThresholdSeconds?: number
  holdThresholdSeconds?: number
}

export interface PowerLevelThresholds {
  rareKillThresholdSeconds?: number
  holdThresholdSeconds?: number
}

export interface AreaLevelKillTimes {
  normal: number | null
  magic: number | null
  rare: number | null
  unique: number | null
}

export interface AreaPowerRow {
  level: number
  enemyArmour: number
  armourSource: AreaArmourSource
  singleTargetDps: number
  monsterLife: {
    normal: number
    magic: number
    rare: number
    unique: number
  }
  killSeconds: AreaLevelKillTimes
  baselineMonsterDps: number
  availableCapacity: number
  baselineHoldSeconds: number
}

export interface RareKillSummary {
  thresholdSeconds: number
  hasDamage: boolean
  maxAreaLevel: number | null
  rareKillSecondsAtMax: number | null
  baselineHoldSecondsAtMax: number | null
  reachesCap: boolean
}

export interface HoldingHorizonSummary {
  thresholdSeconds: number
  hasCapacity: boolean
  availableCapacity: number
  maxAreaLevel: number | null
  baselineHoldSecondsAtMax: number | null
  reachesCap: boolean
}

export interface PowerLevelSummary {
  powerAreaLevel: number | null
  limitingSide: PowerLimitingSide
  reachesCap: boolean
  offence: RareKillSummary
  holding: HoldingHorizonSummary
}

export interface AreaPowerEstimate {
  baseLevel: number
  minLevel: number
  maxLevel: number
  availableCapacity: number
  resistances: {
    cold: number
    fire: number
    lightning: number
    chaos: number
  }
  mapLifeMultiplier: number
  mapIncomingDpsMultiplier: number
  rows: AreaPowerRow[]
  rareKillSummary: RareKillSummary
  holdingSummary: HoldingHorizonSummary
  powerLevel: PowerLevelSummary
}

export function validateRareKillThreshold(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < rareKillThresholdRange[0] || value > rareKillThresholdRange[1]) {
    throw new Error(`Rare kill-time threshold must be a finite number from ${rareKillThresholdRange[0]} to ${rareKillThresholdRange[1]} seconds`)
  }
  return value
}

export function validateHoldThreshold(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < holdThresholdRange[0] || value > holdThresholdRange[1]) {
    throw new Error(`Minion hold threshold must be a finite number from ${holdThresholdRange[0]} to ${holdThresholdRange[1]} seconds`)
  }
  return value
}

export function validateOverrideArmour(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Override armour must be a non-negative finite number')
  }
  return value
}

export function validateAvailableCapacity(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Available minion capacity must be a non-negative finite number')
  }
  return value
}

function resolveAvailableCapacity(
  options: AreaLevelEvalOptions,
  assumptions: DamageAssumptions,
  precomputedAvailableCapacity?: number,
): number {
  if (precomputedAvailableCapacity !== undefined) {
    return validateAvailableCapacity(precomputedAvailableCapacity)
  }
  const units = [...options.units]
  const mageLevel = options.mageLevel ?? 1
  const supportProfiles = options.supportProfiles ?? {}
  const extraShield = options.extraShield ?? 0
  const capacity = calculateArmyCapacity(units, mageLevel, assumptions, supportProfiles, extraShield).available
  return validateAvailableCapacity(capacity)
}

export function evaluateAreaLevel(
  options: AreaLevelEvalOptions,
  level: number,
  precomputedAvailableCapacity?: number,
): AreaPowerRow {
  const checkedLevel = assertMonsterLevel(level)
  const units = [...options.units]
  const mageLevel = options.mageLevel ?? 1
  const supportProfiles = options.supportProfiles ?? {}
  const hasOverrideArmour = options.overrideArmour !== undefined
  const enemyArmour = hasOverrideArmour
    ? validateOverrideArmour(options.overrideArmour!)
    : campaignTarget(checkedLevel).enemy_armour
  const armourSource: AreaArmourSource = hasOverrideArmour ? 'override' : 'table'
  const levelAssumptions: DamageAssumptions = {
    ...options.assumptions,
    enemy_level: checkedLevel,
    enemy_armour: enemyArmour,
  }
  const mapMods = normalizeMapModifiers(levelAssumptions.map_mods)
  const lifeMult = mapLifeMultiplier(mapMods)
  const incomingDpsMult = mapIncomingDpsMultiplier(mapMods)
  const singleTargetDps = calculateArmyDamage(units, mageLevel, levelAssumptions, supportProfiles).singleTarget
  const availableCapacity = resolveAvailableCapacity(options, levelAssumptions, precomputedAvailableCapacity)
  const monsterLife = {
    normal: monsterLifeAtLevel(checkedLevel, 'normal') * lifeMult,
    magic: monsterLifeAtLevel(checkedLevel, 'magic') * lifeMult,
    rare: monsterLifeAtLevel(checkedLevel, 'rare') * lifeMult,
    unique: monsterLifeAtLevel(checkedLevel, 'unique') * lifeMult,
  }
  const killTime = (life: number) => singleTargetDps > 0 ? life / singleTargetDps : null
  const baselineMonsterDps = monsterBaselineDpsAtLevel(checkedLevel) * incomingDpsMult
  const baselineHoldSeconds = availableCapacity > 0 ? availableCapacity / baselineMonsterDps : 0
  return {
    level: checkedLevel,
    enemyArmour,
    armourSource,
    singleTargetDps,
    monsterLife,
    killSeconds: {
      normal: killTime(monsterLife.normal),
      magic: killTime(monsterLife.magic),
      rare: killTime(monsterLife.rare),
      unique: killTime(monsterLife.unique),
    },
    baselineMonsterDps,
    availableCapacity,
    baselineHoldSeconds,
  }
}

// Scans area levels 1–85 for the highest level whose Rare kill time stays within the user threshold.
// Damage depends on area level solely through table enemy_armour (which is strictly increasing across L1–85),
// so single-target DPS is non-increasing and monsterLifeTable is strictly increasing across L1–85.
// Rare kill time is therefore strictly increasing with level and binary search matches a linear scan exactly.
export function summarizeRareKillHorizon(
  options: AreaLevelEvalOptions,
  thresholdSeconds = defaultRareKillThresholdSeconds,
  precomputedAvailableCapacity?: number,
): RareKillSummary {
  const threshold = validateRareKillThreshold(thresholdSeconds)
  const tableOptions: AreaLevelEvalOptions = options.overrideArmour === undefined ? options : { ...options, overrideArmour: undefined }
  const availableCapacity = resolveAvailableCapacity(tableOptions, tableOptions.assumptions, precomputedAvailableCapacity)
  const [minCap, maxCap] = monsterTableLevelRange
  const first = evaluateAreaLevel(tableOptions, minCap, availableCapacity)
  if (first.killSeconds.rare === null) {
    return {
      thresholdSeconds: threshold,
      hasDamage: false,
      maxAreaLevel: null,
      rareKillSecondsAtMax: null,
      baselineHoldSecondsAtMax: null,
      reachesCap: false,
    }
  }
  if (first.killSeconds.rare > threshold) {
    return {
      thresholdSeconds: threshold,
      hasDamage: true,
      maxAreaLevel: null,
      rareKillSecondsAtMax: null,
      baselineHoldSecondsAtMax: null,
      reachesCap: false,
    }
  }
  let best = first
  let low = minCap + 1
  let high = maxCap
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const row = evaluateAreaLevel(tableOptions, mid, availableCapacity)
    if (row.killSeconds.rare !== null && row.killSeconds.rare <= threshold) {
      best = row
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return {
    thresholdSeconds: threshold,
    hasDamage: true,
    maxAreaLevel: best.level,
    rareKillSecondsAtMax: best.killSeconds.rare,
    baselineHoldSecondsAtMax: best.baselineHoldSeconds,
    reachesCap: best.level === maxCap,
  }
}

// Scans area levels 1–85 for the highest level whose baseline minion hold time stays at or above the user threshold.
// Available minion HP pool is area-level independent and monsterDamageTable is strictly increasing across L1–85,
// so baselineHoldSeconds = availableCapacity / monsterBaselineDpsAtLevel(L) is strictly decreasing with level
// and binary search matches a full L1–85 linear scan identically.
export function summarizeHoldingHorizon(
  options: AreaLevelEvalOptions,
  holdThresholdSeconds = defaultHoldThresholdSeconds,
  precomputedAvailableCapacity?: number,
): HoldingHorizonSummary {
  const threshold = validateHoldThreshold(holdThresholdSeconds)
  const availableCapacity = resolveAvailableCapacity(options, options.assumptions, precomputedAvailableCapacity)
  if (availableCapacity <= 0) {
    return {
      thresholdSeconds: threshold,
      hasCapacity: false,
      availableCapacity: 0,
      maxAreaLevel: null,
      baselineHoldSecondsAtMax: null,
      reachesCap: false,
    }
  }
  const [minCap, maxCap] = monsterTableLevelRange
  const incomingDpsMult = mapIncomingDpsMultiplier(normalizeMapModifiers(options.assumptions.map_mods))
  const holdAt = (level: number) => availableCapacity / (monsterBaselineDpsAtLevel(level) * incomingDpsMult)
  const firstHold = holdAt(minCap)
  if (firstHold < threshold) {
    return {
      thresholdSeconds: threshold,
      hasCapacity: true,
      availableCapacity,
      maxAreaLevel: null,
      baselineHoldSecondsAtMax: null,
      reachesCap: false,
    }
  }
  let bestLevel: number = minCap
  let bestHold = firstHold
  let low: number = minCap + 1
  let high: number = maxCap
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const hold = holdAt(mid)
    if (hold >= threshold) {
      bestLevel = mid
      bestHold = hold
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return {
    thresholdSeconds: threshold,
    hasCapacity: true,
    availableCapacity,
    maxAreaLevel: bestLevel,
    baselineHoldSecondsAtMax: bestHold,
    reachesCap: bestLevel === maxCap,
  }
}

function resolvePowerLevel(offence: RareKillSummary, holding: HoldingHorizonSummary): PowerLevelSummary {
  const o = offence.maxAreaLevel
  const h = holding.maxAreaLevel
  const [, maxCap] = monsterTableLevelRange
  let powerAreaLevel: number | null
  let limitingSide: PowerLimitingSide
  if (o !== null && h !== null) {
    powerAreaLevel = Math.min(o, h)
    limitingSide = o < h ? 'damage' : h < o ? 'holding' : 'both'
  } else if (o === null && h !== null) {
    powerAreaLevel = null
    limitingSide = 'damage'
  } else if (h === null && o !== null) {
    powerAreaLevel = null
    limitingSide = 'holding'
  } else {
    powerAreaLevel = null
    limitingSide = (!offence.hasDamage && !holding.hasCapacity) ? 'none' : 'both'
  }
  return {
    powerAreaLevel,
    limitingSide,
    reachesCap: powerAreaLevel === maxCap,
    offence,
    holding,
  }
}

export function summarizePowerLevel(
  options: AreaLevelEvalOptions,
  thresholds: PowerLevelThresholds = {},
  precomputedAvailableCapacity?: number,
): PowerLevelSummary {
  const rareThreshold = validateRareKillThreshold(thresholds.rareKillThresholdSeconds ?? defaultRareKillThresholdSeconds)
  const holdThreshold = validateHoldThreshold(thresholds.holdThresholdSeconds ?? defaultHoldThresholdSeconds)
  const tableOptions: AreaLevelEvalOptions = options.overrideArmour === undefined ? options : { ...options, overrideArmour: undefined }
  const availableCapacity = resolveAvailableCapacity(tableOptions, tableOptions.assumptions, precomputedAvailableCapacity)
  const offence = summarizeRareKillHorizon(tableOptions, rareThreshold, availableCapacity)
  const holding = summarizeHoldingHorizon(tableOptions, holdThreshold, availableCapacity)
  return resolvePowerLevel(offence, holding)
}

export function comparePowerLevels(a: PowerLevelSummary, b: PowerLevelSummary): number {
  const pa = a.powerAreaLevel ?? -1
  const pb = b.powerAreaLevel ?? -1
  if (pa !== pb) return pb - pa
  const maxA = Math.max(a.offence.maxAreaLevel ?? -1, a.holding.maxAreaLevel ?? -1)
  const maxB = Math.max(b.offence.maxAreaLevel ?? -1, b.holding.maxAreaLevel ?? -1)
  if (maxA !== maxB) return maxB - maxA
  return 0
}

export function estimateAreaPower(options: AreaPowerOptions): AreaPowerEstimate {
  const [minCap, maxCap] = monsterTableLevelRange
  const baseLevel = assertMonsterLevel(options.baseLevel ?? options.assumptions.enemy_level ?? 12)
  const minLevel = assertMonsterLevel(options.minLevel ?? Math.max(minCap, baseLevel - defaultAreaWindowBelow))
  const maxLevel = assertMonsterLevel(options.maxLevel ?? Math.min(maxCap, baseLevel + defaultAreaWindowAbove))
  if (minLevel > maxLevel) {
    throw new Error('Minimum area level cannot exceed maximum area level')
  }
  const threshold = validateRareKillThreshold(options.rareKillThresholdSeconds ?? defaultRareKillThresholdSeconds)
  const holdThreshold = validateHoldThreshold(options.holdThresholdSeconds ?? defaultHoldThresholdSeconds)
  const overrideArmour = options.overrideArmour === undefined ? undefined : validateOverrideArmour(options.overrideArmour)
  const tableOptions: AreaLevelEvalOptions = { ...options, overrideArmour: undefined }
  const availableCapacity = resolveAvailableCapacity(options, options.assumptions)
  const rows: AreaPowerRow[] = []
  for (let level = minLevel; level <= maxLevel; level++) {
    rows.push(evaluateAreaLevel(level === baseLevel && overrideArmour !== undefined ? { ...options, overrideArmour } : tableOptions, level, availableCapacity))
  }
  const mapMods = normalizeMapModifiers(options.assumptions.map_mods)
  const rareKillSummary = summarizeRareKillHorizon(tableOptions, threshold, availableCapacity)
  const holdingSummary = summarizeHoldingHorizon(tableOptions, holdThreshold, availableCapacity)
  const powerLevel = resolvePowerLevel(rareKillSummary, holdingSummary)
  return {
    baseLevel,
    minLevel,
    maxLevel,
    availableCapacity,
    resistances: {
      cold: effectiveMapElementalResistance(options.assumptions.enemy_cold_resistance ?? 0, mapMods),
      fire: effectiveMapElementalResistance(options.assumptions.enemy_fire_resistance ?? 0, mapMods),
      lightning: effectiveMapElementalResistance(options.assumptions.enemy_lightning_resistance ?? 0, mapMods),
      chaos: options.assumptions.enemy_chaos_resistance ?? 0,
    },
    mapLifeMultiplier: mapLifeMultiplier(mapMods),
    mapIncomingDpsMultiplier: mapIncomingDpsMultiplier(mapMods),
    rows,
    rareKillSummary,
    holdingSummary,
    powerLevel,
  }
}

export function selectCompactAreaLevels(
  minLevel: number,
  maxLevel: number,
  highlights: readonly (number | null | undefined)[] = [],
): number[] {
  const levels = new Set<number>()
  levels.add(minLevel)
  levels.add(maxLevel)
  const step = maxLevel - minLevel > 14 ? 3 : 2
  for (let level = minLevel; level <= maxLevel; level += step) {
    levels.add(level)
  }
  for (const level of highlights) {
    if (typeof level === 'number' && Number.isSafeInteger(level) && level >= minLevel && level <= maxLevel) {
      levels.add(level)
    }
  }
  return [...levels].sort((a, b) => a - b)
}

const wholeFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const oneDecimalFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export function formatThresholdSeconds(seconds: number): string {
  return Number.isInteger(seconds) ? String(seconds) : String(Math.round(seconds * 100) / 100)
}

export function formatAreaSeconds(seconds: number | null, compact = false): string {
  if (seconds === null) return compact ? '—' : 'No damage'
  if (seconds === 0) return '0s'
  if (seconds < 0.05) return '≤0.1s'
  if (seconds < 100) return `${oneDecimalFormat.format(seconds)}s`
  return `${wholeFormat.format(Math.round(seconds))}s`
}

export function formatRareKillBadge(summary: RareKillSummary): string {
  if (!summary.hasDamage) return 'No modeled damage'
  const target = formatThresholdSeconds(summary.thresholdSeconds)
  if (summary.maxAreaLevel === null) return `Rare over ${target}s at L1 · offence and minion pool only`
  if (summary.reachesCap) return `Rare ≤ ${target}s up to L${summary.maxAreaLevel}+ · offence and minion pool only`
  return `Rare ≤ ${target}s up to L${summary.maxAreaLevel} · offence and minion pool only`
}

export function formatRareKillSummaryLine(summary: RareKillSummary): string {
  if (!summary.hasDamage) return 'No modeled single-target damage'
  const target = formatThresholdSeconds(summary.thresholdSeconds)
  if (summary.maxAreaLevel === null) return `Rare takes over ${target} s even at area level 1`
  if (summary.reachesCap) return `Kills a Rare in under ${target} s up to area level ${summary.maxAreaLevel} (table cap)`
  return `Kills a Rare in under ${target} s up to area level ${summary.maxAreaLevel}`
}

export function formatHoldingSummaryLine(summary: HoldingHorizonSummary): string {
  if (!summary.hasCapacity) return 'No available targetable minion HP pool'
  const target = formatThresholdSeconds(summary.thresholdSeconds)
  if (summary.maxAreaLevel === null) return `Baseline minion hold falls under ${target} s even at area level 1`
  if (summary.reachesCap) return `Holds at least ${target} s up to area level ${summary.maxAreaLevel} (table cap)`
  return `Holds at least ${target} s up to area level ${summary.maxAreaLevel}`
}

export function formatPowerHeadline(summary: PowerLevelSummary): string {
  if (summary.powerAreaLevel !== null) {
    return summary.reachesCap
      ? `Power: area level ${summary.powerAreaLevel}+`
      : `Power: area level ${summary.powerAreaLevel}`
  }
  if (!summary.offence.hasDamage || !summary.holding.hasCapacity) {
    return 'Power: none'
  }
  return 'Power: below area level 1'
}

export function formatPowerLimiter(summary: PowerLevelSummary): string {
  if (summary.limitingSide === 'damage') return 'limited by damage'
  if (summary.limitingSide === 'holding') return 'limited by holding'
  if (summary.limitingSide === 'both') return 'limited by damage and holding'
  return 'no modeled damage or minion pool'
}

export function formatPowerCeilings(summary: PowerLevelSummary): string {
  const damageCeiling = !summary.offence.hasDamage
    ? 'Damage none'
    : summary.offence.maxAreaLevel === null
      ? 'Damage below L1'
      : `Damage up to L${summary.offence.maxAreaLevel}${summary.offence.reachesCap ? '+' : ''}`
  const holdingCeiling = !summary.holding.hasCapacity
    ? 'Holding none'
    : summary.holding.maxAreaLevel === null
      ? 'Holding below L1'
      : `Holding up to L${summary.holding.maxAreaLevel}${summary.holding.reachesCap ? '+' : ''}`
  return `${damageCeiling}, ${holdingCeiling}`
}

export function formatPowerDetail(summary: PowerLevelSummary): string {
  const rareTarget = formatThresholdSeconds(summary.offence.thresholdSeconds)
  const holdTarget = formatThresholdSeconds(summary.holding.thresholdSeconds)
  const damagePart = !summary.offence.hasDamage
    ? `Damage none (no modeled DPS, Rare ≤ ${rareTarget}s, default ${defaultRareKillThresholdSeconds}s)`
    : summary.offence.maxAreaLevel === null
      ? `Damage below L1 (Rare ≤ ${rareTarget}s, default ${defaultRareKillThresholdSeconds}s)`
      : `Damage up to L${summary.offence.maxAreaLevel}${summary.offence.reachesCap ? '+' : ''} (Rare ≤ ${rareTarget}s, default ${defaultRareKillThresholdSeconds}s)`
  const holdingPart = !summary.holding.hasCapacity
    ? `Holding none (0 available targetable HP pool, hold ≥ ${holdTarget}s, default ${defaultHoldThresholdSeconds}s)`
    : summary.holding.maxAreaLevel === null
      ? `Holding below L1 (hold ≥ ${holdTarget}s, default ${defaultHoldThresholdSeconds}s)`
      : `Holding up to L${summary.holding.maxAreaLevel}${summary.holding.reachesCap ? '+' : ''} (hold ≥ ${holdTarget}s, default ${defaultHoldThresholdSeconds}s)`
  return `${damagePart}, ${holdingPart}. Low-medium confidence: monster DPS assumption (targetable minion pool divided by 1× baseline Normal attacker DPS). Offence and minion-pool estimate only, never guaranteed player survivability.`
}
