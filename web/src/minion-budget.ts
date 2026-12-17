import { monsterArmourTable, monsterDamageTable, monsterPoiseTable, monsterRarityPoiseMultipliers } from './monster-tables.ts'

export const minionSnapshotCommit = 'dcfa74d121b8c4763270b2524bf000428176a774'

export interface MinionUnit {
  name: string
  count: number // Skill allocations: packs for a pack skill, individual summons otherwise.
  actors_per_count?: number
  free_count?: number
  base_spirit: [number, number]
  role: string
  spectre?: boolean
  damage_profile?: string
  effective_level?: number
  quality?: number
  supports?: string[]
  damage_multiplier?: number
  presence?: Partial<MinionPresence>
  impact_radius_units?: number | null
  poison?: PoisonInput
}

// Poison (REFERENCES.md#poison). Pinned PoB2 Misc.lua#L89: 1200% per minute = 20% of the pre-mitigation
// Physical + Chaos hit per second. Content Update 1.0.0 L539: 4 s base duration (previously 2).
// CalcSetup.lua#L57 and CalcOffence.lua#L5229-L5234: one Poison per target unless a modifier adds stacks.
export const poisonDamagePerSecond = 0.2
export const poisonBaseDuration = 4
export const poisonMaxStacks = 1
// chance: per-hit Poison chance (0–1). duration: seconds after duration modifiers. magnitude: Poison magnitude multiplier.
export interface PoisonInput { chance: number; duration?: number; magnitude?: number }
export function validatePoisonInput(poison: PoisonInput) {
  if (!poison || typeof poison !== 'object' || Array.isArray(poison) || Object.keys(poison).some(key => !['chance', 'duration', 'magnitude'].includes(key))) throw new Error('Poison must contain chance, duration and magnitude')
  if (typeof poison.chance !== 'number' || !Number.isFinite(poison.chance) || poison.chance < 0 || poison.chance > 1) throw new Error('Poison chance must be between 0 and 1')
  if (poison.duration !== undefined && (typeof poison.duration !== 'number' || !Number.isFinite(poison.duration) || poison.duration <= 0)) throw new Error('Poison duration must be positive')
  if (poison.magnitude !== undefined && (typeof poison.magnitude !== 'number' || !Number.isFinite(poison.magnitude) || poison.magnitude < 0)) throw new Error('Poison magnitude must be nonnegative')
}

export function minionActorCount(unit: MinionUnit) {
  const actors = unit.actors_per_count === undefined ? 1 : unit.actors_per_count
  if (!Number.isSafeInteger(unit.count) || unit.count < 0 || !Number.isSafeInteger(actors) || actors < 1 || !Number.isSafeInteger(unit.count * actors)) throw new Error('Invalid minion count')
  return unit.count * actors
}

export interface MinionPresence { present: number; acting: number }
export function normalizeMinionPresence(value?: Partial<MinionPresence>): MinionPresence {
  if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['present', 'acting'].includes(key)))) throw new Error('Minion presence must contain present and acting fractions')
  const present = value?.present === undefined ? 1 : value.present, acting = value?.acting === undefined ? present : value.acting
  if (![present, acting].every(n => typeof n === 'number' && Number.isFinite(n)) || acting < 0 || acting > present || present > 1) throw new Error('Minion fractions require 0 <= acting <= present <= 1')
  return { present, acting }
}

export function armyCode(units: MinionUnit[]) {
  const composition = JSON.stringify(units.filter(unit => unit.count > 0).map(unit => [unit.name, unit.count]).sort())
  let hash = 2166136261
  for (let i = 0; i < composition.length; i++) hash = Math.imul(hash ^ composition.charCodeAt(i), 16777619) >>> 0
  // ponytail: three-letter hashes for this local catalog; widen codes if data validation finds a collision.
  const short = hash % (26 ** 3)
  return [Math.floor(short / 676), Math.floor(short / 26) % 26, short % 26].map(index => String.fromCharCode(65 + index)).join('')
}

export function calculateArmy(units: MinionUnit[], efficiency: number) {
  if (!Number.isFinite(efficiency) || efficiency <= -100) throw new Error('Reservation efficiency must be finite and greater than -100%')
  const rows = units.map(unit => {
    const free = unit.free_count ?? 0
    if (!Number.isSafeInteger(unit.count) || unit.count < 0 || !Number.isSafeInteger(free) || free < 0 || free > unit.count) throw new Error(`Invalid minion count: ${unit.name}`)
    if (!Array.isArray(unit.base_spirit) || unit.base_spirit.length !== 2 || [...unit.base_spirit].some(base => !Number.isFinite(base) || base < 0) || unit.base_spirit[0] > unit.base_spirit[1]) throw new Error(`Invalid reservation range: ${unit.name}`)
    const paid = unit.count - free
    const [min, max] = unit.base_spirit.map(base => {
      const cost = Math.round(base / (1 + efficiency / 100))
      if (!Number.isSafeInteger(cost) || base > 0 && cost <= 0 || !Number.isSafeInteger(paid * cost)) throw new Error(`Unrepresentable reservation cost: ${unit.name}`)
      return paid * cost
    })
    return { ...unit, min, max }
  })
  return {
    rows,
    count: units.reduce((total, unit) => total + minionActorCount(unit), 0),
    min: rows.reduce((total, row) => total + row.min, 0),
    max: rows.reduce((total, row) => total + row.max, 0),
  }
}

export interface SceptreMods {
  ally_damage_percent?: number
  ally_attack_speed_percent?: number
  ally_cast_speed_percent?: number
  minion_life_percent?: number
  ally_added_attack_physical?: HitRange
  ally_added_attack_fire?: HitRange
  ally_added_attack_cold?: HitRange
  ally_added_attack_lightning?: HitRange
}

export const sceptreModLimits = Object.freeze({
  ally_damage_percent: 1000,
  ally_attack_speed_percent: 500,
  ally_cast_speed_percent: 500,
  minion_life_percent: 1000,
})
export const sceptreModKeys = [
  'ally_damage_percent',
  'ally_attack_speed_percent',
  'ally_cast_speed_percent',
  'minion_life_percent',
  'ally_added_attack_physical',
  'ally_added_attack_fire',
  'ally_added_attack_cold',
  'ally_added_attack_lightning',
] as const
export const sceptreModScalarKeys = ['ally_damage_percent', 'ally_attack_speed_percent', 'ally_cast_speed_percent', 'minion_life_percent'] as const
export const sceptreModAddedKeys = ['ally_added_attack_physical', 'ally_added_attack_fire', 'ally_added_attack_cold', 'ally_added_attack_lightning'] as const
export const sceptreModSourceUrl = `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/${minionSnapshotCommit}/src/Data/ModItem.lua`

const sceptreScalarLabels: Record<typeof sceptreModScalarKeys[number], string> = {
  ally_damage_percent: 'Allies increased Damage %',
  ally_attack_speed_percent: 'Allies increased Attack Speed %',
  ally_cast_speed_percent: 'Allies increased Cast Speed %',
  minion_life_percent: 'Minions increased max Life %',
}
export const sceptreAddedMax = 10000
export const sceptreModsProvenanceNote = 'Optional sceptre ally and minion mods verified against pinned PoB2 1.0.0 ModItem.lua (AlliesInPresenceAllDamage, AlliesInPresenceIncreasedAttackSpeed, AlliesInPresenceIncreasedCastSpeed, AlliesInPresenceAdded{Physical,Fire,Cold,Lightning}Damage, MinionLife). Presence mods assume minions stay in your Presence. Minions increased max Life applies unconditionally to targetable minion Life only. Attack Spectre added Attack damage enters at ×1 without pre-1.0 fixup or unverified hidden +25% scaling as a 1.0 estimate. Ally Elemental Resistances remain unscored.'

export const ascendancyTreeSourceUrl = 'https://github.com/grindinggear/poe2-skilltree-export/blob/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json'
export const ascendancyTreePatch = '1.0.0 preview (73854d1d34)'
export const pobUnholyMightSourceUrl = `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/${minionSnapshotCommit}/src/Modules/CalcPerform.lua#L726-L730`
export const pobGainAsExtraSourceUrl = `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/${minionSnapshotCommit}/src/Modules/CalcOffence.lua#L4272-L4295`
export const unholyMightBaseGainPercent = 30
export const blackenedHeartMagnitudePer100Mana = 4
export const lichMaxManaLimit = 50000
export const ascendancyProvenanceNote = 'Optional Infernalist ascendancy nodes verified against GGG 1.0.0 preview passive tree export (commit 73854d1d34, authored 2026-12-11). Scored nodes Minion Damage (23880, +15% increased Minion Damage) and Minion Life (39470, +12% increased Minion max Life) stack additively with sceptre ally damage and minion life modifiers. Beidat\'s Will, Loyal Hellhound and Loyal Pack remain modeled in the Spirit helper and Minion pool without double-counting. Checked unscored nodes (Vassal of K\'Tash, Infernal Covenant and Minion Revive Speed) add zero invented numerical bonuses.'
export const lichAscendancyProvenanceNote = 'Optional Lich ascendancy nodes verified against GGG 1.0.0 preview passive tree export (commit 73854d1d34, authored 2026-12-11) and pinned PoB2 dcfa74d1 (CalcPerform.lua:726-730, CalcOffence.lua:4272-4295). Scored conditional notables Necromantic Conduit (26085, Unholy Might 30% of Damage gained as Extra Chaos while not on Low Mana and in Presence, requiring explicit user uptime 0–100%) and Blackened Heart (2877, +4% increased Unholy Might magnitude per 100 whole Max Mana, requiring explicit user Max Mana 0–50000) add Extra Chaos additively with other Gain as Extra supports on the pre-support hit total with zero gain-of-gain double-dipping. Checked unscored notables (Rupture the Soul, Incessant Cacophony and Crystalline Phylactery) add zero invented numerical bonuses.'

export type BaseClassId =
  | 'witch'
  | 'druid'
  | 'mercenary'
  | 'huntress'
  | 'sorceress'
  | 'duelist'
  | 'warrior'
  | 'monk'
  | 'ranger'
  | 'shadow'

export type AscendancyModelingStatus = 'modeled' | 'unmodeled-minion-spirit' | 'none'

export interface InfernalistAscendancyOverrides {
  class: 'infernalist'
  minion_damage_node?: boolean       // 23880: +15% increased Minion Damage
  minion_life_node?: boolean         // 39470: +12% increased Minion max Life
  vassal_of_ktash?: boolean          // 13174: Demon Magus (unscored)
  infernal_covenant?: boolean        // 18158: Infernal Covenant (unscored)
  minion_revive_speed?: boolean      // 770: +10% Minion Revive Speed (unscored)
}
export interface LichAscendancyOverrides {
  class: 'lich'
  necromantic_conduit?: boolean         // 26085: Unholy Might (30% Damage gained as Extra Chaos)
  necromantic_conduit_uptime?: number   // explicit 0..1 uptime (above 35% Mana & in Presence)
  blackened_heart?: boolean             // 2877: +4% Unholy Might magnitude per 100 Max Mana
  max_mana?: number                     // explicit 0..50000 Maximum Mana
  rupture_the_soul?: boolean            // 23352 (unscored)
  incessant_cacophony?: boolean         // 59 (unscored)
  crystalline_phylactery?: boolean      // 17788 (unscored)
}
export type UnmodeledAscendancyClass =
  | 'blood-mage'
  | 'abyssal-lich'
  | 'oracle'
  | 'shaman'
  | 'gemling-legionnaire'
  | 'tactician'
  | 'spirit-walker'
  | 'ritualist'
  | 'knight'
  | 'master-at-arms'
  | 'smith-of-kitava'
  | 'invoker'
  | 'disciple-of-varashta'
  | 'stormweaver'
  | 'chronomancer'
  | 'deadeye'
  | 'pathfinder'
  | 'amazon'
  | 'titan'
  | 'warbringer'
  | 'witchhunter'
  | 'martial-artist'
  | 'acolyte-of-chayula'
  | 'assassin'
  | 'infiltrator'

export interface UnmodeledAscendancyOverrides {
  class: UnmodeledAscendancyClass
}
export type AscendancyOverrides = InfernalistAscendancyOverrides | LichAscendancyOverrides | UnmodeledAscendancyOverrides
export type AscendancyClass = AscendancyOverrides['class']

export interface AscendancyCatalogEntry {
  readonly id: AscendancyClass
  readonly label: string
  readonly selectLabel: string
  readonly baseClass: BaseClassId
  readonly baseClassLabel: string
  readonly modelingStatus: AscendancyModelingStatus
  readonly shortNotice: string
  readonly notice: string
}

const neutralAscendancyNotice = 'No persistent minion or Spirit ascendancy nodes in 1.0.0. Rankings use your Step 1 Spirit and gem settings.'
const neutralAscendancyShortNotice = 'no persistent minion or Spirit nodes in 1.0.0'

