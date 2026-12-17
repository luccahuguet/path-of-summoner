// Build-time static wiki generator for Summoner of Exile.
// Reads directly from the resolved minion catalog, data/upstream.lock.json and the shared calculator modules
// with zero hand-copied numbers and zero runtime JavaScript dependencies.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { DEFAULT_MINIONS_PATH, DEFAULT_REFERENCES_PATH, resolveMinionCatalogWithMetadata } from './load-catalog.mjs'
import {
  defaultHoldThresholdSeconds,
  defaultRareKillThresholdSeconds,
  holdThresholdRange,
  rareKillThresholdRange,
} from './src/area-power.ts'
import { bossPresets, mapBossPresets, pinnacleBossPresets } from './src/boss-presets.ts'
import { extractMarkdownHeadingSlugs } from './src/catalog-overlay.ts'
import { gameIcons } from './src/icons.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import { DEFAULT_ISSUES_URL, readConfiguredIssuesUrl, REPO_URL, WRONG_NUMBER_ISSUE_TEMPLATE } from './src/issue-link.ts'
import {
  actorLevel,
  allyLife,
  ascendancyBaseClasses,
  ascendancyCatalog,
  calculateArmyCapacityByUnit,
  calculateArmyHits,
  corrosionArmourBreakPercent,
  defaultArmourBreakHorizonSeconds,
  defaultRageMode,
  defaultRankingObjective,
  firingUptimeScope,
  fullyBrokenArmourDurationSeconds,
  fullyBrokenArmourPhysicalDamageTakenIncrease,
  hasNativeEsProfile,
  hasNativeLightningHit,
  hasNoModeledHits,
  isSpellProfile,
  mapModifierKeys,
  mapModifierPresets,
  maxEffectiveGemLevel,
  minionActionTiming,
  minionImpactRadius,
  monsterBaseMaxResistancePercent,
  nativeEsLifeFraction,
  nativeEsShieldFraction,
  poisonBaseDuration,
  poisonDamagePerSecond,
  poisonMaxStacks,
  rageBaseMaximum,
  rageDamageMorePerStack,
  rageDecayDelaySeconds,
  rageDecayPerSecond,
  rageGainIcdSeconds,
  rageSupportSpec,
  rankingObjectives,
  ravenousSwarmArmourBreakOnHit,
  shockDamageTaken,
  spectreSpellMultiplier,
  supportValues,
} from './src/minion-budget.ts'
import { comparisonCaseLabels, rankedRowLimit } from './src/minion-comparison.ts'
import {
  bruteCoverageWarning,
  clericCoverageWarning,
  minionDeliveryDetails,
  ravenousSwarmCoverageWarning,
  rhoaCoverageWarning,
  spectreCoverageWarnings,
  stormCoverageWarning,
  wolfCoverageWarning,
} from './src/minion-delivery.ts'
import {
  actorsPerCountForSkillGem,
  appliesReservation,
  applyProgressionStageOverrides,
  attributeLabels,
  attributeShortLabels,
  createDefaultPlanningJournal,
  defaultCompanionLimit,
  defaultProgressionStage,
  defaultSupportSockets,
  isUndeadMinion,
  normalizeMinionPlanning,
  progressionStageIds,
  progressionStages,
  reservationPassives,
  skillGemLevels,
  supportAttributes,
  supportGemLevels,
  supportSocketRange,
  supportWikiSlug,
  usesUncutSkillGem,
} from './src/minion-planning.ts'
import { monsterRarityLifeMultipliers, monsterTableLevelRange } from './src/monster-tables.ts'
import { buildLineupPobXml, pobSkillMappings, pobSupportMappings, pobTargetVersion } from './src/pob-code.ts'
import { nearTiePillLabel } from './src/ranking-stability.ts'
import {
  buildModeledSupportIndex,
  getRecommendedSupportsForSkill,
  normalizeSupportLookupName,
  recommendedSupportsData,
} from './src/recommended-supports.ts'
import { publicDefaultBudget, shareParamDocs, shareParams, shareVersion } from './src/share-url.ts'
import { uniqueItems, uniqueSlotGroupOrder } from './src/unique-items.ts'

export { supportWikiSlug }

const BRAND = 'Summoner of Exile'
export const DEFAULT_UPSTREAM_LOCK_PATH = fileURLToPath(new URL('../data/upstream.lock.json', import.meta.url))
export const DEFAULT_WRONG_NUMBER_TEMPLATE_PATH = fileURLToPath(new URL(`../.github/ISSUE_TEMPLATE/${WRONG_NUMBER_ISSUE_TEMPLATE}`, import.meta.url))
const REFERENCES_URL = `${REPO_URL}/blob/main/REFERENCES.md`
const KEY_SCALING_LEVELS = [1, 5, 7, 10, 15, 20, 25, 30, 35, 40]
const ALL_LEVELS = Array.from({ length: maxEffectiveGemLevel }, (_, index) => index + 1)

const NEUTRAL_ASSUMPTIONS = Object.freeze({
  spectre_effective_level: 7,
  warrior_effective_level: 7,
  arsonist_effective_level: 7,
  warrior_attack_uptime: 1,
  ranged_firing_uptime: 1,
  lightning_firing_uptime: 1,
  shock_uptime: 0,
  ice_armour_uptime: 0,
  armour_break_uptime: 0,
  armour_break_horizon_seconds: 15,
  pack_targets: 3,
  pack_formation: 'ideal',
  pierce_followthrough: false,
  freeze_window: 5,
  enemy_armour: 0,
  enemy_cold_resistance: 0,
  enemy_fire_resistance: 0,
  enemy_lightning_resistance: 0,
  enemy_chaos_resistance: 0,
})

const DAMAGE_TYPES = ['physical', 'cold', 'fire', 'lightning', 'chaos']
const DAMAGE_TYPE_LABELS = {
  physical: 'Physical',
  cold: 'Cold',
  fire: 'Fire',
  lightning: 'Lightning',
  chaos: 'Chaos',
}

const COVERAGE_LABELS = {
  scored: 'Scored',
  none: 'None',
  unscored: 'Unscored',
}

const FREE_WARRIORS_DEFAULT = publicDefaultBudget.free_warriors_from_sceptre
const STANDARD_QUALITY_SAMPLE = 20

function buildUptimeScopeLabels(damageAssumptions) {
  return {
    warrior_attack_uptime: `Melee attack uptime (default ${formatNum(damageAssumptions.warrior_attack_uptime * 100)}%)`,
    ranged_firing_uptime: `Ranged firing uptime (default ${formatNum((damageAssumptions.ranged_firing_uptime ?? 1) * 100)}%)`,
    lightning_firing_uptime: `Lightning Wraith firing uptime (default ${formatNum((damageAssumptions.lightning_firing_uptime ?? 1) * 100)}%)`,
  }
}

function formatPassiveScopeSummary(passives) {
  const parts = []
  const smallGroups = new Map()
  for (const passive of passives) {
    if (passive.kind === 'notable') {
      parts.push(`${passive.name} +${passive.percent}%`)
    } else {
      const baseName = passive.name.replace(/\s*\(\d+\)\s*$/, '')
      const key = `${baseName}::${passive.percent}`
      const existing = smallGroups.get(key)
      if (existing) existing.count++
      else smallGroups.set(key, { baseName, percent: passive.percent, count: 1 })
    }
  }
  for (const group of smallGroups.values()) {
    if (group.count === 1) {
      parts.push(`${group.baseName} +${group.percent}%`)
    } else {
      parts.push(`${group.count}× ${group.baseName} (+${group.percent}% each)`)
    }
  }
  return parts.join(', ')
}

function formatList(items) {
  if (items.length <= 1) return items[0] ?? ''
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
}

const CATEGORY_ORDER = [
  {
    id: 'skeletal',
    title: 'Skeletal minions',
    description: 'Undead skeletal summons with pinned Lv 1–40 level-scaled Spirit costs and Bones of Ullr eligibility.',
  },
  {
    id: 'ascendancy-spirit',
    title: 'Ascendancy and Spirit minions',
    description: 'Non-Companion persistent minions granted by Ascendancy or Uncut Spirit Gems.',
  },
  {
    id: 'companion',
    title: 'Companions',
    description: 'Uncut Spirit Gem Companions sharing the default limit of one active Companion and Companion reservation passives.',
  },
  {
    id: 'spectre',
    title: 'Bind Spectre species',
    description: 'Modeled Bind Spectre species using pinned 1.0.0 actor tables with 1.0 spell or attack scaling estimates and species Spirit defaults. Species inherit the Bind Spectre Undead skill type and share one Muster reviving type.',
  },
]

const SKILL_COVERAGE_WARNINGS = {
  brute: bruteCoverageWarning,
  wolf: wolfCoverageWarning,
  'wolf-pack': wolfCoverageWarning,
  cleric: clericCoverageWarning,
  'rhoa-companion': rhoaCoverageWarning,
  'ravenous-swarm': ravenousSwarmCoverageWarning,
  'storm-mage': stormCoverageWarning,
  ...spectreCoverageWarnings,
}

