import { createSignal, For, Show } from 'solid-js'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections, traceSourceKey, type TraceCandidate, type TraceContext, type TraceSection, type TraceSource } from './minion-trace'

export type LineupIssueUrl = (lineup: string, trace: readonly string[]) => string | null
const kindSlugs: Record<TraceSource['kind'], string> = { Imported: 'imported', '1.0 note': 'patch-note', 'Your input': 'input', Assumption: 'assumption' }

// Collapsed by default. The trace is computed only when opened, from the same functions that scored the lineup.
export function CalculationTrace(props: { context: TraceContext; candidate: TraceCandidate; rank: number; code: string; issueUrl?: LineupIssueUrl }) {
  const [open, setOpen] = createSignal(false)
  return <details class="calculation-trace" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Calculation trace</summary>
    <Show when={open()}><TraceBody {...props} /></Show>
  </details>
}

export function TraceBody(props: { context: TraceContext; candidate: TraceCandidate; rank: number; code: string; issueUrl?: LineupIssueUrl }) {
  const trace = traceLineup(props.context, props.candidate)
  const sections = traceSections(props.context, props.candidate, trace)
  const sources = collectTraceSources(sections)
  const numbers = new Map(sources.map(entry => [entry.key, entry.index]))
  const compact = compactTraceLines(props.context, props.candidate, props.rank, props.code, trace)
  // Reactive, so the prefilled browser viewport follows resizes while the trace is open.
  const href = () => props.issueUrl?.(`#${props.rank} (${props.code})`, compact) ?? null
  return <div class="trace-body">
    <p class="army-score-note">Each step comes from the code that scored this lineup. Tags show where an input comes from: Imported (pinned game data), 1.0 note (official patch notes), Your input, or Assumption. Numbers are rounded for display. Ranking uses full precision.</p>
    <For each={sections}>{section => <TraceSectionView section={section} numbers={numbers} />}</For>
    <details class="trace-section trace-source-list">
      <summary><span>Sources and assumptions</span></summary>
      <ol>
        <For each={sources}>{({ index, source }) => <li value={index}>
          <span class="trace-tag" data-kind={kindSlugs[source.kind]}>{source.kind}</span> <strong>{source.title}</strong> · {source.patch} · {source.confidence} confidence · <Show when={/^https:\/\//.test(source.source)} fallback={source.source}><a href={source.source} target="_blank" rel="noopener noreferrer">Source ↗</a></Show>
          <small>{source.note}</small>
        </li>}</For>
      </ol>
    </details>
    <Show when={href()}>{link => <p class="trace-issue"><a class="trace-issue-link" href={link()} target="_blank" rel="noopener noreferrer">Report a wrong step in this lineup</a></p>}</Show>
  </div>
}

function TraceSectionView(props: { section: TraceSection; numbers: Map<string, number> }) {
  return <details class="trace-section">
    <summary><span>{props.section.title}</span><Show when={props.section.summary}>{summary => <small>{summary()}</small>}</Show></summary>
    <Show when={props.section.lines.length}>
      <dl class="trace-lines"><For each={props.section.lines}>{line => <div class="trace-line">
        <dt>{line.label}</dt>
        <dd><span class="trace-value">{line.value}</span><For each={line.sources ?? []}>{source => <span class="trace-tag" data-kind={kindSlugs[source.kind]} title={`${source.title} · ${source.patch} · ${source.confidence} confidence. ${source.note}`}>{source.kind} {props.numbers.get(traceSourceKey(source))}</span>}</For></dd>
      </div>}</For></dl>
    </Show>
    <For each={props.section.sections ?? []}>{child => <TraceSectionView section={child} numbers={props.numbers} />}</For>
  </details>
}
