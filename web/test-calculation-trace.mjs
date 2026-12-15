import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareCustomArmy, compareMinionOptions } from './src/minion-comparison.ts'
import { defaultPublicJournal } from './src/minion-planning.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { buildWrongNumberIssueUrl, maxIssueUrlLength, shareLinkTrimmedNote, traceTrimmedNote } from './src/issue-link.ts'

const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))
const text = sections => JSON.stringify(sections)
const lines = sections => sections.flatMap(s => [...s.lines, ...lines(s.sections ?? [])])
const issueBase = 'https://github.com/example/path-of-summoner/issues/new'

// The trace must reproduce the scored values exactly, not approximately.
function assertTraceMatches(result, row, label) {
  const trace = traceLineup(result, row.candidate)
  assert.deepEqual(trace.metrics, row.candidate.metrics, `${label}: trace metrics equal scored metrics`)
  assert.deepEqual(trace.freeze, row.freezeControl, `${label}: trace Freeze equals scored Freeze control`)
  for (const key of ['fitScore', 'dpsScore', 'durabilityScore', 'controlScore', 'protectionScore', 'safetyScore']) assert.equal(trace.scores[key], row[key], `${label}: ${key}`)
  return trace
}

const cases = [
  ['boss/pack average', { overrides: { spirit: 200 } }],
  ['boss', { metric: 'singleTarget', overrides: { spirit: 200 } }],
  ['pack, Defensive', { metric: 'multipleMobs', objective: 'defensive', overrides: { spirit: 200 } }],
  ['no Shock case', { case: 'conservative', overrides: { spirit: 200 } }],
]

test('calculation trace reproduces scored metrics, Freeze and Fit for boss, pack, Shock, Freeze and Muster lineups', () => {
  const seen = { shock: false, noShock: false, muster: false, freeze: false, packOnlyThreshold: false }
  for (const [label, options] of cases) {
    const result = compareMinionOptions(journal, research, options)
    assert.ok(result.rows.length > 0, `${label}: ranked rows`)
    result.rows.forEach((row, index) => {
      const trace = assertTraceMatches(result, row, `${label} #${index + 1}`)
      const sections = traceSections(result, row.candidate, trace)
      const all = lines(sections)
      if (trace.shock > 1) seen.shock = true
      else seen.noShock = true
      if (all.some(line => line.label === 'Muster' && line.sources?.[0]?.kind === '1.0 note')) seen.muster = true
      if (trace.freeze.singleTarget.firstFreeze?.seconds != null) seen.freeze = true
      if (all.some(line => /× 6 Unique/.test(line.value)) && all.some(line => /Normal monsters/.test(line.value))) seen.packOnlyThreshold = true
      assert.ok(!text(sections).includes(';'), `${label}: trace copy has no semicolons`)
      assert.ok(!compactTraceLines(result, row.candidate, index + 1, 'ABC').join('\n').includes(';'))
      // Per-component DPS sums to the per-summon contribution in calculator order.
      for (const unit of trace.units) {
        const boss = unit.hits.reduce((sum, hit) => sum + hit.damage.singleTarget, 0)
        assert.equal(boss, unit.contribution.damage.singleTarget)
      }
    })
  }
  assert.deepEqual(seen, { shock: true, noShock: true, muster: true, freeze: true, packOnlyThreshold: true })
})

