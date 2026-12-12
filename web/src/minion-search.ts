import { armyShockMultiplier, cappedPoison, shockMultiplierFor, defaultRankingObjective, hasNativeLightningHit, calculateArmy, calculateArmyMetrics, calculateFreezeControl, rankingObjectiveWeights } from './minion-budget.ts'
import type { ArmyMetricBound, RankingObjective, ArmyScoreReference, AssumptionEvidence, DamageAssumptions, DamageMetric, FreezeCalibration, MinionUnit, SupportProfiles } from './minion-budget.ts'
import type { AttributeCostTuple, PlanningSnapshot } from './minion-planning.ts'
import { attributeCostsForSupports, attributeIndex, attributeLimitsFit, isUndeadMinion, matchSupportInventory, orderReservationModifiers, reservationEfficiency, reservationScopeLabel, supportAttributes, supportGemLevels, supportInventorySuffixes, supportInventoryTotal, supportSocketRange } from './minion-planning.ts'

type Group = PlanningSnapshot['groups'][number]
type Support = PlanningSnapshot['catalog']['supports'][number]
type Metrics = ArmyMetricBound
export interface MinionAllocation { group: string; count: number; supports: string[] }
// Deterministic, locale-independent UTF-16 code-unit order for opaque JSON IDs.
// Single-level and context-free, so prefix-free JSON array keys factor cleanly across class products in every locale.
export const compareCodeUnits = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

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
const damageCapacityFit = (metrics: Metrics, metric: DamageMetric, reference: ArmyScoreReference, shock: number, weights: FitWeights) => {
  const ratio = (value: number, maximum: number) => maximum > 0 ? value / maximum : 0
  return weights.damage * ratio(metrics.damage[metric] * shock, reference.damage) + weights.durability * ratio(metrics.durability, reference.durability)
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

function prepare(snapshot: PlanningSnapshot, policy: MinionSearchPolicy) {
  const inventory = snapshot.resources.supportGemsByLevel ?? null
  ensure(inventory === null || Array.isArray(inventory) && inventory.length === 5 && inventory.every(v => integer(v)) && Number.isSafeInteger(supportInventoryTotal(inventory)), 'Support gems by level must be five nonnegative whole numbers')
  const attributeLimits = snapshot.resources.attributeLimits ?? null
  ensure(attributeLimits === null || Array.isArray(attributeLimits) && attributeLimits.length === 3 && attributeLimits.every(v => v === null || integer(v)), 'Support attribute limits must be three optional nonnegative whole numbers')
  const cap = snapshot.resources.maxSupportGems
  ensure(cap === null || integer(cap), 'Support gem limit must be a nonnegative whole number')
  const inventorySuffixes = inventory === null ? null : supportInventorySuffixes(inventory)
  const effectiveCap = inventorySuffixes !== null ? inventorySuffixes[0] : cap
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
  return { groups, supports, canonical, fixed, allowed, eligible, contextual, required, supportAllowed, inventory, inventorySuffixes, effectiveCap, attributeLimits, supportFitsAttribute }
}

export function unitFor(g: Group, allocation: MinionAllocation, policy: MinionSearchPolicy = {}): MinionUnit {
  return {
    name: g.skill.name, count: allocation.count, free_count: g.freeCount,
    ...(g.actorsPerCount !== null && (g.skill.pack || g.actorsPerCount > 1) ? { actors_per_count: g.actorsPerCount } : {}),
    base_spirit: [...g.inputs.baseSpirit.value!], role: 'Generated regular candidate', spectre: g.species !== null,
    damage_profile: g.skill.profiles[0], effective_level: g.inputs.effectiveLevel.value!, quality: g.inputs.quality.value ?? 0,
    supports: allocation.supports,
    damage_multiplier: policy.damageMultipliers?.[g.id] ?? 1,
    presence: { ...g.inputs.presence.value! },
    impact_radius_units: g.skill.delivery.values.impact_radius_units.value,
    ...(g.skill.poison ? { poison: { chance: g.skill.poison.chance, ...(g.skill.poison.duration_seconds === undefined ? {} : { duration: g.skill.poison.duration_seconds }), ...(g.skill.poison.magnitude === undefined ? {} : { magnitude: g.skill.poison.magnitude }) } } : {}),
  }
}

// Default build context only. Increased Companion capacity needs explicit modeling.
export const companionsFit = (allocations: MinionAllocation[], groups: Map<string, Group>) => allocations.reduce((n, a) => n + (groups.get(a.group)?.skill.tags.includes('companion') ? a.count : 0), 0) <= 1

function resourcesFor(snapshot: PlanningSnapshot, allocations: MinionAllocation[], policy: MinionSearchPolicy, context: ReturnType<typeof prepare>, partial = false) {
  const reasons: string[] = []
  const use: ResourceUse = { spirit: { min: 0, max: 0, remaining: 0 } }
  const active = allocations.filter(a => a.count > 0)
  let supportGems = 0
  const selectedTiers: number[] = []
  const usedAttr: [number, number, number] = [0, 0, 0]
  for (const a of allocations) {
    const g = context.groups.get(a.group)
    if (!g || !integer(a.count) || !list(a.supports)) { reasons.push(`Invalid allocation: ${a.group}`); continue }
    if (a.count === 0) { if (a.supports.length) reasons.push(`Inactive supports: ${g.id}`); continue }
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
    if (g.inputs.baseSpirit.value !== null) {
      const efficiency = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
      const budget = calculateArmy([unitFor(g, a, policy)], efficiency)
      use.spirit.min += budget.min; use.spirit.max += budget.max
    }
  }
  if (context.inventory !== null) {
    if (matchSupportInventory(selectedTiers, context.inventory) === null) reasons.push('Support gem inventory')
  } else if (context.effectiveCap !== null && supportGems > context.effectiveCap) {
    reasons.push('Support gem budget')
  }
  if (context.attributeLimits !== null && !attributeLimitsFit(usedAttr, context.attributeLimits)) {
    reasons.push('Support attribute limits')
  }
  if (new Set(allocations.map(a => a.group)).size !== allocations.length) reasons.push('Duplicate skill group')
  if (!companionsFit(active, context.groups)) reasons.push('Default Companion limit: one Companion')
  const spirit = snapshot.resources.spirit.value
  if (spirit === null) reasons.push('Unknown total Spirit')
  else { use.spirit.remaining = spirit - use.spirit.max; if (use.spirit.remaining < 0) reasons.push('Spirit budget') }
  if (!partial) {
    if ([...context.required].some(id => !active.some(a => a.group === id))) reasons.push('Required skill groups')
    const musterScoped = [...context.fixed.values()].some(names => names.includes('Muster'))
    if ((policy.requiredTypes ?? []).some(type => !active.some(a => suppliesType(context.groups.get(a.group)!, type, musterScoped)))) reasons.push('Required reviving types')
  }
  return { reasons: [...new Set(reasons)], use }
}

const suppliesType = (g: Group | undefined, type: string, undeadOnly = false) => g !== undefined && g.revivingType === type && (!undeadOnly || isUndeadMinion(g.skill))

// One summon without Shock. Army metrics scale these by count, then apply the army's Shock (metricsFor).
export function contributionInputs(unit: MinionUnit, assumptions: DamageAssumptions): [MinionUnit[], number, DamageAssumptions, SupportProfiles, number] {
  return [[{ ...unit, count: 1 }], 1, { ...assumptions, shock_uptime: 0 }, {}, 0]
}

function contributionFor(unit: MinionUnit, assumptions: DamageAssumptions, cache: Map<string, Metrics>) {
  // Key the exact calculator arguments so changing an input cannot reuse stale metrics.
  const inputs = contributionInputs(unit, assumptions)
  const key = JSON.stringify(inputs)
  let contribution = cache.get(key)
  if (!contribution) {
    contribution = calculateArmyMetrics(...inputs)
    cache.set(key, contribution)
  }
  return contribution
}

interface PreparedLoadout {
  readonly contribution: Metrics
  readonly shock: number
  readonly identity: string
  readonly suffixes: TierTuple
  readonly tierKey: number
  readonly attrCosts: AttributeCostTuple
}

function prepareLoadouts(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, policy: MinionSearchPolicy, context: ReturnType<typeof prepare>, g: Group, cache: Map<string, Metrics>, musterMultiplier?: number, fullSupportSets = false) {
  const sockets = groupSockets(g)
  const required = context.fixed.get(g.id) ?? []
  const optional = snapshot.catalog.supports.filter(s => context.supportAllowed(s) && context.supportFitsAttribute(s) && s.compatible_groups.includes(g.id) && context.contextual(g, s) && !required.includes(s.name) && (context.inventorySuffixes === null || context.inventorySuffixes[s.tier - 1] > 0)).sort((a, b) => a.name.localeCompare(b.name))
  const loadouts = new Map<string[], PreparedLoadout>()
  const visit = (index: number, chosen: string[]) => {
    if (fullSupportSets && chosen.length + (optional.length - index) < sockets) return
    const a = { group: g.id, count: Math.max(1, g.freeCount), supports: [...chosen].sort() }
    if (resourcesFor(snapshot, [a], policy, context, true).reasons.length) return
    if (!fullSupportSets || chosen.length === sockets) {
      const unit = unitFor(g, a, policy)
      const contribution = contributionFor(unit, assumptions, cache)
      if (!fullSupportSets || !chosen.includes('Deep Freeze') || contribution.freezePressure.singleTarget > 0) {
        const counts = loadoutTierCounts(a.supports, context.supports)
        const attrCosts = attributeCostsForSupports(a.supports.map(name => context.supports.get(name)!))
        loadouts.set(a.supports, { contribution, shock: armyShockMultiplier([unit], { ...assumptions, shock_uptime: 1 }), identity: JSON.stringify(a.supports), suffixes: supportInventorySuffixes(counts), tierKey: packTierCounts(counts), attrCosts })
      }
    }
    if (chosen.length === sockets) return
    for (let i = index; i < optional.length; i++) visit(i + 1, [...chosen, optional[i].name])
  }
  visit(0, required)
  const muster = context.supports.get('Muster')
  if (musterMultiplier !== undefined && muster?.context === 'muster' && context.supportAllowed(muster) && context.supportFitsAttribute(muster) && (context.inventorySuffixes === null || context.inventorySuffixes[muster.tier - 1] > 0) && isUndeadMinion(g.skill) && muster.compatible_groups.includes(g.id)) {
    const resolved = { ...policy, fixedSupports: { [g.id]: ['Muster'] }, damageMultipliers: { [g.id]: musterMultiplier } }
    for (const [supports, loadout] of prepareLoadouts(snapshot, assumptions, resolved, prepare(snapshot, resolved), g, cache, undefined, fullSupportSets).loadouts) loadouts.set(supports, loadout)
  }
  const upper = emptyMetrics()
  for (const { contribution: c } of loadouts.values()) {
    upper.durability = Math.max(upper.durability, c.durability)
    for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
      upper.damage[key] = Math.max(upper.damage[key], c.damage[key])
      upper.freezePressure[key] = Math.max(upper.freezePressure[key], c.freezePressure[key])
    }
  }
  const emptyUnit = unitFor(g, { group: g.id, count: 1, supports: [] }, policy)
  const efficiency = reservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
  const cost = calculateArmy([{ ...emptyUnit, free_count: 0 }], efficiency)
  const contribution = (supports: string[]) => loadouts.get(supports)!.contribution
  const emptyShock = armyShockMultiplier([emptyUnit], { ...assumptions, shock_uptime: 1 })
  const shock = (supports: string[]) => loadouts.get(supports)?.shock ?? emptyShock
  const orderings = new Map<string, { sets: string[][]; alternatives: Map<string[], string[][]>; fitUpper: Map<number, number>; referenceFrontiers: Map<string, string[][]> }>()
  return { loadouts, upper, cost, contribution, shock, orderings }
}

