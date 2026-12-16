// Verified Content Update 1.0.0 Class A minion and Spirit unique items (pos-xzwf).
// Pure module: zero DOM or Solid imports so Node tests, share-url, planning and Super copy share one source of truth.
// Zero double-counting: picking a unique adjusts editable calculator inputs by its conservative integer midpoint.
// PlanningOverrides.uniques stores preset provenance metadata only. calculateArmy never reads uniques again.
import { minionSnapshotCommit, sceptreAddedMax, sceptreModLimits, type HitRange, type SceptreMods } from './minion-budget.ts'

export const uniqueMidpoint = (min: number, max: number): number => Math.floor((min + max) / 2)

export type UniqueItemSlot = 'body' | 'boots' | 'helmet' | 'amulet' | 'ring' | 'belt' | 'weapon' | 'sceptre' | 'offhand'
export type UniqueUiSlotGroup = 'body' | 'boots' | 'helmet' | 'amulet' | 'ring' | 'belt' | 'weapon-sceptre' | 'offhand'

export const uniqueSlotGroupOrder: readonly UniqueUiSlotGroup[] = [
  'body',
  'boots',
  'helmet',
  'amulet',
  'ring',
  'belt',
  'weapon-sceptre',
  'offhand',
] as const

export const uniqueSlotGroupLabels: Record<UniqueUiSlotGroup, string> = Object.freeze({
  body: 'Body Armour',
  boots: 'Boots',
  helmet: 'Helmet',
  amulet: 'Amulet',
  ring: 'Ring',
  belt: 'Belt',
  'weapon-sceptre': 'Weapon & Sceptre',
  offhand: 'Off-hand',
})

export const uniqueSlotLabels: Record<UniqueItemSlot, string> = Object.freeze({
  body: 'Body Armour',
  boots: 'Boots',
  helmet: 'Helmet',
  amulet: 'Amulet',
  ring: 'Ring',
  belt: 'Belt',
  weapon: 'Weapon',
  sceptre: 'Sceptre',
  offhand: 'Off-hand',
})

export interface UniqueItemEffects {
  spirit?: number
  gem_level_bonus?: number
  bones_of_ullr_efficiency_percent?: number
  ally_damage_percent?: number
  minion_life_percent?: number
  ally_added_attack_fire?: readonly [number, number]
  ally_added_attack_cold?: readonly [number, number]
  ally_added_attack_lightning?: readonly [number, number]
}

export interface UniqueItemEntry {
  readonly id: UniqueItemId
  readonly name: string
  readonly baseType: string
  readonly slot: UniqueItemSlot
  readonly uiGroup: UniqueUiSlotGroup
  readonly twoHanded?: boolean
  readonly replacesSceptreGrant?: boolean
  readonly rolledRangeText: string
  readonly midpointSummary: string
  readonly effects: Readonly<UniqueItemEffects>
  readonly unscoredNote?: string
  readonly sourceLabel: string
  readonly sourceUrl: string
  readonly patch: string
  readonly confidence: 'high'
}

const pobUniqueUrl = (file: string) =>
  `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/${minionSnapshotCommit}/src/Data/Uniques/${file}.lua`

const poe2dbUniqueUrl = (slug: string) => `https://poe2db.tw/us/${slug}`

export const uniqueItemIds = [
  'enfolding-dawn',
  'bones-of-ullr',
  'soul-mantle',
  'pariahs-embrace',
  'silks-of-veneration',
  'gloamgown',
  'waveshaper',
  'chober-chaber',
  'trenchtimbre',
  'bonemeld',
  'carrion-call',
  'leer-cast',
  'heartbound-loop',
  'siegebreaker',
  'beacon-of-azis',
  'ligurium-talisman',
  'ventors-gamble',
  'prism-guardian',
  'guiding-palm-fire',
  'guiding-palm-cold',
  'guiding-palm-lightning',
] as const

export type UniqueItemId = typeof uniqueItemIds[number]

