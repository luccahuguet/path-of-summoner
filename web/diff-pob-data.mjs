#!/usr/bin/env node
// Read-only maintenance tool: compares every pinned PathOfBuilding-PoE2 link cited in
// data/minions.yml and REFERENCES.md against a target PoB2 ref and reports which cited
// blocks are unchanged, changed or NOT FOUND. It never writes to the repository. Raw
// files are cached under the OS temp directory (or --cache-dir).

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, isAbsolute, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const REPO = 'PathOfBuildingCommunity/PathOfBuilding-PoE2'
const WEB_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(WEB_DIR, '..')
export const DEFAULT_SOURCES = [resolve(REPO_ROOT, 'data/minions.yml'), resolve(REPO_ROOT, 'REFERENCES.md')]
export const DEFAULT_CACHE_DIR = join(tmpdir(), 'pos-pob-diff-cache')
const SHA = /^[0-9a-f]{40}$/
const LINK = /https:\/\/github\.com\/PathOfBuildingCommunity\/PathOfBuilding-PoE2\/blob\/([0-9A-Za-z._-]+)\/([^\s)#>"'`\]]+)(?:#L(\d+)(?:-L(\d+))?)?/g
export const STATUS = { unchanged: 'unchanged', changed: 'changed', missing: 'NOT FOUND' }

// ---------------------------------------------------------------------------
// Link collection

export function extractLinks(text, source) {
  const links = []
  const lines = text.split('\n')
  lines.forEach((line, index) => {
    for (const match of line.matchAll(LINK)) {
      const [url, commit, path, start, end] = match
      const startLine = start ? Number(start) : null
      links.push({ url, commit, path: path.replace(/[.,;:]+$/, ''), startLine, endLine: start ? Number(end ?? start) : null, source, sourceLine: index + 1 })
    }
  })
  return links
}

export function targetKey(link) {
  return `${link.commit}/${link.path}#${link.startLine ?? ''}-${link.endLine ?? ''}`
}

// Deduplicates only exact (commit, path, startLine, endLine) matches and keeps every citation.
export function collectTargets(links) {
  const targets = new Map()
  for (const link of links) {
    const key = targetKey(link)
    if (!targets.has(key)) {
      const anchor = link.startLine == null ? '' : link.startLine === link.endLine ? `#L${link.startLine}` : `#L${link.startLine}-L${link.endLine}`
      targets.set(key, { key, commit: link.commit, path: link.path, startLine: link.startLine, endLine: link.endLine, url: `https://github.com/${REPO}/blob/${link.commit}/${link.path}${anchor}`, citations: [] })
    }
    targets.get(key).citations.push({ source: link.source, line: link.sourceLine })
  }
  return [...targets.values()]
}

// ---------------------------------------------------------------------------
// Fetching with an on-disk cache: each (ref, path) is fetched at most once.

export function rawUrl(ref, path) {
  const encode = text => text.split('/').map(encodeURIComponent).join('/')
  return `https://raw.githubusercontent.com/${REPO}/${encode(ref)}/${encode(path)}`
}

// Rejects repository paths that could escape the cache directory or the raw URL's ref.
export function assertSafePath(path) {
  const segments = path.split('/')
  if (!path || isAbsolute(path) || path.includes('\\') || segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`Refusing unsafe PoB2 path: ${JSON.stringify(path)}`)
  }
}

