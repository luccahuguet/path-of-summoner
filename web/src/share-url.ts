// Pure share-link codec: no DOM, so Node tests import it directly.
import { isBossPresetId } from './boss-presets.ts'
import { canonicalUniqueIds, findUniqueSlotConflicts, isUniqueItemId, type UniqueItemId } from './unique-items.ts'
import { ascendancyClassLabels, ascendancyOverrideForClass, defaultArmourBreakHorizonSeconds, defaultRageMode, defaultRankingObjective, infernalistNodeKeys, infernalistNodes, isAscendancyClass, isRageMode, isRankingObjective, lichMaxManaLimit, lichNodeKeys, lichNodes, lichUnscoredNodeKeys, mapModifierLimits, rageModes, sceptreAddedMax, sceptreModLimits, type DamageMetric, type HitRange, type InfernalistAscendancyOverrides, type InfernalistNodeKey, type LichAscendancyOverrides, type LichNodeKey, type MapModifiers, type RankingObjective, type SceptreMods } from './minion-budget.ts'
import { comparisonCaseLabels, prepareMinionComparison, type MinionComparisonCase, type MinionComparisonResearch } from './minion-comparison.ts'
import { attributeLabels, canonicalAscendancy, canonicalAttributeLimits, canonicalMapModifiers, canonicalProgressionStage, canonicalSceptreMods, canonicalSkillGemsByLevel, canonicalSupportGemsByLevel, defaultGemLevel, defaultGemQuality, defaultProgressionStage, defaultPublicJournal, defaultSupportSockets, getProgressionStage, isKnownReservationPassive, isProgressionStage, omitDisabledMinionOverrides, skillGemLevels, supportAttributes, supportGemLevels, type Attribute, type CustomReservationModifier, type PlanningJournal, type PlanningOverrides, type SkillGemLevel, type SkillGemLevelCount, type SupportGemLevel, type SupportGemLevelCount } from './minion-planning.ts'

export interface ShareState {
  overrides: PlanningOverrides
  metric: DamageMetric
  // Optional for encoders. Omitted means Balanced.
  objective?: RankingObjective
  case: MinionComparisonCase
  includeSupportVariants: boolean
}
export type ShareVersion = '1' | '2' | '3' | '4'
export interface ShareDecodeResult { hasParams: boolean; version?: ShareVersion; state?: ShareState & { objective: RankingObjective }; error?: string; notices?: string[] }

export const shareVersion = '4'
export const legacyV1FreeWarriors = 2
export const legacyV2FreeWarriors = 0
export const legacyPreV4Spirit = 100
export const legacyPreV4GemLevelBonus = 0
const defaultStage = getProgressionStage(defaultProgressionStage)
// Public calculator defaults. A link omits any field equal to these values.
export const publicDefaultBudget = {
  spirit: defaultStage.spirit,
  free_warriors_from_sceptre: defaultStage.free_warriors_from_sceptre,
  bones_of_ullr_efficiency_percent: 0,
  gem_level_bonus: defaultStage.gem_level_bonus,
}
export const publicDefaultLevels = { effective_level: defaultStage.effective_level, warrior_follows_common_level: true }
export const publicDefaultInputs: PlanningOverrides = {
  ...publicDefaultLevels,
  ...publicDefaultBudget,
  groups: { warrior: { effective_level: defaultStage.effective_level + defaultStage.gem_level_bonus } },
}
const metrics: DamageMetric[] = ['averageDps', 'singleTarget', 'multipleMobs']
const defaultState = { metric: 'averageDps' as DamageMetric, case: 'default' as MinionComparisonCase, includeSupportVariants: false }

// Fixed parameter order keeps identical setups on identical URLs.
const params = ['v', 'stage', 'spirit', 'fw', 'disc', 'smods', 'asc', 'mmods', 'boss', 'uniq', 'lvl', 'bonus', 'qual', 'skinv', 'sock', 'maxsup', 'supinv', 'attr', 'full', 'loyal', 'ullr', 'wfollow', 'wsceptre', 'wlvl', 'passives', 'on', 'off', 'pin', 'nosup', 'custom', 'target', 'combat', 'rmode', 'groups', 'metric', 'obj', 'case', 'variants'] as const
type Param = typeof params[number]
const infernalistTokenToKey: Record<string, InfernalistNodeKey> = Object.fromEntries(
  infernalistNodeKeys.map(key => [infernalistNodes[key].token, key]),
) as Record<string, InfernalistNodeKey>
const lichTokenToKey: Record<string, LichNodeKey> = Object.fromEntries(
  lichNodeKeys.map(key => [lichNodes[key].token, key]),
) as Record<string, LichNodeKey>
const sceptreModParamKeys = ['dmg', 'as', 'cs', 'life', 'phys', 'fire', 'cold', 'ltng'] as const
const sceptreModScalarParams = {
  dmg: 'ally_damage_percent',
  as: 'ally_attack_speed_percent',
  cs: 'ally_cast_speed_percent',
  life: 'minion_life_percent',
} as const
const sceptreModRangeParams = {
  phys: 'ally_added_attack_physical',
  fire: 'ally_added_attack_fire',
  cold: 'ally_added_attack_cold',
  ltng: 'ally_added_attack_lightning',
} as const
const mapModParamKeys = ['ele', 'life', 'ail', 'crit', 'dmg', 'spd', 'extra'] as const
const mapModParams = {
  ele: 'monster_elemental_resistance_pct',
  life: 'monster_more_life_pct',
  ail: 'monster_ailment_threshold_pct',
  crit: 'monster_reduced_extra_crit_pct',
  dmg: 'monster_damage_pct',
  spd: 'monster_speed_pct',
  extra: 'monster_extra_damage_pct',
} as const
const supportLevelKeys = ['1', '2', '3', '4', '5'] as const
const skillLevelKeys = skillGemLevels.map(String)
const attributeParamByName: Record<Attribute, 'str' | 'dex' | 'int'> = { strength: 'str', dexterity: 'dex', intelligence: 'int' }
const attributeNameByParam: Record<string, Attribute> = { str: 'strength', dex: 'dexterity', int: 'intelligence' }
const attributeParamKeys = ['str', 'dex', 'int'] as const
const targetKeys = ['armour', 'chaos_resistance', 'cold_resistance', 'fire_resistance', 'freeze_threshold', 'level', 'life', 'lightning_resistance'] as const
const combatEnums: Record<string, readonly string[]> = { uptime_basis: ['conditional', 'encounter'], pack_formation: ['ideal', 'compact', 'spread'], unknown_pack_coverage: ['primary', 'all'], rage_mode: rageModes }
const combatNumbers = ['armour_break_horizon_seconds', 'armour_break_uptime', 'enemy_cold_resistance', 'freeze_threshold', 'freeze_window', 'ice_armour_uptime', 'lightning_firing_uptime', 'pack_radius_metres', 'pack_targets', 'ranged_firing_uptime', 'shock_uptime', 'warrior_attack_uptime']
const combatKeys = [...Object.keys(combatEnums), ...combatNumbers, 'pierce_followthrough'].sort()
const customKeys = ['id', 'name', 'percent', 'scope', 'group', 'node_id']
const groupKeys = ['effective_level', 'support_sockets', 'base_spirit', 'presence', 'unlocked']
const presenceKeys = ['present', 'acting', 'evidence']
const evidenceKeys = ['source', 'patch', 'confidence', 'note']

