// Pure build-time and load-time overlay resolver for data/minions.yml.
// Resolves declarative $ref and $ref_levels directives against derived game data,
// strips provenance objects, validates explicit overrides against REFERENCES.md anchors,
// and fails loudly on stale overrides or missing paths.

export interface ProvenanceLeaf<T = number> {
  value: T
  patch: string
  table: string
  row: number | string
  column: string
}

export interface CatalogOverride<T = unknown> {
  value: T
  reason: string
  references: string
}

export interface ResolveMinionCatalogOptions {
  referencesText?: string
}

type Primitive = number | string | boolean | null

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isProvenanceLeaf(value: unknown): value is ProvenanceLeaf<unknown> {
  if (!isPlainObject(value)) return false
  return (
    Object.hasOwn(value, 'value') &&
    Object.hasOwn(value, 'patch') &&
    Object.hasOwn(value, 'table') &&
    Object.hasOwn(value, 'row') &&
    Object.hasOwn(value, 'column') &&
    typeof value.patch === 'string' &&
    typeof value.table === 'string' &&
    typeof value.column === 'string' &&
    (typeof value.row === 'number' || typeof value.row === 'string')
  )
}

function isValidPrimitive(value: unknown): value is Primitive {
  if (typeof value === 'number') return Number.isFinite(value)
  return typeof value === 'string' || typeof value === 'boolean' || value === null
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false
    }
    return true
  }
  return a === b
}

export function slugifyMarkdownHeading(heading: string): string {
  const cleaned = heading
    .replace(/\s+#+\s*$/, '')
    .trim()
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-')
  return cleaned
}

export function extractMarkdownHeadingSlugs(markdown: string): Set<string> {
  const slugs = new Set<string>()
  const counts = new Map<string, number>()
  let activeFence: { char: string; length: number } | null = null

  for (const line of markdown.split(/\r?\n/)) {
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!activeFence) {
        activeFence = { char: marker[0], length: marker.length }
        continue
      }
      if (marker[0] === activeFence.char && marker.length >= activeFence.length && /^\s{0,3}(?:`{3,}|~{3,})\s*$/.test(line)) {
        activeFence = null
        continue
      }
    }
    if (activeFence) continue

    const headingMatch = line.match(/^\s{0,3}#{1,6}\s+(.+)$/)
    if (!headingMatch) continue
    const base = slugifyMarkdownHeading(headingMatch[1])
    if (!base) continue

    const seen = counts.get(base) ?? 0
    let slug = seen === 0 ? base : `${base}-${seen}`
    let nextCount = seen + 1
    while (slugs.has(slug)) {
      slug = `${base}-${nextCount}`
      nextCount++
    }
    counts.set(base, nextCount)
    slugs.add(slug)
  }

  return slugs
}

const SEMICOLON_CHAR = String.fromCharCode(59)

function parseReferencesAnchor(references: unknown, catalogPath: string, label = 'Override'): string {
  if (typeof references !== 'string') {
    throw new Error(`${label} at ${catalogPath} requires a non-empty references anchor string`)
  }
  const trimmed = references.trim()
  const match = trimmed.match(/^(?:REFERENCES\.md)?#([^\s#]+)$/)
  if (!match) {
    throw new Error(`${label} at ${catalogPath} has invalid references anchor ${JSON.stringify(references)} (expected REFERENCES.md#slug or #slug)`)
  }
  return match[1]
}

function resolveContextTip(
  contextTip: unknown,
  catalogPath: string,
  headingSlugs: Set<string> | null,
): string {
  if (!isPlainObject(contextTip)) {
    throw new Error(`Context tip at ${catalogPath} must be an object with text and references`)
  }
  assertAllowedKeys(contextTip, ['text', 'references'], catalogPath, 'context_tip')

  if (typeof contextTip.text !== 'string' || !contextTip.text.trim()) {
    throw new Error(`Context tip at ${catalogPath} requires a non-empty text string`)
  }
  const trimmedText = contextTip.text.trim()
  if (trimmedText.includes(SEMICOLON_CHAR)) {
    throw new Error(`Context tip at ${catalogPath} must not contain semicolons`)
  }

  const rawReferences = contextTip.references
  const references = typeof rawReferences === 'string'
    ? [rawReferences]
    : Array.isArray(rawReferences) && rawReferences.length > 0
      ? rawReferences
      : null
  if (!references) {
    throw new Error(`Context tip at ${catalogPath} requires a non-empty references anchor or anchor list`)
  }

  for (const reference of references) {
    const slug = parseReferencesAnchor(reference, catalogPath, 'Context tip')
    if (headingSlugs !== null && !headingSlugs.has(slug)) {
      throw new Error(`Context tip at ${catalogPath} references missing REFERENCES.md anchor "#${slug}"`)
    }
  }

  return trimmedText
}

function assertAllowedKeys(obj: Record<string, unknown>, allowed: readonly string[], catalogPath: string, label: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new Error(`Unexpected key ${JSON.stringify(key)} in ${label} at ${catalogPath}`)
    }
  }
}

function resolveGeneratedDotPath(generatedData: unknown, refPath: string, catalogPath: string): Primitive {
  if (!isPlainObject(generatedData)) {
    throw new Error(`Cannot resolve ${JSON.stringify(refPath)} at ${catalogPath} because generated data is missing`)
  }
  if (typeof refPath !== 'string' || !refPath.trim()) {
    throw new Error(`Invalid $ref path at ${catalogPath}: expected a non-empty string`)
  }
  const segments = refPath.split('.')
  if (segments.some(segment => segment.length === 0)) {
    throw new Error(`Invalid $ref path ${JSON.stringify(refPath)} at ${catalogPath}`)
  }

  let current: unknown = generatedData
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9]\d*)$/.test(segment)) {
        throw new Error(`Missing generated data path ${JSON.stringify(refPath)} (stopped at ${JSON.stringify(segment)}) referenced at ${catalogPath}`)
      }
      const index = Number(segment)
      if (!Number.isSafeInteger(index) || index >= current.length) {
        throw new Error(`Missing generated data path ${JSON.stringify(refPath)} (stopped at ${JSON.stringify(segment)}) referenced at ${catalogPath}`)
      }
      current = current[index]
      continue
    }
    if (!isPlainObject(current) || !Object.hasOwn(current, segment)) {
      throw new Error(`Missing generated data path ${JSON.stringify(refPath)} (stopped at ${JSON.stringify(segment)}) referenced at ${catalogPath}`)
    }
    current = current[segment]
  }

  const unwrapped = isProvenanceLeaf(current) ? current.value : current
  if (!isValidPrimitive(unwrapped)) {
    throw new Error(`Generated data path ${JSON.stringify(refPath)} referenced at ${catalogPath} did not resolve to a finite number or primitive`)
  }
  return unwrapped
}