// Linear in counts except Poison, whose sources share each target's cap. A contribution's damage holds its own
// capped Poison, which is at least its share of any joint capped total (min(a + b, cap) <= min(a, cap) + min(b, cap)).
// Summing those linear values therefore stays an admissible bound, while metricsFor recombines resolved sources exactly.
export function metricsFor(contributions: Metrics[], counts: number[], shock: number) {
  if (contributions.some(c => c.poison)) return poisonMetricsFor(contributions, counts, shock)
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
  return metrics
}

function poisonMetricsFor(contributions: Metrics[], counts: number[], shock: number) {
  const metrics = emptyMetrics()
  const keys = ['singleTarget', 'multipleMobs'] as const
  const loads = { singleTarget: { damage: 0, stacks: 0 }, multipleMobs: { damage: 0, stacks: 0 } }
  let capacity: { singleTarget: number; multipleMobs: number } | undefined
  for (let i = 0; i < counts.length; i++) {
    const c = contributions[i], poison = c.poison
    for (const key of keys) {
      metrics.damage[key] += (poison ? poison.direct[key] : c.damage[key]) * counts[i]
      if (poison) { loads[key].damage += poison[key].damage * counts[i]; loads[key].stacks += poison[key].stacks * counts[i] }
    }
    for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) metrics.freezePressure[key] += c.freezePressure[key] * counts[i]
    metrics.durability += c.durability * counts[i]
    if (poison) {
      ensure(!capacity || capacity.singleTarget === poison.capacity.singleTarget && capacity.multipleMobs === poison.capacity.multipleMobs, 'Poison sources must share one target capacity')
      capacity = poison.capacity
    }
  }
  for (const key of keys) metrics.damage[key] = (metrics.damage[key] + cappedPoison(loads[key], capacity![key])) * shock
  metrics.damage.averageDps = (metrics.damage.singleTarget + metrics.damage.multipleMobs) / 2
  for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) metrics.freezePressure[key] *= shock
  return metrics
}

// Exact count tables hold at most this many Spirit units per suffix group.
const integerBoundUnits = 1024
const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b)
// Greatest common divisor of whole costs, or 1 when a cost is fractional or every cost is free.
const integerCostScale = (costs: number[]) => costs.every(Number.isSafeInteger) ? costs.reduce(gcd, 0) || 1 : 1

