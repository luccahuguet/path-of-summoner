#!/usr/bin/env node
// Read-only diff and sanity validator for derived PoE2 game-data JSON snapshots
// produced by web/extract-game-data.mjs. Compares provenance-tagged numeric leaves
// across active_skills, actors, minion_skills, and supports, and runs range checks
// to catch dat-schema column mislabeling right after a game patch.
// Never imported in web/src/* and never touches the network.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  MODELED_ACTIVE_SKILLS,
  MODELED_ACTORS,
  MODELED_MINION_SKILLS,
  MODELED_SUPPORTS,
} from './extract-game-data.mjs'

export const SNAPSHOT_CATEGORIES = ['active_skills', 'actors', 'minion_skills', 'supports']

const PROVENANCE_KEYS = ['value', 'patch', 'table', 'row', 'column']
const STAT_MAP_SEGMENTS = new Set(['constant_stats', 'float_stats', 'additional_stats', 'quality_stats'])

export const REQUIRED_ENTITY_IDS = {
  active_skills: MODELED_ACTIVE_SKILLS.map(spec => spec.id),
  actors: MODELED_ACTORS.map(spec => spec.id),
  minion_skills: MODELED_MINION_SKILLS.map(spec => spec.id),
  supports: MODELED_SUPPORTS.map(spec => spec.name),
}

export const FIELD_RANGE_RULES = {
  spirit_reservation_flat: { min: 0, minInclusive: true, max: 500, maxInclusive: true },
  pob_pre10_spectre_reservation: { min: 1, minInclusive: true, max: 500, maxInclusive: true },
  cast_time: { min: 0, minInclusive: true, max: 30, maxInclusive: true },
  attack_time: { min: 0, minInclusive: false, max: 30, maxInclusive: true },
  attack_range: { min: 0, minInclusive: false, max: 300, maxInclusive: true },
  crit_chance: { min: 0, minInclusive: true, max: 100, maxInclusive: true },
  life: { min: 0, minInclusive: false, max: 100, maxInclusive: true },
  damage: { min: 0, minInclusive: false, max: 100, maxInclusive: true },
  damage_spread: { min: 0, minInclusive: true, max: 1, maxInclusive: true },
  energy_shield: { min: 0, minInclusive: true, max: 10, maxInclusive: true },
  tier: { min: 0, minInclusive: true, max: 20, maxInclusive: true },
  req_str: { min: 0, minInclusive: true, max: 100, maxInclusive: true },
  req_dex: { min: 0, minInclusive: true, max: 100, maxInclusive: true },
  req_int: { min: 0, minInclusive: true, max: 100, maxInclusive: true },
  cooldown: { min: 0, minInclusive: true, max: 300, maxInclusive: true },
  stored_uses: { min: 1, minInclusive: true, max: 20, maxInclusive: true },
}

const ACTOR_ONLY_RANGE_FIELDS = new Set([
  'life',
  'damage',
  'damage_spread',
  'attack_time',
  'attack_range',
  'energy_shield',
  'pob_pre10_spectre_reservation',
])

function compareCodeUnits(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function roundDelta(delta) {
  if (!Number.isFinite(delta)) return null
  return delta === 0 ? 0 : Number(delta.toPrecision(12))
}

export function formatProvenance(prov) {
  if (!prov || typeof prov !== 'object') return '(unknown)'
  return `${prov.table}[${prov.row}].${prov.column}`
}

function extractProvenanceMeta(leaf) {
  return {
    patch: leaf.patch,
    table: leaf.table,
    row: leaf.row,
    column: leaf.column,
  }
}

function categoryOfPath(path) {
  const dot = path.indexOf('.')
  return dot < 0 ? path : path.slice(0, dot)
}

function leafFieldInfo(path) {
  const segments = path.split('.')
  const category = segments[0]
  const field = segments[segments.length - 1]
  const parentSegment = segments.length >= 2 ? segments[segments.length - 2] : ''
  const inStatMap = STAT_MAP_SEGMENTS.has(parentSegment)
  return { category, field, inStatMap, depth: segments.length }
}

// ---------------------------------------------------------------------------
// Provenance leaf inspection and deterministic flattening

export function isProvenanceLeaf(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  const keys = Object.keys(obj)
  if (keys.length !== PROVENANCE_KEYS.length) return false
  for (const key of PROVENANCE_KEYS) {
    if (!Object.hasOwn(obj, key)) return false
  }
  return (
    typeof obj.patch === 'string' &&
    obj.patch.length > 0 &&
    typeof obj.table === 'string' &&
    obj.table.length > 0 &&
    typeof obj.column === 'string' &&
    obj.column.length > 0
  )
}

export function flattenProvenanceLeaves(snapshot) {
  const entries = []
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return new Map()
  }

  function visit(node, path) {
    if (node == null || typeof node !== 'object') return
    if (isProvenanceLeaf(node)) {
      entries.push([path, node])
      return
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        visit(node[i], `${path}[${i}]`)
      }
      return
    }
    for (const key of Object.keys(node).sort(compareCodeUnits)) {
      visit(node[key], path ? `${path}.${key}` : key)
    }
  }

  for (const category of SNAPSHOT_CATEGORIES) {
    const section = snapshot[category]
    if (section && typeof section === 'object' && !Array.isArray(section)) {
      visit(section, category)
    }
  }

  entries.sort(([a], [b]) => compareCodeUnits(a, b))
  return new Map(entries)
}

