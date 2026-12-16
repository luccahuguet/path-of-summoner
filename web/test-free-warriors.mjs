import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { rankingObjectives } from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankedRowLimit, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate, prepareMusterScenarios, searchMusterMinions } from './src/minion-muster.ts'
import { defaultPublicJournal, searchConstraintSummary } from './src/minion-planning.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'

const research = loadResolvedMinionCatalog()
const objectives = Object.keys(rankingObjectives)
const subsets = values => values.reduce((rows, value) => [...rows, ...rows.map(row => [...row, value])], [[]])
const compositionKey = allocations => JSON.stringify(allocations.map(a => [a.group, a.count]).sort())
const withoutFreeWarriorsKey = allocations => JSON.stringify(allocations.filter(a => a.group !== 'warrior').map(a => [a.group, a.count]).sort())

test('Lucca screenshot case: no ranked lineup drops the 2 free sceptre Warriors and #02 is a distinct alternative', () => {
  for (const effective_level of [7, 9]) {
    const result = compareMinionOptions(defaultPublicJournal, research, {
      overrides: {
        spirit: 197,
        free_warriors_from_sceptre: 2,
        effective_level,
        warrior_follows_common_level: false,
        warrior_sceptre_level: 6,
        support_gems_by_level: { 1: 6 },
      },
    })
    assert.equal(result.completion, 'complete')
    assert.ok(result.rows.length >= 2, `Lv ${effective_level} ranks multiple lineups`)
    assert.ok(!result.diagnostics.some(d => d.code === 'empty-domain'), `Lv ${effective_level} emits no spurious empty-domain diagnostic`)
    assert.equal(searchConstraintSummary(result.snapshot), null, 'Free Warriors are not reported as user-pinned')
    for (const [index, row] of result.rows.entries()) {
      const warrior = row.candidate.allocations.find(a => a.group === 'warrior')
      assert.ok(warrior && warrior.count >= 2, `Lv ${effective_level} row #${index + 1} must include the 2 free Warriors`)
    }
    const topWithoutWarriors = withoutFreeWarriorsKey(result.rows[0].candidate.allocations)
    assert.notEqual(
      compositionKey(result.rows[1].candidate.allocations),
      topWithoutWarriors,
      `Lv ${effective_level} #02 must not simply drop the 2 free Warriors from #01`,
    )
    // Custom Army Sandbox still accepts and scores a Warrior-free 4 Frost Mage army cleanly against #01.
    const sandbox = compareCustomArmy(result, [
      { group: 'frost-mage', count: 4, supports: ['Cold Attunement', 'Rapid Casting I'] },
    ])
    assert.equal(sandbox.status, 'feasible', `Lv ${effective_level} sandbox accepts 4 Frost Mage without Warriors`)
    assert.equal(sandbox.matchedRank, null, 'Warrior-free sandbox army is not in ranked rows')
    assert.ok(sandbox.vsTop.fitDelta < 0, 'Warrior-free army scores below #01 with free Warriors')
    assert.equal(sandbox.candidate.resources.spirit.max, 184)
  }
})

