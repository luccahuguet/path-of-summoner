import { hasNoModeledHits, minionActionTiming } from './minion-budget.ts'
import type { AssumptionEvidence, SceptreMods } from './minion-budget.ts'
import type { PlanningCatalog } from './minion-planning.ts'

export const bruteCoverageWarning = 'Skeletal Brute estimates cover basic attacks only, a partial automatic gameplay profile. Bonebreaker strike/shockwave, Stun, quality effects and Shattering Roar are unmodeled. Rankings may undervalue Brutes.'
export const wolfCoverageWarning = 'Wolf Pack estimates cover basic attacks only. Leap Slam, Pounce-generated wolves and alternate attack-speed quality are unmodeled. Default Companion limit is one Wolf Pack or one Rhoa. Rankings do not cover full Wolf gameplay.'
export const clericCoverageWarning = 'Skeletal Cleric scores native capacity and Undead Muster credit only. Healing and skeleton resurrection are unmodeled.'
export const rhoaCoverageWarning = 'Rhoa Companion estimates cover unmounted automatic beak attacks and its native Life pool only. Riding and mounted benefits are unmodeled, and a mounted Rhoa makes no beak attacks. Default Companion limit is one Wolf Pack or one Rhoa.'
export const ravenousSwarmCoverageWarning = 'Ravenous Swarm is an opt-in Tier 4 Uncut Spirit Gem (30 Spirit, max 1) scored at its steady-state 3–7 Swarm cap (Lv 1–40) with melee uptime for Physical hits, 100% Poison Chaos DoT (shared 1-stack cap per target) and native Armour Break on hit (1–500 across Lv 1–40, scoring steady-state Fully Broken Armour at Armour Break uptime when target Armour > 0). Break ramp-up time, 0.5 s spawn ramp-up (1.5–3.5 s to reach cap), slow movement (24) and unexported attack AoE radius (follows unknown pack coverage) remain unscored. Swarms are untargetable Beasts with 0 defensive capacity (even with Meat Shield I or II) and 0 Muster credit.'
// Opt-in Bind Spectre attack species (REFERENCES.md, pos-t206, pos-t206.2, pos-t206.4, pos-t206.5 & pos-5s5p.7.1), keyed by group id.
export const spectreAttackCoverageWarnings: Record<string, string> = {
  'vaal-guard': 'Vaal Guard estimates cover Explosive Grenade only, one grenade per 2 s cooldown. Basic attacks and Oil Grenade Exposure are unscored. Multishot I and II use the 2 s cooldown cadence (0% grenade speed penalty) and count extra grenades as distinct pack targets only (single-target grenade overlap is unmodeled). Pierce I and II stay excluded by model convention. Default Spirit 32 is a GhazzyTV 1.0 creator observation (2026-12-13, base vs build-reduced unknown, medium-low confidence) and can be overridden under Custom base Spirit. Muster credit assumes the Bind Spectre Undead skill type covers this non-Undead monster.',
  'gargantuan-wasp': 'Gargantuan Wasp estimates score its unexported combo attack as one full hit every 1.755 s. Dash and Life Leech are unscored. Muster credit assumes the Bind Spectre Undead skill type covers this non-Undead monster.',
  'plague-harvester': 'Plague Harvester estimates score its unexported combo attack as one melee Physical hit every 1.755 s (pinned 1.0.0 Spectres.lua stats match Gargantuan Wasp identically and differ only in name, metadata ID, and Act 2 spawns). Combo multipliers, melee splash, Dash and Life Leech are unscored. Default Spirit 60 is a GhazzyTV 1.0 creator observation (2026-12-13, base vs build-reduced unknown, medium-low confidence) and can be overridden under Custom base Spirit. Muster credit assumes the Bind Spectre Undead skill type covers this non-Undead monster.',
  'faridun-impaler': 'Faridun Impaler estimates score Basic Attack only as one melee Physical hit every 1.5 s using estimated 1.0 Spectre attack scaling. Combo-stage multipliers (0.8x to 0.4x), Spear Throw (8 s cooldown), Cascade (10 s), Arena (30 s), Stab, 34% Bleed chance and AI skill rotation are unsourced and unscored. Default Spirit 67 is pre-1.0 and can be overridden under Custom base Spirit. Muster credit assumes the Bind Spectre Undead skill type covers this non-Undead Humanoid monster.',
  'forgotten-stag': 'Forgotten Stag estimates score Basic Attack only as one melee Physical hit every 1.5 s using estimated 1.0 Spectre attack scaling. Corrupted Blood, tentacles (GAFallenStagTentacles), Charge Impact (GAFallenGodStagChargeImpact), TCFallenStag and AI skill rotation are unsourced and unscored. Default Spirit 65 is a GhazzyTV 1.0 creator observation (2026-12-13, base vs build-reduced unknown, medium-low confidence) and can be overridden under Custom base Spirit. Muster credit assumes the Bind Spectre Undead skill type covers this non-Undead monster.',
}
// Opt-in Bind Spectre spell species (REFERENCES.md, pos-t206.1 & pos-t206.6).
export const poweredZealotCoverageWarning = 'Powered Zealot estimates score Spark only as an unsourced single hit per 1.2 s cast on the primary target using the 1.0 Bind Spectre spell estimate (×1.25). Spark Nova, Lightning Blast, basic attacks, wandering Spark hit counts and AI skill rotation are unmodeled. Default Spirit 55 is pre-1.0 and can be overridden under Custom base Spirit. Muster credit assumes the Bind Spectre Undead skill type covers this non-Undead monster.'
export const unearthedRunecasterCoverageWarning = 'Unearthed Runecaster estimates score Basic Spell only as a 1.33 s Fire and Cold projectile using the 1.0 Bind Spectre spell estimate (×1.25) with standard 1.0× Cold Freeze buildup. Rune Blast (6 s cooldown Fire AoE with 40% Ignite chance), Ignite damage and AI skill rotation are unsourced and unscored. Default Spirit 60 is pre-1.0 and can be overridden under Custom base Spirit.'
export const spectreCoverageWarnings: Record<string, string> = {
  ...spectreAttackCoverageWarnings,
  'powered-zealot': poweredZealotCoverageWarning,
  'unearthed-runecaster': unearthedRunecasterCoverageWarning,
}
export const stormCoverageWarning = 'Storm Mage estimates include base Arc and standard quality. Shocked-target pulses, alternate cast-speed quality and Death Storm are unmodeled.'

