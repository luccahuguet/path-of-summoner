// Pinned PoE2 1.0.0.1 endgame boss presets (pos-5s5p.3).
// Derived directly from verified PoE2 1.0.0.1 MonsterVarieties, MonsterTypes, MonsterResistances,
// DefaultMonsterStats and Mods tables (never from unported PoE1 Data/Bosses.lua or PoE1 -70% Uber placeholders).
// Full provenance, row indices and unmodeled boundaries live in REFERENCES.md.

import {
  assertMonsterLevel,
  monsterArmourAtLevel,
  monsterBaseLifeAtLevel,
  monsterBasePoiseAtLevel,
  monsterBaselineDpsAtLevel,
  monsterRarityDamageMultipliers,
  monsterRarityLifeMultipliers,
  monsterRarityPoiseMultipliers,
} from './monster-tables.ts'

export type BossPresetCategory = 'map' | 'pinnacle'

export interface BossResistances {
  readonly cold: number
  readonly fire: number
  readonly lightning: number
  readonly chaos: number
}

export interface BossPresetDefinition {
  readonly id: BossPresetId
  readonly name: string
  readonly shortName: string
  readonly category: BossPresetCategory
  readonly defaultLevel: number
  readonly defaultLevelNote: string
  readonly lifeMultiplierPct: number
  readonly damageMultiplierPct: number
  readonly poiseMultiplierPct: number
  readonly armourBonusPct: number
  readonly resistances: BossResistances
  readonly varietyId: string | null
  readonly varietyRow: number | null
  readonly resistanceSource: string
  readonly sourceNote: string
}

// Pinned PoE2 1.0.0.1 MonsterResistances.datc64 Unique breakpoint curves (Fire4/Fire5 & Cold4/Cold5):
// MinorFireResist / MinorColdResist: [15, 15, 20, 45] at min levels [0, 45, 64, 76].
interface ResistanceBreakpoint {
  readonly minLevel: number
  readonly value: number
}

const minorUniqueResistCurve: readonly ResistanceBreakpoint[] = Object.freeze([
  Object.freeze({ minLevel: 0, value: 15 }),
  Object.freeze({ minLevel: 45, value: 15 }),
  Object.freeze({ minLevel: 64, value: 20 }),
  Object.freeze({ minLevel: 76, value: 45 }),
])

function resolveUniqueResistCurve(curve: readonly ResistanceBreakpoint[], level: number): number {
  let resolved = curve[0].value
  for (const point of curve) {
    if (level >= point.minLevel) resolved = point.value
  }
  return resolved
}

function minorUniqueResistTierLabel(level: number): string {
  if (level >= 76) return 'L76+'
  if (level >= 64) return 'L64–75'
  return 'L1–63'
}

export const bossPresetUnmodeledNote =
  'Base encounter stats from pinned PoE2 1.0.0.1 tables only. Atlas difficulty tiers (+1 to +4), boss skill damage multipliers and slams, fight phases, invulnerability windows and boss Energy Shield remain unmodeled. Boss hold time uses a low-confidence baseline (DefaultMonsterStats.Damage × 0.65 MonsterUnique5 × DamageMultiplier/100) and excludes boss skills and phases.'

export const bossPresetProvenanceNote =
  'Pinned PoE2 1.0.0.1 monster variety, MonsterTypes, MonsterResistances, DefaultMonsterStats and Mods (MonsterUnique2 +2800% final Life = 29×, +500% final Poise = 6×, MonsterUnique5 -35% final Damage = 0.65×). Excludes unported PoE1 Data/Bosses.lua entries and PoE1 -70% Uber DamageTaken placeholders.'

