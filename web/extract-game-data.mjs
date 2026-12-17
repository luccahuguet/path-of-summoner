#!/usr/bin/env node
// Local, on-demand PoE2 .datc64 extractor and PoB2 parity verifier.
// Reads only the required PoE2 game tables via pathofexile-dat + pinned poe-tool-dev/dat-schema,
// caches downloaded CDN bundles under the OS temp directory (never inside the repository),
// and emits compact derived numbers with per-number provenance { value, patch, table, row, column }
// strictly for Summoner of Exile's modeled minions, Spectres, and support gems.
// Never imported in web/src/* and never run during npm test, npm run build, or CI.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BUNDLES_DIR, FileLoader, toCdnUrl } from 'pathofexile-dat/bundles.js'
import { getHeaderLength, readColumn, readDatFile } from 'pathofexile-dat/dat.js'
import { createFetcher as createPobFetcher, DEFAULT_CACHE_DIR as DEFAULT_POB_CACHE_DIR } from './diff-pob-data.mjs'

const WEB_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(WEB_DIR, '..')
export const INSTALLED_EXTRACTOR_VERSION = JSON.parse(
  readFileSync(resolve(WEB_DIR, 'node_modules/pathofexile-dat/package.json'), 'utf8'),
).version

export const DEFAULT_LOCK_PATH = resolve(REPO_ROOT, 'data/upstream.lock.json')
export const DEFAULT_CACHE_DIR = join(tmpdir(), 'pos-game-data-cache')
export const DEFAULT_RECOMMENDED_SUPPORTS_PATCH = '1.0.0.2'
export const RECOMMENDED_SUPPORTS_TABLES = ['BaseItemTypes', 'SkillGems', 'SkillGemSupports']
export const POE2_VALID_FOR_MASK = 2
export const MAX_ENGRAVING_LEVEL = 20
export const MAX_GEM_LEVEL = 40

const SHA1_HEX = /^[0-9a-f]{40}$/
const SHA256_HEX = /^[0-9a-f]{64}$/
const PATCH_VER = /^\d+\.\d+\.\d+(?:\.\d+)*$/

// Only these PoE2 .datc64 tables are ever read from the CDN or local Steam install.
export const REQUIRED_TABLES = [
  'BaseItemTypes',
  'SkillGems',
  'GemEffects',
  'GrantedEffects',
  'GrantedEffectsPerLevel',
  'GrantedEffectStatSets',
  'GrantedEffectStatSetsPerLevel',
  'GrantedEffectQualityStats',
  'EffectivenessCostConstants',
  'ActiveSkills',
  'MonsterVarieties',
  'MonsterTypes',
  'Stats',
]

