import { bossPresetProvenanceNote, formatBossPresetSummary, type ResolvedBossPreset } from './boss-presets.ts'
import { armyIceArmourMultiplier, armyShockMultiplier, ascendancyClassLabels, ascendancyProvenanceNoteFor, ascendancyTreePatch, ascendancyTreeSourceUrl, calculateArmyArmourBreak, calculateArmyMetrics, calculateFreezeControl, campaignTarget, corrosionArmourBreakPercent, defaultArmourBreakHorizonSeconds, defaultRageMode, effectiveElementalHitResistance, effectiveGemLevelWithSupports, effectiveMapElementalResistance, formatAscendancyScoredSummary, formatMapModifiersSummary, formatSceptreMods, freezeDamageScale, fullyBrokenArmourDurationSeconds, fullyBrokenArmourPhysicalDamageTakenIncrease, getAscendancyMeta, hasMinionMastery, iceArmourHitDamageReduction, infernalistNodes, lichNodes, mapIncomingDpsMultiplier, mapLifeMultiplier, mapModifiersProvenanceNote, maxEffectiveGemLevel, monsterBaseMaxResistancePercent, normalizeMapModifiers, pobUnholyMightSourceUrl, poisonMaxStacks, rankingObjectiveWeights, resolveEffectiveMapModifiers, sceptreModSourceUrl, scoreArmyMetrics, shockDamageTaken, spectreProfiles, summarizeArmyHits, uniquePoiseMultiplier, unscoredAscendancyNotes, type ArmyScoreReference, type ArmyTrace, type AscendancyClass, type DamageAssumptions, type DamageMetric, type HitComponent, type HitRange, type PoolTrace, type RageHitTrace, type RankingObjective, type TypedHit, type UnholyMightTrace } from './minion-budget.ts'
import { ravenousSwarmCoverageWarning } from './minion-delivery.ts'
import { contributionInputs, metricsFor, type MinionCandidate } from './minion-search.ts'
import { appliesReservation, reservationEfficiency, reservationScopeLabels, type PlanningSnapshot } from './minion-planning.ts'

// Calculation trace for one ranked lineup. Every number comes from the scoring functions themselves:
// calculateArmyMetrics records its intermediate values, metricsFor scales per-summon contributions exactly
// as the search does, and calculateFreezeControl / scoreArmyMetrics produce the Freeze and Fit values.

export type TraceSourceKind = 'Imported' | '1.0 note' | 'Your input' | 'Assumption'
export interface TraceSource { kind: TraceSourceKind; title: string; source: string; patch: string; confidence: string; note: string }
export interface TraceLine { label: string; value: string; sources?: TraceSource[] }
export interface TraceSection { title: string; summary?: string; lines: TraceLine[]; sections?: TraceSection[] }
export interface TraceContext {
  snapshot: Pick<PlanningSnapshot, 'catalog' | 'groups'> & { resources?: Partial<Pick<PlanningSnapshot['resources'], 'disciplineLevel' | 'extraShield' | 'sceptreMods' | 'ascendancy' | 'mapMods' | 'reservationModifiers'>> }
  assumptions: DamageAssumptions
  reference: ArmyScoreReference
  metric: DamageMetric
  objective?: RankingObjective
  target?: { name: string; level: number | null; levelSource: string; armourSource: string; bossPreset?: ResolvedBossPreset | null }
}
export type TraceCandidate = Pick<MinionCandidate, 'allocations' | 'units' | 'assumptions'>
type Metrics = ReturnType<typeof calculateArmyMetrics>

export function traceLineup(context: TraceContext, candidate: TraceCandidate) {
  const sceptreMods = context.assumptions.sceptre_mods ?? context.snapshot.resources?.sceptreMods ?? undefined
  const ascendancy = context.assumptions.ascendancy ?? context.snapshot.resources?.ascendancy?.config ?? undefined
  const mapMods = resolveEffectiveMapModifiers(context.assumptions, context.snapshot.resources?.mapMods)
  const needsMapModSync = mapMods === undefined
    ? context.assumptions.map_mods !== undefined
    : context.assumptions.map_mods !== mapMods
  const baseAssumptions = (sceptreMods && context.assumptions.sceptre_mods === undefined)
    || (ascendancy && context.assumptions.ascendancy === undefined)
    || needsMapModSync
    ? {
        ...context.assumptions,
        ...(sceptreMods && context.assumptions.sceptre_mods === undefined ? { sceptre_mods: sceptreMods } : {}),
        ...(ascendancy && context.assumptions.ascendancy === undefined ? { ascendancy } : {}),
        ...(mapMods ? { map_mods: mapMods } : {}),
      }
    : context.assumptions
  const assumptions = mapMods === undefined && baseAssumptions.map_mods !== undefined
    ? (({ map_mods: _removed, ...rest }) => rest)(baseAssumptions)
    : baseAssumptions
  const extraShield = context.snapshot.resources?.extraShield ?? 0
  const armourBreak = calculateArmyArmourBreak(candidate.units, 1, assumptions, {})
  const appliedArmourBreakUptime = armourBreak.active ? armourBreak.uptime : 0
  const units = candidate.units.map((unit, index) => {
    const sink: ArmyTrace = { hits: [], pools: [] }
    // Same arguments the search caches per summon (count 1, Shock applied later at army level).
    const contribution: Metrics = calculateArmyMetrics(...contributionInputs(unit, assumptions, extraShield, appliedArmourBreakUptime), sink, appliedArmourBreakUptime)
    return {
      unit, group: candidate.allocations[index]?.group ?? '', contribution,
      scaled: metricsFor([contribution], [unit.count], 1),
      hits: sink.hits.map(hit => ({ hit, damage: summarizeArmyHits([hit]), freeze: summarizeArmyHits([hit], 'mitigated', true) })),
      pool: sink.pools[0] as PoolTrace | undefined,
    }
  })
  const contributions = units.map(u => u.contribution), counts = candidate.units.map(u => u.count)
  const shock = armyShockMultiplier(candidate.units, assumptions)
  const iceArmour = armyIceArmourMultiplier(candidate.units, assumptions)
  const beforeShock = metricsFor(contributions, counts, 1, 1)
  const metrics = metricsFor(contributions, counts, shock, iceArmour)
  const freeze = calculateFreezeControl(metrics, assumptions)
  const scores = scoreArmyMetrics(metrics, context.reference, context.metric, assumptions, context.objective)
  return { units, shock, iceArmour, armourBreak, beforeShock, metrics, freeze, scores }
}
export type LineupTrace = ReturnType<typeof traceLineup>

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const fine = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const tiny = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 })
export const traceNumber = (value: number) => !Number.isFinite(value) ? String(value) : Math.abs(value) >= 100 ? whole.format(value) : Math.abs(value) >= 1 ? fine.format(value) : tiny.format(value)
const factor = (value: number) => `×${tiny.format(value)}`
const pct = (value: number) => `${fine.format(100 * value)}%`
type DamageType = keyof TypedHit
const typeLabels: Record<DamageType, string> = { physical: 'Physical', cold: 'Cold', fire: 'Fire', lightning: 'Lightning', chaos: 'Chaos' }
const span = (range: HitRange) => range[0] === range[1] ? traceNumber(range[0]) : `${traceNumber(range[0])}–${traceNumber(range[1])}`
const presentTypes = (hit: TypedHit) => (Object.keys(typeLabels) as DamageType[]).filter(type => { const range = hit[type]; return range !== undefined && (range[0] > 0 || range[1] > 0) })
const hitText = (hit: TypedHit) => {
  const parts = presentTypes(hit).map(type => `${typeLabels[type]} ${span(hit[type]!)}`)
  return parts.length ? parts.join(' · ') : '0'
}
const mean = (range: HitRange | undefined) => range === undefined ? 0 : (range[0] + range[1]) / 2
const average = (hit: TypedHit) => Object.values(hit).reduce((sum: number, range) => sum + mean(range), 0)
const known = (sources: (TraceSource | undefined)[]) => sources.filter((source): source is TraceSource => source !== undefined)
const metricLabels: Record<DamageMetric, string> = { averageDps: 'Boss/pack average', singleTarget: 'Boss', multipleMobs: 'Pack' }
const supportFiles: Record<string, string> = { strength: 'sup_str', dexterity: 'sup_dex', intelligence: 'sup_int' }
const patchNotes = 'https://pathofexile2.com/community/post/683'
const uptimeTitles: Record<string, string> = { warrior_attack_uptime: 'Melee uptime', ranged_firing_uptime: 'Ranged uptime', lightning_firing_uptime: 'Lightning Wraith firing uptime' }