const SKILL_REFERENCE_ANCHORS = {
  sniper: [
    { anchor: 'skeletal-sniper-ordinary-attacks', label: 'Skeletal Sniper ordinary attacks' },
    { anchor: 'content-update-100--ggpk-data-re-pin-checked-2026-12-11', label: 'Content Update 1.0.0 GGPK data re-pin' },
    { anchor: 'muster', label: 'Muster Undead rules' },
  ],
  warrior: [
    { anchor: 'content-update-100--sceptre-free-skeletal-warriors-grant-checked-2026-12-12', label: 'Sceptre free Skeletal Warriors grant' },
    { anchor: 'warrior-effective-level-control', label: 'Warrior effective-level control' },
    { anchor: 'muster', label: 'Muster Undead rules' },
  ],
  'frost-mage': [
    { anchor: 'freeze', label: 'Freeze buildup and Poise thresholds' },
    { anchor: 'skeletal-frost-mage-command-ice-armour-poe2-hj86-checked-2026-12-12', label: 'Skeletal Frost Mage Command: Ice Armour' },
    { anchor: 'content-update-100--ggpk-data-re-pin-checked-2026-12-11', label: 'Content Update 1.0.0 GGPK data re-pin' },
  ],
  'storm-mage': [
    { anchor: 'skeletal-storm-mage-base-arc', label: 'Skeletal Storm Mage base Arc' },
    { anchor: 'shock', label: 'Shock uptime model' },
  ],
  arsonist: [
    { anchor: 'content-update-100--ggpk-data-re-pin-checked-2026-12-11', label: 'Content Update 1.0.0 GGPK data re-pin' },
    { anchor: 'muster', label: 'Muster Undead rules' },
  ],
  reaver: [
    { anchor: 'content-update-100--minion-and-companion-skills-audit-checked-2026-12-09', label: 'Content Update 1.0.0 minion skills audit' },
    { anchor: 'ramped-rage-over-fight-horizon-pos-wfo4-checked-2026-12-14', label: 'Ramped Rage model' },
  ],
  brute: [
    { anchor: 'skeletal-brute-basic-attacks', label: 'Skeletal Brute basic attacks' },
    { anchor: 'content-update-100--minion-and-companion-skills-audit-checked-2026-12-09', label: 'Content Update 1.0.0 +20% Brute damage' },
  ],
  cleric: [
    { anchor: 'content-update-100--ggpk-data-re-pin-checked-2026-12-11', label: 'Content Update 1.0.0 GGPK data re-pin' },
    { anchor: 'muster', label: 'Muster Undead rules' },
  ],
  hound: [
    { anchor: 'content-update-100--minion-and-companion-skills-audit-checked-2026-12-09', label: 'Infernal Hound 1.0.0 non-Companion status and Loyal Pack' },
    { anchor: 'content-update-100--infernalist-ascendancy-nodes-pos-5s5p11-checked-2026-12-13', label: 'Infernalist ascendancy nodes' },
  ],
  'wolf-pack': [
    { anchor: 'wolf-pack-companions', label: 'Wolf Pack companions' },
    { anchor: 'content-update-100--verified-100-passive-tree-spirit-reservation-efficiency-presets-pos-bbjv-checked-2026-12-14', label: 'Companion reservation passives' },
  ],
  'rhoa-companion': [
    { anchor: 'rhoa-companion-unmounted-automatic-attacks-checked-2026-12-10', label: 'Rhoa Companion unmounted attacks' },
    { anchor: 'content-update-100--verified-100-passive-tree-spirit-reservation-efficiency-presets-pos-bbjv-checked-2026-12-14', label: 'Companion reservation passives' },
  ],
  'ravenous-swarm': [
    { anchor: 'ravenous-swarm-poe2-qdq11-checked-2026-12-12', label: 'Ravenous Swarm 1.0.0 mechanics' },
    { anchor: 'poison', label: 'Poison mechanics' },
    { anchor: 'derived-armour-break-uptime-from-break-time-pos-vclh-checked-2026-12-13', label: 'Derived Armour Break uptime' },
    { anchor: 'content-update-1001--poison-scaling-supports-escalating-poison-deadly-poison-iii-swift-affliction-iii-pos-7es4-checked-2026-12-14', label: 'Poison-scaling supports' },
  ],
  'frost-wraith': [
    { anchor: 'content-update-100--ggpk-data-re-pin-checked-2026-12-11', label: 'Bind Spectre 1.0 spell estimate' },
    { anchor: 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', label: 'Bind Spectre Spirit costs' },
    { anchor: 'freeze', label: 'Freeze buildup and Poise thresholds' },
  ],
  'lightning-wraith': [
    { anchor: 'content-update-100--ggpk-data-re-pin-checked-2026-12-11', label: 'Bind Spectre 1.0 spell estimate' },
    { anchor: 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', label: 'Bind Spectre Spirit costs' },
    { anchor: 'shock', label: 'Shock uptime model' },
  ],
  'vaal-guard': [
    { anchor: 'content-update-100--most-used-spectres-gate-checked-2026-12-11', label: 'Vaal Guard Spectre gate' },
    { anchor: 'cooldown-aware-multishot-ii-on-the-vaal-guard-spectre', label: 'Cooldown-aware Multishot on Vaal Guard' },
    { anchor: 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', label: 'Bind Spectre Spirit costs' },
  ],
  'gargantuan-wasp': [
    { anchor: 'content-update-100--most-used-spectres-gate-checked-2026-12-11', label: 'Gargantuan Wasp Spectre gate' },
    { anchor: 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', label: 'Bind Spectre Spirit costs' },
  ],
  'plague-harvester': [
    { anchor: 'plague-harvester-spectre-pos-t2065-checked-2026-12-12', label: 'Plague Harvester Spectre gate' },
    { anchor: 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', label: 'Bind Spectre Spirit costs' },
  ],
  'powered-zealot': [
    { anchor: 'powered-zealot-spectre-pos-t2061-checked-2026-12-12', label: 'Powered Zealot Spectre gate' },
    { anchor: 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', label: 'Bind Spectre Spirit costs' },
    { anchor: 'shock', label: 'Shock uptime model' },
  ],
  'unearthed-runecaster': [
    { anchor: 'unearthed-runecaster-spectre-pos-t2066-checked-2026-12-12', label: 'Unearthed Runecaster Spectre gate' },
    { anchor: 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', label: 'Bind Spectre Spirit costs' },
  ],
  'faridun-impaler': [
    { anchor: 'faridun-impaler-spectre-pos-t2062-checked-2026-12-12', label: 'Faridun Impaler Spectre gate' },
    { anchor: 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', label: 'Bind Spectre Spirit costs' },
  ],
  'forgotten-stag': [
    { anchor: 'forgotten-stag-spectre-pos-5s5p71-checked-2026-12-16', label: 'Forgotten Stag Spectre gate' },
    { anchor: 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', label: 'Bind Spectre Spirit costs' },
  ],
}

const SUPPORT_ATTRIBUTE_GROUPS = [
  {
    id: 'strength',
    title: 'Strength support gems',
    colorName: 'Red',
    badgeClass: 'wiki-badge-str',
    focus: 'Covers Melee Physical scaling, Elemental Armament, Brutality, Meat Shield, Rage, and Armour Demolisher.',
  },
  {
    id: 'dexterity',
    title: 'Dexterity support gems',
    colorName: 'Green',
    badgeClass: 'wiki-badge-dex',
    focus: 'Covers Multishot, Pierce, Rapid Attacks, Maim, Lightning Attunement, Corrosion, and Poison-scaling supports.',
  },
  {
    id: 'intelligence',
    title: 'Intelligence support gems',
    colorName: 'Blue',
    badgeClass: 'wiki-badge-int',
    focus: 'Covers Spell casting, Elemental Penetration, Feeding Frenzy, Magnified Area, Muster, Loyalty, Minion Mastery, and utility supports.',
  },
]

const SUPPORT_BASE_REFERENCE_ANCHORS = [
  { anchor: 'content-update-100--modeled-support-gems-audit-checked-2026-12-09', label: 'Content Update 1.0.0 modeled support gems audit' },
  { anchor: 'uncut-support-gem-levels-and-support-tiers-checked-2026-12-12', label: 'Uncut support gem levels and tiers' },
  { anchor: 'support-gem-attribute-requirements-checked-2026-12-12', label: 'Support gem attribute requirements' },
]

const SUPPORT_REFERENCE_ANCHORS = {
  'Controlled Destruction': [
    { anchor: '1-controlled-destruction-l1181', label: 'Controlled Destruction 1.0.0 audit' },
  ],
  'Brutality I': [
    { anchor: '2-brutality-i-l1166', label: 'Brutality I 1.0.0 audit' },
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Brutality II': [
    { anchor: '2-brutality-i-l1166', label: 'Brutality 1.0.0 audit' },
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Elemental Armament I': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Elemental Armament II': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Rapid Casting I': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Rapid Casting II': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Meat Shield I': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Meat Shield II': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Pierce I': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Pierce II': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Magnified Area I': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Magnified Area II': [
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Multishot I': [
    { anchor: 'multishot-i-tier-1-support-gem-pos-ov8m-checked-2026-12-12', label: 'Multishot I Tier 1 gate' },
    { anchor: 'cooldown-aware-multishot-ii-on-the-vaal-guard-spectre', label: 'Cooldown-aware Multishot on Vaal Guard' },
  ],
  'Multishot II': [
    { anchor: 'multishot-i-tier-1-support-gem-pos-ov8m-checked-2026-12-12', label: 'Multishot I and II comparison' },
    { anchor: 'cooldown-aware-multishot-ii-on-the-vaal-guard-spectre', label: 'Cooldown-aware Multishot on Vaal Guard' },
  ],
  'Elemental Penetration': [
    { anchor: 'content-update-100--elemental-penetration-pos-yds7-checked-2026-12-13', label: 'Elemental Penetration 1.0.0 gate' },
  ],
  'Feeding Frenzy I': [
    { anchor: 'content-update-100--feeding-frenzy-i-and-ii-pos-luk9-checked-2026-12-13', label: 'Feeding Frenzy I and II 1.0.0 gate' },
  ],
  'Feeding Frenzy II': [
    { anchor: 'content-update-100--feeding-frenzy-i-and-ii-pos-luk9-checked-2026-12-13', label: 'Feeding Frenzy I and II 1.0.0 gate' },
  ],
  'Deep Freeze': [
    { anchor: 'freeze', label: 'Freeze buildup and Poise thresholds' },
  ],
  Muster: [
    { anchor: 'muster', label: 'Muster Undead rules' },
    { anchor: '3-muster-l1256-and-the-new-undead-minion-skill-type-l850--l1870', label: 'Muster 1.0.0 Undead skill type' },
  ],
  'Rage I': [
    { anchor: 'rage-support-rage-i', label: 'Rage I support mechanics' },
    { anchor: 'ramped-rage-over-fight-horizon-pos-wfo4-checked-2026-12-14', label: 'Ramped Rage over fight horizon' },
  ],
  'Rage II': [
    { anchor: 'content-update-1001--rage-ii-pos-0dub-checked-2026-12-14', label: 'Rage II 1.0.0.1 gate' },
    { anchor: 'ramped-rage-over-fight-horizon-pos-wfo4-checked-2026-12-14', label: 'Ramped Rage over fight horizon' },
  ],
  'Rapid Attacks I': [
    { anchor: 'rapid-attacks-support-rapid-attacks-i', label: 'Rapid Attacks I support mechanics' },
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Rapid Attacks II': [
    { anchor: 'rapid-attacks-support-rapid-attacks-i', label: 'Rapid Attacks support mechanics' },
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  Corrosion: [
    { anchor: 'armour-break-corrosion-and-armour-demolisher-i-pos-hfgg-checked-2026-12-12', label: 'Armour Break, Corrosion and Armour Demolisher' },
    { anchor: 'derived-armour-break-uptime-from-break-time-pos-vclh-checked-2026-12-13', label: 'Derived Armour Break uptime' },
    { anchor: 'poison', label: 'Poison mechanics' },
  ],
  'Armour Demolisher I': [
    { anchor: 'armour-break-corrosion-and-armour-demolisher-i-pos-hfgg-checked-2026-12-12', label: 'Armour Break, Corrosion and Armour Demolisher' },
    { anchor: 'derived-armour-break-uptime-from-break-time-pos-vclh-checked-2026-12-13', label: 'Derived Armour Break uptime' },
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Armour Demolisher II': [
    { anchor: 'armour-break-corrosion-and-armour-demolisher-i-pos-hfgg-checked-2026-12-12', label: 'Armour Break, Corrosion and Armour Demolisher' },
    { anchor: 'derived-armour-break-uptime-from-break-time-pos-vclh-checked-2026-12-13', label: 'Derived Armour Break uptime' },
    { anchor: 'uncut-support-gem-tier-siblings-pos-8vf7-checked-2026-12-13', label: 'Uncut support gem tier siblings' },
  ],
  'Escalating Poison': [
    { anchor: 'poison', label: 'Poison mechanics' },
    { anchor: 'content-update-1001--poison-scaling-supports-escalating-poison-deadly-poison-iii-swift-affliction-iii-pos-7es4-checked-2026-12-14', label: 'Poison-scaling supports 1.0.0.1 gate' },
  ],
  'Deadly Poison I': [
    { anchor: 'poison', label: 'Poison mechanics' },
    { anchor: 'content-update-1001--poison-scaling-supports-escalating-poison-deadly-poison-iii-swift-affliction-iii-pos-7es4-checked-2026-12-14', label: 'Poison-scaling supports 1.0.0.1 gate' },
  ],
  'Deadly Poison II': [
    { anchor: 'poison', label: 'Poison mechanics' },
    { anchor: 'content-update-1001--poison-scaling-supports-escalating-poison-deadly-poison-iii-swift-affliction-iii-pos-7es4-checked-2026-12-14', label: 'Poison-scaling supports 1.0.0.1 gate' },
  ],
  'Swift Affliction I': [
    { anchor: 'poison', label: 'Poison mechanics' },
    { anchor: 'content-update-1001--poison-scaling-supports-escalating-poison-deadly-poison-iii-swift-affliction-iii-pos-7es4-checked-2026-12-14', label: 'Poison-scaling supports 1.0.0.1 gate' },
  ],
  'Swift Affliction II': [
    { anchor: 'poison', label: 'Poison mechanics' },
    { anchor: 'content-update-1001--poison-scaling-supports-escalating-poison-deadly-poison-iii-swift-affliction-iii-pos-7es4-checked-2026-12-14', label: 'Poison-scaling supports 1.0.0.1 gate' },
  ],
  'Minion Mastery': [
    { anchor: 'content-update-1001--minion-mastery-pos-3l3t2-checked-2026-12-14', label: 'Minion Mastery 1.0.0.1 gate' },
  ],
}

const decimalFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 })
const intFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

function formatNum(value) {
  if (!Number.isFinite(value)) return '0'
  return Number.isInteger(value) ? intFmt.format(value) : decimalFmt.format(value)
}

function formatHitRange(range) {
  const min = Math.round(range[0] * 10) / 10
  const max = Math.round(range[1] * 10) / 10
  return `${formatNum(min)}–${formatNum(max)}`
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function classifySkillCategory(skill) {
  if (skill.species !== null) return 'spectre'
  if (skill.tags.includes('companion')) return 'companion'
  if (skill.grant === 'ascendancy' || skill.tags.includes('buff')) return 'ascendancy-spirit'
  return 'skeletal'
}

function buildAcquisitionSummary(skill, skillRequirements) {
  if (skill.grant === 'sceptre') {
    return {
      gemKind: 'Granted skill (Sceptre)',
      unlockLabel: 'Granted (Sceptre)',
      charLevel: null,
      intReq: null,
    }
  }
  if (skill.grant === 'ascendancy') {
    return {
      gemKind: 'Granted skill (Ascendancy)',
      unlockLabel: 'Ascendancy',
      charLevel: null,
      intReq: null,
    }
  }
  if (skill.species !== null) {
    const idx = (skill.min_cut_level ?? 7) - 1
    return {
      gemKind: 'Uncut Skill Gem (Bind Spectre)',
      unlockLabel: `Gem Lv ${skill.min_cut_level}`,
      charLevel: skillRequirements.character_levels[idx] ?? null,
      intReq: skillRequirements.intelligence[idx] ?? null,
    }
  }
  if (usesUncutSkillGem(skill)) {
    const idx = (skill.min_cut_level ?? 1) - 1
    return {
      gemKind: 'Uncut Skill Gem',
      unlockLabel: `Gem Lv ${skill.min_cut_level}`,
      charLevel: skillRequirements.character_levels[idx] ?? null,
      intReq: skillRequirements.intelligence[idx] ?? null,
    }
  }
  return {
    gemKind: 'Uncut Spirit Gem',
    unlockLabel: `Gem Lv ${skill.min_cut_level}`,
    charLevel: null,
    intReq: null,
  }
}

function buildSpiritSummary(skill, patch) {
  const { costs, constant, scope, source, evidence } = skill.reservation
  const isLevelScaled = Array.isArray(costs) && costs.length === maxEffectiveGemLevel
  const minSpirit = isLevelScaled ? Math.min(...costs) : constant[0]
  const maxSpirit = isLevelScaled ? Math.max(...costs) : constant[1]
  const lv7Spirit = isLevelScaled ? costs[6] : constant[0]
  const lv20Spirit = isLevelScaled ? costs[19] : constant[0]
  const lv40Spirit = isLevelScaled ? costs[maxEffectiveGemLevel - 1] : constant[0]

  let rangeLabel
  if (isLevelScaled) {
    rangeLabel = `${costs[0]} → ${costs[costs.length - 1]} Spirit (Lv 1–${maxEffectiveGemLevel})`
  } else if (maxSpirit === 0) {
    rangeLabel = '0 Spirit (granted)'
  } else if (minSpirit === maxSpirit) {
    rangeLabel = `${maxSpirit} Spirit (flat)`
  } else {
    rangeLabel = `${minSpirit}–${maxSpirit} Spirit`
  }

  let provenanceLabel = `Pinned ${patch}`
  let provenanceTone = 'confirmed'
  let spiritConfidence = 'high'
  let spiritNote = isLevelScaled
    ? `Level-scaled base Spirit costs from pinned PoE2 ${patch} game data (Lv 1–${maxEffectiveGemLevel}).`
    : maxSpirit === 0
      ? `Granted skill with 0 native Spirit reservation across Lv 1–${maxEffectiveGemLevel}.`
      : `Flat base Spirit reservation from pinned PoE2 ${patch} game data across Lv 1–${maxEffectiveGemLevel}.`

  if (skill.species !== null) {
    provenanceTone = 'estimate'
    if (source === 'ghazzy_10_spectres') {
      provenanceLabel = 'Spectre · 1.0 estimate · 1.0 creator Spirit'
      spiritConfidence = evidence?.confidence ?? 'medium'
      spiritNote = evidence?.note ?? 'Default Spirit from creator observation (base vs build-reduced unknown). Editable under Custom base Spirit.'
    } else {
      provenanceLabel = 'Spectre · 1.0 estimate · Pre-1.0 Spirit'
      spiritConfidence = evidence?.confidence ?? 'low'
      spiritNote = evidence?.note ?? 'Default Spirit uses pre-1.0 export formula. Editable under Custom base Spirit.'
    }
  }

  const eligiblePassives = reservationPassives.filter(p => appliesReservation(skill, {
    id: `passive:${p.node_id}`,
    name: p.name,
    percent: p.percent,
    scope: p.scope,
  }))
  const eligibleMinionPassives = eligiblePassives.filter(p => p.scope === 'minion')
  const eligibleCompanionPassives = eligiblePassives.filter(p => p.scope === 'companion')
  const bonesOfUllr = appliesReservation(skill, { id: 'ullr', name: 'Bones of Ullr', percent: 0, scope: 'undead' })
  const minionPassives = eligibleMinionPassives.length > 0
  const companionPassives = eligibleCompanionPassives.length > 0

  return {
    isLevelScaled,
    costs: isLevelScaled ? [...costs] : null,
    constant: constant ? [...constant] : null,
    minSpirit,
    maxSpirit,
    lv7Spirit,
    lv20Spirit,
    lv40Spirit,
    rangeLabel,
    scope,
    source,
    evidence: evidence ?? null,
    provenanceLabel,
    provenanceTone,
    spiritConfidence,
    spiritNote,
    bonesOfUllr,
    minionPassives,
    companionPassives,
    eligiblePassives,
    eligibleMinionPassives,
    eligibleCompanionPassives,
    minionPassiveSummary: minionPassives ? `Eligible (${formatPassiveScopeSummary(eligibleMinionPassives)})` : 'Not eligible',
    companionPassiveSummary: companionPassives ? `Eligible (${formatPassiveScopeSummary(eligibleCompanionPassives)})` : 'Not eligible',
  }
}

function summarizePackBreakpoints(pack) {
  if (!pack || !Array.isArray(pack.sizes)) return null
  const bands = []
  let start = 1
  let current = pack.sizes[0]
  for (let lv = 2; lv <= pack.sizes.length; lv++) {
    if (pack.sizes[lv - 1] !== current) {
      bands.push({ from: start, to: lv - 1, count: current })
      start = lv
      current = pack.sizes[lv - 1]
    }
  }
  bands.push({ from: start, to: pack.sizes.length, count: current })
  return {
    min: Math.min(...pack.sizes),
    max: Math.max(...pack.sizes),
    bands,
    qualityPerActor: pack.quality_per_actor ?? null,
  }
}

function buildUnitSnapshot(skill, lv, quality = 0) {
  const profile = skill.profiles[0]
  const actorsPerCount = skill.pack ? skill.pack.sizes[lv - 1] : 1
  const baseSpirit = skill.reservation.costs ? skill.reservation.costs[lv - 1] : skill.reservation.constant[0]
  return {
    unit: {
      name: skill.name,
      count: 1,
      ...(skill.pack ? { actors_per_count: actorsPerCount } : {}),
      base_spirit: [baseSpirit, baseSpirit],
      role: 'Wiki',
      ...(skill.species !== null ? { spectre: true } : {}),
      damage_profile: profile,
      effective_level: lv,
      quality,
      supports: [],
      ...(skill.poison ? { poison: { chance: skill.poison.chance, duration: skill.poison.duration_seconds, magnitude: skill.poison.magnitude } } : {}),
    },
    profile,
    actorsPerCount,
    baseSpirit,
  }
}

function computeLevelSnapshot(skill, lv) {
  const { unit, profile, actorsPerCount, baseSpirit } = buildUnitSnapshot(skill, lv, 0)

  const poolTraces = []
  calculateArmyCapacityByUnit([unit], lv, NEUTRAL_ASSUMPTIONS, {}, 0, poolTraces)
  const poolTrace = poolTraces[0]
  const hasNativeEs = hasNativeEsProfile(profile)
  const life = hasNativeEs ? Math.round(poolTrace.basePool * nativeEsLifeFraction) : poolTrace.pool
  const es = hasNativeEs ? Math.round(poolTrace.basePool * nativeEsShieldFraction) : 0

  const hits = hasNoModeledHits(profile)
    ? []
    : calculateArmyHits([unit], lv, NEUTRAL_ASSUMPTIONS, {}, true, 0)

  const components = hits.map(hit => {
    const base = hit.trace.base
    const types = []
    let minTotal = 0
    let maxTotal = 0
    for (const type of DAMAGE_TYPES) {
      const range = base[type]
      if (!range || (range[0] === 0 && range[1] === 0)) continue
      types.push({ type, label: DAMAGE_TYPE_LABELS[type], min: range[0], max: range[1] })
      minTotal += range[0]
      maxTotal += range[1]
    }
    return {
      name: hit.component,
      types,
      totalRange: [minTotal, maxTotal],
      critChance: hit.trace.baseCritChance,
      critMultiplier: hit.trace.critMultiplier,
      freezeMultiplier: hit.freezeMultiplier,
      impactRadiusMetres: hit.impactRadiusMetres ?? null,
    }
  })

  return {
    level: lv,
    actorLevel: actorLevel(lv),
    baseSpirit,
    actorsPerCount,
    allyLifeBase: allyLife[actorLevel(lv)],
    lifeMultiplier: poolTrace.lifeMultiplier,
    pool: poolTrace.pool,
    life,
    es,
    hasNativeEs,
    untargetable: poolTrace.lifeMultiplier === 0,
    components,
    armourBreakOnHit: profile === 'ravenous_swarm' ? ravenousSwarmArmourBreakOnHit[lv - 1] : null,
  }
}

function deriveMaxChainTargets(skill) {
  if (!skill.tags.includes('chain') || hasNoModeledHits(skill.profiles[0])) return null
  const { unit } = buildUnitSnapshot(skill, 7, 0)
  const hits = calculateArmyHits([unit], 7, { ...NEUTRAL_ASSUMPTIONS, pack_targets: 99, unknown_pack_coverage: 'all' }, {}, false, 0)
  return hits.length > 0 ? hits[0].packTargets : null
}

function buildQualitySummary(skill, patch) {
  const profile = skill.profiles[0]
  if (skill.pack?.quality_per_actor) {
    return {
      modeled: true,
      summary: `+1 additional actor per ${skill.pack.quality_per_actor}% gem quality (rounded down). Alternate attack-speed quality is unmodeled.`,
    }
  }
  if (skill.quality_coverage.damage === 'scored') {
    const { unit } = buildUnitSnapshot(skill, 7, STANDARD_QUALITY_SAMPLE)
    const hits = calculateArmyHits([unit], 7, NEUTRAL_ASSUMPTIONS, {}, true, 0)
    const qualityFactor = hits[0]?.trace?.factors.find(f => f.label === 'Bind Spectre quality' || f.label === 'Gem quality')
    if (qualityFactor) {
      const pctAtSample = Math.round((qualityFactor.value - 1) * 10000) / 100
      const pctPerPoint = Math.round((pctAtSample / STANDARD_QUALITY_SAMPLE) * 100) / 100
      const label = skill.species !== null ? 'Bind Spectre quality' : 'gem quality'
      return {
        modeled: true,
        summary: `+${formatNum(pctPerPoint)}% more damage per 1% ${label} (+${formatNum(pctAtSample)}% more damage at ${STANDARD_QUALITY_SAMPLE}% quality).`,
      }
    }
  }
  if (skill.quality_coverage.durability === 'scored') {
    const sampleLv = maxEffectiveGemLevel
    const baseTraces = []
    const qualTraces = []
    calculateArmyCapacityByUnit([buildUnitSnapshot(skill, sampleLv, 0).unit], sampleLv, NEUTRAL_ASSUMPTIONS, {}, 0, baseTraces)
    calculateArmyCapacityByUnit([buildUnitSnapshot(skill, sampleLv, STANDARD_QUALITY_SAMPLE).unit], sampleLv, NEUTRAL_ASSUMPTIONS, {}, 0, qualTraces)
    const baseTrace = baseTraces[0]
    const qualTrace = qualTraces[0]
    if (hasNativeEsProfile(profile)) {
      const life = Math.round(baseTrace.basePool * nativeEsLifeFraction)
      const pctAtSample = Math.round(((qualTrace.pool - baseTrace.pool) / life) * 100)
      const pctPerPoint = Math.round((pctAtSample / STANDARD_QUALITY_SAMPLE) * 100) / 100
      return {
        modeled: true,
        summary: `+${formatNum(pctPerPoint)}% of final Life gained as extra maximum Energy Shield per 1% quality (+${formatNum(pctAtSample)}% at ${STANDARD_QUALITY_SAMPLE}% quality). Alternate cast-speed quality is unmodeled.`,
      }
    }
    const pctAtSample = Math.round(((qualTrace.pool / baseTrace.pool) - 1) * 100)
    const pctPerPoint = Math.round((pctAtSample / STANDARD_QUALITY_SAMPLE) * 100) / 100
    return {
      modeled: true,
      summary: `+${formatNum(pctPerPoint)}% more maximum Life per 1% quality (+${formatNum(pctAtSample)}% more Life at ${STANDARD_QUALITY_SAMPLE}% quality).`,
    }
  }
  if (profile === 'ravenous_swarm') {
    return {
      modeled: false,
      summary: `Quality adds generator aura radius only in ${patch} (no extra Swarms and no direct hit or capacity change scored).`,
    }
  }
  if (skill.quality_coverage.durability === 'unscored') {
    return {
      modeled: false,
      summary: 'Gem quality bonus is unscored in the calculator.',
    }
  }
  return {
    modeled: false,
    summary: 'No damage, Freeze, or durability effect scored from gem quality.',
  }
}

function buildRoleAndDamageSummary(skill, lv7) {
  const profile = skill.profiles[0]
  if (hasNoModeledHits(profile)) {
    return {
      kind: 'Utility Spell (no modeled hits)',
      damageTypes: ['None scored'],
      roleBadge: 'Utility · Capacity + Muster',
    }
  }
  const spell = isSpellProfile(profile)
  const melee = skill.tags.includes('melee')
  const ranged = skill.tags.includes('projectile') || skill.tags.includes('chain') || (spell && !melee)
  const kind = spell ? 'Spell' : melee ? 'Melee Attack' : ranged ? 'Ranged Attack' : 'Attack'

  const typeSet = new Set()
  for (const comp of lv7.components) {
    for (const entry of comp.types) typeSet.add(entry.label)
  }
  if (skill.poison) typeSet.add('Poison (Chaos DoT)')
  if (profile === 'ravenous_swarm') typeSet.add('Armour Break')
  const damageTypes = [...typeSet]
  const roleBadge = `${kind} · ${damageTypes.slice(0, 2).join(' / ')}`
  return { kind, damageTypes, roleBadge }
}

function buildMagnifiedAreaNote(profile) {
  const baseRadius = minionImpactRadius(profile)
  if (baseRadius === null) return null
  const radiusWithI = Math.floor(baseRadius * Math.floor(100 * Math.sqrt(supportValues.magnifiedAreaI)) / 100)
  const radiusWithII = Math.floor(baseRadius * Math.floor(100 * Math.sqrt(supportValues.magnifiedAreaII)) / 100)
  return {
    baseUnits: baseRadius,
    baseMetres: baseRadius / 10,
    tierIUnits: radiusWithI,
    tierIMetres: radiusWithI / 10,
    tierIIUnits: radiusWithII,
    tierIIMetres: radiusWithII / 10,
  }
}

function resolveCatalogSourceUrl(sourceRef, fileUrls) {
  if (/^https:\/\//.test(sourceRef)) return sourceRef
  const [file, fragment] = sourceRef.split('#', 2)
  const baseUrl = fileUrls[file]
  if (!baseUrl) {
    throw new Error(`Unknown catalog source file key "${file}" in "${sourceRef}"`)
  }
  return fragment ? `${baseUrl}#${fragment}` : baseUrl
}

function buildSourcesForSkill(skill, catalog, rawMinions, validRefSlugs) {
  const fileUrls = catalog.planning_catalog.source.files
  const seenUrls = new Set()
  const sources = []
  const addSource = (label, url, patch, confidence) => {
    if (!url || seenUrls.has(url)) return
    if (!url.startsWith('https://')) {
      throw new Error(`Wiki source "${label}" for skill "${skill.id}" resolved to non-HTTPS URL "${url}"`)
    }
    seenUrls.add(url)
    sources.push({ label, url, patch, confidence })
  }

  const patch = catalog.planning_catalog.source.game_patch
  if (skill.source && fileUrls[skill.source]) {
    addSource(`Pinned skill table (${skill.source})`, fileUrls[skill.source], patch, 'high')
  }
  if (skill.reservation.source && fileUrls[skill.reservation.source]) {
    addSource(
      skill.reservation.source === 'ghazzy_10_spectres'
        ? 'GhazzyTV 1.0 Bind Spectre Spirit testing video (2026-12-13)'
        : `Spirit reservation source (${skill.reservation.source})`,
      fileUrls[skill.reservation.source],
      skill.reservation.evidence?.patch ?? patch,
      skill.reservation.evidence?.confidence ?? 'high',
    )
  }
  if (skill.poison?.source) {
    addSource('Poison mechanics source', resolveCatalogSourceUrl(skill.poison.source, fileUrls), patch, skill.poison.confidence)
  }

  const deliveryDetails = minionDeliveryDetails(catalog.planning_catalog, skill)
  for (const detail of deliveryDetails) {
    if (detail.kind === 'sourced' && detail.source) {
      addSource(`${detail.label} (${detail.kind})`, detail.source, detail.patch, detail.confidence)
    }
  }

  const lowerName = skill.name.toLowerCase()
  for (const entry of catalog.sources ?? []) {
    if (entry.label.toLowerCase().includes(lowerName) || (skill.species && entry.label.toLowerCase().includes(skill.species.toLowerCase()))) {
      addSource(entry.label, entry.url, patch, 'reference')
    }
  }

  const refAnchors = []
  const seenAnchors = new Set()
  const addAnchor = (anchor, label) => {
    if (!anchor || seenAnchors.has(anchor)) return
    if (!validRefSlugs.has(anchor)) {
      throw new Error(`Wiki reference anchor "${anchor}" for skill "${skill.id}" does not exist in REFERENCES.md`)
    }
    seenAnchors.add(anchor)
    refAnchors.push({ anchor, label, url: `${REFERENCES_URL}#${anchor}` })
  }

  const rawSkill = rawMinions?.planning_catalog?.skills?.find(item => item.id === skill.id)
  if (rawSkill?.context_tip && typeof rawSkill.context_tip === 'object' && Array.isArray(rawSkill.context_tip.references)) {
    for (const ref of rawSkill.context_tip.references) {
      const match = /^REFERENCES\.md#(.+)$/.exec(ref)
      if (match) addAnchor(match[1], `REFERENCES.md#${match[1]}`)
    }
  }
  for (const entry of SKILL_REFERENCE_ANCHORS[skill.id] ?? []) {
    addAnchor(entry.anchor, entry.label)
  }

  return { sources, refAnchors, deliveryDetails }
}

function formatPercentMore(multiplier) {
  return `${formatNum(Math.round((multiplier - 1) * 10000) / 100)}%`
}

function formatPercentLess(multiplier) {
  return `${formatNum(Math.round((1 - multiplier) * 10000) / 100)}%`
}

function describeSupportMechanics(support, { patch, pierceExtraTargets, impactRadiusSkills, legalMinions, skills }) {
  const v = supportValues
  switch (support.name) {
    case 'Heavy Swing':
      return {
        shortSummary: `+${formatPercentMore(v.heavySwing)} more Melee Physical damage, ${formatPercentLess(v.heavySwingSpeed)} less Attack Speed`,
        pinnedEffect: `${formatPercentMore(v.heavySwing)} more Melee Physical Damage and ${formatPercentLess(v.heavySwingSpeed)} less Attack Speed (×${formatNum(v.heavySwing)} Physical hit, ×${formatNum(v.heavySwingSpeed)} attack speed).`,
        calculatorModel: `Multiplies Physical hit endpoints by ×${formatNum(v.heavySwing)} and applies a ×${formatNum(v.heavySwingSpeed)} More attack speed multiplier on melee Attack profiles. Raises Poison base damage from Physical hits, lowers Cold Freeze pressure via slower attack cadence when Cold is added, and changes hits per actor in ramped Rage.`,
        confirmedBullets: [
          `Pinned ${patch} multipliers: ×${formatNum(v.heavySwing)} Melee Physical damage and ×${formatNum(v.heavySwingSpeed)} Attack Speed.`,
        ],
        assumptionBullets: [],
      }

    case 'Heft':
      return {
        shortSummary: `+${formatPercentMore(v.heftMaximum)} more Maximum Physical damage`,
        pinnedEffect: `${formatPercentMore(v.heftMaximum)} more Maximum Physical Damage (×${formatNum(v.heftMaximum)} upper Physical hit endpoint only).`,
        calculatorModel: `Multiplies only the upper Physical damage roll by ×${formatNum(v.heftMaximum)} while keeping minimum Physical damage unchanged, raising average Physical hit damage and Poison base from Physical hits. Elemental hits and Cold Freeze buildup are unchanged.`,
        confirmedBullets: [
          `Pinned ${patch} multiplier: ×${formatNum(v.heftMaximum)} Maximum Physical hit damage only.`,
        ],
        assumptionBullets: [],
      }

    case 'Brutality I':
    case 'Brutality II': {
      const gain = support.name === 'Brutality II' ? v.brutalityIIGain : v.brutalityGain
      const gainPct = formatNum(gain * 100)
      return {
        shortSummary: `Gain ${gainPct}% as Extra Physical, ${formatPercentLess(v.brutalityElemental)} less Elemental damage`,
        pinnedEffect: `Gain ${gainPct}% of Damage as Extra Physical Damage and deal ${formatPercentLess(v.brutalityElemental)} less Elemental Damage (×${formatNum(v.brutalityElemental)} Cold, Fire, and Lightning).`,
        calculatorModel: `Adds ${gainPct}% of the pre-support base hit total as Extra Physical damage (additive with other Gain as Extra modifiers, with no gain-of-gain double-dipping) and multiplies Cold, Fire, and Lightning damage by ×${formatNum(v.brutalityElemental)}. Halves Cold Freeze buildup on Cold-dealing minions while preserving native Lightning Shock eligibility.`,
        confirmedBullets: [
          `Pinned ${patch} values: +${gainPct}% of pre-support hit gained as Extra Physical and ×${formatNum(v.brutalityElemental)} Elemental hit damage.`,
        ],
        assumptionBullets: [],
      }
    }

    case 'Cold Attunement':
    case 'Lightning Attunement':
    case 'Fire Attunement': {
      const element = support.name.split(' ')[0]
      const gainPct = formatNum(v.attunementGain * 100)
      const freezeNote = element === 'Cold'
        ? 'Adds Cold hit damage on any damaging minion, enabling First Freeze buildup even without native Cold damage.'
        : 'Halves Cold hit damage on Cold-dealing minions, reducing First Freeze buildup by half.'
      return {
        shortSummary: `Gain ${gainPct}% as Extra ${element}, ${formatPercentLess(v.attunementOther)} less other Elemental`,
        pinnedEffect: `Gain ${gainPct}% of Damage as Extra ${element} Damage and deal ${formatPercentLess(v.attunementOther)} less Damage of the other two Elemental types (×${formatNum(v.attunementOther)}).`,
        calculatorModel: `Adds ${gainPct}% of the pre-support hit total as Extra ${element} damage (additive with Brutality and Unholy Might, no gain-of-gain double-dipping) and multiplies the other two Elemental types by ×${formatNum(v.attunementOther)} while leaving Physical and Chaos unchanged. ${freezeNote}`,
        confirmedBullets: [
          `Pinned ${patch} values: +${gainPct}% of pre-support hit gained as Extra ${element} and ×${formatNum(v.attunementOther)} other Elemental damage.`,
        ],
        assumptionBullets: [
          'Calculator model exclusion: only one Attunement support may be socketed per skill (model exclusion group "attunement").',
        ],
      }
    }

    case 'Rapid Casting I':
    case 'Rapid Casting II': {
      const pct = support.name === 'Rapid Casting II' ? v.rapidCastingII : v.rapidCastingI
      const noHitLegal = legalMinions.filter(m => m.skill.coverage.damage === 'none').map(m => m.name)
      const noHitNote = noHitLegal.length > 0
        ? ` Legal as a utility slot on ${formatList(noHitLegal)} with 0 modeled DPS gain.`
        : ''
      return {
        shortSummary: `+${formatNum(pct)}% increased Cast Speed`,
        pinnedEffect: `${formatNum(pct)}% increased Cast Speed on supported Spell skills.`,
        calculatorModel: `Adds +${formatNum(pct)}% increased Cast Speed on Spell profiles, stacking additively with sceptre ally Cast Speed (×${formatNum(1 + pct / 100)} when no other increased Cast Speed is active) and multiplicatively with More speed modifiers such as Multishot (×${formatNum(v.multishotSpeed)}). Speeds up Cold Freeze buildup proportionally on Cold spells.${noHitNote}`,
        confirmedBullets: [
          `Pinned ${patch} value: +${formatNum(pct)}% increased Cast Speed (additive with other increased Cast Speed).`,
        ],
        assumptionBullets: [
          'Unmodeled passive tree or gear increased minion Cast Speed dilutes the relative speed gain when present.',
        ],
      }
    }

    case 'Controlled Destruction':
      return {
        shortSummary: `+${formatPercentMore(v.controlledDestruction)} more Spell damage, cannot Crit`,
        pinnedEffect: `${formatPercentMore(v.controlledDestruction)} more Spell Damage (×${formatNum(v.controlledDestruction)}) and supported Skills cannot deal Critical Hits (0% crit chance).`,
        calculatorModel: `Multiplies Spell hit damage and Cold Freeze buildup by ×${formatNum(v.controlledDestruction)} while overriding critical strike chance to 0% on the supported Spell. Net gain depends on the spell's base critical strike chance and effective critical damage multiplier.`,
        confirmedBullets: [
          `Pinned ${patch} values: ×${formatNum(v.controlledDestruction)} Spell hit damage and 0% Critical Strike Chance.`,
        ],
        assumptionBullets: [],
      }

    case 'Multishot I':
    case 'Multishot II': {
      const dmg = support.name === 'Multishot II' ? v.multishotII : v.multishotI
      const vaalTiming = minionActionTiming('vaal_guard')
      const slowedVaalAttack = vaalTiming.attackTime / v.multishotSpeed
      return {
        shortSummary: `+${v.multishotProjectiles} projectiles, ${formatPercentLess(dmg)} less dmg, ${formatPercentLess(v.multishotSpeed)} less speed`,
        pinnedEffect: `+${v.multishotProjectiles} Projectiles, ${formatPercentLess(dmg)} less Damage (×${formatNum(dmg)}), and ${formatPercentLess(v.multishotSpeed)} less Attack and Cast Speed (×${formatNum(v.multishotSpeed)}).`,
        calculatorModel: `Multiplies hit damage by ×${formatNum(dmg)} and action speed by ×${formatNum(v.multishotSpeed)} across standard projectile profiles. On cooldown-bound Vaal Guard Explosive Grenade (${formatNum(vaalTiming.attackTime)} s attack time, ${formatNum(vaalTiming.cooldown)} s cooldown), the slowed attack time (${formatNum(slowedVaalAttack)} s) remains below the ${formatNum(vaalTiming.cooldown)} s cooldown so grenade cadence stays ${formatNum(vaalTiming.rate)}/s. Extra projectiles add up to +${v.multishotProjectiles} distinct pack targets only (capped by Pack targets) with zero single-target shotgun overlap.`,
        confirmedBullets: [
          `Pinned ${patch} values: +${v.multishotProjectiles} projectiles, ×${formatNum(dmg)} damage, and ×${formatNum(v.multishotSpeed)} attack and cast speed.`,
        ],
        assumptionBullets: [
          'Pack targeting assumption: extra projectiles count distinct pack targets only and never grant single-target shotgun or explosion overlap.',
        ],
      }
    }

    case 'Elemental Armament I':
    case 'Elemental Armament II': {
      const mult = support.name === 'Elemental Armament II' ? v.elementalArmament : v.elementalArmamentI
      return {
        shortSummary: `+${formatPercentMore(mult)} more Elemental Attack damage`,
        pinnedEffect: `${formatPercentMore(mult)} more Elemental Damage with Attacks (×${formatNum(mult)} Cold, Fire, and Lightning attack damage).`,
        calculatorModel: `Multiplies Cold, Fire, and Lightning damage on Attack profiles by ×${formatNum(mult)}, including Cold Freeze buildup from elemental attack hits (such as Cold Attunement or added Attack Cold), while leaving Physical and Chaos damage unchanged.`,
        confirmedBullets: [
          `Pinned ${patch} multiplier: ×${formatNum(mult)} Elemental Damage on Attack hits.`,
        ],
        assumptionBullets: [],
      }
    }

    case 'Elemental Penetration':
      return {
        shortSummary: `Penetrates ${formatNum(v.elementalPenetrationPercent)}% Elemental Resistances`,
        pinnedEffect: `Supported Hits Penetrate ${formatNum(v.elementalPenetrationPercent)}% Elemental Resistances.`,
        calculatorModel: `Reduces positive enemy Cold, Fire, and Lightning resistances on Hits by ${formatNum(v.elementalPenetrationPercent)} percentage points down to PoE2's 0% floor (max(resist - ${formatNum(v.elementalPenetrationPercent)}%, 0%) when resist > 0%). Leaves 0% or negative resistances, Physical, Chaos (including Lich Unholy Might Extra Chaos), and Poison unchanged. Automatically speeds up Cold Freeze buildup when enemy Cold resistance is positive.`,
        confirmedBullets: [
          `Pinned ${patch} penetration rule: lowers positive enemy Elemental hit resistances by ${formatNum(v.elementalPenetrationPercent)}% down to a 0% floor (never below 0%).`,
        ],
        assumptionBullets: [],
      }

    case 'Meat Shield I':
    case 'Meat Shield II': {
      const dmg = support.name === 'Meat Shield II' ? v.meatShieldIIDamage : v.meatShieldIDamage
      const taken = support.name === 'Meat Shield II' ? v.meatShieldIIDamageTaken : v.meatShieldIDamageTaken
      const capGain = 1 / taken
      return {
        shortSummary: `${formatPercentLess(taken)} less dmg taken (×${formatNum(capGain)} Durability), ${formatPercentLess(dmg)} less dmg dealt`,
        pinnedEffect: `Supported Minions deal ${formatPercentLess(dmg)} less Damage (×${formatNum(dmg)}) and take ${formatPercentLess(taken)} less Damage (×${formatNum(taken)} incoming damage).`,
        calculatorModel: `Multiplies modeled hit damage, Poison base, and Cold Freeze buildup by ×${formatNum(dmg)} while multiplying effective targetable Durability capacity by ×${formatNum(capGain)} (÷${formatNum(taken)} incoming damage, stacking multiplicatively with Feeding Frenzy, Discipline ES, and Ice Armour). Untargetable Ravenous Swarm stays at 0 Durability capacity.`,
        confirmedBullets: [
          `Pinned ${patch} values: ×${formatNum(dmg)} minion damage dealt and ×${formatNum(taken)} minion damage taken.`,
        ],
        assumptionBullets: [],
      }
    }

    case 'Feeding Frenzy I':
    case 'Feeding Frenzy II': {
      const dmg = support.name === 'Feeding Frenzy II' ? v.feedingFrenzyIIDamage : v.feedingFrenzyIDamage
      const taken = support.name === 'Feeding Frenzy II' ? v.feedingFrenzyIIDamageTaken : v.feedingFrenzyIDamageTaken
      const capFactor = 1 / taken
      return {
        shortSummary: `+${formatPercentMore(dmg)} more minion dmg, +${formatPercentMore(taken)} more dmg taken`,
        pinnedEffect: `Supported Minions deal ${formatPercentMore(dmg)} more Damage (×${formatNum(dmg)}) and take ${formatPercentMore(taken)} more Damage (×${formatNum(taken)} incoming damage).`,
        calculatorModel: `Multiplies all modeled minion hit damage, Poison base, and Cold Freeze buildup by ×${formatNum(dmg)} while dividing effective targetable Durability capacity by ${formatNum(taken)} (×${formatNum(capFactor)} capacity, stacking multiplicatively with Meat Shield, Discipline ES, and Ice Armour). Excluded on untargetable Ravenous Swarm. Preserves the real DPS-vs-Durability trade-off between Tier 3 and Tier 4.`,
        confirmedBullets: [
          `Pinned ${patch} values: ×${formatNum(dmg)} minion damage dealt and ×${formatNum(taken)} minion damage taken. No Aggressive AI mechanic exists in PoE2 ${patch}.`,
        ],
        assumptionBullets: [],
      }
    }

    case 'Deep Freeze':
      return {
        shortSummary: 'Increases Freeze duration (unscored utility)',
        pinnedEffect: 'Increases Freeze duration on enemies Frozen by supported Skills.',
        calculatorModel: 'Legal utility support on damaging minions. Contributes 0 direct DPS, 0 First Freeze buildup speed, and 0 Durability capacity because the calculator scores timely First Freeze buildup only and leaves Freeze duration unscored.',
        confirmedBullets: [
          `Pinned ${patch} classification: Cold utility support.`,
        ],
        assumptionBullets: [],
      }

    case 'Pierce I':
    case 'Pierce II': {
      const after = support.name === 'Pierce II' ? v.pierceIIDamage : v.pierceIDamage
      const penaltyText = after < 1
        ? `${formatPercentLess(after)} less damage after piercing (×${formatNum(after)})`
        : 'no post-pierce damage penalty (×1)'
      return {
        shortSummary: `Projectiles Pierce (${penaltyText})`,
        pinnedEffect: `Supported Projectiles Pierce enemies with ${penaltyText}.`,
        calculatorModel: `Leaves single-target Boss DPS unchanged. In Pack mode when optional aligned Pierce follow-through is enabled, adds up to +${pierceExtraTargets} aligned direct target per projectile at ×${formatNum(after)} hit damage (scaling Pack DPS and Pack Cold Freeze pressure).`,
        confirmedBullets: [
          `Pinned ${patch} post-pierce damage modifier: ×${formatNum(after)} damage to pierced targets.`,
        ],
        assumptionBullets: [
          `Pack follow-through assumption: when Pierce follow-through is enabled, each projectile scores up to +${pierceExtraTargets} aligned target without assuming extra explosion triggers.`,
        ],
      }
    }

    case 'Elemental Army':
      return {
        shortSummary: 'Grants minion Elemental Resistances (unscored utility)',
        pinnedEffect: 'Grants Elemental Resistances to supported Minions.',
        calculatorModel: `Legal utility support on all ${support.compatible_groups.length} modeled minion skills. Contributes 0 modeled DPS, 0 Freeze, and 0 Durability capacity because minion elemental resistances are explicitly unscored.`,
        confirmedBullets: [
          `Pinned ${patch} classification: defensive Elemental Resistance support for minions.`,
        ],
        assumptionBullets: [],
      }

    case 'Last Gasp':
      return {
        shortSummary: 'Delays minion death briefly (unscored utility)',
        pinnedEffect: 'Supported Minions survive briefly before dying when their Life reaches 0.',
        calculatorModel: `Legal utility support on all ${support.compatible_groups.length} modeled minion skills. Contributes 0 modeled DPS, 0 Freeze, and 0 Durability capacity because delayed minion death and survival uptime are explicitly unscored.`,
        confirmedBullets: [
          `Pinned ${patch} classification: delayed-death survivability support for minions.`,
        ],
        assumptionBullets: [],
      }

    case 'Maim':
      return {
        shortSummary: 'Maims enemies on Attack hit (unscored utility)',
        pinnedEffect: 'Supported Attacks inflict Maim on Hit, reducing enemy movement speed.',
        calculatorModel: 'Legal utility support on Attack minions. Contributes 0 modeled DPS, 0 Freeze, and 0 Durability capacity because enemy movement speed reduction is explicitly unscored.',
        confirmedBullets: [
          `Pinned ${patch} classification: Attack utility support applying movement slow (no increased Physical damage taken in PoE2 ${patch}).`,
        ],
        assumptionBullets: [],
      }

    case 'Magnified Area I':
    case 'Magnified Area II': {
      const areaMult = support.name === 'Magnified Area II' ? v.magnifiedAreaII : v.magnifiedAreaI
      const radiusScale = Math.floor(100 * Math.sqrt(areaMult)) / 100
      const examples = impactRadiusSkills
        .map(item => {
          const scaled = Math.floor(item.baseUnits * radiusScale)
          return `${item.name}: ${formatNum(item.baseUnits / 10)} m → ${formatNum(scaled / 10)} m`
        })
        .join(', ')
      const unknownRadiusNames = legalMinions.filter(m => m.impactArea === null).map(m => m.name)
      const unknownRadiusClause = unknownRadiusNames.length > 0
        ? `, and skills with unexported or non-damaging radii (${formatList(unknownRadiusNames)}) receive no modeled radius increase`
        : ''
      return {
        shortSummary: `+${formatPercentMore(areaMult)} more Area of Effect`,
        pinnedEffect: `${formatPercentMore(areaMult)} more Area of Effect (×${formatNum(areaMult)} area, ×${formatNum(radiusScale)} truncated radius scale).`,
        calculatorModel: `Expands known base impact radii via floor(baseUnits × floor(100 × sqrt(${formatNum(areaMult)})) / 100), raising Pack target coverage under Compact and Spread pack formations (${examples}). Single-target Boss DPS stays unchanged${unknownRadiusClause}.`,
        confirmedBullets: [
          `Pinned ${patch} multiplier: ×${formatNum(areaMult)} Area of Effect.`,
        ],
        assumptionBullets: [
          'Pack coverage assumption: area expansion increases expected distinct targets inside the configured pack disk without repeated explosion overlap.',
        ],
      }
    }

    case 'Muster': {
      const pct = formatNum(v.musterPerType * 100)
      const excludedNonUndead = skills.filter(m => !m.isUndead).map(m => m.name)
      return {
        shortSummary: `+${pct}% more dmg per distinct Undead reviving minion type`,
        pinnedEffect: `Supported Undead Minions deal ${pct}% more Damage (×(1 + ${formatNum(v.musterPerType)} × N)) for each distinct Reviving Undead Minion type.`,
        calculatorModel: `Supports Undead minions only in ${patch} (excludes ${formatList(excludedNonUndead)}). Multiplies supported Undead minion damage, Poison base, and Cold Freeze buildup by 1 + ${formatNum(v.musterPerType)} × N across distinct configured Undead reviving types in the lineup. All Bind Spectre species share one reviving type, and configured Undead types retain credit while dead or at reduced presence.`,
        confirmedBullets: [
          `Pinned ${patch} rule: supports Undead minions only and grants +${pct}% more damage per distinct Undead reviving minion type.`,
        ],
        assumptionBullets: [
          'Death persistence has medium-confidence historical evidence without a controlled 1.0.0 runtime trace (configured Undead types retain credit even when presence is reduced).',
          'All Bind Spectre species are assumed to share one Undead reviving Muster type via the Bind Spectre Undead skill type.',
        ],
      }
    }

    case 'Loyalty': {
      const legalCompanionNames = legalMinions.map(m => m.name)
      return {
        shortSummary: `${formatPercentLess(v.loyaltyLife)} less Companion Life, redirects player hits (unscored)`,
        pinnedEffect: `Supported Companion takes a portion of Hit damage for you and has ${formatPercentLess(v.loyaltyLife)} less Maximum Life (×${formatNum(v.loyaltyLife)}).`,
        calculatorModel: `Legal only on Companion skills (${formatList(legalCompanionNames)}, because Infernal Hound lost Companion status in ${patch}). Multiplies Companion maximum Life by ×${formatNum(v.loyaltyLife)} in Durability (combining with Rhoa quality via PoB2 ModDB rounding) while leaving player hit redirection explicitly unscored.`,
        confirmedBullets: [
          `Pinned ${patch} values: Companion-only support with ×${formatNum(v.loyaltyLife)} Companion maximum Life.`,
        ],
        assumptionBullets: [],
      }
    }

    case 'Rage I':
    case 'Rage II': {
      const spec = rageSupportSpec([support.name])
      const maxMorePct = formatNum(spec.maxRage * rageDamageMorePerStack * 100)
      const hitsToMax = Math.ceil(spec.maxRage / spec.ragePerHit)
      return {
        shortSummary: `+${spec.ragePerHit} Rage/melee hit (up to ${spec.maxRage} Rage = +${maxMorePct}% Attack dmg)`,
        pinnedEffect: `Gain ${spec.ragePerHit} Rage on Melee Hit (up to ${spec.maxRage} maximum Rage at ${formatNum(rageDamageMorePerStack * 100)}% more Attack Damage per Rage = +${maxMorePct}% max, ${formatNum(rageGainIcdSeconds)} s gain ICD, decays ${rageDecayPerSecond} Rage/s after ${rageDecayDelaySeconds} s without gaining Rage).`,
        calculatorModel: `Default mode (${defaultRageMode}) simulates deterministic hit-by-hit Rage ramp per actor over the shared editable fight horizon (default ${defaultArmourBreakHorizonSeconds} s) starting from 0 Rage on hit 1 (${hitsToMax} hits to reach ${spec.maxRage} Rage without decay), applying the resulting average Attack Damage multiplier (up to ×${formatNum(1 + spec.maxRage * rageDamageMorePerStack)}) and piecewise-linear ramped First Freeze when Cold attack damage is active. Attack speed modifiers (Rapid Attacks I/II, Heavy Swing, sceptre ally Attack Speed) directly change hits per actor and average Rage. Optional steady mode evaluates flat ×${formatNum(1 + spec.maxRage * rageDamageMorePerStack)} at full ${spec.maxRage} Rage.`,
        confirmedBullets: [
          `Pinned ${patch} constants: +${spec.ragePerHit} Rage per melee hit, ${spec.maxRage} max Rage, ${formatNum(rageDamageMorePerStack * 100)}% more Attack Damage per Rage, ${formatNum(rageGainIcdSeconds)} s ICD, ${rageDecayDelaySeconds} s decay delay, and ${rageDecayPerSecond} Rage/s decay.`,
        ],
        assumptionBullets: [
          `Ramped Rage mode (default "${defaultRageMode}", ${defaultArmourBreakHorizonSeconds} s default horizon) assumes fresh-pull 0 Rage on hit 1, uniform hit spacing (dt = 1 / effectiveHitRatePerActor), and only subsequent hits benefiting from granted Rage for both DPS and First Freeze.`,
        ],
      }
    }

    case 'Rapid Attacks I':
    case 'Rapid Attacks II': {
      const pct = support.name === 'Rapid Attacks II' ? v.rapidAttacksII : v.rapidAttacksI
      const vaalTiming = minionActionTiming('vaal_guard')
      return {
        shortSummary: `+${formatNum(pct)}% increased Attack Speed`,
        pinnedEffect: `${formatNum(pct)}% increased Attack Speed on supported Attack skills with no damage penalty.`,
        calculatorModel: `Adds +${formatNum(pct)}% increased Attack Speed on Attack profiles, stacking additively with sceptre ally Attack Speed (×${formatNum(1 + pct / 100)} with zero other increased minion attack speed) and multiplicatively with Heavy Swing (×${formatNum(v.heavySwingSpeed)}) and Multishot (×${formatNum(v.multishotSpeed)}). Faster swings also increase hits per actor for ramped Rage I/II (subject to the ${formatNum(rageGainIcdSeconds)} s ICD) and native Armour Break/s. On cooldown-bound Vaal Guard (${formatNum(vaalTiming.cooldown)} s Explosive Grenade cooldown), grenade cadence stays capped at ${formatNum(vaalTiming.rate)}/s.`,
        confirmedBullets: [
          `Pinned ${patch} value: +${formatNum(pct)}% increased Attack Speed (additive with other increased Attack Speed).`,
        ],
        assumptionBullets: [],
      }
    }

    case 'Corrosion': {
      const corrPct = formatNum(corrosionArmourBreakPercent * 100)
      const physTakenPct = formatNum(fullyBrokenArmourPhysicalDamageTakenIncrease * 100)
      return {
        shortSummary: `Breaks Armour equal to ${corrPct}% of Poison dmg dealt`,
        pinnedEffect: `Supported Skills Break Enemy Armour equal to ${corrPct}% of Poison Damage dealt.`,
        calculatorModel: `Adds 0 direct flat DPS. Converts ${corrPct}% of single-target effective stack-capped Poison DPS into Armour Break per second (automatically reflecting Poison scaling from Escalating Poison, Deadly Poison I/II, and Swift Affliction I/II). Drives derived Fully Broken Armour uptime max(0, 1 - enemyArmour / breakPerSecond / horizon) over the editable fight horizon (default ${defaultArmourBreakHorizonSeconds} s), setting target Armour to 0 and granting +${physTakenPct}% Physical hit damage taken for ${fullyBrokenArmourDurationSeconds} s when target Armour > 0.`,
        confirmedBullets: [
          `Pinned ${patch} constants: ${corrPct}% of Poison damage as Armour Break, ${fullyBrokenArmourDurationSeconds} s Fully Broken Armour duration on monsters, 0 Armour override, and +${physTakenPct}% Physical hit damage taken.`,
        ],
        assumptionBullets: [
          `Derived Fully Broken Armour uptime uses the editable fight horizon (default ${defaultArmourBreakHorizonSeconds} s) at the conservative Rare/Unique 1× break rate.`,
        ],
      }
    }

    case 'Escalating Poison': {
      const capAfter = poisonMaxStacks + v.escalatingPoisonExtraStacks
      const durAfter = poisonBaseDuration * v.escalatingPoisonDuration
      return {
        shortSummary: `+${v.escalatingPoisonExtraStacks} max Poison stack (${poisonMaxStacks} → ${capAfter}), ${formatPercentLess(v.escalatingPoisonDuration)} less Poison duration`,
        pinnedEffect: `Supported Skills can inflict +${v.escalatingPoisonExtraStacks} additional Poison stack on a target (${poisonMaxStacks} → ${capAfter}) with ${formatPercentLess(v.escalatingPoisonDuration)} less Poison Duration (×${formatNum(v.escalatingPoisonDuration)}).`,
        calculatorModel: `Raises the supported skill's Poison stack cap per target from ${poisonMaxStacks} to ${capAfter} and multiplies Poison duration by ×${formatNum(v.escalatingPoisonDuration)} (${formatNum(poisonBaseDuration)} s → ${formatNum(durAfter)} s base). Scales modeled Poison DPS and Corrosion Armour Break on Poison-inflicting minions like Ravenous Swarm without altering direct hit damage.`,
        confirmedBullets: [
          `Pinned ${patch} values: +${v.escalatingPoisonExtraStacks} max Poison stack per target and ×${formatNum(v.escalatingPoisonDuration)} Poison duration.`,
        ],
        assumptionBullets: [],
      }
    }

    case 'Deadly Poison I':
    case 'Deadly Poison II': {
      const hitMult = support.name === 'Deadly Poison II' ? v.deadlyPoisonIIHit : v.deadlyPoisonIHit
      const mag = support.name === 'Deadly Poison II' ? v.deadlyPoisonIIPoisonMagnitude : v.deadlyPoisonIPoisonMagnitude
      const netPerStack = hitMult * mag
      return {
        shortSummary: `+${formatPercentMore(mag)} more Poison magnitude, ${formatPercentLess(hitMult)} less Hit dmg (net ×${formatNum(netPerStack)}/stack)`,
        pinnedEffect: `${formatPercentLess(hitMult)} less Hit Damage (×${formatNum(hitMult)}) and ${formatPercentMore(mag)} more Magnitude of Poison inflicted (×${formatNum(mag)}).`,
        calculatorModel: `Multiplies hit damage (and Cold Freeze buildup) by ×${formatNum(hitMult)} before computing the pre-mitigation Physical + Chaos Poison base, then multiplies Poison magnitude by ×${formatNum(mag)} for a net ×${formatNum(netPerStack)} Poison DPS per stack (scaling Poison DPS and Corrosion Armour Break while trading away direct hit damage). Preserves the direct-hit vs Poison trade-off between Tier 2 and Tier 4.`,
        confirmedBullets: [
          `Pinned ${patch} values: ×${formatNum(hitMult)} hit damage and ×${formatNum(mag)} Poison magnitude (net ×${formatNum(netPerStack)} per Poison stack).`,
        ],
        assumptionBullets: [],
      }
    }

    case 'Swift Affliction I':
    case 'Swift Affliction II': {
      const mag = v.swiftAfflictionPoisonMagnitude
      const dur = support.name === 'Swift Affliction II' ? v.swiftAfflictionIIDuration : v.swiftAfflictionIDuration
      const durAfter = poisonBaseDuration * dur
      return {
        shortSummary: `+${formatPercentMore(mag)} more Ailment magnitude, ${formatPercentLess(dur)} less Ailment duration`,
        pinnedEffect: `${formatPercentMore(mag)} more Magnitude of Damaging Ailments (×${formatNum(mag)}) and ${formatPercentLess(dur)} less Duration of Damaging Ailments (×${formatNum(dur)}).`,
        calculatorModel: `Applies a single ×${formatNum(mag)} multiplier to Poison magnitude (non-Ailment DoT does not double-dip Poison in PoE2) and multiplies Poison duration by ×${formatNum(dur)} (${formatNum(poisonBaseDuration)} s → ${formatNum(durAfter)} s base). Boosts Poison DPS and Corrosion Armour Break on Poison-inflicting minions without penalizing direct hit damage.`,
        confirmedBullets: [
          `Pinned ${patch} values: ×${formatNum(mag)} Damaging Ailment magnitude and ×${formatNum(dur)} Damaging Ailment duration.`,
        ],
        assumptionBullets: [],
      }
    }

    case 'Armour Demolisher I':
    case 'Armour Demolisher II': {
      const more = support.name === 'Armour Demolisher II' ? v.armourDemolisherIIMore : v.armourDemolisherIMore
      return {
        shortSummary: `+${formatPercentMore(more)} more Armour Break effect`,
        pinnedEffect: `Supported Skills have ${formatPercentMore(more)} more Armour Break effect (×${formatNum(more)} Armour Break rate).`,
        calculatorModel: `Adds 0 direct flat DPS. Multiplies the supported skill's Armour Break per second (from native Armour Break such as Ravenous Swarm and/or Corrosion Poison Armour Break) by ×${formatNum(more)}, shortening time to Fully Broken Armour and raising derived Fully Broken Armour uptime over the editable fight horizon (default ${defaultArmourBreakHorizonSeconds} s) when target Armour > 0.`,
        confirmedBullets: [
          `Pinned ${patch} multiplier: ×${formatNum(more)} Armour Break effect.`,
        ],
        assumptionBullets: [
          `Derived Fully Broken Armour uptime uses the editable fight horizon (default ${defaultArmourBreakHorizonSeconds} s) at the conservative Rare/Unique 1× break rate.`,
        ],
      }
    }

    case 'Minion Mastery':
      return {
        shortSummary: `+${v.minionMasteryLevelBonus} to Level of Supported Minion Skills (capped at Lv ${maxEffectiveGemLevel})`,
        pinnedEffect: `+${v.minionMasteryLevelBonus} to Level of Supported Minion Skills.`,
        calculatorModel: `Raises the supported skill's effective combat level by +${v.minionMasteryLevelBonus} up to the Lv ${maxEffectiveGemLevel} ceiling, scaling minion hit damage, actor Life/ES, spell scaling, Ravenous Swarm count and Armour Break, Wolf Pack wolf count, Skeletal Cleric Life, and level-scaled Spirit reservation across breakpoints. Preserves explicit Custom base Spirit overrides, never unlocks skill engraving requirements, and never scales Stoic Sceptre's Discipline.`,
        confirmedBullets: [
          `Pinned ${patch} stat: +${v.minionMasteryLevelBonus} to Level of Supported Minion Skills.`,
        ],
        assumptionBullets: [
          `Effective level bonus caps at Lv ${maxEffectiveGemLevel}. Applying to item- or ascendancy-granted skills (Skeletal Warrior, Infernal Hound) follows pinned Minion skill-type data with medium-high confidence pending live in-game tooltip confirmation.`,
        ],
      }

    default:
      throw new Error(`Missing wiki mechanics descriptor for support "${support.name}"`)
  }
}

function buildSourcesForSupport(support, catalog, validRefSlugs, hasInGameRecs) {
  const fileUrls = catalog.planning_catalog.source.files
  const patch = catalog.planning_catalog.source.game_patch
  const seenUrls = new Set()
  const sources = []
  const addSource = (label, url, sourcePatch, confidence) => {
    if (!url || seenUrls.has(url)) return
    if (!url.startsWith('https://')) {
      throw new Error(`Wiki source "${label}" for support "${support.name}" resolved to non-HTTPS URL "${url}"`)
    }
    seenUrls.add(url)
    sources.push({ label, url, patch: sourcePatch, confidence })
  }

  if (support.source && fileUrls[support.source]) {
    const attrName = attributeLabels[support.attribute] ?? support.attribute
    addSource(`Pinned ${attrName} support table (${support.source})`, fileUrls[support.source], patch, 'high')
  }

  const lowerName = support.name.toLowerCase()
  const lowerFamily = support.family.toLowerCase()
  for (const entry of catalog.sources ?? []) {
    const lowerLabel = entry.label.toLowerCase()
    if (lowerLabel.includes(lowerName) || lowerLabel.includes(lowerFamily)) {
      addSource(entry.label, entry.url, patch, 'reference')
    }
  }

  const refAnchors = []
  const seenAnchors = new Set()
  const addAnchor = (anchor, label) => {
    if (!anchor || seenAnchors.has(anchor)) return
    if (!validRefSlugs.has(anchor)) {
      throw new Error(`Wiki reference anchor "${anchor}" for support "${support.name}" does not exist in REFERENCES.md`)
    }
    seenAnchors.add(anchor)
    refAnchors.push({ anchor, label, url: `${REFERENCES_URL}#${anchor}` })
  }

  for (const entry of SUPPORT_REFERENCE_ANCHORS[support.name] ?? []) {
    addAnchor(entry.anchor, entry.label)
  }
  if (hasInGameRecs) {
    addAnchor('content-update-1002--in-game-recommended-support-gems-pos-iycn-checked-2026-12-14', `In-game Recommended Support Gems (${recommendedSupportsData.patch})`)
  }
  for (const entry of SUPPORT_BASE_REFERENCE_ANCHORS) {
    addAnchor(entry.anchor, entry.label)
  }

  return { sources, refAnchors }
}

function buildSupportRecommendationIndex(skills, planningSupports) {
  const modeledIndex = buildModeledSupportIndex(planningSupports)
  const skillById = new Map(skills.map(entry => [entry.id, entry]))
  const spectreSkills = skills.filter(entry => entry.isSpectre)

  const modeledDirectBySupport = new Map()
  const modeledSpectreBySupport = new Map()
  const unmodeledMap = new Map()

  for (const [recSkillId, record] of Object.entries(recommendedSupportsData.skills)) {
    const isBindSpectre = recSkillId === 'bind-spectre'
    const skillEntry = isBindSpectre ? null : skillById.get(recSkillId) ?? null
    for (const tier of supportGemLevels) {
      const items = record.tiers[String(tier)] ?? []
      for (const item of items) {
        const lookupKey = normalizeSupportLookupName(item.name)
        const matched = modeledIndex.get(lookupKey) ?? null
        if (matched) {
          if (isBindSpectre) {
            const speciesStatuses = spectreSkills.map(spec => {
              const resolved = getRecommendedSupportsForSkill(spec.skill, planningSupports)
              const recEntry = resolved?.tiers
                .find(t => t.tier === tier)
                ?.entries.find(e => e.canonicalName === matched.name)
              return {
                skillId: spec.id,
                skillName: spec.name,
                href: spec.href,
                status: recEntry?.status ?? 'not-scored-for-minion',
              }
            })
            modeledSpectreBySupport.set(matched.name, { tier, species: speciesStatuses })
          } else if (skillEntry) {
            const resolved = getRecommendedSupportsForSkill(skillEntry.skill, planningSupports)
            const recEntry = resolved?.tiers
              .find(t => t.tier === tier)
              ?.entries.find(e => e.canonicalName === matched.name)
            const list = modeledDirectBySupport.get(matched.name) ?? []
            list.push({
              skillId: skillEntry.id,
              skillName: skillEntry.name,
              href: skillEntry.href,
              tier,
              status: recEntry?.status ?? 'not-scored-for-minion',
            })
            modeledDirectBySupport.set(matched.name, list)
          }
        } else {
          let entry = unmodeledMap.get(lookupKey)
          if (!entry) {
            entry = { name: item.name, tier: item.tier, skills: [] }
            unmodeledMap.set(lookupKey, entry)
          }
          entry.skills.push({
            skillId: recSkillId,
            skillName: isBindSpectre ? 'Bind Spectre' : (skillEntry?.name ?? record.name),
            href: isBindSpectre ? '/wiki/minions/#group-spectre' : (skillEntry?.href ?? '/wiki/minions/'),
            tier: item.tier,
            isBindSpectre,
          })
        }
      }
    }
  }

  for (const list of modeledDirectBySupport.values()) {
    list.sort((a, b) => a.tier - b.tier || a.skillName.localeCompare(b.skillName))
  }
  const unmodeledRecommendedSupports = [...unmodeledMap.values()]
    .map(entry => ({
      ...entry,
      skills: entry.skills.sort((a, b) => a.skillName.localeCompare(b.skillName)),
    }))
    .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name))

  return {
    modeledDirectBySupport,
    modeledSpectreBySupport,
    unmodeledRecommendedSupports,
  }
}

function requireLockString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`data/upstream.lock.json is missing ${label}`)
  }
  return value
}

function requireSnapshotString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Committed snapshot metadata is missing ${label}`)
  }
  return value
}

// Developer page model: published-data claims come from committed snapshot metadata,
// while the current extraction pins table reads data/upstream.lock.json verbatim.
function buildDevelopersModel({ upstreamLockPath, wrongNumberTemplatePath, generatedDataPath, catalog, skills, supports }) {
  const lock = JSON.parse(readFileSync(upstreamLockPath, 'utf8'))
  const { extractor, dat_schema: datSchema, pob2, skilltree } = lock
  const lockPatch = requireLockString(lock.poe2_patch, 'poe2_patch')
  const upstream = [
    {
      key: 'extractor',
      name: requireLockString(extractor?.package, 'extractor.package'),
      refLabel: 'Version',
      ref: requireLockString(extractor?.version, 'extractor.version'),
      extra: null,
      license: requireLockString(extractor?.license, 'extractor.license'),
      url: `https://www.npmjs.com/package/${extractor.package}/v/${extractor.version}`,
      role: `Reads PoE2 patch ${lockPatch} game files locally on a maintainer machine during extraction.`,
    },
    {
      key: 'dat_schema',
      name: requireLockString(datSchema?.repo, 'dat_schema.repo'),
      refLabel: 'Commit',
      ref: requireLockString(datSchema?.commit, 'dat_schema.commit'),
      extra: `Schema version ${datSchema.schema_version}`,
      license: requireLockString(datSchema?.license, 'dat_schema.license'),
      url: `https://github.com/${datSchema.repo}/commit/${datSchema.commit}`,
      role: `Column layout for GGG .datc64 tables when extracting patch ${lockPatch} (schema file pinned by sha256).`,
    },
    {
      key: 'pob2',
      name: requireLockString(pob2?.repo, 'pob2.repo'),
      refLabel: 'Commit',
      ref: requireLockString(pob2?.commit, 'pob2.commit'),
      extra: null,
      license: requireLockString(pob2?.license, 'pob2.license'),
      url: `https://github.com/${pob2.repo}/tree/${pob2.commit}`,
      role: 'Cross-check reference for extracted gem, minion and Spectre numbers.',
    },
    {
      key: 'skilltree',
      name: requireLockString(skilltree?.repo, 'skilltree.repo'),
      refLabel: 'Commit',
      ref: requireLockString(skilltree?.commit, 'skilltree.commit'),
      extra: null,
      license: requireLockString(skilltree?.license, 'skilltree.license'),
      url: `https://github.com/${skilltree.repo}/commit/${skilltree.commit}`,
      role: 'Official passive and ascendancy tree export reference for reservation passives and ascendancy nodes.',
    },
  ]
  if (!Number.isInteger(datSchema.schema_version)) {
    throw new Error('data/upstream.lock.json is missing dat_schema.schema_version')
  }

  const generated = JSON.parse(readFileSync(generatedDataPath, 'utf8'))
  const generatedSources = generated.sources ?? {}
  const recommendedSources = recommendedSupportsData.sources ?? {}
  const catalogSource = catalog.planning_catalog.source ?? {}
  const snapshot = {
    catalog: {
      patch: requireSnapshotString(catalogSource.game_patch, 'catalog game_patch'),
      commit: requireSnapshotString(catalogSource.commit, 'catalog commit'),
      checkedOn: requireSnapshotString(catalog.checked_on, 'catalog checked_on'),
    },
    generated: {
      patch: requireSnapshotString(generatedSources.poe2_patch, 'generated snapshot poe2_patch'),
      schemaCommit: requireSnapshotString(generatedSources.schema_commit, 'generated snapshot schema_commit'),
      schemaSha256: requireSnapshotString(generatedSources.schema_sha256, 'generated snapshot schema_sha256'),
      schemaDrift: Boolean(generatedSources.schema_drift),
      pob2Commit: requireSnapshotString(generatedSources.pob2_commit, 'generated snapshot pob2_commit'),
      extractorPackage: requireSnapshotString(generatedSources.extractor_package, 'generated snapshot extractor_package'),
      extractorVersion: requireSnapshotString(generatedSources.extractor_version, 'generated snapshot extractor_version'),
      tableCount: generated.tables_read.length,
      minionSkillCount: Object.keys(generated.minion_skills).length,
      supportCount: Object.keys(generated.supports).length,
    },
    recommended: {
      patch: requireSnapshotString(recommendedSupportsData.patch, 'recommended snapshot patch'),
      table: requireSnapshotString(recommendedSupportsData.table, 'recommended snapshot table'),
      skillCount: Object.keys(recommendedSupportsData.skills).length,
      schemaCommit: requireSnapshotString(recommendedSources.schema_commit, 'recommended snapshot schema_commit'),
      schemaSha256: requireSnapshotString(recommendedSources.schema_sha256, 'recommended snapshot schema_sha256'),
      schemaDrift: Boolean(recommendedSources.schema_drift),
      pob2Commit: requireSnapshotString(recommendedSources.pob2_commit, 'recommended snapshot pob2_commit'),
      extractorPackage: requireSnapshotString(recommendedSources.extractor_package, 'recommended snapshot extractor_package'),
      extractorVersion: requireSnapshotString(recommendedSources.extractor_version, 'recommended snapshot extractor_version'),
    },
  }
  const generatedData = {
    patch: snapshot.generated.patch,
    tableCount: snapshot.generated.tableCount,
    minionSkillCount: snapshot.generated.minionSkillCount,
    supportCount: snapshot.generated.supportCount,
    schemaCommit: snapshot.generated.schemaCommit,
    recommendedPatch: snapshot.recommended.patch,
    recommendedTable: snapshot.recommended.table,
    recommendedSkillCount: snapshot.recommended.skillCount,
    recommendedSchemaCommit: snapshot.recommended.schemaCommit,
  }

  const mappedGroupIds = new Set(pobSkillMappings.map(mapping => mapping.groupId))
  const frostMage = skills.find(entry => entry.id === 'frost-mage')
  const warrior = skills.find(entry => entry.id === 'warrior')
  const sampleSpectre = skills.find(entry => entry.isSpectre && mappedGroupIds.has(entry.id))
  const sampleSupportName = 'Controlled Destruction'
  const exampleStage = progressionStages[progressionStages.length - 1]
  const exampleNotable = reservationPassives.find(p => p.kind === 'notable' && p.scope === 'minion')
  if (!frostMage || !warrior || !sampleSpectre || !exampleNotable
    || ![frostMage, warrior].every(entry => mappedGroupIds.has(entry.id))
    || !pobSupportMappings.some(mapping => mapping.name === sampleSupportName)
    || !frostMage.legalSupports.some(item => item.name === sampleSupportName)) {
    throw new Error('Developers page sample lineup requires mapped warrior, frost-mage, a mapped Spectre, a minion notable and a legal Controlled Destruction support')
  }
  const sampleAllocations = [
    { group: warrior.id, count: exampleStage.free_warriors_from_sceptre, supports: [] },
    { group: frostMage.id, count: 2, supports: [sampleSupportName] },
    { group: sampleSpectre.id, count: 1, supports: [] },
  ]
  const sampleLabel = 'Sample lineup'
  const planningExample = applyProgressionStageOverrides({
    support_sockets: defaultSupportSockets,
    reservation_efficiency: { passives: [exampleNotable.node_id] },
    required_groups: [frostMage.id],
  }, exampleStage.id)
  // Fail closed: the published example must pass the same validation the CLI runs.
  const planningSnapshot = normalizeMinionPlanning(createDefaultPlanningJournal(), catalog, planningExample)
  const sampleLevel = exampleStage.effective_level + exampleStage.gem_level_bonus
  for (const allocation of sampleAllocations) {
    const resolved = planningSnapshot.groups.find(group => group.id === allocation.group)
    if (!resolved || resolved.inputs.effectiveLevel.value !== sampleLevel) {
      throw new Error(`Developers page sample minion ${allocation.group} must resolve to the published planning example level ${sampleLevel}`)
    }
  }
  const samplePobXml = buildLineupPobXml({
    allocations: sampleAllocations,
    spirit: exampleStage.spirit,
    label: sampleLabel,
    commonLevel: sampleLevel,
  })
  const sampleBuild = exportGggBuild({ allocations: sampleAllocations }, {
    label: sampleLabel,
    spiritBudget: exampleStage.spirit,
    patch: catalog.planning_catalog.source.game_patch,
    commonLevel: sampleLevel,
  })

  const template = parseYaml(readFileSync(wrongNumberTemplatePath, 'utf8'))
  const issueFields = (template.body ?? [])
    .filter(item => typeof item.id === 'string')
    .map(item => ({ id: item.id, label: item.attributes?.label ?? item.id, required: item.validations?.required === true }))
  const issuesUrl = readConfiguredIssuesUrl(process.env.VITE_ISSUES_URL ?? null) ?? DEFAULT_ISSUES_URL
  const chooseUrl = `${issuesUrl}/choose`
  const wrongNumberUrl = new URL(issuesUrl)
  wrongNumberUrl.searchParams.set('template', WRONG_NUMBER_ISSUE_TEMPLATE)

  return {
    lockCheckedOn: requireLockString(lock.checked_on, 'checked_on'),
    lockPatch,
    lockSchemaVersion: lock.schema_version,
    schemaVersion: datSchema.schema_version,
    schemaSha256: requireLockString(datSchema.schema_sha256, 'dat_schema.schema_sha256'),
    upstream,
    snapshot,
    generatedData,
    shareRows: shareParams.map(name => ({ name, ...shareParamDocs[name] })),
    pob: {
      targetVersion: pobTargetVersion,
      skillMappingCount: pobSkillMappings.length,
      supportMappingCount: pobSupportMappings.length,
      grantedBySceptre: pobSkillMappings.filter(m => m.grantedBy === 'sceptre').map(m => m.nameSpec),
      grantedByAscendancy: pobSkillMappings.filter(m => m.grantedBy === 'ascendancy').map(m => m.nameSpec),
      sampleAllocations,
      sampleLabel,
      sampleLevel,
      sampleSpectreName: sampleSpectre.name,
      sampleSupportName,
      sampleFrostMageName: frostMage.name,
      sampleWarriorName: warrior.name,
      samplePobXml,
      sampleBuildJson: sampleBuild.json,
      sampleBuildFilename: sampleBuild.filename,
      sampleOmittedGrantedSkills: sampleBuild.omittedGrantedSkills,
    },
    planning: {
      example: planningExample,
      exampleStage,
      exampleNotable,
      json: `${JSON.stringify(planningExample, null, 2)}\n`,
      yaml: stringifyYaml(planningExample),
      stageIds: [...progressionStageIds],
    },
    issues: {
      issuesUrl,
      chooseUrl,
      wrongNumberUrl: wrongNumberUrl.toString(),
      template: WRONG_NUMBER_ISSUE_TEMPLATE,
      fields: issueFields,
    },
    iconCount: new Set(Object.values(gameIcons)).size,
  }
}

export function buildWikiModel({
  minionsPath = DEFAULT_MINIONS_PATH,
  referencesPath = DEFAULT_REFERENCES_PATH,
  upstreamLockPath = DEFAULT_UPSTREAM_LOCK_PATH,
  wrongNumberTemplatePath = DEFAULT_WRONG_NUMBER_TEMPLATE_PATH,
} = {}) {
  const minionsYaml = readFileSync(minionsPath, 'utf8')
  // Parse twice so catalog resolution never shares objects with the raw YAML read for source attribution.
  const rawMinions = parseYaml(minionsYaml)
  const { resolved: catalog, generatedDataPath } = resolveMinionCatalogWithMetadata(parseYaml(minionsYaml), { minionsPath, referencesPath })
  const referencesMd = readFileSync(referencesPath, 'utf8')
  const validRefSlugs = extractMarkdownHeadingSlugs(referencesMd)
  const planning = catalog.planning_catalog
  const patch = planning.source.game_patch
  const uptimeScopeLabels = buildUptimeScopeLabels(catalog.damage_assumptions)
  const pierceExtraTargets = catalog.model_assumptions?.pierce_delivery?.value?.additional_direct_targets_per_projectile ?? 1

  const skills = planning.skills.map(skill => {
    const profile = skill.profiles[0]
    const category = classifySkillCategory(skill)
    const iconSlug = gameIcons[skill.name] ?? null
    const iconPath = iconSlug ? `/icons/${iconSlug}.webp` : null
    const acquisition = buildAcquisitionSummary(skill, planning.skill_requirements)
    const spirit = buildSpiritSummary(skill, patch)
    const packSummary = summarizePackBreakpoints(skill.pack)
    const quality = buildQualitySummary(skill, patch)
    const levels = ALL_LEVELS.map(lv => computeLevelSnapshot(skill, lv))
    const lv7 = levels[6]
    const role = buildRoleAndDamageSummary(skill, lv7)
    const timing = hasNoModeledHits(profile) ? null : minionActionTiming(profile)
    const uptimeScope = firingUptimeScope(profile)
    const impactArea = buildMagnifiedAreaNote(profile)
    const maxChainTargets = deriveMaxChainTargets(skill)
    const chainDistanceMetres = skill.delivery.values.chain_distance_metres.value
    const loyalPackCount = skill.id === 'hound'
      ? actorsPerCountForSkillGem(
          { id: skill.id, skill, inputs: { effectiveLevel: { value: 1 }, quality: { value: 0 } }, hasCustomEffectiveLevel: false },
          1,
          0,
          true,
        )
      : null

    const legalSupports = planning.supports
      .filter(support => support.compatible_groups.includes(skill.id) && (support.name !== 'Muster' || isUndeadMinion(skill)))
      .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name))

    const legalSupportsByTier = supportGemLevels
      .map(tier => ({ tier, supports: legalSupports.filter(support => support.tier === tier) }))
      .filter(group => group.supports.length > 0)

    const recommendedSupports = getRecommendedSupportsForSkill(skill, planning.supports)
    const coverageWarning = SKILL_COVERAGE_WARNINGS[skill.id] ?? null
    const { sources, refAnchors, deliveryDetails } = buildSourcesForSkill(skill, catalog, rawMinions, validRefSlugs)

    return {
      skill,
      id: skill.id,
      name: skill.name,
      profile,
      category,
      iconPath,
      href: `/wiki/minions/${skill.id}/`,
      acquisition,
      spirit,
      packSummary,
      quality,
      role,
      timing,
      uptimeScope,
      uptimeLabel: uptimeScope ? uptimeScopeLabels[uptimeScope] : 'None (no modeled hits)',
      impactArea,
      maxChainTargets,
      chainDistanceMetres,
      pierceExtraTargets,
      loyalPackCount,
      levels,
      keyLevels: KEY_SCALING_LEVELS.map(lv => levels[lv - 1]),
      lv1: levels[0],
      lv7,
      lv20: levels[19],
      lv40: levels[maxEffectiveGemLevel - 1],
      legalSupports,
      legalSupportsByTier,
      recommendedSupports,
      coverageWarning,
      nativeShock: hasNativeLightningHit(profile),
      isUndead: isUndeadMinion(skill),
      isCompanion: skill.tags.includes('companion'),
      isSpectre: skill.species !== null,
      sources,
      refAnchors,
      deliveryDetails,
    }
  })

  const categories = CATEGORY_ORDER.map(cat => ({
    ...cat,
    minions: skills.filter(item => item.category === cat.id),
  })).filter(cat => cat.minions.length > 0)

  const impactRadiusSkills = skills
    .filter(entry => entry.impactArea !== null)
    .map(entry => ({ id: entry.id, name: entry.name, baseUnits: entry.impactArea.baseUnits }))

  const {
    modeledDirectBySupport,
    modeledSpectreBySupport,
    unmodeledRecommendedSupports,
  } = buildSupportRecommendationIndex(skills, planning.supports)

  const seenSupportSlugs = new Set()
  const supports = planning.supports.map(support => {
    const slug = supportWikiSlug(support.name)
    if (!slug || seenSupportSlugs.has(slug)) {
      throw new Error(`Duplicate or empty support wiki slug "${slug}" for "${support.name}"`)
    }
    seenSupportSlugs.add(slug)

    const iconSlug = gameIcons[support.name] ?? null
    const iconPath = iconSlug ? `/icons/${iconSlug}.webp` : null
    const legalMinions = skills.filter(
      entry => support.compatible_groups.includes(entry.id) && (support.name !== 'Muster' || entry.isUndead),
    )
    const mechanics = describeSupportMechanics(support, {
      patch,
      pierceExtraTargets,
      impactRadiusSkills,
      legalMinions,
      skills,
    })
    const familySiblings = planning.supports
      .filter(other => other.family === support.family && other.name !== support.name)
      .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name))
      .map(other => ({
        name: other.name,
        tier: other.tier,
        attribute: other.attribute,
        attributeCost: other.attribute_cost,
        slug: supportWikiSlug(other.name),
        href: `/wiki/supports/${supportWikiSlug(other.name)}/`,
      }))
    const exclusionSiblings = support.model_exclusion_group
      ? planning.supports
          .filter(other => other.model_exclusion_group === support.model_exclusion_group && other.name !== support.name)
          .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name))
          .map(other => ({
            name: other.name,
            tier: other.tier,
            attribute: other.attribute,
            attributeCost: other.attribute_cost,
            slug: supportWikiSlug(other.name),
            href: `/wiki/supports/${supportWikiSlug(other.name)}/`,
          }))
      : []

    const directRecommendations = modeledDirectBySupport.get(support.name) ?? []
    const bindSpectreRecommendation = modeledSpectreBySupport.get(support.name) ?? null
    const hasInGameRecs = directRecommendations.length > 0 || bindSpectreRecommendation !== null
    const { sources, refAnchors } = buildSourcesForSupport(support, catalog, validRefSlugs, hasInGameRecs)

    return {
      support,
      slug,
      name: support.name,
      href: `/wiki/supports/${slug}/`,
      iconPath,
      tier: support.tier,
      attribute: support.attribute,
      attributeLabel: attributeLabels[support.attribute],
      attributeShort: attributeShortLabels[support.attribute],
      attributeCost: support.attribute_cost,
      family: support.family,
      modelExclusionGroup: support.model_exclusion_group,
      coverage: support.coverage,
      unscoredEffects: support.unscored_effects,
      context: support.context,
      mechanics,
      legalMinions,
      familySiblings,
      exclusionSiblings,
      directRecommendations,
      bindSpectreRecommendation,
      recommendedSkillCount: directRecommendations.length + (bindSpectreRecommendation ? 1 : 0),
      sources,
      refAnchors,
    }
  }).sort((a, b) =>
    supportAttributes.indexOf(a.attribute) - supportAttributes.indexOf(b.attribute)
    || a.tier - b.tier
    || a.name.localeCompare(b.name),
  )

  const supportAttributeGroups = SUPPORT_ATTRIBUTE_GROUPS.map(group => {
    const groupSupports = supports.filter(item => item.attribute === group.id)
    if (!groupSupports.length) return null
    const costs = groupSupports.map(item => item.attributeCost)
    const minCost = Math.min(...costs)
    const maxCost = Math.max(...costs)
    const costRange = minCost === maxCost ? `+${minCost}` : `+${minCost}–${maxCost}`
    const attrLabel = attributeLabels[group.id]
    return {
      ...group,
      description: `${group.colorName} ${attrLabel} support gems (${costRange} ${attrLabel} per socketed gem). ${group.focus}`,
      supports: groupSupports,
    }
  }).filter(Boolean)

  const guideRefMap = new Map()
  const addGuideRef = (key, anchor, label) => {
    if (!validRefSlugs.has(anchor)) {
      throw new Error(`Wiki guide reference anchor "${anchor}" (${key}) does not exist in REFERENCES.md`)
    }
    guideRefMap.set(key, { anchor, label, url: `${REFERENCES_URL}#${anchor}` })
  }
  addGuideRef('ascendancy', 'content-update-100--ascendancy-minion-companion-and-spirit-audit-pos-hyp7-checked-2026-12-15', '1.0.0 ascendancy audit')
  addGuideRef('stages', 'step-0-progression-stage-presets', 'Step 0 stage presets')
  addGuideRef('reservation', 'content-update-100--verified-100-passive-tree-spirit-reservation-efficiency-presets-pos-bbjv-checked-2026-12-14', '1.0.0 reservation passives')
  addGuideRef('stoic', 'stoic-sceptre-and-discipline-aura-pos-913a-checked-2026-12-12', 'Stoic Sceptre and Discipline')
  addGuideRef('ullr', 'bones-of-ullr-control', 'Bones of Ullr scope')
  addGuideRef('levels', 'content-update-1001--effective-gem-levels-140-and-actor-levels-180-pos-3l3t1-checked-2026-12-14', `Effective gem levels ${skillGemLevels[0]}–${maxEffectiveGemLevel}`)
  addGuideRef('spectreSpirit', 'content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14', 'Bind Spectre Spirit costs')
  addGuideRef('skillInventory', 'uncut-skill-gem-inventory-and-per-species-bind-spectre-rules-pos-lpiw-checked-2026-12-12', 'Uncut Skill Gem inventory')
  addGuideRef('commands', 'unscored-minion-command-skills-checked-2026-12-10', 'Unscored command skills')
  addGuideRef('muster', 'muster', 'Muster Undead rules')
  addGuideRef('supportTiers', 'uncut-support-gem-levels-and-support-tiers-checked-2026-12-12', 'Uncut Support Gem tiers')
  addGuideRef('supportAttrs', 'support-gem-attribute-requirements-checked-2026-12-12', 'Support attribute requirements')
  addGuideRef('inGameRecs', 'content-update-1002--in-game-recommended-support-gems-pos-iycn-checked-2026-12-14', 'In-game Recommended Supports')
  addGuideRef('power', 'absolute-power-level-per-lineup-pos-5s5p8-checked-2026-12-13', 'Absolute Power level')
  addGuideRef('cadence', 'discrete-hit-kill-time-and-overkill-cadence-pos-kz6z-checked-2026-12-13', 'Discrete-hit kill time')
  addGuideRef('sensitivity', 'near-tie-label-and-sensitivity-rank-stability-pos-5s5p9-checked-2026-12-14', 'Sensitivity and near-tie band')
  addGuideRef('uniques', 'content-update-100--minion-and-spirit-uniques-inventory-pos-xzwf-checked-2026-12-15', '1.0.0 unique items')
  addGuideRef('waystones', 'content-update-1001--waystone-map-modifier-inputs-pos-5s5p2-checked-2026-12-14', 'Waystone map modifiers')
  addGuideRef('bosses', 'content-update-1001--endgame-boss-presets-pos-5s5p3-checked-2026-12-14', 'Endgame boss presets')
  addGuideRef('pob', 'path-of-building-poe2-code-format-checked-2026-12-11', 'PoB2 code format')
  addGuideRef('gggBuild', 'ggg-in-game-build-planner-build-format-checked-2026-12-12', 'GGG .build format')
  addGuideRef('superCopy', 'super-copy-full-reasoning-markdown-export-pos-5s5p5-checked-2026-12-14', 'Super copy Markdown report')
  addGuideRef('upstreamLock', 'upstream-game-data-lockfile-and-poe2-dat-extractor-pos-rqoc1-checked-2026-12-12', 'Upstream lockfile and extractor')
  addGuideRef('upstreamPins', 'pinned-upstream-sources-and-licenses-dataupstreamlockjson', 'Pinned upstream sources and licenses')
  addGuideRef('termsBoundary', 'ggg-terms-of-use-section-7-reading-and-strict-repository-boundaries', 'GGG Terms of Use and repository boundaries')
  addGuideRef('tableProvenance', 'table-and-column-provenance-mapping-13-poe2-datc64-tables', 'Table and column provenance')
  addGuideRef('dataRepin', 'content-update-100--ggpk-data-re-pin-checked-2026-12-11', '1.0.0 game data re-pin')

  const modeledAscendancies = ascendancyCatalog.filter(entry => entry.modelingStatus === 'modeled')
  const unmodeledMinionSpiritAscendancies = ascendancyCatalog.filter(entry => entry.modelingStatus === 'unmodeled-minion-spirit')
  const supportAttrCosts = [...new Set(supports.map(item => item.attributeCost))]
  const supportAttrCostText = supportAttrCosts.length === 1
    ? `+${supportAttrCosts[0]}`
    : `+${Math.min(...supportAttrCosts)}–${Math.max(...supportAttrCosts)}`
  const spiritGemMinions = skills.filter(entry => !usesUncutSkillGem(entry.skill) && entry.skill.grant === null)
  const grantedMinions = skills.filter(entry => entry.skill.grant !== null)
  const companionMinions = skills.filter(entry => entry.isCompanion)
  const spectreMinions = skills.filter(entry => entry.isSpectre)
  const nonSpectreMinions = skills.filter(entry => !entry.isSpectre)
  const creatorObservedSpectres = spectreMinions.filter(entry => entry.spirit.source === 'ghazzy_10_spectres')
  const bonesOfUllr = uniqueItems.find(item => item.id === 'bones-of-ullr') ?? null
  const frostMageEntry = skills.find(entry => entry.id === 'frost-mage')
  const warriorEntry = skills.find(entry => entry.id === 'warrior')
  const houndEntry = skills.find(entry => entry.id === 'hound')
  const musterEntry = supports.find(entry => entry.name === 'Muster')
  if (!frostMageEntry || !warriorEntry || !houndEntry || !musterEntry) {
    throw new Error('Wiki guide requires frost-mage, warrior, hound, and Muster entries in the resolved catalog')
  }

  const guide = {
    refs: Object.fromEntries(guideRefMap),
    baseClassCount: ascendancyBaseClasses.length,
    ascendancyCount: ascendancyCatalog.length,
    modeledAscendancies,
    unmodeledMinionSpiritAscendancies,
    stages: progressionStages,
    defaultStage: progressionStages.find(stage => stage.id === defaultProgressionStage) ?? progressionStages[0],
    reservationPassiveCount: reservationPassives.length,
    reservationNotableList: reservationPassives.filter(p => p.kind === 'notable'),
    reservationSmallList: reservationPassives.filter(p => p.kind === 'small'),
    reservationSummary: formatPassiveScopeSummary(reservationPassives),
    bonesOfUllr,
    minEngravingLevel: skillGemLevels[0],
    maxEngravingLevel: skillGemLevels[skillGemLevels.length - 1],
    maxEffectiveLevel: maxEffectiveGemLevel,
    spiritGemMinions,
    grantedMinions,
    companionMinions,
    companionCap: defaultCompanionLimit,
    spectreSkillCount: spectreMinions.length,
    nonSpectreSkillCount: nonSpectreMinions.length,
    creatorObservedSpectres,
    minSupportSockets: supportSocketRange[0],
    maxSupportSockets: supportSocketRange[1],
    defaultSupportSockets,
    minSupportTier: supportGemLevels[0],
    maxSupportTier: supportGemLevels[supportGemLevels.length - 1],
    supportAttrCostText,
    rankedRowLimit,
    objectives: Object.entries(rankingObjectives).map(([id, entry]) => ({ id, ...entry })),
    defaultObjectiveLabel: rankingObjectives[defaultRankingObjective].label,
    minAreaLevel: monsterTableLevelRange[0],
    maxAreaLevel: monsterTableLevelRange[1],
    defaultRareKillThresholdSeconds,
    rareKillThresholdRange,
    defaultHoldThresholdSeconds,
    holdThresholdRange,
    rarityLifeMultipliers: monsterRarityLifeMultipliers,
    sensitivityPresetCount: Object.keys(comparisonCaseLabels).length,
    nearTiePillLabel,
    uniqueItemCount: uniqueItems.length,
    uniqueSlotGroupCount: uniqueSlotGroupOrder.length,
    waystonePresetCount: mapModifierPresets.length,
    waystoneFieldCount: mapModifierKeys.length,
    waystoneMaxEleResPercent: monsterBaseMaxResistancePercent,
    bossPresetCount: bossPresets.length,
    mapBossPresetCount: mapBossPresets.length,
    pinnacleBossPresetCount: pinnacleBossPresets.length,
    pinnacleBossNames: pinnacleBossPresets.map(preset => preset.shortName),
    shareVersion,
    links: {
      frostMage: frostMageEntry.href,
      warrior: warriorEntry.href,
      hound: houndEntry.href,
      muster: musterEntry.href,
    },
  }

  return {
    patch: planning.source.game_patch,
    recommendedSupportsPatch: recommendedSupportsData.patch,
    commit: planning.source.commit,
    shortCommit: planning.source.commit.slice(0, 8),
    checkedOn: catalog.checked_on,
    supportCount: planning.supports.length,
    supportFamilyCount: new Set(planning.supports.map(s => s.family)).size,
    skills,
    categories,
    supports,
    supportAttributeGroups,
    unmodeledRecommendedSupports,
    guide,
    catalog,
    developers: buildDevelopersModel({ upstreamLockPath, wrongNumberTemplatePath, generatedDataPath, catalog, skills, supports }),
  }
}