// Public documentation for every share-link parameter. Typed by Param so adding a parameter
// without documenting it fails typecheck, and the /wiki/developers/ table renders from here.
export interface ShareParamDoc {
  meaning: string
  // Share versions whose decoder reads this parameter.
  versions: readonly ShareVersion[]
  versionNote?: string
}
const stageVersions: readonly ShareVersion[] = ['3', shareVersion]
const allShareVersions: readonly ShareVersion[] = ['1', '2', '3', shareVersion]
const keyList = (keys: readonly string[]) => keys.join(', ')
export const shareParams: readonly Param[] = params
export const shareParamDocs: Readonly<Record<Param, ShareParamDoc>> = {
  v: { meaning: `Share link format version. New links write v=${shareVersion}, and older v=1 through v=3 links still load.`, versions: allShareVersions, versionNote: 'v=1 links also keep Infernal Hound unlocked for non-Infernalist setups unless groups.hound.unlocked=false is explicit.' },
  stage: { meaning: 'Step 0 progression stage preset id. Omitted means the default stage.', versions: stageVersions, versionNote: 'Versions 1 and 2 ignore it.' },
  spirit: { meaning: `Total Spirit. Omitted means ${legacyPreV4Spirit} in v=1 through v=3 and ${publicDefaultBudget.spirit} in v=${shareVersion}.`, versions: allShareVersions },
  fw: { meaning: 'Free Skeletal Warriors granted by the sceptre at 0 Spirit.', versions: allShareVersions, versionNote: `Omitted means ${legacyV2FreeWarriors} in v=2 and ${legacyV1FreeWarriors} in v=1 and v=3. In v=${shareVersion}, omitted means ${publicDefaultBudget.free_warriors_from_sceptre}.` },
  disc: { meaning: 'Stoic Sceptre Discipline aura gem level.', versions: allShareVersions },
  smods: { meaning: `Sceptre ally modifiers as key:value pairs (${keyList(sceptreModParamKeys)}). Added damage keys take a min-max range.`, versions: allShareVersions },
  asc: { meaning: 'Ascendancy class, plus dot-separated node tokens for Infernalist and Lich.', versions: allShareVersions },
  mmods: { meaning: `Waystone map modifiers as key:value pairs (${keyList(mapModParamKeys)}).`, versions: allShareVersions },
  boss: { meaning: 'Endgame boss preset id.', versions: allShareVersions },
  uniq: { meaning: 'Comma-separated unique item ids.', versions: allShareVersions },
  lvl: { meaning: `Common minion gem level. Omitted means ${defaultGemLevel}.`, versions: allShareVersions },
  bonus: { meaning: `+ Minion skill levels from gear. Omitted means ${legacyPreV4GemLevelBonus} in v=1 through v=3 and ${publicDefaultBudget.gem_level_bonus} in v=${shareVersion}.`, versions: allShareVersions },
  qual: { meaning: 'Common gem quality percent.', versions: allShareVersions },
  skinv: { meaning: 'Owned Uncut Skill Gems by level as LEVELxCOUNT entries, where inf means unlimited.', versions: allShareVersions },
  sock: { meaning: `Default support sockets per skill. Omitted means ${defaultSupportSockets}.`, versions: allShareVersions },
  maxsup: { meaning: 'Total support gem limit across the lineup.', versions: allShareVersions },
  supinv: { meaning: `Owned Uncut Support Gems by tier as level:count pairs (${keyList(supportLevelKeys)}), where inf means unlimited.`, versions: allShareVersions },
  attr: { meaning: `Attribute limits as key:value pairs (${keyList(attributeParamKeys)}).`, versions: allShareVersions },
  full: { meaning: 'Set to 1 to require full support sets.', versions: allShareVersions },
  loyal: { meaning: 'Set to 1 when the Loyal Pack passive is allocated.', versions: allShareVersions },
  ullr: { meaning: 'Bones of Ullr reservation efficiency percent.', versions: allShareVersions },
  wfollow: { meaning: 'Set to 0 when the sceptre Skeletal Warrior level does not follow the common gem level.', versions: allShareVersions },
  wsceptre: { meaning: 'Sceptre Skeletal Warrior level before + Minion skill levels. Needs wfollow=0.', versions: allShareVersions },
  wlvl: { meaning: 'Fixed Skeletal Warrior effective level. Needs wfollow=0 and cannot be combined with wsceptre.', versions: allShareVersions },
  passives: { meaning: 'Comma-separated reservation passive tree node ids.', versions: allShareVersions },
  on: { meaning: 'Comma-separated minion ids added to the summoned pool. Adding hound also unlocks Infernal Hound for non-Infernalist setups unless groups.hound.unlocked=false is explicit.', versions: allShareVersions },
  off: { meaning: 'Comma-separated minion ids removed from the summoned pool.', versions: allShareVersions },
  pin: { meaning: 'Comma-separated minion ids every ranked lineup must include.', versions: allShareVersions },
  nosup: { meaning: 'Comma-separated excluded support tokens, or all to exclude every support.', versions: allShareVersions },
  custom: { meaning: `Custom reservation modifier rows as JSON (${keyList(customKeys)}).`, versions: allShareVersions },
  target: { meaning: `Custom enemy target as key:value pairs (${keyList(targetKeys)}).`, versions: allShareVersions },
  combat: { meaning: `Advanced combat assumptions as key:value pairs (${keyList(combatKeys)}).`, versions: allShareVersions },
  rmode: { meaning: `Rage mode (${keyList(rageModes)}). Omitted means ${defaultRageMode}.`, versions: allShareVersions },
  groups: { meaning: `Per-minion settings as JSON keyed by minion id (${keyList(groupKeys)}).`, versions: allShareVersions },
  metric: { meaning: `Rank for metric (${keyList(metrics)}). Omitted means ${defaultState.metric}.`, versions: allShareVersions },
  obj: { meaning: `Score priority id. Omitted means ${defaultRankingObjective}.`, versions: allShareVersions },
  case: { meaning: `Sensitivity preset (${keyList(Object.keys(comparisonCaseLabels))}). Omitted means ${defaultState.case}.`, versions: allShareVersions },
  variants: { meaning: 'Set to 1 to include support variants in the search.', versions: allShareVersions },
}