// Each metric may spend Spirit differently and choose different unresolved supports.
// The relaxation overestimates every completion, including free and zero-cost minions.
function prepareCountUpper(contributions: Metrics[], costs: number[], free: number[], spirit: number, shock: number, metric?: DamageMetric, reference?: ArmyScoreReference, supportUpper?: number[], calibration: FreezeCalibration = {}, weights: FitWeights = rankingObjectiveWeights()) {
  // Values and fractional ordering stay fixed while count prefixes change.
  // Filtering the full stable order preserves the adjustable subset's order.
  const prepare = (values: number[]) => ({ values, order: values.map((_, i) => i).sort((a, b) => (costs[b] === 0 ? Infinity : values[b] / costs[b]) - (costs[a] === 0 ? Infinity : values[a] / costs[a])) })
  const fields = (metric && !(reference && metric === 'averageDps') ? [metric] : ['singleTarget', 'multipleMobs', 'averageDps'] as const).map(key => ({ key,
    damage: prepare(contributions.map(c => c.damage[key])), freezePressure: prepare(contributions.map(c => c.freezePressure[key])),
  }))
  const durability = prepare(contributions.map(c => c.durability))
  const fit = reference && metric ? prepare(supportUpper ?? contributions.map(c => damageCapacityFit(c, metric, reference, shock, weights))) : null
  const optimisticCalibration = { ...calibration, enemy_life: undefined }
  // Integer counts spend whole multiples of the cost GCD, so the exact table may
  // index Spirit in GCD units. Scale 1 keeps the unscaled table.
  const scale = integerCostScale(costs)
  const units = Number.isSafeInteger(spirit) ? Math.floor(spirit / scale) : Infinity
  let initialMinimums: number[] | undefined, initialMaxima: number[], initialCounts: number[]
  const tables = new Map<ReturnType<typeof prepare>, Float64Array[]>()
  return (minimums: number[], maxima: number[], fractional?: Metrics) => {
    let integral = fractional !== undefined
    let remaining = spirit
    for (let i = 0; i < minimums.length; i++) remaining -= Math.max(0, minimums[i] - free[i]) * costs[i]
    if (remaining < 0) return null
    const counts = minimums.map((min, i) => Math.max(min, Math.min(free[i], maxima[i])))
    // The second check has the same count domain. Ranking only tightens Fit,
    // so reuse its already computed fractional metric bounds without mutation.
    const upper = fractional && fit ? { ...fractional } : emptyMetrics()
    let prefix = 0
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
    const integerExtra = (prepared: ReturnType<typeof prepare>) => {
      let suffix = tables.get(prepared)
      if (!suffix) { suffix = []; tables.set(prepared, suffix) }
      const maximum = (index: number, budget: number): number => {
        if (index === counts.length) return 0
        const capacity = initialMaxima[index] - initialCounts[index], cost = costs[index] / scale
        if (capacity === 0) return maximum(index + 1, budget)
        if (index === counts.length - 1) return Math.min(capacity, cost === 0 ? capacity : Math.floor(budget / cost)) * prepared.values[index]
        if (cost === 0) return capacity * prepared.values[index] + maximum(index + 1, budget)
        const memo = suffix[index] ??= new Float64Array(units + 1).fill(NaN)
        if (!Number.isNaN(memo[budget])) return memo[budget]
        let best = 0
        for (let count = 0; count <= Math.min(capacity, Math.floor(budget / cost)); count++) best = Math.max(best, count * prepared.values[index] + maximum(index + 1, budget - count * cost))
        return memo[budget] = best
      }
      // Paid minimums are whole multiples of the scale, so flooring loses no completion.
      return maximum(prefix, Math.floor(remaining / scale))
    }
    const fractionalExtra = ({ values, order }: ReturnType<typeof prepare>) => {
      let budget = remaining, extra = 0
      for (const i of order) {
        if (maxima[i] <= counts[i]) continue
        const count = costs[i] === 0 ? maxima[i] - counts[i] : Math.min(maxima[i] - counts[i], budget / costs[i])
        extra += count * values[i]
        budget = Math.max(0, budget - count * costs[i])
      }
      return extra
    }
    // Slack weakens pruning so floating-point noise cannot eliminate a tie.
    const bound = (prepared: ReturnType<typeof prepare>, multiplier = 1) =>
      (counts.reduce((sum, count, i) => sum + count * prepared.values[i], 0) * multiplier + (integral && !fit ? integerExtra(prepared) : fractionalExtra(prepared)) * multiplier) * (1 + 1e-12)
    if (!fractional || !fit) {
      for (const field of fields) {
        upper.damage[field.key] = bound(field.damage, shock)
        upper.freezePressure[field.key] = bound(field.freezePressure, shock)
      }
      upper.durability = bound(durability)
    }
    if (fit) {
      // Only damage/capacity are additive. Bound nonlinear timely control from
      // maximum Cold independently, ignoring kill time.
      upper.fitScoreUpper = (100 * (counts.reduce((sum, count, i) => sum + count * fit.values[i], 0) + (integral ? integerExtra(fit) : fractionalExtra(fit))) + controlFitUpper(upper, metric!, optimisticCalibration, weights)) * (1 + 1e-12)
    }
    return upper
  }
}

function measure(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, allocations: MinionAllocation[], policy: MinionSearchPolicy, use: ResourceUse, cache: Map<string, Metrics>, measured?: Metrics, objective: RankingObjective = defaultRankingObjective): MinionCandidate {
  // Returned allocations/resources belong to the candidate, not the traversal.
  allocations = allocations.map(a => ({ ...a, supports: [...a.supports] }))
  const groups = allocations.map(a => snapshot.groups.find(g => g.id === a.group)!)
  const revivingTypes = [...new Set(groups.map(g => g.revivingType))].sort()
  const undeadRevivingTypes = [...new Set(groups.filter(g => isUndeadMinion(g.skill)).map(g => g.revivingType))].sort()
  const units = allocations.map((a, i) => unitFor(groups[i], a, policy))
  const metrics = measured ?? metricsFor(units.map(unit => contributionFor(unit, assumptions, cache)), units.map(unit => unit.count), armyShockMultiplier(units, assumptions))
  const warrior = snapshot.groups.find(g => g.id === 'warrior')
  const freeWarriorsActive = warrior !== undefined && warrior.grantAvailable && warrior.freeCount === snapshot.resources.freeWarriorsFromSceptre.value
  const provenance = [{ scope: 'Spirit', ...snapshot.resources.spirit }, ...(freeWarriorsActive ? [{ scope: 'Free Warriors from sceptre', ...snapshot.resources.freeWarriorsFromSceptre }] : []), ...(snapshot.resources.supportGemsByLevel ? [{ scope: 'Support gems by level', value: Object.fromEntries(supportGemLevels.map((level, i) => [level, snapshot.resources.supportGemsByLevel![i]]).filter(([, count]) => count > 0)), kind: 'assumed', source: 'planning override: owned uncut support gems by level', evidence: undefined }] : snapshot.resources.maxSupportGems === null ? [] : [{ scope: 'Support gem limit', value: snapshot.resources.maxSupportGems, kind: 'assumed', source: 'planning override: total filled support slots', evidence: undefined }]), ...(snapshot.resources.attributeLimits ? [{ scope: 'Support attribute limits', value: Object.fromEntries(supportAttributes.flatMap((attr, i) => snapshot.resources.attributeLimits![i] !== null ? [[attr, snapshot.resources.attributeLimits![i]!]] : [])), kind: 'assumed', source: 'planning override: support attribute limits', evidence: undefined }] : []), ...(snapshot.resources.loyalPack && groups.some(g => g.id === 'hound') ? [{ scope: 'Loyal Pack', value: true, kind: 'assumed', source: 'planning override: Loyal Pack (+2 Infernal Hounds)', evidence: { source: 'https://pathofexile2.com/community/post/683', patch: snapshot.catalog.source.game_patch, confidence: 'low' as const, note: 'Official 1.0.0 L737 grants 2 additional Infernal Hounds (3 total). Allocation is a planning override. Shared support setup and 0 Spirit cost are unverified modeling assumptions.' } }] : []), ...snapshot.resources.reservationModifiers.filter(m => m.source.startsWith('planning override:')).map(m => ({ scope: `${m.name} · ${reservationScopeLabel(m)} reservation efficiency`, value: m.percent, kind: 'assumed', source: m.source, evidence: m.evidence })), ...groups.flatMap(g => Object.entries(g.inputs).map(([field, value]) => ({ scope: `${g.id}.${field}`, ...value })))]
  const patch = snapshot.catalog.source.game_patch
  const cloneValue = (value: unknown) => value !== null && typeof value === 'object' ? structuredClone(value) : value
  const assumptionsUsed: MinionCandidate['assumptions'] = provenance.filter(p => p.kind === 'assumed' || p.kind === 'override').map(({ scope, value, source, evidence }) => ({ scope, value: cloneValue(value), source: source.startsWith('catalog: ') ? snapshot.catalog.source.files[source.slice(9)] : source,
    patch, confidence: source.startsWith('catalog:') ? 'high' : scope.endsWith('.supportSockets') ? 'medium' : 'low', note: source.startsWith('catalog:') ? 'Pinned reservation data. Check the displayed cost in game.' : scope.endsWith('.supportSockets') ? 'Configured support socket capacity (PoE2 range 2–5, default 4). Granted-skill socket upgrade rules are unverified and not inferred.' : 'Planning input, not an independently verified character observation.',
    ...evidence,
  }))
  // Generated units carry explicit levels/quality; shared fallback values are unused here.
  for (const [scope, value] of Object.entries(assumptions).filter(([key]) => !key.endsWith('_effective_level') && !key.endsWith('_quality'))) {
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
    const muster = policy.fixedSupports?.[id]?.includes('Muster') && multiplier === 1 + 0.07 * undeadRevivingTypes.length
    assumptionsUsed.push({ scope: `${id}.damageMultiplier`, value: multiplier, source: muster ? snapshot.catalog.source.files.sup_int : 'Caller-supplied search policy', patch, confidence: muster ? 'medium' : 'low', note: muster ? 'Muster: 7% more damage for Undead minions per distinct configured Undead reviving type, including selected Undead types with zero living presence. Non-Undead minions do not supply credit. Spectre species share one Undead type. The 1.0.0 rule is high confidence. Death persistence has medium-confidence historical evidence, without a controlled 0.5.5 or 1.0.0 trace. See REFERENCES.md#muster.' : 'Fixed policy multiplier. Not an independently verified mechanic.' })
  }
  return {
    id: JSON.stringify([snapshot.catalog.source.commit, units.map(({ count, supports, ...unit }, i) => [allocations[i].group, count, supports, unit]), Object.entries(assumptions).sort(([a], [b]) => a.localeCompare(b)), orderReservationModifiers(snapshot.resources.reservationModifiers)]),
    allocations, units, revivingTypes, metrics, resources: { spirit: { ...use.spirit } }, assumptions: assumptionsUsed,
  }
}

