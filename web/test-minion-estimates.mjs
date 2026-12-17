import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { stringify } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareMinionOptions, fitBreakdownLine } from './src/minion-comparison.ts'
import { minionActionSummary } from './src/minion-delivery.ts'
import { rankingObjectives } from './src/minion-budget.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'

test('estimate CLI reports an empty generated domain and unknown Spirit leaves the search unavailable', t => {
  const root = mkdtempSync(join(tmpdir(), 'poe2-estimates-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'data', 'generated'), { recursive: true })
  mkdirSync(join(root, 'web', 'src'), { recursive: true })
  for (const name of ['minion-estimates.mjs', 'load-catalog.mjs', 'src/catalog-overlay.ts', 'src/monster-tables.ts', 'src/boss-presets.ts', 'src/unique-items.ts', 'src/area-power.ts', 'src/cadence-kill-time.ts', 'src/minion-budget.ts', 'src/minion-delivery.ts', 'src/minion-planning.ts', 'src/minion-search.ts', 'src/minion-muster.ts', 'src/minion-comparison.ts']) copyFileSync(new URL(name, import.meta.url), join(root, 'web', name))
  copyFileSync(new URL('../data/minions.yml', import.meta.url), join(root, 'data', 'minions.yml'))
  copyFileSync(new URL('../data/generated/poe2-1.0.0.1.json', import.meta.url), join(root, 'data', 'generated', 'poe2-1.0.0.1.json'))
  copyFileSync(new URL('../REFERENCES.md', import.meta.url), join(root, 'REFERENCES.md'))
  symlinkSync(fileURLToPath(new URL('node_modules', import.meta.url)), join(root, 'web', 'node_modules'), 'dir')
  const research = loadResolvedMinionCatalog({ minionsPath: join(root, 'data', 'minions.yml'), referencesPath: join(root, 'REFERENCES.md') })
  const planningPath = join(root, 'planning.yml')
  // A legacy file enabling and pinning only Powered Zealot has an empty active pool.
  const groups = Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'powered-zealot' }]))
  for (const spirit of [307, 311, 0]) {
    writeFileSync(planningPath, stringify({ spirit, groups, required_groups: ['powered-zealot'] }))
    const output = execFileSync(process.execPath, [join(root, 'web', 'minion-estimates.mjs'), '--planning', planningPath], { encoding: 'utf8' })
    assert.match(output, /Powered Zealot is hidden while we fix its Spark damage model\./)
    assert.match(output, /Generated top ten/)
    assert.match(output, /100% ranged, 100% Lightning Wraith firing/)
    assert.doesNotMatch(output, /Shared scoring reference|Suggested next step|Best raw DPS among|Conservative case:|historical affordability/)
    assert.match(output, /No feasible lineups: No minions are enabled in the minion pool/)
    assert.doesNotMatch(output, /#1 supports: none|No minions'/)
    assert.doesNotMatch(output, /Baseline:|Changes vs baseline|Proposed cuts|Hypothetical purchases/)
  }
  const journal = createDefaultPlanningJournal()
  journal.character.spirit = null
  const unknown = compareMinionOptions(journal, research, { overrides: { groups } })
  assert.equal(unknown.completion, 'unavailable')
  assert.deepEqual(unknown.rows, [])
  assert.ok(unknown.diagnostics.some(d => d.code === 'unknown-spirit'))
})