type Plain = Record<string, unknown>
type GroupOverride = NonNullable<PlanningOverrides['groups']>[string]
const isObject = (value: unknown): value is Plain => value !== null && typeof value === 'object' && !Array.isArray(value)
const defined = <T extends object>(value: T | undefined) => Object.fromEntries(Object.entries(value ?? {}).filter(([, v]) => v !== undefined)) as T
const sortKeys = (value: unknown): unknown => Array.isArray(value) ? value.map(sortKeys)
  : isObject(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, sortKeys(v)])) : value
const stableJson = (value: unknown) => JSON.stringify(sortKeys(value))
// Readable support tokens: Elemental Army becomes elemental-army.
export const supportToken = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const sortedUnique = (values: string[] | undefined) => [...new Set(values ?? [])].sort()

// The applied form the calculator uses: base budget and levels are explicit, neutral optional fields are omitted,
// undefined entries are dropped and legacy fields the search ignores (purchases, group quality/base level) are removed.
export function canonicalShareOverrides(overrides: PlanningOverrides): PlanningOverrides {
  const effectiveLevel = overrides.effective_level ?? defaultGemLevel
  const bonus = overrides.gem_level_bonus ?? publicDefaultBudget.gem_level_bonus
  const follows = overrides.warrior_follows_common_level === true
  const result: PlanningOverrides = {
    effective_level: effectiveLevel, warrior_follows_common_level: follows,
    spirit: overrides.spirit ?? publicDefaultBudget.spirit,
    free_warriors_from_sceptre: overrides.free_warriors_from_sceptre ?? publicDefaultBudget.free_warriors_from_sceptre,
    bones_of_ullr_efficiency_percent: overrides.bones_of_ullr_efficiency_percent ?? publicDefaultBudget.bones_of_ullr_efficiency_percent,
    gem_level_bonus: bonus,
  }
  const stage = canonicalProgressionStage(overrides.stage)
  if (stage !== undefined && stage !== defaultProgressionStage) result.stage = stage
  if (overrides.discipline_level !== undefined) result.discipline_level = overrides.discipline_level
  const sceptreMods = canonicalSceptreMods(overrides.sceptre_mods)
  if (sceptreMods) result.sceptre_mods = sceptreMods
  const ascendancy = canonicalAscendancy(overrides.ascendancy)
  if (ascendancy) result.ascendancy = ascendancy
  const mapMods = canonicalMapModifiers(overrides.map_mods)
  if (mapMods) result.map_mods = mapMods
  const uniques = canonicalUniqueIds(overrides.uniques)
  if (uniques) result.uniques = uniques
  if (overrides.quality !== undefined && overrides.quality !== defaultGemQuality) result.quality = overrides.quality
  const skillByLevel = canonicalSkillGemsByLevel(overrides.skill_gems_by_level)
  if (skillByLevel) result.skill_gems_by_level = skillByLevel
  if (overrides.support_sockets !== undefined && overrides.support_sockets !== defaultSupportSockets) result.support_sockets = overrides.support_sockets
  const byLevel = canonicalSupportGemsByLevel(overrides.support_gems_by_level)
  if (byLevel) result.support_gems_by_level = byLevel
  else if (overrides.max_support_gems !== undefined) result.max_support_gems = overrides.max_support_gems
  const attributes = canonicalAttributeLimits(overrides.attributes)
  if (attributes) result.attributes = attributes
  if (overrides.require_full_supports === true) result.require_full_supports = true
  if (overrides.loyal_pack === true) result.loyal_pack = true
  const pinned = sortedUnique(overrides.required_groups), excluded = sortedUnique(overrides.excluded_supports)
  if (pinned.length) result.required_groups = pinned
  if (excluded.length) result.excluded_supports = excluded
  const passives = [...overrides.reservation_efficiency?.passives ?? []].sort((a, b) => a - b)
  const custom = (overrides.reservation_efficiency?.custom ?? []).map(row => defined(row) as CustomReservationModifier)
  if (passives.length || custom.length) result.reservation_efficiency = { ...passives.length ? { passives } : {}, ...custom.length ? { custom } : {} }
  const target = defined(overrides.target), combat = defined(overrides.combat)
  if (combat.armour_break_horizon_seconds === defaultArmourBreakHorizonSeconds) delete combat.armour_break_horizon_seconds
  if (combat.rage_mode === defaultRageMode) delete combat.rage_mode
  if (Object.keys(target).length) result.target = target
  if (Object.keys(combat).length) result.combat = combat
  const groups: NonNullable<PlanningOverrides['groups']> = {}
  for (const [id, { base_level: _level, quality: _quality, presence, ...settings }] of Object.entries(overrides.groups ?? {})) {
    const group: GroupOverride = defined(settings)
    const { evidence, ...fractions } = presence ?? {}
    const cleanPresence = { ...defined(fractions), ...evidence === undefined ? {} : { evidence } }
    if (Object.keys(cleanPresence).length) group.presence = cleanPresence
    if (Object.keys(group).length) groups[id] = group
  }
  if (follows) {
    groups.warrior = { ...groups.warrior, effective_level: effectiveLevel + bonus }
    result.groups = groups
  } else if (overrides.warrior_sceptre_level !== undefined) {
    result.warrior_sceptre_level = overrides.warrior_sceptre_level
    if (groups.warrior) {
      const { effective_level: _ignored, ...restWarrior } = groups.warrior
      if (Object.keys(restWarrior).length) groups.warrior = restWarrior
      else delete groups.warrior
    }
    if (Object.keys(groups).length) result.groups = groups
  } else {
    const warriorLevel = overrides.groups?.warrior?.effective_level ?? effectiveLevel + bonus
    groups.warrior = { ...groups.warrior, effective_level: warriorLevel }
    result.groups = groups
  }
  return result
}

