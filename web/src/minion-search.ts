import { armyIceArmourMultiplier, armyShockMultiplier, ascendancyClassLabels, ascendancyTreePatch, ascendancyTreeSourceUrl, calculateArmyArmourBreak, cappedPoison, combinePoisonSources, corrosionArmourBreakPercent, defaultArmourBreakHorizonSeconds, defaultFreezeWindow, defaultRageMode, derivedArmourBreakUptime, effectiveGemLevelWithSupports, effectiveMapElementalResistance, hasMinionMastery, hasNoModeledHits, iceArmourCapacityMultiplier, isFrostMageProfile, isMeleeProfile, mapModifiersProvenanceNote, maxEffectiveGemLevel, maxFreezePressure, minFreezePressure, minionActionTiming, normalizeMinionPresence, pobUnholyMightSourceUrl, rageDamageMorePerStack, rageDecayDelaySeconds, rageDecayPerSecond, rageGainIcdSeconds, rageSupportSpec, resolveAscendancy, resolveEffectiveMapModifiers, shockMultiplierFor, defaultRankingObjective, hasNativeLightningHit, calculateArmy, calculateArmyMetrics, calculateFreezeControl, minionFiringUptime, rankingObjectiveWeights, sceptreModsProvenanceNote, sceptreModSourceUrl, scoreArmyMetrics, supportValues, validateArmourBreakHorizon, validateAscendancy, validateSceptreMods } from './minion-budget.ts'
import type { ArmyMetricBound, AscendancyOverrides, LichAscendancyOverrides, MapModifiers, PoisonTotals, RageFreezeSource, RankingObjective, ArmyScoreReference, AssumptionEvidence, DamageAssumptions, DamageMetric, FreezeCalibration, MinionUnit, SceptreMods, SupportProfiles } from './minion-budget.ts'
import type { AttributeCostTuple, PlanningSnapshot, SkillGemInventory, SupportGemInventory } from './minion-planning.ts'
import { attributeCostsForSupports, attributeIndex, attributeLimitsFit, baseSpiritForSkillGem, defaultCompanionLimit, effectiveLevelForSkillGem, isSkillGemLevelSupported, isSupportInventoryAllUnlimited, isUndeadMinion, matchSkillInventory, matchSupportInventory, orderReservationModifiers, reservationEfficiency, reservationScopeLabel, skillGemLevels, skillInventoryTotal, supportAttributes, supportGemLevels, supportInventorySuffixes, supportSocketRange } from './minion-planning.ts'

type Group = PlanningSnapshot['groups'][number]
type Support = PlanningSnapshot['catalog']['supports'][number]
type Metrics = ArmyMetricBound
export interface MinionAllocation { group: string; count: number; supports: string[]; skillGemLevel?: number }
// Deterministic, locale-independent UTF-16 code-unit order for opaque JSON IDs.
// Single-level and context-free, so prefix-free JSON array keys factor cleanly across class products in every locale.
export const compareCodeUnits = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export const totalSupportGems = (candidate: Pick<MinionCandidate, 'allocations'>) =>
  Array.isArray(candidate.allocations)
    ? candidate.allocations.reduce((total, a) => total + (a.count > 0 && Array.isArray(a.supports) ? a.supports.length : 0), 0)
    : 0

export interface MinionSearchPolicy {
  allowedGroups?: string[]
  allowedSupports?: string[]
  requiredGroups?: string[]
  allowedTypes?: string[]
  requiredTypes?: string[]
  fixedSupports?: Record<string, string[]>
  damageMultipliers?: Record<string, number>
}
interface ResourceUse { spirit: { min: number; max: number; remaining: number } }
export interface MinionCandidate {
  id: string
  allocations: MinionAllocation[]
  units: MinionUnit[]
  revivingTypes: string[]
  metrics: Metrics
  resources: ResourceUse
  assumptions: ({ scope: string; value: unknown } & AssumptionEvidence)[]
}
const ensure = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
const integer = (value: unknown, min = 0) => Number.isSafeInteger(value) && (value as number) >= min
const validSockets = (value: unknown): value is number => integer(value, supportSocketRange[0]) && (value as number) <= supportSocketRange[1]
const groupSockets = (g: Group) => g.inputs.supportSockets.value!
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const list = (value: unknown): value is string[] => Array.isArray(value) && [...value].every(v => typeof v === 'string') && new Set(value).size === value.length
// JSON would otherwise disguise NaN/Infinity as a valid nullable input on replay.
const cacheKey = (value: unknown) => JSON.stringify(value, (_key, field) => {
  ensure(typeof field !== 'number' || Number.isFinite(field), 'Non-finite search cache input')
  return field
})
const emptyMetrics = (): Metrics => ({ damage: { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, freezePressure: { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, durability: 0 })
type FitWeights = ReturnType<typeof rankingObjectiveWeights>
// Additive Fit part of one objective. Timely control is nonlinear and bounded separately.
const damageCapacityFit = (metrics: Metrics, metric: DamageMetric, reference: ArmyScoreReference, shock: number, weights: FitWeights, iceArmour = 1) => {
  const ratio = (value: number, maximum: number) => maximum > 0 ? value / maximum : 0
  return weights.damage * ratio(metrics.damage[metric] * shock, reference.damage) + weights.durability * ratio(metrics.durability * iceArmour, reference.durability)
}
const buffKey = (shock: number, iceArmour: number, armourBroken = false) => `${shock}:${iceArmour}:${armourBroken ? 1 : 0}`
const fitUpperAt = (fitUpper: Map<string, number>, shock: number, iceArmour: number, uptime: number) => {
  if (uptime <= 0) return fitUpper.get(buffKey(shock, iceArmour, false))!
  if (uptime >= 1) return fitUpper.get(buffKey(shock, iceArmour, true))!
  return (1 - uptime) * fitUpper.get(buffKey(shock, iceArmour, false))! + uptime * fitUpper.get(buffKey(shock, iceArmour, true))!
}
function blendMetrics(unbroken: Metrics, broken: Metrics, uptime: number): Metrics {
  if (uptime <= 0) return unbroken
  if (uptime >= 1) return broken
  const oneMinus = 1 - uptime
  const blend = (a: number, b: number) => oneMinus * a + uptime * b
  return {
    damage: {
      singleTarget: blend(unbroken.damage.singleTarget, broken.damage.singleTarget),
      multipleMobs: blend(unbroken.damage.multipleMobs, broken.damage.multipleMobs),
      averageDps: blend(unbroken.damage.averageDps, broken.damage.averageDps),
    },
    freezePressure: unbroken.freezePressure,
    durability: unbroken.durability,
    ...(unbroken.rageFreeze ? { rageFreeze: unbroken.rageFreeze } : {}),
    ...(unbroken.poison && broken.poison ? {
      poison: {
        ...unbroken.poison,
        direct: {
          singleTarget: blend(unbroken.poison.direct.singleTarget, broken.poison.direct.singleTarget),
          multipleMobs: blend(unbroken.poison.direct.multipleMobs, broken.poison.direct.multipleMobs),
        },
      },
    } : {}),
  }
}
// A zero control weight needs no control bound. Fit then ignores Freeze, while the raw
// Freeze pressure bound stays in place for the exact protection tie-break.
const controlFitUpper = (upper: Metrics, metric: DamageMetric, calibration: FreezeCalibration, weights: FitWeights) => {
  if (weights.timelyControl === 0) return 0
  const control = calculateFreezeControl(upper, calibration)
  return weights.timelyControl * (metric === 'averageDps' ? control.averageDps : control[metric].score)
}

type TierTuple = readonly [number, number, number, number, number]
function loadoutTierCounts(supports: readonly string[], supportMap: Map<string, Support>): [number, number, number, number, number] {
  const counts: [number, number, number, number, number] = [0, 0, 0, 0, 0]
  for (const name of supports) counts[supportMap.get(name)!.tier - 1]++
  return counts
}
// Packs five counts (each 0..5 for a single skill group) into one 15-bit integer key.
const packTierCounts = (counts: TierTuple) => counts[0] | (counts[1] << 3) | (counts[2] << 6) | (counts[3] << 9) | (counts[4] << 12)

function validSupportInventory(value: unknown): value is SupportGemInventory {
  if (!Array.isArray(value) || value.length !== 5) return false
  let finiteSum = 0
  for (const v of value) {
    if (v === Infinity) continue
    if (!integer(v)) return false
    finiteSum += v
  }
  return Number.isSafeInteger(finiteSum)
}

function validSkillInventory(value: unknown): value is SkillGemInventory {
  if (!Array.isArray(value) || value.length !== 20) return false
  let finiteSum = 0
  for (const v of value) {
    if (v === Infinity) continue
    if (!integer(v)) return false
    finiteSum += v
  }
  return Number.isSafeInteger(finiteSum)
}

function resolveSnapshotAndAssumptions(snapshot: PlanningSnapshot, assumptions: DamageAssumptions): { snapshot: PlanningSnapshot; assumptions: DamageAssumptions } {
  const explicitMods = validateSceptreMods(assumptions.sceptre_mods)
  const fromResourcesMods = validateSceptreMods(snapshot.resources.sceptreMods ?? undefined)
  const mods: SceptreMods | undefined = explicitMods ?? fromResourcesMods
  const explicitAsc = validateAscendancy(assumptions.ascendancy)
  const fromResourcesAsc = validateAscendancy(snapshot.resources.ascendancy?.config ?? undefined)
  const asc: AscendancyOverrides | undefined = explicitAsc ?? fromResourcesAsc
  const mapMods: MapModifiers | undefined = resolveEffectiveMapModifiers(assumptions, snapshot.resources.mapMods)
  let nextSnapshot = snapshot
  const nextResourceMapMods = mapMods ?? null
  if ((nextSnapshot.resources.mapMods ?? null) !== nextResourceMapMods) {
    nextSnapshot = { ...nextSnapshot, resources: { ...nextSnapshot.resources, mapMods: nextResourceMapMods } }
  }
  let next = assumptions
  if (mods === undefined) {
    if (next.sceptre_mods !== undefined) {
      const { sceptre_mods: _removed, ...rest } = next
      next = rest
    }
  } else if (next.sceptre_mods !== mods) {
    next = { ...next, sceptre_mods: mods }
  }
  if (asc === undefined) {
    if (next.ascendancy !== undefined) {
      const { ascendancy: _removed, ...rest } = next
      next = rest
    }
  } else if (next.ascendancy !== asc) {
    next = { ...next, ascendancy: asc }
  }
  if (mapMods === undefined) {
    if (next.map_mods !== undefined) {
      const { map_mods: _removed, ...rest } = next
      next = rest
    }
  } else if (next.map_mods !== mapMods) {
    next = { ...next, map_mods: mapMods }
  }
  return { snapshot: nextSnapshot, assumptions: next }
}

function prepare(snapshot: PlanningSnapshot, policy: MinionSearchPolicy) {
  const inventory = snapshot.resources.supportGemsByLevel ?? null
  ensure(inventory === null || validSupportInventory(inventory), 'Support gems by level must be five nonnegative whole numbers or Infinity')
  const skillInventory = snapshot.resources.skillGemsByLevel ?? null
  ensure(skillInventory === null || validSkillInventory(skillInventory), 'Skill gems by level must be twenty nonnegative whole numbers or Infinity')
  const gemLevelBonus = snapshot.resources.gemLevelBonus ?? 0
  ensure(integer(gemLevelBonus), 'Gem level bonus must be a nonnegative whole number')
  const extraShield = snapshot.resources.extraShield ?? 0
  ensure(typeof extraShield === 'number' && Number.isFinite(extraShield) && extraShield >= 0, 'Extra shield must be a nonnegative finite number')
  const attributeLimits = snapshot.resources.attributeLimits ?? null
  ensure(attributeLimits === null || Array.isArray(attributeLimits) && attributeLimits.length === 3 && attributeLimits.every(v => v === null || integer(v)), 'Support attribute limits must be three optional nonnegative whole numbers')
  const cap = snapshot.resources.maxSupportGems
  ensure(cap === null || integer(cap), 'Support gem limit must be a nonnegative whole number')
  const inventorySuffixes = inventory === null || isSupportInventoryAllUnlimited(inventory) ? null : supportInventorySuffixes(inventory)
  const finiteSuffixStart = inventorySuffixes === null ? 5 : inventorySuffixes.findIndex(Number.isFinite)
  const effectiveCap = inventory !== null
    ? (inventorySuffixes !== null && Number.isFinite(inventorySuffixes[0]) ? inventorySuffixes[0] : null)
    : cap
  const supportFitsAttribute = (s: Support) => {
    if (attributeLimits === null) return true
    const limit = attributeLimits[attributeIndex(s.attribute)]
    return limit === null || s.attribute_cost <= limit
  }
  ensure(validSockets(snapshot.resources.supportSockets), 'Support sockets must be a whole number from 2 to 5')
  for (const g of snapshot.groups) ensure(validSockets(g.inputs.supportSockets.value), `Support sockets for ${g.id} must be a whole number from 2 to 5`)
  ensure(object(policy), 'Search policy must be an object')
  for (const key of Object.keys(policy)) ensure(['allowedGroups', 'allowedSupports', 'requiredGroups', 'allowedTypes', 'requiredTypes', 'fixedSupports', 'damageMultipliers'].includes(key), `Unsupported search policy field: ${key}`)
  const groups = new Map(snapshot.groups.map(g => [g.id, g]))
  const types = new Set(snapshot.groups.map(g => g.revivingType))
  for (const key of ['allowedGroups', 'requiredGroups', 'allowedTypes', 'requiredTypes'] as const) {
    const values = policy[key]
    ensure(values === undefined || list(values) && values.every(v => key.endsWith('Groups') ? groups.has(v) : types.has(v)), `Invalid ${key}`)
  }
  const supports = new Map(snapshot.catalog.supports.flatMap(s => [s.name, ...s.aliases].map(name => [name, s] as const)))
  const canonical = (names: string[]) => names.map(name => supports.get(name)?.name ?? name).sort()
  ensure(policy.allowedSupports === undefined || list(policy.allowedSupports) && policy.allowedSupports.every(name => supports.has(name)), 'Invalid allowed supports')
  const allowedSupports = policy.allowedSupports === undefined ? null : new Set(canonical(policy.allowedSupports))
  const supportAllowed = (s: Support) => allowedSupports === null || allowedSupports.has(s.name)
  ensure(policy.fixedSupports === undefined || object(policy.fixedSupports), 'Invalid fixed supports')
  const fixed = new Map<string, string[]>()
  for (const [id, names] of Object.entries(policy.fixedSupports ?? {})) {
    ensure(groups.has(id) && list(names) && names.every(name => supports.has(name)), `Invalid fixed supports: ${id}`)
    const normalized = canonical(names)
    ensure(new Set(normalized).size === normalized.length, `Duplicate fixed support aliases: ${id}`)
    fixed.set(id, normalized)
  }
  ensure(policy.damageMultipliers === undefined || object(policy.damageMultipliers), 'Invalid damage multipliers')
  for (const [id, value] of Object.entries(policy.damageMultipliers ?? {})) ensure(groups.has(id) && Number.isFinite(value) && value > 0, `Invalid damage multiplier: ${id}`)
  const allowed = (g: Group) => (policy.allowedGroups === undefined || policy.allowedGroups.includes(g.id)) && (policy.allowedTypes === undefined || policy.allowedTypes.includes(g.revivingType)) && g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true)
  const eligible = (g: Group) => g.eligible
  const contextual = (g: Group, s: Support) => s.context === null || fixed.get(g.id)?.includes(s.name) === true && policy.damageMultipliers?.[g.id] !== undefined
  const required = new Set([...(policy.requiredGroups ?? []), ...fixed.keys(), ...Object.keys(policy.damageMultipliers ?? {})])
  return { groups, supports, canonical, fixed, allowed, eligible, contextual, required, supportAllowed, inventory, inventorySuffixes, finiteSuffixStart, effectiveCap, skillInventory, gemLevelBonus, extraShield, attributeLimits, supportFitsAttribute }
}

// When the Rattling Sceptre free-Warrior grant is active, partial supports are allowed, and
// Target Life is unset (enemy_life === undefined), adding the free Warriors with 0 supports
// costs 0 Spirit, 0 support gems, 0 attributes, 0 Uncut Skill Gems and 0 Companion slots while
// adding nonnegative DPS, durability, Freeze pressure and Undead reviving Muster credit.
// Every Warrior-free lineup is then dominated, so exact search requires 'warrior' without
// reporting it as a user-pinned group. With Target Life set, extra Warrior damage shortens
// kill time and can lower Freeze-control score, so free Warriors are not forced there.
export function isFreeWarriorForced(
  snapshot: PlanningSnapshot,
  assumptions: Pick<DamageAssumptions, 'enemy_life'>,
  context: {
    groups: Map<string, Group>
    allowed: (g: Group) => boolean
    eligible: (g: Group) => boolean
  },
  fullSupportSets = false,
): boolean {
  if (fullSupportSets || snapshot.resources.requireFullSupports || assumptions.enemy_life !== undefined) return false
  const warrior = context.groups.get('warrior')
  return warrior !== undefined
    && warrior.grantAvailable
    && warrior.freeCount > 0
    && warrior.freeCount <= warrior.skill.max_count
    && context.eligible(warrior)
    && context.allowed(warrior)
}

export function unitFor(g: Group, allocation: MinionAllocation, policy: MinionSearchPolicy = {}, gemLevelBonus = 0): MinionUnit {
  const effectiveLevel = allocation.skillGemLevel === undefined
    ? g.inputs.effectiveLevel.value!
    : effectiveLevelForSkillGem(g, allocation.skillGemLevel, gemLevelBonus)
  const combatLevel = effectiveLevel !== null && Number.isInteger(effectiveLevel) && effectiveLevel >= 1 && effectiveLevel <= maxEffectiveGemLevel
    ? effectiveGemLevelWithSupports(effectiveLevel, allocation.supports)
    : effectiveLevel
  const baseSpirit = baseSpiritForSkillGem(g, allocation.skillGemLevel, gemLevelBonus, allocation.supports)!
  const quality = g.inputs.quality.value ?? 0
  const actorsPerCount = g.skill.pack && g.skill.model_levels && combatLevel >= g.skill.model_levels[0] && combatLevel <= g.skill.model_levels[1]
    ? g.skill.pack.sizes[combatLevel - g.skill.model_levels[0]] + (g.skill.pack.quality_per_actor ? Math.floor(quality / g.skill.pack.quality_per_actor) : 0)
    : g.actorsPerCount
  return {
    name: g.skill.name, count: allocation.count, free_count: g.freeCount,
    ...(actorsPerCount !== null && (g.skill.pack || actorsPerCount > 1) ? { actors_per_count: actorsPerCount } : {}),
    base_spirit: [...baseSpirit], role: 'Generated regular candidate', spectre: g.species !== null,
    damage_profile: g.skill.profiles[0], effective_level: effectiveLevel, quality,
    supports: allocation.supports,
    damage_multiplier: policy.damageMultipliers?.[g.id] ?? 1,
    presence: { ...g.inputs.presence.value! },
    impact_radius_units: g.skill.delivery.values.impact_radius_units.value,
    ...(g.skill.poison ? { poison: { chance: g.skill.poison.chance, ...(g.skill.poison.duration_seconds === undefined ? {} : { duration: g.skill.poison.duration_seconds }), ...(g.skill.poison.magnitude === undefined ? {} : { magnitude: g.skill.poison.magnitude }) } } : {}),
  }
}

// Default build context only. Increased Companion capacity needs explicit modeling.
export const companionsFit = (allocations: MinionAllocation[], groups: Map<string, Group>) => allocations.reduce((n, a) => n + (groups.get(a.group)?.skill.tags.includes('companion') ? a.count : 0), 0) <= defaultCompanionLimit

function resourcesFor(snapshot: PlanningSnapshot, allocations: MinionAllocation[], policy: MinionSearchPolicy, context: ReturnType<typeof prepare>, partial = false, fullSupportSets = false) {
  const reasons: string[] = []
  const use: ResourceUse = { spirit: { min: 0, max: 0, remaining: 0 } }
  const active = allocations.filter(a => a.count > 0)
  let supportGems = 0
  const selectedTiers: number[] = []
  const usedAttr: [number, number, number] = [0, 0, 0]
  const usedSkillGems = context.skillInventory === null ? null : new Array<number>(20).fill(0)
  const unassignedSkillMinCuts: number[] = []
  const priceable: { g: Group; a: MinionAllocation }[] = []
  for (const a of allocations) {
    const g = context.groups.get(a.group)
    if (!g || !integer(a.count) || !list(a.supports)) { reasons.push(`Invalid allocation: ${a.group}`); continue }
    if (a.count === 0) { if (a.supports.length) reasons.push(`Inactive supports: ${g.id}`); continue }
    if (context.skillInventory === null) {
      if (a.skillGemLevel !== undefined) reasons.push(`Invalid skill gem level: ${g.id}`)
    } else if (!g.usesSkillGem) {
      if (a.skillGemLevel !== undefined) reasons.push(`Invalid skill gem level: ${g.id}`)
    } else if (a.skillGemLevel !== undefined) {
      if (!integer(a.skillGemLevel, 1) || a.skillGemLevel > 20 || a.skillGemLevel < g.skill.min_cut_level!) {
        reasons.push(`Invalid skill gem level: ${g.id}`)
      } else if (!isSkillGemLevelSupported(g, a.skillGemLevel, context.gemLevelBonus)) {
        reasons.push(`Unsupported effective level: ${g.id}`)
      } else {
        usedSkillGems![a.skillGemLevel - 1]++
      }
    } else {
      unassignedSkillMinCuts.push(g.skill.min_cut_level!)
    }
    supportGems += a.supports.length
    if (!context.allowed(g) || !context.eligible(g)) reasons.push(`Unavailable group: ${g.id}`)
    if (a.count < Math.max(1, g.freeCount) || a.count > g.skill.max_count) { reasons.push(`Count bounds: ${g.id}`); continue }
    const sockets = groupSockets(g)
    if (a.supports.length > sockets) reasons.push(`Support socket limit (${sockets}): ${g.id}`)
    const selected = a.supports.map(name => context.supports.get(name))
    if (selected.some(s => !s)) { reasons.push(`Unknown support: ${g.id}`); continue }
    const supports = selected as Support[]
    for (const s of supports) {
      selectedTiers.push(s.tier)
      usedAttr[attributeIndex(s.attribute)] += s.attribute_cost
    }
    const families = supports.map(s => s.family), exclusions = supports.map(s => s.model_exclusion_group).filter(v => v !== null)
    if (new Set(families).size !== families.length || new Set(exclusions).size !== exclusions.length) reasons.push(`Support families/model exclusions: ${g.id}`)
    if (supports.some(s => !s.compatible_groups.includes(g.id) || s.name === 'Muster' && !isUndeadMinion(g.skill))) reasons.push(`Incompatible support: ${g.id}`)
    if (supports.some(s => !context.supportAllowed(s))) reasons.push(`Excluded support: ${g.id}`)
    if (supports.some(s => !context.contextual(g, s))) reasons.push(`Unresolved contextual support: ${g.id}`)
    if (context.fixed.get(g.id)?.some(name => !a.supports.includes(name))) reasons.push(`Required supports: ${g.id}`)
    priceable.push({ g, a })
  }
  if (context.skillInventory !== null) {
    let skillOverflow = false
    const remaining = new Array<number>(20)
    for (let i = 0; i < 20; i++) {
      remaining[i] = context.skillInventory[i] - usedSkillGems![i]
      if (remaining[i] < 0) skillOverflow = true
    }
    if (skillOverflow || unassignedSkillMinCuts.length && matchSkillInventory(unassignedSkillMinCuts, remaining) === null) {
      reasons.push('Skill gem inventory')
    }
  }
  if (context.inventory !== null) {
    if (matchSupportInventory(selectedTiers, context.inventory) === null) reasons.push('Support gem inventory')
    else if (fullSupportSets && context.inventorySuffixes !== null && priceable.some(({ g }) => context.inventorySuffixes![0] < groupSockets(g))) reasons.push('Support gem inventory')
  } else if (context.effectiveCap !== null && (supportGems > context.effectiveCap || (fullSupportSets && priceable.some(({ g }) => groupSockets(g) > context.effectiveCap!)))) {
    reasons.push('Support gem budget')
  }
  if (context.attributeLimits !== null && !attributeLimitsFit(usedAttr, context.attributeLimits)) {
    reasons.push('Support attribute limits')
  }
  if (new Set(allocations.map(a => a.group)).size !== allocations.length) reasons.push('Duplicate skill group')
  if (!companionsFit(active, context.groups)) reasons.push('Default Companion limit: one Companion')
  if (!partial) {
    if ([...context.required].some(id => !active.some(a => a.group === id))) reasons.push('Required skill groups')
    const musterScoped = [...context.fixed.values()].some(names => names.includes('Muster'))
    if ((policy.requiredTypes ?? []).some(type => !active.some(a => suppliesType(context.groups.get(a.group)!, type, musterScoped)))) reasons.push('Required reviving types')
  }
  for (const { g, a } of priceable) {
    if (reasons.length > 0 && a.supports.includes('Minion Mastery')) continue
    const baseSpirit = baseSpiritForSkillGem(g, a.skillGemLevel, context.gemLevelBonus, a.supports)
    if (baseSpirit !== null) {
      const efficiency = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
      const budget = calculateArmy([unitFor(g, a, policy, context.gemLevelBonus)], efficiency)
      use.spirit.min += budget.min; use.spirit.max += budget.max
    }
  }
  const spirit = snapshot.resources.spirit.value
  if (spirit === null) reasons.push('Unknown total Spirit')
  else { use.spirit.remaining = spirit - use.spirit.max; if (use.spirit.remaining < 0) reasons.push('Spirit budget') }
  return { reasons: [...new Set(reasons)], use }
}

const suppliesType = (g: Group | undefined, type: string, undeadOnly = false) => g !== undefined && g.revivingType === type && (!undeadOnly || isUndeadMinion(g.skill))

// One summon without Shock or Ice Armour. Army metrics scale these by count, then apply army-wide buffs (metricsFor).
// armourBreak specifies the applied Fully Broken Armour uptime (0 = unbroken, 1 = fully broken, or any fraction in 0..1).
export function contributionInputs(unit: MinionUnit, assumptions: DamageAssumptions, extraShield = 0, armourBreak: boolean | number = false): [MinionUnit[], number, DamageAssumptions, SupportProfiles, number] {
  const uptime = typeof armourBreak === 'number' ? armourBreak : armourBreak ? 1 : 0
  return [[{ ...unit, count: 1 }], 1, { ...assumptions, shock_uptime: 0, ice_armour_uptime: 0, armour_break_uptime: uptime }, {}, extraShield]
}

function unitKeyPrefix(unit: MinionUnit): string {
  const p = unit.presence
  const poison = unit.poison
  return `${unit.name}\0${unit.actors_per_count ?? ''}\0${unit.free_count ?? ''}\0${unit.base_spirit[0]},${unit.base_spirit[1]}\0${unit.spectre ? 1 : 0}\0${unit.damage_profile ?? ''}\0${unit.effective_level ?? ''}\0${unit.quality ?? ''}\0${unit.damage_multiplier ?? ''}\0${p ? `${p.present ?? ''},${p.acting ?? ''}` : ''}\0${unit.impact_radius_units ?? ''}\0${poison ? `${poison.chance},${poison.duration ?? ''},${poison.magnitude ?? ''}` : ''}`
}

function contributionFor(unit: MinionUnit, assumptions: DamageAssumptions, cache: Map<string, Metrics>, extraShield = 0, armourBreak: boolean | number = false, assumptionsKey?: string, unitPrefix?: string, resolvedAssumptions?: DamageAssumptions) {
  // Key the exact calculator arguments so changing an input cannot reuse stale metrics.
  const uptime = typeof armourBreak === 'number' ? armourBreak : armourBreak ? 1 : 0
  const normalizedUnit = unit.count === 1 ? unit : { ...unit, count: 1 }
  const aKey = assumptionsKey ?? JSON.stringify({ ...assumptions, shock_uptime: 0, ice_armour_uptime: 0, armour_break_uptime: uptime })
  const supportsKey = normalizedUnit.supports?.length ? normalizedUnit.supports.join('\0') : ''
  const key = `${unitPrefix ?? unitKeyPrefix(normalizedUnit)}\x01${supportsKey}\x01${aKey}\x01${extraShield}\x01${uptime}`
  let contribution = cache.get(key)
  if (!contribution) {
    const calcAssumptions = resolvedAssumptions ?? { ...assumptions, shock_uptime: 0, ice_armour_uptime: 0, armour_break_uptime: uptime }
    contribution = calculateArmyMetrics([normalizedUnit], 1, calcAssumptions, {}, extraShield, undefined, uptime)
    cache.set(key, contribution)
  }
  return contribution
}

interface PreparedLoadout {
  readonly contribution: Metrics
  readonly brokenContribution: Metrics
  readonly shock: number
  readonly iceArmour: number
  readonly nativeBreakRate: number
  readonly corrosionBreakFactor: number
  readonly singleCorrosionBreakRate: number
  readonly maxSingleBreakRate: number
  readonly identity: string
  readonly suffixes: TierTuple
  readonly tierKey: number
  readonly attrCosts: AttributeCostTuple
  readonly unitCost: { readonly min: number; readonly max: number }
}

function armyArmourBreakRate(loadouts: readonly PreparedLoadout[], counts: readonly number[], shock: number): number {
  let nativeTotal = 0
  let anyCorrosion = false
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] === 0) continue
    nativeTotal += loadouts[i].nativeBreakRate * counts[i]
    if (loadouts[i].corrosionBreakFactor > 0) anyCorrosion = true
  }
  if (!anyCorrosion) return nativeTotal
  const sources: PoisonTotals[] = []
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i]
    if (count === 0) continue
    const p = loadouts[i].contribution.poison
    if (p) {
      sources.push({
        singleTarget: { damage: p.singleTarget.damage * count, stacks: p.singleTarget.stacks * count },
        multipleMobs: { damage: p.multipleMobs.damage * count, stacks: p.multipleMobs.stacks * count },
        capacity: p.capacity,
      })
    }
  }
  const combined = combinePoisonSources(sources)
  if (!combined) return nativeTotal
  let corrosionTotal = 0
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i]
    if (count === 0) continue
    const factor = loadouts[i].corrosionBreakFactor
    const p = loadouts[i].contribution.poison
    if (factor > 0 && p) {
      const scale = combined.scaleFor(p.capacity.singleTarget, 'singleTarget')
      corrosionTotal += factor * p.singleTarget.damage * count * scale * shock
    }
  }
  return nativeTotal + corrosionTotal
}