function resolveGeneratedLevels(
  generatedData: unknown,
  pattern: unknown,
  levels: unknown,
  catalogPath: string,
): Primitive[] {
  if (typeof pattern !== 'string' || !pattern.trim()) {
    throw new Error(`Invalid $ref_levels pattern at ${catalogPath}: expected a non-empty string`)
  }
  const segments = pattern.split('.')
  if (segments.some(segment => segment.length === 0)) {
    throw new Error(`Invalid $ref_levels pattern ${JSON.stringify(pattern)} at ${catalogPath}`)
  }
  const wildcardIndices = segments.reduce<number[]>((acc, segment, index) => {
    if (segment === '*') acc.push(index)
    return acc
  }, [])
  if (wildcardIndices.length !== 1) {
    throw new Error(`$ref_levels pattern ${JSON.stringify(pattern)} at ${catalogPath} must contain exactly one "*" level segment`)
  }

  if (!Array.isArray(levels) || levels.length !== 2) {
    throw new Error(`$ref_levels at ${catalogPath} requires a [start, end] levels tuple`)
  }
  const [start, end] = levels
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || start > end) {
    throw new Error(`Invalid levels range ${JSON.stringify(levels)} in $ref_levels at ${catalogPath}`)
  }

  const wildcardIndex = wildcardIndices[0]
  const resolved: Primitive[] = []
  for (let level = start; level <= end; level++) {
    const levelSegments = [...segments]
    levelSegments[wildcardIndex] = String(level)
    resolved.push(resolveGeneratedDotPath(generatedData, levelSegments.join('.'), `${catalogPath}[level ${level}]`))
  }
  return resolved
}

