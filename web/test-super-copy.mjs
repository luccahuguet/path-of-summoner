import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  estimateAreaPower,
  formatAreaSeconds,
  formatPowerCeilings,
  formatPowerHeadline,
  formatPowerLimiter,
} from './src/area-power.ts'
import { estimateAreaCadence } from './src/cadence-kill-time.ts'
import { armyCode, rankingObjectiveWeights } from './src/minion-budget.ts'
import { compareMinionOptions, fitBreakdownLine } from './src/minion-comparison.ts'
import { defaultPublicJournal } from './src/minion-planning.ts'
import { collectTraceSources, traceLineup, traceNumber, traceSections } from './src/minion-trace.ts'
import { buildSuperCopyMarkdown, defaultAppCommit, REFERENCES_URL } from './src/super-copy.ts'
import { resolveAppCommit } from './vite.config.ts'

const research = loadResolvedMinionCatalog()

function flattenTraceLines(sections) {
  const out = []
  for (const section of sections) {
    for (const line of section.lines) out.push(line)
    if (section.sections?.length) out.push(...flattenTraceLines(section.sections))
  }
  return out
}

test('resolveAppCommit reads Vercel SHA, VITE_APP_COMMIT, git HEAD, and falls back cleanly outside git', () => {
  assert.equal(resolveAppCommit({ VERCEL_GIT_COMMIT_SHA: 'abcdef1234567890' }), 'abcdef1')
  assert.equal(resolveAppCommit({ VITE_APP_COMMIT: 'custom99' }), 'custom99')
  assert.equal(
    resolveAppCommit({ VERCEL_GIT_COMMIT_SHA: '1234567890', VITE_APP_COMMIT: 'ignored' }),
    '1234567',
  )
  const repoCommit = resolveAppCommit({})
  assert.match(repoCommit, /^[0-9a-f]{7,}$/i, 'resolves short git SHA inside repository')

  const nonGitDir = mkdtempSync(join(tmpdir(), 'super-copy-nogit-'))
  try {
    assert.equal(resolveAppCommit({}, nonGitDir), 'dev')
  } finally {
    rmSync(nonGitDir, { recursive: true, force: true })
  }
  assert.equal(defaultAppCommit(), 'dev', 'Node outside Vite falls back to dev')
})