// Strictly-dominated Tier I -> Tier II support pairs (same attribute & +5 cost, same compatibility,
// zero Spirit cost, and higher tier is >= lower tier on every metric, buff and Armour Break rate).
// Meat Shield I (-35%/-35%) vs Meat Shield II (-40%/-40%), Feeding Frenzy I (+30%/+20% taken) vs
// Feeding Frenzy II (+35%/+30% taken), and Deadly Poison I (0.75 hit / 1.75 Poison) vs Deadly Poison II
// (0.70 hit / 2.00 Poison) are real tradeoffs and are NEVER included here. Swift Affliction I/II also stay
// out so exact UTF-16 tie-breaking ("Swift Affliction I" < "Swift Affliction II") on saturated stacks and
// multi-source Poison stay exact.
const DOMINATED_SUPPORT_TIERS: readonly (readonly [lower: string, higher: string])[] = [
  ['Multishot I', 'Multishot II'],
  ['Brutality I', 'Brutality II'],
  ['Elemental Armament I', 'Elemental Armament II'],
  ['Rapid Casting I', 'Rapid Casting II'],
  ['Rapid Attacks I', 'Rapid Attacks II'],
  ['Pierce I', 'Pierce II'],
  ['Magnified Area I', 'Magnified Area II'],
  ['Armour Demolisher I', 'Armour Demolisher II'],
  ['Rage I', 'Rage II'],
]
const ALL_DOMINATED_LOWER_TIERS: ReadonlySet<string> = new Set(DOMINATED_SUPPORT_TIERS.map(([lower]) => lower))
const EMPTY_DOMINATED_TIERS: ReadonlySet<string> = new Set()
const isArmourDemolisherSupport = (name: string) => name === 'Armour Demolisher I' || name === 'Armour Demolisher II'
const isPoisonScalingSupport = (name: string) =>
  name === 'Escalating Poison'
  || name === 'Deadly Poison I'
  || name === 'Deadly Poison II'
  || name === 'Swift Affliction I'
  || name === 'Swift Affliction II'
const purePhysicalBaseProfiles: ReadonlySet<string> = new Set([
  'warrior', 'sniper', 'reaver', 'brute', 'hound', 'wolf_pack', 'rhoa_companion',
  'ravenous_swarm', 'gargantuan_wasp', 'plague_harvester', 'faridun_impaler', 'forgotten_stag',
])

interface PreparedGroupOrdering {
  sets: string[][]
  alternatives: Map<string[], string[][]>
  fitUpper: Map<string, number>
  referenceFrontiers: Map<string, string[][]>
  baseOrdering?: PreparedGroupOrdering
  musterOnlySets?: string[][]
}

interface PreparedLoadoutsResult {
  loadouts: Map<string[], PreparedLoadout>
  byIdentity: Map<string, PreparedLoadout>
  upper: Metrics
  upperBroken: Metrics
  cost: ReturnType<typeof calculateArmy>
  hasVaryingCost: boolean
  contribution: (supports: string[]) => Metrics
  shock: (supports: string[]) => number
  iceArmour: (supports: string[]) => number
  maxBreakRateAt: (shock: number) => number
  orderings: Map<string, PreparedGroupOrdering>
  baseGroup?: PreparedLoadoutsResult
  musterOnlyLoadouts?: Map<string[], PreparedLoadout>
}

function canSupportSetFitGroup(
  g: Group,
  supportNames: readonly string[],
  sockets: number,
  context: ReturnType<typeof prepare>,
  fullSupportSets = false,
): boolean {
  if (supportNames.length > sockets) return false
  if (context.inventory === null && context.effectiveCap !== null && (supportNames.length > context.effectiveCap || (fullSupportSets && sockets > context.effectiveCap))) return false
  if (fullSupportSets && context.inventorySuffixes !== null && context.inventorySuffixes[0] < sockets) return false
  const tiers: number[] = []
  const usedAttr: [number, number, number] = [0, 0, 0]
  const families = new Set<string>()
  const exclusions = new Set<string>()
  for (const name of supportNames) {
    const s = context.supports.get(name)
    if (!s) return false
    if (!context.supportAllowed(s)) return false
    if (!s.compatible_groups.includes(g.id) || (s.name === 'Muster' && !isUndeadMinion(g.skill))) return false
    if (!context.contextual(g, s)) return false
    if (families.has(s.family)) return false
    families.add(s.family)
    if (s.model_exclusion_group !== null) {
      if (exclusions.has(s.model_exclusion_group)) return false
      exclusions.add(s.model_exclusion_group)
    }
    tiers.push(s.tier)
    usedAttr[attributeIndex(s.attribute)] += s.attribute_cost
  }
  if (context.inventory !== null && matchSupportInventory(tiers, context.inventory) === null) return false
  if (context.attributeLimits !== null && !attributeLimitsFit(usedAttr, context.attributeLimits)) return false
  return true
}

function canMasteryEnterGroup(g: Group, required: readonly string[], sockets: number, context: ReturnType<typeof prepare>, fullSupportSets = false): boolean {
  const candidate = required.includes('Minion Mastery') ? required : [...required, 'Minion Mastery']
  return canSupportSetFitGroup(g, candidate, sockets, context, fullSupportSets)
}

function prepareLoadouts(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, policy: MinionSearchPolicy, context: ReturnType<typeof prepare>, g: Group, cache: Map<string, Metrics>, musterMultiplier?: number, fullSupportSets = false, skillGemLevel?: number, skipDominatedLowerTiers: ReadonlySet<string> = EMPTY_DOMINATED_TIERS, computeBroken = false, baseGroup?: PreparedLoadoutsResult, skipZeroPenetration = false): PreparedLoadoutsResult {
  const sockets = groupSockets(g)
  const required = context.fixed.get(g.id) ?? []
  const loadouts = baseGroup ? new Map(baseGroup.loadouts) : new Map<string[], PreparedLoadout>()
  const gemField = skillGemLevel === undefined ? {} : { skillGemLevel }
  let musterOnlyLoadouts: Map<string[], PreparedLoadout> | undefined
  if (!baseGroup) {
    const assumptions0: DamageAssumptions = { ...assumptions, shock_uptime: 0, ice_armour_uptime: 0, armour_break_uptime: 0 }
    const assumptions1: DamageAssumptions | undefined = computeBroken ? { ...assumptions, shock_uptime: 0, ice_armour_uptime: 0, armour_break_uptime: 1 } : undefined
    const shockAssumptions: DamageAssumptions = { ...assumptions, shock_uptime: 1 }
    const iceAssumptions = { ice_armour_uptime: 1 }
    const aKey0 = JSON.stringify(assumptions0)
    const aKey1 = computeBroken ? JSON.stringify(assumptions1) : ''
    const enemyArmour = assumptions.enemy_armour ?? 0
    const manualUptime = assumptions.armour_break_uptime
    const derivedMode = manualUptime === undefined
    const groupHasNativeBreak = g.skill.profiles.includes('ravenous_swarm')
    const groupHasPoison = Boolean(g.skill.poison?.chance)
    const canPotentiallyBreak = !fullSupportSets && (groupHasNativeBreak || groupHasPoison) && enemyArmour > 0 && minionFiringUptime(g.skill.profiles[0], assumptions, g.inputs.presence.value!) > 0
    const chaosNotImmune = canPotentiallyBreak && (assumptions.enemy_chaos_resistance ?? 0) < 100
    const groupCanUseCorrosion = fullSupportSets
      ? groupHasPoison
      : canPotentiallyBreak && groupHasPoison && chaosNotImmune
        && (derivedMode || manualUptime > 0 && !groupHasNativeBreak)
    const corrosionSupport = context.supports.get('Corrosion')
    const corrosionAvailable = required.includes('Corrosion') || (
      corrosionSupport !== undefined
      && groupCanUseCorrosion
      && context.supportAllowed(corrosionSupport)
      && context.supportFitsAttribute(corrosionSupport)
      && corrosionSupport.compatible_groups.includes(g.id)
      && context.contextual(g, corrosionSupport)
      && (context.inventorySuffixes === null || context.inventorySuffixes[corrosionSupport.tier - 1] > 0)
    )
    const groupCanUseDemolisher = fullSupportSets
      ? groupHasNativeBreak || (groupHasPoison && corrosionAvailable)
      : canPotentiallyBreak && derivedMode && (groupHasNativeBreak || (groupHasPoison && chaosNotImmune && corrosionAvailable))
    const anyPositiveElemRes = effectiveMapElementalResistance(assumptions.enemy_cold_resistance ?? 0, assumptions.map_mods) > 0
      || effectiveMapElementalResistance(assumptions.enemy_fire_resistance ?? 0, assumptions.map_mods) > 0
      || effectiveMapElementalResistance(assumptions.enemy_lightning_resistance ?? 0, assumptions.map_mods) > 0
    const hasFlatAddedElem = (assumptions.added_attack_cold?.[1] ?? 0) > 0
      || (assumptions.sceptre_mods?.ally_added_attack_cold?.[1] ?? 0) > 0
      || (assumptions.sceptre_mods?.ally_added_attack_fire?.[1] ?? 0) > 0
      || (assumptions.sceptre_mods?.ally_added_attack_lightning?.[1] ?? 0) > 0
    const penAlwaysZero = skipZeroPenetration && !fullSupportSets && !anyPositiveElemRes
    const needsAttunementForPen = skipZeroPenetration && !fullSupportSets && anyPositiveElemRes && !hasFlatAddedElem && purePhysicalBaseProfiles.has(g.skill.profiles[0])
    const rawOptional = snapshot.catalog.supports.filter(s =>
      context.supportAllowed(s)
      && context.supportFitsAttribute(s)
      && s.compatible_groups.includes(g.id)
      && context.contextual(g, s)
      && !required.includes(s.name)
      && (context.inventorySuffixes === null || context.inventorySuffixes[s.tier - 1] > 0)
      && (s.name !== 'Corrosion' || groupCanUseCorrosion)
      && (!isPoisonScalingSupport(s.name) || groupHasPoison)
      && (!isArmourDemolisherSupport(s.name) || groupCanUseDemolisher)
      && (!penAlwaysZero || s.name !== 'Elemental Penetration'),
    ).sort((a, b) => {
      if (needsAttunementForPen) {
        const aPen = a.name === 'Elemental Penetration' ? 1 : 0
        const bPen = b.name === 'Elemental Penetration' ? 1 : 0
        if (aPen !== bPen) return aPen - bPen
      }
      return a.name.localeCompare(b.name)
    })
    let optional = context.effectiveCap !== null && required.length >= context.effectiveCap ? [] : rawOptional
    if (skipDominatedLowerTiers.size > 0) {
      const optionalNames = new Set(rawOptional.map(s => s.name))
      const skipped = new Set<string>()
      for (const [lower, higher] of DOMINATED_SUPPORT_TIERS) {
        if (skipDominatedLowerTiers.has(lower) && !required.includes(lower) && optionalNames.has(higher)) {
          skipped.add(lower)
        }
      }
      if (skipped.size > 0) optional = rawOptional.filter(s => !skipped.has(s.name))
    }
    const baseCount = Math.max(1, g.freeCount)
    const paidBaseCount = Math.max(0, baseCount - g.freeCount)
    const efficiency = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
    const templateUnit = unitFor(g, { group: g.id, count: 1, supports: [], ...gemField }, policy, context.gemLevelBonus)
    const templatePrefix = unitKeyPrefix(templateUnit)
    const baseUnitCost = calculateArmy([{ ...templateUnit, free_count: 0 }], efficiency)
    const masteryPossible = canMasteryEnterGroup(g, required, sockets, context, fullSupportSets)
      && (required.includes('Minion Mastery') || optional.some(s => s.name === 'Minion Mastery'))
    if (!masteryPossible) {
      optional = optional.filter(s => s.name !== 'Minion Mastery')
    }
    const masteryTemplateUnit = masteryPossible
      ? unitFor(g, { group: g.id, count: 1, supports: ['Minion Mastery'], ...gemField }, policy, context.gemLevelBonus)
      : templateUnit
    const masteryTemplatePrefix = masteryPossible ? unitKeyPrefix(masteryTemplateUnit) : templatePrefix
    const masteryUnitCost = masteryPossible ? calculateArmy([{ ...masteryTemplateUnit, free_count: 0 }], efficiency) : baseUnitCost
    if (skipZeroPenetration && !fullSupportSets && masteryPossible && templateUnit.effective_level !== undefined && templateUnit.effective_level >= maxEffectiveGemLevel && masteryUnitCost.max === baseUnitCost.max && masteryUnitCost.min === baseUnitCost.min) {
      optional = optional.filter(s => s.name !== 'Minion Mastery')
    }
    const groupShock = armyShockMultiplier([templateUnit], shockAssumptions)
    const groupIceArmour = armyIceArmourMultiplier([templateUnit], iceAssumptions)
    const baseAllocation: MinionAllocation = { group: g.id, count: baseCount, supports: [...required].sort(), ...gemField }
    const spiritBudget = snapshot.resources.spirit.value
    const baseValid = canSupportSetFitGroup(g, required, sockets, context, fullSupportSets) && (() => {
      const baseReasons = resourcesFor(snapshot, [baseAllocation], policy, context, true, fullSupportSets).reasons
      const spiritOnlyFailure = baseReasons.length === 1 && baseReasons[0] === 'Spirit budget'
      const canLowerSpiritWithMastery = spiritOnlyFailure
        && spiritBudget !== null
        && !required.includes('Minion Mastery')
        && masteryPossible
        && optional.some(s => s.name === 'Minion Mastery')
        && masteryUnitCost.max < baseUnitCost.max
        && paidBaseCount * masteryUnitCost.max <= spiritBudget
      return baseReasons.length === 0 || canLowerSpiritWithMastery
    })()
    const hasSupportResourceLimit = context.inventory !== null || context.effectiveCap !== null || context.attributeLimits !== null
    const usedFamilies = new Set<string>()
    const usedExclusions = new Set<string>()
    const runningTierCounts: [number, number, number, number, number] = [0, 0, 0, 0, 0]
    const runningAttrCosts: [number, number, number] = [0, 0, 0]
    let reqHasMastery = false
    let reqHasCorrosion = false
    let reqHasDeepFreeze = false
    let reqDemolisher = false
    for (const name of required) {
      if (name === 'Minion Mastery') reqHasMastery = true
      else if (name === 'Corrosion') reqHasCorrosion = true
      else if (name === 'Deep Freeze') reqHasDeepFreeze = true
      else if (isArmourDemolisherSupport(name)) reqDemolisher = true
      const s = context.supports.get(name)
      if (s) {
        usedFamilies.add(s.family)
        if (s.model_exclusion_group !== null) usedExclusions.add(s.model_exclusion_group)
        runningTierCounts[s.tier - 1]++
        runningAttrCosts[attributeIndex(s.attribute)] += s.attribute_cost
      }
    }
    const optTierIdx = optional.map(s => s.tier - 1)
    const optAttrIdx = optional.map(s => attributeIndex(s.attribute))
    const optAttrCost = optional.map(s => s.attribute_cost)
    const optIsMastery = optional.map(s => s.name === 'Minion Mastery')
    const optIsCorrosion = optional.map(s => s.name === 'Corrosion')
    const optIsDeepFreeze = optional.map(s => s.name === 'Deep Freeze')
    const optIsDemolisher = optional.map(s => isArmourDemolisherSupport(s.name))
    const optIsPen = optional.map(s => s.name === 'Elemental Penetration')
    const visit = (index: number, chosen: string[], usesMastery: boolean, hasCorrosion: boolean, hasDeepFreeze: boolean, hasOptDemolisher: boolean) => {
      if (fullSupportSets && chosen.length + (optional.length - index) < sockets) return
      const sortedSupports = chosen.length <= 1 ? [...chosen] : [...chosen].sort()
      if (hasSupportResourceLimit && chosen.length > required.length) {
        const a: MinionAllocation = { group: g.id, count: baseCount, supports: sortedSupports, ...gemField }
        const rs = resourcesFor(snapshot, [a], policy, context, true).reasons
        if (rs.some(r => r !== 'Spirit budget')) return
      }
      if (!fullSupportSets || chosen.length === sockets) {
        const legalDemolisher = !hasOptDemolisher || reqDemolisher || groupHasNativeBreak || (groupHasPoison && hasCorrosion)
        const unitCost = usesMastery ? masteryUnitCost : baseUnitCost
        const spiritFits = spiritBudget !== null && paidBaseCount * unitCost.max <= spiritBudget
        if (legalDemolisher && spiritFits) {
          const activeTemplate = usesMastery ? masteryTemplateUnit : templateUnit
          const activePrefix = usesMastery ? masteryTemplatePrefix : templatePrefix
          const unit: MinionUnit = { ...activeTemplate, supports: sortedSupports }
          const contribution = contributionFor(unit, assumptions, cache, context.extraShield, 0, aKey0, activePrefix, assumptions0)
          const legalDeepFreeze = !hasDeepFreeze || contribution.freezePressure.singleTarget > 0
          if (!fullSupportSets || legalDeepFreeze) {
            const brokenContribution = computeBroken ? contributionFor(unit, assumptions, cache, context.extraShield, 1, aKey1, activePrefix, assumptions1) : contribution
            let nativeBreakRate = 0
            let corrosionBreakFactor = 0
            let singleCorrosionBreakRate = 0
            let maxSingleBreakRate = 0
            if (computeBroken && (groupHasNativeBreak || groupHasPoison && hasCorrosion)) {
              const ab = calculateArmyArmourBreak([unit], 1, assumptions0, {}).byUnit[0]
              nativeBreakRate = ab.nativeBreakPerSecond * ab.demolisherMultiplier
              corrosionBreakFactor = ab.hasCorrosion ? corrosionArmourBreakPercent * ab.demolisherMultiplier : 0
              const p = contribution.poison
              if (corrosionBreakFactor > 0 && p) {
                const scale = combinePoisonSources([p])!.scaleFor(p.capacity.singleTarget, 'singleTarget')
                singleCorrosionBreakRate = corrosionBreakFactor * p.singleTarget.damage * scale
              }
              maxSingleBreakRate = ab.armourBreakPerSecond
            }
            const suffixes = supportInventorySuffixes(runningTierCounts)
            const tierKey = packTierCounts(runningTierCounts)
            const attrCosts: AttributeCostTuple = [runningAttrCosts[0], runningAttrCosts[1], runningAttrCosts[2]]
            loadouts.set(sortedSupports, {
              contribution,
              brokenContribution,
              shock: groupShock,
              iceArmour: groupIceArmour,
              nativeBreakRate,
              corrosionBreakFactor,
              singleCorrosionBreakRate,
              maxSingleBreakRate,
              identity: JSON.stringify(sortedSupports),
              suffixes,
              tierKey,
              attrCosts,
              unitCost: { min: unitCost.min, max: unitCost.max },
            })
          }
        }
      }
      if (chosen.length === sockets || (context.effectiveCap !== null && chosen.length >= context.effectiveCap)) return
      for (let i = index; i < optional.length; i++) {
        if (needsAttunementForPen && optIsPen[i] && !usedExclusions.has('attunement')) continue
        const s = optional[i]
        if (usedFamilies.has(s.family)) continue
        if (s.model_exclusion_group !== null && usedExclusions.has(s.model_exclusion_group)) continue
        usedFamilies.add(s.family)
        if (s.model_exclusion_group !== null) usedExclusions.add(s.model_exclusion_group)
        runningTierCounts[optTierIdx[i]]++
        runningAttrCosts[optAttrIdx[i]] += optAttrCost[i]
        const attrOk = context.attributeLimits === null || attributeLimitsFit(runningAttrCosts, context.attributeLimits)
        let invOk = true
        if (attrOk && context.inventorySuffixes !== null) {
          let suf = 0
          for (let t = 4; t >= 0; t--) {
            suf += runningTierCounts[t]
            if (suf > context.inventorySuffixes[t]) { invOk = false; break }
          }
        }
        if (attrOk && invOk) {
          chosen.push(s.name)
          visit(i + 1, chosen, usesMastery || optIsMastery[i], hasCorrosion || optIsCorrosion[i], hasDeepFreeze || optIsDeepFreeze[i], hasOptDemolisher || optIsDemolisher[i])
          chosen.pop()
        }
        runningTierCounts[optTierIdx[i]]--
        runningAttrCosts[optAttrIdx[i]] -= optAttrCost[i]
        usedFamilies.delete(s.family)
        if (s.model_exclusion_group !== null) usedExclusions.delete(s.model_exclusion_group)
      }
    }
    if (baseValid) visit(0, [...required], reqHasMastery, reqHasCorrosion, reqHasDeepFreeze, false)
  }
  const muster = context.supports.get('Muster')
  if (musterMultiplier !== undefined && muster?.context === 'muster' && context.supportAllowed(muster) && context.supportFitsAttribute(muster) && (context.inventorySuffixes === null || context.inventorySuffixes[muster.tier - 1] > 0) && isUndeadMinion(g.skill) && muster.compatible_groups.includes(g.id)) {
    const resolved = { ...policy, fixedSupports: { [g.id]: ['Muster'] }, damageMultipliers: { [g.id]: musterMultiplier } }
    const musterFixed = new Map([[g.id, ['Muster']]])
    const musterContext: ReturnType<typeof prepare> = {
      ...context,
      fixed: musterFixed,
      contextual: (grp, s) => s.context === null || (grp.id === g.id && s.name === 'Muster'),
      required: new Set([...(policy.requiredGroups ?? []), g.id]),
    }
    const musterPrepared = prepareLoadouts(snapshot, assumptions, resolved, musterContext, g, cache, undefined, fullSupportSets, skillGemLevel, skipDominatedLowerTiers, computeBroken, undefined, skipZeroPenetration)
    musterOnlyLoadouts = musterPrepared.loadouts
    for (const [supports, loadout] of musterOnlyLoadouts) loadouts.set(supports, loadout)
  } else if (baseGroup) {
    musterOnlyLoadouts = new Map()
  }
  const upper: Metrics = baseGroup
    ? {
        damage: { ...baseGroup.upper.damage },
        freezePressure: { ...baseGroup.upper.freezePressure },
        durability: baseGroup.upper.durability,
      }
    : emptyMetrics()
  const upperBroken: Metrics = computeBroken
    ? (baseGroup
      ? {
          damage: { ...baseGroup.upperBroken.damage },
          freezePressure: { ...baseGroup.upperBroken.freezePressure },
          durability: baseGroup.upperBroken.durability,
        }
      : emptyMetrics())
    : upper
  const scanValues = baseGroup ? musterOnlyLoadouts!.values() : loadouts.values()
  let anyScanBreakRate = false
  for (const { contribution: c, brokenContribution: bc, maxSingleBreakRate } of scanValues) {
    if (maxSingleBreakRate > 0) anyScanBreakRate = true
    const cMaxFreeze = maxFreezePressure(c)
    upper.durability = Math.max(upper.durability, c.durability)
    for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
      upper.damage[key] = Math.max(upper.damage[key], c.damage[key])
      upper.freezePressure[key] = Math.max(upper.freezePressure[key], cMaxFreeze[key])
    }
    if (computeBroken) {
      const bcMaxFreeze = maxFreezePressure(bc)
      upperBroken.durability = Math.max(upperBroken.durability, bc.durability)
      for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
        upperBroken.damage[key] = Math.max(upperBroken.damage[key], bc.damage[key])
        upperBroken.freezePressure[key] = Math.max(upperBroken.freezePressure[key], bcMaxFreeze[key])
      }
    }
  }
  const maxBreakCache = new Map<number, number>()
  const maxBreakRateAt = (shock: number) => {
    const baseRate = baseGroup ? baseGroup.maxBreakRateAt(shock) : 0
    if (!anyScanBreakRate) return baseRate
    let cached = maxBreakCache.get(shock)
    if (cached !== undefined) return cached
    cached = baseRate
    for (const loadout of (baseGroup ? musterOnlyLoadouts!.values() : loadouts.values())) {
      const rate = loadout.nativeBreakRate + (loadout.maxSingleBreakRate - loadout.nativeBreakRate) * shock
      if (rate > cached) cached = rate
    }
    maxBreakCache.set(shock, cached)
    return cached
  }
  const emptyUnit = unitFor(g, { group: g.id, count: 1, supports: [], ...gemField }, policy, context.gemLevelBonus)
  const efficiency = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
  const fallbackCost = baseGroup ? baseGroup.cost : calculateArmy([{ ...emptyUnit, free_count: 0 }], efficiency)
  let minCostMin = Infinity, minCostMax = Infinity, maxCostMin = -Infinity, maxCostMax = -Infinity
  for (const loadout of loadouts.values()) {
    if (loadout.unitCost.min < minCostMin) minCostMin = loadout.unitCost.min
    if (loadout.unitCost.max < minCostMax) minCostMax = loadout.unitCost.max
    if (loadout.unitCost.min > maxCostMin) maxCostMin = loadout.unitCost.min
    if (loadout.unitCost.max > maxCostMax) maxCostMax = loadout.unitCost.max
  }
  const cost = loadouts.size > 0
    ? { ...fallbackCost, min: minCostMin, max: minCostMax }
    : fallbackCost
  const hasVaryingCost = loadouts.size > 1 && (minCostMin !== maxCostMin || minCostMax !== maxCostMax)
  const contribution = (supports: string[]) => loadouts.get(supports)!.contribution
  const emptyShock = armyShockMultiplier([emptyUnit], { ...assumptions, shock_uptime: 1 })
  const shock = (supports: string[]) => loadouts.get(supports)?.shock ?? emptyShock
  const emptyIceArmour = armyIceArmourMultiplier([emptyUnit], { ice_armour_uptime: 1 })
  const iceArmour = (supports: string[]) => loadouts.get(supports)?.iceArmour ?? emptyIceArmour
  const orderings = new Map<string, PreparedGroupOrdering>()
  const byIdentity = baseGroup ? new Map(baseGroup.byIdentity) : new Map<string, PreparedLoadout>()
  for (const loadout of (baseGroup ? musterOnlyLoadouts!.values() : loadouts.values())) byIdentity.set(loadout.identity, loadout)
  return { loadouts, byIdentity, upper, upperBroken, cost, hasVaryingCost, contribution, shock, iceArmour, maxBreakRateAt, orderings, baseGroup, musterOnlyLoadouts }
}

function combineRageFreeze(contributions: Metrics[], counts: number[], shock: number): RageFreezeSource[] | undefined {
  let merged: RageFreezeSource[] | undefined
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i]
    if (count <= 0) continue
    const list = contributions[i].rageFreeze
    if (!list?.length) continue
    const scale = count * shock
    merged ??= []
    for (let j = 0; j < list.length; j++) {
      const s = list[j]
      const existing = merged.find(m =>
        m.ragePerHit === s.ragePerHit
        && m.maxRage === s.maxRage
        && m.effectiveHitRatePerActor === s.effectiveHitRatePerActor
        && m.icdSeconds === s.icdSeconds
        && m.decayDelaySeconds === s.decayDelaySeconds
        && m.decayPerSecond === s.decayPerSecond,
      )
      if (existing) {
        existing.unragedPressure.singleTarget += s.unragedPressure.singleTarget * scale
        existing.unragedPressure.multipleMobs += s.unragedPressure.multipleMobs * scale
        existing.bakedPressure.singleTarget += s.bakedPressure.singleTarget * scale
        existing.bakedPressure.multipleMobs += s.bakedPressure.multipleMobs * scale
      } else {
        merged.push({
          unragedPressure: {
            singleTarget: s.unragedPressure.singleTarget * scale,
            multipleMobs: s.unragedPressure.multipleMobs * scale,
          },
          bakedPressure: {
            singleTarget: s.bakedPressure.singleTarget * scale,
            multipleMobs: s.bakedPressure.multipleMobs * scale,
          },
          ragePerHit: s.ragePerHit,
          maxRage: s.maxRage,
          effectiveHitRatePerActor: s.effectiveHitRatePerActor,
          icdSeconds: s.icdSeconds,
          decayDelaySeconds: s.decayDelaySeconds,
          decayPerSecond: s.decayPerSecond,
        })
      }
    }
  }
  return merged
}

