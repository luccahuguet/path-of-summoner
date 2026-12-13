import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyCapacity, calculateArmyHits, calculateArmyMetrics, minionActionTiming, scoreArmyMetrics, supportValues } from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { searchMusterMinions } from './src/minion-muster.ts'
import { createDefaultPlanningJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { compareCodeUnits, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { collectTraceSources, traceLineup, traceSections } from './src/minion-trace.ts'
import { exportLineupToPobCode, findPobSupportMapping, importPobCode } from './src/pob-code.ts'
import { exportGggBuild } from './src/ggg-build.ts'

const research = loadResolvedMinionCatalog()
const journal = createDefaultPlanningJournal()
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-8, `${label} ${a} != ${b}`)

const unmitigated = {
  ...research.damage_assumptions,
  enemy_armour: 0,
  enemy_cold_resistance: 0,
  enemy_fire_resistance: 0,
  enemy_lightning_resistance: 0,
  enemy_chaos_resistance: 0,
  shock_uptime: 0,
  warrior_attack_uptime: 1,
  ranged_firing_uptime: 1,
  lightning_firing_uptime: 1,
  pack_targets: 5,
  pack_formation: 'ideal',
}

test('Multishot I catalog metadata matches pinned 1.0.0 data and shares Additional Projectiles family with Multishot II', () => {
  const m1 = research.planning_catalog.supports.find(s => s.name === 'Multishot I')
  const m2 = research.planning_catalog.supports.find(s => s.name === 'Multishot II')
  assert.ok(m1, 'Multishot I is present in resolved catalog')
  assert.ok(m2, 'Multishot II is present in resolved catalog')
  assert.equal(m1.tier, 1)
  assert.equal(m2.tier, 2)
  assert.equal(m1.attribute, 'dexterity')
  assert.equal(m1.attribute_cost, 5)
  assert.equal(m1.family, 'Additional Projectiles')
  assert.equal(m1.family, m2.family)
  assert.deepEqual(m1.compatible_groups, m2.compatible_groups)
  assert.deepEqual(m1.compatible_groups, ['sniper', 'frost-mage', 'arsonist', 'vaal-guard', 'unearthed-runecaster'])
  assert.equal(m1.compatible_groups.includes('powered-zealot'), false)
  assert.equal(m1.compatible_groups.includes('frost-wraith'), false)
  assert.deepEqual(m1.requires, ['Projectile', 'ProjectileNumber'])
  assert.deepEqual(m1.excludes, ['ProjectilesNumberModifiersNotApplied'])
  assert.equal(m1.source, 'sup_dex')
  assert.equal(supportValues.multishotI, 0.65)
  assert.equal(supportValues.multishotII, 0.75)
  assert.equal(supportValues.multishotSpeed, 0.8)
  assert.equal(supportValues.multishotProjectiles, 2)
})

test('Multishot I applies x0.65 damage, x0.80 speed, and +2 distinct primary pack targets across compatible profiles', () => {
  const cases = [
    { name: 'Skeletal Sniper', damage_profile: 'sniper', effective_level: 7, base_spirit: [36, 36], baseInterval: 1.5 },
    { name: 'Skeletal Frost Mage', damage_profile: 'mage_current', effective_level: 7, base_spirit: [46, 46], baseInterval: 1.25 },
    { name: 'Skeletal Arsonist', damage_profile: 'arsonist', effective_level: 7, base_spirit: [45, 45], baseInterval: 1 },
    { name: 'Unearthed Runecaster', damage_profile: 'unearthed_runecaster', effective_level: 7, spectre: true, base_spirit: [60, 60], baseInterval: 1.33 },
  ]
  for (const spec of cases) {
    const unit = supports => ({ ...spec, count: 1, quality: 0, supports, role: 'Test' })
    const base = calculateArmyMetrics([unit([])], spec.effective_level, unmitigated, {})
    const m1 = calculateArmyMetrics([unit(['Multishot I'])], spec.effective_level, unmitigated, {})
    const m2 = calculateArmyMetrics([unit(['Multishot II'])], spec.effective_level, unmitigated, {})

    near(minionActionTiming(spec.damage_profile, ['Multishot I']).rate, 0.8 / spec.baseInterval, `${spec.name} speed`)
    near(m1.damage.singleTarget, base.damage.singleTarget * 0.65 * 0.8, `${spec.name} single-target DPS`)
    near(m1.damage.singleTarget / m2.damage.singleTarget, 0.65 / 0.75, `${spec.name} Multishot I vs II single-target ratio`)
    near(m1.damage.multipleMobs / m2.damage.multipleMobs, 0.65 / 0.75, `${spec.name} Multishot I vs II pack ratio`)
    if (m2.freezePressure.singleTarget > 0) {
      near(m1.freezePressure.singleTarget / m2.freezePressure.singleTarget, 0.65 / 0.75, `${spec.name} Freeze ratio`)
      near(m1.freezePressure.multipleMobs / m2.freezePressure.multipleMobs, 0.65 / 0.75, `${spec.name} pack Freeze ratio`)
    }
    if (spec.damage_profile === 'sniper' || spec.damage_profile === 'unearthed_runecaster') {
      near(m1.damage.multipleMobs, m1.damage.singleTarget * 3, `${spec.name} hits 3 distinct primary pack targets`)
    }
  }

  // Spread formation on Frost Mage: Multishot I raises primary explosion targets to 3, identical to Multishot II.
  const spread = { ...unmitigated, pack_formation: 'spread', pack_targets: 5 }
  const mage = supports => ({ name: 'Skeletal Frost Mage', damage_profile: 'mage_current', count: 1, effective_level: 7, quality: 0, supports, base_spirit: [46, 46], role: 'Test' })
  const m1Hits = calculateArmyHits([mage(['Multishot I'])], 7, spread, {})
  const m2Hits = calculateArmyHits([mage(['Multishot II'])], 7, spread, {})
  assert.deepEqual(m1Hits.map(h => h.packTargets), m2Hits.map(h => h.packTargets))
  assert.equal(m1Hits[0].packTargets, 3)
})

test('Vaal Guard cooldown-aware Multishot I keeps 0.5 actions/s alone and with Rapid Attacks I, with distinct pack targets only', () => {
  const vg = supports => ({ name: 'Vaal Guard', damage_profile: 'vaal_guard', spectre: true, count: 1, effective_level: 20, quality: 0, supports, base_spirit: [50, 50], role: 'Test' })
  const timingM1 = minionActionTiming('vaal_guard', ['Multishot I'])
  assert.equal(timingM1.rate, 0.5)
  assert.equal(timingM1.cadence, 2)

  const timingM1Rapid = minionActionTiming('vaal_guard', ['Multishot I', 'Rapid Attacks I'])
  assert.equal(timingM1Rapid.rate, 0.5)
  assert.equal(timingM1Rapid.cadence, 2)

  const spread = { ...unmitigated, pack_formation: 'spread', pack_targets: 5 }
  const base = calculateArmyMetrics([vg([])], NaN, spread, {})
  const m1 = calculateArmyMetrics([vg(['Multishot I'])], NaN, spread, {})
  const m1Rapid = calculateArmyMetrics([vg(['Multishot I', 'Rapid Attacks I'])], NaN, spread, {})
  const m2 = calculateArmyMetrics([vg(['Multishot II'])], NaN, spread, {})

  near(m1.damage.singleTarget, base.damage.singleTarget * 0.65, 'Vaal Guard Multishot I single target has 0% cooldown speed penalty and no grenade overlap')
  near(m1.damage.singleTarget, m1Rapid.damage.singleTarget, 'Rapid Attacks I adds 0% grenade speed on cooldown-bound Vaal Guard')
  near(m1.damage.multipleMobs, m1Rapid.damage.multipleMobs, 'Rapid Attacks I adds 0% pack grenade speed on Vaal Guard')
  near(m1.damage.singleTarget / m2.damage.singleTarget, 0.65 / 0.75)
  near(m1.damage.multipleMobs / m2.damage.multipleMobs, 0.65 / 0.75)
  // Spread 3 m pack disk with 1.8 m grenade radius: primary = 3, remaining 2 targets each hit with (1.8 / 3)^2 = 0.36 -> 3.72 expected targets.
  near(m1.damage.multipleMobs / m1.damage.singleTarget, 3 + 2 * (1.8 / 3) ** 2)
})

test('Direct calculator rejects Multishot I on incompatible profiles and rejects Multishot I + Multishot II together', () => {
  const incompatible = [
    ['Skeletal Warrior', 'warrior'],
    ['Skeletal Reaver', 'reaver'],
    ['Skeletal Brute', 'brute'],
    ['Infernal Hound', 'hound'],
    ['Wolf Pack', 'wolf_pack'],
    ['Rhoa Companion', 'rhoa_companion'],
    ['Ravenous Swarm', 'ravenous_swarm'],
    ['Gargantuan Wasp', 'gargantuan_wasp'],
    ['Plague Harvester', 'plague_harvester'],
    ['Faridun Impaler', 'faridun_impaler'],
    ['Skeletal Storm Mage', 'storm_mage'],
    ['Powered Zealot', 'powered_zealot'],
    ['Skeletal Cleric', 'cleric'],
  ]
  for (const [name, profile] of incompatible) {
    assert.throws(
      () => calculateArmyHits([{ name, damage_profile: profile, count: 1, effective_level: 14, quality: 0, supports: ['Multishot I'], base_spirit: [30, 30], role: 'Test' }], 14, unmitigated, {}),
      /Projectile|not legal/,
      `${name} must reject Multishot I`,
    )
  }

  const sniperBoth = [{ name: 'Skeletal Sniper', damage_profile: 'sniper', count: 1, effective_level: 7, quality: 0, supports: ['Multishot I', 'Multishot II'], base_spirit: [36, 36], role: 'Test' }]
  assert.throws(() => minionActionTiming('sniper', ['Multishot I', 'Multishot II']), /gem family/)
  assert.throws(() => calculateArmyHits(sniperBoth, 7, unmitigated, {}), /gem family/)
  assert.throws(() => calculateArmyMetrics(sniperBoth, 7, unmitigated, {}), /gem family/)
  assert.throws(() => calculateArmyCapacity(sniperBoth, 7, unmitigated, {}), /gem family/)
})

test('Family mutual exclusion blocks Multishot I + Multishot II in search, evaluator, and custom-army sandbox', () => {
  const overrides = { spirit: 100, effective_level: 7, free_warriors_from_sceptre: 0, groups: { sniper: { summoned: true } } }
  const snapshot = normalizeMinionPlanning(journal, research, overrides)
  const evaluated = evaluateMinionCandidate(snapshot, research.damage_assumptions, [
    { group: 'sniper', count: 2, supports: ['Multishot I', 'Multishot II'] },
  ])
  assert.equal(evaluated.candidate, null)
  assert.ok(evaluated.reasons.includes('Support families/model exclusions: sniper'))

  const comparison = compareMinionOptions(journal, research, { metric: 'multipleMobs', overrides })
  const sandbox = compareCustomArmy(comparison, [{ group: 'sniper', count: 2, supports: ['Multishot I', 'Multishot II'] }])
  assert.equal(sandbox.status, 'infeasible')
  assert.equal(sandbox.preview, null)
  assert.ok(sandbox.messages.some(m => m.includes('share a gem family')))

  const searched = searchRegularMinions(snapshot, research.damage_assumptions, { allowedGroups: ['sniper'] })
  assert.ok(searched.candidates.length > 0)
  for (const c of searched.candidates) {
    for (const a of c.allocations) {
      assert.equal(a.supports.includes('Multishot I') && a.supports.includes('Multishot II'), false)
    }
  }
})

test('Lv1-only support inventory (Lv1 x6, Lucca case) selects Multishot I on Skeletal Sniper and never Multishot II', () => {
  const overrides = {
    spirit: 100,
    effective_level: 1,
    free_warriors_from_sceptre: 0,
    support_gems_by_level: { 1: 6 },
    groups: { sniper: { summoned: true }, warrior: { summoned: false } },
  }
  const result = compareMinionOptions(journal, research, { metric: 'multipleMobs', overrides })
  assert.equal(result.completion, 'complete')
  assert.ok(result.rows.length > 0)
  const top = result.rows[0].candidate
  const sniper = top.allocations.find(a => a.group === 'sniper')
  assert.ok(sniper, 'Skeletal Sniper is ranked with Lv1 x6 support gems')
  assert.ok(sniper.supports.includes('Multishot I'), `Expected Multishot I on Lv1-only Sniper, got ${JSON.stringify(sniper.supports)}`)
  assert.equal(sniper.supports.includes('Multishot II'), false)

  // Also verify under averageDps Pure DPS with unarmoured target (so hit-size armour does not offset the 1.04x average DPS gain):
  const onlySniper = Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' }]))
  const avgResult = compareMinionOptions(journal, research, {
    metric: 'averageDps',
    objective: 'dps',
    overrides: {
      spirit: 100,
      effective_level: 7,
      free_warriors_from_sceptre: 0,
      support_gems_by_level: { 1: 6 },
      target: { armour: 0 },
      combat: { pack_targets: 3, pierce_followthrough: false },
      groups: onlySniper,
    },
  })
  const avgSniper = avgResult.rows[0].candidate.allocations.find(a => a.group === 'sniper')
  assert.ok(avgSniper && avgSniper.supports.includes('Multishot I'), `Expected Multishot I on Lv1-only Sniper (averageDps Pure DPS, armour 0), got ${JSON.stringify(avgResult.rows[0].candidate.allocations)}`)

  // Excluding Multishot II from the support pool also lets Multishot I win when unconstrained.
  const excludedResult = compareMinionOptions(journal, research, {
    metric: 'multipleMobs',
    overrides: {
      spirit: 100,
      effective_level: 1,
      free_warriors_from_sceptre: 0,
      excluded_supports: ['Multishot II'],
      groups: { sniper: { summoned: true }, warrior: { summoned: false } },
    },
  })
  const excludedSniper = excludedResult.rows[0].candidate.allocations.find(a => a.group === 'sniper')
  assert.ok(excludedSniper.supports.includes('Multishot I'))
  assert.equal(excludedSniper.supports.includes('Multishot II'), false)

  // Unconstrained (Lv2+ available): Multishot II strictly dominates Multishot I.
  const unconstrained = compareMinionOptions(journal, research, {
    metric: 'multipleMobs',
    overrides: { spirit: 100, effective_level: 1, free_warriors_from_sceptre: 0, groups: { sniper: { summoned: true }, warrior: { summoned: false } } },
  })
  const unconstrainedSniper = unconstrained.rows[0].candidate.allocations.find(a => a.group === 'sniper')
  assert.ok(unconstrainedSniper.supports.includes('Multishot II'))
  assert.equal(unconstrainedSniper.supports.includes('Multishot I'), false)
})

test('Exact search matches brute-force enumeration with Multishot I across unconstrained, mixed Lv1/Lv2 inventory, variant mode, and enemy_life', () => {
  const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))
  const bruteForce = (options) => {
    const prepared = prepareMinionComparison(journal, research, options)
    const { snapshot, assumptions, metric, objective, includeSupportVariants } = prepared
    const numericSupports = snapshot.catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
    const all = searchMusterMinions(snapshot, assumptions, undefined, undefined, numericSupports).candidates.filter(c => c.allocations.some(a => a.count > 0))
    const reference = {
      damage: Math.max(0, ...all.map(c => c.metrics.damage[metric])),
      durability: Math.max(0, ...all.map(c => c.metrics.durability)),
      freezePressure: Math.max(0, ...all.map(c => c.metrics.freezePressure[metric])),
    }
    const scored = all.map(c => ({ candidate: c, ...scoreArmyMetrics(c.metrics, reference, metric, assumptions, objective) }))
    const totalSupports = c => c.allocations.reduce((n, a) => n + (a.count > 0 ? a.supports.length : 0), 0)
    const cmp = (a, b) => b.fitScore - a.fitScore || b.protectionScore - a.protectionScore || totalSupports(a.candidate) - totalSupports(b.candidate) || compareCodeUnits(a.candidate.id, b.candidate.id)
    scored.sort(cmp)
    if (includeSupportVariants) return scored.slice(0, 10)
    const seen = new Set()
    const grouped = []
    for (const row of scored) {
      const key = JSON.stringify(row.candidate.allocations.map(a => [a.group, a.count]))
      if (seen.has(key)) continue
      seen.add(key)
      grouped.push(row)
      if (grouped.length === 10) break
    }
    return grouped
  }

  const utilitySupports = ['Deep Freeze', 'Elemental Army', 'Last Gasp', 'Maim']
  const cases = [
    {
      label: 'unconstrained Sniper + Arsonist (pack DPS)',
      options: {
        metric: 'multipleMobs',
        overrides: { spirit: 95, effective_level: 5, support_sockets: 2, free_warriors_from_sceptre: 0, excluded_supports: utilitySupports, groups: onlyGroups(['sniper', 'arsonist']) },
      },
    },
    {
      label: 'mixed Lv1/Lv2 inventory (Lv1 x3, Lv2 x1) forcing Multishot II on one group and Multishot I on the other',
      options: {
        metric: 'multipleMobs',
        overrides: {
          spirit: 100,
          effective_level: 5,
          support_sockets: 2,
          free_warriors_from_sceptre: 0,
          excluded_supports: utilitySupports,
          support_gems_by_level: { 1: 3, 2: 1 },
          groups: onlyGroups(['sniper', 'frost-mage']),
        },
      },
    },
    {
      label: 'variant mode (includeSupportVariants: true) retains Multishot I variants in exact order',
      options: {
        metric: 'multipleMobs',
        includeSupportVariants: true,
        overrides: {
          spirit: 50,
          effective_level: 5,
          support_sockets: 2,
          free_warriors_from_sceptre: 0,
          excluded_supports: ['Brutality I', 'Cold Attunement', 'Fire Attunement', 'Lightning Attunement', 'Elemental Armament II', 'Heft', 'Muster', 'Pierce I', 'Meat Shield I', 'Rapid Attacks I', ...utilitySupports, 'Magnified Area I'],
          groups: onlyGroups(['sniper']),
        },
      },
    },
    {
      label: 'enemy_life set disables Multishot I dominance shortcut cleanly',
      options: {
        metric: 'averageDps',
        overrides: {
          spirit: 60,
          effective_level: 5,
          support_sockets: 2,
          free_warriors_from_sceptre: 0,
          excluded_supports: utilitySupports,
          target: { life: 120 },
          groups: onlyGroups(['frost-mage']),
        },
      },
    },
  ]

  for (const { label, options } of cases) {
    const exact = compareMinionOptions(journal, research, options)
    const brute = bruteForce(options)
    assert.equal(exact.rows.length, brute.length, `${label}: row count`)
    for (let i = 0; i < brute.length; i++) {
      near(exact.rows[i].fitScore, brute[i].fitScore, `${label} row ${i} fitScore`)
      assert.deepEqual(
        exact.rows[i].candidate.allocations.map(a => ({ group: a.group, count: a.count, supports: a.supports })),
        brute[i].candidate.allocations.map(a => ({ group: a.group, count: a.count, supports: a.supports })),
        `${label} row ${i} allocations`,
      )
    }
  }

  // Verify the mixed Lv1/Lv2 case actually pairs Multishot II and Multishot I across Frost Mage and Sniper under spread formation when both are active.
  const mixedBoth = compareMinionOptions(journal, research, {
    metric: 'multipleMobs',
    overrides: {
      spirit: 100,
      effective_level: 5,
      support_sockets: 2,
      free_warriors_from_sceptre: 0,
      support_gems_by_level: { 1: 3, 2: 1 },
      combat: { pack_formation: 'spread', pack_targets: 5 },
      required_groups: ['sniper', 'frost-mage'],
      groups: onlyGroups(['sniper', 'frost-mage']),
    },
  })
  const topSupports = mixedBoth.rows[0].candidate.allocations.flatMap(a => a.supports)
  assert.ok(topSupports.includes('Multishot I') && topSupports.includes('Multishot II'), `Expected both Multishot I and Multishot II across two skills with 1 Lv2 + 3 Lv1 gems, got ${JSON.stringify(mixedBoth.rows[0].candidate.allocations)}`)
})