test('calculation trace covers Bind Spectre estimates including Vaal Guard and tags them as assumptions', () => {
  const result = compareMinionOptions(journal, research, { overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups: onlyGroups(['vaal-guard', 'gargantuan-wasp', 'frost-wraith', 'warrior']) } })
  assert.ok(result.rows.length > 0)
  result.rows.forEach((row, index) => assertTraceMatches(result, row, `Spectre #${index + 1}`))
  const custom = compareCustomArmy(result, [{ group: 'vaal-guard', count: 1, supports: ['Muster', 'Heft'] }, { group: 'gargantuan-wasp', count: 1, supports: ['Brutality I'] }])
  assert.equal(custom.status, 'feasible')
  const trace = assertTraceMatches(result, custom, 'Vaal Guard custom army')
  const sections = traceSections(result, custom.candidate, trace)
  const guard = sections[0].sections.find(s => s.title.endsWith('Vaal Guard'))
  assert.ok(guard, 'Vaal Guard has its own damage section')
  const grenade = guard.sections.find(s => s.title === 'Explosive Grenade')
  assert.ok(grenade, 'Explosive Grenade component is traced')
  const base = grenade.lines.find(line => line.label.startsWith('Base hit at gem level 20'))
  assert.equal(base.sources[0].kind, 'Assumption')
  assert.equal(base.sources[0].title, '1.0 Spectre estimate')
  // Only Brutality I changed in the 1.0.0 notes. Heft keeps pinned 0.5.5 support data.
  const heft = grenade.lines.find(line => line.label === 'Heft')
  assert.deepEqual([heft.sources[0].kind, heft.sources[0].title], ['Imported', 'Heft'])
  assert.match(heft.value, /^Physical maximum ×1\.3 → /)
  const wasp = sections[0].sections.find(s => s.title.endsWith('Gargantuan Wasp')).sections[0]
  const brutality = wasp.lines.find(line => line.label === 'Brutality I')
  assert.deepEqual([brutality.sources[0].kind, brutality.sources[0].source], ['1.0 note', 'https://pathofexile2.com/community/post/683'])
  assert.match(brutality.value, /Adds 25% of the pre-support hit as Physical/)
  assert.ok(grenade.lines.some(line => line.label === 'Enemy armour'), 'Physical grenade hit shows armour')
  assert.ok(grenade.lines.some(line => line.label === 'Enemy Fire resistance'), 'Fire part shows resistance')
  const sources = collectTraceSources(sections)
  assert.ok(sources.every(({ source }) => ['Imported', '1.0 note', 'Your input', 'Assumption'].includes(source.kind)))
  assert.deepEqual(sources.map(s => s.index), sources.map((_, i) => i + 1))
})