function rageSlopeSteps(source: RageFreezeSource, metric: 'singleTarget' | 'multipleMobs', windowSeconds: number): { time: number; deltaSlope: number }[] | null {
  const unraged = source.unragedPressure[metric]
  if (unraged <= 0 || source.ragePerHit <= 0 || source.maxRage <= 0 || source.effectiveHitRatePerActor <= 0) return []
  const maxHits = Math.floor(windowSeconds * source.effectiveHitRatePerActor)
  if (maxHits > 200) return null
  const dt = 1 / source.effectiveHitRatePerActor
  const decayPerGap = dt > source.decayDelaySeconds ? source.decayPerSecond * (dt - source.decayDelaySeconds) : 0
  const events: { time: number; deltaSlope: number }[] = []
  let prevSlope = unraged
  let rage = Math.min(source.maxRage, source.ragePerHit)
  let lastGainTime = 0
  for (let k = 1; k <= maxHits; k++) {
    const t = k * dt
    if (t >= windowSeconds) break
    if (decayPerGap > 0) rage = Math.max(0, rage - decayPerGap)
    const slope = unraged * (1 + rage * rageDamageMorePerStack)
    if (slope !== prevSlope) {
      events.push({ time: t, deltaSlope: slope - prevSlope })
      prevSlope = slope
    }
    const canGain = (t - lastGainTime) >= source.icdSeconds - 1e-12
    if (canGain) {
      rage = Math.min(source.maxRage, rage + source.ragePerHit)
      lastGainTime = t
    }
  }
  return events
}

// Necessary and sufficient check that piecewise-linear cumulative Cold buildup C_a(t) >= C_b(t)
// for every t in [0, windowSeconds]. Since C_a - C_b is linear between hit breakpoints,
// checking nonnegativity at every breakpoint and at windowSeconds is exact.
function cumulativeFreezeDominatesOnWindow(a: Metrics, b: Metrics, metric: 'singleTarget' | 'multipleMobs', windowSeconds: number): boolean {
  const aRage = a.rageFreeze
  const bRage = b.rageFreeze
  let aSlope = a.freezePressure[metric]
  let bSlope = b.freezePressure[metric]
  const events: { time: number; deltaA: number; deltaB: number }[] = []
  if (aRage?.length) {
    for (let i = 0; i < aRage.length; i++) {
      const s = aRage[i]
      aSlope += s.unragedPressure[metric] - s.bakedPressure[metric]
      const steps = rageSlopeSteps(s, metric, windowSeconds)
      if (steps === null) return false
      for (let j = 0; j < steps.length; j++) events.push({ time: steps[j].time, deltaA: steps[j].deltaSlope, deltaB: 0 })
    }
  }
  if (bRage?.length) {
    for (let i = 0; i < bRage.length; i++) {
      const s = bRage[i]
      bSlope += s.unragedPressure[metric] - s.bakedPressure[metric]
      const steps = rageSlopeSteps(s, metric, windowSeconds)
      if (steps === null) return false
      for (let j = 0; j < steps.length; j++) events.push({ time: steps[j].time, deltaA: 0, deltaB: steps[j].deltaSlope })
    }
  }
  aSlope = Math.max(0, aSlope)
  bSlope = Math.max(0, bSlope)
  events.sort((x, y) => x.time - y.time)
  let t = 0
  let cumA = 0
  let cumB = 0
  for (let i = 0; i < events.length; ) {
    const nextT = events[i].time
    if (nextT > t) {
      const span = nextT - t
      cumA += aSlope * span
      cumB += bSlope * span
      if (cumA < cumB) return false
      t = nextT
    }
    while (i < events.length && events[i].time === nextT) {
      aSlope += events[i].deltaA
      bSlope += events[i].deltaB
      i++
    }
  }
  if (windowSeconds > t) {
    const span = windowSeconds - t
    cumA += aSlope * span
    cumB += bSlope * span
    if (cumA < cumB) return false
  }
  return true
}

// True when loadout a's cumulative Cold Freeze buildup is >= b's at every time t in [0, freezeWindow]
// (and, when requireRawPressure is true for Pass 1 reference maxima, its horizon-averaged freezePressure >= b's).
function freezeDominates(a: Metrics, b: Metrics, freezeWindow: number, requireRawPressure = false): boolean {
  if (
    requireRawPressure
    && (
      a.freezePressure.singleTarget < b.freezePressure.singleTarget
      || a.freezePressure.multipleMobs < b.freezePressure.multipleMobs
      || a.freezePressure.averageDps < b.freezePressure.averageDps
    )
  ) {
    return false
  }
  const aRage = a.rageFreeze
  const bRage = b.rageFreeze
  if (!aRage?.length && !bRage?.length) {
    return a.freezePressure.singleTarget >= b.freezePressure.singleTarget
      && a.freezePressure.multipleMobs >= b.freezePressure.multipleMobs
      && a.freezePressure.averageDps >= b.freezePressure.averageDps
  }
  const aMin = minFreezePressure(a)
  const bMax = maxFreezePressure(b)
  if (aMin.singleTarget >= bMax.singleTarget && aMin.multipleMobs >= bMax.multipleMobs) return true
  if (Number.isFinite(freezeWindow) && freezeWindow > 0) {
    return cumulativeFreezeDominatesOnWindow(a, b, 'singleTarget', freezeWindow)
      && cumulativeFreezeDominatesOnWindow(a, b, 'multipleMobs', freezeWindow)
  }
  return false
}

// Linear in counts except Poison, whose sources share each target's cap. A contribution's damage holds its own
// capped Poison, which is at least its share of any joint capped total (min(a + b, cap) <= min(a, cap) + min(b, cap)).
// Summing those linear values therefore stays an admissible bound, while metricsFor recombines resolved sources exactly.
export function metricsFor(contributions: Metrics[], counts: number[], shock: number, iceArmour = 1) {
  if (contributions.some(c => c.poison)) return poisonMetricsFor(contributions, counts, shock, iceArmour)
  const metrics = emptyMetrics()
  for (let i = 0; i < counts.length; i++) {
    for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
      metrics.damage[key] += contributions[i].damage[key] * counts[i]
      metrics.freezePressure[key] += contributions[i].freezePressure[key] * counts[i]
    }
    metrics.durability += contributions[i].durability * counts[i]
  }
  for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
    metrics.damage[key] *= shock
    metrics.freezePressure[key] *= shock
  }
  metrics.durability *= iceArmour
  const rageFreeze = combineRageFreeze(contributions, counts, shock)
  if (rageFreeze) metrics.rageFreeze = rageFreeze
  return metrics
}

function poisonMetricsFor(contributions: Metrics[], counts: number[], shock: number, iceArmour = 1) {
  const metrics = emptyMetrics()
  const keys = ['singleTarget', 'multipleMobs'] as const
  const sources: PoisonTotals[] = []
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i]
    const c = contributions[i], poison = c.poison
    for (const key of keys) {
      metrics.damage[key] += (poison ? poison.direct[key] : c.damage[key]) * count
    }
    for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) metrics.freezePressure[key] += c.freezePressure[key] * count
    metrics.durability += c.durability * count
    if (poison && count > 0) {
      sources.push({
        singleTarget: { damage: poison.singleTarget.damage * count, stacks: poison.singleTarget.stacks * count },
        multipleMobs: { damage: poison.multipleMobs.damage * count, stacks: poison.multipleMobs.stacks * count },
        capacity: poison.capacity,
      })
    }
  }
  const combined = combinePoisonSources(sources)
  for (const key of keys) {
    const poisonPart = combined ? cappedPoison(combined.totals[key], combined.totals.capacity[key]) : 0
    metrics.damage[key] = (metrics.damage[key] + poisonPart) * shock
  }
  metrics.damage.averageDps = (metrics.damage.singleTarget + metrics.damage.multipleMobs) / 2
  for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) metrics.freezePressure[key] *= shock
  metrics.durability *= iceArmour
  const rageFreeze = combineRageFreeze(contributions, counts, shock)
  if (rageFreeze) metrics.rageFreeze = rageFreeze
  return metrics
}

// Exact count tables hold at most this many Spirit units per suffix group.
const integerBoundUnits = 1024
const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b)
// Greatest common divisor of whole costs, or 1 when a cost is fractional or every cost is free.
const integerCostScale = (costs: number[]) => costs.every(Number.isSafeInteger) ? costs.reduce(gcd, 0) || 1 : 1

interface PrefixBoundState {
  prefix: number
  remaining: number
  upper: Metrics
  fit: number
}

// Each metric may spend Spirit differently and choose different unresolved supports.
// The relaxation overestimates every completion, including free and zero-cost minions.
function prepareCountUpper(contributions: Metrics[], costs: number[], free: number[], spirit: number, shock: number, metric?: DamageMetric, reference?: ArmyScoreReference, supportUpper?: number[], calibration: FreezeCalibration = {}, weights: FitWeights = rankingObjectiveWeights(), initialDomain?: { minimums: number[]; maxima: number[] }, iceArmour = 1) {
  // Values and fractional ordering stay fixed while count prefixes change.
  // Filtering the full stable order preserves the adjustable subset's order.
  const prepare = (values: number[]) => ({ values, order: values.map((_, i) => i).sort((a, b) => (costs[b] === 0 ? Infinity : values[b] / costs[b]) - (costs[a] === 0 ? Infinity : values[a] / costs[a])) })
  const fields = (metric && !(reference && metric === 'averageDps') ? [metric] : ['singleTarget', 'multipleMobs', 'averageDps'] as const).map(key => ({ key,
    damage: prepare(contributions.map(c => c.damage[key])), freezePressure: prepare(contributions.map(c => maxFreezePressure(c)[key])),
  }))
  const durability = prepare(contributions.map(c => c.durability))
  const fit = reference && metric ? prepare(supportUpper ?? contributions.map(c => damageCapacityFit(c, metric, reference, shock, weights, iceArmour))) : null
  const optimisticCalibration = { ...calibration, enemy_life: undefined }
  // Integer counts spend whole multiples of the cost GCD, so the exact table may
  // index Spirit in GCD units. Scale 1 keeps the unscaled table.
  const scale = integerCostScale(costs)
  const units = Number.isSafeInteger(spirit) ? Math.floor(spirit / scale) : Infinity
  let initialMinimums: number[] | undefined = initialDomain ? [...initialDomain.minimums] : undefined
  let initialMaxima: number[] = initialDomain ? [...initialDomain.maxima] : []
  let initialCounts: number[] = initialDomain ? initialDomain.minimums.map((min, i) => Math.max(min, Math.min(free[i], initialDomain.maxima[i]))) : []
  const canDirectIntegral = initialDomain !== undefined && units <= integerBoundUnits && costs.every(Number.isSafeInteger)
  const suffixMinSpent = canDirectIntegral ? new Float64Array(costs.length + 1) : null
  if (suffixMinSpent && initialMinimums) {
    for (let i = costs.length - 1; i >= 0; i--) suffixMinSpent[i] = suffixMinSpent[i + 1] + Math.max(0, initialMinimums[i] - free[i]) * costs[i]
  }
  const tables = new Map<ReturnType<typeof prepare>, Float64Array[]>()
  const suffixBases = new Map<ReturnType<typeof prepare>, Float64Array>()
  const suffixBaseAt = (prepared: ReturnType<typeof prepare>, start: number) => {
    let base = suffixBases.get(prepared)
    if (!base) {
      base = new Float64Array(costs.length + 1)
      for (let i = costs.length - 1; i >= 0; i--) base[i] = base[i + 1] + initialCounts[i] * prepared.values[i]
      suffixBases.set(prepared, base)
    }
    return base[start]
  }
  const integerExtraAt = (prepared: ReturnType<typeof prepare>, start: number, remaining: number) => {
    let suffix = tables.get(prepared)
    if (!suffix) { suffix = []; tables.set(prepared, suffix) }
    const maximum = (index: number, budget: number): number => {
      if (index === costs.length) return 0
      const capacity = initialMaxima[index] - initialCounts[index], cost = costs[index] / scale
      if (capacity === 0) return maximum(index + 1, budget)
      if (index === costs.length - 1) return Math.min(capacity, cost === 0 ? capacity : Math.floor(budget / cost)) * prepared.values[index]
      if (cost === 0) return capacity * prepared.values[index] + maximum(index + 1, budget)
      const memo = suffix[index] ??= new Float64Array(units + 1).fill(NaN)
      if (!Number.isNaN(memo[budget])) return memo[budget]
      let best = 0
      for (let count = 0; count <= Math.min(capacity, Math.floor(budget / cost)); count++) best = Math.max(best, count * prepared.values[index] + maximum(index + 1, budget - count * cost))
      return memo[budget] = best
    }
    // Paid minimums are whole multiples of the scale, so flooring loses no completion.
    return maximum(start, Math.floor(remaining / scale))
  }
  return (minimums: number[], maxima: number[], fractional?: Metrics, overridePrefix?: PrefixBoundState) => {
    // Fast exact single-pass integral bound for selectCounts prefixes (suffix matches initialDomain).
    if (overridePrefix && canDirectIntegral && fit) {
      const start = overridePrefix.prefix
      const remaining = overridePrefix.remaining - suffixMinSpent![start]
      if (remaining < 0) return null
      const upper = emptyMetrics()
      for (const field of fields) {
        upper.damage[field.key] = ((overridePrefix.upper.damage[field.key] + suffixBaseAt(field.damage, start)) * shock + integerExtraAt(field.damage, start, remaining) * shock) * (1 + 1e-12)
        upper.freezePressure[field.key] = ((overridePrefix.upper.freezePressure[field.key] + suffixBaseAt(field.freezePressure, start)) * shock + integerExtraAt(field.freezePressure, start, remaining) * shock) * (1 + 1e-12)
      }
      upper.durability = ((overridePrefix.upper.durability + suffixBaseAt(durability, start)) * iceArmour + integerExtraAt(durability, start, remaining) * iceArmour) * (1 + 1e-12)
      upper.fitScoreUpper = (100 * (overridePrefix.fit + suffixBaseAt(fit, start) + integerExtraAt(fit, start, remaining)) + controlFitUpper(upper, metric!, optimisticCalibration, weights)) * (1 + 1e-12)
      return upper
    }
    let integral = fractional !== undefined
    const prefixStart = overridePrefix ? overridePrefix.prefix : 0
    let remaining = overridePrefix ? overridePrefix.remaining : spirit
    for (let i = prefixStart; i < minimums.length; i++) remaining -= Math.max(0, minimums[i] - free[i]) * costs[i]
    if (remaining < 0) return null
    const counts = minimums.map((min, i) => Math.max(min, Math.min(free[i], maxima[i])))
    // The second check has the same count domain. Ranking only tightens Fit,
    // so reuse its already computed fractional metric bounds without mutation.
    const upper = fractional && fit ? { ...fractional } : emptyMetrics()
    let prefix = prefixStart
    // Tables are local to this exact loadout/scenario/reference. Large budgets
    // keep the fractional bound rather than allocating budget-sized storage.
    // Support prefixes still include selected groups' unresolved counts; the
    // initial domain covers those groups as well as every possible suffix group.
    if (integral && units <= integerBoundUnits && costs.every(Number.isSafeInteger)) {
      if (!initialMinimums) {
        initialMinimums = [...minimums]; initialMaxima = [...maxima]; initialCounts = [...counts]
      }
      while (prefix < counts.length && minimums[prefix] === maxima[prefix]) prefix++
      // Count traversal fixes a prefix and leaves the suffix unchanged. Other
      // callers retain the fractional relaxation if they change that domain.
      integral = minimums.every((min, i) => i < prefix || min === initialMinimums![i] && maxima[i] === initialMaxima[i])
    } else integral = false
    const integerExtra = (prepared: ReturnType<typeof prepare>) => integerExtraAt(prepared, prefix, remaining)
    const fractionalExtra = ({ values, order }: ReturnType<typeof prepare>) => {
      let budget = remaining, extra = 0
      for (const i of order) {
        if (i < prefixStart || maxima[i] <= counts[i]) continue
        const count = costs[i] === 0 ? maxima[i] - counts[i] : Math.min(maxima[i] - counts[i], budget / costs[i])
        extra += count * values[i]
        budget = Math.max(0, budget - count * costs[i])
      }
      return extra
    }
    const suffixBase = (prepared: ReturnType<typeof prepare>) => {
      let sum = 0
      for (let i = prefixStart; i < counts.length; i++) sum += counts[i] * prepared.values[i]
      return sum
    }
    // Slack weakens pruning so floating-point noise cannot eliminate a tie.
    const bound = (prepared: ReturnType<typeof prepare>, multiplier = 1, prefixValue = 0) =>
      ((prefixValue + suffixBase(prepared)) * multiplier + (integral && !fit ? integerExtra(prepared) : fractionalExtra(prepared)) * multiplier) * (1 + 1e-12)
    if (!fractional || !fit) {
      for (const field of fields) {
        upper.damage[field.key] = bound(field.damage, shock, overridePrefix ? overridePrefix.upper.damage[field.key] : 0)
        upper.freezePressure[field.key] = bound(field.freezePressure, shock, overridePrefix ? overridePrefix.upper.freezePressure[field.key] : 0)
      }
      upper.durability = bound(durability, iceArmour, overridePrefix ? overridePrefix.upper.durability : 0)
    }
    if (fit) {
      // Only damage/capacity are additive. Bound nonlinear timely control from
      // maximum Cold independently, ignoring kill time.
      upper.fitScoreUpper = (100 * ((overridePrefix ? overridePrefix.fit : 0) + suffixBase(fit) + (integral ? integerExtra(fit) : fractionalExtra(fit))) + controlFitUpper(upper, metric!, optimisticCalibration, weights)) * (1 + 1e-12)
    }
    return upper
  }
}

function measure(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, allocations: MinionAllocation[], policy: MinionSearchPolicy, use: ResourceUse, cache: Map<string, Metrics>, measured?: Metrics, objective: RankingObjective = defaultRankingObjective): MinionCandidate {
  const resolvedInputs = resolveSnapshotAndAssumptions(snapshot, assumptions)
  snapshot = resolvedInputs.snapshot
  assumptions = resolvedInputs.assumptions
  // Returned allocations/resources belong to the candidate, not the traversal.
  allocations = allocations.map(a => a.skillGemLevel === undefined ? { group: a.group, count: a.count, supports: [...a.supports] } : { group: a.group, count: a.count, supports: [...a.supports], skillGemLevel: a.skillGemLevel })
  const groups = allocations.map(a => snapshot.groups.find(g => g.id === a.group)!)
  const revivingTypes = [...new Set(groups.map(g => g.revivingType))].sort()
  const undeadRevivingTypes = [...new Set(groups.filter(g => isUndeadMinion(g.skill)).map(g => g.revivingType))].sort()
  const gemLevelBonus = snapshot.resources.gemLevelBonus ?? 0
  const extraShield = snapshot.resources.extraShield ?? 0
  const disciplineLevel = snapshot.resources.disciplineLevel ?? null
  const units = allocations.map((a, i) => unitFor(groups[i], a, policy, gemLevelBonus))
  const computeMeasured = () => {
    const armourBreak = calculateArmyArmourBreak(units, 1, assumptions)
    const appliedUptime = armourBreak.active ? armourBreak.uptime : 0
    const counts = units.map(unit => unit.count)
    const shock = armyShockMultiplier(units, assumptions)
    const iceArmour = armyIceArmourMultiplier(units, assumptions)
    if (appliedUptime <= 0) return metricsFor(units.map(unit => contributionFor(unit, assumptions, cache, extraShield, 0)), counts, shock, iceArmour)
    if (appliedUptime >= 1) return metricsFor(units.map(unit => contributionFor(unit, assumptions, cache, extraShield, 1)), counts, shock, iceArmour)
    return blendMetrics(
      metricsFor(units.map(unit => contributionFor(unit, assumptions, cache, extraShield, 0)), counts, shock, iceArmour),
      metricsFor(units.map(unit => contributionFor(unit, assumptions, cache, extraShield, 1)), counts, shock, iceArmour),
      appliedUptime,
    )
  }
  const metrics = measured ?? computeMeasured()
  const warrior = snapshot.groups.find(g => g.id === 'warrior')
  const freeWarriorsActive = warrior !== undefined && warrior.grantAvailable && warrior.freeCount === snapshot.resources.freeWarriorsFromSceptre.value
  const disciplineSource = `${snapshot.catalog.source.files.skills}#L5695-L5814`
  const provenance = [
    { scope: 'Spirit', ...snapshot.resources.spirit },
    ...(freeWarriorsActive ? [{ scope: 'Free Warriors from sceptre', ...snapshot.resources.freeWarriorsFromSceptre }] : []),
    ...(disciplineLevel !== null ? [{
      scope: 'Discipline',
      value: { level: disciplineLevel, extra_shield: extraShield },
      kind: 'assumed' as const,
      source: disciplineSource,
      evidence: {
        source: disciplineSource,
        patch: snapshot.catalog.source.game_patch,
        confidence: 'high' as const,
        note: 'Stoic Sceptre Discipline reserves 0 Spirit natively and grants flat Total Energy Shield to minions assumed in your Presence. + Minion skill levels does not raise Discipline because it has no Minion skill tag. Persistent support gems socketed into Discipline (such as Clarity or Vitality) remain unmodeled.',
      },
    }] : []),
    ...(snapshot.resources.skillGemsByLevel ? [{ scope: 'Skill gems by level', value: Object.fromEntries(skillGemLevels.flatMap((level, i): [number, number | 'unlimited'][] => {
      const count = snapshot.resources.skillGemsByLevel![i]
      return count === Infinity ? [[level, 'unlimited']] : count > 0 ? [[level, count]] : []
    })), kind: 'assumed', source: 'planning override: owned uncut skill gems by level', evidence: undefined }] : []),
    ...(snapshot.resources.supportGemsByLevel ? [{ scope: 'Support gems by level', value: Object.fromEntries(supportGemLevels.flatMap((level, i): [number, number | 'unlimited'][] => {
      const count = snapshot.resources.supportGemsByLevel![i]
      return count === Infinity ? [[level, 'unlimited']] : count > 0 ? [[level, count]] : []
    })), kind: 'assumed', source: 'planning override: owned uncut support gems by level', evidence: undefined }] : snapshot.resources.maxSupportGems === null ? [] : [{ scope: 'Support gem limit', value: snapshot.resources.maxSupportGems, kind: 'assumed', source: 'planning override: total filled support slots', evidence: undefined }]),
    ...(snapshot.resources.attributeLimits ? [{ scope: 'Support attribute limits', value: Object.fromEntries(supportAttributes.flatMap((attr, i) => snapshot.resources.attributeLimits![i] !== null ? [[attr, snapshot.resources.attributeLimits![i]!]] : [])), kind: 'assumed', source: 'planning override: support attribute limits', evidence: undefined }] : []),
    ...(snapshot.resources.loyalPack && groups.some(g => g.id === 'hound') ? [{ scope: 'Loyal Pack', value: true, kind: 'assumed', source: 'planning override: Loyal Pack (+2 Infernal Hounds)', evidence: { source: 'https://pathofexile2.com/community/post/683', patch: snapshot.catalog.source.game_patch, confidence: 'low' as const, note: 'Official 1.0.0 L737 grants 2 additional Infernal Hounds (3 total). Allocation is a planning override. Shared support setup and 0 Spirit cost are unverified modeling assumptions.' } }] : []),
    ...snapshot.resources.reservationModifiers.filter(m => m.source.startsWith('planning override:')).map(m => ({ scope: `${m.name} · ${reservationScopeLabel(m)} reservation efficiency`, value: m.percent, kind: 'assumed', source: m.source, evidence: m.evidence })),
    ...groups.flatMap((g, i) => Object.entries(g.inputs).map(([field, value]) => {
      const assigned = allocations[i].skillGemLevel
      if (assigned !== undefined && !g.hasCustomEffectiveLevel && field === 'effectiveLevel') {
        return { scope: `${g.id}.${field}`, value: units[i].effective_level, kind: 'assumed' as const, source: `planning override: Lv ${assigned} uncut skill gem${gemLevelBonus > 0 ? ` + ${gemLevelBonus} bonus` : ''}`, evidence: undefined }
      }
      if ((assigned !== undefined || hasMinionMastery(allocations[i].supports)) && !g.hasCustomBaseSpirit && field === 'baseSpirit') {
        return { scope: `${g.id}.${field}`, value: [...units[i].base_spirit], kind: 'assumed' as const, source: `catalog: ${g.skill.reservation.source}`, evidence: g.skill.reservation.evidence ? { ...g.skill.reservation.evidence } : undefined }
      }
      return { scope: `${g.id}.${field}`, ...value }
    })),
  ]
  const patch = snapshot.catalog.source.game_patch
  const cloneValue = (value: unknown) => value !== null && typeof value === 'object' ? structuredClone(value) : value
  const assumptionsUsed: MinionCandidate['assumptions'] = provenance.filter(p => p.kind === 'assumed' || p.kind === 'override').map(({ scope, value, source, evidence }) => ({ scope, value: cloneValue(value), source: source.startsWith('catalog: ') ? snapshot.catalog.source.files[source.slice(9)] : source,
    patch, confidence: source.startsWith('catalog:') ? 'high' : scope.endsWith('.supportSockets') ? 'medium' : 'low', note: source.startsWith('catalog:') ? 'Pinned reservation data. Check the displayed cost in game.' : scope.endsWith('.supportSockets') ? 'Configured support socket capacity (PoE2 range 2–5, default 4). Granted-skill socket upgrade rules are unverified and not inferred.' : 'Planning input, not an independently verified character observation.',
    ...evidence,
  }))
  // Generated units carry explicit levels/quality; shared fallback values are unused here.
  for (const [scope, value] of Object.entries(assumptions).filter(([key]) => !key.endsWith('_effective_level') && !key.endsWith('_quality'))) {
    if (scope === 'sceptre_mods') {
      assumptionsUsed.push({ scope, source: sceptreModSourceUrl, patch, confidence: 'high', note: sceptreModsProvenanceNote, value: cloneValue(value) })
      continue
    }
    if (scope === 'map_mods') {
      assumptionsUsed.push({ scope, source: 'Planning / caller override (pinned 1.0.0.1 Waystone Mods table)', patch: '1.0.0.1', confidence: 'high', note: mapModifiersProvenanceNote, value: cloneValue(value) })
      continue
    }
    if (scope === 'ascendancy') {
      const resolved = resolveAscendancy(value as AscendancyOverrides)
      if (resolved) {
        for (const node of resolved.scoredNodes) {
          assumptionsUsed.push({
            scope: `ascendancy.${node.key}`,
            source: node.key === 'necromantic_conduit' ? pobUnholyMightSourceUrl : ascendancyTreeSourceUrl,
            patch: ascendancyTreePatch,
            confidence: 'medium',
            note: node.key === 'necromantic_conduit'
              ? `${node.traceLabel}. Verified in GGG 1.0.0 preview passive tree export (73854d1d34, 2026-12-11) and pinned PoB2 dcfa74d1 (CalcPerform.lua:726-730, CalcOffence.lua:4272-4295).`
              : `${node.traceLabel}. Verified in GGG 1.0.0 preview passive tree export (73854d1d34, 2026-12-11), preview status until launch release confirmation.`,
            value: true,
          })
        }
        if (resolved.class === 'lich') {
          const lichCfg = resolved.config as LichAscendancyOverrides
          if (lichCfg.necromantic_conduit && resolved.unholyMightUptime > 0) {
            assumptionsUsed.push({
              scope: 'ascendancy.necromantic_conduit_uptime',
              source: 'Planning / caller override',
              patch,
              confidence: 'low',
              note: 'Explicit user uptime (0–100%) for staying above Low Mana (35%) with allies in your Presence. Never assumed.',
              value: resolved.unholyMightUptime,
            })
          }
          if (lichCfg.blackened_heart && resolved.unholyMightGainFraction > 0) {
            assumptionsUsed.push({
              scope: 'ascendancy.max_mana',
              source: 'Planning / caller override',
              patch,
              confidence: 'low',
              note: 'Explicit user Maximum Mana for Blackened Heart (+4% Unholy Might magnitude per 100 whole Max Mana).',
              value: resolved.maxMana,
            })
          }
        }
        if (resolved.unscoredNodes.length) {
          assumptionsUsed.push({
            scope: 'ascendancy.unscored',
            source: ascendancyTreeSourceUrl,
            patch: ascendancyTreePatch,
            confidence: 'medium',
            note: `Checked unscored ${ascendancyClassLabels[resolved.class]} nodes (${resolved.unscoredNodes.map(n => `${n.name} (${n.nodeId})`).join(', ')}). Listed for transparency with zero invented numerical bonus.`,
            value: resolved.unscoredNodes.map(n => n.name),
          })
        }
      }
      continue
    }
    const evidence = snapshot.assumptionEvidence[scope]
    assumptionsUsed.push({ scope, ...(evidence && JSON.stringify(evidence.value) === JSON.stringify(value) ? evidence : { source: 'Caller-supplied combat input', patch, confidence: 'low', note: 'Unverified modeling input. The declared evidence does not cover this value.' }), value: cloneValue(value) })
  }
  const activeWeights = rankingObjectiveWeights(objective)
  for (const [scope, evidence] of Object.entries(snapshot.modelAssumptions)) {
    if (scope === 'fit_weights') {
      assumptionsUsed.push({
        scope, ...evidence,
        value: { damage: activeWeights.damage, durability: activeWeights.durability, timely_control: activeWeights.timelyControl },
        note: `Active Priority: ${activeWeights.label} (${activeWeights.description}). ${evidence.note}`,
      })
    } else {
      assumptionsUsed.push({ scope, ...evidence, value: structuredClone(evidence.value) })
    }
  }
  for (const [id, multiplier] of Object.entries(policy.damageMultipliers ?? {})) {
    const muster = policy.fixedSupports?.[id]?.includes('Muster') && multiplier === 1 + supportValues.musterPerType * undeadRevivingTypes.length
    assumptionsUsed.push({ scope: `${id}.damageMultiplier`, value: multiplier, source: muster ? snapshot.catalog.source.files.sup_int : 'Caller-supplied search policy', patch, confidence: muster ? 'medium' : 'low', note: muster ? 'Muster: 7% more damage for Undead minions per distinct configured Undead reviving type, including selected Undead types with zero living presence. Non-Undead minions do not supply credit. Spectre species share one Undead type. The 1.0.0 rule is high confidence. Death persistence has medium-confidence historical evidence, without a controlled 0.5.5 or 1.0.0 trace. See REFERENCES.md#muster.' : 'Fixed policy multiplier. Not an independently verified mechanic.' })
  }
  return {
    id: JSON.stringify([snapshot.catalog.source.commit, units.map(({ count, supports, ...unit }, i) => [allocations[i].group, count, supports, unit]), Object.entries(assumptions).sort(([a], [b]) => a.localeCompare(b)), orderReservationModifiers(snapshot.resources.reservationModifiers), ...(disciplineLevel !== null || extraShield > 0 ? [{ disciplineLevel, extraShield }] : [])]),
    allocations, units, revivingTypes, metrics, resources: { spirit: { ...use.spirit } }, assumptions: assumptionsUsed,
  }
}

