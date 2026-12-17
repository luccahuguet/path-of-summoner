import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { stringify } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { summarizePowerLevel } from './src/area-power.ts'
import { comparisonCacheKey } from './src/comparison-cache.ts'
import {
  ascendancyBaseClasses,
  ascendancyCatalog,
  ascendancyClasses,
  ascendancyClassLabels,
  ascendancyProvenanceNoteFor,
  formatAscendancyBadge,
  formatAscendancyNodeBadge,
  formatAscendancyScoredSummary,
  formatAscendancySummary,
  getAscendancyMeta,
  isAscendancyClass,
  resolveAscendancy,
  validateAscendancy,
} from './src/minion-budget.ts'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { canonicalAscendancy, defaultPublicJournal, normalizeAscendancy, normalizeMinionPlanning } from './src/minion-planning.ts'
import { compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'

const research = loadResolvedMinionCatalog()

const expectedModeled = ['infernalist', 'lich']
const expectedUnmodeledMinionSpirit = [
  'blood-mage',
  'abyssal-lich',
  'oracle',
  'shaman',
  'gemling-legionnaire',
  'tactician',
  'spirit-walker',
  'ritualist',
  'knight',
  'master-at-arms',
  'smith-of-kitava',
  'invoker',
  'acolyte-of-chayula',
  'disciple-of-varashta',
]
const expectedNeutral = [
  'stormweaver',
  'chronomancer',
  'deadeye',
  'pathfinder',
  'amazon',
  'titan',
  'warbringer',
  'witchhunter',
  'martial-artist',
  'assassin',
  'infiltrator',
]

test('PoE2 1.0.0 ascendancy catalog covers all 10 playable base classes and 27 named ascendancies with zero semicolons', () => {
  assert.equal(ascendancyBaseClasses.length, 10, 'All 10 playable PoE2 1.0.0 base classes are represented')
  assert.equal(ascendancyCatalog.length, 27, 'All 27 named PoE2 1.0.0 ascendancies are represented')
  assert.equal(ascendancyClasses.length, 27)
  assert.equal(Object.keys(ascendancyClassLabels).length, 27)

  const groupedTotal = ascendancyBaseClasses.reduce((sum, g) => sum + g.ascendancies.length, 0)
  assert.equal(groupedTotal, 27)

  const modeled = ascendancyCatalog.filter(a => a.modelingStatus === 'modeled').map(a => a.id).sort()
  const unmodeled = ascendancyCatalog.filter(a => a.modelingStatus === 'unmodeled-minion-spirit').map(a => a.id).sort()
  const neutral = ascendancyCatalog.filter(a => a.modelingStatus === 'none').map(a => a.id).sort()
  assert.deepEqual(modeled, [...expectedModeled].sort())
  assert.deepEqual(unmodeled, [...expectedUnmodeledMinionSpirit].sort())
  assert.deepEqual(neutral, [...expectedNeutral].sort())

  assert.match(getAscendancyMeta('acolyte-of-chayula').notice, /Keeper of the Flame.*not modeled yet/)
  assert.match(getAscendancyMeta('tactician').notice, /Unleash Hell!.*Supporting Fire/)
  assert.match(getAscendancyMeta('knight').notice, /Esteemed Mentor.*Summon Squire/)
  assert.match(getAscendancyMeta('smith-of-kitava').notice, /Living Weapon.*Manifest Weapon/)

  for (const entry of ascendancyCatalog) {
    assert.equal(isAscendancyClass(entry.id), true)
    assert.equal(getAscendancyMeta(entry.id).id, entry.id)
    assert.ok(!entry.label.includes(';'), `${entry.id} label has no semicolons`)
    assert.ok(!entry.selectLabel.includes(';'), `${entry.id} selectLabel has no semicolons`)
    assert.ok(!entry.shortNotice.includes(';'), `${entry.id} shortNotice has no semicolons`)
    assert.ok(!entry.notice.includes(';'), `${entry.id} notice has no semicolons`)
    assert.ok(!ascendancyProvenanceNoteFor(entry.id).includes(';'), `${entry.id} provenance note has no semicolons`)
    assert.ok(!formatAscendancySummary({ class: entry.id }).includes(';'), `${entry.id} summary has no semicolons`)
    assert.ok(!formatAscendancyBadge({ class: entry.id }).includes(';'), `${entry.id} badge has no semicolons`)
  }
})

test('validateAscendancy, normalizeAscendancy, and canonicalAscendancy accept all 27 ascendancies and reject unexpected fields', () => {
  for (const id of ascendancyClasses) {
    const clean = validateAscendancy({ class: id })
    assert.deepEqual(clean, { class: id })
    assert.deepEqual(normalizeAscendancy({ class: id }), { class: id })
    assert.deepEqual(canonicalAscendancy({ class: id }), { class: id })
    const resolved = resolveAscendancy({ class: id })
    assert.equal(resolved.class, id)
    assert.equal(resolved.minionDamagePercent, 0)
    assert.equal(resolved.minionLifePercent, 0)
    assert.equal(resolved.unholyMightGainFraction, 0)
    assert.deepEqual(resolved.scoredNodes, [])
    assert.deepEqual(resolved.unscoredNodes, [])
  }

  // Unmodeled and neutral ascendancies reject any extra node fields.
  for (const id of [...expectedUnmodeledMinionSpirit, ...expectedNeutral]) {
    assert.throws(() => validateAscendancy({ class: id, minion_damage_node: true }))
    assert.throws(() => validateAscendancy({ class: id, necromantic_conduit: true }))
    assert.throws(() => validateAscendancy({ class: id, unknown: true }))
    assert.equal(formatAscendancyScoredSummary({ class: id }), '')
    assert.equal(formatAscendancyNodeBadge({ class: id }), '')
  }

  for (const id of expectedUnmodeledMinionSpirit) {
    assert.match(formatAscendancySummary({ class: id }), /not modeled yet/)
    assert.match(formatAscendancyBadge({ class: id }), /not modeled yet/)
  }
  for (const id of expectedNeutral) {
    assert.match(formatAscendancySummary({ class: id }), /no persistent minion or Spirit nodes in 1\.0\.0/)
    assert.equal(formatAscendancyBadge({ class: id }), ascendancyClassLabels[id])
  }

  // Invalid slugs stay rejected.
  for (const bad of ['none', 'bloodmage', 'abyssal_lich', 'marauder', 'templar', '', null, 42]) {
    assert.equal(isAscendancyClass(bad), false)
    assert.throws(() => validateAscendancy({ class: bad }))
  }
})

test('share URL asc parameter round-trips all 27 ascendancies, keeps v=1 and v=2 backward compatibility, and rejects invalid tokens', () => {
  // Default Not ascended yet omits asc.
  assert.equal(encodeShareUrl({ overrides: publicDefaultInputs, metric: 'averageDps', case: 'default', includeSupportVariants: false }), '')

  // All 25 unmodeled/neutral ascendancies encode as asc=<slug> and round-trip identically in v=1, v=2, and v=3.
  for (const id of [...expectedUnmodeledMinionSpirit, ...expectedNeutral]) {
    const encoded = encodeShareUrl({
      overrides: { ...publicDefaultInputs, ascendancy: { class: id } },
      metric: 'averageDps',
      case: 'default',
      includeSupportVariants: false,
    })
    assert.equal(encoded, `?v=4&asc=${id}`, `${id} encodes cleanly as ?v=4&asc=${id}`)

    for (const version of ['1', '2', '3', '4']) {
      const decoded = decodeShareUrl(`?v=${version}&asc=${id}`, research)
      assert.equal(decoded.error, undefined, `v=${version} asc=${id} decodes cleanly`)
      assert.deepEqual(decoded.state.overrides.ascendancy, { class: id })
      if (version === '4') {
        assert.equal(encodeShareUrl(decoded.state), encoded, `${id} re-encodes byte-identically`)
      }
    }
  }

  // Backward-compatible Infernalist & Lich forms in v=1, v=2, and v=3 (dot syntax AND colon/comma syntax).
  const compatCases = [
    ['asc=inf', { class: 'infernalist' }, '?v=4&asc=inf'],
    ['asc=infernalist', { class: 'infernalist' }, '?v=4&asc=inf'],
    ['asc=inf.dmg.life', { class: 'infernalist', minion_damage_node: true, minion_life_node: true }, '?v=4&asc=inf.dmg.life'],
    ['asc=infernalist:dmg,life', { class: 'infernalist', minion_damage_node: true, minion_life_node: true }, '?v=4&asc=inf.dmg.life'],
    ['asc=lich', { class: 'lich' }, '?v=4&asc=lich'],
    ['asc=lich.nc.u50', { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 0.5 }, '?v=4&asc=lich.nc.u50'],
    ['asc=lich:nc,u50', { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 0.5 }, '?v=4&asc=lich.nc.u50'],
  ]
  for (const [param, expectedAsc, canonicalV4] of compatCases) {
    for (const version of ['1', '2', '3', '4']) {
      const decoded = decodeShareUrl(`?v=${version}&${param}`, research)
      assert.equal(decoded.error, undefined, `v=${version}&${param} decodes cleanly`)
      assert.deepEqual(decoded.state.overrides.ascendancy, expectedAsc, `v=${version}&${param} resolves expected ascendancy`)
      if (version === '4') {
        assert.equal(encodeShareUrl(decoded.state), canonicalV4, `v=4&${param} canonicalizes to ${canonicalV4}`)
      }
    }
  }

  // Reject unknown or unexpected tokens on unmodeled/neutral ascendancies and malformed colon/dot tokens.
  for (const bad of [
    '?v=2&asc=blood-mage:foo',
    '?v=2&asc=blood-mage.foo',
    '?v=1&asc=blood-mage:dmg',
    '?v=2&asc=oracle.dmg',
    '?v=2&asc=oracle:foo',
    '?v=2&asc=tactician.life',
    '?v=2&asc=stormweaver:x',
    '?v=2&asc=stormweaver.x',
    '?v=2&asc=infernalist:',
    '?v=2&asc=infernalist:dmg,',
    '?v=2&asc=infernalist:foo',
    '?v=2&asc=lich:',
    '?v=2&asc=lich:nc,foo',
    '?v=2&asc=lich:nc:u50',
    '?v=2&asc=bloodmage',
    '?v=2&asc=not-a-class',
  ]) {
    const decoded = decodeShareUrl(bad, research)
    assert.equal(decoded.hasParams, true)
    assert.ok(decoded.error, `${bad}: expected validation error`)
    assert.ok(!decoded.error.includes(';'), `${bad}: validation error contains no semicolons`)
  }
})

test('strict numeric purity: all 25 unmodeled and non-minion ascendancies produce bit-for-bit identical rankings, DPS, Freeze, Durability, Spirit, and Power Level as Not ascended yet', () => {
  const baseOverrides = {
    spirit: 100,
    free_warriors_from_sceptre: 0,
    effective_level: 7,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'sniper', 'frost-mage', 'arsonist'].includes(s.id) }])),
  }
  const baseline = compareMinionOptions(defaultPublicJournal, research, { overrides: baseOverrides })
  assert.ok(baseline.rows.length > 0)
  const baselineSummary = baseline.rows.map(r => ({
    allocations: r.candidate.allocations,
    spirit: r.candidate.resources.spirit,
    fitScore: r.fitScore,
    dpsScore: r.dpsScore,
    durabilityScore: r.durabilityScore,
    controlScore: r.controlScore,
    damage: r.candidate.metrics.damage,
    freezePressure: r.candidate.metrics.freezePressure,
    durability: r.candidate.metrics.durability,
    capacity: r.capacity,
    power: summarizePowerLevel({ units: r.candidate.units, assumptions: baseline.assumptions, extraShield: baseline.snapshot.resources.extraShield }),
  }))

  for (const id of [...expectedUnmodeledMinionSpirit, ...expectedNeutral]) {
    const res = compareMinionOptions(defaultPublicJournal, research, {
      overrides: { ...baseOverrides, ascendancy: { class: id } },
    })
    assert.deepEqual(res.reference, baseline.reference, `${id}: reference maxima match baseline identically`)
    const summary = res.rows.map(r => ({
      allocations: r.candidate.allocations,
      spirit: r.candidate.resources.spirit,
      fitScore: r.fitScore,
      dpsScore: r.dpsScore,
      durabilityScore: r.durabilityScore,
      controlScore: r.controlScore,
      damage: r.candidate.metrics.damage,
      freezePressure: r.candidate.metrics.freezePressure,
      durability: r.candidate.metrics.durability,
      capacity: r.capacity,
      power: summarizePowerLevel({ units: r.candidate.units, assumptions: res.assumptions, extraShield: res.snapshot.resources.extraShield }),
    }))
    assert.deepEqual(summary, baselineSummary, `${id}: rankings, DPS, Freeze, Durability, Spirit, and Power Level are bit-for-bit identical to Not ascended yet`)

    // Non-Infernalist ascendancies keep Infernal Hound locked unless manually unlocked.
    const snap = normalizeMinionPlanning(defaultPublicJournal, research, { effective_level: 7, ascendancy: { class: id } })
    assert.equal(snap.groups.find(g => g.id === 'hound').eligible, false, `${id}: Infernal Hound stays locked`)
  }

  // Infernalist unlocks Infernal Hound automatically.
  const infSnap = normalizeMinionPlanning(defaultPublicJournal, research, { effective_level: 7, ascendancy: { class: 'infernalist' } })
  assert.equal(infSnap.groups.find(g => g.id === 'hound').eligible, true, 'Infernalist unlocks Infernal Hound automatically')
})

