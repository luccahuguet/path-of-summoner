import { calculateArmyMetrics } from './minion-budget.ts'
import type { ArmyMetricBound, ArmyScoreReference, DamageAssumptions, DamageMetric } from './minion-budget.ts'
import { isUndeadMinion } from './minion-planning.ts'
import type { PlanningSnapshot } from './minion-planning.ts'
import { companionsFit, createMinionRankingSearch, evaluateMinionCandidate } from './minion-search.ts'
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

// PoB snapshot 2450f2fc + Content Update 1.0.0 L1256/L850: Undead minions and Undead reviving types only.
export function musterDamageMultiplier(revivingTypes: string[]) {
  if (!Array.isArray(revivingTypes) || [...revivingTypes].some(type => typeof type !== 'string' || !type.trim())) throw new Error('Muster types must be nonempty strings')
  return 1 + 0.07 * new Set(revivingTypes).size
}

const nonemptySubsets = <T>(values: T[]): T[][] => values.reduce<T[][]>((rows, value) => [...rows, [value], ...rows.map(row => [...row, value])], [])
const placementPolicy = (groups: string[], multiplier: number): MinionSearchPolicy => ({
  fixedSupports: Object.fromEntries(groups.map(id => [id, ['Muster']])),
  damageMultipliers: Object.fromEntries(groups.map(id => [id, multiplier])),
})

// Re-evaluate fixed allocations under new inputs; availability never follows from a previous result.
export function evaluateMusterCandidate(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, allocations: MinionAllocation[]) {
  const active = Array.isArray(allocations) ? allocations.filter(a => a?.count > 0) : []
  const muster = snapshot.catalog.supports.find(s => s.name === 'Muster')
  const supportedGroups = active.filter(a => Array.isArray(a.supports) && a.supports.some(name => name === muster?.name || muster?.aliases.includes(name))).map(a => a.group).sort()
  const types = [...new Set(snapshot.groups.filter(g => active.some(a => a.group === g.id) && isUndeadMinion(g.skill)).map(g => g.revivingType))].sort()
  const multiplier = supportedGroups.length ? musterDamageMultiplier(types) : 1
  const result = evaluateMinionCandidate(snapshot, assumptions, allocations, placementPolicy(supportedGroups, multiplier))
  if (!result.candidate) return result
  return { ...result, candidate: Object.assign(result.candidate, { scenario: {
    id: supportedGroups.length ? JSON.stringify(['muster', types, supportedGroups]) : 'regular',
    revivingTypes: types, supportedGroups, multiplier,
  } }) }
}

export function prepareMusterScenarios(snapshot: PlanningSnapshot, assumptions: DamageAssumptions): MusterScenario[] {
  return prepareScenarios(snapshot, assumptions)
}

// The shared validator checks minimum coverage, Spirit and slots for either loadout.
function minimumFeasible(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, g: PlanningSnapshot['groups'][number], muster: boolean) {
  if (muster && !isUndeadMinion(g.skill)) return false
  const supports = muster ? ['Muster'] : []
  const policy = muster ? placementPolicy([g.id], musterDamageMultiplier([g.revivingType])) : {}
  return evaluateMinionCandidate(snapshot, assumptions, [{ group: g.id, count: Math.max(1, g.freeCount), supports }], policy).candidate !== null
}