function buildMetaTags({ title, description, path, siteUrl }) {
  const fullTitle = `${title} · ${BRAND}`
  const imageUrl = siteUrl ? `${siteUrl}/og-image.png` : '/og-image.png'
  const canonicalUrl = siteUrl ? `${siteUrl}${path}` : null
  const lines = [
    `<meta charset="UTF-8" />`,
    `<meta name="viewport" content="width=device-width, initial-scale=1.0" />`,
    `<meta name="theme-color" content="#0b0d0e" />`,
    `<link rel="icon" type="image/svg+xml" sizes="any" href="/favicon.svg" />`,
    `<link rel="stylesheet" href="/wiki/wiki.css" />`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${escapeHtml(BRAND)}" />`,
    ...(canonicalUrl ? [
      `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
      `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    ] : []),
    `<meta property="og:title" content="${escapeHtml(fullTitle)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:image" content="${escapeHtml(imageUrl)}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escapeHtml(fullTitle)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(fullTitle)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(imageUrl)}" />`,
    `<meta name="twitter:image:alt" content="${escapeHtml(fullTitle)}" />`,
    `<title>${escapeHtml(fullTitle)}</title>`,
  ]
  return lines.join('\n    ')
}

function renderShell({ title, description, path, siteUrl, model, activeNav, breadcrumbs, bodyHtml }) {
  const navLinks = [
    { href: '/', label: 'Calculator', key: 'calc' },
    { href: '/wiki/', label: 'Wiki', key: 'wiki' },
    { href: '/wiki/guide/', label: 'Guide', key: 'guide' },
    { href: '/wiki/minions/', label: 'Minions', key: 'minions' },
    { href: '/wiki/supports/', label: 'Supports', key: 'supports' },
    { href: '/wiki/developers/', label: 'Developers', key: 'developers' },
  ]
  const navHtml = navLinks.map(item =>
    `<a class="wiki-nav-link${activeNav === item.key ? ' is-active' : ''}" href="${item.href}"${activeNav === item.key ? ' aria-current="page"' : ''}>${escapeHtml(item.label)}</a>`
  ).join('')

  const crumbHtml = breadcrumbs.map((crumb, index) => {
    const isLast = index === breadcrumbs.length - 1
    if (isLast || !crumb.href) return `<span aria-current="page">${escapeHtml(crumb.label)}</span>`
    return `<a href="${crumb.href}">${escapeHtml(crumb.label)}</a><span class="crumb-sep" aria-hidden="true">/</span>`
  }).join('')

  return `<!doctype html>
<html lang="en">
  <head>
    ${buildMetaTags({ title, description, path, siteUrl })}
  </head>
  <body>
    <div class="wiki-page">
      <header class="wiki-masthead">
        <a class="wiki-brand" href="/">
          <img class="wiki-brand-mark" src="/favicon.svg" width="28" height="28" alt="" aria-hidden="true" />
          <span class="wiki-brand-text">
            <span class="wiki-brand-name"><strong>Summoner</strong> of Exile</span>
            <span class="wiki-brand-subtitle">PoE2 Minion Wiki · Patch ${escapeHtml(model.patch)}</span>
          </span>
        </a>
        <nav class="wiki-nav" aria-label="Wiki navigation">
          ${navHtml}
          <a class="wiki-source-link" href="${escapeHtml(REPO_URL)}" target="_blank" rel="noopener noreferrer">Source</a>
        </nav>
      </header>

      <nav class="wiki-breadcrumb" aria-label="Breadcrumb">
        ${crumbHtml}
      </nav>

      <main class="wiki-main">
        ${bodyHtml}
      </main>

      <footer class="wiki-footer">
        <span>Summoner of Exile</span>
        <span aria-hidden="true">·</span>
        <span>Patch ${escapeHtml(model.patch)} (<code>${escapeHtml(model.shortCommit)}</code>, checked ${escapeHtml(model.checkedOn)})</span>
        <span aria-hidden="true">·</span>
        <a href="/">Calculator</a>
        <span aria-hidden="true">·</span>
        <a href="/wiki/">Wiki</a>
        <span aria-hidden="true">·</span>
        <a href="/wiki/guide/">Guide</a>
        <span aria-hidden="true">·</span>
        <a href="/wiki/minions/">Minions</a>
        <span aria-hidden="true">·</span>
        <a href="/wiki/supports/">Supports</a>
        <span aria-hidden="true">·</span>
        <a href="/wiki/developers/">Developers</a>
        <span aria-hidden="true">·</span>
        <a href="${escapeHtml(REFERENCES_URL)}" target="_blank" rel="noopener noreferrer">References</a>
        <span aria-hidden="true">·</span>
        <a href="${escapeHtml(REPO_URL)}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <span aria-hidden="true">·</span>
        <a href="${escapeHtml(model.developers.issues.chooseUrl)}" target="_blank" rel="noopener noreferrer">Report a problem</a>
      </footer>
    </div>
  </body>
</html>
`
}