function resolveOverride(
  override: unknown,
  generatedValue: Primitive | Primitive[],
  isLevels: boolean,
  catalogPath: string,
  headingSlugs: Set<string> | null,
): Primitive | Primitive[] {
  if (!isPlainObject(override)) {
    throw new Error(`Override at ${catalogPath} must be an object with value, reason, and references`)
  }
  assertAllowedKeys(override, ['value', 'reason', 'references'], catalogPath, 'override')

  if (!Object.hasOwn(override, 'value') || override.value === undefined) {
    throw new Error(`Override at ${catalogPath} is missing value`)
  }
  if (typeof override.reason !== 'string' || !override.reason.trim()) {
    throw new Error(`Override at ${catalogPath} requires a non-empty reason string`)
  }

  const slug = parseReferencesAnchor(override.references, catalogPath)
  if (headingSlugs !== null && !headingSlugs.has(slug)) {
    throw new Error(`Override at ${catalogPath} references missing REFERENCES.md anchor "#${slug}"`)
  }

  const overrideValue = override.value
  if (isLevels) {
    if (!Array.isArray(overrideValue)) {
      throw new Error(`Override value for $ref_levels at ${catalogPath} must be an array`)
    }
    const generatedArray = generatedValue as Primitive[]
    if (overrideValue.length !== generatedArray.length) {
      throw new Error(`Override value length (${overrideValue.length}) for $ref_levels at ${catalogPath} does not match level count (${generatedArray.length})`)
    }
    for (let i = 0; i < overrideValue.length; i++) {
      if (!isValidPrimitive(overrideValue[i])) {
        throw new Error(`Override value at ${catalogPath}[${i}] must be a finite number or primitive`)
      }
    }
  } else if (!isValidPrimitive(overrideValue)) {
    throw new Error(`Override value for $ref at ${catalogPath} must be a finite number or primitive`)
  }

  if (valuesEqual(overrideValue, generatedValue)) {
    throw new Error(`Stale override at ${catalogPath}: override value matches generated value ${JSON.stringify(generatedValue)} — remove the override to fall back to generated data`)
  }

  return isLevels ? [...(overrideValue as Primitive[])] : (overrideValue as Primitive)
}

export function hasCatalogOverlayDirectives(node: unknown, isRoot = true): boolean {
  if (Array.isArray(node)) {
    return node.some(item => hasCatalogOverlayDirectives(item, false))
  }
  if (!isPlainObject(node)) return false
  if (isRoot && Object.hasOwn(node, 'generated_data')) return true
  if (Object.hasOwn(node, '$ref') || Object.hasOwn(node, '$ref_levels')) return true
  if (Object.hasOwn(node, 'context_tip') && isPlainObject(node.context_tip)) return true
  return Object.values(node).some(value => hasCatalogOverlayDirectives(value, false))
}

export function resolveMinionCatalog<T>(
  rawCatalog: T,
  generatedData: unknown,
  options: ResolveMinionCatalogOptions = {},
): T {
  const headingSlugs = options.referencesText !== undefined
    ? extractMarkdownHeadingSlugs(options.referencesText)
    : null

  function walk(node: unknown, path: string, isRoot: boolean): unknown {
    if (Array.isArray(node)) {
      return node.map((item, index) => walk(item, `${path}[${index}]`, false))
    }
    if (!isPlainObject(node)) return node

    const hasRef = Object.hasOwn(node, '$ref')
    const hasRefLevels = Object.hasOwn(node, '$ref_levels')
    if (hasRef && hasRefLevels) {
      throw new Error(`Directive at ${path} cannot specify both $ref and $ref_levels`)
    }

    if (hasRef) {
      assertAllowedKeys(node, ['$ref', 'override'], path, '$ref directive')
      const generatedValue = resolveGeneratedDotPath(generatedData, node.$ref as string, path)
      if (Object.hasOwn(node, 'override')) {
        return resolveOverride(node.override, generatedValue, false, path, headingSlugs)
      }
      return generatedValue
    }

    if (hasRefLevels) {
      assertAllowedKeys(node, ['$ref_levels', 'levels', 'override'], path, '$ref_levels directive')
      const generatedValue = resolveGeneratedLevels(generatedData, node.$ref_levels, node.levels, path)
      if (Object.hasOwn(node, 'override')) {
        return resolveOverride(node.override, generatedValue, true, path, headingSlugs)
      }
      return generatedValue
    }

    const resolved: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(node)) {
      if (isRoot && key === 'generated_data') {
        if (typeof value !== 'string' || !value.trim()) {
          throw new Error('Top-level generated_data must be a non-empty relative path string')
        }
        continue
      }
      const nextPath = path === '$' ? key : `${path}.${key}`
      if (key === 'context_tip') {
        resolved[key] = resolveContextTip(value, nextPath, headingSlugs)
        continue
      }
      resolved[key] = walk(value, nextPath, false)
    }
    return resolved
  }

  return walk(rawCatalog, '$', true) as T
}