test('all 4 objectives in regular and Muster search match brute-force oracle over Warrior-including lineups', () => {
  const r = structuredClone(research)
  const names = ['warrior', 'frost-mage', 'sniper', 'hound']
  const supports = ['Cold Attunement', 'Meat Shield I', 'Muster', 'Rapid Casting I']
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => supports.includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = skill.id === 'warrior' ? 3 : 2
  const overrides = {
    spirit: 110,
    free_warriors_from_sceptre: 2,
    effective_level: 10,
    quality: 0,
    bones_of_ullr_efficiency_percent: 0,
    require_full_supports: false,
    support_sockets: 2,
    groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: names.includes(s.id) }])),
  }
  const { snapshot, assumptions } = prepareMinionComparison(defaultPublicJournal, r, { overrides })

  // prepareMusterScenarios skips Muster sub-scenarios omitting warrior without injecting requiredGroups.
  const scenarios = prepareMusterScenarios(snapshot, assumptions)
  assert.ok(scenarios.length > 1)
  for (const s of scenarios) {
    assert.ok(!('requiredGroups' in s.policy), 'Free Warrior forcing never mutates policy.requiredGroups')
    if (s.revivingTypes !== null) assert.ok(s.revivingTypes.includes('warrior'), `Muster scenario ${s.id} must include warrior reviving type`)
  }

  // Independent brute-force oracle requiring warrior >= freeCount (2).
  const activeGroups = snapshot.groups.filter(g => g.eligible && g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true))
  const oracleAll = []
  const visit = (idx, rows) => {
    if (idx === activeGroups.length) {
      const { candidate } = evaluateMusterCandidate(snapshot, assumptions, rows)
      if (candidate) oracleAll.push(candidate)
      return
    }
    const g = activeGroups[idx]
    if (g.id !== 'warrior') visit(idx + 1, rows)
    const compat = r.planning_catalog.supports.filter(s => s.compatible_groups.includes(g.id)).map(s => s.name)
    const sets = subsets(compat).filter(set => set.length <= 2)
    for (let count = Math.max(1, g.freeCount); count <= g.skill.max_count; count++) {
      for (const sup of sets) visit(idx + 1, [...rows, { group: g.id, count, supports: sup }])
    }
  }
  visit(0, [])
  assert.ok(oracleAll.length > rankedRowLimit)

  const oracleRegular = oracleAll
    .filter(c => c.allocations.every(a => !a.supports.includes('Muster')))
    .map(c => evaluateMinionCandidate(snapshot, assumptions, c.allocations).candidate)

  const searchedRegular = searchRegularMinions(snapshot, assumptions).candidates
  const searchedMuster = searchMusterMinions(snapshot, assumptions).candidates
  assert.deepEqual(searchedRegular.map(c => c.id).sort(), oracleRegular.map(c => c.id).sort(), 'Regular enumerator matches Warrior-including oracle')
  assert.deepEqual(searchedMuster.map(c => c.id).sort(), oracleAll.map(c => c.id).sort(), 'Muster enumerator matches Warrior-including oracle')

  for (const objective of objectives) {
    const expectedMuster = rankMinionCandidates(consume => oracleAll.forEach(consume), 'averageDps', false, assumptions, objective)
    const actual = compareMinionOptions(defaultPublicJournal, r, { overrides, objective })
    assert.deepEqual(actual.reference, expectedMuster.reference, `${objective} reference`)
    assert.deepEqual(actual.rows.map(row => row.candidate.id), expectedMuster.rows.map(row => row.candidate.id), `${objective} ranked rows`)
    for (const row of actual.rows) {
      const warrior = row.candidate.allocations.find(a => a.group === 'warrior')
      assert.ok(warrior && warrior.count >= 2, `${objective} row includes >= 2 Warriors`)
    }
    const expectedRegular = rankMinionCandidates(consume => oracleRegular.forEach(consume), 'averageDps', false, assumptions, objective)
    const regularSearch = createMinionRankingSearch(snapshot, assumptions, 'averageDps', true, false, undefined, objective)
    const actualRegular = rankMinionCandidates(
      (consume, canImprove, reference) => regularSearch({}, consume, undefined, canImprove, reference ? undefined : 'averageDps', reference),
      'averageDps',
      false,
      assumptions,
      objective,
    )
    assert.deepEqual(actualRegular.reference, expectedRegular.reference, `${objective} regular reference`)
    assert.deepEqual(actualRegular.rows.map(row => row.candidate.id), expectedRegular.rows.map(row => row.candidate.id), `${objective} regular rows`)

    const musterSearch = createMusterRankingSearch(snapshot, assumptions, undefined, 'averageDps', true, false, undefined, objective)
    const actualContexts = rankMinionCandidates(
      (consume, canImprove, reference) => musterSearch.batch(consume, undefined, canImprove, reference ? undefined : 'averageDps', reference),
      'averageDps',
      false,
      assumptions,
      objective,
    )
    assert.deepEqual(actualContexts.rows.map(row => row.candidate.id), expectedMuster.rows.map(row => row.candidate.id), `${objective} contexts rows`)
  }
})