test('buildSuperCopyMarkdown exports all 5 sections with exact parity to trace, Area Power, cadence, and provenance', () => {
  const result = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 120, effective_level: 7, support_sockets: 2, free_warriors_from_sceptre: 2 },
  })
  assert.ok(result.rows.length >= 2, 'default search produces at least 2 ranked lineups')

  const shareUrl = 'https://summoner-of-exile.vercel.app/?v=1&spirit=120'
  const md = buildSuperCopyMarkdown({
    result,
    rowIndex: 0,
    shareUrl,
    appCommit: 'abc1234',
    rareKillThresholdSeconds: 4,
    holdThresholdSeconds: 25,
  })

  // Zero semicolons anywhere in exported Markdown
  assert.ok(!md.includes(';'), 'Super copy Markdown must not contain semicolons')

  // Header & all 5 required sections
  const top = result.rows[0]
  const code = armyCode(top.candidate.units)
  assert.ok(md.startsWith(`# Summoner of Exile — Lineup #1 (${code})\n`), 'Title matches expected header format')
  assert.ok(md.includes('## 1. Header & Inputs'))
  assert.ok(md.includes('## 2. Result Summary'))
  assert.ok(md.includes('## 3. Why It Beat Lineup #2'))
  assert.ok(md.includes('## 4. Formulas With Numbers Filled In'))
  assert.ok(md.includes('## 5. Assumptions, Evidence & Sources'))

  // Build version & share link
  assert.ok(md.includes('site commit `abc1234`'))
  assert.ok(md.includes('pinned game patch `1.0.0.1`'))
  assert.ok(md.includes(`PoB2 commit \`${result.snapshot.catalog.source.commit.slice(0, 8)}\``))
  assert.ok(md.includes(`**Share link**: ${shareUrl}`))
  assert.ok(md.includes(`[REFERENCES.md](${REFERENCES_URL})`))

  // Exact numeric parity with traceLineup, traceSections, Area Power, and discrete cadence
  const trace = traceLineup(result, top.candidate)
  const sections = traceSections(result, top.candidate, trace)
  assert.ok(md.includes(fitBreakdownLine(top, result.objective)), 'Includes exact fitBreakdownLine')
  assert.ok(md.includes(`Boss DPS ${traceNumber(trace.metrics.damage.singleTarget)}`))
  assert.ok(md.includes(`Pack DPS (${result.assumptions.pack_targets} targets) ${traceNumber(trace.metrics.damage.multipleMobs)}`))
  assert.ok(md.includes(`Average DPS ${traceNumber(trace.metrics.damage.averageDps)}`))
  assert.ok(md.includes(`Available HP pool ${traceNumber(trace.metrics.durability)}`))

  const activeAreaLevel = result.target.level
  const areaEval = {
    units: top.candidate.units,
    assumptions: result.assumptions,
    extraShield: result.snapshot.resources.extraShield,
  }
  const areaPower = estimateAreaPower({
    ...areaEval,
    baseLevel: activeAreaLevel,
    minLevel: activeAreaLevel,
    maxLevel: activeAreaLevel,
    rareKillThresholdSeconds: 4,
    holdThresholdSeconds: 25,
  })
  const cadence = estimateAreaCadence(areaEval, activeAreaLevel)
  assert.ok(md.includes(formatPowerHeadline(areaPower.powerLevel)))
  assert.ok(md.includes(formatPowerLimiter(areaPower.powerLevel)))
  assert.ok(md.includes(formatPowerCeilings(areaPower.powerLevel)))
  assert.ok(md.includes(`Rare ${formatAreaSeconds(areaPower.rows[0].killSeconds.rare)}`))
  assert.ok(md.includes(`Baseline hold ${formatAreaSeconds(areaPower.rows[0].baselineHoldSeconds)}`))
  assert.ok(md.includes(`discrete ${formatAreaSeconds(cadence.byRarity.rare.discreteSeconds)}`))

  // Every single trace line appears verbatim without truncation
  const allTraceLines = flattenTraceLines(sections)
  assert.ok(allTraceLines.length > 20, 'Trace has rich per-component lines')
  for (const line of allTraceLines) {
    assert.ok(
      md.includes(`- **${line.label}**: ${line.value}`),
      `Missing untruncated trace line "${line.label}: ${line.value}"`,
    )
  }

  // Provenance sections separated by kind & every source has confidence + link/REFERENCES.md
  assert.ok(md.includes('### Imported / Pinned Game Data'))
  assert.ok(md.includes('### Official Patch Notes'))
  assert.ok(md.includes('### Your Inputs'))
  assert.ok(md.includes('### Modeling Assumptions'))

  const collected = collectTraceSources(sections)
  for (const { index, source } of collected) {
    assert.ok(md.includes(`- **[#${index}] ${source.title}**`), `Missing source #${index} ${source.title}`)
    assert.ok(md.includes(`confidence: \`${source.confidence}\``), `Missing confidence for ${source.title}`)
  }

  // Check every source bullet in Section 5 has confidence, patch, and URL / REFERENCES.md
  const sec5 = md.slice(md.indexOf('## 5. Assumptions, Evidence & Sources'))
  const sourceBullets = sec5
    .split('\n')
    .filter(line => /^- \*\*\[#\d+\]/.test(line))
  assert.ok(sourceBullets.length >= collected.length + 4, 'Includes all trace sources plus Area Power / cadence sources')
  for (const bullet of sourceBullets) {
    assert.match(bullet, /confidence: `(?:high|medium|low-medium|low)`/, `Valid confidence in: ${bullet}`)
    assert.match(bullet, /patch: `[^`]+`/, `Valid patch in: ${bullet}`)
    assert.match(bullet, /\[(?:Source|REFERENCES\.md)\]\(https:\/\//, `Valid source or REFERENCES.md link in: ${bullet}`)
  }
})

test('buildSuperCopyMarkdown covers endgame mechanics (Armour Break, Elemental Penetration, Feeding Frenzy, Lich Unholy Might, Sceptre mods, 5 sockets) with zero truncation', () => {
  const enabledEndgameGroups = new Set(['ravenous-swarm', 'frost-mage', 'reaver'])
  const result = compareMinionOptions(defaultPublicJournal, research, {
    objective: 'dps',
    overrides: {
      spirit: 180,
      effective_level: 16,
      gem_level_bonus: 2,
      support_sockets: 5,
      free_warriors_from_sceptre: 0,
      discipline_level: 14,
      sceptre_mods: {
        ally_damage_percent: 45,
        ally_attack_speed_percent: 14,
        ally_added_attack_fire: [12, 24],
        minion_life_percent: 30,
      },
      ascendancy: {
        class: 'lich',
        necromantic_conduit: true,
        necromantic_conduit_uptime: 0.8,
        blackened_heart: true,
        max_mana: 1600,
        rupture_the_soul: true,
      },
      required_groups: ['ravenous-swarm', 'frost-mage'],
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: enabledEndgameGroups.has(s.id) }])),
      combat: {
        ice_armour_uptime: 0.5,
        armour_break_horizon_seconds: 12,
      },
      target: {
        level: 78,
        cold_resistance: 40,
        fire_resistance: 40,
        lightning_resistance: 40,
      },
    },
    damageOverrides: {
      enemy_chaos_resistance: 15,
    },
  })
  assert.ok(result.rows.length > 0, 'endgame setup finds feasible lineups')

  // Pick a row with Ravenous Swarm (guaranteed by pin) and verify every trace line + endgame details
  const rowIndex = 0
  const row = result.rows[rowIndex]
  const md = buildSuperCopyMarkdown({
    result,
    rowIndex,
    shareUrl: 'https://summoner-of-exile.vercel.app/?v=1&spirit=220',
    appCommit: 'deadbee',
  })

  assert.ok(!md.includes(';'), 'Endgame Super copy has zero semicolons')
  assert.ok(md.includes('Stoic Sceptre (Discipline Lv 14'))
  assert.ok(md.includes('Lich'))
  assert.ok(md.includes('Necromantic Conduit uptime 80%'))
  assert.ok(md.includes('Blackened Heart'))
  assert.ok(md.includes('Maximum Mana 1,600'))
  assert.ok(md.includes('Rupture the Soul'))
  assert.ok(md.includes('Armour Break'))
  assert.ok(md.includes('12s fight horizon'))
  assert.ok(md.includes('Sceptre ally/minion mods'))
  assert.ok(md.includes('Opt-in Ice Armour'))

  // Verify every single trace line from this 5-socket multi-group lineup appears untruncated
  const trace = traceLineup(result, row.candidate)
  const sections = traceSections(result, row.candidate, trace)
  const allTraceLines = flattenTraceLines(sections)
  assert.ok(allTraceLines.length >= 40, `Expected dense 5-socket trace (>= 40 lines), got ${allTraceLines.length}`)
  for (const line of allTraceLines) {
    assert.ok(
      md.includes(`- **${line.label}**: ${line.value}`),
      `5-socket trace line must not be truncated: "${line.label}: ${line.value}"`,
    )
  }

  // Also test Elemental Penetration + Feeding Frenzy explicitly by verifying a Frost Mage + Feeding Frenzy + Elemental Penetration setup
  const elemResult = compareMinionOptions(defaultPublicJournal, research, {
    objective: 'dps',
    overrides: {
      spirit: 180,
      effective_level: 14,
      support_sockets: 5,
      free_warriors_from_sceptre: 0,
      required_groups: ['frost-mage'],
      groups: {
        'frost-mage': { summoned: true },
        warrior: { summoned: false },
        sniper: { summoned: false },
        arsonist: { summoned: false },
        'storm-mage': { summoned: false },
        reaver: { summoned: false },
        brute: { summoned: false },
        cleric: { summoned: false },
        'frost-wraith': { summoned: false },
        'lightning-wraith': { summoned: false },
      },
      target: { level: 75, cold_resistance: 45, fire_resistance: 45, lightning_resistance: 45 },
    },
  })
  assert.ok(elemResult.rows.length > 0)
  const elemTop = elemResult.rows[0]
  const elemSupports = elemTop.candidate.allocations[0].supports
  assert.ok(elemSupports.includes('Elemental Penetration'), 'Frost Mage vs 45% Cold res picks Elemental Penetration')
  assert.ok(elemSupports.some(s => s.startsWith('Feeding Frenzy')), 'Frost Mage under Pure DPS picks Feeding Frenzy')

  const elemMd = buildSuperCopyMarkdown({ result: elemResult, rowIndex: 0, appCommit: 'feed123' })
  assert.ok(elemMd.includes('Elemental Penetration'))
  assert.ok(elemMd.includes('Feeding Frenzy'))
  const elemTrace = traceLineup(elemResult, elemTop.candidate)
  const elemSections = traceSections(elemResult, elemTop.candidate, elemTrace)
  for (const line of flattenTraceLines(elemSections)) {
    assert.ok(elemMd.includes(`- **${line.label}**: ${line.value}`))
  }
})

test('buildSuperCopyMarkdown explains weighted score gaps, last-row handling, and all three tie-break reasons', () => {
  for (const objective of ['balanced', 'dps', 'dpsControl', 'defensive']) {
    const result = compareMinionOptions(defaultPublicJournal, research, {
      objective,
      overrides: { spirit: 140, effective_level: 7, support_sockets: 2 },
    })
    assert.ok(result.rows.length >= 2)
    const md = buildSuperCopyMarkdown({ result, rowIndex: 0, appCommit: 'test123' })
    const weights = rankingObjectiveWeights(objective)
    const [r0, r1] = result.rows
    assert.ok(md.includes(`Top differing factors (${weights.label} Priority)`), `Includes priority factors for ${objective}`)
    assert.ok(md.includes('### Weighted Score Component Deltas'))
    for (const [label, weight, cur, nxt] of [
      ['DPS', weights.damage, r0.dpsScore, r1.dpsScore],
      ['Durability', weights.durability, r0.durabilityScore, r1.durabilityScore],
      ['Control', weights.timelyControl, r0.controlScore, r1.controlScore],
    ]) {
      const wPct = `${Math.round(weight * 100)}%`
      const rawDelta = cur - nxt
      const wDelta = weight * rawDelta
      const fmtDelta = d => {
        if (d === 0) return '0.00'
        const abs = Math.abs(d)
        const digits = abs >= 0.01 ? 2 : Math.min(8, Math.max(2, Math.ceil(-Math.log10(abs)) + 1))
        return `${d > 0 ? '+' : '−'}${new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(abs)}`
      }
      if (weight === 0) {
        assert.ok(md.includes(`- **${label}**:`) && md.includes(`(${fmtDelta(rawDelta)} raw, 0% weight under ${weights.label} Priority)`), `${objective} ${label} 0% weight delta exact`)
      } else {
        assert.ok(md.includes(`- **${label} (${wPct} weight)**:`) && md.includes(`(${fmtDelta(rawDelta)} × ${wPct} = ${fmtDelta(wDelta)} weighted points)`), `${objective} ${label} weighted delta exact`)
      }
    }
    assert.ok(md.includes('### Raw Metric Deltas'))
    assert.ok(md.includes('### Lineup & Support Differences'))

    // Last row clean handling
    const lastIdx = result.rows.length - 1
    const lastMd = buildSuperCopyMarkdown({ result, rowIndex: lastIdx, appCommit: 'test123' })
    assert.ok(lastMd.includes(`This is the last ranked lineup (#${lastIdx + 1} of ${result.rows.length})`))
  }

  // Exact-score tie-break scenarios & narrow positive score gap precision
  const base = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 100, effective_level: 7, support_sockets: 2 },
  })
  assert.ok(base.rows.length >= 2)

  // 0. Narrow positive score gaps (1e-6 and 1e-9) never collapse to +0 points or equal rounded endpoints
  const narrowWin = structuredClone(base)
  narrowWin.rows[0].fitScore = 74.928030
  narrowWin.rows[1].fitScore = 74.928029
  const mdNarrow = buildSuperCopyMarkdown({ result: narrowWin, rowIndex: 0, appCommit: 'narrow1' })
  assert.ok(mdNarrow.includes('+0.0000010 points (74.9280300 vs 74.9280290)'), `Narrow positive win keeps distinguishing precision: ${mdNarrow.match(/Score gap.*/)?.[0]}`)
  assert.ok(mdNarrow.includes(`(full precision: ${String(traceLineup(narrowWin, narrowWin.rows[0].candidate).scores.fitScore)})`), 'Relative Score prints exact IEEE-754 full precision without 6-decimal rounding')

  const tinyWin = structuredClone(base)
  tinyWin.rows[0].fitScore = 72.776659960
  tinyWin.rows[1].fitScore = 72.776659959
  const mdTiny = buildSuperCopyMarkdown({ result: tinyWin, rowIndex: 0, appCommit: 'tiny1' })
  assert.ok(mdTiny.includes('+0.0000000010 points (72.7766599600 vs 72.7766599590)'), `1e-9 positive win stays non-zero with distinct endpoints: ${mdTiny.match(/Score gap.*/)?.[0]}`)

  // 1. Tie broken by protectionScore
  const tieProtection = structuredClone(base)
  tieProtection.rows[1].fitScore = tieProtection.rows[0].fitScore
  tieProtection.rows[0].protectionScore = 80
  tieProtection.rows[1].protectionScore = 60
  const mdProt = buildSuperCopyMarkdown({ result: tieProtection, rowIndex: 0, appCommit: 'tie1' })
  assert.ok(mdProt.includes('won tie-break on higher protectionScore'))

  // 2. Tie broken by fewer support gems
  const tieSupports = structuredClone(base)
  tieSupports.rows[1].fitScore = tieSupports.rows[0].fitScore
  tieSupports.rows[1].protectionScore = tieSupports.rows[0].protectionScore
  tieSupports.rows[0].candidate.allocations = tieSupports.rows[0].candidate.allocations.map(a => ({ ...a, supports: a.supports.slice(0, 1) }))
  tieSupports.rows[1].candidate.allocations = tieSupports.rows[1].candidate.allocations.map(a => ({ ...a, supports: [...a.supports, 'Meat Shield I', 'Last Gasp'] }))
  const mdSup = buildSuperCopyMarkdown({ result: tieSupports, rowIndex: 0, appCommit: 'tie2' })
  assert.ok(mdSup.includes('won tie-break on fewer support gems'))

  // 3. Tie broken by canonical candidate ID
  const tieId = structuredClone(base)
  tieId.rows[1].fitScore = tieId.rows[0].fitScore
  tieId.rows[1].protectionScore = tieId.rows[0].protectionScore
  tieId.rows[1].candidate.allocations = structuredClone(tieId.rows[0].candidate.allocations)
  tieId.rows[0].candidate.id = 'aaa-candidate'
  tieId.rows[1].candidate.id = 'zzz-candidate'
  const mdId = buildSuperCopyMarkdown({ result: tieId, rowIndex: 0, appCommit: 'tie3' })
  assert.ok(mdId.includes('won tie-break on canonical candidate ID'))
  assert.ok(mdId.includes('"aaa-candidate" before "zzz-candidate"'))

  // Out-of-bounds rowIndex throws cleanly
  assert.throws(() => buildSuperCopyMarkdown({ result: base, rowIndex: -1 }), /Invalid rowIndex/)
  assert.throws(() => buildSuperCopyMarkdown({ result: base, rowIndex: base.rows.length }), /Invalid rowIndex/)
})