export function createFetcher({ cacheDir = DEFAULT_CACHE_DIR, fetchImpl = globalThis.fetch, retries = 2 } = {}) {
  const memo = new Map()
  const stats = { network: 0, disk: 0 }
  const cachePath = (ref, path) => {
    if (/[\\/]/.test(ref) || ref === '.' || ref === '..') throw new Error(`Refusing unsafe ref for the cache: ${JSON.stringify(ref)}`)
    const root = resolve(cacheDir)
    const file = resolve(root, ref, ...path.split('/'))
    if (!file.startsWith(root + sep)) throw new Error(`Refusing cache path outside ${root}: ${JSON.stringify(path)} at ${ref}`)
    return file
  }
  async function load(ref, path) {
    assertSafePath(path)
    // Only immutable commit SHAs are cached on disk. Branch names resolve per run.
    const cacheable = SHA.test(ref) && cacheDir
    const file = cacheable ? cachePath(ref, path) : null
    if (file && existsSync(file)) { stats.disk++; return readFileSync(file, 'utf8') }
    if (file && existsSync(`${file}.404`)) { stats.disk++; return null }
    let lastError
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        stats.network++
        const response = await fetchImpl(rawUrl(ref, path))
        if (response.status === 404) {
          if (file) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(`${file}.404`, '') }
          return null
        }
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${rawUrl(ref, path)}`)
        const text = await response.text()
        if (file) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }
        return text
      } catch (error) {
        lastError = error
      }
    }
    throw new Error(`Could not fetch ${path} at ${ref}: ${lastError?.message ?? lastError}`)
  }
  return {
    stats,
    get(ref, path) {
      const key = `${ref}\0${path}`
      if (!memo.has(key)) memo.set(key, load(ref, path))
      return memo.get(key)
    },
  }
}

// Resolves a branch, tag or short SHA to a full commit SHA so results can be cached and linked.
export async function resolveRef(ref, fetchImpl = globalThis.fetch) {
  if (SHA.test(ref)) return ref
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${REPO}/commits/${encodeURIComponent(ref)}`, { headers: { Accept: 'application/vnd.github.sha' } })
    if (!response.ok) return null
    const sha = (await response.text()).trim()
    return SHA.test(sha) ? sha : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Lua block parsing. Builds a tree of named blocks (tables, functions and multi-line
// long strings) so a cited block can be found again by name after its lines move.

const KEYWORD_OPENERS = new Set(['function', 'if', 'do', 'repeat'])
const ASSIGNMENT = /(?:^|[\s,;{(])(?:local\s+)?((?:[A-Za-z_]\w*|\[[^[\]]*\])(?:\s*(?:\.\s*[A-Za-z_]\w*|:[A-Za-z_]\w*|\[[^[\]]*\]))*)\s*=\s*$/
const OWN_NAME_FIELDS = ['name', 'var', 'id', 'label']

function compactKey(text) {
  // Drops whitespace outside quoted strings so `a . b` and `a.b` match, keeping names intact.
  return text.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\s+/g, (match, quoted) => quoted ?? '')
}

// Splits text into lines without the phantom empty line after a final newline.
export function splitLines(text) {
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split(/\r?\n/)
}

export function parseBlocks(text, path = '') {
  const lines = splitLines(text)
  const lineStarts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1)
  const root = { key: '', start: 1, end: lines.length, open: 0, close: text.length, children: [], parent: null, keyed: true }
  const nodes = [root]
  if (path && !/\.lua$/i.test(path)) return finishTree({ lines, root, nodes, text })

  let line = 1
  const stack = [{ type: 'root', node: root }]
  const prefixFor = (offset, lineNo) => {
    let prefix = text.slice(lineStarts[lineNo - 1], offset)
    let startLine = lineNo
    if (!prefix.trim()) {
      let previous = lineNo - 1
      while (previous >= 1 && !lines[previous - 1].trim()) previous--
      if (previous >= 1 && /=\s*$/.test(lines[previous - 1])) { prefix = lines[previous - 1]; startLine = previous }
    }
    return { prefix, startLine }
  }
  const openNode = (type, offset, key, startLine) => {
    const parent = stack[stack.length - 1].node
    const node = { key, type: type === '{' ? 'table' : 'function', start: startLine, end: line, open: offset, close: offset, children: [], parent, keyed: key != null }
    parent.children.push(node)
    nodes.push(node)
    stack.push({ type, node })
    return node
  }
  const openPlain = type => stack.push({ type, node: stack[stack.length - 1].node })
  const close = (types, offset) => {
    for (let depth = stack.length - 1; depth > 0; depth--) {
      if (!types.includes(stack[depth].type)) continue
      while (stack.length > depth) {
        const entry = stack.pop()
        if (entry.node !== stack[stack.length - 1]?.node && entry.type !== 'root') { entry.node.end = line; entry.node.close = offset }
      }
      return
    }
  }
  const longBracket = at => {
    const match = /^\[(=*)\[/.exec(text.slice(at, at + 64))
    return match ? match[1].length : -1
  }
  const skipLong = (at, level) => {
    const closer = `]${'='.repeat(level)}]`
    const endAt = text.indexOf(closer, at)
    const stop = endAt < 0 ? text.length : endAt + closer.length
    for (let i = at; i < stop; i++) if (text[i] === '\n') line++
    return stop
  }

  let i = 0
  while (i < text.length) {
    const char = text[i]
    if (char === '\n') { line++; i++; continue }
    if (char === '-' && text[i + 1] === '-') {
      const level = longBracket(i + 2)
      if (level >= 0) { i = skipLong(i + 2, level); continue }
      const newline = text.indexOf('\n', i)
      i = newline < 0 ? text.length : newline
      continue
    }
    if (char === '"' || char === '\'') {
      i++
      while (i < text.length && text[i] !== char && text[i] !== '\n') {
        if (text[i] === '\\') { if (text[i + 1] === '\n') line++; i++ }
        i++
      }
      i++
      continue
    }
    if (char === '[') {
      const level = longBracket(i)
      if (level >= 0) {
        const startLine = line
        const open = i
        i = skipLong(i, level)
        if (line > startLine) {
          const body = text.slice(open + level + 2, i - level - 2)
          const first = body.split('\n').map(part => part.trim()).find(Boolean)
          const parent = stack[stack.length - 1].node
          const node = { key: first ? `[[${first.slice(0, 80)}]]` : null, type: 'string', start: startLine, end: line, open, close: i, children: [], parent, keyed: Boolean(first) }
          parent.children.push(node)
          nodes.push(node)
        }
        continue
      }
      i++
      continue
    }
    if (char === '{') {
      const { prefix, startLine } = prefixFor(i, line)
      const assigned = ASSIGNMENT.exec(prefix)
      const key = assigned ? compactKey(assigned[1]) : /(?:^|\s)return\s*$/.test(prefix) ? 'return' : null
      openNode('{', i, key, startLine)
      i++
      continue
    }
    if (char === '}') { close(['{'], i + 1); i++; continue }
    if (char === '(') { openPlain('('); i++; continue }
    if (char === ')') { close(['('], i + 1); i++; continue }
    if (/[A-Za-z_]/.test(char) && (i === 0 || !/[\w.:]/.test(text[i - 1]) || text[i - 1] === '.' && text[i - 2] === '.')) {
      let stop = i + 1
      while (stop < text.length && /\w/.test(text[stop])) stop++
      const word = text.slice(i, stop)
      if (word === 'function') {
        const after = /^\s+([A-Za-z_][\w.:]*)\s*\(/.exec(text.slice(stop, stop + 200))
        let key = null
        if (after) key = `function ${after[1]}`
        else {
          const prefix = text.slice(lineStarts[line - 1], i)
          const assigned = ASSIGNMENT.exec(prefix)
          if (assigned) key = compactKey(assigned[1])
          else if (/(?:^|\s)return\s*$/.test(prefix)) key = 'return function'
        }
        openNode('end', i, key, line)
      } else if (KEYWORD_OPENERS.has(word)) {
        openPlain(word === 'repeat' ? 'until' : 'end')
      } else if (word === 'end') {
        close(['end'], stop)
      } else if (word === 'until') {
        close(['until'], stop)
      }
      i = stop
      continue
    }
    i++
  }
  return finishTree({ lines, root, nodes, text })
}

function finishTree(tree) {
  const { text, nodes } = tree
  // Every table records its own name-like field (outside nested blocks). Anonymous tables
  // use it as their key, and keyed blocks use it to survive a re-keyed entry.
  for (const node of nodes) {
    if (node.type !== 'table') continue
    let own = ''
    let cursor = node.open
    for (const child of node.children) { own += text.slice(cursor, child.open); cursor = Math.max(cursor, child.close) }
    own += text.slice(cursor, node.close)
    for (const field of OWN_NAME_FIELDS) {
      const match = new RegExp(`(?:^|[{,\\s])${field}\\s*=\\s*"([^"]*)"`).exec(own)
      if (!match) continue
      node.ownName = match[1]
      if (!node.keyed) { node.key = `{${field}="${match[1]}"}`; node.keyed = true }
      break
    }
  }
  // Paths contain keyed ancestors only. Anonymous blocks are transparent, and repeated
  // keys under the same keyed parent get an occurrence suffix.
  const byPath = new Map()
  const childrenByPath = new Map([['', []]])
  const counts = new Map()
  const visit = (node, keyedParent) => {
    let next = keyedParent
    if (node !== tree.root && node.keyed) {
      const base = keyedParent.path ? `${keyedParent.path} > ${node.key}` : node.key
      const seen = (counts.get(base) ?? 0) + 1
      counts.set(base, seen)
      node.segment = seen > 1 ? `${node.key} #${seen}` : node.key
      node.path = seen > 1 ? `${base} #${seen}` : base
      node.keyedParent = keyedParent
      // Names that identify the entry: its own name field and a quoted key such as
      // itemBases["Stoic Sceptre"]. Either survives when the other changes.
      node.aliases = [node.ownName, /\["((?:[^"\\]|\\.)*)"\]$/.exec(node.key)?.[1]].filter(alias => alias != null && alias !== '')
      byPath.set(node.path, node)
      childrenByPath.get(keyedParent.path).push(node)
      childrenByPath.set(node.path, [])
      next = node
    }
    for (const child of node.children) visit(child, next)
  }
  tree.root.path = ''
  byPath.set('', tree.root)
  visit(tree.root, tree.root)
  tree.byPath = byPath
  tree.childrenByPath = childrenByPath
  return tree
}

// Finds the target block for a pinned keyed block: by path first, then, when an entry was
// re-keyed, by its own name field when that name is unique among its siblings on both sides.
export function locateBlock(node, pinnedTree, targetTree, renames = []) {
  if (node === pinnedTree.root) return targetTree.root
  const parent = locateBlock(node.keyedParent, pinnedTree, targetTree, renames)
  if (!parent) return null
  const direct = targetTree.byPath.get(parent.path ? `${parent.path} > ${node.segment}` : node.segment)
  if (direct) return direct
  for (const alias of node.aliases) {
    const named = siblings => siblings.filter(sibling => sibling.aliases.includes(alias))
    if (named(pinnedTree.childrenByPath.get(node.keyedParent.path)).length !== 1) continue
    const candidates = named(targetTree.childrenByPath.get(parent.path) ?? [])
    if (candidates.length !== 1) continue
    renames.push(`Re-keyed: ${node.key} is now ${candidates[0].key} (matched by name "${alias}").`)
    return candidates[0]
  }
  return null
}

// Deepest keyed block containing the whole [start, end] line range (the file root if none).
export function findScope(tree, start, end) {
  let scope = tree.root
  let current = tree.root
  for (;;) {
    const next = current.children.find(child => child.start <= start && child.end >= end)
    if (!next) return scope
    if (next.keyed) scope = next
    current = next
  }
}

// ---------------------------------------------------------------------------
// Line matching (patience-style anchors on unique lines, LCS for small gaps).

export function normalizeLine(line) {
  return line.trim().replace(/\s+/g, ' ')
}

export function matchLines(a, b) {
  const pairs = []
  const recurse = (a0, a1, b0, b1) => {
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) pairs.push([a0++, b0++])
    const tail = []
    while (a1 > a0 && b1 > b0 && a[a1 - 1] === b[b1 - 1]) tail.push([--a1, --b1])
    if (a0 < a1 && b0 < b1) {
      const countA = new Map()
      const countB = new Map()
      for (let i = a0; i < a1; i++) { const entry = countA.get(a[i]); countA.set(a[i], entry ? { n: entry.n + 1 } : { n: 1, i }) }
      for (let j = b0; j < b1; j++) { const entry = countB.get(b[j]); countB.set(b[j], entry ? { n: entry.n + 1 } : { n: 1, j }) }
      const candidates = []
      for (let i = a0; i < a1; i++) {
        const inA = countA.get(a[i])
        const inB = countB.get(a[i])
        if (inA.n === 1 && inB?.n === 1 && a[i] !== '') candidates.push([i, inB.j])
      }
      const anchors = longestIncreasing(candidates)
      if (anchors.length) {
        let pa = a0
        let pb = b0
        for (const [i, j] of anchors) { recurse(pa, i, pb, j); pairs.push([i, j]); pa = i + 1; pb = j + 1 }
        recurse(pa, a1, pb, b1)
      } else if ((a1 - a0) * (b1 - b0) <= 250000) {
        pairs.push(...lcs(a, b, a0, a1, b0, b1))
      }
    }
    pairs.push(...tail.reverse())
  }
  recurse(0, a.length, 0, b.length)
  return pairs
}

function longestIncreasing(candidates) {
  const tails = []
  const previous = new Array(candidates.length)
  for (let k = 0; k < candidates.length; k++) {
    let low = 0
    let high = tails.length
    while (low < high) { const mid = (low + high) >> 1; if (candidates[tails[mid]][1] < candidates[k][1]) low = mid + 1; else high = mid }
    previous[k] = low > 0 ? tails[low - 1] : -1
    tails[low] = k
  }
  const result = []
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = previous[k]) result.push(candidates[k])
  return result.reverse()
}

function lcs(a, b, a0, a1, b0, b1) {
  const n = a1 - a0
  const m = b1 - b0
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i][j] = a[a0 + i] === b[b0 + j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  const result = []
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[a0 + i] === b[b0 + j]) { result.push([a0 + i, b0 + j]); i++; j++ } else if (table[i + 1][j] >= table[i][j + 1]) i++
    else j++
  }
  return result
}