// Leave URL-safe separators readable. Escape characters that break links in chat and Markdown.
const encodeValue = (value: string) => encodeURIComponent(value).replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const formatNumber = (value: number) => {
  if (Number.isInteger(value)) return String(value)
  const raw = String(value)
  if (!/[eE]/.test(raw)) return raw
  return value.toFixed(10).replace(/\.?0+$/, '') || '0'
}
function parseDecimalParts(raw: string): { sig: string; point: bigint } | null {
  const match = raw.match(/^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/)
  if (!match) return null
  const [, intPart, fracPart = '', expPart] = match
  const full = intPart + fracPart
  const firstNonZero = full.search(/[1-9]/)
  if (firstNonZero === -1) return { sig: '', point: 0n }
  const sig = full.slice(firstNonZero).replace(/0+$/, '')
  const exp = expPart ? BigInt(expPart) : 0n
  const point = BigInt(intPart.length - firstNonZero) + exp
  return { sig, point }
}
// Exact base-10 decimal shift for lossless fraction <-> percent encoding in share URLs.
function shiftDecimalString(raw: string, places: number): string {
  const parsed = parseDecimalParts(raw)
  if (!parsed) return raw
  if (!parsed.sig) return '0'
  const point = parsed.point + BigInt(places)
  if (point < -350n) return '0'
  if (point <= -6n || point > 21n) {
    const mantissa = parsed.sig.length > 1 ? `${parsed.sig[0]}.${parsed.sig.slice(1)}` : parsed.sig
    return `${mantissa}e${(point - 1n).toString()}`
  }
  const p = Number(point)
  if (p <= 0) return `0.${'0'.repeat(-p)}${parsed.sig}`
  if (p >= parsed.sig.length) return `${parsed.sig}${'0'.repeat(p - parsed.sig.length)}`
  return `${parsed.sig.slice(0, p)}.${parsed.sig.slice(p)}`
}
const isExactDecimalFractionInUnitInterval = (percentStr: string): boolean => {
  const parsed = parseDecimalParts(percentStr)
  if (!parsed) return false
  if (!parsed.sig) return true
  const fractionPoint = parsed.point - 2n
  return fractionPoint <= 0n || (fractionPoint === 1n && parsed.sig === '1')
}
const encodeUptimeToken = (fraction: number) => `u${shiftDecimalString(String(fraction), 2).replace('.', '_')}`
const pairs = (entries: [string, string][]) => entries.map(([key, value]) => `${key}:${value}`).join(',')

