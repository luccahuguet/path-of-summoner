import { createSignal, For } from 'solid-js'
import { minions } from './data'
import { defaultRankingObjective, type DamageMetric, type RankingObjective } from './minion-budget'
import type { MinionComparisonCase } from './minion-comparison'
import GeneratedMinions, { automaticAttacksScopeNote } from './GeneratedMinions'
import { decodeShareUrl } from './share-url'

export default function MinionOptions() {
  // A shared link sets the starting setup before the first search runs.
  const share = decodeShareUrl(globalThis.location?.search ?? '', minions)
  const [metric, setMetric] = createSignal<DamageMetric>(share.state?.metric ?? 'averageDps')
  const [objective, setObjective] = createSignal<RankingObjective>(share.state?.objective ?? defaultRankingObjective)
  const [scenario, setScenario] = createSignal<MinionComparisonCase>(share.state?.case ?? 'default')
  return (
    <div class="minion-options">
      <div class="intro">
        <div>
          <p class="patch-badge" aria-label="Patch data provenance">
            <span>Patch {minions.planning_catalog.source.game_patch}</span>
            <span class="patch-badge-sep" aria-hidden="true">·</span>
            <span>Checked {minions.checked_on}</span>
          </p>
          <h1>Minion setup optimizer</h1>
          <p class="lede">Path of Summoner finds the best minion and companion lineups for your Spirit budget using level-scaled, sourced costs.</p>
          <p class="scope-note">{automaticAttacksScopeNote}</p>
        </div>
      </div>

      <section class="army-comparison" aria-label="Minion setup calculator">
        <GeneratedMinions metric={metric()} objective={objective()} case={scenario()} onMetricChange={setMetric} onObjectiveChange={setObjective} onCaseChange={setScenario} share={share} forceStepsOpen={Boolean(share.state)} />
      </section>

      <section class="assumptions-panel" aria-labelledby="assumptions-title">
        <div class="assumptions-heading">
          <div>
            <p class="eyebrow">Patch {minions.planning_catalog.source.game_patch} · Checked {minions.checked_on}</p>
            <h2 id="assumptions-title">Honest assumptions & model limits</h2>
          </div>
        </div>
        <ul class="assumptions-summary">
          <li><strong>Automatic attacks only</strong> — triggered command skills (Gas Arrow, Explosive Demise, Ice Armour, Death Storm, Enrage, Shattering Roar, Instability) are not scored.</li>
          <li><strong>Spectre estimates</strong> — Bind Spectre spell damage is a 1.0 estimate and default Spirit costs are pre-1.0 until 1.0 species data is extracted.</li>
          <li><strong>Partial profiles</strong> — Brute stun payoff, Cleric healing and revival, Reaver Rage, Wolf Leap Slam and Rhoa riding are unmodeled, so those minions are undervalued here.</li>
        </ul>
        <details class="assumptions-full">
          <summary>All {minions.planning_catalog.limits.length} model limits and data notes</summary>
          <ul class="assumptions-list">
            <For each={minions.planning_catalog.limits}>{(limit) => <li>{limit}</li>}</For>
          </ul>
        </details>
      </section>

      <section class="minion-research" aria-label="Reasoning and sources">
        <details class="list-section">
          <summary class="list-heading"><h3>How scores work</h3></summary>
          <div class="research-copy"><p>{minions.score_note}</p><p>{minions.coverage_note}</p></div>
        </details>
        <details class="list-section">
          <summary class="list-heading"><div><p class="eyebrow">Checked {minions.checked_on}</p><h3>Sources & assumptions</h3></div></summary>
          <div class="research-copy"><p>{minions.context}</p><p>{minions.budget_note}</p><p>{minions.damage_note}</p></div>
          <ul class="minion-sources"><For each={minions.sources}>{(source) => <li><a href={source.url} target="_blank" rel="noopener noreferrer">{source.label} ↗</a></li>}</For></ul>
        </details>
      </section>
    </div>
  )
}