export const ascendancyCatalog: readonly AscendancyCatalogEntry[] = Object.freeze([
  // Witch
  Object.freeze({
    id: 'infernalist',
    label: 'Infernalist',
    selectLabel: 'Infernalist (modeled)',
    baseClass: 'witch',
    baseClassLabel: 'Witch',
    modelingStatus: 'modeled',
    shortNotice: 'modeled',
    notice: 'Unlocks Infernal Hound automatically and exposes Infernalist minion nodes below.',
  }),
  Object.freeze({
    id: 'lich',
    label: 'Lich',
    selectLabel: 'Lich (modeled)',
    baseClass: 'witch',
    baseClassLabel: 'Witch',
    modelingStatus: 'modeled',
    shortNotice: 'modeled',
    notice: 'Exposes Lich Unholy Might and Blackened Heart nodes below.',
  }),
  Object.freeze({
    id: 'blood-mage',
    label: 'Blood Mage',
    selectLabel: 'Blood Mage (minion effects not modeled yet)',
    baseClass: 'witch',
    baseClassLabel: 'Witch',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'minion effects not modeled yet',
    notice: 'Blood Mage minion effects (Minion Damage +15%, Dominion of Blood / Dominate) are not modeled yet. Rankings use your Step 1 Spirit and gem settings without Blood Mage bonuses.',
  }),
  Object.freeze({
    id: 'abyssal-lich',
    label: 'Abyssal Lich',
    selectLabel: 'Abyssal Lich (minion effects not modeled yet)',
    baseClass: 'witch',
    baseClassLabel: 'Witch',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'minion effects not modeled yet',
    notice: 'Abyssal Lich minion effects (Umbral Well) are not modeled yet. Rankings use your Step 1 Spirit and gem settings without Abyssal Lich bonuses.',
  }),
  // Druid
  Object.freeze({
    id: 'oracle',
    label: 'Oracle',
    selectLabel: 'Oracle (minion and Spirit effects not modeled yet)',
    baseClass: 'druid',
    baseClassLabel: 'Druid',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'minion and Spirit effects not modeled yet',
    notice: 'Oracle minion and Spirit effects (The Unseen Path / Self Sacrificing and hidden minion clusters) are not modeled yet. Rankings use your Step 1 Spirit and gem settings without Oracle bonuses.',
  }),
  Object.freeze({
    id: 'shaman',
    label: 'Shaman',
    selectLabel: 'Shaman (Spirit effects not modeled yet)',
    baseClass: 'druid',
    baseClassLabel: 'Druid',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'Spirit effects not modeled yet',
    notice: 'Shaman Spirit effects (Sacred Flow +40 Spirit per empty Charm slot) are not modeled yet. Enter your total Spirit directly in Step 1. Rankings use your Step 1 Spirit and gem settings without Shaman bonuses.',
  }),
  // Mercenary
  Object.freeze({
    id: 'tactician',
    label: 'Tactician',
    selectLabel: 'Tactician (minion and Spirit effects not modeled yet)',
    baseClass: 'mercenary',
    baseClassLabel: 'Mercenary',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'minion and Spirit effects not modeled yet',
    notice: 'Tactician minion and Spirit effects (Minion Damage +20%, Unleash Hell! granting Supporting Fire, Watch How I Do It, A Solid Plan, +8% Spirit) are not modeled yet. Rankings use your Step 1 Spirit and gem settings without Tactician bonuses.',
  }),
  Object.freeze({
    id: 'gemling-legionnaire',
    label: 'Gemling Legionnaire',
    selectLabel: 'Gemling Legionnaire (minion and gem-quality effects not modeled yet)',
    baseClass: 'mercenary',
    baseClassLabel: 'Mercenary',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'minion and gem-quality effects not modeled yet',
    notice: 'Gemling Legionnaire minion and gem-quality effects (Advanced Thaumaturgy, +2% Skill Gem Quality nodes) are not modeled yet. Rankings use your Step 1 Spirit and gem settings without Gemling Legionnaire bonuses.',
  }),
  Object.freeze({
    id: 'witchhunter',
    label: 'Witchhunter',
    selectLabel: 'Witchhunter',
    baseClass: 'mercenary',
    baseClassLabel: 'Mercenary',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  // Huntress
  Object.freeze({
    id: 'spirit-walker',
    label: 'Spirit Walker',
    selectLabel: 'Spirit Walker (minion and Spirit effects not modeled yet)',
    baseClass: 'huntress',
    baseClassLabel: 'Huntress',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'minion and Spirit effects not modeled yet',
    notice: "Spirit Walker minion and Spirit effects (The Mórrigan's Balance, Idolatry, The Natural Order, +10 Spirit, Companion nodes) are not modeled yet. Rankings use your Step 1 Spirit and gem settings without Spirit Walker bonuses.",
  }),
  Object.freeze({
    id: 'ritualist',
    label: 'Ritualist',
    selectLabel: 'Ritualist (Spirit effects not modeled yet)',
    baseClass: 'huntress',
    baseClassLabel: 'Huntress',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'Spirit effects not modeled yet',
    notice: 'Ritualist Spirit effects (25% reduced Spirit) are not modeled yet. Enter your total Spirit directly in Step 1. Rankings use your Step 1 Spirit and gem settings without Ritualist bonuses.',
  }),
  Object.freeze({
    id: 'amazon',
    label: 'Amazon',
    selectLabel: 'Amazon',
    baseClass: 'huntress',
    baseClassLabel: 'Huntress',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  // Sorceress
  Object.freeze({
    id: 'disciple-of-varashta',
    label: 'Disciple of Varashta',
    selectLabel: 'Disciple of Varashta (minion effects not modeled yet)',
    baseClass: 'sorceress',
    baseClassLabel: 'Sorceress',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'minion effects not modeled yet',
    notice: 'Disciple of Varashta minion effects (Djinn skills) are not modeled yet. Rankings use your Step 1 Spirit and gem settings without Disciple of Varashta bonuses.',
  }),
  Object.freeze({
    id: 'stormweaver',
    label: 'Stormweaver',
    selectLabel: 'Stormweaver',
    baseClass: 'sorceress',
    baseClassLabel: 'Sorceress',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  Object.freeze({
    id: 'chronomancer',
    label: 'Chronomancer',
    selectLabel: 'Chronomancer',
    baseClass: 'sorceress',
    baseClassLabel: 'Sorceress',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  // Duelist
  Object.freeze({
    id: 'knight',
    label: 'Knight',
    selectLabel: 'Knight (companion effects not modeled yet)',
    baseClass: 'duelist',
    baseClassLabel: 'Duelist',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'companion effects not modeled yet',
    notice: 'Knight companion effects (Companion Damage +15%, Esteemed Mentor granting Summon Squire) are not modeled yet. Rankings use your Step 1 Spirit and gem settings without Knight bonuses.',
  }),
  Object.freeze({
    id: 'master-at-arms',
    label: 'Master at Arms',
    selectLabel: 'Master at Arms (Spirit effects not modeled yet)',
    baseClass: 'duelist',
    baseClassLabel: 'Duelist',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'Spirit effects not modeled yet',
    notice: 'Master at Arms Spirit effects (Weapon Mastery: Consideration +10% increased Spirit) are not modeled yet. Enter your total Spirit directly in Step 1. Rankings use your Step 1 Spirit and gem settings without Master at Arms bonuses.',
  }),
  // Warrior
  Object.freeze({
    id: 'smith-of-kitava',
    label: 'Smith of Kitava',
    selectLabel: 'Smith of Kitava (minion and Spirit effects not modeled yet)',
    baseClass: 'warrior',
    baseClassLabel: 'Warrior',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'minion and Spirit effects not modeled yet',
    notice: 'Smith of Kitava minion and Spirit effects (Living Weapon granting Manifest Weapon, Tribute to Utula 30% increased Spirit on Body Armour) are not modeled yet. Enter your total Spirit directly in Step 1. Rankings use your Step 1 Spirit and gem settings without Smith of Kitava bonuses.',
  }),
  Object.freeze({
    id: 'titan',
    label: 'Titan',
    selectLabel: 'Titan',
    baseClass: 'warrior',
    baseClassLabel: 'Warrior',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  Object.freeze({
    id: 'warbringer',
    label: 'Warbringer',
    selectLabel: 'Warbringer',
    baseClass: 'warrior',
    baseClassLabel: 'Warrior',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  // Monk
  Object.freeze({
    id: 'invoker',
    label: 'Invoker',
    selectLabel: 'Invoker (Spirit effects not modeled yet)',
    baseClass: 'monk',
    baseClassLabel: 'Monk',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'Spirit effects not modeled yet',
    notice: 'Invoker Spirit effects (Lead me through Grace from Body Armour) are not modeled yet. Enter your total Spirit directly in Step 1. Rankings use your Step 1 Spirit and gem settings without Invoker bonuses.',
  }),
  Object.freeze({
    id: 'martial-artist',
    label: 'Martial Artist',
    selectLabel: 'Martial Artist',
    baseClass: 'monk',
    baseClassLabel: 'Monk',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  Object.freeze({
    id: 'acolyte-of-chayula',
    label: 'Acolyte of Chayula',
    selectLabel: 'Acolyte of Chayula (companion effects not modeled yet)',
    baseClass: 'monk',
    baseClassLabel: 'Monk',
    modelingStatus: 'unmodeled-minion-spirit',
    shortNotice: 'companion effects not modeled yet',
    notice: 'Acolyte of Chayula companion effects (Order of the Keepers granting Keeper of the Flame, Shared Teachings) are not modeled yet. Rankings use your Step 1 Spirit and gem settings without Acolyte of Chayula bonuses.',
  }),
  // Ranger
  Object.freeze({
    id: 'deadeye',
    label: 'Deadeye',
    selectLabel: 'Deadeye',
    baseClass: 'ranger',
    baseClassLabel: 'Ranger',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  Object.freeze({
    id: 'pathfinder',
    label: 'Pathfinder',
    selectLabel: 'Pathfinder',
    baseClass: 'ranger',
    baseClassLabel: 'Ranger',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  // Shadow
  Object.freeze({
    id: 'assassin',
    label: 'Assassin',
    selectLabel: 'Assassin',
    baseClass: 'shadow',
    baseClassLabel: 'Shadow',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
  Object.freeze({
    id: 'infiltrator',
    label: 'Infiltrator',
    selectLabel: 'Infiltrator',
    baseClass: 'shadow',
    baseClassLabel: 'Shadow',
    modelingStatus: 'none',
    shortNotice: neutralAscendancyShortNotice,
    notice: neutralAscendancyNotice,
  }),
])

export const ascendancyCatalogById: Readonly<Record<AscendancyClass, AscendancyCatalogEntry>> = Object.freeze(
  Object.fromEntries(ascendancyCatalog.map(entry => [entry.id, entry])) as Record<AscendancyClass, AscendancyCatalogEntry>,
)

export const ascendancyClassLabels: Readonly<Record<AscendancyClass, string>> = Object.freeze(
  Object.fromEntries(ascendancyCatalog.map(entry => [entry.id, entry.label])) as Record<AscendancyClass, string>,
)

export const ascendancyClasses: readonly AscendancyClass[] = Object.freeze(ascendancyCatalog.map(entry => entry.id))

export interface AscendancyBaseClassGroup {
  readonly id: BaseClassId
  readonly label: string
  readonly ascendancies: readonly AscendancyCatalogEntry[]
}

const baseClassOrder: readonly { readonly id: BaseClassId; readonly label: string }[] = [
  { id: 'witch', label: 'Witch' },
  { id: 'druid', label: 'Druid' },
  { id: 'mercenary', label: 'Mercenary' },
  { id: 'huntress', label: 'Huntress' },
  { id: 'sorceress', label: 'Sorceress' },
  { id: 'duelist', label: 'Duelist' },
  { id: 'warrior', label: 'Warrior' },
  { id: 'monk', label: 'Monk' },
  { id: 'ranger', label: 'Ranger' },
  { id: 'shadow', label: 'Shadow' },
]

export const ascendancyBaseClasses: readonly AscendancyBaseClassGroup[] = Object.freeze(
  baseClassOrder.map(group => Object.freeze({
    id: group.id,
    label: group.label,
    ascendancies: Object.freeze(ascendancyCatalog.filter(entry => entry.baseClass === group.id)),
  })),
)

export function isAscendancyClass(value: unknown): value is AscendancyClass {
  return typeof value === 'string' && Object.hasOwn(ascendancyClassLabels, value)
}

export function ascendancyOverrideForClass(ascClass: AscendancyClass): AscendancyOverrides {
  if (ascClass === 'infernalist') return { class: 'infernalist' }
  if (ascClass === 'lich') return { class: 'lich' }
  return { class: ascClass }
}

export function getAscendancyMeta(ascClass: AscendancyClass): AscendancyCatalogEntry {
  return ascendancyCatalogById[ascClass]
}

export function ascendancyProvenanceNoteFor(ascClass: AscendancyClass): string {
  if (ascClass === 'infernalist') return ascendancyProvenanceNote
  if (ascClass === 'lich') return lichAscendancyProvenanceNote
  const meta = ascendancyCatalogById[ascClass]
  if (meta.modelingStatus === 'unmodeled-minion-spirit') {
    return `${meta.label} (${meta.baseClassLabel}) has verified 1.0.0 minion, companion, or Spirit ascendancy effects in GGG tree export 73854d1d34 / post/683 that are not modeled yet in this calculator. Selecting ${meta.label} applies zero numeric modifiers.`
  }
  return `${meta.label} (${meta.baseClassLabel}) has no direct persistent-minion or Spirit-scaling ascendancy nodes in GGG 1.0.0 tree export 73854d1d34. Selecting ${meta.label} applies zero numeric modifiers.`
}

export const infernalistNodes = Object.freeze({
  minion_damage_node: Object.freeze({
    key: 'minion_damage_node' as const,
    nodeId: 23880,
    name: 'Minion Damage',
    label: 'Minion Damage (+15% increased Minion Damage)',
    traceLabel: 'Infernalist: Minion Damage (23880) +15% increased Damage',
    shortLabel: '+15% increased Minion Damage',
    badgeLabel: '+15% Dmg',
    stat: 'Minions deal 15% increased Damage',
    value: 15,
    scored: true as const,
    token: 'dmg' as const,
  }),
  minion_life_node: Object.freeze({
    key: 'minion_life_node' as const,
    nodeId: 39470,
    name: 'Minion Life',
    label: 'Minion Life (+12% increased Minion max Life)',
    traceLabel: 'Infernalist: Minion Life (39470) +12% increased max Life',
    shortLabel: '+12% increased Minion max Life',
    badgeLabel: '+12% Life',
    stat: 'Minions have 12% increased maximum Life',
    value: 12,
    scored: true as const,
    token: 'life' as const,
  }),
  vassal_of_ktash: Object.freeze({
    key: 'vassal_of_ktash' as const,
    nodeId: 13174,
    name: "Vassal of K'Tash",
    label: "Vassal of K'Tash (Demon Magus)",
    traceLabel: "Infernalist: Vassal of K'Tash (13174) Demon Magus (unscored)",
    shortLabel: "Vassal of K'Tash (Demon Magus)",
    stat: 'Grants Skill: Demon Magus',
    value: null,
    scored: false as const,
    token: 'ktash' as const,
  }),
  infernal_covenant: Object.freeze({
    key: 'infernal_covenant' as const,
    nodeId: 18158,
    name: 'Infernal Covenant',
    label: "Infernal Covenant (K'Tash / Beidat / Ghorr)",
    traceLabel: 'Infernalist: Infernal Covenant (18158) (unscored)',
    shortLabel: "Infernal Covenant (K'Tash / Beidat / Ghorr)",
    stat: "Grants a choice of castable Covenant skills (K'Tash drains Energy Shield, Beidat costs and drains Mana, Ghorr drains Life)",
    value: null,
    scored: false as const,
    token: 'cov' as const,
  }),
  minion_revive_speed: Object.freeze({
    key: 'minion_revive_speed' as const,
    nodeId: 770,
    name: 'Minion Revive Speed',
    label: 'Minion Revive Speed (+10%)',
    traceLabel: 'Infernalist: Minion Revive Speed (770) +10% (unscored)',
    shortLabel: 'Minion Revive Speed (+10%)',
    stat: 'Minions Revive 10% faster',
    value: 10,
    scored: false as const,
    token: 'rev' as const,
  }),
})
export type InfernalistNodeKey = keyof typeof infernalistNodes
export const infernalistScoredNodeKeys = ['minion_damage_node', 'minion_life_node'] as const
export const infernalistUnscoredNodeKeys = ['vassal_of_ktash', 'infernal_covenant', 'minion_revive_speed'] as const
export const infernalistNodeKeys = [...infernalistScoredNodeKeys, ...infernalistUnscoredNodeKeys] as const
export const infernalistAlreadyModeledNodes = Object.freeze([
  Object.freeze({ nodeId: 46644, name: "Beidat's Will", stat: 'Reserves 33% of Life · +1 to Maximum Spirit per 25 Maximum Life', location: 'Step 1 Spirit helper' }),
  Object.freeze({ nodeId: 17754, name: 'Loyal Hellhound', stat: 'Grants Skill: Summon Infernal Hound', location: 'Step 2 Minion pool' }),
  Object.freeze({ nodeId: 10694, name: 'Loyal Pack', stat: 'Summon 2 additional Infernal Hounds', location: 'Step 2 Minion pool' }),
])

export const lichNodes = Object.freeze({
  necromantic_conduit: Object.freeze({
    key: 'necromantic_conduit' as const,
    nodeId: 26085,
    name: 'Necromantic Conduit',
    label: 'Necromantic Conduit (Unholy Might · 30% Extra Chaos)',
    traceLabel: 'Lich: Necromantic Conduit (26085) — Unholy Might',
    shortLabel: 'Unholy Might (+30% Extra Chaos base)',
    badgeLabel: 'Unholy Might',
    stat: 'While you are not on Low Mana, you and Allies in your Presence have Unholy Might | Lose 5% of maximum Mana per Second',
    value: unholyMightBaseGainPercent,
    scored: true as const,
    token: 'nc' as const,
  }),
  blackened_heart: Object.freeze({
    key: 'blackened_heart' as const,
    nodeId: 2877,
    name: 'Blackened Heart',
    label: 'Blackened Heart (+4% Unholy Might magnitude per 100 Max Mana)',
    traceLabel: 'Lich: Blackened Heart (2877)',
    shortLabel: '+4% Unholy Might magnitude per 100 Max Mana',
    badgeLabel: 'Blackened Heart',
    stat: '4% increased Magnitude of Unholy Might Buffs you grant per 100 maximum Mana',
    value: blackenedHeartMagnitudePer100Mana,
    scored: true as const,
    token: 'bh' as const,
  }),
  rupture_the_soul: Object.freeze({
    key: 'rupture_the_soul' as const,
    nodeId: 23352,
    name: 'Rupture the Soul',
    label: 'Rupture the Soul (33% Cursed enemy Chaos explosion)',
    traceLabel: 'Lich: Rupture the Soul (23352) (unscored)',
    shortLabel: 'Rupture the Soul',
    stat: 'Cursed Enemies killed by you, or by Allies in your Presence, have a 33% chance to explode, dealing a quarter of their maximum Life as Chaos damage',
    value: null,
    scored: false as const,
    token: 'rts' as const,
  }),
  incessant_cacophony: Object.freeze({
    key: 'incessant_cacophony' as const,
    nodeId: 59,
    name: 'Incessant Cacophony',
    label: 'Incessant Cacophony (+1 Curse, infinite Curse duration)',
    traceLabel: 'Lich: Incessant Cacophony (59) (unscored)',
    shortLabel: 'Incessant Cacophony',
    stat: 'Curses you inflict have infinite Duration | You can apply an additional Curse',
    value: null,
    scored: false as const,
    token: 'ic' as const,
  }),
  crystalline_phylactery: Object.freeze({
    key: 'crystalline_phylactery' as const,
    nodeId: 17788,
    name: 'Crystalline Phylactery',
    label: 'Crystalline Phylactery (100% Basic Jewel effect)',
    traceLabel: 'Lich: Crystalline Phylactery (17788) (unscored)',
    shortLabel: 'Crystalline Phylactery',
    stat: 'Can Socket a non-Unique Basic Jewel into the Phylactery | 100% increased Effect of bonuses gained from Socketed Jewel | 50% more Mana Cost of Skills if you have no Energy Shield',
    value: null,
    scored: false as const,
    token: 'cp' as const,
  }),
})
export type LichNodeKey = keyof typeof lichNodes
export const lichScoredNodeKeys = ['necromantic_conduit', 'blackened_heart'] as const
export const lichUnscoredNodeKeys = ['rupture_the_soul', 'incessant_cacophony', 'crystalline_phylactery'] as const
export const lichNodeKeys = [...lichScoredNodeKeys, ...lichUnscoredNodeKeys] as const
export const lichNumericKeys = ['necromantic_conduit_uptime', 'max_mana'] as const

export type InfernalistScoredNode = typeof infernalistNodes[typeof infernalistScoredNodeKeys[number]]
export type InfernalistUnscoredNode = typeof infernalistNodes[typeof infernalistUnscoredNodeKeys[number]]
export type LichScoredNode = typeof lichNodes[typeof lichScoredNodeKeys[number]]
export type LichUnscoredNode = typeof lichNodes[typeof lichUnscoredNodeKeys[number]]
export type AscendancyScoredNode = InfernalistScoredNode | LichScoredNode
export type AscendancyUnscoredNode = InfernalistUnscoredNode | LichUnscoredNode

export interface ResolvedAscendancy {
  class: AscendancyClass
  config: AscendancyOverrides
  minionDamagePercent: number
  minionLifePercent: number
  unholyMightGainFraction: number
  unholyMightBasePercent: number
  unholyMightMagnitudePercent: number
  unholyMightUptime: number
  maxMana: number
  scoredNodes: readonly AscendancyScoredNode[]
  unscoredNodes: readonly AscendancyUnscoredNode[]
}

export function validateAscendancy(value: unknown): AscendancyOverrides | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ascendancy must be an object')
  const record = value as Record<string, unknown>
  if (!isAscendancyClass(record.class)) {
    throw new Error(`Unsupported ascendancy class: ${String(record.class)}`)
  }
  if (record.class === 'infernalist') {
    const allowedKeys: readonly string[] = ['class', ...infernalistNodeKeys]
    for (const key of Object.keys(record)) {
      if (!allowedKeys.includes(key)) throw new Error(`Unsupported ascendancy field: ${key}`)
    }
    const clean: InfernalistAscendancyOverrides = { class: 'infernalist' }
    for (const key of infernalistNodeKeys) {
      const raw = record[key]
      if (raw === undefined) continue
      if (typeof raw !== 'boolean') throw new Error(`Ascendancy field ${key} must be a boolean`)
      if (raw) clean[key] = true
    }
    return clean
  }
  if (record.class === 'lich') {
    const allowedKeys: readonly string[] = ['class', ...lichNodeKeys, ...lichNumericKeys]
    for (const key of Object.keys(record)) {
      if (!allowedKeys.includes(key)) throw new Error(`Unsupported ascendancy field: ${key}`)
    }
    for (const key of lichNodeKeys) {
      const raw = record[key]
      if (raw !== undefined && typeof raw !== 'boolean') throw new Error(`Ascendancy field ${key} must be a boolean`)
    }
    const rawUptime = record.necromantic_conduit_uptime
    if (rawUptime !== undefined) {
      if (typeof rawUptime !== 'number' || !Number.isFinite(rawUptime) || rawUptime < 0 || rawUptime > 1) {
        throw new Error('Necromantic Conduit uptime must be a finite number from 0 to 1')
      }
    }
    const rawMaxMana = record.max_mana
    if (rawMaxMana !== undefined) {
      if (typeof rawMaxMana !== 'number' || !Number.isSafeInteger(rawMaxMana) || rawMaxMana < 0 || rawMaxMana > lichMaxManaLimit) {
        throw new Error(`Lich maximum Mana must be a whole number from 0 to ${lichMaxManaLimit}`)
      }
    }
    const clean: LichAscendancyOverrides = { class: 'lich' }
    if (record.necromantic_conduit === true) {
      clean.necromantic_conduit = true
      const uptime = rawUptime === undefined || rawUptime === 0 ? 0 : rawUptime
      if (uptime > 0) clean.necromantic_conduit_uptime = uptime
    }
    if (record.blackened_heart === true) {
      clean.blackened_heart = true
      const maxMana = rawMaxMana === undefined || rawMaxMana === 0 ? 0 : rawMaxMana
      if (maxMana > 0) clean.max_mana = maxMana
    }
    for (const key of lichUnscoredNodeKeys) {
      if (record[key] === true) clean[key] = true
    }
    return clean
  }
  for (const key of Object.keys(record)) {
    if (key !== 'class') throw new Error(`Unsupported ascendancy field: ${key}`)
  }
  return { class: record.class }
}

export function resolveAscendancy(value: AscendancyOverrides | null | undefined): ResolvedAscendancy | null {
  if (value == null) return null
  const config = validateAscendancy(value)
  if (!config) return null
  const scoredNodes: AscendancyScoredNode[] = []
  const unscoredNodes: AscendancyUnscoredNode[] = []
  let minionDamagePercent = 0
  let minionLifePercent = 0
  let unholyMightGainFraction = 0
  let unholyMightBasePercent = 0
  let unholyMightMagnitudePercent = 0
  let unholyMightUptime = 0
  let maxMana = 0
  if (config.class === 'infernalist') {
    for (const key of infernalistScoredNodeKeys) {
      if (config[key]) {
        const node = infernalistNodes[key]
        scoredNodes.push(node)
        if (key === 'minion_damage_node') minionDamagePercent += node.value
        else if (key === 'minion_life_node') minionLifePercent += node.value
      }
    }
    for (const key of infernalistUnscoredNodeKeys) {
      if (config[key]) unscoredNodes.push(infernalistNodes[key])
    }
  } else if (config.class === 'lich') {
    maxMana = config.blackened_heart ? (config.max_mana ?? 0) : 0
    unholyMightBasePercent = config.necromantic_conduit ? unholyMightBaseGainPercent : 0
    unholyMightMagnitudePercent = config.blackened_heart ? Math.floor(maxMana / 100) * blackenedHeartMagnitudePer100Mana : 0
    unholyMightUptime = config.necromantic_conduit ? (config.necromantic_conduit_uptime ?? 0) : 0
    if (config.necromantic_conduit && unholyMightUptime > 0) {
      unholyMightGainFraction = (unholyMightBasePercent / 100) * (1 + unholyMightMagnitudePercent / 100) * unholyMightUptime
      scoredNodes.push(lichNodes.necromantic_conduit)
      if (config.blackened_heart && unholyMightMagnitudePercent > 0) {
        scoredNodes.push(lichNodes.blackened_heart)
      }
    }
    for (const key of lichUnscoredNodeKeys) {
      if (config[key]) unscoredNodes.push(lichNodes[key])
    }
  }
  return {
    class: config.class,
    config,
    minionDamagePercent,
    minionLifePercent,
    unholyMightGainFraction,
    unholyMightBasePercent,
    unholyMightMagnitudePercent,
    unholyMightUptime,
    maxMana,
    scoredNodes,
    unscoredNodes,
  }
}

export function combineIncreasedDamagePercent(sceptreMods?: SceptreMods | null, ascendancy?: AscendancyOverrides | null): number {
  const sceptre = sceptreMods?.ally_damage_percent ?? 0
  const asc = resolveAscendancy(ascendancy)?.minionDamagePercent ?? 0
  return sceptre + asc
}

export function combineIncreasedMinionLifePercent(sceptreMods?: SceptreMods | null, ascendancy?: AscendancyOverrides | null): number {
  const sceptre = sceptreMods?.minion_life_percent ?? 0
  const asc = resolveAscendancy(ascendancy)?.minionLifePercent ?? 0
  return sceptre + asc
}

export function unscoredAscendancyNotes(ascendancy: AscendancyOverrides | null | undefined): string[] {
  const resolved = resolveAscendancy(ascendancy)
  if (!resolved || !resolved.unscoredNodes.length) return []
  return resolved.unscoredNodes.map(node => `${node.label} (node ${node.nodeId}, unscored)`)
}

const formatAscPercent = (fraction: number) => modNum(Math.round(fraction * 10000) / 100)

export function formatAscendancyScoredSummary(ascendancy: AscendancyOverrides | null | undefined): string {
  const resolved = resolveAscendancy(ascendancy)
  if (!resolved || !resolved.scoredNodes.length) return ''
  if (resolved.class === 'lich') {
    if (resolved.unholyMightGainFraction <= 0) return ''
    const effPct = formatAscPercent(resolved.unholyMightGainFraction)
    const uptimePct = formatAscPercent(resolved.unholyMightUptime)
    const magPart = resolved.unholyMightMagnitudePercent > 0
      ? ` · Blackened Heart +${modNum(resolved.unholyMightMagnitudePercent)}% mag at ${resolved.maxMana} Mana`
      : ''
    return `Lich · Unholy Might +${effPct}% Extra Chaos (${uptimePct}% uptime${magPart})`
  }
  return `${ascendancyClassLabels[resolved.class]}: ${resolved.scoredNodes.map(node => node.shortLabel).join(' · ')}`
}

export function formatAscendancySummary(ascendancy: AscendancyOverrides | null | undefined): string {
  const resolved = resolveAscendancy(ascendancy)
  if (!resolved) return ''
  const meta = ascendancyCatalogById[resolved.class]
  if (meta.modelingStatus !== 'modeled') {
    return `${meta.label} (${meta.shortNotice})`
  }
  const parts: string[] = [meta.label]
  if (resolved.class === 'lich') {
    const cfg = resolved.config as LichAscendancyOverrides
    if (resolved.unholyMightGainFraction > 0) {
      const effPct = formatAscPercent(resolved.unholyMightGainFraction)
      const uptimePct = formatAscPercent(resolved.unholyMightUptime)
      const magPart = resolved.unholyMightMagnitudePercent > 0
        ? ` · Blackened Heart +${modNum(resolved.unholyMightMagnitudePercent)}% mag at ${resolved.maxMana} Mana`
        : ''
      parts.push(`Unholy Might +${effPct}% Extra Chaos (${uptimePct}% uptime${magPart})`)
    } else {
      if (cfg.necromantic_conduit) parts.push('Necromantic Conduit (0% uptime)')
      if (cfg.blackened_heart) parts.push(`Blackened Heart (${resolved.maxMana} Mana, inactive at 0% uptime)`)
    }
  } else {
    for (const node of resolved.scoredNodes) parts.push(node.shortLabel)
  }
  if (resolved.unscoredNodes.length) {
    parts.push(`Unscored: ${resolved.unscoredNodes.map(node => node.label).join(', ')}`)
  }
  if (parts.length === 1) return `${parts[0]} (no nodes selected)`
  return parts.join(' · ')
}

export function formatAscendancyBadge(ascendancy: AscendancyOverrides | null | undefined): string {
  const resolved = resolveAscendancy(ascendancy)
  if (!resolved) return ''
  const meta = ascendancyCatalogById[resolved.class]
  if (meta.modelingStatus === 'unmodeled-minion-spirit') {
    return `${meta.label} · not modeled yet`
  }
  if (meta.modelingStatus === 'none') {
    return meta.label
  }
  const parts: string[] = [meta.label]
  if (resolved.class === 'lich') {
    const cfg = resolved.config as LichAscendancyOverrides
    if (resolved.unholyMightGainFraction > 0) {
      parts.push(`+${formatAscPercent(resolved.unholyMightGainFraction)}% Chaos (${formatAscPercent(resolved.unholyMightUptime)}%)`)
    } else {
      if (cfg.necromantic_conduit) parts.push('Unholy Might 0%')
      if (cfg.blackened_heart && resolved.maxMana > 0) parts.push(`BH ${resolved.maxMana} Mana`)
    }
  } else {
    for (const node of resolved.scoredNodes) parts.push(node.badgeLabel)
  }
  if (resolved.unscoredNodes.length) parts.push(`${resolved.unscoredNodes.length} unscored`)
  return parts.join(' · ')
}

export function formatAscendancyNodeBadge(ascendancy: AscendancyOverrides | null | undefined): string {
  const resolved = resolveAscendancy(ascendancy)
  if (!resolved) return ''
  const meta = ascendancyCatalogById[resolved.class]
  if (meta.modelingStatus !== 'modeled') return ''
  const parts: string[] = []
  if (resolved.class === 'lich') {
    const cfg = resolved.config as LichAscendancyOverrides
    if (resolved.unholyMightGainFraction > 0) {
      parts.push(`+${formatAscPercent(resolved.unholyMightGainFraction)}% Chaos (${formatAscPercent(resolved.unholyMightUptime)}%)`)
    } else {
      if (cfg.necromantic_conduit) parts.push('Unholy Might 0%')
      if (cfg.blackened_heart && resolved.maxMana > 0) parts.push(`BH ${resolved.maxMana} Mana`)
    }
  } else {
    for (const node of resolved.scoredNodes) parts.push(node.badgeLabel)
  }
  if (resolved.unscoredNodes.length) parts.push(`${resolved.unscoredNodes.length} unscored`)
  return parts.join(' · ')
}

const sceptreAddedLabels: Record<typeof sceptreModAddedKeys[number], string> = {
  ally_added_attack_physical: 'Allies added Attack Physical',
  ally_added_attack_fire: 'Allies added Attack Fire',
  ally_added_attack_cold: 'Allies added Attack Cold',
  ally_added_attack_lightning: 'Allies added Attack Lightning',
}

// Validates and canonicalizes optional sceptre ally/minion mods, omitting 0 and [0, 0] entries.
export function validateSceptreMods(value: unknown): SceptreMods | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Sceptre ally mods must be an object')
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!(sceptreModKeys as readonly string[]).includes(key)) throw new Error(`Unsupported sceptre ally mod field: ${key}`)
  }
  const clean: SceptreMods = {}
  for (const key of sceptreModScalarKeys) {
    const raw = record[key]
    if (raw === undefined) continue
    const max = sceptreModLimits[key]
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > max) {
      throw new Error(`${sceptreScalarLabels[key]} must be a finite number from 0 to ${max}`)
    }
    const normalized = raw === 0 ? 0 : raw
    if (normalized > 0) clean[key] = normalized
  }
  for (const key of sceptreModAddedKeys) {
    const raw = record[key]
    if (raw === undefined) continue
    if (!Array.isArray(raw) || raw.length !== 2 || [...raw].some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > sceptreAddedMax)) {
      throw new Error(`${sceptreAddedLabels[key]} must be a [min, max] range from 0 to ${sceptreAddedMax}`)
    }
    const min = raw[0] === 0 ? 0 : raw[0]
    const max = raw[1] === 0 ? 0 : raw[1]
    if (min > max) throw new Error(`${sceptreAddedLabels[key]} minimum cannot exceed maximum`)
    if (min > 0 || max > 0) clean[key] = [min, max]
  }
  return Object.keys(clean).length ? clean : undefined
}

const modNum = (value: number) => Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)
const modSpan = ([min, max]: HitRange) => min === max ? modNum(min) : `${modNum(min)}–${modNum(max)}`

export function formatSceptreMods(mods: SceptreMods | null | undefined): string {
  if (!mods) return ''
  const parts: string[] = []
  if (mods.ally_damage_percent) parts.push(`+${modNum(mods.ally_damage_percent)}% ally Damage`)
  if (mods.ally_attack_speed_percent) parts.push(`+${modNum(mods.ally_attack_speed_percent)}% ally Attack Speed`)
  if (mods.ally_cast_speed_percent) parts.push(`+${modNum(mods.ally_cast_speed_percent)}% ally Cast Speed`)
  if (mods.minion_life_percent) parts.push(`+${modNum(mods.minion_life_percent)}% minion max Life`)
  if (mods.ally_added_attack_physical) parts.push(`+${modSpan(mods.ally_added_attack_physical)} Attack Physical`)
  if (mods.ally_added_attack_fire) parts.push(`+${modSpan(mods.ally_added_attack_fire)} Attack Fire`)
  if (mods.ally_added_attack_cold) parts.push(`+${modSpan(mods.ally_added_attack_cold)} Attack Cold`)
  if (mods.ally_added_attack_lightning) parts.push(`+${modSpan(mods.ally_added_attack_lightning)} Attack Lightning`)
  return parts.join(' · ')
}

export function formatSceptreModsBadge(mods: SceptreMods | null | undefined): string {
  if (!mods) return ''
  const parts: string[] = []
  if (mods.ally_damage_percent) parts.push(`+${modNum(mods.ally_damage_percent)}% Dmg`)
  if (mods.ally_attack_speed_percent) parts.push(`+${modNum(mods.ally_attack_speed_percent)}% AS`)
  if (mods.ally_cast_speed_percent) parts.push(`+${modNum(mods.ally_cast_speed_percent)}% CS`)
  if (mods.minion_life_percent) parts.push(`+${modNum(mods.minion_life_percent)}% Life`)
  if (mods.ally_added_attack_physical) parts.push(`+${modSpan(mods.ally_added_attack_physical)} Phys`)
  if (mods.ally_added_attack_fire) parts.push(`+${modSpan(mods.ally_added_attack_fire)} Fire`)
  if (mods.ally_added_attack_cold) parts.push(`+${modSpan(mods.ally_added_attack_cold)} Cold`)
  if (mods.ally_added_attack_lightning) parts.push(`+${modSpan(mods.ally_added_attack_lightning)} Ltng`)
  return parts.join(' · ')
}

export interface MapModifiers {
  monster_elemental_resistance_pct?: number
  monster_more_life_pct?: number
  monster_ailment_threshold_pct?: number
  monster_reduced_extra_crit_pct?: number
  monster_damage_pct?: number
  monster_speed_pct?: number
  monster_extra_damage_pct?: number
}

export const monsterBaseMaxResistancePercent = 75
export const mapModifierKeys = [
  'monster_elemental_resistance_pct',
  'monster_more_life_pct',
  'monster_ailment_threshold_pct',
  'monster_reduced_extra_crit_pct',
  'monster_damage_pct',
  'monster_speed_pct',
  'monster_extra_damage_pct',
] as const
export type MapModifierKey = typeof mapModifierKeys[number]

export const mapModifierLimits: Readonly<Record<MapModifierKey, number>> = Object.freeze({
  monster_elemental_resistance_pct: 75,
  monster_more_life_pct: 200,
  monster_ailment_threshold_pct: 200,
  monster_reduced_extra_crit_pct: 100,
  monster_damage_pct: 200,
  monster_speed_pct: 100,
  monster_extra_damage_pct: 200,
})

export const mapModifierLabels: Readonly<Record<MapModifierKey, string>> = Object.freeze({
  monster_elemental_resistance_pct: 'Monster Elemental Resistances %',
  monster_more_life_pct: 'More Monster Life %',
  monster_ailment_threshold_pct: 'Increased Ailment Threshold %',
  monster_reduced_extra_crit_pct: 'Reduced Extra Crit Damage %',
  monster_damage_pct: 'Increased Monster Damage %',
  monster_speed_pct: 'Monster Attack & Cast Speed %',
  monster_extra_damage_pct: 'Extra Damage as Element / Chaos %',
})

export const mapModifierTierHints: Readonly<Record<MapModifierKey, string>> = Object.freeze({
  monster_elemental_resistance_pct: 'of the Prism (T1 20–24%, T2 25–29%, T3 30–34%, T4 35–40%). Adds to Cold, Fire and Lightning res up to 75% base monster cap before Elemental Penetration.',
  monster_more_life_pct: 'Tough (T1 10–14%, T2 15–19%, T3 20–25%, T4 26–30%). Scales monster Life for Area Power kill time, discrete cadence and explicit Target Life without scaling Freeze Poise.',
  monster_ailment_threshold_pct: 'of the Unwavering (T1 30–39%, T2 50–59%, T3–T4 70–79%). Scales Boss and Pack Freeze threshold for First Freeze and Control score.',
  monster_reduced_extra_crit_pct: 'of Obstruction (T1 15–19%, T2 20–25%, T3–T4 26–30%). Reduces crit extra damage bonus (for example ×2.0 becomes ×1.7 at 30%).',
  monster_damage_pct: 'Painful (T1 5–9%, T2 10–14%, T3 15–19%, T4 20–24%). Multiplies baseline incoming monster DPS for holding time and Power level.',
  monster_speed_pct: 'Fleeting (T3–T4 10–15%). Multiplies baseline incoming monster DPS alongside Monster Damage for holding time and Power level.',
  monster_extra_damage_pct: 'Infernal / Frostbitten / Thunderous / Profane (T1 5–9% to T4 20–24% each, stacked additively). Multiplies generic unmitigated baseline attacker DPS (minion resistances remain unmodeled).',
})

export const mapModifierPresets: readonly {
  readonly id: string
  readonly label: string
  readonly mods: Readonly<MapModifiers>
}[] = Object.freeze([
  Object.freeze({ id: 'ele-res', label: '+40% Ele Res', mods: Object.freeze({ monster_elemental_resistance_pct: 40 }) }),
  Object.freeze({ id: 'more-life', label: '+30% Life', mods: Object.freeze({ monster_more_life_pct: 30 }) }),
  Object.freeze({ id: 'ailment', label: '+79% Ailment Threshold', mods: Object.freeze({ monster_ailment_threshold_pct: 79 }) }),
  Object.freeze({ id: 'less-crit', label: '30% Less Extra Crit', mods: Object.freeze({ monster_reduced_extra_crit_pct: 30 }) }),
  Object.freeze({ id: 'rippy-t15', label: 'Rippy T15 (+24% Dmg · +15% Speed · +24% Extra)', mods: Object.freeze({ monster_damage_pct: 24, monster_speed_pct: 15, monster_extra_damage_pct: 24 }) }),
])

export const mapModifiersProvenanceNote = 'Optional PoE2 1.0.0.1 Waystone combat modifiers verified against pinned 1.0.0.1 Waystone Mods table (Domain 6 rows 5650–5759), stat descriptions and PoB2 dcfa74d1 (CalcOffence.lua:5923, Data.lua, Misc.lua). Presets represent individual combat stats from Waystone affixes and omit Monster Effectiveness / Toughness (map_monster_potency_+%_final_from_map). Elemental Resistance adds to Cold, Fire and Lightning resistance up to the 75% monster base max resistance cap before Elemental Penetration without lowering explicit overrides above 75%. More Monster Life scales Area Power Life, discrete cadence and explicit Target Life without scaling Freeze Poise threshold. Ailment Threshold scales Boss and Pack Freeze threshold. Reduced Extra Crit scales the bonus above ×1. Damage, Speed and Extra Damage multiply generic unmitigated baseline attacker DPS for holding time (minion elemental and chaos resistances remain unmodeled). No damage reflect or ailment immunity exists in PoE2 1.0.0.1 Waystones.'

export function normalizeMapModifiers(raw: unknown): MapModifiers | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Map modifiers must be an object')
  const record = raw as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!(mapModifierKeys as readonly string[]).includes(key)) throw new Error(`Unsupported map modifier field: ${key}`)
  }
  const clean: MapModifiers = {}
  for (const key of mapModifierKeys) {
    const val = record[key]
    if (val === undefined) continue
    const max = mapModifierLimits[key]
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val > max) {
      throw new Error(`${mapModifierLabels[key]} must be a whole number from 0 to ${max}`)
    }
    const normalized = val === 0 ? 0 : val
    if (normalized > 0) clean[key] = normalized
  }
  return Object.keys(clean).length ? clean : undefined
}

export function resolveEffectiveMapModifiers(
  assumptions: Pick<DamageAssumptions, 'map_mods'> | undefined,
  fallbackMapMods?: MapModifiers | null,
): MapModifiers | undefined {
  if (assumptions && Object.hasOwn(assumptions, 'map_mods') && assumptions.map_mods !== undefined) {
    return normalizeMapModifiers(assumptions.map_mods)
  }
  return normalizeMapModifiers(fallbackMapMods ?? undefined)
}

export function effectiveMapElementalResistance(baseRes: number, mapMods?: MapModifiers | null): number {
  const mapEleRes = mapMods?.monster_elemental_resistance_pct ?? 0
  if (mapEleRes <= 0) return baseRes
  return Math.max(baseRes, Math.min(monsterBaseMaxResistancePercent, baseRes + mapEleRes))
}

export function effectiveMapFreezeThreshold(baseThreshold: number, mapMods?: MapModifiers | null): number {
  const pct = mapMods?.monster_ailment_threshold_pct ?? 0
  return pct > 0 ? baseThreshold * (1 + pct / 100) : baseThreshold
}

export function effectiveMapCritMultiplier(baseCritMultiplier: number, mapMods?: MapModifiers | null): number {
  const pct = mapMods?.monster_reduced_extra_crit_pct ?? 0
  return pct > 0 ? 1 + (baseCritMultiplier - 1) * (1 - pct / 100) : baseCritMultiplier
}

export function mapLifeMultiplier(mapMods?: MapModifiers | null): number {
  const pct = mapMods?.monster_more_life_pct ?? 0
  return pct > 0 ? 1 + pct / 100 : 1
}

export function mapIncomingDpsMultiplier(mapMods?: MapModifiers | null): number {
  if (!mapMods) return 1
  const dmg = mapMods.monster_damage_pct ?? 0
  const speed = mapMods.monster_speed_pct ?? 0
  const extra = mapMods.monster_extra_damage_pct ?? 0
  if (dmg <= 0 && speed <= 0 && extra <= 0) return 1
  return (1 + dmg / 100) * (1 + speed / 100) * (1 + extra / 100)
}

export function countActiveMapModifiers(mapMods?: MapModifiers | null): number {
  if (!mapMods) return 0
  let count = 0
  for (const key of mapModifierKeys) {
    const val = mapMods[key]
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) count++
  }
  return count
}

export function formatMapModifiersSummary(mapMods?: MapModifiers | null): string {
  if (!mapMods) return ''
  const parts: string[] = []
  if (mapMods.monster_elemental_resistance_pct) parts.push(`+${modNum(mapMods.monster_elemental_resistance_pct)}% Ele Res`)
  if (mapMods.monster_more_life_pct) parts.push(`+${modNum(mapMods.monster_more_life_pct)}% Life`)
  if (mapMods.monster_ailment_threshold_pct) parts.push(`+${modNum(mapMods.monster_ailment_threshold_pct)}% Ailment Threshold`)
  if (mapMods.monster_reduced_extra_crit_pct) parts.push(`${modNum(mapMods.monster_reduced_extra_crit_pct)}% less Extra Crit`)
  if (mapMods.monster_damage_pct) parts.push(`+${modNum(mapMods.monster_damage_pct)}% Monster Dmg`)
  if (mapMods.monster_speed_pct) parts.push(`+${modNum(mapMods.monster_speed_pct)}% Monster Speed`)
  if (mapMods.monster_extra_damage_pct) parts.push(`+${modNum(mapMods.monster_extra_damage_pct)}% Extra Dmg`)
  return parts.join(' · ')
}

export interface DamageAssumptions {
  frost_mage_quality?: number
  bind_spectre_quality?: number
  spectre_effective_level: number
  warrior_effective_level: number
  arsonist_effective_level: number
  warrior_attack_uptime: number
  ranged_firing_uptime?: number
  lightning_firing_uptime?: number
  shock_uptime: number
  ice_armour_uptime?: number
  armour_break_uptime?: number
  armour_break_horizon_seconds?: number
  rage_mode?: RageMode
  pack_targets: number
  pack_formation?: 'ideal' | 'compact' | 'spread'
  pack_radius_metres?: number
  unknown_pack_coverage?: 'primary' | 'all'
  pierce_followthrough?: boolean
  freeze_threshold?: number
  // Ordinary pack monsters: base level Poise without the Unique multiplier. Falls back to freeze_threshold.
  pack_freeze_threshold?: number
  enemy_cold_resistance?: number
  enemy_fire_resistance?: number
  enemy_lightning_resistance?: number
  enemy_chaos_resistance?: number
  enemy_armour?: number
  enemy_level?: number
  enemy_life?: number
  freeze_window?: number
  uptime_basis?: 'conditional' | 'encounter'
  added_attack_cold?: HitRange
  sceptre_mods?: SceptreMods
  ascendancy?: AscendancyOverrides
  map_mods?: MapModifiers
}

export type FreezeCalibration = Partial<Pick<DamageAssumptions, 'freeze_threshold' | 'pack_freeze_threshold' | 'freeze_window' | 'enemy_life' | 'pack_targets' | 'map_mods'>>
export const defaultFreezeWindow = 5
export function validateFreezeCalibration(calibration: FreezeCalibration) {
  if (!calibration || typeof calibration !== 'object' || Array.isArray(calibration)) throw new Error('Freeze calibration must be an object')
  for (const [value, label] of [[calibration.freeze_threshold, 'Freeze threshold'], [calibration.pack_freeze_threshold, 'Pack Freeze threshold'], [calibration.freeze_window, 'Freeze window'], [calibration.enemy_life, 'Enemy Life']] as const) {
    if (value !== undefined && (!Number.isFinite(value) || value <= 0)) throw new Error(`${label} must be positive`)
  }
  if (calibration.pack_targets !== undefined && (!Number.isSafeInteger(calibration.pack_targets) || calibration.pack_targets < 1)) throw new Error('Pack targets must be a positive integer')
  normalizeMapModifiers(calibration.map_mods)
}

export interface AssumptionEvidence {
  source: string
  patch: string
  confidence: 'high' | 'medium' | 'low'
  note: string
}

export type SupportProfiles = Record<string, string[]>

export interface ArmyScenario {
  damage_overrides: Partial<DamageAssumptions>
  note: string
}

const modeledSupports = new Set([
  'Cold Attunement', 'Lightning Attunement', 'Fire Attunement',
  'Rapid Casting I', 'Rapid Casting II',
  'Controlled Destruction',
  'Multishot I', 'Multishot II',
  'Elemental Armament I', 'Elemental Armament II',
  'Elemental Penetration',
  'Meat Shield I', 'Meat Shield II',
  'Feeding Frenzy I', 'Feeding Frenzy II',
  'Deep Freeze',
  'Pierce', 'Pierce I', 'Pierce II',
  'Elemental Army', 'Last Gasp', 'Maim',
  'Magnified Area I', 'Magnified Area II',
  'Muster', 'Loyalty',
  'Heavy Swing', 'Heft',
  'Brutality I', 'Brutality II',
  'Rage', 'Rage I', 'Rage II',
  'Rapid Attacks', 'Rapid Attacks I', 'Rapid Attacks II',
  'Corrosion',
  'Escalating Poison',
  'Deadly Poison I', 'Deadly Poison II',
  'Swift Affliction I', 'Swift Affliction II',
  'Armour Demolisher I', 'Armour Demolisher II',
  'Minion Mastery',
])

export type HitRange = [number, number]
// Chaos is optional, so profiles without Chaos hits keep their exact four-type ranges.
export type TypedHit = Record<'physical' | 'cold' | 'fire' | 'lightning', HitRange> & { chaos?: HitRange }
// Skips an explicit chaos: undefined, so iteration never reads an absent range.
const hitEntries = (hit: TypedHit) => Object.entries(hit).filter((entry): entry is [string, HitRange] => entry[1] !== undefined)
const cloneHit = (hit: TypedHit): TypedHit => hit.chaos !== undefined
  ? { physical: [hit.physical[0], hit.physical[1]], cold: [hit.cold[0], hit.cold[1]], fire: [hit.fire[0], hit.fire[1]], lightning: [hit.lightning[0], hit.lightning[1]], chaos: [hit.chaos[0], hit.chaos[1]] }
  : { physical: [hit.physical[0], hit.physical[1]], cold: [hit.cold[0], hit.cold[1]], fire: [hit.fire[0], hit.fire[1]], lightning: [hit.lightning[0], hit.lightning[1]] }
const mapHit = (hit: TypedHit, f: (type: keyof TypedHit, value: number) => number): TypedHit => hit.chaos !== undefined
  ? {
    physical: [f('physical', hit.physical[0]), f('physical', hit.physical[1])],
    cold: [f('cold', hit.cold[0]), f('cold', hit.cold[1])],
    fire: [f('fire', hit.fire[0]), f('fire', hit.fire[1])],
    lightning: [f('lightning', hit.lightning[0]), f('lightning', hit.lightning[1])],
    chaos: [f('chaos', hit.chaos[0]), f('chaos', hit.chaos[1])],
  }
  : {
    physical: [f('physical', hit.physical[0]), f('physical', hit.physical[1])],
    cold: [f('cold', hit.cold[0]), f('cold', hit.cold[1])],
    fire: [f('fire', hit.fire[0]), f('fire', hit.fire[1])],
    lightning: [f('lightning', hit.lightning[0]), f('lightning', hit.lightning[1])],
  }
// Per application: perSecond × pre-mitigation Physical + Chaos hit for duration seconds.
// mitigation is (1 - enemy Chaos resistance) × assumed Shock, since Poison deals Chaos damage over time.
// targets caps simultaneous Poisons across the pack: pack targets × stacks per target.
// Pinned PoE2 1.0.0.1 Rage mechanics (REFERENCES.md#rage-support-rage-i):
// Misc.lua#L137-L139: BaseMaximumRage = 30, BaseRageLossPerMinute = 300 (5/s), BaseRageLossDelayMs = 4000 (4 s).
// Misc.lua#L420-L427: PlayerMinionIntrinsicStats attack_damage_final_permyriad_per_rage = 100 (1% more Attack Damage per Rage).
// SkillGems row 158 / GrantedEffectStatSets row 1172: Rage I gain_x_rage_on_melee_hit = 3 (Tier 1).
// SkillGems row 159 / GrantedEffectStatSets row 1173: Rage II gain_x_rage_on_melee_hit = 5 (Tier 4).
// PoE2DB Rage keyword: 0.5 s Rage-on-hit ICD.
export const rageBaseMaximum = 30
export const rageDecayDelaySeconds = 4
export const rageDecayPerSecond = 5
export const rageDamageMorePerStack = 0.01
export const rageGainIcdSeconds = 0.5
export const rageModes = ['ramped', 'steady'] as const
export type RageMode = typeof rageModes[number]
export const defaultRageMode: RageMode = 'ramped'
export const isRageMode = (value: unknown): value is RageMode => value === 'ramped' || value === 'steady'
export function validateRageMode(value: unknown): RageMode {
  if (!isRageMode(value)) throw new Error('Rage mode must be ramped or steady')
  return value
}
export interface RageSupportSpec {
  readonly label: string
  readonly ragePerHit: number
  readonly maxRage: number
}
// Parameterized by ragePerHit and maxRage across Rage tiers (Rage I: 3/hit, Rage II: 5/hit).
const rageSupportSpecs: Readonly<Record<string, RageSupportSpec>> = Object.freeze({
  'Rage I': Object.freeze({ label: 'Rage I', ragePerHit: 3, maxRage: rageBaseMaximum }),
  'Rage II': Object.freeze({ label: 'Rage II', ragePerHit: 5, maxRage: rageBaseMaximum }),
})
export function rageSupportSpec(supports: readonly string[]): RageSupportSpec | null {
  for (let i = 0; i < supports.length; i++) {
    const spec = rageSupportSpecs[normalizeSupportName(supports[i])]
    if (spec) return spec
  }
  return null
}
export interface RageRampInput {
  ragePerHit: number
  maxRage?: number
  effectiveHitRatePerActor: number
  horizonSeconds: number
  icdSeconds?: number
  decayDelaySeconds?: number
  decayPerSecond?: number
  mode?: RageMode
}
export interface RageRampResult {
  mode: RageMode
  steadyState: boolean
  ragePerHit: number
  maxRage: number
  effectiveHitRatePerActor: number
  horizonSeconds: number
  icdSeconds: number
  decayDelaySeconds: number
  decayPerSecond: number
  expectedHits: number
  hitIntervalSeconds: number | null
  averageRage: number
  damageMultiplier: number
  timeToMaxSeconds: number | null
  decayActive: boolean
  icdLimited: boolean
}
export function computeRageRamp(input: RageRampInput): RageRampResult {
  const mode = validateRageMode(input.mode ?? defaultRageMode)
  const ragePerHit = input.ragePerHit
  const maxRage = input.maxRage ?? rageBaseMaximum
  const effectiveHitRatePerActor = input.effectiveHitRatePerActor
  const horizonSeconds = input.horizonSeconds
  const icdSeconds = input.icdSeconds ?? rageGainIcdSeconds
  const decayDelaySeconds = input.decayDelaySeconds ?? rageDecayDelaySeconds
  const decayPerSecond = input.decayPerSecond ?? rageDecayPerSecond
  if (!Number.isFinite(ragePerHit) || ragePerHit < 0) throw new Error('Rage per hit must be a nonnegative finite number')
  if (!Number.isFinite(maxRage) || maxRage < 0) throw new Error('Maximum Rage must be a nonnegative finite number')
  if (!Number.isFinite(effectiveHitRatePerActor) || effectiveHitRatePerActor < 0) throw new Error('Effective hit rate per actor must be a nonnegative finite number')
  if (!Number.isFinite(horizonSeconds) || horizonSeconds < 0) throw new Error('Rage horizon must be a nonnegative finite number')
  if (!Number.isFinite(icdSeconds) || icdSeconds < 0) throw new Error('Rage ICD must be a nonnegative finite number')
  if (!Number.isFinite(decayDelaySeconds) || decayDelaySeconds < 0) throw new Error('Rage decay delay must be a nonnegative finite number')
  if (!Number.isFinite(decayPerSecond) || decayPerSecond < 0) throw new Error('Rage decay rate must be a nonnegative finite number')
  const expectedHits = effectiveHitRatePerActor > 0 && horizonSeconds > 0 ? horizonSeconds * effectiveHitRatePerActor : 0
  const hitIntervalSeconds = effectiveHitRatePerActor > 0 ? 1 / effectiveHitRatePerActor : null
  if (mode === 'steady') {
    return {
      mode,
      steadyState: true,
      ragePerHit,
      maxRage,
      effectiveHitRatePerActor,
      horizonSeconds,
      icdSeconds,
      decayDelaySeconds,
      decayPerSecond,
      expectedHits,
      hitIntervalSeconds,
      averageRage: maxRage,
      damageMultiplier: 1 + maxRage * rageDamageMorePerStack,
      timeToMaxSeconds: 0,
      decayActive: false,
      icdLimited: false,
    }
  }
  if (effectiveHitRatePerActor <= 0 || horizonSeconds <= 0 || ragePerHit <= 0 || maxRage <= 0) {
    return {
      mode,
      steadyState: false,
      ragePerHit,
      maxRage,
      effectiveHitRatePerActor,
      horizonSeconds,
      icdSeconds,
      decayDelaySeconds,
      decayPerSecond,
      expectedHits,
      hitIntervalSeconds,
      averageRage: 0,
      damageMultiplier: 1,
      timeToMaxSeconds: maxRage <= 0 ? 0 : null,
      decayActive: false,
      icdLimited: false,
    }
  }
  const dt = 1 / effectiveHitRatePerActor
  const decayPerGap = dt > decayDelaySeconds ? decayPerSecond * (dt - decayDelaySeconds) : 0
  const decayActive = decayPerGap > 0
  const icdLimited = icdSeconds > 0 && dt < icdSeconds - 1e-12
  const wholeHits = Math.floor(expectedHits)
  const frac = expectedHits - wholeHits
  const lastSampleHit = frac > 0 ? wholeHits : Math.max(0, wholeHits - 1)
  let rage = 0
  let lastGainTime = -Infinity
  let rageSum = 0
  let timeToMaxSeconds: number | null = null
  const maxSteps = 100000
  for (let k = 0; k < maxSteps; k++) {
    if (k > 0 && decayPerGap > 0) rage = Math.max(0, rage - decayPerGap)
    const rageAtHit = rage
    if (k < wholeHits) rageSum += rageAtHit
    else if (k === wholeHits && frac > 0) rageSum += frac * rageAtHit
    const t = k * dt
    const canGain = k === 0 || (t - lastGainTime) >= icdSeconds - 1e-12
    const rageBeforeGain = rage
    if (canGain) {
      rage = Math.min(maxRage, rage + ragePerHit)
      lastGainTime = t
      if (timeToMaxSeconds === null && rage >= maxRage - 1e-12) {
        timeToMaxSeconds = (k + 1) * dt
      }
    }
    // Fast-forward once the pool reaches a stationary cap or decay floor.
    const reachedCap = rage >= maxRage - 1e-12 && (decayPerGap === 0 || dt >= icdSeconds - 1e-12)
    if (reachedCap) {
      if (k < lastSampleHit) {
        const steadyAtHit = Math.max(0, maxRage - decayPerGap)
        const remainingHits = expectedHits - (k + 1)
        if (remainingHits > 0) rageSum += remainingHits * steadyAtHit
      }
      break
    }
    const stuckAtZero = k >= 1 && canGain && decayPerGap >= ragePerHit - 1e-12 && rageBeforeGain <= 1e-12 && dt >= icdSeconds - 1e-12
    if (stuckAtZero) {
      // Every subsequent hit decays back to 0 before landing; Rage can never reach maxRage.
      break
    }
    // If decay prevents reaching maxRage and we already finished sampling N hits, stop.
    if (k >= lastSampleHit && decayPerGap > 0 && decayPerGap >= ragePerHit - 1e-12 && dt >= icdSeconds - 1e-12) {
      break
    }
  }
  const averageRage = expectedHits > 0 ? rageSum / expectedHits : 0
  return {
    mode,
    steadyState: false,
    ragePerHit,
    maxRage,
    effectiveHitRatePerActor,
    horizonSeconds,
    icdSeconds,
    decayDelaySeconds,
    decayPerSecond,
    expectedHits,
    hitIntervalSeconds,
    averageRage,
    damageMultiplier: 1 + averageRage * rageDamageMorePerStack,
    timeToMaxSeconds,
    decayActive,
    icdLimited,
  }
}

export interface RageHitTrace extends RageRampResult {
  label: string
}
export interface RageFreezeSource {
  unragedPressure: { singleTarget: number; multipleMobs: number }
  bakedPressure: { singleTarget: number; multipleMobs: number }
  ragePerHit: number
  maxRage: number
  effectiveHitRatePerActor: number
  icdSeconds: number
  decayDelaySeconds: number
  decayPerSecond: number
}
export interface HitPoison { chance: number; duration: number; perSecond: number; mitigation: number; maxStacks?: number; packCapacity: number }
export interface HitComponent {
  unit: string
  component: string
  nonCritical: { raw: TypedHit; mitigated: TypedHit; rate: number }
  critical: { raw: TypedHit; mitigated: TypedHit; rate: number }
  packTargets: number
  packOnly?: boolean
  impactRadiusMetres?: number
  freezeMultiplier: number
  poison?: HitPoison
  rageRamp?: RageRampResult
  trace?: HitTrace
}
export interface TraceFactor { label: string; value: number }
export interface MitigationTrace { physicalReduction: number; factor: Record<keyof TypedHit, number>; shock: number; armourBreakApplied?: boolean; armourBreakUptime?: number; elementalPenetration?: number }
export interface IncreasedSpeedTrace {
  kind: 'attack' | 'cast'
  supportLabel?: string
  supportPercent: number
  allyPercent: number
  totalPercent: number
}
export interface IncreasedDamageTrace {
  sceptrePercent: number
  ascendancyPercent: number
  totalPercent: number
  ascendancyLabel?: string
}
export interface UnholyMightTrace {
  label: string
  gainFraction: number
  basePercent: number
  magnitudePercent: number
  uptime: number
  maxMana: number
  blackenedHeartActive: boolean
}
// Intermediate values recorded by calculateArmyHits while it computes a component. Never recomputed elsewhere.
export interface HitTrace {
  profile: string
  gemLevel: number | null
  baseGemLevel?: number | null
  minionMasteryLevelBonus?: number
  base: TypedHit
  sceptreAddedAttack?: Partial<Record<'physical' | 'fire' | 'cold' | 'lightning', HitRange>>
  sceptreAddedAttackScale?: number
  supportSteps: SupportStep[]
  unholyMight?: UnholyMightTrace
  factors: TraceFactor[]
  rage?: RageHitTrace
  increasedDamage?: IncreasedDamageTrace
  baseCritChance: number
  critChance: number
  critMultiplier: number
  mitigation: { nonCritical: MitigationTrace; critical: MitigationTrace }
  timing: { baseInterval: number; attackTime?: number; cooldown?: number; cadence?: number; speedFactors: TraceFactor[]; increasedSpeed?: IncreasedSpeedTrace; actionsPerSecond: number; uptime: number; uptimeScope: string | null; actors: number }
}
export interface PoolTrace {
  unit: string
  gemLevel: number
  baseGemLevel?: number
  minionMasteryLevelBonus?: number
  allyLife: number
  lifeMultiplier: number
  basePool: number
  pool: number
  poolRule: string | null
  minionLifePercent?: number
  sceptreMinionLifePercent?: number
  ascendancyMinionLifePercent?: number
  extraShield: number
  damageTaken: number
  meatShieldSupport?: 'Meat Shield I' | 'Meat Shield II'
  feedingFrenzySupport?: 'Feeding Frenzy I' | 'Feeding Frenzy II'
  actors: number
  raw: number
  present: number
  available: number
}
export interface ArmyTrace { hits: HitComponent[]; pools: PoolTrace[] }

// Support stat values. The scored hit and the calculation trace read the same constants.
export const supportValues = Object.freeze({
  attunementGain: 0.25,
  attunementOther: 0.5,
  brutalityGain: 0.25,
  brutalityIIGain: 0.3,
  brutalityElemental: 0.5,
  controlledDestruction: 1.3,
  elementalArmamentI: 1.2,
  elementalArmament: 1.25,
  elementalPenetrationPercent: 30,
  heftMaximum: 1.3,
  heavySwing: 1.35,
  heavySwingSpeed: 0.9,
  loyaltyLife: 0.7,
  meatShieldIDamage: 0.65,
  meatShieldIIDamage: 0.6,
  meatShieldIDamageTaken: 0.65,
  meatShieldIIDamageTaken: 0.6,
  feedingFrenzyIDamage: 1.3,
  feedingFrenzyIIDamage: 1.35,
  feedingFrenzyIDamageTaken: 1.2,
  feedingFrenzyIIDamageTaken: 1.3,
  magnifiedAreaI: 1.35,
  magnifiedAreaII: 1.45,
  musterPerType: 0.07,
  pierceIDamage: 0.8,
  pierceIIDamage: 1,
  multishotI: 0.65,
  multishotII: 0.75,
  multishotSpeed: 0.8,
  multishotProjectiles: 2,
  rapidCastingI: 15,
  rapidCastingII: 20,
  rapidAttacks: 1.15,
  rapidAttacksI: 15,
  rapidAttacksII: 20,
  armourDemolisherIMore: 1.5,
  armourDemolisherIIMore: 1.7,
  escalatingPoisonExtraStacks: 1,
  escalatingPoisonDuration: 0.8,
  deadlyPoisonIHit: 0.75,
  deadlyPoisonIPoisonMagnitude: 1.75,
  deadlyPoisonIIHit: 0.7,
  deadlyPoisonIIPoisonMagnitude: 2,
  swiftAfflictionPoisonMagnitude: 1.3,
  swiftAfflictionIDuration: 0.8,
  swiftAfflictionIIDuration: 0.9,
  minionMasteryLevelBonus: 1,
})
// MORE multipliers on the whole supported hit, and MORE speed modifiers on action speed, in calculator order.
const hitMoreFactors = [
  ['Controlled Destruction', supportValues.controlledDestruction],
  ['Multishot I', supportValues.multishotI],
  ['Multishot II', supportValues.multishotII],
  ['Meat Shield I', supportValues.meatShieldIDamage],
  ['Meat Shield II', supportValues.meatShieldIIDamage],
  ['Feeding Frenzy I', supportValues.feedingFrenzyIDamage],
  ['Feeding Frenzy II', supportValues.feedingFrenzyIIDamage],
  ['Deadly Poison I', supportValues.deadlyPoisonIHit],
  ['Deadly Poison II', supportValues.deadlyPoisonIIHit],
] as const
const actionSpeedMoreFactors = [['Multishot I', supportValues.multishotSpeed], ['Multishot II', supportValues.multishotSpeed], ['Heavy Swing', supportValues.heavySwingSpeed]] as const
const spellProfiles = new Set(['mage_current', 'mage_boss', 'mage_clear', 'storm_mage', 'frost_wraith', 'lightning_wraith', 'powered_zealot', 'unearthed_runecaster'])
export const isSpellProfile = (profile: string) => spellProfiles.has(profile)
export const isMeleeProfile = (profile: string) => Object.hasOwn(meleeProfiles, profile)
const isMultishotSupport = (name: string) => name === 'Multishot I' || name === 'Multishot II'
const isPierceSupport = (name: string) => name === 'Pierce' || name === 'Pierce I' || name === 'Pierce II'
const isMagnifiedAreaSupport = (name: string) => name === 'Magnified Area I' || name === 'Magnified Area II'
const hasMultishotSupport = (supports: readonly string[]) => supports.some(isMultishotSupport)
const pierceAfterDamage = (supports: readonly string[]) =>
  supports.includes('Pierce II') ? supportValues.pierceIIDamage
    : supports.includes('Pierce I') || supports.includes('Pierce') ? supportValues.pierceIDamage
      : null
const normalizeSupportName = (name: string) =>
  name === 'Rage' ? 'Rage I'
    : name === 'Rapid Attacks' ? 'Rapid Attacks I'
      : name === 'Pierce' ? 'Pierce I'
        : name
const multiTierSupportFamilies: readonly (readonly [family: string, tiers: readonly string[]])[] = [
  ['Brutality', ['Brutality I', 'Brutality II']],
  ['Elemental Armament', ['Elemental Armament I', 'Elemental Armament II']],
  ['Rapid Casting', ['Rapid Casting I', 'Rapid Casting II']],
  ['Rapid Attacks', ['Rapid Attacks I', 'Rapid Attacks II']],
  ['Meat Shield', ['Meat Shield I', 'Meat Shield II']],
  ['Feeding Frenzy', ['Feeding Frenzy I', 'Feeding Frenzy II']],
  ['Pierce', ['Pierce I', 'Pierce II']],
  ['Magnified Area', ['Magnified Area I', 'Magnified Area II']],
  ['Armour Demolisher', ['Armour Demolisher I', 'Armour Demolisher II']],
  ['Deadly Poison', ['Deadly Poison I', 'Deadly Poison II']],
  ['Swift Affliction', ['Swift Affliction I', 'Swift Affliction II']],
  ['Multishot', ['Multishot I', 'Multishot II']],
  ['Rage', ['Rage I', 'Rage II']],
]
const duplicateFamilyErrorBySupport = new Map<string, string>([
  ['Elemental Penetration', 'Duplicate Elemental Penetration support'],
  ['Escalating Poison', 'Duplicate Escalating Poison support'],
  ['Minion Mastery', 'Duplicate Minion Mastery support'],
  ...multiTierSupportFamilies.flatMap(([family, tiers]) =>
    tiers.map(name => [name, `Duplicate ${family} support: ${tiers.join(' and ')} share a gem family and cannot be socketed together`] as const),
  ),
])
function assertNoDuplicateSupportFamilies(normalized: readonly string[]) {
  const len = normalized.length
  if (len <= 1) return
  for (let i = 0; i < len - 1; i++) {
    const err = duplicateFamilyErrorBySupport.get(normalized[i])
    if (err === undefined) continue
    for (let j = i + 1; j < len; j++) {
      if (duplicateFamilyErrorBySupport.get(normalized[j]) === err) throw new Error(err)
    }
  }
}
const presentFactors = (table: readonly (readonly [string, number])[], supports: string[]): TraceFactor[] => table.filter(([name]) => supports.includes(name)).map(([label, value]) => ({ label, value }))
const product = (factors: TraceFactor[]) => factors.reduce((total, factor) => total * factor.value, 1)
export interface SupportStep { label: string; effect: string; hit: TypedHit; kind?: 'support' | 'unholy_might' }

// Applies damage-type supports one at a time. With record, each step keeps a copy of the hit after it.
function supportedHit(parts: TypedHit, supports: string[], spell: boolean, record = false, unholyMight?: UnholyMightTrace) {
  let needsNormalize = false
  for (let i = 0; i < supports.length; i++) {
    const name = supports[i]
    if (!modeledSupports.has(name)) throw new Error('Unsupported gem in campaign damage snapshot')
    if (normalizeSupportName(name) !== name) needsNormalize = true
  }
  const normalized = needsNormalize ? supports.map(normalizeSupportName) : supports
  assertNoDuplicateSupportFamilies(normalized)
  const has = (name: string) => normalized.includes(name)
  let attunement: string | null = null
  for (let i = 0; i < normalized.length; i++) {
    if (normalized[i].endsWith('Attunement')) {
      if (attunement !== null) throw new Error('This snapshot supports one Attunement per skill')
      attunement = normalized[i]
    }
  }
  if (!spell && (has('Rapid Casting I') || has('Rapid Casting II') || has('Controlled Destruction'))) throw new Error('Spell support on an attack profile')
  if (spell && (has('Elemental Armament I') || has('Elemental Armament II') || has('Maim') || has('Rage I') || has('Rage II') || has('Rapid Attacks I') || has('Rapid Attacks II'))) throw new Error('Attack support on a spell profile')
  const hit = cloneHit(parts), v = supportValues
  // Gains use the pre-support total and precede type modifiers. Heft changes only Physical maximum.
  const totals: [number, number] = [
    parts.physical[0] + parts.cold[0] + parts.fire[0] + parts.lightning[0] + (parts.chaos ? parts.chaos[0] : 0),
    parts.physical[1] + parts.cold[1] + parts.fire[1] + parts.lightning[1] + (parts.chaos ? parts.chaos[1] : 0),
  ]
  const elements = ['cold', 'fire', 'lightning'] as const
  const steps: SupportStep[] = []
  const step = (label: string, effect: string, apply: (endpoint: 0 | 1) => void, kind?: 'support' | 'unholy_might') => {
    apply(0); apply(1)
    if (record) steps.push({ label, effect, hit: cloneHit(hit), ...(kind ? { kind } : {}) })
  }
  if (attunement !== null) {
    const attuned = attunement.split(' ')[0]
    step(attunement, `Adds ${100 * v.attunementGain}% of the pre-support hit as ${attuned}. Other elemental damage ×${v.attunementOther}`, endpoint => {
      for (const type of elements) {
        if (`${type[0].toUpperCase()}${type.slice(1)}` === attuned) hit[type][endpoint] += totals[endpoint] * v.attunementGain
        else hit[type][endpoint] *= v.attunementOther
      }
    })
  }
  const brutalityTier = has('Brutality II') ? 'Brutality II' : has('Brutality I') ? 'Brutality I' : null
  if (brutalityTier) {
    const gain = brutalityTier === 'Brutality II' ? v.brutalityIIGain : v.brutalityGain
    step(brutalityTier, `Elemental damage ×${v.brutalityElemental}. Adds ${100 * gain}% of the pre-support hit as Physical`, endpoint => {
      for (const type of elements) hit[type][endpoint] *= v.brutalityElemental
      hit.physical[endpoint] += totals[endpoint] * gain
    })
  }
  // Pinned PoB2 CalcOffence.lua:4272-4295: DamageGainAsChaos stacks additively with other Gain as Extra
  // modifiers on the post-conversion pre-support base hit total (zero gain-of-gain double-dipping).
  if (unholyMight && unholyMight.gainFraction > 0 && (totals[0] > 0 || totals[1] > 0)) {
    const effPct = formatAscPercent(unholyMight.gainFraction)
    const uptimePct = formatAscPercent(unholyMight.uptime)
    const formula = unholyMight.blackenedHeartActive && unholyMight.magnitudePercent > 0
      ? `${unholyMight.basePercent}% × (1 + +${modNum(unholyMight.magnitudePercent)}% magnitude from ${unholyMight.maxMana} Max Mana) × ${uptimePct}% uptime = +${effPct}% of the pre-support hit as Extra Chaos`
      : `${unholyMight.basePercent}% × ${uptimePct}% uptime = +${effPct}% of the pre-support hit as Extra Chaos`
    step(unholyMight.label, formula, endpoint => {
      hit.chaos ??= [0, 0]
      hit.chaos[endpoint] += totals[endpoint] * unholyMight.gainFraction
    }, 'unholy_might')
  }
  const eaTier = has('Elemental Armament II') ? 'Elemental Armament II' : has('Elemental Armament I') ? 'Elemental Armament I' : null
  if (eaTier) {
    const mult = eaTier === 'Elemental Armament II' ? v.elementalArmament : v.elementalArmamentI
    step(eaTier, `Elemental damage ×${mult}`, endpoint => {
      for (const type of elements) hit[type][endpoint] *= mult
    })
  }
  if (has('Heft')) step('Heft', `Physical maximum ×${v.heftMaximum}`, endpoint => { if (endpoint === 1) hit.physical[endpoint] *= v.heftMaximum })
  if (has('Heavy Swing')) step('Heavy Swing', `Physical damage ×${v.heavySwing}`, endpoint => { hit.physical[endpoint] *= v.heavySwing })
  const factors = presentFactors(hitMoreFactors, normalized)
  return { hit, damage: product(factors), steps, factors }
}

// 1.0 Spectre spell estimate (REFERENCES.md, poe2-lln.15 & pos-l4u): 1.0.0 SummonSpectrePlayer exports
// active_skill_hidden_minion_damage_+%_final = 25 in act_int.lua#L20974, while GGG's L851–L853 fix removes the
// ally/monster attack ratio from Spectre spells. PoB2 CalcActiveSkill.lua has not updated Spectre scaling yet.
export const spectreSpellMultiplier = 1.25
// 1.0 Spectre attack estimate (REFERENCES.md, pos-t206 & pos-l4u): GGG's fix targets spells and flat added attack
// damage, so base attack hits keep the estimated Spectre attack scaling on pinned 1.0.0 actor tables.
// PoB2 CalcActiveSkill#L998-L1000 floors monster damage × actor damage, floors each spread endpoint, then applies
// MORE round(ally / monster × 1.25, 2).
export function spectreAttackHit(actor: number, damage: number, spread: number): HitRange {
  const base = Math.floor(monsterDamageTable[actor]) * damage
  const fixup = Math.floor(allyDamage[actor] / monsterDamageTable[actor] * spectreSpellMultiplier * 100 + .5) / 100
  return [Math.floor(base * (1 - spread)) * fixup, Math.floor(base * (1 + spread)) * fixup]
}
// Bind Spectre species profiles take the shared Spectre effective level.
export const spectreProfiles = ['frost_wraith', 'lightning_wraith', 'vaal_guard', 'gargantuan_wasp', 'plague_harvester', 'powered_zealot', 'unearthed_runecaster', 'faridun_impaler', 'forgotten_stag']
// Gargantuan Wasp and Plague Harvester share identical pinned 1.0.0 Spectres.lua stats (differing only in name, metadata ID and spawns).
const plagueBringerProfiles = ['gargantuan_wasp', 'plague_harvester']
const plagueBringerMeleeStats = { damage: 2, attackTime: 1.755, life: 2, spread: .2 }

// Pinned PoE2 1.0.0.1 DefaultMonsterStats (MinionDamage / AllyLife) and PoB2 dcfa74d1 Misc.lua
// monsterAllyDamageTable / monsterAllyLifeTable for actor levels 1–80 (effective gem levels 1–40).
export const allyDamage: readonly number[] = Object.freeze([
  0,
  3.11, 4.42, 5.82, 7.31, 8.92, 10.63, 12.46, 14.42, 16.51, 18.73,
  21.10, 23.62, 26.31, 29.16, 32.19, 35.42, 38.83, 42.46, 46.31, 50.39,
  54.71, 59.29, 64.14, 69.27, 74.69, 80.43, 86.50, 92.91, 99.69, 106.84,
  114.40, 122.37, 130.79, 139.67, 149.04, 158.91, 169.32, 180.29, 191.86, 204.04,
  216.86, 230.37, 244.60, 259.57, 275.32, 291.90, 309.34, 327.69, 346.98, 367.27,
  388.59, 411.01, 434.57, 459.32, 485.33, 512.66, 541.35, 571.49, 603.14, 636.37,
  671.26, 707.87, 746.30, 786.63, 828.94, 873.34, 919.91, 968.76, 1019.99, 1073.72,
  1130.06, 1189.13, 1251.06, 1315.98, 1384.03, 1455.34, 1530.08, 1608.40, 1690.46, 1776.43,
])
export const allyLife: readonly number[] = Object.freeze([
  0,
  51, 83, 116, 150, 186, 223, 261, 300, 341, 382,
  426, 471, 517, 565, 614, 665, 718, 772, 828, 886,
  945, 1007, 1070, 1135, 1203, 1272, 1344, 1417, 1493, 1571,
  1652, 1734, 1820, 1907, 1998, 2091, 2186, 2285, 2386, 2490,
  2598, 2708, 2821, 2938, 3058, 3181, 3307, 3438, 3571, 3709,
  3850, 3995, 4144, 4298, 4455, 4617, 4783, 4953, 5128, 5308,
  5493, 5682, 5877, 6077, 6282, 6492, 6708, 6930, 7157, 7391,
  7630, 7876, 8128, 8387, 8652, 8924, 9203, 9489, 9783, 10084,
])
// Pinned Misc.lua target tables, levels 1–85 (Armour and Poise imported from monster-tables.ts); no named-monster modifiers.
const meleeProfiles: Record<string, { damage: number; attackTime: number; life: number; spread?: number }> = {
  warrior: { damage: 0.7, attackTime: 1, life: 0.88 },
  reaver: { damage: 0.46, attackTime: 0.83, life: 0.7 },
  // shortcut: basic attacks only, model Bonebreaker after measured AI/priming evidence.
  // 1.0.0 L956: Skeletal Brute deals 20% more damage in general (2.0 -> 2.4).
  brute: { damage: 2.4, attackTime: 1.75, life: 1.2 },
  hound: { damage: 1.25, attackTime: 0.75, life: 0.88 },
  // shortcut: basic attacks only, model Leap Slam after measured AI/timing evidence.
  wolf_pack: { damage: .7, attackTime: .8, life: 1.1, spread: .2 },
  // Rhoa Companion (REFERENCES.md, poe2-qdq.9): unmounted MinionMelee beak attacks only. Riding is unmodeled.
  rhoa_companion: { damage: 2, attackTime: 1.23, life: 2, spread: .2 },
  // Ravenous Swarm (REFERENCES.md, poe2-qdq.11): untargetable Beast (0 defensive capacity), 0.7 s melee Area attack with 100% Poison on hit.
  ravenous_swarm: { damage: 0.84, attackTime: 0.7, life: 0, spread: .3 },
  // Gargantuan Wasp and Plague Harvester Spectres (REFERENCES.md, pos-t206 & pos-t206.5): the unexported combo attack counts as one full hit per attackTime.
  gargantuan_wasp: plagueBringerMeleeStats,
  plague_harvester: plagueBringerMeleeStats,
  // Faridun Impaler Spectre (REFERENCES.md, pos-t206.2): scores Basic Attack only (1.5 s melee Physical hit), leaving 10 cooldown/triggered skills and 34% Bleed unscored.
  faridun_impaler: { damage: 1.5, attackTime: 1.5, life: 1.5, spread: .2 },
  // Forgotten Stag Spectre (REFERENCES.md, pos-5s5p.7.1): scores Basic Attack only (1.5 s melee Physical hit), leaving Corrupted Blood, tentacles, charge impact and AI rotation unscored.
  forgotten_stag: { damage: 2.25, attackTime: 1.5, life: 2.25, spread: .2 },
}
// Companion profiles accept Loyalty. Infernal Hound lost Companion status in 1.0.0 (L736).
const companionProfiles = ['wolf_pack', 'rhoa_companion']
// Non-Undead profiles cannot take Muster in 1.0.0 (L1256).
const nonUndeadProfiles = ['hound', 'wolf_pack', 'rhoa_companion', 'ravenous_swarm']

// Skeletal Cleric (REFERENCES.md, poe2-4tr): no damaging skill. Healing and resurrection are unmodeled, so it
// contributes native capacity and Undead Muster type credit only. Its legal modeled supports are listed here.
const noHitProfiles: Record<string, Set<string>> = {
  cleric: new Set([
    'Meat Shield I', 'Meat Shield II',
    'Feeding Frenzy I', 'Feeding Frenzy II',
    'Elemental Army', 'Last Gasp',
    'Rapid Casting I', 'Rapid Casting II',
    'Magnified Area I', 'Magnified Area II',
    'Muster',
    'Minion Mastery',
  ]),
}
export function hasNoModeledHits(profile: string) { return Object.hasOwn(noHitProfiles, profile) }

// Vaal Guard: one Explosive Grenade per 2s cooldown (actor attackTime 1.5s, skill castTime 1.5s). Its basic attacks are unscored.
const actionIntervals: Record<string, number> = { mage_current: 1.25, mage_boss: 1.25, mage_clear: 1.25, storm_mage: 1.25, frost_wraith: 1.5, lightning_wraith: 1.5, vaal_guard: 2, powered_zealot: 1.2, unearthed_runecaster: 1.33, arsonist: 1, sniper: 1.5 }
export const packFormationLabels = { ideal: 'Ideal coverage', compact: 'Compact · 1 m', spread: 'Spread · 3 m' }
export function minionImpactRadius(profile: string): number | null {
  return ['mage_current', 'mage_boss', 'mage_clear'].includes(profile) ? 8 : profile === 'arsonist' ? 16 : profile === 'vaal_guard' ? 18 : null
}

function packCoverageInputs(assumptions: DamageAssumptions) {
  const formation = assumptions.pack_formation ?? 'ideal'
  const radius = assumptions.pack_radius_metres ?? (formation === 'compact' ? 1 : formation === 'spread' ? 3 : undefined)
  const unknown = assumptions.unknown_pack_coverage ?? (radius === undefined ? 'all' : 'primary')
  return { radius, unknown }
}

// One wording for the page, Copy and CLI. Shows the exact calibration values.
export function freezeThresholdSummary(assumptions: Pick<DamageAssumptions, 'freeze_threshold' | 'pack_freeze_threshold' | 'map_mods'>) {
  const mapMods = normalizeMapModifiers(assumptions.map_mods)
  const ailmentPct = mapMods?.monster_ailment_threshold_pct ?? 0
  const show = (value: number | undefined) => {
    if (value === undefined) return 'unknown'
    if (ailmentPct <= 0) return String(value)
    const effective = effectiveMapFreezeThreshold(value, mapMods)
    return `${modNum(effective)} (${value} × ${modNum(1 + ailmentPct / 100)})`
  }
  return assumptions.pack_freeze_threshold === undefined
    ? `Freeze threshold ${show(assumptions.freeze_threshold)} for boss and pack`
    : `Boss Freeze threshold ${show(assumptions.freeze_threshold)} · pack ${show(assumptions.pack_freeze_threshold)} (Normal monsters, Magic ×1.26 and Rare ×2.25 Poise unmodeled)`
}

export function packCoverageSummary(assumptions: DamageAssumptions) {
  const { radius, unknown } = packCoverageInputs(assumptions)
  return `${radius === undefined ? 'Ideal area' : `${radius} m pack disk`} · Wraiths / wide Arc chains: ${unknown === 'all' ? 'all targets (Storm Mage max 3, Lightning Wraith max 11)' : 'first target'} · aligned Pierce: ${assumptions.pierce_followthrough ? 'yes' : 'no'}`
}

// Expected distinct enemies, never repeated explosion overlap or an engagement multiplier.
function areaCoverage(profile: string, unit: MinionUnit, supports: string[], assumptions: DamageAssumptions) {
  // An impact radius cannot establish chain jump distance.
  const baseRadius = profile === 'lightning_wraith' ? null : unit.impact_radius_units === undefined ? minionImpactRadius(profile) : unit.impact_radius_units
  if (baseRadius !== null && (!Number.isFinite(baseRadius) || baseRadius <= 0)) throw new Error('Impact radius must be positive or unknown')
  const areaMult = supports.includes('Magnified Area II') ? supportValues.magnifiedAreaII
    : supports.includes('Magnified Area I') ? supportValues.magnifiedAreaI
      : 1
  const radius = baseRadius === null ? undefined : Math.floor(baseRadius * Math.floor(100 * Math.sqrt(areaMult)) / 100) / 10
  const { radius: packRadius, unknown } = packCoverageInputs(assumptions)
  const targets = assumptions.pack_targets
  const primary = Math.min(targets, hasMultishotSupport(supports) ? 1 + supportValues.multishotProjectiles : 1)
  return { radius, targets: radius === undefined ? unknown === 'all' ? targets : primary : packRadius === undefined ? targets : primary + (targets - primary) * Math.min(1, (radius / packRadius) ** 2) }
}
// Cooldown-bound skills: attack speed reduces attackTime, never below cooldown (Spectres.lua#L4702-L4745, spectre.lua#L3994-L4042).
const cooldownProfiles: Record<string, { attackTime: number; cooldown: number }> = { vaal_guard: { attackTime: 1.5, cooldown: actionIntervals.vaal_guard } }
export interface MinionActionTiming {
  baseInterval: number
  rate: number
  speedFactors: TraceFactor[]
  attackTime?: number
  cooldown?: number
  cadence?: number
  increasedSpeed?: IncreasedSpeedTrace
}
export function minionActionTiming(profile: string, supports: string[] = [], sceptreMods?: SceptreMods): MinionActionTiming {
  const baseInterval = meleeProfiles[profile]?.attackTime ?? actionIntervals[profile]
  if (typeof baseInterval !== 'number') throw new Error(`Missing damage profile for ${profile}`)
  const sm = validateSceptreMods(sceptreMods)
  const normalized = supports.map(normalizeSupportName)
  assertNoDuplicateSupportFamilies(normalized)
  const spell = isSpellProfile(profile)
  const supportLabel = spell
    ? (normalized.includes('Rapid Casting II') ? 'Rapid Casting II' : normalized.includes('Rapid Casting I') ? 'Rapid Casting I' : undefined)
    : (normalized.includes('Rapid Attacks II') ? 'Rapid Attacks II' : normalized.includes('Rapid Attacks I') ? 'Rapid Attacks I' : undefined)
  const supportPercent = supportLabel === 'Rapid Casting II' ? supportValues.rapidCastingII
    : supportLabel === 'Rapid Casting I' ? supportValues.rapidCastingI
      : supportLabel === 'Rapid Attacks II' ? supportValues.rapidAttacksII
        : supportLabel === 'Rapid Attacks I' ? supportValues.rapidAttacksI
          : 0
  const allyPercent = spell ? (sm?.ally_cast_speed_percent ?? 0) : (sm?.ally_attack_speed_percent ?? 0)
  const moreFactors = presentFactors(actionSpeedMoreFactors, normalized)
  const speedFactors: TraceFactor[] = []
  let increasedSpeed: IncreasedSpeedTrace | undefined
  if (allyPercent > 0) {
    const totalPercent = supportPercent + allyPercent
    const label = supportLabel
      ? (spell ? `Increased Cast Speed (${supportLabel} + sceptre)` : `Increased Attack Speed (${supportLabel} + sceptre)`)
      : (spell ? 'Sceptre increased Cast Speed' : 'Sceptre increased Attack Speed')
    speedFactors.push({ label, value: 1 + totalPercent / 100 })
    increasedSpeed = { kind: spell ? 'cast' : 'attack', ...(supportLabel ? { supportLabel } : {}), supportPercent, allyPercent, totalPercent }
  } else if (supportLabel) {
    speedFactors.push({ label: supportLabel, value: 1 + supportPercent / 100 })
  }
  speedFactors.push(...moreFactors)
  const totalSpeed = product(speedFactors)
  const cd = cooldownProfiles[profile]
  if (cd) {
    const cadence = Math.max(cd.cooldown, cd.attackTime / totalSpeed)
    return { baseInterval, rate: 1 / cadence, speedFactors, attackTime: cd.attackTime, cooldown: cd.cooldown, cadence, ...(increasedSpeed ? { increasedSpeed } : {}) }
  }
  return { baseInterval, rate: totalSpeed / baseInterval, speedFactors, ...(increasedSpeed ? { increasedSpeed } : {}) }
}

export const maxEffectiveGemLevel = 40
export const hasMinionMastery = (supports?: readonly string[]) => Array.isArray(supports) && supports.includes('Minion Mastery')
export function actorLevel(gemLevel: number) {
  if (!Number.isInteger(gemLevel) || gemLevel < 1 || gemLevel > maxEffectiveGemLevel) {
    throw new Error(`This damage snapshot covers effective gem levels 1–${maxEffectiveGemLevel}`)
  }
  return gemLevel * 2
}
export function effectiveGemLevelWithSupports(baseLevel: number, supports?: readonly string[]): number {
  actorLevel(baseLevel)
  return hasMinionMastery(supports)
    ? Math.min(maxEffectiveGemLevel, baseLevel + supportValues.minionMasteryLevelBonus)
    : baseLevel
}

function spellHit(level: number, base: number, incremental: number, growth: number, min = 0.8, max = 1.2): HitRange {
  const effectiveness = 3.885209 * base * (1 + incremental * (level - 1)) * (1 + growth) ** (level - 1)
  return [Math.round(effectiveness * min), Math.round(effectiveness * max)]
}

// Unique enemies get Poise MORE 500 (×6, MonsterUnique2) in pinned PoB ConfigOptions.
export const uniquePoiseMultiplier = monsterRarityPoiseMultipliers.unique
export function campaignTarget(level: number) {
  if (!Number.isSafeInteger(level) || level < 1 || level > 85) throw new Error('Enemy level must be an integer between 1 and 85')
  // Pinned PoB ConfigOptions: Unique enemies get Poise MORE 500 (×6, MonsterUnique2). The pack is modeled as Normal monsters
  // with base Poise. Datamined Magic ×1.26 / Rare ×2.25, PoB's Map Boss ×3.13 and named-boss modifiers stay excluded (REFERENCES.md, Freeze).
  return { enemy_level: level, enemy_armour: monsterArmourTable[level], freeze_threshold: monsterPoiseTable[level] * uniquePoiseMultiplier, pack_freeze_threshold: monsterPoiseTable[level] }
}

// PoE2 1.0.0 elemental penetration (PoB2 dcfa74d1 CalcOffence.lua:471-480, 4429-4440, 4514-4550):
// Penetration lowers positive enemy elemental resistance down to a 0% floor and never reduces
// resistance below 0%. Resistances already <= 0% are left unchanged.
export function effectiveElementalHitResistance(resistancePercent: number, penetrationPercent: number): number {
  if (penetrationPercent <= 0 || resistancePercent <= 0) return resistancePercent
  return Math.max(resistancePercent - penetrationPercent, 0)
}

function mitigateHit(hit: TypedHit, assumptions: DamageAssumptions, shock: number, record?: (trace: MitigationTrace) => void, armourBreakUptime = 0, elementalPenetration = 0): TypedHit {
  const physicalMean = (hit.physical[0] + hit.physical[1]) / 2
  const armour = assumptions.enemy_armour ?? 0
  // Pinned CalcDefence/CalcOffence: A / (A + 10 × hit), capped at 75% for enemies.
  // Each crit/noncrit pass uses its own Physical mean, never total army DPS.
  const physicalReduction = physicalMean > 0 ? Math.min(0.75, armour / (armour + 10 * physicalMean)) : 0
  const armourBreakApplied = physicalMean > 0 && armour > 0 && armourBreakUptime > 0
  const unbrokenPhysicalFactor = 1 - physicalReduction
  const physicalFactor = armourBreakApplied
    ? (1 - armourBreakUptime) * unbrokenPhysicalFactor + armourBreakUptime * (1 + fullyBrokenArmourPhysicalDamageTakenIncrease)
    : unbrokenPhysicalFactor
  const coldRes = effectiveMapElementalResistance(assumptions.enemy_cold_resistance ?? 0, assumptions.map_mods)
  const fireRes = effectiveMapElementalResistance(assumptions.enemy_fire_resistance ?? 0, assumptions.map_mods)
  const lightningRes = effectiveMapElementalResistance(assumptions.enemy_lightning_resistance ?? 0, assumptions.map_mods)
  const factor = {
    physical: physicalFactor,
    cold: 1 - effectiveElementalHitResistance(coldRes, elementalPenetration) / 100,
    fire: 1 - effectiveElementalHitResistance(fireRes, elementalPenetration) / 100,
    lightning: 1 - effectiveElementalHitResistance(lightningRes, elementalPenetration) / 100,
    chaos: 1 - (assumptions.enemy_chaos_resistance ?? 0) / 100,
  }
  record?.({
    physicalReduction,
    factor,
    shock,
    ...(armourBreakApplied ? { armourBreakApplied: true, armourBreakUptime } : {}),
    ...(elementalPenetration > 0 ? { elementalPenetration } : {}),
  })
  return mapHit(hit, (type, value) => value * factor[type] * shock)
}

// The declared uptime input that governs a profile's firing. Units without modeled hits have none.
export function firingUptimeScope(profile: string) {
  return hasNoModeledHits(profile) ? null : profile === 'lightning_wraith' ? 'lightning_firing_uptime' : Object.hasOwn(meleeProfiles, profile) ? 'warrior_attack_uptime' : 'ranged_firing_uptime'
}

export function minionFiringUptime(profile: string, assumptions: DamageAssumptions, presence?: Partial<MinionPresence>) {
  const { acting } = normalizeMinionPresence(presence)
  const basis = assumptions.uptime_basis === undefined ? 'conditional' : assumptions.uptime_basis
  if (!['conditional', 'encounter'].includes(basis)) throw new Error('Firing uptime basis must be conditional or encounter')
  if (hasNoModeledHits(profile)) return 0
  const { lightning_firing_uptime = 1, ranged_firing_uptime = 1 } = assumptions
  const scope = firingUptimeScope(profile)
  const uptime = scope === 'lightning_firing_uptime' ? lightning_firing_uptime : scope === 'warrior_attack_uptime' ? assumptions.warrior_attack_uptime : ranged_firing_uptime
  if (!Number.isFinite(uptime) || uptime < 0 || uptime > 1) throw new Error('Uptime must be between 0 and 1')
  if (basis === 'encounter' && uptime > acting) throw new Error('Whole-encounter firing uptime cannot exceed the acting fraction')
  return basis === 'encounter' ? uptime : uptime * acting
}

// Retain per-hit endpoints before/after defenses, with separate crit/noncrit rates.
// With trace, each component also carries the intermediate values used to compute it.
export function calculateArmyHits(units: MinionUnit[], mageLevel: number, assumptions: DamageAssumptions, supportProfiles: SupportProfiles, trace = false, armourBreakUptimeOverride?: number): HitComponent[] {
  const mageQuality = assumptions.frost_mage_quality ?? 0
  if (!Number.isFinite(mageQuality) || mageQuality < 0) throw new Error('Frost Mage quality must be a nonnegative percentage')
  const spectreQuality = assumptions.bind_spectre_quality ?? 0
  if (!Number.isFinite(spectreQuality) || spectreQuality < 0) throw new Error('Bind Spectre quality must be a nonnegative percentage')
  const { lightning_firing_uptime: lightningUptime = 1, ranged_firing_uptime: rangedUptime = 1 } = assumptions
  for (const uptime of [assumptions.warrior_attack_uptime, assumptions.shock_uptime, lightningUptime, rangedUptime]) {
    if (!Number.isFinite(uptime) || uptime < 0 || uptime > 1) throw new Error('Uptime must be between 0 and 1')
  }
  validateIceArmourUptime(assumptions.ice_armour_uptime ?? 0)
  if (assumptions.armour_break_uptime !== undefined) validateArmourBreakUptime(assumptions.armour_break_uptime)
  const horizonSeconds = validateArmourBreakHorizon(assumptions.armour_break_horizon_seconds ?? defaultArmourBreakHorizonSeconds)
  const rageMode = validateRageMode(assumptions.rage_mode ?? defaultRageMode)
  if (armourBreakUptimeOverride !== undefined) validateArmourBreakUptime(armourBreakUptimeOverride)
  if (assumptions.uptime_basis !== undefined && !['conditional', 'encounter'].includes(assumptions.uptime_basis)) throw new Error('Firing uptime basis must be conditional or encounter')
  validateFreezeCalibration(assumptions)
  if (assumptions.pack_formation !== undefined && (typeof assumptions.pack_formation !== 'string' || !Object.hasOwn(packFormationLabels, assumptions.pack_formation))) throw new Error('Invalid pack formation')
  if (assumptions.pack_radius_metres !== undefined && (typeof assumptions.pack_radius_metres !== 'number' || !Number.isFinite(assumptions.pack_radius_metres) || assumptions.pack_radius_metres <= 0)) throw new Error('Pack radius must be positive')
  if (assumptions.unknown_pack_coverage !== undefined && !['primary', 'all'].includes(assumptions.unknown_pack_coverage)) throw new Error('Unknown pack coverage must be primary or all')
  if (assumptions.pierce_followthrough !== undefined && typeof assumptions.pierce_followthrough !== 'boolean') throw new Error('Pierce follow-through must be a boolean')
  for (const type of ['cold', 'fire', 'lightning', 'chaos'] as const) {
    const resistance = assumptions[`enemy_${type}_resistance`]
    if (resistance !== undefined && (!Number.isFinite(resistance) || resistance < -100 || resistance > 100)) throw new Error(`Enemy ${type[0].toUpperCase()}${type.slice(1)} resistance must be between -100 and 100`)
  }
  if (assumptions.enemy_armour !== undefined && (!Number.isFinite(assumptions.enemy_armour) || assumptions.enemy_armour < 0)) throw new Error('Enemy armour must be nonnegative')
  if (assumptions.enemy_level !== undefined) campaignTarget(assumptions.enemy_level)
  const addedAttackCold: HitRange = assumptions.added_attack_cold === undefined ? [0, 0] : assumptions.added_attack_cold
  if (!Array.isArray(addedAttackCold) || addedAttackCold.length !== 2 || [...addedAttackCold].some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0) || addedAttackCold[0] > addedAttackCold[1]) {
    throw new Error('Added attack Cold damage must be a nonnegative [min, max] range')
  }
  const sceptreMods = validateSceptreMods(assumptions.sceptre_mods)
  const ascendancy = validateAscendancy(assumptions.ascendancy)
  const mapMods = normalizeMapModifiers(assumptions.map_mods)
  const resolvedAscendancy = resolveAscendancy(ascendancy)
  const sceptreDamagePercent = sceptreMods?.ally_damage_percent ?? 0
  const ascendancyDamagePercent = resolvedAscendancy?.minionDamagePercent ?? 0
  const totalIncreasedDamagePercent = combineIncreasedDamagePercent(sceptreMods, ascendancy)
  const unholyMightTrace: UnholyMightTrace | undefined = resolvedAscendancy && resolvedAscendancy.unholyMightGainFraction > 0
    ? {
        label: `Lich: Necromantic Conduit (${lichNodes.necromantic_conduit.nodeId}) — Unholy Might +${formatAscPercent(resolvedAscendancy.unholyMightGainFraction)}% Damage gained as Extra Chaos`,
        gainFraction: resolvedAscendancy.unholyMightGainFraction,
        basePercent: resolvedAscendancy.unholyMightBasePercent,
        magnitudePercent: resolvedAscendancy.unholyMightMagnitudePercent,
        uptime: resolvedAscendancy.unholyMightUptime,
        maxMana: resolvedAscendancy.maxMana,
        blackenedHeartActive: resolvedAscendancy.class === 'lich' && (resolvedAscendancy.config as LichAscendancyOverrides).blackened_heart === true,
      }
    : undefined
  const allyDamageFactor = totalIncreasedDamagePercent > 0 ? 1 + totalIncreasedDamagePercent / 100 : 1
  const increasedDamageLabel = sceptreDamagePercent > 0 && ascendancyDamagePercent > 0
    ? `Increased Damage (sceptre + ${infernalistNodes.minion_damage_node.traceLabel})`
    : ascendancyDamagePercent > 0
      ? infernalistNodes.minion_damage_node.traceLabel
      : 'Sceptre increased Damage'
  const increasedDamageTrace: IncreasedDamageTrace | undefined = totalIncreasedDamagePercent > 0
    ? {
        sceptrePercent: sceptreDamagePercent,
        ascendancyPercent: ascendancyDamagePercent,
        totalPercent: totalIncreasedDamagePercent,
        ...(ascendancyDamagePercent > 0 ? { ascendancyLabel: infernalistNodes.minion_damage_node.traceLabel } : {}),
      }
    : undefined
  const smPhys: HitRange = sceptreMods?.ally_added_attack_physical ?? [0, 0]
  const smFire: HitRange = sceptreMods?.ally_added_attack_fire ?? [0, 0]
  const smCold: HitRange = sceptreMods?.ally_added_attack_cold ?? [0, 0]
  const smLtng: HitRange = sceptreMods?.ally_added_attack_lightning ?? [0, 0]
  const smAddedMap: Partial<Record<'physical' | 'fire' | 'cold' | 'lightning', HitRange>> | undefined = (smPhys[1] > 0 || smFire[1] > 0 || smCold[1] > 0 || smLtng[1] > 0)
    ? {
      ...(smPhys[1] > 0 ? { physical: [...smPhys] as HitRange } : {}),
      ...(smFire[1] > 0 ? { fire: [...smFire] as HitRange } : {}),
      ...(smCold[1] > 0 ? { cold: [...smCold] as HitRange } : {}),
      ...(smLtng[1] > 0 ? { lightning: [...smLtng] as HitRange } : {}),
    }
    : undefined
  const sumRange = (a: HitRange, b: HitRange): HitRange => [a[0] + b[0], a[1] + b[1]]
  const scaleRange = (range: HitRange, mult: number): HitRange => [range[0] * mult, range[1] * mult]
  const targets = assumptions.pack_targets
  if (targets === undefined) throw new Error('Pack targets must be a positive integer')
  const shock = armyShockMultiplier(units, assumptions, supportProfiles)
  const appliedArmourBreakUptime = armourBreakUptimeOverride !== undefined
    ? ((assumptions.enemy_armour ?? 0) > 0 ? armourBreakUptimeOverride : 0)
    : ((assumptions.enemy_armour ?? 0) > 0 && assumptions.armour_break_uptime !== 0 && unitsMayBreakArmour(units, supportProfiles)
        ? (() => {
            const ab = calculateArmyArmourBreak(units, mageLevel, assumptions, supportProfiles)
            return ab.active ? ab.uptime : 0
          })()
        : 0)
  const hits: HitComponent[] = []
  for (const unit of units) {
    normalizeMinionPresence(unit.presence)
    const actors = minionActorCount(unit)
    if (unit.count === 0) continue
    const profile = unit.damage_profile ?? ''
    const supports = unit.supports ?? supportProfiles[profile]
    if (!Array.isArray(supports)) throw new Error(`Missing support profile for ${unit.name}`)
    const normalizedSupports = supports.map(normalizeSupportName)
    assertNoDuplicateSupportFamilies(normalizedSupports)
    if (supports.includes('Loyalty') && !companionProfiles.includes(profile)) throw new Error('Loyalty requires a companion profile')
    if ((supports.includes('Feeding Frenzy I') || supports.includes('Feeding Frenzy II')) && profile === 'ravenous_swarm') throw new Error('Feeding Frenzy requires a damageable minion profile')
    if (supports.includes('Heavy Swing') && !Object.hasOwn(meleeProfiles, profile)) throw new Error('Heavy Swing requires a melee attack profile')
    const rageSpec = rageSupportSpec(supports)
    if (rageSpec && !Object.hasOwn(meleeProfiles, profile)) throw new Error(`${rageSpec.label} requires a melee attack profile`)
    if (supports.includes('Muster') && nonUndeadProfiles.includes(profile)) throw new Error('Muster requires an undead minion profile')
    if (supports.includes('Muster') && unit.damage_multiplier === undefined) throw new Error('Muster requires a resolved scenario multiplier')
    const multiplier = unit.damage_multiplier ?? 1
    if (!Number.isFinite(multiplier) || multiplier <= 0) throw new Error('Damage multiplier must be positive')
    const quality = unit.quality ?? (unit.spectre ? spectreQuality : mageQuality)
    if (!Number.isFinite(quality) || quality < 0) throw new Error('Minion quality must be a nonnegative percentage')
    if (unit.poison !== undefined) validatePoisonInput(unit.poison)
    // A zero chance keeps the component identical to a profile without Poison.
    const poison: HitPoison | undefined = unit.poison?.chance ? (() => {
      const hasEscalatingPoison = normalizedSupports.includes('Escalating Poison')
      const deadlyPoisonMag = normalizedSupports.includes('Deadly Poison II')
        ? supportValues.deadlyPoisonIIPoisonMagnitude
        : normalizedSupports.includes('Deadly Poison I')
          ? supportValues.deadlyPoisonIPoisonMagnitude
          : 1
      const swiftAfflictionMag = normalizedSupports.includes('Swift Affliction I') || normalizedSupports.includes('Swift Affliction II')
        ? supportValues.swiftAfflictionPoisonMagnitude
        : 1
      const swiftAfflictionDuration = normalizedSupports.includes('Swift Affliction II')
        ? supportValues.swiftAfflictionIIDuration
        : normalizedSupports.includes('Swift Affliction I')
          ? supportValues.swiftAfflictionIDuration
          : 1
      const durationFactor = (hasEscalatingPoison ? supportValues.escalatingPoisonDuration : 1) * swiftAfflictionDuration
      const maxStacks = poisonMaxStacks + (hasEscalatingPoison ? supportValues.escalatingPoisonExtraStacks : 0)
      return {
        chance: unit.poison.chance,
        duration: (unit.poison.duration ?? poisonBaseDuration) * durationFactor,
        perSecond: poisonDamagePerSecond * (unit.poison.magnitude ?? 1) * deadlyPoisonMag * swiftAfflictionMag,
        mitigation: (1 - (assumptions.enemy_chaos_resistance ?? 0) / 100) * shock,
        ...(maxStacks !== poisonMaxStacks ? { maxStacks } : {}),
        packCapacity: targets * maxStacks,
      }
    })() : undefined
    if (hasNoModeledHits(profile)) {
      if (supports.some(name => !noHitProfiles[profile].has(name))) throw new Error(`Support is not legal on ${unit.name}`)
      effectiveGemLevelWithSupports(unit.effective_level ?? NaN, supports)
      continue
    }
    const uptime = minionFiringUptime(profile, assumptions, unit.presence)
    const timing = minionActionTiming(profile, supports, sceptreMods)
    const effectiveHitRatePerActor = timing.rate * uptime
    const rate = effectiveHitRatePerActor * actors
    const rageRamp = rageSpec
      ? computeRageRamp({
          ragePerHit: rageSpec.ragePerHit,
          maxRage: rageSpec.maxRage,
          effectiveHitRatePerActor,
          horizonSeconds,
          mode: rageMode,
        })
      : null
    const rageFactor = rageRamp ? rageRamp.damageMultiplier : 1
    const elementalPenetration = supports.includes('Elemental Penetration') ? supportValues.elementalPenetrationPercent : 0
    let gemLevel: number | null = null
    let baseGemLevel: number | null = null
    const masteryActive = hasMinionMastery(supports)
    const actorFor = (gem: number) => {
      baseGemLevel = gem
      gemLevel = effectiveGemLevelWithSupports(gem, supports)
      return actorLevel(gemLevel)
    }
    const add = (component: string, parts: TypedHit, critChance: number, spell: boolean, packTargets: number, qualityMultiplier = 1, freezeMultiplier = 1, delivery: { packOnly?: boolean; damage?: number; radius?: number; addedAttackScale?: number } = {}) => {
      const supported = supportedHit(parts, supports, spell, trace, unholyMightTrace)
      const scale = (hit: TypedHit, factor: number) => mapHit(hit, (_, value) => value * factor)
      // ponytail: preserve fractional support endpoints; full game rounding needs a wider snapshot audit.
      const baseFactor = supported.damage * rageFactor
      const totalFactor = allyDamageFactor === 1
        ? baseFactor * multiplier * qualityMultiplier * (delivery.damage ?? 1) * (unit.spectre ? 1 + quality / 100 : 1)
        : baseFactor * allyDamageFactor * multiplier * qualityMultiplier * (delivery.damage ?? 1) * (unit.spectre ? 1 + quality / 100 : 1)
      const raw = scale(supported.hit, totalFactor)
      const critMultiplier = effectiveMapCritMultiplier(2, mapMods) // +100% base crit damage: monster + player-minion intrinsic constants, scaled by Reduced Extra Crit Damage map mod.
      const critical = scale(raw, critMultiplier)
      const chance = supports.includes('Controlled Destruction') ? 0 : critChance
      const mitigation = {} as HitTrace['mitigation']
      const appliedMasteryBonus = masteryActive && gemLevel !== null && baseGemLevel !== null ? gemLevel - baseGemLevel : undefined
      hits.push({ unit: unit.name, component, packTargets, freezeMultiplier, ...(delivery.packOnly ? { packOnly: true } : {}), ...(delivery.radius === undefined ? {} : { impactRadiusMetres: delivery.radius }), ...(poison ? { poison } : {}), ...(rageRamp && !rageRamp.steadyState ? { rageRamp } : {}),
        nonCritical: { raw, mitigated: mitigateHit(raw, assumptions, shock, trace ? record => { mitigation.nonCritical = record } : undefined, appliedArmourBreakUptime, elementalPenetration), rate: rate * (1 - chance) },
        critical: { raw: critical, mitigated: mitigateHit(critical, assumptions, shock, trace ? record => { mitigation.critical = record } : undefined, appliedArmourBreakUptime, elementalPenetration), rate: rate * chance },
        ...(trace ? { trace: { profile, gemLevel, ...(masteryActive ? { baseGemLevel, minionMasteryLevelBonus: appliedMasteryBonus } : {}), base: structuredClone(parts), ...(!spell && smAddedMap ? { sceptreAddedAttack: structuredClone(smAddedMap), ...(delivery.addedAttackScale !== undefined && delivery.addedAttackScale !== 1 ? { sceptreAddedAttackScale: delivery.addedAttackScale } : {}) } : {}), supportSteps: supported.steps, ...(unholyMightTrace ? { unholyMight: unholyMightTrace } : {}), ...(rageRamp && rageSpec ? { rage: { label: rageSpec.label, ...rageRamp } } : {}), ...(increasedDamageTrace ? { increasedDamage: increasedDamageTrace } : {}), baseCritChance: critChance, critChance: chance, critMultiplier, mitigation,
          factors: [...supported.factors, ...(rageRamp && rageSpec ? [{ label: rageSpec.label, value: rageRamp.damageMultiplier }] : []), ...(allyDamageFactor === 1 ? [] : [{ label: increasedDamageLabel, value: allyDamageFactor }]), ...(multiplier === 1 ? [] : [{ label: supports.includes('Muster') ? 'Muster' : 'Damage multiplier', value: multiplier }]),
            ...(qualityMultiplier === 1 ? [] : [{ label: 'Gem quality', value: qualityMultiplier }]), ...(delivery.damage === undefined ? [] : [{ label: 'After Pierce', value: delivery.damage }]),
            ...(unit.spectre && quality ? [{ label: 'Bind Spectre quality', value: 1 + quality / 100 }] : [])],
          timing: { baseInterval: timing.baseInterval, ...(timing.cooldown === undefined ? {} : { attackTime: timing.attackTime, cooldown: timing.cooldown, cadence: timing.cadence }), speedFactors: timing.speedFactors, ...(timing.increasedSpeed ? { increasedSpeed: timing.increasedSpeed } : {}), actionsPerSecond: timing.rate, uptime, uptimeScope: firingUptimeScope(profile), actors } } } : {}),
      })
    }
    const parts = (physical: HitRange = [0, 0], cold: HitRange = [0, 0], fire: HitRange = [0, 0], lightning: HitRange = [0, 0]): TypedHit => ({ physical, cold, fire, lightning })
    // ponytail: one hit per component per enemy; measured overlap can replace this cap.
    if (['mage_current', 'mage_boss', 'mage_clear'].includes(profile)) {
      const actor = actorFor(unit.effective_level ?? mageLevel)
      const qualityMultiplier = 1 + quality / 100
      const primary = hasMultishotSupport(supports) ? Math.min(1 + supportValues.multishotProjectiles, targets) : 1
      const projectile = parts(undefined, spellHit(actor, 1.05, 0.25, 0.0345))
      add('Ice Shard projectile', projectile, .11, true, primary, qualityMultiplier, 2)
      const pierceDamage = pierceAfterDamage(supports)
      if (assumptions.pierce_followthrough && pierceDamage !== null && targets > primary) {
        add('Ice Shard after Pierce', projectile, .11, true, Math.min(primary, targets - primary), qualityMultiplier, 2, { packOnly: true, damage: pierceDamage })
      }
      const coverage = areaCoverage(profile, unit, supports, assumptions)
      add('Ice Shard explosion', parts(undefined, spellHit(actor, 0.85, 0.25, 0.0345)), .23, true, coverage.targets, qualityMultiplier, 2, { radius: coverage.radius })
    } else if (profile === 'storm_mage') {
      const actor = actorFor(unit.effective_level ?? NaN)
      if (supports.some(s => isMultishotSupport(s) || isPierceSupport(s) || isMagnifiedAreaSupport(s))) throw new Error('Projectile/area support is outside the base Arc profile')
      const { radius, unknown } = packCoverageInputs(assumptions)
      // A disk diameter within chain reach guarantees eligible jumps; wider layouts use a declared bound.
      const chainTargets = radius !== undefined && radius * 2 <= 3.5 || unknown === 'all' ? Math.min(targets, 3) : 1
      add('Arc', parts(undefined, undefined, undefined, spellHit(actor, 1.2, .25, .038, .1, 1.9)), .09, true, chainTargets)
    } else if (profile === 'frost_wraith' || profile === 'lightning_wraith') {
      const actor = actorFor(unit.effective_level ?? assumptions.spectre_effective_level)
      const lightning = profile === 'lightning_wraith'
      const hit = spellHit(actor, lightning ? 5 : 2.8, .1, .0175, lightning ? .5 : .8, lightning ? 1.5 : 1.2).map(value => value * spectreSpellMultiplier) as HitRange
      const coverage = areaCoverage(profile, unit, supports, assumptions)
      add(lightning ? 'Lightning spell' : 'Frost explosion', lightning ? parts(undefined, undefined, undefined, hit) : parts(undefined, hit), lightning ? .06 : .07, true, lightning ? Math.min(coverage.targets, 11) : coverage.targets, 1, 1, { radius: lightning ? undefined : coverage.radius })
    } else if (profile === 'powered_zealot') {
      // Model convention (REFERENCES.md, pos-t206.1): wandering Spark projectile hits per target and AI rotation are unmodeled,
      // so Multishot I/II and Pierce I/II stay excluded. Spark has no Area tag for Magnified Area I/II.
      if (supports.some(s => isMultishotSupport(s) || isPierceSupport(s) || isMagnifiedAreaSupport(s))) throw new Error('Projectile or area support is outside the Powered Zealot single-Spark profile')
      const actor = actorFor(unit.effective_level ?? assumptions.spectre_effective_level)
      const hit = spellHit(actor, 2.85, .1, .0175, .5, 1.5).map(value => value * spectreSpellMultiplier) as HitRange
      add('Spark (1 hit/cast estimate)', parts(undefined, undefined, undefined, hit), .07, true, 1)
    } else if (profile === 'unearthed_runecaster') {
      // Basic Spell (MPSMercurialCasterEnrage) is a straight-line Spell Projectile Hit with no Area tag.
      // Rune Blast (6 s cooldown Fire AoE + Ignite) and AI skill rotation are unsourced and unscored (REFERENCES.md, pos-t206.6).
      if (supports.some(isMagnifiedAreaSupport)) throw new Error('Area support is outside the Unearthed Runecaster Basic Spell profile')
      const actor = actorFor(unit.effective_level ?? assumptions.spectre_effective_level)
      const half = spellHit(actor, 2.5, .1, .0175, .4, .6).map(value => value * spectreSpellMultiplier) as HitRange
      const spell = parts(undefined, [...half], [...half])
      const primary = hasMultishotSupport(supports) ? Math.min(1 + supportValues.multishotProjectiles, targets) : 1
      add('Basic Spell (Rune Blast unscored)', spell, .05, true, primary)
      const pierceDamage = pierceAfterDamage(supports)
      if (assumptions.pierce_followthrough && pierceDamage !== null && targets > primary) {
        add('Basic Spell after Pierce', spell, .05, true, Math.min(primary, targets - primary), 1, 1, { packOnly: true, damage: pierceDamage })
      }
    } else if (profile === 'vaal_guard' || plagueBringerProfiles.includes(profile) || profile === 'faridun_impaler' || profile === 'forgotten_stag') {
      // Spectre attacks: legacy added_attack_cold stays unapplied, while sceptre Allies in Presence added Attack damage
      // applies directly without multiplying by the pre-1.0 Spectre base-attack fixup ratio (REFERENCES.md, pos-mo8j).
      // Model convention (REFERENCES.md, pos-t206, pos-t206.2, pos-t206.4, pos-t206.5, pos-ov8m & pos-5s5p.7.1): Vaal Guard allows Multishot I and II using its 2 s cooldown
      // cadence and distinct pack targets only (single-target grenade overlap is unmodeled). Pierce I and II stay excluded by model convention
      // because Explosive Grenade is a bouncing detonated area grenade with no modeled direct-hit projectile. Gargantuan Wasp,
      // Plague Harvester, Faridun Impaler and Forgotten Stag Basic Attack have no projectile or area hit for Multishot I/II, Pierce I/II or Magnified Area I/II.
      const isMeleeSpectre = plagueBringerProfiles.includes(profile) || profile === 'faridun_impaler' || profile === 'forgotten_stag'
      if (supports.some(isPierceSupport) || isMeleeSpectre && supports.some(s => isMultishotSupport(s) || isMagnifiedAreaSupport(s))) throw new Error('Projectile or area support is outside the Spectre attack profile')
      const actor = actorFor(unit.effective_level ?? assumptions.spectre_effective_level)
      if (plagueBringerProfiles.includes(profile)) {
        const baseHit = spectreAttackHit(actor, 2, .2)
        add('Combo attack as one hit', parts(smAddedMap ? sumRange(baseHit, smPhys) : baseHit, [...smCold], [...smFire], [...smLtng]), .05, false, 1)
      } else if (profile === 'faridun_impaler') {
        const baseHit = spectreAttackHit(actor, 1.5, .2)
        add('Basic Attack (10 skills + Bleed unscored)', parts(smAddedMap ? sumRange(baseHit, smPhys) : baseHit, [...smCold], [...smFire], [...smLtng]), .05, false, 1)
      } else if (profile === 'forgotten_stag') {
        const baseHit = spectreAttackHit(actor, 2.25, .2)
        add('Basic Attack (Corrupted Blood and skills unscored)', parts(smAddedMap ? sumRange(baseHit, smPhys) : baseHit, [...smCold], [...smFire], [...smLtng]), .05, false, 1)
      } else {
        // Explosive Grenade: baseMultiplier 4.4 and 20% Physical converted to Fire (spectre.lua#L3991-L4039, CalcOffence.lua#L4305).
        const grenade = spectreAttackHit(actor, 1, .2).map(value => value * 4.4) as HitRange
        const grenadePhys = smAddedMap ? sumRange(grenade, scaleRange(smPhys, 4.4)) : grenade
        const coverage = areaCoverage(profile, unit, supports, assumptions)
        add('Explosive Grenade', parts(
          grenadePhys.map(value => value * .8) as HitRange,
          smAddedMap ? scaleRange(smCold, 4.4) : undefined,
          smAddedMap ? sumRange(grenadePhys.map(value => value * .2) as HitRange, scaleRange(smFire, 4.4)) : grenadePhys.map(value => value * .2) as HitRange,
          smAddedMap ? scaleRange(smLtng, 4.4) : undefined,
        ), .05, false, coverage.targets, 1, 1, { radius: coverage.radius, addedAttackScale: 4.4 })
      }
    } else if (profile === 'sniper') {
      const actor = actorFor(unit.effective_level ?? NaN)
      const base = Math.floor(allyDamage[actor]) * 1.15
      const sniperPhys: HitRange = [Math.floor(base * .7), Math.floor(base * 1.3)]
      const attack = parts(smAddedMap ? sumRange(sniperPhys, smPhys) : sniperPhys, smAddedMap ? sumRange(addedAttackCold, smCold) : [...addedAttackCold], [...smFire], [...smLtng])
      const primary = hasMultishotSupport(supports) ? Math.min(1 + supportValues.multishotProjectiles, targets) : 1
      add('Automatic attack', attack, .05, false, primary, 1 + quality / 100)
      const pierceDamage = pierceAfterDamage(supports)
      if (assumptions.pierce_followthrough && pierceDamage !== null && targets > primary) {
        add('Arrow after Pierce', attack, .05, false, Math.min(primary, targets - primary), 1 + quality / 100, 1, { packOnly: true, damage: pierceDamage })
      }
    } else if (Object.hasOwn(meleeProfiles, profile) || profile === 'arsonist') {
      const melee = meleeProfiles[profile]
      const actor = actorFor(unit.effective_level ?? (profile === 'warrior' ? assumptions.warrior_effective_level : profile === 'arsonist' ? assumptions.arsonist_effective_level : NaN))
      const base = Math.floor(allyDamage[actor]) * (melee?.damage ?? .7)
      const spread = melee?.spread ?? .3
      const physical: HitRange = [Math.floor(base * (1 - spread)), Math.floor(base * (1 + spread))]
      if (melee && (hasMultishotSupport(supports) || profile === 'ravenous_swarm' && supports.some(isPierceSupport))) throw new Error('Projectile support on a melee profile')
      // Neutral [0, 0] added attack Cold by default unless added_attack_cold or sceptre_mods is supplied.
      const totalPhys = smAddedMap ? sumRange(physical, smPhys) : physical
      const combinedCold = smAddedMap ? sumRange(addedAttackCold, smCold) : [...addedAttackCold] as HitRange
      const attack = melee
        ? parts(totalPhys, combinedCold, [...smFire], [...smLtng])
        : parts(totalPhys.map(value => value * .3) as HitRange, combinedCold, smAddedMap ? sumRange(totalPhys.map(value => value * .7) as HitRange, smFire) : totalPhys.map(value => value * .7) as HitRange, [...smLtng])
      const coverage = melee && profile !== 'ravenous_swarm' ? { targets: 1, radius: undefined } : areaCoverage(profile, unit, supports, assumptions)
      add('Automatic attack', attack, .05, false, coverage.targets, 1, 1, { radius: coverage.radius })
    } else throw new Error(`Missing damage profile for ${unit.name}`)
  }
  return hits
}

// Uncapped Poison DPS and expected simultaneous Poisons, summed over applications.
export interface PoisonLoad { damage: number; stacks: number }
export interface PoisonTotals { singleTarget: PoisonLoad; multipleMobs: PoisonLoad; capacity: { singleTarget: number; multipleMobs: number } }
export interface CombinedPoison {
  totals: PoisonTotals
  scaleFor: (maxStacks: number, key: 'singleTarget' | 'multipleMobs') => number
}
// PoB2 CalcOffence.lua#L5240-L5400 with the 50% roll: stacks = applications/s × duration, DPS = min(stacks, cap) × per-Poison DPS.
// Sources sharing a stack cap mix by application rate (REFERENCES.md#poison).
// When multiple sources carry different stack caps (e.g. one unit with Escalating Poison cap 2 and another at cap 1),
// each cap group is bounded by its own cap before combining under the maximum active cap (single-source collapses to min(stacks, cap)).
export const cappedPoison = (load: PoisonLoad, capacity: number) => load.stacks > capacity ? load.damage * capacity / load.stacks : load.damage
export function poisonDps(totals: PoisonTotals) {
  const singleTarget = cappedPoison(totals.singleTarget, totals.capacity.singleTarget), multipleMobs = cappedPoison(totals.multipleMobs, totals.capacity.multipleMobs)
  return { singleTarget, multipleMobs, averageDps: (singleTarget + multipleMobs) / 2 }
}
export function combinePoisonSources(sources: readonly PoisonTotals[]): CombinedPoison | null {
  if (!sources.length) return null
  const buckets = new Map<number, { capSt: number; capMm: number; singleTarget: PoisonLoad; multipleMobs: PoisonLoad }>()
  let packTargets: number | undefined
  let maxCapSt = 0
  let maxCapMm = 0
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i]
    const capSt = src.capacity.singleTarget
    const capMm = src.capacity.multipleMobs
    const targets = capMm / capSt
    if (packTargets !== undefined && Math.abs(packTargets - targets) > 1e-9) {
      throw new Error('Poison components must share one pack capacity')
    }
    packTargets = targets
    if (capSt > maxCapSt) maxCapSt = capSt
    if (capMm > maxCapMm) maxCapMm = capMm
    let bucket = buckets.get(capSt)
    if (!bucket) {
      bucket = { capSt, capMm, singleTarget: { damage: 0, stacks: 0 }, multipleMobs: { damage: 0, stacks: 0 } }
      buckets.set(capSt, bucket)
    }
    bucket.singleTarget.damage += src.singleTarget.damage
    bucket.singleTarget.stacks += src.singleTarget.stacks
    bucket.multipleMobs.damage += src.multipleMobs.damage
    bucket.multipleMobs.stacks += src.multipleMobs.stacks
  }
  if (buckets.size === 1) {
    const only = buckets.values().next().value!
    const totals: PoisonTotals = {
      singleTarget: only.singleTarget,
      multipleMobs: only.multipleMobs,
      capacity: { singleTarget: only.capSt, multipleMobs: only.capMm },
    }
    const stScale = totals.singleTarget.stacks > totals.capacity.singleTarget ? totals.capacity.singleTarget / totals.singleTarget.stacks : 1
    const mmScale = totals.multipleMobs.stacks > totals.capacity.multipleMobs ? totals.capacity.multipleMobs / totals.multipleMobs.stacks : 1
    return {
      totals,
      scaleFor: (_cap, key) => key === 'singleTarget' ? stScale : mmScale,
    }
  }
  const combinedSt: PoisonLoad = { damage: 0, stacks: 0 }
  const combinedMm: PoisonLoad = { damage: 0, stacks: 0 }
  const bucketScalesSt = new Map<number, number>()
  const bucketScalesMm = new Map<number, number>()
  for (const [capSt, bucket] of buckets) {
    const bScaleSt = bucket.singleTarget.stacks > bucket.capSt ? bucket.capSt / bucket.singleTarget.stacks : 1
    const bScaleMm = bucket.multipleMobs.stacks > bucket.capMm ? bucket.capMm / bucket.multipleMobs.stacks : 1
    bucketScalesSt.set(capSt, bScaleSt)
    bucketScalesMm.set(capSt, bScaleMm)
    combinedSt.damage += bucket.singleTarget.damage * bScaleSt
    combinedSt.stacks += bucket.singleTarget.stacks * bScaleSt
    combinedMm.damage += bucket.multipleMobs.damage * bScaleMm
    combinedMm.stacks += bucket.multipleMobs.stacks * bScaleMm
  }
  const finalScaleSt = combinedSt.stacks > maxCapSt ? maxCapSt / combinedSt.stacks : 1
  const finalScaleMm = combinedMm.stacks > maxCapMm ? maxCapMm / combinedMm.stacks : 1
  return {
    totals: {
      singleTarget: combinedSt,
      multipleMobs: combinedMm,
      capacity: { singleTarget: maxCapSt, multipleMobs: maxCapMm },
    },
    scaleFor: (cap, key) => (key === 'singleTarget'
      ? (bucketScalesSt.get(cap) ?? 1) * finalScaleSt
      : (bucketScalesMm.get(cap) ?? 1) * finalScaleMm),
  }
}

// Poison scales from pre-mitigation Physical + Chaos hits (Data.lua#L453-L459), weighting crit and noncrit by their rates.
// Single target: one Poison target and only components that reach it. Pack: up to packCapacity Poisons, spread evenly.
export function summarizePoison(hits: HitComponent[], basis: 'raw' | 'mitigated' = 'mitigated'): PoisonTotals | null {
  const byCap = new Map<number, PoisonTotals>()
  for (const hit of hits) {
    if (!hit.poison) continue
    const maxStacks = hit.poison.maxStacks ?? poisonMaxStacks
    let entry = byCap.get(maxStacks)
    if (!entry) {
      entry = {
        singleTarget: { damage: 0, stacks: 0 },
        multipleMobs: { damage: 0, stacks: 0 },
        capacity: { singleTarget: maxStacks, multipleMobs: hit.poison.packCapacity },
      }
      byCap.set(maxStacks, entry)
    } else if (entry.capacity.multipleMobs !== hit.poison.packCapacity) {
      throw new Error('Poison components must share one pack capacity')
    }
    const { chance, duration, perSecond, mitigation } = hit.poison
    for (const pass of [hit.nonCritical, hit.critical]) {
      const base = (pass.raw.physical[0] + pass.raw.physical[1]) / 2 + (pass.raw.chaos ? (pass.raw.chaos[0] + pass.raw.chaos[1]) / 2 : 0)
      // Elemental-only or zero-magnitude passes inflict no Poison, so they add no stacks to the shared cap.
      if (base <= 0 || perSecond <= 0) continue
      const stacks = pass.rate * chance * duration
      const damage = stacks * perSecond * base * (basis === 'mitigated' ? mitigation : 1)
      if (!hit.packOnly) { entry.singleTarget.stacks += stacks; entry.singleTarget.damage += damage }
      entry.multipleMobs.stacks += stacks * hit.packTargets; entry.multipleMobs.damage += damage * hit.packTargets
    }
  }
  if (!byCap.size) return null
  if (byCap.size === 1) return byCap.values().next().value!
  return combinePoisonSources([...byCap.values()])!.totals
}

function directHitDps(hits: HitComponent[], basis: 'raw' | 'mitigated', freezeOnly: boolean) {
  let singleTarget = 0, multipleMobs = 0
  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i]
    const nc = hit.nonCritical[basis]
    const cr = hit.critical[basis]
    let dps: number
    if (freezeOnly) {
      dps = ((nc.cold[0] + nc.cold[1]) / 2) * hit.nonCritical.rate * hit.freezeMultiplier
        + ((cr.cold[0] + cr.cold[1]) / 2) * hit.critical.rate * hit.freezeMultiplier
    } else {
      const ncAvg = (nc.physical[0] + nc.physical[1]) / 2
        + (nc.cold[0] + nc.cold[1]) / 2
        + (nc.fire[0] + nc.fire[1]) / 2
        + (nc.lightning[0] + nc.lightning[1]) / 2
        + (nc.chaos !== undefined ? (nc.chaos[0] + nc.chaos[1]) / 2 : 0)
      const crAvg = (cr.physical[0] + cr.physical[1]) / 2
        + (cr.cold[0] + cr.cold[1]) / 2
        + (cr.fire[0] + cr.fire[1]) / 2
        + (cr.lightning[0] + cr.lightning[1]) / 2
        + (cr.chaos !== undefined ? (cr.chaos[0] + cr.chaos[1]) / 2 : 0)
      dps = ncAvg * hit.nonCritical.rate + crAvg * hit.critical.rate
    }
    if (!hit.packOnly) singleTarget += dps
    multipleMobs += dps * hit.packTargets
  }
  return { singleTarget, multipleMobs }
}

// Poison is Chaos damage over time, so it adds to DPS and never to Freeze pressure.
export function summarizeArmyHits(hits: HitComponent[], basis: 'raw' | 'mitigated' = 'mitigated', freezeOnly = false) {
  let { singleTarget, multipleMobs } = directHitDps(hits, basis, freezeOnly)
  const poison = freezeOnly ? null : summarizePoison(hits, basis)
  if (poison) {
    const dps = poisonDps(poison)
    singleTarget += dps.singleTarget; multipleMobs += dps.multipleMobs
  }
  return { singleTarget, multipleMobs, averageDps: (singleTarget + multipleMobs) / 2 }
}

// Aligned with units, so zero-hit minions still get zero entries. Hits carry only the unit name.
// A shared Poison cap scales every source by its exact bucket+army factor, so per-unit Poison sums to the army total.
export function summarizeHitsByUnit(hits: HitComponent[], units: MinionUnit[], basis: 'raw' | 'mitigated' = 'mitigated', freezeOnly = false) {
  const names = units.filter(unit => unit.count > 0).map(unit => unit.name)
  if (new Set(names).size !== names.length) throw new Error('Per-minion attribution requires distinct minion names')
  if (hits.some(hit => !names.includes(hit.unit))) throw new Error('Hit component belongs to no selected minion')
  const ownByUnit = units.map(unit => unit.count > 0 ? hits.filter(hit => hit.unit === unit.name) : [])
  const poisonByUnit = freezeOnly ? ownByUnit.map(() => null) : ownByUnit.map(own => summarizePoison(own, basis))
  const combined = freezeOnly ? null : combinePoisonSources(poisonByUnit.filter((p): p is PoisonTotals => p !== null))
  return units.map((_unit, index) => {
    const own = ownByUnit[index]
    let { singleTarget, multipleMobs } = directHitDps(own, basis, freezeOnly)
    const poison = poisonByUnit[index]
    if (!poison || !combined) return { singleTarget, multipleMobs, averageDps: (singleTarget + multipleMobs) / 2 }
    const share = {
      singleTarget: poison.singleTarget.damage * combined.scaleFor(poison.capacity.singleTarget, 'singleTarget'),
      multipleMobs: poison.multipleMobs.damage * combined.scaleFor(poison.capacity.singleTarget, 'multipleMobs'),
    }
    singleTarget += share.singleTarget; multipleMobs += share.multipleMobs
    return { singleTarget, multipleMobs, averageDps: (singleTarget + multipleMobs) / 2, poison: { ...share, averageDps: (share.singleTarget + share.multipleMobs) / 2 } }
  })
}

export function calculateArmyDamage(units: MinionUnit[], mageLevel: number, assumptions: DamageAssumptions, supportProfiles: SupportProfiles) {
  return summarizeArmyHits(calculateArmyHits(units, mageLevel, assumptions, supportProfiles))
}

export function hasNativeLightningHit(profile: string) { return profile === 'lightning_wraith' || profile === 'storm_mage' || profile === 'powered_zealot' }

function firesNativeLightning(unit: MinionUnit, assumptions: DamageAssumptions) {
  const profile = unit.damage_profile ?? ''
  return unit.count > 0 && hasNativeLightningHit(profile) && minionFiringUptime(profile, assumptions, unit.presence) > 0
}

// Assumed Shock: 20% more damage taken, scaled by the declared whole-encounter uptime.
export const shockDamageTaken = 0.2
export const shockMultiplierFor = (uptime: number) => 1 + shockDamageTaken * uptime
export function armyShockMultiplier(units: MinionUnit[], assumptions: DamageAssumptions, _supportProfiles: SupportProfiles = {}) {
  return units.some(unit => firesNativeLightning(unit, assumptions)) ? shockMultiplierFor(assumptions.shock_uptime) : 1
}

// True when this unit alone would apply the army's assumed Shock multiplier.
export function unitEnablesShock(unit: MinionUnit, assumptions: DamageAssumptions) {
  return assumptions.shock_uptime > 0 && firesNativeLightning(unit, assumptions)
}

// Armour Break and Fully Broken Armour (REFERENCES.md#armour-break-corrosion-and-armour-demolisher-i-pos-hfgg-checked-2026-12-12
// and REFERENCES.md#derived-armour-break-uptime-from-break-time-pos-vclh-checked-2026-12-13).
// Pinned 1.0.0 dcfa74d1: Misc.lua#L199 BaseBrokenArmourDurationMs = 15000 (15 s on monsters),
// Misc.lua#L170 / CalcPerform.lua#L799-L804 SunderedArmourIncreasedPhysicalDamageTaken = 25 (PhysicalDamageTaken INC 25 on ModFlag.Hit),
// ConfigOptions.lua#L1722 Armour OVERRIDE 0, sup_dex.lua#L1591 Corrosion 30% of Poison damage as Armour Break,
// sup_str.lua#L314 Armour Demolisher I +50% more Armour Break effect, Skills/minion.lua#L1331-L1370 RavenousSwarmAttack Lv 1-40.
export const fullyBrokenArmourDurationSeconds = 15
export const fullyBrokenArmourPhysicalDamageTakenIncrease = 0.25
export const corrosionArmourBreakPercent = 0.3
export const armourDemolisherIMore = 1.5
export const armourDemolisherIIMore = 1.7
export const defaultArmourBreakHorizonSeconds = 15
export const armourBreakHorizonRange = [1, 300] as const
export const ravenousSwarmArmourBreakOnHit = [
  1, 2, 2, 3, 4, 5, 8, 11, 16, 23,
  33, 45, 54, 65, 82, 98, 105, 112, 119, 127,
  135, 144, 154, 164, 174, 185, 197, 210, 223, 238,
  253, 269, 286, 304, 322, 341, 372, 405, 445, 500,
] as const
export type ArmourBreakUptimeSource = 'derived' | 'manual'
export function validateArmourBreakUptime(uptime: number) {
  if (typeof uptime !== 'number' || !Number.isFinite(uptime) || uptime < 0 || uptime > 1) {
    throw new Error('Armour Break uptime must be between 0 and 1')
  }
  return uptime
}
export function validateArmourBreakHorizon(seconds: number) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < armourBreakHorizonRange[0] || seconds > armourBreakHorizonRange[1]) {
    throw new Error(`Armour Break fight horizon must be a finite number from ${armourBreakHorizonRange[0]} to ${armourBreakHorizonRange[1]} seconds`)
  }
  return seconds
}
export function derivedArmourBreakUptime(armourBreakPerSecond: number, enemyArmour: number, horizonSeconds = defaultArmourBreakHorizonSeconds): number {
  const horizon = validateArmourBreakHorizon(horizonSeconds)
  if (!Number.isFinite(enemyArmour) || enemyArmour <= 0 || !Number.isFinite(armourBreakPerSecond) || armourBreakPerSecond <= 0) return 0
  const timeToFullBreakSeconds = enemyArmour / armourBreakPerSecond
  return Math.max(0, 1 - timeToFullBreakSeconds / horizon)
}
export function resolveArmourBreakUptime(
  armourBreakPerSecond: number,
  assumptions: Pick<DamageAssumptions, 'enemy_armour' | 'armour_break_uptime' | 'armour_break_horizon_seconds'>,
): { uptime: number; source: ArmourBreakUptimeSource; horizonSeconds: number; manualUptime: number | null } {
  const horizonSeconds = validateArmourBreakHorizon(assumptions.armour_break_horizon_seconds ?? defaultArmourBreakHorizonSeconds)
  const enemyArmour = assumptions.enemy_armour ?? 0
  if (!Number.isFinite(enemyArmour) || enemyArmour < 0) throw new Error('Enemy armour must be nonnegative')
  if (assumptions.armour_break_uptime !== undefined) {
    const manual = validateArmourBreakUptime(assumptions.armour_break_uptime)
    return {
      uptime: enemyArmour > 0 && armourBreakPerSecond > 0 ? manual : 0,
      source: 'manual',
      horizonSeconds,
      manualUptime: manual,
    }
  }
  return {
    uptime: derivedArmourBreakUptime(armourBreakPerSecond, enemyArmour, horizonSeconds),
    source: 'derived',
    horizonSeconds,
    manualUptime: null,
  }
}

export interface UnitArmourBreak {
  unit: string
  nativeBreakPerSecond: number
  corrosionBreakPerSecond: number
  demolisherMultiplier: number
  armourBreakPerSecond: number
  hasCorrosion: boolean
  hasArmourDemolisher: boolean
  demolisherSupport?: 'Armour Demolisher I' | 'Armour Demolisher II'
}
export interface ArmyArmourBreak {
  armourBreakPerSecond: number
  enemyArmour: number
  timeToFullBreakSeconds: number | null
  uptime: number
  source: ArmourBreakUptimeSource
  horizonSeconds: number
  manualUptime: number | null
  active: boolean
  byUnit: UnitArmourBreak[]
}

function unitsMayBreakArmour(units: readonly MinionUnit[], supportProfiles: SupportProfiles = {}) {
  return units.some(unit => {
    if (unit.count === 0) return false
    const profile = unit.damage_profile ?? ''
    if (profile === 'ravenous_swarm') return true
    if (!unit.poison?.chance) return false
    const supports = unit.supports ?? supportProfiles[profile] ?? []
    return Array.isArray(supports) && supports.includes('Corrosion')
  })
}

export function calculateArmyArmourBreak(units: readonly MinionUnit[], mageLevel: number, assumptions: DamageAssumptions, supportProfiles: SupportProfiles = {}): ArmyArmourBreak {
  const horizonSeconds = validateArmourBreakHorizon(assumptions.armour_break_horizon_seconds ?? defaultArmourBreakHorizonSeconds)
  if (assumptions.armour_break_uptime !== undefined) validateArmourBreakUptime(assumptions.armour_break_uptime)
  if (assumptions.rage_mode !== undefined) validateRageMode(assumptions.rage_mode)
  const enemyArmour = assumptions.enemy_armour ?? 0
  if (!Number.isFinite(enemyArmour) || enemyArmour < 0) throw new Error('Enemy armour must be nonnegative')
  const sceptreMods = validateSceptreMods(assumptions.sceptre_mods)
  validateAscendancy(assumptions.ascendancy)
  normalizeMapModifiers(assumptions.map_mods)
  const unitSupports = units.map(unit => {
    const profile = unit.damage_profile ?? ''
    const supports = unit.supports ?? supportProfiles[profile] ?? []
    const normalized = Array.isArray(supports) ? supports.map(normalizeSupportName) : []
    assertNoDuplicateSupportFamilies(normalized)
    return normalized
  })
  const needsPoison = units.some((unit, i) => unit.count > 0 && unitSupports[i].includes('Corrosion') && Boolean(unit.poison?.chance))
  const singleTargetPoisonByUnit = new Array<number>(units.length).fill(0)
  if (needsPoison) {
    const shock = armyShockMultiplier([...units], assumptions, supportProfiles)
    const unshockedAssumptions: DamageAssumptions = { ...assumptions, shock_uptime: 0, armour_break_uptime: 0 }
    const unitPoisons = units.map(unit => {
      if (unit.count === 0 || !unit.poison?.chance) return null
      const ownHits = calculateArmyHits([unit], mageLevel, unshockedAssumptions, supportProfiles, false, 0)
      return summarizePoison(ownHits, 'mitigated')
    })
    const combined = combinePoisonSources(unitPoisons.filter((p): p is PoisonTotals => p !== null))
    if (combined) {
      for (let i = 0; i < units.length; i++) {
        const p = unitPoisons[i]
        if (p) {
          singleTargetPoisonByUnit[i] = p.singleTarget.damage * shock * combined.scaleFor(p.capacity.singleTarget, 'singleTarget')
        }
      }
    }
  }
  const byUnit: UnitArmourBreak[] = units.map((unit, i) => {
    if (unit.count === 0) {
      return { unit: unit.name, nativeBreakPerSecond: 0, corrosionBreakPerSecond: 0, demolisherMultiplier: 1, armourBreakPerSecond: 0, hasCorrosion: false, hasArmourDemolisher: false }
    }
    const profile = unit.damage_profile ?? ''
    const supports = unitSupports[i]
    const hasCorrosion = supports.includes('Corrosion')
    const demolisherSupport: 'Armour Demolisher I' | 'Armour Demolisher II' | undefined = supports.includes('Armour Demolisher II')
      ? 'Armour Demolisher II'
      : supports.includes('Armour Demolisher I')
        ? 'Armour Demolisher I'
        : undefined
    const hasArmourDemolisher = demolisherSupport !== undefined
    const demolisherMultiplier = demolisherSupport === 'Armour Demolisher II'
      ? armourDemolisherIIMore
      : demolisherSupport === 'Armour Demolisher I'
        ? armourDemolisherIMore
        : 1
    const firingUptime = hasNoModeledHits(profile) ? 0 : minionFiringUptime(profile, assumptions, unit.presence)
    let nativeBreakPerSecond = 0
    if (profile === 'ravenous_swarm' && firingUptime > 0) {
      const level = effectiveGemLevelWithSupports(unit.effective_level ?? NaN, supports)
      const timing = minionActionTiming(profile, supports, sceptreMods)
      const actors = minionActorCount(unit)
      nativeBreakPerSecond = actors * timing.rate * firingUptime * ravenousSwarmArmourBreakOnHit[level - 1]
    }
    const corrosionBreakPerSecond = hasCorrosion && firingUptime > 0 && singleTargetPoisonByUnit[i] > 0
      ? corrosionArmourBreakPercent * singleTargetPoisonByUnit[i]
      : 0
    const armourBreakPerSecond = (nativeBreakPerSecond + corrosionBreakPerSecond) * demolisherMultiplier
    return { unit: unit.name, nativeBreakPerSecond, corrosionBreakPerSecond, demolisherMultiplier, armourBreakPerSecond, hasCorrosion, hasArmourDemolisher, ...(demolisherSupport ? { demolisherSupport } : {}) }
  })
  const armourBreakPerSecond = byUnit.reduce((sum, entry) => sum + entry.armourBreakPerSecond, 0)
  const timeToFullBreakSeconds = enemyArmour > 0 && armourBreakPerSecond > 0 ? enemyArmour / armourBreakPerSecond : null
  const resolved = resolveArmourBreakUptime(armourBreakPerSecond, { ...assumptions, enemy_armour: enemyArmour, armour_break_horizon_seconds: horizonSeconds })
  const active = resolved.uptime > 0 && enemyArmour > 0 && armourBreakPerSecond > 0
  return {
    armourBreakPerSecond,
    enemyArmour,
    timeToFullBreakSeconds,
    uptime: resolved.uptime,
    source: resolved.source,
    horizonSeconds: resolved.horizonSeconds,
    manualUptime: resolved.manualUptime,
    active,
    byUnit,
  }
}

export function armyBreaksArmour(units: readonly MinionUnit[], assumptions: DamageAssumptions, supportProfiles: SupportProfiles = {}, mageLevel = 1) {
  if (assumptions.armour_break_horizon_seconds !== undefined) validateArmourBreakHorizon(assumptions.armour_break_horizon_seconds)
  if (assumptions.armour_break_uptime !== undefined && validateArmourBreakUptime(assumptions.armour_break_uptime) === 0) return false
  if ((assumptions.enemy_armour ?? 0) <= 0) return false
  if (!unitsMayBreakArmour(units, supportProfiles)) return false
  return calculateArmyArmourBreak(units, mageLevel, assumptions, supportProfiles).active
}

export function unitEnablesArmourBreak(unit: MinionUnit, assumptions: DamageAssumptions, supportProfiles: SupportProfiles = {}, mageLevel = 1) {
  return armyBreaksArmour([unit], assumptions, supportProfiles, mageLevel)
}

// Opt-in Skeletal Frost Mage Command: Ice Armour (REFERENCES.md#skeletal-frost-mage-command-ice-armour-poe2-hj86-checked-2026-12-12).
// Pinned 1.0.0 dcfa74d1 minion.lua#L590-L624: rime_damage_taken_+%_final = -40 (40% less Hit damage taken),
// 4 s base duration, 6 s base cooldown (4/6 = 66.7% base recast ceiling), 4.0 m radius, 1 s cast time.
export const iceArmourHitDamageTakenMultiplier = 0.6
export const iceArmourHitDamageReduction = 1 - iceArmourHitDamageTakenMultiplier
export const iceArmourDurationSeconds = 4
export const iceArmourCooldownSeconds = 6
export const iceArmourBaseMaxUptime = iceArmourDurationSeconds / iceArmourCooldownSeconds
export function validateIceArmourUptime(uptime: number) {
  if (typeof uptime !== 'number' || !Number.isFinite(uptime) || uptime < 0 || uptime > 1) {
    throw new Error('Ice Armour uptime must be between 0 and 1')
  }
  return uptime
}
export function iceArmourDamageTakenFactor(uptime: number) {
  validateIceArmourUptime(uptime)
  return 1 - iceArmourHitDamageReduction * uptime
}
export function iceArmourCapacityMultiplier(uptime: number) {
  return 1 / iceArmourDamageTakenFactor(uptime)
}
export function isFrostMageProfile(profile: string) {
  return profile === 'mage_current' || profile === 'mage_boss' || profile === 'mage_clear'
}
function isActiveFrostMage(unit: MinionUnit) {
  const profile = unit.damage_profile ?? ''
  return unit.count > 0 && isFrostMageProfile(profile) && normalizeMinionPresence(unit.presence).acting > 0
}
export function armyHasActiveFrostMage(units: readonly MinionUnit[], assumptions?: Pick<DamageAssumptions, 'ice_armour_uptime'>) {
  if (assumptions?.ice_armour_uptime !== undefined) validateIceArmourUptime(assumptions.ice_armour_uptime)
  return units.some(isActiveFrostMage)
}
export function armyIceArmourDamageTakenFactor(units: readonly MinionUnit[], assumptions: Pick<DamageAssumptions, 'ice_armour_uptime'>) {
  const uptime = validateIceArmourUptime(assumptions.ice_armour_uptime ?? 0)
  return uptime > 0 && armyHasActiveFrostMage(units) ? iceArmourDamageTakenFactor(uptime) : 1
}
export function armyIceArmourMultiplier(units: readonly MinionUnit[], assumptions: Pick<DamageAssumptions, 'ice_armour_uptime'>) {
  return 1 / armyIceArmourDamageTakenFactor(units, assumptions)
}
export function unitEnablesIceArmour(unit: MinionUnit, assumptions: Pick<DamageAssumptions, 'ice_armour_uptime'>) {
  const uptime = validateIceArmourUptime(assumptions.ice_armour_uptime ?? 0)
  return uptime > 0 && isActiveFrostMage(unit)
}

// Pinned 1.0.0 Stoic Sceptre Discipline Total Energy Shield table (dcfa74d1 act_int.lua#L5771-L5790).
// Reserves 0 Spirit natively; + Minion skill levels does not scale Discipline (no SkillType.Minion).
export const disciplineLevelRange = [1, 20] as const
export const disciplineTotalEsTable = [18, 20, 26, 32, 41, 51, 62, 74, 89, 104, 122, 140, 162, 185, 209, 235, 250, 278, 309, 328] as const
export function disciplineExtraShield(level: number) {
  if (!Number.isSafeInteger(level) || level < disciplineLevelRange[0] || level > disciplineLevelRange[1]) {
    throw new Error(`Discipline level must be a whole number from ${disciplineLevelRange[0]} to ${disciplineLevelRange[1]}`)
  }
  return disciplineTotalEsTable[level - 1]
}

export const nativeEsLifeFraction = 0.85
export const nativeEsShieldFraction = 0.15
export const hasNativeEsProfile = (profile: string) => profile === 'storm_mage' || profile === 'cleric'

function unitCapacity(unit: MinionUnit, mageLevel: number, assumptions: DamageAssumptions, supportProfiles: SupportProfiles, extraShield: number, iceArmourFactor: number, trace?: PoolTrace[]) {
  if (!Number.isFinite(extraShield) || extraShield < 0) throw new Error('Extra shield must be a nonnegative finite number')
  const sceptreMods = validateSceptreMods(assumptions.sceptre_mods)
  const ascendancy = validateAscendancy(assumptions.ascendancy)
  const sceptreMinionLifePercent = sceptreMods?.minion_life_percent ?? 0
  const ascendancyMinionLifePercent = resolveAscendancy(ascendancy)?.minionLifePercent ?? 0
  const minionLifePercent = combineIncreasedMinionLifePercent(sceptreMods, ascendancy)
  const lifeInc = 1 + minionLifePercent / 100
  const { present } = normalizeMinionPresence(unit.presence)
  const actors = minionActorCount(unit)
  if (unit.count === 0) return { raw: 0, available: 0 }
  const profile = unit.damage_profile ?? ''
  const mage = isFrostMageProfile(profile)
  const nativeEs = hasNativeEsProfile(profile)
  const lifeMultiplier = mage || nativeEs ? 0.53 : meleeProfiles[profile]?.life ?? ({ frost_wraith: 1.25, lightning_wraith: 1.6, vaal_guard: 1, powered_zealot: 1.15, unearthed_runecaster: 1.3, arsonist: 0.55, sniper: 0.55 } as Record<string, number>)[profile]
  if (typeof lifeMultiplier !== 'number') throw new Error(`Missing durability profile for ${unit.name}`)
  const baseLevel = unit.effective_level ?? (mage ? mageLevel : profile === 'warrior' ? assumptions.warrior_effective_level : profile === 'arsonist' ? assumptions.arsonist_effective_level : spectreProfiles.includes(profile) ? assumptions.spectre_effective_level : NaN)
  actorLevel(baseLevel)
  const supports = unit.supports ?? supportProfiles[profile]
  if (!Array.isArray(supports) || supports.some(name => !modeledSupports.has(name))) throw new Error(`Missing or unsupported capacity support profile for ${unit.name}`)
  assertNoDuplicateSupportFamilies(supports.map(normalizeSupportName))
  if (supports.includes('Loyalty') && !companionProfiles.includes(profile)) throw new Error('Loyalty requires a companion profile')
  if ((supports.includes('Feeding Frenzy I') || supports.includes('Feeding Frenzy II')) && profile === 'ravenous_swarm') throw new Error('Feeding Frenzy requires a damageable minion profile')
  if (hasNoModeledHits(profile) && supports.some(name => !noHitProfiles[profile].has(name))) throw new Error(`Support is not legal on ${unit.name}`)
  if (unit.quality !== undefined && (!Number.isFinite(unit.quality) || unit.quality < 0)) throw new Error('Minion quality must be a nonnegative percentage')
  const masteryActive = hasMinionMastery(supports)
  const level = effectiveGemLevelWithSupports(baseLevel, supports)
  const appliedMasteryBonus = level - baseLevel
  // Native ES converts part of this base pool; adding ES again would double-count it.
  const basePool = Math.floor(allyLife[actorLevel(level)] * lifeMultiplier)
  if (lifeMultiplier === 0) {
    trace?.push({ unit: unit.name, gemLevel: level, ...(masteryActive ? { baseGemLevel: baseLevel, minionMasteryLevelBonus: appliedMasteryBonus } : {}), allyLife: allyLife[actorLevel(level)], lifeMultiplier: 0, basePool: 0, pool: 0, poolRule: 'Untargetable minion (0 defensive capacity)', extraShield: 0, damageTaken: 1, actors, raw: 0, present, available: 0 })
    return { raw: 0, available: 0 }
  }
  const lifeModRule = sceptreMinionLifePercent > 0 && ascendancyMinionLifePercent > 0
    ? `+${modNum(minionLifePercent)}% increased max Life (${modNum(sceptreMinionLifePercent)}% sceptre + ${infernalistNodes.minion_life_node.traceLabel}, additive)`
    : ascendancyMinionLifePercent > 0
      ? infernalistNodes.minion_life_node.traceLabel
      : sceptreMinionLifePercent > 0
        ? `+${modNum(sceptreMinionLifePercent)}% increased max Life (sceptre)`
        : null
  const combineRule = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(', ') || null
  let pool = basePool, poolRule: string | null = null
  if (nativeEs) {
    poolRule = combineRule(
      profile === 'storm_mage' && unit.quality ? `Native ES split 85% Life and 15% ES, ${unit.quality}% quality adds ES` : 'Native ES split 85% Life and 15% ES',
      lifeModRule ? `${lifeModRule} on Life portion` : null,
    )
    // Storm Mage quality adds ES from final Life. Cleric quality has no pool effect.
    // % increased maximum Life scales the 85% Life portion only, leaving native 15% ES unscaled,
    // rounding once over base * 0.85 * (1 + inc) to match PoB CalcPerform.lua.
    const life = minionLifePercent > 0 ? Math.round(basePool * nativeEsLifeFraction * lifeInc) : Math.round(basePool * nativeEsLifeFraction)
    pool = life + (Math.round(basePool * nativeEsShieldFraction) + (profile === 'storm_mage' ? Math.round(life * (unit.quality ?? 0) / 100) : 0))
  } else if (profile === 'hound') {
    poolRule = combineRule(unit.quality ? `${unit.quality}% quality adds Life` : null, lifeModRule)
    pool = minionLifePercent > 0
      ? Math.max(1, Math.round(basePool * lifeInc * (1 + (unit.quality ?? 0) / 100)))
      : Math.max(1, Math.round(basePool * (1 + (unit.quality ?? 0) / 100)))
  } else if (profile === 'wolf_pack' && supports.includes('Loyalty')) {
    poolRule = combineRule('Loyalty 30% less Life', lifeModRule)
    pool = minionLifePercent > 0
      ? Math.max(1, Math.round(basePool * lifeInc * supportValues.loyaltyLife))
      : Math.max(1, Math.round(basePool * supportValues.loyaltyLife))
  } else if (profile === 'rhoa_companion') {
    // Quality (+1% per point) and Loyalty (-30%) are both Life MORE mods. PoB ModDB rounds their product
    // to two decimals before it applies (REFERENCES.md, Rhoa Companion).
    const more = (1 + (unit.quality ?? 0) / 100) * (supports.includes('Loyalty') ? supportValues.loyaltyLife : 1)
    const moreMod = Math.floor(more * 100 + .5) / 100
    poolRule = combineRule(unit.quality ? `${unit.quality}% quality adds Life` : null, supports.includes('Loyalty') ? 'Loyalty 30% less Life' : null, lifeModRule)
    pool = minionLifePercent > 0
      ? Math.max(1, Math.round(basePool * lifeInc * moreMod))
      : Math.max(1, Math.round(basePool * moreMod))
  } else if (minionLifePercent > 0) {
    poolRule = lifeModRule
    pool = Math.max(1, Math.round(basePool * lifeInc))
  }
  const meatShieldSupport: 'Meat Shield I' | 'Meat Shield II' | undefined = supports.includes('Meat Shield II')
    ? 'Meat Shield II'
    : supports.includes('Meat Shield I')
      ? 'Meat Shield I'
      : undefined
  const feedingFrenzySupport: 'Feeding Frenzy I' | 'Feeding Frenzy II' | undefined = supports.includes('Feeding Frenzy II')
    ? 'Feeding Frenzy II'
    : supports.includes('Feeding Frenzy I')
      ? 'Feeding Frenzy I'
      : undefined
  const meatShieldTaken = meatShieldSupport === 'Meat Shield II' ? supportValues.meatShieldIIDamageTaken
    : meatShieldSupport === 'Meat Shield I' ? supportValues.meatShieldIDamageTaken
      : 1
  const feedingFrenzyTaken = feedingFrenzySupport === 'Feeding Frenzy II' ? supportValues.feedingFrenzyIIDamageTaken
    : feedingFrenzySupport === 'Feeding Frenzy I' ? supportValues.feedingFrenzyIDamageTaken
      : 1
  const baseDamageTaken = meatShieldTaken * feedingFrenzyTaken
  const damageTaken = baseDamageTaken * iceArmourFactor
  const appliedExtraShield = basePool > 0 ? extraShield : 0
  const actorsPerCount = unit.actors_per_count ?? 1
  const perSummonBase = actorsPerCount * (pool + appliedExtraShield) / baseDamageTaken
  const perSummonCapacity = iceArmourFactor === 1 ? perSummonBase : perSummonBase / iceArmourFactor
  const capacity = unit.count * perSummonCapacity
  const available = unit.count * (perSummonCapacity * present)
  trace?.push({ unit: unit.name, gemLevel: level, ...(masteryActive ? { baseGemLevel: baseLevel, minionMasteryLevelBonus: appliedMasteryBonus } : {}), allyLife: allyLife[actorLevel(level)], lifeMultiplier, basePool, pool, poolRule, ...(minionLifePercent > 0 ? { minionLifePercent } : {}), ...(sceptreMinionLifePercent > 0 ? { sceptreMinionLifePercent } : {}), ...(ascendancyMinionLifePercent > 0 ? { ascendancyMinionLifePercent } : {}), extraShield: appliedExtraShield, damageTaken, ...(meatShieldSupport ? { meatShieldSupport } : {}), ...(feedingFrenzySupport ? { feedingFrenzySupport } : {}), actors, raw: capacity, present, available })
  return { raw: capacity, available }
}

// Aligned with units. Each entry sums to calculateArmyCapacity in the same order.
export function calculateArmyCapacityByUnit(units: MinionUnit[], mageLevel: number, assumptions: DamageAssumptions, supportProfiles: SupportProfiles, extraShield = 0, trace?: PoolTrace[]) {
  if (!Number.isFinite(extraShield) || extraShield < 0) throw new Error('Extra shield must be a nonnegative finite number')
  validateSceptreMods(assumptions.sceptre_mods)
  validateAscendancy(assumptions.ascendancy)
  normalizeMapModifiers(assumptions.map_mods)
  const iceArmourFactor = armyIceArmourDamageTakenFactor(units, assumptions)
  return units.map(unit => unitCapacity(unit, mageLevel, assumptions, supportProfiles, extraShield, iceArmourFactor, trace))
}

export function calculateArmyCapacity(units: MinionUnit[], mageLevel: number, assumptions: DamageAssumptions, supportProfiles: SupportProfiles, extraShield = 0, trace?: PoolTrace[]) {
  const total = { raw: 0, available: 0 }
  for (const capacity of calculateArmyCapacityByUnit(units, mageLevel, assumptions, supportProfiles, extraShield, trace)) {
    total.raw += capacity.raw
    total.available += capacity.available
  }
  return total
}

export type DamageMetric = 'averageDps' | 'singleTarget' | 'multipleMobs'

// A trace sink receives the traced hit components and pools behind these exact metrics.
// poison appears only when a selected source can Poison. It keeps the uncapped loads and the direct-hit part,
// so exact search can combine several sources under the shared cap (REFERENCES.md#poison).
// rageFreeze appears only when a selected ramped-Rage source deals mitigated Cold damage,
// so First Freeze starts at 0 Rage on hit 1 and ramps hit-by-hit instead of assuming carried-over 30 Rage.
export interface ArmyPoison extends PoisonTotals { direct: { singleTarget: number; multipleMobs: number } }
function summarizeRageFreeze(hits: HitComponent[]): RageFreezeSource[] | undefined {
  let sources: RageFreezeSource[] | undefined
  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i]
    const ramp = hit.rageRamp
    if (!ramp || ramp.steadyState || ramp.effectiveHitRatePerActor <= 0) continue
    const nc = hit.nonCritical.mitigated
    const cr = hit.critical.mitigated
    const baked = ((nc.cold[0] + nc.cold[1]) / 2) * hit.nonCritical.rate * hit.freezeMultiplier
      + ((cr.cold[0] + cr.cold[1]) / 2) * hit.critical.rate * hit.freezeMultiplier
    if (baked <= 0) continue
    const unraged = baked / ramp.damageMultiplier
    const bakedSt = hit.packOnly ? 0 : baked
    const bakedMm = baked * hit.packTargets
    const unragedSt = hit.packOnly ? 0 : unraged
    const unragedMm = unraged * hit.packTargets
    sources ??= []
    const existing = sources.find(s =>
      s.ragePerHit === ramp.ragePerHit
      && s.maxRage === ramp.maxRage
      && s.effectiveHitRatePerActor === ramp.effectiveHitRatePerActor
      && s.icdSeconds === ramp.icdSeconds
      && s.decayDelaySeconds === ramp.decayDelaySeconds
      && s.decayPerSecond === ramp.decayPerSecond,
    )
    if (existing) {
      existing.unragedPressure.singleTarget += unragedSt
      existing.unragedPressure.multipleMobs += unragedMm
      existing.bakedPressure.singleTarget += bakedSt
      existing.bakedPressure.multipleMobs += bakedMm
    } else {
      sources.push({
        unragedPressure: { singleTarget: unragedSt, multipleMobs: unragedMm },
        bakedPressure: { singleTarget: bakedSt, multipleMobs: bakedMm },
        ragePerHit: ramp.ragePerHit,
        maxRage: ramp.maxRage,
        effectiveHitRatePerActor: ramp.effectiveHitRatePerActor,
        icdSeconds: ramp.icdSeconds,
        decayDelaySeconds: ramp.decayDelaySeconds,
        decayPerSecond: ramp.decayPerSecond,
      })
    }
  }
  return sources
}
export function maxFreezePressure(metrics: Pick<ReturnType<typeof calculateArmyMetrics>, 'freezePressure' | 'rageFreeze'>): { singleTarget: number; multipleMobs: number; averageDps: number } {
  const rageFreeze = metrics.rageFreeze
  if (!rageFreeze?.length) return metrics.freezePressure
  let st = metrics.freezePressure.singleTarget
  let mm = metrics.freezePressure.multipleMobs
  for (let i = 0; i < rageFreeze.length; i++) {
    const s = rageFreeze[i]
    const maxMult = 1 + s.maxRage * rageDamageMorePerStack
    st += s.unragedPressure.singleTarget * maxMult - s.bakedPressure.singleTarget
    mm += s.unragedPressure.multipleMobs * maxMult - s.bakedPressure.multipleMobs
  }
  return { singleTarget: st, multipleMobs: mm, averageDps: (st + mm) / 2 }
}
export function minFreezePressure(metrics: Pick<ReturnType<typeof calculateArmyMetrics>, 'freezePressure' | 'rageFreeze'>): { singleTarget: number; multipleMobs: number; averageDps: number } {
  const rageFreeze = metrics.rageFreeze
  if (!rageFreeze?.length) return metrics.freezePressure
  let st = metrics.freezePressure.singleTarget
  let mm = metrics.freezePressure.multipleMobs
  for (let i = 0; i < rageFreeze.length; i++) {
    const s = rageFreeze[i]
    st += s.unragedPressure.singleTarget - s.bakedPressure.singleTarget
    mm += s.unragedPressure.multipleMobs - s.bakedPressure.multipleMobs
  }
  return { singleTarget: Math.max(0, st), multipleMobs: Math.max(0, mm), averageDps: Math.max(0, st + mm) / 2 }
}
export function calculateArmyMetrics(units: MinionUnit[], mageLevel: number, assumptions: DamageAssumptions, supportProfiles: SupportProfiles, extraShield = 0, trace?: ArmyTrace, armourBreakUptimeOverride?: number): { damage: { singleTarget: number; multipleMobs: number; averageDps: number }; freezePressure: { singleTarget: number; multipleMobs: number; averageDps: number }; durability: number; poison?: ArmyPoison; rageFreeze?: RageFreezeSource[] } {
  const hits = calculateArmyHits(units, mageLevel, assumptions, supportProfiles, trace !== undefined, armourBreakUptimeOverride)
  if (trace) trace.hits = hits
  const poison = summarizePoison(hits)
  const rageFreeze = summarizeRageFreeze(hits)
  return {
    damage: summarizeArmyHits(hits),
    freezePressure: summarizeArmyHits(hits, 'mitigated', true),
    durability: calculateArmyCapacity(units, mageLevel, assumptions, supportProfiles, extraShield, trace?.pools).available,
    ...(poison ? { poison: { ...poison, direct: directHitDps(hits, 'mitigated', false) } } : {}),
    ...(rageFreeze ? { rageFreeze } : {}),
  }
}