export function encodeShareUrl(state: ShareState, research?: Pick<MinionComparisonResearch, 'planning_catalog'>, options?: { explicitDefault?: boolean }) {
  const o = canonicalShareOverrides(research ? omitDisabledMinionOverrides(state.overrides, research.planning_catalog).overrides : state.overrides)
  const values: Partial<Record<Param, string>> = {}
  const number = (param: Param, value: number | undefined, neutral?: number) => { if (value !== undefined && value !== neutral) values[param] = formatNumber(value) }
  if (o.stage !== undefined && o.stage !== defaultProgressionStage) values.stage = o.stage
  number('spirit', o.spirit, publicDefaultBudget.spirit)
  number('fw', o.free_warriors_from_sceptre, publicDefaultBudget.free_warriors_from_sceptre)
  number('disc', o.discipline_level)
  if (o.sceptre_mods) {
    const smEntries: [string, string][] = []
    for (const [shortKey, field] of Object.entries(sceptreModScalarParams) as [keyof typeof sceptreModScalarParams, keyof SceptreMods][]) {
      const value = o.sceptre_mods[field] as number | undefined
      if (value !== undefined && value > 0) smEntries.push([shortKey, formatNumber(value)])
    }
    for (const [shortKey, field] of Object.entries(sceptreModRangeParams) as [keyof typeof sceptreModRangeParams, keyof SceptreMods][]) {
      const range = o.sceptre_mods[field] as HitRange | undefined
      if (range && (range[0] > 0 || range[1] > 0)) smEntries.push([shortKey, `${formatNumber(range[0])}-${formatNumber(range[1])}`])
    }
    if (smEntries.length) values.smods = pairs(smEntries)
  }
  if (o.ascendancy?.class === 'infernalist') {
    const tokens: string[] = ['inf']
    for (const key of infernalistNodeKeys) {
      if (o.ascendancy[key]) tokens.push(infernalistNodes[key].token)
    }
    values.asc = tokens.join('.')
  } else if (o.ascendancy?.class === 'lich') {
    const tokens: string[] = ['lich']
    if (o.ascendancy.necromantic_conduit) {
      tokens.push(lichNodes.necromantic_conduit.token)
      if (o.ascendancy.necromantic_conduit_uptime && o.ascendancy.necromantic_conduit_uptime > 0) {
        tokens.push(encodeUptimeToken(o.ascendancy.necromantic_conduit_uptime))
      }
    }
    if (o.ascendancy.blackened_heart) {
      tokens.push(lichNodes.blackened_heart.token)
      if (o.ascendancy.max_mana && o.ascendancy.max_mana > 0) {
        tokens.push(`m${formatNumber(o.ascendancy.max_mana)}`)
      }
    }
    for (const key of lichUnscoredNodeKeys) {
      if (o.ascendancy[key]) tokens.push(lichNodes[key].token)
    }
    values.asc = tokens.join('.')
  } else if (o.ascendancy) {
    values.asc = o.ascendancy.class
  }
  if (o.map_mods) {
    const mmEntries: [string, string][] = []
    for (const [shortKey, field] of Object.entries(mapModParams) as [keyof typeof mapModParams, keyof MapModifiers][]) {
      const value = o.map_mods[field]
      if (value !== undefined && Number.isInteger(value) && value > 0) mmEntries.push([shortKey, String(value)])
    }
    if (mmEntries.length) values.mmods = pairs(mmEntries)
  }
  if (o.uniques?.length) values.uniq = o.uniques.join(',')
  number('lvl', o.effective_level, defaultGemLevel)
  number('bonus', o.gem_level_bonus, publicDefaultBudget.gem_level_bonus)
  number('qual', o.quality)
  if (o.skill_gems_by_level) values.skinv = skillGemLevels.filter(level => o.skill_gems_by_level![level] !== undefined).map(level => {
    const count = o.skill_gems_by_level![level]!
    return `${level}x${count === 'unlimited' ? 'inf' : formatNumber(count)}`
  }).join(',')
  number('sock', o.support_sockets)
  number('maxsup', o.max_support_gems)
  if (o.support_gems_by_level) values.supinv = pairs(supportGemLevels.filter(level => o.support_gems_by_level![level] !== undefined).map(level => {
    const count = o.support_gems_by_level![level]!
    return [String(level), count === 'unlimited' ? 'inf' : formatNumber(count)]
  }))
  if (o.attributes) values.attr = pairs(supportAttributes.filter(attr => o.attributes![attr] !== undefined).map(attr => [attributeParamByName[attr], formatNumber(o.attributes![attr]!)]))
  if (o.require_full_supports === true) values.full = '1'
  if (o.loyal_pack) values.loyal = '1'
  number('ullr', o.bones_of_ullr_efficiency_percent, publicDefaultBudget.bones_of_ullr_efficiency_percent)
  const { warrior: { effective_level: warriorLevel, ...warrior } = {}, ...otherGroups } = o.groups ?? {}
  if (!o.warrior_follows_common_level) {
    values.wfollow = '0'
    if (o.warrior_sceptre_level !== undefined) values.wsceptre = formatNumber(o.warrior_sceptre_level)
    else number('wlvl', warriorLevel, o.effective_level! + o.gem_level_bonus!)
  }
  if (o.reservation_efficiency?.passives) values.passives = o.reservation_efficiency.passives.join(',')
  const groups: Record<string, GroupOverride> = { ...otherGroups, warrior }
  const pool = (included: boolean) => Object.keys(groups).filter(id => groups[id].summoned === included).sort().join(',')
  if (pool(true)) values.on = pool(true)
  if (pool(false)) values.off = pool(false)
  if (o.required_groups) values.pin = o.required_groups.join(',')
  if (o.excluded_supports) {
    const tokens = o.excluded_supports.map(supportToken).sort()
    const catalogSupports = research?.planning_catalog.supports
    const tokenSet = new Set(tokens)
    const allExcluded = Boolean(
      catalogSupports?.length
      && tokens.length === catalogSupports.length
      && tokenSet.size === catalogSupports.length
      && catalogSupports.every(support => tokenSet.has(supportToken(support.name))),
    )
    values.nosup = allExcluded ? 'all' : tokens.join(',')
  }
  if (o.reservation_efficiency?.custom) values.custom = stableJson(o.reservation_efficiency.custom)
  if (o.target) {
    const { boss_preset: bossPreset, ...numericTarget } = o.target
    if (bossPreset !== undefined) values.boss = bossPreset
    const targetEntries = Object.keys(numericTarget).sort().map(key => [key, formatNumber(numericTarget[key as keyof typeof numericTarget]!)] as [string, string])
    if (targetEntries.length) values.target = pairs(targetEntries)
  }
  if (o.combat) {
    const { rage_mode: rageMode, ...restCombat } = o.combat
    if (rageMode !== undefined && rageMode !== defaultRageMode) values.rmode = rageMode
    const combatEntries = Object.keys(restCombat).sort().map(key => {
      const value = restCombat[key as keyof typeof restCombat]
      return [key, typeof value === 'boolean' ? value ? '1' : '0' : typeof value === 'number' ? formatNumber(value) : String(value)] as [string, string]
    })
    if (combatEntries.length) values.combat = pairs(combatEntries)
  }
  const settings = Object.fromEntries(
    Object.entries(groups)
      .map(([id, { summoned, unlocked, ...rest }]) => {
        const encodedUnlocked = id === 'hound' && summoned === true && unlocked === undefined && o.ascendancy?.class !== 'infernalist'
          ? false
          : unlocked
        const keepUnlocked = encodedUnlocked !== undefined
          && !(id === 'hound' && encodedUnlocked === true && summoned === true && o.ascendancy?.class !== 'infernalist')
        return [id, { ...rest, ...(keepUnlocked ? { unlocked: encodedUnlocked } : {}) }]
      })
      .filter(([, rest]) => Object.keys(rest as object).length),
  )
  if (Object.keys(settings).length) values.groups = stableJson(settings)
  if (state.metric !== defaultState.metric) values.metric = state.metric
  const objective = state.objective === undefined ? defaultRankingObjective : state.objective
  if (!isRankingObjective(objective)) throw new Error('Priority is not a known option.')
  if (objective !== defaultRankingObjective) values.obj = objective
  if (state.case !== defaultState.case) values.case = state.case
  if (state.includeSupportVariants) values.variants = '1'
  if (!Object.keys(values).length) return options?.explicitDefault ? `?v=${shareVersion}` : ''
  values.v = shareVersion
  return `?${params.filter(param => values[param] !== undefined).map(param => `${param}=${encodeValue(values[param]!)}`).join('&')}`
}

class ShareError extends Error {}
const fail = (message: string): never => { throw new ShareError(message) }
const decimal = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const parseNumber = (raw: string, label: string) => {
  const value = Number(raw)
  if (!decimal.test(raw) || !Number.isFinite(value)) fail(`${label} must be a finite number.`)
  return value === 0 ? 0 : value
}
const parseInteger = (raw: string, label: string, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  const value = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) fail(`${label} must be a whole number${max !== Number.MAX_SAFE_INTEGER ? ` from ${min} to ${max}` : min ? ` of at least ${min}` : ''}.`)
  return value
}
const parseInventoryCount = (raw: string, label: string): SupportGemLevelCount & SkillGemLevelCount => {
  if (raw === 'inf') return 'unlimited'
  const value = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 0) fail(`${label} must be a whole number or inf.`)
  return value
}
const parseFlag = (raw: string, label: string) => raw === '1' ? true : raw === '0' ? false : fail(`${label} must be 0 or 1.`)
const parseList = (raw: string, label: string) => {
  const items = raw.split(',')
  if (items.some(item => !item) || new Set(items).size !== items.length) fail(`${label} has an empty or repeated entry.`)
  return items
}
const parsePairs = (raw: string, allowed: readonly string[], label: string) => {
  const entries = parseList(raw, label).map(item => {
    const split = item.indexOf(':')
    const key = item.slice(0, split), value = item.slice(split + 1)
    if (split < 1 || !allowed.includes(key)) fail(`${label} has an unknown field.`)
    return [key, value] as const
  })
  if (new Set(entries.map(([key]) => key)).size !== entries.length) fail(`${label} repeats a field.`)
  return entries
}
const parseJson = (raw: string, label: string) => {
  try { return JSON.parse(raw) as unknown }
  catch { return fail(`${label} is not valid JSON.`) }
}
const onlyKeys = (value: unknown, allowed: string[], label: string): Plain => {
  if (!isObject(value)) fail(`${label} must be an object.`)
  if (Object.keys(value as Plain).some(key => !allowed.includes(key))) fail(`${label} has an unknown field.`)
  return value as Plain
}

