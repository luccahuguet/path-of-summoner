import { calculateArmyMetrics, defaultRankingObjective } from './minion-budget.ts'
import type { ArmyMetricBound, ArmyScoreReference, DamageAssumptions, DamageMetric, RankingObjective } from './minion-budget.ts'
import { attributeIndex, attributeLimitsFit, isUndeadMinion, matchSkillInventory, matchSupportInventory, supportInventorySuffixes, supportInventoryTotal } from './minion-planning.ts'
import type { PlanningSnapshot } from './minion-planning.ts'
import { companionsFit, createMinionRankingSearch, evaluateMinionCandidate, isFreeWarriorForced } from './minion-search.ts'
import type { MinionAllocation, MinionCandidate, MinionSearchPolicy } from './minion-search.ts'

export interface MusterScenario {
  id: string
  revivingTypes: string[] | null
  supportedGroups: string[]
  multiplier: number
  policy: MinionSearchPolicy
}
export interface MusterCandidate extends MinionCandidate {
  scenario: { id: string; revivingTypes: string[]; supportedGroups: string[]; multiplier: number }
}

// PoB2 1.0.0 snapshot dcfa74d1 + Content Update 1.0.0 L1256/L850: Undead minions and Undead reviving types only.
export function musterDamageMultiplier(revivingTypes: string[]) {
  if (!Array.isArray(revivingTypes) || [...revivingTypes].some(type => typeof type !== 'string' || !type.trim())) throw new Error('Muster types must be nonempty strings')
  return 1 + 0.07 * new Set(revivingTypes).size
}

const nonemptySubsets = <T>(values: T[]): T[][] => values.reduce<T[][]>((rows, value) => [...rows, [value], ...rows.map(row => [...row, value])], [])
const placementPolicy = (groups: string[], multiplier: number): MinionSearchPolicy => ({
  fixedSupports: Object.fromEntries(groups.map(id => [id, ['Muster']])),
  damageMultipliers: Object.fromEntries(groups.map(id => [id, multiplier])),
})

// User pins and support exclusions from the planning snapshot, merged with a caller's support pool.
// Omitted constraints add no policy fields, so unconstrained searches keep their exact policies.
function searchConstraints(snapshot: PlanningSnapshot, allowedSupports?: string[]) {
  const requiredGroups = snapshot.resources.requiredGroups ?? []
  const excluded = new Set(snapshot.resources.excludedSupports ?? [])
  const names = new Map(snapshot.catalog.supports.flatMap(s => [s.name, ...s.aliases].map(name => [name, s.name] as const)))
  const allowed = allowedSupports === undefined
    ? excluded.size ? snapshot.catalog.supports.map(s => s.name).filter(name => !excluded.has(name)) : undefined
    : excluded.size ? allowedSupports.filter(name => !excluded.has(names.get(name) ?? name)) : [...allowedSupports]
  const policy: MinionSearchPolicy = { ...requiredGroups.length ? { requiredGroups: [...requiredGroups] } : {}, ...allowed ? { allowedSupports: allowed } : {} }
  const musterAvailable = snapshot.catalog.supports.some(s => s.name === 'Muster' && s.context === 'muster') && (allowed === undefined || allowed.some(name => names.get(name) === 'Muster'))
  return { requiredGroups, policy, musterAvailable }
}

// Re-evaluate fixed allocations under new inputs; availability never follows from a previous result.
export function evaluateMusterCandidate(
  snapshot: PlanningSnapshot,
  assumptions: DamageAssumptions,
  allocations: MinionAllocation[],
  objective: RankingObjective = defaultRankingObjective,
  scoring?: { metric: DamageMetric; reference: ArmyScoreReference },
) {
  const active = Array.isArray(allocations) ? allocations.filter(a => a?.count > 0) : []
  const muster = snapshot.catalog.supports.find(s => s.name === 'Muster')
  const supportedGroups = active.filter(a => Array.isArray(a.supports) && a.supports.some(name => name === muster?.name || muster?.aliases.includes(name))).map(a => a.group).sort()
  const types = [...new Set(snapshot.groups.filter(g => active.some(a => a.group === g.id) && isUndeadMinion(g.skill)).map(g => g.revivingType))].sort()
  const multiplier = supportedGroups.length ? musterDamageMultiplier(types) : 1
  const result = evaluateMinionCandidate(snapshot, assumptions, allocations, { ...searchConstraints(snapshot).policy, ...placementPolicy(supportedGroups, multiplier) }, objective, scoring)
  if (!result.candidate) return result
  return { ...result, candidate: Object.assign(result.candidate, { scenario: {
    id: supportedGroups.length ? JSON.stringify(['muster', types, supportedGroups]) : 'regular',
    revivingTypes: types, supportedGroups, multiplier,
  } }) }
}