// Curated registry of Summoner of Exile's modeled entities only.
export const MODELED_ACTIVE_SKILLS = [
  { id: 'sniper', name: 'Skeletal Sniper', grantedEffectId: 'SummonSkeletalSnipersPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalSniper', pobSkillFile: 'src/Data/Skills/act_int.lua' },
  { id: 'warrior', name: 'Skeletal Warrior', grantedEffectId: 'SummonSkeletalWarriorsPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalWarriorWeaponSkill', pobSkillFile: 'src/Data/Skills/act_int.lua', grantedBy: 'sceptre' },
  { id: 'frost-mage', name: 'Skeletal Frost Mage', grantedEffectId: 'SummonSkeletalFrostMagesPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalFrostMage', pobSkillFile: 'src/Data/Skills/act_int.lua' },
  { id: 'storm-mage', name: 'Skeletal Storm Mage', grantedEffectId: 'SummonSkeletalStormMagesPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalStormMage', pobSkillFile: 'src/Data/Skills/act_int.lua' },
  { id: 'arsonist', name: 'Skeletal Arsonist', grantedEffectId: 'SummonSkeletalArsonistsPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalArsonist', pobSkillFile: 'src/Data/Skills/act_int.lua' },
  { id: 'reaver', name: 'Skeletal Reaver', grantedEffectId: 'SummonSkeletalReaversPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalReaver', pobSkillFile: 'src/Data/Skills/act_int.lua' },
  { id: 'brute', name: 'Skeletal Brute', grantedEffectId: 'SummonSkeletalBrutesPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalBrute', pobSkillFile: 'src/Data/Skills/act_int.lua' },
  { id: 'cleric', name: 'Skeletal Cleric', grantedEffectId: 'SummonSkeletalClericsPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalCleric', pobSkillFile: 'src/Data/Skills/act_int.lua' },
  { id: 'hound', name: 'Infernal Hound', grantedEffectId: 'SummonInfernalHoundPlayer', gemId: 'Metadata/Items/Gem/SkillGemAscendancySummonInfernalHound', pobSkillFile: 'src/Data/Skills/other.lua', grantedBy: 'ascendancy' },
  { id: 'wolf-pack', name: 'Wolf Pack', grantedEffectId: 'WolfPackPlayer', gemId: 'Metadata/Items/Gems/SkillGemWolfPack', pobSkillFile: 'src/Data/Skills/act_str.lua' },
  { id: 'rhoa-companion', name: 'Rhoa Companion', grantedEffectId: 'RhoaMountPlayer', gemId: 'Metadata/Items/Gems/SkillGemRhoaMount', pobSkillFile: 'src/Data/Skills/act_dex.lua' },
  { id: 'ravenous-swarm', name: 'Ravenous Swarm', grantedEffectId: 'RavenousSwarmPlayer', gemId: 'Metadata/Items/Gem/SkillGemRavenousSwarm', pobSkillFile: 'src/Data/Skills/act_int.lua' },
  { id: 'bind-spectre', name: 'Bind Spectre', grantedEffectId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', pobSkillFile: 'src/Data/Skills/act_int.lua' },
]

export const MODELED_ACTORS = [
  { id: 'sniper', name: 'Skeletal Sniper', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Skeletons/PlayerSummoned/SkeletonArcherPlayerSummoned', pobKey: 'RaisedSkeletonSniper', pobFile: 'src/Data/Minions.lua' },
  { id: 'warrior', name: 'Skeletal Warrior', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Skeletons/PlayerSummoned/SkeletonWarriorPlayerSummoned', pobKey: 'RaisedSkeletonWarriors', pobFile: 'src/Data/Minions.lua' },
  { id: 'frost-mage', name: 'Skeletal Frost Mage', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Skeletons/PlayerSummoned/SkeletonFrostMagePlayerSummoned', pobKey: 'RaisedSkeletonFrostMage', pobFile: 'src/Data/Minions.lua' },
  { id: 'storm-mage', name: 'Skeletal Storm Mage', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Skeletons/PlayerSummoned/SkeletonStormMagePlayerSummoned_', pobKey: 'RaisedSkeletonStormMage', pobFile: 'src/Data/Minions.lua' },
  { id: 'arsonist', name: 'Skeletal Arsonist', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Skeletons/PlayerSummoned/SkeletonArsonistPlayerSummoned', pobKey: 'RaisedSkeletonArsonist', pobFile: 'src/Data/Minions.lua' },
  { id: 'reaver', name: 'Skeletal Reaver', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Skeletons/PlayerSummoned/SkeletonReaverPlayerSummoned', pobKey: 'RaisedSkeletonReaver', pobFile: 'src/Data/Minions.lua' },
  { id: 'brute', name: 'Skeletal Brute', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Skeletons/PlayerSummoned/SkeletonBrutePlayerSummoned_', pobKey: 'RaisedSkeletonBrute', pobFile: 'src/Data/Minions.lua' },
  { id: 'cleric', name: 'Skeletal Cleric', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Skeletons/PlayerSummoned/SkeletonClericPlayerSummoned_', pobKey: 'RaisedSkeletonCleric', pobFile: 'src/Data/Minions.lua' },
  { id: 'hound', name: 'Infernal Hound', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Hellhound/HellhoundPlayerSummoned', pobKey: 'SummonedHellhound', pobFile: 'src/Data/Minions.lua' },
  { id: 'wolf-pack', name: 'Wolf Pack', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Wolves/WolfCompanionPlayerSummoned', pobKey: 'WolfMinion', pobFile: 'src/Data/Minions.lua' },
  { id: 'rhoa-companion', name: 'Rhoa Companion', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/RhoaPlayerSummoned/RhoaPlayerSummoned', pobKey: 'SummonedRhoa', pobFile: 'src/Data/Minions.lua' },
  { id: 'ravenous-swarm', name: 'Ravenous Swarm', kind: 'minion', monsterVarietyId: 'Metadata/Monsters/Daemon/RavenousSwarmPlayer/RavenousSwarmPlayerSummoned', pobKey: 'RavenousSwarm', pobFile: 'src/Data/Minions.lua' },
  { id: 'frost-wraith', name: 'Frost Wraith', kind: 'spectre', monsterVarietyId: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre', pobKey: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre', pobFile: 'src/Data/Spectres.lua' },
  { id: 'lightning-wraith', name: 'Lightning Wraith', kind: 'spectre', monsterVarietyId: 'Metadata/Monsters/Wraith/WraithSpookyLightningSpectre', pobKey: 'Metadata/Monsters/Wraith/WraithSpookyLightningSpectre', pobFile: 'src/Data/Spectres.lua' },
  { id: 'vaal-guard', name: 'Vaal Guard', kind: 'spectre', monsterVarietyId: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving', pobKey: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving', pobFile: 'src/Data/Spectres.lua' },
  { id: 'gargantuan-wasp', name: 'Gargantuan Wasp', kind: 'spectre', monsterVarietyId: 'Metadata/Monsters/PlagueBringer/TwilightOrderPlagueBringer', pobKey: 'Metadata/Monsters/PlagueBringer/TwilightOrderPlagueBringer', pobFile: 'src/Data/Spectres.lua' },
  { id: 'plague-harvester', name: 'Plague Harvester', kind: 'spectre', monsterVarietyId: 'Metadata/Monsters/PlagueBringer/PlagueBringer', pobKey: 'Metadata/Monsters/PlagueBringer/PlagueBringer', pobFile: 'src/Data/Spectres.lua' },
  { id: 'powered-zealot', name: 'Powered Zealot', kind: 'spectre', monsterVarietyId: 'Metadata/Monsters/VaalMonsters/Zealots/VaalZealotSpearLightning', pobKey: 'Metadata/Monsters/VaalMonsters/Zealots/VaalZealotSpearLightning', pobFile: 'src/Data/Spectres.lua' },
  { id: 'unearthed-runecaster', name: 'Unearthed Runecaster', kind: 'spectre', monsterVarietyId: 'Metadata/Monsters/LeagueExpeditionNew/MercurialArmour/MercurialArmourCaster', pobKey: 'Metadata/Monsters/LeagueExpeditionNew/MercurialArmour/MercurialArmourCaster', pobFile: 'src/Data/Spectres.lua' },
  { id: 'faridun-impaler', name: 'Faridun Impaler', kind: 'spectre', monsterVarietyId: 'Metadata/Monsters/Mutewind/MutewindWomanSpearCorrodedEliteSpectre_', pobKey: 'Metadata/Monsters/Mutewind/MutewindWomanSpearCorrodedEliteSpectre_', pobFile: 'src/Data/Spectres.lua' },
  { id: 'forgotten-stag', name: 'Forgotten Stag', kind: 'spectre', monsterVarietyId: 'Metadata/Monsters/FallenGods/FallenStag', pobKey: 'Metadata/Monsters/LeagueRitual/DryadFaction/DruidicFallenStag', pobFile: 'src/Data/Spectres.lua' },
]

export const MODELED_MINION_SKILLS = [
  { id: 'MinionMeleeBow', owner: 'sniper', pobSkillFile: 'src/Data/Skills/minion.lua' },
  { id: 'MinionMeleeStep', owner: 'warrior/reaver/brute', pobSkillFile: 'src/Data/Skills/minion.lua' },
  { id: 'MinionMelee', owner: 'hound/rhoa-companion', pobSkillFile: 'src/Data/Skills/minion.lua' },
  { id: 'FrostBoltSkeletonMageMinion', owner: 'frost-mage', pobSkillFile: 'src/Data/Skills/minion.lua' },
  { id: 'ArcSkeletonMageMinion', owner: 'storm-mage', pobSkillFile: 'src/Data/Skills/minion.lua' },
  { id: 'FireBombSkeletonMinion', owner: 'arsonist', pobSkillFile: 'src/Data/Skills/minion.lua' },
  { id: 'HealSkeletonClericMinion', owner: 'cleric', pobSkillFile: 'src/Data/Skills/minion.lua' },
  { id: 'MeleeAtAnimationSpeedWolfCompanion', owner: 'wolf-pack', pobSkillFile: 'src/Data/Skills/minion.lua' },
  { id: 'RavenousSwarmAttack', owner: 'ravenous-swarm', pobSkillFile: 'src/Data/Skills/minion.lua' },
  { id: 'SpookyWraithProjectileExplosionCold', owner: 'frost-wraith', pobSkillFile: 'src/Data/Skills/spectre.lua' },
  { id: 'SpookyGhostLightningBounce', owner: 'lightning-wraith', pobSkillFile: 'src/Data/Skills/spectre.lua' },
  { id: 'MMSVaalGuardGrenade', owner: 'vaal-guard', pobSkillFile: 'src/Data/Skills/spectre.lua' },
  { id: 'VaalZealotLightningSpark', owner: 'powered-zealot', pobSkillFile: 'src/Data/Skills/spectre.lua' },
  { id: 'MPSMercurialCasterEnrage', owner: 'unearthed-runecaster', pobSkillFile: 'src/Data/Skills/spectre.lua' },
  { id: 'MeleeAtAnimationSpeedComboTEMP', owner: 'faridun-impaler', pobSkillFile: 'src/Data/Skills/spectre.lua' },
]

export const MODELED_SUPPORTS = [
  { name: 'Heavy Swing', grantedEffectId: 'SupportMeleePhysicalDamagePlayer', gemId: 'Metadata/Items/Gems/SupportGemHeavySwing', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Heft', grantedEffectId: 'SupportHeftPlayer', gemId: 'Metadata/Items/Gem/SupportGemHeft', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Brutality I', grantedEffectId: 'SupportBrutalityPlayer', gemId: 'Metadata/Items/Gems/SupportGemBrutality', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Brutality II', grantedEffectId: 'SupportBrutalityPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemBrutalityTwo', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Cold Attunement', grantedEffectId: 'SupportAddedColdDamagePlayer', gemId: 'Metadata/Items/Gems/SupportGemColdInfusion', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Lightning Attunement', grantedEffectId: 'SupportAddedLightningDamagePlayer', gemId: 'Metadata/Items/Gems/SupportGemLightningInfusion', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Fire Attunement', grantedEffectId: 'SupportAddedFireDamagePlayer', gemId: 'Metadata/Items/Gems/SupportGemFireInfusion', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Rapid Casting I', grantedEffectId: 'SupportRapidCastingPlayer', gemId: 'Metadata/Items/Gems/SupportGemArcaneTempo', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Rapid Casting II', grantedEffectId: 'SupportRapidCastingPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemArcaneTempoTwo', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Controlled Destruction', grantedEffectId: 'SupportControlledDestructionPlayer', gemId: 'Metadata/Items/Gems/SupportGemControlledDestruction', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Multishot I', grantedEffectId: 'SupportMultishotPlayer', gemId: 'Metadata/Items/Gems/SupportGemScattershot', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Multishot II', grantedEffectId: 'SupportMultishotPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemScattershotTwo', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Elemental Armament I', grantedEffectId: 'SupportElementalArmamentPlayer', gemId: 'Metadata/Items/Gems/SupportGemPrimalArmament', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Elemental Armament II', grantedEffectId: 'SupportElementalArmamentPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemPrimalArmamentTwo', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Elemental Penetration', grantedEffectId: 'SupportElementalPenetrationPlayer', gemId: 'Metadata/Items/Gems/SupportGemElementalPenetration', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Meat Shield I', grantedEffectId: 'SupportMeatShieldPlayer', gemId: 'Metadata/Items/Gems/SupportGemMeatShield', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Meat Shield II', grantedEffectId: 'SupportMeatShieldPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemMeatShieldTwo', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Feeding Frenzy I', grantedEffectId: 'SupportFeedingFrenzyPlayer', gemId: 'Metadata/Items/Gems/SupportGemFeedingFrenzy', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Feeding Frenzy II', grantedEffectId: 'SupportFeedingFrenzyPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemFeedingFrenzyTwo', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Deep Freeze', grantedEffectId: 'SupportLastingFrostPlayer', gemId: 'Metadata/Items/Gems/SupportGemDeepFreeze', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Pierce I', grantedEffectId: 'SupportPiercePlayer', gemId: 'Metadata/Items/Gems/SupportGemPierce', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Pierce II', grantedEffectId: 'SupportPiercePlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemPierceTwo', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Elemental Army', grantedEffectId: 'SupportElementalArmyPlayer', gemId: 'Metadata/Items/Gems/SupportGemElementalArmy', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Last Gasp', grantedEffectId: 'SupportLastGaspPlayer', gemId: 'Metadata/Items/Gem/SupportGemLastGasp', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Maim', grantedEffectId: 'SupportMaimPlayer', gemId: 'Metadata/Items/Gems/SupportGemMaim', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Magnified Area I', grantedEffectId: 'SupportMagnifiedAreaPlayer', gemId: 'Metadata/Items/Gems/SupportGemMagnifiedEffect', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Magnified Area II', grantedEffectId: 'SupportMagnifiedAreaPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemMagnifiedEffectTwo', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Muster', grantedEffectId: 'SupportMusterPlayer', gemId: 'Metadata/Items/Gem/SupportGemMuster', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Loyalty', grantedEffectId: 'SupportLoyaltyPlayer', gemId: 'Metadata/Items/Gem/SupportGemLoyalty', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
  { name: 'Rage I', grantedEffectId: 'SupportRagePlayer', gemId: 'Metadata/Items/Gems/SupportGemRage', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Rage II', grantedEffectId: 'SupportRagePlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemRageTwo', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Rapid Attacks I', grantedEffectId: 'SupportRapidAttacksPlayer', gemId: 'Metadata/Items/Gems/SupportGemMartialTempo', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Rapid Attacks II', grantedEffectId: 'SupportRapidAttacksPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemMartialTempoTwo', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Corrosion', grantedEffectId: 'SupportCorrosionPlayer', gemId: 'Metadata/Items/Gems/SupportGemCorrosion', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Escalating Poison', grantedEffectId: 'SupportEscalatingPoisonPlayer', gemId: 'Metadata/Items/Gems/SupportGemComorbidity', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Deadly Poison I', grantedEffectId: 'SupportDeadlyPoisonPlayer', gemId: 'Metadata/Items/Gems/SupportGemDeadlyPoison', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Deadly Poison II', grantedEffectId: 'SupportDeadlyPoisonPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemDeadlyPoisonTwo', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Swift Affliction I', grantedEffectId: 'SupportSwiftAfflictionPlayer', gemId: 'Metadata/Items/Gem/SupportGemSwiftAffliction', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Swift Affliction II', grantedEffectId: 'SupportSwiftAfflictionPlayerTwo', gemId: 'Metadata/Items/Gem/SupportGemSwiftAfflictionTwo', pobSkillFile: 'src/Data/Skills/sup_dex.lua' },
  { name: 'Armour Demolisher I', grantedEffectId: 'SupportArmourDemolisherPlayer', gemId: 'Metadata/Items/Gems/SupportGemDemolisher', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Armour Demolisher II', grantedEffectId: 'SupportArmourDemolisherPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemDemolisherTwo', pobSkillFile: 'src/Data/Skills/sup_str.lua' },
  { name: 'Minion Mastery', grantedEffectId: 'SupportMinionMasteryPlayer', gemId: 'Metadata/Items/Gems/SupportGemMinionMastery', pobSkillFile: 'src/Data/Skills/sup_int.lua' },
]

// ---------------------------------------------------------------------------
// Path safety, lockfile validation, provenance, and deterministic JSON

export function assertSafePatchVersion(patch) {
  if (typeof patch !== 'string' || !PATCH_VER.test(patch)) {
    throw new Error(`Invalid PoE2 patch version: ${JSON.stringify(patch)}`)
  }
  return patch
}

export function assertSafeCacheSegment(segment, label = 'cache path segment') {
  if (
    typeof segment !== 'string' ||
    !segment ||
    isAbsolute(segment) ||
    segment.includes('\\') ||
    segment.includes('\0') ||
    segment.split('/').some(part => part === '' || part === '.' || part === '..')
  ) {
    throw new Error(`Refusing unsafe ${label}: ${JSON.stringify(segment)}`)
  }
  return segment
}

export function assertCacheDirOutsideRepo(cacheDir, label = '--cache-dir') {
  if (typeof cacheDir !== 'string' || !cacheDir) {
    throw new Error(`${label} must be a non-empty path`)
  }
  const resolved = resolve(cacheDir)
  if (resolved === REPO_ROOT || resolved.startsWith(REPO_ROOT + sep)) {
    throw new Error(`Refusing ${label} inside repository root (${REPO_ROOT}): ${resolved}`)
  }
  return resolved
}

export function resolveSafeCachePath(cacheDir, ...segments) {
  const root = assertCacheDirOutsideRepo(cacheDir, 'cache directory')
  const parts = []
  for (const segment of segments) {
    assertSafeCacheSegment(segment)
    parts.push(...segment.split('/'))
  }
  const target = resolve(root, ...parts)
  if (target !== root && !target.startsWith(root + sep)) {
    throw new Error(`Refusing cache path outside ${root}: ${JSON.stringify(segments.join('/'))}`)
  }
  return target
}

export function resolveCdnUrl(patch, relPath, cdnBaseUrl = null) {
  assertSafePatchVersion(patch)
  assertSafeCacheSegment(relPath, 'bundle path')
  if (cdnBaseUrl) {
    const base = cdnBaseUrl.replace(/\/+$/, '')
    return `${base}/${patch}/${BUNDLES_DIR}/${relPath}`
  }
  return toCdnUrl(patch, relPath)
}

export function assertInstalledExtractorMatchesLock(lock, installedVersion = INSTALLED_EXTRACTOR_VERSION) {
  if (lock.extractor.version !== installedVersion) {
    throw new Error(
      `Installed ${lock.extractor.package} version (${installedVersion}) does not match lockfile (${lock.extractor.version})`,
    )
  }
}

export function validateLockfile(lock) {
  const errors = []
  if (!lock || typeof lock !== 'object' || Array.isArray(lock)) {
    return ['Lockfile root must be a JSON object']
  }
  if (lock.schema_version !== 1) errors.push('schema_version must be 1')
  if (typeof lock.poe2_patch !== 'string' || !PATCH_VER.test(lock.poe2_patch)) {
    errors.push(`poe2_patch must match X.Y.Z(.W), got ${JSON.stringify(lock.poe2_patch)}`)
  }
  if (typeof lock.poe2_cdn_base_url !== 'string' || !lock.poe2_cdn_base_url.startsWith('https://')) {
    errors.push('poe2_cdn_base_url must be an https URL')
  }
  const checkCommit = (section, name) => {
    if (!section || typeof section !== 'object') {
      errors.push(`${name} section is missing`)
      return
    }
    if (typeof section.repo !== 'string' || !section.repo.includes('/')) {
      errors.push(`${name}.repo must be an owner/repo string`)
    }
    if (typeof section.commit !== 'string' || !SHA1_HEX.test(section.commit)) {
      errors.push(`${name}.commit must be a 40-char lowercase hex SHA, got ${JSON.stringify(section.commit)}`)
    }
    if (typeof section.license !== 'string' || !section.license.trim()) {
      errors.push(`${name}.license must be a non-empty string`)
    }
  }
  checkCommit(lock.dat_schema, 'dat_schema')
  if (lock.dat_schema) {
    if (typeof lock.dat_schema.schema_url !== 'string' || !lock.dat_schema.schema_url.startsWith('https://')) {
      errors.push('dat_schema.schema_url must be an https URL')
    }
    if (typeof lock.dat_schema.schema_sha256 !== 'string' || !SHA256_HEX.test(lock.dat_schema.schema_sha256)) {
      errors.push('dat_schema.schema_sha256 must be a 64-char lowercase hex SHA-256')
    }
    if (!Number.isInteger(lock.dat_schema.schema_version) || lock.dat_schema.schema_version < 1) {
      errors.push('dat_schema.schema_version must be a positive integer')
    }
  }
  checkCommit(lock.pob2, 'pob2')
  checkCommit(lock.skilltree, 'skilltree')
  if (lock.skilltree?.data_sha256 != null && !SHA256_HEX.test(lock.skilltree.data_sha256)) {
    errors.push('skilltree.data_sha256 must be a 64-char lowercase hex SHA-256')
  }
  if (!lock.extractor || typeof lock.extractor !== 'object') {
    errors.push('extractor section is missing')
  } else {
    if (typeof lock.extractor.package !== 'string' || !lock.extractor.package) errors.push('extractor.package is required')
    if (typeof lock.extractor.version !== 'string' || !lock.extractor.version) errors.push('extractor.version is required')
    if (typeof lock.extractor.license !== 'string' || !lock.extractor.license) errors.push('extractor.license is required')
  }
  return errors
}

export function readLockfile(lockPath = DEFAULT_LOCK_PATH) {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  const errors = validateLockfile(lock)
  if (errors.length) {
    throw new Error(`Invalid upstream lockfile ${lockPath}:\n- ${errors.join('\n- ')}`)
  }
  return lock
}

export function provenance(value, patch, table, row, column) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Provenance value must be a finite number for ${table}[${row}].${column}, got ${JSON.stringify(value)}`)
  }
  if (!Number.isInteger(row) || row < 0) {
    throw new Error(`Provenance row must be a non-negative integer for ${table}.${column}, got ${JSON.stringify(row)}`)
  }
  return { value, patch, table, row, column }
}

function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeysDeep(value[key])
    }
    return out
  }
  return value
}

export function stableStringify(value) {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`
}

// ---------------------------------------------------------------------------
// dat-schema lookup and header construction (PoE2 validFor & 2 filtering)

export function findPoe2TableSchema(schema, tableName) {
  if (!schema || !Array.isArray(schema.tables)) {
    throw new Error('Schema object is missing a tables array')
  }
  const matches = schema.tables.filter(entry => entry.name === tableName)
  const poe2 = matches.find(entry => (entry.validFor & POE2_VALID_FOR_MASK) !== 0)
  if (!poe2) {
    throw new Error(`PoE2 (validFor & ${POE2_VALID_FOR_MASK}) schema not found for table "${tableName}"`)
  }
  return poe2
}

export function schemaColumnToHeaderType(col) {
  const integerSizes = {
    u8: { unsigned: true, size: 1 },
    u16: { unsigned: true, size: 2 },
    u32: { unsigned: true, size: 4 },
    u64: { unsigned: true, size: 8 },
    i8: { unsigned: false, size: 1 },
    i16: { unsigned: false, size: 2 },
    i32: { unsigned: false, size: 4 },
    i64: { unsigned: false, size: 8 },
    enumrow: { unsigned: false, size: 4 },
  }
  const decimalSizes = { f32: { size: 4 }, f64: { size: 8 } }
  return {
    array: Boolean(col.array),
    interval: Boolean(col.interval),
    integer: integerSizes[col.type],
    decimal: decimalSizes[col.type],
    string: col.type === 'string' ? {} : undefined,
    boolean: col.type === 'bool' ? {} : undefined,
    key: col.type === 'row' || col.type === 'foreignrow' ? { foreign: col.type === 'foreignrow' } : undefined,
  }
}

export function buildDatHeaders(schema, tableName, datFile) {
  const tableSchema = findPoe2TableSchema(schema, tableName)
  const headers = []
  let offset = 0
  for (const col of tableSchema.columns) {
    const header = {
      name: col.name || '',
      offset,
      type: schemaColumnToHeaderType(col),
    }
    offset += getHeaderLength(header, datFile)
    headers.push(header)
  }
  if (offset !== datFile.rowLength) {
    throw new Error(`Schema row length mismatch for ${tableName}: schema=${offset} bytes, dat=${datFile.rowLength} bytes`)
  }
  return headers
}

// ---------------------------------------------------------------------------
// Schema & bundle loaders (cached strictly under cacheDir, never inside repo)

export async function loadSchema(lock, { cacheDir = DEFAULT_CACHE_DIR, allowSchemaDrift = false, fetchImpl = globalThis.fetch } = {}) {
  const expectedSha = lock.dat_schema.schema_sha256
  const cachedBySha = resolveSafeCachePath(cacheDir, 'schemas', `${expectedSha}.json`)
  if (existsSync(cachedBySha)) {
    const buf = readFileSync(cachedBySha)
    const actualSha = createHash('sha256').update(buf).digest('hex')
    if (actualSha === expectedSha) {
      return { schema: JSON.parse(buf.toString('utf8')), sha256: actualSha, fromCache: true }
    }
  }
  const res = await fetchImpl(lock.dat_schema.schema_url)
  if (!res.ok) {
    throw new Error(`Failed to fetch dat-schema (${res.status}): ${lock.dat_schema.schema_url}`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  const actualSha = createHash('sha256').update(buf).digest('hex')
  if (actualSha !== expectedSha && !allowSchemaDrift) {
    throw new Error(
      `dat-schema SHA-256 mismatch: expected ${expectedSha} (commit ${lock.dat_schema.commit}), got ${actualSha}. ` +
      'Pass --allow-schema-drift to test an updated schema release.',
    )
  }
  const target = resolveSafeCachePath(cacheDir, 'schemas', `${actualSha}.json`)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, buf)
  return { schema: JSON.parse(buf.toString('utf8')), sha256: actualSha, fromCache: false }
}

export function createCdnBundleLoader({ patch, cdnBaseUrl = null, cacheDir = DEFAULT_CACHE_DIR, fetchImpl = globalThis.fetch, log = () => {} }) {
  assertSafePatchVersion(patch)
  assertCacheDirOutsideRepo(cacheDir, '--cache-dir')
  const mem = new Map()
  const stats = { network: 0, disk: 0 }
  return {
    stats,
    async fetchFile(name) {
      assertSafeCacheSegment(name, 'bundle path')
      if (mem.has(name)) return mem.get(name)
      const cached = resolveSafeCachePath(cacheDir, 'bundles', patch, name.replace(/\//g, '@'))
      if (existsSync(cached)) {
        stats.disk++
        const buf = new Uint8Array(readFileSync(cached))
        mem.set(name, buf)
        return buf
      }
      const url = resolveCdnUrl(patch, name, cdnBaseUrl)
      log(`Fetching ${url}`)
      stats.network++
      const res = await fetchImpl(url)
      if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`)
      const buf = new Uint8Array(await res.arrayBuffer())
      mkdirSync(dirname(cached), { recursive: true })
      writeFileSync(cached, buf)
      mem.set(name, buf)
      return buf
    },
  }
}

export function createSteamBundleLoader(steamDir) {
  const root = resolve(steamDir, BUNDLES_DIR)
  const mem = new Map()
  const stats = { network: 0, disk: 0 }
  return {
    stats,
    async fetchFile(name) {
      assertSafeCacheSegment(name, 'bundle path')
      if (mem.has(name)) return mem.get(name)
      const file = resolveSafeCachePath(root, name)
      stats.disk++
      const buf = new Uint8Array(readFileSync(file))
      mem.set(name, buf)
      return buf
    },
  }
}

// ---------------------------------------------------------------------------
// Modeled entity extraction from .datc64 tables

async function readPoE2Table(loader, schema, tableName, wantedColumns) {
  const raw =
    (await loader.tryGetFileContents(`Data/Balance/${tableName}.datc64`)) ??
    (await loader.tryGetFileContents(`Data/${tableName}.datc64`))
  if (!raw) throw new Error(`PoE2 table not found in bundle index: ${tableName}.datc64`)
  const dat = readDatFile('.datc64', raw)
  const headers = buildDatHeaders(schema, tableName, dat)
  const cols = {}
  for (const colName of wantedColumns) {
    const header = headers.find(h => h.name === colName)
    if (!header) throw new Error(`Column "${colName}" not found in PoE2 table "${tableName}"`)
    cols[colName] = readColumn(header, dat)
  }
  return { rowCount: dat.rowCount, cols }
}

function roundTo(value, decimals) {
  const factor = 10 ** decimals
  return Math.round((value + Number.EPSILON) * factor) / factor
}

function requireStatId(stats, statRowIdx, context) {
  const statId = statRowIdx == null ? null : stats.cols.Id[statRowIdx]
  if (typeof statId !== 'string' || !statId) {
    throw new Error(`Invalid Stats foreign key (${JSON.stringify(statRowIdx)}) in ${context}`)
  }
  return statId
}

function extractStatSet(ssIdx, tables, patch, baseStatSet = null) {
  const { ss, sspl, stats } = tables
  const baseEffRaw = ss.cols.BaseEffectiveness[ssIdx]
  const incEffRaw = ss.cols.IncrementalEffectiveness[ssIdx]
  const dmgIncEffRaw = ss.cols.DamageIncrementalEffectiveness[ssIdx]

  const baseEffectiveness = baseEffRaw !== 1
    ? provenance(baseEffRaw, patch, 'GrantedEffectStatSets', ssIdx, 'BaseEffectiveness')
    : baseStatSet?.base_effectiveness ?? provenance(baseEffRaw, patch, 'GrantedEffectStatSets', ssIdx, 'BaseEffectiveness')
  const incrementalEffectiveness = incEffRaw !== 0
    ? provenance(incEffRaw, patch, 'GrantedEffectStatSets', ssIdx, 'IncrementalEffectiveness')
    : baseStatSet?.incremental_effectiveness ?? provenance(incEffRaw, patch, 'GrantedEffectStatSets', ssIdx, 'IncrementalEffectiveness')
  const damageIncrementalEffectiveness = dmgIncEffRaw !== 0
    ? provenance(dmgIncEffRaw, patch, 'GrantedEffectStatSets', ssIdx, 'DamageIncrementalEffectiveness')
    : baseStatSet?.damage_incremental_effectiveness ?? provenance(dmgIncEffRaw, patch, 'GrantedEffectStatSets', ssIdx, 'DamageIncrementalEffectiveness')

  const ownConstantStats = {}
  const cStatRows = ss.cols.ConstantStats[ssIdx]
  const cStatVals = ss.cols.ConstantStatsValues[ssIdx]
  for (let i = 0; i < cStatRows.length; i++) {
    const statId = requireStatId(stats, cStatRows[i], `GrantedEffectStatSets[${ssIdx}].ConstantStats[${i}]`)
    ownConstantStats[statId] = provenance(cStatVals[i], patch, 'GrantedEffectStatSets', ssIdx, `ConstantStatsValues[${i}]`)
  }
  const ignoredStats = new Set(
    (ss.cols.IgnoredStats?.[ssIdx] ?? []).map((rowIdx, i) =>
      requireStatId(stats, rowIdx, `GrantedEffectStatSets[${ssIdx}].IgnoredStats[${i}]`),
    ),
  )
  // PoB2 merges base statSet constantStats into additional statSets unless ignored.
  const constantStats = {}
  if (baseStatSet) {
    for (const [statId, prov] of Object.entries(baseStatSet.constant_stats ?? {})) {
      if (!ignoredStats.has(statId)) constantStats[statId] = prov
    }
  }
  Object.assign(constantStats, ownConstantStats)

  const levelRows = tables.ssplByStatSet.get(ssIdx) ?? []
  const levels = {}
  for (const rowIdx of levelRows) {
    const gemLevel = sspl.cols.GemLevel[rowIdx]
    if (gemLevel < 1 || gemLevel > MAX_GEM_LEVEL) continue
    const baseLvl = baseStatSet?.levels?.[String(gemLevel)]
    const entry = {
      actor_level: provenance(sspl.cols.ActorLevel[rowIdx], patch, 'GrantedEffectStatSetsPerLevel', rowIdx, 'ActorLevel'),
    }
    const spellCrit = sspl.cols.SpellCritChance[rowIdx]
    const attackCrit = sspl.cols.AttackCritChance[rowIdx]
    const baseCrit = baseLvl?.crit_chance?.value ?? 0
    if (spellCrit !== 0) {
      const value = baseStatSet ? roundTo(baseCrit + spellCrit / 100, 4) : spellCrit / 100
      entry.crit_chance = provenance(value, patch, 'GrantedEffectStatSetsPerLevel', rowIdx, 'SpellCritChance')
    } else if (attackCrit !== 0) {
      const value = baseStatSet ? roundTo(baseCrit + attackCrit / 100, 4) : attackCrit / 100
      entry.crit_chance = provenance(value, patch, 'GrantedEffectStatSetsPerLevel', rowIdx, 'AttackCritChance')
    }
    const baseMulti = sspl.cols.BaseMultiplier[rowIdx]
    if (baseMulti !== 0) {
      const useSetMulti = ss.cols.UseSetAttackMulti[ssIdx]
      const baseSetMulti = baseLvl?.base_multiplier?.value ?? 1
      const computed = !baseStatSet || useSetMulti
        ? roundTo(baseMulti / 10000 + 1, 6)
        : roundTo(baseSetMulti + baseMulti / 10000, 6)
      entry.base_multiplier = provenance(computed, patch, 'GrantedEffectStatSetsPerLevel', rowIdx, 'BaseMultiplier')
    }
    const floatStats = {}
    if (baseLvl?.float_stats) {
      for (const [statId, prov] of Object.entries(baseLvl.float_stats)) {
        if (!ignoredStats.has(statId)) floatStats[statId] = prov
      }
    }
    const fStatRows = sspl.cols.FloatStats[rowIdx]
    const fStatVals = sspl.cols.FloatStatsValues[rowIdx]
    const interpBases = sspl.cols.InterpolationBases[rowIdx] ?? []
    for (let i = 0; i < fStatRows.length; i++) {
      const statId = requireStatId(stats, fStatRows[i], `GrantedEffectStatSetsPerLevel[${rowIdx}].FloatStats[${i}]`)
      const interpIdx = interpBases[i]
      const divisor = interpIdx != null ? Math.max(tables.ecc.cols.Multiplier[interpIdx], 0.00001) : 1
      floatStats[statId] = provenance(fStatVals[i] / divisor, patch, 'GrantedEffectStatSetsPerLevel', rowIdx, `FloatStatsValues[${i}]`)
    }
    if (Object.keys(floatStats).length) entry.float_stats = floatStats

    const additionalStats = {}
    if (baseLvl?.additional_stats) {
      for (const [statId, prov] of Object.entries(baseLvl.additional_stats)) {
        if (!ignoredStats.has(statId)) additionalStats[statId] = prov
      }
    }
    const aStatRows = sspl.cols.AdditionalStats[rowIdx]
    const aStatVals = sspl.cols.AdditionalStatsValues[rowIdx]
    for (let i = 0; i < aStatRows.length; i++) {
      const statId = requireStatId(stats, aStatRows[i], `GrantedEffectStatSetsPerLevel[${rowIdx}].AdditionalStats[${i}]`)
      additionalStats[statId] = provenance(aStatVals[i], patch, 'GrantedEffectStatSetsPerLevel', rowIdx, `AdditionalStatsValues[${i}]`)
    }
    if (Object.keys(additionalStats).length) entry.additional_stats = additionalStats
    levels[String(gemLevel)] = entry
  }

  return {
    stat_set_id: ss.cols.Id[ssIdx],
    stat_set_row: ssIdx,
    base_effectiveness: baseEffectiveness,
    incremental_effectiveness: incrementalEffectiveness,
    damage_incremental_effectiveness: damageIncrementalEffectiveness,
    constant_stats: constantStats,
    levels,
  }
}

function extractGrantedEffectRecord(geId, tables, patch, { gemId = null, maxLevel = MAX_GEM_LEVEL } = {}) {
  const geIdx = tables.geById.get(geId)
  if (geIdx == null) throw new Error(`GrantedEffects row not found for Id "${geId}"`)
  const { ge, gepl, eq, stats, sg, bit } = tables

  const activeSkillIdx = ge.cols.ActiveSkill[geIdx]
  const record = {
    granted_effect_id: geId,
    granted_effect_row: geIdx,
    is_support: ge.cols.IsSupport[geIdx],
    active_skill_id: activeSkillIdx != null ? tables.as.cols.Id[activeSkillIdx] : null,
    cast_time: provenance(ge.cols.CastTime[geIdx] / 1000, patch, 'GrantedEffects', geIdx, 'CastTime'),
    levels: {},
    stat_sets: [],
  }

  if (gemId) {
    const sgIdx = tables.sgByBaseItemId.get(gemId)
    if (sgIdx == null) throw new Error(`SkillGems row not found for BaseItemTypes.Id "${gemId}"`)
    const bitIdx = sg.cols.BaseItemType[sgIdx]
    record.gem = {
      base_item_id: bit.cols.Id[bitIdx],
      base_item_name: bit.cols.Name[bitIdx],
      base_item_row: bitIdx,
      skill_gem_row: sgIdx,
      req_str: provenance(sg.cols.StrengthRequirementPercent[sgIdx], patch, 'SkillGems', sgIdx, 'StrengthRequirementPercent'),
      req_dex: provenance(sg.cols.DexterityRequirementPercent[sgIdx], patch, 'SkillGems', sgIdx, 'DexterityRequirementPercent'),
      req_int: provenance(sg.cols.IntelligenceRequirementPercent[sgIdx], patch, 'SkillGems', sgIdx, 'IntelligenceRequirementPercent'),
      tier: provenance(sg.cols.CraftingLevel[sgIdx], patch, 'SkillGems', sgIdx, 'CraftingLevel'),
      roman_tier: provenance(sg.cols.Tier[sgIdx], patch, 'SkillGems', sgIdx, 'Tier'),
    }
  }

  const qualityRow = tables.eqByGe.get(geIdx)
  if (qualityRow != null) {
    const qStats = {}
    const statRows = eq.cols.Stats[qualityRow]
    const permille = eq.cols.StatsValuesPermille[qualityRow]
    for (let i = 0; i < statRows.length; i++) {
      const statId = requireStatId(stats, statRows[i], `GrantedEffectQualityStats[${qualityRow}].Stats[${i}]`)
      qStats[statId] = provenance(permille[i] / 1000, patch, 'GrantedEffectQualityStats', qualityRow, `StatsValuesPermille[${i}]`)
    }
    if (Object.keys(qStats).length) record.quality_stats = qStats
  }

  const levelRows = tables.geplByGe.get(geIdx) ?? []
  for (const rowIdx of levelRows) {
    const level = gepl.cols.Level[rowIdx]
    if (level < 1 || level > maxLevel) continue
    const entry = {}
    const reservation = gepl.cols.Reservation[rowIdx]
    if (reservation !== 0) {
      entry.spirit_reservation_flat = provenance(reservation, patch, 'GrantedEffectsPerLevel', rowIdx, 'Reservation')
    }
    const costMult = gepl.cols.CostMultiplier[rowIdx]
    if (costMult !== 100) {
      entry.cost_multiplier = provenance(costMult, patch, 'GrantedEffectsPerLevel', rowIdx, 'CostMultiplier')
      entry.mana_multiplier = provenance(costMult - 100, patch, 'GrantedEffectsPerLevel', rowIdx, 'CostMultiplier')
    }
    const resMult = gepl.cols.ReservationMultiplier[rowIdx]
    if (resMult !== 100) {
      entry.reservation_multiplier_raw = provenance(resMult, patch, 'GrantedEffectsPerLevel', rowIdx, 'ReservationMultiplier')
      entry.reservation_multiplier = provenance(resMult - 100, patch, 'GrantedEffectsPerLevel', rowIdx, 'ReservationMultiplier')
    }
    const cooldown = gepl.cols.Cooldown[rowIdx]
    if (cooldown !== 0) {
      entry.cooldown = provenance(cooldown / 1000, patch, 'GrantedEffectsPerLevel', rowIdx, 'Cooldown')
    }
    const storedUses = gepl.cols.StoredUses[rowIdx]
    if (storedUses !== 0) {
      entry.stored_uses = provenance(storedUses, patch, 'GrantedEffectsPerLevel', rowIdx, 'StoredUses')
    }
    record.levels[String(level)] = entry
  }

  const primarySsIdx = ge.cols.StatSet[geIdx]
  let primarySet = null
  if (primarySsIdx != null) {
    primarySet = extractStatSet(primarySsIdx, tables, patch)
    record.stat_sets.push(primarySet)
  }
  const additionalSets = ge.cols.AdditionalStatSets[geIdx] ?? []
  for (const extraSsIdx of additionalSets) {
    record.stat_sets.push(extractStatSet(extraSsIdx, tables, patch, primarySet))
  }

  return record
}

export function extractActorRecord(spec, tables, patch, mvIdx = tables.mvById?.get(spec.monsterVarietyId)) {
  const { mv, mt } = tables
  if (mvIdx == null) throw new Error(`MonsterVarieties row not found for Id "${spec.monsterVarietyId}"`)
  const mtIdx = mv.cols.MonsterType[mvIdx]
  if (mtIdx == null) throw new Error(`MonsterType foreign key missing on MonsterVarieties[${mvIdx}]`)
  const esRaw = mt.cols.EnergyShieldFromLife[mtIdx]
  const expRaw = mv.cols.ExperienceMultiplier[mvIdx]
  const actorRecord = {
    name: spec.name,
    game_name: mv.cols.Name[mvIdx],
    kind: spec.kind,
    monster_variety_id: spec.monsterVarietyId,
    monster_variety_row: mvIdx,
    monster_type_id: mt.cols.Id[mtIdx],
    monster_type_row: mtIdx,
    pob_key: spec.pobKey,
    pob_file: spec.pobFile,
    life: provenance(mv.cols.LifeMultiplier[mvIdx] / 100, patch, 'MonsterVarieties', mvIdx, 'LifeMultiplier'),
    damage: provenance(mv.cols.DamageMultiplier[mvIdx] / 100, patch, 'MonsterVarieties', mvIdx, 'DamageMultiplier'),
    damage_spread: provenance(mt.cols.DamageSpread[mtIdx] / 100, patch, 'MonsterTypes', mtIdx, 'DamageSpread'),
    attack_time: provenance(mv.cols.AttackSpeed[mvIdx] / 1000, patch, 'MonsterVarieties', mvIdx, 'AttackSpeed'),
    attack_range: provenance(mv.cols.MaximumAttackDistance[mvIdx], patch, 'MonsterVarieties', mvIdx, 'MaximumAttackDistance'),
    crit_chance: provenance(roundTo(mv.cols.AttackCrit[mvIdx] * 100, 2), patch, 'MonsterVarieties', mvIdx, 'AttackCrit'),
  }
  if (esRaw !== 0) {
    actorRecord.energy_shield = provenance(esRaw / 100, patch, 'MonsterTypes', mtIdx, 'EnergyShieldFromLife')
  }
  if (spec.kind === 'spectre') {
    actorRecord.experience_multiplier = provenance(expRaw, patch, 'MonsterVarieties', mvIdx, 'ExperienceMultiplier')
    // PoB2's pre-1.0 Spectre reservation formula (kept explicit so parity checks stay honest).
    actorRecord.pob_pre10_spectre_reservation = provenance(
      Math.floor(((expRaw / 100) ** 0.75) * 50),
      patch,
      'MonsterVarieties',
      mvIdx,
      'ExperienceMultiplier',
    )
  }
  return actorRecord
}

export async function extractModeledData({ patch, loader, schema, sources = null }) {
  assertSafePatchVersion(patch)
  const bit = await readPoE2Table(loader, schema, 'BaseItemTypes', ['Id', 'Name'])
  const sg = await readPoE2Table(loader, schema, 'SkillGems', [
    'BaseItemType',
    'StrengthRequirementPercent',
    'DexterityRequirementPercent',
    'IntelligenceRequirementPercent',
    'Tier',
    'CraftingLevel',
    'GemEffects',
  ])
  const geff = await readPoE2Table(loader, schema, 'GemEffects', ['Id', 'GrantedEffect'])
  const ge = await readPoE2Table(loader, schema, 'GrantedEffects', [
    'Id',
    'IsSupport',
    'CastTime',
    'ActiveSkill',
    'StatSet',
    'AdditionalStatSets',
  ])
  const gepl = await readPoE2Table(loader, schema, 'GrantedEffectsPerLevel', [
    'GrantedEffect',
    'Level',
    'CostMultiplier',
    'StoredUses',
    'Cooldown',
    'Reservation',
    'ReservationMultiplier',
  ])
  const ss = await readPoE2Table(loader, schema, 'GrantedEffectStatSets', [
    'Id',
    'ConstantStats',
    'ConstantStatsValues',
    'BaseEffectiveness',
    'IncrementalEffectiveness',
    'DamageIncrementalEffectiveness',
    'IgnoredStats',
    'UseSetAttackMulti',
  ])
  const sspl = await readPoE2Table(loader, schema, 'GrantedEffectStatSetsPerLevel', [
    'StatSet',
    'GemLevel',
    'SpellCritChance',
    'AttackCritChance',
    'FloatStats',
    'FloatStatsValues',
    'InterpolationBases',
    'AdditionalStats',
    'AdditionalStatsValues',
    'ActorLevel',
    'BaseMultiplier',
  ])
  const eq = await readPoE2Table(loader, schema, 'GrantedEffectQualityStats', [
    'GrantedEffect',
    'Stats',
    'StatsValuesPermille',
  ])
  const ecc = await readPoE2Table(loader, schema, 'EffectivenessCostConstants', ['Id', 'Multiplier'])
  const as = await readPoE2Table(loader, schema, 'ActiveSkills', ['Id', 'DisplayedName'])
  const mv = await readPoE2Table(loader, schema, 'MonsterVarieties', [
    'Id',
    'Name',
    'MonsterType',
    'LifeMultiplier',
    'DamageMultiplier',
    'AttackSpeed',
    'MaximumAttackDistance',
    'AttackCrit',
    'ExperienceMultiplier',
  ])
  const mt = await readPoE2Table(loader, schema, 'MonsterTypes', [
    'Id',
    'EnergyShieldFromLife',
    'DamageSpread',
  ])
  const stats = await readPoE2Table(loader, schema, 'Stats', ['Id'])

  const geById = new Map()
  for (let i = 0; i < ge.rowCount; i++) geById.set(ge.cols.Id[i], i)

  const sgByBaseItemId = new Map()
  for (let i = 0; i < sg.rowCount; i++) {
    const bitIdx = sg.cols.BaseItemType[i]
    if (bitIdx != null) sgByBaseItemId.set(bit.cols.Id[bitIdx], i)
  }

  const geplByGe = new Map()
  for (let i = 0; i < gepl.rowCount; i++) {
    const g = gepl.cols.GrantedEffect[i]
    if (g == null) continue
    let list = geplByGe.get(g)
    if (!list) { list = []; geplByGe.set(g, list) }
    list.push(i)
  }

  const ssplByStatSet = new Map()
  for (let i = 0; i < sspl.rowCount; i++) {
    const s = sspl.cols.StatSet[i]
    if (s == null) continue
    let list = ssplByStatSet.get(s)
    if (!list) { list = []; ssplByStatSet.set(s, list) }
    list.push(i)
  }

  const eqByGe = new Map()
  for (let i = 0; i < eq.rowCount; i++) {
    const g = eq.cols.GrantedEffect[i]
    if (g != null && !eqByGe.has(g)) eqByGe.set(g, i)
  }

  const mvById = new Map()
  for (let i = 0; i < mv.rowCount; i++) mvById.set(mv.cols.Id[i], i)

  const tables = {
    bit, sg, geff, ge, gepl, ss, sspl, eq, ecc, as, mv, mt, stats,
    geById, sgByBaseItemId, geplByGe, ssplByStatSet, eqByGe, mvById,
  }

  const activeSkills = {}
  for (const spec of MODELED_ACTIVE_SKILLS) {
    activeSkills[spec.id] = {
      name: spec.name,
      pob_skill_file: spec.pobSkillFile,
      ...(spec.grantedBy ? { granted_by: spec.grantedBy } : {}),
      ...extractGrantedEffectRecord(spec.grantedEffectId, tables, patch, { gemId: spec.gemId, maxLevel: MAX_GEM_LEVEL }),
    }
  }

  const actors = {}
  for (const spec of MODELED_ACTORS) {
    actors[spec.id] = extractActorRecord(spec, tables, patch)
  }

  const minionSkills = {}
  for (const spec of MODELED_MINION_SKILLS) {
    minionSkills[spec.id] = {
      owner: spec.owner,
      pob_skill_file: spec.pobSkillFile,
      ...extractGrantedEffectRecord(spec.id, tables, patch, { maxLevel: 1 }),
    }
  }

  const supports = {}
  for (const spec of MODELED_SUPPORTS) {
    supports[spec.name] = {
      name: spec.name,
      pob_skill_file: spec.pobSkillFile,
      ...extractGrantedEffectRecord(spec.grantedEffectId, tables, patch, { gemId: spec.gemId, maxLevel: 1 }),
    }
  }

  return {
    schema_version: 1,
    patch,
    ...(sources ? { sources } : {}),
    tables_read: REQUIRED_TABLES,
    active_skills: activeSkills,
    actors,
    minion_skills: minionSkills,
    supports,
  }
}

export async function extractRecommendedSupports({ patch, loader, schema, sources = null }) {
  assertSafePatchVersion(patch)
  const bit = await readPoE2Table(loader, schema, 'BaseItemTypes', ['Id', 'Name'])
  const sg = await readPoE2Table(loader, schema, 'SkillGems', ['BaseItemType', 'CraftingLevel'])
  const sgs = await readPoE2Table(loader, schema, 'SkillGemSupports', ['SkillGem', 'Supports'])

  // Match strictly by exact BaseItemTypes.Id (never display name, which collides on legacy rows).
  const sgByBaseItemId = new Map()
  for (let i = 0; i < sg.rowCount; i++) {
    const bitIdx = sg.cols.BaseItemType[i]
    if (bitIdx == null) continue
    const baseItemId = bit.cols.Id[bitIdx]
    if (sgByBaseItemId.has(baseItemId)) {
      throw new Error(`Duplicate SkillGems row for BaseItemTypes.Id "${baseItemId}" (rows ${sgByBaseItemId.get(baseItemId)} and ${i})`)
    }
    sgByBaseItemId.set(baseItemId, i)
  }

  const sgsBySkillGem = new Map()
  for (let i = 0; i < sgs.rowCount; i++) {
    const sgIdx = sgs.cols.SkillGem[i]
    if (sgIdx == null) continue
    if (sgsBySkillGem.has(sgIdx)) {
      throw new Error(`Duplicate SkillGemSupports row for SkillGems[${sgIdx}]`)
    }
    sgsBySkillGem.set(sgIdx, i)
  }

  const skills = {}
  for (const spec of MODELED_ACTIVE_SKILLS) {
    const sgIdx = sgByBaseItemId.get(spec.gemId)
    if (sgIdx == null) {
      throw new Error(`SkillGems row not found for BaseItemTypes.Id "${spec.gemId}" (${spec.id})`)
    }
    const sgsIdx = sgsBySkillGem.get(sgIdx)
    if (sgsIdx == null) {
      throw new Error(`SkillGemSupports row not found for SkillGems[${sgIdx}] ("${spec.gemId}", ${spec.id})`)
    }
    const tiers = { '1': [], '2': [], '3': [], '4': [], '5': [] }
    const seenGemIds = new Set()
    const supSgRows = sgs.cols.Supports[sgsIdx] ?? []
    for (const supSgIdx of supSgRows) {
      if (supSgIdx == null) continue
      const tier = sg.cols.CraftingLevel[supSgIdx]
      // Filter strictly to craftable Tiers 1..5, excluding deprecated/uncraftable CraftingLevel === 0 rows.
      if (!Number.isInteger(tier) || tier < 1 || tier > 5) continue
      const supBitIdx = sg.cols.BaseItemType[supSgIdx]
      if (supBitIdx == null) {
        throw new Error(`Missing BaseItemType foreign key on support SkillGems[${supSgIdx}] for ${spec.id}`)
      }
      const name = bit.cols.Name[supBitIdx]
      const gemId = bit.cols.Id[supBitIdx]
      if (typeof name !== 'string' || !name || typeof gemId !== 'string' || !gemId) {
        throw new Error(`Invalid BaseItemTypes[${supBitIdx}] entry for support SkillGems[${supSgIdx}]`)
      }
      if (seenGemIds.has(gemId)) continue
      seenGemIds.add(gemId)
      tiers[String(tier)].push({ name, gemId, tier })
    }
    skills[spec.id] = {
      name: spec.name,
      gemId: spec.gemId,
      row: sgsIdx,
      tiers,
    }
  }

  return {
    schema_version: 1,
    patch,
    table: 'SkillGemSupports',
    filter: 'SkillGems.CraftingLevel 1..5',
    ...(sources ? { sources } : {}),
    skills,
  }
}

// ---------------------------------------------------------------------------
// Focused PoB2 Lua data parser (extracts only the fields we cross-check)

function extractBalancedBraceBody(text, openBraceIndex) {
  let depth = 0
  let inString = null
  for (let i = openBraceIndex; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (ch === '\\') { i++; continue }
      if (ch === inString) inString = null
      continue
    }
    if (ch === '-' && text[i + 1] === '-') {
      const nl = text.indexOf('\n', i)
      i = nl < 0 ? text.length : nl
      continue
    }
    if (ch === '"' || ch === '\'') { inString = ch; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return text.slice(openBraceIndex + 1, i)
    }
  }
  return null
}

function findLuaNamedBlock(text, pattern) {
  const match = pattern.exec(text)
  if (!match) return null
  const openIdx = text.indexOf('{', match.index + match[0].length - 1)
  if (openIdx < 0) return null
  return extractBalancedBraceBody(text, openIdx)
}

function findLastLuaNamedBlock(text, pattern) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const globalRe = new RegExp(pattern.source, flags)
  let lastMatch = null
  let match
  while ((match = globalRe.exec(text)) !== null) {
    lastMatch = match
  }
  if (!lastMatch) return null
  const openIdx = text.indexOf('{', lastMatch.index + lastMatch[0].length - 1)
  if (openIdx < 0) return null
  return extractBalancedBraceBody(text, openIdx)
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function parseLuaNumericField(body, fieldName) {
  const m = new RegExp(`(?:^|[\\s,{])${fieldName}\\s*=\\s*(-?\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?)`, 'im').exec(body)
  return m ? Number(m[1]) : undefined
}

function parseLuaConstantStats(body) {
  const out = {}
  const sub = findLuaNamedBlock(body, /constantStats\s*=\s*\{/)
  if (!sub) return out
  const pairRe = /\{\s*"([^"]+)"\s*,\s*(-?\d+(?:\.\d+)?)\s*\}/g
  for (const match of sub.matchAll(pairRe)) {
    out[match[1]] = Number(match[2])
  }
  return out
}

function parseLuaQualityStats(body) {
  const out = {}
  const sub = findLuaNamedBlock(body, /(?:^|[\n\r\t ])qualityStats\s*=\s*\{/)
  if (!sub) return out
  const pairRe = /\{\s*"([^"]+)"\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g
  for (const match of sub.matchAll(pairRe)) {
    out[match[1]] = Number(match[2])
  }
  return out
}

function parseLuaStringArray(body, fieldName) {
  const sub = findLuaNamedBlock(body, new RegExp(`(?:^|[\\n\\r\\t ])${fieldName}\\s*=\\s*\\{`))
  if (!sub) return []
  const items = []
  for (const match of sub.matchAll(/"([^"]+)"/g)) items.push(match[1])
  return items
}

function parseLuaIndexedTables(body) {
  const entries = {}
  const re = /\[(\d+)\]\s*=\s*\{/g
  let match
  while ((match = re.exec(body)) !== null) {
    const openIdx = body.indexOf('{', match.index + match[0].length - 1)
    const inner = extractBalancedBraceBody(body, openIdx)
    if (inner == null) break
    entries[match[1]] = inner
    re.lastIndex = openIdx + inner.length + 2
  }
  return entries
}

export function parsePobSkillBlock(luaText, grantedEffectId) {
  const body = findLastLuaNamedBlock(luaText, new RegExp(`skills\\["${escapeRegExp(grantedEffectId)}"\\]\\s*=\\s*\\{`))
  if (body == null) return null

  const statSetsBlock = findLuaNamedBlock(body, /(?:^|[\n\r\t ])statSets\s*=\s*\{/)
  const headerPart = statSetsBlock ? body.slice(0, body.indexOf('statSets')) : body

  const skill = {
    castTime: parseLuaNumericField(headerPart, 'castTime'),
    qualityStats: parseLuaQualityStats(headerPart),
    levels: {},
    statSets: [],
  }

  const levelsBlock = findLuaNamedBlock(headerPart, /(?:^|[\n\r\t ])levels\s*=\s*\{/)
  if (levelsBlock) {
    for (const [lvl, row] of Object.entries(parseLuaIndexedTables(levelsBlock))) {
      const parsed = {}
      for (const field of ['spiritReservationFlat', 'manaMultiplier', 'reservationMultiplier', 'cooldown', 'storedUses', 'critChance', 'baseMultiplier']) {
        const val = parseLuaNumericField(row, field)
        if (val !== undefined) parsed[field] = val
      }
      skill.levels[lvl] = parsed
    }
  }

  if (statSetsBlock) {
    const setsByIdx = parseLuaIndexedTables(statSetsBlock)
    const orderedKeys = Object.keys(setsByIdx).map(Number).sort((a, b) => a - b)
    for (const setNum of orderedKeys) {
      const setBody = setsByIdx[String(setNum)]
      const statsList = parseLuaStringArray(setBody, 'stats')
      const setLevels = {}
      const setLevelsBlock = findLuaNamedBlock(setBody, /(?:^|[\n\r\t ])levels\s*=\s*\{/)
      if (setLevelsBlock) {
        for (const [lvl, row] of Object.entries(parseLuaIndexedTables(setLevelsBlock))) {
          const positional = []
          // Positional numeric values appear before named keys like statInterpolation / actorLevel / critChance.
          const beforeNamed = row.split(/[A-Za-z_]\w*\s*=/)[0]
          for (const m of beforeNamed.matchAll(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g)) {
            positional.push(Number(m[0]))
          }
          if (positional.length > statsList.length) {
            throw new Error(
              `PoB2 skill "${grantedEffectId}" statSet ${setNum} level ${lvl} has ${positional.length} positional values for only ${statsList.length} stats`,
            )
          }
          const statValues = {}
          for (let i = 0; i < positional.length; i++) {
            statValues[statsList[i]] = positional[i]
          }
          setLevels[lvl] = {
            statValues,
            critChance: parseLuaNumericField(row, 'critChance'),
            baseMultiplier: parseLuaNumericField(row, 'baseMultiplier'),
            actorLevel: parseLuaNumericField(row, 'actorLevel'),
          }
        }
      }
      skill.statSets.push({
        baseEffectiveness: parseLuaNumericField(setBody, 'baseEffectiveness'),
        incrementalEffectiveness: parseLuaNumericField(setBody, 'incrementalEffectiveness'),
        damageIncrementalEffectiveness: parseLuaNumericField(setBody, 'damageIncrementalEffectiveness'),
        constantStats: parseLuaConstantStats(setBody),
        levels: setLevels,
      })
    }
  }
  return skill
}

export function parsePobActorBlock(luaText, actorKey) {
  const body = findLastLuaNamedBlock(luaText, new RegExp(`minions\\["${escapeRegExp(actorKey)}"\\]\\s*=\\s*\\{`))
  if (body == null) return null
  const out = {}
  for (const field of ['life', 'energyShield', 'damage', 'damageSpread', 'attackTime', 'attackRange', 'critChance', 'spectreReservation']) {
    const val = parseLuaNumericField(body, field)
    if (val !== undefined) out[field] = val
  }
  return out
}

export function parsePobGemByGrantedEffect(gemsLuaText, grantedEffectId, expectedGameId = null) {
  // Emulate Lua table construction: later duplicate outer keys overwrite earlier ones.
  const needle = `grantedEffectId = "${grantedEffectId}"`
  const byOuterKey = new Map()
  let searchFrom = 0
  while (true) {
    const idx = gemsLuaText.indexOf(needle, searchFrom)
    if (idx < 0) break
    searchFrom = idx + needle.length
    const blockStart = gemsLuaText.lastIndexOf('["', idx)
    if (blockStart < 0) continue
    const keyEnd = gemsLuaText.indexOf('"]', blockStart + 2)
    if (keyEnd < 0 || keyEnd > idx) continue
    const outerKey = gemsLuaText.slice(blockStart + 2, keyEnd)
    const openIdx = gemsLuaText.indexOf('{', keyEnd)
    if (openIdx < 0 || openIdx > idx) continue
    const body = extractBalancedBraceBody(gemsLuaText, openIdx)
    if (body == null) continue
    const gameIdMatch = /gameId\s*=\s*"([^"]+)"/.exec(body)
    byOuterKey.set(outerKey, {
      outerKey,
      gameId: gameIdMatch?.[1] ?? null,
      reqStr: parseLuaNumericField(body, 'reqStr'),
      reqDex: parseLuaNumericField(body, 'reqDex'),
      reqInt: parseLuaNumericField(body, 'reqInt'),
      Tier: parseLuaNumericField(body, 'Tier'),
    })
  }
  const effectiveEntries = [...byOuterKey.values()]
  if (!effectiveEntries.length) return null
  if (expectedGameId) {
    const exact = effectiveEntries.find(entry => entry.gameId === expectedGameId)
    if (exact) return exact
  }
  return effectiveEntries[effectiveEntries.length - 1]
}

// ---------------------------------------------------------------------------
// PoB2 parity comparison engine (100% pure & offline-testable)

function numbersEqual(actual, expected, isFloat32 = false) {
  if (actual === expected) return true
  if (typeof actual !== 'number' || typeof expected !== 'number') return false
  if (isFloat32) {
    if (Math.fround(actual) === Math.fround(expected)) return true
    const scale = Math.max(1, Math.abs(actual), Math.abs(expected))
    return Math.abs(actual - expected) <= 1e-6 * scale
  }
  return Math.abs(actual - expected) <= 1e-9
}

export const DOCUMENTED_POB_DELTAS = [
  {
    id: 'pob2-combo-temp-additional-stat-sets',
    match: ({ category, entity, field, extractedValue, pobValue }) =>
      category === 'minion_skills' &&
      entity === 'MeleeAtAnimationSpeedComboTEMP' &&
      field === 'stat_sets.length' &&
      extractedValue === 6 &&
      pobValue === 1,
    reason:
      'Live 1.0.0.1 GrantedEffects[1611] links 5 additional combo-stage stat sets (80/70/60/50/40 = 0.8x to 0.4x) omitted by PoB2 spectre.lua#L3647-L3684, which exports only stat_sets[0] (Basic Attack 1.0x)',
  },
]

export function compareWithPob(extracted, pobReference, documentedRules = DOCUMENTED_POB_DELTAS) {
  const results = {
    totalChecks: 0,
    exactMatches: 0,
    documentedDeltas: [],
    mismatches: [],
    byCategory: {
      active_skills: { checks: 0, matches: 0, documented: 0, mismatches: 0 },
      actors: { checks: 0, matches: 0, documented: 0, mismatches: 0 },
      minion_skills: { checks: 0, matches: 0, documented: 0, mismatches: 0 },
      supports: { checks: 0, matches: 0, documented: 0, mismatches: 0 },
    },
  }

  function recordMismatch(category, entity, field, extractedValue, pobValue, reason, prov = undefined) {
    results.totalChecks++
    results.byCategory[category].checks++
    results.byCategory[category].mismatches++
    results.mismatches.push({ category, entity, field, extractedValue, pobValue, provenance: prov, reason })
  }

  function checkExact(category, entity, field, extractedValue, pobValue, reason = 'Unexplained mismatch') {
    results.totalChecks++
    results.byCategory[category].checks++
    if (extractedValue === pobValue) {
      results.exactMatches++
      results.byCategory[category].matches++
      return
    }
    const rule = documentedRules.find(r => r.match({ category, entity, field, extractedValue, pobValue }))
    if (rule) {
      results.byCategory[category].documented++
      results.documentedDeltas.push({ category, entity, field, extractedValue, pobValue, ruleId: rule.id, reason: rule.reason })
      return
    }
    results.byCategory[category].mismatches++
    results.mismatches.push({ category, entity, field, extractedValue, pobValue, reason })
  }

  function check(category, entity, field, prov, pobValue, { isFloat32 = false } = {}) {
    results.totalChecks++
    results.byCategory[category].checks++
    const extractedValue = prov?.value
    if (extractedValue === undefined) {
      results.byCategory[category].mismatches++
      results.mismatches.push({ category, entity, field, extractedValue, pobValue, provenance: prov, reason: 'Missing in extracted .datc64 data' })
      return
    }
    if (pobValue === undefined) {
      results.byCategory[category].mismatches++
      results.mismatches.push({ category, entity, field, extractedValue, pobValue, provenance: prov, reason: 'Missing in PoB2 reference' })
      return
    }
    if (numbersEqual(extractedValue, pobValue, isFloat32)) {
      results.exactMatches++
      results.byCategory[category].matches++
      return
    }
    const rule = documentedRules.find(r => r.match({ category, entity, field, extractedValue, pobValue }))
    if (rule) {
      results.byCategory[category].documented++
      results.documentedDeltas.push({
        category,
        entity,
        field,
        extractedValue,
        pobValue,
        ruleId: rule.id,
        reason: rule.reason,
        provenance: prov,
      })
      return
    }
    results.byCategory[category].mismatches++
    results.mismatches.push({ category, entity, field, extractedValue, pobValue, provenance: prov, reason: 'Unexplained numeric mismatch' })
  }

  function compareSkillEntity(category, entityKey, ext, pobSkill, pobGem) {
    if (!pobSkill) {
      recordMismatch(category, entityKey, 'skill', ext.granted_effect_id, null, 'Skill missing in PoB2 Lua')
      return
    }
    if (ext.gem) {
      if (!pobGem) {
        if (!ext.granted_by) {
          recordMismatch(category, entityKey, 'gem', ext.gem.base_item_id, null, 'Gem missing in PoB2 Gems.lua')
        }
      } else {
        checkExact(category, entityKey, 'gem.game_id', ext.gem.base_item_id, pobGem.gameId, 'Gem gameId mismatch')
        check(category, entityKey, 'gem.req_str', ext.gem.req_str, pobGem.reqStr)
        check(category, entityKey, 'gem.req_dex', ext.gem.req_dex, pobGem.reqDex)
        check(category, entityKey, 'gem.req_int', ext.gem.req_int, pobGem.reqInt)
        check(category, entityKey, 'gem.tier', ext.gem.tier, pobGem.Tier)
      }
    } else if (pobGem) {
      recordMismatch(category, entityKey, 'gem', null, pobGem.gameId, 'Unexpected PoB2 gem entry for non-gem skill')
    }

    if (pobSkill.castTime !== undefined || (ext.cast_time && ext.cast_time.value !== 0)) {
      check(category, entityKey, 'cast_time', ext.cast_time, pobSkill.castTime)
    }

    const qStatKeys = new Set([
      ...Object.keys(ext.quality_stats ?? {}),
      ...Object.keys(pobSkill.qualityStats ?? {}),
    ])
    for (const statId of [...qStatKeys].sort()) {
      check(category, entityKey, `quality_stats.${statId}`, ext.quality_stats?.[statId], pobSkill.qualityStats?.[statId])
    }

    const extLevelKeys = Object.keys(ext.levels ?? {}).map(Number)
    const maxExtractedLevel = extLevelKeys.length ? Math.max(...extLevelKeys) : 1
    const levelKeys = new Set([
      ...Object.keys(ext.levels ?? {}),
      ...Object.keys(pobSkill.levels ?? {}).filter(lvl => {
        const n = Number(lvl)
        return n >= 1 && n <= maxExtractedLevel
      }),
    ])
    for (const lvl of [...levelKeys].sort((a, b) => Number(a) - Number(b))) {
      const lvlData = ext.levels?.[lvl]
      const pobLvl = pobSkill.levels?.[lvl]
      if (!lvlData || !pobLvl) {
        recordMismatch(
          category,
          entityKey,
          `levels.${lvl}`,
          lvlData ? 'present' : undefined,
          pobLvl ? 'present' : undefined,
          !lvlData ? 'Level present in PoB2 but missing in extracted data' : 'Level present in extracted data but missing in PoB2',
        )
        continue
      }
      if (lvlData.spirit_reservation_flat || pobLvl.spiritReservationFlat !== undefined) {
        check(category, entityKey, `levels.${lvl}.spirit_reservation_flat`, lvlData.spirit_reservation_flat, pobLvl.spiritReservationFlat)
      }
      if (lvlData.mana_multiplier || pobLvl.manaMultiplier !== undefined) {
        check(category, entityKey, `levels.${lvl}.mana_multiplier`, lvlData.mana_multiplier, pobLvl.manaMultiplier)
      }
      if (lvlData.reservation_multiplier || pobLvl.reservationMultiplier !== undefined) {
        check(category, entityKey, `levels.${lvl}.reservation_multiplier`, lvlData.reservation_multiplier, pobLvl.reservationMultiplier)
      }
      if (lvlData.cooldown || pobLvl.cooldown !== undefined) {
        check(category, entityKey, `levels.${lvl}.cooldown`, lvlData.cooldown, pobLvl.cooldown)
      }
      if (pobLvl.storedUses !== undefined || (lvlData.stored_uses && lvlData.stored_uses.value > 1)) {
        check(category, entityKey, `levels.${lvl}.stored_uses`, lvlData.stored_uses, pobLvl.storedUses)
      }
    }

    const extSetCount = ext.stat_sets?.length ?? 0
    const pobSetCount = pobSkill.statSets?.length ?? 0
    checkExact(category, entityKey, 'stat_sets.length', extSetCount, pobSetCount, 'Stat-set count mismatch')
    const commonSets = Math.min(extSetCount, pobSetCount)
    for (let i = 0; i < commonSets; i++) {
      const extSet = ext.stat_sets[i]
      const pobSet = pobSkill.statSets[i]
      const prefix = `stat_sets[${i}]`
      if (pobSet.baseEffectiveness !== undefined) {
        check(category, entityKey, `${prefix}.base_effectiveness`, extSet.base_effectiveness, pobSet.baseEffectiveness, { isFloat32: true })
      }
      if (pobSet.incrementalEffectiveness !== undefined) {
        check(category, entityKey, `${prefix}.incremental_effectiveness`, extSet.incremental_effectiveness, pobSet.incrementalEffectiveness, { isFloat32: true })
      }
      if (pobSet.damageIncrementalEffectiveness !== undefined) {
        check(category, entityKey, `${prefix}.damage_incremental_effectiveness`, extSet.damage_incremental_effectiveness, pobSet.damageIncrementalEffectiveness, { isFloat32: true })
      }

      const constStatKeys = new Set([
        ...Object.keys(extSet.constant_stats ?? {}),
        ...Object.keys(pobSet.constantStats ?? {}),
      ])
      for (const statId of [...constStatKeys].sort()) {
        check(category, entityKey, `${prefix}.constant_stats.${statId}`, extSet.constant_stats?.[statId], pobSet.constantStats?.[statId])
      }

      const extSetLevelKeys = Object.keys(extSet.levels ?? {}).map(Number)
      const maxSetLevel = extSetLevelKeys.length ? Math.max(...extSetLevelKeys) : maxExtractedLevel
      const setLevelKeys = new Set([
        ...Object.keys(extSet.levels ?? {}),
        ...Object.keys(pobSet.levels ?? {}).filter(lvl => {
          const n = Number(lvl)
          return n >= 1 && n <= maxSetLevel
        }),
      ])
      for (const lvl of [...setLevelKeys].sort((a, b) => Number(a) - Number(b))) {
        const lvlData = extSet.levels?.[lvl]
        const pobSetLvl = pobSet.levels?.[lvl]
        const pobSkillLvl = pobSkill.levels?.[lvl]
        if (!lvlData || !pobSetLvl) {
          recordMismatch(
            category,
            entityKey,
            `${prefix}.levels.${lvl}`,
            lvlData ? 'present' : undefined,
            pobSetLvl ? 'present' : undefined,
            !lvlData ? 'StatSet level present in PoB2 but missing in extracted data' : 'StatSet level present in extracted data but missing in PoB2',
          )
          continue
        }
        const expectedCrit = i === 0
          ? (pobSkillLvl?.critChance ?? pobSetLvl?.critChance ?? (!pobSkillLvl ? pobSkill.levels?.['1']?.critChance : undefined))
          : pobSetLvl?.critChance
        if (lvlData.crit_chance || expectedCrit !== undefined) {
          check(category, entityKey, `${prefix}.levels.${lvl}.crit_chance`, lvlData.crit_chance, expectedCrit)
        }
        const expectedMulti = i === 0 ? (pobSkillLvl?.baseMultiplier ?? pobSetLvl?.baseMultiplier) : pobSetLvl?.baseMultiplier
        if (lvlData.base_multiplier || expectedMulti !== undefined) {
          check(category, entityKey, `${prefix}.levels.${lvl}.base_multiplier`, lvlData.base_multiplier, expectedMulti)
        }

        const extStatMap = {}
        for (const [statId, prov] of Object.entries(lvlData.float_stats ?? {})) {
          extStatMap[statId] = { prov, isFloat32: true, kind: 'float_stats' }
        }
        for (const [statId, prov] of Object.entries(lvlData.additional_stats ?? {})) {
          extStatMap[statId] = { prov, isFloat32: false, kind: 'additional_stats' }
        }
        const pobStatValues = pobSetLvl.statValues ?? {}
        const allLvlStatKeys = new Set([
          ...Object.keys(extStatMap),
          ...Object.keys(pobStatValues),
        ])
        for (const statId of [...allLvlStatKeys].sort()) {
          const extEntry = extStatMap[statId]
          const fieldKind = extEntry?.kind ?? 'level_stats'
          check(
            category,
            entityKey,
            `${prefix}.levels.${lvl}.${fieldKind}.${statId}`,
            extEntry?.prov,
            pobStatValues[statId],
            { isFloat32: Boolean(extEntry?.isFloat32) },
          )
        }
      }
    }
  }

  for (const [id, ext] of Object.entries(extracted.active_skills ?? {})) {
    const pobSkill = pobReference.skills?.[ext.granted_effect_id]
    const pobGem = pobReference.gems?.[ext.granted_effect_id]
    compareSkillEntity('active_skills', id, ext, pobSkill, pobGem)
  }

  for (const [id, ext] of Object.entries(extracted.actors ?? {})) {
    const pobActor = pobReference.actors?.[ext.pob_key]
    if (!pobActor) {
      results.totalChecks++
      results.byCategory.actors.checks++
      results.byCategory.actors.mismatches++
      results.mismatches.push({ category: 'actors', entity: id, field: 'actor', extractedValue: ext.pob_key, pobValue: null, reason: 'Actor missing in PoB2 Lua' })
      continue
    }
    check('actors', id, 'life', ext.life, pobActor.life)
    if (ext.energy_shield || pobActor.energyShield !== undefined) {
      check('actors', id, 'energy_shield', ext.energy_shield, pobActor.energyShield)
    }
    check('actors', id, 'damage', ext.damage, pobActor.damage)
    check('actors', id, 'damage_spread', ext.damage_spread, pobActor.damageSpread)
    check('actors', id, 'attack_time', ext.attack_time, pobActor.attackTime)
    check('actors', id, 'attack_range', ext.attack_range, pobActor.attackRange)
    check('actors', id, 'crit_chance', ext.crit_chance, pobActor.critChance)
    if (ext.pob_pre10_spectre_reservation) {
      check('actors', id, 'pob_pre10_spectre_reservation', ext.pob_pre10_spectre_reservation, pobActor.spectreReservation)
    }
  }

  for (const [id, ext] of Object.entries(extracted.minion_skills ?? {})) {
    const pobSkill = pobReference.skills?.[ext.granted_effect_id]
    compareSkillEntity('minion_skills', id, ext, pobSkill, null)
  }

  for (const [name, ext] of Object.entries(extracted.supports ?? {})) {
    const pobSkill = pobReference.skills?.[ext.granted_effect_id]
    const pobGem = pobReference.gems?.[ext.granted_effect_id]
    compareSkillEntity('supports', name, ext, pobSkill, pobGem)
  }

  return results
}

export async function loadPobReference(lock, { pobCacheDir = DEFAULT_POB_CACHE_DIR, fetchImpl = globalThis.fetch } = {}) {
  const commit = lock.pob2.commit
  const fetcher = createPobFetcher({ cacheDir: pobCacheDir, fetchImpl })
  const neededFiles = new Set([
    'src/Data/Gems.lua',
    'src/Data/Minions.lua',
    'src/Data/Spectres.lua',
    ...MODELED_ACTIVE_SKILLS.map(s => s.pobSkillFile),
    ...MODELED_MINION_SKILLS.map(s => s.pobSkillFile),
    ...MODELED_SUPPORTS.map(s => s.pobSkillFile),
  ])
  const fileTexts = new Map()
  await Promise.all([...neededFiles].map(async path => {
    const text = await fetcher.get(commit, path)
    if (text == null) throw new Error(`Pinned PoB2 file not found: ${path} at ${commit}`)
    fileTexts.set(path, text)
  }))

  const gemsText = fileTexts.get('src/Data/Gems.lua')
  const skills = {}
  const gems = {}
  for (const spec of [...MODELED_ACTIVE_SKILLS, ...MODELED_SUPPORTS]) {
    skills[spec.grantedEffectId] = parsePobSkillBlock(fileTexts.get(spec.pobSkillFile), spec.grantedEffectId)
    const gem = parsePobGemByGrantedEffect(gemsText, spec.grantedEffectId, spec.gemId)
    if (gem) gems[spec.grantedEffectId] = gem
  }
  for (const spec of MODELED_MINION_SKILLS) {
    skills[spec.id] = parsePobSkillBlock(fileTexts.get(spec.pobSkillFile), spec.id)
  }

  const actors = {}
  for (const spec of MODELED_ACTORS) {
    actors[spec.pobKey] = parsePobActorBlock(fileTexts.get(spec.pobFile), spec.pobKey)
  }

  return { commit, skills, gems, actors, fetchStats: { ...fetcher.stats } }
}

export function formatVerificationReport(result, { patch, pobCommit } = {}) {
  const lines = []
  lines.push(`PoE2 ${patch ?? '(unknown)'} .datc64 vs PoB2 ${(pobCommit ?? '').slice(0, 8)} parity check`)
  lines.push(`  Total numeric checks : ${result.totalChecks}`)
  lines.push(`  Exact matches        : ${result.exactMatches}`)
  lines.push(`  Documented deltas    : ${result.documentedDeltas.length}`)
  lines.push(`  Unexplained mismatch : ${result.mismatches.length}`)
  lines.push('')
  for (const [cat, stats] of Object.entries(result.byCategory)) {
    lines.push(`  ${cat.padEnd(14)} checks=${stats.checks} exact=${stats.matches} documented=${stats.documented} mismatches=${stats.mismatches}`)
  }
  if (result.documentedDeltas.length) {
    lines.push('', 'Documented deltas:')
    for (const d of result.documentedDeltas) {
      lines.push(`  - [${d.ruleId}] ${d.category}/${d.entity}.${d.field}: dat=${d.extractedValue}, pob=${d.pobValue} (${d.reason})`)
    }
  }
  if (result.mismatches.length) {
    lines.push('', 'Unexplained mismatches:')
    for (const m of result.mismatches) {
      lines.push(`  - ${m.category}/${m.entity}.${m.field}: dat=${m.extractedValue}, pob=${m.pobValue} (${m.reason})`)
    }
  }
  return `${lines.join('\n')}\n`
}

// ---------------------------------------------------------------------------
// CLI

export const USAGE = `Usage: node extract-game-data.mjs [options]

Local, on-demand PoE2 .datc64 extractor for Summoner of Exile's modeled minions,
Spectres, and support gems. Caches raw CDN bundles in the OS temp directory and
never commits raw tables or art into the repository.

Options:
  --patch <ver>          PoE2 patch version (default: data/upstream.lock.json, or ${DEFAULT_RECOMMENDED_SUPPORTS_PATCH} with --recommended-supports)
  --recommended-supports Extract in-game Recommended Support Gems (SkillGemSupports, Tiers 1-5)
  --out <file>           Write deterministic derived JSON to <file>
  --verify-pob           Verify exact numeric parity against pinned PoB2 Lua tables
  --cache-dir <dir>      CDN bundle & schema cache (default: ${DEFAULT_CACHE_DIR})
  --pob-cache-dir <dir>  PoB2 Lua cache for --verify-pob (default: ${DEFAULT_POB_CACHE_DIR})
  --steam <dir>          Read Bundles2/ from a local PoE2 Steam install instead of CDN
  --lock <file>          Path to upstream.lock.json (default: ../data/upstream.lock.json)
  --allow-schema-drift   Allow a newer dat-schema release whose SHA-256 differs from the lockfile
  -h, --help             Show this help
`

export function parseArgs(argv) {
  const options = {
    patch: null,
    recommendedSupports: false,
    out: null,
    verifyPob: false,
    cacheDir: DEFAULT_CACHE_DIR,
    pobCacheDir: DEFAULT_POB_CACHE_DIR,
    steamDir: null,
    lockPath: DEFAULT_LOCK_PATH,
    allowSchemaDrift: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const eqIdx = arg.startsWith('--') ? arg.indexOf('=') : -1
    const [flag, inline] = eqIdx >= 0 ? [arg.slice(0, eqIdx), arg.slice(eqIdx + 1)] : [arg, null]
    const value = () => {
      if (inline != null) return inline
      const next = argv[++i]
      if (next == null || next.startsWith('--')) throw new Error(`${flag} needs a value`)
      return next
    }
    if (flag === '-h' || flag === '--help') options.help = true
    else if (flag === '--patch') options.patch = assertSafePatchVersion(value())
    else if (flag === '--recommended-supports') options.recommendedSupports = true
    else if (flag === '--out') options.out = resolve(value())
    else if (flag === '--verify-pob') options.verifyPob = true
    else if (flag === '--cache-dir') options.cacheDir = assertCacheDirOutsideRepo(value(), '--cache-dir')
    else if (flag === '--pob-cache-dir') options.pobCacheDir = assertCacheDirOutsideRepo(value(), '--pob-cache-dir')
    else if (flag === '--steam') options.steamDir = resolve(value())
    else if (flag === '--lock') options.lockPath = resolve(value())
    else if (flag === '--allow-schema-drift') options.allowSchemaDrift = true
    else throw new Error(`Unknown option ${flag}`)
  }
  return options
}

export async function main(argv = process.argv.slice(2), { stdout = process.stdout, stderr = process.stderr, fetchImpl = globalThis.fetch } = {}) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    stderr.write(`${error.message}\n\n${USAGE}`)
    return 2
  }
  if (options.help) { stdout.write(USAGE); return 0 }

  const lock = readLockfile(options.lockPath)
  assertInstalledExtractorMatchesLock(lock)
  const patch = options.patch ?? (options.recommendedSupports ? DEFAULT_RECOMMENDED_SUPPORTS_PATCH : lock.poe2_patch)
  assertSafePatchVersion(patch)

  const { schema, sha256: schemaSha256, fromCache: schemaFromCache } = await loadSchema(lock, {
    cacheDir: options.cacheDir,
    allowSchemaDrift: options.allowSchemaDrift,
    fetchImpl,
  })
  const schemaDrift = schemaSha256 !== lock.dat_schema.schema_sha256
  stderr.write(`Schema ${schemaSha256.slice(0, 12)} (${schemaFromCache ? 'cache' : 'network'}${schemaDrift ? ', DRIFT' : ''})\n`)

  const bundleLoader = options.steamDir
    ? createSteamBundleLoader(options.steamDir)
    : createCdnBundleLoader({
      patch,
      cdnBaseUrl: lock.poe2_cdn_base_url,
      cacheDir: options.cacheDir,
      fetchImpl,
      log: msg => stderr.write(`${msg}\n`),
    })
  const fileLoader = await FileLoader.create(bundleLoader)
  const sources = {
    poe2_patch: patch,
    schema_commit: lock.dat_schema.commit,
    schema_sha256: schemaSha256,
    schema_drift: schemaDrift,
    pob2_commit: lock.pob2.commit,
    extractor_package: lock.extractor.package,
    extractor_version: INSTALLED_EXTRACTOR_VERSION,
  }

  if (options.recommendedSupports) {
    const extracted = await extractRecommendedSupports({ patch, loader: fileLoader, schema, sources })
    const totalEntries = Object.values(extracted.skills).reduce(
      (sum, skill) => sum + Object.values(skill.tiers).reduce((tierSum, list) => tierSum + list.length, 0),
      0,
    )
    stderr.write(
      `Extracted recommended supports for patch ${patch}: ${Object.keys(extracted.skills).length} active skills, ` +
      `${totalEntries} Tier 1-5 recommendations (bundles: ${bundleLoader.stats.network} network, ${bundleLoader.stats.disk} cache)\n`,
    )
    if (options.out) {
      mkdirSync(dirname(options.out), { recursive: true })
      writeFileSync(options.out, stableStringify(extracted))
      stderr.write(`Wrote recommended supports to ${options.out}\n`)
    } else {
      stdout.write(stableStringify(extracted))
    }
    return 0
  }

  const extracted = await extractModeledData({ patch, loader: fileLoader, schema, sources })
  stderr.write(
    `Extracted patch ${patch}: ${Object.keys(extracted.active_skills).length} active skills, ` +
    `${Object.keys(extracted.actors).length} actors, ${Object.keys(extracted.minion_skills).length} minion/Spectre skills, ` +
    `${Object.keys(extracted.supports).length} supports ` +
    `(bundles: ${bundleLoader.stats.network} network, ${bundleLoader.stats.disk} cache)\n`,
  )

  if (options.out) {
    mkdirSync(dirname(options.out), { recursive: true })
    writeFileSync(options.out, stableStringify(extracted))
    stderr.write(`Wrote derived data to ${options.out}\n`)
  }

  if (options.verifyPob) {
    const pobReference = await loadPobReference(lock, { pobCacheDir: options.pobCacheDir, fetchImpl })
    const comparison = compareWithPob(extracted, pobReference)
    stdout.write(formatVerificationReport(comparison, { patch, pobCommit: pobReference.commit }))
    if (comparison.mismatches.length > 0) return 1
  } else if (!options.out) {
    stdout.write(stableStringify(extracted))
  }

  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code }, error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1 })
}