// ---------------------------------------------------------------------------
// Snapshot diffing

function compareSources(fromSources, toSources) {
  const left = fromSources && typeof fromSources === 'object' && !Array.isArray(fromSources) ? fromSources : null
  const right = toSources && typeof toSources === 'object' && !Array.isArray(toSources) ? toSources : null
  const keys = new Set([
    ...(left ? Object.keys(left) : []),
    ...(right ? Object.keys(right) : []),
  ])
  const changes = []
  for (const field of [...keys].sort(compareCodeUnits)) {
    const fromVal = left ? left[field] : undefined
    const toVal = right ? right[field] : undefined
    if (fromVal !== toVal) {
      changes.push({ field, from: fromVal ?? null, to: toVal ?? null })
    }
  }
  return { from: left, to: right, changes }
}

function emptyCategoryCounts() {
  const out = {}
  for (const category of SNAPSHOT_CATEGORIES) {
    out[category] = { added: 0, removed: 0, changed: 0, unchanged: 0 }
  }
  return out
}

export function diffGameDataSnapshots(fromSnapshot, toSnapshot) {
  const fromLeaves = flattenProvenanceLeaves(fromSnapshot)
  const toLeaves = flattenProvenanceLeaves(toSnapshot)
  const allPaths = [...new Set([...fromLeaves.keys(), ...toLeaves.keys()])].sort(compareCodeUnits)

  const added = []
  const removed = []
  const changed = []
  let unchanged = 0
  const byCategory = emptyCategoryCounts()

  for (const path of allPaths) {
    const category = categoryOfPath(path)
    const bucket = byCategory[category]
    const fromLeaf = fromLeaves.get(path)
    const toLeaf = toLeaves.get(path)

    if (!fromLeaf && toLeaf) {
      added.push({
        path,
        category,
        value: toLeaf.value,
        provenance: extractProvenanceMeta(toLeaf),
      })
      if (bucket) bucket.added++
      continue
    }

    if (fromLeaf && !toLeaf) {
      removed.push({
        path,
        category,
        value: fromLeaf.value,
        provenance: extractProvenanceMeta(fromLeaf),
      })
      if (bucket) bucket.removed++
      continue
    }

    const fromVal = fromLeaf.value
    const toVal = toLeaf.value
    const sameNumeric = typeof fromVal === 'number' && typeof toVal === 'number' && Number.isFinite(fromVal) && Number.isFinite(toVal) && fromVal === toVal
    const sameNonNumeric = !(typeof fromVal === 'number' && typeof toVal === 'number') && Object.is(fromVal, toVal)
    if (sameNumeric || sameNonNumeric) {
      unchanged++
      if (bucket) bucket.unchanged++
      continue
    }

    const delta = typeof fromVal === 'number' && typeof toVal === 'number' && Number.isFinite(fromVal) && Number.isFinite(toVal)
      ? roundDelta(toVal - fromVal)
      : null
    changed.push({
      path,
      category,
      fromValue: fromVal,
      toValue: toVal,
      delta,
      fromProvenance: extractProvenanceMeta(fromLeaf),
      toProvenance: extractProvenanceMeta(toLeaf),
    })
    if (bucket) bucket.changed++
  }

  return {
    fromPatch: fromSnapshot?.patch ?? fromSnapshot?.sources?.poe2_patch ?? null,
    toPatch: toSnapshot?.patch ?? toSnapshot?.sources?.poe2_patch ?? null,
    sources: compareSources(fromSnapshot?.sources, toSnapshot?.sources),
    counts: {
      added: added.length,
      removed: removed.length,
      changed: changed.length,
      unchanged,
      totalFrom: fromLeaves.size,
      totalTo: toLeaves.size,
    },
    byCategory,
    added,
    removed,
    changed,
    unchanged,
  }
}

