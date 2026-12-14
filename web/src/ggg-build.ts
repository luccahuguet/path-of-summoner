// Pure GGG in-game Build Planner (.build) JSON exporter: zero DOM dependencies so Node tests import it directly.
// Schema verified against https://www.pathofexile.com/developer/docs/game (Build Planner Version 1 Experimental).
// Reuses the verified BaseItemTypes gem IDs from pob-code.ts so there is a single source of truth.
import { effectiveGemLevelWithSupports } from './minion-budget.ts'
import { defaultGemLevel, defaultGemQuality, type PlanningSnapshot } from './minion-planning.ts'
import { findPobSkillMapping, findPobSupportMapping, type ExportLineupGroup } from './pob-code.ts'

export interface GggBuildSupport {
  id: string
  level_interval?: number | [number, number]
  additional_text?: string
}

export interface GggBuildSkill {
  id: string
  level_interval?: number | [number, number]
  additional_text?: string
  support_skills?: (string | GggBuildSupport)[]
}

export interface GggBuildFile {
  name: string
  author?: string
  link?: string
  description?: string
  ascendancy?: string
  passives?: unknown[]
  skills?: (string | GggBuildSkill)[]
  inventory_slots?: Record<string, unknown>
}

export interface GggBuildLineup {
  allocations: readonly ExportLineupGroup[]
  spiritUsed?: { min: number; max: number; remaining?: number }
}

export interface GggBuildExportOptions {
  snapshot?: Pick<PlanningSnapshot, 'groups' | 'resources' | 'catalog'>
  rank?: number
  label?: string
  commonLevel?: number
  spiritBudget?: number | null
  patch?: string
  shareUrl?: string
  author?: string
}

export interface GggBuildExportResult {
  build: GggBuildFile
  json: string
  filename: string
  omittedGrantedSkills: string[]
}

export const gggBuildAllowedRootKeys = [
  'name',
  'author',
  'link',
  'description',
  'ascendancy',
  'passives',
  'skills',
  'inventory_slots',
] as const

const baseItemTypePattern = /^Metadata\/Items\/Gems?\/[A-Za-z0-9_/]+$/
const semicolon = String.fromCharCode(59)
const maxBuildNameChars = 120

function sanitizeSingleLine(raw: string): string {
  return raw
    .replaceAll(semicolon, ',')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function validHttpUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    const href = parsed.toString()
    if (href.includes(semicolon)) return undefined
    return href
  } catch {
    return undefined
  }
}

function sanitizeFilename(options: Pick<GggBuildExportOptions, 'rank' | 'label'>): string {
  if (options.rank !== undefined && Number.isInteger(options.rank) && options.rank >= 1) {
    return `summoner-of-exile-rank-${options.rank}.build`
  }
  if (options.label?.trim()) {
    const slug = options.label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
    return `summoner-of-exile-${slug || 'lineup'}.build`
  }
  return 'summoner-of-exile-lineup.build'
}

function resolveSupportMapping(
  supportName: string,
  snapshot?: Pick<PlanningSnapshot, 'catalog'>,
) {
  const direct = findPobSupportMapping(supportName)
  if (direct) return direct
  const catalogMatch = snapshot?.catalog?.supports.find(
    support => support.name === supportName || support.aliases.includes(supportName),
  )
  if (catalogMatch) {
    const canonical = findPobSupportMapping(catalogMatch.name)
    if (canonical) return canonical
  }
  throw new Error(`Missing BaseItemTypes gem ID for modeled support: ${supportName}`)
}

function formatActorNote(
  groupId: string,
  count: number,
  actorsPerCount: number | null | undefined,
): string {
  if (!actorsPerCount || actorsPerCount <= 1) return ''
  const total = count * actorsPerCount
  if (groupId === 'wolf-pack') return ` (${total} wolves)`
  if (groupId === 'hound') return ` (${total} hounds)`
  if (groupId === 'ravenous-swarm') return ` (${total} swarms)`
  return ` (${total} minions)`
}