const rawBossPresets = [
  {
    id: 'map-boss-t15',
    name: 'T15 Map Boss (median)',
    shortName: 'T15 Map Boss',
    category: 'map',
    defaultLevel: 79,
    defaultLevelNote: 'Benchmark L79 (T15 Waystone)',
    lifeMultiplierPct: 268,
    damageMultiplierPct: 250,
    poiseMultiplierPct: 313,
    armourBonusPct: 30,
    resistances: Object.freeze({ cold: 30, fire: 30, lightning: 30, chaos: 0 }),
    varietyId: null,
    varietyRow: null,
    resistanceSource: 'Standard benchmark 30/30/30/0',
    sourceNote: 'Pinned 1.0.0.1 MonsterMapBossT2 (n=45) median Life 268%, Damage 250%, Armour +30%, MonsterMapBossT1 / PoB2 +213% Poise benchmark (313%, T2 cohort median is 334%), standard 30/30/30/0 benchmark resistances.',
  },
  {
    id: 'map-boss-t16',
    name: 'T16+ Map Boss (median T3)',
    shortName: 'T16+ Map Boss',
    category: 'map',
    defaultLevel: 82,
    defaultLevelNote: 'Benchmark L82 (T16+ Waystone)',
    lifeMultiplierPct: 500,
    damageMultiplierPct: 372,
    poiseMultiplierPct: 625,
    armourBonusPct: 33,
    resistances: Object.freeze({ cold: 30, fire: 30, lightning: 30, chaos: 0 }),
    varietyId: null,
    varietyRow: null,
    resistanceSource: 'Standard benchmark 30/30/30/0',
    sourceNote: 'Pinned 1.0.0.1 MonsterMapBossT3 (n=19) median Life 500%, Damage 372%, Poise 625%, Armour +33%, standard 30/30/30/0 benchmark resistances.',
  },
  {
    id: 'arbiter-of-ash',
    name: 'The Arbiter of Ash',
    shortName: 'Arbiter of Ash',
    category: 'pinnacle',
    defaultLevel: 82,
    defaultLevelNote: 'Benchmark L82 (WorldAreas base L74)',
    lifeMultiplierPct: 990,
    damageMultiplierPct: 450,
    poiseMultiplierPct: 1235,
    armourBonusPct: 20,
    resistances: Object.freeze({ cold: -15, fire: 45, lightning: 0, chaos: 0 }),
    varietyId: 'DemonClawBoss',
    varietyRow: 2201,
    resistanceSource: 'MinorFireResist Unique L76+ (+45% Fire) + MinorColdVuln Unique (-15% Cold)',
    sourceNote: 'Pinned 1.0.0.1 monster variety row 2201 (DemonClawBoss): Life 990%, Damage 450%, Poise 1235%, MonsterTypes Armour +20%, MonsterResistances MinorFireResist Unique (15% L1–63, 20% L64–75, 45% L76+) + MinorColdVuln Unique (-15% Cold).',
  },
  {
    id: 'xesht',
    name: 'Xesht, We That Are One',
    shortName: 'Xesht',
    category: 'pinnacle',
    defaultLevel: 82,
    defaultLevelNote: 'Benchmark L82 (WorldAreas base L79)',
    lifeMultiplierPct: 1440,
    damageMultiplierPct: 300,
    poiseMultiplierPct: 1700,
    armourBonusPct: 0,
    resistances: Object.freeze({ cold: 15, fire: 15, lightning: 15, chaos: 0 }),
    varietyId: 'ItThatReturned',
    varietyRow: 2193,
    resistanceSource: 'MinorAllElementalResists Unique (15/15/15/0)',
    sourceNote: 'Pinned 1.0.0.1 monster variety row 2193 (ItThatReturned): Life 1440%, Damage 300%, Poise 1700%, MonsterTypes Armour +0%, MonsterResistances MinorAllElementalResists Unique (15/15/15/0).',
  },
  {
    id: 'olroth',
    name: 'Olroth, Origin of the Fall',
    shortName: 'Olroth',
    category: 'pinnacle',
    defaultLevel: 82,
    defaultLevelNote: 'Benchmark L82 (endgame Expedition)',
    lifeMultiplierPct: 352,
    damageMultiplierPct: 300,
    poiseMultiplierPct: 703,
    armourBonusPct: 80,
    resistances: Object.freeze({ cold: 45, fire: 0, lightning: 0, chaos: 0 }),
    varietyId: 'Olroth',
    varietyRow: 534,
    resistanceSource: 'MinorColdResist Unique L76+ (+45% Cold)',
    sourceNote: 'Pinned 1.0.0.1 monster variety row 534 (Olroth): Life 352%, Damage 300%, Poise 703%, MonsterTypes Armour +80%, MonsterResistances MinorColdResist Unique (15% L1–63, 20% L64–75, 45% L76+).',
  },
  {
    id: 'king-in-the-mists',
    name: 'The King in the Mists',
    shortName: 'King in the Mists',
    category: 'pinnacle',
    defaultLevel: 82,
    defaultLevelNote: 'Benchmark L82 (WorldAreas base L80)',
    lifeMultiplierPct: 375,
    damageMultiplierPct: 188,
    poiseMultiplierPct: 468,
    armourBonusPct: 65,
    resistances: Object.freeze({ cold: 0, fire: 0, lightning: 0, chaos: 0 }),
    varietyId: 'VoodooKingBoss3MAP',
    varietyRow: 2006,
    resistanceSource: 'None (0/0/0/0)',
    sourceNote: 'Pinned 1.0.0.1 monster variety row 2006 (VoodooKingBoss3MAP): Life 375%, Damage 188%, Poise 468%, MonsterTypes Armour +65%, MonsterResistances None (0/0/0/0).',
  },
  {
    id: 'trialmaster',
    name: 'The Trialmaster',
    shortName: 'Trialmaster',
    category: 'pinnacle',
    defaultLevel: 80,
    defaultLevelNote: 'Benchmark L80 (Trial of Chaos)',
    lifeMultiplierPct: 750,
    damageMultiplierPct: 372,
    poiseMultiplierPct: 938,
    armourBonusPct: 50,
    resistances: Object.freeze({ cold: 30, fire: 30, lightning: 30, chaos: 0 }),
    varietyId: 'TheTrialmaster_',
    varietyRow: 2059,
    resistanceSource: 'MajorAllElementalResists Unique (30/30/30/0)',
    sourceNote: 'Pinned 1.0.0.1 monster variety row 2059 (TheTrialmaster_): Life 750%, Damage 372%, Poise 938%, MonsterTypes Armour +50%, MonsterResistances MajorAllElementalResists Unique (30/30/30/0).',
  },
  {
    id: 'zarokh',
    name: 'Zarokh, the Temporal',
    shortName: 'Zarokh',
    category: 'pinnacle',
    defaultLevel: 80,
    defaultLevelNote: 'Benchmark L80 (Trial of the Sekhemas)',
    lifeMultiplierPct: 750,
    damageMultiplierPct: 150,
    poiseMultiplierPct: 938,
    armourBonusPct: 0,
    resistances: Object.freeze({ cold: 15, fire: 15, lightning: 15, chaos: 0 }),
    varietyId: 'SilentSpiresApparition',
    varietyRow: 947,
    resistanceSource: 'MinorAllElementalResists Unique (15/15/15/0)',
    sourceNote: 'Pinned 1.0.0.1 monster variety row 947 (SilentSpiresApparition): Life 750%, Damage 150%, Poise 938%, MonsterTypes Armour +0%, MonsterResistances MinorAllElementalResists Unique (15/15/15/0).',
  },
] as const