test('lineup issue link carries rank and compact trace within the URL budget', () => {
  const result = compareMinionOptions(journal, research, { overrides: { spirit: 200 } })
  const longest = result.rows.reduce((best, row) => row.candidate.units.length > best.candidate.units.length ? row : best)
  const trace = compactTraceLines(result, longest.candidate, 10, 'ZZZ')
  const url = buildWrongNumberIssueUrl(issueBase, { shareLink: 'https://pathofsummoner.example/?v=1&spirit=200', gamePatch: '1.0.0 notes (0.5.5 base tables)', browser: 'Test/1.0 (390x844)', lineup: '#10 (ZZZ)', trace })
  assert.ok(url.length <= maxIssueUrlLength)
  const params = new URL(url).searchParams
  assert.equal(params.get('lineup'), '#10 (ZZZ)')
  assert.equal(params.get('calculation-trace'), trace.join('\n'))
  assert.match(trace[0], /^Lineup #10 \(ZZZ\)/)
  assert.ok(trace.some(line => line.startsWith('Score ')) && trace.some(line => line.startsWith('First Freeze')))
  assert.ok(trace.every(line => !/\bFit\b/.test(line)))

  // Worst case: a long share link, a long browser string and a much longer trace still fit, trimming from the end.
  const longShare = `https://pathofsummoner.example/?v=1&${'g=frost-mage.l20.q20.s5.p100.a100&'.repeat(110)}`
  const longBrowser = `Mozilla/5.0 ${'X'.repeat(300)} (390x844)`
  const longTrace = Array.from({ length: 12 }, () => trace).flat()
  const trimmed = buildWrongNumberIssueUrl(issueBase, { shareLink: longShare, gamePatch: '1.0.0 notes (0.5.5 base tables)', browser: longBrowser, lineup: '#10 (ZZZ)', trace: longTrace })
  assert.ok(trimmed.length <= maxIssueUrlLength, `${trimmed.length} <= ${maxIssueUrlLength}`)
  const kept = new URL(trimmed).searchParams.get('calculation-trace').split('\n')
  assert.equal(kept[0], trace[0], 'Key lines survive trimming')
  assert.equal(kept.at(-1), traceTrimmedNote)
  assert.equal(new URL(trimmed).searchParams.get('share-link'), longShare)

  // When a share link fits near the budget, the trace is dropped first so the full reproduction link survives.
  const tightShare = `https://pathofsummoner.example/?v=1&x=${'a'.repeat(maxIssueUrlLength - 260)}`
  const droppedTraceUrl = buildWrongNumberIssueUrl(issueBase, { shareLink: tightShare, gamePatch: '1.0.0', browser: 'Test', trace })
  assert.ok(droppedTraceUrl.length <= maxIssueUrlLength, `${droppedTraceUrl.length} <= ${maxIssueUrlLength}`)
  const droppedTrace = new URL(droppedTraceUrl)
  assert.equal(droppedTrace.searchParams.get('calculation-trace'), null)
  assert.equal(droppedTrace.searchParams.get('share-link'), tightShare)

  // When a share link alone exceeds the budget, fall back to shareLinkTrimmedNote so the GitHub URL stays <= 8,000 chars.
  const hugeShare = `https://pathofsummoner.example/?v=1&x=${'a'.repeat(maxIssueUrlLength)}`
  const fallbackUrl = buildWrongNumberIssueUrl(issueBase, { shareLink: hugeShare, gamePatch: '1.0.0', browser: 'Test', trace })
  assert.ok(fallbackUrl.length <= maxIssueUrlLength, `${fallbackUrl.length} <= ${maxIssueUrlLength}`)
  const fallback = new URL(fallbackUrl)
  assert.equal(fallback.searchParams.get('share-link'), shareLinkTrimmedNote)
  assert.equal(fallback.searchParams.get('calculation-trace'), trace.join('\n'))
})

test('trace footnotes keep distinct inputs that share evidence, and name every support step', () => {
  const result = compareMinionOptions(journal, research, { overrides: { spirit: 200 } })
  const custom = compareCustomArmy(result, [{ group: 'frost-mage', count: 2, supports: ['Cold Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Brutality I'] }, { group: 'lightning-wraith', count: 1, supports: ['Lightning Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Elemental Army'] }])
  assert.equal(custom.status, 'feasible', custom.messages.join(' · '))
  const trace = assertTraceMatches(result, custom, 'Frost Mage and Lightning Wraith')
  const sections = traceSections(result, custom.candidate, trace)
  const titles = collectTraceSources(sections).map(({ source }) => source.title)
  for (const title of ['Cold Attunement', 'Rapid Casting I', 'Enemy Cold resistance', 'Enemy Lightning resistance', 'Skeletal Frost Mage quality', 'Lightning Wraith quality']) assert.ok(titles.includes(title), `${title} keeps its own footnote`)
  assert.equal(new Set(collectTraceSources(sections).map(s => s.key)).size, titles.length)
  const shard = sections[0].sections[0].sections.find(s => s.title === 'Ice Shard projectile')
  const label = name => shard.lines.find(line => line.label === name)
  assert.match(label('Cold Attunement').value, /^Adds 25% of the pre-support hit as Cold\. Other elemental damage ×0\.5 → /)
  assert.match(label('Brutality I').value, /Physical .* · Cold /, 'Brutality I step shows the mixed hit it produces')
  assert.ok(shard.lines.findIndex(line => line.label === 'Cold Attunement') < shard.lines.findIndex(line => line.label === 'Brutality I'), 'Steps follow calculator order')
  assert.deepEqual([label('Rapid Casting I action speed').value, label('Rapid Casting I action speed').sources[0].title], ['×1.15', 'Rapid Casting I'])
  assert.match(label('Critical strikes').value, /11% base chance → 0% with Controlled Destruction/)
  assert.ok(label('Critical strikes').sources.some(source => source.title === 'Controlled Destruction'))
  assert.ok(label('Cold hit after defenses'), 'Mixed Physical and Cold hits show the Cold part that feeds Freeze')
  // Shock scales Freeze pressure, and the Freeze section shows that step.
  assert.ok(trace.shock > 1)
  const freeze = sections.find(s => s.title === 'Freeze')
  const pressure = freeze.lines.find(line => line.label === 'Freeze pressure · boss')
  assert.match(pressure.value, / before Shock ×1\.1 = /)
  assert.equal(trace.beforeShock.freezePressure.singleTarget * trace.shock, trace.metrics.freezePressure.singleTarget)
  assert.equal(freeze.lines.find(line => line.label === 'Buildup per second · boss').sources[0].title, 'Freeze formula')
  const first = freeze.lines.find(line => line.label === 'First Freeze · boss').sources[0]
  assert.deepEqual([first.kind, first.title], ['Assumption', 'First Freeze projection'])
  const totals = sections[0].sections[0].sections.find(s => s.title === 'Summon totals')
  assert.match(totals.lines[0].value, /Freeze pack /)
})

test('useful window shows the declared window when Life caps it', () => {
  const result = compareMinionOptions(journal, research, { overrides: { spirit: 120, target: { life: 50 }, groups: onlyGroups(['frost-mage', 'warrior', 'sniper']) } })
  const row = result.rows.find(r => r.freezeControl.singleTarget.killSeconds !== null && r.freezeControl.singleTarget.killSeconds < 5)
  assert.ok(row, 'A lineup kills the target before the 5s default window')
  assertTraceMatches(result, row, 'low Life')
  const window = traceSections(result, row.candidate).find(s => s.title === 'Freeze').lines.find(line => line.label === 'Useful window · boss')
  assert.match(window.value, /^min\(5s, kill time /)
  assert.ok(window.sources.some(source => source.title === 'Enemy Life'))
})

test('calculation trace documents Rage I ramped default, optional steady-state toggle, assumptions and pinned source', () => {
  const result = compareMinionOptions(journal, research, { overrides: { spirit: 120, effective_level: 3, groups: onlyGroups(['warrior']) } })
  const custom = compareCustomArmy(result, [{ group: 'warrior', count: 2, supports: ['Brutality I', 'Rage I'] }])
  assert.equal(custom.status, 'feasible', custom.messages.join(' · '))
  const trace = assertTraceMatches(result, custom, 'Warrior with Brutality I and Rage I (ramped)')
  const sections = traceSections(result, custom.candidate, trace)
  assert.ok(!text(sections).includes(';'), 'Ramped Rage I trace contains no semicolons')
  const attack = sections[0].sections[0].sections.find(s => s.title === 'Automatic attack')
  const rageLine = attack.lines.find(line => line.label === 'Rage I')
  assert.ok(rageLine, 'Trace includes a Rage I factor line')
  assert.equal(rageLine.value, '×1.098 (ramped · avg 9.8/30 Rage over 15s horizon · 7.5 hits/actor at 2s hit spacing · caps at 20s · per-actor pool, subsequent hits benefit, fresh pull)')
  assert.ok(rageLine.sources.length >= 1)
  assert.deepEqual([rageLine.sources[0].kind, rageLine.sources[0].title, rageLine.sources[0].confidence], ['Assumption', 'Rage I (ramped over fight horizon)', 'medium'])
  assert.match(rageLine.sources[0].source, /src\/Data\/Skills\/sup_str\.lua#L6056-L6087$/)
  assert.match(rageLine.sources[0].note, /subsequent hits.*uniform hit spacing.*Reaver/)

  const steadyResult = compareMinionOptions(journal, research, { overrides: { spirit: 120, effective_level: 3, combat: { rage_mode: 'steady' }, groups: onlyGroups(['warrior']) } })
  const steadyCustom = compareCustomArmy(steadyResult, [{ group: 'warrior', count: 2, supports: ['Brutality I', 'Rage I'] }])
  assert.equal(steadyCustom.status, 'feasible', steadyCustom.messages.join(' · '))
  const steadyTrace = assertTraceMatches(steadyResult, steadyCustom, 'Warrior with Brutality I and Rage I (steady)')
  const steadySections = traceSections(steadyResult, steadyCustom.candidate, steadyTrace)
  assert.ok(!text(steadySections).includes(';'), 'Steady Rage I trace contains no semicolons')
  const steadyRageLine = steadySections[0].sections[0].sections.find(s => s.title === 'Automatic attack').lines.find(line => line.label === 'Rage I')
  assert.equal(steadyRageLine.value, '×1.3 (steady state · 30 Rage · 3/hit · optional 30-Rage toggle)')
  assert.deepEqual([steadyRageLine.sources[0].kind, steadyRageLine.sources[0].title, steadyRageLine.sources[0].confidence], ['Assumption', 'Rage I (steady-state 30 Rage)', 'medium'])
})

test('calculation trace documents Rapid Attacks I INC assumption, Rage I ramp-up note, and Vaal Guard cooldown bound', () => {
  const result = compareMinionOptions(journal, research, { overrides: { spirit: 200, effective_level: 10, groups: onlyGroups(['warrior', 'vaal-guard']) } })
  // Warrior with Brutality I + Rapid Attacks I
  const warriorOnly = compareCustomArmy(result, [{ group: 'warrior', count: 2, supports: ['Brutality I', 'Rapid Attacks I'] }])
  assert.equal(warriorOnly.status, 'feasible', warriorOnly.messages.join(' · '))
  const wTrace = assertTraceMatches(result, warriorOnly, 'Warrior with Brutality I and Rapid Attacks I')
  const wSections = traceSections(result, warriorOnly.candidate, wTrace)
  assert.ok(!text(wSections).includes(';'), 'Rapid Attacks I trace contains no semicolons')
  const wAttack = wSections[0].sections[0].sections.find(s => s.title === 'Automatic attack')
  const wSpeed = wAttack.lines.find(line => line.label === 'Rapid Attacks I action speed')
  assert.ok(wSpeed, 'Trace includes Rapid Attacks I action speed line')
  assert.equal(wSpeed.value, '×1.15 (15% increased Attack Speed · stacks additively with unmodeled minion attack speed)')
  assert.deepEqual([wSpeed.sources[0].kind, wSpeed.sources[0].title, wSpeed.sources[0].confidence], ['Assumption', 'Rapid Attacks I (15% increased Attack Speed)', 'high'])
  assert.match(wSpeed.sources[0].source, /src\/Data\/Skills\/sup_dex\.lua#L4600-L4660$/)

  // Warrior with Rage I + Rapid Attacks I notes accelerated ramped Rage over the fight horizon
  const withRage = compareCustomArmy(result, [{ group: 'warrior', count: 2, supports: ['Rage I', 'Rapid Attacks I'] }])
  assert.equal(withRage.status, 'feasible', withRage.messages.join(' · '))
  const rTrace = assertTraceMatches(result, withRage, 'Warrior with Rage I and Rapid Attacks I')
  const rSections = traceSections(result, withRage.candidate, rTrace)
  const rSpeed = rSections[0].sections[0].sections.find(s => s.title === 'Automatic attack').lines.find(line => line.label === 'Rapid Attacks I action speed')
  assert.match(rSpeed.value, /accelerates Rage I ramp to avg [\d.]+ Rage over 15s/)

  // Vaal Guard with Rapid Attacks I reports 1.5s attack time / 2s cooldown bound (0% Explosive Grenade gain)
  const vg = compareCustomArmy(result, [{ group: 'vaal-guard', count: 1, supports: ['Rapid Attacks I'] }])
  assert.equal(vg.status, 'feasible', vg.messages.join(' · '))
  const vgTrace = assertTraceMatches(result, vg, 'Vaal Guard with Rapid Attacks I')
  const vgSections = traceSections(result, vg.candidate, vgTrace)
  assert.ok(!text(vgSections).includes(';'), 'Vaal Guard Rapid Attacks I trace contains no semicolons')
  const grenade = vgSections[0].sections[0].sections.find(s => s.title === 'Explosive Grenade')
  assert.equal(grenade.lines.find(line => line.label === 'Base action time').value, '1 action every 2s (1.5s attack time, 2s cooldown)')
  const vgSpeed = grenade.lines.find(line => line.label === 'Rapid Attacks I action speed')
  assert.equal(vgSpeed.value, '×1.15 (cooldown-bound at 2s · 0% Explosive Grenade speed gain, speeds only unscored basic attacks)')
  assert.equal(grenade.lines.find(line => line.label === 'Actions per second').value, '0.5')
})

test('calculation trace documents Vaal Guard Multishot II cooldown bound and distinct-pack-target assumption, alone and with Rapid Attacks I', () => {
  const result = compareMinionOptions(journal, research, { overrides: { spirit: 200, effective_level: 10, combat: { pack_targets: 5, pack_formation: 'spread' }, groups: onlyGroups(['vaal-guard']) } })
  // Vaal Guard with Multishot II alone
  const multi = compareCustomArmy(result, [{ group: 'vaal-guard', count: 1, supports: ['Multishot II'] }])
  assert.equal(multi.status, 'feasible', multi.messages.join(' · '))
  const mTrace = assertTraceMatches(result, multi, 'Vaal Guard with Multishot II')
  const mSections = traceSections(result, multi.candidate, mTrace)
  assert.ok(!text(mSections).includes(';'), 'Vaal Guard Multishot II trace contains no semicolons')
  const mGrenade = mSections[0].sections[0].sections.find(s => s.title === 'Explosive Grenade')
  assert.equal(mGrenade.lines.find(line => line.label === 'Multishot II').value, '×0.75')
  assert.equal(mGrenade.lines.find(line => line.label === 'Base action time').value, '1 action every 2s (1.5s attack time, 2s cooldown)')
  const mSpeed = mGrenade.lines.find(line => line.label === 'Multishot II action speed')
  assert.equal(mSpeed.value, '×0.8 (cooldown-bound at 2s · 0% Explosive Grenade speed penalty · extra grenades count distinct pack targets only, no single-target overlap modeled)')
  assert.ok(mSpeed.sources.some(source => source.kind === 'Assumption' && source.title === 'Hit coverage'), 'Cooldown-bound Multishot II trace line cites the Hit coverage assumption')
  assert.equal(mGrenade.lines.find(line => line.label === 'Actions per second').value, '0.5')

  // Vaal Guard with Multishot II + Rapid Attacks I together
  const both = compareCustomArmy(result, [{ group: 'vaal-guard', count: 1, supports: ['Multishot II', 'Rapid Attacks I'] }])
  assert.equal(both.status, 'feasible', both.messages.join(' · '))
  const bTrace = assertTraceMatches(result, both, 'Vaal Guard with Multishot II and Rapid Attacks I')
  const bSections = traceSections(result, both.candidate, bTrace)
  assert.ok(!text(bSections).includes(';'), 'Vaal Guard Multishot II + Rapid Attacks I trace contains no semicolons')
  const bGrenade = bSections[0].sections[0].sections.find(s => s.title === 'Explosive Grenade')
  assert.equal(bGrenade.lines.find(line => line.label === 'Rapid Attacks I action speed').value, '×1.15 (cooldown-bound at 2s · 0% Explosive Grenade speed gain, speeds only unscored basic attacks)')
  assert.equal(bGrenade.lines.find(line => line.label === 'Multishot II action speed').value, '×0.8 (cooldown-bound at 2s · 0% Explosive Grenade speed penalty · extra grenades count distinct pack targets only, no single-target overlap modeled)')
  assert.equal(bGrenade.lines.find(line => line.label === 'Actions per second').value, '0.5')
})