test('planning files reproduce the shared comparison, validate configurable support sockets and never write observations', t => {
  const root = mkdtempSync(join(tmpdir(), 'poe2-planning-file-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'planning.yml')
  const researchPath = new URL('../data/minions.yml', import.meta.url)
  const researchBefore = readFileSync(researchPath, 'utf8')
  const b = createDefaultPlanningJournal(), r = loadResolvedMinionCatalog()
  const overrides = { spirit: 4, effective_level: 10, quality: 0, combat: { pack_formation: 'spread', pack_radius_metres: 3.25, pack_targets: 5, pierce_followthrough: true, unknown_pack_coverage: 'all' }, target: { level: 24, armour: 200, cold_resistance: -25, fire_resistance: 0, lightning_resistance: 50 }, groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, s.id === 'frost-mage' ? { base_spirit: [2, 2] } : { summoned: false }])) }
  const cli = fileURLToPath(new URL('minion-estimates.mjs', import.meta.url))
  for (const includeSupportVariants of [false, true]) for (const contents of [stringify(overrides), JSON.stringify(overrides)]) {
    const expected = compareMinionOptions(b, r, { overrides, includeSupportVariants, metric: 'singleTarget', case: 'conservative', damageOverrides: { spectre_effective_level: 10, shock_uptime: .5 } })
    writeFileSync(path, contents)
    const output = execFileSync(process.execPath, [cli, '10', '0.5', 'singleTarget', 'conservative', '--planning', path, ...(includeSupportVariants ? ['--support-variants'] : [])], { encoding: 'utf8' })
    assert.match(output, /Generated top ten for singleTarget, conservative; 4 support sockets per active group:/)
    assert.ok(output.includes(includeSupportVariants ? 'Support variants included.' : 'Best support configuration per minion composition'))
    assert.ok(output.includes(`${expected.statistics.countVectors} count vectors checked in the ranking pass`))
    assert.match(output, /within the support domain/)
    assert.match(output, /enemy level 24 \(supplied\); armour 200; Cold \/ Fire \/ Lightning -25% \/ 0% \/ 50%/)
    assert.match(output, /Pack coverage: 3\.25 m pack disk.*aligned Pierce: yes/)
    assert.match(output, /Before defenses \/ Shock/)
    assert.match(output, /Numeric supports determine ranking/)
    assert.ok(output.includes(`DPS ${expected.reference.damage}, durability ${expected.reference.durability}, Freeze ${expected.reference.freezePressure}`))
    const table = output.split('\n').filter(line => line.startsWith('│')).map(line => line.split('│').slice(1, -1).map(cell => cell.trim()))
    const columns = table[0]
    assert.equal(columns.includes('Safety'), false, 'CLI table omits legacy Safety column')
    assert.equal(columns.includes('DPS /100'), true)
    assert.equal(columns.includes('Durability /100'), true)
    assert.equal(columns.includes('Control /100'), true)
    for (const [i, row] of expected.rows.entries()) {
      const cells = table.find(cells => cells[columns.indexOf('Rank')] === String(i + 1))
      assert.ok(cells)
      assert.equal(cells[columns.indexOf('Score')], String(Math.round(row.fitScore * 10) / 10))
      assert.equal(cells[columns.indexOf('DPS /100')], String(Math.round(row.dpsScore * 10) / 10))
      assert.equal(cells[columns.indexOf('Durability /100')], String(Math.round(row.durabilityScore * 10) / 10))
      assert.equal(cells[columns.indexOf('Control /100')], String(Math.round(row.controlScore * 10) / 10))
    }
    for (const [index, row] of expected.rows.entries()) assert.ok(output.includes(`#${index + 1} supports: ${row.candidate.allocations.map(a => `${a.group} [${a.supports.join(', ') || 'none'}]`).join('; ') || 'none'}`))
    assert.doesNotMatch(output, /first two Spectre supports|hypothetical matching-mod Stoic/)
    assert.doesNotMatch(output, /Baseline:|Changes vs baseline|Proposed cuts|Hypothetical purchases/)
  }
  for (const bad of [{ socket_count: 5 }, { support_sockets: 6 }, { groups: { 'frost-mage': { support_sockets: 1 } } }, null, []]) {
    writeFileSync(path, stringify(bad))
    assert.throws(() => execFileSync(process.execPath, [cli, '--planning', path], { encoding: 'utf8', stdio: 'pipe' }), error => /planning override|Support sockets|group .* field/.test(error.stderr))
  }
  // --objective shares the web Priority contract: Balanced by default, validated, printed and applied to every Fit.
  writeFileSync(path, JSON.stringify(overrides))
  assert.match(execFileSync(process.execPath, [cli, '--planning', path], { encoding: 'utf8' }), /^Priority: Balanced \(60% DPS · 20% durability · 20% Freeze\)\. Score weights are user ranking preferences/m)
  for (const objective of ['balanced', 'dps', 'dpsControl', 'defensive']) {
    const output = execFileSync(process.execPath, [cli, '10', '0.5', 'singleTarget', '--objective', objective, '--planning', path], { encoding: 'utf8' })
    const expected = compareMinionOptions(b, r, { overrides, metric: 'singleTarget', objective, damageOverrides: { spectre_effective_level: 10, shock_uptime: .5 } })
    const weights = rankingObjectives[objective]
    assert.equal(expected.objective, objective)
    assert.ok(expected.rows.length > 0)
    assert.ok(output.includes(`Priority: ${weights.label} (${weights.description}).`), `${objective} header`)
    const objTable = output.split('\n').filter(line => line.startsWith('│')).map(line => line.split('│').slice(1, -1).map(cell => cell.trim()))
    const objColumns = objTable[0]
    assert.equal(objColumns.includes('Safety'), false, `${objective} CLI table omits legacy Safety`)
    assert.doesNotMatch(output, /\bSafety\b/, `${objective} CLI output omits legacy Safety`)
    assert.equal(objColumns.includes('DPS /100'), true, `${objective} CLI table shows DPS /100`)
    assert.equal(objColumns.includes('Durability /100'), weights.durability > 0, `${objective} CLI Durability column matches weight`)
    assert.equal(objColumns.includes('Control /100'), weights.timelyControl > 0, `${objective} CLI Control column matches weight`)
    for (const [index, row] of expected.rows.entries()) {
      const cells = objTable.find(c => c[objColumns.indexOf('Rank')] === String(index + 1))
      assert.ok(cells)
      assert.equal(cells[objColumns.indexOf('Score')], String(Math.round(row.fitScore * 10) / 10))
      assert.equal(cells[objColumns.indexOf('DPS /100')], String(Math.round(row.dpsScore * 10) / 10))
      if (weights.durability > 0) assert.equal(cells[objColumns.indexOf('Durability /100')], String(Math.round(row.durabilityScore * 10) / 10))
      if (weights.timelyControl > 0) assert.equal(cells[objColumns.indexOf('Control /100')], String(Math.round(row.controlScore * 10) / 10))
      assert.ok(output.includes(`#${index + 1} ${fitBreakdownLine(row, objective)}`), `${objective} row ${index + 1} formula`)
    }
  }
  assert.throws(() => execFileSync(process.execPath, [cli, '--objective', 'hardcore', '--planning', path], { encoding: 'utf8', stdio: 'pipe' }), error => /Objective must be balanced, dps, dpsControl, defensive/.test(error.stderr))
  const twoSocketOverrides = { ...overrides, support_sockets: 2, require_full_supports: true }
  writeFileSync(path, JSON.stringify(twoSocketOverrides))
  const twoOut = execFileSync(process.execPath, [cli, '--planning', path], { encoding: 'utf8' })
  assert.match(twoOut, /2 support sockets per active group:/)
  assert.match(twoOut, /Support gem limit: Unlimited · 2 supports per skill/)
  assert.match(twoOut, /Every selected skill has 2 supports\./)
  const mixedOverrides = { ...overrides, support_sockets: 3, require_full_supports: true, groups: { ...overrides.groups, sniper: { base_spirit: [2, 2] }, 'frost-mage': { base_spirit: [2, 2], support_sockets: 5 } } }
  writeFileSync(path, JSON.stringify(mixedOverrides))
  const mixedOut = execFileSync(process.execPath, [cli, '--planning', path], { encoding: 'utf8' })
  assert.match(mixedOut, /3–5 support sockets per active group \(per-skill overrides\):/)
  assert.match(mixedOut, /Support gem limit: Unlimited · 3–5 supports per skill \(per-skill sockets\)/)
  assert.match(mixedOut, /Every selected skill has its configured supports\./)
  // Repro for pos-r5um: impossible full support sets never rank an empty army; partial mode omits any trailing empty army.
  const impossibleFull = { spirit: 100, effective_level: 1, gem_level_bonus: 1, max_support_gems: 1, support_sockets: 2, require_full_supports: true }
  writeFileSync(path, stringify(impossibleFull))
  const impossibleOut = execFileSync(process.execPath, [cli, '--planning', path], { encoding: 'utf8' })
  assert.match(impossibleOut, /No feasible lineups: Full support sets need 2 support gems per minion, but your support gem limit is 1\./)
  assert.doesNotMatch(impossibleOut, /'No minions'|#1 supports: none/)
  const partialRepro = { ...impossibleFull, require_full_supports: false }
  writeFileSync(path, stringify(partialRepro))
  const partialOut = execFileSync(process.execPath, [cli, '--planning', path], { encoding: 'utf8' })
  assert.match(partialOut, /2 Skeletal Warrior/)
  assert.match(partialOut, /1 Skeletal Sniper/)
  assert.doesNotMatch(partialOut, /'No minions'|#4 supports: none/)
  // Default omission matches require_full_supports: false.
  const { require_full_supports: _omitted, ...omittedRepro } = impossibleFull
  writeFileSync(path, stringify(omittedRepro))
  const omittedOut = execFileSync(process.execPath, [cli, '--planning', path], { encoding: 'utf8' })
  assert.match(omittedOut, /Support gem limit: 1 · 0–2 supports per skill/)
  assert.match(omittedOut, /2 Skeletal Warrior/)
  assert.doesNotMatch(omittedOut, /'No minions'/)
  assert.equal(readFileSync(researchPath, 'utf8'), researchBefore)
})

test('CLI prints updated Reaver intrinsic Rage speed copy and applies sceptre_mods to action timing', t => {
  const root = mkdtempSync(join(tmpdir(), 'poe2-cli-sceptre-timing-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'planning.json')
  const cli = fileURLToPath(new URL('minion-estimates.mjs', import.meta.url))
  const journal = createDefaultPlanningJournal(), research = loadResolvedMinionCatalog()
  const overrides = {
    spirit: 4,
    free_warriors_from_sceptre: 2,
    effective_level: 10,
    quality: 0,
    sceptre_mods: { ally_attack_speed_percent: 30, ally_cast_speed_percent: 25 },
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [
      s.id,
      s.id === 'frost-mage' ? { base_spirit: [2, 2] } : s.id === 'warrior' ? { summoned: true } : { summoned: false },
    ])),
  }
  const expected = compareMinionOptions(journal, research, { overrides })
  assert.ok(expected.rows.length > 0)
  assert.deepEqual(expected.assumptions.sceptre_mods, overrides.sceptre_mods)
  writeFileSync(path, JSON.stringify(overrides))
  const output = execFileSync(process.execPath, [cli, '--planning', path], { encoding: 'utf8' })

  assert.match(output, /Ordinary automatic hits only; commands, Reaver intrinsic Rage speed and burning\/ignite remain unscored\./)
  assert.doesNotMatch(output, /commands, Rage and burning\/ignite/)

  const actualTimingLines = output.split('\n').filter(line => /^[a-z-]+ action timing: /.test(line))
  const expectedTimingLines = expected.rows.flatMap(row => row.candidate.allocations.map(a => {
    const skill = expected.snapshot.groups.find(g => g.id === a.group).skill
    return `${a.group} action timing: ${minionActionSummary(skill, a.supports, expected.assumptions.sceptre_mods)}`
  }))
  assert.deepEqual(actualTimingLines, expectedTimingLines)

  const topAllocations = expected.rows[0].candidate.allocations
  const actionsSeen = new Set()
  for (const a of topAllocations) {
    const skill = expected.snapshot.groups.find(g => g.id === a.group).skill
    actionsSeen.add(skill.delivery.action)
    const withSceptre = minionActionSummary(skill, a.supports, expected.assumptions.sceptre_mods)
    const withoutSceptre = minionActionSummary(skill, a.supports)
    assert.notEqual(withSceptre, withoutSceptre, `${skill.name} action timing must reflect sceptre speed`)
  }
  assert.ok(actionsSeen.has('attack'), 'Top lineup exercises ally_attack_speed_percent on an attack minion')
  assert.ok(actionsSeen.has('cast'), 'Top lineup exercises ally_cast_speed_percent on a cast minion')
})