export type BossPresetId = typeof rawBossPresets[number]['id']

export const bossPresets: readonly BossPresetDefinition[] = Object.freeze(
  rawBossPresets.map(entry => Object.freeze({ ...entry })),
)

export const bossPresetIds: readonly BossPresetId[] = Object.freeze(bossPresets.map(preset => preset.id))
export const mapBossPresets: readonly BossPresetDefinition[] = Object.freeze(bossPresets.filter(preset => preset.category === 'map'))
export const pinnacleBossPresets: readonly BossPresetDefinition[] = Object.freeze(bossPresets.filter(preset => preset.category === 'pinnacle'))

const bossPresetMap = new Map<BossPresetId, BossPresetDefinition>(bossPresets.map(preset => [preset.id, preset]))

export function isBossPresetId(value: unknown): value is BossPresetId {
  return typeof value === 'string' && bossPresetMap.has(value as BossPresetId)
}

export function getBossPresetDefinition(id: BossPresetId): BossPresetDefinition {
  const found = bossPresetMap.get(id)
  if (!found) {
    throw new Error(`Unknown endgame boss preset: ${String(id)}. Expected one of ${bossPresetIds.join(', ')}`)
  }
  return found
}

export interface ResolvedBossPreset {
  readonly id: BossPresetId
  readonly name: string
  readonly shortName: string
  readonly category: BossPresetCategory
  readonly level: number
  readonly defaultLevel: number
  readonly defaultLevelNote: string
  readonly life: number
  readonly armour: number
  readonly freezeThreshold: number
  readonly packFreezeThreshold: number
  readonly resistances: BossResistances
  readonly baselineBossDps: number
  readonly lifeMultiplierPct: number
  readonly damageMultiplierPct: number
  readonly poiseMultiplierPct: number
  readonly armourBonusPct: number
  readonly varietyId: string | null
  readonly varietyRow: number | null
  readonly resistanceSource: string
  readonly sourceNote: string
  readonly unmodeledNote: string
}