function renderWikiHubPage(model, siteUrl) {
  const categoryCounts = model.categories.map(cat => `${cat.minions.length} ${cat.title.toLowerCase()}`).join(', ')
  const attrCounts = model.supportAttributeGroups.map(group => `${group.supports.length} ${attributeLabels[group.id]}`).join(', ')
  const bodyHtml = `
      <section class="wiki-hero">
        <p class="wiki-eyebrow">Data-driven PoE2 ${escapeHtml(model.patch)} reference</p>
        <h1>Summoner of Exile Wiki</h1>
        <p class="wiki-lede">Static reference pages generated directly at build time from the exact calculator catalog and pinned PoE2 ${escapeHtml(model.patch)} game data. Every Spirit table, actor stat, support multiplier, legal compatibility rule, and scoring detail stays synchronized with the optimizer with zero hand-copied numbers.</p>
        <div class="wiki-hero-actions">
          <a class="wiki-btn wiki-btn-primary" href="/wiki/guide/">Read the player guide</a>
          <a class="wiki-btn wiki-btn-primary" href="/wiki/minions/">Browse all ${model.skills.length} minions</a>
          <a class="wiki-btn wiki-btn-primary" href="/wiki/supports/">Browse all ${model.supports.length} supports</a>
          <a class="wiki-btn" href="/">Open Spirit calculator</a>
        </div>
      </section>

      <section class="wiki-hub-grid" aria-label="Wiki sections">
        <article class="wiki-card">
          <p class="wiki-eyebrow">Start here · How to use the calculator</p>
          <h2><a href="/wiki/guide/">Player Guide</a></h2>
          <p>Plain-English walkthrough of every calculator step and option. Covers Step 0 ascendancies and stage presets, Spirit and sceptres, gem levels, support limits, Score and Power level, Check my current army, uniques, Waystones, bosses, and share exports.</p>
          <p class="wiki-card-link"><a href="/wiki/guide/">Open the Player Guide →</a></p>
        </article>

        <article class="wiki-card">
          <p class="wiki-eyebrow">Live now · ${model.skills.length} pages</p>
          <h2><a href="/wiki/minions/">Minions, Companions and Spectres</a></h2>
          <p>Dedicated pages covering ${escapeHtml(categoryCounts)}. Includes Lv 1–${maxEffectiveGemLevel} Spirit tables, actor Life and ES scaling, damage delivery, legal modeled supports, official in-game recommended supports, and honest calculator coverage.</p>
          <p class="wiki-card-link"><a href="/wiki/minions/">Explore the Minions index →</a></p>
        </article>

        <article class="wiki-card">
          <p class="wiki-eyebrow">Live now · ${model.supports.length} pages across ${model.supportFamilyCount} families</p>
          <h2><a href="/wiki/supports/">Support Gems</a></h2>
          <p>Dedicated pages covering ${escapeHtml(attrCounts)} support gems. Includes exact pinned multipliers, calculator scoring coverage, legal minion skills, family exclusions, unscored effects, official ${escapeHtml(model.recommendedSupportsPatch)} in-game recommendations, and the full list of ${model.unmodeledRecommendedSupports.length} unmodeled in-game recommended supports.</p>
          <p class="wiki-card-link"><a href="/wiki/supports/">Explore the Support Gems index →</a></p>
        </article>

        <article class="wiki-card">
          <p class="wiki-eyebrow">Integrations and data sources</p>
          <h2><a href="/wiki/developers/">For tool developers</a></h2>
          <p>PoB2 import and export, GGG .build files, all ${shareParams.length} share link parameters, CLI planning files, the ${model.developers.upstream.length} pinned upstream data sources with licenses, and how to report a wrong number.</p>
          <p class="wiki-card-link"><a href="/wiki/developers/">Open the developer reference →</a></p>
        </article>

        <article class="wiki-card">
          <p class="wiki-eyebrow">Provenance and verification</p>
          <h2>No invented mechanics</h2>
          <p>Every wiki page separates confirmed ${escapeHtml(model.patch)} pinned game data (commit <code>${escapeHtml(model.shortCommit)}</code>, checked ${escapeHtml(model.checkedOn)}) from modeling assumptions, Bind Spectre 1.0 estimates, and unscored mechanics.</p>
          <p class="wiki-card-link"><a href="${escapeHtml(REFERENCES_URL)}" target="_blank" rel="noopener noreferrer">Read full REFERENCES.md on GitHub ↗</a></p>
        </article>
      </section>
  `
  return renderShell({
    title: `PoE2 ${model.patch} Minion Wiki`,
    description: `Data-driven Path of Exile 2 (${model.patch}) player guide, minion reference, and support gem wiki generated from the Summoner of Exile calculator catalog. Browse ${model.skills.length} minions, ${model.supports.length} modeled supports, Lv 1-${maxEffectiveGemLevel} Spirit costs, and scoring rules.`,
    path: '/wiki/',
    siteUrl,
    model,
    activeNav: 'wiki',
    breadcrumbs: [
      { label: 'Calculator', href: '/' },
      { label: 'Wiki' },
    ],
    bodyHtml,
  })
}

function renderGuideRefLink(ref) {
  return `<a href="${escapeHtml(ref.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ref.label)} ↗</a>`
}

