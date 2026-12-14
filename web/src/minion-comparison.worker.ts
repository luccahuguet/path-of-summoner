import { compareMinionOptions } from './minion-comparison.ts'
import type { ComparisonProgress, MinionComparisonCase, MinionComparisonOptions, MinionComparisonResearch } from './minion-comparison.ts'
import type { PlanningJournal } from './minion-planning.ts'

export type CompareRequest = {
  kind?: 'compare'
  journal: PlanningJournal
  research: MinionComparisonResearch
  options: MinionComparisonOptions
  requestId?: number
}

export type StabilityRequest = {
  kind: 'stability'
  journal: PlanningJournal
  research: MinionComparisonResearch
  options: MinionComparisonOptions
  cases: MinionComparisonCase[]
  requestId?: number
}

export type ComparisonRequest = CompareRequest | StabilityRequest

export type StabilityPresetResult = {
  caseKey: MinionComparisonCase
  result: ReturnType<typeof compareMinionOptions>
}

export type ComparisonResponse =
  | { progress: ComparisonProgress; requestId?: number }
  | { result: ReturnType<typeof compareMinionOptions>; requestId?: number }
  | { stability: StabilityPresetResult[]; requestId?: number }
  | { error: string; requestId?: number; kind?: 'compare' | 'stability' }

self.onmessage = ({ data }: MessageEvent<ComparisonRequest>) => {
  const id = data.requestId === undefined ? {} : { requestId: data.requestId }
  if (data.kind === 'stability') {
    try {
      const stability: StabilityPresetResult[] = data.cases.map(caseKey => ({
        caseKey,
        result: compareMinionOptions(data.journal, data.research, {
          ...data.options,
          case: caseKey,
          includeSupportVariants: false,
        }),
      }))
      self.postMessage({ ...id, stability } satisfies ComparisonResponse)
    } catch (error) {
      self.postMessage({
        ...id,
        kind: 'stability',
        error: error instanceof Error ? error.message : 'Preset stability could not be calculated.',
      } satisfies ComparisonResponse)
    }
    return
  }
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
      kind: 'compare',
      error: error instanceof Error ? error.message : 'The comparison could not be calculated.',
    } satisfies ComparisonResponse)
  }
}