// Units belong to the fields, so unknown values retain their meaning and units.
export const deliveryFields = {
  base_interval_seconds: ['Base action interval', 's'],
  actor_range_units: ['Raw actor attackRange', 'game units'],
  melee_reach_metres: ['Effective melee reach', 'm'],
  firing_distance_metres: ['Effective firing distance', 'm'],
  acquisition_distance_metres: ['AI acquisition distance', 'm'],
  projectile_speed_metres_per_second: ['Projectile speed', 'm/s'],
  projectile_lifetime_ms: ['Projectile lifetime', 'ms'],
  impact_radius_units: ['Base impact radius', 'game units'],
  chain_distance_metres: ['Chain jump distance', 'm'],
  detonation_time_ms: ['Base detonation time', 'ms'],
} as const

export interface MinionDelivery {
  version: 1
  actor: string
  skill: string
  action: 'attack' | 'cast'
  components: string[]
  values: Record<keyof typeof deliveryFields, Omit<AssumptionEvidence, 'patch'> & {
    value: number | null
    kind: 'sourced' | 'measured' | 'assumed' | 'unknown'
  }>
}

const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 })
export function minionDeliveryDetails(catalog: PlanningCatalog, skill: PlanningCatalog['skills'][number]) {
  return Object.entries(deliveryFields).map(([key, [label, unit]]) => {
    const entry = skill.delivery.values[key as keyof typeof deliveryFields]
    const [file, fragment] = entry.source.split('#')
    return {
      ...entry, label, unit, patch: catalog.source.game_patch, commit: catalog.source.commit,
      source: `${catalog.source.files[file]}${fragment ? `#${fragment}` : ''}`,
      text: entry.value === null ? 'Unknown' : `${decimal.format(entry.value)} ${unit}${key === 'impact_radius_units' ? ` (${decimal.format(entry.value / 10)} m)` : ''}`,
    }
  })
}

export function minionActionSummary(skill: PlanningCatalog['skills'][number], supports: string[] = [], sceptreMods?: SceptreMods) {
  if (hasNoModeledHits(skill.profiles[0])) return `No modeled hits. ${skill.delivery.components.join(' and ')} unmodeled. Native capacity and Muster type only.`
  const timing = minionActionTiming(skill.profiles[0], supports, sceptreMods)
  return `Modeled ${skill.delivery.action}: ${decimal.format(1 / timing.rate)}s/cycle · ${decimal.format(timing.rate)} actions/s per minion before uptime (base ${skill.delivery.values.base_interval_seconds.kind}).`
}