test('Calculation trace documents Multishot I damage, speed, pack targets, and cooldown-bound Vaal Guard cadence', () => {
  const sniperOverrides = {
    spirit: 100,
    effective_level: 1,
    free_warriors_from_sceptre: 0,
    support_gems_by_level: { 1: 6 },
    groups: { sniper: { summoned: true }, warrior: { summoned: false } },
  }
  const sniperResult = compareMinionOptions(journal, research, { metric: 'multipleMobs', overrides: sniperOverrides })
  const sniperCandidate = sniperResult.rows[0].candidate
  const sniperTrace = traceLineup(sniperResult, sniperCandidate)
  const sniperSections = traceSections(sniperResult, sniperCandidate, sniperTrace)
  const sniperLines = sniperSections[0].sections[0].sections[0].lines
  assert.ok(sniperLines.some(l => l.label === 'Multishot I' && l.value === '×0.65'))
  assert.ok(sniperLines.some(l => l.label === 'Multishot I action speed' && l.value === '×0.8'))
  const packLine = sniperLines.find(l => l.label === 'DPS · pack')
  assert.ok(packLine && packLine.value.startsWith('× 3 expected targets'))
  assert.ok(packLine.sources.some(s => s.title === 'Multishot I'))
  assert.ok(collectTraceSources(sniperSections).some(entry => entry.source.title === 'Multishot I'))

  // Vaal Guard cooldown-bound trace with Multishot I.
  const vgOverrides = {
    spirit: 100,
    effective_level: 7,
    free_warriors_from_sceptre: 0,
    groups: { 'vaal-guard': { summoned: true } },
  }
  const vgComparison = compareMinionOptions(journal, research, { metric: 'multipleMobs', overrides: vgOverrides })
  const vgCustom = compareCustomArmy(vgComparison, [{ group: 'vaal-guard', count: 1, supports: ['Multishot I'] }])
  assert.equal(vgCustom.status, 'feasible')
  const vgTrace = traceLineup(vgComparison, vgCustom.candidate)
  const vgSections = traceSections(vgComparison, vgCustom.candidate, vgTrace)
  const vgLines = vgSections[0].sections[0].sections[0].lines
  assert.ok(vgLines.some(l => l.label === 'Multishot I' && l.value === '×0.65'))
  assert.ok(vgLines.some(l => l.label === 'Multishot I action speed' && l.value.includes('cooldown-bound at 2s') && l.value.includes('0% Explosive Grenade speed penalty')))
  const vgPackLine = vgLines.find(l => l.label === 'DPS · pack')
  assert.ok(vgPackLine.sources.some(s => s.title === 'Multishot I'))
})