export function decodeShareUrl(search: string, research: MinionComparisonResearch, journal: PlanningJournal = defaultPublicJournal): ShareDecodeResult {
  let query: URLSearchParams
  try { query = new URLSearchParams(search) } catch { return { hasParams: false } }
  const version = query.get('v')
  const hasStage = stageVersions.some(stageVersion => stageVersion === version)
  const relevantParams = hasStage ? params : params.filter(param => param !== 'stage')
  if (!relevantParams.some(param => query.has(param))) return { hasParams: false }
  try {
    if (query.getAll('v').length > 1) fail('The v setting appears more than once.')
    const raw = (param: Param) => query.get(param) ?? undefined
    if (version === null) fail('Shared link is missing its version.')
    if (!allShareVersions.some(supported => supported === version)) fail('Shared link version is not supported.')
    for (const param of relevantParams) if (query.getAll(param).length > 1) fail(`The ${param} setting appears more than once.`)
    const groupIds = research.planning_catalog.skills.map(skill => skill.id)
    const overrides: PlanningOverrides = {}
    if (hasStage) {
      const rawStage = raw('stage')
      if (rawStage !== undefined) {
        if (!isProgressionStage(rawStage)) return fail('Progression stage is not a known option.')
        overrides.stage = rawStage
      }
    }
    const integerParam = (param: Param, label: string, min = 0, max?: number) => { const value = raw(param); return value === undefined ? undefined : parseInteger(value, label, min, max) }
    overrides.spirit = integerParam('spirit', 'Spirit') ?? (version === shareVersion ? publicDefaultBudget.spirit : legacyPreV4Spirit)
    overrides.free_warriors_from_sceptre = integerParam('fw', 'Free Warriors')
    overrides.discipline_level = integerParam('disc', 'Discipline level', 1, 20)
    // Legacy defaults also apply when disc is present so v=1 retains the sceptre-overlap diagnostic.
    if (version !== shareVersion) overrides.free_warriors_from_sceptre ??= version === '2' ? legacyV2FreeWarriors : legacyV1FreeWarriors
    if (raw('smods') !== undefined) {
      const nonnegDecimal = /^(?:\d+\.?\d*|\.\d+)$/
      const rangePattern = /^((?:\d+\.?\d*|\.\d+))-((?:\d+\.?\d*|\.\d+))$/
      const mods: SceptreMods = {}
      for (const [key, value] of parsePairs(raw('smods')!, sceptreModParamKeys, 'Sceptre ally mods')) {
        if (Object.hasOwn(sceptreModScalarParams, key)) {
          const field = sceptreModScalarParams[key as keyof typeof sceptreModScalarParams]
          const max = sceptreModLimits[field]
          const num = Number(value)
          if (!nonnegDecimal.test(value) || !Number.isFinite(num) || num < 0 || num > max) {
            fail(`Sceptre ally mod ${key} must be a finite number from 0 to ${max}.`)
          }
          mods[field] = num === 0 ? 0 : num
        } else {
          const field = sceptreModRangeParams[key as keyof typeof sceptreModRangeParams]
          const match = value.match(rangePattern)
          if (!match) return fail(`Sceptre ally mod ${key} must be a min-max range.`)
          const min = Number(match[1]), max = Number(match[2])
          if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < 0 || min > max || max > sceptreAddedMax) {
            fail(`Sceptre ally mod ${key} must be a valid min-max range from 0 to ${sceptreAddedMax}.`)
          }
          mods[field] = [min === 0 ? 0 : min, max === 0 ? 0 : max]
        }
      }
      overrides.sceptre_mods = mods
    }
    if (raw('asc') !== undefined) {
      const rawAsc = raw('asc')!
      if (!rawAsc) fail('Ascendancy has an empty token.')
      let classToken: string
      let nodeTokens: string[]
      if (rawAsc.includes(':')) {
        const colonParts = rawAsc.split(':')
        if (colonParts.length !== 2 || !colonParts[0] || !colonParts[1]) fail('Ascendancy has an empty token.')
        classToken = colonParts[0]
        nodeTokens = colonParts[1].split(',')
        if (nodeTokens.some(token => !token)) fail('Ascendancy has an empty token.')
      } else {
        const tokens = rawAsc.split('.')
        if (!tokens.length || tokens.some(token => !token)) fail('Ascendancy has an empty token.')
        ;[classToken, ...nodeTokens] = tokens
      }
      if (classToken === 'inf' || classToken === 'infernalist') {
        if (new Set(nodeTokens).size !== nodeTokens.length) fail('Ascendancy repeats a node token.')
        const ascendancy: InfernalistAscendancyOverrides = { class: 'infernalist' }
        for (const token of nodeTokens) {
          if (!Object.hasOwn(infernalistTokenToKey, token)) fail(`Ascendancy has an unknown token: ${token}.`)
          ascendancy[infernalistTokenToKey[token]] = true
        }
        overrides.ascendancy = ascendancy
      } else if (classToken === 'lich') {
        const seenFlags = new Set<string>()
        let sawUptime = false
        let sawMaxMana = false
        const ascendancy: LichAscendancyOverrides = { class: 'lich' }
        for (const token of nodeTokens) {
          if (Object.hasOwn(lichTokenToKey, token)) {
            if (seenFlags.has(token)) fail('Ascendancy repeats a node token.')
            seenFlags.add(token)
            ascendancy[lichTokenToKey[token]] = true
          } else if (token.startsWith('u')) {
            if (sawUptime) fail('Ascendancy repeats the Necromantic Conduit uptime token.')
            const match = token.match(/^u(\d+(?:_\d+)?(?:[eE][+-]?\d+)?)$/)
            if (!match) return fail(`Ascendancy uptime token is invalid: ${token}.`)
            const percentStr = match[1].replace('_', '.')
            if (!isExactDecimalFractionInUnitInterval(percentStr)) fail('Necromantic Conduit uptime must be from 0 to 100%.')
            const fraction = Number(shiftDecimalString(percentStr, -2))
            if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) fail('Necromantic Conduit uptime must be from 0 to 100%.')
            sawUptime = true
            ascendancy.necromantic_conduit_uptime = fraction
          } else if (token.startsWith('m')) {
            if (sawMaxMana) fail('Ascendancy repeats the maximum Mana token.')
            const match = token.match(/^m(\d+)$/)
            if (!match) return fail(`Ascendancy maximum Mana token is invalid: ${token}.`)
            sawMaxMana = true
            ascendancy.max_mana = parseInteger(match[1], 'Lich maximum Mana', 0, lichMaxManaLimit)
          } else {
            fail(`Ascendancy has an unknown token: ${token}.`)
          }
        }
        if (sawUptime && !ascendancy.necromantic_conduit) fail('Ascendancy uptime requires Necromantic Conduit (nc).')
        if (sawMaxMana && !ascendancy.blackened_heart) fail('Ascendancy maximum Mana requires Blackened Heart (bh).')
        overrides.ascendancy = ascendancy
      } else if (isAscendancyClass(classToken)) {
        if (nodeTokens.length > 0) fail(`Ascendancy ${ascendancyClassLabels[classToken]} does not accept node tokens.`)
        overrides.ascendancy = ascendancyOverrideForClass(classToken)
      } else {
        fail('Ascendancy class is not a known option.')
      }
    }
    if (raw('mmods') !== undefined) {
      const mods: MapModifiers = {}
      for (const [key, value] of parsePairs(raw('mmods')!, mapModParamKeys, 'Map modifiers')) {
        const field = mapModParams[key as keyof typeof mapModParams]
        const max = mapModifierLimits[field]
        mods[field] = parseInteger(value, `Map modifier ${key}`, 0, max)
      }
      overrides.map_mods = mods
    }
    if (raw('uniq') !== undefined) {
      const uniqueIds = parseList(raw('uniq')!, 'Unique items')
      const validatedIds: UniqueItemId[] = []
      for (const id of uniqueIds) {
        if (!isUniqueItemId(id)) return fail('Unique items name an unknown unique.')
        validatedIds.push(id)
      }
      const conflicts = findUniqueSlotConflicts(validatedIds)
      if (conflicts.length) return fail(`${conflicts[0].replace(/[.\s]+$/, '')}.`)
      overrides.uniques = validatedIds
    }
    overrides.effective_level = integerParam('lvl', 'Common gem level', 1, 20)
    overrides.gem_level_bonus = integerParam('bonus', 'Gem level bonus') ?? (version === shareVersion ? publicDefaultBudget.gem_level_bonus : legacyPreV4GemLevelBonus)
    overrides.quality = integerParam('qual', 'Gem quality')
    if (raw('skinv') !== undefined) {
      const entries = parseList(raw('skinv')!, 'Skill gems by level').map(item => {
        const split = item.indexOf('x')
        const key = item.slice(0, split), value = item.slice(split + 1)
        if (split < 1 || !skillLevelKeys.includes(key)) fail('Skill gems by level has an unknown field.')
        return [key, value] as const
      })
      if (new Set(entries.map(([key]) => key)).size !== entries.length) fail('Skill gems by level repeats a field.')
      overrides.skill_gems_by_level = Object.fromEntries(entries.map(([key, value]) => [Number(key) as SkillGemLevel, parseInventoryCount(value, `Level ${key} skill gems`)]))
    }
    overrides.support_sockets = integerParam('sock', 'Support sockets', 2, 5)
    overrides.max_support_gems = integerParam('maxsup', 'Support gem limit')
    if (raw('supinv') !== undefined) {
      if (overrides.max_support_gems !== undefined) fail('Use either maxsup or supinv, not both.')
      overrides.support_gems_by_level = Object.fromEntries(parsePairs(raw('supinv')!, supportLevelKeys, 'Support gems by level').map(([key, value]) => [Number(key) as SupportGemLevel, parseInventoryCount(value, `Level ${key} support gems`)]))
    }
    if (raw('attr') !== undefined) {
      overrides.attributes = Object.fromEntries(parsePairs(raw('attr')!, attributeParamKeys, 'Support attribute limits').map(([key, value]) => {
        const attr = attributeNameByParam[key]
        return [attr, parseInteger(value, `${attributeLabels[attr]} limit`)]
      }))
    }
    if (raw('full') !== undefined) overrides.require_full_supports = parseFlag(raw('full')!, 'Full support sets')
    if (raw('loyal') !== undefined) overrides.loyal_pack = parseFlag(raw('loyal')!, 'Loyal Pack')
    overrides.bones_of_ullr_efficiency_percent = integerParam('ullr', 'Bones of Ullr efficiency', 0)
    overrides.warrior_follows_common_level = raw('wfollow') === undefined ? true : parseFlag(raw('wfollow')!, 'Warrior follow setting')
    const warriorSceptreLevel = integerParam('wsceptre', 'Warrior sceptre level', 1, 20)
    const warriorLevel = integerParam('wlvl', 'Warrior level', 1)
    if (warriorSceptreLevel !== undefined && overrides.warrior_follows_common_level) fail('Warrior sceptre level needs wfollow=0.')
    if (warriorLevel !== undefined && overrides.warrior_follows_common_level) fail('Warrior level needs wfollow=0.')
    if (warriorSceptreLevel !== undefined && warriorLevel !== undefined) fail('Use either wsceptre or wlvl, not both.')
    if (warriorSceptreLevel !== undefined) overrides.warrior_sceptre_level = warriorSceptreLevel

    const groups: Record<string, Plain> = {}
    if (raw('groups') !== undefined) {
      const parsed = parseJson(raw('groups')!, 'Minion settings')
      if (!isObject(parsed)) fail('Minion settings must be an object.')
      for (const [id, value] of Object.entries(parsed as Plain)) {
        if (!groupIds.includes(id)) fail('Minion settings name an unknown minion.')
        const group = onlyKeys(value, id === 'warrior' ? groupKeys.filter(key => key !== 'effective_level') : groupKeys, 'A minion setting')
        if (group.unlocked !== undefined && typeof group.unlocked !== 'boolean') fail('Minion unlocked setting must be true or false.')
        if (group.presence !== undefined) {
          const presence = onlyKeys(group.presence, presenceKeys, 'Minion presence')
          if (presence.evidence !== undefined) onlyKeys(presence.evidence, evidenceKeys, 'Presence evidence')
        }
        groups[id] = { ...group }
      }
    }
    const included = raw('on') === undefined ? [] : parseList(raw('on')!, 'Enabled minions')
    const excluded = raw('off') === undefined ? [] : parseList(raw('off')!, 'Disabled minions')
    for (const id of [...included, ...excluded]) if (!groupIds.includes(id)) fail('The minion pool names an unknown minion.')
    if (included.some(id => excluded.includes(id) && !research.planning_catalog.skills.find(skill => skill.id === id)?.disabled_reason)) fail('A minion cannot be both enabled and disabled.')
    for (const id of included) groups[id] = { ...groups[id], summoned: true }
    for (const id of excluded) groups[id] = { ...groups[id], summoned: false }
    if (included.includes('hound') && groups.hound.unlocked === undefined && overrides.ascendancy?.class !== 'infernalist') {
      groups.hound = { ...groups.hound, unlocked: true }
    }
    // Legacy v=1 links assumed public Infernal Hound availability even when omitted or off (including Lich and pin=hound).
    if (version === '1' && overrides.ascendancy?.class !== 'infernalist' && groups.hound?.unlocked === undefined) {
      groups.hound = { ...groups.hound, unlocked: true }
    }
    if (warriorLevel !== undefined) groups.warrior = { ...groups.warrior, effective_level: warriorLevel }
    if (raw('pin') !== undefined) {
      overrides.required_groups = parseList(raw('pin')!, 'Pinned minions')
      if (overrides.required_groups.some(id => !groupIds.includes(id))) fail('Pinned minions name an unknown minion.')
    }
    if (raw('nosup') !== undefined) {
      const nosupRaw = raw('nosup')!
      if (nosupRaw === 'all') {
        overrides.excluded_supports = research.planning_catalog.supports.map(support => support.name)
      } else {
        const supports = new Map(research.planning_catalog.supports.map(support => [supportToken(support.name), support.name]))
        const tokens = parseList(nosupRaw, 'Excluded supports')
        if (tokens.includes('all')) fail('Excluded supports cannot combine all with individual supports.')
        overrides.excluded_supports = tokens.map(token => supports.get(token) ?? fail('Excluded supports name an unknown support.'))
      }
    }
    overrides.groups = groups as PlanningOverrides['groups']

    const efficiency: NonNullable<PlanningOverrides['reservation_efficiency']> = {}
    if (raw('passives') !== undefined) efficiency.passives = parseList(raw('passives')!, 'Reservation passives').map(id => {
      const node = parseInteger(id, 'Reservation passive')
      if (!isKnownReservationPassive(node)) fail('Reservation passives name an unknown passive.')
      return node
    })
    if (raw('custom') !== undefined) {
      const custom = parseJson(raw('custom')!, 'Custom reservation modifiers')
      if (!Array.isArray(custom) || !custom.length) fail('Custom reservation modifiers must be a nonempty list.')
      for (const row of custom as unknown[]) onlyKeys(row, customKeys, 'A custom reservation modifier')
      efficiency.custom = custom as CustomReservationModifier[]
    }
    if (efficiency.passives || efficiency.custom) overrides.reservation_efficiency = efficiency

    const rawBoss = raw('boss')
    let bossPreset: NonNullable<PlanningOverrides['target']>['boss_preset']
    if (rawBoss !== undefined) {
      if (!isBossPresetId(rawBoss)) return fail('Endgame boss preset is not a known option.')
      bossPreset = rawBoss
    }
    if (raw('target') !== undefined) overrides.target = Object.fromEntries(parsePairs(raw('target')!, targetKeys, 'Target').map(([key, value]) => [key, parseNumber(value, `Target ${key.replace(/_/g, ' ')}`)]))
    if (bossPreset !== undefined) overrides.target = { ...overrides.target, boss_preset: bossPreset }
    if (raw('combat') !== undefined) overrides.combat = Object.fromEntries(parsePairs(raw('combat')!, combatKeys, 'Combat').map(([key, value]) => {
      const label = `Combat ${key.replace(/_/g, ' ')}`
      if (key === 'pierce_followthrough') return [key, parseFlag(value, label)]
      if (combatEnums[key]) return [key, combatEnums[key].includes(value) ? value : fail(`${label} is not a known option.`)]
      return [key, parseNumber(value, label)]
    }))
    const rawRmode = raw('rmode')
    if (rawRmode !== undefined) {
      if (!isRageMode(rawRmode)) return fail('Rage mode must be ramped or steady.')
      if (overrides.combat?.rage_mode !== undefined) return fail('Rage mode appears more than once.')
      overrides.combat = { ...overrides.combat, rage_mode: rawRmode }
    }

    const metric = raw('metric') ?? defaultState.metric
    if (!metrics.includes(metric as DamageMetric)) fail('Rank for is not a known option.')
    const objective = raw('obj') ?? defaultRankingObjective
    if (!isRankingObjective(objective)) fail('Priority is not a known option.')
    const selectedCase = raw('case') ?? defaultState.case
    if (!Object.hasOwn(comparisonCaseLabels, selectedCase)) fail('Sensitivity preset is not a known option.')
    const includeSupportVariants = raw('variants') === undefined ? false : parseFlag(raw('variants')!, 'Support variants')

    const cleaned = omitDisabledMinionOverrides(overrides, research.planning_catalog)
    const notices = cleaned.omitted.map(skill => `${skill.name} was omitted from this link because it is currently hidden in the calculator.`)
    const canonical = canonicalShareOverrides(defined(cleaned.overrides))
    try { prepareMinionComparison(journal, research, { metric: metric as DamageMetric, objective: objective as RankingObjective, case: selectedCase as MinionComparisonCase, overrides: canonical }) }
    catch (e) { fail(`${(e instanceof Error ? e.message : 'Invalid inputs').replace(/[.\s]+$/, '')}.`) }
    return { hasParams: true, version: version as ShareVersion, ...(notices.length ? { notices } : {}), state: { overrides: canonical, metric: metric as DamageMetric, objective: objective as RankingObjective, case: selectedCase as MinionComparisonCase, includeSupportVariants } }
  } catch (e) {
    const message = e instanceof ShareError ? e.message : 'Shared link settings are invalid.'
    return { hasParams: true, error: message.replace(/;/g, ',') }
  }
}
