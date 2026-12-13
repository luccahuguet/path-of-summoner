import { calculateArmyCapacity, calculateArmyDamage, campaignTarget } from './minion-budget.ts'
import type { DamageAssumptions, MinionUnit, SupportProfiles } from './minion-budget.ts'
import { assertMonsterLevel, monsterBaselineDpsAtLevel, monsterLifeAtLevel, monsterTableLevelRange } from './monster-tables.ts'

export const defaultRareKillThresholdSeconds = 5
export const rareKillThresholdRange = [0.5, 120] as const
export const defaultAreaWindowBelow = 5
export const defaultAreaWindowAbove = 15

export type AreaArmourSource = 'table' | 'override'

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
  rows: AreaPowerRow[]
  rareKillSummary: RareKillSummary
}

export function validateRareKillThreshold(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < rareKillThresholdRange[0] || value > rareKillThresholdRange[1]) {
    throw new Error(`Rare kill-time threshold must be a finite number from ${rareKillThresholdRange[0]} to ${rareKillThresholdRange[1]} seconds`)
  }
  return value
}

export function validateOverrideArmour(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Override armour must be a non-negative finite number')
  }
  return value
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
  const extraShield = options.extraShield ?? 0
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
  const singleTargetDps = calculateArmyDamage(units, mageLevel, levelAssumptions, supportProfiles).singleTarget
  const availableCapacity = precomputedAvailableCapacity === undefined
    ? calculateArmyCapacity(units, mageLevel, levelAssumptions, supportProfiles, extraShield).available
    : precomputedAvailableCapacity
  const monsterLife = {
    normal: monsterLifeAtLevel(checkedLevel, 'normal'),
    magic: monsterLifeAtLevel(checkedLevel, 'magic'),
    rare: monsterLifeAtLevel(checkedLevel, 'rare'),
    unique: monsterLifeAtLevel(checkedLevel, 'unique'),
  }
  const killTime = (life: number) => singleTargetDps > 0 ? life / singleTargetDps : null
  const baselineMonsterDps = monsterBaselineDpsAtLevel(checkedLevel)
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
  const units = [...tableOptions.units]
  const mageLevel = tableOptions.mageLevel ?? 1
  const supportProfiles = tableOptions.supportProfiles ?? {}
  const extraShield = tableOptions.extraShield ?? 0
  const availableCapacity = precomputedAvailableCapacity === undefined
    ? calculateArmyCapacity(units, mageLevel, tableOptions.assumptions, supportProfiles, extraShield).available
    : precomputedAvailableCapacity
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

export function estimateAreaPower(options: AreaPowerOptions): AreaPowerEstimate {
  const [minCap, maxCap] = monsterTableLevelRange
  const baseLevel = assertMonsterLevel(options.baseLevel ?? options.assumptions.enemy_level ?? 12)
  const minLevel = assertMonsterLevel(options.minLevel ?? Math.max(minCap, baseLevel - defaultAreaWindowBelow))
  const maxLevel = assertMonsterLevel(options.maxLevel ?? Math.min(maxCap, baseLevel + defaultAreaWindowAbove))
  if (minLevel > maxLevel) {
    throw new Error('Minimum area level cannot exceed maximum area level')
  }
  const threshold = validateRareKillThreshold(options.rareKillThresholdSeconds ?? defaultRareKillThresholdSeconds)
  const overrideArmour = options.overrideArmour === undefined ? undefined : validateOverrideArmour(options.overrideArmour)
  const tableOptions: AreaLevelEvalOptions = { ...options, overrideArmour: undefined }
  const units = [...options.units]
  const mageLevel = options.mageLevel ?? 1
  const supportProfiles = options.supportProfiles ?? {}
  const extraShield = options.extraShield ?? 0
  const availableCapacity = calculateArmyCapacity(units, mageLevel, options.assumptions, supportProfiles, extraShield).available
  const rows: AreaPowerRow[] = []
  for (let level = minLevel; level <= maxLevel; level++) {
    rows.push(evaluateAreaLevel(level === baseLevel && overrideArmour !== undefined ? { ...options, overrideArmour } : tableOptions, level, availableCapacity))
  }
  const rareKillSummary = summarizeRareKillHorizon(tableOptions, threshold, availableCapacity)
  return {
    baseLevel,
    minLevel,
    maxLevel,
    availableCapacity,
    resistances: {
      cold: options.assumptions.enemy_cold_resistance ?? 0,
      fire: options.assumptions.enemy_fire_resistance ?? 0,
      lightning: options.assumptions.enemy_lightning_resistance ?? 0,
      chaos: options.assumptions.enemy_chaos_resistance ?? 0,
    },
    rows,
    rareKillSummary,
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