function topSkillGems(inventory: SkillGemInventory, limit: number): number[] {
  const result = new Array<number>(20).fill(0)
  let remaining = limit
  for (let i = 19; i >= 0 && remaining > 0; i--) {
    const take = Math.min(remaining, inventory[i])
    result[i] = take
    remaining -= take
  }
  return result
}

export function minimumPinnedSkillSpirit(snapshot: PlanningSnapshot, groupIds: readonly string[]): number | null {
  const skillInventory = snapshot.resources.skillGemsByLevel ?? null
  const gemLevelBonus = snapshot.resources.gemLevelBonus ?? 0
  const groups = groupIds.map(id => snapshot.groups.find(g => g.id === id)).filter((g): g is Group => g !== undefined)
  if (groups.length !== groupIds.length) return null
  const masterySupport = snapshot.catalog.supports.find(s => s.name === 'Minion Mastery')
  const masteryAllowed = masterySupport !== undefined && !snapshot.resources.excludedSupports.includes('Minion Mastery')
  const maxMasteryByGems = !masteryAllowed ? 0
    : snapshot.resources.supportGemsByLevel !== null ? snapshot.resources.supportGemsByLevel[masterySupport.tier - 1]
      : (snapshot.resources.maxSupportGems ?? Infinity)
  const maxMasteryByAttr = !masteryAllowed ? 0
    : snapshot.resources.attributeLimits !== null && snapshot.resources.attributeLimits[attributeIndex(masterySupport.attribute)] !== null
      ? Math.floor(snapshot.resources.attributeLimits[attributeIndex(masterySupport.attribute)]! / masterySupport.attribute_cost)
      : Infinity
  const maxMasteryCopies = Math.min(maxMasteryByGems, maxMasteryByAttr)
  const canUseMastery = (g: Group) => maxMasteryCopies > 0 && masterySupport !== undefined && masterySupport.compatible_groups.includes(g.id) && !g.hasCustomBaseSpirit && g.freeCount === 0 && (g.inputs.supportSockets.value ?? snapshot.resources.supportSockets) >= 1
  const topMasterySavings = (savings: readonly number[]) => {
    if (maxMasteryCopies <= 0 || !savings.length) return 0
    if (maxMasteryCopies >= savings.length) return savings.reduce((sum, s) => sum + s, 0)
    const sorted = [...savings].sort((a, b) => b - a)
    let sum = 0
    for (let i = 0; i < maxMasteryCopies; i++) sum += sorted[i]
    return sum
  }
  const groupCostAndSavingAt = (g: Group, level: number | undefined, eff: number): { baseCost: number; saving: number } | null => {
    const base = baseSpiritForSkillGem(g, level, gemLevelBonus)
    if (!base) return null
    const baseCost = calculateArmy([{ name: g.skill.name, count: Math.max(1, g.freeCount), free_count: g.freeCount, base_spirit: base, role: 'Pinned minimum' }], eff).max
    if (!canUseMastery(g)) return { baseCost, saving: 0 }
    const masteryBase = baseSpiritForSkillGem(g, level, gemLevelBonus, ['Minion Mastery'])
    if (!masteryBase) return { baseCost, saving: 0 }
    const masteryCost = calculateArmy([{ name: g.skill.name, count: 1, free_count: 0, base_spirit: masteryBase, role: 'Pinned minimum with Minion Mastery' }], eff).max
    return { baseCost, saving: Math.max(0, baseCost - masteryCost) }
  }
  if (skillInventory === null) {
    if (groups.some(g => g.inputs.baseSpirit.value === null)) return null
    let total = 0
    const savings: number[] = []
    for (const g of groups) {
      const eff = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
      const baseCost = calculateArmy([{ name: g.skill.name, count: Math.max(1, g.freeCount), free_count: g.freeCount, base_spirit: g.inputs.baseSpirit.value!, role: 'Pinned minimum' }], eff).max
      total += baseCost
      if (canUseMastery(g)) {
        const masteryBase = baseSpiritForSkillGem(g, undefined, gemLevelBonus, ['Minion Mastery'])
        if (masteryBase) {
          const masteryCost = calculateArmy([{ name: g.skill.name, count: 1, free_count: 0, base_spirit: masteryBase, role: 'Pinned minimum with Minion Mastery' }], eff).max
          if (masteryCost < baseCost) savings.push(baseCost - masteryCost)
        }
      }
    }
    return total - topMasterySavings(savings)
  }
  const fixedGroups = groups.filter(g => !g.usesSkillGem || g.hasCustomEffectiveLevel)
  const customSkillGroups = groups.filter(g => g.usesSkillGem && g.hasCustomEffectiveLevel)
  const autoGroups = groups.filter(g => g.usesSkillGem && !g.hasCustomEffectiveLevel)
  const remaining = [...skillInventory]
  let fixedBaseTotal = 0
  const fixedSavings: number[] = []
  for (const g of fixedGroups) {
    if (g.inputs.baseSpirit.value === null) return null
    const info = groupCostAndSavingAt(g, undefined, reservationEfficiency(g.skill, snapshot.resources.reservationModifiers))
    if (info === null) return null
    fixedBaseTotal += info.baseCost
    if (info.saving > 0) fixedSavings.push(info.saving)
  }
  const customMinCuts = customSkillGroups.map(g => g.skill.min_cut_level!)
  if (!autoGroups.length) {
    if (customMinCuts.length && !matchSkillInventory(customMinCuts, remaining)) return null
    return fixedBaseTotal - topMasterySavings(fixedSavings)
  }
  const canTrim = customMinCuts.length === 0 && remaining.every((count, i) => count === 0 || i + 1 + gemLevelBonus <= maxEffectiveGemLevel)
  const pool = canTrim ? topSkillGems(remaining, autoGroups.length) : remaining
  if (skillInventoryTotal(pool) < autoGroups.length + customMinCuts.length) return null
  const autoMaxSaving = autoGroups.map(g => {
    if (!canUseMastery(g)) return 0
    const eff = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
    let bestSaving = 0
    for (let level = 20; level >= g.skill.min_cut_level!; level--) {
      if (pool[level - 1] <= 0 || !isSkillGemLevelSupported(g, level, gemLevelBonus)) continue
      const info = groupCostAndSavingAt(g, level, eff)
      if (info && info.saving > bestSaving) bestSaving = info.saving
    }
    return bestSaving
  })
  let best = Infinity
  const activeSavings = [...fixedSavings]
  const visit = (idx: number, spentBase: number) => {
    const optimisticSavings = activeSavings.length + (autoGroups.length - idx) <= maxMasteryCopies
      ? activeSavings.reduce((s, v) => s + v, 0) + autoMaxSaving.slice(idx).reduce((s, v) => s + v, 0)
      : topMasterySavings([...activeSavings, ...autoMaxSaving.slice(idx).filter(v => v > 0)])
    if (spentBase - optimisticSavings >= best) return
    if (idx === autoGroups.length) {
      if (customMinCuts.length && !matchSkillInventory(customMinCuts, pool)) return
      const net = spentBase - topMasterySavings(activeSavings)
      if (net < best) best = net
      return
    }
    const g = autoGroups[idx]
    const minCut = g.skill.min_cut_level!
    const eff = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
    for (let level = 20; level >= minCut; level--) {
      if (pool[level - 1] <= 0) continue
      if (!isSkillGemLevelSupported(g, level, gemLevelBonus)) continue
      const info = groupCostAndSavingAt(g, level, eff)
      if (info === null) continue
      pool[level - 1]--
      if (info.saving > 0) activeSavings.push(info.saving)
      visit(idx + 1, spentBase + info.baseCost)
      if (info.saving > 0) activeSavings.pop()
      pool[level - 1]++
    }
  }
  visit(0, fixedBaseTotal)
  return Number.isFinite(best) ? best : null
}

export function minimumSpiritSkillAssignment(snapshot: PlanningSnapshot, allocations: readonly MinionAllocation[]): MinionAllocation[] | null {
  const skillInventory = snapshot.resources.skillGemsByLevel ?? null
  if (skillInventory === null) return allocations.map(a => ({ ...a, supports: [...a.supports] }))
  const gemLevelBonus = snapshot.resources.gemLevelBonus ?? 0
  const active = allocations.filter(a => a.count > 0)
  const remaining = [...skillInventory]
  for (const a of active) {
    if (a.skillGemLevel !== undefined) {
      const g = snapshot.groups.find(group => group.id === a.group)
      if (!g || !g.usesSkillGem || !integer(a.skillGemLevel, 1) || a.skillGemLevel > 20 || a.skillGemLevel < g.skill.min_cut_level! || !isSkillGemLevelSupported(g, a.skillGemLevel, gemLevelBonus) || remaining[a.skillGemLevel - 1] <= 0) return null
      remaining[a.skillGemLevel - 1]--
    }
  }
  const unassignedCustom = active.filter(a => {
    const g = snapshot.groups.find(group => group.id === a.group)
    return g !== undefined && a.skillGemLevel === undefined && g.usesSkillGem && g.hasCustomEffectiveLevel
  })
  const unassignedAuto = active.filter(a => {
    const g = snapshot.groups.find(group => group.id === a.group)
    return g !== undefined && a.skillGemLevel === undefined && g.usesSkillGem && !g.hasCustomEffectiveLevel
  })
  const customMinCuts = unassignedCustom.map(a => snapshot.groups.find(g => g.id === a.group)!.skill.min_cut_level!)
  const autoAssigned = new Map<string, number>()
  let bestCost = Infinity
  let bestAutoAssignment: Map<string, number> | null = null
  let bestCustomAssignment: Map<string, number> | null = null
  const visit = (idx: number, spent: number) => {
    if (spent >= bestCost) return
    if (idx === unassignedAuto.length) {
      const matched = customMinCuts.length ? matchSkillInventory(customMinCuts, remaining) : []
      if (!matched) return
      bestCost = spent
      bestAutoAssignment = new Map(autoAssigned)
      const nextCustom = new Map<string, number>()
      unassignedCustom.forEach((a, i) => nextCustom.set(a.group, matched[i]))
      bestCustomAssignment = nextCustom
      return
    }
    const a = unassignedAuto[idx]
    const g = snapshot.groups.find(group => group.id === a.group)!
    const minCut = g.skill.min_cut_level!
    const eff = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
    for (let level = 20; level >= minCut; level--) {
      if (remaining[level - 1] <= 0) continue
      if (!isSkillGemLevelSupported(g, level, gemLevelBonus)) continue
      const base = baseSpiritForSkillGem(g, level, gemLevelBonus, a.supports)
      if (!base) continue
      const cost = calculateArmy([{ name: g.skill.name, count: a.count, free_count: g.freeCount, base_spirit: base, role: 'Minimum Spirit assignment' }], eff).max
      remaining[level - 1]--
      autoAssigned.set(a.group, level)
      visit(idx + 1, spent + cost)
      autoAssigned.delete(a.group)
      remaining[level - 1]++
    }
  }
  visit(0, 0)
  if (!bestAutoAssignment || !bestCustomAssignment) return null
  const resolvedAuto = bestAutoAssignment as Map<string, number>
  const resolvedCustom = bestCustomAssignment as Map<string, number>
  return active.map(a => {
    const level = a.skillGemLevel ?? resolvedCustom.get(a.group) ?? resolvedAuto.get(a.group)
    return level === undefined ? { ...a, supports: [...a.supports] } : { ...a, supports: [...a.supports], skillGemLevel: level }
  })
}

export function evaluateMinionCandidate(
  snapshot: PlanningSnapshot,
  assumptions: DamageAssumptions,
  allocations: MinionAllocation[],
  policy: MinionSearchPolicy = {},
  objective: RankingObjective = defaultRankingObjective,
  scoring?: { metric: DamageMetric; reference: ArmyScoreReference },
) {
  rankingObjectiveWeights(objective)
  const resolvedInputs = resolveSnapshotAndAssumptions(snapshot, assumptions)
  snapshot = resolvedInputs.snapshot
  assumptions = resolvedInputs.assumptions
  calculateArmyMetrics([], 1, assumptions, {}, snapshot.resources.extraShield ?? 0) // Validate shared combat inputs without requiring absent skill levels.
  const context = prepare(snapshot, policy)
  ensure(Array.isArray(allocations), 'Candidate allocations must be an array')
  const normalized = [...allocations].map(a => {
    ensure(object(a) && typeof a.group === 'string' && integer(a.count) && list(a.supports), 'Invalid candidate allocation')
    ensure(context.groups.has(a.group), `Unknown candidate group: ${a.group}`)
    for (const key of Object.keys(a)) ensure(['group', 'count', 'supports', 'skillGemLevel'].includes(key), `Unsupported candidate allocation field: ${key}`)
    ensure(a.skillGemLevel === undefined || integer(a.skillGemLevel, 1) && a.skillGemLevel <= 20, `Invalid skill gem level: ${a.group}`)
    return a.skillGemLevel === undefined
      ? { group: a.group, count: a.count, supports: context.canonical(a.supports) }
      : { group: a.group, count: a.count, supports: context.canonical(a.supports), skillGemLevel: a.skillGemLevel }
  }).sort((a, b) => a.group.localeCompare(b.group))
  const active = normalized.filter(a => a.count > 0)
  const needsAutoResolve = context.skillInventory !== null && active.some(a => context.groups.get(a.group)!.usesSkillGem && a.skillGemLevel === undefined)
  if (!needsAutoResolve) {
    const { reasons, use } = resourcesFor(snapshot, normalized, policy, context)
    if (reasons.length) return { candidate: null, reasons }
    return { candidate: measure(snapshot, assumptions, active, policy, use, new Map(), undefined, objective), reasons }
  }
  const initial = resourcesFor(snapshot, normalized, policy, context)
  const nonSpiritReasons = initial.reasons.filter(r => r !== 'Spirit budget')
  if (nonSpiritReasons.length) return { candidate: null, reasons: initial.reasons }
  const remaining = [...context.skillInventory!]
  for (const a of active) {
    if (a.skillGemLevel !== undefined) remaining[a.skillGemLevel - 1]--
  }
  const unassignedCustom = active.filter(a => a.skillGemLevel === undefined && context.groups.get(a.group)!.usesSkillGem && context.groups.get(a.group)!.hasCustomEffectiveLevel)
  const unassignedAuto = active.filter(a => a.skillGemLevel === undefined && context.groups.get(a.group)!.usesSkillGem && !context.groups.get(a.group)!.hasCustomEffectiveLevel)
  const customMinCuts = unassignedCustom.map(a => context.groups.get(a.group)!.skill.min_cut_level!)
  const cache = new Map<string, Metrics>()
  const canTrimAutoPool = (() => {
    if (assumptions.enemy_life !== undefined) return false
    if (customMinCuts.length > 0) return false
    if (remaining.some((count, i) => count > 0 && i + 1 + context.gemLevelBonus > maxEffectiveGemLevel)) return false
    const checkBroken = (assumptions.armour_break_uptime === undefined || assumptions.armour_break_uptime > 0) && (assumptions.enemy_armour ?? 0) > 0
    for (const a of unassignedAuto) {
      const g = context.groups.get(a.group)!
      const minCut = g.skill.min_cut_level!
      const eff = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
      let prevCost = -Infinity
      let prevMetrics: Metrics | null = null
      let prevBrokenMetrics: Metrics | null = null
      let prevShock = -Infinity
      let prevIceArmour = -Infinity
      let prevNativeBreak = -Infinity
      let prevCorrBreak = -Infinity
      for (let lv = 20; lv >= minCut; lv--) {
        if (remaining[lv - 1] <= 0) continue
        if (!isSkillGemLevelSupported(g, lv, context.gemLevelBonus)) continue
        const unit = unitFor(g, { ...a, skillGemLevel: lv }, policy, context.gemLevelBonus)
        const cost = calculateArmy([unit], eff).max
        const metrics = contributionFor(unit, assumptions, cache, context.extraShield, 0)
        const brokenMetrics = checkBroken ? contributionFor(unit, assumptions, cache, context.extraShield, 1) : metrics
        const shock = armyShockMultiplier([unit], { ...assumptions, shock_uptime: 1 })
        const iceArmour = armyIceArmourMultiplier([unit], { ice_armour_uptime: 1 })
        const ab = checkBroken ? calculateArmyArmourBreak([unit], 1, { ...assumptions, shock_uptime: 0, armour_break_uptime: 0 }, {}).byUnit[0] : null
        const nativeBreak = ab ? ab.nativeBreakPerSecond * ab.demolisherMultiplier : 0
        const corrBreak = ab ? ab.corrosionBreakPerSecond * ab.demolisherMultiplier : 0
        if (prevMetrics !== null) {
          if (cost < prevCost || shock > prevShock || iceArmour > prevIceArmour || nativeBreak > prevNativeBreak || corrBreak > prevCorrBreak || metrics.durability > prevMetrics.durability) return false
          for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
            if (metrics.damage[key] > prevMetrics.damage[key] || brokenMetrics.damage[key] > prevBrokenMetrics!.damage[key] || metrics.freezePressure[key] > prevMetrics.freezePressure[key]) return false
          }
        }
        prevCost = cost
        prevMetrics = metrics
        prevBrokenMetrics = brokenMetrics
        prevShock = shock
        prevIceArmour = iceArmour
        prevNativeBreak = nativeBreak
        prevCorrBreak = corrBreak
      }
    }
    return true
  })()
  const pool = canTrimAutoPool ? topSkillGems(remaining, unassignedAuto.length) : remaining
  const autoAssigned = new Map<string, number>()
  let best: { candidate: MinionCandidate; fitScore: number; protectionScore: number } | null = null
  const isBetter = (next: { candidate: MinionCandidate; fitScore: number; protectionScore: number }, current: { candidate: MinionCandidate; fitScore: number; protectionScore: number }) => {
    const supportDelta = totalSupportGems(next.candidate) - totalSupportGems(current.candidate)
    const tieBreak = () => supportDelta < 0 || supportDelta === 0 && compareCodeUnits(next.candidate.id, current.candidate.id) < 0
    if (scoring) {
      return next.fitScore > current.fitScore
        || next.fitScore === current.fitScore && next.protectionScore > current.protectionScore
        || next.fitScore === current.fitScore && next.protectionScore === current.protectionScore && tieBreak()
    }
    return next.candidate.metrics.damage.averageDps > current.candidate.metrics.damage.averageDps
      || next.candidate.metrics.damage.averageDps === current.candidate.metrics.damage.averageDps && next.candidate.metrics.durability > current.candidate.metrics.durability
      || next.candidate.metrics.damage.averageDps === current.candidate.metrics.damage.averageDps && next.candidate.metrics.durability === current.candidate.metrics.durability && tieBreak()
  }
  let hadFeasibleGemAssignment = false
  const visit = (idx: number) => {
    if (idx === unassignedAuto.length) {
      const matchedCustom = customMinCuts.length ? matchSkillInventory(customMinCuts, pool) : []
      if (!matchedCustom) return
      const customAssigned = new Map<string, number>()
      unassignedCustom.forEach((a, i) => customAssigned.set(a.group, matchedCustom[i]))
      const resolved = active.map(a => {
        const level = a.skillGemLevel ?? customAssigned.get(a.group) ?? autoAssigned.get(a.group)
        return level === undefined ? a : { ...a, skillGemLevel: level }
      })
      const checked = resourcesFor(snapshot, resolved, policy, context)
      if (!checked.reasons.some(r => r === 'Skill gem inventory' || r.startsWith('Unsupported effective level'))) {
        hadFeasibleGemAssignment = true
      }
      if (checked.reasons.length) return
      const candidate = measure(snapshot, assumptions, resolved, policy, checked.use, cache, undefined, objective)
      const scores = scoring ? scoreArmyMetrics(candidate.metrics, scoring.reference, scoring.metric, assumptions, objective) : { fitScore: 0, protectionScore: 0 }
      const entry = { candidate, fitScore: scores.fitScore, protectionScore: scores.protectionScore }
      if (!best || isBetter(entry, best)) best = entry
      return
    }
    const a = unassignedAuto[idx]
    const g = context.groups.get(a.group)!
    const minCut = g.skill.min_cut_level!
    for (let level = 20; level >= minCut; level--) {
      if (pool[level - 1] <= 0) continue
      if (!isSkillGemLevelSupported(g, level, context.gemLevelBonus)) continue
      pool[level - 1]--
      autoAssigned.set(a.group, level)
      visit(idx + 1)
      autoAssigned.delete(a.group)
      pool[level - 1]++
    }
  }
  visit(0)
  if (!best) return { candidate: null, reasons: [hadFeasibleGemAssignment ? 'Spirit budget' : 'Skill gem inventory'] }
  return { candidate: (best as { candidate: MinionCandidate }).candidate, reasons: [] }
}

export function searchRegularMinions(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, policy: MinionSearchPolicy = {}, onCandidate?: (candidate: MinionCandidate) => void, onProgress?: (fraction: number) => void) {
  return search(snapshot, assumptions, policy, onCandidate, onProgress, new Map())
}

// Private caches belong to one comparison's inputs and survive its scenario/pass replay.
// The ordinary public enumerator above never prunes callback emissions.
type PreparedVariants = Map<string, ReturnType<typeof prepareLoadouts>>
interface BatchCache {
  groups: Map<Group, Map<number | undefined, PreparedVariants>>
  baseMonotonicPass1: Map<string, { ok: boolean; maxSim: number }>
  baseMonotonicPass2: Map<string, { ok: boolean; maxSim: number }>
  pairMonotonicPass1: WeakMap<Map<string[], PreparedLoadout>, WeakMap<Map<string[], PreparedLoadout>, boolean>>
  pairMonotonicPass2: Map<string, WeakMap<Map<string[], PreparedLoadout>, WeakMap<Map<string[], PreparedLoadout>, boolean>>>
}

// variantLimit (support-variant ranking only): the ranked row count. Equal-score
// support variants beyond the first that many IDs of a class product cannot be retained.
export function createMinionRankingSearch(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, boundMetric?: DamageMetric, shareEquivalentLoadouts = false, fullSupportSets = false, variantLimit?: number, objective: RankingObjective = defaultRankingObjective) {
  ensure(variantLimit === undefined || integer(variantLimit, 1), 'Variant limit must be a positive whole number')
  rankingObjectiveWeights(objective)
  const cache = new Map<string, Metrics>()
  const prepared = new Map<string, PreparedVariants>()
  let previousContext: string
  const refreshContext = () => {
    // Caller-owned inputs can change between replays; identity alone is insufficient.
    const resolvedContext = resolveSnapshotAndAssumptions(snapshot, assumptions)
    const { ascendancy: resourceAscendancy, ...restResources } = resolvedContext.snapshot.resources
    const resourcesForCache = {
      ...restResources,
      ...(resourceAscendancy ? { ascendancy: resourceAscendancy } : {}),
      ...(resolvedContext.snapshot.resources.supportGemsByLevel ? { supportGemsByLevel: resolvedContext.snapshot.resources.supportGemsByLevel.map(v => v === Infinity ? 'unlimited' : v) } : {}),
      ...(resolvedContext.snapshot.resources.skillGemsByLevel ? { skillGemsByLevel: resolvedContext.snapshot.resources.skillGemsByLevel.map(v => v === Infinity ? 'unlimited' : v) } : {}),
    }
    const currentContext = cacheKey([resolvedContext.assumptions, resourcesForCache, resolvedContext.snapshot.catalog.supports])
    if (currentContext !== previousContext) { prepared.clear(); previousContext = currentContext }
  }
  const replay = (batchCache?: BatchCache, musterContext = false) => (policy: MinionSearchPolicy, onCandidate: (candidate: MinionCandidate) => void, onProgress?: (fraction: number) => void, canImprove?: (upper: Metrics) => boolean, referenceMetric?: DamageMetric, scoreReference?: ArmyScoreReference) =>
    search(snapshot, assumptions, policy, onCandidate, onProgress, cache, canImprove, referenceMetric, boundMetric, scoreReference, shareEquivalentLoadouts, prepared, batchCache, musterContext, fullSupportSets, variantLimit, objective)
  const visit = replay()
  const batch = (calls: Parameters<typeof visit>[], musterContext = false) => {
    ensure(Array.isArray(calls), 'Search scenario batch must be an array')
    refreshContext()
    const run = replay({ groups: new Map(), baseMonotonicPass1: new Map(), baseMonotonicPass2: new Map(), pairMonotonicPass1: new WeakMap(), pairMonotonicPass2: new Map() }, musterContext)
    return calls.map(args => run(...args))
  }
  return Object.assign((...args: Parameters<typeof visit>) => {
    refreshContext()
    return visit(...args)
  }, {
    // Comparison owns its inputs for the entire synchronous scenario batch.
    batch: (calls: Parameters<typeof visit>[]) => batch(calls),
    musterContexts: (calls: Parameters<typeof visit>[]) => batch(calls, true),
  })
}