function renderGuidePage(model, siteUrl) {
  const g = model.guide
  const modeledAscendancyNames = formatList(g.modeledAscendancies.map(entry => entry.label))
  const reservationNotables = g.reservationNotableList.map(p => `${p.name} (+${p.percent}%)`)
  const spiritGemMinionNames = formatList(g.spiritGemMinions.map(entry => entry.name))
  const grantedMinionNames = formatList(g.grantedMinions.map(entry => entry.name))
  const companionNames = formatList(g.companionMinions.map(entry => entry.name))
  const creatorSpectreNames = formatList(g.creatorObservedSpectres.map(entry => entry.name))
  const bonesText = g.bonesOfUllr
    ? `Bones of Ullr (${g.bonesOfUllr.rolledRangeText.replace(/^\(([^)]+)\)/, '$1')})`
    : 'Bones of Ullr'
  const raritySummary = [
    `Normal (${formatNum(g.rarityLifeMultipliers.normal)}×)`,
    `Magic (${formatNum(g.rarityLifeMultipliers.magic)}×)`,
    `Rare (${formatNum(g.rarityLifeMultipliers.rare)}×)`,
    `Generic Unique (${formatNum(g.rarityLifeMultipliers.unique)}×)`,
  ].join(', ')

  const stageRowsHtml = g.stages.map(stage => `
    <tr data-guide-stage="${escapeHtml(stage.id)}">
      <th scope="row">${escapeHtml(stage.label)}${stage.id === g.defaultStage.id ? ' <span class="wiki-badge wiki-badge-ok">Default</span>' : ''}</th>
      <td>Lv ${stage.effective_level}</td>
      <td>+${stage.gem_level_bonus}</td>
      <td>${stage.spirit} Spirit</td>
      <td>Rattling (${stage.free_warriors_from_sceptre} free Warriors)</td>
    </tr>
  `).join('')

  const objectiveRowsHtml = g.objectives.map(obj => `
    <tr data-guide-objective="${escapeHtml(obj.id)}">
      <th scope="row">${escapeHtml(obj.label)}${obj.label === g.defaultObjectiveLabel ? ' <span class="wiki-badge wiki-badge-ok">Default</span>' : ''}</th>
      <td>${escapeHtml(obj.description)}</td>
    </tr>
  `).join('')

  const bodyHtml = `
      <section class="wiki-hero">
        <p class="wiki-eyebrow">How to use Summoner of Exile · Patch ${escapeHtml(model.patch)}</p>
        <h1>Player Guide</h1>
        <p class="wiki-lede">Enter your Spirit, gem levels, and unlocked minions to rank the strongest setups across ${model.skills.length} modeled minions and ${model.supports.length} support gems. Every number below comes directly from the active calculator catalog, and editable modeling assumptions stay clearly separated from verified PoE2 ${escapeHtml(model.patch)} game data.</p>
        <div class="wiki-hero-actions">
          <a class="wiki-btn wiki-btn-primary" href="/">Open Spirit calculator</a>
          <a class="wiki-btn" href="/wiki/minions/">Browse all ${model.skills.length} minions</a>
          <a class="wiki-btn" href="/wiki/supports/">Browse all ${model.supports.length} supports</a>
        </div>
        <nav class="wiki-toc" aria-label="Guide sections">
          <a href="#step-0-ascendancy-stage">1. Ascendancy and stage</a>
          <a href="#step-1-spirit-sceptre">2. Spirit, sceptre, and reservation</a>
          <a href="#step-2-minions-levels-pins">3. Minion pool, levels, and pins</a>
          <a href="#supports-sockets-attributes">4. Supports, sockets, and attributes</a>
          <a href="#step-3-score-power-sensitivity">5. Score, Power level, and sensitivity</a>
          <a href="#sandbox-current-army">6. Check my current army</a>
          <a href="#uniques-waystones-bosses">7. Uniques, Waystones, and bosses</a>
          <a href="#share-pob-build-export">8. Share links, PoB2, and exports</a>
        </nav>
      </section>

      <section class="wiki-section" id="step-0-ascendancy-stage" aria-labelledby="heading-step-0">
        <p class="wiki-eyebrow">Section 1 · Starting point</p>
        <h2 id="heading-step-0">Step 0 — Ascendancy and progression stage</h2>
        <div class="wiki-guide-prose">
          <p>Start by picking your ascendancy across all ${g.baseClassCount} PoE2 ${escapeHtml(model.patch)} classes and ${g.ascendancyCount} ascendancies, or leave it on <strong>Not ascended yet</strong>. ${escapeHtml(modeledAscendancyNames)} expose verified scored nodes (Infernalist also unlocks <a href="${escapeHtml(g.links.hound)}">Infernal Hound</a> automatically), while the ${g.unmodeledMinionSpiritAscendancies.length} other minion or Spirit ascendancies display honest notices with zero invented bonuses.</p>
          <p>Next, pick a <strong>Where are you?</strong> stage preset to prefill starting gem levels, gear bonuses, and Spirit in one click. Stage presets are editable starting assumptions only and never add hidden combat modifiers — changing any input below overrides them cleanly.</p>
        </div>
        <div class="table-wrap">
          <table class="wiki-table" aria-label="Step 0 progression stage starting assumptions">
            <thead>
              <tr>
                <th scope="col">Stage preset</th>
                <th scope="col">Gem level</th>
                <th scope="col">+ Minion levels</th>
                <th scope="col">Total Spirit</th>
                <th scope="col">Starting sceptre</th>
              </tr>
            </thead>
            <tbody>
              ${stageRowsHtml}
            </tbody>
          </table>
        </div>
        <p class="wiki-guide-links">References: ${renderGuideRefLink(g.refs.ascendancy)} · ${renderGuideRefLink(g.refs.stages)}</p>
      </section>

      <section class="wiki-section" id="step-1-spirit-sceptre" aria-labelledby="heading-step-1">
        <p class="wiki-eyebrow">Section 2 · Spirit budget</p>
        <h2 id="heading-step-1">Step 1 — Spirit, sceptre, and reservation</h2>
        <div class="wiki-guide-prose">
          <p>Enter your Total Spirit directly, or open the Spirit helper to sum campaign rewards, sceptre, amulet, body armour, helmet, other sources, and Infernalist Beidat's Will. Choose <strong>Rattling Sceptre</strong> for ${FREE_WARRIORS_DEFAULT} free <a href="${escapeHtml(g.links.warrior)}">Skeletal Warriors</a> at 0 Spirit, <strong>Stoic Sceptre</strong> for an optional Discipline aura granting flat minion Energy Shield at 0 native Spirit, or <strong>Other / no sceptre</strong>.</p>
          <p>Reservation efficiency reduces base Spirit costs with per-allocation rounding inside each modifier's exact scope. Set ${escapeHtml(bonesText)} for <strong>Undead</strong> minions only, check any of the ${g.reservationPassiveCount} verified ${escapeHtml(model.patch)} passive tree presets (${escapeHtml(formatList(reservationNotables))}, plus ${g.reservationSmallList.length} small minion or Companion nodes), or add custom reservation modifiers.</p>
        </div>
        <p class="wiki-callout"><strong>Verified scope summary (${g.reservationPassiveCount} tree presets):</strong> ${escapeHtml(g.reservationSummary)}. Open any page in the <a href="/wiki/minions/">Minions index</a> to check exact Bones of Ullr and passive eligibility.</p>
        <p class="wiki-guide-links">References: ${renderGuideRefLink(g.refs.reservation)} · ${renderGuideRefLink(g.refs.ullr)} · ${renderGuideRefLink(g.refs.stoic)}</p>
      </section>

      <section class="wiki-section" id="step-2-minions-levels-pins" aria-labelledby="heading-step-2">
        <p class="wiki-eyebrow">Section 3 · Your minion pool</p>
        <h2 id="heading-step-2">Step 2 — Minion pool, gem levels, and pins</h2>
        <div class="wiki-guide-prose">
          <p>Set your engraving <strong>Gem level</strong> (${g.minEngravingLevel}–${g.maxEngravingLevel}) to unlock skills, and add <strong>+ Minion skill levels</strong> from gear to scale effective levels up to ${g.maxEffectiveLevel}. You can override per-skill levels (${g.minEngravingLevel}–${g.maxEffectiveLevel}) directly in Step 2's <strong>Minion pool</strong> (see the <a href="/wiki/minions/">Minions reference</a> for full scaling tables), while a custom sceptre <a href="${escapeHtml(g.links.warrior)}">Skeletal Warrior</a> level (${g.minEngravingLevel}–${g.maxEngravingLevel}) adds your + Minion skill levels automatically.</p>
          <p>Open <strong>Skill gems by level</strong> to enter owned Uncut Skill Gems (Lv ${g.minEngravingLevel}–Lv ${g.maxEngravingLevel}, or unlimited) for optimal gem assignment across Uncut Skill Gem minions and Bind Spectre species, leaving Uncut Spirit Gems (${escapeHtml(spiritGemMinionNames)}) and granted skills (${escapeHtml(grantedMinionNames)}) outside skill-gem matching. Pin any minion to require it in every ranked lineup, keeping in mind that Companions (${escapeHtml(companionNames)}) share the default limit of ${g.companionCap} active Companion.</p>
          <p>Rankings score automatic attacks and native minion pools only, excluding triggered commands and leaving <a href="${escapeHtml(g.links.frostMage)}">Skeletal Frost Mage</a> Command: Ice Armour off by default as an opt-in Durability toggle in Advanced assumptions.</p>
        </div>
        <p class="wiki-guide-links">Wiki: <a href="/wiki/minions/">All ${model.skills.length} minions</a> · <a href="${escapeHtml(g.links.frostMage)}">Skeletal Frost Mage</a> · References: ${renderGuideRefLink(g.refs.levels)} · ${renderGuideRefLink(g.refs.skillInventory)} · ${renderGuideRefLink(g.refs.commands)}</p>
      </section>

      <section class="wiki-section" id="supports-sockets-attributes" aria-labelledby="heading-supports-guide">
        <p class="wiki-eyebrow">Section 4 · Support loadouts</p>
        <h2 id="heading-supports-guide">Supports, sockets, and attribute limits</h2>
        <div class="wiki-guide-prose">
          <p>Choose your default support sockets per skill (${g.minSupportSockets}–${g.maxSupportSockets}, default ${g.defaultSupportSockets}) and override individual minions when your jewelers differ. Limit total supports with <strong>Support gem limit</strong> or enter exact owned Uncut Support Gems by level (Tier ${g.minSupportTier}–${g.maxSupportTier}, where a Level N gem can cut any support of Tier N or lower).</p>
          <p>Set optional <strong>Strength, Dexterity, and Intelligence limits</strong> when attribute budget matters — each socketed support adds ${escapeHtml(g.supportAttrCostText)} of its color across your lineup. By default the search allows partial support sets so empty sockets never force weak fillers, or you can toggle full support sets and uncheck specific supports in the pool (excluding <a href="${escapeHtml(g.links.muster)}">Muster</a> skips every Muster scenario).</p>
          <p>Hover, focus, or tap <strong>In-game recs</strong> on any minion to inspect PoE2's official ${escapeHtml(model.recommendedSupportsPatch)} Recommended Support Gems with live <strong>Modeled</strong>, <strong>Not scored here</strong>, <strong>Not modeled</strong>, and <strong>Picked</strong> badges.</p>
        </div>
        <p class="wiki-guide-links">Wiki: <a href="/wiki/supports/">All ${model.supports.length} modeled supports</a> · <a href="${escapeHtml(g.links.muster)}">Muster rules</a> · References: ${renderGuideRefLink(g.refs.muster)} · ${renderGuideRefLink(g.refs.supportTiers)} · ${renderGuideRefLink(g.refs.supportAttrs)} · ${renderGuideRefLink(g.refs.inGameRecs)}</p>
      </section>

      <section class="wiki-section" id="step-3-score-power-sensitivity" aria-labelledby="heading-step-3">
        <p class="wiki-eyebrow">Section 5 · Reading the rankings</p>
        <h2 id="heading-step-3">Step 3 — Score, Power level, and sensitivity</h2>
        <div class="wiki-guide-prose">
          <p>Step 3 ranks your top ${g.rankedRowLimit} lineups on a <strong>0–100 Score</strong> that blends DPS normalized against the highest-DPS legal lineup, Durability normalized against the highest-Durability legal lineup, and a calibrated Freeze control score across your chosen metric (<strong>Average</strong>, <strong>Boss</strong>, or <strong>Pack</strong>) and Score priority. Every ranked card also headlines an absolute <strong>Power: area level N</strong> ceiling across pinned area levels ${g.minAreaLevel}–${g.maxAreaLevel}, taking the lower of your damage ceiling (default Rare kill target ${formatNum(g.defaultRareKillThresholdSeconds)} s, editable ${formatNum(g.rareKillThresholdRange[0])}–${formatNum(g.rareKillThresholdRange[1])} s) and holding ceiling (default Hold target ${formatNum(g.defaultHoldThresholdSeconds)} s, editable ${formatNum(g.holdThresholdRange[0])}–${formatNum(g.holdThresholdRange[1])} s).</p>
          <p>Expand <strong>Area-level kill and hold estimate</strong> to inspect ${escapeHtml(raritySummary)} kill times plus discrete-hit overkill cadence, or switch <strong>Results order</strong> without rerunning the search. After results render, a background check evaluates the distinct scenarios from ${g.sensitivityPresetCount} available uptime and Shock presets (skipping duplicates with identical effective inputs) to flag close runners-up with <strong>${escapeHtml(g.nearTiePillLabel)}</strong> and show <strong>Holds #N across X/X presets</strong> or <strong>Rank depends on assumptions</strong> badges. Treat both Power level and sensitivity badges as offence and assumption checks rather than a survival guarantee.</p>
        </div>
        <div class="table-wrap">
          <table class="wiki-table" aria-label="Step 3 Score priority formulas">
            <thead>
              <tr>
                <th scope="col">Score priority</th>
                <th scope="col">Relative 0–100 weighting</th>
              </tr>
            </thead>
            <tbody>
              ${objectiveRowsHtml}
            </tbody>
          </table>
        </div>
        <p class="wiki-callout wiki-callout-warn"><strong>Modeling boundary:</strong> Power level estimates single-target offence and baseline minion HP pool against pinned PoE2 monster tables only. Player defences, minion elemental resistances, pack AI, aggro, Cleric healing or revival, and boss skills remain unmodeled, and sensitivity badges reflect assumption sensitivity rather than survival probability.</p>
        <p class="wiki-guide-links">References: ${renderGuideRefLink(g.refs.power)} · ${renderGuideRefLink(g.refs.cadence)} · ${renderGuideRefLink(g.refs.sensitivity)}</p>
      </section>

      <section class="wiki-section" id="sandbox-current-army" aria-labelledby="heading-sandbox">
        <p class="wiki-eyebrow">Section 6 · Side-by-side comparison</p>
        <h2 id="heading-sandbox">Check my current army (sandbox)</h2>
        <div class="wiki-guide-prose">
          <p>Use <strong>Check my current army</strong> to enter the exact minions, counts, and supports you run in-game right now, or click <strong>Load into sandbox</strong> on any ranked card to tweak it directly. Feasible armies are scored on the exact same basis as the ranked list, showing side-by-side Score, Power level, Boss DPS, Pack DPS, Spirit, first Freeze, and durability differences against #1.</p>
          <p>If your sandbox army breaks an active constraint — such as going over Spirit, adding a second Companion, or exceeding gem or attribute caps — the sandbox lists every violation with an unranked preview and no score. Sandbox edits stay local on the page and never rerun the search or overwrite your saved inputs.</p>
        </div>
      </section>

      <section class="wiki-section" id="uniques-waystones-bosses" aria-labelledby="heading-endgame">
        <p class="wiki-eyebrow">Section 7 · Gear and endgame targets</p>
        <h2 id="heading-endgame">Unique items, Waystones, and endgame bosses</h2>
        <div class="wiki-guide-prose">
          <p>Open the optional <strong>Unique items</strong> drawer in Step 1 to equip any of ${g.uniqueItemCount} verified ${escapeHtml(model.patch)} minion and Spirit uniques across ${g.uniqueSlotGroupCount} equipment slot groups. Picking a unique applies its conservative integer midpoint directly to your editable Spirit, gem level, reservation, or sceptre inputs with zero double-counting and respects slot exclusivity (including two-handed weapons replacing sceptre grants).</p>
          <p>Also in Step 1, open <strong>Map modifiers</strong> to test ${g.waystonePresetCount} T4 Waystone presets or ${g.waystoneFieldCount} manual map modifier fields (elemental resistance caps at the ${g.waystoneMaxEleResPercent}% monster base max before penetration, while Waystone Monster Effectiveness remains unmodeled). Use Step 1's <strong>Endgame boss preset</strong> drawer to pick from ${g.bossPresetCount} pinned endgame boss presets (${g.mapBossPresetCount} median Map Bosses and ${g.pinnacleBossPresetCount} Pinnacle bosses — ${escapeHtml(formatList(g.pinnacleBossNames))}), or adjust custom enemy Armour and Chaos resistance under <strong>Advanced assumptions</strong>, keeping in mind that Atlas difficulty tiers, boss skill multipliers, fight phases, and boss Energy Shield remain unmodeled.</p>
        </div>
        <p class="wiki-guide-links">References: ${renderGuideRefLink(g.refs.uniques)} · ${renderGuideRefLink(g.refs.waystones)} · ${renderGuideRefLink(g.refs.bosses)}</p>
      </section>

      <section class="wiki-section" id="share-pob-build-export" aria-labelledby="heading-export">
        <p class="wiki-eyebrow">Section 8 · Saving and sharing</p>
        <h2 id="heading-export">Share links, PoB2 codes, and .build export</h2>
        <div class="wiki-guide-prose">
          <p>Click <strong>Copy share link</strong> to copy a versioned setup link (format <code>v=${escapeHtml(g.shareVersion)}</code>) carrying your active inputs, metric, Score priority, and sensitivity preset. Opening someone else's link restores their exact setup without replacing your locally saved browser inputs from <strong>Save inputs</strong>.</p>
          <p>You can import a Path of Building PoE2 code in Step 1, copy a minimal PoB2 code from any ranked lineup or the sandbox with <strong>Copy PoB</strong>, or download GGG's experimental <strong>.build</strong> JSON file (place it in <code>Documents/My Games/Path of Exile 2/BuildPlanner</code> or upload at <code>pathofexile2.com/my-account/builds</code>). Use <strong>Copy</strong> for a quick lineup summary, or <strong>Super copy</strong> for an untruncated Markdown report containing every active input, Score and Power breakdown, per-minion calculation trace, and <code>REFERENCES.md</code> evidence links.</p>
        </div>
        <p class="wiki-guide-links">References: ${renderGuideRefLink(g.refs.pob)} · ${renderGuideRefLink(g.refs.gggBuild)} · ${renderGuideRefLink(g.refs.superCopy)}</p>
      </section>

      <section class="wiki-section" id="verified-vs-assumptions" aria-labelledby="heading-verified">
        <h2 id="heading-verified">Verified game data vs modeling assumptions</h2>
        <div class="wiki-split-cards">
          <article class="wiki-card" data-card="confirmed">
            <p class="wiki-eyebrow">Verified PoE2 ${escapeHtml(model.patch)} data</p>
            <h3>Grounded in pinned game tables</h3>
            <ul class="wiki-list">
              <li>Pinned Lv ${g.minEngravingLevel}–${g.maxEffectiveLevel} Spirit costs for skeletal minions, Infernal Hound, Ravenous Swarm, and Companions (${g.nonSpectreSkillCount} non-Spectre skills), plus pinned ${escapeHtml(model.patch)} actor Life/ES tables and non-Spectre skill tables (commit <code>${escapeHtml(model.shortCommit)}</code>, checked ${escapeHtml(model.checkedOn)}).</li>
              <li>${model.supports.length} modeled support multipliers, Tier ${g.minSupportTier}–${g.maxSupportTier} gem rules, ${escapeHtml(g.supportAttrCostText)} attribute costs, and Undead-only <a href="${escapeHtml(g.links.muster)}">Muster</a> gating.</li>
              <li>${g.reservationPassiveCount} verified ${escapeHtml(model.patch)} reservation passives, ${g.uniqueItemCount} Class A uniques, ${g.bossPresetCount} pinned boss stat rows, and ${escapeHtml(model.recommendedSupportsPatch)} in-game Recommended Support Gems.</li>
            </ul>
          </article>
          <article class="wiki-card wiki-card-warn" data-card="assumptions">
            <p class="wiki-eyebrow">Editable calculator assumptions</p>
            <h3>Editable estimates and unmodeled boundaries</h3>
            <ul class="wiki-list">
              <li>Bind Spectre Spirit defaults (${g.spectreSkillCount} species: ${escapeHtml(creatorSpectreNames)} from 1.0 creator observations that may reflect build-reduced Spirit, other Spectres from pre-1.0 formula estimates) govern which Spectre armies fit your Spirit budget, while estimated 1.0 Spectre spell or attack scaling governs Spectre damage scoring. You can override any gem's base Spirit under <strong>Custom base Spirit on your gems</strong> in Advanced assumptions (${renderGuideRefLink(g.refs.spectreSpirit)}).</li>
              <li>Step 0 stage presets are editable starting setups only with zero hidden bonuses.</li>
              <li>Power level kill-time (${formatNum(g.defaultRareKillThresholdSeconds)} s) and hold-time (${formatNum(g.defaultHoldThresholdSeconds)} s) targets, combat uptime sliders, and sensitivity bands are modeling tools rather than confirmed survivability verdicts.</li>
              <li>Command skills, player defences, minion resistances, boss skills and phases, aggro, body-blocking, and unmodeled ascendancies stay explicitly outside scored numbers.</li>
            </ul>
          </article>
        </div>
      </section>
  `

  return renderShell({
    title: `Player Guide (PoE2 ${model.patch})`,
    description: `Plain-English player guide to Summoner of Exile for Path of Exile 2 (${model.patch}). Learn how Step 0 ascendancies and stages, Spirit, gem levels, supports, Score, Power level, sandbox checks, uniques, Waystones, bosses, and share exports work.`,
    path: '/wiki/guide/',
    siteUrl,
    model,
    activeNav: 'guide',
    breadcrumbs: [
      { label: 'Calculator', href: '/' },
      { label: 'Wiki', href: '/wiki/' },
      { label: 'Player Guide' },
    ],
    bodyHtml,
  })
}

const OWNERSHIP_NOTICE = 'Path of Exile, its game data, skill and monster names and icons belong to Grinding Gear Games. Summoner of Exile is a free fan project and is not affiliated with or endorsed by Grinding Gear Games.'
const DOCS_URL = `${REPO_URL}/blob/main/docs`

