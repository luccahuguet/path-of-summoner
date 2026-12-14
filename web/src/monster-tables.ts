// Sourced PoE2 1.0.0.1 monster level tables (L1–85) and rarity multipliers.
// Verified 2026-12-13 against PoE2 1.0.0.1 DefaultMonsterStats and Mods data
// with 0 diffs versus pinned PoB2 commit dcfa74d121b8c4763270b2524bf000428176a774
// src/Data/Misc.lua (L8 monsterLifeTable, L10 monsterDamageTable, L12 monsterArmourTable).
// Full provenance, row indices, and limits live in REFERENCES.md.

export const monsterTableLevelRange = [1, 85] as const

// 1-indexed L1–85 base Normal monster Life at 100% variety multiplier (index 0 unused).
// Endgame step-ups at L70, L75, and L80 are baked into this table (map difficulty multipliers are 1x in 1.0.0.1).
export const monsterLifeTable: readonly number[] = Object.freeze([
  0,
  15, 20, 24, 28, 33, 38, 45, 50, 58, 67,
  78, 89, 103, 118, 134, 158, 178, 200, 224, 249,
  276, 305, 335, 366, 400, 434, 472, 510, 551, 593,
  637, 683, 731, 790, 853, 921, 995, 1074, 1160, 1253,
  1353, 1462, 1578, 1705, 1841, 1967, 2101, 2244, 2395, 2556,
  2726, 2909, 3102, 3307, 3525, 3756, 4002, 4264, 4540, 4834,
  5147, 5478, 5829, 6203, 6555, 7079, 7646, 8257, 8918, 11148,
  11984, 12882, 13849, 14887, 18609, 20005, 21505, 23118, 24852, 31065,
  31997, 32956, 33945, 34963, 36012,
])

// 1-indexed L1–85 base Normal monster DPS at 100% variety damage multiplier (index 0 unused).
// Exact IEEE-754 float32 two-decimal values matching DefaultMonsterStats Damage and Misc.lua#L10.
export const monsterDamageTable: readonly number[] = Object.freeze([
  0,
  9.16, 10.26, 11.39, 12.57, 13.78, 15.03, 16.32, 17.65, 19.02, 20.44,
  21.90, 23.41, 24.97, 26.57, 28.23, 29.93, 31.69, 33.50, 35.37, 37.29,
  39.27, 41.31, 43.41, 45.57, 47.80, 50.09, 52.45, 54.88, 57.37, 59.94,
  62.59, 65.31, 68.10, 70.98, 73.94, 76.98, 80.11, 83.32, 86.63, 90.02,
  93.51, 97.10, 100.79, 104.57, 108.46, 112.46, 116.57, 120.78, 125.12, 129.56,
  134.13, 138.82, 143.64, 148.58, 153.66, 158.87, 164.21, 169.70, 175.34, 181.12,
  187.05, 193.14, 199.38, 205.79, 212.36, 219.11, 226.03, 233.12, 240.40, 247.86,
  255.52, 263.37, 271.42, 279.68, 288.14, 296.82, 305.72, 314.84, 324.19, 333.78,
  343.60, 353.67, 364.00, 374.58, 385.42,
])

// 1-indexed L1–85 base monster Armour (index 0 unused), matching Misc.lua#L12.
export const monsterArmourTable: readonly number[] = Object.freeze([
  0,
  3, 6, 8, 10, 13, 16, 19, 22, 26, 30,
  34, 39, 43, 49, 54, 60, 67, 73, 81, 89,
  97, 106, 116, 126, 137, 149, 161, 174, 189, 204,
  220, 237, 255, 274, 295, 317, 340, 364, 391, 418,
  448, 479, 512, 547, 585, 624, 666, 711, 758, 808,
  861, 917, 976, 1039, 1105, 1176, 1250, 1329, 1412, 1500,
  1594, 1692, 1796, 1906, 2023, 2146, 2276, 2413, 2558, 2712,
  2874, 3044, 3225, 3416, 3617, 3829, 4053, 4290, 4540, 4803,
  5081, 5375, 5684, 6011, 6355,
])