function search(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, policy: MinionSearchPolicy, onCandidate: ((candidate: MinionCandidate) => void) | undefined, onProgress: ((fraction: number) => void) | undefined, cache: Map<string, Metrics>, canImprove?: (upper: Metrics) => boolean, referenceMetric?: DamageMetric, boundMetric?: DamageMetric, scoreReference?: ArmyScoreReference, shareEquivalentLoadouts = false, prepared = new Map<string, PreparedVariants>(), batchCache?: BatchCache, musterContext = false, fullSupportSets = false, variantLimit?: number, objective: RankingObjective = defaultRankingObjective) {
  const resolvedInputs = resolveSnapshotAndAssumptions(snapshot, assumptions)
  snapshot = resolvedInputs.snapshot
  assumptions = resolvedInputs.assumptions
  calculateArmyMetrics([], 1, assumptions, {}, snapshot.resources.extraShield ?? 0)
  const weights = rankingObjectiveWeights(objective)
  ensure(onCandidate === undefined || typeof onCandidate === 'function', 'Candidate consumer must be a function')
  ensure(onProgress === undefined || typeof onProgress === 'function', 'Progress consumer must be a function')
  ensure(canImprove === undefined || typeof canImprove === 'function', 'Search bound must be a function')
  const started = performance.now(), context = prepare(snapshot, policy)
  const freeWarriorForced = isFreeWarriorForced(snapshot, assumptions, context, fullSupportSets)
  const required = freeWarriorForced ? new Set([...context.required, 'warrior']) : context.required
  const musterMultiplier = musterContext && policy.requiredTypes?.length ? 1 + supportValues.musterPerType * policy.requiredTypes.length : undefined
  const diagnostics = [...snapshot.diagnostics]
  const excludedGroups = snapshot.groups.filter(g => !context.allowed(g) || !context.eligible(g)).map(g => ({ group: g.id, reasons: [...(context.eligible(g) ? [] : g.missing), ...(context.allowed(g) ? [] : ['excluded by scenario policy or unconfirmed/disabled summoning'])] }))
  const groups = snapshot.groups.filter(g => context.allowed(g) && context.eligible(g)).sort((a, b) => a.id.localeCompare(b.id))
  if (musterContext) {
    ensure(Object.keys(policy).every(key => ['allowedGroups', 'allowedSupports', 'requiredGroups', 'requiredTypes'].includes(key)), 'Invalid configured-type context policy')
    ensure(!policy.requiredTypes?.length || groups.every(g => !isUndeadMinion(g.skill) || policy.requiredTypes!.includes(g.revivingType)), 'Unresolved configured-type context')
  }
  const candidates: MinionCandidate[] = []
  let loadouts = 0, countVectors = 0, prunedBranches = 0
  let checkpoints = 0, progress = 0
  // ponytail: equal branch shares estimate traversal, not CPU cost; pruning also completes a branch's share.
  const report = (fraction: number, force = false) => {
    if (onProgress && (force || ++checkpoints % 256 === 0)) onProgress(progress = Math.max(progress, Math.min(1, fraction)))
  }
  report(0, true)
  const loadoutSets: string[][][] = []
  const groupCanCastIceArmour = (g: Group) => g.skill.profiles.some(isFrostMageProfile) && normalizeMinionPresence(g.inputs.presence.value!).acting > 0
  const iceArmourUptime = assumptions.ice_armour_uptime ?? 0
  const enemyArmour = assumptions.enemy_armour ?? 0
  const manualArmourBreakUptime = assumptions.armour_break_uptime
  const declaredFreezeWindow = assumptions.freeze_window ?? defaultFreezeWindow
  const armourBreakHorizon = validateArmourBreakHorizon(assumptions.armour_break_horizon_seconds ?? defaultArmourBreakHorizonSeconds)
  const uptimeForBreakRate = (breakRate: number) => {
    if (enemyArmour <= 0 || breakRate <= 0) return 0
    if (manualArmourBreakUptime !== undefined) return manualArmourBreakUptime
    return derivedArmourBreakUptime(breakRate, enemyArmour, armourBreakHorizon)
  }
  const groupCanBreakArmour = (g: Group) =>
    enemyArmour > 0
    && (manualArmourBreakUptime === undefined || manualArmourBreakUptime > 0)
    && (g.skill.profiles.includes('ravenous_swarm') || Boolean(g.skill.poison))
    && minionFiringUptime(g.skill.profiles[0], assumptions, g.inputs.presence.value!) > 0
  const potentialShock = groups.some(g => g.skill.profiles.some(hasNativeLightningHit)) ? shockMultiplierFor(assumptions.shock_uptime) : 1
  const potentialIceArmour = iceArmourUptime > 0 && groups.some(groupCanCastIceArmour) ? iceArmourCapacityMultiplier(iceArmourUptime) : 1
  const potentialArmourBreak = groups.some(groupCanBreakArmour)
  const poisonGroupCount = groups.filter(grp => Boolean(grp.skill.poison)).length
  const singlePoisonPool = poisonGroupCount <= 1
  const shockMultipliers = [...new Set([1, shockMultiplierFor(assumptions.shock_uptime)])]
  const iceArmourMultipliers = [...new Set([1, iceArmourCapacityMultiplier(iceArmourUptime)])]
  const armourBreakStates: readonly boolean[] = potentialArmourBreak ? [false, true] : [false]
  const emptyFitUpper = () => {
    const map = new Map<string, number>()
    for (const shock of shockMultipliers) for (const iceArmour of iceArmourMultipliers) for (const brk of armourBreakStates) map.set(buffKey(shock, iceArmour, brk), 0)
    return map
  }
  const loadoutFit = scoreReference && boundMetric ? (c: PreparedLoadout) => damageCapacityFit(potentialArmourBreak ? c.brokenContribution : c.contribution, boundMetric, scoreReference, potentialShock, weights, potentialIceArmour) : undefined
  // Ranking collapses each equivalent-loadout class to one traversal representative.
  // Shared mode keeps the fewest-supports, smallest-ID winner per cost-undominated state.
  // Variant mode groups equal-length equivalent states and emits only the smallest IDs that can still fill the ranked rows.
  const alternatives = scoreReference && (shareEquivalentLoadouts || variantLimit !== undefined) ? new Map<string[], string[][]>() : null
  const orderKey = JSON.stringify([scoreReference, boundMetric, potentialShock, potentialIceArmour, potentialArmourBreak, Boolean(canImprove && loadoutFit), Boolean(alternatives), shareEquivalentLoadouts, objective, singlePoisonPool])
  const attrLimits = context.attributeLimits
  const hasInv = context.inventorySuffixes !== null
  const hasCap = !hasInv && context.effectiveCap !== null
  const attrStateKey = (costs: AttributeCostTuple) => attrLimits === null
    ? null
    : `${attrLimits[0] === null ? 0 : costs[0]}:${attrLimits[1] === null ? 0 : costs[1]}:${attrLimits[2] === null ? 0 : costs[2]}`
  // Exact resource dominance: a uses no more of any constrained resource than b.
  // For support inventory, componentwise suffix counts (tier >= k) match Hall's condition
  // and add across groups, so replacing b with a preserves every legal completion.
  const costNoWorse = (a: PreparedLoadout, aLen: number, b: PreparedLoadout, bLen: number) => {
    if (a.unitCost.max > b.unitCost.max || a.unitCost.min > b.unitCost.min) return false
    if (hasInv) {
      for (let k = context.finiteSuffixStart; k < 5; k++) if (a.suffixes[k] > b.suffixes[k]) return false
    } else if (hasCap && aLen > bLen) {
      return false
    }
    if (attrLimits !== null) {
      for (let k = 0; k < 3; k++) if (attrLimits[k] !== null && a.attrCosts[k] > b.attrCosts[k]) return false
    }
    return true
  }
  const metricParts = (c: Metrics, key: 'singleTarget' | 'multipleMobs'): [number, number] =>
    c.poison
      ? [c.poison.direct[key], cappedPoison(c.poison[key], c.poison.capacity[key])]
      : [c.damage[key], 0]
  // Componentwise direct + Poison dominance is monotone under IEEE-754 addition
  // ((otherDirect + direct) + poison), unlike standalone (direct + poison) sums within ULP noise.
  const poisonComponentsDominate = (a: Metrics, b: Metrics, metric: DamageMetric): boolean => {
    if (metric === 'singleTarget' || metric === 'multipleMobs') {
      const [aDir, aPoi] = metricParts(a, metric)
      const [bDir, bPoi] = metricParts(b, metric)
      return aDir >= bDir && aPoi >= bPoi
    }
    const [aDirSt, aPoiSt] = metricParts(a, 'singleTarget')
    const [bDirSt, bPoiSt] = metricParts(b, 'singleTarget')
    const [aDirMm, aPoiMm] = metricParts(a, 'multipleMobs')
    const [bDirMm, bPoiMm] = metricParts(b, 'multipleMobs')
    return aDirSt >= bDirSt && aPoiSt >= bPoiSt && aDirMm >= bDirMm && aPoiMm >= bPoiMm
  }
  const costWeight = (loadout: PreparedLoadout, len: number) => {
    let total = 0
    if (hasInv) {
      for (let k = context.finiteSuffixStart; k < 5; k++) total += loadout.suffixes[k]
    } else if (hasCap) {
      total += len
    }
    if (attrLimits !== null) {
      for (let k = 0; k < 3; k++) if (attrLimits[k] !== null) total += loadout.attrCosts[k]
    }
    return total
  }
  const prepareGroupVariant = (g: Group, skillGemLevel?: number) => {
    const gemField = skillGemLevel === undefined ? {} : { skillGemLevel }
    const levelBucket = skillGemLevel === undefined ? undefined : effectiveLevelForSkillGem(g, skillGemLevel, context.gemLevelBonus)
    let byBucket = batchCache?.groups.get(g)
    let variants = byBucket?.get(levelBucket)
    if (!variants) {
      // Rebuild content keys outside an owned batch, excluding live provenance/selection.
      const base = cacheKey([
        g.id, unitFor(g, { group: g.id, count: 1, supports: [], ...gemField }, {}, context.gemLevelBonus),
        g.hasCustomBaseSpirit,
        unitFor(g, { group: g.id, count: 1, supports: ['Minion Mastery'], ...gemField }, {}, context.gemLevelBonus),
        g.skill.max_count, g.skill.tags.includes('companion'), g.skill.tags.includes('minion'), isUndeadMinion(g.skill), g.skill.reservation.scope,
        groupSockets(g), context.extraShield, assumptions.sceptre_mods ?? null,
        ...(assumptions.ascendancy ? [assumptions.ascendancy] : []),
        ...(assumptions.map_mods ? [assumptions.map_mods] : []),
      ])
      variants = prepared.get(base)
      if (!variants) { variants = new Map(); prepared.set(base, variants) }
      if (batchCache) {
        if (!byBucket) { byBucket = new Map(); batchCache.groups.set(g, byBucket) }
        byBucket.set(levelBucket, variants)
      }
    }
    // Absence differs from explicit 1 when resolving contextual supports.
    const skipDominatedLowerTiers: ReadonlySet<string> = (() => {
      if (context.inventorySuffixes !== null) return EMPTY_DOMINATED_TIERS
      const singleOrNoPoison = !g.skill.poison || singlePoisonPool
      const profile = g.skill.profiles[0]
      const rageMode = assumptions.rage_mode ?? defaultRageMode
      // Under ramped Rage, crossing the 0.5 s Rage-on-hit ICD can make Rapid Attacks II skip every second
      // Rage gain and lose to Rapid Attacks I on short horizons, so never skip Rapid Attacks I when ICD can bind.
      const rageMayHitIcd = rageMode === 'ramped'
        && isMeleeProfile(profile)
        && minionActionTiming(profile, ['Rapid Attacks II'], assumptions.sceptre_mods).rate * minionFiringUptime(profile, assumptions, g.inputs.presence.value!) >= 1 / rageGainIcdSeconds - 1e-9
      // Pass 1 only computes raw maxima (damage, durability, freezePressure) without tie-breaking.
      // Every pair in DOMINATED_SUPPORT_TIERS has identical resource costs and higher >= lower on every dimension,
      // except multi-source shared-cap Poison (where faster speed on a weaker Poison source can lower
      // average stack damage) and ramped Rage crossing the 0.5 s ICD.
      if (referenceMetric !== undefined) {
        if (singleOrNoPoison && !rageMayHitIcd) return ALL_DOMINATED_LOWER_TIERS
        const skipped = new Set(ALL_DOMINATED_LOWER_TIERS)
        if (!singleOrNoPoison || rageMayHitIcd) skipped.delete('Rapid Attacks I')
        if (!singleOrNoPoison) skipped.delete('Multishot I')
        return skipped
      }
      if (!shareEquivalentLoadouts || assumptions.enemy_life !== undefined || boundMetric === undefined || !scoreReference || scoreReference.damage <= 0 || weights.damage <= 0) {
        return EMPTY_DOMINATED_TIERS
      }
      const firing = !hasNoModeledHits(profile) && minionFiringUptime(profile, assumptions, g.inputs.presence.value!) > 0
      if (!firing) return EMPTY_DOMINATED_TIERS
      const allResBelow100 = effectiveMapElementalResistance(assumptions.enemy_cold_resistance ?? 0, assumptions.map_mods) < 100
        && effectiveMapElementalResistance(assumptions.enemy_fire_resistance ?? 0, assumptions.map_mods) < 100
        && effectiveMapElementalResistance(assumptions.enemy_lightning_resistance ?? 0, assumptions.map_mods) < 100
      const skipped = new Set<string>()
      if (!g.skill.poison && allResBelow100) skipped.add('Multishot I')
      if (singleOrNoPoison) skipped.add('Brutality I')
      if (allResBelow100) skipped.add('Rapid Casting I')
      if (allResBelow100 && profile !== 'vaal_guard' && singleOrNoPoison && !rageMayHitIcd) skipped.add('Rapid Attacks I')
      if (allResBelow100 && (!fullSupportSets || profile === 'arsonist' || profile === 'vaal_guard')) {
        skipped.add('Elemental Armament I')
      }
      if (!fullSupportSets && allResBelow100) {
        skipped.add('Pierce I')
        const baseRadius = profile === 'lightning_wraith' ? null : g.skill.delivery.values.impact_radius_units.value
        const packRadius = assumptions.pack_radius_metres ?? (assumptions.pack_formation === 'compact' ? 1 : assumptions.pack_formation === 'spread' ? 3 : undefined)
        const rI = baseRadius === null ? null : Math.floor(baseRadius * Math.floor(100 * Math.sqrt(supportValues.magnifiedAreaI)) / 100) / 10
        const rII = baseRadius === null ? null : Math.floor(baseRadius * Math.floor(100 * Math.sqrt(supportValues.magnifiedAreaII)) / 100) / 10
        // Keep Magnified Area I when it can tie Magnified Area II with nonzero gain (e.g. Frost Mage 8 -> 9 on both tiers,
        // or a custom pack_radius_metres <= rI) so lexicographic tie-breaking matches exhaustive search exactly.
        if (baseRadius === null || packRadius === undefined || baseRadius / 10 >= packRadius || (rII! > rI! && rI! < packRadius)) {
          skipped.add('Magnified Area I')
        }
      }
      if (!fullSupportSets) {
        skipped.add('Armour Demolisher I')
      }
      // In ramped mode, Rage II (5/hit) strictly beats Rage I (3/hit) whenever even the slowest melee
      // support set lands >1 hit over the horizon without stalling to 0 Rage from decay (dt < 5 s).
      // In steady mode (or zero-gain ramped edges), keep Rage I so exact UTF-16 tie-breaking stays exact.
      if (rageMode === 'ramped' && isMeleeProfile(profile)) {
        const slowestRate = minionActionTiming(profile, ['Heavy Swing'], assumptions.sceptre_mods).rate * minionFiringUptime(profile, assumptions, g.inputs.presence.value!)
        const rageIIGain = rageSupportSpec(['Rage II'])!.ragePerHit
        if (
          slowestRate > 0
          && armourBreakHorizon * slowestRate > 1 + 1e-12
          && (1 / slowestRate) < rageDecayDelaySeconds + rageIIGain / rageDecayPerSecond - 1e-12
        ) {
          skipped.add('Rage I')
        }
      }
      return skipped
    })()
    const skipZeroPenetration = !fullSupportSets && (referenceMetric !== undefined || shareEquivalentLoadouts)
    const skipMask = DOMINATED_SUPPORT_TIERS.reduce((mask, [lower], idx) => mask | (skipDominatedLowerTiers.has(lower) ? (1 << idx) : 0), 0)
      | (skipZeroPenetration ? (1 << DOMINATED_SUPPORT_TIERS.length) : 0)
    const dmgMult = policy.damageMultipliers?.[g.id]
    const fixedSupports = context.fixed.get(g.id)
    const effectiveMuster = isUndeadMinion(g.skill) ? musterMultiplier : undefined
    const variantKey = (muster: number | undefined) => dmgMult === undefined && policy.allowedSupports === undefined && fixedSupports === undefined
      ? `m:${muster ?? ''}:${skipMask}:${potentialArmourBreak ? 1 : 0}`
      : cacheKey([dmgMult, policy.allowedSupports, fixedSupports, muster, skipMask, potentialArmourBreak])
    const key = variantKey(effectiveMuster)
    let group = variants.get(key)
    if (!group) {
      let baseGroup: PreparedLoadoutsResult | undefined
      if (effectiveMuster !== undefined) {
        const baseKey = variantKey(undefined)
        baseGroup = variants.get(baseKey)
        if (!baseGroup) {
          baseGroup = prepareLoadouts(snapshot, assumptions, policy, context, g, cache, undefined, fullSupportSets, skillGemLevel, skipDominatedLowerTiers, potentialArmourBreak, undefined, skipZeroPenetration)
          variants.set(baseKey, baseGroup)
        }
      }
      group = prepareLoadouts(snapshot, assumptions, policy, context, g, cache, effectiveMuster, fullSupportSets, skillGemLevel, skipDominatedLowerTiers, potentialArmourBreak, baseGroup, skipZeroPenetration)
      variants.set(key, group)
    }
    const computeOrderingFor = (targetGroup: PreparedLoadoutsResult, targetLoadouts: Map<string[], PreparedLoadout>, includeMusterTag: boolean): PreparedGroupOrdering => {
      let sets = [...targetLoadouts.keys()]
      const fitUpper = emptyFitUpper()
      if (scoreReference && boundMetric) {
        for (const shock of shockMultipliers) {
          for (const iceArmour of iceArmourMultipliers) {
            for (const brk of armourBreakStates) {
              let best = 0
              for (const c of targetLoadouts.values()) {
                const v = damageCapacityFit(brk ? c.brokenContribution : c.contribution, boundMetric, scoreReference, shock, weights, iceArmour)
                if (v > best) best = v
              }
              fitUpper.set(buffKey(shock, iceArmour, brk), best)
            }
          }
        }
      }
      const equivalents = new Map<string[], string[][]>()
      if (alternatives) {
        if (shareEquivalentLoadouts) {
          // Exact Pareto dominance applies to non-Poison groups and to a lone Poison group capped at count 1
          // (where Poison has zero cross-group or multi-count cap sharing and scales linearly with Shock).
          const singlePoisonExact = !g.skill.poison || (singlePoisonPool && g.skill.max_count === 1)
          const runPareto = assumptions.enemy_life === undefined && boundMetric !== undefined && scoreReference && singlePoisonExact
          // In shared mode each composition keeps one winner, breaking exact ties by fewest support gems, then smallest ID.
          // When the exact Pareto pass below runs, it strictly subsumes identical-metric deduplication (same tie-breaks).
          if (!runPareto) {
            const byMetric = new Map<string, string[][]>()
            for (const supports of sets) {
              const loadout = targetLoadouts.get(supports)!
              const c = loadout.contribution
              const hasMuster = includeMusterTag && supports.includes('Muster')
              const state = !potentialArmourBreak && !c.poison && !c.rageFreeze
                ? `${c.damage.singleTarget}|${c.damage.multipleMobs}|${c.damage.averageDps}|${c.freezePressure.singleTarget}|${c.freezePressure.multipleMobs}|${c.freezePressure.averageDps}|${c.durability}|${loadout.shock}|${loadout.iceArmour}|${hasMuster ? 1 : 0}`
                : JSON.stringify([c, potentialArmourBreak ? loadout.brokenContribution : null, loadout.shock, loadout.iceArmour, potentialArmourBreak ? loadout.nativeBreakRate : 0, potentialArmourBreak ? loadout.corrosionBreakFactor : 0, hasMuster])
              const members = byMetric.get(state)
              if (members) members.push(supports)
              else byMetric.set(state, [supports])
            }
            const filtered: string[][] = []
            for (const members of byMetric.values()) {
              if (members.length === 1) { filtered.push(members[0]); continue }
              const ordered = [...members].sort((a, b) => a.length - b.length || compareCodeUnits(targetLoadouts.get(a)!.identity, targetLoadouts.get(b)!.identity))
              const kept: { supports: string[]; loadout: PreparedLoadout }[] = []
              for (const supports of ordered) {
                const loadout = targetLoadouts.get(supports)!
                if (kept.some(prev => costNoWorse(prev.loadout, prev.supports.length, loadout, supports.length))) continue
                kept.push({ supports, loadout })
                filtered.push(supports)
              }
            }
            sets = filtered
          }
          // Exact Pareto dominance in composition-grouped mode (Pass 2, enemy_life unset, non-Poison or
          // lone Poison group with max_count === 1): drop any loadout B dominated by another loadout A with
          // the same Muster placement, >= on damage[boundMetric] (unbroken and broken), durability, all
          // Freeze pressure metrics, shock, iceArmour, native Armour Break rate, and exact single-source
          // Corrosion break rate, and <= on every constrained resource cost, whenever A is guaranteed to win
          // on Fit (strictly higher weighted damage or durability, which cannot saturate because A is itself
          // feasible under scoreReference) or on exact tie-breaks (fewer supports or earlier UTF-16
          // identity). Subsumes strict Tier I -> Tier II upgrades too while preserving Meat Shield I vs II,
          // Feeding Frenzy I vs II, Deadly Poison I vs II, and all support_gems_by_level trade-offs.
          if (runPareto && sets.length > 1) {
            const byMuster: [string[][], string[][]] = [[], []]
            for (const supports of sets) byMuster[includeMusterTag && supports.includes('Muster') ? 1 : 0].push(supports)
            const checkDmg = weights.damage > 0 && scoreReference.damage > 0
            const checkDur = weights.durability > 0 && scoreReference.durability > 0
            const isPoisonGroup = Boolean(g.skill.poison)
            interface ParetoItem {
              supports: string[]
              loadout: PreparedLoadout
              len: number
              dmg: number
              bdmg: number
              dur: number
              fSt: number
              fMm: number
              fAvg: number
              shk: number
              ice: number
              nbrk: number
              cbrk: number
              fit: number
              weight: number
            }
            const paretoKept: string[][] = []
            for (const bucket of byMuster) {
              if (bucket.length <= 1) { paretoKept.push(...bucket); continue }
              const items: ParetoItem[] = bucket.map(supports => {
                const loadout = targetLoadouts.get(supports)!
                const c = loadout.contribution
                const bc = loadout.brokenContribution
                const dmg = c.damage[boundMetric]
                const bdmg = potentialArmourBreak ? bc.damage[boundMetric] : dmg
                const dur = c.durability
                const fSt = c.freezePressure.singleTarget
                const fMm = c.freezePressure.multipleMobs
                const fAvg = c.freezePressure.averageDps
                const fit = (checkDmg ? weights.damage * dmg / scoreReference.damage : 0) + (checkDur ? weights.durability * dur / scoreReference.durability : 0)
                return {
                  supports,
                  loadout,
                  len: supports.length,
                  dmg,
                  bdmg,
                  dur,
                  fSt,
                  fMm,
                  fAvg,
                  shk: loadout.shock,
                  ice: loadout.iceArmour,
                  nbrk: loadout.nativeBreakRate,
                  cbrk: loadout.singleCorrosionBreakRate,
                  fit,
                  weight: costWeight(loadout, supports.length),
                }
              })
              items.sort((a, b) =>
                b.fit - a.fit
                || b.bdmg - a.bdmg
                || b.fAvg - a.fAvg
                || b.dur - a.dur
                || a.loadout.unitCost.max - b.loadout.unitCost.max
                || a.loadout.unitCost.min - b.loadout.unitCost.min
                || a.weight - b.weight
                || a.len - b.len
                || compareCodeUnits(a.loadout.identity, b.loadout.identity),
              )
              const frontier: ParetoItem[] = []
              for (const b of items) {
                let dominated = false
                for (const a of frontier) {
                  const dmgMargin = Math.max(scoreReference.damage, a.dmg, b.dmg, a.bdmg, b.bdmg, 1) * 1e-11
                  const durMargin = Math.max(scoreReference.durability, a.dur, b.dur, 1) * 1e-11
                  const dmgNonWorse = !isPoisonGroup
                    ? a.dmg >= b.dmg && a.bdmg >= b.bdmg
                    : (a.dmg - b.dmg > dmgMargin || (a.dmg >= b.dmg && poisonComponentsDominate(a.loadout.contribution, b.loadout.contribution, boundMetric)))
                      && (
                        !potentialArmourBreak
                        || a.bdmg - b.bdmg > dmgMargin
                        || (a.bdmg >= b.bdmg && poisonComponentsDominate(a.loadout.brokenContribution, b.loadout.brokenContribution, boundMetric))
                      )
                  if (
                    dmgNonWorse
                    && a.dur >= b.dur
                    && freezeDominates(a.loadout.contribution, b.loadout.contribution, declaredFreezeWindow, false)
                    && a.shk >= b.shk
                    && a.ice >= b.ice
                    && a.nbrk >= b.nbrk
                    && a.cbrk >= b.cbrk
                    && costNoWorse(a.loadout, a.len, b.loadout, b.len)
                    && (
                      (checkDmg && a.dmg - b.dmg > dmgMargin && a.bdmg - b.bdmg > dmgMargin)
                      || (checkDur && a.dur - b.dur > durMargin)
                      || a.len < b.len
                      || (a.len === b.len && compareCodeUnits(a.loadout.identity, b.loadout.identity) < 0)
                    )
                  ) {
                    dominated = true
                    break
                  }
                }
                if (!dominated) frontier.push(b)
              }
              for (const kept of frontier) paretoKept.push(kept.supports)
            }
            sets = paretoKept
          } else if (assumptions.enemy_life === undefined && boundMetric !== undefined && scoreReference && scoreReference.damage > 0 && weights.damage > 0) {
            // Multi-count single-Poison fallback (max_count > 1): check exact tier-upgrade dominance.
            sets = sets.filter(supports => {
              const loadout = targetLoadouts.get(supports)!
              for (const [lower, higher] of DOMINATED_SUPPORT_TIERS) {
                if (!supports.includes(lower)) continue
                if (loadout.contribution.poison && poisonGroupCount > 1) continue
                const upgradeId = JSON.stringify([...supports.filter(name => name !== lower), higher].sort())
                const upgrade = targetGroup.byIdentity.get(upgradeId)
                if (!upgrade || (upgrade.contribution.poison && poisonGroupCount > 1)) continue
                if (!costNoWorse(upgrade, supports.length, loadout, supports.length)) continue
                const uc = upgrade.contribution, lc = loadout.contribution
                const ubc = upgrade.brokenContribution, lbc = loadout.brokenContribution
                if (upgrade.shock < loadout.shock || upgrade.iceArmour < loadout.iceArmour || upgrade.nativeBreakRate < loadout.nativeBreakRate || upgrade.corrosionBreakFactor < loadout.corrosionBreakFactor || upgrade.singleCorrosionBreakRate < loadout.singleCorrosionBreakRate || uc.durability < lc.durability) continue
                let nonWorse = freezeDominates(uc, lc, declaredFreezeWindow, false)
                for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
                  if (!nonWorse || uc.damage[key] < lc.damage[key] || ubc.damage[key] < lbc.damage[key]) {
                    nonWorse = false
                    break
                  }
                }
                if (!nonWorse) continue
                const dmgMargin = Math.max(scoreReference.damage, uc.damage[boundMetric], lc.damage[boundMetric], ubc.damage[boundMetric], lbc.damage[boundMetric], 1) * 1e-11
                if (uc.damage[boundMetric] - lc.damage[boundMetric] > dmgMargin && ubc.damage[boundMetric] - lbc.damage[boundMetric] > dmgMargin) return false
              }
              return true
            })
          }
          if (canImprove && loadoutFit && sets.length > 1) {
            const fitScores = new Map<string[], number>()
            for (const s of sets) fitScores.set(s, loadoutFit(targetLoadouts.get(s)!))
            sets.sort((a, b) => fitScores.get(b)! - fitScores.get(a)! || a.length - b.length || compareCodeUnits(targetLoadouts.get(a)!.identity, targetLoadouts.get(b)!.identity))
          }
        } else {
          // A class fixes group inputs, support count, costs and Muster status, preserving multiplier/evidence.
          // All seven raw dimensions (both unbroken and broken Armour), buff capabilities, support count and capped support costs must agree.
          const states = new Map<string, string[][]>()
          for (const supports of sets) {
            const loadout = targetLoadouts.get(supports)!
            const costKey = hasInv ? loadout.tierKey >> (3 * context.finiteSuffixStart) : null
            const state = JSON.stringify([loadout.contribution, potentialArmourBreak ? loadout.brokenContribution : null, loadout.shock, loadout.iceArmour, potentialArmourBreak ? loadout.nativeBreakRate : 0, potentialArmourBreak ? loadout.corrosionBreakFactor : 0, includeMusterTag && supports.includes('Muster'), supports.length, costKey, attrStateKey(loadout.attrCosts), loadout.unitCost.min, loadout.unitCost.max])
            const members = states.get(state)
            if (members) members.push(supports)
            else states.set(state, [supports])
          }
          sets = [...states.values()].map(members => {
            // Candidate IDs differ only in these JSON-encoded support arrays, which are
            // prefix-free. Because every member of a class shares supports.length, totalSupportGems
            // is constant across any class product; under UTF-16 code-unit order (single-level and
            // context-free), rank order across a class product is unconditionally the lexicographic
            // order of each group's cached identity in every locale.
            if (members.length === 1) return members[0]
            const sorted = [...members].sort((a, b) => compareCodeUnits(targetLoadouts.get(a)!.identity, targetLoadouts.get(b)!.identity))
            equivalents.set(sorted[0], sorted)
            return sorted[0]
          })
          if (canImprove && loadoutFit && sets.length > 1) {
            const fitScores = new Map<string[], number>()
            for (const s of sets) fitScores.set(s, loadoutFit(targetLoadouts.get(s)!))
            sets.sort((a, b) => fitScores.get(b)! - fitScores.get(a)! || a.length - b.length || compareCodeUnits(targetLoadouts.get(a)!.identity, targetLoadouts.get(b)!.identity))
          }
        }
      } else if (canImprove && loadoutFit && sets.length > 1) {
        const fitScores = new Map<string[], number>()
        for (const s of sets) fitScores.set(s, loadoutFit(targetLoadouts.get(s)!))
        sets.sort((a, b) => fitScores.get(b)! - fitScores.get(a)! || a.length - b.length || compareCodeUnits(targetLoadouts.get(a)!.identity, targetLoadouts.get(b)!.identity))
      }
      return { sets, alternatives: equivalents, fitUpper, referenceFrontiers: new Map() }
    }
    const { loadouts } = group
    let ordering = group.orderings.get(orderKey)
    if (!ordering) {
      if (group.baseGroup !== undefined && group.musterOnlyLoadouts !== undefined) {
        // Non-Muster loadouts never collide with Muster loadouts in byMetric, Pareto, or equivalence classes,
        // so compute baseGroup's ordering once per orderKey and merge only this multiplier's Muster loadouts.
        let baseOrdering = group.baseGroup.orderings.get(orderKey)
        if (!baseOrdering) {
          baseOrdering = computeOrderingFor(group.baseGroup, group.baseGroup.loadouts, false)
          group.baseGroup.orderings.set(orderKey, baseOrdering)
        }
        const musterOrdering = computeOrderingFor(group, group.musterOnlyLoadouts, true)
        const sets = [...baseOrdering.sets, ...musterOrdering.sets]
        if (canImprove && loadoutFit && sets.length > 1) {
          const fitScores = new Map<string[], number>()
          for (const s of sets) fitScores.set(s, loadoutFit(loadouts.get(s)!))
          sets.sort((a, b) => fitScores.get(b)! - fitScores.get(a)! || a.length - b.length || compareCodeUnits(loadouts.get(a)!.identity, loadouts.get(b)!.identity))
        }
        const fitUpper = new Map(baseOrdering.fitUpper)
        for (const [k, v] of musterOrdering.fitUpper) fitUpper.set(k, Math.max(fitUpper.get(k) ?? 0, v))
        const equivalents = new Map(baseOrdering.alternatives)
        for (const [k, v] of musterOrdering.alternatives) equivalents.set(k, v)
        ordering = { sets, alternatives: equivalents, fitUpper, referenceFrontiers: new Map(), baseOrdering, musterOnlySets: musterOrdering.sets }
      } else {
        ordering = computeOrderingFor(group, loadouts, musterMultiplier !== undefined)
      }
      group.orderings.set(orderKey, ordering)
    }
    if (alternatives) for (const [supports, members] of ordering.alternatives) alternatives.set(supports, members)
    return { ...group, sets: ordering.sets, fitUpper: ordering.fitUpper, referenceFrontiers: ordering.referenceFrontiers, baseOrdering: ordering.baseOrdering, musterOnlySets: ordering.musterOnlySets }
  }
  type PreparedGroup = ReturnType<typeof prepareGroupVariant>
  const skillInventory = context.skillInventory
  // Pass 1 (referenceMetric !== undefined) maximizes raw Damage, Durability and Freeze pressure,
  // none of which depend on enemy_life. Pass 2 (scoreReference) disables top-M pruning when
  // enemy_life is set because faster kills can lower timely Freeze control.
  const isPass1 = referenceMetric !== undefined
  const allOwnedSkillGemsSupported = skillInventory === null
    || skillInventory.every((count, i) => count === 0 || i + 1 + context.gemLevelBonus <= maxEffectiveGemLevel)
  const topMEligible = skillInventory !== null && allOwnedSkillGemsSupported && (isPass1 || shareEquivalentLoadouts && scoreReference !== undefined && boundMetric !== undefined && assumptions.enemy_life === undefined)
  const totalUncutGroups = skillInventory === null ? 0 : groups.filter(g => g.usesSkillGem).length
  const strictlyImprovesPass2 = (highM: Metrics, highBroken: Metrics, lowM: Metrics, lowBroken: Metrics) =>
    scoreReference !== undefined && boundMetric !== undefined && (
      (scoreReference.damage > 0 && weights.damage > 0 && highM.damage[boundMetric] > lowM.damage[boundMetric] && highBroken.damage[boundMetric] > lowBroken.damage[boundMetric])
      || (scoreReference.durability > 0 && highM.durability > lowM.durability)
    )
  // Fast pre-check of per-level monotonicity across owned skill gem levels (cached per batch and policy).
  // Also computes maxSimultaneousUncut: the maximum number of distinct Uncut Skill Gem groups
  // that can possibly fit simultaneously within the Spirit budget under this policy.
  const pass2RefKey = `${Number(scoreReference !== undefined && scoreReference.damage > 0)}:${Number(scoreReference !== undefined && scoreReference.durability > 0)}`
  const baseMonoPolicyKey = cacheKey([policy.fixedSupports ?? null, policy.allowedSupports ?? null, fullSupportSets, isPass1 ? null : pass2RefKey])
  const baseMonoState = (() => {
    if (!topMEligible) return { ok: false, maxSim: totalUncutGroups }
    const monoMap = isPass1 ? batchCache?.baseMonotonicPass1 : batchCache?.baseMonotonicPass2
    const cachedMono = monoMap?.get(baseMonoPolicyKey)
    if (cachedMono !== undefined) return cachedMono
    const spiritBudget = snapshot.resources.spirit.value
    const minCosts: number[] = []
    let ok = true
    const canMasteryEnter = (g: Group) => canMasteryEnterGroup(g, context.fixed.get(g.id) ?? [], groupSockets(g), context, fullSupportSets)
    const canMasteryLower = (g: Group) => !g.hasCustomBaseSpirit && canMasteryEnter(g)
    for (const g of snapshot.groups) {
      if (!g.eligible || !g.usesSkillGem) continue
      const eff = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
      if (g.hasCustomEffectiveLevel) {
        if (g.inputs.baseSpirit.value !== null) {
          const baseCost = calculateArmy([{ name: g.skill.name, count: 1, base_spirit: g.inputs.baseSpirit.value, role: 'Uncut cap' }], eff).max
          const masteryBase = canMasteryLower(g) ? baseSpiritForSkillGem(g, undefined, context.gemLevelBonus, ['Minion Mastery']) : null
          const minCost = masteryBase ? Math.min(baseCost, calculateArmy([{ name: g.skill.name, count: 1, base_spirit: masteryBase, role: 'Uncut cap' }], eff).max) : baseCost
          minCosts.push(g.freeCount >= 1 ? 0 : minCost)
        }
        continue
      }
      const minCut = g.skill.min_cut_level!
      const groupMasteryAllowed = canMasteryEnter(g)
      let prevLv = -1
      let prevCost = -Infinity
      let prevMetrics: Metrics | null = null
      let prevBrokenMetrics: Metrics | null = null
      let prevNativeBreak = -Infinity
      let prevCorrBreak = -Infinity
      let bestCost = Infinity
      for (let lv = 20; lv >= minCut; lv--) {
        if (skillInventory![lv - 1] <= 0) continue
        const unit = unitFor(g, { group: g.id, count: 1, supports: [], skillGemLevel: lv }, {}, context.gemLevelBonus)
        const cost = calculateArmy([{ ...unit, free_count: 0 }], eff).max
        if (cost < bestCost) bestCost = cost
        if (canMasteryLower(g)) {
          const masteryBase = baseSpiritForSkillGem(g, lv, context.gemLevelBonus, ['Minion Mastery'])
          if (masteryBase) {
            const masteryCost = calculateArmy([{ name: g.skill.name, count: 1, base_spirit: masteryBase, role: 'Uncut cap' }], eff).max
            if (masteryCost < bestCost) bestCost = masteryCost
          }
        }
        const metrics = contributionFor(unit, assumptions, cache, context.extraShield, 0)
        const brokenMetrics = potentialArmourBreak ? contributionFor(unit, assumptions, cache, context.extraShield, 1) : metrics
        const ab = potentialArmourBreak ? calculateArmyArmourBreak([unit], 1, { ...assumptions, shock_uptime: 0, armour_break_uptime: 0 }, {}).byUnit[0] : null
        const nativeBreak = ab ? ab.nativeBreakPerSecond * ab.demolisherMultiplier : 0
        const corrBreak = ab ? ab.corrosionBreakPerSecond * ab.demolisherMultiplier : 0
        if (prevMetrics !== null) {
          if (cost < prevCost || metrics.durability > prevMetrics.durability || nativeBreak > prevNativeBreak || corrBreak > prevCorrBreak) { ok = false; break }
          for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
            if (metrics.damage[key] > prevMetrics.damage[key] || brokenMetrics.damage[key] > prevBrokenMetrics!.damage[key] || metrics.freezePressure[key] > prevMetrics.freezePressure[key]) { ok = false; break }
          }
          if (!isPass1) {
            // In Pass 2, equal-metric lower gem levels can beat higher levels on candidate.id tie-break
            // (for example Lv 39 + Minion Mastery = Lv 40 vs Lv 40 + Minion Mastery = Lv 40).
            if (groupMasteryAllowed && Math.min(maxEffectiveGemLevel, lv + context.gemLevelBonus + 1) >= Math.min(maxEffectiveGemLevel, prevLv + context.gemLevelBonus + 1)) {
              ok = false
            } else if (!strictlyImprovesPass2(prevMetrics, prevBrokenMetrics!, metrics, brokenMetrics)) {
              ok = false
            }
          }
          if (!ok) break
        }
        prevLv = lv
        prevCost = cost
        prevMetrics = metrics
        prevBrokenMetrics = brokenMetrics
        prevNativeBreak = nativeBreak
        prevCorrBreak = corrBreak
      }
      if (!ok) break
      if (Number.isFinite(bestCost)) minCosts.push(g.freeCount >= 1 ? 0 : bestCost)
    }
    let maxSim = snapshot.groups.filter(g => g.eligible && g.usesSkillGem).length
    if (ok && spiritBudget !== null) {
      minCosts.sort((a, b) => a - b)
      let sum = 0, count = 0
      for (const c of minCosts) {
        if (sum + c > spiritBudget) break
        sum += c
        count++
      }
      maxSim = Math.max(1, count)
    }
    const result = { ok, maxSim }
    monoMap?.set(baseMonoPolicyKey, result)
    return result
  })()
  const baseMonotonic = baseMonoState.ok
  const topPoolCap = Math.min(totalUncutGroups, baseMonoState.maxSim)
  const autoSkillPool = skillInventory === null ? null : baseMonotonic ? topSkillGems(skillInventory, topPoolCap) : skillInventory
  const levelVariantsByGroup = new Map<string, { levels: number[]; byLevel: Map<number, PreparedGroup> }>()
  const perGroup = groups.map(g => {
    if (skillInventory !== null && g.usesSkillGem && !g.hasCustomEffectiveLevel) {
      const levels: number[] = []
      const byLevel = new Map<number, PreparedGroup>()
      const minCut = g.skill.min_cut_level!
      for (let level = 20; level >= minCut; level--) {
        if (autoSkillPool![level - 1] <= 0) continue
        if (!isSkillGemLevelSupported(g, level, context.gemLevelBonus)) continue
        const variant = prepareGroupVariant(g, level)
        if (variant.sets.length) {
          levels.push(level)
          byLevel.set(level, variant)
        }
      }
      levelVariantsByGroup.set(g.id, { levels, byLevel })
      if (!levels.length) {
        const empty = prepareLoadouts(snapshot, assumptions, policy, context, g, cache, musterMultiplier, fullSupportSets, minCut, EMPTY_DOMINATED_TIERS, potentialArmourBreak)
        loadoutSets.push([])
        return { ...empty, sets: [] as string[][], fitUpper: emptyFitUpper(), referenceFrontiers: new Map<string, string[][]>(), baseOrdering: undefined, musterOnlySets: undefined }
      }
      // Optimistic aggregate across all feasible owned gem levels keeps branch-and-bound admissible.
      const upper = emptyMetrics()
      const upperBroken = potentialArmourBreak ? emptyMetrics() : upper
      let minCostMin = Infinity, minCostMax = Infinity, anyVaryingCost = false
      const fitUpper = emptyFitUpper()
      for (const level of levels) {
        const variant = byLevel.get(level)!
        upper.durability = Math.max(upper.durability, variant.upper.durability)
        for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
          upper.damage[key] = Math.max(upper.damage[key], variant.upper.damage[key])
          upper.freezePressure[key] = Math.max(upper.freezePressure[key], variant.upper.freezePressure[key])
        }
        if (potentialArmourBreak) {
          upperBroken.durability = Math.max(upperBroken.durability, variant.upperBroken.durability)
          for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
            upperBroken.damage[key] = Math.max(upperBroken.damage[key], variant.upperBroken.damage[key])
            upperBroken.freezePressure[key] = Math.max(upperBroken.freezePressure[key], variant.upperBroken.freezePressure[key])
          }
        }
        minCostMin = Math.min(minCostMin, variant.cost.min)
        minCostMax = Math.min(minCostMax, variant.cost.max)
        if (variant.hasVaryingCost) anyVaryingCost = true
        for (const [key, val] of variant.fitUpper) fitUpper.set(key, Math.max(fitUpper.get(key) ?? 0, val))
      }
      const primary = byLevel.get(levels[0])!
      const aggBreakCache = new Map<number, number>()
      const maxBreakRateAt = (shock: number) => {
        let cached = aggBreakCache.get(shock)
        if (cached !== undefined) return cached
        cached = 0
        for (const level of levels) {
          const rate = byLevel.get(level)!.maxBreakRateAt(shock)
          if (rate > cached) cached = rate
        }
        aggBreakCache.set(shock, cached)
        return cached
      }
      loadoutSets.push(primary.sets)
      return { ...primary, upper, upperBroken, cost: { ...primary.cost, min: minCostMin, max: minCostMax }, hasVaryingCost: anyVaryingCost, fitUpper, maxBreakRateAt }
    }
    const preparedGroup = prepareGroupVariant(g)
    loadoutSets.push(preparedGroup.sets)
    return preparedGroup
  })

  const preparedGroups = new Map(groups.map((g, i) => [g.id, perGroup[i]]))
  const preparedForAllocation = (a: MinionAllocation): PreparedGroup => {
    if (a.skillGemLevel !== undefined) {
      const entry = levelVariantsByGroup.get(a.group)?.byLevel.get(a.skillGemLevel)
      if (entry) return entry
    }
    return preparedGroups.get(a.group)!
  }
  // Any subset's cost GCD is a multiple of the full pool's GCD, so its table fits as well.
  const spiritValue = snapshot.resources.spirit.value
  const allCostsForScale = (() => {
    const distinct = new Set<number>()
    const addVariantCosts = (variant: PreparedGroup) => {
      distinct.add(variant.cost.max)
      if (variant.hasVaryingCost) for (const loadout of variant.loadouts.values()) distinct.add(loadout.unitCost.max)
    }
    perGroup.forEach((g, i) => {
      const entry = levelVariantsByGroup.get(groups[i].id)
      if (entry && entry.levels.length) for (const lv of entry.levels) addVariantCosts(entry.byLevel.get(lv)!)
      else addVariantCosts(g)
    })
    return [...distinct]
  })()
  const integralBounds = spiritValue !== null && (spiritValue <= integerBoundUnits || Number.isSafeInteger(spiritValue) && Math.floor(spiritValue / integerCostScale(allCostsForScale)) <= integerBoundUnits)
  for (let i = 0; i < groups.length; i++) if (!loadoutSets[i].length) {
    const g = groups[i]
    const supports = context.fixed.get(g.id) ?? []
    const { reasons } = resourcesFor(snapshot, [{ group: g.id, count: Math.max(1, g.freeCount), supports }], policy, context, true, fullSupportSets)
    const missingFullSet = fullSupportSets && !reasons.length
    if (missingFullSet) reasons.push(`No legal ${groupSockets(g)}-support set`)
    excludedGroups.push({ group: g.id, reasons })
    diagnostics.push({ scope: g.id, code: missingFullSet ? 'no-full-support-set' : 'no-legal-loadout', message: reasons.join(' · ') })
  }
  const emit = (vector: MinionAllocation[], metrics: Metrics, resources: ResourceUse, start: number, share: number) => {
    const supported = musterMultiplier === undefined ? [] : vector.filter(a => a.supports.includes('Muster'))
    const resolved = musterMultiplier === undefined ? policy : { ...policy,
      fixedSupports: Object.fromEntries(supported.map(a => [a.group, ['Muster']])),
      damageMultipliers: Object.fromEntries(supported.map(a => [a.group, musterMultiplier])),
    }
    const publish = (allocations: MinionAllocation[]) => {
      // Members of a class share metrics, costs and Muster status, so only supports and the ID change.
      const candidate = measure(snapshot, assumptions, allocations, resolved, resources, cache, metrics, objective)
      if (onCandidate) onCandidate(candidate)
      else candidates.push(candidate)
    }
    // Each group's class is sorted in ID order, so products need no Cartesian expansion.
    const classes = alternatives?.size ? vector.map(a => alternatives.get(a.supports) ?? [a.supports]) : null
    if (!classes) publish(vector)
    else if (shareEquivalentLoadouts) publish(vector.map((a, i) => ({ ...a, supports: classes[i][0] })))
    else {
      // Equal scores and equal total support counts rank by ID, so only a product's first rows-many IDs can be retained.
      const chosen = vector.map(a => ({ ...a }))
      let remaining = variantLimit!
      const choose = (index: number) => {
        if (index === chosen.length) { publish(chosen); remaining--; return }
        for (const supports of classes[index]) {
          chosen[index].supports = supports
          choose(index + 1)
          if (!remaining) return
        }
      }
      choose(0)
    }
    report(start + share)
  }
  let referenceObjective: ((c: Metrics) => number) | undefined
  let referenceObjectiveIndex: number | undefined
  const zeroTriple = { singleTarget: 0, multipleMobs: 0, averageDps: 0 }
  // During a single-objective reference pass, only that pass's metric can justify keeping a branch;
  // the other two metrics have their own exact passes with their own Pareto-optimal support sets.
  const canImproveFor = (upper: Metrics) => {
    if (!canImprove) return true
    if (referenceObjectiveIndex === undefined) return canImprove(upper)
    return canImprove(
      referenceObjectiveIndex === 0 ? { damage: upper.damage, durability: 0, freezePressure: zeroTriple }
        : referenceObjectiveIndex === 1 ? { damage: zeroTriple, durability: upper.durability, freezePressure: zeroTriple }
          : { damage: zeroTriple, durability: 0, freezePressure: upper.freezePressure },
    )
  }
  const enumerateCounts = (selected: MinionAllocation[], start: number, share: number) => {
    // The prefix already checked required groups/types, loadouts and combined Spirit.
    loadouts++
    const vector: MinionAllocation[] = []
    const selectedPrepared = selected.map(a => preparedForAllocation(a))
    const selectedLoadouts = selected.map((a, i) => selectedPrepared[i].loadouts.get(a.supports)!)
    const unbrokenContribs = selectedLoadouts.map(l => l.contribution)
    const brokenContribs = selectedLoadouts.map(l => l.brokenContribution)
    const shock = selected.some((a, i) => selectedPrepared[i].shock(a.supports) > 1) ? shockMultiplierFor(assumptions.shock_uptime) : 1
    const iceArmour = iceArmourUptime > 0 && selected.some((a, i) => selectedPrepared[i].iceArmour(a.supports) > 1) ? iceArmourCapacityMultiplier(iceArmourUptime) : 1
    const costs = selectedLoadouts.map(l => l.unitCost)
    const minimums = selected.map(a => Math.max(1, context.groups.get(a.group)!.freeCount))
    const maxima = selected.map(a => context.groups.get(a.group)!.skill.max_count)
    const maxSelectedBreakRate = potentialArmourBreak
      ? selectedLoadouts.reduce((sum, l, i) => sum + maxima[i] * (l.nativeBreakRate + (l.maxSingleBreakRate - l.nativeBreakRate) * shock), 0)
      : 0
    const upperUptime = uptimeForBreakRate(maxSelectedBreakRate)
    const boundContributions = upperUptime <= 0
      ? unbrokenContribs
      : upperUptime >= 1
        ? brokenContribs
        : selectedLoadouts.map(l => blendMetrics(l.contribution, l.brokenContribution, upperUptime))
    // Ordering only: leave Spirit for a later group that can use it at a better rate.
    const value = referenceObjective
    const rates = canImprove && value ? boundContributions.map((c, i) => costs[i].max === 0 ? Infinity : value(c) / costs[i].max) : null
    const descending = rates?.map((rate, i) => !rates.some((next, j) => j > i && costs[j].max > 0 && maxima[j] > minimums[j] && next > rate))
    const bound = canImprove ? prepareCountUpper(boundContributions, costs.map(c => c.max), selected.map(a => context.groups.get(a.group)!.freeCount), snapshot.resources.spirit.value!, shock, boundMetric, scoreReference, undefined, assumptions, weights, undefined, iceArmour) : null
    const boundMinimums = [...minimums], boundMaxima = [...maxima]
    const upperFor = (index: number, fractional?: Metrics) => {
      for (let i = 0; i < selected.length; i++) {
        boundMinimums[i] = i < index ? vector[i].count : minimums[i]
        boundMaxima[i] = i < index ? vector[i].count : maxima[i]
      }
      return bound!(boundMinimums, boundMaxima, fractional)
    }
    const visit = (index: number, spent: number, minimumSpent: number, start: number, share: number) => {
      if (canImprove && index < selected.length) {
        const upper = upperFor(index)
        if (upper === null || !canImproveFor(upper) || integralBounds && !canImproveFor(upperFor(index, upper)!)) { prunedBranches++; report(start + share); return }
      }
      if (index === selected.length) {
        if (!companionsFit(vector, context.groups)) { report(start + share); return }
        countVectors++
        const leafCounts = vector.map(a => a.count)
        const leafBreakRate = upperUptime > 0 ? armyArmourBreakRate(selectedLoadouts, leafCounts, shock) : 0
        const leafUptime = uptimeForBreakRate(leafBreakRate)
        const metrics = leafUptime <= 0
          ? metricsFor(unbrokenContribs, leafCounts, shock, iceArmour)
          : leafUptime >= 1
            ? metricsFor(brokenContribs, leafCounts, shock, iceArmour)
            : blendMetrics(metricsFor(unbrokenContribs, leafCounts, shock, iceArmour), metricsFor(brokenContribs, leafCounts, shock, iceArmour), leafUptime)
        if (canImprove && !canImproveFor({ ...metrics, composition: vector.map(({ group, count }) => ({ group, count })) })) { report(start + share); return }
        const resources: ResourceUse = {
          spirit: { min: minimumSpent, max: spent, remaining: snapshot.resources.spirit.value! - spent },
        }
        emit(vector, metrics, resources, start, share)
        return
      }
      const a = selected[index], g = context.groups.get(a.group)!
      const minimum = minimums[index]
      const { min: minimumCost, max: cost } = costs[index]
      const max = Math.min(g.skill.max_count, cost === 0 ? g.skill.max_count : g.freeCount + Math.floor((snapshot.resources.spirit.value! - spent) / cost))
      if (max < minimum) { report(start + share); return }
      const step = share / (max - minimum + 1)
      const higherFirst = canImprove && (descending?.[index] ?? true)
      for (let offset = 0; offset <= max - minimum; offset++) {
        const count = higherFirst ? max - offset : minimum + offset
        const paid = Math.max(0, count - g.freeCount)
        vector.push({ ...a, count }); visit(index + 1, spent + paid * cost, minimumSpent + paid * minimumCost, start + offset * step, step); vector.pop()
      }
    }
    visit(0, 0, 0, start, share)
  }
  const musterScoped = musterContext || [...context.fixed.values()].some(names => names.includes('Muster'))
  // In a regular (zero-Undead-type) muster context, retain full preflight diagnostics above
  // while restricting traversal to non-Undead groups so every army belongs to one context.
  const searchIndices = musterContext && !policy.requiredTypes?.length
    ? groups.flatMap((g, i) => isUndeadMinion(g.skill) ? [] : [i])
    : groups.map((_, i) => i)
  const searchPotentialShock = searchIndices.some(i => groups[i].skill.profiles.some(hasNativeLightningHit)) ? shockMultiplierFor(assumptions.shock_uptime) : 1
  const searchPotentialIceArmour = iceArmourUptime > 0 && searchIndices.some(i => groupCanCastIceArmour(groups[i])) ? iceArmourCapacityMultiplier(iceArmourUptime) : 1
  const searchMaxBreakRate = potentialArmourBreak
    ? searchIndices.reduce((sum, i) => sum + groups[i].skill.max_count * perGroup[i].maxBreakRateAt(searchPotentialShock), 0)
    : 0
  const searchPotentialUptime = uptimeForBreakRate(searchMaxBreakRate)
  const searchPotentialArmourBreak = searchPotentialUptime > 0
  // In Pass 2 ranking (selectCounts), traverse highest Fit-per-Spirit groups first so
  // skipping or downgrading strong groups prunes the remaining suffix immediately.
  if (scoreReference && canImprove && boundMetric && referenceMetric === undefined) {
    const rate = (idx: number) => {
      const cost = perGroup[idx].cost.max
      const fit = fitUpperAt(perGroup[idx].fitUpper, searchPotentialShock, searchPotentialIceArmour, searchPotentialUptime)
      return cost === 0 ? Infinity : fit / cost
    }
    searchIndices.sort((a, b) => rate(b) - rate(a) || a - b)
  }
  const searchGroups = searchIndices.map(i => groups[i])
  const searchPerGroup = searchIndices.map(i => perGroup[i])
  const searchLoadoutSets = searchIndices.map(i => loadoutSets[i])
  const searchAutoVariants = searchGroups.map(g => levelVariantsByGroup.get(g.id) ?? null)
  const searchGroupHasPoison = searchGroups.map((g, i) => {
    if (!g.skill.poison) return false
    const auto = searchAutoVariants[i]
    if (auto) return auto.levels.some(lv => {
      const v = auto.byLevel.get(lv)!
      return v.sets.some(supports => v.contribution(supports).poison)
    })
    return searchLoadoutSets[i].some(supports => searchPerGroup[i].contribution(supports).poison)
  })
  // Shared-cap Poison is non-linear across multiple Poison groups or across count >= 2 of one group.
  // A lone Poison group with max_count === 1 can only appear at count 0 or 1, so exact Pareto pruning applies.
  const searchGroupHasNonLinearPoison = searchGroups.map((g, i) => searchGroupHasPoison[i] && (!singlePoisonPool || g.skill.max_count !== 1))
  // Verify per-group monotonicity across owned skill gem levels in O(|loadouts|) (cached per batch)
  // so top-M gem dominance is provably exact across all legal support loadouts.
  const pairDominates = (high: PreparedGroup, low: PreparedGroup) => {
    if (high.loadouts === low.loadouts) return isPass1 && high.cost.max <= low.cost.max
    let pairCache = isPass1 ? batchCache?.pairMonotonicPass1 : batchCache?.pairMonotonicPass2.get(pass2RefKey)
    if (!isPass1 && batchCache && !pairCache) {
      pairCache = new WeakMap()
      batchCache.pairMonotonicPass2.set(pass2RefKey, pairCache)
    }
    let inner = pairCache?.get(high.loadouts)
    const cached = inner?.get(low.loadouts)
    if (cached !== undefined) return cached
    let ok = high.cost.max <= low.cost.max
    if (ok) {
      for (const lowLoadout of low.loadouts.values()) {
        const highLoadout = high.byIdentity.get(lowLoadout.identity)
        if (!highLoadout) { ok = false; break }
        const hc = highLoadout.contribution, lc = lowLoadout.contribution
        const hbc = highLoadout.brokenContribution, lbc = lowLoadout.brokenContribution
        if (highLoadout.unitCost.max > lowLoadout.unitCost.max || highLoadout.unitCost.min > lowLoadout.unitCost.min || highLoadout.shock < lowLoadout.shock || highLoadout.iceArmour < lowLoadout.iceArmour || highLoadout.nativeBreakRate < lowLoadout.nativeBreakRate || highLoadout.corrosionBreakFactor < lowLoadout.corrosionBreakFactor || highLoadout.singleCorrosionBreakRate < lowLoadout.singleCorrosionBreakRate || hc.durability < lc.durability) { ok = false; break }
        if (!freezeDominates(hc, lc, declaredFreezeWindow, isPass1)) { ok = false; break }
        for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
          if (hc.damage[key] < lc.damage[key] || hbc.damage[key] < lbc.damage[key]) { ok = false; break }
        }
        if (!ok) break
        if (!isPass1 && !strictlyImprovesPass2(hc, hbc, lc, lbc)) { ok = false; break }
      }
    }
    if (pairCache) {
      if (!inner) { inner = new WeakMap(); pairCache.set(high.loadouts, inner) }
      inner.set(low.loadouts, ok)
    }
    return ok
  }
  const canUseTopM = (() => {
    if (!topMEligible) return false
    for (let i = 0; i < searchGroups.length; i++) {
      const auto = searchAutoVariants[i]
      if (!auto || auto.levels.length <= 1) continue
      for (let k = 0; k < auto.levels.length - 1; k++) {
        if (!pairDominates(auto.byLevel.get(auto.levels[k])!, auto.byLevel.get(auto.levels[k + 1])!)) return false
      }
    }
    return true
  })()
  // Sorted minimum Spirit costs of remaining Uncut Skill Gem groups strictly after index i.
  // Bounds how many additional uncut groups can possibly fit within the remaining Spirit budget.
  const suffixUncutMinCosts: number[][] = searchGroups.map((_, index) =>
    searchGroups.slice(index + 1)
      .flatMap((g, offset) => g.usesSkillGem ? [g.freeCount >= 1 ? 0 : searchPerGroup[index + 1 + offset].cost.max] : [])
      .sort((a, b) => a - b),
  )
  const maxAdditionalUncut = (index: number, remainingSpirit: number) => {
    const costs = suffixUncutMinCosts[index]
    let sum = 0, count = 0
    for (let k = 0; k < costs.length; k++) {
      if (sum + costs[k] > remainingSpirit) break
      sum += costs[k]
      count++
    }
    return count
  }
  const hasUnusedHigherGem = (remaining: number[], lowestAuto: number) => {
    for (let lv = lowestAuto + 1; lv <= 20; lv++) if (remaining[lv - 1] > 0) return true
    return false
  }
  const countHigherGems = (remaining: number[], level: number) => {
    let total = 0
    for (let lv = level + 1; lv <= 20; lv++) total += remaining[lv - 1]
    return total
  }
  // Exact lower bound on what unsatisfied pins and required types still cost from
  // groups at or after index. Each group supplies one reviving type, so distinct
  // uncovered types need distinct groups that are not suffix pins, and minimums add.
  // Every completion that reaches a leaf spends at least this much.
  const reserve = (index: number, covered: (type: string) => boolean, weight: (i: number) => number) => {
    let total = 0
    const types = new Set((policy.requiredTypes ?? []).filter(type => !covered(type)))
    for (let i = index; i < searchGroups.length; i++) if (required.has(searchGroups[i].id)) {
      total += weight(i)
      if (suppliesType(searchGroups[i], searchGroups[i].revivingType, musterScoped)) types.delete(searchGroups[i].revivingType)
    }
    for (const type of types) {
      let best = Infinity
      for (let i = index; i < searchGroups.length; i++) if (suppliesType(searchGroups[i], type, musterScoped)) best = Math.min(best, weight(i))
      total += best
    }
    return total
  }
  // Exact Hall's-condition skill gem lower bound for already-picked custom groups + remaining pins/required types.
  const skillReserveFits = (index: number, covered: (type: string) => boolean, remainingGems: number[], remainingTotal: number, selectedCustomMinCuts: number[]) => {
    if (skillInventory === null) return true
    const needed = [...selectedCustomMinCuts]
    const types = new Set((policy.requiredTypes ?? []).filter(type => !covered(type)))
    for (let i = index; i < searchGroups.length; i++) {
      const g = searchGroups[i]
      if (required.has(g.id)) {
        if (g.usesSkillGem) needed.push(g.skill.min_cut_level!)
        if (suppliesType(g, g.revivingType, musterScoped)) types.delete(g.revivingType)
      }
    }
    for (const type of types) {
      let minCut = Infinity
      let allUseSkillGem = true
      let found = false
      for (let i = index; i < searchGroups.length; i++) {
        const g = searchGroups[i]
        if (!suppliesType(g, type, musterScoped)) continue
        found = true
        if (!g.usesSkillGem) { allUseSkillGem = false; break }
        if (g.skill.min_cut_level! < minCut) minCut = g.skill.min_cut_level!
      }
      if (!found) return false
      if (allUseSkillGem) needed.push(minCut)
    }
    return needed.length <= remainingTotal && matchSkillInventory(needed, remainingGems) !== null
  }
  // Minimum count is max(1, free), so only a group without free units pays for one.
  const minimumSpirit = searchGroups.map((g, i) => g.freeCount >= 1 ? 0 : searchPerGroup[i].cost.max)
  // Pass 2 reaches a composition only when every active group's minimum support count fits.
  const minimumSupportGems = searchGroups.map(g => fullSupportSets ? groupSockets(g) : context.fixed.get(g.id)?.length ?? 0)
  const fewestSupports = new WeakMap<string[][], number>()
  const fewest = (sets: string[][]) => {
    let value = fewestSupports.get(sets)
    if (value === undefined) { value = sets.length ? Math.min(...sets.map(supports => supports.length)) : Infinity; fewestSupports.set(sets, value) }
    return value
  }
  const fewestSuffixesMap = new WeakMap<string[][], TierTuple>()
  const fewestSuffixesFor = (loadoutsMap: Map<string[], PreparedLoadout>, sets: string[][]): TierTuple => {
    let value = fewestSuffixesMap.get(sets)
    if (!value) {
      if (!sets.length) value = [Infinity, Infinity, Infinity, Infinity, Infinity]
      else {
        const mins: [number, number, number, number, number] = [Infinity, Infinity, Infinity, Infinity, Infinity]
        for (const supports of sets) {
          const s = loadoutsMap.get(supports)!.suffixes
          for (let k = 0; k < 5; k++) if (s[k] < mins[k]) mins[k] = s[k]
        }
        value = mins
      }
      fewestSuffixesMap.set(sets, value)
    }
    return value
  }
  const suffixesExceed = (used: TierTuple, extra: (k: number) => number) => {
    const cap = context.inventorySuffixes!
    for (let k = context.finiteSuffixStart; k < 5; k++) if (used[k] + extra(k) > cap[k]) return true
    return false
  }
  const fewestAttrCostsMap = new WeakMap<string[][], AttributeCostTuple>()
  const fewestAttrCostsFor = (loadoutsMap: Map<string[], PreparedLoadout>, sets: string[][]): AttributeCostTuple => {
    let value = fewestAttrCostsMap.get(sets)
    if (!value) {
      if (!sets.length) value = [Infinity, Infinity, Infinity]
      else {
        const mins: [number, number, number] = [Infinity, Infinity, Infinity]
        for (const supports of sets) {
          const c = loadoutsMap.get(supports)!.attrCosts
          for (let a = 0; a < 3; a++) if (c[a] < mins[a]) mins[a] = c[a]
        }
        value = mins
      }
      fewestAttrCostsMap.set(sets, value)
    }
    return value
  }
  const attrCostsExceed = (used: AttributeCostTuple, extra: (a: number) => number) => {
    const limits = context.attributeLimits!
    for (let a = 0; a < 3; a++) if (limits[a] !== null && used[a] + extra(a) > limits[a]!) return true
    return false
  }
  const minGroupFewest = (i: number, groupSets: string[][], levelSets?: Map<number, string[][]> | null) => {
    const auto = searchAutoVariants[i]
    if (!auto) return fewest(groupSets)
    let best = Infinity
    for (const lv of auto.levels) {
      const s = levelSets ? levelSets.get(lv) ?? [] : auto.byLevel.get(lv)!.sets
      const f = fewest(s)
      if (f < best) best = f
    }
    return best
  }
  const minGroupSuffixes = (i: number, groupSets: string[][], levelSets?: Map<number, string[][]> | null): TierTuple => {
    const auto = searchAutoVariants[i]
    if (!auto) return fewestSuffixesFor(searchPerGroup[i].loadouts, groupSets)
    const mins: [number, number, number, number, number] = [Infinity, Infinity, Infinity, Infinity, Infinity]
    for (const lv of auto.levels) {
      const v = auto.byLevel.get(lv)!
      const s = levelSets ? levelSets.get(lv) ?? [] : v.sets
      const fs = fewestSuffixesFor(v.loadouts, s)
      for (let k = 0; k < 5; k++) if (fs[k] < mins[k]) mins[k] = fs[k]
    }
    return mins
  }
  const minGroupAttrCosts = (i: number, groupSets: string[][], levelSets?: Map<number, string[][]> | null): AttributeCostTuple => {
    const auto = searchAutoVariants[i]
    if (!auto) return fewestAttrCostsFor(searchPerGroup[i].loadouts, groupSets)
    const mins: [number, number, number] = [Infinity, Infinity, Infinity]
    for (const lv of auto.levels) {
      const v = auto.byLevel.get(lv)!
      const s = levelSets ? levelSets.get(lv) ?? [] : v.sets
      const fa = fewestAttrCostsFor(v.loadouts, s)
      for (let a = 0; a < 3; a++) if (fa[a] < mins[a]) mins[a] = fa[a]
    }
    return mins
  }
  // Raw damage, capacity and pressure references remain additive. Timeliness is
  // absolute, has no domain maximum, and is never optimized by this shortcut.
  const referenceObjectives = referenceMetric === undefined ? null : [
    (c: Metrics) => c.damage[referenceMetric], (c: Metrics) => c.durability, (c: Metrics) => c.freezePressure[referenceMetric],
  ]
  const remainingSkillGems = skillInventory === null ? null : [...skillInventory]
  let remainingSkillTotal = skillInventory === null ? 0 : skillInventoryTotal(skillInventory)
  const selectedCustomIndices: number[] = []
  const selectedCustomMinCuts: number[] = []
  // Relax unresolved support choices to independent per-metric maxima. All legal
  // loadouts remain in the domain; only provably losing branches are skipped.
  const selectGroups = (index: number, selected: MinionAllocation[], start: number, share: number, sets = searchLoadoutSets, levelSets?: (Map<number, string[][]> | null)[], lowestAuto = Infinity) => {
    const remaining = searchGroups.slice(index)
    if ([...required].some(id => !selected.some(a => a.group === id) && !remaining.some(g => g.id === id)) || (policy.requiredTypes ?? []).some(type => !selected.some(a => suppliesType(context.groups.get(a.group)!, type, musterScoped)) && !remaining.some(g => suppliesType(g, type, musterScoped)))) {
      prunedBranches++; report(start + share); return
    }
    const covered = (type: string) => selected.some(a => suppliesType(context.groups.get(a.group)!, type, musterScoped))
    if (remainingSkillGems !== null && !skillReserveFits(index, covered, remainingSkillGems, remainingSkillTotal, selectedCustomMinCuts)) {
      prunedBranches++; report(start + share); return
    }
    const spent = selected.reduce((sum, a) => sum + (a.count - context.groups.get(a.group)!.freeCount) * preparedForAllocation(a).loadouts.get(a.supports)!.unitCost.max, 0)
    const supportGems = selected.reduce((n, a) => n + a.supports.length, 0)
    const usedSuffixes: [number, number, number, number, number] = [0, 0, 0, 0, 0]
    if (context.inventorySuffixes !== null) {
      for (const a of selected) {
        const s = preparedForAllocation(a).loadouts.get(a.supports)!.suffixes
        for (let k = 0; k < 5; k++) usedSuffixes[k] += s[k]
      }
    }
    const usedAttr: [number, number, number] = [0, 0, 0]
    if (context.attributeLimits !== null) {
      for (const a of selected) {
        const c = preparedForAllocation(a).loadouts.get(a.supports)!.attrCosts
        for (let k = 0; k < 3; k++) usedAttr[k] += c[k]
      }
    }
    const supportReserveExceeded = context.inventorySuffixes !== null
      ? suffixesExceed(usedSuffixes, k => reserve(index, covered, i => minGroupSuffixes(i, sets[i], levelSets?.[i])[k]))
      : context.effectiveCap !== null && supportGems + reserve(index, covered, i => minGroupFewest(i, sets[i], levelSets?.[i])) > context.effectiveCap
    const attrReserveExceeded = context.attributeLimits !== null
      && attrCostsExceed(usedAttr, a => reserve(index, covered, i => minGroupAttrCosts(i, sets[i], levelSets?.[i])[a]))
    const hasAnyGroupSet = (i: number) => {
      const auto = searchAutoVariants[i]
      if (!auto) return sets[i].length > 0
      return auto.levels.some(lv => (levelSets?.[i]?.get(lv) ?? auto.byLevel.get(lv)!.sets).length > 0)
    }
    if (spent + reserve(index, covered, i => hasAnyGroupSet(i) ? minimumSpirit[i] : Infinity) > snapshot.resources.spirit.value! || supportReserveExceeded || attrReserveExceeded) {
      prunedBranches++; report(start + share); return
    }
    if (index === searchGroups.length) {
      if (remainingSkillGems !== null) {
        const customMatch = selectedCustomMinCuts.length ? matchSkillInventory(selectedCustomMinCuts, remainingSkillGems) : []
        if (customMatch === null) { prunedBranches++; report(start + share); return }
        if (canUseTopM && lowestAuto < Infinity) {
          const left = [...remainingSkillGems]
          for (const lv of customMatch) left[lv - 1]--
          if (hasUnusedHigherGem(left, lowestAuto)) { prunedBranches++; report(start + share); return }
        }
        for (let k = 0; k < selectedCustomIndices.length; k++) selected[selectedCustomIndices[k]].skillGemLevel = customMatch[k]
        enumerateCounts(selected, start, share)
        for (let k = 0; k < selectedCustomIndices.length; k++) delete selected[selectedCustomIndices[k]].skillGemLevel
        return
      }
      enumerateCounts(selected, start, share)
      return
    }
    const loadoutFitsRemaining = (loadout: PreparedLoadout, len: number) =>
      (context.inventorySuffixes !== null
        ? !suffixesExceed(usedSuffixes, k => loadout.suffixes[k])
        : context.effectiveCap === null || supportGems + len <= context.effectiveCap)
      && (context.attributeLimits === null || !attrCostsExceed(usedAttr, a => loadout.attrCosts[a]))
    if (canImprove && loadouts > 0) {
      const active = new Map(selected.map(a => [a.group, a]))
      const possible = searchGroups.map((g, i) => i >= index || active.has(g.id))
      const shock = possible.some((yes, i) => yes && searchGroups[i].skill.profiles.some(hasNativeLightningHit)) ? shockMultiplierFor(assumptions.shock_uptime) : 1
      const iceArmour = iceArmourUptime > 0 && possible.some((yes, i) => yes && groupCanCastIceArmour(searchGroups[i])) ? iceArmourCapacityMultiplier(iceArmourUptime) : 1
      let upperBreakRate = 0
      if (potentialArmourBreak) {
        for (let i = 0; i < searchGroups.length; i++) {
          if (!possible[i]) continue
          const g = searchGroups[i]
          if (active.has(g.id)) {
            const alloc = active.get(g.id)!
            const l = preparedForAllocation(alloc).loadouts.get(alloc.supports)!
            upperBreakRate += g.skill.max_count * (l.nativeBreakRate + (l.maxSingleBreakRate - l.nativeBreakRate) * shock)
          } else {
            upperBreakRate += g.skill.max_count * searchPerGroup[i].maxBreakRateAt(shock)
          }
        }
      }
      const upperUptime = uptimeForBreakRate(upperBreakRate)
      const tightenRemaining = referenceObjectiveIndex !== undefined && upperUptime === 0 && (hasInv || hasCap || attrLimits !== null)
      const contributions = searchGroups.map((g, i) => {
        if (active.has(g.id)) {
          const alloc = active.get(g.id)!
          const l = preparedForAllocation(alloc).loadouts.get(alloc.supports)!
          return blendMetrics(l.contribution, l.brokenContribution, upperUptime)
        }
        if (tightenRemaining && i >= index && !searchGroupHasNonLinearPoison[i] && !searchAutoVariants[i]) {
          // Without potentialArmourBreak, sets[i] is sorted by descending unbroken objective value so the first
          // fitting loadout bounds group i exactly. With potentialArmourBreak, sets[i] is sorted by max(val, bval),
          // so scan all fitting loadouts to obtain the true maximum unbroken referenceObjective contribution.
          let bestContribution: Metrics | null = null
          let bestValue = -Infinity
          for (const supports of sets[i]) {
            const loadout = searchPerGroup[i].loadouts.get(supports)!
            if (!loadoutFitsRemaining(loadout, supports.length)) continue
            if (!potentialArmourBreak) return loadout.contribution
            const v = referenceObjective!(loadout.contribution)
            if (v > bestValue) {
              bestValue = v
              bestContribution = loadout.contribution
            }
          }
          if (bestContribution !== null) return bestContribution
          possible[i] = false
          return emptyMetrics()
        }
        return blendMetrics(searchPerGroup[i].upper, searchPerGroup[i].upperBroken, upperUptime)
      })
      const boundCosts = searchGroups.map((g, i) => {
        if (!active.has(g.id)) return searchPerGroup[i].cost.max
        const alloc = active.get(g.id)!
        return preparedForAllocation(alloc).loadouts.get(alloc.supports)!.unitCost.max
      })
      const minimums = searchGroups.map((g, i) => active.has(g.id) || i >= index && required.has(g.id) ? Math.max(1, g.freeCount) : 0)
      const maxima = searchGroups.map((g, i) => possible[i] ? g.skill.max_count : 0)
      if (minimums.some((min, i) => min > maxima[i])) { prunedBranches++; report(start + share); return }
      const supportUpper = scoreReference && boundMetric ? searchGroups.map((g, i) => active.has(g.id) ? damageCapacityFit(contributions[i], boundMetric, scoreReference, shock, weights, iceArmour) : fitUpperAt(searchPerGroup[i].fitUpper, shock, iceArmour, upperUptime)) : undefined
      const bound = prepareCountUpper(contributions, boundCosts, searchGroups.map(g => g.freeCount), snapshot.resources.spirit.value!, shock, boundMetric, scoreReference, supportUpper, assumptions, weights, undefined, iceArmour)
      const upper = bound(minimums, maxima)
      if (upper === null || !canImproveFor(upper) || integralBounds && !canImproveFor(bound(minimums, maxima, upper)!)) { prunedBranches++; report(start + share); return }
    }

    const g = searchGroups[index]
    const optional = !required.has(g.id)
    const auto = searchAutoVariants[index]
    if (auto !== null && remainingSkillGems !== null) {
      const spiritBudget = snapshot.resources.spirit.value!
      const activeLevels = auto.levels.filter(lv => {
        if (remainingSkillGems[lv - 1] <= 0) return false
        if ((levelSets?.[index]?.get(lv) ?? auto.byLevel.get(lv)!.sets).length === 0) return false
        const minCostThis = g.freeCount >= 1 ? 0 : auto.byLevel.get(lv)!.cost.max
        const remSpirit = spiritBudget - spent - minCostThis
        if (remSpirit < 0) return false
        return !canUseTopM || countHigherGems(remainingSkillGems, lv) <= maxAdditionalUncut(index, remSpirit) + selectedCustomMinCuts.length
      })
      const totalBranches = activeLevels.reduce((sum, lv) => sum + (levelSets?.[index]?.get(lv) ?? auto.byLevel.get(lv)!.sets).length, 0) + Number(optional)
      if (!totalBranches) { report(start + share); return }
      const step = share / totalBranches
      let branch = 0
      if (optional) { selectGroups(index + 1, selected, start, step, sets, levelSets, lowestAuto); branch++ }
      for (const lv of activeLevels) {
        const variant = auto.byLevel.get(lv)!
        const lvSets = levelSets?.[index]?.get(lv) ?? variant.sets
        remainingSkillGems[lv - 1]--
        remainingSkillTotal--
        for (const supports of lvSets) {
          selected.push({ group: g.id, count: Math.max(1, g.freeCount), supports, skillGemLevel: lv })
          const loadout = variant.loadouts.get(supports)!
          if (loadoutFitsRemaining(loadout, supports.length) && companionsFit(selected, context.groups) && spent + Math.max(0, Math.max(1, g.freeCount) - g.freeCount) * loadout.unitCost.max <= snapshot.resources.spirit.value!) {
            selectGroups(index + 1, selected, start + branch * step, step, sets, levelSets, Math.min(lowestAuto, lv))
          } else {
            report(start + (branch + 1) * step)
          }
          selected.pop()
          branch++
        }
        remainingSkillGems[lv - 1]++
        remainingSkillTotal++
      }
      return
    }
    if (!optional && !sets[index].length) { report(start + share); return }
    const isCustomSkillGem = remainingSkillGems !== null && g.usesSkillGem
    const canPickCustom = !isCustomSkillGem || remainingSkillTotal > 0
    const step = share / ((canPickCustom ? sets[index].length : 0) + Number(optional))
    let branch = 0
    if (optional) { selectGroups(index + 1, selected, start, step, sets, levelSets, lowestAuto); branch++ }
    if (!canPickCustom) return
    for (const supports of sets[index]) {
      const nextIndex = selected.length
      selected.push({ group: g.id, count: Math.max(1, g.freeCount), supports })
      if (isCustomSkillGem) {
        selectedCustomIndices.push(nextIndex)
        selectedCustomMinCuts.push(g.skill.min_cut_level!)
      }
      const loadout = searchPerGroup[index].loadouts.get(supports)!
      if (loadoutFitsRemaining(loadout, supports.length) && companionsFit(selected, context.groups) && spent + Math.max(0, Math.max(1, g.freeCount) - g.freeCount) * loadout.unitCost.max <= snapshot.resources.spirit.value!) {
        selectGroups(index + 1, selected, start + branch * step, step, sets, levelSets, lowestAuto)
      } else {
        report(start + (branch + 1) * step)
      }
      if (isCustomSkillGem) {
        selectedCustomIndices.pop()
        selectedCustomMinCuts.pop()
      }
      selected.pop()
      branch++
    }
  }
  // Ranking fixes counts first using each group's minimum Spirit cost across legal loadouts,
  // then visitSupports enforces exact per-loadout Spirit budgets whenever any paid group has varying cost.
  const selectCounts = () => {
    const counts = searchGroups.map(() => 0)
    const chosenLevels = new Array<number | undefined>(searchGroups.length).fill(undefined)
    const minimums = searchGroups.map(g => required.has(g.id) ? Math.max(1, g.freeCount) : 0)
    const maxima = searchGroups.map((g, i) => searchLoadoutSets[i].length ? g.skill.max_count : 0)
    const searchKey0 = buffKey(searchPotentialShock, searchPotentialIceArmour, false)
    const searchKey1 = searchPotentialUptime > 0 ? buffKey(searchPotentialShock, searchPotentialIceArmour, true) : ''
    const fitUpperSearch = (fitUpper: Map<string, number>) => {
      if (searchPotentialUptime <= 0) return fitUpper.get(searchKey0)!
      if (searchPotentialUptime >= 1) return fitUpper.get(searchKey1)!
      return (1 - searchPotentialUptime) * fitUpper.get(searchKey0)! + searchPotentialUptime * fitUpper.get(searchKey1)!
    }
    const bound = prepareCountUpper(searchPerGroup.map(g => blendMetrics(g.upper, g.upperBroken, searchPotentialUptime)), searchPerGroup.map(g => g.cost.max), searchGroups.map(g => g.freeCount), snapshot.resources.spirit.value!, searchPotentialShock, boundMetric, scoreReference, searchPerGroup.map(g => fitUpperSearch(g.fitUpper)), assumptions, weights, { minimums, maxima }, searchPotentialIceArmour)
    const optimisticCalibration = { ...assumptions, enemy_life: undefined }
    const countCustomGroupIndices: number[] = []
    const countCustomMinCuts: number[] = []
    const visitSupports = (vector: MinionAllocation[], activePrepared: PreparedGroup[], activeLoadoutSets: string[][][], resources: ResourceUse, start: number, share: number) => {
      loadouts++
      // Bound consumers need counts, never the prepared support-array keys.
      const composition = vector.map(({ group, count }) => ({ group, count }))
      const active = vector.map(a => searchGroups.findIndex(g => g.id === a.group))
      const fixedCounts = vector.map(a => a.count)
      const activeMaxBreakRate = searchPotentialArmourBreak
        ? activePrepared.reduce((sum, p, i) => sum + fixedCounts[i] * p.maxBreakRateAt(searchPotentialShock), 0)
        : 0
      const activeCanBreakArmour = uptimeForBreakRate(activeMaxBreakRate) > 0
      const contributions = activePrepared.map(p => p.upper)
      const brokenContributions = activePrepared.map(p => p.upperBroken)
      const chosenLoadouts: (PreparedLoadout | null)[] = activePrepared.map(() => null)
      const order = active.map((_, i) => i).sort((a, b) => {
        if (activeCanBreakArmour) {
          const aBrk = activePrepared[a].maxBreakRateAt(searchPotentialShock) > 0 ? 1 : 0
          const bBrk = activePrepared[b].maxBreakRateAt(searchPotentialShock) > 0 ? 1 : 0
          if (bBrk !== aBrk) return bBrk - aBrk
        }
        return fixedCounts[b] * fitUpperSearch(activePrepared[b].fitUpper)
          - fixedCounts[a] * fitUpperSearch(activePrepared[a].fitUpper)
      })
      const orderPos = new Array<number>(order.length)
      for (let k = 0; k < order.length; k++) orderPos[order[k]] = k
      const spiritBudget = snapshot.resources.spirit.value!
      const paidCounts = active.map((gIdx, i) => Math.max(0, fixedCounts[i] - searchGroups[gIdx].freeCount))
      const anyVaryingCost = activePrepared.some((p, i) => p.hasVaryingCost && paidCounts[i] > 0)
      const unresolvedMinSpirit = anyVaryingCost ? new Array<number>(order.length + 1).fill(0) : null
      if (unresolvedMinSpirit) {
        for (let k = order.length - 1; k >= 0; k--) {
          const idx = order[k]
          unresolvedMinSpirit[k] = unresolvedMinSpirit[k + 1] + paidCounts[idx] * activePrepared[idx].cost.max
        }
      }
      // Unresolved groups still fill at least their smallest legal support set.
      const unresolvedGems = new Array<number>(order.length + 1).fill(0)
      for (let k = order.length - 1; k >= 0; k--) unresolvedGems[k] = unresolvedGems[k + 1] + fewest(activeLoadoutSets[order[k]])
      const unresolvedSuffixes = context.inventorySuffixes === null ? null : Array.from({ length: order.length + 1 }, () => [0, 0, 0, 0, 0] as [number, number, number, number, number])
      if (unresolvedSuffixes) {
        for (let k = order.length - 1; k >= 0; k--) {
          const minS = fewestSuffixesFor(activePrepared[order[k]].loadouts, activeLoadoutSets[order[k]])
          for (let t = 0; t < 5; t++) unresolvedSuffixes[k][t] = unresolvedSuffixes[k + 1][t] + minS[t]
        }
      }
      const unresolvedAttr = context.attributeLimits === null ? null : Array.from({ length: order.length + 1 }, () => [0, 0, 0] as [number, number, number])
      if (unresolvedAttr) {
        for (let k = order.length - 1; k >= 0; k--) {
          const minA = fewestAttrCostsFor(activePrepared[order[k]].loadouts, activeLoadoutSets[order[k]])
          for (let a = 0; a < 3; a++) unresolvedAttr[k][a] = unresolvedAttr[k + 1][a] + minA[a]
        }
      }
      const usedSuffixes: [number, number, number, number, number] = [0, 0, 0, 0, 0]
      const usedAttr: [number, number, number] = [0, 0, 0]
      // When Target Life (enemy_life) is set, useful Freeze window is bounded above by enemy_life / lowerDamage.
      // Using unbroken direct damage (ignoring Poison cap and Armour Break gains) with locked shock >= 1 gives a
      // strictly admissible lower bound on army damage, tightening controlFitUpper without dropping any valid army.
      const directDmgSt = (c: Metrics) => c.poison ? c.poison.direct.singleTarget : c.damage.singleTarget
      const directDmgMm = (c: Metrics) => c.poison ? c.poison.direct.multipleMobs : c.damage.multipleMobs
      const minDirectSt = assumptions.enemy_life !== undefined
        ? activePrepared.map((prep, idx) => {
            let min = Infinity
            for (const s of activeLoadoutSets[idx]) {
              const v = directDmgSt(prep.loadouts.get(s)!.contribution)
              if (v < min) min = v
            }
            return Number.isFinite(min) ? min : 0
          })
        : null
      const minDirectMm = assumptions.enemy_life !== undefined
        ? activePrepared.map((prep, idx) => {
            let min = Infinity
            for (const s of activeLoadoutSets[idx]) {
              const v = directDmgMm(prep.loadouts.get(s)!.contribution)
              if (v < min) min = v
            }
            return Number.isFinite(min) ? min : 0
          })
        : null
      // When a flat support gem cap can bind across the active groups, precompute:
      // 1. setsByMaxLen[i][len]: loadouts of length <= len in exact Fit-descending order.
      // 2. suffixFitUpper(buffKey)[index][rem]: exact DP upper bound on the remaining groups'
      //    weighted damage+durability Fit sum using at most `rem` support gems total.
      const maxTotalSockets = activeLoadoutSets.reduce((sum, sets) => {
        let m = 0
        for (const s of sets) if (s.length > m) m = s.length
        return sum + m
      }, 0)
      const capBinds = unresolvedSuffixes === null && context.effectiveCap !== null && context.effectiveCap < maxTotalSockets
      const setsByMaxLen = capBinds
        ? activeLoadoutSets.map(sets => {
            let maxLen = 0
            for (const s of sets) if (s.length > maxLen) maxLen = s.length
            const byMax: string[][][] = Array.from({ length: maxLen + 1 }, () => [])
            for (const s of sets) {
              for (let len = s.length; len <= maxLen; len++) byMax[len].push(s)
            }
            return byMax
          })
        : null
      const suffixFitCache = capBinds ? new Map<string, Float64Array[]>() : null
      const suffixFitTableFor = (shockVal: number, iceVal: number, broken: boolean) => {
        const key = buffKey(shockVal, iceVal, broken)
        let table = suffixFitCache!.get(key)
        if (!table) {
          const cap = context.effectiveCap!
          const m = order.length
          table = Array.from({ length: m + 1 }, () => new Float64Array(cap + 1))
          for (let k = m - 1; k >= 0; k--) {
            const idx = order[k]
            const count = fixedCounts[idx]
            const prep = activePrepared[idx]
            const maxLen = setsByMaxLen![idx].length - 1
            const byLen = new Float64Array(maxLen + 1)
            byLen.fill(-Infinity)
            for (const supports of activeLoadoutSets[idx]) {
              const l = prep.loadouts.get(supports)!
              const c = broken ? l.brokenContribution : l.contribution
              const v = count * damageCapacityFit(c, boundMetric!, scoreReference!, shockVal, weights, iceVal)
              if (v > byLen[supports.length]) byLen[supports.length] = v
            }
            const next = table[k + 1]
            const cur = table[k]
            cur.fill(-Infinity)
            for (let rem = 0; rem <= cap; rem++) {
              let best = -Infinity
              const hi = Math.min(rem, maxLen)
              for (let len = 0; len <= hi; len++) {
                const v = byLen[len]
                if (v === -Infinity) continue
                const total = v + next[rem - len]
                if (total > best) best = total
              }
              cur[rem] = best
            }
          }
          suffixFitCache!.set(key, table)
        }
        return table
      }
      const visit = (index: number, start: number, share: number, supportGems = 0, spentMax = 0, spentMin = 0) => {
        if (unresolvedMinSpirit !== null && spentMax + unresolvedMinSpirit[index] > spiritBudget) {
          prunedBranches++; report(start + share); return
        }
        if (unresolvedSuffixes !== null) {
          if (suffixesExceed(usedSuffixes, t => unresolvedSuffixes[index][t])) { prunedBranches++; report(start + share); return }
        } else if (context.effectiveCap !== null && supportGems + unresolvedGems[index] > context.effectiveCap) {
          prunedBranches++; report(start + share); return
        }
        if (unresolvedAttr !== null && attrCostsExceed(usedAttr, a => unresolvedAttr[index][a])) {
          prunedBranches++; report(start + share); return
        }
        const shock = vector.some((a, i) => orderPos[i] < index && activePrepared[i].shock(a.supports) > 1) ? searchPotentialShock : 1
        const iceArmour = iceArmourUptime > 0 && vector.some((a, i) => orderPos[i] < index && activePrepared[i].iceArmour(a.supports) > 1) ? searchPotentialIceArmour : 1
        // Unresolved Lightning, Frost Mage or Armour-Breaking supports may still supply the shared buffs.
        const upperShock = shock > 1 || order.slice(index).some(i => searchGroups[active[i]].skill.profiles.some(hasNativeLightningHit)) ? searchPotentialShock : 1
        const upperIceArmour = iceArmour > 1 || iceArmourUptime > 0 && order.slice(index).some(i => groupCanCastIceArmour(searchGroups[active[i]])) ? searchPotentialIceArmour : 1
        let upperBreakRate = 0
        if (activeCanBreakArmour) {
          for (let i = 0; i < activePrepared.length; i++) {
            if (orderPos[i] < index) {
              const l = chosenLoadouts[i]!
              upperBreakRate += fixedCounts[i] * (l.nativeBreakRate + (l.maxSingleBreakRate - l.nativeBreakRate) * upperShock)
            } else {
              upperBreakRate += fixedCounts[i] * activePrepared[i].maxBreakRateAt(upperShock)
            }
          }
        }
        const upperUptime = uptimeForBreakRate(upperBreakRate)
        const rawUpper = upperUptime <= 0
          ? metricsFor(contributions, fixedCounts, upperShock, upperIceArmour)
          : upperUptime >= 1
            ? metricsFor(brokenContributions, fixedCounts, upperShock, upperIceArmour)
            : blendMetrics(metricsFor(contributions, fixedCounts, upperShock, upperIceArmour), metricsFor(brokenContributions, fixedCounts, upperShock, upperIceArmour), upperUptime)
        // Upper bounds replace ramped Rage Cold buildup with its steady max-Rage rate so First Freeze
        // bounds stay strictly admissible even when First Freeze occurs after the DPS fight horizon.
        const upper: Metrics = rawUpper.rageFreeze?.length
          ? { damage: { ...rawUpper.damage }, freezePressure: maxFreezePressure(rawUpper), durability: rawUpper.durability, ...(rawUpper.poison ? { poison: rawUpper.poison } : {}) }
          : rawUpper
        const upperKey0 = buffKey(upperShock, upperIceArmour, false)
        const upperKey1 = upperUptime > 0 ? buffKey(upperShock, upperIceArmour, true) : ''
        let fit = 0
        if (suffixFitCache !== null) {
          for (let i = 0; i < activePrepared.length; i++) {
            if (orderPos[i] < index) {
              const c = upperUptime <= 0 ? contributions[i] : upperUptime >= 1 ? brokenContributions[i] : blendMetrics(contributions[i], brokenContributions[i], upperUptime)
              fit += fixedCounts[i] * damageCapacityFit(c, boundMetric!, scoreReference!, upperShock, weights, upperIceArmour)
            }
          }
          const remCap = context.effectiveCap! - supportGems
          if (remCap < 0) { prunedBranches++; report(start + share); return }
          const suf0 = suffixFitTableFor(upperShock, upperIceArmour, false)[index][remCap]
          const suf = upperUptime <= 0
            ? suf0
            : upperUptime >= 1
              ? suffixFitTableFor(upperShock, upperIceArmour, true)[index][remCap]
              : (1 - upperUptime) * suf0 + upperUptime * suffixFitTableFor(upperShock, upperIceArmour, true)[index][remCap]
          if (suf === -Infinity) { prunedBranches++; report(start + share); return }
          fit += suf
        } else {
          for (let i = 0; i < activePrepared.length; i++) {
            if (orderPos[i] < index) {
              const c = upperUptime <= 0 ? contributions[i] : upperUptime >= 1 ? brokenContributions[i] : blendMetrics(contributions[i], brokenContributions[i], upperUptime)
              fit += fixedCounts[i] * damageCapacityFit(c, boundMetric!, scoreReference!, upperShock, weights, upperIceArmour)
            } else {
              const fu = activePrepared[i].fitUpper
              const v = upperUptime <= 0 ? fu.get(upperKey0)! : upperUptime >= 1 ? fu.get(upperKey1)! : (1 - upperUptime) * fu.get(upperKey0)! + upperUptime * fu.get(upperKey1)!
              fit += fixedCounts[i] * v
            }
          }
        }
        let controlUpper: number
        if (minDirectSt !== null && minDirectMm !== null && weights.timelyControl > 0) {
          let lowerSt = 0
          let lowerMm = 0
          for (let i = 0; i < activePrepared.length; i++) {
            if (orderPos[i] < index) {
              lowerSt += fixedCounts[i] * directDmgSt(contributions[i])
              lowerMm += fixedCounts[i] * directDmgMm(contributions[i])
            } else {
              lowerSt += fixedCounts[i] * minDirectSt[i]
              lowerMm += fixedCounts[i] * minDirectMm[i]
            }
          }
          const lowerScale = shock * (1 - 1e-12)
          const freezeSlack = 1 + 1e-12
          const controlMetrics = {
            damage: {
              singleTarget: Math.max(0, lowerSt * lowerScale),
              multipleMobs: Math.max(0, lowerMm * lowerScale),
              averageDps: Math.max(0, (lowerSt + lowerMm) * 0.5 * lowerScale),
            },
            freezePressure: {
              singleTarget: upper.freezePressure.singleTarget * freezeSlack,
              multipleMobs: upper.freezePressure.multipleMobs * freezeSlack,
              averageDps: upper.freezePressure.averageDps * freezeSlack,
            },
            durability: upper.durability,
          }
          controlUpper = controlFitUpper(controlMetrics, boundMetric!, assumptions, weights)
        } else {
          controlUpper = controlFitUpper(upper, boundMetric!, optimisticCalibration, weights)
        }
        upper.fitScoreUpper = (100 * fit + controlUpper) * (1 + 1e-12)
        upper.composition = composition
        for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
          upper.damage[key] *= 1 + 1e-12
          upper.freezePressure[key] *= 1 + 1e-12
        }
        upper.durability *= 1 + 1e-12
        if (!canImprove!(upper)) { prunedBranches++; report(start + share); return }
        if (index === order.length) {
          countVectors++
          const leafBreakRate = activeCanBreakArmour ? armyArmourBreakRate(chosenLoadouts as PreparedLoadout[], fixedCounts, shock) : 0
          const leafUptime = uptimeForBreakRate(leafBreakRate)
          const leafMetrics = leafUptime <= 0
            ? metricsFor(contributions, fixedCounts, shock, iceArmour)
            : leafUptime >= 1
              ? metricsFor(brokenContributions, fixedCounts, shock, iceArmour)
              : blendMetrics(metricsFor(contributions, fixedCounts, shock, iceArmour), metricsFor(brokenContributions, fixedCounts, shock, iceArmour), leafUptime)
          const leafResources: ResourceUse = anyVaryingCost
            ? { spirit: { min: spentMin, max: spentMax, remaining: spiritBudget - spentMax } }
            : resources
          emit(vector, leafMetrics, leafResources, start, share)
          return
        }
        const i = order[index]
        const fullSets = activeLoadoutSets[i]
        let candidateSets = fullSets
        if (setsByMaxLen !== null) {
          const maxRem = context.effectiveCap! - supportGems - unresolvedGems[index + 1]
          if (maxRem < 0) {
            prunedBranches += fullSets.length
            report(start + share)
            return
          }
          const buckets = setsByMaxLen[i]
          if (maxRem < buckets.length - 1) {
            candidateSets = buckets[maxRem]
            prunedBranches += fullSets.length - candidateSets.length
          }
        }
        if (!candidateSets.length) {
          report(start + share)
          return
        }
        const step = share / candidateSets.length
        for (const [offset, supports] of candidateSets.entries()) {
          const loadout = activePrepared[i].loadouts.get(supports)!
          const nextSpentMax = anyVaryingCost ? spentMax + paidCounts[i] * loadout.unitCost.max : 0
          if (unresolvedMinSpirit !== null && nextSpentMax + unresolvedMinSpirit[index + 1] > spiritBudget) {
            prunedBranches++
            report(start + (offset + 1) * step)
            continue
          }
          if (unresolvedSuffixes !== null && suffixesExceed(usedSuffixes, t => loadout.suffixes[t] + unresolvedSuffixes[index + 1][t])) {
            prunedBranches++
            report(start + (offset + 1) * step)
            continue
          }
          if (unresolvedAttr !== null && attrCostsExceed(usedAttr, a => loadout.attrCosts[a] + unresolvedAttr[index + 1][a])) {
            prunedBranches++
            report(start + (offset + 1) * step)
            continue
          }
          const nextSpentMin = anyVaryingCost ? spentMin + paidCounts[i] * loadout.unitCost.min : 0
          vector[i].supports = supports
          chosenLoadouts[i] = loadout
          contributions[i] = loadout.contribution
          brokenContributions[i] = loadout.brokenContribution
          if (unresolvedSuffixes !== null) for (let t = 0; t < 5; t++) usedSuffixes[t] += loadout.suffixes[t]
          if (unresolvedAttr !== null) for (let a = 0; a < 3; a++) usedAttr[a] += loadout.attrCosts[a]
          visit(index + 1, start + offset * step, step, supportGems + supports.length, nextSpentMax, nextSpentMin)
          if (unresolvedSuffixes !== null) for (let t = 0; t < 5; t++) usedSuffixes[t] -= loadout.suffixes[t]
          if (unresolvedAttr !== null) for (let a = 0; a < 3; a++) usedAttr[a] -= loadout.attrCosts[a]
        }
        vector[i].supports = []
        chosenLoadouts[i] = null
        contributions[i] = activePrepared[i].upper
        brokenContributions[i] = activePrepared[i].upperBroken
      }
      visit(0, start, share)
    }
    const preparedAt = (i: number) => chosenLevels[i] !== undefined ? searchAutoVariants[i]!.byLevel.get(chosenLevels[i]!)! : searchPerGroup[i]
    const setsAt = (i: number) => chosenLevels[i] !== undefined ? searchAutoVariants[i]!.byLevel.get(chosenLevels[i]!)!.sets : searchLoadoutSets[i]
    const visit = (index: number, spent: number, minimumSpent: number, start: number, share: number, lowestAuto = Infinity) => {
      // Once feasibility is established for this scenario, prune losing score branches
      // before running per-node feasibility allocations and set checks.
      if (loadouts > 0) {
        let overridePrefix: PrefixBoundState | undefined
        if (remainingSkillGems !== null && index > 0) {
          const pUpper = emptyMetrics()
          let pFit = 0
          for (let i = 0; i < index; i++) {
            const c = counts[i]
            if (c <= 0) continue
            const p = preparedAt(i)
            const pUpperRef = searchPotentialUptime <= 0 ? p.upper : searchPotentialUptime >= 1 ? p.upperBroken : blendMetrics(p.upper, p.upperBroken, searchPotentialUptime)
            pUpper.durability += c * pUpperRef.durability
            pUpper.damage.singleTarget += c * pUpperRef.damage.singleTarget
            pUpper.damage.multipleMobs += c * pUpperRef.damage.multipleMobs
            pUpper.damage.averageDps += c * pUpperRef.damage.averageDps
            pUpper.freezePressure.singleTarget += c * pUpperRef.freezePressure.singleTarget
            pUpper.freezePressure.multipleMobs += c * pUpperRef.freezePressure.multipleMobs
            pUpper.freezePressure.averageDps += c * pUpperRef.freezePressure.averageDps
            pFit += c * fitUpperSearch(p.fitUpper)
          }
          overridePrefix = { prefix: index, remaining: snapshot.resources.spirit.value! - spent, upper: pUpper, fit: pFit }
        }
        const upper = bound(minimums, maxima, undefined, overridePrefix)
        if (upper === null || !canImprove!(upper) || !overridePrefix && integralBounds && !canImprove!(bound(minimums, maxima, upper)!)) { prunedBranches++; report(start + share); return }
      }
      const active = searchGroups.filter((_, i) => i < index && counts[i] > 0)
      if (context.inventorySuffixes !== null) {
        const activeSuffixes: [number, number, number, number, number] = [0, 0, 0, 0, 0]
        for (let i = 0; i < index; i++) if (counts[i] > 0) {
          const minS = fewestSuffixesFor(preparedAt(i).loadouts, setsAt(i))
          for (let k = 0; k < 5; k++) activeSuffixes[k] += minS[k]
        }
        if (suffixesExceed(activeSuffixes, () => 0)) { prunedBranches++; report(start + share); return }
      } else if (context.effectiveCap !== null && active.reduce((n, g) => n + (fullSupportSets ? groupSockets(g) : context.fixed.get(g.id)?.length ?? 0), 0) > context.effectiveCap) {
        prunedBranches++; report(start + share); return
      }
      let activeAttr: [number, number, number] | null = null
      if (context.attributeLimits !== null) {
        activeAttr = [0, 0, 0]
        for (let i = 0; i < index; i++) if (counts[i] > 0) {
          const minA = fewestAttrCostsFor(preparedAt(i).loadouts, setsAt(i))
          for (let a = 0; a < 3; a++) activeAttr[a] += minA[a]
        }
        if (attrCostsExceed(activeAttr, () => 0)) { prunedBranches++; report(start + share); return }
      }
      if (searchGroups.reduce((n, g, i) => n + (i < index && g.skill.tags.includes('companion') ? counts[i] : 0), 0) > defaultCompanionLimit) { prunedBranches++; report(start + share); return }
      const remaining = searchGroups.slice(index).filter((_, i) => searchLoadoutSets[index + i].length)
      if ([...required].some(id => !active.some(g => g.id === id) && !remaining.some(g => g.id === id)) || (policy.requiredTypes ?? []).some(type => !active.some(g => suppliesType(g, type, musterScoped)) && !remaining.some(g => suppliesType(g, type, musterScoped)))) { prunedBranches++; report(start + share); return }
      // Reserve Spirit, skill gems and support gems for unsatisfied pins and required types. Weights
      // match the leaf checks, so no composition that would reach supports is skipped.
      const covered = (type: string) => active.some(g => suppliesType(g, type, musterScoped))
      if (remainingSkillGems !== null && !skillReserveFits(index, covered, remainingSkillGems, remainingSkillTotal, countCustomMinCuts)) {
        prunedBranches++; report(start + share); return
      }
      let supportReserveExceeded = false
      if (context.inventorySuffixes !== null) {
        const activeSuffixes: [number, number, number, number, number] = [0, 0, 0, 0, 0]
        for (let i = 0; i < index; i++) if (counts[i] > 0) {
          const minS = fewestSuffixesFor(preparedAt(i).loadouts, setsAt(i))
          for (let k = 0; k < 5; k++) activeSuffixes[k] += minS[k]
        }
        supportReserveExceeded = suffixesExceed(activeSuffixes, k => reserve(index, covered, i => searchLoadoutSets[i].length ? minGroupSuffixes(i, searchLoadoutSets[i])[k] : Infinity))
      } else if (context.effectiveCap !== null) {
        supportReserveExceeded = active.reduce((n, g) => n + minimumSupportGems[searchGroups.indexOf(g)], 0) + reserve(index, covered, i => searchLoadoutSets[i].length ? minimumSupportGems[i] : Infinity) > context.effectiveCap
      }
      const attrReserveExceeded = activeAttr !== null
        && attrCostsExceed(activeAttr, a => reserve(index, covered, i => searchLoadoutSets[i].length ? minGroupAttrCosts(i, searchLoadoutSets[i])[a] : Infinity))
      if (spent + reserve(index, covered, i => searchLoadoutSets[i].length ? minimumSpirit[i] : Infinity) > snapshot.resources.spirit.value! || supportReserveExceeded || attrReserveExceeded) { prunedBranches++; report(start + share); return }
      if (index === searchGroups.length) {
        let customByGroup: Map<number, number> | null = null
        if (remainingSkillGems !== null) {
          const customMatch = countCustomMinCuts.length ? matchSkillInventory(countCustomMinCuts, remainingSkillGems) : []
          if (customMatch === null) { prunedBranches++; report(start + share); return }
          if (canUseTopM && lowestAuto < Infinity) {
            const left = [...remainingSkillGems]
            for (const lv of customMatch) left[lv - 1]--
            if (hasUnusedHigherGem(left, lowestAuto)) { prunedBranches++; report(start + share); return }
          }
          if (customMatch.length) {
            customByGroup = new Map(countCustomGroupIndices.map((groupIdx, k) => [groupIdx, customMatch[k]]))
          }
        }
        const vector: MinionAllocation[] = []
        const activePrepared: PreparedGroup[] = []
        const activeLoadoutSets: string[][][] = []
        const activeIndices: number[] = []
        for (let i = 0; i < searchGroups.length; i++) if (counts[i] > 0) activeIndices.push(i)
        activeIndices.sort((a, b) => searchGroups[a].id.localeCompare(searchGroups[b].id))
        for (const i of activeIndices) {
          const g = searchGroups[i]
          const skillGemLevel = chosenLevels[i] ?? customByGroup?.get(i)
          vector.push(skillGemLevel === undefined ? { group: g.id, count: counts[i], supports: [] } : { group: g.id, count: counts[i], supports: [], skillGemLevel })
          activePrepared.push(preparedAt(i))
          activeLoadoutSets.push(setsAt(i))
        }
        visitSupports(vector, activePrepared, activeLoadoutSets, { spirit: { min: minimumSpent, max: spent, remaining: snapshot.resources.spirit.value! - spent } }, start, share)
        return
      }
      const g = searchGroups[index]
      const auto = searchAutoVariants[index]
      const oldMin = minimums[index], oldMax = maxima[index]
      const min = Math.max(1, g.freeCount)
      if (auto !== null && remainingSkillGems !== null) {
        const spiritBudget = snapshot.resources.spirit.value!
        const levelPlans = auto.levels.flatMap(lv => {
          if (remainingSkillGems[lv - 1] <= 0) return []
          const { min: minCost, max: cost } = auto.byLevel.get(lv)!.cost
          const max = Math.min(g.skill.max_count, cost === 0 ? g.skill.max_count : g.freeCount + Math.floor((spiritBudget - spent) / cost))
          if (max < min) return []
          const minRemSpirit = spiritBudget - spent - Math.max(0, min - g.freeCount) * cost
          if (canUseTopM && countHigherGems(remainingSkillGems, lv) > maxAdditionalUncut(index, minRemSpirit) + countCustomMinCuts.length) return []
          return [{ lv, minCost, cost, max }]
        })
        const choices = levelPlans.reduce((sum, p) => sum + (p.max - min + 1), 0) + Number(!required.has(g.id))
        if (!choices) { report(start + share); return }
        const step = share / choices
        let offset = 0
        for (const { lv, minCost, cost, max } of levelPlans) {
          remainingSkillGems[lv - 1]--
          remainingSkillTotal--
          chosenLevels[index] = lv
          for (let count = max; count >= min; count--) {
            counts[index] = minimums[index] = maxima[index] = count
            const paid = Math.max(0, count - g.freeCount)
            visit(index + 1, spent + paid * cost, minimumSpent + paid * minCost, start + offset++ * step, step, Math.min(lowestAuto, lv))
          }
          chosenLevels[index] = undefined
          remainingSkillGems[lv - 1]++
          remainingSkillTotal++
        }
        if (!required.has(g.id)) {
          counts[index] = minimums[index] = maxima[index] = 0
          visit(index + 1, spent, minimumSpent, start + offset * step, step, lowestAuto)
        }
        counts[index] = 0; minimums[index] = oldMin; maxima[index] = oldMax
        return
      }
      const { min: minCost, max: cost } = searchPerGroup[index].cost
      const isCustomSkillGem = remainingSkillGems !== null && g.usesSkillGem
      const canPickCustom = !isCustomSkillGem || remainingSkillTotal > 0
      const max = canPickCustom && searchLoadoutSets[index].length ? Math.min(g.skill.max_count, cost === 0 ? g.skill.max_count : g.freeCount + Math.floor((snapshot.resources.spirit.value! - spent) / cost)) : 0
      const choices = Math.max(0, max - min + 1) + Number(!required.has(g.id))
      if (!choices) { report(start + share); return }
      const step = share / choices
      let offset = 0
      if (max >= min) {
        if (isCustomSkillGem) {
          countCustomGroupIndices.push(index)
          countCustomMinCuts.push(g.skill.min_cut_level!)
        }
        for (let count = max; count >= min; count--) {
          counts[index] = minimums[index] = maxima[index] = count
          const paid = Math.max(0, count - g.freeCount)
          visit(index + 1, spent + paid * cost, minimumSpent + paid * minCost, start + offset++ * step, step, lowestAuto)
        }
        if (isCustomSkillGem) {
          countCustomGroupIndices.pop()
          countCustomMinCuts.pop()
        }
      }
      if (!required.has(g.id)) {
        counts[index] = minimums[index] = maxima[index] = 0
        visit(index + 1, spent, minimumSpent, start + offset * step, step, lowestAuto)
      }
      counts[index] = 0; minimums[index] = oldMin; maxima[index] = oldMax
    }
    visit(0, 0, 0, 0, 1)
  }
  const pass1DamageScale = referenceMetric === undefined ? 0 : searchGroups.reduce((sum, g, i) => {
    const cost = searchPerGroup[i].cost.max
    const maxCount = cost === 0 ? g.skill.max_count : Math.min(g.skill.max_count, g.freeCount + Math.floor((snapshot.resources.spirit.value ?? 0) / cost))
    const maxDmg = potentialArmourBreak
      ? Math.max(searchPerGroup[i].upper.damage[referenceMetric], searchPerGroup[i].upperBroken.damage[referenceMetric])
      : searchPerGroup[i].upper.damage[referenceMetric]
    return sum + maxCount * maxDmg
  }, 0) * searchPotentialShock
  const paretoFrontierFor = (target: PreparedLoadoutsResult, sets: string[][], value: (c: Metrics) => number, isPoisonDamage = false) => {
    if (!hasInv && !hasCap && attrLimits === null && !potentialArmourBreak && !isPoisonDamage) {
      // Unconstrained support resources & no Armour Break: shock and iceArmour are constant per group,
      // so exact Pareto dominance depends only on (val, unitCost.max, unitCost.min).
      // Keep the single best loadout per distinct unitCost pair in O(N), then prune dominated cost buckets.
      if (sets.length <= 1) return sets
      type Bucket = { supports: string[]; loadout: PreparedLoadout; val: number }
      const buckets: Bucket[] = []
      for (let i = 0; i < sets.length; i++) {
        const supports = sets[i]
        const loadout = target.loadouts.get(supports)!
        const val = value(loadout.contribution)
        const cMax = loadout.unitCost.max
        const cMin = loadout.unitCost.min
        let found = -1
        for (let b = 0; b < buckets.length; b++) {
          if (buckets[b].loadout.unitCost.max === cMax && buckets[b].loadout.unitCost.min === cMin) { found = b; break }
        }
        if (found === -1) {
          buckets.push({ supports, loadout, val })
        } else {
          const cur = buckets[found]
          if (
            val > cur.val
            || val === cur.val && (supports.length < cur.supports.length || supports.length === cur.supports.length && compareCodeUnits(loadout.identity, cur.loadout.identity) < 0)
          ) {
            buckets[found] = { supports, loadout, val }
          }
        }
      }
      if (buckets.length === 1) return [buckets[0].supports]
      buckets.sort((a, b) => b.val - a.val || a.loadout.unitCost.max - b.loadout.unitCost.max || a.loadout.unitCost.min - b.loadout.unitCost.min || a.supports.length - b.supports.length || compareCodeUnits(a.loadout.identity, b.loadout.identity))
      const kept: Bucket[] = []
      for (const item of buckets) {
        if (!kept.some(prev => prev.val >= item.val && prev.loadout.unitCost.max <= item.loadout.unitCost.max && prev.loadout.unitCost.min <= item.loadout.unitCost.min)) {
          kept.push(item)
        }
      }
      return kept.map(item => item.supports)
    }
    const scored = sets.map(supports => {
      const loadout = target.loadouts.get(supports)!
      const val = value(loadout.contribution)
      const bval = potentialArmourBreak ? value(loadout.brokenContribution) : val
      return { supports, loadout, val, bval, shk: loadout.shock, ice: loadout.iceArmour, nbrk: loadout.nativeBreakRate, cbrk: loadout.singleCorrosionBreakRate, weight: costWeight(loadout, supports.length) }
    })
    scored.sort((a, b) => Math.max(b.val, b.bval) - Math.max(a.val, a.bval) || b.bval - a.bval || b.val - a.val || b.shk - a.shk || b.ice - a.ice || b.nbrk - a.nbrk || b.cbrk - a.cbrk || a.loadout.unitCost.max - b.loadout.unitCost.max || a.loadout.unitCost.min - b.loadout.unitCost.min || a.weight - b.weight || a.supports.length - b.supports.length || compareCodeUnits(a.loadout.identity, b.loadout.identity))
    const frontier: typeof scored = []
    for (const item of scored) {
      let dominated = false
      for (const kept of frontier) {
        let valDominates: boolean
        if (!isPoisonDamage) {
          valDominates = kept.val >= item.val && kept.bval >= item.bval
        } else {
          const margin = Math.max(pass1DamageScale, Math.abs(kept.val), Math.abs(item.val), Math.abs(kept.bval), Math.abs(item.bval), 1) * 1e-11
          valDominates = (kept.val - item.val > margin || (kept.val >= item.val && poisonComponentsDominate(kept.loadout.contribution, item.loadout.contribution, referenceMetric!)))
            && (
              !potentialArmourBreak
              || kept.bval - item.bval > margin
              || (kept.bval >= item.bval && poisonComponentsDominate(kept.loadout.brokenContribution, item.loadout.brokenContribution, referenceMetric!))
            )
        }
        if (valDominates && kept.shk >= item.shk && kept.ice >= item.ice && kept.nbrk >= item.nbrk && kept.cbrk >= item.cbrk && costNoWorse(kept.loadout, kept.supports.length, item.loadout, item.supports.length)) {
          dominated = true
          break
        }
      }
      if (!dominated) frontier.push(item)
    }
    return frontier.map(item => item.supports)
  }
  const computeFrontier = (variant: PreparedGroup, variantSets: string[][], hasNonLinearPoison: boolean, isPoisonDamage: boolean, value: (c: Metrics) => number, frontierKey: string) => {
    const cached = !isPoisonDamage ? variant.referenceFrontiers.get(frontierKey) : undefined
    if (cached) return cached
    // Shared-cap Poison is not linear across multiple Poison groups or count >= 2, so keep all loadouts there.
    if (hasNonLinearPoison) {
      variant.referenceFrontiers.set(frontierKey, variantSets)
      return variantSets
    }
    // Exact Pareto frontier: drop any loadout L dominated by some L2 with value >= L (both unbroken and broken Armour),
    // shock >= L, iceArmour >= L, nativeBreakRate >= L, singleCorrosionBreakRate >= L and every constrained resource cost <= L.
    // Because Pareto dominance is associative (Pareto(A U B) = Pareto(Pareto(A) U Pareto(B))), Muster variants reuse
    // baseGroup's cached non-Muster frontier across every Muster multiplier and only filter their Muster-only loadouts.
    let result: string[][]
    if (!isPoisonDamage && variant.baseGroup !== undefined && variant.baseOrdering !== undefined && variant.musterOnlySets !== undefined) {
      let baseFrontier = variant.baseOrdering.referenceFrontiers.get(frontierKey)
      if (!baseFrontier) {
        baseFrontier = paretoFrontierFor(variant.baseGroup, variant.baseOrdering.sets, value)
        variant.baseOrdering.referenceFrontiers.set(frontierKey, baseFrontier)
      }
      const musterFrontier = paretoFrontierFor(variant, variant.musterOnlySets, value)
      result = paretoFrontierFor(variant, [...baseFrontier, ...musterFrontier], value)
    } else {
      result = paretoFrontierFor(variant, variantSets, value, isPoisonDamage)
    }
    if (!isPoisonDamage) variant.referenceFrontiers.set(frontierKey, result)
    return result
  }
  if (snapshot.resources.spirit.value !== null) {
    // Nonempty Undead compositions belong to one type context. Keep regular preflight diagnostics.
    if (musterContext && !policy.requiredTypes?.length && !searchGroups.length) {
      // A pinned group outside this context leaves no legal army, not an empty one.
      if (required.size) prunedBranches++
      else {
        loadouts++
        if (!canImprove || canImprove(emptyMetrics())) {
          countVectors++
          emit([], emptyMetrics(), { spirit: { min: 0, max: 0, remaining: snapshot.resources.spirit.value } }, 0, 1)
        } else prunedBranches++
      }
    } else if (referenceObjectives) {
      referenceObjectives.forEach((value, i) => {
        referenceObjective = value
        referenceObjectiveIndex = i
        const frontierKey = `${referenceMetric}:${i}:${potentialArmourBreak ? 1 : 0}`
        const levelSets = searchGroups.map((_, index) => {
          const auto = searchAutoVariants[index]
          if (!auto) return null
          const byLevel = new Map<number, string[][]>()
          const isPoisonDmg = i === 0 && searchGroupHasPoison[index]
          for (const lv of auto.levels) {
            const variant = auto.byLevel.get(lv)!
            byLevel.set(lv, computeFrontier(variant, variant.sets, searchGroupHasNonLinearPoison[index], isPoisonDmg, value, frontierKey))
          }
          return byLevel
        })
        const sets = searchGroups.map((_, index) => {
          const auto = searchAutoVariants[index]
          if (auto) return auto.levels.length ? levelSets[index]!.get(auto.levels[0])! : []
          return computeFrontier(searchPerGroup[index], searchLoadoutSets[index], searchGroupHasNonLinearPoison[index], i === 0 && searchGroupHasPoison[index], value, frontierKey)
        })
        selectGroups(0, [], i / referenceObjectives.length, 1 / referenceObjectives.length, sets, levelSets)
      })
      referenceObjective = undefined
      referenceObjectiveIndex = undefined
    }
    else if (scoreReference && canImprove && boundMetric) selectCounts()
    else selectGroups(0, [], 0, 1)
  }
  report(1, true)
  const deferredToUndeadContext = musterContext && !policy.requiredTypes?.length && snapshot.resources.spirit.value !== null
    && [...required].some(id => groups.some(g => g.id === id && isUndeadMinion(g.skill)))
  if (!loadouts && !deferredToUndeadContext) diagnostics.push({ scope: 'search', code: 'empty-domain', message: 'No feasible candidates under the declared inputs, resources and scenario policy.' })
  return { candidates, diagnostics, excludedGroups, completion: snapshot.resources.spirit.value === null ? 'unavailable' as const : 'complete' as const, statistics: { loadouts, countVectors, prunedBranches, cachedContributions: cache.size, elapsedMs: performance.now() - started } }
}