test('comparisonCacheKey distinguishes every ascendancy class and canonicalizes false flags', () => {
  const keys = [
    comparisonCacheKey({ overrides: {} }, defaultPublicJournal, research),
    ...ascendancyClasses.map(id => comparisonCacheKey({ overrides: { ascendancy: { class: id } } }, defaultPublicJournal, research)),
  ]
  assert.equal(new Set(keys).size, 28, 'Undefined + 27 ascendancies each produce a distinct cache key')
  assert.equal(
    comparisonCacheKey({ overrides: { ascendancy: { class: 'infernalist', minion_damage_node: false } } }, defaultPublicJournal, research),
    comparisonCacheKey({ overrides: { ascendancy: { class: 'infernalist' } } }, defaultPublicJournal, research),
    'Canonical false flags match bare Infernalist cache key',
  )
})

test('trace, Super copy, YAML planning files, and CLI surface honest unmodeled ascendancy notices with zero semicolons', () => {
  const baseOverrides = {
    spirit: 100,
    free_warriors_from_sceptre: 0,
    effective_level: 7,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'warrior' || s.id === 'sniper' }])),
  }

  for (const id of ['blood-mage', 'oracle', 'tactician', 'gemling-legionnaire', 'stormweaver']) {
    const res = compareMinionOptions(defaultPublicJournal, research, {
      overrides: { ...baseOverrides, ascendancy: { class: id } },
    })
    const meta = getAscendancyMeta(id)
    const trace = traceLineup(res, res.rows[0].candidate)
    const sections = traceSections(res, res.rows[0].candidate, trace)
    const sectionsJson = JSON.stringify(sections)
    assert.ok(!sectionsJson.includes(';'), `${id}: trace sections contain no semicolons`)
    assert.ok(sectionsJson.includes(meta.label), `${id}: trace sections name ascendancy`)
    assert.ok(sectionsJson.includes(meta.notice), `${id}: trace sections include honest status notice`)

    const compact = compactTraceLines(res, res.rows[0].candidate, 1, 'ABC', trace)
    assert.ok(!compact.join('\n').includes(';'), `${id}: compact trace has no semicolons`)
    assert.ok(compact.some(line => line.includes(`Ascendancy: ${meta.label} (${meta.baseClassLabel}) — ${meta.shortNotice}`)))

    const superMd = buildSuperCopyMarkdown({ result: res, rowIndex: 0 })
    assert.ok(!superMd.includes(';'), `${id}: Super copy markdown has no semicolons`)
    assert.ok(superMd.includes(`- **Ascendancy**: ${meta.label} (${meta.baseClassLabel})`))
    assert.ok(superMd.includes(`- **Ascendancy model status**: ${meta.notice}`))
  }

  // CLI YAML planning file round-trip for Oracle and Stormweaver.
  const dir = mkdtempSync(join(tmpdir(), 'soe-step0-cli-'))
  try {
    const cliPath = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))
    for (const id of ['oracle', 'blood-mage', 'stormweaver']) {
      const yamlPath = join(dir, `${id}.yml`)
      writeFileSync(yamlPath, stringify({ ...baseOverrides, ascendancy: { class: id } }), 'utf8')
      const out = execFileSync(process.execPath, [cliPath, '--planning', yamlPath], {
        cwd: fileURLToPath(new URL('.', import.meta.url)),
        encoding: 'utf8',
      })
      const meta = getAscendancyMeta(id)
      assert.ok(out.includes(`Ascendancy: ${meta.label} (${meta.baseClassLabel}) — ${meta.notice}`), `CLI outputs honest notice for ${id}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