test('edge cases: zero Spirit, user pins with impossibility diagnostics, and zero-presence Warriors', () => {
  // 1. Spirit 0 with 2 free Warriors still returns valid 2-Warrior lineups at 0 Spirit.
  const zeroSpirit = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 0, free_warriors_from_sceptre: 2, effective_level: 7 },
  })
  assert.ok(zeroSpirit.rows.length > 0, 'Spirit 0 with 2 free Warriors returns valid lineups')
  assert.ok(!zeroSpirit.diagnostics.some(d => d.code === 'empty-domain'))
  for (const row of zeroSpirit.rows) {
    assert.equal(row.candidate.resources.spirit.max, 0)
    assert.equal(row.candidate.allocations.length, 1)
    assert.equal(row.candidate.allocations[0].group, 'warrior')
    assert.equal(row.candidate.allocations[0].count, 2)
  }

  // 2. Pinned Frost Mage (and separately Hound) + 2 free Warriors: every row includes both,
  // and impossible Spirit pin reports ONLY the user pin (never Warrior).
  const pinnedMage = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 100,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      required_groups: ['frost-mage'],
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage', 'sniper'].includes(s.id) }])),
    },
  })
  assert.ok(pinnedMage.rows.length > 0)
  for (const row of pinnedMage.rows) {
    assert.ok(row.candidate.allocations.some(a => a.group === 'frost-mage' && a.count >= 1))
    assert.ok(row.candidate.allocations.some(a => a.group === 'warrior' && a.count >= 2))
  }

  const pinnedHound = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 60,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      required_groups: ['hound'],
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, s.id === 'hound' ? { unlocked: true, summoned: true } : { summoned: ['warrior', 'sniper'].includes(s.id) }])),
    },
  })
  assert.ok(pinnedHound.rows.length > 0)
  for (const row of pinnedHound.rows) {
    assert.ok(row.candidate.allocations.some(a => a.group === 'hound' && a.count >= 1))
    assert.ok(row.candidate.allocations.some(a => a.group === 'warrior' && a.count >= 2))
  }

  const impossiblePin = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 10,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      required_groups: ['frost-mage'],
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage'].includes(s.id) }])),
    },
  })
  assert.equal(impossiblePin.rows.length, 0)
  assert.deepEqual(impossiblePin.snapshot.resources.requiredGroups, ['frost-mage'])
  const pinDiag = impossiblePin.diagnostics.find(d => d.code === 'pinned-spirit')
  assert.ok(pinDiag, 'Reports pinned-spirit diagnostic')
  assert.ok(!/Warrior/i.test(pinDiag.message), 'Never misreports free Warrior as a user-pinned group')

  // 3. Zero-presence Warriors (present: 0, acting: 0) remain forced and still supply +1 Undead Muster credit.
  const deadWarriors = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 100,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [
        s.id,
        s.id === 'warrior' ? { summoned: true, presence: { present: 0, acting: 0 } } : { summoned: s.id === 'frost-mage' },
      ])),
    },
  })
  assert.ok(deadWarriors.rows.length > 0)
  for (const row of deadWarriors.rows) {
    assert.ok(row.candidate.allocations.some(a => a.group === 'warrior' && a.count >= 2), 'Zero-presence free Warriors remain included')
  }
  assert.ok(deadWarriors.rows[0].candidate.scenario.revivingTypes.includes('warrior'), 'Zero-presence free Warriors supply Undead Muster credit')
})