// Pinned CalcOffence.lua: buildup % = 100 × 2.1 × weighted Cold hit / enemy threshold.
export const freezeDamageScale = 2.1
// ponytail: constant average rate, first Freeze only; hit timing, buildup decay and repeat-Freeze resistance need measured traces.
export function calculateFirstFreeze(pressure: number, threshold: number) {
  if (!Number.isFinite(pressure) || pressure < 0 || !Number.isFinite(threshold) || threshold <= 0) throw new Error('Invalid Freeze calibration')
  const relativePressure = pressure / threshold
  const buildupPerSecond = 100 * freezeDamageScale * relativePressure
  // Use the reciprocal when pressure is larger, avoiding an overflowing ratio.
  const seconds = pressure > threshold ? threshold / pressure / freezeDamageScale : relativePressure > 0 ? (1 / freezeDamageScale) / relativePressure : null
  return { buildupPerSecond, seconds }
}

// Exact piecewise-linear First Freeze solver combining constant (non-Rage) Cold rate with
// ramped-Rage melee Cold sources starting from 0 Rage on hit 1 (no carried-over 30 Rage).
export function calculateRampedFirstFreeze(
  constRate: number,
  sources: readonly { unragedRate: number; ragePerHit: number; maxRage: number; effectiveHitRatePerActor: number; icdSeconds: number; decayDelaySeconds: number; decayPerSecond: number }[],
  threshold: number,
) {
  if (!Number.isFinite(constRate) || constRate < 0 || !Number.isFinite(threshold) || threshold <= 0) throw new Error('Invalid Freeze calibration')
  const active = sources.filter(s => s.unragedRate > 0 && s.effectiveHitRatePerActor > 0)
  if (!active.length) return calculateFirstFreeze(constRate, threshold)
  const target = threshold / freezeDamageScale
  let currentSlope = constRate
  const events: { time: number; deltaSlope: number }[] = []
  const maxSteps = 10000
  for (let idx = 0; idx < active.length; idx++) {
    const s = active[idx]
    currentSlope += s.unragedRate
    if (s.ragePerHit <= 0 || s.maxRage <= 0) continue
    const dt = 1 / s.effectiveHitRatePerActor
    const decayPerGap = dt > s.decayDelaySeconds ? s.decayPerSecond * (dt - s.decayDelaySeconds) : 0
    let prevSlope = s.unragedRate
    let rage = Math.min(s.maxRage, s.ragePerHit)
    let lastGainTime = 0
    for (let k = 1; k < maxSteps; k++) {
      const t = k * dt
      if (decayPerGap > 0) rage = Math.max(0, rage - decayPerGap)
      const slope = s.unragedRate * (1 + rage * rageDamageMorePerStack)
      if (slope !== prevSlope) {
        events.push({ time: t, deltaSlope: slope - prevSlope })
        prevSlope = slope
      }
      const canGain = (t - lastGainTime) >= s.icdSeconds - 1e-12
      const rageBeforeGain = rage
      if (canGain) {
        rage = Math.min(s.maxRage, rage + s.ragePerHit)
        lastGainTime = t
      }
      if (rage >= s.maxRage - 1e-12 && (decayPerGap === 0 || dt >= s.icdSeconds - 1e-12)) {
        const steadyRage = Math.max(0, s.maxRage - decayPerGap)
        const steadySlope = s.unragedRate * (1 + steadyRage * rageDamageMorePerStack)
        if (steadySlope !== prevSlope) {
          events.push({ time: (k + 1) * dt, deltaSlope: steadySlope - prevSlope })
        }
        break
      }
      if (canGain && decayPerGap >= s.ragePerHit - 1e-12 && rageBeforeGain <= 1e-12 && dt >= s.icdSeconds - 1e-12) {
        break
      }
    }
  }
  events.sort((a, b) => a.time - b.time)
  let t = 0
  let accumulated = 0
  for (let i = 0; i < events.length; ) {
    const nextT = events[i].time
    if (nextT > t && currentSlope > 0) {
      const gained = currentSlope * (nextT - t)
      if (accumulated + gained >= target) {
        const seconds = t + (target - accumulated) / currentSlope
        return { buildupPerSecond: seconds > 0 ? 100 / seconds : 0, seconds }
      }
      accumulated += gained
    }
    t = nextT
    while (i < events.length && events[i].time === nextT) {
      currentSlope += events[i].deltaSlope
      i++
    }
  }
  if (currentSlope <= 0) return { buildupPerSecond: 0, seconds: null }
  const seconds = t + (target - accumulated) / currentSlope
  return { buildupPerSecond: seconds > 0 ? 100 / seconds : 0, seconds }
}