// ---------------------------------------------------------------------------
// Comparison

const EXCERPT_LINES = 6
const EXCERPT_WIDTH = 110

function clip(line) {
  const text = normalizeLine(line)
  return text.length > EXCERPT_WIDTH ? `${text.slice(0, EXCERPT_WIDTH - 1)}…` : text
}

// Diffs pinned lines [p0, p1] against target lines [t0, t1] (1-based, inclusive).
export function diffSlices(pinnedLines, p0, p1, targetLines, t0, t1) {
  const a = pinnedLines.slice(p0 - 1, p1).map(normalizeLine)
  const b = targetLines.slice(t0 - 1, Math.max(t0 - 1, t1)).map(normalizeLine)
  const pairs = matchLines(a, b)
  const removed = []
  const added = []
  const excerpt = []
  let ai = 0
  let bi = 0
  const flush = (untilA, untilB) => {
    for (; ai < untilA; ai++) if (a[ai] !== '') { removed.push(ai); excerpt.push(`- ${clip(pinnedLines[p0 - 1 + ai])}`) }
    for (; bi < untilB; bi++) if (b[bi] !== '') { added.push(bi); excerpt.push(`+ ${clip(targetLines[t0 - 1 + bi])}`) }
  }
  for (const [i, j] of pairs) { flush(i, j); ai = i + 1; bi = j + 1 }
  flush(a.length, b.length)
  return { removed: removed.length, added: added.length, excerpt }
}