function prepareScenarios(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, mode: 'exhaustive' | 'bounded' | 'contexts' = 'exhaustive'): MusterScenario[] {
  calculateArmyMetrics([], 1, assumptions, {})
  const regular: MusterScenario = { id: 'regular', revivingTypes: null, supportedGroups: [], multiplier: 1, policy: {} }
  if (!snapshot.catalog.supports.some(s => s.name === 'Muster' && s.context === 'muster')) return [regular]
  const pruneCompanions = mode !== 'exhaustive'
  const groups = snapshot.groups.filter(g => minimumFeasible(snapshot, assumptions, g, false)).sort((a, b) => a.id.localeCompare(b.id))
  const undeadGroups = groups.filter(g => isUndeadMinion(g.skill))
  const placements = mode === 'contexts' ? [] : undeadGroups.filter(g => minimumFeasible(snapshot, assumptions, g, true))
  const types = [...new Set(undeadGroups.map(g => g.revivingType))].sort()
  const groupMap = new Map(groups.map(g => [g.id, g]))
  const forcedCompanions = new Map((pruneCompanions ? types : []).flatMap(type => {
    const suppliers = undeadGroups.filter(g => g.revivingType === type)
    // A non-Companion alternative makes this type optional for the Companion limit.
    return suppliers.every(g => g.skill.tags.includes('companion')) ? [[type, suppliers[0]] as const] : []
  }))
  const scenarios = [regular]
  for (const revivingTypes of nonemptySubsets(types)) {
    if (pruneCompanions && !companionsFit(revivingTypes.flatMap(type => {
      const g = forcedCompanions.get(type)
      return g ? [{ group: g.id, count: Math.max(1, g.freeCount), supports: [] }] : []
    }), groupMap)) continue
    const multiplier = musterDamageMultiplier(revivingTypes)
    const allowed = groups.filter(g => !isUndeadMinion(g.skill) || revivingTypes.includes(g.revivingType))
    if (mode === 'contexts') {
      scenarios.push({ id: JSON.stringify(['context', revivingTypes]), revivingTypes: [...revivingTypes], supportedGroups: [], multiplier,
        policy: { allowedGroups: allowed.map(g => g.id), requiredTypes: [...revivingTypes] },
      })
      continue
    }
    for (const supported of nonemptySubsets(placements.filter(g => allowed.includes(g)))) {
      const supportedGroups = supported.map(g => g.id)
      scenarios.push({
        id: JSON.stringify(['muster', revivingTypes, supportedGroups]), revivingTypes: [...revivingTypes], supportedGroups, multiplier,
        policy: { allowedGroups: allowed.map(g => g.id), requiredTypes: [...revivingTypes], ...placementPolicy(supportedGroups, multiplier) },
      })
    }
  }
  return scenarios
}

export function searchMusterMinions(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, onCandidate?: (candidate: MusterCandidate) => void, onProgress?: (fraction: number) => void, allowedSupports?: string[]) {
  return createMusterRankingSearch(snapshot, assumptions, allowedSupports)(onCandidate, onProgress)
}

export function createMusterRankingSearch(snapshot: PlanningSnapshot, assumptions: DamageAssumptions, allowedSupports?: string[], boundMetric?: DamageMetric, shareEquivalentLoadouts = false, fullSupportSets = false) {
  if (allowedSupports !== undefined && !Array.isArray(allowedSupports)) throw new Error('Allowed supports must be an array')
  const regular = createMinionRankingSearch(snapshot, assumptions, boundMetric, shareEquivalentLoadouts, fullSupportSets)
  const replay = (run: typeof regular.batch, contexts = false) => (onCandidate?: (candidate: MusterCandidate) => void, onProgress?: (fraction: number) => void, canImprove?: (upper: ArmyMetricBound) => boolean, referenceMetric?: DamageMetric, scoreReference?: ArmyScoreReference) => {
    if (onCandidate !== undefined && typeof onCandidate !== 'function') throw new Error('Candidate consumer must be a function')
    if (onProgress !== undefined && typeof onProgress !== 'function') throw new Error('Progress consumer must be a function')
    const prepared = prepareScenarios(snapshot, assumptions, contexts ? 'contexts' : canImprove !== undefined ? 'bounded' : 'exhaustive')
    if (allowedSupports !== undefined) for (const scenario of prepared) scenario.policy.allowedSupports = [...allowedSupports]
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
    if (scenarios.length === 1 || contexts && !snapshot.groups.some(g => minimumFeasible(snapshot, assumptions, g, true))) diagnostics.push({ scope: 'muster', code: 'no-legal-placement', message: 'Muster placement is unavailable under the declared catalog, inputs and resources. Only the regular branch was searched.' })
    if (!loadouts) diagnostics.push({ scope: 'search', code: 'empty-domain', message: 'No feasible regular or Muster candidates under the declared inputs and resources.' })
    return {
      candidates, scenarios, diagnostics,
      completion: snapshot.resources.spirit.value === null ? 'unavailable' as const : 'complete' as const,
      statistics: { scenarios: scenarios.length, feasibleScenarios: scenarios.filter(s => s.statistics.loadouts > 0).length, countVectors, loadouts, prunedBranches, elapsedMs: performance.now() - started },
    }
  }
  const batch = replay(regular.batch), contexts = replay(regular.musterContexts, true)
  return Object.assign(replay(calls => calls.map(args => regular(...args))), {
    batch: (...args: Parameters<typeof batch>) => args[2] && boundMetric && snapshot.catalog.supports.some(s => s.name === 'Muster' && s.context === 'muster') ? contexts(...args) : batch(...args),
  })
}
