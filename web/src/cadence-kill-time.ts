import { calculateArmyArmourBreak, calculateArmyCapacity, calculateArmyHits, campaignTarget, effectiveMapElementalResistance, effectiveMapFreezeThreshold, mapIncomingDpsMultiplier, mapLifeMultiplier, normalizeMapModifiers, poisonDps as computePoisonDps, summarizePoison } from './minion-budget.ts'
import type { ArmyArmourBreak, DamageAssumptions, HitComponent, HitRange, TypedHit } from './minion-budget.ts'
import { resolveBossPreset, type BossResistances, type ResolvedBossPreset } from './boss-presets.ts'
import { assertMonsterLevel, monsterLifeAtLevel, monsterRarities } from './monster-tables.ts'
import type { MonsterRarity } from './monster-tables.ts'
import { validateOverrideArmour } from './area-power.ts'
import type { AreaArmourSource, AreaLevelEvalOptions } from './area-power.ts'

// Pure deterministic discrete-hit kill time and overkill cadence engine (pos-kz6z).
// Reuses verified PoE2 1.0.0.1 monster Life tables from monster-tables.ts and mitigated
// single-target hit ranges / rates / continuous Poison DoT from minion-budget.ts.
// Explicit modeling assumptions (documented in REFERENCES.md):
//   1. Uniform damage roll across each mitigated hit range [min, max].
//   2. Steady-state staggered arrival on a fresh target: expected first-hit wait is dt / 2,
//      where dt = 1 / totalHitRate, and subsequent hits arrive every dt.
//   3. Continuous Poison DoT ticks smoothly between discrete hits (zero discrete overkill
//      when Poison finishes the remaining Life before the next hit arrives).
//   4. Single-target focus (pack AI focus-splitting across multiple monsters is unmodeled).
//   5. Zero invented flat consistency bonus. Average DPS remains the default ranking basis.

export interface DiscreteKillTimeResult {
  targetLife: number
  continuousDps: number
  poisonDps: number
  totalHitRate: number
  continuousSeconds: number | null
  discreteSeconds: number | null
  effectiveDpsAfterOverkill: number
  cadenceEfficiency: number | null
  expectedHits: number | null
  expectedOverkillDamage: number | null
  overkillWastePercent: number | null
  firstHitDelaySeconds: number | null
}

export interface AreaCadenceEstimate {
  level: number
  enemyArmour: number
  armourSource: AreaArmourSource
  continuousDps: number
  poisonDps: number
  totalHitRate: number
  byRarity: Record<MonsterRarity, DiscreteKillTimeResult>
}

export interface BossEncounterEstimate {
  bossPreset: ResolvedBossPreset
  effectiveLife: number
  effectiveArmour: number
  armourSource: 'boss preset' | 'supplied'
  effectiveResistances: BossResistances
  effectiveFreezeThreshold: number
  mapLifeMultiplier: number
  mapIncomingDpsMultiplier: number
  singleTargetDps: number
  continuousKillSeconds: number | null
  cadence: DiscreteKillTimeResult
  armourBreak: ArmyArmourBreak
  availableCapacity: number
  baselineBossDps: number
  bossHoldSeconds: number
}

export interface BossEncounterEvalOptions extends AreaLevelEvalOptions {
  bossPreset: ResolvedBossPreset
  armourSource?: 'boss preset' | 'supplied'
  precomputedHits?: readonly HitComponent[]
  precomputedAvailableCapacity?: number
  precomputedArmourBreak?: ArmyArmourBreak
}

interface HitBranch {
  weight: number
  min: number
  max: number
}

const dpBucketCount = 500
const renewalThresholdFactor = 30
const renewalCapFactor = 25

function totalTypedHitRange(hit: TypedHit): HitRange {
  const min = hit.physical[0] + hit.cold[0] + hit.fire[0] + hit.lightning[0] + (hit.chaos ? hit.chaos[0] : 0)
  const max = hit.physical[1] + hit.cold[1] + hit.fire[1] + hit.lightning[1] + (hit.chaos ? hit.chaos[1] : 0)
  return [min, max]
}