function compareRange(pinnedLines, p0, p1, targetLines, t0, t1) {
  const diff = diffSlices(pinnedLines, p0, p1, targetLines, t0, t1)
  const status = diff.removed || diff.added ? STATUS.changed : STATUS.unchanged
  return { status, added: diff.added, removed: diff.removed, excerpt: diff.excerpt }
}

// Maps a pinned line range inside `scope` onto the matching target scope via line matching.
function mapSlice(pinnedLines, pinnedScope, targetLines, targetScope, start, end) {
  const a = pinnedLines.slice(pinnedScope.start - 1, pinnedScope.end).map(normalizeLine)
  const b = targetLines.slice(targetScope.start - 1, targetScope.end).map(normalizeLine)
  const pairs = matchLines(a, b)
  const toB = new Map(pairs)
  const s = start - pinnedScope.start
  const e = end - pinnedScope.start
  let tStart = null
  let tEnd = null
  let matchedInside = 0
  for (let i = s; i <= e; i++) if (toB.has(i)) matchedInside++
  if (toB.has(s)) tStart = toB.get(s)
  else {
    const before = pairs.filter(([i]) => i < s).pop()
    tStart = before ? before[1] + 1 : 0
  }
  if (toB.has(e)) tEnd = toB.get(e)
  else {
    const after = pairs.find(([i]) => i > e)
    tEnd = after ? after[1] - 1 : b.length - 1
  }
  return { start: targetScope.start + tStart, end: targetScope.start + tEnd, matchedInside }
}