export function prepareMusterScenarios(snapshot: PlanningSnapshot, assumptions: DamageAssumptions): MusterScenario[] {
  return prepareScenarios(snapshot, assumptions).scenarios
}

type Group = PlanningSnapshot['groups'][number]
// The shared validator checks minimum coverage, Spirit and slots for either loadout.
// Also probes Minion Mastery when legal because +1 effective level can drop Spirit across a breakpoint.
function minimumCandidate(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, g: Group, muster: boolean, allowedSupports?: string[], fullSupportSets = false) {
  if (muster && !isUndeadMinion(g.skill)) return null
  const constraints = searchConstraints(snapshot, allowedSupports)
  const { requiredGroups: _ignored, ...basePolicy } = constraints.policy
  const policy: MinionSearchPolicy = muster
    ? { ...basePolicy, ...placementPolicy([g.id], musterDamageMultiplier([g.revivingType])) }
    : basePolicy
  const baseSupports = muster ? ['Muster'] : []
  const base = evaluateMinionCandidate(snapshot, assumptions, [{ group: g.id, count: Math.max(1, g.freeCount), supports: baseSupports }], policy).candidate
  const masterySupport = snapshot.catalog.supports.find(s => s.name === 'Minion Mastery')
  const sockets = g.inputs.supportSockets.value ?? snapshot.resources.supportSockets
  const masteryCandidateSupports = [...baseSupports, 'Minion Mastery']
  const masterySupportObjs = masteryCandidateSupports.map(name => snapshot.catalog.supports.find(s => s.name === name))
  const masteryTiers = masterySupportObjs.every(Boolean) ? masterySupportObjs.map(s => s!.tier) : null
  const masteryUsedAttr: [number, number, number] = [0, 0, 0]
  if (masteryTiers !== null) {
    for (const s of masterySupportObjs) masteryUsedAttr[attributeIndex(s!.attribute)] += s!.attribute_cost
  }
  const requireFull = fullSupportSets || snapshot.resources.requireFullSupports
  const masteryAllowed = masterySupport !== undefined
    && masteryTiers !== null
    && masterySupport.compatible_groups.includes(g.id)
    && !snapshot.resources.excludedSupports.includes('Minion Mastery')
    && (policy.allowedSupports === undefined || policy.allowedSupports.some(name => name === 'Minion Mastery' || masterySupport.aliases.includes(name)))
    && masteryCandidateSupports.length <= sockets
    && (!requireFull || (snapshot.resources.supportGemsByLevel !== null
      ? supportInventoryTotal(snapshot.resources.supportGemsByLevel) >= sockets
      : (snapshot.resources.maxSupportGems === null || snapshot.resources.maxSupportGems >= sockets)))
    && (snapshot.resources.supportGemsByLevel !== null
      ? matchSupportInventory(masteryTiers, snapshot.resources.supportGemsByLevel) !== null
      : (snapshot.resources.maxSupportGems === null || masteryCandidateSupports.length <= snapshot.resources.maxSupportGems))
    && (snapshot.resources.attributeLimits === null || attributeLimitsFit(masteryUsedAttr, snapshot.resources.attributeLimits))
  if (!masteryAllowed || g.hasCustomBaseSpirit || g.freeCount >= 1) return base
  const mastery = evaluateMinionCandidate(snapshot, assumptions, [{ group: g.id, count: 1, supports: [...baseSupports, 'Minion Mastery'] }], policy).candidate
  if (!mastery) return base
  if (!base) return mastery
  return mastery.resources.spirit.max < base.resources.spirit.max ? mastery : base
}
const minimumFeasible = (...args: Parameters<typeof minimumCandidate>) => minimumCandidate(...args) !== null

// Exact lower bound on what a scenario's pins, Muster placements and reviving types must
// spend. Each group supplies one type, so distinct uncovered types need distinct groups
// outside the required set and their cheapest suppliers add up.
function reservation(required: Group[], revivingTypes: string[], undeadGroups: Group[], weight: (g: Group) => number) {
  let total = required.reduce((sum, g) => sum + weight(g), 0)
  for (const type of revivingTypes) if (!required.some(g => isUndeadMinion(g.skill) && g.revivingType === type)) {
    total += Math.min(...undeadGroups.filter(g => g.revivingType === type).map(weight))
  }
  return total
}