function extractHitModel(hits: readonly HitComponent[]) {
  const poisonTotals = summarizePoison([...hits], 'mitigated')
  const continuousPoisonDps = poisonTotals ? computePoisonDps(poisonTotals).singleTarget : 0

  const rawBranches: { rate: number; min: number; max: number }[] = []
  let totalHitRate = 0

  for (const component of hits) {
    if (component.packOnly) continue
    const ncRate = component.nonCritical.rate
    const cRate = component.critical.rate
    const componentRate = ncRate + cRate
    if (!Number.isFinite(componentRate) || componentRate <= 0) continue

    const [ncMin, ncMax] = totalTypedHitRange(component.nonCritical.mitigated)
    const [cMin, cMax] = totalTypedHitRange(component.critical.mitigated)
    if (ncMax <= 0 && cMax <= 0) continue

    if (ncRate > 0 && ncMax > 0) {
      rawBranches.push({ rate: ncRate, min: Math.max(0, ncMin), max: Math.max(0, ncMax) })
      totalHitRate += ncRate
    }
    if (cRate > 0 && cMax > 0) {
      rawBranches.push({ rate: cRate, min: Math.max(0, cMin), max: Math.max(0, cMax) })
      totalHitRate += cRate
    }
  }

  const branches: HitBranch[] = totalHitRate > 0
    ? rawBranches.map(b => ({ weight: b.rate / totalHitRate, min: b.min, max: b.max }))
    : []

  const meanHitDamage = branches.reduce((sum, b) => sum + b.weight * (b.min + b.max) / 2, 0)
  const maxHitDamage = branches.reduce((max, b) => Math.max(max, b.max), 0)
  const directDps = totalHitRate * meanHitDamage
  const continuousDps = directDps + continuousPoisonDps

  return { branches, totalHitRate, meanHitDamage, maxHitDamage, poisonDps: continuousPoisonDps, continuousDps }
}

function buildResult(
  targetLife: number,
  continuousDps: number,
  poisonDps: number,
  totalHitRate: number,
  discreteSeconds: number,
  expectedHits: number,
  expectedOverkillDamage: number,
  firstHitDelaySeconds: number,
): DiscreteKillTimeResult {
  const continuousSeconds = continuousDps > 0 ? targetLife / continuousDps : null
  const safeDiscrete = Math.max(0, discreteSeconds)
  const safeOverkill = Math.max(0, expectedOverkillDamage)
  const effectiveDpsAfterOverkill = safeDiscrete > 0 ? targetLife / safeDiscrete : 0
  const cadenceEfficiency = continuousSeconds !== null && safeDiscrete > 0 ? continuousSeconds / safeDiscrete : null
  const totalApplied = targetLife + safeOverkill
  const overkillWastePercent = totalApplied > 0 ? (safeOverkill / totalApplied) * 100 : 0
  return {
    targetLife,
    continuousDps,
    poisonDps,
    totalHitRate,
    continuousSeconds,
    discreteSeconds: safeDiscrete,
    effectiveDpsAfterOverkill,
    cadenceEfficiency,
    expectedHits: Math.max(0, expectedHits),
    expectedOverkillDamage: safeOverkill,
    overkillWastePercent,
    firstHitDelaySeconds,
  }
}

function solveDeterministicPointMass(
  targetLife: number,
  damage: number,
  dt: number,
  poisonDps: number,
  totalHitRate: number,
  continuousDps: number,
): DiscreteKillTimeResult {
  const firstWait = dt / 2
  // Poison is applied by hits, so no Poison damage occurs before the first hit lands at t = firstWait.
  if (damage >= targetLife) {
    return buildResult(targetLife, continuousDps, poisonDps, totalHitRate, firstWait, 1, damage - targetLife, firstWait)
  }

  const afterFirstHit = targetLife - damage
  const dotPerStep = poisonDps * dt
  const cycleDamage = dotPerStep + damage
  const tolerance = 1e-12 * Math.max(1, targetLife)

  let fullCycles = Math.floor(afterFirstHit / cycleDamage)
  let remainder = afterFirstHit - fullCycles * cycleDamage
  if (cycleDamage - remainder <= tolerance) {
    fullCycles += 1
    remainder = 0
  }

  if (remainder <= tolerance) {
    return buildResult(targetLife, continuousDps, poisonDps, totalHitRate, firstWait + fullCycles * dt, 1 + fullCycles, 0, firstWait)
  }
  if (poisonDps > 0 && remainder <= dotPerStep + tolerance) {
    const finishTime = Math.min(dt, remainder / poisonDps)
    return buildResult(targetLife, continuousDps, poisonDps, totalHitRate, firstWait + fullCycles * dt + finishTime, 1 + fullCycles, 0, firstWait)
  }
  const overkill = Math.max(0, damage - (remainder - dotPerStep))
  return buildResult(
    targetLife,
    continuousDps,
    poisonDps,
    totalHitRate,
    firstWait + (fullCycles + 1) * dt,
    1 + fullCycles + 1,
    overkill,
    firstWait,
  )
}

