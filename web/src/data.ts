import { parse } from 'yaml'
import type { AssumptionEvidence, ArmyScenario, DamageAssumptions } from './minion-budget'
import type { PlanningCatalog } from './minion-planning'
import minionsRaw from '../../data/minions.yml?raw'

export const minions = parse(minionsRaw) as {
  planning_catalog: PlanningCatalog
  checked_on: string
  context: string
  score_note: string
  coverage_note: string
  budget_note: string
  damage_assumptions: DamageAssumptions
  conservative_scenario: ArmyScenario
  reduced_uptime_scenario: ArmyScenario
  ranged_downtime_scenario: ArmyScenario
  equal_uptime_scenario: ArmyScenario
  assumption_evidence: Record<string, AssumptionEvidence>
  model_assumptions: Record<string, AssumptionEvidence & { value: unknown }>
  damage_note: string
  sources: { label: string; url: string }[]
}