// Provenance for trace inputs. Candidate assumptions and model evidence come from data/minions.yml, never new claims.
function traceSources(context: TraceContext, candidate: TraceCandidate) {
  const { catalog } = context.snapshot
  const patch = catalog.source.game_patch
  const entries = new Map(candidate.assumptions.map(entry => [entry.scope, entry]))
  const classify = (scope: string, entry: { source: string; confidence: string }): TraceSourceKind =>
    /override|caller-supplied/i.test(entry.source) ? 'Your input'
      : scope.endsWith('.damageMultiplier') && entry.confidence !== 'low' ? '1.0 note'
      : entry.confidence === 'low' ? 'Assumption'
      : entry.source.startsWith(patchNotes) ? '1.0 note'
      : /PathOfBuilding|poe2-skilltree-export|^Pinned 1\.0\.0\.1 /i.test(entry.source) ? 'Imported' : 'Assumption'
  const scope = (key: string, title = key): TraceSource | undefined => {
    const entry = entries.get(key)
    if (!entry) return undefined
    const kind = classify(key, entry)
    // A 1.0 note links the official patch notes even when the recorded source is the pinned pre-1.0 file.
    return { kind, title, source: kind === '1.0 note' ? patchNotes : entry.source, patch: entry.patch, confidence: entry.confidence, note: entry.note }
  }
  const model = scope('attack_and_pool_model', 'Attack and pool model') ?? { kind: 'Imported' as const, title: 'Attack and pool model', source: catalog.source.files.gems ?? '', patch, confidence: 'medium', note: 'Pinned PoB tables.' }
  const group = (id: string, field: 'effectiveLevel' | 'quality' | 'presence', title: string): TraceSource => {
    const found = scope(`${id}.${field}`, title)
    if (found) return found
    const input = context.snapshot.groups.find(g => g.id === id)?.inputs[field]
    return { kind: input?.kind === 'assumed' ? 'Assumption' : 'Your input', title, source: input?.source ?? 'Planning inputs', patch, confidence: input?.kind === 'observed' ? 'high' : 'low', note: 'Value from your setup or planning file.' }
  }
  const baseSpirit = (id: string, name: string): TraceSource => {
    const entry = entries.get(`${id}.baseSpirit`)
    const snapshotGroup = context.snapshot.groups.find(g => g.id === id)
    const isCustom = Boolean(snapshotGroup?.hasCustomBaseSpirit || (entry && /override|caller-supplied/i.test(entry.source)))
    if (isCustom) {
      return {
        kind: 'Your input',
        title: `${name} base Spirit (custom override)`,
        source: entry?.source ?? snapshotGroup?.inputs.baseSpirit.source ?? `planning override: ${id} base Spirit`,
        patch: entry?.patch ?? patch,
        confidence: 'low',
        note: 'Custom base Spirit override entered for this Spectre species before reservation efficiency.',
      }
    }
    const skill = snapshotGroup?.skill ?? catalog.skills.find(s => s.id === id)
    const isCreatorObs = skill?.reservation.source === 'ghazzy_10_spectres'
    const evidence = entry ?? skill?.reservation.evidence
    if (isCreatorObs) {
      return {
        kind: 'Assumption',
        title: `${name} base Spirit (GhazzyTV 1.0 creator observation)`,
        source: evidence?.source ?? catalog.source.files.ghazzy_10_spectres ?? 'https://youtu.be/_sgbRRJrWIw',
        patch: evidence?.patch ?? '1.0.0 (2026-12-13 creator observation)',
        confidence: evidence?.confidence ?? 'low',
        note: evidence?.note ?? 'GhazzyTV 1.0 creator observation (uploaded 2026-12-13, medium-low confidence). Whether the overlay shows unreduced base Spirit or build-reduced Spirit is unknown. Editable under Custom base Spirit.',
      }
    }
    return {
      kind: 'Assumption',
      title: `${name} base Spirit (pre-1.0 formula)`,
      source: evidence?.source ?? catalog.source.files.spectres ?? model.source,
      patch: evidence?.patch ?? 'pre-1.0 formula (unverified in 1.0.0)',
      confidence: evidence?.confidence ?? 'low',
      note: evidence?.note ?? 'Default Spirit from PoB2 pre-1.0 ExperienceMultiplier formula (may be up to 35% lower in 1.0.0 depending on monster species). Editable under Custom base Spirit.',
    }
  }
  const support = (name: string): TraceSource => {
    if (name === 'Controlled Destruction') return { kind: '1.0 note', title: name, source: patchNotes, patch, confidence: 'high', note: '1.0.0 L1181: Supported Spells deal 30% more Hit Damage, previously 25%.' }
    if (name === 'Brutality I') return { kind: '1.0 note', title: name, source: patchNotes, patch, confidence: 'high', note: '1.0.0 L1166: Gain 25% of Damage as Extra Physical Damage, and deal 50% less Elemental Damage.' }
    if (name === 'Brutality II') return { kind: 'Imported', title: name, source: catalog.source.files.sup_str ? `${catalog.source.files.sup_str}#L1492-L1527` : model.source, patch, confidence: 'high', note: 'Pinned 1.0.0 SupportBrutalityPlayerTwo (Tier 2, +5 Str): Gain 30% of Damage as Extra Physical Damage, and deal 50% less Elemental Damage.' }
    if (name === 'Rage I' || name === 'Rage II') {
      const activeMode = context.assumptions.rage_mode ?? defaultRageMode
      const gain = name === 'Rage II' ? 5 : 3
      const hitsToCap = name === 'Rage II' ? 6 : 10
      const tierText = name === 'Rage II' ? 'Tier 4, +5 Str' : 'Tier 1, +5 Str'
      const rage = scope('rage_support', activeMode === 'steady' ? `${name} (steady-state 30 Rage)` : `${name} (ramped over fight horizon)`)
      const title = activeMode === 'steady' ? `${name} (steady-state 30 Rage)` : `${name} (ramped over fight horizon)`
      const source = catalog.source.files.sup_str
        ? `${catalog.source.files.sup_str}#${name === 'Rage II' ? 'L6088-L6119' : 'L6056-L6087'}`
        : (rage?.source ?? model.source)
      const note = activeMode === 'steady'
        ? `Pinned 1.0.0.1 constants (sup_str.lua, Misc.lua): ${name} (${tierText}) grants ${gain} Rage per melee hit up to 30 Rage (${hitsToCap} hits to cap, 1% more Attack Damage per Rage, 0.5 s ICD, 4 s decay delay, 5 Rage/s decay, per-actor pools). Optional steady-state 30-Rage toggle active (×1.30 more Attack Damage from hit 1 and on First Freeze). Skeletal Reaver intrinsic per-Rage Attack Speed and quality Rage effect stay separate and unscored.`
        : `Pinned 1.0.0.1 constants (sup_str.lua, Misc.lua): ${name} (${tierText}) grants ${gain} Rage per melee hit up to 30 Rage (${hitsToCap} hits to cap, 1% more Attack Damage per Rage, 0.5 s ICD, 4 s decay delay, 5 Rage/s decay, independent per-actor pools). Explicit modeling assumptions: only subsequent hits benefit from Rage granted by earlier hits (hit 1 lands at 0 Rage), uniform hit spacing dt = 1 / effectiveHitRatePerActor, fresh-pull start at 0 Rage for DPS and First Freeze over the fight horizon. Skeletal Reaver intrinsic per-Rage Attack Speed and quality Rage effect stay separate and unscored.`
      return { kind: 'Assumption', title, source, patch: rage?.patch ?? patch, confidence: rage?.confidence ?? 'medium', note }
    }
    if (name === 'Rapid Attacks I') {
      const rapid = scope('rapid_attacks_support', 'Rapid Attacks I (15% increased Attack Speed)')
      return { kind: 'Assumption', title: 'Rapid Attacks I (15% increased Attack Speed)', source: rapid?.source ?? catalog.source.files.sup_dex ?? model.source, patch: rapid?.patch ?? patch, confidence: rapid?.confidence ?? 'high', note: rapid?.note ?? 'Rapid Attacks I grants 15% increased Attack Speed (×1.15 with zero unmodeled minion attack speed, stacking multiplicatively with Heavy Swing and Multishot I or II). Unmodeled passive or gear increased minion attack speed stacks additively with Rapid Attacks I and lowers its relative marginal gain. On Vaal Guard, Explosive Grenade has a 1.5 s attack time and 2 s cooldown, so Rapid Attacks I grants 0% Explosive Grenade speed gain and speeds only unscored basic attacks. Paired with Rage I or II in default ramped mode, faster swings increase hits per actor in the fight horizon and directly raise average Rage.' }
    }
    if (name === 'Rapid Attacks II') {
      const rapid = scope('rapid_attacks_support', 'Rapid Attacks II (20% increased Attack Speed)')
      return { kind: 'Assumption', title: 'Rapid Attacks II (20% increased Attack Speed)', source: catalog.source.files.sup_dex ? `${catalog.source.files.sup_dex}#L4631-L4660` : rapid?.source ?? model.source, patch: rapid?.patch ?? patch, confidence: rapid?.confidence ?? 'high', note: rapid?.note ?? 'Pinned 1.0.0 SupportRapidAttacksPlayerTwo (Tier 4, +5 Dex): grants 20% increased Attack Speed (×1.20 with zero unmodeled minion attack speed, stacking additively with sceptre ally Attack Speed and multiplicatively with Heavy Swing and Multishot I or II). On Vaal Guard, Explosive Grenade is cooldown-bound at 2 s so it grants 0% Explosive Grenade speed gain. Paired with Rage I or II in default ramped mode, faster swings increase hits per actor in the fight horizon and directly raise average Rage.' }
    }
    if (name === 'Corrosion') {
      return { kind: 'Imported', title: 'Corrosion (30% of Poison as Armour Break)', source: catalog.source.files.sup_dex ? `${catalog.source.files.sup_dex}#L1571-L1599` : model.source, patch, confidence: 'high', note: 'Pinned 1.0.0 SupportCorrosionPlayer (Tier 1, +5 Dex): Poison inflicted by the supported skill breaks Armour equal to 30% of Poison damage dealt over Poison duration. Adds 0 direct flat DPS and earns score only by raising derived Fully Broken Armour uptime when target Armour > 0.' }
    }
    if (name === 'Escalating Poison') {
      return { kind: 'Imported', title: 'Escalating Poison (+1 max Poison stack · 20% less Poison duration)', source: catalog.source.files.sup_dex ? `${catalog.source.files.sup_dex}#L2199-L2238` : model.source, patch: '1.0.0.1', confidence: 'high', note: 'Pinned 1.0.0.1 SupportEscalatingPoisonPlayer (Tier 1, +5 Dex, Escalating Poison family): adds +1 maximum Poison stack per target (1 to 2) and applies 20% less Poison duration (×0.80). Under the calculator modeling assumption that Corrosion breaks Armour at 30% of effective single-target Poison DPS, the higher stack-capped Poison DPS also raises modeled Corrosion Armour Break rate (low-medium confidence, unverified in live game where per-application duration rules could differ).' }
    }
    if (name === 'Deadly Poison I') {
      return { kind: 'Imported', title: 'Deadly Poison I (25% less Hit damage · +75% more Poison magnitude)', source: catalog.source.files.sup_dex ? `${catalog.source.files.sup_dex}#L1796-L1834` : model.source, patch: '1.0.0.1', confidence: 'high', note: 'Pinned 1.0.0.1 SupportDeadlyPoisonPlayer (Tier 2, +5 Dex, Deadly Poison family): applies 25% less Damage with Hits (×0.75 before Poison base per PoB2 CalcOffence.lua#L4428-L4439 and #L5390-L5401) and 75% more Magnitude of Poison (×1.75), yielding net ×1.3125 per Poison stack.' }
    }
    if (name === 'Deadly Poison II') {
      return { kind: 'Imported', title: 'Deadly Poison II (30% less Hit damage · +100% more Poison magnitude)', source: catalog.source.files.sup_dex ? `${catalog.source.files.sup_dex}#L1835-L1873` : model.source, patch: '1.0.0.1', confidence: 'high', note: 'Pinned 1.0.0.1 SupportDeadlyPoisonPlayerTwo (Tier 4, +5 Dex, Deadly Poison family): applies 30% less Damage with Hits (×0.70 before Poison base per PoB2 CalcOffence.lua#L4428-L4439 and #L5390-L5401) and 100% more Magnitude of Poison (×2.00), yielding net ×1.40 per Poison stack.' }
    }
    if (name === 'Swift Affliction I') {
      return { kind: 'Imported', title: 'Swift Affliction I (+30% more Damaging Ailment magnitude · 20% less duration)', source: catalog.source.files.sup_dex ? `${catalog.source.files.sup_dex}#L5390-L5426` : model.source, patch: '1.0.0.1', confidence: 'medium', note: 'Pinned 1.0.0.1 SupportSwiftAfflictionPlayer (Tier 1, +5 Dex, Swift Affliction family): applies a single 30% more Magnitude of Damaging Ailments multiplier (×1.30) to Poison and 20% less Poison duration (×0.80). The separate 30% more Damage over Time targets non-Ailment DoT only (matching PoB2 CalcOffence.lua#L5562 and #L5703-L5753 plus PoE2 wiki and Mobalytics wording, so the calculator never double-dips), and Skill Effect Duration does not apply to permanent modeled minions.' }
    }
    if (name === 'Swift Affliction II') {
      return { kind: 'Imported', title: 'Swift Affliction II (+30% more Damaging Ailment magnitude · 10% less duration)', source: catalog.source.files.sup_dex ? `${catalog.source.files.sup_dex}#L5427-L5463` : model.source, patch: '1.0.0.1', confidence: 'medium', note: 'Pinned 1.0.0.1 SupportSwiftAfflictionPlayerTwo (Tier 3, +5 Dex, Swift Affliction family): applies a single 30% more Magnitude of Damaging Ailments multiplier (×1.30) to Poison and 10% less Poison duration (×0.90). The separate 30% more Damage over Time targets non-Ailment DoT only (matching PoB2 CalcOffence.lua#L5562 and #L5703-L5753 plus PoE2 wiki and Mobalytics wording, so the calculator never double-dips), and Skill Effect Duration does not apply to permanent modeled minions.' }
    }
    if (name === 'Armour Demolisher I') {
      return { kind: 'Imported', title: 'Armour Demolisher I (+50% more Armour Break)', source: catalog.source.files.sup_str ? `${catalog.source.files.sup_str}#L289-L323` : model.source, patch, confidence: 'high', note: 'Pinned 1.0.0 SupportArmourDemolisherPlayer (Tier 1, +5 Str): 50% more Armour Break effect (×1.50) on Armour Break inflicted by the supported skill. Adds 0 direct flat DPS and earns score only by speeding up Armour Break to raise derived Fully Broken Armour uptime when target Armour > 0.' }
    }
    if (name === 'Armour Demolisher II') {
      return { kind: 'Imported', title: 'Armour Demolisher II (+70% more Armour Break)', source: catalog.source.files.sup_str ? `${catalog.source.files.sup_str}#L324-L358` : model.source, patch, confidence: 'high', note: 'Pinned 1.0.0 SupportArmourDemolisherPlayerTwo (Tier 3, +5 Str): 70% more Armour Break effect (×1.70) on Armour Break inflicted by the supported skill. Adds 0 direct flat DPS and earns score only by speeding up Armour Break to raise derived Fully Broken Armour uptime when target Armour > 0.' }
    }
    if (name === 'Feeding Frenzy I') {
      return { kind: 'Imported', title: 'Feeding Frenzy I (+30% more Damage · +20% more Damage Taken)', source: catalog.source.files.sup_int ? `${catalog.source.files.sup_int}#L4779-L4817` : model.source, patch, confidence: 'high', note: 'Pinned 1.0.0 SupportFeedingFrenzyPlayer (Tier 3, +5 Int): supported damageable minions deal 30% more Damage (×1.30 across all hit damage types, Poison and Cold Freeze buildup) and take 20% more Damage (×1.20 damage taken, dividing effective Durability by 1.20). Excludes untargetable Ravenous Swarm and has no Aggressive AI mechanic in 1.0.0.' }
    }
    if (name === 'Feeding Frenzy II') {
      return { kind: 'Imported', title: 'Feeding Frenzy II (+35% more Damage · +30% more Damage Taken)', source: catalog.source.files.sup_int ? `${catalog.source.files.sup_int}#L4818-L4855` : model.source, patch, confidence: 'high', note: 'Pinned 1.0.0 SupportFeedingFrenzyPlayerTwo (Tier 4, +5 Int): supported damageable minions deal 35% more Damage (×1.35 across all hit damage types, Poison and Cold Freeze buildup) and take 30% more Damage (×1.30 damage taken, dividing effective Durability by 1.30). Excludes untargetable Ravenous Swarm and has no Aggressive AI mechanic in 1.0.0.' }
    }
    if (name === 'Elemental Penetration') {
      return { kind: 'Imported', title: 'Elemental Penetration (30% Elemental Penetration, 0% floor)', source: catalog.source.files.sup_int ? `${catalog.source.files.sup_int}#L10367-L10395` : model.source, patch, confidence: 'high', note: 'Pinned 1.0.0 SupportElementalPenetrationPlayer (Tier 2, +5 Int): Hits penetrate 30% of positive enemy Cold, Fire and Lightning resistances down to a 0% floor (CalcOffence.lua#L471-L480, #L4429-L4440, #L4514-L4550). Leaves 0% or negative resistances, Physical, Chaos and Poison unchanged, while speeding up post-mitigation Cold Freeze buildup (CalcOffence.lua#L5418-L5451).' }
    }
    if (name === 'Minion Mastery') {
      return { kind: 'Imported', title: 'Minion Mastery (+1 to Level of Supported Minion Skills)', source: catalog.source.files.sup_int ? `${catalog.source.files.sup_int}#L7269-L7298` : model.source, patch: '1.0.0.1', confidence: 'high', note: 'Pinned 1.0.0.1 SupportMinionMasteryPlayer (Tier 5, +5 Int, 100% cost and reservation multipliers): grants +1 to effective combat level of supported Minion skills up to the Lv 40 ceiling. Scales minion damage, Life, spell scaling, Ravenous Swarm count and Armour Break, Wolf Pack wolf count, Skeletal Cleric Life and Spirit reservation across level breakpoints while preserving explicit custom base Spirit overrides. Never unlocks skill engraving levels or scales Discipline. Applying to item- or ascendancy-granted skills (Skeletal Warrior, Infernal Hound) follows the SkillType.Minion tag in pinned game data (medium-high confidence pending live in-game tooltip verification).' }
    }
    const attribute = catalog.supports.find(s => s.name === name)?.attribute ?? ''
    return { kind: 'Imported', title: name, source: catalog.source.files[supportFiles[attribute] ?? 'gems'] ?? model.source, patch, confidence: 'high', note: 'Pinned 1.0.0 support stats from PoB2.' }
  }
  const base = (profile: string): TraceSource => profile === 'powered_zealot'
    ? { kind: 'Assumption', title: '1.0 Spectre single-Spark estimate', source: patchNotes, patch, confidence: 'low', note: 'Spell damage uses 1.0 Summon Spectre ×1.25 without the pre-1.0 attack ratio (L851–L853, act_int.lua). Unsourced modeling assumption: scores Spark only as one hit per 1.2 s cast on the primary target. Spark Nova, Lightning Blast, basic attacks, wandering Spark hit counts and AI skill rotation are unmodeled.' }
    : profile === 'unearthed_runecaster'
      ? { kind: 'Assumption', title: '1.0 Spectre Basic Spell estimate', source: catalog.source.files.spectre_skills ? `${catalog.source.files.spectre_skills}#L5303-L5353` : patchNotes, patch, confidence: 'low', note: 'Spell damage uses 1.0 Summon Spectre ×1.25 without the pre-1.0 attack ratio (L851–L853, act_int.lua) on pinned 1.0.0 MPSMercurialCasterEnrage (split Fire and Cold projectile, 1.33 s cast, 5% crit, 1.0× Cold Freeze buildup). Unsourced modeling assumption: scores Basic Spell only while leaving Rune Blast (6 s cooldown Fire AoE with 40% Ignite chance), Ignite damage and AI skill rotation unscored. Default Spirit 60 is pre-1.0.' }
    : profile === 'plague_harvester'
      ? { kind: 'Assumption', title: '1.0 Spectre combo-attack estimate', source: catalog.source.files.spectres ? `${catalog.source.files.spectres}#L9630-L9668` : patchNotes, patch, confidence: 'low', note: 'Pinned 1.0.0 Spectres.lua stats for Plague Harvester (Metadata/Monsters/PlagueBringer/PlagueBringer, Act 2 spawns) match Gargantuan Wasp identically. Unsourced modeling assumption: scores unexported MeleeAtAnimationSpeedComboTEMP2 as one melee Physical hit per 1.755 s using estimated 1.0 Spectre attack scaling without combo multipliers, melee splash, dash uptime or Life Leech.' }
    : profile === 'faridun_impaler'
      ? { kind: 'Assumption', title: '1.0 Spectre basic-attack estimate', source: catalog.source.files.spectre_skills ? `${catalog.source.files.spectre_skills}#L3647-L3684` : patchNotes, patch, confidence: 'low', note: 'Pinned 1.0.0.1 actor and Basic Attack (MeleeAtAnimationSpeedComboTEMP) stats for Faridun Impaler (Metadata/Monsters/Mutewind/MutewindWomanSpearCorrodedEliteSpectre_). Unsourced modeling assumption: scores Basic Attack only as one melee Physical hit per 1.5 s using estimated 1.0 Spectre attack scaling while leaving combo-stage multipliers (0.8x to 0.4x), Spear Throw (8 s), Cascade (10 s), Arena (30 s), Stab, 34% Bleed chance and AI skill rotation unscored. Default Spirit 67 is pre-1.0.' }
    : profile === 'forgotten_stag'
      ? { kind: 'Assumption', title: '1.0 Spectre basic-attack estimate', source: catalog.source.files.spectres ? `${catalog.source.files.spectres}#L13997-L14035` : patchNotes, patch, confidence: 'low', note: 'Pinned 1.0.0.1 actor stats for Forgotten Stag (Metadata/Monsters/FallenGods/FallenStag, row 1701, MonsterType FallenStag) match PoB2 DruidicFallenStag (Metadata/Monsters/LeagueRitual/DryadFaction/DruidicFallenStag) identically. Unsourced modeling assumption: scores Basic Attack (MeleeAtAnimationSpeed) only as one melee Physical hit per 1.5 s using estimated 1.0 Spectre attack scaling while leaving Corrupted Blood, tentacles (GAFallenStagTentacles), Charge Impact (GAFallenGodStagChargeImpact), TCFallenStag and AI skill rotation unscored. Default Spirit 65 is a GhazzyTV 2026-12-13 creator observation.' }
    : spectreProfiles.includes(profile)
      ? { kind: 'Assumption', title: '1.0 Spectre estimate', source: patchNotes, patch, confidence: 'medium', note: "Spell damage uses 1.0 Summon Spectre ×1.25 without the pre-1.0 attack ratio (L851–L853, act_int.lua). Attack Spectres keep pinned 1.0 actor tables and estimated attack scaling." }
      : profile === 'brute' ? { kind: '1.0 note', title: 'Skeletal Brute damage', source: patchNotes, patch, confidence: 'high', note: '1.0.0 L956: Skeletal Brute deals 20% more damage (base 2.0 becomes 2.4).' }
      : profile === 'ravenous_swarm' ? { kind: 'Imported', title: 'Ravenous Swarm (1.0.0 steady-state estimate)', source: catalog.source.files.minions ? `${catalog.source.files.minions}#L747-L779` : model.source, patch, confidence: 'medium', note: 'Pinned 1.0.0 RavenousSwarm actor (0.84 damage, ±30% spread, 0.7 s attack time, 5% crit, 3–7 Swarms across Lv 1–40, no duration) and RavenousSwarmAttack (100% Poison on hit, 1–500 Armour Break on hit across Lv 1–40). Scored at steady-state cap with melee uptime, including army-wide Fully Broken Armour at derived uptime max(0, 1 − break time / horizon) or manual uptime override when target Armour > 0. Break decay, post-15 s refresh, per-target pack reach, 0.5 s spawn ramp-up, slow movement (24), unexported attack AoE radius and untargetable 0 HP pool remain unmodeled.' }
      : model
  // Pack size comes from pinned data, except Infernal Hounds, where Loyal Pack is a planning override.
  const actors = (profile: string) => profile === 'hound' ? scope('Loyal Pack', 'Loyal Pack') ?? model : model
  const sceptreMod = (anchor: string, title: string, note: string): TraceSource => ({
    kind: 'Imported',
    title,
    source: `${sceptreModSourceUrl}#${anchor}`,
    patch,
    confidence: 'high',
    note,
  })
  const ascendancyNode = (key: 'minion_damage_node' | 'minion_life_node'): TraceSource => {
    const node = infernalistNodes[key]
    return {
      kind: 'Imported',
      title: node.traceLabel,
      source: ascendancyTreeSourceUrl,
      patch: ascendancyTreePatch,
      confidence: 'medium',
      note: key === 'minion_damage_node'
        ? `${node.stat} (Infernalist small node ${node.nodeId}). Verified in GGG 1.0.0 preview passive tree export (73854d1d34, 2026-12-11), preview status until launch confirmation. Stacks additively with sceptre Allies increased Damage.`
        : `${node.stat} (Infernalist small node ${node.nodeId}). Verified in GGG 1.0.0 preview passive tree export (73854d1d34, 2026-12-11), preview status until launch confirmation. Applies unconditionally to targetable minion Life only, stacking additively with sceptre Minions increased max Life and leaving native ES and Discipline ES unscaled.`,
    }
  }
  const ascendancyUnscored = (ascClass: AscendancyClass): TraceSource => ({
    kind: 'Imported',
    title: `${ascendancyClassLabels[ascClass]} unscored nodes (1.0.0 preview)`,
    source: ascendancyTreeSourceUrl,
    patch: ascendancyTreePatch,
    confidence: 'medium',
    note: `Checked ${ascendancyClassLabels[ascClass]} nodes verified in GGG 1.0.0 preview passive tree export (73854d1d34) that remain unscored in this calculator with zero invented numerical bonus or assumed uptime.`,
  })
  const lichUnholyMight = (um: UnholyMightTrace): TraceSource[] => {
    const sources: TraceSource[] = [
      {
        kind: 'Imported',
        title: `${lichNodes.necromantic_conduit.traceLabel} (1.0.0 preview + PoB2)`,
        source: pobUnholyMightSourceUrl,
        patch: `${ascendancyTreePatch} · PoB2 ${catalog.source.commit.slice(0, 8)}`,
        confidence: 'medium',
        note: `Necromantic Conduit (${lichNodes.necromantic_conduit.nodeId}, GGG 1.0.0 preview 73854d1d34): while not on Low Mana, you and Allies in your Presence have Unholy Might (lose 5% of max Mana/s). Pinned PoB2 dcfa74d1 CalcPerform.lua:726-730 & CalcOffence.lua:4272-4295: 30% of Damage gained as Extra Chaos, stacking additively with other Gain as Extra modifiers on the pre-support hit total with zero gain-of-gain double-dipping.`,
      },
    ]
    if (um.blackenedHeartActive) {
      sources.push({
        kind: 'Imported',
        title: `${lichNodes.blackened_heart.traceLabel} (1.0.0 preview)`,
        source: ascendancyTreeSourceUrl,
        patch: ascendancyTreePatch,
        confidence: 'medium',
        note: `Blackened Heart (${lichNodes.blackened_heart.nodeId}, GGG 1.0.0 preview 73854d1d34): 4% increased Magnitude of Unholy Might Buffs you grant per 100 whole maximum Mana (floor(Max Mana / 100) × 4%).`,
      })
    }
    sources.push({
      kind: 'Your input',
      title: `Unholy Might uptime (${pct(um.uptime)})`,
      source: 'Planning / caller override: Necromantic Conduit uptime',
      patch,
      confidence: 'low',
      note: 'Explicit user uptime (0–100%) for staying above Low Mana (35%) with allies in your Presence. Never assumed.',
    })
    if (um.blackenedHeartActive) {
      sources.push({
        kind: 'Your input',
        title: `Lich Maximum Mana (${whole.format(um.maxMana)})`,
        source: 'Planning / caller override: Lich maximum Mana',
        patch,
        confidence: 'low',
        note: 'Explicit user Maximum Mana for Blackened Heart (+4% Unholy Might magnitude per 100 whole Max Mana).',
      })
    }
    return sources
  }
  const mapMod = (title: string, note: string): TraceSource => ({
    kind: 'Your input',
    title,
    source: 'Planning / caller override (pinned 1.0.0.1 Waystone Mods table)',
    patch: '1.0.0.1',
    confidence: 'high',
    note,
  })
  const bossPreset = (preset: ResolvedBossPreset): TraceSource => ({
    kind: 'Imported',
    title: `${preset.name} (1.0.0.1 boss preset)`,
    source: preset.varietyRow !== null
      ? `Pinned 1.0.0.1 monster variety row ${preset.varietyRow} (${preset.varietyId}) + MonsterTypes + MonsterResistances + DefaultMonsterStats`
      : `Pinned 1.0.0.1 ${preset.name} + DefaultMonsterStats`,
    patch: '1.0.0.1',
    confidence: 'high',
    note: `${preset.sourceNote} ${bossPresetProvenanceNote} ${preset.unmodeledNote}`,
  })
  return { scope, model, group, baseSpirit, support, base, actors, sceptreMod, ascendancyNode, ascendancyUnscored, lichUnholyMight, mapMod, bossPreset }
}