test('buildSuperCopyMarkdown preserves exact fractional inputs, pack radius semantics, per-skill sockets, minion pool, added_attack_cold citation, and inspected area level', () => {
  // 1. Ideal formation omits invented radius; fractional Armour (123.45) & Life (100000.5) preserved; per-skill sockets + minion pool + added_attack_cold cited as Your input
  const customResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      free_warriors_from_sceptre: 2,
      target: { armour: 123.45, life: 100000.5 },
      combat: { pack_formation: 'ideal' },
      groups: {
        'frost-mage': { support_sockets: 5 },
        warrior: { support_sockets: 2 },
        arsonist: { summoned: false },
      },
    },
    damageOverrides: {
      added_attack_cold: [23, 42],
    },
  })
  const mdIdeal = buildSuperCopyMarkdown({ result: customResult, rowIndex: 0, appCommit: 'rev1' })
  assert.ok(!mdIdeal.includes('Radius: 1.8 m'), 'Ideal formation never invents a 1.8 m radius')
  assert.ok(mdIdeal.includes('Enemy Armour**: 123.45 (user override)'), 'Preserves exact fractional supplied Enemy Armour')
  assert.ok(mdIdeal.includes('Enemy Life**: 100,000.5'), 'Preserves exact fractional supplied Enemy Life')
  assert.ok(mdIdeal.includes('Skeletal Frost Mage: 5') && mdIdeal.includes('Skeletal Warrior: 2'), 'Lists exact per-skill support socket overrides')
  assert.ok(mdIdeal.includes('**Minion pool**: Enabled (') && mdIdeal.includes('Disabled (') && mdIdeal.includes('Skeletal Arsonist'), 'Lists enabled and disabled minion pool explicitly')
  assert.ok(mdIdeal.includes('**Added Cold damage to Attacks**: 23–42 Cold'), 'Lists non-zero added_attack_cold in Inputs')
  assert.ok(mdIdeal.includes('Added Cold damage to Attacks (23–42)'), 'Cites added_attack_cold in trace & Your Inputs sources')

  // 2. Spread formation shows only its real 3 m radius (never duplicate 1.8 m), and explicit pack_radius_metres: 4 shows only 4 m (never conflicting 3 m)
  const spreadResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      combat: { pack_formation: 'spread' },
    },
  })
  const mdSpread = buildSuperCopyMarkdown({ result: spreadResult, rowIndex: 0, appCommit: 'rev2' })
  assert.ok(mdSpread.includes('Formation: Spread · 3 m pack disk'), 'Spread formation reports 3 m radius once')
  assert.ok(!mdSpread.includes('1.8 m'), 'Spread formation never emits bogus 1.8 m radius')

  const spread4Result = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 100,
      effective_level: 7,
      combat: { pack_formation: 'spread', pack_radius_metres: 4 },
    },
  })
  const mdSpread4 = buildSuperCopyMarkdown({ result: spread4Result, rowIndex: 0, appCommit: 'rev2b' })
  const packLine4 = mdSpread4.split('\n').find(l => l.includes('**Pack settings**:'))
  assert.ok(packLine4 && packLine4.includes('Formation: Spread · 4 m pack disk') && !packLine4.includes('3 m'), `Spread with 4 m override never emits conflicting 3 m: ${packLine4}`)

  // 2b. Attack Spectres (such as Faridun Impaler) do NOT receive added_attack_cold and never cite it on their base hit,
  // even when sceptre ally_added_attack_cold makes base.cold > 0
  const spectreColdResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 150,
      effective_level: 7,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      sceptre_mods: { ally_added_attack_cold: [15, 25] },
      required_groups: ['faridun-impaler'],
      groups: {
        'faridun-impaler': { summoned: true },
        warrior: { summoned: false },
        sniper: { summoned: false },
        arsonist: { summoned: false },
        'frost-mage': { summoned: false },
        'frost-wraith': { summoned: false },
        'lightning-wraith': { summoned: false },
      },
    },
    damageOverrides: { added_attack_cold: [23, 42] },
  })
  const spectreTrace = traceLineup(spectreColdResult, spectreColdResult.rows[0].candidate)
  assert.ok(spectreTrace.units.some(u => u.hits.some(h => h.hit.trace.base.cold[1] > 0)), 'sceptre ally_added_attack_cold gives Faridun Impaler non-zero base Cold so the Spectre guard is exercised')
  const spectreSections = traceSections(spectreColdResult, spectreColdResult.rows[0].candidate, spectreTrace)
  const spectreSources = collectTraceSources(spectreSections)
  assert.equal(spectreSources.some(s => s.source.title.includes('Added Cold damage to Attacks')), false, 'Faridun Impaler base hit does not falsely cite added_attack_cold')

  // 3. Inspected area level (L35 vs default base L24) exports L35 kill/hold/cadence and uses table Armour on non-base level
  const defResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 100, effective_level: 7, target: { armour: 123.45 } },
  })
  const l35Power = estimateAreaPower({
    units: defResult.rows[0].candidate.units,
    assumptions: defResult.assumptions,
    extraShield: defResult.snapshot.resources.extraShield,
    overrideArmour: 123.45,
    baseLevel: defResult.target.level,
    minLevel: 24,
    maxLevel: 35,
  })
  const l35Row = l35Power.rows.find(r => r.level === 35)
  const mdL35 = buildSuperCopyMarkdown({ result: defResult, rowIndex: 0, inspectedAreaLevel: 35, appCommit: 'rev3' })
  assert.ok(mdL35.includes('Evaluated area level L35 (inspected in Area Power drawer · target base level L24)'))
  assert.ok(mdL35.includes(`Active area L35 continuous kill & hold**: Armour ${new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(l35Row.enemyArmour)} (table)`))
  assert.ok(mdL35.includes(`Rare ${formatAreaSeconds(l35Row.killSeconds.rare)}`))
  assert.ok(mdL35.includes(`Baseline hold ${formatAreaSeconds(l35Row.baselineHoldSeconds)}`))
  assert.ok(mdL35.includes('Active area L35 discrete-hit cadence'))
  assert.doesNotMatch(mdL35, /;/)
})
