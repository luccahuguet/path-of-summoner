// Pure Path of Building PoE2 code codec and mapper: no DOM, so Node tests import it directly.
// Format verified against PathOfBuildingCommunity/PathOfBuilding-PoE2 v0.25.0 (commit 9a094f8085).
import { getAscendancyMeta, maxEffectiveGemLevel } from './minion-budget.ts'
import { prepareMinionComparison, type MinionComparisonResearch } from './minion-comparison.ts'
import { defaultGemLevel, defaultGemQuality, defaultProgressionStage, defaultPublicJournal, defaultSupportSockets, isUndeadMinion, matchesProgressionStagePreset, normalizeSkillGemsByLevel, omitDisabledMinionOverrides, reservationPassives, retiredReservationPassives, supportSocketRange, usesUncutSkillGem, type PlanningOverrides, type PlanningSnapshot } from './minion-planning.ts'
import { canonicalShareOverrides, publicDefaultBudget, publicDefaultLevels } from './share-url.ts'

export const pobTargetVersion = '0_1'
export const pobLoyalPackNodeId = 10694
export const maxPobCodeChars = 512_000
export const maxPobXmlBytes = 2_000_000
const maxXmlNodes = 50_000
const maxXmlDepth = 64
const maxLabelChars = 80
const maxInlineListItems = 10
const maxReportItems = 20
// Keep XML entity escaping/unescaping free of literal semicolons in source string literals
// so web/test-website-copy.mjs enforces semicolon-free website copy across web/src/*.
const semi = String.fromCharCode(59)

export interface PobSkillMapping {
  groupId: string
  skillId: string
  gemId: string
  variantId: string
  nameSpec: string
  skillMinion?: string
  // Additional actor IDs accepted on PoB2 import when the calculator's extracted actor differs from PoB2's registered ID.
  skillMinionAliases?: readonly string[]
  grantedBy?: 'sceptre' | 'ascendancy'
}

export interface PobSupportMapping {
  name: string
  skillId: string
  gemId: string
  variantId: string
}