test('PoB2 round-trip and GGG .build export map Multishot I distinctly from Multishot II', async () => {
  const m1Map = findPobSupportMapping('Multishot I')
  const m2Map = findPobSupportMapping('Multishot II')
  assert.deepEqual(m1Map, {
    name: 'Multishot I',
    skillId: 'SupportMultishotPlayer',
    gemId: 'Metadata/Items/Gems/SupportGemScattershot',
    variantId: 'MultishotSupport',
  })
  assert.notEqual(m1Map.skillId, m2Map.skillId)
  assert.notEqual(m1Map.gemId, m2Map.gemId)
  assert.notEqual(m1Map.variantId, m2Map.variantId)

  const snapshot = normalizeMinionPlanning(journal, research, {
    spirit: 150,
    effective_level: 7,
    groups: { sniper: { summoned: true }, 'vaal-guard': { summoned: true } },
  })
  const allocations = [
    { group: 'sniper', count: 2, level: 7, quality: 0, supports: ['Multishot I', 'Rapid Attacks I'] },
    { group: 'vaal-guard', count: 1, level: 7, quality: 0, supports: ['Multishot II'] },
  ]
  const code = await exportLineupToPobCode({ allocations, snapshot, commonLevel: 7, quality: 0, label: 'Multishot round-trip' })
  const imported = await importPobCode(code, research)
  assert.equal(imported.ok, true)
  const importedSniper = imported.sandboxRows.find(r => r.group === 'sniper')
  const importedVg = imported.sandboxRows.find(r => r.group === 'vaal-guard')
  assert.deepEqual(importedSniper.supports, ['Multishot I', 'Rapid Attacks I'])
  assert.deepEqual(importedVg.supports, ['Multishot II'])

  const built = exportGggBuild({ allocations }, { snapshot, rank: 1, commonLevel: 7 })
  assert.deepEqual(built.build.skills[0].support_skills, [
    'Metadata/Items/Gems/SupportGemScattershot',
    'Metadata/Items/Gems/SupportGemMartialTempo',
  ])
  assert.deepEqual(built.build.skills[1].support_skills, [
    'Metadata/Items/Gems/SupportGemScattershotTwo',
  ])
})
