// Build-time static wiki generator for Summoner of Exile.
// Reads directly from loadResolvedMinionCatalog() and the shared calculator modules
// with zero hand-copied numbers and zero runtime JavaScript dependencies.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { DEFAULT_MINIONS_PATH, DEFAULT_REFERENCES_PATH, loadResolvedMinionCatalog } from './load-catalog.mjs'
import { extractMarkdownHeadingSlugs } from './src/catalog-overlay.ts'
import { gameIcons } from './src/icons.ts'
import { REPO_URL } from './src/issue-link.ts'
import {
  actorLevel,
  allyLife,
  calculateArmyCapacityByUnit,
  calculateArmyHits,
  firingUptimeScope,
  fullyBrokenArmourDurationSeconds,
  fullyBrokenArmourPhysicalDamageTakenIncrease,
  hasNativeEsProfile,
  hasNativeLightningHit,
  hasNoModeledHits,
  isSpellProfile,
  maxEffectiveGemLevel,
  minionActionTiming,
  minionImpactRadius,
  nativeEsLifeFraction,
  nativeEsShieldFraction,
  poisonBaseDuration,
  poisonDamagePerSecond,
  poisonMaxStacks,
  ravenousSwarmArmourBreakOnHit,
  shockDamageTaken,
  spectreSpellMultiplier,
  supportValues,
} from './src/minion-budget.ts'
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
  attributeShortLabels,
  isUndeadMinion,
  reservationPassives,
  supportGemLevels,
  usesUncutSkillGem,
} from './src/minion-planning.ts'
import { getRecommendedSupportsForSkill, recommendedSupportsData } from './src/recommended-supports.ts'
import { publicDefaultBudget } from './src/share-url.ts'

const BRAND = 'Summoner of Exile'
const ISSUES_CHOOSE_URL = `${REPO_URL}/issues/new/choose`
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
    description: 'Modeled Bind Spectre species using pinned 1.0.0 actor tables with 1.0 spell or attack scaling estimates and species Spirit defaults.',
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