export function resolveBossPreset(id: string, overrideLevel?: number): ResolvedBossPreset {
  if (!isBossPresetId(id)) {
    throw new Error(`Unknown endgame boss preset: ${String(id)}. Expected one of ${bossPresetIds.join(', ')}`)
  }
  const def = getBossPresetDefinition(id)
  const level = overrideLevel === undefined ? def.defaultLevel : assertMonsterLevel(overrideLevel)
  const life = Math.round(
    monsterBaseLifeAtLevel(level) * monsterRarityLifeMultipliers.unique * (def.lifeMultiplierPct / 100),
  )
  const freezeThreshold = Math.floor(
    monsterBasePoiseAtLevel(level) * monsterRarityPoiseMultipliers.unique * (def.poiseMultiplierPct / 100),
  )
  const packFreezeThreshold = monsterBasePoiseAtLevel(level)
  const armour = Math.round(monsterArmourAtLevel(level) * (1 + def.armourBonusPct / 100))
  const baselineBossDps =
    monsterBaselineDpsAtLevel(level) * monsterRarityDamageMultipliers.unique * (def.damageMultiplierPct / 100)

  let resistances: BossResistances = { ...def.resistances }
  let resistanceSource = def.resistanceSource
  if (def.id === 'arbiter-of-ash') {
    const fire = resolveUniqueResistCurve(minorUniqueResistCurve, level)
    resistances = { cold: -15, fire, lightning: 0, chaos: 0 }
    resistanceSource = `MinorFireResist Unique ${minorUniqueResistTierLabel(level)} (+${fire}% Fire) + MinorColdVuln Unique (-15% Cold)`
  } else if (def.id === 'olroth') {
    const cold = resolveUniqueResistCurve(minorUniqueResistCurve, level)
    resistances = { cold, fire: 0, lightning: 0, chaos: 0 }
    resistanceSource = `MinorColdResist Unique ${minorUniqueResistTierLabel(level)} (+${cold}% Cold)`
  }

  return Object.freeze({
    id: def.id,
    name: def.name,
    shortName: def.shortName,
    category: def.category,
    level,
    defaultLevel: def.defaultLevel,
    defaultLevelNote: def.defaultLevelNote,
    life,
    armour,
    freezeThreshold,
    packFreezeThreshold,
    resistances: Object.freeze(resistances),
    baselineBossDps,
    lifeMultiplierPct: def.lifeMultiplierPct,
    damageMultiplierPct: def.damageMultiplierPct,
    poiseMultiplierPct: def.poiseMultiplierPct,
    armourBonusPct: def.armourBonusPct,
    varietyId: def.varietyId,
    varietyRow: def.varietyRow,
    resistanceSource,
    sourceNote: def.sourceNote,
    unmodeledNote: bossPresetUnmodeledNote,
  })
}

const wholeFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

export function formatBossPresetResistances(res: BossResistances): string {
  return `Cold ${res.cold}% · Fire ${res.fire}% · Lightning ${res.lightning}% · Chaos ${res.chaos}%`
}

export function formatBossPresetSummary(preset: ResolvedBossPreset): string {
  return `${preset.name} (L${preset.level}) · Life ${wholeFormat.format(preset.life)} · Armour ${wholeFormat.format(preset.armour)} (+${preset.armourBonusPct}%) · ${formatBossPresetResistances(preset.resistances)} · Freeze Poise ${wholeFormat.format(preset.freezeThreshold)}`
}