function lineCountNote(pinnedCount, targetCount) {
  return `${pinnedCount} → ${targetCount} lines`
}

// Compares one unique pinned target against the target ref text.
export function compareTarget(target, pinnedText, targetText, trees = {}) {
  const base = { mode: target.startLine == null ? 'file' : 'lines', block: '', targetStart: null, targetEnd: null, added: 0, removed: 0, excerpt: [], note: '' }
  if (pinnedText == null) return { ...base, status: STATUS.missing, note: `Pinned file is unavailable at ${target.commit.slice(0, 8)}` }
  if (targetText == null) return { ...base, status: STATUS.missing, note: 'File not found at target ref' }
  const pinnedLines = splitLines(pinnedText)
  const targetLines = splitLines(targetText)
  if (target.startLine == null) {
    const result = compareRange(pinnedLines, 1, pinnedLines.length, targetLines, 1, targetLines.length)
    return { ...base, ...result, note: lineCountNote(pinnedLines.length, targetLines.length) }
  }
  let start = target.startLine
  let end = target.endLine
  const notes = []
  if (start < 1 || end < start || start > pinnedLines.length) {
    return { ...base, status: STATUS.missing, note: `Pinned anchor L${start}-L${end} is outside the pinned file (${pinnedLines.length} lines)` }
  }
  if (end > pinnedLines.length) { notes.push(`Anchor end L${end} clamped to the pinned file end L${pinnedLines.length}.`); end = pinnedLines.length }
  while (start < end && !pinnedLines[start - 1].trim()) start++
  while (end > start && !pinnedLines[end - 1].trim()) end--
  const pinnedTree = trees.pinned ?? parseBlocks(pinnedText, target.path)
  const targetTree = trees.target ?? parseBlocks(targetText, target.path)
  const scope = findScope(pinnedTree, start, end)
  const isRoot = scope === pinnedTree.root
  const wholeBlock = !isRoot && (start <= scope.start + 1 && end >= scope.end - 1 || start === end && start === scope.start)
  const block = isRoot ? '(file)' : scope.path
  const mode = wholeBlock ? 'block' : 'slice'
  const targetScope = locateBlock(scope, pinnedTree, targetTree, notes)
  const note = text => [...notes, text].join(' ')
  if (!targetScope) {
    let ancestor = scope.keyedParent
    while (ancestor && ancestor !== pinnedTree.root && !locateBlock(ancestor, pinnedTree, targetTree)) ancestor = ancestor.keyedParent
    const survivor = ancestor && ancestor !== pinnedTree.root ? ` Nearest surviving parent: ${ancestor.path}.` : ''
    return { ...base, mode, block, status: STATUS.missing, note: note(`Block ${block} not found at target ref.${survivor}`) }
  }
  if (wholeBlock) {
    const result = compareRange(pinnedLines, scope.start, scope.end, targetLines, targetScope.start, targetScope.end)
    return { ...base, ...result, mode, block, targetStart: targetScope.start, targetEnd: targetScope.end, note: note(lineCountNote(scope.end - scope.start + 1, targetScope.end - targetScope.start + 1)) }
  }
  const mapped = mapSlice(pinnedLines, scope, targetLines, targetScope, start, end)
  if (mapped.end < mapped.start || mapped.matchedInside === 0 && mapped.end - mapped.start > 4 * (end - start + 1) + 8) {
    return { ...base, mode, block, status: STATUS.missing, note: note(`Cited lines L${start}-L${end} not found inside ${block} at target ref`) }
  }
  const result = compareRange(pinnedLines, start, end, targetLines, mapped.start, mapped.end)
  return { ...base, ...result, mode, block, targetStart: mapped.start, targetEnd: mapped.end, note: note(lineCountNote(end - start + 1, mapped.end - mapped.start + 1)) }
}

