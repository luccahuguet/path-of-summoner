import { defaultRankingObjective, normalizeMapModifiers, validateAscendancy } from './minion-budget.ts'
import type { MinionComparisonOptions } from './minion-comparison.ts'
import { validateProgressionStage } from './minion-planning.ts'
import { canonicalUniqueIds } from './unique-items.ts'

export const defaultComparisonCacheSize = 16

const objectIds = new WeakMap<object, number>()
let nextObjectId = 1

function objectId(value: object | undefined): number {
  if (!value) return 0
  let id = objectIds.get(value)
  if (id === undefined) {
    id = nextObjectId++
    objectIds.set(value, id)
  }
  return id
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    )
  }
  return value
}

function normalizeMapModsField<T extends { map_mods?: unknown } | undefined>(
  value: T,
  preserveExplicitClear = false,
): T {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'map_mods') || value.map_mods === undefined) return value
  try {
    const normalized = normalizeMapModifiers(value.map_mods)
    if (normalized === undefined) {
      if (preserveExplicitClear) return { ...value, map_mods: null }
      const { map_mods: _removed, ...rest } = value
      return rest as T
    }
    return { ...value, map_mods: normalized }
  } catch {
    return value
  }
}

function normalizeUniquesField<T extends { uniques?: unknown } | undefined>(value: T): T {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'uniques') || value.uniques === undefined) return value
  try {
    const normalized = canonicalUniqueIds(value.uniques as string[])
    if (normalized === undefined) {
      const { uniques: _removed, ...rest } = value
      return rest as T
    }
    return { ...value, uniques: normalized }
  } catch {
    return value
  }
}

function normalizeAscendancyField<T extends { ascendancy?: unknown } | undefined>(value: T): T {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'ascendancy') || value.ascendancy === undefined) return value
  try {
    const normalized = validateAscendancy(value.ascendancy)
    if (normalized === undefined) {
      const { ascendancy: _removed, ...rest } = value
      return rest as T
    }
    return { ...value, ascendancy: normalized }
  } catch {
    return value
  }
}

function normalizeStageField<T extends { stage?: unknown } | undefined>(value: T): T {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'stage') || value.stage === undefined) return value
  try {
    const normalized = validateProgressionStage(value.stage)
    if (normalized === undefined) {
      const { stage: _removed, ...rest } = value
      return rest as T
    }
    return { ...value, stage: normalized }
  } catch {
    return value
  }
}

export function comparisonCacheKey(
  options: MinionComparisonOptions,
  journal?: object,
  research?: object,
): string {
  const normalizedOverrides = normalizeStageField(normalizeAscendancyField(normalizeUniquesField(normalizeMapModsField(options.overrides, false))))
  const overridesHasMapMods = Boolean(
    normalizedOverrides && typeof normalizedOverrides === 'object' && !Array.isArray(normalizedOverrides)
    && Object.hasOwn(normalizedOverrides, 'map_mods') && normalizedOverrides.map_mods !== undefined,
  )
  const normalizedDamageOverrides = normalizeAscendancyField(normalizeMapModsField(options.damageOverrides, overridesHasMapMods))
  return JSON.stringify({
    journalId: objectId(journal),
    researchId: objectId(research),
    metric: options.metric ?? 'averageDps',
    objective: options.objective ?? defaultRankingObjective,
    case: options.case ?? 'default',
    includeSupportVariants: options.includeSupportVariants ?? false,
    overrides: canonicalize(normalizedOverrides ?? {}),
    damageOverrides: canonicalize(normalizedDamageOverrides ?? {}),
  })
}

export function stabilityCacheKey(
  options: MinionComparisonOptions,
  journal?: object,
  research?: object,
): string {
  return comparisonCacheKey({ ...options, includeSupportVariants: false }, journal, research)
}

export class LruCache<K, V> {
  readonly maxEntries: number
  private readonly entries = new Map<K, V>()

  constructor(maxEntries = defaultComparisonCacheSize) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError('Cache capacity must be a positive integer.')
    }
    this.maxEntries = maxEntries
  }

  get size(): number {
    return this.entries.size
  }

  has(key: K): boolean {
    return this.entries.has(key)
  }

  get(key: K): V | undefined {
    if (!this.entries.has(key)) return undefined
    const value = this.entries.get(key)!
    this.entries.delete(key)
    this.entries.set(key, value)
    return value
  }

  set(key: K, value: V): void {
    if (this.entries.has(key)) this.entries.delete(key)
    this.entries.set(key, value)
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next()
      if (oldest.done) break
      this.entries.delete(oldest.value)
    }
  }

  clear(): void {
    this.entries.clear()
  }
}