// ---------------------------------------------------------------------------
// Range & schema-mislabeling checks

function formatInterval(rule) {
  const left = rule.minInclusive ? '[' : '('
  const right = rule.maxInclusive ? ']' : ')'
  return `${left}${rule.min}, ${rule.max}${right}`
}

function inRange(value, rule) {
  const lowOk = rule.minInclusive ? value >= rule.min : value > rule.min
  const highOk = rule.maxInclusive ? value <= rule.max : value < rule.max
  return lowOk && highOk
}

export function validateSnapshotRanges(snapshot) {
  const errors = []
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return { ok: false, errors: ['Snapshot root must be a JSON object'] }
  }

  for (const category of SNAPSHOT_CATEGORIES) {
    const section = snapshot[category]
    if (!section || typeof section !== 'object' || Array.isArray(section)) {
      errors.push(`Missing required category "${category}"`)
      continue
    }
    for (const entityId of REQUIRED_ENTITY_IDS[category]) {
      const entity = section[entityId]
      if (!entity || typeof entity !== 'object' || Array.isArray(entity)) {
        errors.push(`Missing required modeled entity ${category}.${entityId}`)
      }
    }
  }

  const leaves = flattenProvenanceLeaves(snapshot)
  for (const [path, leaf] of leaves) {
    const provLabel = formatProvenance(leaf)
    if (!Number.isInteger(leaf.row) || leaf.row < 0) {
      errors.push(`${path}: row must be a non-negative integer (got ${JSON.stringify(leaf.row)}) [${provLabel}]`)
    }
    if (typeof leaf.value !== 'number' || !Number.isFinite(leaf.value)) {
      const display = typeof leaf.value === 'number' ? String(leaf.value) : JSON.stringify(leaf.value)
      errors.push(`${path}: value must be a finite number (got ${display}) [${provLabel}]`)
      continue
    }

    const { category, field, inStatMap } = leafFieldInfo(path)
    if (inStatMap) continue
    if (ACTOR_ONLY_RANGE_FIELDS.has(field) && category !== 'actors') continue

    const rule = FIELD_RANGE_RULES[field]
    if (rule && !inRange(leaf.value, rule)) {
      errors.push(`${path}: value ${leaf.value} out of range ${formatInterval(rule)} [${provLabel}]`)
    }
  }

  return { ok: errors.length === 0, errors }
}

// ---------------------------------------------------------------------------
// Report formatting (plain text and Markdown)

function formatSignedDelta(delta) {
  if (delta == null) return 'n/a'
  return delta > 0 ? `+${delta}` : String(delta)
}