function renderExternalLink(href, label) {
  return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} ↗</a>`
}

function renderCodeBlock(text, label) {
  return `<pre class="wiki-code" tabindex="0" aria-label="${escapeHtml(label)}"><code>${escapeHtml(text.trimEnd())}</code></pre>`
}

function formatShareVersions(versions) {
  return versions.map(version => `v=${version}`).join(', ')
}

function renderDevelopersPage(model, siteUrl) {
  const d = model.developers
  const g = model.guide
  const refs = g.refs
  const pob = d.pob
  const gen = d.generatedData
  const snap = d.snapshot
  const shortHash = value => value.slice(0, 8)
  const schemaDriftText = drift => drift ? 'recorded with the schema drift override' : 'recorded without schema drift'
  const stageIdsText = formatList(d.planning.stageIds.map(id => `<code>${escapeHtml(id)}</code>`))
  const sampleCounts = pob.sampleAllocations.map(a => {
    const entry = model.skills.find(skill => skill.id === a.group)
    return `${a.count} × ${entry.name}`
  })
  const creatorSpectreNames = formatList(g.creatorObservedSpectres.map(entry => entry.name))
  const formulaSpectreCount = g.spectreSkillCount - g.creatorObservedSpectres.length

  const upstreamRowsHtml = d.upstream.map(row => `
    <tr data-upstream="${escapeHtml(row.key)}">
      <th scope="row"><a href="${escapeHtml(row.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(row.name)}</a></th>
      <td><span class="wiki-muted">${escapeHtml(row.refLabel)}</span> <code class="wiki-hash" data-pin="${escapeHtml(row.key)}">${escapeHtml(row.ref)}</code>${row.extra ? `<br /><span class="wiki-muted">${escapeHtml(row.extra)}</span>` : ''}</td>
      <td data-license="${escapeHtml(row.key)}">${escapeHtml(row.license)}</td>
      <td>${escapeHtml(row.role)}</td>
    </tr>
  `).join('')

  const shareRowsHtml = d.shareRows.map(row => {
    const allVersions = row.versions.length > 1
    const versionText = allVersions ? formatShareVersions(row.versions) : `${formatShareVersions(row.versions)} only`
    return `
    <tr data-share-param="${escapeHtml(row.name)}">
      <th scope="row"><code>${escapeHtml(row.name)}</code></th>
      <td>${escapeHtml(versionText)}${row.versionNote ? `<br /><span class="wiki-muted">${escapeHtml(row.versionNote)}</span>` : ''}</td>
      <td>${escapeHtml(row.meaning)}</td>
    </tr>`
  }).join('')

  const provenanceRows = [
    {
      key: 'minions',
      area: `${g.nonSpectreSkillCount} skeletal, granted, companion and Spirit gem minions`,
      source: `Committed patch ${snap.generated.patch} game data snapshot (${gen.minionSkillCount} extracted minion skills, schema commit ${shortHash(snap.generated.schemaCommit)}, PoB2 commit ${shortHash(snap.generated.pob2Commit)})`,
      status: 'Verified',
      ref: refs.dataRepin,
    },
    {
      key: 'supports',
      area: `${model.supports.length} modeled support gems across ${model.supportFamilyCount} families`,
      source: `Committed patch ${snap.generated.patch} game data snapshot (${gen.supportCount} extracted supports, schema commit ${shortHash(snap.generated.schemaCommit)})`,
      status: 'Verified',
      ref: refs.tableProvenance,
    },
    {
      key: 'recommended-supports',
      area: `In-game recommended supports for ${gen.recommendedSkillCount} minion skills`,
      source: `Committed patch ${snap.recommended.patch} ${snap.recommended.table} table snapshot read with recorded schema commit ${shortHash(snap.recommended.schemaCommit)}`,
      status: 'Verified',
      ref: refs.inGameRecs,
    },
    {
      key: 'spectre-actors',
      area: `${g.spectreSkillCount} Bind Spectre species`,
      source: `Committed patch ${snap.generated.patch} actor tables snapshot. Spectre spell and attack scaling is a labeled 1.0 estimate until PoB2 updates it.`,
      status: 'Estimate',
      ref: refs.dataRepin,
    },
    {
      key: 'spectre-spirit',
      area: 'Bind Spectre Spirit costs',
      source: `${creatorSpectreNames} use creator observations (base or build-reduced Spirit unknown). The other ${formulaSpectreCount} species use the pre-1.0 PoB2 formula. All are editable.`,
      status: 'Estimate',
      ref: refs.spectreSpirit,
    },
    {
      key: 'reservation',
      area: `${g.reservationPassiveCount} passive tree reservation presets`,
      source: 'Official GGG passive tree export recorded in the catalog sources and cross-checked with PoB2',
      status: 'Verified',
      ref: refs.reservation,
    },
    {
      key: 'uniques',
      area: `${g.uniqueItemCount} minion and Spirit unique items`,
      source: 'Conservative rolled-range midpoints from cited unique item sources',
      status: 'Verified',
      ref: refs.uniques,
    },
    {
      key: 'bosses',
      area: `${g.bossPresetCount} endgame boss presets and ${g.waystonePresetCount} Waystone presets`,
      source: `Committed patch ${snap.generated.patch} monster and modifier tables snapshot. Baseline boss DPS stays low confidence.`,
      status: 'Verified',
      ref: refs.bosses,
    },
    {
      key: 'icons',
      area: `${d.iconCount} gem and skill icons`,
      source: 'Fan-tool icons recorded with their source in web/public/icons/sources.json',
      status: 'Attributed',
      ref: refs.termsBoundary,
    },
  ]
  const provenanceRowsHtml = provenanceRows.map(row => `
    <tr data-provenance="${escapeHtml(row.key)}">
      <th scope="row">${escapeHtml(row.area)}</th>
      <td>${escapeHtml(row.source)}</td>
      <td><span class="wiki-badge${row.status === 'Verified' ? ' wiki-badge-ok' : row.status === 'Estimate' ? ' wiki-badge-warn' : ''}">${escapeHtml(row.status)}</span></td>
      <td>${renderGuideRefLink(row.ref)}</td>
    </tr>
  `).join('')

  const issueFieldRowsHtml = d.issues.fields.map(field => `
    <tr data-issue-field="${escapeHtml(field.id)}">
      <th scope="row">${escapeHtml(field.label)}</th>
      <td>${field.required ? 'Required' : 'Optional'}</td>
    </tr>
  `).join('')

  const bodyHtml = `
      <section class="wiki-hero">
        <p class="wiki-eyebrow">Integrations and data sources · Patch ${escapeHtml(model.patch)}</p>
        <h1>For tool developers</h1>
        <p class="wiki-lede">Everything you need to read, write or link Summoner of Exile setups from another tool. Formats, parameters, snapshot metadata, pins and counts below are generated from the calculator code and committed data at build time, so they cannot drift from what the site actually does.</p>
        <div class="wiki-hero-actions">
          <a class="wiki-btn wiki-btn-primary" href="#share-link-parameters">Share link parameters</a>
          <a class="wiki-btn" href="${escapeHtml(REPO_URL)}" target="_blank" rel="noopener noreferrer">Source on GitHub ↗</a>
          <a class="wiki-btn" href="/">Open Spirit calculator</a>
        </div>
        <nav class="wiki-toc" aria-label="Developer sections">
          <a href="#pob-build-export">1. PoB2 import and exports</a>
          <a href="#share-link-parameters">2. Share link parameters</a>
          <a href="#cli-planning-files">3. CLI and planning files</a>
          <a href="#data-provenance">4. Data pipeline and provenance</a>
          <a href="#report-wrong-number">5. Report a wrong number</a>
        </nav>
      </section>

      <section class="wiki-section" id="pob-build-export" aria-labelledby="heading-pob-build">
        <p class="wiki-eyebrow">Section 1 · Path of Building and GGG build files</p>
        <h2 id="heading-pob-build">PoB2 import, lineup export and .build export</h2>
        <div class="wiki-guide-prose">
          <p><strong>PoB2 import</strong> (Step 1) reads a Path of Building PoE2 code and keeps only what the calculator models. It reads the active skill set's enabled groups holding one of ${pob.skillMappingCount} mapped minion skills with each gem's level, the character Spirit stat, allocated reservation passives from the active tree spec, and Loyal Pack. Per-skill gem quality is reduced to one shared value, and linked supports are matched from ${pob.supportMappingCount} mapped support gems. Loyal Pack is imported only when the tree has the Loyal Pack node and the imported active set has an active Infernal Hound. Imported minion counts (from PoB's Count field) and linked supports load into <strong>Check my current army</strong>. Imported skill levels and shared quality replace the current values. When the setup still matches its stage preset, importing minion skills resets the preset’s + Minion skill levels to zero. An edited setup keeps its existing bonus. Reservation passives are updated only when the import contains an allocated passive tree, keeping custom reservation modifiers. Support sockets are inferred from the highest linked support count across imported minions when that count is at least ${supportSocketRange[0]} (capped at ${supportSocketRange[1]}), and otherwise stay as you set them.</p>
          <p>PoB's Count field is a Full DPS multiplier (default 1), not a minion count, so the importer asks you to verify the counts loaded into Check my current army. Counts are capped at each skill's modeled maximum. A Count of 0 skips that skill's row in Check my current army while keeping the group's existing summoned state, and the importer reports it under disabled skill groups. Import keeps the current sceptre settings, Bones of Ullr roll, Step 0 ascendancy and support pool exclusions. The importer skips equipment. Unmodeled skills, supports, Spectre species and disabled groups are skipped and listed in the import notice.</p>
          <p><strong>Copy PoB</strong> writes a minimal PoB2 code (target version <code>${escapeHtml(pob.targetVersion)}</code>) holding the lineup's skills, counts, gem levels, quality, supports, Bind Spectre species and Total Spirit. It never writes a passive tree or equipment. <strong>Download .build</strong> writes GGG's experimental in-game build planner JSON. Skills granted by items or ascendancies (${escapeHtml(formatList([...pob.grantedBySceptre, ...pob.grantedByAscendancy]))}) have no gem to place, so they are listed in <code>description</code> instead of <code>skills</code>. Bind Spectre entries carry their species in <code>additional_text</code> because .build files have no Spectre species field.</p>
          <p>Both samples below come from the same lineup (${escapeHtml(formatList(sampleCounts))}, ${escapeHtml(pob.sampleSupportName)} on the ${escapeHtml(pob.sampleFrostMageName)}s) at the ${escapeHtml(d.planning.exampleStage.label)} stage with its +${d.planning.exampleStage.gem_level_bonus} minion level bonus applied (Lv ${pob.sampleLevel}). The PoB2 sample shows the XML before compression into a code.</p>
        </div>
        <h3>PoB2 XML (before compression)</h3>
        ${renderCodeBlock(pob.samplePobXml, 'Sample PoB2 XML')}
        <h3>GGG .build JSON (<code>${escapeHtml(pob.sampleBuildFilename)}</code>)</h3>
        ${renderCodeBlock(pob.sampleBuildJson, 'Sample GGG build JSON')}
        <p class="wiki-guide-links">References: ${renderGuideRefLink(refs.pob)} · ${renderGuideRefLink(refs.gggBuild)}</p>
      </section>

      <section class="wiki-section" id="share-link-parameters" aria-labelledby="heading-share-params">
        <p class="wiki-eyebrow">Section 2 · URL format</p>
        <h2 id="heading-share-params">Share link parameters</h2>
        <div class="wiki-guide-prose">
          <p>Share links store the full setup in the query string. New links write <code>v=${escapeHtml(shareVersion)}</code>, and every older version in the table still loads. Omitted parameters use the defaults for that link version. This table is generated from the share link code, so it lists every parameter the calculator reads.</p>
        </div>
        <div class="table-wrap">
          <table class="wiki-table wiki-table-wrap-cells" aria-label="Share link parameters">
            <thead>
              <tr>
                <th scope="col">Parameter</th>
                <th scope="col">Versions</th>
                <th scope="col">Meaning</th>
              </tr>
            </thead>
            <tbody>
              ${shareRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <section class="wiki-section" id="cli-planning-files" aria-labelledby="heading-cli">
        <p class="wiki-eyebrow">Section 3 · Command line</p>
        <h2 id="heading-cli">CLI and planning files</h2>
        <div class="wiki-guide-prose">
          <p>The repository ships a command line estimator that runs the same search as the website. A planning file holds calculator overrides in JSON or YAML, the same shape that <strong>Export JSON</strong> and <strong>Export YAML</strong> write under Advanced assumptions. Keys you leave out keep their defaults. <code>stage</code> accepts ${stageIdsText}.</p>
          <p>The example below sets the ${escapeHtml(d.planning.exampleStage.label)} stage values, ${escapeHtml(String(d.planning.example.support_sockets))} support sockets, the ${escapeHtml(d.planning.exampleNotable.name)} passive (node ${d.planning.exampleNotable.node_id}) and pins ${escapeHtml(pob.sampleFrostMageName)} so every ranked lineup includes it. The build validates it with the same checks the CLI runs.</p>
        </div>
        ${renderCodeBlock(`cd web\nnpm run estimate -- --planning planning.yml\nnpm run estimate -- --stage ${d.planning.exampleStage.id}`, 'CLI commands')}
        <h3>planning.yml</h3>
        ${renderCodeBlock(d.planning.yaml, 'Planning file example in YAML')}
        <h3>planning.json</h3>
        ${renderCodeBlock(d.planning.json, 'Planning file example in JSON')}
        <p class="wiki-guide-links">Docs on GitHub: ${renderExternalLink(`${DOCS_URL}/cli.md`, 'CLI flags')} · ${renderExternalLink(`${DOCS_URL}/commands.md`, 'Commands and local development')} · ${renderExternalLink(`${DOCS_URL}/minion-options.md`, 'Planning overrides schema')}</p>
      </section>

      <section class="wiki-section" id="data-provenance" aria-labelledby="heading-provenance">
        <p class="wiki-eyebrow">Section 4 · Where the numbers come from</p>
        <h2 id="heading-provenance">Data pipeline and patch provenance</h2>
        <h3>Committed snapshot metadata</h3>
        <div class="wiki-guide-prose" data-snapshot-metadata="committed">
          <p>The numbers published on this site come from committed snapshots, not from a live extraction. The active catalog snapshot in <code>data/minions.yml</code> targets patch <code data-snapshot-pin="catalog-patch">${escapeHtml(snap.catalog.patch)}</code>, checked <code data-snapshot-pin="catalog-checked">${escapeHtml(snap.catalog.checkedOn)}</code>, with PoB2 commit <code class="wiki-hash" data-snapshot-pin="catalog-pob2-commit">${escapeHtml(snap.catalog.commit)}</code>.</p>
          <p>The committed game data snapshot records patch <code data-snapshot-pin="generated-patch">${escapeHtml(snap.generated.patch)}</code>, ${gen.tableCount} tables, extractor <code>${escapeHtml(snap.generated.extractorPackage)}</code> <code data-snapshot-pin="generated-extractor-version">${escapeHtml(snap.generated.extractorVersion)}</code>, dat-schema commit <code class="wiki-hash" data-snapshot-pin="generated-schema-commit">${escapeHtml(snap.generated.schemaCommit)}</code> (sha256 <code class="wiki-hash" data-snapshot-pin="generated-schema-sha256">${escapeHtml(snap.generated.schemaSha256)}</code>), and PoB2 commit <code class="wiki-hash" data-snapshot-pin="generated-pob2-commit">${escapeHtml(snap.generated.pob2Commit)}</code>, ${schemaDriftText(snap.generated.schemaDrift)}.</p>
          <p>The committed recommended supports snapshot uses the patch <code data-snapshot-pin="recommended-patch">${escapeHtml(snap.recommended.patch)}</code> <code data-snapshot-pin="recommended-table">${escapeHtml(snap.recommended.table)}</code> table for ${gen.recommendedSkillCount} minion skills, recorded with extractor <code>${escapeHtml(snap.recommended.extractorPackage)}</code> <code data-snapshot-pin="recommended-extractor-version">${escapeHtml(snap.recommended.extractorVersion)}</code>, dat-schema commit <code class="wiki-hash" data-snapshot-pin="recommended-schema-commit">${escapeHtml(snap.recommended.schemaCommit)}</code> (sha256 <code class="wiki-hash" data-snapshot-pin="recommended-schema-sha256">${escapeHtml(snap.recommended.schemaSha256)}</code>), and PoB2 commit <code class="wiki-hash" data-snapshot-pin="recommended-pob2-commit">${escapeHtml(snap.recommended.pob2Commit)}</code>, ${schemaDriftText(snap.recommended.schemaDrift)}.</p>
        </div>
        <h3>Current extraction pins</h3>
        <div class="wiki-guide-prose" data-lock-pins="current">
          <p><strong>Current extraction pins</strong> in <code>data/upstream.lock.json</code> (lock schema ${d.lockSchemaVersion}, checked <span data-lock-pin="checked">${escapeHtml(d.lockCheckedOn)}</span>, PoE2 patch <code data-lock-pin="poe2-patch">${escapeHtml(d.lockPatch)}</code>) record the tools a future extraction would use. A lockfile-only re-pin does not change the committed snapshots above or the published tables. The extractor rejects schema drift by default unless an explicit <code>--allow-schema-drift</code> override is passed, checking the downloaded schema file against the pinned sha256 <code class="wiki-hash">${escapeHtml(d.schemaSha256)}</code>.</p>
          <p>The website, tests and CI never run the extractor. They only read the committed derived numbers.</p>
        </div>
        <div class="table-wrap">
          <table class="wiki-table wiki-table-wrap-cells" aria-label="Current extraction pins from data/upstream.lock.json">
            <thead>
              <tr>
                <th scope="col">Upstream</th>
                <th scope="col">Pin</th>
                <th scope="col">License</th>
                <th scope="col">Used for</th>
              </tr>
            </thead>
            <tbody>
              ${upstreamRowsHtml}
            </tbody>
          </table>
        </div>
        <h3>What each part of the calculator rests on</h3>
        <div class="table-wrap">
          <table class="wiki-table wiki-table-wrap-cells" aria-label="Calculator data provenance">
            <thead>
              <tr>
                <th scope="col">Data</th>
                <th scope="col">Source</th>
                <th scope="col">Status</th>
                <th scope="col">Evidence</th>
              </tr>
            </thead>
            <tbody>
              ${provenanceRowsHtml}
            </tbody>
          </table>
        </div>
        <p class="wiki-callout wiki-callout-warn" data-callout="terms"><strong>Game data boundary.</strong> GGG's Terms of Use address website extraction in Section 7.6 and reverse engineering in Section 7.9. This project keeps extraction read-only and local to a maintainer machine, with the cache outside the repository. It never modifies the game client and never redistributes raw tables, bundles or GGG art. Only compact derived numbers with provenance and fan-tool icons are published.</p>
        <p class="wiki-callout" data-callout="ownership">${escapeHtml(OWNERSHIP_NOTICE)}</p>
        <p class="wiki-guide-links">References: ${renderGuideRefLink(refs.upstreamLock)} · ${renderGuideRefLink(refs.upstreamPins)} · ${renderGuideRefLink(refs.termsBoundary)} · ${renderGuideRefLink(refs.tableProvenance)}</p>
      </section>

      <section class="wiki-section" id="report-wrong-number" aria-labelledby="heading-report">
        <p class="wiki-eyebrow">Section 5 · Corrections</p>
        <h2 id="heading-report">How to report a wrong number</h2>
        <div class="wiki-guide-prose">
          <p>If a number disagrees with the game, open a <strong>wrong number</strong> issue. Paste a share link so the setup can be reproduced exactly, and add a Super copy report when you can, since it carries the full calculation trace. In-game tooltip values or screenshots help the most. The Report a problem link on a lineup card or in its calculation trace prefills most of the form below. Mechanics corrections are recorded with their sources in REFERENCES.md.</p>
        </div>
        <div class="table-wrap">
          <table class="wiki-table wiki-table-wrap-cells" aria-label="Wrong number issue form fields">
            <thead>
              <tr>
                <th scope="col">Issue form field</th>
                <th scope="col">Needed</th>
              </tr>
            </thead>
            <tbody>
              ${issueFieldRowsHtml}
            </tbody>
          </table>
        </div>
        <div class="wiki-hero-actions">
          <a class="wiki-btn wiki-btn-primary" href="${escapeHtml(d.issues.wrongNumberUrl)}" target="_blank" rel="noopener noreferrer">Report a wrong number ↗</a>
          <a class="wiki-btn" href="${escapeHtml(d.issues.chooseUrl)}" target="_blank" rel="noopener noreferrer">All issue types ↗</a>
          <a class="wiki-btn" href="${escapeHtml(REFERENCES_URL)}" target="_blank" rel="noopener noreferrer">REFERENCES.md ↗</a>
        </div>
      </section>
  `

  return renderShell({
    title: `For tool developers (PoE2 ${model.patch})`,
    description: `Integration reference for Summoner of Exile on Path of Exile 2 (${model.patch}). PoB2 import and export, GGG .build export, share link parameters, CLI planning files, pinned upstream data sources and how to report a wrong number.`,
    path: '/wiki/developers/',
    siteUrl,
    model,
    activeNav: 'developers',
    breadcrumbs: [
      { label: 'Calculator', href: '/' },
      { label: 'Wiki', href: '/wiki/' },
      { label: 'For tool developers' },
    ],
    bodyHtml,
  })
}

function renderUndeadBadge(isUndead, { includeDataAttr = true } = {}) {
  const badgeClass = isUndead ? 'wiki-badge wiki-badge-undead' : 'wiki-badge wiki-badge-not-undead'
  const label = isUndead ? 'Undead' : 'Not Undead'
  const dataAttr = includeDataAttr ? ` data-undead="${isUndead ? 'true' : 'false'}"` : ''
  return `<span class="${badgeClass}"${dataAttr}>${label}</span>`
}

function renderMinionsIndexPage(model, siteUrl) {
  const categoryNavHtml = model.categories.map(cat =>
    `<a class="wiki-pill-link" href="#group-${escapeHtml(cat.id)}">${escapeHtml(cat.title)} (${cat.minions.length})</a>`
  ).join('')

  const sectionsHtml = model.categories.map(cat => {
    const cardsHtml = cat.minions.map(entry => {
      const iconHtml = entry.iconPath
        ? `<img class="wiki-minion-icon" src="${escapeHtml(entry.iconPath)}" alt="" width="36" height="36" loading="lazy" decoding="async" />`
        : ''
      const badgeClass = entry.spirit.provenanceTone === 'estimate' ? 'wiki-badge wiki-badge-warn' : 'wiki-badge wiki-badge-ok'
      const packMeta = entry.packSummary
        ? `<span>${entry.packSummary.min}–${entry.packSummary.max} actors/cast</span>`
        : entry.id === 'hound'
          ? `<span>1 (or ${entry.loyalPackCount} w/ Loyal Pack)</span>`
          : entry.id === 'warrior'
            ? `<span>${FREE_WARRIORS_DEFAULT} free w/ Rattling Sceptre</span>`
            : ''
      return `
        <article class="wiki-minion-card" data-minion-card="${escapeHtml(entry.id)}">
          <div class="wiki-minion-card-head">
            ${iconHtml}
            <div class="wiki-minion-card-title">
              <h3><a href="${escapeHtml(entry.href)}">${escapeHtml(entry.name)}</a></h3>
              <p class="wiki-minion-role">${escapeHtml(entry.role.roleBadge)}</p>
            </div>
          </div>
          <dl class="wiki-minion-meta">
            <div><dt>Unlock</dt><dd>${escapeHtml(entry.acquisition.unlockLabel)}</dd></div>
            <div><dt>Base Spirit</dt><dd>${escapeHtml(entry.spirit.rangeLabel)}</dd></div>
            <div><dt>Legal supports</dt><dd>${entry.legalSupports.length} modeled</dd></div>
          </dl>
          <div class="wiki-minion-badges">
            ${renderUndeadBadge(entry.isUndead)}
            <span class="${badgeClass}">${escapeHtml(entry.spirit.provenanceLabel)}</span>
            ${entry.skill.disabled_reason ? '<span class="wiki-badge wiki-badge-warn">Hidden in calculator</span>' : ''}
            ${packMeta ? `<span class="wiki-badge">${packMeta}</span>` : ''}
          </div>
          ${entry.skill.disabled_reason ? `<p>${escapeHtml(entry.skill.disabled_reason)}. It is temporarily excluded from rankings.</p>` : ''}
        </article>
      `
    }).join('')

    return `
      <section class="wiki-section" id="group-${escapeHtml(cat.id)}" aria-labelledby="heading-${escapeHtml(cat.id)}">
        <div class="wiki-section-head">
          <h2 id="heading-${escapeHtml(cat.id)}">${escapeHtml(cat.title)}</h2>
          <p class="wiki-section-desc">${escapeHtml(cat.description)}</p>
        </div>
        <div class="wiki-minion-grid">
          ${cardsHtml}
        </div>
      </section>
    `
  }).join('')

  const bodyHtml = `
      <section class="wiki-hero">
        <p class="wiki-eyebrow">Patch ${escapeHtml(model.patch)} · ${model.skills.length} modeled skills</p>
        <h1>Minions, Companions and Spectres</h1>
        <p class="wiki-lede">Every minion, companion, ascendancy minion, and Bind Spectre species modeled in Summoner of Exile. Open any page for exact Lv 1–40 Spirit tables, actor stats, legal supports, official in-game recommendations, and calculator scoring rules.</p>
        <div class="wiki-jump-bar" aria-label="Minion categories">
          ${categoryNavHtml}
        </div>
        <div class="wiki-muster-legend" data-muster-legend>
          <span class="wiki-muster-legend-badges" aria-hidden="true">
            ${renderUndeadBadge(true, { includeDataAttr: false })}
            ${renderUndeadBadge(false, { includeDataAttr: false })}
          </span>
          <p><strong>Muster supports Undead minions only</strong> (<a href="/wiki/supports/muster/">Muster rules</a> · <a href="${escapeHtml(REFERENCES_URL)}#muster" target="_blank" rel="noopener noreferrer">REFERENCES.md#muster ↗</a>). Bind Spectre species inherit the Bind Spectre Undead skill type and share one Muster reviving type.</p>
        </div>
      </section>
      ${sectionsHtml}
  `
  return renderShell({
    title: `Minions Index (PoE2 ${model.patch})`,
    description: `Index of all ${model.skills.length} Path of Exile 2 (${model.patch}) minions, companions, ascendancy minions, and Bind Spectre species modeled in Summoner of Exile with Spirit costs and legal supports.`,
    path: '/wiki/minions/',
    siteUrl,
    model,
    activeNav: 'minions',
    breadcrumbs: [
      { label: 'Calculator', href: '/' },
      { label: 'Wiki', href: '/wiki/' },
      { label: 'Minions' },
    ],
    bodyHtml,
  })
}

function renderSpiritSection(entry) {
  const { spirit, skill } = entry
  let tableOrNoteHtml
  if (spirit.isLevelScaled && spirit.costs) {
    const rows = []
    for (let start = 0; start < spirit.costs.length; start += 10) {
      const slice = spirit.costs.slice(start, start + 10)
      const levelCells = slice.map((_, idx) => `<th scope="col">Lv ${start + idx + 1}</th>`).join('')
      const costCells = slice.map((cost, idx) => `<td data-spirit-level="${start + idx + 1}">${cost}</td>`).join('')
      rows.push(`
        <div class="table-wrap">
          <table class="wiki-table wiki-spirit-table" aria-label="${escapeHtml(skill.name)} base Spirit costs levels ${start + 1} to ${start + slice.length}">
            <thead><tr><th scope="col">Gem Lv</th>${levelCells}</tr></thead>
            <tbody><tr><th scope="row">Spirit</th>${costCells}</tr></tbody>
          </table>
        </div>
      `)
    }
    tableOrNoteHtml = `
      <p class="wiki-note">Base Spirit cost per paid summon across effective gem levels 1–${maxEffectiveGemLevel} before reservation efficiency. Key breakpoints: Lv 1 (${spirit.costs[0]}), Lv 7 (${spirit.lv7Spirit}), Lv 20 (${spirit.lv20Spirit}), Lv ${maxEffectiveGemLevel} (${spirit.lv40Spirit}).</p>
      ${skill.grant === 'sceptre' ? `<p class="wiki-callout">Rattling Sceptre grants ${FREE_WARRIORS_DEFAULT} free Skeletal Warriors at 0 Spirit. Paid Skeletal Warriors beyond those free bodies use the Lv 1–${maxEffectiveGemLevel} table below.</p>` : ''}
      <div class="wiki-spirit-blocks">${rows.join('')}</div>
    `
  } else if (spirit.maxSpirit === 0) {
    tableOrNoteHtml = `
      <p class="wiki-callout"><strong>0 Spirit (flat across Lv 1–${maxEffectiveGemLevel}).</strong> ${escapeHtml(spirit.spiritNote)}${skill.id === 'hound' ? ` Turning on the optional Loyal Pack toggle summons ${entry.loyalPackCount} Infernal Hounds sharing one skill setup at 0 Spirit.` : ''}</p>
    `
  } else {
    const calloutClass = entry.isSpectre ? 'wiki-callout wiki-callout-warn' : 'wiki-callout'
    tableOrNoteHtml = `
      <p class="${calloutClass}"><strong>${spirit.minSpirit === spirit.maxSpirit ? `${spirit.maxSpirit} Spirit` : `${spirit.minSpirit}–${spirit.maxSpirit} Spirit`} (flat across Lv 1–${maxEffectiveGemLevel}).</strong> ${escapeHtml(spirit.spiritNote)}</p>
      ${spirit.evidence ? `<p class="wiki-meta-line">Reservation provenance: Patch ${escapeHtml(spirit.evidence.patch)} · Confidence: <strong>${escapeHtml(spirit.evidence.confidence)}</strong></p>` : ''}
    `
  }

  const passiveList = spirit.eligiblePassives.map(p => `${p.name} (+${p.percent}%)`).join(', ')
  return `
    <section class="wiki-section" id="spirit-cost" aria-labelledby="heading-spirit">
      <h2 id="heading-spirit">Spirit cost by level (Lv 1–${maxEffectiveGemLevel})</h2>
      ${tableOrNoteHtml}
      <div class="wiki-subgrid">
        <div class="wiki-kv-card">
          <h3>Reservation efficiency scope</h3>
          <dl class="wiki-dl">
            <div>
              <dt>Bones of Ullr (Undead)</dt>
              <dd data-reservation-scope="ullr">${spirit.bonesOfUllr ? 'Eligible (Undead skill reservation scope)' : 'Not eligible (non-Undead skill)'}</dd>
            </div>
            <div>
              <dt>Minion reservation passives</dt>
              <dd data-reservation-scope="minion">${escapeHtml(spirit.minionPassiveSummary)}</dd>
            </div>
            <div>
              <dt>Companion reservation passives</dt>
              <dd data-reservation-scope="companion">${escapeHtml(spirit.companionPassiveSummary)}</dd>
            </div>
            <div>
              <dt>Applicable tree presets</dt>
              <dd data-reservation-scope="presets">${escapeHtml(passiveList || 'None')}</dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  `
}

function renderDeliveryAndDamageSection(entry) {
  const { skill, role, timing, lv7, quality, impactArea, deliveryDetails } = entry
  const hitRowsHtml = lv7.components.length
    ? lv7.components.map(comp => {
        const breakdown = comp.types.map(t => `${t.label}: ${formatHitRange([t.min, t.max])}`).join(', ')
        const radiusText = comp.impactRadiusMetres !== null ? `${formatNum(comp.impactRadiusMetres)} m` : 'No fixed AoE radius'
        const freezeText = comp.freezeMultiplier > 1 ? `${formatNum(comp.freezeMultiplier)}× Cold Freeze buildup` : 'Standard 1× Freeze buildup'
        return `
          <tr>
            <th scope="row">${escapeHtml(comp.name)}</th>
            <td>${escapeHtml(breakdown)}</td>
            <td>${formatNum(comp.critChance * 100)}% (${formatNum(comp.critMultiplier * 100)}% mult)</td>
            <td>${escapeHtml(radiusText)}</td>
            <td>${escapeHtml(freezeText)}</td>
          </tr>
        `
      }).join('')
    : ''

  const areaDetails = impactArea
    ? `${impactArea.baseUnits} units (${formatNum(impactArea.baseMetres)} m) base · Magnified Area I: ${impactArea.tierIUnits} units (${formatNum(impactArea.tierIMetres)} m) · Magnified Area II: ${impactArea.tierIIUnits} units (${formatNum(impactArea.tierIIMetres)} m)`
    : 'No fixed base impact radius modeled'

  const supportsMultishot = entry.legalSupports.some(s => s.name === 'Multishot I' || s.name === 'Multishot II')
  const supportsPierce = entry.legalSupports.some(s => s.name === 'Pierce I' || s.name === 'Pierce II')
  const projectileDetails = hasNoModeledHits(entry.profile)
    ? 'No damaging projectile or attack target'
    : entry.maxChainTargets !== null
      ? `Chaining spell · up to ${entry.maxChainTargets} distinct targets (${entry.maxChainTargets - 1} chains, ${entry.chainDistanceMetres !== null ? `${formatNum(entry.chainDistanceMetres)} m chain distance` : 'chain distance unknown'})`
      : timing?.cooldown !== undefined
        ? `1 ${skill.delivery.components[0] ?? 'cooldown action'} per ${formatNum(timing.cooldown)} s cooldown${supportsMultishot ? ` (+${supportValues.multishotProjectiles} distinct pack targets with Multishot I or II, no single-target overlap)` : ''}`
        : skill.tags.includes('projectile')
          ? `1 base projectile${supportsMultishot ? ` (+${supportValues.multishotProjectiles} distinct pack targets with Multishot I or II)` : ''}${supportsPierce ? ` · +${entry.pierceExtraTargets} aligned target with Pierce follow-through` : ''}`
          : skill.tags.includes('area')
            ? 'Area hit (no projectile count)'
            : 'Single-target melee hit (no projectile)'

  const poisonHtml = skill.poison
    ? `<div><dt>Native Poison</dt><dd>${formatNum(skill.poison.chance * 100)}% chance on hit · ${formatNum(poisonDamagePerSecond * 100)}%/s of pre-mitigation Phys+Chaos · ${formatNum(skill.poison.duration_seconds ?? poisonBaseDuration)} s base duration · ${poisonMaxStacks} base stack cap (${escapeHtml(skill.poison.note)})</dd></div>`
    : ''

  const armourBreakHtml = entry.profile === 'ravenous_swarm'
    ? `<div><dt>Native Armour Break on hit</dt><dd>${ravenousSwarmArmourBreakOnHit[0]} (Lv 1) to ${ravenousSwarmArmourBreakOnHit[maxEffectiveGemLevel - 1]} (Lv ${maxEffectiveGemLevel}), e.g. ${ravenousSwarmArmourBreakOnHit[6]} at Lv 7 and ${ravenousSwarmArmourBreakOnHit[19]} at Lv 20. Fully Broken Armour lasts ${fullyBrokenArmourDurationSeconds} s, sets Armour to 0, and adds +${formatNum(fullyBrokenArmourPhysicalDamageTakenIncrease * 100)}% Physical hit damage taken.</dd></div>`
    : ''

  const shockHtml = entry.nativeShock
    ? `<div><dt>Native Lightning Shock</dt><dd>Eligible to enable the calculator's assumed army-wide Shock uptime (${formatNum(shockDamageTaken * 100)}% more damage taken scaled by Shock uptime) when able to fire.</dd></div>`
    : ''

  const timingText = timing
    ? timing.cooldown !== undefined
      ? `${formatNum(timing.cadence)} s cooldown cadence (${formatNum(timing.attackTime)} s attack time, ${formatNum(timing.cooldown)} s cooldown · ${formatNum(timing.rate)} actions/s base)`
      : `${formatNum(timing.baseInterval)} s base interval (${formatNum(timing.rate)} actions/s before uptime and supports)`
    : 'No damaging action interval scored'

  const noHitCalloutHtml = skill.id === 'cleric'
    ? `<p class="wiki-callout">${escapeHtml(skill.name)} has no modeled damaging hit. Its ${escapeHtml(skill.delivery.components.join(' and '))} are explicitly unscored, so it contributes native capacity and an Undead reviving Muster type only.</p>`
    : `<p class="wiki-callout">${escapeHtml(skill.name)} has no modeled damaging hit in the calculator.</p>`

  const sourcedDelivery = deliveryDetails.filter(item => item.kind === 'sourced')

  return `
    <section class="wiki-section" id="damage-delivery" aria-labelledby="heading-delivery">
      <h2 id="heading-delivery">What it is, damage type and delivery</h2>
      <dl class="wiki-dl wiki-dl-grid">
        <div><dt>Skill type</dt><dd>${escapeHtml(role.kind)}</dd></div>
        <div><dt>Damage types</dt><dd>${escapeHtml(role.damageTypes.join(', '))}</dd></div>
        <div><dt>Action cadence</dt><dd>${escapeHtml(timingText)}</dd></div>
        <div><dt>Projectiles and targeting</dt><dd>${escapeHtml(projectileDetails)}</dd></div>
        <div><dt>Impact area / AoE</dt><dd>${escapeHtml(areaDetails)}</dd></div>
        <div><dt>Gem quality bonus</dt><dd>${escapeHtml(quality.summary)}</dd></div>
        <div><dt>Uptime input</dt><dd>${escapeHtml(entry.uptimeLabel)}</dd></div>
        ${shockHtml}
        ${poisonHtml}
        ${armourBreakHtml}
      </dl>

      ${hitRowsHtml ? `
        <h3>Modeled hit components at Effective Level 7 (base, 0% quality, no supports)</h3>
        <div class="table-wrap">
          <table class="wiki-table">
            <thead>
              <tr>
                <th scope="col">Component</th>
                <th scope="col">Base hit range (Lv 7)</th>
                <th scope="col">Base crit</th>
                <th scope="col">Impact radius</th>
                <th scope="col">Freeze scaling</th>
              </tr>
            </thead>
            <tbody>${hitRowsHtml}</tbody>
          </table>
        </div>
      ` : noHitCalloutHtml}

      ${sourcedDelivery.length ? `
        <h3>Pinned delivery parameters</h3>
        <div class="table-wrap">
          <table class="wiki-table">
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Value</th>
                <th scope="col">Confidence</th>
                <th scope="col">Note</th>
              </tr>
            </thead>
            <tbody>
              ${sourcedDelivery.map(item => `
                <tr>
                  <th scope="row">${escapeHtml(item.label)}</th>
                  <td>${escapeHtml(item.text)}</td>
                  <td>${escapeHtml(item.confidence)}</td>
                  <td>${escapeHtml(item.note)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}
    </section>
  `
}

function renderBaseStatsSection(entry) {
  const { skill, acquisition, packSummary, keyLevels, levels } = entry
  const hasComponents = entry.lv7.components.length > 0
  const hasPack = Boolean(packSummary)
  const hasArmourBreak = entry.profile === 'ravenous_swarm'

  const formatRowHit = snapshot => {
    if (!snapshot.components.length) return 'None scored'
    return snapshot.components.map(c =>
      snapshot.components.length > 1 ? `${c.name}: ${formatHitRange(c.totalRange)}` : formatHitRange(c.totalRange)
    ).join(' · ')
  }

  const formatRowPool = snapshot => {
    if (snapshot.untargetable) return '0 (untargetable)'
    if (snapshot.hasNativeEs) return `${formatNum(snapshot.pool)} (${formatNum(snapshot.life)} Life / ${formatNum(snapshot.es)} ES)`
    return `${formatNum(snapshot.life)} Life`
  }

  const renderLevelRows = list => list.map(snap => `
    <tr data-stat-level="${snap.level}">
      <th scope="row">Lv ${snap.level}</th>
      <td>${snap.actorLevel}</td>
      <td>${snap.baseSpirit}</td>
      <td>${escapeHtml(formatRowPool(snap))}</td>
      ${hasComponents ? `<td>${escapeHtml(formatRowHit(snap))}</td>` : ''}
      ${hasPack ? `<td>${snap.actorsPerCount}</td>` : ''}
      ${hasArmourBreak ? `<td>${snap.armourBreakOnHit}</td>` : ''}
    </tr>
  `).join('')

  const countNote = packSummary
    ? `${packSummary.bands.map(b => `${b.count} (Lv ${b.from}${b.from === b.to ? '' : `–${b.to}`})`).join(', ')}${packSummary.qualityPerActor ? ` · +1 actor per ${packSummary.qualityPerActor}% quality` : ''}`
    : skill.id === 'hound'
      ? `1 Infernal Hound by default (max ${skill.max_count} skill allocation). Opt-in Loyal Pack summons ${entry.loyalPackCount} Infernal Hounds sharing one skill at 0 Spirit.`
      : skill.id === 'warrior'
        ? `${FREE_WARRIORS_DEFAULT} free from Rattling Sceptre, plus up to ${skill.max_count} search ceiling with Spirit.`
        : entry.isCompanion
          ? `Max ${skill.max_count} Companion skill total (Wolf Pack and Rhoa Companion share the default limit of 1 active Companion).`
          : `Search ceiling: up to ${skill.max_count} per species.`

  const reqText = acquisition.charLevel !== null
    ? `${acquisition.unlockLabel} (Char Lv ${acquisition.charLevel}, ${acquisition.intReq} Int reference band)`
    : acquisition.unlockLabel

  return `
    <section class="wiki-section" id="base-stats" aria-labelledby="heading-stats">
      <h2 id="heading-stats">Key base stats and Lv 1–${maxEffectiveGemLevel} scaling</h2>
      <dl class="wiki-dl wiki-dl-grid">
        <div><dt>Acquisition and unlock</dt><dd>${escapeHtml(reqText)}</dd></div>
        <div><dt>Gem category</dt><dd>${escapeHtml(acquisition.gemKind)}</dd></div>
        <div><dt>Actor count and caps</dt><dd>${escapeHtml(countNote)}</dd></div>
        <div><dt>Base pool multiplier</dt><dd>${entry.lv7.untargetable ? '0× (untargetable minion)' : `${formatNum(entry.lv7.lifeMultiplier)}× ally Life table${entry.lv7.hasNativeEs ? ` (split ${formatNum(nativeEsLifeFraction * 100)}% Life / ${formatNum(nativeEsShieldFraction * 100)}% native ES)` : ''}`}</dd></div>
      </dl>

      <h3>Representative levels (0% quality, no supports)</h3>
      <div class="table-wrap">
        <table class="wiki-table wiki-scaling-table">
          <thead>
            <tr>
              <th scope="col">Gem Lv</th>
              <th scope="col">Actor Lv</th>
              <th scope="col">Base Spirit</th>
              <th scope="col">Base Pool (per actor)</th>
              ${hasComponents ? '<th scope="col">Base Hit Range (per actor)</th>' : ''}
              ${hasPack ? '<th scope="col">Actors/Cast</th>' : ''}
              ${hasArmourBreak ? '<th scope="col">Armour Break/Hit</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${renderLevelRows(keyLevels)}
          </tbody>
        </table>
      </div>

      <details class="wiki-details">
        <summary>Full Lv 1–40 scaling table (${levels.length} levels)</summary>
        <div class="table-wrap">
          <table class="wiki-table wiki-scaling-table">
            <thead>
              <tr>
                <th scope="col">Gem Lv</th>
                <th scope="col">Actor Lv</th>
                <th scope="col">Base Spirit</th>
                <th scope="col">Base Pool (per actor)</th>
                ${hasComponents ? '<th scope="col">Base Hit Range (per actor)</th>' : ''}
                ${hasPack ? '<th scope="col">Actors/Cast</th>' : ''}
                ${hasArmourBreak ? '<th scope="col">Armour Break/Hit</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${renderLevelRows(levels)}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  `
}

function renderSupportsSection(entry) {
  const { legalSupports, legalSupportsByTier, recommendedSupports } = entry

  const legalGroupsHtml = legalSupportsByTier.map(group => `
    <div class="wiki-support-tier">
      <h4>Tier ${group.tier} (${group.supports.length})</h4>
      <div class="table-wrap">
        <table class="wiki-table">
          <thead>
            <tr>
              <th scope="col">Support Gem</th>
              <th scope="col">Attribute</th>
              <th scope="col">Family</th>
              <th scope="col">Scored in calculator</th>
              <th scope="col">Unscored effects</th>
            </tr>
          </thead>
          <tbody>
            ${group.supports.map(support => {
              const scored = ['damage', 'freeze', 'durability']
                .filter(k => support.coverage[k] === 'scored')
                .map(k => k[0].toUpperCase() + k.slice(1))
                .join(', ') || 'Utility / none directly'
              const unscored = support.unscored_effects.length ? support.unscored_effects.join(', ') : 'None listed'
              const supportHref = `/wiki/supports/${supportWikiSlug(support.name)}/`
              return `
                <tr data-legal-support="${escapeHtml(support.name)}">
                  <th scope="row"><a href="${escapeHtml(supportHref)}">${escapeHtml(support.name)}</a></th>
                  <td>+${support.attribute_cost} ${escapeHtml(attributeShortLabels[support.attribute])}</td>
                  <td>${escapeHtml(support.family)}</td>
                  <td>${escapeHtml(scored)}</td>
                  <td>${escapeHtml(unscored)}</td>
                </tr>
              `
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `).join('')

  let recsHtml = `<p class="wiki-note">No in-game Recommended Support Gems record exists for this skill in the pinned ${escapeHtml(recommendedSupportsData.patch)} export.</p>`
  if (recommendedSupports) {
    const statusLabel = status => status === 'modeled' ? 'Modeled' : status === 'not-scored-for-minion' ? 'Not scored here' : 'Not modeled'
    const statusClass = status => status === 'modeled' ? 'wiki-badge wiki-badge-ok' : status === 'not-scored-for-minion' ? 'wiki-badge wiki-badge-warn' : 'wiki-badge'

    recsHtml = `
      <p class="wiki-note">
        ${escapeHtml(recommendedSupports.heading)} (patch ${escapeHtml(recommendedSupports.patch)} · ${recommendedSupports.totalCount} total: <strong>${recommendedSupports.modeledCount} Modeled</strong>, ${recommendedSupports.notScoredForMinionCount} Not scored here, ${recommendedSupports.unmodeledCount} Not modeled).
        ${recommendedSupports.isInheritedBindSpectre ? ' Inherited from the Bind Spectre skill gem recommendations.' : ''}
      </p>
      <div class="wiki-recs-grid">
        ${recommendedSupports.tiers.map(tierGroup => `
          <div class="wiki-recs-tier">
            <h4>Tier ${tierGroup.tier}</h4>
            <ul class="wiki-recs-list">
              ${tierGroup.entries.map(item => `
                <li>
                  <span>${item.canonicalName ? `<a href="${escapeHtml(`/wiki/supports/${supportWikiSlug(item.canonicalName)}/`)}">${escapeHtml(item.name)}</a>` : escapeHtml(item.name)}</span>
                  <span class="${statusClass(item.status)}">${escapeHtml(statusLabel(item.status))}</span>
                </li>
              `).join('')}
            </ul>
          </div>
        `).join('')}
      </div>
    `
  }

  return `
    <section class="wiki-section" id="legal-supports" aria-labelledby="heading-supports">
      <h2 id="heading-supports">Legal support gems (${legalSupports.length} modeled)</h2>
      <p class="wiki-note">Computed directly from the calculator's support compatibility rules (including Undead-only Muster gating, Poison-scaling supports, Rage I and II, and Minion Mastery). Supports sharing a gem family cannot be socketed together on one skill.</p>
      ${legalGroupsHtml}

      <h3 id="recommended-supports">${escapeHtml(recommendedSupports?.heading ?? 'In-game recommended supports')}</h3>
      ${recsHtml}
    </section>
  `
}

function renderScoringAndLimitsSection(entry, model) {
  const { skill, coverageWarning, deliveryDetails, isUndead, isSpectre, impactArea } = entry
  const unknownDelivery = deliveryDetails.filter(item => item.kind === 'unknown')
  const baseIntervalField = skill.delivery.values.base_interval_seconds
  const supportsMultishot = entry.legalSupports.some(s => s.name === 'Multishot I' || s.name === 'Multishot II')
  const supportsPierce = entry.legalSupports.some(s => s.name === 'Pierce I' || s.name === 'Pierce II')
  const supportsMeatShield = entry.legalSupports.some(s => s.name === 'Meat Shield I' || s.name === 'Meat Shield II')
  const supportsFeedingFrenzy = entry.legalSupports.some(s => s.name === 'Feeding Frenzy I' || s.name === 'Feeding Frenzy II')
  const supportsLoyalty = entry.legalSupports.some(s => s.name === 'Loyalty')
  const escalatingPoisonMaxStacks = poisonMaxStacks + supportValues.escalatingPoisonExtraStacks

  const packScoringText = hasNoModeledHits(entry.profile)
    ? 'No pack damage scored.'
    : impactArea
      ? `Area impact radius (${formatNum(impactArea.baseMetres)} m base) scores primary plus nearby targets in the configured pack formation without repeated explosion overlap.`
      : entry.maxChainTargets !== null
        ? entry.chainDistanceMetres !== null
          ? `Chains across up to ${entry.maxChainTargets} distinct targets (${formatNum(entry.chainDistanceMetres)} m chain jump distance).`
          : `Chains across up to ${entry.maxChainTargets} distinct targets (chain distance unknown, follows unknown pack coverage setting).`
        : skill.tags.includes('projectile')
          ? `Single target per projectile by default.${supportsMultishot ? ` Multishot I or II adds +${supportValues.multishotProjectiles} distinct pack targets (no single-target overlap)${supportsPierce ? ` and optional Pierce follow-through adds +${entry.pierceExtraTargets} aligned target.` : '.'}` : supportsPierce ? ` Optional Pierce follow-through adds +${entry.pierceExtraTargets} aligned target.` : ''}`
          : skill.poison
            ? `Melee area attack with unexported radius (follows unknown pack coverage setting) plus shared ${poisonMaxStacks}-stack-per-target Poison (${escalatingPoisonMaxStacks} stacks with Escalating Poison).`
            : 'Single-target melee hits (no unverified melee splash).'

  const freezeScoringText = skill.coverage.freeze === 'none'
    ? 'None (no damaging hits).'
    : skill.tags.includes('cold')
      ? `Native Cold hits contribute directly to Freeze buildup (${entry.lv7.components[0]?.freezeMultiplier > 1 ? `${formatNum(entry.lv7.components[0].freezeMultiplier)}× native buildup multiplier` : 'standard 1× buildup'}) against target Poise thresholds.`
      : 'No native Cold damage. Contributes to Freeze control only when Cold Attunement or added Cold attack damage is supplied.'

  const durabilityScalers = [
    supportsMeatShield ? 'Meat Shield I or II' : null,
    supportsFeedingFrenzy ? 'Feeding Frenzy I or II' : null,
    supportsLoyalty ? 'Loyalty' : null,
    'Stoic Sceptre Discipline ES',
    'opt-in Ice Armour',
  ].filter(Boolean)

  const durabilityScoringText = entry.lv7.untargetable
    ? `Untargetable minion with 0 defensive capacity${supportsMeatShield ? ' (even with Meat Shield I or II, Discipline ES, or Ice Armour)' : ' (even with Discipline ES or Ice Armour)'}.`
    : entry.lv7.hasNativeEs
      ? `Native ${formatNum(nativeEsLifeFraction * 100)}% Life and ${formatNum(nativeEsShieldFraction * 100)}% Energy Shield pool, scaling with ${formatList(durabilityScalers)}.`
      : `Native Life pool, scaling with ${formatList(durabilityScalers)}.`

  const poisonArmourText = skill.poison && entry.profile === 'ravenous_swarm'
    ? `${formatNum(skill.poison.chance * 100)}% Poison Chaos DoT (scaled by Escalating Poison, Deadly Poison I/II, Swift Affliction I/II) plus native Armour Break on hit driving derived Fully Broken Armour uptime when target Armour > 0.`
    : 'No native Poison or native Armour Break (benefits from army-wide Fully Broken Armour on Physical hits when an Armour Breaker is active).'

  const musterText = isUndead
    ? `Eligible for Muster and counts as Undead reviving type "${skill.reviving_type}"${isSpectre ? ' (all Bind Spectre species share one reviving type)' : ''}.`
    : 'Non-Undead minion: cannot take Muster and does not add an Undead reviving type for Muster.'

  const spectreMusterAssumption = skill.id === 'unearthed-runecaster'
    ? 'Muster credit: Unearthed Runecaster carries both the Undead monster tag and the Bind Spectre Undead skill type, and is assumed to share one Muster reviving type across all Bind Spectre species.'
    : 'Muster credit: Bind Spectre carries the Undead skill type, assumed to cover this species and share one Muster reviving type across all Spectres.'

  const confirmedBullets = [
    `Pinned PoE2 ${model.patch} actor and skill tables across effective levels 1–${maxEffectiveGemLevel}.`,
    entry.spirit.isLevelScaled
      ? `Pinned Lv 1–${maxEffectiveGemLevel} Spirit reservation table (${entry.spirit.costs[0]} to ${entry.spirit.costs[maxEffectiveGemLevel - 1]} Spirit).`
      : entry.spirit.maxSpirit === 0
        ? 'Confirmed 0 native Spirit reservation.'
        : !isSpectre
          ? `Confirmed flat ${entry.spirit.maxSpirit} Spirit reservation.`
          : null,
    entry.timing && baseIntervalField.kind === 'sourced'
      ? `Pinned base action interval (${formatNum(entry.timing.baseInterval)} s${entry.timing.cooldown ? ` with ${formatNum(entry.timing.cooldown)} s cooldown` : ''}).`
      : null,
    `Reservation scope: ${entry.spirit.bonesOfUllr ? 'Undead (Bones of Ullr eligible)' : entry.isCompanion ? 'Companion (Easy Going eligible)' : 'Minion (Lord of Horrors eligible)'}.`,
    !isSpectre
      ? `Muster rule (${model.patch}): ${isUndead ? 'Undead reviving minion' : 'Non-Undead (excluded from Muster)'}.`
      : null,
  ].filter(Boolean)

  const assumptionBullets = [
    entry.timing && baseIntervalField.kind !== 'sourced'
      ? `Assumed base action interval (${formatNum(entry.timing.baseInterval)} s${entry.timing.cooldown ? ` cooldown cadence from ${formatNum(entry.timing.attackTime)} s attack time` : ''}): ${baseIntervalField.note}`
      : null,
    isSpectre ? spectreMusterAssumption : null,
    isSpectre ? `Bind Spectre 1.0 estimate: ${isSpellProfile(entry.profile) ? `uses the ${model.patch} Summon Spectre +${formatNum((spectreSpellMultiplier - 1) * 100)}% final spell modifier without pre-1.0 attack-damage ratio` : `uses estimated 1.0 Spectre attack scaling on pinned ${model.patch} actor tables`}.` : null,
    isSpectre ? `Spirit cost default (${entry.spirit.maxSpirit} Spirit): ${entry.spirit.spiritNote}` : null,
    coverageWarning,
    `Firing uptime assumption: ${entry.uptimeLabel}. Unmeasured in live combat.`,
    'Automatic attacks and native minion pools only. Command skills, aggro, actual minion survival, and unrecorded gear or passive tree stats stay excluded.',
  ].filter(Boolean)

  return `
    <section class="wiki-section" id="calculator-scoring" aria-labelledby="heading-scoring">
      <h2 id="heading-scoring">How the calculator scores ${escapeHtml(skill.name)}</h2>
      <dl class="wiki-dl wiki-dl-grid">
        <div><dt>Boss (Single target)</dt><dd>${escapeHtml(COVERAGE_LABELS[skill.coverage.damage])} · ${hasNoModeledHits(entry.profile) ? '0 DPS (no modeled hits)' : 'One hit per modeled component per cycle against target armour and resistances.'}</dd></div>
        <div><dt>Pack (Multiple mobs)</dt><dd>${escapeHtml(COVERAGE_LABELS[skill.coverage.damage])} · ${escapeHtml(packScoringText)}</dd></div>
        <div><dt>Freeze control</dt><dd>${escapeHtml(COVERAGE_LABELS[skill.coverage.freeze])} · ${escapeHtml(freezeScoringText)}</dd></div>
        <div><dt>Durability</dt><dd>${escapeHtml(COVERAGE_LABELS[skill.coverage.durability])} · ${escapeHtml(durabilityScoringText)}</dd></div>
        <div><dt>Poison and Armour Break</dt><dd>${escapeHtml(poisonArmourText)}</dd></div>
        <div><dt>Muster credit</dt><dd>${escapeHtml(musterText)}</dd></div>
      </dl>

      <div class="wiki-split-cards">
        <article class="wiki-card" data-card="confirmed">
          <p class="wiki-eyebrow">Confirmed ${escapeHtml(model.patch)} data</p>
          <h3>Verified from pinned game data</h3>
          <ul class="wiki-list">
            ${confirmedBullets.map(item => `<li>${escapeHtml(item)}</li>`).join('')}
          </ul>
        </article>
        <article class="wiki-card wiki-card-warn" data-card="assumptions">
          <p class="wiki-eyebrow">Modeling assumptions and unscored mechanics</p>
          <h3>Explicit limits and estimates</h3>
          <ul class="wiki-list">
            ${assumptionBullets.map(item => `<li>${escapeHtml(item)}</li>`).join('')}
          </ul>
        </article>
      </div>

      ${unknownDelivery.length ? `
        <details class="wiki-details">
          <summary>Unverified or non-applicable delivery fields (${unknownDelivery.length})</summary>
          <ul class="wiki-list wiki-compact-list">
            ${unknownDelivery.map(item => `<li><strong>${escapeHtml(item.label)}:</strong> ${escapeHtml(item.note)}</li>`).join('')}
          </ul>
        </details>
      ` : ''}
    </section>
  `
}

function renderSourcesSection(entry, model) {
  return `
    <section class="wiki-section" id="sources" aria-labelledby="heading-sources">
      <h2 id="heading-sources">Sources and patch</h2>
      <p class="wiki-note">Active catalog patch: <strong>${escapeHtml(model.patch)}</strong> (pinned PoB2 snapshot <code>${escapeHtml(model.shortCommit)}</code>, checked ${escapeHtml(model.checkedOn)}).</p>
      <div class="wiki-split-cards">
        <article class="wiki-card">
          <h3>Primary data sources</h3>
          <ul class="wiki-list">
            ${entry.sources.map(src => `
              <li>
                <a href="${escapeHtml(src.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(src.label)} ↗</a>
                <span class="wiki-source-meta">Patch ${escapeHtml(src.patch)} · ${escapeHtml(src.confidence)}</span>
              </li>
            `).join('')}
          </ul>
        </article>
        <article class="wiki-card">
          <h3>Repository audit notes</h3>
          <ul class="wiki-list">
            ${entry.refAnchors.map(ref => `
              <li><a href="${escapeHtml(ref.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ref.label)} ↗</a></li>
            `).join('')}
            <li><a href="${escapeHtml(REFERENCES_URL)}" target="_blank" rel="noopener noreferrer">Full REFERENCES.md index ↗</a></li>
          </ul>
        </article>
      </div>
    </section>
  `
}

function renderMinionPage(entry, model, siteUrl) {
  const { skill } = entry
  const iconHtml = entry.iconPath
    ? `<img class="wiki-detail-icon" src="${escapeHtml(entry.iconPath)}" alt="" width="56" height="56" />`
    : ''
  const provenanceClass = entry.spirit.provenanceTone === 'estimate' ? 'wiki-badge wiki-badge-warn' : 'wiki-badge wiki-badge-ok'
  const tagsHtml = skill.tags.map(tag => `<span class="wiki-tag">${escapeHtml(tag)}</span>`).join('')

  const bodyHtml = `
      <header class="wiki-detail-hero">
        <div class="wiki-detail-head">
          ${iconHtml}
          <div class="wiki-detail-title">
            <p class="wiki-eyebrow">${escapeHtml(entry.acquisition.gemKind)} · Patch ${escapeHtml(model.patch)}</p>
            <h1>${escapeHtml(skill.name)}</h1>
            <p class="wiki-detail-role">${escapeHtml(entry.role.roleBadge)} · ${escapeHtml(entry.spirit.rangeLabel)}</p>
          </div>
        </div>
        <div class="wiki-minion-badges">
          ${renderUndeadBadge(entry.isUndead)}
          <span class="${provenanceClass}" data-provenance-badge>${escapeHtml(entry.spirit.provenanceLabel)}</span>
          ${skill.disabled_reason ? '<span class="wiki-badge wiki-badge-warn">Hidden in calculator</span>' : ''}
          ${tagsHtml}
        </div>
        ${skill.disabled_reason ? `<p class="wiki-tip">${escapeHtml(skill.disabled_reason)}. It is temporarily excluded from rankings.</p>` : ''}
        ${skill.context_tip ? `<p class="wiki-tip">${escapeHtml(skill.context_tip)}</p>` : ''}
        <div class="wiki-hero-actions">
          <a class="wiki-btn wiki-btn-primary" href="/">Optimize in calculator</a>
          <a class="wiki-btn" href="/wiki/minions/">All minions</a>
        </div>
      </header>

      <nav class="wiki-toc" aria-label="On this page">
        <a href="#damage-delivery">Damage and delivery</a>
        <a href="#spirit-cost">Spirit cost</a>
        <a href="#base-stats">Base stats</a>
        <a href="#legal-supports">Legal supports</a>
        <a href="#calculator-scoring">Calculator scoring</a>
        <a href="#sources">Sources</a>
      </nav>

      ${renderDeliveryAndDamageSection(entry)}
      ${renderSpiritSection(entry)}
      ${renderBaseStatsSection(entry)}
      ${renderSupportsSection(entry)}
      ${renderScoringAndLimitsSection(entry, model)}
      ${renderSourcesSection(entry, model)}
  `

  const description = `${skill.name} in Path of Exile 2 (${model.patch}): ${entry.role.roleBadge}, ${entry.spirit.rangeLabel}, ${entry.legalSupports.length} legal modeled supports, Lv 1-40 base stats, and calculator scoring rules.`
  return renderShell({
    title: `${skill.name} (PoE2 ${model.patch})`,
    description,
    path: entry.href,
    siteUrl,
    model,
    activeNav: 'minions',
    breadcrumbs: [
      { label: 'Calculator', href: '/' },
      { label: 'Wiki', href: '/wiki/' },
      { label: 'Minions', href: '/wiki/minions/' },
      { label: skill.name },
    ],
    bodyHtml,
  })
}

function attributeBadgeClass(attribute) {
  return attribute === 'strength'
    ? 'wiki-badge wiki-badge-str'
    : attribute === 'dexterity'
      ? 'wiki-badge wiki-badge-dex'
      : 'wiki-badge wiki-badge-int'
}

function formatSupportCoverageBadges(coverage) {
  const entries = [
    ['Damage', coverage.damage],
    ['Freeze', coverage.freeze],
    ['Durability', coverage.durability],
  ]
  const scored = entries.filter(([, status]) => status === 'scored').map(([label]) => label)
  if (scored.length) return scored
  const unscored = entries.filter(([, status]) => status === 'unscored').map(([label]) => `${label} (unscored)`)
  return unscored.length ? unscored : ['Utility']
}

function renderSupportsIndexPage(model, siteUrl) {
  const groupNavHtml = [
    ...model.supportAttributeGroups.map(group =>
      `<a class="wiki-pill-link" href="#group-${escapeHtml(group.id)}">${escapeHtml(attributeLabels[group.id])} (${group.supports.length})</a>`,
    ),
    `<a class="wiki-pill-link" href="#unmodeled-recommendations">Unmodeled in-game recs (${model.unmodeledRecommendedSupports.length})</a>`,
  ].join('')

  const groupsHtml = model.supportAttributeGroups.map(group => {
    const cardsHtml = group.supports.map(entry => {
      const iconHtml = entry.iconPath
        ? `<img class="wiki-minion-icon" src="${escapeHtml(entry.iconPath)}" alt="" width="36" height="36" loading="lazy" decoding="async" />`
        : ''
      const covPills = formatSupportCoverageBadges(entry.coverage)
        .map(label => `<span class="wiki-badge${label.includes('unscored') ? ' wiki-badge-warn' : ' wiki-badge-ok'}">${escapeHtml(label)}</span>`)
        .join('')
      const recSummary = entry.recommendedSkillCount > 0
        ? `${entry.recommendedSkillCount} skill${entry.recommendedSkillCount === 1 ? '' : 's'}`
        : 'None'
      return `
        <article class="wiki-minion-card" data-support-card="${escapeHtml(entry.slug)}">
          <div class="wiki-minion-card-head">
            ${iconHtml}
            <div class="wiki-minion-card-title">
              <h3><a href="${escapeHtml(entry.href)}">${escapeHtml(entry.name)}</a></h3>
              <p class="wiki-minion-role">Family: ${escapeHtml(entry.family)}</p>
            </div>
          </div>
          <p class="wiki-support-summary">${escapeHtml(entry.mechanics.shortSummary)}</p>
          <dl class="wiki-minion-meta">
            <div><dt>Tier</dt><dd>T${entry.tier}</dd></div>
            <div><dt>Legal on</dt><dd>${entry.legalMinions.length} skills</dd></div>
            <div><dt>In-game recs</dt><dd>${escapeHtml(recSummary)}</dd></div>
          </dl>
          <div class="wiki-minion-badges">
            <span class="${attributeBadgeClass(entry.attribute)}">+${entry.attributeCost} ${escapeHtml(entry.attributeShort)}</span>
            ${covPills}
          </div>
        </article>
      `
    }).join('')

    return `
      <section class="wiki-section" id="group-${escapeHtml(group.id)}" aria-labelledby="heading-${escapeHtml(group.id)}">
        <div class="wiki-section-head">
          <h2 id="heading-${escapeHtml(group.id)}">${escapeHtml(group.title)} (${group.supports.length})</h2>
          <p class="wiki-section-desc">${escapeHtml(group.description)}</p>
        </div>
        <div class="wiki-minion-grid">
          ${cardsHtml}
        </div>
      </section>
    `
  }).join('')

  const unmodeledRowsHtml = model.unmodeledRecommendedSupports.map(item => {
    const skillLinks = item.skills.map(skill =>
      `<a href="${escapeHtml(skill.href)}">${escapeHtml(skill.skillName)}</a>${skill.isBindSpectre ? ' <span class="wiki-muted-note">(inherited by Spectre species)</span>' : ''}`,
    ).join(', ')
    return `
      <tr data-unmodeled-support="${escapeHtml(item.name)}" data-unmodeled-tier="${item.tier}">
        <th scope="row">${escapeHtml(item.name)}</th>
        <td>Tier ${item.tier}</td>
        <td><span class="wiki-badge">Not modeled</span></td>
        <td>${skillLinks}</td>
      </tr>
    `
  }).join('')

  const bodyHtml = `
      <section class="wiki-hero">
        <p class="wiki-eyebrow">Patch ${escapeHtml(model.patch)} · ${model.supports.length} modeled supports across ${model.supportFamilyCount} families</p>
        <h1>Support Gems</h1>
        <p class="wiki-lede">Every support gem modeled in Summoner of Exile, grouped by Attribute and ordered by Uncut Support Gem Tier (T1–T5). Open any support page for pinned multipliers, exact calculator formulas, legal minion skills, family exclusions, unscored effects, and official PoE2 ${escapeHtml(model.recommendedSupportsPatch)} in-game recommendations.</p>
        <div class="wiki-jump-bar" aria-label="Support gem sections">
          ${groupNavHtml}
        </div>
      </section>
      ${groupsHtml}

      <section class="wiki-section" id="unmodeled-recommendations" aria-labelledby="heading-unmodeled">
        <div class="wiki-section-head">
          <h2 id="heading-unmodeled">Unmodeled in-game recommended supports (${model.unmodeledRecommendedSupports.length})</h2>
          <p class="wiki-section-desc">Supports listed in PoE2's official ${escapeHtml(model.recommendedSupportsPatch)} in-game Recommended Support Gems tables for modeled minion skills that are not yet modeled in Summoner of Exile. Listed explicitly as Not modeled with zero invented bonuses.</p>
        </div>
        <div class="table-wrap">
          <table class="wiki-table">
            <thead>
              <tr>
                <th scope="col">Support Gem</th>
                <th scope="col">Tier</th>
                <th scope="col">Status</th>
                <th scope="col">Recommended in-game for</th>
              </tr>
            </thead>
            <tbody>
              ${unmodeledRowsHtml}
            </tbody>
          </table>
        </div>
      </section>
  `

  return renderShell({
    title: `Support Gems Index (PoE2 ${model.patch})`,
    description: `Index of all ${model.supports.length} modeled Path of Exile 2 (${model.patch}) support gems across ${model.supportFamilyCount} families plus ${model.unmodeledRecommendedSupports.length} unmodeled in-game recommended supports.`,
    path: '/wiki/supports/',
    siteUrl,
    model,
    activeNav: 'supports',
    breadcrumbs: [
      { label: 'Calculator', href: '/' },
      { label: 'Wiki', href: '/wiki/' },
      { label: 'Supports' },
    ],
    bodyHtml,
  })
}

function renderSupportPage(entry, model, siteUrl) {
  const { support, mechanics } = entry
  const iconHtml = entry.iconPath
    ? `<img class="wiki-detail-icon" src="${escapeHtml(entry.iconPath)}" alt="" width="56" height="56" />`
    : ''

  const allSiblingsHtml = []
  if (entry.familySiblings.length > 0) {
    const links = entry.familySiblings
      .map(sib => `<a class="wiki-pill-link" href="${escapeHtml(sib.href)}">${escapeHtml(sib.name)} (Tier ${sib.tier} · +${sib.attributeCost} ${escapeHtml(attributeShortLabels[sib.attribute])})</a>`)
      .join('')
    allSiblingsHtml.push(`
      <div class="wiki-sibling-group">
        <h3>Same gem family (${escapeHtml(entry.family)}) — mutually exclusive on one skill</h3>
        <div class="wiki-jump-bar">${links}</div>
      </div>
    `)
  }
  if (entry.exclusionSiblings.length > 0) {
    const links = entry.exclusionSiblings
      .map(sib => `<a class="wiki-pill-link" href="${escapeHtml(sib.href)}">${escapeHtml(sib.name)} (Tier ${sib.tier} · +${sib.attributeCost} ${escapeHtml(attributeShortLabels[sib.attribute])})</a>`)
      .join('')
    allSiblingsHtml.push(`
      <div class="wiki-sibling-group">
        <h3>Calculator model exclusion group (${escapeHtml(entry.modelExclusionGroup)}) — one per skill in model</h3>
        <div class="wiki-jump-bar">${links}</div>
      </div>
    `)
  }

  const confirmedBullets = [
    `Pinned PoE2 ${model.patch} support metadata: Tier ${entry.tier}, +${entry.attributeCost} ${entry.attributeLabel}, gem family "${entry.family}".`,
    ...mechanics.confirmedBullets,
  ]

  const unscoredHtml = entry.unscoredEffects.length > 0
    ? `
      <h4>Deliberately ignored or unscored effects</h4>
      <ul class="wiki-list" data-unscored-effects>
        ${entry.unscoredEffects.map(note => `<li>${escapeHtml(note)}</li>`).join('')}
      </ul>
    `
    : `<p class="wiki-note" data-unscored-effects>No extra secondary combat effects are omitted for ${escapeHtml(entry.name)} beyond the global calculator exclusions.</p>`

  const assumptionBullets = [
    ...mechanics.assumptionBullets,
    'Automatic attacks and native minion pools only. Command skills, aggro, actual minion survival, and unrecorded gear or passive tree stats stay excluded.',
  ]

  const excludedCount = model.skills.length - entry.legalMinions.length
  const legalMinionsRowsHtml = entry.legalMinions.map(minion => {
    const mIcon = minion.iconPath
      ? `<img class="wiki-inline-icon" src="${escapeHtml(minion.iconPath)}" alt="" width="24" height="24" loading="lazy" decoding="async" />`
      : ''
    const scopeFlags = [
      minion.isUndead ? 'Undead' : 'Non-Undead',
      minion.isCompanion ? 'Companion' : null,
      minion.isSpectre ? 'Bind Spectre' : null,
    ].filter(Boolean).join(' · ')
    return `
      <tr data-legal-minion="${escapeHtml(minion.id)}">
        <th scope="row"><a class="wiki-entity-link" href="${escapeHtml(minion.href)}">${mIcon}<span>${escapeHtml(minion.name)}</span></a></th>
        <td>${escapeHtml(minion.role.roleBadge)}</td>
        <td>${escapeHtml(scopeFlags)}</td>
      </tr>
    `
  }).join('')

  const statusLabel = status => status === 'modeled' ? 'Modeled' : status === 'not-scored-for-minion' ? 'Not scored here' : 'Not modeled'
  const statusClass = status => status === 'modeled' ? 'wiki-badge wiki-badge-ok' : status === 'not-scored-for-minion' ? 'wiki-badge wiki-badge-warn' : 'wiki-badge'

  let inGameRecsHtml = `<p class="wiki-note">Not listed in the pinned ${escapeHtml(model.recommendedSupportsPatch)} in-game Recommended Support Gems tables for any modeled minion skill (still legal and evaluated by the calculator on all ${entry.legalMinions.length} compatible skills above).</p>`
  if (entry.directRecommendations.length > 0 || entry.bindSpectreRecommendation !== null) {
    const directRows = entry.directRecommendations.map(rec => `
      <tr data-rec-minion="${escapeHtml(rec.skillId)}" data-rec-tier="${rec.tier}" data-rec-status="${escapeHtml(rec.status)}">
        <th scope="row"><a href="${escapeHtml(rec.href)}">${escapeHtml(rec.skillName)}</a></th>
        <td>Tier ${rec.tier}</td>
        <td><span class="${statusClass(rec.status)}">${escapeHtml(statusLabel(rec.status))}</span></td>
        <td>${rec.status === 'not-scored-for-minion' ? 'Recommended in-game, but outside this minion\'s modeled basic-attack or profile scope in the calculator.' : 'Modeled and eligible in the calculator.'}</td>
      </tr>
    `).join('')

    const spectreBlock = entry.bindSpectreRecommendation
      ? `
        <div class="wiki-callout" data-rec-bind-spectre="true" data-rec-bind-spectre-tier="${entry.bindSpectreRecommendation.tier}">
          <p><strong>Bind Spectre skill gem (Tier ${entry.bindSpectreRecommendation.tier}) — inherited by modeled Spectre species:</strong> PoE2's ${escapeHtml(model.recommendedSupportsPatch)} recommendation table attaches to the Bind Spectre skill gem rather than individual monster species. Status across modeled Spectre species:</p>
          <ul class="wiki-chip-list">
            ${entry.bindSpectreRecommendation.species.map(spec => `
              <li data-rec-spectre="${escapeHtml(spec.skillId)}" data-rec-status="${escapeHtml(spec.status)}">
                <a href="${escapeHtml(spec.href)}">${escapeHtml(spec.skillName)}</a>
                <span class="${statusClass(spec.status)}">${escapeHtml(statusLabel(spec.status))}</span>
              </li>
            `).join('')}
          </ul>
        </div>
      `
      : ''

    inGameRecsHtml = `
      <p class="wiki-note">Official PoE2 ${escapeHtml(model.recommendedSupportsPatch)} in-game Recommended Support Gems relationships for ${escapeHtml(entry.name)}.</p>
      ${directRows ? `
        <div class="table-wrap">
          <table class="wiki-table">
            <thead>
              <tr>
                <th scope="col">Minion skill</th>
                <th scope="col">Rec tier</th>
                <th scope="col">Calculator status</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              ${directRows}
            </tbody>
          </table>
        </div>
      ` : ''}
      ${spectreBlock}
    `
  }

  const bodyHtml = `
      <header class="wiki-detail-hero">
        <div class="wiki-detail-head">
          ${iconHtml}
          <div class="wiki-detail-title">
            <p class="wiki-eyebrow">Support Gem · Tier ${entry.tier} · Patch ${escapeHtml(model.patch)}</p>
            <h1>${escapeHtml(entry.name)}</h1>
            <p class="wiki-detail-role">${escapeHtml(entry.mechanics.shortSummary)}</p>
          </div>
        </div>
        <div class="wiki-minion-badges">
          <span class="wiki-badge wiki-badge-ok" data-support-tier="Tier ${entry.tier}">Tier ${entry.tier}</span>
          <span class="${attributeBadgeClass(entry.attribute)}" data-support-attribute="+${entry.attributeCost} ${escapeHtml(entry.attributeLabel)}">+${entry.attributeCost} ${escapeHtml(entry.attributeLabel)}</span>
          <span class="wiki-badge" data-support-family="${escapeHtml(entry.family)}">Family: ${escapeHtml(entry.family)}</span>
          <span class="wiki-badge">Legal on ${entry.legalMinions.length} skills</span>
          ${entry.context === 'muster' ? '<span class="wiki-badge wiki-badge-warn">Context: Undead reviving types</span>' : ''}
        </div>
        <div class="wiki-hero-actions">
          <a class="wiki-btn wiki-btn-primary" href="/">Optimize in calculator</a>
          <a class="wiki-btn" href="/wiki/supports/">All supports</a>
        </div>
      </header>

      <nav class="wiki-toc" aria-label="On this page">
        <a href="#effect-model">Effect and calculator model</a>
        <a href="#confirmed-vs-assumptions">Confirmed vs assumptions</a>
        <a href="#legal-minions">Legal minion skills</a>
        <a href="#in-game-recommendations">In-game recommendations</a>
        <a href="#sources">Sources</a>
      </nav>

      <section class="wiki-section" id="effect-model" aria-labelledby="heading-effect">
        <h2 id="heading-effect">Exact effect and how the calculator models ${escapeHtml(entry.name)}</h2>
        <dl class="wiki-dl wiki-dl-grid">
          <div><dt>Uncut support tier</dt><dd>Tier ${entry.tier} (requires Level ${entry.tier}+ Uncut Support Gem)</dd></div>
          <div><dt>Attribute cost</dt><dd>+${entry.attributeCost} ${escapeHtml(entry.attributeLabel)} (+${entry.attributeCost} ${escapeHtml(entry.attributeShort)})</dd></div>
          <div><dt>Gem family</dt><dd>${escapeHtml(entry.family)}${entry.familySiblings.length ? ` (mutually exclusive with ${escapeHtml(formatList(entry.familySiblings.map(s => s.name)))})` : ' (single modeled tier)'}</dd></div>
          <div><dt>Damage coverage</dt><dd>${escapeHtml(COVERAGE_LABELS[entry.coverage.damage])}</dd></div>
          <div><dt>Freeze coverage</dt><dd>${escapeHtml(COVERAGE_LABELS[entry.coverage.freeze])}</dd></div>
          <div><dt>Durability coverage</dt><dd>${escapeHtml(COVERAGE_LABELS[entry.coverage.durability])}</dd></div>
        </dl>

        <h3>Pinned ${escapeHtml(model.patch)} effect</h3>
        <p class="wiki-callout">${escapeHtml(mechanics.pinnedEffect)}</p>

        <h3>Calculator behavior</h3>
        <p class="wiki-note">${escapeHtml(mechanics.calculatorModel)}</p>

        ${allSiblingsHtml.join('')}
      </section>

      <section class="wiki-section" id="confirmed-vs-assumptions" aria-labelledby="heading-separation">
        <h2 id="heading-separation">Confirmed data vs modeling assumptions</h2>
        <div class="wiki-split-cards">
          <article class="wiki-card" data-card="confirmed">
            <p class="wiki-eyebrow">Confirmed ${escapeHtml(model.patch)} data</p>
            <h3>Verified from pinned game data</h3>
            <ul class="wiki-list">
              ${confirmedBullets.map(item => `<li>${escapeHtml(item)}</li>`).join('')}
            </ul>
          </article>
          <article class="wiki-card wiki-card-warn" data-card="assumptions">
            <p class="wiki-eyebrow">Modeling assumptions and unscored mechanics</p>
            <h3>What the calculator deliberately ignores or assumes</h3>
            ${unscoredHtml}
            <h4>Model scope and assumptions</h4>
            <ul class="wiki-list">
              ${assumptionBullets.map(item => `<li>${escapeHtml(item)}</li>`).join('')}
            </ul>
          </article>
        </div>
      </section>

      <section class="wiki-section" id="legal-minions" aria-labelledby="heading-legal-minions">
        <h2 id="heading-legal-minions">Legal minion skills (${entry.legalMinions.length} of ${model.skills.length} modeled)</h2>
        <p class="wiki-note">Computed with the exact calculator support compatibility rules${entry.name === 'Muster' ? ` (including the PoE2 ${escapeHtml(model.patch)} Undead-only Muster rule excluding ${escapeHtml(formatList(model.skills.filter(s => !s.isUndead).map(s => s.name)))})` : ''}.${excludedCount > 0 ? ` ${excludedCount} modeled skill${excludedCount === 1 ? ' is' : 's are'} excluded.` : ' Compatible with every modeled minion skill.'}</p>
        <div class="table-wrap">
          <table class="wiki-table">
            <thead>
              <tr>
                <th scope="col">Minion skill</th>
                <th scope="col">Role and damage</th>
                <th scope="col">Tags / scope</th>
              </tr>
            </thead>
            <tbody>
              ${legalMinionsRowsHtml}
            </tbody>
          </table>
        </div>
      </section>

      <section class="wiki-section" id="in-game-recommendations" aria-labelledby="heading-in-game-recs">
        <h2 id="heading-in-game-recs">In-game Recommended Support Gems (${escapeHtml(model.recommendedSupportsPatch)})</h2>
        ${inGameRecsHtml}
      </section>

      ${renderSourcesSection(entry, model)}
  `

  const description = `${entry.name} support gem in Path of Exile 2 (${model.patch}): Tier ${entry.tier}, +${entry.attributeCost} ${entry.attributeLabel}, ${mechanics.shortSummary}. Legal on ${entry.legalMinions.length} modeled minion skills.`
  return renderShell({
    title: `${entry.name} Support Gem (PoE2 ${model.patch})`,
    description,
    path: entry.href,
    siteUrl,
    model,
    activeNav: 'supports',
    breadcrumbs: [
      { label: 'Calculator', href: '/' },
      { label: 'Wiki', href: '/wiki/' },
      { label: 'Supports', href: '/wiki/supports/' },
      { label: entry.name },
    ],
    bodyHtml,
  })
}

function normalizeSitemapSiteUrl(siteUrl) {
  if (typeof siteUrl !== 'string') return null
  const trimmed = siteUrl.trim().replace(/\/+$/, '')
  if (!trimmed) return null
  const parsed = new URL(trimmed)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported sitemap siteUrl protocol: ${parsed.protocol}`)
  }
  return trimmed
}

function renderSitemapXml(model, siteUrl) {
  const prefix = normalizeSitemapSiteUrl(siteUrl)
  if (!prefix) {
    throw new Error('renderSitemapXml requires an absolute http(s) siteUrl')
  }
  const paths = [
    '/',
    '/wiki/',
    '/wiki/guide/',
    '/wiki/minions/',
    ...model.skills.map(entry => entry.href),
    '/wiki/supports/',
    ...model.supports.map(entry => entry.href),
    '/wiki/developers/',
  ]
  const urls = paths.map(path => `  <url><loc>${escapeHtml(`${prefix}${path}`)}</loc></url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`
}

function renderWikiCss() {
  return `:root {
  --radius-sm: 6px;
  --radius-lg: 10px;
  color: #ddd8ca;
  background: #0b0d0e;
  font: 16px/1.55 Inter, ui-sans-serif, system-ui, sans-serif;
  font-synthesis: none;
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
}

* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #0b0d0e; color: #ddd8ca; }
body { min-width: 320px; }
a { color: #dec590; text-underline-offset: 0.2em; }
a:hover { color: #f3e6c8; }
a:focus-visible, summary:focus-visible { outline: 2px solid #ead099; outline-offset: 3px; }
h1, h2, h3, h4 { margin-top: 0; font-family: Georgia, Cambria, serif; font-weight: 500; color: #f5eddb; }
p { margin-top: 0; }
code { padding: 0.08rem 0.3rem; border-radius: 4px; background: #181b1d; color: #d8cfa8; font-size: 0.88em; }

.wiki-page { width: min(100% - 2rem, 1120px); margin: 0 auto; }
@media (min-width: 720px) {
  .wiki-page { width: min(100% - 4rem, 1120px); }
}

.wiki-masthead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.85rem 1rem; padding: 1.25rem 0; border-bottom: 1px solid #33312c; }
.wiki-brand { display: inline-flex; align-items: center; gap: 0.65rem; min-width: 0; text-decoration: none; }
.wiki-brand-mark { flex: none; width: 1.75rem; height: 1.75rem; display: block; }
.wiki-brand-text { min-width: 0; display: block; }
.wiki-brand-name { display: block; color: #acaba4; font-size: 0.73rem; font-weight: 750; letter-spacing: 0.14em; text-transform: uppercase; }
.wiki-brand-name strong { color: #f3ece0; font-weight: 750; }
.wiki-brand-subtitle { display: block; margin-top: 0.15rem; color: #aaa99e; font-size: 0.76rem; }

.wiki-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem 0.85rem; }
.wiki-nav-link { padding: 0.3rem 0.55rem; border-radius: var(--radius-sm); color: #bdbba9; font-size: 0.84rem; text-decoration: none; }
.wiki-nav-link:hover { background: #171a1c; color: #f3e6c8; }
.wiki-nav-link.is-active { background: #1c1913; color: #ead099; border: 1px solid #65553c; }
.wiki-source-link { display: inline-flex; align-items: center; padding: 0.3rem 0.65rem; border: 1px solid #49402f; border-radius: var(--radius-sm); background: #141719; color: #dec590; font-size: 0.8rem; text-decoration: none; }
.wiki-source-link:hover { border-color: #8b734b; background: #1e1c17; color: #f3e6c8; }

.wiki-breadcrumb { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; padding: 0.9rem 0 0; color: #989b94; font-size: 0.8rem; }
.wiki-breadcrumb a { color: #c7b58d; text-decoration: none; }
.wiki-breadcrumb a:hover { text-decoration: underline; }
.crumb-sep { color: #655f55; }

.wiki-main { padding: 1.5rem 0 2.5rem; min-width: 0; }
.wiki-eyebrow { margin: 0 0 0.35rem; color: #cba76d; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; }
.wiki-hero { padding: 1rem 0 1.8rem; border-bottom: 1px solid #302f2b; }
.wiki-hero h1 { margin: 0.3rem 0 0.75rem; font-size: clamp(2rem, 4.2vw, 3.1rem); line-height: 1.08; }
.wiki-lede { max-width: 46rem; color: #b5b5ac; font-size: 1rem; line-height: 1.65; margin-bottom: 1.15rem; }

.wiki-hero-actions { display: flex; flex-wrap: wrap; gap: 0.65rem; margin-top: 1rem; }
.wiki-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 2.4rem; padding: 0.45rem 0.9rem; border: 1px solid #49402f; border-radius: var(--radius-sm); background: #141719; color: #dec590; font-size: 0.85rem; font-weight: 500; text-decoration: none; }
.wiki-btn:hover { border-color: #8b734b; background: #1e1c17; color: #f5eddb; }
.wiki-btn-primary { border-color: #8b734b; background: #241f17; color: #f5eddb; }
.wiki-btn-primary:hover { border-color: #ead099; background: #2f281c; }

.wiki-hub-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(24rem, 100%), 1fr)); gap: 1.1rem; margin-top: 1.8rem; }
.wiki-card { min-width: 0; padding: 1.35rem 1.45rem; border: 1px solid #393630; border-radius: var(--radius-lg); background: #111416; overflow-wrap: anywhere; }
.wiki-card h2 { font-size: 1.38rem; margin-bottom: 0.55rem; }
.wiki-card h2 a { color: #f5eddb; text-decoration: none; }
.wiki-card h2 a:hover { color: #ead099; text-decoration: underline; }
.wiki-card h3 { font-size: 1.12rem; margin-bottom: 0.65rem; }
.wiki-card p { color: #b2b2a9; font-size: 0.9rem; line-height: 1.6; }
.wiki-card-link { margin-bottom: 0; margin-top: 0.85rem; font-weight: 600; }
.wiki-card-muted { border-color: #2c2f30; background: #0f1214; }
.wiki-card-warn { border-color: #655036; background: #14120f; }

.wiki-jump-bar, .wiki-toc { display: flex; flex-wrap: wrap; gap: 0.45rem; margin-top: 1rem; }
.wiki-pill-link, .wiki-toc a { padding: 0.3rem 0.65rem; border: 1px solid #393630; border-radius: var(--radius-sm); background: #131618; color: #d6c39a; font-size: 0.8rem; text-decoration: none; }
.wiki-pill-link:hover, .wiki-toc a:hover { border-color: #8b734b; background: #1e1c17; color: #f5eddb; }

.wiki-section { margin-top: 2rem; padding: 1.4rem 1.5rem; border: 1px solid #393630; border-radius: var(--radius-lg); background: #111416; min-width: 0; scroll-margin-top: 1.25rem; }
@media (max-width: 520px) {
  .wiki-section { padding: 1.1rem 0.95rem; }
}
.wiki-section-head { margin-bottom: 1rem; }
.wiki-section h2 { font-size: clamp(1.35rem, 2.5vw, 1.7rem); margin-bottom: 0.45rem; }
.wiki-section h3 { font-size: 1.1rem; margin: 1.25rem 0 0.65rem; color: #eae4d7; }
.wiki-section h4 { font-size: 0.95rem; margin: 1rem 0 0.5rem; color: #d6c39a; font-family: Inter, ui-sans-serif, system-ui, sans-serif; font-weight: 600; }
.wiki-section-desc, .wiki-note { color: #a8aba4; font-size: 0.88rem; line-height: 1.58; margin-bottom: 0.85rem; overflow-wrap: anywhere; }
.wiki-guide-prose { max-width: 50rem; color: #cfccc0; font-size: 0.93rem; line-height: 1.65; overflow-wrap: anywhere; }
.wiki-guide-prose p { margin-bottom: 0.8rem; }
.wiki-guide-prose p:last-child { margin-bottom: 0.9rem; }
.wiki-guide-prose strong { color: #f3e6c8; }
.wiki-guide-links { margin: 0.95rem 0 0; padding-top: 0.75rem; border-top: 1px solid #262928; color: #9c9e96; font-size: 0.81rem; line-height: 1.55; overflow-wrap: anywhere; }
.wiki-meta-line { color: #b5b5ac; font-size: 0.82rem; margin-bottom: 0.85rem; }

.wiki-minion-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(18.5rem, 100%), 1fr)); gap: 0.95rem; }
.wiki-minion-card { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; padding: 1.05rem 1.1rem; border: 1px solid #34332d; border-radius: var(--radius-lg); background: #141719; overflow-wrap: anywhere; }
.wiki-minion-card:hover { border-color: #726248; }
.wiki-minion-card-head { display: flex; align-items: center; gap: 0.75rem; min-width: 0; }
.wiki-minion-icon { flex: none; width: 36px; height: 36px; border-radius: var(--radius-sm); border: 1px solid #49402f; background: #0b0d0e; object-fit: cover; }
.wiki-minion-card-title { min-width: 0; }
.wiki-minion-card-title h3 { margin: 0; font-size: 1.15rem; line-height: 1.25; }
.wiki-minion-card-title h3 a { color: #f5eddb; text-decoration: none; }
.wiki-minion-card-title h3 a:hover { color: #ead099; text-decoration: underline; }
.wiki-minion-role { margin: 0.15rem 0 0; color: #a8aba4; font-size: 0.8rem; }

.wiki-minion-meta { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; margin: 0; padding: 0.65rem 0; border-top: 1px solid #2a2c2b; border-bottom: 1px solid #2a2c2b; }
.wiki-minion-meta > div { min-width: 0; }
.wiki-minion-meta dt { color: #8d9088; font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.06em; }
.wiki-minion-meta dd { margin: 0.18rem 0 0; color: #f3e6c8; font-size: 0.8rem; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }

.wiki-minion-badges { display: flex; flex-wrap: wrap; gap: 0.35rem; align-items: center; }
.wiki-badge, .wiki-tag { display: inline-flex; align-items: center; max-width: 100%; padding: 0.18rem 0.5rem; border: 1px solid #454642; border-radius: var(--radius-sm); background: #181b1d; color: #c4c4ba; font-size: 0.73rem; line-height: 1.3; overflow-wrap: anywhere; }
.wiki-badge-ok { border-color: #4f6b55; background: #142019; color: #aed6b3; }
.wiki-badge-warn { border-color: #7c5e36; background: #201911; color: #e6ba7d; }
.wiki-badge-str { border-color: #7c403c; background: #211414; color: #ebb1aa; }
.wiki-badge-dex { border-color: #3f6d4c; background: #132018; color: #a7d9b3; }
.wiki-badge-int { border-color: #3d5d84; background: #131c28; color: #aac9ec; }
.wiki-badge-undead { border-color: #43727d; background: #122024; color: #aadce6; font-weight: 600; }
.wiki-badge-not-undead { border-color: #55585c; background: #1b1d1f; color: #c9ccc4; font-weight: 600; }
.wiki-muster-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem 0.65rem; margin-top: 1rem; padding: 0.7rem 0.95rem; border: 1px solid #393630; border-radius: var(--radius-sm); background: #131618; font-size: 0.85rem; line-height: 1.5; color: #c8c5ba; }
.wiki-muster-legend-badges { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; flex: none; }
.wiki-muster-legend p { margin: 0; flex: 1 1 18rem; min-width: 0; overflow-wrap: anywhere; }
.wiki-muster-legend strong { color: #f3e6c8; }
.wiki-tag { border-color: #36393b; background: #121517; color: #9fa39b; text-transform: lowercase; }
.wiki-support-summary { margin: 0; color: #c8c5ba; font-size: 0.84rem; line-height: 1.5; }
.wiki-sibling-group { margin-top: 1.1rem; }
.wiki-inline-icon { flex: none; width: 24px; height: 24px; border-radius: 4px; border: 1px solid #49402f; background: #0b0d0e; object-fit: cover; }
.wiki-entity-link { display: inline-flex; align-items: center; gap: 0.5rem; }
.wiki-chip-list { list-style: none; margin: 0.75rem 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 0.5rem; }
.wiki-chip-list li { display: inline-flex; align-items: center; gap: 0.45rem; max-width: 100%; padding: 0.3rem 0.55rem; border: 1px solid #35342f; border-radius: var(--radius-sm); background: #121517; font-size: 0.82rem; }
.wiki-muted-note { color: #94978f; font-size: 0.78rem; }

.wiki-detail-hero { padding: 1.25rem 1.45rem; border: 1px solid #49402f; border-radius: var(--radius-lg); background: #111416; }
@media (max-width: 520px) {
  .wiki-detail-hero { padding: 1rem 0.95rem; }
}
.wiki-detail-head { display: flex; align-items: center; gap: 1rem; margin-bottom: 0.85rem; }
.wiki-detail-icon { flex: none; width: 56px; height: 56px; border-radius: var(--radius-sm); border: 1px solid #65553c; background: #0b0d0e; object-fit: cover; }
.wiki-detail-title { min-width: 0; }
.wiki-detail-title h1 { margin: 0.15rem 0 0.25rem; font-size: clamp(1.75rem, 3.6vw, 2.5rem); line-height: 1.1; overflow-wrap: anywhere; }
.wiki-detail-role { margin: 0; color: #d6c39a; font-size: 0.92rem; font-variant-numeric: tabular-nums; }
.wiki-tip { margin: 0.95rem 0 0; padding: 0.7rem 0.9rem; border-left: 2px solid #cba76d; background: #171612; color: #e2d5b7; font-size: 0.88rem; line-height: 1.55; }

.wiki-dl { margin: 0; display: grid; gap: 0.75rem; }
.wiki-dl-grid { grid-template-columns: repeat(auto-fit, minmax(min(17rem, 100%), 1fr)); gap: 0.85rem 1.2rem; }
.wiki-dl > div { min-width: 0; padding: 0.65rem 0.8rem; border: 1px solid #2b2d2c; border-radius: var(--radius-sm); background: #141719; }
.wiki-dl dt { color: #cba76d; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.wiki-dl dd { margin: 0.28rem 0 0; color: #e2ddd0; font-size: 0.86rem; line-height: 1.5; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }

.wiki-callout { margin: 0.6rem 0 1rem; padding: 0.75rem 0.95rem; border: 1px solid #49402f; border-radius: var(--radius-sm); background: #161511; color: #e4d8bd; font-size: 0.88rem; line-height: 1.55; overflow-wrap: anywhere; }
.wiki-callout-warn { border-color: #7c5e36; background: #1d1710; color: #eed0a4; }

.wiki-spirit-blocks { display: grid; gap: 0.75rem; margin-bottom: 1.15rem; }
.table-wrap { width: 100%; max-width: 100%; overflow-x: auto; border: 1px solid #2d2f2e; border-radius: var(--radius-sm); background: #0e1012; }
.wiki-table { width: 100%; border-collapse: collapse; font-size: 0.83rem; font-variant-numeric: tabular-nums; }
.wiki-table th, .wiki-table td { padding: 0.5rem 0.65rem; text-align: left; border-bottom: 1px solid #252827; vertical-align: top; }
.wiki-table thead th { background: #171a1c; color: #d6c39a; font-weight: 600; white-space: nowrap; }
.wiki-table tbody tr:last-child th, .wiki-table tbody tr:last-child td { border-bottom: 0; }
.wiki-table tbody th { color: #f3ece0; font-weight: 600; white-space: nowrap; }
.wiki-table tbody td { color: #d0ccc0; }
.wiki-table-wrap-cells tbody th { min-width: 9rem; white-space: normal; overflow-wrap: anywhere; }
.wiki-table-wrap-cells td { min-width: 8rem; overflow-wrap: anywhere; }
.wiki-muted { color: #94978f; font-size: 0.92em; }
.wiki-hash { overflow-wrap: anywhere; word-break: break-all; }
.wiki-code { max-width: 100%; max-height: 28rem; margin: 0 0 1rem; padding: 0.8rem 0.95rem; overflow: auto; border: 1px solid #2d2f2e; border-radius: var(--radius-sm); background: #0e1012; color: #d8cfa8; font-size: 0.78rem; line-height: 1.5; white-space: pre; }
.wiki-code code { padding: 0; background: none; font-size: inherit; color: inherit; }
.wiki-code:focus-visible { outline: 2px solid #8b734b; outline-offset: 2px; }
.wiki-spirit-table th, .wiki-spirit-table td { text-align: center; white-space: nowrap; }
.wiki-spirit-table tbody th, .wiki-spirit-table thead th:first-child { text-align: left; }

.wiki-subgrid { margin-top: 1rem; }
.wiki-kv-card { min-width: 0; }
.wiki-kv-card h3 { margin-top: 0.25rem; }

.wiki-details { margin-top: 1rem; border: 1px solid #35342f; border-radius: var(--radius-sm); background: #141719; }
.wiki-details > summary { padding: 0.7rem 0.95rem; color: #dec590; font-size: 0.85rem; font-weight: 600; cursor: pointer; }
.wiki-details[open] > summary { border-bottom: 1px solid #2d2f2e; }
.wiki-details > .table-wrap { border: 0; border-radius: 0; }
.wiki-details > .wiki-list { padding: 0.75rem 1.2rem 0.9rem 2rem; }

.wiki-support-tier + .wiki-support-tier { margin-top: 1.15rem; }
.wiki-recs-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr)); gap: 0.8rem; }
.wiki-recs-tier { padding: 0.85rem 0.95rem; border: 1px solid #2d2f2e; border-radius: var(--radius-sm); background: #141719; min-width: 0; }
.wiki-recs-tier h4 { margin: 0 0 0.55rem; }
.wiki-recs-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
.wiki-recs-list li { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; font-size: 0.83rem; color: #e2ddd0; }

.wiki-split-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(19rem, 100%), 1fr)); gap: 1rem; margin-top: 1rem; }
.wiki-list { margin: 0; padding-left: 1.2rem; display: grid; gap: 0.45rem; color: #c4c2b8; font-size: 0.86rem; line-height: 1.55; overflow-wrap: anywhere; }
.wiki-compact-list { font-size: 0.82rem; }
.wiki-source-meta { display: block; color: #8f928a; font-size: 0.76rem; }

.wiki-footer { display: flex; flex-wrap: wrap; gap: 0.45rem; padding: 1.25rem 0 3.25rem; border-top: 1px solid #2c2b27; color: #858881; font-size: 0.78rem; }
.wiki-footer a { color: #c7b58d; }
.wiki-footer a:hover { color: #ead099; }
`
}

export function renderWikiSite({
  siteUrl = null,
  minionsPath = DEFAULT_MINIONS_PATH,
  referencesPath = DEFAULT_REFERENCES_PATH,
  upstreamLockPath = DEFAULT_UPSTREAM_LOCK_PATH,
  wrongNumberTemplatePath = DEFAULT_WRONG_NUMBER_TEMPLATE_PATH,
} = {}) {
  const normalizedSiteUrl = normalizeSitemapSiteUrl(siteUrl)
  const model = buildWikiModel({ minionsPath, referencesPath, upstreamLockPath, wrongNumberTemplatePath })
  const files = new Map()
  files.set('wiki/wiki.css', renderWikiCss())
  files.set('wiki/index.html', renderWikiHubPage(model, normalizedSiteUrl))
  files.set('wiki/guide/index.html', renderGuidePage(model, normalizedSiteUrl))
  files.set('wiki/minions/index.html', renderMinionsIndexPage(model, normalizedSiteUrl))
  for (const entry of model.skills) {
    files.set(`wiki/minions/${entry.id}/index.html`, renderMinionPage(entry, model, normalizedSiteUrl))
  }
  files.set('wiki/supports/index.html', renderSupportsIndexPage(model, normalizedSiteUrl))
  for (const entry of model.supports) {
    files.set(`wiki/supports/${entry.slug}/index.html`, renderSupportPage(entry, model, normalizedSiteUrl))
  }
  files.set('wiki/developers/index.html', renderDevelopersPage(model, normalizedSiteUrl))
  // Emit sitemap.xml only when a public siteUrl is configured so <loc> entries always carry absolute URLs per sitemaps.org.
  if (normalizedSiteUrl) {
    files.set('sitemap.xml', renderSitemapXml(model, normalizedSiteUrl))
  }
  return { files, model }
}

export function writeWikiSite(outDir, options = {}) {
  const { files, model } = renderWikiSite(options)
  for (const [relPath, content] of files) {
    const absPath = join(outDir, relPath)
    mkdirSync(dirname(absPath), { recursive: true })
    writeFileSync(absPath, content, 'utf8')
  }
  if (!files.has('sitemap.xml')) {
    rmSync(join(outDir, 'sitemap.xml'), { force: true })
  }
  return { files, model }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const outDir = fileURLToPath(new URL('./dist/', import.meta.url))
  const { files } = writeWikiSite(outDir)
  console.log(`Generated ${files.size} static wiki files into ${outDir}`)
}