export function evaluateMinionCandidate(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, allocations: MinionAllocation[], policy: MinionSearchPolicy = {}, objective: RankingObjective = defaultRankingObjective) {
  rankingObjectiveWeights(objective)
  calculateArmyMetrics([], 1, assumptions, {}) // Validate shared combat inputs without requiring absent skill levels.
  const context = prepare(snapshot, policy)
  ensure(Array.isArray(allocations), 'Candidate allocations must be an array')
  const normalized = [...allocations].map(a => {
    ensure(object(a) && typeof a.group === 'string' && integer(a.count) && list(a.supports), 'Invalid candidate allocation')
    ensure(context.groups.has(a.group), `Unknown candidate group: ${a.group}`)
    for (const key of Object.keys(a)) ensure(['group', 'count', 'supports'].includes(key), `Unsupported candidate allocation field: ${key}`)
    return { ...a, supports: context.canonical(a.supports) }
  }).sort((a, b) => a.group.localeCompare(b.group))
  const { reasons, use } = resourcesFor(snapshot, normalized, policy, context)
  if (reasons.length) return { candidate: null, reasons }
  return { candidate: measure(snapshot, assumptions, normalized.filter(a => a.count > 0), policy, use, new Map(), undefined, objective), reasons }
}

export function searchRegularMinions(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, policy: MinionSearchPolicy = {}, onCandidate?: (candidate: MinionCandidate) => void, onProgress?: (fraction: number) => void) {
  return search(snapshot, assumptions, policy, onCandidate, onProgress, new Map())
}