function interpolateGrid(values: Float64Array, x: number, step: number, maxIndex: number): number {
  if (x <= 0) return 0
  const scaled = x / step
  const j = Math.floor(scaled)
  if (j >= maxIndex) return values[maxIndex]
  const frac = scaled - j
  return values[j] + frac * (values[j + 1] - values[j])
}

function integratePrefix(values: Float64Array, integrals: Float64Array, x: number, step: number, maxIndex: number): number {
  if (x <= 0) return 0
  const scaled = x / step
  const j = Math.floor(scaled)
  if (j >= maxIndex) return integrals[maxIndex]
  const dx = x - j * step
  if (dx <= 0) return integrals[j]
  const frac = dx / step
  const valAtX = values[j] + frac * (values[j + 1] - values[j])
  return integrals[j] + 0.5 * dx * (values[j] + valAtX)
}

function solveFromHitModel(model: ReturnType<typeof extractHitModel>, targetLife: number): DiscreteKillTimeResult {
  if (typeof targetLife !== 'number' || !Number.isFinite(targetLife) || targetLife <= 0) {
    throw new Error('Target Life must be a positive finite number')
  }

  const { branches, totalHitRate, meanHitDamage, maxHitDamage, poisonDps, continuousDps } = model

  // Zero modeled damage (e.g. Cleric-only army or 100% resisted hits with no Poison).
  if (continuousDps <= 0) {
    return {
      targetLife,
      continuousDps: 0,
      poisonDps: 0,
      totalHitRate: 0,
      continuousSeconds: null,
      discreteSeconds: null,
      effectiveDpsAfterOverkill: 0,
      cadenceEfficiency: null,
      expectedHits: null,
      expectedOverkillDamage: null,
      overkillWastePercent: null,
      firstHitDelaySeconds: null,
    }
  }

  // Pure continuous Poison DoT with no positive discrete hits.
  if (totalHitRate <= 0 || branches.length === 0) {
    const killSeconds = targetLife / poisonDps
    return buildResult(targetLife, continuousDps, poisonDps, 0, killSeconds, 0, 0, 0)
  }

  const dt = 1 / totalHitRate

  // Exact closed-form analytical solution for a single deterministic hit size.
  if (branches.length === 1 && branches[0].min === branches[0].max) {
    return solveDeterministicPointMass(targetLife, branches[0].min, dt, poisonDps, totalHitRate, continuousDps)
  }

  const dotPerStep = poisonDps * dt
  const maxStepDamage = dotPerStep + maxHitDamage
  const useRenewalCap = targetLife > renewalThresholdFactor * maxStepDamage
  const capLife = useRenewalCap ? renewalCapFactor * maxStepDamage : targetLife
  const buckets = dpBucketCount
  const step = capLife / buckets

  const time = new Float64Array(buckets + 1)
  const hits = new Float64Array(buckets + 1)
  const overkill = new Float64Array(buckets + 1)
  const intTime = new Float64Array(buckets + 1)
  const intHits = new Float64Array(buckets + 1)
  const intOverkill = new Float64Array(buckets + 1)

  // Right-hand limits as remaining Life u -> 0+ (only strictly positive u > 0 is ever queried).
  // Without continuous Poison DoT, any tiny remaining Life still requires one full hit interval.
  if (poisonDps <= 0) {
    time[0] = dt
    hits[0] = 1
    overkill[0] = meanHitDamage
  }

  for (let i = 1; i <= buckets; i++) {
    const h = i * step
    if (poisonDps > 0 && h <= dotPerStep) {
      time[i] = h / poisonDps
      hits[i] = 0
      overkill[i] = 0
    } else {
      const hPrime = h - dotPerStep
      const prevX = (i - 1) * step
      let rhsTime = dt
      let rhsHits = 1
      let rhsOverkill = 0
      let selfCoeff = 0

      for (let k = 0; k < branches.length; k++) {
        const { weight, min, max } = branches[k]
        if (min === max) {
          if (min >= hPrime) {
            rhsOverkill += weight * (min - hPrime)
          } else {
            const u = hPrime - min
            if (u <= prevX) {
              rhsTime += weight * interpolateGrid(time, u, step, i - 1)
              rhsHits += weight * interpolateGrid(hits, u, step, i - 1)
              rhsOverkill += weight * interpolateGrid(overkill, u, step, i - 1)
            } else {
              const frac = (u - prevX) / step
              const prevWeight = weight * (1 - frac)
              rhsTime += prevWeight * time[i - 1]
              rhsHits += prevWeight * hits[i - 1]
              rhsOverkill += prevWeight * overkill[i - 1]
              selfCoeff += weight * frac
            }
          }
        } else {
          const span = max - min
          const invSpan = weight / span
          if (max > hPrime) {
            const d0 = Math.max(min, hPrime)
            rhsOverkill += invSpan * (max - d0) * ((d0 + max) / 2 - hPrime)
          }
          const uLo = Math.max(0, hPrime - max)
          const uHi = Math.max(0, hPrime - min)
          if (uHi > uLo) {
            if (uLo < prevX) {
              const knownHi = Math.min(uHi, prevX)
              rhsTime += invSpan * (integratePrefix(time, intTime, knownHi, step, i - 1) - integratePrefix(time, intTime, uLo, step, i - 1))
              rhsHits += invSpan * (integratePrefix(hits, intHits, knownHi, step, i - 1) - integratePrefix(hits, intHits, uLo, step, i - 1))
              rhsOverkill += invSpan * (integratePrefix(overkill, intOverkill, knownHi, step, i - 1) - integratePrefix(overkill, intOverkill, uLo, step, i - 1))
            }
            if (uHi > prevX) {
              const s0 = Math.max(uLo, prevX) - prevX
              const s1 = uHi - prevX
              const currIntegral = (s1 * s1 - s0 * s0) / (2 * step)
              const prevIntegral = (s1 - s0) - currIntegral
              const prevWeight = invSpan * prevIntegral
              rhsTime += prevWeight * time[i - 1]
              rhsHits += prevWeight * hits[i - 1]
              rhsOverkill += prevWeight * overkill[i - 1]
              selfCoeff += invSpan * currIntegral
            }
          }
        }
      }

      const denom = 1 - selfCoeff
      time[i] = rhsTime / denom
      hits[i] = rhsHits / denom
      overkill[i] = rhsOverkill / denom
    }

    intTime[i] = intTime[i - 1] + 0.5 * step * (time[i - 1] + time[i])
    intHits[i] = intHits[i - 1] + 0.5 * step * (hits[i - 1] + hits[i])
    intOverkill[i] = intOverkill[i - 1] + 0.5 * step * (overkill[i - 1] + overkill[i])
  }

  // Initial target engagement: steady-state staggered arrival gives expected first-hit wait dt / 2.
  // Poison is applied by hits, so no Poison damage ticks before the first hit lands at t = firstWait.
  const firstWait = dt / 2

  if (useRenewalCap) {
    const expectedRemaining = targetLife - meanHitDamage
    const extraLife = expectedRemaining - capLife
    const discreteSeconds = firstWait + time[buckets] + extraLife / continuousDps
    const expectedHits = 1 + hits[buckets] + extraLife * totalHitRate / continuousDps
    const expectedOverkillDamage = overkill[buckets]
    return buildResult(targetLife, continuousDps, poisonDps, totalHitRate, discreteSeconds, expectedHits, expectedOverkillDamage, firstWait)
  }

  const hPrime = targetLife
  let totalTime = firstWait
  let totalHits = 1
  let totalOverkill = 0

  for (let k = 0; k < branches.length; k++) {
    const { weight, min, max } = branches[k]
    if (min === max) {
      if (min >= hPrime) {
        totalOverkill += weight * (min - hPrime)
      } else {
        const u = hPrime - min
        totalTime += weight * interpolateGrid(time, u, step, buckets)
        totalHits += weight * interpolateGrid(hits, u, step, buckets)
        totalOverkill += weight * interpolateGrid(overkill, u, step, buckets)
      }
    } else {
      const span = max - min
      const invSpan = weight / span
      if (max > hPrime) {
        const d0 = Math.max(min, hPrime)
        totalOverkill += invSpan * (max - d0) * ((d0 + max) / 2 - hPrime)
      }
      const uLo = Math.max(0, hPrime - max)
      const uHi = Math.max(0, hPrime - min)
      if (uHi > uLo) {
        totalTime += invSpan * (integratePrefix(time, intTime, uHi, step, buckets) - integratePrefix(time, intTime, uLo, step, buckets))
        totalHits += invSpan * (integratePrefix(hits, intHits, uHi, step, buckets) - integratePrefix(hits, intHits, uLo, step, buckets))
        totalOverkill += invSpan * (integratePrefix(overkill, intOverkill, uHi, step, buckets) - integratePrefix(overkill, intOverkill, uLo, step, buckets))
      }
    }
  }

  return buildResult(targetLife, continuousDps, poisonDps, totalHitRate, totalTime, totalHits, totalOverkill, firstWait)
}