function freezeThresholdLine(assumptions: DamageAssumptions, threshold: number | null, pack: boolean, bossPreset?: ResolvedBossPreset | null) {
  if (threshold === null) return 'Unknown, no control credit'
  const mapMods = normalizeMapModifiers(assumptions.map_mods)
  const ailmentPct = mapMods?.monster_ailment_threshold_pct ?? 0
  const baseThreshold = pack ? assumptions.pack_freeze_threshold ?? assumptions.freeze_threshold : assumptions.freeze_threshold
  const level = assumptions.enemy_level
  const baseDesc = (() => {
    if (baseThreshold === undefined) return traceNumber(threshold)
    if (!pack && bossPreset && baseThreshold === bossPreset.freezeThreshold) {
      return `level ${bossPreset.level} base Poise ${traceNumber(bossPreset.packFreezeThreshold)} × ${uniquePoiseMultiplier} Unique × ${tiny.format(bossPreset.poiseMultiplierPct / 100)} ${bossPreset.shortName} (${bossPreset.poiseMultiplierPct}%) (${traceNumber(baseThreshold)})`
    }
    if (level === undefined) return traceNumber(baseThreshold)
    const target = campaignTarget(level)
    if (!pack && baseThreshold === target.freeze_threshold) return `level ${level} base Poise ${traceNumber(target.pack_freeze_threshold)} × ${uniquePoiseMultiplier} Unique (${traceNumber(baseThreshold)})`
    if (pack && baseThreshold === target.pack_freeze_threshold) return `level ${level} base Poise, Normal monsters (${traceNumber(baseThreshold)})`
    return traceNumber(baseThreshold)
  })()
  if (ailmentPct > 0) {
    return `${traceNumber(threshold)} = ${baseDesc} × ${tiny.format(1 + ailmentPct / 100)} (+${traceNumber(ailmentPct)}% Ailment Threshold map mod)`
  }
  if (!pack && bossPreset && threshold === bossPreset.freezeThreshold) {
    return `${traceNumber(threshold)} = level ${bossPreset.level} base Poise ${traceNumber(bossPreset.packFreezeThreshold)} × ${uniquePoiseMultiplier} Unique × ${tiny.format(bossPreset.poiseMultiplierPct / 100)} ${bossPreset.shortName} (${bossPreset.poiseMultiplierPct}%)`
  }
  if (level === undefined) return traceNumber(threshold)
  const target = campaignTarget(level)
  if (!pack && threshold === target.freeze_threshold) return `${traceNumber(threshold)} = level ${level} base Poise ${traceNumber(target.pack_freeze_threshold)} × ${uniquePoiseMultiplier} Unique`
  if (pack && threshold === target.pack_freeze_threshold) return `${traceNumber(threshold)} = level ${level} base Poise, Normal monsters`
  return traceNumber(threshold)
}

