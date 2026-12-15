import recommendedSupportsRaw from '../../data/generated/poe2-1.0.0.2-recommended-supports.json' with { type: 'json' }
import { isUndeadMinion, type PlanningCatalog } from './minion-planning.ts'

export type RecommendedSupportTier = 1 | 2 | 3 | 4 | 5
export type RecommendedSupportStatus = 'modeled' | 'not-scored-for-minion' | 'not-modeled'

export const RECOMMENDED_SUPPORTS_TIERS: readonly RecommendedSupportTier[] = [1, 2, 3, 4, 5]

export interface RawRecommendedSupportItem {
  name: string
  tier: number
  gemId?: string
}

export interface RawRecommendedSkillRecord {
  name: string
  gemId?: string
  row?: number
  tiers: Record<string, readonly RawRecommendedSupportItem[]>
}

export interface RecommendedSupportsDataset {
  patch: string
  skills: Record<string, RawRecommendedSkillRecord>
}

export interface ModeledSupportRecord {
  name: string
  aliases?: readonly string[]
  compatible_groups?: readonly string[]
}

export interface RecommendedSkillInput {
  id: string
  name?: string
  species?: string | null
  gem?: string
  tags?: readonly string[]
}

export interface RecommendedSupportEntry {
  name: string
  tier: RecommendedSupportTier
  gemId?: string
  status: RecommendedSupportStatus
  modeled: boolean
  catalogModeled: boolean
  canonicalName: string | null
}

export interface RecommendedSupportTierGroup {
  tier: RecommendedSupportTier
  entries: RecommendedSupportEntry[]
}

export interface ResolvedRecommendedSupports {
  skillId: string
  skillName: string
  isInheritedBindSpectre: boolean
  heading: string
  patch: string
  tiers: RecommendedSupportTierGroup[]
  totalCount: number
  modeledCount: number
  notScoredForMinionCount: number
  unmodeledCount: number
}

export const recommendedSupportsData: RecommendedSupportsDataset = recommendedSupportsRaw as RecommendedSupportsDataset

export function normalizeSupportLookupName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

export function buildModeledSupportIndex(
  supports: readonly ModeledSupportRecord[],
): Map<string, ModeledSupportRecord> {
  const index = new Map<string, ModeledSupportRecord>()
  for (const support of supports) {
    index.set(normalizeSupportLookupName(support.name), support)
    for (const alias of support.aliases ?? []) {
      const normalized = normalizeSupportLookupName(alias)
      if (!index.has(normalized)) index.set(normalized, support)
    }
  }
  return index
}

export function resolveRecommendedSkillId(skill: Pick<RecommendedSkillInput, 'id' | 'species' | 'gem'>): string {
  if (skill.species !== null && skill.species !== undefined) return 'bind-spectre'
  if (skill.gem === 'Bind Spectre') return 'bind-spectre'
  return skill.id
}

export function isRecommendedSupportLegalForSkill(
  support: ModeledSupportRecord,
  skill: RecommendedSkillInput,
  fallbackGroupIds?: readonly string[],
): boolean {
  if (Array.isArray(support.compatible_groups)) {
    const allowedByGroup = skill.id === 'bind-spectre' && fallbackGroupIds && fallbackGroupIds.length > 0
      ? fallbackGroupIds.some(groupId => support.compatible_groups!.includes(groupId))
      : support.compatible_groups.includes(skill.id)
    if (!allowedByGroup) return false
  }
  if (support.name === 'Muster' && Array.isArray(skill.tags)) {
    if (!isUndeadMinion({ tags: skill.tags })) return false
  }
  return true
}

export function getRecommendedSupportsForSkill(
  skill: RecommendedSkillInput,
  supports: readonly ModeledSupportRecord[] | ReadonlyMap<string, ModeledSupportRecord>,
  dataset: RecommendedSupportsDataset = recommendedSupportsData,
  options?: { fallbackGroupIds?: readonly string[] },
): ResolvedRecommendedSupports | null {
  const skillId = resolveRecommendedSkillId(skill)
  const record = dataset.skills[skillId]
  if (!record) return null

  const modeledIndex: ReadonlyMap<string, ModeledSupportRecord> = Array.isArray(supports)
    ? buildModeledSupportIndex(supports)
    : supports as ReadonlyMap<string, ModeledSupportRecord>

  const tiers: RecommendedSupportTierGroup[] = []
  let totalCount = 0
  let modeledCount = 0
  let notScoredForMinionCount = 0
  let unmodeledCount = 0

  for (const tier of RECOMMENDED_SUPPORTS_TIERS) {
    const rawItems = record.tiers[String(tier)] ?? []
    if (!rawItems.length) continue
    const entries: RecommendedSupportEntry[] = rawItems.map(item => {
      const matched = modeledIndex.get(normalizeSupportLookupName(item.name)) ?? null
      const catalogModeled = matched !== null
      const modeled = matched !== null && isRecommendedSupportLegalForSkill(matched, skill, options?.fallbackGroupIds)
      const status: RecommendedSupportStatus = modeled
        ? 'modeled'
        : catalogModeled
          ? 'not-scored-for-minion'
          : 'not-modeled'
      totalCount++
      if (status === 'modeled') modeledCount++
      else if (status === 'not-scored-for-minion') notScoredForMinionCount++
      else unmodeledCount++
      return {
        name: item.name,
        tier,
        ...(item.gemId !== undefined ? { gemId: item.gemId } : {}),
        status,
        modeled,
        catalogModeled,
        canonicalName: matched?.name ?? null,
      }
    })
    tiers.push({ tier, entries })
  }

  const isInheritedBindSpectre = skillId === 'bind-spectre' && skill.id !== 'bind-spectre'
  return {
    skillId,
    skillName: record.name,
    isInheritedBindSpectre,
    heading: isInheritedBindSpectre || skillId === 'bind-spectre'
      ? 'Bind Spectre in-game recommended supports'
      : 'In-game recommended supports',
    patch: dataset.patch,
    tiers,
    totalCount,
    modeledCount,
    notScoredForMinionCount,
    unmodeledCount,
  }
}

export function getRecommendedSupportsForGroup(
  groupId: string,
  catalog: Pick<PlanningCatalog, 'skills' | 'supports'>,
  dataset: RecommendedSupportsDataset = recommendedSupportsData,
): ResolvedRecommendedSupports | null {
  const skill = catalog.skills.find(entry => entry.id === groupId)
  if (skill) return getRecommendedSupportsForSkill(skill, catalog.supports, dataset)
  if (groupId in dataset.skills) {
    const fallbackGroupIds = groupId === 'bind-spectre'
      ? catalog.skills.filter(entry => entry.species !== null).map(entry => entry.id)
      : undefined
    return getRecommendedSupportsForSkill(
      { id: groupId, species: null, ...(groupId === 'bind-spectre' ? { tags: ['undead'] } : {}) },
      catalog.supports,
      dataset,
      { fallbackGroupIds },
    )
  }
  return null
}