export function estimateDiscreteKillTimeFromHits(hits: readonly HitComponent[], targetLife: number): DiscreteKillTimeResult {
  return solveFromHitModel(extractHitModel(hits), targetLife)
}

function levelAdjustedAssumptions(
  assumptions: DamageAssumptions,
  level?: number,
  overrideArmour?: number,
): { assumptions: DamageAssumptions; level: number | null; enemyArmour: number; armourSource: AreaArmourSource } {
  if (level === undefined) {
    if (overrideArmour !== undefined) {
      const enemyArmour = validateOverrideArmour(overrideArmour)
      return {
        assumptions: { ...assumptions, enemy_armour: enemyArmour },
        level: assumptions.enemy_level ?? null,
        enemyArmour,
        armourSource: 'override',
      }
    }
    return {
      assumptions,
      level: assumptions.enemy_level ?? null,
      enemyArmour: assumptions.enemy_armour ?? 0,
      armourSource: 'table',
    }
  }
  const checkedLevel = assertMonsterLevel(level)
  const hasOverrideArmour = overrideArmour !== undefined
  const enemyArmour = hasOverrideArmour
    ? validateOverrideArmour(overrideArmour)
    : campaignTarget(checkedLevel).enemy_armour
  return {
    assumptions: { ...assumptions, enemy_level: checkedLevel, enemy_armour: enemyArmour },
    level: checkedLevel,
    enemyArmour,
    armourSource: hasOverrideArmour ? 'override' : 'table',
  }
}