export function traceSections(context: TraceContext, candidate: TraceCandidate, trace: LineupTrace = traceLineup(context, candidate)): TraceSection[] {
  const activeMapMods = resolveEffectiveMapModifiers(context.assumptions, context.snapshot.resources?.mapMods)
  const assumptions = activeMapMods === undefined
    ? (context.assumptions.map_mods !== undefined ? (({ map_mods: _removed, ...rest }) => rest)(context.assumptions) : context.assumptions)
    : context.assumptions.map_mods === activeMapMods
      ? context.assumptions
      : { ...context.assumptions, map_mods: activeMapMods }
  const { metric } = context
  const src = traceSources(context, candidate)
  const one = (source: TraceSource | undefined) => source ? [source] : []
  const appliedReservationModifierIds = new Set<string>()
  const formatReservationPercent = (v: number) => `${v > 0 ? `+${traceNumber(v)}` : traceNumber(v)}%`
  const reservationModifierSource = (m: PlanningSnapshot['resources']['reservationModifiers'][number]): TraceSource => m.evidence
    ? { kind: 'Imported', title: m.name, source: m.evidence.source, patch: m.evidence.patch, confidence: m.evidence.confidence, note: m.evidence.note }
    : { kind: 'Your input', title: m.name, source: m.source, patch: context.snapshot.catalog.source.game_patch, confidence: 'low', note: 'User-entered reservation efficiency modifier.' }
  const unitSections: TraceSection[] = trace.units.map(entry => {
    const { unit, group, contribution, scaled } = entry
    const name = unit.name
    const snapshotGroup = context.snapshot.groups.find(g => g.id === group)
    const isSpectre = Boolean(unit.spectre || snapshotGroup?.species != null)
    const spectreBaseSpiritLines: TraceLine[] = (() => {
      if (!isSpectre) return []
      const baseSource = src.baseSpirit(group, name)
      const suffix = baseSource.kind === 'Your input'
        ? 'custom override'
        : snapshotGroup?.skill.reservation.source === 'ghazzy_10_spectres'
          ? 'GhazzyTV 1.0 creator observation, 2026-12-13 · base vs build-reduced unknown'
          : 'pre-1.0 PoB2 formula · unverified in 1.0.0'
      return [{ label: 'Base Spirit', value: `${span(unit.base_spirit)} (${suffix})`, sources: [baseSource] }]
    })()
    const reservationEfficiencyLines: TraceLine[] = (() => {
      const modifiers = context.snapshot.resources?.reservationModifiers
      if (!snapshotGroup || !modifiers?.length) return []
      const applied = modifiers.filter(m => (m.id !== 'bones-of-ullr' || m.percent !== 0) && appliesReservation(snapshotGroup.skill, m))
      if (!applied.length) return []
      for (const m of applied) appliedReservationModifierIds.add(m.id)
      const total = reservationEfficiency(snapshotGroup.skill, modifiers)
      const parts = applied.map(m => `${m.name} (${formatReservationPercent(m.percent)})`)
      return [{ label: 'Reservation efficiency', value: `${formatReservationPercent(total)} (${parts.join(' + ')})`, sources: applied.map(reservationModifierSource) }]
    })()
    const components: TraceSection[] = entry.hits.map(({ hit, damage, freeze }) => componentSection(hit, damage, freeze, unit.supports ?? [], group, src, assumptions))
    const hasMastery = hasMinionMastery(unit.supports)
    const effectiveLevel = unit.effective_level == null ? null : effectiveGemLevelWithSupports(unit.effective_level, unit.supports)
    const gemLevelText = effectiveLevel === null
      ? 'unknown'
      : hasMastery
        ? (effectiveLevel > unit.effective_level!
            ? `${effectiveLevel} (base ${unit.effective_level} + 1 from Minion Mastery)`
            : `${effectiveLevel} (base ${unit.effective_level}, Minion Mastery capped at Lv ${maxEffectiveGemLevel})`)
        : String(effectiveLevel)
    const lines: TraceLine[] = [
      { label: 'Gem level', value: gemLevelText, sources: [src.group(group, 'effectiveLevel', `${name} gem level`), ...(hasMastery ? [src.support('Minion Mastery')] : [])] },
      { label: 'Quality', value: `${unit.quality ?? 0}%`, sources: [src.group(group, 'quality', `${name} quality`)] },
      ...spectreBaseSpiritLines,
      ...reservationEfficiencyLines,
      { label: 'Present · able to act', value: `${pct(unit.presence?.present ?? 1)} · ${pct(unit.presence?.acting ?? unit.presence?.present ?? 1)}`, sources: [src.group(group, 'presence', `${name} presence`)] },
      ...(unit.supports?.length ? [{ label: 'Supports', value: unit.supports.join(', ') }] : []),
      ...(unit.damage_profile === 'ravenous_swarm' ? [{ label: 'Coverage limit', value: ravenousSwarmCoverageWarning, sources: [src.base('ravenous_swarm')] }] : []),
      ...(entry.hits.length ? [] : [{ label: 'Damage', value: 'No modeled hits' }]),
    ]
    const totals: TraceLine[] = [
      { label: 'Per summon', value: `Boss ${traceNumber(contribution.damage.singleTarget)} · Pack ${traceNumber(contribution.damage.multipleMobs)} · Freeze boss ${traceNumber(contribution.freezePressure.singleTarget)} · Freeze pack ${traceNumber(contribution.freezePressure.multipleMobs)}` },
      { label: `× ${unit.count} ${unit.count === 1 ? 'summon' : 'summons'}`, value: `Boss ${traceNumber(scaled.damage.singleTarget)} · Pack ${traceNumber(scaled.damage.multipleMobs)} · Freeze boss ${traceNumber(scaled.freezePressure.singleTarget)} · Freeze pack ${traceNumber(scaled.freezePressure.multipleMobs)}` },
      ...(contribution.poison ? [{ label: 'Poison', value: 'Included above, capped per target. The army total recombines every source under the assumed shared cap.', sources: [src.model] }] : []),
    ]
    return { title: `${unit.count} × ${unit.name}`, summary: `Boss ${traceNumber(scaled.damage.singleTarget)} · Pack ${traceNumber(scaled.damage.multipleMobs)} before Shock`, lines, sections: [...components, { title: 'Summon totals', lines: totals }] }
  })
  const { metrics, freeze, scores, shock, armourBreak, beforeShock } = trace
  const armourBreakMechanicSource: TraceSource = {
    kind: 'Imported',
    title: 'Fully Broken Armour (1.0.0)',
    source: `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/${context.snapshot.catalog.source.commit}/src/Modules/CalcPerform.lua#L799-L804`,
    patch: context.snapshot.catalog.source.game_patch,
    confidence: 'high',
    note: `Pinned 1.0.0 dcfa74d1 (CalcPerform.lua#L799-L804, ConfigOptions.lua#L1719-L1722, Misc.lua#L170/#L199/#L359-L360): Fully Broken Armour overrides enemy Armour to 0 and applies +${Math.round(fullyBrokenArmourPhysicalDamageTakenIncrease * 100)}% increased Physical Damage taken from Hits for ${fullyBrokenArmourDurationSeconds} s on monsters. Elemental hits, Cold Freeze buildup and Poison Chaos DoT are unchanged. Break speed is reported at Rare/Unique 1x rate (Normal 3x and Magic 2x faster). Derived uptime max(0, 1 − break time / fight horizon) over an editable horizon (default 15 s), linear zero-decay break accumulation, post-15 s refresh and uniform Boss/Pack coverage are explicit modeling assumptions.`,
  }
  const armourBreakLines: TraceLine[] = armourBreak.armourBreakPerSecond > 0 ? (() => {
    const breakParts = armourBreak.byUnit.filter(u => u.armourBreakPerSecond > 0).map(u => {
      const pieces = [
        ...(u.nativeBreakPerSecond > 0 ? [`native ${traceNumber(u.nativeBreakPerSecond)}/s`] : []),
        ...(u.corrosionBreakPerSecond > 0 ? [`Corrosion ${traceNumber(u.corrosionBreakPerSecond)}/s (${pct(corrosionArmourBreakPercent)} of Poison)`] : []),
      ]
      const base = pieces.join(' + ')
      return `${u.unit}: ${u.hasArmourDemolisher ? `(${base}) × ${u.demolisherMultiplier} ${u.demolisherSupport ?? 'Armour Demolisher I'} = ` : ''}${traceNumber(u.armourBreakPerSecond)}/s`
    })
    const demolisherNames = [...new Set(armourBreak.byUnit.filter(u => u.hasArmourDemolisher).map(u => u.demolisherSupport ?? 'Armour Demolisher I'))]
    const breakSources = known([
      armourBreakMechanicSource,
      ...(armourBreak.byUnit.some(u => u.hasCorrosion) ? [src.support('Corrosion')] : []),
      ...demolisherNames.map(name => src.support(name)),
    ])
    const timePart = armourBreak.timeToFullBreakSeconds !== null
      ? `breaks ${traceNumber(armourBreak.enemyArmour)} Armour in ${traceNumber(armourBreak.timeToFullBreakSeconds)}s`
      : 'target Armour is 0 (no Armour to break)'
    const uptimeDetail = armourBreak.source === 'derived'
      ? `derived: ${pct(armourBreak.uptime)} over ${traceNumber(armourBreak.horizonSeconds)} s horizon`
      : `manual: ${pct(armourBreak.uptime)} uptime`
    const effectValue = armourBreak.active
      ? `0 Armour + ${pct(fullyBrokenArmourPhysicalDamageTakenIncrease)} Physical hit damage taken · ${uptimeDetail} (${fullyBrokenArmourDurationSeconds}s monster duration, Elemental hits, Freeze and Poison unchanged)`
      : armourBreak.enemyArmour <= 0
        ? 'Inactive (target Armour is 0)'
        : armourBreak.source === 'derived'
          ? `Inactive (${uptimeDetail} · break time ${traceNumber(armourBreak.timeToFullBreakSeconds!)}s reaches ${traceNumber(armourBreak.horizonSeconds)} s horizon)`
          : 'Inactive (manual: 0% uptime)'
    const uptimeSource = armourBreak.source === 'derived'
      ? src.scope('armour_break_horizon_seconds', 'Armour Break fight horizon')
      : src.scope('armour_break_uptime', 'Armour Break uptime override')
    return [
      { label: 'Armour Break rate', value: `${traceNumber(armourBreak.armourBreakPerSecond)}/s (${timePart} at Rare/Unique 1x rate · Normal 3x / Magic 2x faster) · ${breakParts.join(' · ')}`, sources: breakSources },
      { label: 'Fully Broken Armour', value: effectValue, sources: known([uptimeSource, armourBreakMechanicSource]) },
    ]
  })() : []
  const activeAscendancy = assumptions.ascendancy ?? context.snapshot.resources?.ascendancy?.config
  const activeAscMeta = activeAscendancy ? getAscendancyMeta(activeAscendancy.class) : null
  const unscoredAscNotes = unscoredAscendancyNotes(activeAscendancy)
  const mapModsSummary = formatMapModifiersSummary(activeMapMods)
  const mapLifeMult = mapLifeMultiplier(activeMapMods)
  const mapIncomingMult = mapIncomingDpsMultiplier(activeMapMods)
  const mapModMultipliers = [
    ...(mapLifeMult > 1 ? [`Life ${factor(mapLifeMult)}`] : []),
    ...(mapIncomingMult > 1 ? [`Incoming monster DPS ${factor(mapIncomingMult)}`] : []),
  ]
  const mapModsTraceSource = activeMapMods ? src.mapMod('Map modifiers (1.0.0.1 Waystone)', mapModifiersProvenanceNote) : undefined
  const activeBossPreset = context.target?.bossPreset ?? null
  const bossPresetTraceSource = activeBossPreset ? src.bossPreset(activeBossPreset) : undefined
  const outOfScopeReservationLines: TraceLine[] = (() => {
    const modifiers = context.snapshot.resources?.reservationModifiers
    if (!modifiers?.length) return []
    const unused = modifiers.filter(m => m.percent !== 0 && !appliedReservationModifierIds.has(m.id))
    if (!unused.length) return []
    const scopeText = (m: typeof unused[number]) => m.scope === 'group' && m.group
      ? (context.snapshot.groups.find(g => g.id === m.group)?.skill.name ?? m.group)
      : reservationScopeLabels[m.scope]
    const parts = unused.map(m => `${m.name} (${formatReservationPercent(m.percent)}, ${scopeText(m)} only)`)
    return [{
      label: 'Reservation efficiency (out of scope)',
      value: `${parts.join(' · ')} — 0% applied to this lineup`,
      sources: unused.map(reservationModifierSource),
    }]
  })()
  const army: TraceSection = { title: 'Army damage', summary: `Boss ${traceNumber(metrics.damage.singleTarget)} · Pack ${traceNumber(metrics.damage.multipleMobs)}`, lines: [
    ...(activeBossPreset ? [{ label: 'Endgame boss preset', value: formatBossPresetSummary(activeBossPreset), sources: one(bossPresetTraceSource) }] : []),
    ...(mapModsSummary ? [{ label: 'Map modifiers', value: `${mapModsSummary}${mapModMultipliers.length ? ` (${mapModMultipliers.join(' · ')})` : ''}`, sources: one(mapModsTraceSource) }] : []),
    ...outOfScopeReservationLines,
    ...armourBreakLines,
    { label: 'Sum before Shock', value: `Boss ${traceNumber(beforeShock.damage.singleTarget)} · Pack ${traceNumber(beforeShock.damage.multipleMobs)}` },
    { label: 'Assumed Shock', value: shock > 1 ? `${factor(shock)} = 1 + ${pct(shockDamageTaken)} × ${pct(assumptions.shock_uptime)} uptime` : '×1 (no firing native Lightning hit or zero uptime)', sources: one(src.scope('shock_uptime', 'Assumed Shock uptime')) },
    { label: 'Boss DPS', value: `${traceNumber(beforeShock.damage.singleTarget)} ${factor(shock)} = ${traceNumber(metrics.damage.singleTarget)}` },
    { label: `Pack DPS (${assumptions.pack_targets} targets)`, value: `${traceNumber(beforeShock.damage.multipleMobs)} ${factor(shock)} = ${traceNumber(metrics.damage.multipleMobs)}`, sources: one(src.scope('pack_targets', 'Pack targets')) },
    { label: 'Average DPS', value: `(Boss + Pack) / 2 = ${traceNumber(metrics.damage.averageDps)}` },
    ...(activeAscMeta && activeAscMeta.modelingStatus !== 'modeled' ? [{
      label: 'Ascendancy',
      value: `${activeAscMeta.label} (${activeAscMeta.baseClassLabel}) — ${activeAscMeta.notice}`,
      sources: [{
        kind: 'Imported' as const,
        title: `${activeAscMeta.label} (${activeAscMeta.baseClassLabel}, 1.0.0 ascendancy audit)`,
        source: activeAscMeta.id === 'abyssal-lich' || activeAscMeta.id === 'disciple-of-varashta' ? patchNotes : ascendancyTreeSourceUrl,
        patch: ascendancyTreePatch,
        confidence: 'medium',
        note: ascendancyProvenanceNoteFor(activeAscMeta.id),
      }],
    }] : []),
    ...(unscoredAscNotes.length && activeAscendancy ? [{ label: `Unscored ${ascendancyClassLabels[activeAscendancy.class]} nodes`, value: unscoredAscNotes.join(' · '), sources: [src.ascendancyUnscored(activeAscendancy.class)] }] : []),
  ] }
  const ailmentMapSource = activeMapMods?.monster_ailment_threshold_pct
    ? src.mapMod('Map modifier: Increased Ailment Threshold', 'Pinned 1.0.0.1 Waystone Mods table rows 5693–5696 (MapMonsterStunAilmentThreshold1..4 of the Unwavering: T1 30–39%, T2 50–59%, T3–T4 70–79%) and PoB2 CalcOffence.lua:5923. Multiplies Boss and Pack Freeze threshold by (1 + pct/100).')
    : undefined
  const lifeMapSource = activeMapMods?.monster_more_life_pct
    ? src.mapMod('Map modifier: More Monster Life', 'Pinned 1.0.0.1 Waystone Mods table rows 5674–5677 (MapMonsterLifeIncrease1..4 Tough: T1 10–14%, T2 15–19%, T3 20–25%, T4 26–30%). Multiplies monster Life by (1 + pct/100) without scaling Freeze Poise threshold.')
    : undefined
  const freezeLines = (key: 'singleTarget' | 'multipleMobs'): TraceLine[] => {
    const p = freeze[key], label = key === 'singleTarget' ? 'boss' : 'pack target'
    const pressure = metrics.freezePressure[key] / p.targets
    const shocked = `${traceNumber(beforeShock.freezePressure[key])} before Shock ${factor(shock)} = ${traceNumber(metrics.freezePressure[key])}`
    const hasRampedRageFreeze = Boolean(metrics.rageFreeze?.length)
    const rampedRageFreezeLabels = hasRampedRageFreeze
      ? [...new Set(trace.units.flatMap(({ hits }) => hits.flatMap(h => h.hit.trace?.rage && !h.hit.trace.rage.steadyState ? [h.hit.trace.rage.label] : [])))]
      : []
    const rampedRageFreezeSources = rampedRageFreezeLabels.map(name => src.support(name))
    return [
      { label: `Freeze pressure · ${label}`, value: p.targets > 1 ? `${shocked} / ${p.targets} targets = ${traceNumber(pressure)}` : shocked, sources: known([src.scope('freeze_formula', 'Freeze formula'), shock > 1 ? src.scope('shock_uptime', 'Assumed Shock uptime') : undefined]) },
      { label: `Freeze threshold · ${label}`, value: freezeThresholdLine(assumptions, p.threshold, key === 'multipleMobs', activeBossPreset), sources: known([src.scope(key === 'multipleMobs' && assumptions.pack_freeze_threshold !== undefined ? 'pack_freeze_threshold' : 'freeze_threshold', key === 'multipleMobs' ? 'Pack Freeze threshold' : 'Boss Freeze threshold'), ailmentMapSource]) },
      ...(p.firstFreeze ? [
        {
          label: `Buildup per second · ${label}`,
          value: hasRampedRageFreeze
            ? `Ramped from 0 Rage on hit 1 (effective average ${traceNumber(p.firstFreeze.buildupPerSecond)}% per second to 100% Freeze · horizon-averaged Cold pressure ${traceNumber(pressure)} vs threshold ${traceNumber(p.threshold!)})`
            : `100% × ${freezeDamageScale} × ${traceNumber(pressure)} / ${traceNumber(p.threshold!)} = ${traceNumber(p.firstFreeze.buildupPerSecond)}%`,
          sources: known([src.scope('freeze_formula', 'Freeze formula'), ...rampedRageFreezeSources]),
        },
        {
          label: `First Freeze · ${label}`,
          value: p.firstFreeze.seconds === null
            ? 'No modeled buildup'
            : hasRampedRageFreeze
              ? `${traceNumber(p.firstFreeze.seconds)}s (piecewise hit-by-hit Rage ramp from 0 Rage, no carried-over 30 Rage)`
              : `100% / ${traceNumber(p.firstFreeze.buildupPerSecond)}% per second = ${traceNumber(p.firstFreeze.seconds)}s`,
          sources: known([src.scope('first_freeze_model', 'First Freeze projection'), ...rampedRageFreezeSources]),
        },
      ] : []),
      { label: `Useful window · ${label}`, value: p.killSeconds === null ? `${traceNumber(p.window)}s` : `min(${traceNumber(p.declaredWindow)}s, kill time ${traceNumber(p.killSeconds)}s${mapLifeMult > 1 && assumptions.enemy_life !== undefined ? ` at ${traceNumber(assumptions.enemy_life * mapLifeMult)} effective Life` : ''}) = ${traceNumber(p.window)}s`, sources: known([src.scope('freeze_window', 'Freeze usefulness window'), p.killSeconds === null ? undefined : src.scope('enemy_life', 'Enemy Life'), p.killSeconds === null ? undefined : lifeMapSource]) },
      { label: `Control · ${label}`, value: p.firstFreeze?.seconds == null ? `${traceNumber(p.score)} (no Freeze in the model)` : `100 × clamp(2 × (1 − ${traceNumber(p.firstFreeze.seconds)} / ${traceNumber(p.window)}), 0, 1) = ${traceNumber(p.score)}`, sources: one(src.scope('first_freeze_timeliness', 'Timely control preference')) },
    ]
  }
  const freezeSection: TraceSection = { title: 'Freeze', summary: freeze.singleTarget.firstFreeze?.seconds == null ? 'No modeled Freeze' : `First Freeze ${traceNumber(freeze.singleTarget.firstFreeze.seconds)}s boss · ${freeze.multipleMobs.firstFreeze?.seconds == null ? 'none' : `${traceNumber(freeze.multipleMobs.firstFreeze.seconds)}s`} pack`, lines: [
    ...freezeLines('singleTarget'), ...freezeLines('multipleMobs'),
    { label: 'Control used for ranking', value: metric === 'averageDps' ? `(${traceNumber(freeze.singleTarget.score)} + ${traceNumber(freeze.multipleMobs.score)}) / 2 = ${traceNumber(scores.controlScore)}` : `${metricLabels[metric]} control = ${traceNumber(scores.controlScore)}` },
  ] }
  const disciplineLevel = context.snapshot.resources?.disciplineLevel ?? null
  const disciplineSource = src.scope('Discipline', disciplineLevel !== null ? `Discipline Lv ${disciplineLevel}` : 'Discipline')
  const iceArmourUptime = assumptions.ice_armour_uptime ?? 0
  const iceArmourMechanicSource: TraceSource = {
    kind: 'Imported',
    title: 'Ice Armour (Skeletal Frost Mage command)',
    source: context.snapshot.catalog.source.files.minion_skills ? `${context.snapshot.catalog.source.files.minion_skills}#L590-L624` : src.model.source,
    patch: context.snapshot.catalog.source.game_patch,
    confidence: 'high',
    note: 'Pinned 1.0.0 IceArmourSkeletonMageMinion: 40% less Hit damage taken (×0.60, stacking multiplicatively with Meat Shield I and II and Feeding Frenzy I and II), 4 s duration, 6 s cooldown (66.7% base recast ceiling), 4.0 m radius, 1 s cast time. Retaliation Cold damage, Damage over Time, counts-as-Frozen and cast-time displacement remain unscored.',
  }
  const minionLifeSource = src.sceptreMod('L1496-L1501', 'Sceptre minion maximum Life', 'Minions have increased maximum Life (ModItem.lua L1496-L1501). Applies unconditionally to targetable minion Life only, leaving native Energy Shield and Discipline ES unscaled.')
  const infernalistLifeSource = src.ascendancyNode('minion_life_node')
  const poolLines: TraceLine[] = trace.units.flatMap(({ unit, group, pool, scaled }) => {
    if (!pool) return []
    const damageTakenSupports = [pool.meatShieldSupport, pool.feedingFrenzySupport].filter((name): name is NonNullable<typeof name> => name !== undefined)
    const damageTakenText = pool.damageTaken !== 1
      ? ` ÷ ${tiny.format(pool.damageTaken)} damage taken (${damageTakenSupports.length ? damageTakenSupports.join(' + ') : 'Meat Shield I'})`
      : ''
    const masteryPoolNote = pool.baseGemLevel !== undefined
      ? (pool.minionMasteryLevelBonus
          ? ` (base ${pool.baseGemLevel} + ${pool.minionMasteryLevelBonus} from Minion Mastery)`
          : ` (base ${pool.baseGemLevel}, Minion Mastery capped at Lv ${maxEffectiveGemLevel})`)
      : ''
    return [{
      label: unit.name,
      value: `Ally Life ${traceNumber(pool.allyLife)} at gem level ${pool.gemLevel}${masteryPoolNote} × ${tiny.format(pool.lifeMultiplier)} = ${traceNumber(pool.basePool)}${pool.poolRule ? ` → ${traceNumber(pool.pool)} (${pool.poolRule})` : ''}${pool.extraShield ? ` + ${traceNumber(pool.extraShield)} ES${disciplineLevel !== null ? ` (Discipline Lv ${disciplineLevel})` : ''}` : ''}${damageTakenText}${pool.actors > 1 ? ` × ${pool.actors} actors` : ''} × ${pct(pool.present)} present = ${traceNumber(pool.available)} per summon × ${unit.count} = ${traceNumber(scaled.durability)}`,
      sources: known([src.model, ...(pool.baseGemLevel !== undefined ? [src.support('Minion Mastery')] : []), src.group(group, 'presence', `${unit.name} presence`), ...(pool.poolRule?.includes('quality') ? [src.group(group, 'quality', `${unit.name} quality`)] : []), ...(pool.poolRule?.includes('Loyalty') ? [src.support('Loyalty')] : []), ...(pool.sceptreMinionLifePercent || (pool.minionLifePercent && !pool.ascendancyMinionLifePercent) ? [minionLifeSource] : []), ...(pool.ascendancyMinionLifePercent ? [infernalistLifeSource] : []), ...(pool.extraShield > 0 && disciplineSource ? [disciplineSource] : []), ...damageTakenSupports.map(name => src.support(name))]),
    }]
  })
  const iceArmourLines: TraceLine[] = iceArmourUptime > 0 ? [
    { label: 'Pool before Ice Armour', value: traceNumber(beforeShock.durability) },
    {
      label: 'Ice Armour (opt-in command)',
      value: trace.iceArmour > 1
        ? `${factor(trace.iceArmour)} = 1 ÷ (1 − ${pct(iceArmourHitDamageReduction)} × ${pct(iceArmourUptime)} uptime) · 40% less Hit damage taken (active Skeletal Frost Mage)`
        : '×1 (no active Skeletal Frost Mage able to cast)',
      sources: known([src.scope('ice_armour_uptime', 'Ice Armour uptime'), iceArmourMechanicSource]),
    },
    {
      label: 'Unscored Ice Armour assumptions',
      value: '4 m area coverage assumed across targetable minions · 1 s Frost Mage cast-time displacement (DPS and Freeze unchanged) · Hit damage only (DoT, Cold retaliation and counts-as-Frozen unscored)',
      sources: [iceArmourMechanicSource],
    },
    { label: 'Available minion HP pool', value: `${traceNumber(beforeShock.durability)} ${factor(trace.iceArmour)} = ${traceNumber(metrics.durability)}` },
  ] : [{ label: 'Available minion HP pool', value: traceNumber(metrics.durability) }]
  const incomingMapLines: TraceLine[] = mapIncomingMult > 1 && activeMapMods ? (() => {
    const parts = [
      ...(activeMapMods.monster_damage_pct ? [`${factor(1 + activeMapMods.monster_damage_pct / 100)} (+${traceNumber(activeMapMods.monster_damage_pct)}% Monster Dmg)`] : []),
      ...(activeMapMods.monster_speed_pct ? [`${factor(1 + activeMapMods.monster_speed_pct / 100)} (+${traceNumber(activeMapMods.monster_speed_pct)}% Monster Speed)`] : []),
      ...(activeMapMods.monster_extra_damage_pct ? [`${factor(1 + activeMapMods.monster_extra_damage_pct / 100)} (+${traceNumber(activeMapMods.monster_extra_damage_pct)}% Extra Dmg)`] : []),
    ]
    return [{
      label: 'Map incoming monster DPS',
      value: `${factor(mapIncomingMult)} baseline attacker DPS (${parts.join(' × ')}) — shortens Area Power holding time and Power level (scales generic unmitigated attacker DPS, minion elemental and chaos resistances remain unmodeled)`,
      sources: [src.mapMod('Map modifier: Incoming Monster DPS', 'Pinned 1.0.0.1 Waystone Mods table rows 5662–5665 (Painful Damage T1–T4 5–24%), 5668–5669 (Fleeting Speed T3–T4 10–15%) and 5650–5661/5705–5708 (Extra Elemental/Chaos T1–T4 5–24% each, stacked additively). Multiplies generic unmitigated baseline attacker DPS for Area Power holding time while leaving minion elemental and chaos resistances unmodeled.')],
    }]
  })() : []
  const durability: TraceSection = { title: 'Durability', summary: `Available minion HP pool ${traceNumber(metrics.durability)}`, lines: [...poolLines, ...iceArmourLines, ...incomingMapLines] }
  const weights = rankingObjectiveWeights(context.objective)
  const fit: TraceSection = { title: 'Score', summary: `Score ${fine.format(scores.fitScore)}`, lines: [
    { label: 'DPS score', value: `100 × ${traceNumber(metrics.damage[metric])} / best ${traceNumber(context.reference.damage)} (capped at 100) = ${traceNumber(scores.dpsScore)}` },
    { label: 'Durability score', value: `100 × ${traceNumber(metrics.durability)} / best ${traceNumber(context.reference.durability)} (capped at 100) = ${traceNumber(scores.durabilityScore)}` },
    { label: 'Control score', value: traceNumber(scores.controlScore) },
    { label: `Priority · ${weights.label}`, value: `DPS ${pct(weights.damage)} · Durability ${pct(weights.durability)} · Control ${pct(weights.timelyControl)}`, sources: one(src.scope('fit_weights', 'Priority weights')) },
    { label: 'Score', value: `${traceNumber(scores.dpsScore)} × ${pct(weights.damage)} + ${traceNumber(scores.durabilityScore)} × ${pct(weights.durability)} + ${traceNumber(scores.controlScore)} × ${pct(weights.timelyControl)} = ${fine.format(scores.fitScore)}` },
  ] }
  return [{ title: 'Damage per minion type', lines: [], sections: unitSections }, army, freezeSection, durability, fit]
}