// ponytail: homogeneous average pack target; measured delivery can replace this projection.
// The pack case uses pack_freeze_threshold when set (Normal monsters), otherwise the shared target threshold.
export function calculateFreezeControl(metrics: Pick<ReturnType<typeof calculateArmyMetrics>, 'damage' | 'freezePressure' | 'rageFreeze'>, calibration: FreezeCalibration = {}) {
  validateFreezeCalibration(calibration)
  const mapMods = normalizeMapModifiers(calibration.map_mods)
  const lifeMult = mapLifeMultiplier(mapMods)
  const targets = calibration.pack_targets ?? 1
  const project = (metric: 'singleTarget' | 'multipleMobs', targets: number) => {
    const baseThreshold = metric === 'multipleMobs' ? calibration.pack_freeze_threshold ?? calibration.freeze_threshold : calibration.freeze_threshold
    const threshold = baseThreshold === undefined ? undefined : effectiveMapFreezeThreshold(baseThreshold, mapMods)
    const firstFreeze = threshold === undefined
      ? null
      : metrics.rageFreeze?.length
        ? (() => {
            let bakedTotal = 0
            const sources = metrics.rageFreeze!.map(s => {
              bakedTotal += s.bakedPressure[metric]
              return {
                unragedRate: s.unragedPressure[metric] / targets,
                ragePerHit: s.ragePerHit,
                maxRage: s.maxRage,
                effectiveHitRatePerActor: s.effectiveHitRatePerActor,
                icdSeconds: s.icdSeconds,
                decayDelaySeconds: s.decayDelaySeconds,
                decayPerSecond: s.decayPerSecond,
              }
            })
            const constRate = Math.max(0, (metrics.freezePressure[metric] - bakedTotal) / targets)
            return calculateRampedFirstFreeze(constRate, sources, threshold)
          })()
        : calculateFirstFreeze(metrics.freezePressure[metric] / targets, threshold)
    const effectiveLife = calibration.enemy_life === undefined ? undefined : calibration.enemy_life * lifeMult
    const killSeconds = effectiveLife === undefined || metrics.damage[metric] <= 0 ? null : effectiveLife / (metrics.damage[metric] / targets)
    const declaredWindow = calibration.freeze_window ?? defaultFreezeWindow
    const window = Math.min(declaredWindow, killSeconds ?? Infinity)
    // Preference: full credit in the first half, linearly fading to zero at the end.
    const score = firstFreeze?.seconds == null || window === 0 ? 0 : 100 * Math.max(0, Math.min(1, 2 * (1 - firstFreeze.seconds / window)))
    return { firstFreeze, killSeconds, declaredWindow, window, score, threshold: threshold ?? null, targets }
  }
  const singleTarget = project('singleTarget', 1), multipleMobs = project('multipleMobs', targets)
  return { singleTarget, multipleMobs, averageDps: (singleTarget.score + multipleMobs.score) / 2 }
}