export function estimateDiscreteKillTime(
  options: AreaLevelEvalOptions,
  targetLife: number,
  level?: number,
): DiscreteKillTimeResult {
  if (typeof targetLife !== 'number' || !Number.isFinite(targetLife) || targetLife <= 0) {
    throw new Error('Target Life must be a positive finite number')
  }
  const { assumptions } = levelAdjustedAssumptions(options.assumptions, level, options.overrideArmour)
  const lifeMult = mapLifeMultiplier(normalizeMapModifiers(assumptions.map_mods))
  const hits = calculateArmyHits([...options.units], options.mageLevel ?? 1, assumptions, options.supportProfiles ?? {})
  return estimateDiscreteKillTimeFromHits(hits, targetLife * lifeMult)
}

export function estimateAreaCadence(options: AreaLevelEvalOptions, level: number): AreaCadenceEstimate {
  const checkedLevel = assertMonsterLevel(level)
  const { assumptions, enemyArmour, armourSource } = levelAdjustedAssumptions(options.assumptions, checkedLevel, options.overrideArmour)
  const lifeMult = mapLifeMultiplier(normalizeMapModifiers(assumptions.map_mods))
  const hits = calculateArmyHits([...options.units], options.mageLevel ?? 1, assumptions, options.supportProfiles ?? {})
  const model = extractHitModel(hits)
  const byRarity = {} as Record<MonsterRarity, DiscreteKillTimeResult>
  for (const rarity of monsterRarities) {
    byRarity[rarity] = solveFromHitModel(model, monsterLifeAtLevel(checkedLevel, rarity) * lifeMult)
  }
  return {
    level: checkedLevel,
    enemyArmour,
    armourSource,
    continuousDps: model.continuousDps,
    poisonDps: model.poisonDps,
    totalHitRate: model.totalHitRate,
    byRarity,
  }
}