export function exportGggBuild(
  lineup: GggBuildLineup,
  options: GggBuildExportOptions = {},
): GggBuildExportResult {
  const groupLookup = new Map((options.snapshot?.groups ?? []).map(group => [group.id, group]))
  const defaultLevel = options.commonLevel ?? defaultGemLevel
  const defaultQuality = options.snapshot?.groups[0]?.inputs.quality.value ?? defaultGemQuality
  const spiritBudget = options.spiritBudget !== undefined
    ? options.spiritBudget
    : (options.snapshot?.resources.spirit.value ?? null)
  const patch = sanitizeSingleLine(options.patch ?? options.snapshot?.catalog?.source?.game_patch ?? '1.0.0') || '1.0.0'

  const skills: GggBuildSkill[] = []
  const omittedGrantedSkills: string[] = []
  const grantedSkillLines: string[] = []
  const lineupSummaryParts: string[] = []
  const nameSummaryParts: string[] = []
  let hasSpectre = false

  for (const allocation of lineup.allocations) {
    if (!Number.isSafeInteger(allocation.count) || allocation.count < 0) {
      throw new Error(`Invalid allocation count for ${allocation.group}: ${allocation.count}`)
    }
    if (allocation.count === 0) continue

    const mapping = findPobSkillMapping(allocation.group)
    if (!mapping || !baseItemTypePattern.test(mapping.gemId)) {
      throw new Error(`Missing BaseItemTypes gem ID for minion skill: ${allocation.group}`)
    }

    const group = groupLookup.get(allocation.group)
    const level = allocation.level ?? group?.inputs.effectiveLevel.value ?? defaultLevel
    const quality = allocation.quality ?? group?.inputs.quality.value ?? defaultQuality
    const species = group?.species ?? (mapping.skillMinion ? mapping.nameSpec.replace(/^Spectre:\s*/, '') : null)
    const displayName = sanitizeSingleLine(
      group?.skill.name ?? species ?? mapping.nameSpec.replace(/^(?:Spectre:\s*|Summon\s+)/, ''),
    )
    const grant = group?.skill.grant ?? mapping.grantedBy ?? null
    const combatLevel = effectiveGemLevelWithSupports(level, allocation.supports)
    const actorsPerCount = group?.skill.pack && group.skill.model_levels
      && combatLevel >= group.skill.model_levels[0]
      && combatLevel <= group.skill.model_levels[1]
      ? group.skill.pack.sizes[combatLevel - group.skill.model_levels[0]]
        + (group.skill.pack.quality_per_actor ? Math.floor(quality / group.skill.pack.quality_per_actor) : 0)
      : group?.actorsPerCount
    const actorNote = formatActorNote(allocation.group, allocation.count, actorsPerCount)

    const supportIds: string[] = []
    const supportNames: string[] = []
    for (const rawSupport of allocation.supports) {
      const support = resolveSupportMapping(rawSupport, options.snapshot)
      if (!baseItemTypePattern.test(support.gemId)) {
        throw new Error(`Invalid BaseItemTypes gem ID for support ${support.name}: ${support.gemId}`)
      }
      if (!supportIds.includes(support.gemId)) {
        supportIds.push(support.gemId)
        supportNames.push(support.name)
      }
    }

    lineupSummaryParts.push(`${allocation.count}x ${displayName}${actorNote} (Lv ${level})`)
    nameSummaryParts.push(`${allocation.count}x ${displayName}`)

    // GGG Build Planner skills[] accepts Uncut Skill/Spirit Gems only. Granted skills go into description.
    if (grant) {
      if (!omittedGrantedSkills.includes(displayName)) omittedGrantedSkills.push(displayName)
      const grantLabel = grant === 'sceptre'
        ? 'sceptre-granted'
        : grant === 'ascendancy'
          ? 'Ascendancy-granted'
          : 'granted'
      const qualityPart = quality > 0 ? `, ${quality}% quality` : ''
      const supportsPart = supportNames.length ? supportNames.join(', ') : 'none'
      grantedSkillLines.push(
        `- ${displayName} (${grantLabel}): ${allocation.count}x${actorNote}, Gem level ${level}${qualityPart}, Supports: ${supportsPart}`,
      )
      continue
    }

    if (species) hasSpectre = true
    const additionalParts = [
      ...(species ? [sanitizeSingleLine(species)] : []),
      `${allocation.count}x${actorNote}`,
      `Gem level ${level}`,
      ...(quality > 0 ? [`${quality}% quality`] : []),
    ]
    const skillEntry: GggBuildSkill = {
      id: mapping.gemId,
      additional_text: additionalParts.join(' · '),
      ...(supportIds.length ? { support_skills: supportIds } : {}),
    }
    skills.push(skillEntry)
  }

  const rawComposition = nameSummaryParts.join(' + ')
  let name: string
  if (options.label?.trim()) {
    const cleanLabel = sanitizeSingleLine(options.label)
    name = cleanLabel.startsWith('Summoner of Exile') ? cleanLabel : `Summoner of Exile · ${cleanLabel}`
  } else if (options.rank !== undefined && Number.isInteger(options.rank) && options.rank >= 1) {
    name = rawComposition ? `Summoner of Exile #${options.rank} · ${rawComposition}` : `Summoner of Exile #${options.rank}`
  } else {
    name = rawComposition ? `Summoner of Exile · ${rawComposition}` : 'Summoner of Exile lineup'
  }
  if (name.length > maxBuildNameChars) name = `${name.slice(0, maxBuildNameChars - 1)}…`

  const headerParts = [`PoE2 ${patch} lineup from Summoner of Exile`]
  if (lineup.spiritUsed && spiritBudget !== null && Number.isFinite(spiritBudget)) {
    const usedText = lineup.spiritUsed.min === lineup.spiritUsed.max
      ? String(lineup.spiritUsed.max)
      : `${lineup.spiritUsed.min}–${lineup.spiritUsed.max}`
    const spareText = lineup.spiritUsed.remaining !== undefined ? ` (${lineup.spiritUsed.remaining} spare)` : ''
    headerParts.push(`Spirit: ${usedText} / ${Math.round(spiritBudget)}${spareText}`)
  } else if (lineup.spiritUsed) {
    const usedText = lineup.spiritUsed.min === lineup.spiritUsed.max
      ? String(lineup.spiritUsed.max)
      : `${lineup.spiritUsed.min}–${lineup.spiritUsed.max}`
    headerParts.push(`Spirit used: ${usedText}`)
  } else if (spiritBudget !== null && Number.isFinite(spiritBudget)) {
    headerParts.push(`Spirit budget: ${Math.round(spiritBudget)}`)
  }

  const descriptionLines = [
    headerParts.join(' · '),
    `Lineup: ${lineupSummaryParts.length ? lineupSummaryParts.join(' + ') : 'empty'}`,
  ]
  if (grantedSkillLines.length) {
    descriptionLines.push(
      '',
      'Granted skills omitted from skills[] (not Uncut Skill or Spirit Gems):',
      ...grantedSkillLines,
    )
  }
  if (hasSpectre) {
    descriptionLines.push(
      '',
      'Bind Spectre entries note the target species in additional_text because .build files have no Spectre species field.',
    )
  }
  descriptionLines.push(
    '',
    'Skills and supports only. Passive tree and equipment are not included.',
  )

  const link = validHttpUrl(options.shareUrl)
  const author = sanitizeSingleLine(options.author ?? 'Summoner of Exile') || 'Summoner of Exile'
  const build: GggBuildFile = {
    name,
    author,
    ...(link ? { link } : {}),
    description: descriptionLines.join('\n'),
    skills,
  }

  return {
    build,
    json: `${JSON.stringify(build, null, 2)}\n`,
    filename: sanitizeFilename(options),
    omittedGrantedSkills,
  }
}
