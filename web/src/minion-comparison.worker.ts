import { compareMinionOptions } from './minion-comparison.ts'
import type { ComparisonProgress, MinionComparisonOptions, MinionComparisonResearch } from './minion-comparison.ts'
import type { PlanningJournal } from './minion-planning.ts'

export type ComparisonRequest = {
  journal: PlanningJournal
  research: MinionComparisonResearch
  options: MinionComparisonOptions
  requestId?: number
}
export type ComparisonResponse =
  | { progress: ComparisonProgress; requestId?: number }
  | { result: ReturnType<typeof compareMinionOptions>; requestId?: number }
  | { error: string; requestId?: number }

self.onmessage = ({ data }: MessageEvent<ComparisonRequest>) => {
  const id = data.requestId === undefined ? {} : { requestId: data.requestId }
  try {
    self.postMessage({
      ...id,
      result: compareMinionOptions(data.journal, data.research, data.options, progress => {
        self.postMessage({ ...id, progress } satisfies ComparisonResponse)
      }),
    } satisfies ComparisonResponse)
  } catch (error) {
    self.postMessage({
      ...id,
      error: error instanceof Error ? error.message : 'The comparison could not be calculated.',
    } satisfies ComparisonResponse)
  }
}
