import { createSignal, For } from 'solid-js'
import BrandMark from './BrandMark'
import { minions } from './data'
import { defaultRankingObjective, type DamageMetric, type RankingObjective } from './minion-budget'
import type { MinionComparisonCase } from './minion-comparison'
import GeneratedMinions from './GeneratedMinions'
import { decodeShareUrl, publicDefaultBudget, publicDefaultLevels } from './share-url'

export default function MinionOptions(props: { compareFeedbackMinMs?: number; issuesUrl?: string | null } = {}) {
  // A shared link sets the starting setup before the first search runs.
  const share = decodeShareUrl(globalThis.location?.search ?? '', minions)
  const [metric, setMetric] = createSignal<DamageMetric>(share.state?.metric ?? 'averageDps')
  const [objective, setObjective] = createSignal<RankingObjective>(share.state?.objective ?? defaultRankingObjective)
  const [scenario, setScenario] = createSignal<MinionComparisonCase>(share.state?.case ?? 'default')
  return (
    <div class="minion-options">
      <div class="intro">
        <BrandMark class="hero-brand-mark" />
        <div class="hero-copy">
          <p class="patch-badge">
            Updated for 1.0.0 game data. Spectre scaling is an estimate, Vaal Guard, Plague Harvester and Forgotten Stag Spirit use 1.0 creator observations, and other Spectre costs are pre-1.0.
          </p>
          <h1>Minion setup optimizer</h1>
          <p class="lede">Enter your Spirit and the minion gems you have. Summoner of Exile ranks the strongest minion lineups for that Spirit by damage, durability, and Freeze.</p>
          <p class="lede-example">{`Example: with ${publicDefaultBudget.spirit} Spirit at gem level ${publicDefaultLevels.effective_level}, it compares Frost Mages, Arsonists, Snipers, and supports to find your highest-scoring setup.`}</p>
        </div>
      </div>

      <section class="army-comparison" aria-label="Minion setup calculator">
        <GeneratedMinions metric={metric()} objective={objective()} case={scenario()} onMetricChange={setMetric} onObjectiveChange={setObjective} onCaseChange={setScenario} share={share} forceStepsOpen={Boolean(share.state)} compareFeedbackMinMs={props.compareFeedbackMinMs} issuesUrl={props.issuesUrl} />
      </section>

      <section class="assumptions-panel" aria-labelledby="assumptions-title">
        <div class="assumptions-heading">
          <div>
            <p class="eyebrow">Patch {minions.planning_catalog.source.game_patch} · Checked {minions.checked_on}</p>
            <h2 id="assumptions-title">Honest assumptions & model limits</h2>
          </div>
        </div>
        <ul class="assumptions-summary">
          <li><strong>Automatic attacks only</strong> — triggered command skills (Gas Arrow, Explosive Demise, Death Storm, Enrage, Shattering Roar, Instability) are not scored, and Skeletal Frost Mage's Ice Armour is off by default (opt-in Durability only in Advanced assumptions).</li>
          <li><strong>Spectre estimates</strong> — Bind Spectre spell and attack scaling remain 1.0 estimates pending live verification. Vaal Guard (32), Plague Harvester (60) and Forgotten Stag (65) use GhazzyTV 1.0 creator observations (base vs build-reduced unknown), while other Spectre Spirit costs still use PoB2's pre-1.0 formula.</li>
          <li><strong>Partial profiles</strong> — Brute stun payoff, Cleric healing and revival, Reaver intrinsic Rage speed, Wolf Leap Slam and Rhoa riding are unmodeled, so those minions are undervalued here.</li>
          <For each={minions.planning_catalog.skills.filter(skill => skill.disabled_reason)}>{skill => <li>{skill.disabled_reason}.</li>}</For>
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
