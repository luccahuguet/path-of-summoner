import { createEffect, createMemo, createSignal, createUniqueId, For, Show, untrack } from 'solid-js'
import { formatBossPresetResistances, type ResolvedBossPreset } from './boss-presets'
import { formatMapModifiersSummary, mapIncomingDpsMultiplier, mapLifeMultiplier, normalizeMapModifiers, type DamageAssumptions, type MinionUnit } from './minion-budget'
import {
  defaultHoldThresholdSeconds,
  defaultRareKillThresholdSeconds,
  estimateAreaPower,
  evaluateAreaLevel,
  formatAreaSeconds,
  formatHoldingSummaryLine,
  formatPowerHeadline,
  formatPowerLimiter,
  formatRareKillBadge,
  formatRareKillSummaryLine,
  holdThresholdRange,
  rareKillThresholdRange,
  selectCompactAreaLevels,
  summarizeRareKillHorizon,
} from './area-power'
import { monsterTableLevelRange } from './monster-tables'
import { estimateAreaCadence, estimateBossEncounter, formatExpectedHits, formatOverkillPercent } from './cadence-kill-time'

const wholeNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const armourFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export function AreaPowerDrawer(props: {
  units: readonly MinionUnit[]
  assumptions: DamageAssumptions
  extraShield: number
  baseLevel?: number | null
  customTargetArmour?: number | null
  bossPreset?: ResolvedBossPreset | null
  bossArmourSource?: 'boss preset' | 'supplied'
  rareKillThresholdSeconds?: number
  onRareKillThresholdChange?: (value: number) => void
  holdThresholdSeconds?: number
  onHoldThresholdChange?: (value: number) => void
  onInspectedLevelChange?: (level: number) => void
}) {
  const [open, setOpen] = createSignal(false)
  const [localThreshold, setLocalThreshold] = createSignal(defaultRareKillThresholdSeconds)
  const threshold = () => props.rareKillThresholdSeconds ?? localThreshold()
  const [thresholdText, setThresholdText] = createSignal(String(untrack(threshold)))
  const [thresholdHint, setThresholdHint] = createSignal('')
  createEffect(() => {
    const active = threshold()
    const currentText = untrack(thresholdText).trim()
    if (currentText !== '' && Number(currentText) === active) return
    setThresholdText(String(active))
    setThresholdHint('')
  })

  const [localHoldThreshold, setLocalHoldThreshold] = createSignal(defaultHoldThresholdSeconds)
  const holdThreshold = () => props.holdThresholdSeconds ?? localHoldThreshold()
  const [holdThresholdText, setHoldThresholdText] = createSignal(String(untrack(holdThreshold)))
  const [holdThresholdHint, setHoldThresholdHint] = createSignal('')
  createEffect(() => {
    const active = holdThreshold()
    const currentText = untrack(holdThresholdText).trim()
    if (currentText !== '' && Number(currentText) === active) return
    setHoldThresholdText(String(active))
    setHoldThresholdHint('')
  })

  const resolvedBaseLevel = createMemo(() => {
    const raw = props.baseLevel ?? props.assumptions.enemy_level ?? 12
    return Number.isSafeInteger(raw) && raw >= monsterTableLevelRange[0] && raw <= monsterTableLevelRange[1] ? raw : 12
  })
  const customArmour = createMemo(() => (
    typeof props.customTargetArmour === 'number'
    && Number.isFinite(props.customTargetArmour)
    && props.customTargetArmour >= 0
  ) ? props.customTargetArmour : undefined)
  const [inspectedLevel, setInspectedLevel] = createSignal(untrack(resolvedBaseLevel))
  const [levelText, setLevelText] = createSignal(String(untrack(resolvedBaseLevel)))
  createEffect(() => {
    const base = resolvedBaseLevel()
    setInspectedLevel(base)
    setLevelText(String(base))
  })
  createEffect(() => {
    props.onInspectedLevelChange?.(inspectedLevel())
  })

  const thresholdId = createUniqueId()
  const holdThresholdId = createUniqueId()
  const levelId = createUniqueId()
  const sliderId = createUniqueId()

  const activeMapMods = createMemo(() => {
    try { return normalizeMapModifiers(props.assumptions.map_mods) } catch { return undefined }
  })
  const mapModsSummary = createMemo(() => formatMapModifiersSummary(activeMapMods()))
  const mapLifeMult = createMemo(() => mapLifeMultiplier(activeMapMods()))
  const mapIncomingMult = createMemo(() => mapIncomingDpsMultiplier(activeMapMods()))
  const mapHeaderBadge = createMemo(() => {
    const mods = activeMapMods()
    if (!mods) return ''
    const mults: string[] = []
    if (mapLifeMult() > 1) mults.push(`Life ×${oneDecimal.format(mapLifeMult())}`)
    if (mapIncomingMult() > 1) mults.push(`Incoming DPS ×${oneDecimal.format(mapIncomingMult())}`)
    return mults.length ? `Map mods: ${mults.join(' · ')}` : `Map mods: ${mapModsSummary()}`
  })

  const estimate = createMemo(() => {
    if (!open()) return null
    return estimateAreaPower({
      units: props.units,
      assumptions: props.assumptions,
      extraShield: props.extraShield,
      baseLevel: resolvedBaseLevel(),
      rareKillThresholdSeconds: threshold(),
      holdThresholdSeconds: holdThreshold(),
      overrideArmour: customArmour(),
    })
  })

  const summary = createMemo(() => estimate()?.rareKillSummary ?? summarizeRareKillHorizon(
    { units: props.units, assumptions: props.assumptions, extraShield: props.extraShield },
    threshold(),
  ))

  const inspectedRow = createMemo(() => {
    const est = estimate()
    if (!est) return null
    const level = inspectedLevel()
    return est.rows.find(row => row.level === level)
      ?? evaluateAreaLevel(
        {
          units: props.units,
          assumptions: props.assumptions,
          extraShield: props.extraShield,
          overrideArmour: level === est.baseLevel ? customArmour() : undefined,
        },
        level,
        est.availableCapacity,
      )
  })

  const inspectedCadence = createMemo(() => {
    if (!open()) return null
    const level = inspectedLevel()
    return estimateAreaCadence(
      {
        units: props.units,
        assumptions: props.assumptions,
        extraShield: props.extraShield,
        overrideArmour: level === resolvedBaseLevel() ? customArmour() : undefined,
      },
      level,
    )
  })

  const bossEncounter = createMemo(() => {
    const bp = props.bossPreset
    if (!open() || !bp) return null
    return estimateBossEncounter({
      bossPreset: bp,
      units: props.units,
      assumptions: props.assumptions,
      extraShield: props.extraShield,
      armourSource: props.bossArmourSource,
    })
  })

  const tableRows = createMemo(() => {
    const est = estimate()
    if (!est) return []
    const selected = selectCompactAreaLevels(est.minLevel, est.maxLevel, [
      est.baseLevel,
      inspectedLevel(),
      est.rareKillSummary.maxAreaLevel,
      est.holdingSummary.maxAreaLevel,
    ])
    const byLevel = new Map(est.rows.map(row => [row.level, row]))
    return selected.map(level => byLevel.get(level)!).filter(Boolean)
  })

  const handleThresholdInput = (raw: string) => {
    setThresholdText(raw)
    const trimmed = raw.trim()
    if (!trimmed) {
      setThresholdHint(`Enter ${rareKillThresholdRange[0]}–${rareKillThresholdRange[1]} s (using ${threshold()} s)`)
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < rareKillThresholdRange[0] || parsed > rareKillThresholdRange[1]) {
      setThresholdHint(`Use a target from ${rareKillThresholdRange[0]} to ${rareKillThresholdRange[1]} s`)
      return
    }
    setThresholdHint('')
    setLocalThreshold(parsed)
    props.onRareKillThresholdChange?.(parsed)
  }

  const handleHoldThresholdInput = (raw: string) => {
    setHoldThresholdText(raw)
    const trimmed = raw.trim()
    if (!trimmed) {
      setHoldThresholdHint(`Enter ${holdThresholdRange[0]}–${holdThresholdRange[1]} s (using ${holdThreshold()} s)`)
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < holdThresholdRange[0] || parsed > holdThresholdRange[1]) {
      setHoldThresholdHint(`Use a target from ${holdThresholdRange[0]} to ${holdThresholdRange[1]} s`)
      return
    }
    setHoldThresholdHint('')
    setLocalHoldThreshold(parsed)
    props.onHoldThresholdChange?.(parsed)
  }

  const selectLevel = (level: number) => {
    const clamped = Math.min(monsterTableLevelRange[1], Math.max(monsterTableLevelRange[0], Math.round(level)))
    setInspectedLevel(clamped)
    setLevelText(String(clamped))
  }

  const handleLevelInput = (raw: string) => {
    setLevelText(raw)
    const trimmed = raw.trim()
    if (!trimmed) return
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) return
    const clamped = Math.min(monsterTableLevelRange[1], Math.max(monsterTableLevelRange[0], Math.round(parsed)))
    setInspectedLevel(clamped)
  }

  const handleLevelBlur = () => {
    setLevelText(String(inspectedLevel()))
  }

  return (
    <details class="area-power-drawer" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary class="area-power-summary">
        <span class="area-power-title">Area-level kill and hold estimate</span>
        <Show when={props.bossPreset}>{bp => <span class="area-power-boss-badge">{bp().shortName} · L{bp().level}</span>}</Show>
        <Show when={mapHeaderBadge()}>{badge => <span class="area-power-map-badge">{badge()}</span>}</Show>
        <span class="area-power-badge">{formatRareKillBadge(summary())}</span>
      </summary>
      <Show when={open() && estimate()}>{est => (
        <div class="area-power-body">
          <Show when={bossEncounter()}>{boss => (
            <section class="area-power-boss-panel" data-boss-preset={boss().bossPreset.id}>
              <p class="area-power-boss-meta">
                <strong>Endgame boss encounter: {boss().bossPreset.name} (L{boss().bossPreset.level})</strong>
                {' · '}
                {formatBossPresetResistances(boss().effectiveResistances)}
                {' · '}
                Freeze Poise {wholeNumber.format(Math.round(boss().effectiveFreezeThreshold))}
              </p>
              <dl class="area-power-metrics area-power-boss-metrics">
                <div>
                  <dt>Boss kill (continuous / discrete)</dt>
                  <dd>
                    <strong>{formatAreaSeconds(boss().continuousKillSeconds)}</strong>
                    <small>
                      {formatAreaSeconds(boss().cadence.discreteSeconds)} discrete · {formatExpectedHits(boss().cadence.expectedHits)}
                      {boss().cadence.overkillWastePercent !== null ? ` · ${formatOverkillPercent(boss().cadence.overkillWastePercent)} overkill` : ''}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Boss Life & Boss DPS</dt>
                  <dd>
                    <strong>{wholeNumber.format(Math.round(boss().effectiveLife))} Life</strong>
                    <small>
                      {wholeNumber.format(Math.round(boss().singleTargetDps))} Boss DPS
                      {boss().mapLifeMultiplier > 1 ? ` · ×${oneDecimal.format(boss().mapLifeMultiplier)} map Life` : ''}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Boss Armour & Armour Break</dt>
                  <dd>
                    <strong>{armourFormat.format(boss().effectiveArmour)} Armour</strong>
                    <small>
                      {boss().armourBreak.armourBreakPerSecond > 0 && boss().armourBreak.timeToFullBreakSeconds !== null
                        ? `Breaks in ${oneDecimal.format(boss().armourBreak.timeToFullBreakSeconds!)}s (${Math.round(boss().armourBreak.uptime * 100)}% uptime)`
                        : boss().armourSource === 'supplied'
                          ? 'Custom Target armour'
                          : `+${boss().bossPreset.armourBonusPct}% MonsterTypes Armour`}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Boss hold (low-confidence)</dt>
                  <dd>
                    <strong>{boss().availableCapacity > 0 ? formatAreaSeconds(boss().bossHoldSeconds) : '0s'}</strong>
                    <small>
                      {boss().availableCapacity > 0
                        ? `vs ${oneDecimal.format(boss().baselineBossDps)}/s baseline (0.65× × ${boss().bossPreset.damageMultiplierPct}%${boss().mapIncomingDpsMultiplier > 1 ? ` × ${oneDecimal.format(boss().mapIncomingDpsMultiplier)} map` : ''})`
                        : 'No available targetable minion pool'}
                    </small>
                  </dd>
                </div>
              </dl>
              <p class="area-power-boss-note">
                {boss().bossPreset.sourceNote} {boss().bossPreset.unmodeledNote}
              </p>
            </section>
          )}</Show>
          <Show when={mapModsSummary()}>{summaryText => (
            <p class="area-power-map-banner">
              <strong>Active map modifiers:</strong> {summaryText()} · Life ×{oneDecimal.format(est().mapLifeMultiplier)} · Incoming monster DPS ×{oneDecimal.format(est().mapIncomingDpsMultiplier)}
            </p>
          )}</Show>
          <p class="area-power-scope">
            <strong>Offence and minion-pool estimate only</strong> — not a survival verdict. The level table uses continuous average DPS while the inspected level also compares discrete-hit cadence and overkill, updating monster Life, Armour and single-attacker baseline DPS by area level while keeping your active enemy resistances (Cold {est().resistances.cold}% · Fire {est().resistances.fire}% · Lightning {est().resistances.lightning}% · Chaos {est().resistances.chaos}%). Generic Unique uses the 29× rarity Life multiplier while real bosses and bespoke boss skills vary widely. Excludes player defences, minion resistances, monster variety multipliers, multi-attacker packs and AoE, Cleric heals and revives, aggro, body-blocking, unmodeled map mods and player damage.
          </p>
          <p class="area-power-summary-line">
            <strong>{formatPowerHeadline(est().powerLevel)} ({formatPowerLimiter(est().powerLevel)})</strong>
            {' · '}
            <span>{formatRareKillSummaryLine(est().rareKillSummary)}</span>
            <Show when={est().rareKillSummary.maxAreaLevel !== null}>
              <span class="area-power-summary-meta">
                {' '}(At L{est().rareKillSummary.maxAreaLevel}: Rare {formatAreaSeconds(est().rareKillSummary.rareKillSecondsAtMax)} · baseline hold {est().availableCapacity > 0 ? formatAreaSeconds(est().rareKillSummary.baselineHoldSecondsAtMax) : '0s (no available minion pool)'})
              </span>
            </Show>
            {' · '}
            <span>{formatHoldingSummaryLine(est().holdingSummary)}</span>
          </p>
          <div class="area-power-controls">
            <label class="area-power-field" for={thresholdId}>
              <span>Rare kill-time target (s)</span>
              <input
                id={thresholdId}
                name="area-power-threshold"
                type="number"
                min={rareKillThresholdRange[0]}
                max={rareKillThresholdRange[1]}
                step="0.5"
                value={thresholdText()}
                onInput={event => handleThresholdInput(event.currentTarget.value)}
              />
              <Show when={thresholdHint()}>
                <small class="area-power-hint">{thresholdHint()}</small>
              </Show>
            </label>
            <label class="area-power-field" for={holdThresholdId}>
              <span>Minion hold target (s)</span>
              <input
                id={holdThresholdId}
                name="area-power-hold-threshold"
                type="number"
                min={holdThresholdRange[0]}
                max={holdThresholdRange[1]}
                step="1"
                value={holdThresholdText()}
                onInput={event => handleHoldThresholdInput(event.currentTarget.value)}
              />
              <Show when={holdThresholdHint()}>
                <small class="area-power-hint">{holdThresholdHint()}</small>
              </Show>
            </label>
            <div class="area-power-field area-power-level-field">
              <label for={levelId}>Inspect area level ({monsterTableLevelRange[0]}–{monsterTableLevelRange[1]})</label>
              <div class="area-power-level-inputs">
                <input
                  id={sliderId}
                  name="area-power-level-slider"
                  type="range"
                  min={monsterTableLevelRange[0]}
                  max={monsterTableLevelRange[1]}
                  step="1"
                  aria-label="Inspect area level slider"
                  value={inspectedLevel()}
                  onInput={event => selectLevel(Number(event.currentTarget.value))}
                />
                <input
                  id={levelId}
                  name="area-power-level"
                  type="number"
                  min={monsterTableLevelRange[0]}
                  max={monsterTableLevelRange[1]}
                  step="1"
                  value={levelText()}
                  onInput={event => handleLevelInput(event.currentTarget.value)}
                  onBlur={handleLevelBlur}
                />
              </div>
            </div>
          </div>
          <Show when={inspectedRow()}>{row => (
            <div class="area-power-inspected">
              <p class="area-power-inspected-meta">
                <strong>Area level {row().level}</strong>
                {' · '}
                {row().armourSource === 'override'
                  ? `Custom Target armour ${armourFormat.format(row().enemyArmour)} (active level)`
                  : customArmour() !== undefined
                    ? `Armour ${armourFormat.format(row().enemyArmour)} (table Armour for this area level)`
                    : `Armour ${armourFormat.format(row().enemyArmour)}`}
                {' · '}Single-target DPS at this level {wholeNumber.format(row().singleTargetDps)} · Pool {wholeNumber.format(row().availableCapacity)} vs {oneDecimal.format(row().baselineMonsterDps)}/s baseline attacker
              </p>
              <Show when={customArmour() !== undefined}>
                <p class="area-power-armour-note">
                  {row().armourSource === 'override'
                    ? `Using your custom Target armour (${armourFormat.format(customArmour()!)}) on active level L${est().baseLevel} to match Boss DPS. Other area levels and the L1–85 Rare summary use table Armour.`
                    : `Using table Armour for this area level. Your custom Target armour (${armourFormat.format(customArmour()!)}) applies only to active level L${est().baseLevel}.`}
                </p>
              </Show>
              <dl class="area-power-metrics">
                <div>
                  <dt>Normal (1×)</dt>
                  <dd><strong>{formatAreaSeconds(row().killSeconds.normal)}</strong><small>{wholeNumber.format(row().monsterLife.normal)} Life</small></dd>
                </div>
                <div>
                  <dt>Magic (2.48×)</dt>
                  <dd><strong>{formatAreaSeconds(row().killSeconds.magic)}</strong><small>{wholeNumber.format(Math.round(row().monsterLife.magic))} Life</small></dd>
                </div>
                <div>
                  <dt>Rare (8×)</dt>
                  <dd><strong>{formatAreaSeconds(row().killSeconds.rare)}</strong><small>{wholeNumber.format(row().monsterLife.rare)} Life</small></dd>
                </div>
                <div>
                  <dt>Generic Unique (29×)</dt>
                  <dd><strong>{formatAreaSeconds(row().killSeconds.unique)}</strong><small>{wholeNumber.format(row().monsterLife.unique)} Life · bosses vary</small></dd>
                </div>
                <div>
                  <dt>Baseline minion hold</dt>
                  <dd><strong>{row().availableCapacity > 0 ? formatAreaSeconds(row().baselineHoldSeconds) : '0s'}</strong><small>{row().availableCapacity > 0 ? `vs 1× attacker (${oneDecimal.format(row().baselineMonsterDps)} DPS)` : 'No available targetable minion pool'}</small></dd>
                </div>
              </dl>
              <Show when={inspectedCadence()}>{cadence => {
                const normal = () => cadence().byRarity.normal
                const magic = () => cadence().byRarity.magic
                const rare = () => cadence().byRarity.rare
                const unique = () => cadence().byRarity.unique
                const firstHitText = () => {
                  const delay = normal().firstHitDelaySeconds
                  if (delay === null) return 'No modeled damage'
                  if (cadence().totalHitRate <= 0) return 'Continuous Poison DoT only'
                  return `Expected first-hit wait ${formatAreaSeconds(delay)}`
                }
                const cadenceCards = () => [
                  { label: 'Normal (1×)', data: normal() },
                  { label: 'Magic (2.48×)', data: magic() },
                  { label: 'Rare (8×)', data: rare() },
                  { label: 'Generic Unique (29×)', data: unique() },
                ]
                return (
                  <div class="area-power-cadence">
                    <p class="area-power-cadence-meta">
                      <strong>Discrete-hit cadence and overkill</strong> · {firstHitText()}
                      <Show when={cadence().poisonDps > 0}>
                        <span> · Poison {oneDecimal.format(cadence().poisonDps)} DPS</span>
                      </Show>
                    </p>
                    <dl class="area-power-cadence-grid">
                      <For each={cadenceCards()}>{item => (
                        <div>
                          <dt>{item.label}</dt>
                          <dd>
                            <strong>{formatAreaSeconds(item.data.discreteSeconds)} discrete</strong>
                            <small>{formatAreaSeconds(item.data.continuousSeconds)} continuous</small>
                            <small>
                              {item.data.discreteSeconds === null
                                ? '0 eff DPS'
                                : `${wholeNumber.format(Math.round(item.data.effectiveDpsAfterOverkill))} eff DPS · ${formatOverkillPercent(item.data.overkillWastePercent)} overkill`}
                            </small>
                            <small>
                              {item.data.expectedHits === null
                                ? 'No hits'
                                : `${formatExpectedHits(item.data.expectedHits)}${item.data.cadenceEfficiency === null ? '' : ` · ${Math.round(item.data.cadenceEfficiency * 100)}% cadence efficiency`}`}
                            </small>
                          </dd>
                        </div>
                      )}</For>
                    </dl>
                    <p class="area-power-cadence-note">
                      Modeling assumption: merges multi-minion hits into one rate-weighted periodic stream (which can differ from independent per-minion timelines when mixing slow heavy hits with fast small hits), uses a half-interval first-hit wait (optimistic vs N/(N+1) for N independent random-phase streams), rolls uniformly across each mitigated hit range, starts continuous Poison DoT at the first hit without discrete overkill, and models single-target focus (pack AI focus-splitting across multiple monsters is unmodeled). Average DPS remains the default ranking basis.
                    </p>
                  </div>
                )
              }}</Show>
            </div>
          )}</Show>
          <div class="area-power-table-wrap">
            <table class="area-power-table">
              <thead>
                <tr>
                  <th scope="col">Lv</th>
                  <th scope="col">Normal</th>
                  <th scope="col">Magic</th>
                  <th scope="col">Rare</th>
                  <th scope="col">Unique*</th>
                  <th scope="col">Hold</th>
                </tr>
              </thead>
              <tbody>
                <For each={tableRows()}>{row => {
                  const isActive = () => row.level === est().baseLevel
                  const isInspected = () => row.level === inspectedLevel()
                  const isMax = () => row.level === est().rareKillSummary.maxAreaLevel
                  return (
                    <tr
                      classList={{
                        'is-active-level': isActive(),
                        'is-inspected-level': isInspected(),
                        'is-max-level': isMax(),
                      }}
                      onClick={() => selectLevel(row.level)}
                    >
                      <th scope="row">L{row.level}</th>
                      <td>{formatAreaSeconds(row.killSeconds.normal, true)}</td>
                      <td>{formatAreaSeconds(row.killSeconds.magic, true)}</td>
                      <td>{formatAreaSeconds(row.killSeconds.rare, true)}</td>
                      <td>{formatAreaSeconds(row.killSeconds.unique, true)}</td>
                      <td>{row.availableCapacity > 0 ? formatAreaSeconds(row.baselineHoldSeconds, true) : '0s'}</td>
                    </tr>
                  )
                }}</For>
              </tbody>
            </table>
          </div>
          <p class="area-power-footnote">
            * Generic Unique uses 29× Normal monster Life before per-boss variety multipliers. Baseline hold divides targetable Available minion pool by 1× single Normal attacker DPS. Click any row to inspect that level.
            <Show when={customArmour() !== undefined}>
              {' '}Active row L{est().baseLevel} uses custom Target armour ({armourFormat.format(customArmour()!)}) while other rows use table Armour.
            </Show>
          </p>
        </div>
      )}</Show>
    </details>
  )
}