// ---------------------------------------------------------------------------
// Orchestration

function sourceLabel(file) {
  const fromRoot = relative(REPO_ROOT, file)
  return fromRoot && !fromRoot.startsWith('..') && !isAbsolute(fromRoot) ? fromRoot : file.split(/[\\/]/).pop()
}

const NAIVE_BLOB = /PathOfBuildingCommunity\/PathOfBuilding-PoE2\/blob\//g

export async function runDiff({ sources, ref, resolved = null, fetcher, concurrency = 6, warn = message => process.stderr.write(`${message}\n`) }) {
  const warnings = []
  const links = sources.flatMap(({ label, text }) => {
    const parsed = extractLinks(text, label)
    const naive = text.match(NAIVE_BLOB)?.length ?? 0
    if (naive !== parsed.length) {
      const message = `WARNING: ${label} has ${naive} PathOfBuilding-PoE2/blob/ URLs but only ${parsed.length} parsed as links. Unparsed links are NOT compared.`
      warnings.push(message)
      warn(message)
    }
    return parsed
  })
  const targets = collectTargets(links)
  const fetchRef = resolved ?? ref
  const pairs = new Map()
  for (const target of targets) {
    pairs.set(`${target.commit}\0${target.path}`, [target.commit, target.path])
    pairs.set(`${fetchRef}\0${target.path}`, [fetchRef, target.path])
  }
  const queue = [...pairs.values()]
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length) { const [r, p] = queue.shift(); await fetcher.get(r, p) }
  })
  await Promise.all(workers)
  const trees = new Map()
  const treeFor = async (r, p) => {
    const key = `${r}\0${p}`
    if (!trees.has(key)) { const text = await fetcher.get(r, p); trees.set(key, text == null ? null : parseBlocks(text, p)) }
    return trees.get(key)
  }
  const results = []
  for (const target of targets) {
    const pinnedText = await fetcher.get(target.commit, target.path)
    const targetText = await fetcher.get(fetchRef, target.path)
    const anchored = target.startLine != null && pinnedText != null && targetText != null
    const treePair = anchored ? { pinned: await treeFor(target.commit, target.path), target: await treeFor(fetchRef, target.path) } : {}
    results.push({ ...target, ...compareTarget(target, pinnedText, targetText, treePair) })
  }
  const counts = { [STATUS.changed]: 0, [STATUS.unchanged]: 0, [STATUS.missing]: 0 }
  for (const result of results) counts[result.status]++
  const perSource = new Map()
  for (const link of links) perSource.set(link.source, (perSource.get(link.source) ?? 0) + 1)
  const perCommit = new Map()
  for (const link of links) perCommit.set(link.commit, (perCommit.get(link.commit) ?? 0) + 1)
  return { ref, resolved, warnings, totalLinks: links.length, perSource, perCommit, uniqueTargets: targets.length, counts, results, fetchStats: { ...fetcher.stats } }
}