// Considered counts scenarios before resource reservation, so placement diagnostics match exhaustive replays.
function prepareScenarios(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, mode: 'exhaustive' | 'bounded' | 'contexts' = 'exhaustive', allowedSupports?: string[], fullSupportSets = false): { scenarios: MusterScenario[]; considered: number } {
  const effectiveAssumptions = {
    ...assumptions,
    ...(assumptions.sceptre_mods === undefined && snapshot.resources.sceptreMods ? { sceptre_mods: snapshot.resources.sceptreMods } : {}),
    ...(assumptions.ascendancy === undefined && snapshot.resources.ascendancy ? { ascendancy: snapshot.resources.ascendancy.config } : {}),
  }
  calculateArmyMetrics([], 1, effectiveAssumptions, {}, snapshot.resources.extraShield ?? 0)
  const constraints = searchConstraints(snapshot, allowedSupports)
  const constrained = (policy: MinionSearchPolicy): MinionSearchPolicy => ({ ...policy, ...constraints.policy })
  const regular: MusterScenario = { id: 'regular', revivingTypes: null, supportedGroups: [], multiplier: 1, policy: constrained({}) }
  if (!constraints.musterAvailable) return { scenarios: [regular], considered: 1 }
  const pruneCompanions = mode !== 'exhaustive'
  const minimumSpirit = new Map<Group, number>()
  const groups = snapshot.groups.filter(g => {
    const candidate = minimumCandidate(snapshot, assumptions, g, false, allowedSupports, fullSupportSets)
    if (candidate) minimumSpirit.set(g, candidate.resources.spirit.max)
    return candidate !== null
  }).sort((a, b) => a.id.localeCompare(b.id))
  const groupMap = new Map(groups.map(g => [g.id, g]))
  // An unavailable pin or a second pinned Companion leaves every scenario empty. Planning diagnostics explain why.
  const pinned = constraints.requiredGroups.map(id => groupMap.get(id))
  if (pinned.some(g => g === undefined) || !companionsFit(pinned.map(g => ({ group: g!.id, count: 1, supports: [] })), groupMap)) return { scenarios: [regular], considered: 1 }
  const forcedFreeWarrior = isFreeWarriorForced(
    snapshot,
    assumptions,
    { groups: groupMap, eligible: g => g.eligible, allowed: g => g.inputs.summoned.value !== false },
    fullSupportSets,
  )
  // Every Muster context must count each pinned Undead group's reviving type
  // and Skeletal Warrior's type whenever free sceptre Warriors are forced.
  const forcedWarrior = forcedFreeWarrior ? groupMap.get('warrior')! : undefined
  const requiredRevivingTypes = [...new Set([
    ...pinned.filter(g => isUndeadMinion(g!.skill)).map(g => g!.revivingType),
    ...(forcedWarrior && isUndeadMinion(forcedWarrior.skill) ? [forcedWarrior.revivingType] : []),
  ])]
  const undeadGroups = groups.filter(g => isUndeadMinion(g.skill))
  const placements = mode === 'contexts' ? [] : undeadGroups.filter(g => minimumFeasible(snapshot, assumptions, g, true, allowedSupports, fullSupportSets))
  const types = [...new Set(undeadGroups.map(g => g.revivingType))].sort()
  const forcedCompanions = new Map((pruneCompanions ? types : []).flatMap(type => {
    const suppliers = undeadGroups.filter(g => g.revivingType === type)
    // A non-Companion alternative makes this type optional for the Companion limit.
    return suppliers.every(g => g.skill.tags.includes('companion')) ? [[type, suppliers[0]] as const] : []
  }))
  const scenarios = [regular]
  let considered = 1
  // Bounded and context replays skip scenarios whose required groups cannot fit the
  // Spirit or support gem budget. Such scenarios have no legal army to search.
  const spirit = snapshot.resources.spirit.value
  const inventory = snapshot.resources.supportGemsByLevel ?? null
  const skillInventory = snapshot.resources.skillGemsByLevel ?? null
  const attributeLimits = snapshot.resources.attributeLimits ?? null
  const rawMaxSupportGems = inventory !== null ? supportInventoryTotal(inventory) : snapshot.resources.maxSupportGems
  const maxSupportGems = rawMaxSupportGems !== null && Number.isFinite(rawMaxSupportGems) ? rawMaxSupportGems : null
  const musterSupport = snapshot.catalog.supports.find(s => s.name === 'Muster')
  const musterTier = musterSupport?.tier ?? 3
  const rawMusterCap = inventory !== null ? supportInventorySuffixes(inventory)[musterTier - 1] : null
  const musterCap = rawMusterCap !== null && Number.isFinite(rawMusterCap) ? rawMusterCap : null
  const musterAttrLimit = musterSupport && attributeLimits !== null ? attributeLimits[attributeIndex(musterSupport.attribute)] : null
  const musterAttrCap = musterSupport && musterAttrLimit !== null ? Math.floor(musterAttrLimit / musterSupport.attribute_cost) : null
  const skillGemsFit = (req: Group[], revivingTypes: string[]) => {
    if (skillInventory === null) return true
    const needed = req.filter(g => g.usesSkillGem).map(g => g.skill.min_cut_level!)
    for (const type of revivingTypes) {
      if (req.some(g => isUndeadMinion(g.skill) && g.revivingType === type)) continue
      const suppliers = undeadGroups.filter(g => g.revivingType === type)
      if (suppliers.length && suppliers.every(g => g.usesSkillGem)) {
        needed.push(Math.min(...suppliers.map(g => g.skill.min_cut_level!)))
      }
    }
    return matchSkillInventory(needed, skillInventory) !== null
  }
  const fits = (required: Group[], revivingTypes: string[], supportedGroups: string[]) => mode === 'exhaustive' || spirit === null
    || reservation(required, revivingTypes, undeadGroups, g => minimumSpirit.get(g)!) <= spirit
    && skillGemsFit(required, revivingTypes)
    && (maxSupportGems === null || reservation(required, revivingTypes, undeadGroups, g => fullSupportSets ? g.inputs.supportSockets.value! : Number(supportedGroups.includes(g.id))) <= maxSupportGems)
    && (musterCap === null || supportedGroups.length <= musterCap)
    && (musterAttrCap === null || supportedGroups.length <= musterAttrCap)
  const required = pinned as Group[]
  for (const revivingTypes of nonemptySubsets(types)) {
    if (requiredRevivingTypes.some(type => !revivingTypes.includes(type))) continue
    if (pruneCompanions && !companionsFit(revivingTypes.flatMap(type => {
      const g = forcedCompanions.get(type)
      return g ? [{ group: g.id, count: Math.max(1, g.freeCount), supports: [] }] : []
    }), groupMap)) continue
    const multiplier = musterDamageMultiplier(revivingTypes)
    const allowed = groups.filter(g => !isUndeadMinion(g.skill) || revivingTypes.includes(g.revivingType))
    if (mode === 'contexts') {
      considered++
      if (!fits(required, revivingTypes, [])) continue
      scenarios.push({ id: JSON.stringify(['context', revivingTypes]), revivingTypes: [...revivingTypes], supportedGroups: [], multiplier,
        policy: constrained({ allowedGroups: allowed.map(g => g.id), requiredTypes: [...revivingTypes] }),
      })
      continue
    }
    for (const supported of nonemptySubsets(placements.filter(g => allowed.includes(g)))) {
      const supportedGroups = supported.map(g => g.id)
      considered++
      if (!fits([...new Set([...required, ...supported])], revivingTypes, supportedGroups)) continue
      scenarios.push({
        id: JSON.stringify(['muster', revivingTypes, supportedGroups]), revivingTypes: [...revivingTypes], supportedGroups, multiplier,
        policy: constrained({ allowedGroups: allowed.map(g => g.id), requiredTypes: [...revivingTypes], ...placementPolicy(supportedGroups, multiplier) }),
      })
    }
  }
  return { scenarios, considered }
}