test('exceptions: require_full_supports, disabled Warrior, Stoic/0 free Warriors, policy exclusion and Sandbox allow Warrior-free armies', () => {
  // 1. require_full_supports: true with tight support cap (2 gems, 2 sockets) can only fill ONE skill;
  // Frost Mage without Warriors must be generated and rank #1.
  const fullCap = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 150,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      require_full_supports: true,
      support_sockets: 2,
      max_support_gems: 2,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage'].includes(s.id) }])),
    },
  })
  assert.ok(fullCap.rows.length > 0, 'Full-support mode with tight max_support_gems ranks Warrior-free lineups')
  assert.ok(!fullCap.rows[0].candidate.allocations.some(a => a.group === 'warrior'), 'Frost Mage without Warriors ranks #1 when cap allows only one full support set')

  // Same with tight support_gems_by_level ({ 1: 2 }) and attributes ({ intelligence: 10, strength: 0, dexterity: 0 }).
  const fullInv = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 150,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      require_full_supports: true,
      support_sockets: 2,
      support_gems_by_level: { 1: 2 },
      attributes: { strength: 0, dexterity: 0, intelligence: 10 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage'].includes(s.id) }])),
    },
  })
  assert.ok(fullInv.rows.length > 0)
  assert.ok(fullInv.rows.some(row => !row.candidate.allocations.some(a => a.group === 'warrior')), 'Full-support mode with tight inventory and attributes generates Warrior-free lineups')

  // 2. Disabled Warrior (groups.warrior.summoned: false): no Warriors generated.
  const disabledWarrior = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 150,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'frost-mage' }])),
    },
  })
  assert.ok(disabledWarrior.rows.length > 0)
  assert.ok(disabledWarrior.rows.every(row => !row.candidate.allocations.some(a => a.group === 'warrior')))

  // 3. Stoic Sceptre / free_warriors_from_sceptre: 0: Warrior-free lineups generated normally.
  const stoic = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 100,
      free_warriors_from_sceptre: 0,
      discipline_level: 7,
      effective_level: 7,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage'].includes(s.id) }])),
    },
  })
  assert.ok(stoic.rows.some(row => !row.candidate.allocations.some(a => a.group === 'warrior')), 'Stoic Sceptre with 0 free Warriors still generates Warrior-free lineups')

  // 4. Direct searchRegularMinions policy excluding warrior via allowedGroups or allowedTypes.
  const { snapshot, assumptions } = prepareMinionComparison(defaultPublicJournal, research, {
    overrides: {
      spirit: 100,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage'].includes(s.id) }])),
    },
  })
  const byAllowedGroups = searchRegularMinions(snapshot, assumptions, { allowedGroups: ['frost-mage'], allowedSupports: [] })
  assert.ok(byAllowedGroups.candidates.some(c => c.allocations.length === 1 && c.allocations[0].group === 'frost-mage'))
  assert.ok(byAllowedGroups.candidates.every(c => !c.allocations.some(a => a.group === 'warrior')))

  const byAllowedTypes = searchRegularMinions(snapshot, assumptions, { allowedTypes: ['frost-mage'], allowedSupports: [] })
  assert.ok(byAllowedTypes.candidates.some(c => c.allocations.length === 1 && c.allocations[0].group === 'frost-mage'))
  assert.ok(byAllowedTypes.candidates.every(c => !c.allocations.some(a => a.group === 'warrior')))

  // 5. Direct evaluateMinionCandidate and evaluateMusterCandidate accept Warrior-free armies even when free Warriors are active.
  const evalRegular = evaluateMinionCandidate(snapshot, assumptions, [{ group: 'frost-mage', count: 2, supports: ['Cold Attunement'] }])
  assert.ok(evalRegular.candidate !== null && evalRegular.reasons.length === 0)
  const evalMuster = evaluateMusterCandidate(snapshot, assumptions, [{ group: 'frost-mage', count: 2, supports: ['Cold Attunement', 'Muster'] }])
  assert.ok(evalMuster.candidate !== null && evalMuster.reasons.length === 0)

  // 6. Target Life set (enemy_life !== undefined): extra Warrior damage shortens kill time and can lower Freeze-control score,
  // so free Warriors are NOT forced and higher-scoring Warrior-free lineups stay in exact rankings.
  const targetLifeResult = compareMinionOptions(defaultPublicJournal, research, {
    objective: 'dpsControl',
    metric: 'averageDps',
    overrides: {
      spirit: 120,
      max_support_gems: 0,
      free_warriors_from_sceptre: 2,
      effective_level: 9,
      target: { life: 100, freeze_threshold: 320 },
      combat: { pack_targets: 1 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'frost-mage'].includes(s.id) }])),
    },
  })
  const soloMageRow = targetLifeResult.rows.find(r => r.candidate.allocations.length === 1 && r.candidate.allocations[0].group === 'frost-mage' && r.candidate.allocations[0].count === 1)
  const magePlusWarriorsRow = targetLifeResult.rows.find(r => r.candidate.allocations.length === 2 && r.candidate.allocations.some(a => a.group === 'frost-mage' && a.count === 1) && r.candidate.allocations.some(a => a.group === 'warrior' && a.count === 2))
  assert.ok(soloMageRow, 'Target Life search keeps the higher-scoring Warrior-free 1 Frost Mage lineup')
  assert.ok(magePlusWarriorsRow, 'Target Life search still ranks 1 Frost Mage + 2 Warriors')
  const soloMageIndex = targetLifeResult.rows.indexOf(soloMageRow)
  const magePlusWarriorsIndex = targetLifeResult.rows.indexOf(magePlusWarriorsRow)
  assert.ok(soloMageRow.fitScore > magePlusWarriorsRow.fitScore, 'Solo 1 Frost Mage scores strictly higher than 1 Frost Mage + 2 Warriors under low Target Life')
  assert.ok(soloMageIndex < magePlusWarriorsIndex, 'Solo 1 Frost Mage ranks ahead of 1 Frost Mage + 2 Warriors')
  const sandboxSolo = compareCustomArmy(targetLifeResult, [{ group: 'frost-mage', count: 1, supports: [] }])
  assert.equal(sandboxSolo.matchedRank, soloMageIndex + 1, 'Sandbox solo 1 Frost Mage matches its exact ranked position')
})