function formatRageFactorDetail(rage: RageHitTrace): string {
  if (rage.steadyState) {
    return `${factor(rage.damageMultiplier)} (steady state · ${traceNumber(rage.maxRage)} Rage · ${traceNumber(rage.ragePerHit)}/hit · optional 30-Rage toggle)`
  }
  const intervalPart = rage.hitIntervalSeconds === null ? '0 hits/s' : `${traceNumber(rage.hitIntervalSeconds)}s hit spacing`
  const capPart = rage.timeToMaxSeconds === null ? 'never caps (decay)' : `caps at ${traceNumber(rage.timeToMaxSeconds)}s`
  const flags = [
    ...(rage.decayActive ? ['decay active'] : []),
    ...(rage.icdLimited ? ['0.5s ICD active'] : []),
  ]
  return `${factor(rage.damageMultiplier)} (ramped · avg ${traceNumber(rage.averageRage)}/${traceNumber(rage.maxRage)} Rage over ${traceNumber(rage.horizonSeconds)}s horizon · ${traceNumber(rage.expectedHits)} hits/actor at ${intervalPart} · ${capPart}${flags.length ? ` · ${flags.join(' · ')}` : ''} · per-actor pool, subsequent hits benefit, fresh pull)`
}

function componentSection(hit: HitComponent, damage: Metrics['damage'], freeze: Metrics['damage'], supports: string[], group: string, src: ReturnType<typeof traceSources>, assumptions: DamageAssumptions): TraceSection {
  const t = hit.trace!
  const raw = hit.nonCritical.raw
  const types = presentTypes(raw)
  const sceptreDamageSource = src.sceptreMod('L629-L636', 'Sceptre increased Damage', 'Allies in your Presence deal increased Damage (ModItem.lua L629-L636). Scales all modeled hits and hit-derived Poison and Freeze. Assumes minions stay in your Presence.')
  const infernalistDamageSource = src.ascendancyNode('minion_damage_node')
  const factorSources = (label: string): TraceSource[] => label === 'Muster' || label === 'Damage multiplier' ? known([src.scope(`${group}.damageMultiplier`, label)])
    : label === 'Sceptre increased Damage' ? [sceptreDamageSource]
    : label === infernalistNodes.minion_damage_node.traceLabel ? [infernalistDamageSource]
    : t.increasedDamage && t.increasedDamage.sceptrePercent > 0 && t.increasedDamage.ascendancyPercent > 0 && label === `Increased Damage (sceptre + ${infernalistNodes.minion_damage_node.traceLabel})` ? [sceptreDamageSource, infernalistDamageSource]
    : label === 'Gem quality' || label === 'Bind Spectre quality' ? [src.group(group, 'quality', label)]
    : label === 'After Pierce' ? known([src.scope('pierce_delivery', 'Pierce delivery')]) : [src.support(label)]
  const resistance = (type: DamageType) => assumptions[`enemy_${type as Exclude<DamageType, 'physical'>}_resistance`] ?? 0
  const mixedCold = types.includes('cold') && types.length > 1
  const addedAttackText = t.sceptreAddedAttack
    ? (['physical', 'fire', 'cold', 'lightning'] as const)
      .filter(type => t.sceptreAddedAttack![type] !== undefined)
      .map(type => `${typeLabels[type]} ${span(t.sceptreAddedAttack![type]!)}`)
      .join(' · ')
    : null
  const isSpectreAdded = spectreProfiles.includes(t.profile)
  const addedAttackDetail = addedAttackText
    ? `${addedAttackText}${t.sceptreAddedAttackScale && t.sceptreAddedAttackScale !== 1 ? ` ×${tiny.format(t.sceptreAddedAttackScale)} skill base multiplier` : ''}${t.profile === 'arsonist' ? ' (enters before 70% Phys to Fire conversion)' : t.profile === 'vaal_guard' ? ' (enters before 20% Phys to Fire conversion · 1.0 Spectre estimate without Spectre fixup)' : isSpectreAdded ? ' (1.0 Spectre estimate: enters base attack hit without Spectre fixup)' : ' (enters base attack hit)'}`
    : null
  const addedAttackSource: TraceSource = isSpectreAdded
    ? {
        kind: 'Assumption',
        title: 'Sceptre added Attack damage on Spectre (1.0 estimate)',
        source: `${sceptreModSourceUrl}#L577-L612`,
        patch: src.model.patch,
        confidence: 'low-medium',
        note: 'Allies in your Presence added Attack damage (ModItem.lua L577-L612) enters Attack Spectres at ×1 (times skill base multiplier) without the pre-1.0 Spectre base-attack fixup or unverified SummonSpectrePlayer hidden +25% final-damage scaling. Assumes minions stay in your Presence.',
      }
    : src.sceptreMod('L577-L612', 'Sceptre added Attack damage', 'Allies in your Presence deal added Attack Physical, Fire, Cold or Lightning Damage (ModItem.lua L577-L612). Applies to Attack minions only before skill conversion and support multipliers. Assumes minions stay in your Presence.')
  const addedAttackColdRange = assumptions.added_attack_cold
  const addedAttackColdApplied = Boolean(
    addedAttackColdRange
    && (addedAttackColdRange[0] > 0 || addedAttackColdRange[1] > 0)
    && !spectreProfiles.includes(t.profile)
    && !['mage_current', 'storm_mage', 'cleric'].includes(t.profile)
    && (t.base.cold[0] > 0 || t.base.cold[1] > 0),
  )
  const addedAttackColdSource: TraceSource | null = addedAttackColdApplied
    ? {
        kind: 'Your input',
        title: `Added Cold damage to Attacks (${traceNumber(addedAttackColdRange![0])}–${traceNumber(addedAttackColdRange![1])})`,
        source: 'Planning / caller override: added_attack_cold',
        patch: src.model.patch,
        confidence: 'high',
        note: 'User-supplied flat added Cold damage range applied to modeled non-Spectre attack base hits.',
      }
    : null
  const baseHitLabel = t.gemLevel === null
    ? 'Base hit'
    : t.baseGemLevel != null
      ? (t.minionMasteryLevelBonus
          ? `Base hit at gem level ${t.gemLevel} (base ${t.baseGemLevel} + ${t.minionMasteryLevelBonus} Minion Mastery)`
          : `Base hit at gem level ${t.gemLevel} (base ${t.baseGemLevel}, Minion Mastery capped at Lv ${maxEffectiveGemLevel})`)
      : `Base hit at gem level ${t.gemLevel}`
  const lines: TraceLine[] = [
    { label: baseHitLabel, value: hitText(t.base), sources: known([src.base(t.profile), t.baseGemLevel != null ? src.support('Minion Mastery') : undefined, addedAttackColdSource ?? undefined]) },
    ...(addedAttackDetail ? [{ label: 'Sceptre added Attack damage', value: addedAttackDetail, sources: [addedAttackSource] }] : []),
    ...t.supportSteps.map(step => ({ label: step.label, value: `${step.effect} → ${hitText(step.hit)}`, sources: step.kind === 'unholy_might' && t.unholyMight ? src.lichUnholyMight(t.unholyMight) : [src.support(step.label)] })),
    ...t.factors.map(f => {
      const combinedInc = t.increasedDamage && t.increasedDamage.sceptrePercent > 0 && t.increasedDamage.ascendancyPercent > 0 && f.label === `Increased Damage (sceptre + ${infernalistNodes.minion_damage_node.traceLabel})`
      const isRageFactor = t.rage !== undefined && f.label === t.rage.label
      const value = isRageFactor
        ? formatRageFactorDetail(t.rage!)
        : combinedInc
          ? `${factor(f.value)} (+${traceNumber(t.increasedDamage!.sceptrePercent)}% sceptre + +${traceNumber(t.increasedDamage!.ascendancyPercent)}% ${infernalistNodes.minion_damage_node.traceLabel} = +${traceNumber(t.increasedDamage!.totalPercent)}% increased Damage, additive)`
          : factor(f.value)
      const sources = isRageFactor
        ? known([
            ...factorSources(f.label),
            t.rage!.steadyState
              ? src.scope('rage_mode', 'Rage mode override')
              : src.scope('armour_break_horizon_seconds', 'Fight horizon (Armour Break & Rage)'),
          ])
        : factorSources(f.label)
      return { label: f.label, value, sources }
    }),
    { label: 'Hit before defenses', value: `${hitText(raw)} · average ${traceNumber(average(raw))}` },
    {
      label: 'Critical strikes',
      value: (() => {
        const critRed = assumptions.map_mods?.monster_reduced_extra_crit_pct ?? 0
        const multText = critRed > 0
          ? `${factor(t.critMultiplier)} damage (×2 base with ${traceNumber(critRed)}% reduced Extra Crit Damage map mod)`
          : `${factor(t.critMultiplier)} damage`
        return t.baseCritChance === t.critChance
          ? `${pct(t.critChance)} chance · ${multText}`
          : `${pct(t.baseCritChance)} base chance → ${pct(t.critChance)} with Controlled Destruction · ${multText}`
      })(),
      sources: known([
        src.model,
        t.baseCritChance === t.critChance ? undefined : src.support('Controlled Destruction'),
        (assumptions.map_mods?.monster_reduced_extra_crit_pct ?? 0) > 0
          ? src.mapMod('Map modifier: Reduced Extra Critical Damage', 'Pinned 1.0.0.1 Waystone Mods table rows 5756–5759 (MapMonstersBaseSelfCriticalMultiplier1..4 of Obstruction: T1 15–19%, T2 20–25%, T3–T4 26–30%). Scales crit extra damage bonus (critMultiplier − 1) by (1 − pct/100).')
          : undefined,
      ]),
    },
    ...(types.includes('physical') ? [{
      label: 'Enemy armour',
      value: t.mitigation.nonCritical.armourBreakApplied
        ? `${traceNumber(assumptions.enemy_armour ?? 0)} → Fully Broken Armour (0 Armour + ${pct(fullyBrokenArmourPhysicalDamageTakenIncrease)} Physical hit damage taken at ${pct(t.mitigation.nonCritical.armourBreakUptime ?? 0)} uptime → ${factor(t.mitigation.nonCritical.factor.physical)} · ${factor(t.mitigation.critical.factor.physical)} on crits, unbroken ${pct(t.mitigation.nonCritical.physicalReduction)} less · ${pct(t.mitigation.critical.physicalReduction)} on crits)`
        : `${traceNumber(assumptions.enemy_armour ?? 0)} → ${pct(t.mitigation.nonCritical.physicalReduction)} less Physical · ${pct(t.mitigation.critical.physicalReduction)} on crits`,
      sources: known([src.scope('enemy_armour', 'Enemy armour'), ...(t.mitigation.nonCritical.armourBreakApplied ? [assumptions.armour_break_uptime !== undefined ? src.scope('armour_break_uptime', 'Armour Break uptime override') : src.scope('armour_break_horizon_seconds', 'Armour Break fight horizon')] : [])]),
    }] : []),
    ...types.filter(type => type !== 'physical').map(type => {
      const baseRes = resistance(type)
      const mapEleRes = type !== 'chaos' ? (assumptions.map_mods?.monster_elemental_resistance_pct ?? 0) : 0
      const postMapRes = type !== 'chaos' ? effectiveMapElementalResistance(baseRes, assumptions.map_mods) : baseRes
      const pen = type !== 'chaos' ? (t.mitigation.nonCritical.elementalPenetration ?? 0) : 0
      const mapResSource = mapEleRes > 0
        ? src.mapMod('Map modifier: Monster Elemental Resistances', 'Pinned 1.0.0.1 Waystone Mods table rows 5678–5681 (MapMonsterElementalResistances1..4 of the Prism: T1 20–24%, T2 25–29%, T3 30–34%, T4 35–40%). Adds to enemy Cold, Fire and Lightning resistance up to the 75% monster base max cap before Elemental Penetration without lowering explicit overrides above 75%.')
        : undefined
      const resPrefix = mapEleRes > 0
        ? (baseRes > monsterBaseMaxResistancePercent
            ? `${fine.format(baseRes)}% (preserved above ${monsterBaseMaxResistancePercent}% cap with +${fine.format(mapEleRes)}% map mod)`
            : baseRes + mapEleRes > monsterBaseMaxResistancePercent
              ? `${fine.format(baseRes)}% + ${fine.format(mapEleRes)}% map mod = ${fine.format(postMapRes)}% (${monsterBaseMaxResistancePercent}% cap)`
              : `${fine.format(baseRes)}% + ${fine.format(mapEleRes)}% map mod = ${fine.format(postMapRes)}%`)
        : `${fine.format(baseRes)}%`
      if (pen > 0) {
        const effRes = effectiveElementalHitResistance(postMapRes, pen)
        const value = postMapRes <= 0
          ? `${resPrefix} (Elemental Penetration ${fine.format(pen)}% cannot lower resistance below 0%) → ${factor(t.mitigation.nonCritical.factor[type])}`
          : postMapRes < pen
            ? `${resPrefix} − ${fine.format(pen)}% Elemental Penetration = ${fine.format(effRes)}% effective (0% floor) → ${factor(t.mitigation.nonCritical.factor[type])}`
            : `${resPrefix} − ${fine.format(pen)}% Elemental Penetration = ${fine.format(effRes)}% effective → ${factor(t.mitigation.nonCritical.factor[type])}`
        return {
          label: `Enemy ${typeLabels[type]} resistance`,
          value,
          sources: known([src.scope(`enemy_${type}_resistance`, `Enemy ${typeLabels[type]} resistance`), mapResSource, src.support('Elemental Penetration')]),
        }
      }
      return {
        label: `Enemy ${typeLabels[type]} resistance`,
        value: `${resPrefix} → ${factor(t.mitigation.nonCritical.factor[type])}`,
        sources: known([src.scope(`enemy_${type}_resistance`, `Enemy ${typeLabels[type]} resistance`), mapResSource]),
      }
    }),
    { label: 'Average hit after defenses', value: `${traceNumber(average(hit.nonCritical.mitigated))} · crit ${traceNumber(average(hit.critical.mitigated))}` },
    // Freeze reads only the mitigated Cold part, so mixed hits show it on its own.
    ...(mixedCold ? [{ label: 'Cold hit after defenses', value: `${traceNumber(mean(hit.nonCritical.mitigated.cold))} · crit ${traceNumber(mean(hit.critical.mitigated.cold))}` }] : []),
    { label: 'Base action time', value: t.timing.cooldown !== undefined && t.timing.attackTime !== undefined ? `1 action every ${traceNumber(t.timing.baseInterval)}s (${traceNumber(t.timing.attackTime)}s attack time, ${traceNumber(t.timing.cooldown)}s cooldown)` : `1 action every ${traceNumber(t.timing.baseInterval)}s`, sources: ['powered_zealot', 'plague_harvester', 'unearthed_runecaster', 'faridun_impaler', 'forgotten_stag', 'ravenous_swarm'].includes(t.profile) ? [src.model, src.base(t.profile)] : [src.model] },
    ...t.timing.speedFactors.map((f, idx) => {
      let value = factor(f.value)
      const cooldownBound = t.timing.cooldown !== undefined && t.timing.attackTime !== undefined && t.timing.cadence === t.timing.cooldown
      const inc = idx === 0 ? t.timing.increasedSpeed : undefined
      if (inc) {
        const anchor = inc.kind === 'cast' ? 'L1067-L1070' : 'L1049-L1052'
        const speedName = inc.kind === 'cast' ? 'Cast Speed' : 'Attack Speed'
        const sceptreSource = src.sceptreMod(
          anchor,
          `Sceptre increased ${speedName}`,
          `Allies in your Presence have increased ${speedName} (ModItem.lua ${anchor}). Stacks additively with ${inc.kind === 'cast' ? 'Rapid Casting I/II (+15%/+20%)' : 'Rapid Attacks I/II (+15%/+20%)'} and multiplicatively with MORE speed modifiers. Assumes minions stay in your Presence.`,
        )
        if (inc.supportLabel) {
          const marginal = (1 + inc.totalPercent / 100) / (1 + inc.allyPercent / 100)
          value = cooldownBound
            ? `${factor(f.value)} (${inc.supportPercent}% ${inc.supportLabel} + ${traceNumber(inc.allyPercent)}% sceptre = +${traceNumber(inc.totalPercent)}% increased ${speedName} · cooldown-bound at ${traceNumber(t.timing.cooldown!)}s · 0% Explosive Grenade speed gain, speeds only unscored basic attacks)`
            : `${factor(f.value)} (${inc.supportPercent}% ${inc.supportLabel} + ${traceNumber(inc.allyPercent)}% sceptre = +${traceNumber(inc.totalPercent)}% increased ${speedName} · additive, marginal ${inc.supportLabel} gain ${factor(marginal)})`
          return { label: `${f.label} action speed`, value, sources: [src.support(inc.supportLabel), sceptreSource] }
        }
        value = cooldownBound
          ? `${factor(f.value)} (+${traceNumber(inc.allyPercent)}% sceptre ${speedName} · cooldown-bound at ${traceNumber(t.timing.cooldown!)}s · 0% Explosive Grenade speed gain, speeds only unscored basic attacks)`
          : `${factor(f.value)} (+${traceNumber(inc.allyPercent)}% sceptre ${speedName} · assumes minions stay in your Presence)`
        return { label: `${f.label} action speed`, value, sources: [sceptreSource] }
      }
      if (f.label === 'Rapid Attacks I' || f.label === 'Rapid Attacks II') {
        const incPct = f.label === 'Rapid Attacks II' ? 20 : 15
        const rampPct = f.label === 'Rapid Attacks II' ? 17 : 13
        if (cooldownBound) {
          value = `${factor(f.value)} (cooldown-bound at ${traceNumber(t.timing.cooldown!)}s · 0% Explosive Grenade speed gain, speeds only unscored basic attacks)`
        } else if (t.rage && !t.rage.steadyState) {
          value = `${factor(f.value)} (${incPct}% increased Attack Speed · stacks additively with unmodeled minion attack speed · accelerates ${t.rage.label} ramp to avg ${traceNumber(t.rage.averageRage)} Rage over ${traceNumber(t.rage.horizonSeconds)}s)`
        } else if (t.rage?.steadyState || supports.includes('Rage I') || supports.includes('Rage II') || supports.includes('Rage')) {
          value = `${factor(f.value)} (${incPct}% increased Attack Speed · stacks additively with unmodeled minion attack speed · ~${rampPct}% shorter ramp-up, steady-state 30 Rage active)`
        } else {
          value = `${factor(f.value)} (${incPct}% increased Attack Speed · stacks additively with unmodeled minion attack speed)`
        }
      } else if ((f.label === 'Multishot I' || f.label === 'Multishot II') && cooldownBound) {
        value = `${factor(f.value)} (cooldown-bound at ${traceNumber(t.timing.cooldown!)}s · 0% Explosive Grenade speed penalty · extra grenades count distinct pack targets only, no single-target overlap modeled)`
      }
      const extra = (f.label === 'Multishot I' || f.label === 'Multishot II') && cooldownBound ? known([src.model, src.scope('hit_coverage', 'Hit coverage')]) : []
      return { label: `${f.label} action speed`, value, sources: [src.support(f.label), ...extra] }
    }),
    { label: 'Actions per second', value: traceNumber(t.timing.actionsPerSecond) },
    { label: 'Firing uptime', value: pct(t.timing.uptime), sources: known([t.timing.uptimeScope ? src.scope(t.timing.uptimeScope, uptimeTitles[t.timing.uptimeScope] ?? 'Firing uptime') : undefined, src.scope('uptime_basis', 'Firing basis')]) },
    ...(t.timing.actors > 1 ? [{ label: 'Actors per summon', value: String(t.timing.actors), sources: [src.actors(t.profile)] }] : []),
    { label: 'Hits per second', value: `${traceNumber(hit.nonCritical.rate)} normal · ${traceNumber(hit.critical.rate)} crit` },
    ...(hit.poison ? (() => {
      const poisonSupports = supports.filter(s =>
        s === 'Escalating Poison'
        || s === 'Deadly Poison I'
        || s === 'Deadly Poison II'
        || s === 'Swift Affliction I'
        || s === 'Swift Affliction II',
      )
      const cap = hit.poison.maxStacks ?? poisonMaxStacks
      const supportPart = poisonSupports.length ? ` · ${poisonSupports.join(', ')}` : ''
      const chaosRes = assumptions.enemy_chaos_resistance ?? 0
      const chaosPart = ` · Enemy Chaos resistance ${fine.format(chaosRes)}% → ${factor(1 - chaosRes / 100)}`
      return [{
        label: 'Poison',
        value: `${pct(hit.poison.chance)} chance · ${traceNumber(hit.poison.duration)}s · ${pct(hit.poison.perSecond)} of the Physical and Chaos hit per second · max ${cap} ${cap === 1 ? 'stack' : 'stacks'}/target${supportPart}${chaosPart}`,
        sources: known([src.model, ...poisonSupports.map(s => src.support(s)), src.scope('enemy_chaos_resistance', 'Enemy Chaos resistance')]),
      }]
    })() : []),
    { label: 'DPS · boss', value: hit.packOnly ? 'Pack only' : traceNumber(damage.singleTarget) },
    { label: 'DPS · pack', value: `× ${traceNumber(hit.packTargets)} expected targets = ${traceNumber(damage.multipleMobs)}`, sources: known([src.scope('hit_coverage', 'Hit coverage'), src.scope('pack_formation', 'Pack formation'), supports.includes('Multishot I') ? src.support('Multishot I') : supports.includes('Multishot II') ? src.support('Multishot II') : undefined, supports.includes('Magnified Area II') ? src.scope('magnified_area', 'Magnified Area II') : supports.includes('Magnified Area I') ? src.scope('magnified_area', 'Magnified Area I') : undefined]) },
    ...(freeze.singleTarget > 0 || freeze.multipleMobs > 0 ? [{ label: 'Freeze pressure', value: `${hit.freezeMultiplier !== 1 ? `Cold per second ${factor(hit.freezeMultiplier)} native buildup = ` : 'Cold per second = '}${traceNumber(freeze.singleTarget)} boss · ${traceNumber(freeze.multipleMobs)} pack before Shock`, sources: known([src.scope('freeze_formula', 'Freeze formula')]) }] : []),
  ]
  return { title: hit.component, summary: `Boss ${traceNumber(damage.singleTarget)} · Pack ${traceNumber(damage.multipleMobs)} per summon`, lines }
}