export function buildWikiModel({
  minionsPath = DEFAULT_MINIONS_PATH,
  referencesPath = DEFAULT_REFERENCES_PATH,
} = {}) {
  const catalog = loadResolvedMinionCatalog({ minionsPath, referencesPath })
  const rawMinions = parseYaml(readFileSync(minionsPath, 'utf8'))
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

  return {
    patch: planning.source.game_patch,
    commit: planning.source.commit,
    shortCommit: planning.source.commit.slice(0, 8),
    checkedOn: catalog.checked_on,
    supportCount: planning.supports.length,
    supportFamilyCount: new Set(planning.supports.map(s => s.family)).size,
    skills,
    categories,
    catalog,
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
    { href: '/wiki/minions/', label: 'Minions', key: 'minions' },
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
        <a href="/wiki/minions/">Minions</a>
        <span aria-hidden="true">·</span>
        <a href="${escapeHtml(REFERENCES_URL)}" target="_blank" rel="noopener noreferrer">References</a>
        <span aria-hidden="true">·</span>
        <a href="${escapeHtml(REPO_URL)}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <span aria-hidden="true">·</span>
        <a href="${escapeHtml(ISSUES_CHOOSE_URL)}" target="_blank" rel="noopener noreferrer">Report a problem</a>
      </footer>
    </div>
  </body>
</html>
`
}

function renderWikiHubPage(model, siteUrl) {
  const categoryCounts = model.categories.map(cat => `${cat.minions.length} ${cat.title.toLowerCase()}`).join(', ')
  const bodyHtml = `
      <section class="wiki-hero">
        <p class="wiki-eyebrow">Data-driven PoE2 ${escapeHtml(model.patch)} reference</p>
        <h1>Summoner of Exile Wiki</h1>
        <p class="wiki-lede">Static reference pages generated directly at build time from the exact calculator catalog and pinned PoE2 ${escapeHtml(model.patch)} game data. Every Spirit table, actor stat, legal support list, and scoring rule stays synchronized with the optimizer with zero hand-copied numbers.</p>
        <div class="wiki-hero-actions">
          <a class="wiki-btn wiki-btn-primary" href="/wiki/minions/">Browse all ${model.skills.length} minions</a>
          <a class="wiki-btn" href="/">Open Spirit calculator</a>
        </div>
      </section>

      <section class="wiki-hub-grid" aria-label="Wiki sections">
        <article class="wiki-card">
          <p class="wiki-eyebrow">Live now · ${model.skills.length} pages</p>
          <h2><a href="/wiki/minions/">Minions, Companions and Spectres</a></h2>
          <p>Dedicated pages covering ${escapeHtml(categoryCounts)}. Includes Lv 1–40 Spirit tables, actor Life and ES scaling, damage delivery, legal modeled supports, official in-game recommended supports, and honest calculator coverage.</p>
          <p class="wiki-card-link"><a href="/wiki/minions/">Explore the Minions index →</a></p>
        </article>

        <article class="wiki-card wiki-card-muted">
          <p class="wiki-eyebrow">Coming next · ${model.supportCount} supports across ${model.supportFamilyCount} families</p>
          <h2>Support Gems</h2>
          <p>Dedicated support gem pages are queued next in the wiki roadmap. In the meantime, every minion page lists all legal modeled supports by tier and attribute alongside PoE2's official Tier 1–5 in-game recommendations.</p>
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
    description: `Data-driven Path of Exile 2 (${model.patch}) minion wiki generated from the Summoner of Exile calculator catalog. Browse Lv 1-40 Spirit costs, base stats, legal supports, and scoring coverage.`,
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
        <article class="wiki-minion-card">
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
            <span class="${badgeClass}">${escapeHtml(entry.spirit.provenanceLabel)}</span>
            ${packMeta ? `<span class="wiki-badge">${packMeta}</span>` : ''}
          </div>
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
              return `
                <tr data-legal-support="${escapeHtml(support.name)}">
                  <th scope="row">${escapeHtml(support.name)}</th>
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
                  <span>${escapeHtml(item.name)}</span>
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
          <span class="${provenanceClass}" data-provenance-badge>${escapeHtml(entry.spirit.provenanceLabel)}</span>
          ${tagsHtml}
        </div>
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
    '/wiki/minions/',
    ...model.skills.map(entry => entry.href),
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

.wiki-hub-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr)); gap: 1.1rem; margin-top: 1.8rem; }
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

.wiki-section { margin-top: 2rem; padding: 1.4rem 1.5rem; border: 1px solid #393630; border-radius: var(--radius-lg); background: #111416; min-width: 0; }
@media (max-width: 520px) {
  .wiki-section { padding: 1.1rem 0.95rem; }
}
.wiki-section-head { margin-bottom: 1rem; }
.wiki-section h2 { font-size: clamp(1.35rem, 2.5vw, 1.7rem); margin-bottom: 0.45rem; }
.wiki-section h3 { font-size: 1.1rem; margin: 1.25rem 0 0.65rem; color: #eae4d7; }
.wiki-section h4 { font-size: 0.95rem; margin: 1rem 0 0.5rem; color: #d6c39a; font-family: Inter, ui-sans-serif, system-ui, sans-serif; font-weight: 600; }
.wiki-section-desc, .wiki-note { color: #a8aba4; font-size: 0.88rem; line-height: 1.58; margin-bottom: 0.85rem; overflow-wrap: anywhere; }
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
.wiki-tag { border-color: #36393b; background: #121517; color: #9fa39b; text-transform: lowercase; }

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
} = {}) {
  const normalizedSiteUrl = normalizeSitemapSiteUrl(siteUrl)
  const model = buildWikiModel({ minionsPath, referencesPath })
  const files = new Map()
  files.set('wiki/wiki.css', renderWikiCss())
  files.set('wiki/index.html', renderWikiHubPage(model, normalizedSiteUrl))
  files.set('wiki/minions/index.html', renderMinionsIndexPage(model, normalizedSiteUrl))
  for (const entry of model.skills) {
    files.set(`wiki/minions/${entry.id}/index.html`, renderMinionPage(entry, model, normalizedSiteUrl))
  }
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