export interface ArmyScoreReference { damage: number; durability: number; freezePressure: number }
export type ArmyMetricBound = ReturnType<typeof calculateArmyMetrics> & { fitScoreUpper?: number; composition?: { group: string; count: number }[] }
// One shared weight contract for scoring, exact search bounds, Copy, CLI and URL state.
// Weights are explicit user ranking preferences, never measured survival probabilities.
// Every objective has nonnegative weights summing to 1, so search bounds stay admissible.
export const rankingObjectives = Object.freeze({
  balanced: Object.freeze({ label: 'Balanced', description: '60% DPS · 20% durability · 20% Freeze', damage: 0.6, durability: 0.2, timelyControl: 0.2 }),
  dps: Object.freeze({ label: 'Pure DPS', description: '100% DPS', damage: 1, durability: 0, timelyControl: 0 }),
  dpsControl: Object.freeze({ label: 'DPS + Freeze control', description: '75% DPS · 25% Freeze', damage: 0.75, durability: 0, timelyControl: 0.25 }),
  defensive: Object.freeze({ label: 'Defensive', description: '40% DPS · 35% durability · 25% Freeze', damage: 0.4, durability: 0.35, timelyControl: 0.25 }),
})
export type RankingObjective = keyof typeof rankingObjectives
export const defaultRankingObjective: RankingObjective = 'balanced'
export const isRankingObjective = (value: unknown): value is RankingObjective => typeof value === 'string' && Object.hasOwn(rankingObjectives, value)
export function rankingObjectiveWeights(objective: RankingObjective = defaultRankingObjective) {
  if (!isRankingObjective(objective)) throw new Error(`Ranking objective must be ${Object.keys(rankingObjectives).join(', ')}`)
  return rankingObjectives[objective]
}
// Provisional balanced default (not Hardcore-only or measured survival), kept for existing callers.
export const defaultFitWeights = Object.freeze({ damage: rankingObjectives.balanced.damage, durability: rankingObjectives.balanced.durability, timelyControl: rankingObjectives.balanced.timelyControl })

export function scoreArmyMetrics(metrics: ReturnType<typeof calculateArmyMetrics>, reference: ArmyScoreReference, metric: DamageMetric, calibration: FreezeCalibration = {}, objective: RankingObjective = defaultRankingObjective) {
  const weights = rankingObjectiveWeights(objective)
  // Round only for display so small improvements cannot lose to a support ID.
  const score = (value: number, maximum: number) => maximum > 0 ? Math.min(100, 100 * value / maximum) : 0
  const dpsScore = score(metrics.damage[metric], reference.damage)
  const durabilityScore = score(metrics.durability, reference.durability)
  const control = calculateFreezeControl(metrics, calibration)
  const controlScore = metric === 'averageDps' ? control.averageDps : control[metric].score
  // ponytail: capacity and timely first Freeze proxy potential; measured survival/control can replace them.
  const protectionScore = (durabilityScore + controlScore) / 2
  const safetyScore = (2 * protectionScore + dpsScore) / 3
  const fitScore = weights.damage * dpsScore + weights.durability * durabilityScore + weights.timelyControl * controlScore
  return { dpsScore, durabilityScore, controlScore, protectionScore, safetyScore, fitScore }
}