export const uniqueItems: readonly UniqueItemEntry[] = Object.freeze([
  Object.freeze({
    id: 'enfolding-dawn',
    name: 'Enfolding Dawn',
    baseType: 'Pilgrim Vestments',
    slot: 'body',
    uiGroup: 'body',
    rolledRangeText: '+100 Spirit',
    midpointSummary: '+100 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(100, 100) }),
    unscoredNote: 'No inherent bonus from Intelligence stays unmodeled.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('body'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'soul-mantle',
    name: 'Soul Mantle',
    baseType: 'Sacrificial Mantle',
    slot: 'body',
    uiGroup: 'body',
    rolledRangeText: '+75 Spirit',
    midpointSummary: '+75 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(75, 75) }),
    unscoredNote: 'Totem limit and self-curses stay unmodeled.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('body'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'pariahs-embrace',
    name: "Pariah's Embrace",
    baseType: 'Cloaked Mail',
    slot: 'body',
    uiGroup: 'body',
    rolledRangeText: '+50 Spirit',
    midpointSummary: '+50 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(50, 50) }),
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('body'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'silks-of-veneration',
    name: 'Silks of Veneration',
    baseType: 'Enlightened Robe',
    slot: 'body',
    uiGroup: 'body',
    rolledRangeText: '+(30–50) Spirit → +40',
    midpointSummary: '+40 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(30, 50) }),
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('body'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'gloamgown',
    name: 'Gloamgown',
    baseType: 'Elementalist Robe',
    slot: 'body',
    uiGroup: 'body',
    rolledRangeText: '+(30–40) Spirit → +35',
    midpointSummary: '+35 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(30, 40) }),
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('body'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'waveshaper',
    name: 'Waveshaper',
    baseType: 'Tideseer Mantle',
    slot: 'body',
    uiGroup: 'body',
    rolledRangeText: '+(20–40) Spirit → +30',
    midpointSummary: '+30 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(20, 40) }),
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('body'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'bones-of-ullr',
    name: 'Bones of Ullr',
    baseType: 'Lattice Sandals',
    slot: 'boots',
    uiGroup: 'boots',
    rolledRangeText: '(20–30)% Undead reservation efficiency → 25%',
    midpointSummary: '25% Undead reservation efficiency',
    effects: Object.freeze({ bones_of_ullr_efficiency_percent: uniqueMidpoint(20, 30) }),
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('boots'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'leer-cast',
    name: 'Leer Cast',
    baseType: 'Hooded Mask',
    slot: 'helmet',
    uiGroup: 'helmet',
    rolledRangeText: '+50% Allies Damage in Presence',
    midpointSummary: '+50% Allies Damage',
    effects: Object.freeze({ ally_damage_percent: uniqueMidpoint(50, 50) }),
    unscoredNote: 'Assumes minions stay in Presence and player damage penalty stays unmodeled.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('helmet'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'bonemeld',
    name: 'Bonemeld',
    baseType: 'Gold Amulet',
    slot: 'amulet',
    uiGroup: 'amulet',
    rolledRangeText: '+(1–2) Minion skill levels → +1',
    midpointSummary: '+1 Minion skill level',
    effects: Object.freeze({ gem_level_bonus: uniqueMidpoint(1, 2) }),
    unscoredNote: 'Player Block and Armour per Undead and slower minion revival stay unmodeled.',
    sourceLabel: 'PoE2DB 1.0',
    sourceUrl: poe2dbUniqueUrl('Bonemeld'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'beacon-of-azis',
    name: 'Beacon of Azis',
    baseType: 'Solar Amulet',
    slot: 'amulet',
    uiGroup: 'amulet',
    rolledRangeText: '+(40–45) Spirit (implicit + explicit) → +42',
    midpointSummary: '+42 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(40, 45) }),
    unscoredNote: 'Player-only critical hit resistance ignore does not apply to minions.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('amulet'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'ligurium-talisman',
    name: 'Ligurium Talisman',
    baseType: 'Lapis Amulet',
    slot: 'amulet',
    uiGroup: 'amulet',
    rolledRangeText: '+(30–35) Spirit → +32',
    midpointSummary: '+32 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(30, 35) }),
    unscoredNote: '1.0.0 Self Sacrifice skill affects player Energy Shield only.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('amulet'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'ventors-gamble',
    name: "Ventor's Gamble",
    baseType: 'Gold Ring',
    slot: 'ring',
    uiGroup: 'ring',
    rolledRangeText: '+(0–20) Spirit → +10',
    midpointSummary: '+10 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(0, 20) }),
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('ring'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'heartbound-loop',
    name: 'Heartbound Loop',
    baseType: 'Pearl Ring',
    slot: 'ring',
    uiGroup: 'ring',
    rolledRangeText: '+(10–15)% Minion max Life → +12%',
    midpointSummary: '+12% Minion max Life',
    effects: Object.freeze({ minion_life_percent: uniqueMidpoint(10, 15) }),
    unscoredNote: 'Self-damage on minion death and faster revival stay unmodeled.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('ring'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'siegebreaker',
    name: 'Siegebreaker',
    baseType: 'Ornate Belt',
    slot: 'belt',
    uiGroup: 'belt',
    rolledRangeText: '+(20–30)% Minion max Life → +25%',
    midpointSummary: '+25% Minion max Life',
    effects: Object.freeze({ minion_life_percent: uniqueMidpoint(20, 30) }),
    unscoredNote: 'Minion Life regeneration and Bunkerbuster revival reduction stay unmodeled.',
    sourceLabel: 'PoE2DB 1.0',
    sourceUrl: poe2dbUniqueUrl('Siegebreaker'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'chober-chaber',
    name: 'Chober Chaber',
    baseType: 'Leaden Greathammer (2H)',
    slot: 'weapon',
    uiGroup: 'weapon-sceptre',
    twoHanded: true,
    replacesSceptreGrant: true,
    rolledRangeText: '+50 Spirit, +(2–3) Minion skill levels → +50 Spirit, +2 levels',
    midpointSummary: '+50 Spirit, +2 Minion skill levels',
    effects: Object.freeze({ spirit: uniqueMidpoint(50, 50), gem_level_bonus: uniqueMidpoint(2, 3) }),
    unscoredNote: 'Two-handed weapon replaces sceptre and off-hand. Subtract any replaced sceptre Spirit from Total Spirit and remove its rare sceptre mods from Sceptre ally mods.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('mace'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'trenchtimbre',
    name: 'Trenchtimbre',
    baseType: 'Spiked Club',
    slot: 'weapon',
    uiGroup: 'weapon-sceptre',
    rolledRangeText: '+(1–2) Minion skill levels → +1',
    midpointSummary: '+1 Minion skill level',
    effects: Object.freeze({ gem_level_bonus: uniqueMidpoint(1, 2) }),
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('mace'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'guiding-palm-fire',
    name: 'Guiding Palm (Fire)',
    baseType: 'Shrine Sceptre',
    slot: 'sceptre',
    uiGroup: 'weapon-sceptre',
    replacesSceptreGrant: true,
    rolledRangeText: '(15–23) to (28–35) added Attack Fire → 19–31',
    midpointSummary: '19–31 added Attack Fire',
    effects: Object.freeze({ ally_added_attack_fire: Object.freeze([uniqueMidpoint(15, 23), uniqueMidpoint(28, 35)] as const) }),
    unscoredNote: 'Purity of Fire aura and player Life Regeneration share stay unmodeled. Replaces your sceptre, so subtract any replaced sceptre Spirit from Total Spirit and remove old rare sceptre mods from Sceptre ally mods.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('sceptre'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'guiding-palm-cold',
    name: 'Guiding Palm (Cold)',
    baseType: 'Shrine Sceptre',
    slot: 'sceptre',
    uiGroup: 'weapon-sceptre',
    replacesSceptreGrant: true,
    rolledRangeText: '(15–23) to (28–35) added Attack Cold → 19–31',
    midpointSummary: '19–31 added Attack Cold',
    effects: Object.freeze({ ally_added_attack_cold: Object.freeze([uniqueMidpoint(15, 23), uniqueMidpoint(28, 35)] as const) }),
    unscoredNote: 'Purity of Ice aura and player Life Regeneration share stay unmodeled. Replaces your sceptre, so subtract any replaced sceptre Spirit from Total Spirit and remove old rare sceptre mods from Sceptre ally mods.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('sceptre'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'guiding-palm-lightning',
    name: 'Guiding Palm (Lightning)',
    baseType: 'Shrine Sceptre',
    slot: 'sceptre',
    uiGroup: 'weapon-sceptre',
    replacesSceptreGrant: true,
    rolledRangeText: '1 to (56–70) added Attack Lightning → 1–63',
    midpointSummary: '1–63 added Attack Lightning',
    effects: Object.freeze({ ally_added_attack_lightning: Object.freeze([uniqueMidpoint(1, 1), uniqueMidpoint(56, 70)] as const) }),
    unscoredNote: 'Purity of Lightning aura and player Life Regeneration share stay unmodeled. Replaces your sceptre, so subtract any replaced sceptre Spirit from Total Spirit and remove old rare sceptre mods from Sceptre ally mods.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('sceptre'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'carrion-call',
    name: 'Carrion Call',
    baseType: 'Engraved Focus',
    slot: 'offhand',
    uiGroup: 'offhand',
    rolledRangeText: '+(20–30)% Minion Damage, +(20–30)% Minion max Life → +25% / +25%',
    midpointSummary: '+25% Minion Damage, +25% Minion max Life',
    effects: Object.freeze({
      ally_damage_percent: uniqueMidpoint(20, 30),
      minion_life_percent: uniqueMidpoint(20, 30),
    }),
    unscoredNote: 'Minion resistances equal to yours stay unmodeled.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('focus'),
    patch: '1.0.0',
    confidence: 'high',
  }),
  Object.freeze({
    id: 'prism-guardian',
    name: 'Prism Guardian',
    baseType: 'Sectarian Crest Shield',
    slot: 'offhand',
    uiGroup: 'offhand',
    rolledRangeText: '+50 Spirit',
    midpointSummary: '+50 Spirit',
    effects: Object.freeze({ spirit: uniqueMidpoint(50, 50) }),
    unscoredNote: 'Buff-skill Spirit Reservation Efficiency per Life does not apply to Minion skills.',
    sourceLabel: 'PoB2 1.0',
    sourceUrl: pobUniqueUrl('shield'),
    patch: '1.0.0',
    confidence: 'high',
  }),
])

const uniqueItemById = new Map<string, UniqueItemEntry>(uniqueItems.map(item => [item.id, item]))

export const uniqueItemsByUiGroup: readonly { group: UniqueUiSlotGroup; label: string; items: readonly UniqueItemEntry[] }[] = Object.freeze(
  uniqueSlotGroupOrder.map(group => Object.freeze({
    group,
    label: uniqueSlotGroupLabels[group],
    items: Object.freeze(uniqueItems.filter(item => item.uiGroup === group)),
  })),
)

export const isUniqueItemId = (value: unknown): value is UniqueItemId =>
  typeof value === 'string' && uniqueItemById.has(value)

export const getUniqueItem = (id: string): UniqueItemEntry | undefined => uniqueItemById.get(id)

const isHandSlot = (slot: UniqueItemSlot) => slot === 'weapon' || slot === 'sceptre' || slot === 'offhand'

export type UniqueSceptreConflict =
  | { kind: 'two-handed'; item: UniqueItemEntry }
  | { kind: 'shrine-sceptre'; item: UniqueItemEntry }
  | { kind: 'hands-full'; weapon: UniqueItemEntry; offhand: UniqueItemEntry }

export function findUniqueSceptreConflict(ids: readonly UniqueItemId[]): UniqueSceptreConflict | undefined {
  const items = ids.map(id => uniqueItemById.get(id)).filter((u): u is UniqueItemEntry => u !== undefined)
  const replacing = items.find(u => u.replacesSceptreGrant)
  if (replacing) {
    return replacing.twoHanded
      ? { kind: 'two-handed', item: replacing }
      : { kind: 'shrine-sceptre', item: replacing }
  }
  const weapon = items.find(u => u.slot === 'weapon' && !u.twoHanded)
  const offhand = items.find(u => u.slot === 'offhand')
  if (weapon && offhand) {
    return { kind: 'hands-full', weapon, offhand }
  }
  return undefined
}

const conflictTriggeredByAdded = (
  conflict: UniqueSceptreConflict | undefined,
  added: readonly UniqueItemEntry[],
): boolean => {
  if (!conflict || !added.length) return false
  if (conflict.kind === 'hands-full') {
    return added.some(u => u.id === conflict.weapon.id || u.id === conflict.offhand.id)
  }
  return added.some(u => u.id === conflict.item.id)
}

const sceptreConflictReason = (conflict: UniqueSceptreConflict): string => {
  if (conflict.kind === 'two-handed') return `${conflict.item.name} is two-handed`
  if (conflict.kind === 'shrine-sceptre') return `${conflict.item.name} is a Shrine Sceptre`
  return `${conflict.weapon.name} and ${conflict.offhand.name} fill both hands`
}

export function formatUniqueSceptreSwitchNotice(conflict: UniqueSceptreConflict): string {
  return `Switched Your sceptre to Other / no sceptre because ${sceptreConflictReason(conflict)} (no Rattling Warriors or Stoic Discipline). Subtract any replaced sceptre's Spirit from Total Spirit and remove its rare sceptre mods from Sceptre ally mods.`
}

export function formatUniqueSceptreStageSkipNotice(conflict: UniqueSceptreConflict): string {
  return `Kept Your sceptre on Other / no sceptre because ${sceptreConflictReason(conflict)} (Rattling Sceptre free Warriors skipped).`
}

export function formatUniqueSceptreOverlapWarning(conflict: UniqueSceptreConflict): string {
  return `${sceptreConflictReason(conflict)}, so a Rattling or Stoic sceptre cannot be worn in the same weapon set.`
}

export function findUniqueSlotConflicts(ids: readonly UniqueItemId[]): string[] {
  const items = ids.map(id => uniqueItemById.get(id)).filter((u): u is UniqueItemEntry => u !== undefined)
  const conflicts: string[] = []
  const bySlot = new Map<UniqueItemSlot, UniqueItemEntry[]>()
  for (const item of items) {
    const list = bySlot.get(item.slot) ?? []
    list.push(item)
    bySlot.set(item.slot, list)
  }
  for (const [slot, list] of bySlot) {
    const cap = slot === 'ring' ? 2 : 1
    if (list.length > cap) {
      conflicts.push(`Only ${cap} ${uniqueSlotLabels[slot]} unique can be equipped at once (${list.map(u => u.name).join(', ')})`)
    }
  }
  const twoHanded = items.filter(u => u.twoHanded)
  const handItems = items.filter(u => isHandSlot(u.slot))
  if (twoHanded.length > 0 && handItems.length > twoHanded.length) {
    const others = handItems.filter(u => !u.twoHanded).map(u => u.name).join(', ')
    conflicts.push(`${twoHanded[0].name} is two-handed and cannot be equipped with ${others}`)
  } else if (twoHanded.length === 0) {
    const totalHands = handItems.reduce((sum, u) => sum + (u.twoHanded ? 2 : 1), 0)
    if (totalHands > 2) {
      conflicts.push(`At most two hand-slot uniques can be equipped together (${handItems.map(u => u.name).join(', ')})`)
    }
  }
  return conflicts
}

export function validateUniqueIds(value: unknown): UniqueItemId[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new Error('Unique items must be a list of IDs')
  const seen = new Set<string>()
  const result: UniqueItemId[] = []
  for (const raw of value) {
    if (typeof raw !== 'string' || !raw.trim()) throw new Error('Unique item IDs must be non-empty strings')
    if (!isUniqueItemId(raw)) throw new Error(`Unknown unique item: ${raw}`)
    if (seen.has(raw)) throw new Error(`Duplicate unique item: ${raw}`)
    seen.add(raw)
    result.push(raw)
  }
  if (!result.length) return undefined
  const conflicts = findUniqueSlotConflicts(result)
  if (conflicts.length) throw new Error(conflicts[0])
  return result.sort()
}

export function normalizeUniqueIds(value: unknown): UniqueItemId[] {
  return validateUniqueIds(value) ?? []
}

export function canonicalUniqueIds(value: readonly string[] | undefined): UniqueItemId[] | undefined {
  return validateUniqueIds(value)
}

export function resolveUniqueSelection(
  currentIds: readonly UniqueItemId[],
  targetId: UniqueItemId,
  enabled: boolean,
): { nextIds: UniqueItemId[]; added: UniqueItemEntry[]; removed: UniqueItemEntry[] } {
  const current = currentIds.filter(isUniqueItemId)
  const target = uniqueItemById.get(targetId)
  if (!target) throw new Error(`Unknown unique item: ${targetId}`)
  const hasTarget = current.includes(targetId)

  if (!enabled) {
    if (!hasTarget) return { nextIds: [...current].sort(), added: [], removed: [] }
    return {
      nextIds: current.filter(id => id !== targetId).sort(),
      added: [],
      removed: [target],
    }
  }

  if (hasTarget) return { nextIds: [...current].sort(), added: [], removed: [] }

  const removedIds = new Set<UniqueItemId>()
  const kept = current.filter(id => {
    const existing = uniqueItemById.get(id)!
    if (target.twoHanded && isHandSlot(existing.slot)) {
      removedIds.add(id)
      return false
    }
    if (isHandSlot(target.slot) && existing.twoHanded) {
      removedIds.add(id)
      return false
    }
    if (existing.slot === target.slot && target.slot !== 'ring') {
      removedIds.add(id)
      return false
    }
    return true
  })

  if (target.slot === 'ring') {
    const existingRings = kept.filter(id => uniqueItemById.get(id)!.slot === 'ring')
    if (existingRings.length >= 2) {
      const dropped = existingRings[0]
      removedIds.add(dropped)
      const idx = kept.indexOf(dropped)
      if (idx !== -1) kept.splice(idx, 1)
    }
  } else if (isHandSlot(target.slot) && !target.twoHanded) {
    const remainingHands = kept.filter(id => isHandSlot(uniqueItemById.get(id)!.slot))
    if (remainingHands.length >= 2) {
      const preferredDropSlot: UniqueItemSlot = target.slot === 'offhand' ? 'sceptre' : 'offhand'
      const dropId = remainingHands.find(id => uniqueItemById.get(id)!.slot === preferredDropSlot) ?? remainingHands[0]
      removedIds.add(dropId)
      const idx = kept.indexOf(dropId)
      if (idx !== -1) kept.splice(idx, 1)
    }
  }

  const nextIds = [...kept, targetId].sort()
  const removed = [...removedIds].sort().map(id => uniqueItemById.get(id)!)
  return { nextIds, added: [target], removed }
}

export interface UniqueEditableOverrides {
  spirit?: number
  gem_level_bonus?: number
  bones_of_ullr_efficiency_percent?: number
  free_warriors_from_sceptre?: number
  discipline_level?: number
  sceptre_mods?: SceptreMods
  uniques?: string[]
}

const finiteOr = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

const clampDecimal = (value: number, min: number, max: number): number => {
  const clamped = Math.min(max, Math.max(min, value))
  const rounded = Math.round(clamped * 1e6) / 1e6
  return rounded === 0 ? 0 : rounded
}

function sumEffects(entries: readonly UniqueItemEntry[]) {
  let spirit = 0
  let gem_level_bonus = 0
  let bones_of_ullr_efficiency_percent = 0
  let ally_damage_percent = 0
  let minion_life_percent = 0
  const addedFire: [number, number] = [0, 0]
  const addedCold: [number, number] = [0, 0]
  const addedLightning: [number, number] = [0, 0]

  for (const entry of entries) {
    const e = entry.effects
    if (e.spirit) spirit += e.spirit
    if (e.gem_level_bonus) gem_level_bonus += e.gem_level_bonus
    if (e.bones_of_ullr_efficiency_percent) bones_of_ullr_efficiency_percent += e.bones_of_ullr_efficiency_percent
    if (e.ally_damage_percent) ally_damage_percent += e.ally_damage_percent
    if (e.minion_life_percent) minion_life_percent += e.minion_life_percent
    if (e.ally_added_attack_fire) {
      addedFire[0] += e.ally_added_attack_fire[0]
      addedFire[1] += e.ally_added_attack_fire[1]
    }
    if (e.ally_added_attack_cold) {
      addedCold[0] += e.ally_added_attack_cold[0]
      addedCold[1] += e.ally_added_attack_cold[1]
    }
    if (e.ally_added_attack_lightning) {
      addedLightning[0] += e.ally_added_attack_lightning[0]
      addedLightning[1] += e.ally_added_attack_lightning[1]
    }
  }

  return {
    spirit,
    gem_level_bonus,
    bones_of_ullr_efficiency_percent,
    ally_damage_percent,
    minion_life_percent,
    ally_added_attack_fire: addedFire,
    ally_added_attack_cold: addedCold,
    ally_added_attack_lightning: addedLightning,
  }
}

export function applyUniqueDeltaToOverrides<T extends UniqueEditableOverrides>(
  current: T,
  added: readonly UniqueItemEntry[],
  removed: readonly UniqueItemEntry[],
  defaults: { spirit?: number; gem_level_bonus?: number; bones_of_ullr_efficiency_percent?: number } = {},
): T {
  const add = sumEffects(added)
  const sub = sumEffects(removed)
  const next: T = { ...current }

  const dSpirit = add.spirit - sub.spirit
  if (dSpirit !== 0) {
    const base = finiteOr(current.spirit, defaults.spirit ?? 100)
    next.spirit = Math.max(0, Math.round(base + dSpirit))
  }

  const dBonus = add.gem_level_bonus - sub.gem_level_bonus
  if (dBonus !== 0) {
    const base = finiteOr(current.gem_level_bonus, defaults.gem_level_bonus ?? 0)
    next.gem_level_bonus = Math.max(0, Math.round(base + dBonus))
  }

  const dUllr = add.bones_of_ullr_efficiency_percent - sub.bones_of_ullr_efficiency_percent
  if (dUllr !== 0) {
    const base = finiteOr(current.bones_of_ullr_efficiency_percent, defaults.bones_of_ullr_efficiency_percent ?? 0)
    next.bones_of_ullr_efficiency_percent = Math.max(0, Math.round(base + dUllr))
  }

  const dDamage = add.ally_damage_percent - sub.ally_damage_percent
  const dLife = add.minion_life_percent - sub.minion_life_percent
  const dFire: [number, number] = [add.ally_added_attack_fire[0] - sub.ally_added_attack_fire[0], add.ally_added_attack_fire[1] - sub.ally_added_attack_fire[1]]
  const dCold: [number, number] = [add.ally_added_attack_cold[0] - sub.ally_added_attack_cold[0], add.ally_added_attack_cold[1] - sub.ally_added_attack_cold[1]]
  const dLightning: [number, number] = [add.ally_added_attack_lightning[0] - sub.ally_added_attack_lightning[0], add.ally_added_attack_lightning[1] - sub.ally_added_attack_lightning[1]]

  const touchesSceptreMods = dDamage !== 0
    || dLife !== 0
    || dFire[0] !== 0 || dFire[1] !== 0
    || dCold[0] !== 0 || dCold[1] !== 0
    || dLightning[0] !== 0 || dLightning[1] !== 0

  if (touchesSceptreMods) {
    const mods: SceptreMods = { ...(current.sceptre_mods ?? {}) }
    if (dDamage !== 0) {
      const updated = clampDecimal(finiteOr(mods.ally_damage_percent, 0) + dDamage, 0, sceptreModLimits.ally_damage_percent)
      if (updated === 0) delete mods.ally_damage_percent
      else mods.ally_damage_percent = updated
    }
    if (dLife !== 0) {
      const updated = clampDecimal(finiteOr(mods.minion_life_percent, 0) + dLife, 0, sceptreModLimits.minion_life_percent)
      if (updated === 0) delete mods.minion_life_percent
      else mods.minion_life_percent = updated
    }
    const applyRange = (key: 'ally_added_attack_fire' | 'ally_added_attack_cold' | 'ally_added_attack_lightning', delta: [number, number]) => {
      if (delta[0] === 0 && delta[1] === 0) return
      const prevRange = mods[key]
      const rawMin = finiteOr(prevRange?.[0], 0) + delta[0]
      const rawMax = finiteOr(prevRange?.[1], 0) + delta[1]
      const clampedMax = clampDecimal(rawMax, 0, sceptreAddedMax)
      const clampedMin = Math.min(clampDecimal(rawMin, 0, sceptreAddedMax), clampedMax)
      if (clampedMin === 0 && clampedMax === 0) delete mods[key]
      else mods[key] = [clampedMin, clampedMax] as HitRange
    }
    applyRange('ally_added_attack_fire', dFire)
    applyRange('ally_added_attack_cold', dCold)
    applyRange('ally_added_attack_lightning', dLightning)

    if (Object.keys(mods).length) next.sceptre_mods = mods
    else delete next.sceptre_mods
  }

  return next
}

export function toggleUniqueInOverrides<T extends UniqueEditableOverrides>(
  current: T,
  targetId: UniqueItemId,
  enabled: boolean,
  defaults: { spirit?: number; gem_level_bonus?: number; bones_of_ullr_efficiency_percent?: number; free_warriors_from_sceptre?: number } = {},
): {
  overrides: T
  added: UniqueItemEntry[]
  removed: UniqueItemEntry[]
  switchedSceptreToOther: boolean
  sceptreConflict?: UniqueSceptreConflict
  conflictTriggeredByAdd: boolean
} {
  const currentIds = (current.uniques ?? []).filter(isUniqueItemId)
  const { nextIds, added, removed } = resolveUniqueSelection(currentIds, targetId, enabled)
  const next = applyUniqueDeltaToOverrides(current, added, removed, defaults)

  if (nextIds.length) next.uniques = nextIds
  else delete next.uniques

  const sceptreConflict = findUniqueSceptreConflict(nextIds)
  const conflictTriggeredByAdd = conflictTriggeredByAdded(sceptreConflict, added)
  let switchedSceptreToOther = false
  if (sceptreConflict && conflictTriggeredByAdd) {
    const activeFreeWarriors = finiteOr(next.free_warriors_from_sceptre, defaults.free_warriors_from_sceptre ?? 2)
    const activeDiscipline = next.discipline_level !== undefined
    if (activeFreeWarriors > 0 || activeDiscipline) {
      next.free_warriors_from_sceptre = 0
      delete next.discipline_level
      switchedSceptreToOther = true
    }
  }

  return { overrides: next, added, removed, switchedSceptreToOther, sceptreConflict, conflictTriggeredByAdd }
}

export function clearUniquesFromOverrides<T extends UniqueEditableOverrides>(
  current: T,
  defaults: { spirit?: number; gem_level_bonus?: number; bones_of_ullr_efficiency_percent?: number } = {},
): { overrides: T; removed: UniqueItemEntry[] } {
  const currentIds = (current.uniques ?? []).filter(isUniqueItemId)
  const removed = currentIds.map(id => uniqueItemById.get(id)!).filter(Boolean)
  const next = applyUniqueDeltaToOverrides(current, [], removed, defaults)
  delete next.uniques
  return { overrides: next, removed }
}

export function formatUniqueItemsBadge(ids: readonly UniqueItemId[]): string {
  const items = ids.map(id => uniqueItemById.get(id)).filter((u): u is UniqueItemEntry => u !== undefined)
  if (!items.length) return ''
  if (items.length <= 2) return items.map(u => u.name).join(' · ')
  return `${items[0].name} · ${items[1].name} (+${items.length - 2} more)`
}

export function formatUniqueItemsSummary(ids: readonly UniqueItemId[]): string {
  const items = ids.map(id => uniqueItemById.get(id)).filter((u): u is UniqueItemEntry => u !== undefined)
  return items.map(u => `${u.name} (${u.midpointSummary})`).join(' · ')
}

export function formatUniqueItemNames(ids: readonly UniqueItemId[]): string {
  const items = ids.map(id => uniqueItemById.get(id)).filter((u): u is UniqueItemEntry => u !== undefined)
  return items.map(u => u.name).join(', ')
}