// 1-indexed L1–85 base Normal monster Poise threshold at 100% variety multiplier (index 0 unused), matching Misc.lua#L14.
export const monsterPoiseTable: readonly number[] = Object.freeze([
  0,
  30, 40, 48, 57, 67, 79, 93, 106, 122, 142,
  165, 192, 220, 254, 290, 344, 390, 437, 488, 542,
  599, 659, 724, 791, 862, 937, 1015, 1097, 1183, 1273,
  1367, 1464, 1567, 1660, 1758, 1864, 1976, 2093, 2219, 2352,
  2494, 2644, 2804, 2971, 3150, 3369, 3598, 3846, 4109, 4387,
  4685, 5002, 5338, 5697, 6078, 6485, 6915, 7377, 7866, 8386,
  8940, 9528, 10153, 10819, 26703, 28651, 30662, 32890, 35192, 53405,
  57263, 61392, 65810, 70537, 106973, 114630, 122820, 131580, 140949, 213635,
  225270, 236905, 248540, 260175, 271810,
])

// Exact 1.0.0.1 Mods rarity Life multipliers (before per-variety monster Life multipliers):
// Normal 1x, Magic (MonsterMagic2 +148%) 2.48x, Rare (MonsterRare2 +700%) 8x, Generic Unique (MonsterUnique2 +2800%) 29x.
export const monsterRarityLifeMultipliers = Object.freeze({
  normal: 1,
  magic: 2.48,
  rare: 8,
  unique: 29,
})

// Exact 1.0.0.1 Mods rarity Damage multipliers (before per-variety multipliers and bespoke boss skills):
// Normal/Magic/Rare 1x, Generic Unique (MonsterUnique5 -35%) 0.65x.
export const monsterRarityDamageMultipliers = Object.freeze({
  normal: 1,
  magic: 1,
  rare: 1,
  unique: 0.65,
})

// Exact 1.0.0.1 Mods rarity Poise multipliers (before per-variety boss Poise multipliers):
// Normal 1x, Generic Unique (MonsterUnique2 +500% final Poise) 6x.
export const monsterRarityPoiseMultipliers = Object.freeze({
  normal: 1,
  unique: 6,
})

export type MonsterRarity = keyof typeof monsterRarityLifeMultipliers
export const monsterRarities: readonly MonsterRarity[] = Object.freeze(['normal', 'magic', 'rare', 'unique'])

export function assertMonsterLevel(level: number): number {
  if (!Number.isSafeInteger(level) || level < monsterTableLevelRange[0] || level > monsterTableLevelRange[1]) {
    throw new Error(`Area level must be an integer between ${monsterTableLevelRange[0]} and ${monsterTableLevelRange[1]}`)
  }
  return level
}

export function monsterBaseLifeAtLevel(level: number): number {
  assertMonsterLevel(level)
  return monsterLifeTable[level]
}

export function monsterLifeAtLevel(level: number, rarity: MonsterRarity = 'normal'): number {
  assertMonsterLevel(level)
  if (!Object.hasOwn(monsterRarityLifeMultipliers, rarity)) {
    throw new Error(`Unsupported monster rarity: ${String(rarity)}`)
  }
  return monsterLifeTable[level] * monsterRarityLifeMultipliers[rarity]
}

// Single 100%-damage baseline Normal attacker DPS at the given area level.
export function monsterBaselineDpsAtLevel(level: number): number {
  assertMonsterLevel(level)
  return monsterDamageTable[level]
}

export function monsterArmourAtLevel(level: number): number {
  assertMonsterLevel(level)
  return monsterArmourTable[level]
}

export function monsterBasePoiseAtLevel(level: number): number {
  assertMonsterLevel(level)
  return monsterPoiseTable[level]
}