// ---------------------------------------------------------------------------
// Markdown output

function cell(text) {
  return String(text).replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

function code(text) {
  const body = String(text).replace(/\|/g, '\\|')
  return body.includes('`') ? `\`\` ${body} \`\`` : `\`${body}\``
}

function anchorText(start, end) {
  return start == null ? '' : start === end ? `#L${start}` : `#L${start}-L${end}`
}

const STATUS_ORDER = { [STATUS.missing]: 0, [STATUS.changed]: 1, [STATUS.unchanged]: 2 }

export function formatMarkdown(report) {
  const fetchRef = report.resolved ?? report.ref
  const out = []
  out.push('# PoB2 pinned-data diff', '')
  out.push(`Target ref: ${code(report.ref)}${report.resolved && report.resolved !== report.ref ? ` (resolved to ${code(report.resolved)})` : report.resolved ? '' : ' (not resolved to a commit, so raw files were read by ref name)'}`, '')
  out.push('| Summary | Count |', '| --- | ---: |')
  out.push(`| Links scanned | ${report.totalLinks} |`)
  for (const [source, count] of report.perSource) out.push(`| Links in ${cell(source)} | ${count} |`)
  for (const [commit, count] of report.perCommit) out.push(`| Links pinned at ${code(commit.slice(0, 8))} | ${count} |`)
  out.push(`| Unique targets | ${report.uniqueTargets} |`)
  out.push(`| changed | ${report.counts[STATUS.changed]} |`)
  out.push(`| unchanged | ${report.counts[STATUS.unchanged]} |`)
  out.push(`| NOT FOUND | ${report.counts[STATUS.missing]} |`)
  out.push('')
  out.push('Modes: `file` compares a whole file, `block` compares a named Lua block found by name, `slice` compares the cited lines inside the named block that contains them.', '')
  out.push('| # | Status | Pinned link | Mode | Block | Target lines | Cited in | Details |', '| ---: | --- | --- | --- | --- | --- | --- | --- |')
  const sorted = [...report.results].sort((x, y) => STATUS_ORDER[x.status] - STATUS_ORDER[y.status] || x.path.localeCompare(y.path) || (x.startLine ?? 0) - (y.startLine ?? 0) || x.commit.localeCompare(y.commit))
  sorted.forEach((result, index) => {
    const status = result.status === STATUS.unchanged ? 'unchanged' : `**${result.status}**`
    const pinned = `[${cell(result.path)}${anchorText(result.startLine, result.endLine)}](${result.url}) @${code(result.commit.slice(0, 8))}`
    const targetLines = result.status === STATUS.missing ? '—' : result.mode === 'file' ? `[file](https://github.com/${REPO}/blob/${fetchRef}/${result.path})` : `[L${result.targetStart}-L${result.targetEnd}](https://github.com/${REPO}/blob/${fetchRef}/${result.path}${anchorText(result.targetStart, result.targetEnd)})`
    const cited = result.citations.map(({ source, line }) => `${source}:${line}`).join(', ')
    const details = [cell(result.note)]
    if (result.status === STATUS.changed) {
      details.push(`+${result.added} −${result.removed} lines`)
      const shown = result.excerpt.slice(0, EXCERPT_LINES).map(code)
      if (result.excerpt.length > EXCERPT_LINES) shown.push(`(${result.excerpt.length - EXCERPT_LINES} more)`)
      details.push(shown.join('<br>'))
    }
    out.push(`| ${index + 1} | ${status} | ${pinned} | ${result.mode} | ${result.block ? code(result.block) : '—'} | ${targetLines} | ${cell(cited)} | ${details.filter(Boolean).join('<br>')} |`)
  })
  out.push('')
  return out.join('\n')
}

export function formatJson(report) {
  return JSON.stringify({ ...report, perSource: Object.fromEntries(report.perSource), perCommit: Object.fromEntries(report.perCommit) }, null, 2)
}

// ---------------------------------------------------------------------------
// CLI

export const USAGE = `Usage: node diff-pob-data.mjs <ref> [options]
       node diff-pob-data.mjs --target <ref> [options]

Compares every pinned PathOfBuilding-PoE2 link in the sources against <ref>
(a branch, a tag or a commit SHA). PoB2's default branch is dev. Read-only.

Options:
  --target <ref>         PoB2 ref to compare against (or pass it positionally)
  --cache-dir <dir>      Raw file cache (default: ${DEFAULT_CACHE_DIR})
  --sources <a,b>        Comma-separated files to scan (default: ../data/minions.yml,../REFERENCES.md)
  --format <markdown|json>  Output format (default: markdown)
  -h, --help             Show this help
`

export function parseArgs(argv) {
  const options = { target: null, cacheDir: DEFAULT_CACHE_DIR, sources: DEFAULT_SOURCES, format: 'markdown', help: false }
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, null]
    const value = () => {
      if (inline != null) return inline
      const next = argv[++i]
      if (next == null || next.startsWith('--')) throw new Error(`${flag} needs a value`)
      return next
    }
    if (flag === '-h' || flag === '--help') options.help = true
    else if (flag === '--target') options.target = value()
    else if (flag === '--cache-dir') options.cacheDir = resolve(value())
    else if (flag === '--sources') options.sources = value().split(',').filter(Boolean).map(file => resolve(file))
    else if (flag === '--format') options.format = value()
    else if (flag.startsWith('-')) throw new Error(`Unknown option ${flag}`)
    else positional.push(arg)
  }
  if (positional.length > 1 || positional.length && options.target) throw new Error('Pass exactly one target ref')
  options.target ??= positional[0] ?? null
  if (!['markdown', 'json'].includes(options.format)) throw new Error(`Unknown format ${options.format}`)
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
  if (!options.target) { stderr.write(`Missing target ref.\n\n${USAGE}`); return 2 }
  const sources = options.sources.map(file => ({ label: sourceLabel(file), text: readFileSync(file, 'utf8') }))
  const resolved = await resolveRef(options.target, fetchImpl)
  if (!resolved) stderr.write(`Could not resolve ${options.target} to a commit (PoB2's default branch is dev). Reading raw files by ref name without the disk cache.\n`)
  const fetcher = createFetcher({ cacheDir: options.cacheDir, fetchImpl })
  const report = await runDiff({ sources, ref: options.target, resolved, fetcher, warn: message => stderr.write(`${message}\n`) })
  stdout.write(options.format === 'json' ? `${formatJson(report)}\n` : formatMarkdown(report))
  stderr.write(`Fetched ${report.fetchStats.network} raw files from the network and ${report.fetchStats.disk} from the cache in ${options.cacheDir}\n`)
  if (!resolved && report.uniqueTargets && report.results.every(result => result.status === STATUS.missing)) {
    stderr.write(`Every target is NOT FOUND at ${options.target}. The ref probably does not exist (PoB2's default branch is dev).\n`)
    return 1
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code }, error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1 })
}