export function searchMusterMinions(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, onCandidate?: (candidate: MusterCandidate) => void, onProgress?: (fraction: number) => void, allowedSupports?: string[]) {
  return createMusterRankingSearch(snapshot, assumptions, allowedSupports)(onCandidate, onProgress)
}

export function createMusterRankingSearch(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, allowedSupports?: string[], boundMetric?: DamageMetric, shareEquivalentLoadouts = false, fullSupportSets = false, variantLimit?: number, objective: RankingObjective = defaultRankingObjective) {
  if (allowedSupports !== undefined && !Array.isArray(allowedSupports)) throw new Error('Allowed supports must be an array')
  const regular = createMinionRankingSearch(snapshot, assumptions, boundMetric, shareEquivalentLoadouts, fullSupportSets, variantLimit, objective)
  const replay = (run: typeof regular.batch, contexts = false) => (onCandidate?: (candidate: MusterCandidate) => void, onProgress?: (fraction: number) => void, canImprove?: (upper: ArmyMetricBound) => boolean, referenceMetric?: DamageMetric, scoreReference?: ArmyScoreReference) => {
    if (onCandidate !== undefined && typeof onCandidate !== 'function') throw new Error('Candidate consumer must be a function')
    if (onProgress !== undefined && typeof onProgress !== 'function') throw new Error('Progress consumer must be a function')
    const { scenarios: prepared, considered } = prepareScenarios(snapshot, assumptions, contexts ? 'contexts' : canImprove !== undefined ? 'bounded' : 'exhaustive', allowedSupports, fullSupportSets)
    const groupById = new Map(snapshot.groups.map(g => [g.id, g]))
    const started = performance.now(), candidates: MusterCandidate[] = []
    let countVectors = 0, loadouts = 0, prunedBranches = 0
    const calls = prepared.map((scenario, index): Parameters<typeof regular> => [scenario.policy, candidate => {
      const supportedGroups = contexts ? candidate.allocations.filter(a => a.supports.includes('Muster')).map(a => a.group) : scenario.supportedGroups
      const undeadTypes = [...new Set(candidate.allocations.map(a => groupById.get(a.group)!).filter(g => isUndeadMinion(g.skill)).map(g => g.revivingType))].sort()
      const proposal = Object.assign(candidate, { scenario: {
        id: contexts ? supportedGroups.length ? JSON.stringify(['muster', undeadTypes, supportedGroups]) : 'regular' : scenario.id,
        revivingTypes: undeadTypes, supportedGroups: [...supportedGroups], multiplier: contexts && !supportedGroups.length ? 1 : scenario.multiplier,
      } })
      if (onCandidate) onCandidate(proposal)
      else candidates.push(proposal)
    }, onProgress ? fraction => onProgress((index + fraction) / prepared.length) : undefined, canImprove, referenceMetric, scoreReference])
    const scenarios = run(calls).map((result, index) => {
      countVectors += result.statistics.countVectors
      loadouts += result.statistics.loadouts
      prunedBranches += result.statistics.prunedBranches
      return { ...prepared[index], completion: result.completion, statistics: result.statistics, diagnostics: result.diagnostics, excludedGroups: result.excludedGroups }
    })
    const diagnostics = [...snapshot.diagnostics]
    if (contexts && !loadouts && scenarios.length && !scenarios[0].diagnostics.some(d => d.code === 'empty-domain')) {
      scenarios[0].diagnostics.push({ scope: 'search', code: 'empty-domain', message: 'No feasible candidates under the declared inputs, resources and scenario policy.' })
    }
    if (!searchConstraints(snapshot, allowedSupports).musterAvailable && snapshot.catalog.supports.some(s => s.name === 'Muster' && s.context === 'muster')) diagnostics.push({ scope: 'muster', code: 'muster-excluded', message: 'Muster is excluded from the support pool. Only the regular branch was searched.' })
    else if (considered === 1 || contexts && !snapshot.groups.some(g => minimumFeasible(snapshot, assumptions, g, true, allowedSupports, fullSupportSets))) diagnostics.push({ scope: 'muster', code: 'no-legal-placement', message: 'Muster placement is unavailable under the declared catalog, inputs and resources. Only the regular branch was searched.' })
    if (!loadouts) diagnostics.push({ scope: 'search', code: 'empty-domain', message: 'No feasible regular or Muster candidates under the declared inputs and resources.' })
    return {
      candidates, scenarios, diagnostics,
      completion: snapshot.resources.spirit.value === null ? 'unavailable' as const : 'complete' as const,
      statistics: { scenarios: scenarios.length, feasibleScenarios: scenarios.filter(s => s.statistics.loadouts > 0).length, countVectors, loadouts, prunedBranches, elapsedMs: performance.now() - started },
    }
  }
  const musterPossible = () => {
    const muster = snapshot.catalog.supports.find(s => s.name === 'Muster' && s.context === 'muster')
    if (!muster) return false
    const inventory = snapshot.resources.supportGemsByLevel ?? null
    if (inventory !== null && supportInventorySuffixes(inventory)[muster.tier - 1] <= 0) return false
    const attributeLimits = snapshot.resources.attributeLimits ?? null
    const attrLimit = attributeLimits === null ? null : attributeLimits[attributeIndex(muster.attribute)]
    return attrLimit === null || muster.attribute_cost <= attrLimit
  }
  const batch = replay(regular.batch), contexts = replay(regular.musterContexts, true)
  return Object.assign(replay(calls => calls.map(args => regular(...args))), {
    // Configured-type contexts search Undead groups only inside Muster contexts, so they need Muster available.
    // Caller-owned support lists can change between replays, so recheck each time.
    batch: (...args: Parameters<typeof batch>) => args[2] && boundMetric && searchConstraints(snapshot, allowedSupports).musterAvailable && musterPossible() ? contexts(...args) : batch(...args),
  })
}