export function estimateBossEncounter(options: BossEncounterEvalOptions): BossEncounterEstimate {
  const effectiveLevel = options.assumptions.enemy_level !== undefined
    ? assertMonsterLevel(options.assumptions.enemy_level)
    : options.bossPreset.level
  const bossPreset = effectiveLevel === options.bossPreset.level
    ? options.bossPreset
    : resolveBossPreset(options.bossPreset.id, effectiveLevel)
  const hasOverrideArmour = options.overrideArmour !== undefined
  const effectiveArmour = hasOverrideArmour
    ? validateOverrideArmour(options.overrideArmour!)
    : (options.assumptions.enemy_armour ?? bossPreset.armour)
  const armourSource: 'boss preset' | 'supplied' =
    options.armourSource ?? (hasOverrideArmour || effectiveArmour !== bossPreset.armour ? 'supplied' : 'boss preset')
  const baseCold = options.assumptions.enemy_cold_resistance ?? bossPreset.resistances.cold
  const baseFire = options.assumptions.enemy_fire_resistance ?? bossPreset.resistances.fire
  const baseLightning = options.assumptions.enemy_lightning_resistance ?? bossPreset.resistances.lightning
  const baseChaos = options.assumptions.enemy_chaos_resistance ?? bossPreset.resistances.chaos
  const baseFreezeThreshold = options.assumptions.freeze_threshold ?? bossPreset.freezeThreshold
  const bossAssumptions: DamageAssumptions = {
    ...options.assumptions,
    enemy_level: bossPreset.level,
    enemy_armour: effectiveArmour,
    enemy_cold_resistance: baseCold,
    enemy_fire_resistance: baseFire,
    enemy_lightning_resistance: baseLightning,
    enemy_chaos_resistance: baseChaos,
    freeze_threshold: baseFreezeThreshold,
  }
  const mapMods = normalizeMapModifiers(bossAssumptions.map_mods)
  const lifeMult = mapLifeMultiplier(mapMods)
  const incomingDpsMult = mapIncomingDpsMultiplier(mapMods)
  const effectiveLife = bossPreset.life * lifeMult
  const baselineBossDps = bossPreset.baselineBossDps * incomingDpsMult
  const hits = options.precomputedHits
    ?? calculateArmyHits([...options.units], options.mageLevel ?? 1, bossAssumptions, options.supportProfiles ?? {})
  const cadence = estimateDiscreteKillTimeFromHits(hits, effectiveLife)
  const availableCapacity = options.precomputedAvailableCapacity !== undefined
    ? options.precomputedAvailableCapacity
    : calculateArmyCapacity(
        [...options.units],
        options.mageLevel ?? 1,
        bossAssumptions,
        options.supportProfiles ?? {},
        options.extraShield ?? 0,
      ).available
  const bossHoldSeconds = availableCapacity > 0 && baselineBossDps > 0
    ? availableCapacity / baselineBossDps
    : 0
  const armourBreak = options.precomputedArmourBreak
    ?? calculateArmyArmourBreak([...options.units], options.mageLevel ?? 1, bossAssumptions, options.supportProfiles ?? {})
  const effectiveResistances: BossResistances = {
    cold: effectiveMapElementalResistance(baseCold, mapMods),
    fire: effectiveMapElementalResistance(baseFire, mapMods),
    lightning: effectiveMapElementalResistance(baseLightning, mapMods),
    chaos: baseChaos,
  }
  const effectiveFreezeThreshold = effectiveMapFreezeThreshold(baseFreezeThreshold, mapMods)
  return {
    bossPreset,
    effectiveLife,
    effectiveArmour,
    armourSource,
    effectiveResistances,
    effectiveFreezeThreshold,
    mapLifeMultiplier: lifeMult,
    mapIncomingDpsMultiplier: incomingDpsMult,
    singleTargetDps: cadence.continuousDps,
    continuousKillSeconds: cadence.continuousSeconds,
    cadence,
    armourBreak,
    availableCapacity,
    baselineBossDps,
    bossHoldSeconds,
  }
}

const oneDecimal = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const wholeNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

export function formatOverkillPercent(percent: number | null): string {
  if (percent === null) return '—'
  if (percent <= 0) return '0%'
  if (percent < 0.05) return '<0.1%'
  if (percent >= 99.95 && percent < 100) return '>99.9%'
  return `${oneDecimal.format(percent)}%`
}

export function formatExpectedHits(hits: number | null): string {
  if (hits === null) return '—'
  if (hits === 0) return '0 (DoT)'
  if (hits >= 100) return `${wholeNumber.format(Math.round(hits))} hits`
  return `${oneDecimal.format(hits)} hits`
}