// Private caches belong to one comparison's inputs and survive its scenario/pass replay.
// The ordinary public enumerator above never prunes callback emissions.
type PreparedVariants = Map<string, ReturnType<typeof prepareLoadouts>>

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
    const currentContext = cacheKey([assumptions, snapshot.resources, snapshot.catalog.supports])
    if (currentContext !== previousContext) { prepared.clear(); previousContext = currentContext }
  }
  const replay = (groups?: Map<Group, PreparedVariants>, musterContext = false) => (policy: MinionSearchPolicy, onCandidate: (candidate: MinionCandidate) => void, onProgress?: (fraction: number) => void, canImprove?: (upper: Metrics) => boolean, referenceMetric?: DamageMetric, scoreReference?: ArmyScoreReference) =>
    search(snapshot, assumptions, policy, onCandidate, onProgress, cache, canImprove, referenceMetric, boundMetric, scoreReference, shareEquivalentLoadouts, prepared, groups, musterContext, fullSupportSets, variantLimit, objective)
  const visit = replay()
  const batch = (calls: Parameters<typeof visit>[], musterContext = false) => {
    ensure(Array.isArray(calls), 'Search scenario batch must be an array')
    refreshContext()
    const run = replay(new Map(), musterContext)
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

function search(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, policy: MinionSearchPolicy, onCandidate: ((candidate: MinionCandidate) => void) | undefined, onProgress: ((fraction: number) => void) | undefined, cache: Map<string, Metrics>, canImprove?: (upper: Metrics) => boolean, referenceMetric?: DamageMetric, boundMetric?: DamageMetric, scoreReference?: ArmyScoreReference, shareEquivalentLoadouts = false, prepared = new Map<string, PreparedVariants>(), batchGroups?: Map<Group, PreparedVariants>, musterContext = false, fullSupportSets = false, variantLimit?: number, objective: RankingObjective = defaultRankingObjective) {
  calculateArmyMetrics([], 1, assumptions, {})
  const weights = rankingObjectiveWeights(objective)
  ensure(onCandidate === undefined || typeof onCandidate === 'function', 'Candidate consumer must be a function')
  ensure(onProgress === undefined || typeof onProgress === 'function', 'Progress consumer must be a function')
  ensure(canImprove === undefined || typeof canImprove === 'function', 'Search bound must be a function')
  const started = performance.now(), context = prepare(snapshot, policy)
  const musterMultiplier = musterContext && policy.requiredTypes?.length ? 1 + .07 * policy.requiredTypes.length : undefined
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
  const potentialShock = groups.some(g => g.skill.profiles.some(hasNativeLightningHit)) ? shockMultiplierFor(assumptions.shock_uptime) : 1
  const loadoutFit = scoreReference && boundMetric ? (c: Metrics) => damageCapacityFit(c, boundMetric, scoreReference, potentialShock, weights) : undefined
  // Ranking collapses each equivalent-loadout class to one traversal representative.
  // Shared mode emits each class product's smallest ID. Variant mode emits only the
  // smallest IDs that can still fill the ranked rows.
  const alternatives = scoreReference && (shareEquivalentLoadouts || variantLimit !== undefined) ? new Map<string[], string[][]>() : null
  const orderKey = JSON.stringify([scoreReference, boundMetric, potentialShock, Boolean(canImprove && loadoutFit), Boolean(alternatives), shareEquivalentLoadouts, objective])
  const attrLimits = context.attributeLimits
  const hasInv = context.inventory !== null
  const hasCap = !hasInv && context.effectiveCap !== null
  const attrStateKey = (costs: AttributeCostTuple) => attrLimits === null
    ? null
    : `${attrLimits[0] === null ? 0 : costs[0]}:${attrLimits[1] === null ? 0 : costs[1]}:${attrLimits[2] === null ? 0 : costs[2]}`
  // Exact resource dominance: a uses no more of any constrained resource than b.
  // For support inventory, componentwise suffix counts (tier >= k) match Hall's condition
  // and add across groups, so replacing b with a preserves every legal completion.
  const costNoWorse = (a: PreparedLoadout, aLen: number, b: PreparedLoadout, bLen: number) => {
    if (hasInv) {
      for (let k = 0; k < 5; k++) if (a.suffixes[k] > b.suffixes[k]) return false
    } else if (hasCap && aLen > bLen) {
      return false
    }
    if (attrLimits !== null) {
      for (let k = 0; k < 3; k++) if (attrLimits[k] !== null && a.attrCosts[k] > b.attrCosts[k]) return false
    }
    return true
  }
  const costWeight = (loadout: PreparedLoadout, len: number) => {
    let total = 0
    if (hasInv) {
      for (let k = 0; k < 5; k++) total += loadout.suffixes[k]
    } else if (hasCap) {
      total += len
    }
    if (attrLimits !== null) {
      for (let k = 0; k < 3; k++) if (attrLimits[k] !== null) total += loadout.attrCosts[k]
    }
    return total
  }
  const perGroup = groups.map(g => {
    let variants = batchGroups?.get(g)
    if (!variants) {
      // Rebuild content keys outside an owned batch, excluding live provenance/selection.
      const base = cacheKey([
        g.id, unitFor(g, { group: g.id, count: 1, supports: [] }, {}),
        g.skill.max_count, g.skill.tags.includes('companion'), g.skill.tags.includes('minion'), isUndeadMinion(g.skill), g.skill.reservation.scope,
        groupSockets(g),
      ])
      variants = prepared.get(base)
      if (!variants) { variants = new Map(); prepared.set(base, variants) }
      batchGroups?.set(g, variants)
    }
    // Absence differs from explicit 1 when resolving contextual supports.
    const key = cacheKey([policy.damageMultipliers?.[g.id], policy.allowedSupports, context.fixed.get(g.id), musterMultiplier])
    let group = variants.get(key)
    if (!group) { group = prepareLoadouts(snapshot, assumptions, policy, context, g, cache, musterMultiplier, fullSupportSets); variants.set(key, group) }
    const { loadouts, contribution } = group
    let ordering = group.orderings.get(orderKey)
    if (!ordering) {
      let sets = [...loadouts.keys()]
      if (canImprove && loadoutFit) sets.sort((a, b) => loadoutFit(contribution(b)) - loadoutFit(contribution(a)) || compareCodeUnits(loadouts.get(a)!.identity, loadouts.get(b)!.identity))
      const fitUpper = new Map([1, shockMultiplierFor(assumptions.shock_uptime)].map(shock => [shock, scoreReference && boundMetric ? Math.max(0, ...[...loadouts.values()].map(c => damageCapacityFit(c.contribution, boundMetric, scoreReference, shock, weights))) : 0]))
      const equivalents = new Map<string[], string[][]>()
      if (alternatives) {
        if (shareEquivalentLoadouts) {
          // In shared mode each composition keeps one winner, breaking exact ties by smallest ID.
          // Within one identical (metrics, shock, Muster) state, any loadout dominated in cost
          // by an earlier-ID member can never win a legal composition and is dropped exactly.
          const byMetric = new Map<string, string[][]>()
          for (const supports of sets) {
            const loadout = loadouts.get(supports)!
            const state = JSON.stringify([contribution(supports), loadout.shock, musterMultiplier !== undefined && supports.includes('Muster')])
            const members = byMetric.get(state)
            if (members) members.push(supports)
            else byMetric.set(state, [supports])
          }
          const filtered: string[][] = []
          for (const members of byMetric.values()) {
            if (members.length === 1) { filtered.push(members[0]); continue }
            const ordered = [...members].sort((a, b) => compareCodeUnits(loadouts.get(a)!.identity, loadouts.get(b)!.identity))
            const kept: { supports: string[]; loadout: PreparedLoadout }[] = []
            for (const supports of ordered) {
              const loadout = loadouts.get(supports)!
              if (kept.some(prev => costNoWorse(prev.loadout, prev.supports.length, loadout, supports.length))) continue
              kept.push({ supports, loadout })
              filtered.push(supports)
            }
          }
          sets = filtered
        } else {
          // A class fixes group inputs, costs and Muster status, preserving multiplier/evidence.
          // All seven raw dimensions, Shock capability and capped support costs must agree.
          const states = new Map<string, string[][]>()
          for (const supports of sets) {
            const loadout = loadouts.get(supports)!
            const costKey = hasInv ? loadout.tierKey : hasCap ? supports.length : null
            const state = JSON.stringify([contribution(supports), loadout.shock, musterMultiplier !== undefined && supports.includes('Muster'), costKey, attrStateKey(loadout.attrCosts)])
            const members = states.get(state)
            if (members) members.push(supports)
            else states.set(state, [supports])
          }
          sets = [...states.values()].map(members => {
            // Candidate IDs differ only in these JSON-encoded support arrays, which are
            // prefix-free. Under UTF-16 code-unit order (single-level and context-free),
            // ID order across a class product is unconditionally the lexicographic order
            // of each group's cached identity in every locale.
            if (members.length > 1) {
              equivalents.set(members[0], [...members].sort((a, b) => compareCodeUnits(loadouts.get(a)!.identity, loadouts.get(b)!.identity)))
            }
            return members[0]
          })
        }
      }
      ordering = { sets, alternatives: equivalents, fitUpper, referenceFrontiers: new Map() }
      group.orderings.set(orderKey, ordering)
    }
    loadoutSets.push(ordering.sets)
    if (alternatives) for (const [supports, members] of ordering.alternatives) alternatives.set(supports, members)
    return { ...group, fitUpper: ordering.fitUpper, referenceFrontiers: ordering.referenceFrontiers }
  })

  const preparedGroups = new Map(groups.map((g, i) => [g.id, perGroup[i]]))
  // Any subset's cost GCD is a multiple of the full pool's GCD, so its table fits as well.
  const spiritValue = snapshot.resources.spirit.value
  const integralBounds = spiritValue !== null && (spiritValue <= integerBoundUnits || Number.isSafeInteger(spiritValue) && Math.floor(spiritValue / integerCostScale(perGroup.map(g => g.cost.max))) <= integerBoundUnits)
  for (let i = 0; i < groups.length; i++) if (!loadoutSets[i].length) {
    const g = groups[i]
    const supports = context.fixed.get(g.id) ?? []
    const { reasons } = resourcesFor(snapshot, [{ group: g.id, count: Math.max(1, g.freeCount), supports }], policy, context, true)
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
      // Equal scores rank by ID, so only a product's first rows-many IDs can be retained.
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
    const contributions = selected.map(a => preparedGroups.get(a.group)!.contribution(a.supports))
    const shock = selected.some(a => preparedGroups.get(a.group)!.shock(a.supports) > 1) ? shockMultiplierFor(assumptions.shock_uptime) : 1
    const costs = selected.map(a => preparedGroups.get(a.group)!.cost)
    // Ordering only: leave Spirit for a later group that can use it at a better rate.
    const value = referenceObjective
    const rates = canImprove && value ? contributions.map((c, i) => costs[i].max === 0 ? Infinity : value(c) / costs[i].max) : null
    const minimums = selected.map(a => Math.max(1, context.groups.get(a.group)!.freeCount))
    const maxima = selected.map(a => context.groups.get(a.group)!.skill.max_count)
    const descending = rates?.map((rate, i) => !rates.some((next, j) => j > i && costs[j].max > 0 && maxima[j] > minimums[j] && next > rate))
    const bound = canImprove ? prepareCountUpper(contributions, costs.map(c => c.max), selected.map(a => context.groups.get(a.group)!.freeCount), snapshot.resources.spirit.value!, shock, boundMetric, scoreReference, undefined, assumptions, weights) : null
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
        const metrics = metricsFor(contributions, vector.map(a => a.count), shock)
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
  const searchGroups = searchIndices.map(i => groups[i])
  const searchPerGroup = searchIndices.map(i => perGroup[i])
  const searchLoadoutSets = searchIndices.map(i => loadoutSets[i])
  const searchGroupHasPoison = searchGroups.map((_, i) => searchLoadoutSets[i].some(supports => searchPerGroup[i].contribution(supports).poison))
  const searchPotentialShock = searchGroups.some(g => g.skill.profiles.some(hasNativeLightningHit)) ? shockMultiplierFor(assumptions.shock_uptime) : 1
  // Exact lower bound on what unsatisfied pins and required types still cost from
  // groups at or after index. Each group supplies one reviving type, so distinct
  // uncovered types need distinct groups that are not suffix pins, and minimums add.
  // Every completion that reaches a leaf spends at least this much.
  const reserve = (index: number, covered: (type: string) => boolean, weight: (i: number) => number) => {
    let total = 0
    const types = new Set((policy.requiredTypes ?? []).filter(type => !covered(type)))
    for (let i = index; i < searchGroups.length; i++) if (context.required.has(searchGroups[i].id)) {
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
  // Minimum count is max(1, free), so only a group without free units pays for one.
  const minimumSpirit = searchGroups.map((g, i) => g.freeCount >= 1 ? 0 : searchPerGroup[i].cost.max)
  // Pass 2 reaches a composition only when every active group's minimum support count fits.
  const minimumSupportGems = searchGroups.map(g => fullSupportSets ? groupSockets(g) : context.fixed.get(g.id)?.length ?? 0)
  const fewestSupports = new WeakMap<string[][], number>()
  const fewest = (sets: string[][]) => {
    let value = fewestSupports.get(sets)
    if (value === undefined) { value = Math.min(...sets.map(supports => supports.length)); fewestSupports.set(sets, value) }
    return value
  }
  const fewestSuffixesMap = new WeakMap<string[][], TierTuple>()
  const fewestSuffixes = (groupIndex: number, sets: string[][]): TierTuple => {
    let value = fewestSuffixesMap.get(sets)
    if (!value) {
      if (!sets.length) value = [Infinity, Infinity, Infinity, Infinity, Infinity]
      else {
        const mins: [number, number, number, number, number] = [Infinity, Infinity, Infinity, Infinity, Infinity]
        const loadoutsMap = searchPerGroup[groupIndex].loadouts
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
    for (let k = 0; k < 5; k++) if (used[k] + extra(k) > cap[k]) return true
    return false
  }
  const fewestAttrCostsMap = new WeakMap<string[][], AttributeCostTuple>()
  const fewestAttrCosts = (groupIndex: number, sets: string[][]): AttributeCostTuple => {
    let value = fewestAttrCostsMap.get(sets)
    if (!value) {
      if (!sets.length) value = [Infinity, Infinity, Infinity]
      else {
        const mins: [number, number, number] = [Infinity, Infinity, Infinity]
        const loadoutsMap = searchPerGroup[groupIndex].loadouts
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
  // Raw damage, capacity and pressure references remain additive. Timeliness is
  // absolute, has no domain maximum, and is never optimized by this shortcut.
  const referenceObjectives = referenceMetric === undefined ? null : [
    (c: Metrics) => c.damage[referenceMetric], (c: Metrics) => c.durability, (c: Metrics) => c.freezePressure[referenceMetric],
  ]
  // Relax unresolved support choices to independent per-metric maxima. All legal
  // loadouts remain in the domain; only provably losing branches are skipped.
  const selectGroups = (index: number, selected: MinionAllocation[], start: number, share: number, sets = searchLoadoutSets) => {
    const remaining = searchGroups.slice(index)
    if ([...context.required].some(id => !selected.some(a => a.group === id) && !remaining.some(g => g.id === id)) || (policy.requiredTypes ?? []).some(type => !selected.some(a => suppliesType(context.groups.get(a.group)!, type, musterScoped)) && !remaining.some(g => suppliesType(g, type, musterScoped)))) {
      prunedBranches++; report(start + share); return
    }
    const covered = (type: string) => selected.some(a => suppliesType(context.groups.get(a.group)!, type, musterScoped))
    const spent = selected.reduce((sum, a) => sum + (a.count - context.groups.get(a.group)!.freeCount) * preparedGroups.get(a.group)!.cost.max, 0)
    const supportGems = selected.reduce((n, a) => n + a.supports.length, 0)
    const usedSuffixes: [number, number, number, number, number] = [0, 0, 0, 0, 0]
    if (context.inventorySuffixes !== null) {
      for (const a of selected) {
        const s = preparedGroups.get(a.group)!.loadouts.get(a.supports)!.suffixes
        for (let k = 0; k < 5; k++) usedSuffixes[k] += s[k]
      }
    }
    const usedAttr: [number, number, number] = [0, 0, 0]
    if (context.attributeLimits !== null) {
      for (const a of selected) {
        const c = preparedGroups.get(a.group)!.loadouts.get(a.supports)!.attrCosts
        for (let k = 0; k < 3; k++) usedAttr[k] += c[k]
      }
    }
    const supportReserveExceeded = context.inventorySuffixes !== null
      ? suffixesExceed(usedSuffixes, k => reserve(index, covered, i => fewestSuffixes(i, sets[i])[k]))
      : context.effectiveCap !== null && supportGems + reserve(index, covered, i => fewest(sets[i])) > context.effectiveCap
    const attrReserveExceeded = context.attributeLimits !== null
      && attrCostsExceed(usedAttr, a => reserve(index, covered, i => fewestAttrCosts(i, sets[i])[a]))
    if (spent + reserve(index, covered, i => sets[i].length ? minimumSpirit[i] : Infinity) > snapshot.resources.spirit.value! || supportReserveExceeded || attrReserveExceeded) {
      prunedBranches++; report(start + share); return
    }
    if (index === searchGroups.length) { enumerateCounts(selected, start, share); return }
    const loadoutFitsRemaining = (loadout: PreparedLoadout, len: number) =>
      (context.inventorySuffixes !== null
        ? !suffixesExceed(usedSuffixes, k => loadout.suffixes[k])
        : context.effectiveCap === null || supportGems + len <= context.effectiveCap)
      && (context.attributeLimits === null || !attrCostsExceed(usedAttr, a => loadout.attrCosts[a]))
    if (canImprove && loadouts > 0) {
      const active = new Map(selected.map(a => [a.group, a]))
      const possible = searchGroups.map((g, i) => i >= index || active.has(g.id))
      const tightenRemaining = referenceObjectiveIndex !== undefined && (hasInv || hasCap || attrLimits !== null)
      const contributions = searchGroups.map((g, i) => {
        if (active.has(g.id)) return searchPerGroup[i].contribution(active.get(g.id)!.supports)
        if (tightenRemaining && i >= index && !searchGroupHasPoison[i]) {
          // sets[i] is sorted by descending objective value, so the first fitting loadout bounds group i exactly.
          for (const supports of sets[i]) {
            const loadout = searchPerGroup[i].loadouts.get(supports)!
            if (loadoutFitsRemaining(loadout, supports.length)) return loadout.contribution
          }
          possible[i] = false
          return emptyMetrics()
        }
        return searchPerGroup[i].upper
      })
      const minimums = searchGroups.map((g, i) => active.has(g.id) || i >= index && context.required.has(g.id) ? Math.max(1, g.freeCount) : 0)
      const maxima = searchGroups.map((g, i) => possible[i] ? g.skill.max_count : 0)
      if (minimums.some((min, i) => min > maxima[i])) { prunedBranches++; report(start + share); return }
      const shock = possible.some((yes, i) => yes && searchGroups[i].skill.profiles.some(hasNativeLightningHit)) ? shockMultiplierFor(assumptions.shock_uptime) : 1
      const supportUpper = scoreReference && boundMetric ? searchGroups.map((g, i) => active.has(g.id) ? damageCapacityFit(contributions[i], boundMetric, scoreReference, shock, weights) : searchPerGroup[i].fitUpper.get(shock)!) : undefined
      const bound = prepareCountUpper(contributions, searchPerGroup.map(g => g.cost.max), searchGroups.map(g => g.freeCount), snapshot.resources.spirit.value!, shock, boundMetric, scoreReference, supportUpper, assumptions, weights)
      const upper = bound(minimums, maxima)
      if (upper === null || !canImproveFor(upper) || integralBounds && !canImproveFor(bound(minimums, maxima, upper)!)) { prunedBranches++; report(start + share); return }
    }

    const g = searchGroups[index]
    const optional = !context.required.has(g.id)
    if (!optional && !sets[index].length) { report(start + share); return }
    const step = share / (sets[index].length + Number(optional))
    let branch = 0
    if (optional) { selectGroups(index + 1, selected, start, step, sets); branch++ }
    for (const supports of sets[index]) {
      selected.push({ group: g.id, count: Math.max(1, g.freeCount), supports })
      const loadout = searchPerGroup[index].loadouts.get(supports)!
      if (loadoutFitsRemaining(loadout, supports.length) && companionsFit(selected, context.groups) && selected.reduce((spent, a) => spent + (a.count - context.groups.get(a.group)!.freeCount) * preparedGroups.get(a.group)!.cost.max, 0) <= snapshot.resources.spirit.value!) selectGroups(index + 1, selected, start + branch * step, step, sets)
      else report(start + (branch + 1) * step)
      selected.pop()
      branch++
    }
  }
  // Ranking fixes counts first, so grouped support prefixes can also use the
  // composition's retained winner. Costs do not depend on numeric supports.
  const selectCounts = () => {
    const counts = searchGroups.map(() => 0)
    const minimums = searchGroups.map(g => context.required.has(g.id) ? Math.max(1, g.freeCount) : 0)
    const maxima = searchGroups.map((g, i) => searchLoadoutSets[i].length ? g.skill.max_count : 0)
    const bound = prepareCountUpper(searchPerGroup.map(g => g.upper), searchPerGroup.map(g => g.cost.max), searchGroups.map(g => g.freeCount), snapshot.resources.spirit.value!, searchPotentialShock, boundMetric, scoreReference, searchPerGroup.map(g => g.fitUpper.get(searchPotentialShock)!), assumptions, weights)
    const optimisticCalibration = { ...assumptions, enemy_life: undefined }
    const visitSupports = (vector: MinionAllocation[], resources: ResourceUse, start: number, share: number) => {
      loadouts++
      // Bound consumers need counts, never the prepared support-array keys.
      const composition = vector.map(({ group, count }) => ({ group, count }))
      const active = vector.map(a => searchGroups.findIndex(g => g.id === a.group))
      const fixedCounts = vector.map(a => a.count)
      const contributions = active.map(i => searchPerGroup[i].upper)
      const order = active.map((_, i) => i).sort((a, b) => fixedCounts[b] * searchPerGroup[active[b]].fitUpper.get(searchPotentialShock)! - fixedCounts[a] * searchPerGroup[active[a]].fitUpper.get(searchPotentialShock)!)
      // Unresolved groups still fill at least their smallest legal support set.
      const unresolvedGems = new Array<number>(order.length + 1).fill(0)
      for (let k = order.length - 1; k >= 0; k--) unresolvedGems[k] = unresolvedGems[k + 1] + fewest(searchLoadoutSets[active[order[k]]])
      const unresolvedSuffixes = context.inventorySuffixes === null ? null : Array.from({ length: order.length + 1 }, () => [0, 0, 0, 0, 0] as [number, number, number, number, number])
      if (unresolvedSuffixes) {
        for (let k = order.length - 1; k >= 0; k--) {
          const minS = fewestSuffixes(active[order[k]], searchLoadoutSets[active[order[k]]])
          for (let t = 0; t < 5; t++) unresolvedSuffixes[k][t] = unresolvedSuffixes[k + 1][t] + minS[t]
        }
      }
      const unresolvedAttr = context.attributeLimits === null ? null : Array.from({ length: order.length + 1 }, () => [0, 0, 0] as [number, number, number])
      if (unresolvedAttr) {
        for (let k = order.length - 1; k >= 0; k--) {
          const minA = fewestAttrCosts(active[order[k]], searchLoadoutSets[active[order[k]]])
          for (let a = 0; a < 3; a++) unresolvedAttr[k][a] = unresolvedAttr[k + 1][a] + minA[a]
        }
      }
      const usedSuffixes: [number, number, number, number, number] = [0, 0, 0, 0, 0]
      const usedAttr: [number, number, number] = [0, 0, 0]
      const visit = (index: number, start: number, share: number, supportGems = 0) => {
        if (unresolvedSuffixes !== null) {
          if (suffixesExceed(usedSuffixes, t => unresolvedSuffixes[index][t])) { prunedBranches++; report(start + share); return }
        } else if (context.effectiveCap !== null && supportGems + unresolvedGems[index] > context.effectiveCap) {
          prunedBranches++; report(start + share); return
        }
        if (unresolvedAttr !== null && attrCostsExceed(usedAttr, a => unresolvedAttr[index][a])) {
          prunedBranches++; report(start + share); return
        }
        const shock = vector.some((a, i) => searchPerGroup[active[i]].shock(a.supports) > 1) ? searchPotentialShock : 1
        // Unresolved Lightning supports may still supply the shared buff.
        const upperShock = shock > 1 || order.slice(index).some(i => searchGroups[active[i]].skill.profiles.some(hasNativeLightningHit)) ? searchPotentialShock : 1
        const upper = metricsFor(contributions, fixedCounts, upperShock)
        const fit = contributions.reduce((sum, c, i) => sum + fixedCounts[i] * (order.indexOf(i) < index ? damageCapacityFit(c, boundMetric!, scoreReference!, upperShock, weights) : searchPerGroup[active[i]].fitUpper.get(upperShock)!), 0)
        upper.fitScoreUpper = (100 * fit + controlFitUpper(upper, boundMetric!, optimisticCalibration, weights)) * (1 + 1e-12)
        upper.composition = composition
        for (const key of ['singleTarget', 'multipleMobs', 'averageDps'] as const) {
          upper.damage[key] *= 1 + 1e-12
          upper.freezePressure[key] *= 1 + 1e-12
        }
        upper.durability *= 1 + 1e-12
        if (!canImprove!(upper)) { prunedBranches++; report(start + share); return }
        if (index === order.length) {
          countVectors++
          emit(vector, metricsFor(contributions, fixedCounts, shock), resources, start, share)
          return
        }
        const i = order[index], group = active[i]
        const step = share / searchLoadoutSets[group].length
        for (const [offset, supports] of searchLoadoutSets[group].entries()) {
          vector[i].supports = supports
          contributions[i] = searchPerGroup[group].contribution(supports)
          const loadout = searchPerGroup[group].loadouts.get(supports)!
          if (unresolvedSuffixes !== null) for (let t = 0; t < 5; t++) usedSuffixes[t] += loadout.suffixes[t]
          if (unresolvedAttr !== null) for (let a = 0; a < 3; a++) usedAttr[a] += loadout.attrCosts[a]
          visit(index + 1, start + offset * step, step, supportGems + supports.length)
          if (unresolvedSuffixes !== null) for (let t = 0; t < 5; t++) usedSuffixes[t] -= loadout.suffixes[t]
          if (unresolvedAttr !== null) for (let a = 0; a < 3; a++) usedAttr[a] -= loadout.attrCosts[a]
        }
        vector[i].supports = []
        contributions[i] = searchPerGroup[group].upper
      }
      visit(0, start, share)
    }
    const visit = (index: number, spent: number, minimumSpent: number, start: number, share: number) => {
      const active = searchGroups.filter((_, i) => i < index && counts[i] > 0)
      if (context.inventorySuffixes !== null) {
        const activeSuffixes: [number, number, number, number, number] = [0, 0, 0, 0, 0]
        for (let i = 0; i < index; i++) if (counts[i] > 0) {
          const minS = fewestSuffixes(i, searchLoadoutSets[i])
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
          const minA = fewestAttrCosts(i, searchLoadoutSets[i])
          for (let a = 0; a < 3; a++) activeAttr[a] += minA[a]
        }
        if (attrCostsExceed(activeAttr, () => 0)) { prunedBranches++; report(start + share); return }
      }
      if (searchGroups.reduce((n, g, i) => n + (i < index && g.skill.tags.includes('companion') ? counts[i] : 0), 0) > 1) { prunedBranches++; report(start + share); return }
      const remaining = searchGroups.slice(index).filter((_, i) => searchLoadoutSets[index + i].length)
      if ([...context.required].some(id => !active.some(g => g.id === id) && !remaining.some(g => g.id === id)) || (policy.requiredTypes ?? []).some(type => !active.some(g => suppliesType(g, type, musterScoped)) && !remaining.some(g => suppliesType(g, type, musterScoped)))) { prunedBranches++; report(start + share); return }
      // Reserve Spirit and support gems for unsatisfied pins and required types. Weights
      // match the leaf checks, so no composition that would reach supports is skipped.
      const covered = (type: string) => active.some(g => suppliesType(g, type, musterScoped))
      let supportReserveExceeded = false
      if (context.inventorySuffixes !== null) {
        const activeSuffixes: [number, number, number, number, number] = [0, 0, 0, 0, 0]
        for (let i = 0; i < index; i++) if (counts[i] > 0) {
          const minS = fewestSuffixes(i, searchLoadoutSets[i])
          for (let k = 0; k < 5; k++) activeSuffixes[k] += minS[k]
        }
        supportReserveExceeded = suffixesExceed(activeSuffixes, k => reserve(index, covered, i => searchLoadoutSets[i].length ? fewestSuffixes(i, searchLoadoutSets[i])[k] : Infinity))
      } else if (context.effectiveCap !== null) {
        supportReserveExceeded = active.reduce((n, g) => n + minimumSupportGems[searchGroups.indexOf(g)], 0) + reserve(index, covered, i => searchLoadoutSets[i].length ? minimumSupportGems[i] : Infinity) > context.effectiveCap
      }
      const attrReserveExceeded = activeAttr !== null
        && attrCostsExceed(activeAttr, a => reserve(index, covered, i => searchLoadoutSets[i].length ? fewestAttrCosts(i, searchLoadoutSets[i])[a] : Infinity))
      if (spent + reserve(index, covered, i => searchLoadoutSets[i].length ? minimumSpirit[i] : Infinity) > snapshot.resources.spirit.value! || supportReserveExceeded || attrReserveExceeded) { prunedBranches++; report(start + share); return }
      // Establish feasibility before a score cutoff can reject the whole scenario.
      if (loadouts > 0) {
        const upper = bound(minimums, maxima)
        if (upper === null || !canImprove!(upper) || integralBounds && !canImprove!(bound(minimums, maxima, upper)!)) { prunedBranches++; report(start + share); return }
      }
      if (index === searchGroups.length) {
        const vector = searchGroups.flatMap((g, i) => counts[i] > 0 ? [{ group: g.id, count: counts[i], supports: [] }] : [])
        visitSupports(vector, { spirit: { min: minimumSpent, max: spent, remaining: snapshot.resources.spirit.value! - spent } }, start, share)
        return
      }
      const g = searchGroups[index], { min: minCost, max: cost } = searchPerGroup[index].cost
      const min = Math.max(1, g.freeCount), max = searchLoadoutSets[index].length ? Math.min(g.skill.max_count, cost === 0 ? g.skill.max_count : g.freeCount + Math.floor((snapshot.resources.spirit.value! - spent) / cost)) : 0
      const choices = Math.max(0, max - min + 1) + Number(!context.required.has(g.id))
      if (!choices) { report(start + share); return }
      const step = share / choices, oldMin = minimums[index], oldMax = maxima[index]
      let offset = 0
      for (let count = max; count >= min; count--) {
        counts[index] = minimums[index] = maxima[index] = count
        const paid = Math.max(0, count - g.freeCount)
        visit(index + 1, spent + paid * cost, minimumSpent + paid * minCost, start + offset++ * step, step)
      }
      if (!context.required.has(g.id)) {
        counts[index] = minimums[index] = maxima[index] = 0
        visit(index + 1, spent, minimumSpent, start + offset * step, step)
      }
      counts[index] = 0; minimums[index] = oldMin; maxima[index] = oldMax
    }
    visit(0, 0, 0, 0, 1)
  }
  if (snapshot.resources.spirit.value !== null) {
    // Nonempty Undead compositions belong to one type context. Keep regular preflight diagnostics.
    if (musterContext && !policy.requiredTypes?.length && !searchGroups.length) {
      // A pinned group outside this context leaves no legal army, not an empty one.
      if (context.required.size) prunedBranches++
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
        const frontierKey = `${referenceMetric}:${i}`
        const sets = searchGroups.map((_, index) => {
          const { contribution, shock, loadouts: groupLoadouts, referenceFrontiers } = searchPerGroup[index]
          const cached = referenceFrontiers.get(frontierKey)
          if (cached) return cached
          // Shared-cap Poison is not linear in count, so a per-loadout maximum can lose the army maximum.
          if (searchGroupHasPoison[index]) {
            referenceFrontiers.set(frontierKey, searchLoadoutSets[index])
            return searchLoadoutSets[index]
          }
          // Exact Pareto frontier: drop any loadout L dominated by some L2 with value >= L,
          // shock >= L and every constrained resource cost <= L (swap argument preserves legality and value).
          const scored = searchLoadoutSets[index].map(supports => {
            const loadout = groupLoadouts.get(supports)!
            return { supports, loadout, val: value(contribution(supports)), shk: shock(supports), weight: costWeight(loadout, supports.length) }
          })
          scored.sort((a, b) => b.val - a.val || b.shk - a.shk || a.weight - b.weight)
          const frontier: typeof scored = []
          for (const item of scored) {
            let dominated = false
            for (const kept of frontier) {
              if (kept.shk >= item.shk && costNoWorse(kept.loadout, kept.supports.length, item.loadout, item.supports.length)) {
                dominated = true
                break
              }
            }
            if (!dominated) frontier.push(item)
          }
          const result = frontier.map(item => item.supports)
          referenceFrontiers.set(frontierKey, result)
          return result
        })
        selectGroups(0, [], i / referenceObjectives.length, 1 / referenceObjectives.length, sets)
      })
      referenceObjective = undefined
      referenceObjectiveIndex = undefined
    }
    else if (scoreReference && canImprove && boundMetric) selectCounts()
    else selectGroups(0, [], 0, 1)
  }
  report(1, true)
  if (!loadouts) diagnostics.push({ scope: 'search', code: 'empty-domain', message: 'No feasible candidates under the declared inputs, resources and scenario policy.' })
  return { candidates, diagnostics, excludedGroups, completion: snapshot.resources.spirit.value === null ? 'unavailable' as const : 'complete' as const, statistics: { loadouts, countVectors, prunedBranches, cachedContributions: cache.size, elapsedMs: performance.now() - started } }
}