function escapeCell(text) {
  return String(text).replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

function formatChangedProvenance(item) {
  const fromLoc = formatProvenance(item.fromProvenance)
  const toLoc = formatProvenance(item.toProvenance)
  return fromLoc === toLoc ? toLoc : `${fromLoc} -> ${toLoc}`
}

export function formatDiffReport(diff, { fromRangeCheck = null, toRangeCheck = null, markdown = false } = {}) {
  const lines = []
  const patchLabel = `${diff.fromPatch ?? 'unknown'} -> ${diff.toPatch ?? 'unknown'}`

  if (markdown) {
    lines.push('# Derived game-data snapshot diff', '')
    lines.push(`Patches: \`${patchLabel}\``, '')
    lines.push('| Summary | Count |', '| --- | ---: |')
    lines.push(`| Leaves (from) | ${diff.counts.totalFrom} |`)
    lines.push(`| Leaves (to) | ${diff.counts.totalTo} |`)
    lines.push(`| Changed | ${diff.counts.changed} |`)
    lines.push(`| Added | ${diff.counts.added} |`)
    lines.push(`| Removed | ${diff.counts.removed} |`)
    lines.push(`| Unchanged | ${diff.counts.unchanged} |`)
    lines.push('')
    lines.push('| Category | Changed | Added | Removed | Unchanged |', '| --- | ---: | ---: | ---: | ---: |')
    for (const category of SNAPSHOT_CATEGORIES) {
      const c = diff.byCategory[category]
      lines.push(`| \`${category}\` | ${c.changed} | ${c.added} | ${c.removed} | ${c.unchanged} |`)
    }

    if (diff.sources.changes.length) {
      lines.push('', '## Sources metadata changes', '')
      lines.push('| Field | From | To |', '| --- | --- | --- |')
      for (const change of diff.sources.changes) {
        lines.push(`| \`${escapeCell(change.field)}\` | \`${escapeCell(change.from)}\` | \`${escapeCell(change.to)}\` |`)
      }
    }

    const checks = [
      ['from', fromRangeCheck],
      ['to', toRangeCheck],
    ].filter(([, check]) => check != null)
    if (checks.length) {
      lines.push('', '## Range checks', '')
      for (const [label, check] of checks) {
        lines.push(`- **${label}**: ${check.ok ? 'PASS' : `FAIL (${check.errors.length} error${check.errors.length === 1 ? '' : 's'})`}`)
        for (const err of check.errors) {
          lines.push(`  - \`${escapeCell(err)}\``)
        }
      }
    }

    if (diff.changed.length) {
      lines.push('', '## Changed leaves', '')
      lines.push('| Path | From | To | Delta | Provenance |', '| --- | ---: | ---: | ---: | --- |')
      for (const item of diff.changed) {
        lines.push(
          `| \`${escapeCell(item.path)}\` | ${item.fromValue} | ${item.toValue} | ${formatSignedDelta(item.delta)} | \`${escapeCell(formatChangedProvenance(item))}\` |`,
        )
      }
    }

    if (diff.added.length) {
      lines.push('', '## Added leaves', '')
      lines.push('| Path | Value | Provenance |', '| --- | ---: | --- |')
      for (const item of diff.added) {
        lines.push(`| \`${escapeCell(item.path)}\` | ${item.value} | \`${escapeCell(formatProvenance(item.provenance))}\` |`)
      }
    }

    if (diff.removed.length) {
      lines.push('', '## Removed leaves', '')
      lines.push('| Path | Value | Provenance |', '| --- | ---: | --- |')
      for (const item of diff.removed) {
        lines.push(`| \`${escapeCell(item.path)}\` | ${item.value} | \`${escapeCell(formatProvenance(item.provenance))}\` |`)
      }
    }

    return `${lines.join('\n')}\n`
  }

  lines.push(`Derived game-data snapshot diff (${patchLabel})`)
  lines.push(`  Leaves    : from=${diff.counts.totalFrom}, to=${diff.counts.totalTo}`)
  lines.push(`  Summary   : changed=${diff.counts.changed}, added=${diff.counts.added}, removed=${diff.counts.removed}, unchanged=${diff.counts.unchanged}`)
  for (const category of SNAPSHOT_CATEGORIES) {
    const c = diff.byCategory[category]
    lines.push(`  ${category.padEnd(14)} changed=${c.changed} added=${c.added} removed=${c.removed} unchanged=${c.unchanged}`)
  }

  if (diff.sources.changes.length) {
    lines.push('', 'Sources changes:')
    for (const change of diff.sources.changes) {
      lines.push(`  ~ ${change.field}: ${change.from} -> ${change.to}`)
    }
  }

  const checks = [
    ['from', fromRangeCheck],
    ['to', toRangeCheck],
  ].filter(([, check]) => check != null)
  if (checks.length) {
    lines.push('', 'Range checks:')
    for (const [label, check] of checks) {
      lines.push(`  ${label}: ${check.ok ? 'PASS' : `FAIL (${check.errors.length} error${check.errors.length === 1 ? '' : 's'})`}`)
      for (const err of check.errors) {
        lines.push(`    - ${err}`)
      }
    }
  }

  if (diff.changed.length) {
    lines.push('', 'Changed leaves:')
    for (const item of diff.changed) {
      lines.push(`  ~ ${item.path}: ${item.fromValue} -> ${item.toValue} (${formatSignedDelta(item.delta)}) [${formatChangedProvenance(item)}]`)
    }
  }

  if (diff.added.length) {
    lines.push('', 'Added leaves:')
    for (const item of diff.added) {
      lines.push(`  + ${item.path}: ${item.value} [${formatProvenance(item.provenance)}]`)
    }
  }

  if (diff.removed.length) {
    lines.push('', 'Removed leaves:')
    for (const item of diff.removed) {
      lines.push(`  - ${item.path}: ${item.value} [${formatProvenance(item.provenance)}]`)
    }
  }

  return `${lines.join('\n')}\n`
}

// ---------------------------------------------------------------------------
// CLI

export const USAGE = `Usage: node diff-game-data.mjs --from <fileA> --to <fileB> [options]

Compares two derived PoE2 game-data JSON snapshots produced by extract-game-data.mjs,
reporting every added, removed, and changed provenance leaf alongside dat-schema
range sanity checks. Offline and read-only.

Options:
  --from <file>            Baseline derived game-data JSON snapshot
  --to <file>              Candidate derived game-data JSON snapshot
  --json                   Emit machine-readable JSON output
  --markdown               Emit GitHub-flavored Markdown report
  --no-range-check         Skip range and modeled-entity sanity checks
  --fail-on-range-error    Exit 1 when range checks fail (default: true, use --no-fail-on-range-error to warn only)
  -h, --help               Show this help
`

export function parseArgs(argv) {
  const options = {
    from: null,
    to: null,
    json: false,
    markdown: false,
    rangeCheck: true,
    failOnRangeError: true,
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
    else if (flag === '--from') options.from = resolve(value())
    else if (flag === '--to') options.to = resolve(value())
    else if (flag === '--json') options.json = true
    else if (flag === '--markdown') options.markdown = true
    else if (flag === '--no-range-check') options.rangeCheck = false
    else if (flag === '--fail-on-range-error') {
      if (inline == null) options.failOnRangeError = true
      else if (inline === 'true') options.failOnRangeError = true
      else if (inline === 'false') options.failOnRangeError = false
      else throw new Error(`Invalid boolean for --fail-on-range-error: ${inline}`)
    } else if (flag === '--no-fail-on-range-error') options.failOnRangeError = false
    else throw new Error(`Unknown option ${flag}`)
  }
  if (options.json && options.markdown) {
    throw new Error('Cannot combine --json and --markdown')
  }
  return options
}

function readSnapshotFile(filePath, label) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (error) {
    throw new Error(`Failed to read ${label} snapshot (${filePath}): ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function main(argv = process.argv.slice(2), { stdout = process.stdout, stderr = process.stderr } = {}) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    stderr.write(`${error.message}\n\n${USAGE}`)
    return 2
  }
  if (options.help) {
    stdout.write(USAGE)
    return 0
  }
  if (!options.from || !options.to) {
    stderr.write(`Both --from <file> and --to <file> are required.\n\n${USAGE}`)
    return 2
  }

  let fromSnapshot
  let toSnapshot
  try {
    fromSnapshot = readSnapshotFile(options.from, '--from')
    toSnapshot = readSnapshotFile(options.to, '--to')
  } catch (error) {
    stderr.write(`${error.message}\n`)
    return 1
  }

  const diff = diffGameDataSnapshots(fromSnapshot, toSnapshot)
  const fromRangeCheck = options.rangeCheck ? validateSnapshotRanges(fromSnapshot) : null
  const toRangeCheck = options.rangeCheck ? validateSnapshotRanges(toSnapshot) : null

  if (options.json) {
    stdout.write(`${JSON.stringify({ diff, rangeChecks: { from: fromRangeCheck, to: toRangeCheck } }, null, 2)}\n`)
  } else {
    stdout.write(formatDiffReport(diff, { fromRangeCheck, toRangeCheck, markdown: options.markdown }))
  }

  const rangeFailed = Boolean(
    options.rangeCheck &&
    options.failOnRangeError &&
    ((fromRangeCheck && !fromRangeCheck.ok) || (toRangeCheck && !toRangeCheck.ok)),
  )
  return rangeFailed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code }, error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1 })
}