// Short plain-text trace for issue reports. Key lines first, so trimming from the end keeps the most useful lines.
export function compactTraceLines(context: TraceContext, candidate: TraceCandidate, rank: number, code: string, trace: LineupTrace = traceLineup(context, candidate)) {
  const { metrics, freeze, scores, shock, iceArmour, armourBreak } = trace
  const seconds = (value: number | null | undefined) => value == null ? 'none' : `${traceNumber(value)}s`
  const weights = rankingObjectiveWeights(context.objective)
  const disciplineNote = context.snapshot.resources?.disciplineLevel != null && (context.snapshot.resources?.extraShield ?? 0) > 0
    ? ` · Discipline Lv ${context.snapshot.resources.disciplineLevel} (+${traceNumber(context.snapshot.resources.extraShield!)} ES, 0 Spirit)`
    : ''
  const iceArmourNote = iceArmour > 1
    ? ` · Ice Armour ${factor(iceArmour)} (${pct(context.assumptions.ice_armour_uptime ?? 0)} uptime, 40% less Hit damage, Durability only)`
    : ''
  const sceptreModsText = formatSceptreMods(context.assumptions.sceptre_mods ?? context.snapshot.resources?.sceptreMods)
  const activeMapMods = resolveEffectiveMapModifiers(context.assumptions, context.snapshot.resources?.mapMods)
  const mapModsText = formatMapModifiersSummary(activeMapMods)
  const effColdRes = effectiveMapElementalResistance(context.assumptions.enemy_cold_resistance ?? 0, activeMapMods)
  const effFireRes = effectiveMapElementalResistance(context.assumptions.enemy_fire_resistance ?? 0, activeMapMods)
  const effLightningRes = effectiveMapElementalResistance(context.assumptions.enemy_lightning_resistance ?? 0, activeMapMods)
  const activeAscendancy = context.assumptions.ascendancy ?? context.snapshot.resources?.ascendancy?.config
  const activeAscMeta = activeAscendancy ? getAscendancyMeta(activeAscendancy.class) : null
  const ascendancyScoredText = formatAscendancyScoredSummary(activeAscendancy)
  const ascendancyUnscoredNotes = unscoredAscendancyNotes(activeAscendancy)
  const armourBreakModeText = armourBreak.source === 'derived'
    ? `derived: ${pct(armourBreak.uptime)} over ${traceNumber(armourBreak.horizonSeconds)} s horizon`
    : `manual: ${pct(armourBreak.uptime)} uptime`
  const armourBreakNote = armourBreak.armourBreakPerSecond > 0
    ? ` · Armour Break ${traceNumber(armourBreak.armourBreakPerSecond)}/s (${armourBreak.timeToFullBreakSeconds === null ? '0 target Armour' : `breaks ${traceNumber(armourBreak.enemyArmour)} Armour in ${traceNumber(armourBreak.timeToFullBreakSeconds)}s`}${armourBreak.active ? `, 0 Armour + 25% Physical hit damage taken (${armourBreakModeText})` : `, inactive (${armourBreakModeText})`})`
    : ''
  return [
    `Lineup #${rank} (${code}) · ranked for ${metricLabels[context.metric]} · Priority ${weights.label}`,
    ...(sceptreModsText ? [`Sceptre ally mods: ${sceptreModsText}`] : []),
    ...(ascendancyScoredText ? [`Ascendancy: ${ascendancyScoredText}`] : activeAscMeta && activeAscMeta.modelingStatus !== 'modeled' ? [`Ascendancy: ${activeAscMeta.label} (${activeAscMeta.baseClassLabel}) — ${activeAscMeta.shortNotice}`] : []),
    ...(ascendancyUnscoredNotes.length && activeAscendancy ? [`Unscored ${ascendancyClassLabels[activeAscendancy.class]} nodes: ${ascendancyUnscoredNotes.join(' · ')}`] : []),
    ...(mapModsText ? [`Map modifiers: ${mapModsText}`] : []),
    ...(context.target?.bossPreset ? [`Boss preset: ${context.target.bossPreset.name} (L${context.target.bossPreset.level}${context.target.bossPreset.varietyRow !== null ? `, monster variety row ${context.target.bossPreset.varietyRow}` : ''})`] : []),
    `Boss DPS ${traceNumber(metrics.damage.singleTarget)} · Pack DPS ${traceNumber(metrics.damage.multipleMobs)} · Average ${traceNumber(metrics.damage.averageDps)} · Shock ${factor(shock)}${armourBreakNote}`,
    `Score ${fine.format(scores.fitScore)} = DPS ${traceNumber(scores.dpsScore)} × ${pct(weights.damage)} + Durability ${traceNumber(scores.durabilityScore)} × ${pct(weights.durability)} + Control ${traceNumber(scores.controlScore)} × ${pct(weights.timelyControl)}`,
    `First Freeze boss ${seconds(freeze.singleTarget.firstFreeze?.seconds)} vs threshold ${freeze.singleTarget.threshold === null ? 'unknown' : traceNumber(freeze.singleTarget.threshold)} · pack ${seconds(freeze.multipleMobs.firstFreeze?.seconds)} vs ${freeze.multipleMobs.threshold === null ? 'unknown' : traceNumber(freeze.multipleMobs.threshold)}`,
    `Available minion HP pool ${traceNumber(metrics.durability)}${disciplineNote}${iceArmourNote}`,
    ...trace.units.map(({ unit, contribution, hits }) => {
      const muster = unit.supports?.includes('Muster') && unit.damage_multiplier !== undefined && unit.damage_multiplier !== 1 ? ` · Muster ${factor(unit.damage_multiplier)}` : ''
      const rage = hits.find(h => h.hit.trace?.rage)?.hit.trace?.rage
      const ragePart = rage
        ? rage.steadyState
          ? ` · ${rage.label} ${factor(rage.damageMultiplier)} (steady ${traceNumber(rage.maxRage)} Rage)`
          : ` · ${rage.label} ${factor(rage.damageMultiplier)} (ramped avg ${traceNumber(rage.averageRage)}/${traceNumber(rage.maxRage)} Rage over ${traceNumber(rage.horizonSeconds)}s)`
        : ''
      const hasMastery = hasMinionMastery(unit.supports)
      const effLevel = unit.effective_level == null ? null : effectiveGemLevelWithSupports(unit.effective_level, unit.supports)
      const levelText = effLevel === null
        ? 'unknown'
        : hasMastery
          ? (effLevel > unit.effective_level! ? `${effLevel} (base ${unit.effective_level} + 1 Minion Mastery)` : `${effLevel} (capped at Lv ${maxEffectiveGemLevel})`)
          : String(effLevel)
      return `${unit.count} × ${unit.name} · level ${levelText}${muster}${ragePart} · per summon boss ${traceNumber(contribution.damage.singleTarget)}, pack ${traceNumber(contribution.damage.multipleMobs)}, Freeze ${traceNumber(contribution.freezePressure.singleTarget)} · supports ${unit.supports?.length ? unit.supports.join(', ') : 'none'}`
    }),
    `Target · level ${context.assumptions.enemy_level ?? 'unknown'} · armour ${traceNumber(context.assumptions.enemy_armour ?? 0)} · Cold / Fire / Lightning ${effColdRes}% / ${effFireRes}% / ${effLightningRes}% · Chaos ${context.assumptions.enemy_chaos_resistance ?? 0}%${(context.assumptions.rage_mode ?? defaultRageMode) === 'steady' ? ' · Rage mode: steady-state 30 Rage' : ` · Fight horizon: ${traceNumber(context.assumptions.armour_break_horizon_seconds ?? defaultArmourBreakHorizonSeconds)}s`}`,
  ]
}

// Distinct sources in first-use order, so chips can point at a numbered list.
export function collectTraceSources(sections: TraceSection[]) {
  const found = new Map<string, TraceSource>()
  const visit = (section: TraceSection) => {
    for (const line of section.lines) for (const source of line.sources ?? []) {
      const key = traceSourceKey(source)
      if (!found.has(key)) found.set(key, source)
    }
    section.sections?.forEach(visit)
  }
  sections.forEach(visit)
  return [...found.entries()].map(([key, source], index) => ({ key, index: index + 1, source }))
}
// Every displayed field is part of the identity, so two inputs that share evidence keep their own footnotes.
export const traceSourceKey = (source: TraceSource) => JSON.stringify([source.kind, source.title, source.source, source.patch, source.confidence, source.note])
