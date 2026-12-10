import { compareMinionOptions } from './minion-comparison.ts'
import type { ComparisonProgress, MinionComparisonOptions, MinionComparisonResearch } from './minion-comparison.ts'
import type { PlanningJournal } from './minion-planning.ts'

export type ComparisonRequest = { journal: PlanningJournal; research: MinionComparisonResearch; options: MinionComparisonOptions }
export type ComparisonResponse = { progress: ComparisonProgress } | { result: ReturnType<typeof compareMinionOptions> } | { error: string }

self.onmessage = ({ data }: MessageEvent<ComparisonRequest>) => {
  try {
    self.postMessage({ result: compareMinionOptions(data.journal, data.research, data.options, progress => {
      self.postMessage({ progress } satisfies ComparisonResponse)
    }) } satisfies ComparisonResponse)
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'The comparison could not be calculated.' } satisfies ComparisonResponse)
  }
}