// Verified directly against PoB2 v0.25.0 src/Data/Gems.lua and src/Data/Spectres.lua.
export const pobSkillMappings: readonly PobSkillMapping[] = [
  { groupId: 'sniper', skillId: 'SummonSkeletalSnipersPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalSniper', variantId: 'SkeletalSniper', nameSpec: 'Skeletal Sniper' },
  { groupId: 'warrior', skillId: 'SummonSkeletalWarriorsPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalWarriorWeaponSkill', variantId: 'SkeletalWarrior', nameSpec: 'Skeletal Warrior', grantedBy: 'sceptre' },
  { groupId: 'frost-mage', skillId: 'SummonSkeletalFrostMagesPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalFrostMage', variantId: 'SkeletalFrostMage', nameSpec: 'Skeletal Frost Mage' },
  { groupId: 'storm-mage', skillId: 'SummonSkeletalStormMagesPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalStormMage', variantId: 'SkeletalStormMage', nameSpec: 'Skeletal Storm Mage' },
  { groupId: 'frost-wraith', skillId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', variantId: 'SummonSpectre', nameSpec: 'Spectre: Frost Wraith', skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre' },
  { groupId: 'lightning-wraith', skillId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', variantId: 'SummonSpectre', nameSpec: 'Spectre: Lightning Wraith', skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyLightningSpectre' },
  { groupId: 'vaal-guard', skillId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', variantId: 'SummonSpectre', nameSpec: 'Spectre: Vaal Guard', skillMinion: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving' },
  { groupId: 'gargantuan-wasp', skillId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', variantId: 'SummonSpectre', nameSpec: 'Spectre: Gargantuan Wasp', skillMinion: 'Metadata/Monsters/PlagueBringer/TwilightOrderPlagueBringer' },
  { groupId: 'plague-harvester', skillId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', variantId: 'SummonSpectre', nameSpec: 'Spectre: Plague Harvester', skillMinion: 'Metadata/Monsters/PlagueBringer/PlagueBringer' },
  { groupId: 'powered-zealot', skillId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', variantId: 'SummonSpectre', nameSpec: 'Spectre: Powered Zealot', skillMinion: 'Metadata/Monsters/VaalMonsters/Zealots/VaalZealotSpearLightning' },
  { groupId: 'unearthed-runecaster', skillId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', variantId: 'SummonSpectre', nameSpec: 'Spectre: Unearthed Runecaster', skillMinion: 'Metadata/Monsters/LeagueExpeditionNew/MercurialArmour/MercurialArmourCaster' },
  { groupId: 'faridun-impaler', skillId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', variantId: 'SummonSpectre', nameSpec: 'Spectre: Faridun Impaler', skillMinion: 'Metadata/Monsters/Mutewind/MutewindWomanSpearCorrodedEliteSpectre_' },
  { groupId: 'forgotten-stag', skillId: 'SummonSpectrePlayer', gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre', variantId: 'SummonSpectre', nameSpec: 'Spectre: Forgotten Stag', skillMinion: 'Metadata/Monsters/LeagueRitual/DryadFaction/DruidicFallenStag', skillMinionAliases: ['Metadata/Monsters/FallenGods/FallenStag'] },
  { groupId: 'arsonist', skillId: 'SummonSkeletalArsonistsPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalArsonist', variantId: 'SkeletalArsonist', nameSpec: 'Skeletal Arsonist' },
  { groupId: 'reaver', skillId: 'SummonSkeletalReaversPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalReaver', variantId: 'SkeletalReaver', nameSpec: 'Skeletal Reaver' },
  { groupId: 'brute', skillId: 'SummonSkeletalBrutesPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalBrute', variantId: 'SkeletalBrute', nameSpec: 'Skeletal Brute' },
  { groupId: 'cleric', skillId: 'SummonSkeletalClericsPlayer', gemId: 'Metadata/Items/Gems/SkillGemSkeletalCleric', variantId: 'SkeletalCleric', nameSpec: 'Skeletal Cleric' },
  { groupId: 'hound', skillId: 'SummonInfernalHoundPlayer', gemId: 'Metadata/Items/Gem/SkillGemAscendancySummonInfernalHound', variantId: 'AscendancySummonInfernalHound', nameSpec: 'Summon Infernal Hound', grantedBy: 'ascendancy' },
  { groupId: 'wolf-pack', skillId: 'WolfPackPlayer', gemId: 'Metadata/Items/Gems/SkillGemWolfPack', variantId: 'WolfPack', nameSpec: 'Wolf Pack' },
  { groupId: 'rhoa-companion', skillId: 'RhoaMountPlayer', gemId: 'Metadata/Items/Gems/SkillGemRhoaMount', variantId: 'RhoaMount', nameSpec: 'Rhoa Mount' },
  { groupId: 'ravenous-swarm', skillId: 'RavenousSwarmPlayer', gemId: 'Metadata/Items/Gem/SkillGemRavenousSwarm', variantId: 'RavenousSwarm', nameSpec: 'Ravenous Swarm' },
]

export const pobSupportMappings: readonly PobSupportMapping[] = [
  { name: 'Heavy Swing', skillId: 'SupportMeleePhysicalDamagePlayer', gemId: 'Metadata/Items/Gems/SupportGemHeavySwing', variantId: 'MeleePhysicalDamageSupport' },
  { name: 'Heft', skillId: 'SupportHeftPlayer', gemId: 'Metadata/Items/Gem/SupportGemHeft', variantId: 'HeftSupport' },
  { name: 'Brutality I', skillId: 'SupportBrutalityPlayer', gemId: 'Metadata/Items/Gems/SupportGemBrutality', variantId: 'BrutalitySupport' },
  { name: 'Brutality II', skillId: 'SupportBrutalityPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemBrutalityTwo', variantId: 'BrutalitySupportTwo' },
  { name: 'Cold Attunement', skillId: 'SupportAddedColdDamagePlayer', gemId: 'Metadata/Items/Gems/SupportGemColdInfusion', variantId: 'AddedColdDamageSupport' },
  { name: 'Lightning Attunement', skillId: 'SupportAddedLightningDamagePlayer', gemId: 'Metadata/Items/Gems/SupportGemLightningInfusion', variantId: 'AddedLightningDamageSupport' },
  { name: 'Fire Attunement', skillId: 'SupportAddedFireDamagePlayer', gemId: 'Metadata/Items/Gems/SupportGemFireInfusion', variantId: 'AddedFireDamageSupport' },
  { name: 'Rapid Casting I', skillId: 'SupportRapidCastingPlayer', gemId: 'Metadata/Items/Gems/SupportGemArcaneTempo', variantId: 'RapidCastingSupport' },
  { name: 'Rapid Casting II', skillId: 'SupportRapidCastingPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemArcaneTempoTwo', variantId: 'RapidCastingSupportTwo' },
  { name: 'Controlled Destruction', skillId: 'SupportControlledDestructionPlayer', gemId: 'Metadata/Items/Gems/SupportGemControlledDestruction', variantId: 'ControlledDestructionSupport' },
  { name: 'Multishot I', skillId: 'SupportMultishotPlayer', gemId: 'Metadata/Items/Gems/SupportGemScattershot', variantId: 'MultishotSupport' },
  { name: 'Multishot II', skillId: 'SupportMultishotPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemScattershotTwo', variantId: 'MultishotSupportTwo' },
  { name: 'Elemental Armament I', skillId: 'SupportElementalArmamentPlayer', gemId: 'Metadata/Items/Gems/SupportGemPrimalArmament', variantId: 'ElementalArmamentSupport' },
  { name: 'Elemental Armament II', skillId: 'SupportElementalArmamentPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemPrimalArmamentTwo', variantId: 'ElementalArmamentSupportTwo' },
  { name: 'Elemental Penetration', skillId: 'SupportElementalPenetrationPlayer', gemId: 'Metadata/Items/Gems/SupportGemElementalPenetration', variantId: 'ElementalPenetrationSupport' },
  { name: 'Meat Shield I', skillId: 'SupportMeatShieldPlayer', gemId: 'Metadata/Items/Gems/SupportGemMeatShield', variantId: 'MeatShieldSupport' },
  { name: 'Meat Shield II', skillId: 'SupportMeatShieldPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemMeatShieldTwo', variantId: 'MeatShieldSupportTwo' },
  { name: 'Feeding Frenzy I', skillId: 'SupportFeedingFrenzyPlayer', gemId: 'Metadata/Items/Gems/SupportGemFeedingFrenzy', variantId: 'FeedingFrenzySupport' },
  { name: 'Feeding Frenzy II', skillId: 'SupportFeedingFrenzyPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemFeedingFrenzyTwo', variantId: 'FeedingFrenzySupportTwo' },
  { name: 'Deep Freeze', skillId: 'SupportLastingFrostPlayer', gemId: 'Metadata/Items/Gems/SupportGemDeepFreeze', variantId: 'LastingFrostSupport' },
  { name: 'Pierce I', skillId: 'SupportPiercePlayer', gemId: 'Metadata/Items/Gems/SupportGemPierce', variantId: 'PierceSupport' },
  { name: 'Pierce II', skillId: 'SupportPiercePlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemPierceTwo', variantId: 'PierceSupportTwo' },
  { name: 'Elemental Army', skillId: 'SupportElementalArmyPlayer', gemId: 'Metadata/Items/Gems/SupportGemElementalArmy', variantId: 'ElementalArmySupport' },
  { name: 'Last Gasp', skillId: 'SupportLastGaspPlayer', gemId: 'Metadata/Items/Gem/SupportGemLastGasp', variantId: 'LastGaspSupport' },
  { name: 'Maim', skillId: 'SupportMaimPlayer', gemId: 'Metadata/Items/Gems/SupportGemMaim', variantId: 'MaimSupport' },
  { name: 'Magnified Area I', skillId: 'SupportMagnifiedAreaPlayer', gemId: 'Metadata/Items/Gems/SupportGemMagnifiedEffect', variantId: 'MagnifiedAreaSupport' },
  { name: 'Magnified Area II', skillId: 'SupportMagnifiedAreaPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemMagnifiedEffectTwo', variantId: 'MagnifiedAreaSupportTwo' },
  { name: 'Muster', skillId: 'SupportMusterPlayer', gemId: 'Metadata/Items/Gem/SupportGemMuster', variantId: 'MusterSupport' },
  { name: 'Loyalty', skillId: 'SupportLoyaltyPlayer', gemId: 'Metadata/Items/Gem/SupportGemLoyalty', variantId: 'LoyaltySupport' },
  { name: 'Rage I', skillId: 'SupportRagePlayer', gemId: 'Metadata/Items/Gems/SupportGemRage', variantId: 'RageSupport' },
  { name: 'Rage II', skillId: 'SupportRagePlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemRageTwo', variantId: 'RageSupportTwo' },
  { name: 'Rapid Attacks I', skillId: 'SupportRapidAttacksPlayer', gemId: 'Metadata/Items/Gems/SupportGemMartialTempo', variantId: 'RapidAttacksSupport' },
  { name: 'Rapid Attacks II', skillId: 'SupportRapidAttacksPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemMartialTempoTwo', variantId: 'RapidAttacksSupportTwo' },
  { name: 'Corrosion', skillId: 'SupportCorrosionPlayer', gemId: 'Metadata/Items/Gems/SupportGemCorrosion', variantId: 'Corrosion' },
  { name: 'Escalating Poison', skillId: 'SupportEscalatingPoisonPlayer', gemId: 'Metadata/Items/Gems/SupportGemComorbidity', variantId: 'EscalatingPoisonSupport' },
  { name: 'Deadly Poison I', skillId: 'SupportDeadlyPoisonPlayer', gemId: 'Metadata/Items/Gems/SupportGemDeadlyPoison', variantId: 'DeadlyPoisonSupport' },
  { name: 'Deadly Poison II', skillId: 'SupportDeadlyPoisonPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemDeadlyPoisonTwo', variantId: 'DeadlyPoisonSupportTwo' },
  { name: 'Swift Affliction I', skillId: 'SupportSwiftAfflictionPlayer', gemId: 'Metadata/Items/Gem/SupportGemSwiftAffliction', variantId: 'SwiftAfflictionSupport' },
  { name: 'Swift Affliction II', skillId: 'SupportSwiftAfflictionPlayerTwo', gemId: 'Metadata/Items/Gem/SupportGemSwiftAfflictionTwo', variantId: 'SwiftAfflictionSupportTwo' },
  { name: 'Armour Demolisher I', skillId: 'SupportArmourDemolisherPlayer', gemId: 'Metadata/Items/Gems/SupportGemDemolisher', variantId: 'ArmourDemolisherSupport' },
  { name: 'Armour Demolisher II', skillId: 'SupportArmourDemolisherPlayerTwo', gemId: 'Metadata/Items/Gems/SupportGemDemolisherTwo', variantId: 'ArmourDemolisherSupportTwo' },
  { name: 'Minion Mastery', skillId: 'SupportMinionMasteryPlayer', gemId: 'Metadata/Items/Gems/SupportGemMinionMastery', variantId: 'MinionMasterySupport' },
]

const skillByGroupId = new Map(pobSkillMappings.map(m => [m.groupId, m]))
const nonSpectreSkillBySkillId = new Map(pobSkillMappings.filter(m => !m.skillMinion).map(m => [m.skillId, m]))
const nonSpectreSkillByGemId = new Map(pobSkillMappings.filter(m => !m.skillMinion).map(m => [m.gemId, m]))
const nonSpectreSkillByVariantId = new Map(pobSkillMappings.filter(m => !m.skillMinion).map(m => [m.variantId, m]))
const spectreByMinionId = new Map<string, PobSkillMapping>()
for (const mapping of pobSkillMappings) {
  if (!mapping.skillMinion) continue
  spectreByMinionId.set(mapping.skillMinion, mapping)
  for (const alias of mapping.skillMinionAliases ?? []) spectreByMinionId.set(alias, mapping)
}
const supportByName = new Map(pobSupportMappings.map(m => [m.name, m]))
const supportBySkillId = new Map(pobSupportMappings.map(m => [m.skillId, m]))
const supportByGemId = new Map(pobSupportMappings.map(m => [m.gemId, m]))
const supportByVariantId = new Map(pobSupportMappings.map(m => [m.variantId, m]))

export const findPobSkillMapping = (groupId: string): PobSkillMapping | undefined => skillByGroupId.get(groupId)
export const findPobSupportMapping = (name: string): PobSupportMapping | undefined => supportByName.get(name)

interface XmlNode {
  tag: string
  attrs: Record<string, string>
  children: XmlNode[]
}

function unescapeXml(value: string): string {
  if (!value.includes('&')) return value
  const entityPattern = new RegExp(`&(?:#x([0-9a-fA-F]{1,8})|#(\\d{1,10})|([a-zA-Z]{2,8}))${semi}`, 'g')
  return value.replace(entityPattern, (match, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
    if (hex) {
      const code = Number.parseInt(hex, 16)
      return Number.isInteger(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : match
    }
    if (dec) {
      const code = Number.parseInt(dec, 10)
      return Number.isInteger(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : match
    }
    if (named === 'amp') return '&'
    if (named === 'lt') return '<'
    if (named === 'gt') return '>'
    if (named === 'quot') return '"'
    if (named === 'apos') return "'"
    return match
  })
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, `&amp${semi}`)
    .replace(/</g, `&lt${semi}`)
    .replace(/>/g, `&gt${semi}`)
    .replace(/"/g, `&quot${semi}`)
    .replace(/'/g, `&apos${semi}`)
}

const isSpaceCode = (code: number) => code === 32 || code === 9 || code === 10 || code === 13
const isNameStartCode = (code: number) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95
const isNameCode = (code: number) =>
  isNameStartCode(code) || (code >= 48 && code <= 57) || code === 45 || code === 46 || code === 58

// Strictly linear O(N) XML scanner: never uses backtracking regexes over untrusted input.
export function parseSimpleXml(xml: string): XmlNode | null {
  const len = xml.length
  let pos = len > 0 && xml.charCodeAt(0) === 0xFEFF ? 1 : 0
  const stack: XmlNode[] = []
  let root: XmlNode | null = null
  let nodeCount = 0

  while (pos < len) {
    const lt = xml.indexOf('<', pos)
    if (lt === -1) break
    const next = lt + 1
    if (next >= len) break
    const c1 = xml.charCodeAt(next)

    // Comment <!-- ... -->, CDATA <![CDATA[ ... ]]>, or DOCTYPE <! ... >
    if (c1 === 33) {
      if (xml.startsWith('<!--', lt)) {
        const end = xml.indexOf('-->', lt + 4)
        if (end === -1) break
        pos = end + 3
        continue
      }
      if (xml.startsWith('<![CDATA[', lt)) {
        const end = xml.indexOf(']]>', lt + 9)
        if (end === -1) break
        pos = end + 3
        continue
      }
      const end = xml.indexOf('>', lt + 2)
      if (end === -1) break
      pos = end + 1
      continue
    }

    // Processing instruction <? ... ?>
    if (c1 === 63) {
      const end = xml.indexOf('?>', lt + 2)
      if (end === -1) break
      pos = end + 2
      continue
    }

    // Closing tag </Tag>
    if (c1 === 47) {
      const end = xml.indexOf('>', lt + 2)
      if (end === -1) break
      const closeTag = xml.slice(lt + 2, end).trim()
      if (closeTag) {
        while (stack.length) {
          const popped = stack.pop()!
          if (popped.tag === closeTag) break
        }
      }
      pos = end + 1
      continue
    }

    // Opening or self-closing tag <Tag ...>
    if (!isNameStartCode(c1)) {
      pos = next
      continue
    }
    let cursor = next + 1
    while (cursor < len && isNameCode(xml.charCodeAt(cursor))) cursor++
    const tag = xml.slice(next, cursor)

    const attrs: Record<string, string> = {}
    let selfClose = false
    let closed = false

    while (cursor < len) {
      while (cursor < len && isSpaceCode(xml.charCodeAt(cursor))) cursor++
      if (cursor >= len) break
      const ch = xml.charCodeAt(cursor)
      if (ch === 62) {
        closed = true
        cursor++
        break
      }
      if (ch === 47) {
        if (cursor + 1 < len && xml.charCodeAt(cursor + 1) === 62) {
          selfClose = true
          closed = true
          cursor += 2
          break
        }
        cursor++
        continue
      }
      if (!isNameStartCode(ch)) {
        // Recover linearly on malformed attribute token: advance to next '>' or bail.
        const end = xml.indexOf('>', cursor)
        if (end === -1) { cursor = len; break }
        closed = true
        cursor = end + 1
        break
      }
      const nameStart = cursor
      cursor++
      while (cursor < len && isNameCode(xml.charCodeAt(cursor))) cursor++
      const attrName = xml.slice(nameStart, cursor)
      while (cursor < len && isSpaceCode(xml.charCodeAt(cursor))) cursor++
      if (cursor >= len || xml.charCodeAt(cursor) !== 61) continue
      cursor++ // skip '='
      while (cursor < len && isSpaceCode(xml.charCodeAt(cursor))) cursor++
      if (cursor >= len) break
      const quote = xml.charCodeAt(cursor)
      if (quote !== 34 && quote !== 39) continue
      const quoteChar = quote === 34 ? '"' : "'"
      const valueEnd = xml.indexOf(quoteChar, cursor + 1)
      if (valueEnd === -1) { cursor = len; break }
      attrs[attrName] = unescapeXml(xml.slice(cursor + 1, valueEnd))
      cursor = valueEnd + 1
    }

    if (!closed) break
    pos = cursor

    nodeCount++
    if (nodeCount > maxXmlNodes) throw new Error('Build XML contains too many elements.')
    const node: XmlNode = { tag, attrs, children: [] }
    if (stack.length) stack[stack.length - 1].children.push(node)
    else if (!root) root = node
    if (!selfClose) {
      if (stack.length >= maxXmlDepth) throw new Error('Build XML nesting exceeds the browser safety limit.')
      stack.push(node)
    }
  }
  return root
}

function bytesToBase64Url(bytes: Uint8Array): string {
  const chunks: string[] = []
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)))
  }
  return btoa(chunks.join('')).replace(/\+/g, '-').replace(/\//g, '_')
}

function base64UrlToBytes(raw: string): Uint8Array {
  const compact = raw.replace(/\s+/g, '')
  if (!compact) throw new Error('Code is empty.')
  if (compact.length > maxPobCodeChars) throw new Error('Code is too large to decode in the browser.')
  if (!/^[A-Za-z0-9+/_=-]+$/.test(compact)) throw new Error('Code contains invalid base64 characters.')
  const standard = compact.replace(/-/g, '+').replace(/_/g, '/')
  const remainder = standard.length % 4
  if (remainder === 1) throw new Error('Code length is not valid base64.')
  const padded = remainder === 0 ? standard : standard + '='.repeat(4 - remainder)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function readStreamWithLimit(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error('Decoded build XML exceeds the browser safety limit.')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const output = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

async function compressZlib(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'function') throw new Error('This browser does not support CompressionStream.')
  const stream = new CompressionStream('deflate')
  const writer = stream.writable.getWriter()
  const writePromise = writer.write(bytes as BufferSource).then(() => writer.close())
  const [compressed] = await Promise.all([readStreamWithLimit(stream.readable, maxPobXmlBytes), writePromise])
  return compressed
}

async function decompressZlibOrGzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') throw new Error('This browser does not support DecompressionStream.')
  const format = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? 'gzip' : 'deflate'
  const stream = new DecompressionStream(format)
  const writer = stream.writable.getWriter()
  // Attach catch so an early decompression or limit abort does not produce an unhandled rejection from writer.
  const writePromise = writer.write(bytes as BufferSource).then(() => writer.close()).catch(() => undefined)
  const [decompressed] = await Promise.all([readStreamWithLimit(stream.readable, maxPobXmlBytes), writePromise])
  return decompressed
}

export async function decodePobCodeToXml(rawCode: string): Promise<string> {
  const bytes = base64UrlToBytes(rawCode)
  const inflated = await decompressZlibOrGzip(bytes)
  return new TextDecoder('utf-8').decode(inflated)
}

export async function encodeXmlToPobCode(xml: string): Promise<string> {
  const bytes = new TextEncoder().encode(xml)
  const compressed = await compressZlib(bytes)
  return bytesToBase64Url(compressed)
}

export interface ImportedPobMinion {
  groupId: string
  name: string
  level: number
  originalLevel?: number
  quality: number
  // Value read from PoB2's Gem[@count] attribute (Full DPS multiplier, default 1, not a minion count).
  count: number
  fromItem: boolean
  supports: string[]
  ignoredSupports: string[]
  totalLinkedSupports: number
}

export interface PobImportSuccess {
  ok: true
  overrides: PlanningOverrides
  sandboxRows: { group: string; count: number; supports: string[] }[]
  minions: ImportedPobMinion[]
  spirit: number | null
  spiritUnreserved: number | null
  commonLevel: number | null
  commonQuality: number | null
  supportSockets: number | null
  passives: { nodeId: number; name: string }[]
  loyalPack: boolean
  buildMeta: { className?: string; ascendClassName?: string; level?: number }
  importedSummary: string[]
  ignored: string[]
  warnings: string[]
}

export interface PobImportFailure {
  ok: false
  error: string
}

export type PobImportResult = PobImportSuccess | PobImportFailure

const urlHintPattern = /^(?:https?:\/\/|(?:www\.)?(?:pobb\.in|pob\.codes|pastebin\.com|maxroll\.gg|poe\.ninja|poe2db\.tw)\/)/i
const isSpectreGem = (attrs: Record<string, string>) =>
  attrs.skillId === 'SummonSpectrePlayer'
  || attrs.gemId === 'Metadata/Items/Gems/SkillGemSummonSpectre'
  || attrs.variantId === 'SummonSpectre'

function cleanLabel(raw: string): string {
  const collapsed = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return collapsed.length > maxLabelChars ? `${collapsed.slice(0, maxLabelChars - 1)}…` : collapsed
}

function summarizeList(items: readonly string[]): string {
  const unique = [...new Set(items.map(cleanLabel).filter(Boolean))]
  if (unique.length <= maxInlineListItems) return unique.join(', ')
  return `${unique.slice(0, maxInlineListItems).join(', ')} and ${unique.length - maxInlineListItems} more`
}

function capReportList(items: readonly string[], suffix: string): string[] {
  if (items.length <= maxReportItems) return [...items]
  return [...items.slice(0, maxReportItems), `…and ${items.length - maxReportItems} more ${suffix}`]
}

const shortMetadataName = (id: string) => {
  const tail = id.split('/').pop() ?? id
  return cleanLabel(tail.replace(/([a-z])([A-Z])/g, '$1 $2')) || cleanLabel(id)
}

const gemLabel = (attrs: Record<string, string>) =>
  cleanLabel(attrs.nameSpec ?? '') || cleanLabel(attrs.skillId ?? '') || (attrs.gemId ? shortMetadataName(attrs.gemId) : 'Unknown gem')

const looksLikeSupportGem = (attrs: Record<string, string>) =>
  Boolean(attrs.skillId?.startsWith('Support') || attrs.gemId?.includes('SupportGem') || attrs.variantId?.endsWith('Support') || attrs.variantId?.includes('Support'))

function matchSupportGem(attrs: Record<string, string>, research: MinionComparisonResearch): string | null {
  if (attrs.skillId && supportBySkillId.has(attrs.skillId)) return supportBySkillId.get(attrs.skillId)!.name
  if (attrs.variantId && supportByVariantId.has(attrs.variantId)) return supportByVariantId.get(attrs.variantId)!.name
  if (attrs.gemId && supportByGemId.has(attrs.gemId)) return supportByGemId.get(attrs.gemId)!.name
  // Only fall back to nameSpec when PoB IDs are absent, so unmodeled tiers are never coerced.
  if (!attrs.skillId && !attrs.gemId && !attrs.variantId && attrs.nameSpec) {
    const clean = attrs.nameSpec.trim().toLowerCase()
    const matched = research.planning_catalog.supports.find(s =>
      s.name.toLowerCase() === clean || s.aliases.some(alias => alias.toLowerCase() === clean),
    )
    if (matched) return matched.name
  }
  return null
}

function matchActiveMinionGem(attrs: Record<string, string>, research: MinionComparisonResearch): { kind: 'modeled'; groupId: string } | { kind: 'unmodeled-spectre'; label: string } | null {
  if (isSpectreGem(attrs)) {
    const minionId = attrs.skillMinion?.trim()
    if (minionId) {
      const mapped = spectreByMinionId.get(minionId)
      if (mapped) return { kind: 'modeled', groupId: mapped.groupId }
      const label = cleanLabel(attrs.nameSpec ?? '') || `Spectre: ${shortMetadataName(minionId)}`
      return { kind: 'unmodeled-spectre', label }
    }
    // A hidden Spectre can match by name for the omission notice. Importing requires an unambiguous species.
    const clean = attrs.nameSpec?.trim().toLowerCase() ?? ''
    const hidden = research.planning_catalog.skills.find(skill => skill.species && skill.disabled_reason
      && (clean === skill.species.toLowerCase() || clean === `spectre: ${skill.species.toLowerCase()}`))
    if (hidden) return { kind: 'modeled', groupId: hidden.id }
    if (clean === 'spectre: frost wraith' || clean === 'frost wraith') return { kind: 'modeled', groupId: 'frost-wraith' }
    if (clean === 'spectre: lightning wraith' || clean === 'lightning wraith') return { kind: 'modeled', groupId: 'lightning-wraith' }
    if (clean === 'spectre: gargantuan wasp' || clean === 'gargantuan wasp') return { kind: 'modeled', groupId: 'gargantuan-wasp' }
    if (clean === 'spectre: plague harvester' || clean === 'plague harvester') return { kind: 'modeled', groupId: 'plague-harvester' }
    if (clean === 'spectre: unearthed runecaster' || clean === 'unearthed runecaster') return { kind: 'modeled', groupId: 'unearthed-runecaster' }
    if (clean === 'spectre: faridun impaler' || clean === 'faridun impaler') return { kind: 'modeled', groupId: 'faridun-impaler' }
    if (clean === 'spectre: forgotten stag' || clean === 'forgotten stag') return { kind: 'modeled', groupId: 'forgotten-stag' }
    return { kind: 'unmodeled-spectre', label: cleanLabel(attrs.nameSpec ?? '') || 'Bind Spectre (no modeled species selected)' }
  }
  if (attrs.skillId && nonSpectreSkillBySkillId.has(attrs.skillId)) return { kind: 'modeled', groupId: nonSpectreSkillBySkillId.get(attrs.skillId)!.groupId }
  if (attrs.variantId && nonSpectreSkillByVariantId.has(attrs.variantId)) return { kind: 'modeled', groupId: nonSpectreSkillByVariantId.get(attrs.variantId)!.groupId }
  if (attrs.gemId && nonSpectreSkillByGemId.has(attrs.gemId)) return { kind: 'modeled', groupId: nonSpectreSkillByGemId.get(attrs.gemId)!.groupId }
  if (!attrs.skillId && !attrs.gemId && !attrs.variantId && attrs.nameSpec) {
    const clean = attrs.nameSpec.trim().toLowerCase()
    const matched = research.planning_catalog.skills.find(s =>
      s.species === null && (s.name.toLowerCase() === clean || s.gem.toLowerCase() === clean),
    )
    if (matched) return { kind: 'modeled', groupId: matched.id }
    const mappedByName = pobSkillMappings.find(m => !m.skillMinion && m.nameSpec.toLowerCase() === clean)
    if (mappedByName) return { kind: 'modeled', groupId: mappedByName.groupId }
  }
  return null
}

function parseOptionalInt(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null
  const num = Number(raw)
  return Number.isFinite(num) ? Math.round(num) : null
}

function mostFrequentHighest(values: number[]): number {
  const counts = new Map<number, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
}

export async function importPobCode(rawCode: string, research: MinionComparisonResearch, baseOverrides?: PlanningOverrides): Promise<PobImportResult> {
  const trimmed = rawCode.trim()
  if (!trimmed) return { ok: false, error: 'Paste a Path of Building PoE2 code first.' }
  if (urlHintPattern.test(trimmed)) {
    return { ok: false, error: 'Build links such as pobb.in cannot be fetched directly in the browser. Copy the raw PoB2 build code from Path of Building (Import/Export Build → Generate → Copy) and paste it here.' }
  }

  let xmlText: string
  try {
    xmlText = await decodePobCodeToXml(trimmed)
  } catch (e) {
    const detail = e instanceof Error ? e.message : 'Decode failed.'
    return { ok: false, error: `Could not decode this PoB2 code. Make sure you copied the full code from Path of Building PoE2. (${detail})` }
  }

  let root: XmlNode | null
  try {
    root = parseSimpleXml(xmlText)
  } catch (e) {
    const detail = e instanceof Error ? e.message : 'XML parse failed.'
    return { ok: false, error: `Could not parse decoded PoB2 XML. (${detail})` }
  }
  if (!root) return { ok: false, error: 'Decoded data is not valid XML.' }
  if (root.tag === 'PathOfBuilding') {
    return { ok: false, error: 'This is a Path of Exile 1 PoB code (<PathOfBuilding>). Paste a Path of Building PoE2 code (<PathOfBuilding2>).' }
  }
  if (root.tag !== 'PathOfBuilding2') {
    return { ok: false, error: 'This code is not a Path of Building PoE2 build (<PathOfBuilding2> root missing).' }
  }

  const skillsById = new Map(research.planning_catalog.skills.map(s => [s.id, s]))
  const supportsByName = new Map(research.planning_catalog.supports.map(s => [s.name, s]))

  const ignored: string[] = []
  const warnings: string[] = []
  const importedSummary: string[] = []

  // 1. Parse <Build> header and PlayerStat rows.
  const buildNode = root.children.find(c => c.tag === 'Build')
  let spirit: number | null = null
  let spiritUnreserved: number | null = null
  const buildMeta: { className?: string; ascendClassName?: string; level?: number } = {}
  if (buildNode) {
    const className = cleanLabel(buildNode.attrs.className ?? '')
    const ascendClassName = cleanLabel(buildNode.attrs.ascendClassName ?? '')
    if (className) buildMeta.className = className
    if (ascendClassName && ascendClassName !== 'None') buildMeta.ascendClassName = ascendClassName
    const charLevel = parseOptionalInt(buildNode.attrs.level)
    if (charLevel !== null && charLevel >= 1) buildMeta.level = charLevel
    for (const child of buildNode.children) {
      if (child.tag === 'PlayerStat') {
        if (child.attrs.stat === 'Spirit') {
          const val = parseOptionalInt(child.attrs.value)
          if (val !== null && val >= 0) spirit = val
        } else if (child.attrs.stat === 'SpiritUnreserved') {
          const val = parseOptionalInt(child.attrs.value)
          if (val !== null) spiritUnreserved = val
        }
      }
    }
  }

  // 2. Parse <Tree> active <Spec> passive nodes.
  const treeNode = root.children.find(c => c.tag === 'Tree')
  const specNodes = treeNode ? treeNode.children.filter(c => c.tag === 'Spec') : root.children.filter(c => c.tag === 'Spec')
  const activeSpecIndex = Math.max(1, parseOptionalInt(treeNode?.attrs.activeSpec) ?? 1)
  const activeSpec = specNodes[activeSpecIndex - 1] ?? specNodes[0]
  const allocatedNodes = new Set<number>()
  if (activeSpec?.attrs.nodes) {
    for (const token of activeSpec.attrs.nodes.split(/[^0-9]+/)) {
      if (!token) continue
      const id = Number.parseInt(token, 10)
      if (Number.isSafeInteger(id) && id > 0) allocatedNodes.add(id)
    }
  }
  const hasTreeSpec = activeSpec !== undefined && allocatedNodes.size > 0
  // Nodes 2745, 41753, 46171, 49107 and 54562 became Spirit Reservation Efficiency in 1.0.0 (Critical Hit Chance in 0.5.5).
  const treeVersion = (activeSpec?.attrs.treeVersion ?? '').trim()
  const supports10ReservationIds = /^([1-9]\d*)(?:_|$)/.test(treeVersion)
  const reservation10OnlyNodeIds = new Set([41753, 2745, 46171, 49107, 54562])
  const matchedPassives: { nodeId: number; name: string }[] = []
  for (const preset of reservationPassives) {
    if (!allocatedNodes.has(preset.node_id)) continue
    if (!supports10ReservationIds && reservation10OnlyNodeIds.has(preset.node_id)) continue
    matchedPassives.push({ nodeId: preset.node_id, name: preset.name })
  }
  const matchedPassiveIds = new Set(matchedPassives.map(p => p.nodeId))
  for (const retired of retiredReservationPassives) {
    if (allocatedNodes.has(retired.node_id)) {
      ignored.push(`${retired.name} (node ${retired.node_id}): ${retired.reason}`)
    }
  }
  const hasLoyalPackNode = allocatedNodes.has(pobLoyalPackNodeId)
  const unmodeledTreeCount = [...allocatedNodes].filter(id =>
    !matchedPassiveIds.has(id)
    && !retiredReservationPassives.some(p => p.node_id === id)
    && id !== pobLoyalPackNodeId,
  ).length
  if (unmodeledTreeCount > 0) {
    ignored.push(`Passive tree: ${unmodeledTreeCount} other allocated ${unmodeledTreeCount === 1 ? 'node is' : 'nodes are'} not modeled for damage, defense or Spirit`)
  }

  // 3. Note <Items> when present.
  const itemsNode = root.children.find(c => c.tag === 'Items')
  const itemCount = itemsNode ? itemsNode.children.filter(c => c.tag === 'Item').length : 0
  if (itemCount > 0) {
    ignored.push(`Equipment (${itemCount} ${itemCount === 1 ? 'item' : 'items'}): gear stats, sceptre free Warriors, Bones of Ullr roll and +gem level bonuses are not imported automatically`)
  }

  // 4. Parse <Skills> active <SkillSet> (or direct <Skill> children).
  // PoB2 defaultGemLevel is a mode string ("normalMaximum", etc.), not a numeric gem level.
  const skillsNode = root.children.find(c => c.tag === 'Skills')
  const defaultSkillQuality = (() => {
    const parsed = parseOptionalInt(skillsNode?.attrs.defaultGemQuality)
    return parsed !== null && parsed >= 0 ? parsed : defaultGemQuality
  })()
  let skillElements: XmlNode[] = []
  if (skillsNode) {
    const skillSets = skillsNode.children.filter(c => c.tag === 'SkillSet')
    if (skillSets.length) {
      const wantedId = skillsNode.attrs.activeSkillSet ?? '1'
      const activeSet = skillSets.find(set => set.attrs.id === wantedId) ?? skillSets[0]
      skillElements = activeSet.children.filter(c => c.tag === 'Skill')
    } else {
      skillElements = skillsNode.children.filter(c => c.tag === 'Skill')
    }
  }

  const importedByGroup = new Map<string, ImportedPobMinion>()
  const ignoredActiveSkills: string[] = []
  const ignoredDisabledGroups: string[] = []
  const unmodeledSpectres: string[] = []
  const combinedGroups = new Set<string>()
  const omittedMinions = new Map<string, string>()
  const cappedLevelNotes: string[] = []
  const incompatibleSupportNotes: string[] = []

  for (const skillEl of skillElements) {
    if (skillEl.attrs.removed === 'true') continue
    const gems = skillEl.children.filter(c => c.tag === 'Gem')
    if (!gems.length) continue
    // Matches PoB2 SkillsTab.lua: socketGroup.enabled = active == "true" or enabled == "true".
    const skillEnabled = skillEl.attrs.enabled === 'true' || skillEl.attrs.active === 'true'
    if (!skillEnabled) {
      const label = cleanLabel(skillEl.attrs.label ?? '') || gemLabel(gems[0].attrs)
      ignoredDisabledGroups.push(label)
      continue
    }

    const isItemSourced = Boolean(skillEl.attrs.source?.toLowerCase().startsWith('item:'))
    const matchedMinionsInGroup: { groupId: string; gem: XmlNode }[] = []
    const matchedSupportsInGroup: string[] = []
    const ignoredSupportsInGroup: string[] = []
    let totalEnabledSupportsInGroup = 0

    for (const gem of gems) {
      const minionMatch = matchActiveMinionGem(gem.attrs, research)
      const skill = minionMatch?.kind === 'modeled' ? skillsById.get(minionMatch.groupId) : undefined
      if (gem.attrs.enabled === 'false') {
        if (skill?.disabled_reason) ignoredDisabledGroups.push(gemLabel(gem.attrs))
        continue
      }
      if (skill?.disabled_reason) {
        omittedMinions.set(skill.id, skill.name)
        continue
      }
      const supportName = matchSupportGem(gem.attrs, research)
      if (supportName) {
        totalEnabledSupportsInGroup++
        if (!matchedSupportsInGroup.includes(supportName)) matchedSupportsInGroup.push(supportName)
        continue
      }
      if (minionMatch?.kind === 'modeled') {
        matchedMinionsInGroup.push({ groupId: minionMatch.groupId, gem })
        continue
      }
      if (minionMatch?.kind === 'unmodeled-spectre') {
        unmodeledSpectres.push(minionMatch.label)
        continue
      }
      if (looksLikeSupportGem(gem.attrs)) {
        totalEnabledSupportsInGroup++
        ignoredSupportsInGroup.push(gemLabel(gem.attrs))
      } else {
        ignoredActiveSkills.push(gemLabel(gem.attrs))
      }
    }

    for (const { groupId, gem } of matchedMinionsInGroup) {
      const skill = skillsById.get(groupId)
      if (!skill) continue
      const maxLevel = skill.model_levels?.[1] ?? maxEffectiveGemLevel
      const rawLevel = parseOptionalInt(gem.attrs.level) ?? defaultGemLevel
      const level = Math.max(1, Math.min(maxLevel, rawLevel))
      const originalLevel = rawLevel > maxLevel ? rawLevel : undefined
      if (originalLevel !== undefined) {
        cappedLevelNotes.push(`${skill.name} level ${originalLevel} was capped to ${maxLevel} (calculator maximum)`)
      }
      const rawQuality = parseOptionalInt(gem.attrs.quality) ?? defaultSkillQuality
      const quality = Math.max(0, rawQuality)
      const rawCount = parseOptionalInt(gem.attrs.count)
      if (rawCount !== null && rawCount <= 0) {
        ignoredDisabledGroups.push(`${skill.name} (Count 0)`)
        continue
      }
      const count = Math.max(1, Math.min(skill.max_count, rawCount ?? 1))

      const legalSupports: string[] = []
      const illegalSupports: string[] = []
      for (const supportName of matchedSupportsInGroup) {
        const support = supportsByName.get(supportName)
        const legal = Boolean(support && support.compatible_groups.includes(groupId) && (supportName !== 'Muster' || isUndeadMinion(skill)))
        if (legal) legalSupports.push(supportName)
        else {
          illegalSupports.push(supportName)
          incompatibleSupportNotes.push(`${supportName} on ${skill.name} (not modeled for this minion)`)
        }
      }

      const existing = importedByGroup.get(groupId)
      if (!existing) {
        importedByGroup.set(groupId, {
          groupId,
          name: skill.name,
          level,
          originalLevel,
          quality,
          count,
          fromItem: isItemSourced,
          supports: legalSupports,
          ignoredSupports: [...ignoredSupportsInGroup, ...illegalSupports],
          totalLinkedSupports: totalEnabledSupportsInGroup,
        })
      } else {
        combinedGroups.add(skill.name)
        existing.count = Math.min(skill.max_count, existing.count + count)
        existing.level = Math.max(existing.level, level)
        if (originalLevel !== undefined) existing.originalLevel = Math.max(existing.originalLevel ?? 0, originalLevel)
        existing.quality = Math.max(existing.quality, quality)
        existing.fromItem = existing.fromItem || isItemSourced
        existing.totalLinkedSupports = Math.max(existing.totalLinkedSupports, totalEnabledSupportsInGroup)
        for (const s of legalSupports) if (!existing.supports.includes(s)) existing.supports.push(s)
        for (const s of [...ignoredSupportsInGroup, ...illegalSupports]) if (!existing.ignoredSupports.includes(s)) existing.ignoredSupports.push(s)
      }
    }
  }

  const minions = [...importedByGroup.values()]
  const loyalPack = hasLoyalPackNode && importedByGroup.has('hound')
  if (hasLoyalPackNode && !importedByGroup.has('hound')) {
    ignored.push('Loyal Pack (node 10694): Infernal Hound is not active in this PoB')
  }

  if (spirit === null && minions.length === 0 && matchedPassives.length === 0 && omittedMinions.size === 0) {
    return { ok: false, error: 'This PoB2 code has no Spirit stat, modeled minion skills or supported reservation passives to import.' }
  }

  // 5. Merge PoB-sourced fields onto existing overrides so non-PoB settings stay untouched.
  const base = baseOverrides ? structuredClone(baseOverrides) : { ...publicDefaultLevels }
  const cleaned = omitDisabledMinionOverrides(base, research.planning_catalog)
  for (const skill of cleaned.omitted) omittedMinions.set(skill.id, skill.name)
  for (const name of omittedMinions.values()) warnings.push(`${name} was omitted from this import because it is currently hidden in the calculator.`)
  const overrides: PlanningOverrides = { ...cleaned.overrides }
  delete overrides.stage
  if (minions.length > 0 && baseOverrides && matchesProgressionStagePreset(baseOverrides.stage ?? defaultProgressionStage, baseOverrides)) {
    overrides.gem_level_bonus = 0
  }
  const existingBonus = overrides.gem_level_bonus ?? 0
  const existingFreeWarriors = overrides.free_warriors_from_sceptre ?? publicDefaultBudget.free_warriors_from_sceptre

  if (spirit !== null) {
    overrides.spirit = spirit
    importedSummary.push(`Total Spirit: ${spirit}${spiritUnreserved !== null && spiritUnreserved < spirit ? ` (${spiritUnreserved} unreserved in PoB)` : ''}`)
  } else {
    warnings.push('No Spirit stat found in this PoB code. Your current Total Spirit was kept.')
  }

  let commonLevel: number | null = null
  let commonQuality: number | null = null
  let supportSockets: number | null = null
  const groups: NonNullable<PlanningOverrides['groups']> = structuredClone(overrides.groups ?? {})

  if (minions.length > 0) {
    const nonWarrior = minions.filter(m => m.groupId !== 'warrior')
    const levelSource = nonWarrior.length ? nonWarrior : minions
    const minCutRequired = Math.max(1, ...minions.map(m => skillsById.get(m.groupId)?.min_cut_level ?? 1))
    const rawCommonLevel = Math.max(minCutRequired, mostFrequentHighest(levelSource.map(m => m.level)))
    commonLevel = Math.min(20, rawCommonLevel)
    overrides.effective_level = commonLevel
    if (rawCommonLevel > 20) {
      warnings.push('Common engraving level was capped at 20 while imported skills above 20 were kept as per-skill combat levels.')
    }

    const commonCombatLevel = commonLevel + existingBonus
    if (existingBonus > 0) {
      warnings.push(`Kept your existing +${existingBonus} gem level bonus. Per-skill levels match the PoB gems.`)
    }

    const qualities = minions.map(m => m.quality)
    commonQuality = mostFrequentHighest(qualities)
    if (commonQuality !== defaultGemQuality) overrides.quality = commonQuality
    else delete overrides.quality
    if (new Set(qualities).size > 1) {
      ignored.push(`Per-skill gem quality varies (${minions.map(m => `${m.name} ${m.quality}%`).join(', ')}). Calculator applies one shared quality (${commonQuality}%) to all minions`)
    }

    const maxLinked = Math.max(...minions.map(m => m.totalLinkedSupports))
    if (maxLinked >= supportSocketRange[0]) {
      supportSockets = Math.min(supportSocketRange[1], maxLinked)
      if (supportSockets !== defaultSupportSockets) overrides.support_sockets = supportSockets
      else delete overrides.support_sockets
    }

    const hasSkillInventory = normalizeSkillGemsByLevel(overrides.skill_gems_by_level) !== null
    for (const m of minions) {
      const prevGroup = groups[m.groupId] ?? {}
      const nextGroup: NonNullable<PlanningOverrides['groups']>[string] = { ...prevGroup, summoned: true }
      if (m.groupId === 'hound' && (overrides.ascendancy?.class !== 'infernalist' || prevGroup.unlocked === false)) nextGroup.unlocked = true
      const skill = skillsById.get(m.groupId)
      const keepExplicitForInventory = hasSkillInventory && skill !== undefined && usesUncutSkillGem(skill)
      if (m.groupId === 'warrior') {
        if (m.level !== commonCombatLevel) {
          overrides.warrior_follows_common_level = false
          if (m.level > existingBonus && m.level - existingBonus <= 20) {
            overrides.warrior_sceptre_level = m.level - existingBonus
            delete nextGroup.effective_level
          } else {
            delete overrides.warrior_sceptre_level
            nextGroup.effective_level = m.level
          }
        } else {
          overrides.warrior_follows_common_level = true
          delete overrides.warrior_sceptre_level
          nextGroup.effective_level = commonCombatLevel
        }
        if (m.fromItem) {
          warnings.push(`Skeletal Warrior is item-granted in PoB. Your sceptre setting (${existingFreeWarriors} free Warriors) was kept. Check Your sceptre in Step 1 if it differs.`)
        }
      } else if (m.level !== commonCombatLevel || keepExplicitForInventory) {
        nextGroup.effective_level = m.level
      } else {
        delete nextGroup.effective_level
      }
      groups[m.groupId] = nextGroup
    }

    importedSummary.push(`Common gem level: ${commonLevel} · shared quality: ${commonQuality}%${supportSockets !== null ? ` · ${supportSockets} support sockets` : ''}`)
    importedSummary.push(`Mapped minions (${minions.length}, counts from PoB's Count field, please check): ${minions.map(m => `${m.name} (L${m.level}${m.fromItem ? ', from item' : ''}, Count ${m.count}${m.supports.length ? `, ${m.supports.length} ${m.supports.length === 1 ? 'support' : 'supports'}` : ''})`).join(', ')}`)
    warnings.push("Imported counts come from PoB's Count field (a Full DPS multiplier, default 1) — please check minion counts in Check my current army.")
  } else {
    warnings.push('No modeled minion skills were found in this PoB code. Spirit and supported passives were imported if present.')
  }

  // Only replace passive checkboxes when the PoB code actually contained an allocated passive tree.
  // Custom reservation modifiers are always preserved.
  if (hasTreeSpec) {
    const custom = overrides.reservation_efficiency?.custom
    if (matchedPassives.length || custom?.length) {
      overrides.reservation_efficiency = {
        ...(matchedPassives.length ? { passives: matchedPassives.map(p => p.nodeId) } : {}),
        ...(custom?.length ? { custom } : {}),
      }
    } else {
      delete overrides.reservation_efficiency
    }
    if (matchedPassives.length) importedSummary.push(`Reservation passives: ${matchedPassives.map(p => p.name).join(', ')}`)
  }
  if (loyalPack) {
    overrides.loyal_pack = true
    importedSummary.push('Loyal Pack (+2 Infernal Hounds)')
  }
  if (Object.keys(groups).length) overrides.groups = groups

  // Note if any imported support is currently excluded in the user's Support pool (without changing their exclusions).
  const excludedSet = new Set(overrides.excluded_supports ?? [])
  const excludedImported = [...new Set(minions.flatMap(m => m.supports).filter(name => excludedSet.has(name)))]
  if (excludedImported.length) {
    warnings.push(`Kept your Support pool exclusions (${summarizeList(excludedImported)}). Re-enable them in Step 2 if you want ranked lineups to use them.`)
  }
  if (overrides.ascendancy) {
    const ascMeta = getAscendancyMeta(overrides.ascendancy.class)
    warnings.push(`Kept your current Step 0 ascendancy (${ascMeta.label}) and its node settings. Check Step 0 if this PoB build uses a different ascendancy.`)
  }

  // Collect concise, capped ignored-item notices.
  for (const note of cappedLevelNotes) ignored.push(note)
  for (const name of combinedGroups) warnings.push(`Combined multiple ${name} skill groups from PoB`)
  if (unmodeledSpectres.length) ignored.push(`Unmodeled Spectres: ${summarizeList(unmodeledSpectres)}`)
  for (const m of minions) {
    const unmodeledSupports = m.ignoredSupports.filter(s => !supportsByName.has(s))
    if (unmodeledSupports.length) ignored.push(`Unmodeled supports on ${m.name}: ${summarizeList(unmodeledSupports)}`)
  }
  for (const note of incompatibleSupportNotes) ignored.push(note)
  if (ignoredActiveSkills.length) {
    const uniqueCount = new Set(ignoredActiveSkills.map(cleanLabel).filter(Boolean)).size
    ignored.push(`Non-modeled active skills (${uniqueCount}): ${summarizeList(ignoredActiveSkills)}`)
    if (spirit !== null) {
      warnings.push('Total Spirit from PoB includes Spirit used by non-minion skills. Adjust Step 1 Spirit if other persistent buffs reserve Spirit.')
    }
  }
  if (ignoredDisabledGroups.length) {
    ignored.push(`Disabled skill groups: ${summarizeList(ignoredDisabledGroups)}`)
  }

  const canonical = canonicalShareOverrides({ ...overrides, gem_level_bonus: existingBonus })
  try {
    prepareMinionComparison(defaultPublicJournal, research, { metric: 'averageDps', case: 'default', overrides: canonical })
  } catch (e) {
    return { ok: false, error: `Imported PoB inputs could not be normalized: ${e instanceof Error ? e.message : 'Invalid inputs.'}` }
  }

  const effectiveSockets = canonical.support_sockets ?? defaultSupportSockets
  const effectiveFreeWarriors = canonical.free_warriors_from_sceptre ?? publicDefaultBudget.free_warriors_from_sceptre
  const sandboxRows = minions.map(m => {
    const groupSockets = canonical.groups?.[m.groupId]?.support_sockets ?? effectiveSockets
    const seenFamilies = new Set<string>()
    const seenExclusionGroups = new Set<string>()
    const validSupports: string[] = []
    for (const supportName of m.supports) {
      const support = supportsByName.get(supportName)
      if (!support) continue
      if (seenFamilies.has(support.family)) {
        ignored.push(`${supportName} on ${m.name} (duplicate support family ${support.family})`)
        continue
      }
      if (support.model_exclusion_group && seenExclusionGroups.has(support.model_exclusion_group)) {
        ignored.push(`${supportName} on ${m.name} (calculator models one Attunement per skill)`)
        continue
      }
      if (validSupports.length >= groupSockets) {
        ignored.push(`${supportName} on ${m.name} (exceeds ${groupSockets} support sockets)`)
        continue
      }
      seenFamilies.add(support.family)
      if (support.model_exclusion_group) seenExclusionGroups.add(support.model_exclusion_group)
      validSupports.push(supportName)
    }
    let sandboxCount = m.count
    // Never mutate free_warriors_from_sceptre from PoB's Full DPS Count field.
    // Floor the sandbox Warrior count to at least the user's free sceptre Warriors so the sandbox stays valid.
    if (m.groupId === 'warrior' && effectiveFreeWarriors > m.count) {
      sandboxCount = effectiveFreeWarriors
      warnings.push(`Skeletal Warrior sandbox count was raised from PoB Count ${m.count} to ${sandboxCount} to match your ${effectiveFreeWarriors} free sceptre Warriors.`)
    }
    return { group: m.groupId, count: sandboxCount, supports: validSupports }
  })

  return {
    ok: true,
    overrides: canonical,
    sandboxRows,
    minions,
    spirit,
    spiritUnreserved,
    commonLevel,
    commonQuality,
    supportSockets,
    passives: matchedPassives,
    loyalPack,
    buildMeta,
    importedSummary: capReportList(importedSummary, 'imported entries'),
    ignored: capReportList(ignored, 'ignored items'),
    warnings: capReportList(warnings, 'notes'),
  }
}

export interface ExportLineupGroup {
  group: string
  count: number
  supports: readonly string[]
  level?: number
  quality?: number
}

export interface ExportLineupOptions {
  allocations: readonly ExportLineupGroup[]
  snapshot?: Pick<PlanningSnapshot, 'groups' | 'resources'>
  spirit?: number | null
  commonLevel?: number
  quality?: number
  label?: string
}

function xmlAttrs(entries: Record<string, string | undefined>): string {
  return Object.entries(entries)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ` ${key}="${escapeXml(value!)}"`)
    .join('')
}

export function buildLineupPobXml(options: ExportLineupOptions): string {
  const active = options.allocations.filter(a => a.count > 0)
  const groupLookup = new Map((options.snapshot?.groups ?? []).map(g => [g.id, g]))
  const spirit = options.spirit !== undefined ? options.spirit : (options.snapshot?.resources.spirit.value ?? null)
  const defaultLevel = options.commonLevel ?? defaultGemLevel
  const defaultQuality = options.quality ?? defaultGemQuality

  const spectres: string[] = []
  const skillLines: string[] = []
  const summaryParts: string[] = []

  for (const allocation of active) {
    const mapping = skillByGroupId.get(allocation.group)
    if (!mapping) continue
    if (mapping.skillMinion && !spectres.includes(mapping.skillMinion)) spectres.push(mapping.skillMinion)
    const group = groupLookup.get(allocation.group)
    const level = allocation.level ?? group?.inputs.effectiveLevel.value ?? defaultLevel
    const quality = allocation.quality ?? group?.inputs.quality.value ?? defaultQuality
    const displayName = group?.skill.name ?? mapping.nameSpec
    summaryParts.push(`${allocation.count} × ${displayName}`)

    const activeGemAttrs = xmlAttrs({
      nameSpec: mapping.nameSpec,
      skillId: mapping.skillId,
      gemId: mapping.gemId,
      variantId: mapping.variantId,
      level: String(level),
      quality: String(quality),
      enabled: 'true',
      enableGlobal1: 'true',
      enableGlobal2: 'false',
      count: String(allocation.count),
      skillMinion: mapping.skillMinion,
    })

    const gemLines = [`\t\t\t\t<Gem${activeGemAttrs}/>`]
    for (const supportName of allocation.supports) {
      const support = supportByName.get(supportName)
      if (!support) continue
      const supportAttrs = xmlAttrs({
        nameSpec: support.name,
        skillId: support.skillId,
        gemId: support.gemId,
        variantId: support.variantId,
        level: '1',
        quality: '0',
        enabled: 'true',
        enableGlobal1: 'true',
        enableGlobal2: 'false',
        count: '1',
      })
      gemLines.push(`\t\t\t\t<Gem${supportAttrs}/>`)
    }

    const skillAttrs = xmlAttrs({
      enabled: 'true',
      includeInFullDPS: 'true',
      label: displayName,
      mainActiveSkill: '1',
      mainActiveSkillCalcs: '1',
      set1: 'true',
      set2: 'true',
      set3: 'true',
    })
    skillLines.push(`\t\t\t<Skill${skillAttrs}>\n${gemLines.join('\n')}\n\t\t\t</Skill>`)
  }

  // PoB2 Build:Load reads class/ascendancy from <Tree><Spec>, so omit unused className/ascendClassName here.
  const buildAttrs = xmlAttrs({
    targetVersion: pobTargetVersion,
    viewMode: 'SKILLS',
    level: '1',
    mainSocketGroup: '1',
    characterLevelAutoMode: 'true',
  })
  const buildChildren: string[] = [
    ...spectres.map(id => `\t\t<Spectre${xmlAttrs({ id })}/>`),
    ...(spirit !== null && Number.isFinite(spirit) && spirit >= 0 ? [`\t\t<PlayerStat${xmlAttrs({ stat: 'Spirit', value: String(Math.round(spirit)) })}/>`] : []),
  ]
  const buildSection = buildChildren.length
    ? `\t<Build${buildAttrs}>\n${buildChildren.join('\n')}\n\t</Build>`
    : `\t<Build${buildAttrs}/>`

  const noteLines = [
    options.label ? `Exported from Summoner of Exile: ${options.label}` : 'Exported from Summoner of Exile',
    summaryParts.length ? `Lineup: ${summaryParts.join(' + ')}` : 'Lineup: empty',
    ...(spirit !== null ? [`Spirit budget: ${Math.round(spirit)}`] : []),
    'Skills and counts only. Add your passive tree and equipment in Path of Building.',
  ]
  const notesSection = `\t<Notes>\n${escapeXml(noteLines.join('\n'))}\n\t</Notes>`

  // PoB2 defaultGemLevel is a mode string ("normalMaximum", etc.), never a number.
  const skillsAttrs = xmlAttrs({
    activeSkillSet: '1',
    defaultGemLevel: 'normalMaximum',
    defaultGemQuality: String(defaultQuality),
  })
  const skillsSection = skillLines.length
    ? `\t<Skills${skillsAttrs}>\n\t\t<SkillSet id="1">\n${skillLines.join('\n')}\n\t\t</SkillSet>\n\t</Skills>`
    : `\t<Skills${skillsAttrs}>\n\t\t<SkillSet id="1"/>\n\t</Skills>`

  return `<?xml version="1.0" encoding="UTF-8"?>\n<PathOfBuilding2>\n${buildSection}\n${notesSection}\n${skillsSection}\n</PathOfBuilding2>`
}

export async function exportLineupToPobCode(options: ExportLineupOptions): Promise<string> {
  return encodeXmlToPobCode(buildLineupPobXml(options))
}
