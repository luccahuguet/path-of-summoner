import assert from 'node:assert/strict'
import test from 'node:test'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  canonicalSkillGemsByLevel,
  candidateSkillInventoryUsage,
  defaultPublicJournal,
  effectiveLevelForSkillGem,
  formatSkillGemAssignments,
  formatSkillInventory,
  formatSkillInventoryUsage,
  matchSkillInventory,
  normalizeMinionPlanning,
  normalizeSkillGemsByLevel,
  skillGemBudgetSummary,
  skillInventoryTotal,
  usesUncutSkillGem,
} from './src/minion-planning.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { createMinionRankingSearch, evaluateMinionCandidate } from './src/minion-search.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { createTestJournal } from './test-fixtures.mjs'

const research = loadResolvedMinionCatalog()
const journal = createTestJournal()
const subsets = values => values.reduce((sets, value) => [...sets, ...sets.map(set => [...set, value])], [[]])

// Independent brute-force oracle: enumerates every subset of active groups, every valid 1-to-1
// assignment of owned Uncut Skill Gems (without any top-M pruning), every valid count vector,
// and every legal support loadout, evaluating each via evaluateMusterCandidate.
function bruteForceSkillGemOracle(b, r, overrides, activeIds, supportNames, metric = 'averageDps', includeSupportVariants = false) {
  const { snapshot, assumptions } = prepareMinionComparison(b, r, { metric, overrides })
  const inv = snapshot.resources.skillGemsByLevel
  const spirit = snapshot.resources.spirit.value
  const eligible = activeIds.map(id => snapshot.groups.find(g => g.id === id)).filter(g => g && g.eligible && g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true))
  const candidates = []
  const remaining = inv ? [...inv] : null

  const enumerateForAssigned = (assigned, idx, rows) => {
    if (idx === assigned.length) {
      if (!rows.length) return
      const evaluated = evaluateMusterCandidate(snapshot, assumptions, rows)
      if (evaluated.candidate) candidates.push(evaluated.candidate)
      return
    }
    const { group, skillGemLevel } = assigned[idx]
    const compat = supportNames.filter(name => {
      const s = snapshot.catalog.supports.find(sup => sup.name === name)
      return s && s.compatible_groups.includes(group.id)
    })
    const supportSets = subsets(compat).filter(set => {
      if (set.length > group.inputs.supportSockets.value) return false
      const sups = set.map(name => snapshot.catalog.supports.find(s => s.name === name))
      const fams = sups.map(s => s.family)
      if (new Set(fams).size !== fams.length) return false
      const ex = sups.map(s => s.model_exclusion_group).filter(v => v !== null)
      if (new Set(ex).size !== ex.length) return false
      return true
    })
    const minCount = Math.max(1, group.freeCount)
    for (let count = minCount; count <= group.skill.max_count; count++) {
      for (const supports of supportSets) {
        const alloc = skillGemLevel === undefined
          ? { group: group.id, count, supports }
          : { group: group.id, count, supports, skillGemLevel }
        const partial = evaluateMusterCandidate(snapshot, assumptions, [...rows, alloc])
        // Only continue if partial Spirit and constraints fit (ignoring requiredGroups until leaf).
        if (partial.reasons.some(reason => reason === 'Spirit budget' || reason === 'Skill gem inventory' || reason === 'Default Companion limit: one Companion')) continue
        enumerateForAssigned(assigned, idx + 1, [...rows, alloc])
      }
    }
  }

  const chooseGroupsAndLevels = (idx, assigned) => {
    if (idx === eligible.length) {
      enumerateForAssigned(assigned, 0, [])
      return
    }
    const group = eligible[idx]
    // Partial-support search without Target Life always includes active free sceptre Warriors (pos-p4iu).
    if (!(!snapshot.resources.requireFullSupports && assumptions.enemy_life === undefined && group.id === 'warrior' && group.grantAvailable && group.freeCount > 0 && group.freeCount <= group.skill.max_count)) {
      chooseGroupsAndLevels(idx + 1, assigned)
    }
    if (remaining !== null && group.usesSkillGem) {
      const minCut = group.skill.min_cut_level
      for (let lv = 1; lv <= 20; lv++) {
        if (lv < minCut || remaining[lv - 1] <= 0) continue
        remaining[lv - 1]--
        chooseGroupsAndLevels(idx + 1, [...assigned, { group, skillGemLevel: lv }])
        remaining[lv - 1]++
      }
    } else {
      chooseGroupsAndLevels(idx + 1, [...assigned, { group, skillGemLevel: undefined }])
    }
  }

  if (spirit !== null) chooseGroupsAndLevels(0, [])
  return {
    snapshot,
    assumptions,
    ranked: rankMinionCandidates(consume => candidates.forEach(consume), metric, includeSupportVariants, assumptions),
    candidates,
  }
}

test('usesUncutSkillGem classifies all 21 modeled 1.0.0 skills accurately and normalization validates 1..20 counts', () => {
  const uncutIds = research.planning_catalog.skills.filter(usesUncutSkillGem).map(s => s.id).sort()
  const nonUncutIds = research.planning_catalog.skills.filter(s => !usesUncutSkillGem(s)).map(s => s.id).sort()
  assert.deepEqual(nonUncutIds, ['hound', 'ravenous-swarm', 'rhoa-companion', 'warrior', 'wolf-pack'], 'Ravenous Swarm, Wolf Pack, Rhoa Companion (Spirit gems), Warrior (sceptre), and Hound (Ascendancy) stay outside Uncut Skill Gem matching')
  assert.deepEqual(uncutIds, [
    'arsonist', 'brute', 'cleric', 'faridun-impaler', 'forgotten-stag', 'frost-mage', 'frost-wraith', 'gargantuan-wasp',
    'lightning-wraith', 'plague-harvester', 'powered-zealot', 'reaver', 'sniper',
    'storm-mage', 'unearthed-runecaster', 'vaal-guard',
  ], 'All 7 skeletal Uncut Skill Gem skills + all 9 distinct Bind Spectre species consume Uncut Skill Gems')

  assert.equal(normalizeSkillGemsByLevel(undefined), null)
  assert.equal(normalizeSkillGemsByLevel({}), null)
  const lucca = normalizeSkillGemsByLevel({ 1: 1, 2: 1, 3: 1 })
  assert.equal(lucca.length, 20)
  assert.equal(skillInventoryTotal(lucca), 3)
  assert.equal(formatSkillInventory(lucca), 'Lv1 ×1 · Lv2 ×1 · Lv3 ×1 (3 total)')
  assert.deepEqual(canonicalSkillGemsByLevel({ 1: 1, 2: 0, 3: 1 }), { 1: 1, 3: 1 })
  assert.deepEqual(canonicalSkillGemsByLevel({ 1: 0, 2: 0 }), { 1: 0 })
  assert.equal(canonicalSkillGemsByLevel({}), undefined)

  for (const bad of [null, [], '1x1', { 0: 1 }, { 21: 1 }, { 1: -1 }, { 1: 1.5 }, { 1: '2' }, { 1: NaN }, { 1: Infinity }, { foo: 1 }]) {
    assert.throws(() => normalizeSkillGemsByLevel(bad), /Skill gems by level|Unsupported skill gems by level/)
  }

  // Hall's-condition exact matching: highest min_cut_level first to lowest available gem >= min_cut_level.
  assert.deepEqual(matchSkillInventory([1, 3], lucca), [1, 3])
  assert.deepEqual(matchSkillInventory([3, 1], lucca), [3, 1])
  assert.equal(matchSkillInventory([3, 3], lucca), null, 'Only one Lv3+ gem cannot cover two Lv3 skills')
  assert.deepEqual(matchSkillInventory([7, 7], normalizeSkillGemsByLevel({ 7: 2 })), [7, 7])
  assert.equal(matchSkillInventory([7, 7], normalizeSkillGemsByLevel({ 7: 1, 5: 3 })), null)
})

test('Lucca case (Lv 1 x 1, Lv 2 x 1, Lv 3 x 1) matches brute-force oracle across Spirit budgets, metrics and free Warriors', () => {
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Meat Shield I', 'Muster'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 3
  const b = structuredClone(journal)
  b.reservation.bones_of_ullr_efficiency_percent = 0
  const activeIds = ['sniper', 'arsonist', 'warrior']
  const groups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: activeIds.includes(s.id) }]))

  for (const spirit of [100, 145]) {
    for (const freeWarriors of [0, 2]) {
      for (const metric of ['averageDps', 'singleTarget', 'multipleMobs']) {
        const overrides = {
          spirit,
          free_warriors_from_sceptre: freeWarriors,
          effective_level: 7,
          warrior_follows_common_level: false,
          bones_of_ullr_efficiency_percent: 0,
          skill_gems_by_level: { 1: 1, 2: 1, 3: 1 },
          groups: { ...groups, warrior: { summoned: freeWarriors > 0, effective_level: 3 } },
        }
        const expected = bruteForceSkillGemOracle(b, r, overrides, activeIds, ['Cold Attunement', 'Meat Shield I', 'Muster'], metric, false)
        const actual = compareMinionOptions(b, r, { metric, overrides })
        const label = `Lucca spirit=${spirit} fw=${freeWarriors} metric=${metric}`
        assert.deepEqual(actual.reference, expected.ranked.reference, label)
        assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.ranked.rows.map(row => row.candidate.id), label)
        for (const [i, row] of actual.rows.entries()) {
          assert.equal(row.fitScore, expected.ranked.rows[i].fitScore, `${label} #${i + 1}`)
          const usage = candidateSkillInventoryUsage(actual.snapshot, row.candidate.allocations)
          assert.ok(usage, `${label} #${i + 1} has valid skill inventory usage`)
          assert.ok(usage.totalUsed <= 3)
        }
      }
    }
  }

  // Directly verify Lucca's Spirit + DPS trade-offs at Spirit 100 and Spirit 120 without Warriors:
  const soloGroups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' || s.id === 'arsonist' }]))
  const at100 = compareMinionOptions(b, r, {
    overrides: { spirit: 100, free_warriors_from_sceptre: 0, bones_of_ullr_efficiency_percent: 0, skill_gems_by_level: { 1: 1, 2: 1, 3: 1 }, groups: soloGroups },
  })
  const twoSnipers = at100.rows.find(row => row.candidate.allocations.length === 1 && row.candidate.allocations[0].group === 'sniper' && row.candidate.allocations[0].count === 2)
  assert.ok(twoSnipers, '2 Snipers fit in 100 Spirit because solo Sniper takes the Lv 3 gem (50 Spirit each instead of 65 or 90)')
  assert.equal(twoSnipers.candidate.allocations[0].skillGemLevel, 3)
  assert.equal(twoSnipers.candidate.units[0].effective_level, 3)
  assert.equal(twoSnipers.candidate.resources.spirit.max, 100)

  // At Spirit 120: Arsonist (Lv 3 = 50 Spirit) + Sniper (Lv 2 = 65 Spirit) = 115 Spirit fits, whereas Sniper at Lv 1 (90 Spirit) would cost 140 Spirit and fail!
  const at120 = compareMinionOptions(b, r, {
    overrides: { spirit: 120, free_warriors_from_sceptre: 0, bones_of_ullr_efficiency_percent: 0, skill_gems_by_level: { 1: 1, 2: 1, 3: 1 }, groups: soloGroups },
  })
  const combo = at120.rows.find(row => row.candidate.allocations.some(a => a.group === 'sniper') && row.candidate.allocations.some(a => a.group === 'arsonist'))
  assert.ok(combo, 'Arsonist (Lv 3 = 50 Spirit) + Sniper (Lv 2 = 65 Spirit) fits in 120 Spirit')
  assert.equal(combo.candidate.allocations.find(a => a.group === 'arsonist').skillGemLevel, 3)
  assert.equal(combo.candidate.allocations.find(a => a.group === 'sniper').skillGemLevel, 2)
  assert.equal(combo.candidate.resources.spirit.max, 115)
  const comboUsage = candidateSkillInventoryUsage(at120.snapshot, combo.candidate.allocations)
  assert.equal(formatSkillInventoryUsage(comboUsage), 'Lv1 0/1 · Lv2 1/1 · Lv3 1/1')
  assert.equal(formatSkillGemAssignments(comboUsage), 'Skeletal Arsonist (Lv3 gem), Skeletal Sniper (Lv2 gem)')
})

test('non-greedy Spirit-vs-DPS gem assignment (Lv 1 x 1, Lv 3 x 1, Lv 5 x 1) matches brute-force oracle', () => {
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Meat Shield I', 'Muster'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 2
  const b = structuredClone(journal)
  b.reservation.bones_of_ullr_efficiency_percent = 0
  // Sniper: Lv3=50, Lv5=37. Arsonist: Lv3=50, Lv5=47. Frost Mage: Lv5=49.
  // With { 1: 1, 3: 1, 5: 1 } and Spirit 85: Sniper(Lv5=37) + Arsonist(Lv3=50) = 87 (infeasible!),
  // while Sniper(Lv3=50) + Frost Mage(Lv5=49) = 99 (infeasible!), etc.
  // With Spirit 87: Sniper(Lv5=37) + Arsonist(Lv3=50) = 87 FITS, whereas Arsonist(Lv5=47) + Sniper(Lv3=50) = 97 FAILS!
  const activeIds = ['sniper', 'arsonist', 'frost-mage']
  const groups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: activeIds.includes(s.id) }]))

  for (const spirit of [87, 97, 100]) {
    const overrides = {
      spirit,
      free_warriors_from_sceptre: 0,
      bones_of_ullr_efficiency_percent: 0,
      skill_gems_by_level: { 1: 1, 3: 1, 5: 1 },
      groups,
    }
    const expected = bruteForceSkillGemOracle(b, r, overrides, activeIds, ['Cold Attunement', 'Meat Shield I', 'Muster'], 'averageDps', false)
    const actual = compareMinionOptions(b, r, { overrides })
    assert.deepEqual(actual.reference, expected.ranked.reference, `spirit=${spirit}`)
    assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.ranked.rows.map(row => row.candidate.id), `spirit=${spirit}`)
  }

  // At Spirit 87 with Sniper + Arsonist pinned: ONLY Sniper -> Lv 5 (37) + Arsonist -> Lv 3 (50) = 87 fits!
  const pinned87 = compareMinionOptions(b, r, {
    overrides: {
      spirit: 87,
      free_warriors_from_sceptre: 0,
      bones_of_ullr_efficiency_percent: 0,
      skill_gems_by_level: { 1: 1, 3: 1, 5: 1 },
      required_groups: ['sniper', 'arsonist'],
      groups,
    },
  })
  assert.ok(pinned87.rows.length > 0, 'Exact assignment finds Sniper Lv 5 (37) + Arsonist Lv 3 (50) = 87 Spirit')
  const top = pinned87.rows[0].candidate
  assert.equal(top.allocations.find(a => a.group === 'sniper').skillGemLevel, 5)
  assert.equal(top.allocations.find(a => a.group === 'arsonist').skillGemLevel, 3)
  assert.equal(top.resources.spirit.max, 87)
})

test('custom per-skill levels, + Minion skill levels bonus, Lv 21-40 scaling, clamping at Lv 40, and enemy_life match brute-force oracle', () => {
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Meat Shield I', 'Muster'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 2
  const b = structuredClone(journal)
  b.reservation.bones_of_ullr_efficiency_percent = 0
  const activeIds = ['sniper', 'arsonist']
  const groups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: activeIds.includes(s.id) }]))

  // Custom level on Sniper (Lv 6) + auto Arsonist with { 1: 1, 3: 1, 5: 1 } and +1 bonus:
  // Sniper keeps custom effective level 6 while consuming its lowest matching gem (Lv 1),
  // freeing Lv 5 for Arsonist (effective level 5 + 1 = 6)!
  const customOverrides = {
    spirit: 100,
    free_warriors_from_sceptre: 0,
    bones_of_ullr_efficiency_percent: 0,
    gem_level_bonus: 1,
    skill_gems_by_level: { 1: 1, 3: 1, 5: 1 },
    required_groups: ['sniper', 'arsonist'],
    groups: { ...groups, sniper: { summoned: true, effective_level: 6 } },
  }
  const expectedCustom = bruteForceSkillGemOracle(b, r, customOverrides, activeIds, ['Cold Attunement', 'Meat Shield I', 'Muster'], 'averageDps', false)
  const actualCustom = compareMinionOptions(b, r, { overrides: customOverrides })
  assert.deepEqual(actualCustom.reference, expectedCustom.ranked.reference)
  assert.deepEqual(actualCustom.rows.map(row => row.candidate.id), expectedCustom.ranked.rows.map(row => row.candidate.id))
  const topCustom = actualCustom.rows[0].candidate
  assert.equal(topCustom.units.find(u => u.name === 'Skeletal Sniper').effective_level, 6, 'Custom level takes precedence')
  assert.equal(topCustom.allocations.find(a => a.group === 'sniper').skillGemLevel, 1, 'Custom Sniper takes lowest eligible gem to preserve Lv 5')
  assert.equal(topCustom.allocations.find(a => a.group === 'arsonist').skillGemLevel, 5)
  assert.equal(topCustom.units.find(u => u.name === 'Skeletal Arsonist').effective_level, 6, 'Arsonist gets Lv 5 gem + 1 bonus = Lv 6')

  // Custom-before-auto alphabetical order with higher unlock level (regression for top-M custom gem accounting):
  // Frost Mage (id 'frost-mage' < 'sniper', min_cut_level 5) with custom Lv 10 + auto Sniper with { 1: 1, 5: 1 } and { 4: 1, 20: 1 },
  // and Brute (id 'brute' < 'sniper', min_cut_level 13) with custom Lv 15 + auto Sniper with { 1: 1, 13: 1 }.
  for (const [customId, customLv, inv, expectedCustomGem, expectedAutoGem] of [
    ['frost-mage', 10, { 1: 1, 5: 1 }, 5, 1],
    ['frost-mage', 10, { 4: 1, 20: 1 }, 20, 4],
    ['brute', 15, { 1: 1, 13: 1 }, 13, 1],
  ]) {
    const pairIds = [customId, 'sniper']
    const pairGroups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: pairIds.includes(s.id) }]))
    for (const pinned of [true, false]) {
      const overrides = {
        spirit: 250,
        free_warriors_from_sceptre: 0,
        bones_of_ullr_efficiency_percent: 0,
        skill_gems_by_level: inv,
        ...(pinned ? { required_groups: pairIds } : {}),
        groups: { ...pairGroups, [customId]: { summoned: true, effective_level: customLv } },
      }
      const expected = bruteForceSkillGemOracle(b, r, overrides, pairIds, ['Cold Attunement', 'Meat Shield I', 'Muster'], 'averageDps', false)
      const actual = compareMinionOptions(b, r, { overrides })
      const label = `custom-before-auto ${customId} inv=${JSON.stringify(inv)} pinned=${pinned}`
      assert.ok(actual.rows.length > 0, `${label} finds feasible lineups`)
      assert.deepEqual(actual.reference, expected.ranked.reference, label)
      assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.ranked.rows.map(row => row.candidate.id), label)
      if (pinned) {
        const top = actual.rows[0].candidate
        assert.equal(top.allocations.find(a => a.group === customId).skillGemLevel, expectedCustomGem, `${label} custom gem`)
        assert.equal(top.allocations.find(a => a.group === 'sniper').skillGemLevel, expectedAutoGem, `${label} auto gem`)
      } else {
        assert.ok(actual.rows.some(row => row.candidate.allocations.some(a => a.group === customId) && row.candidate.allocations.some(a => a.group === 'sniper')), `${label} includes mixed lineup`)
      }
    }
  }

  // + Minion skill levels scales above Lv 20 (19 + 3 = 22, 20 + 3 = 23) and clamps at Lv 40:
  const boostedOverrides = {
    spirit: 100,
    free_warriors_from_sceptre: 0,
    bones_of_ullr_efficiency_percent: 0,
    effective_level: 19,
    gem_level_bonus: 3,
    skill_gems_by_level: { 19: 1, 20: 1 },
    groups,
  }
  const boosted = compareMinionOptions(b, r, { overrides: boostedOverrides })
  assert.ok(boosted.rows.length > 0, 'Boosted Lv 19/20 gems scale to effective Lv 22/23')
  for (const row of boosted.rows) {
    for (let i = 0; i < row.candidate.units.length; i++) {
      assert.equal(row.candidate.units[i].effective_level, row.candidate.allocations[i].skillGemLevel + 3)
    }
  }
  assert.equal(effectiveLevelForSkillGem(boosted.snapshot.groups.find(g => g.id === 'sniper'), 19, 3), 22)
  assert.equal(effectiveLevelForSkillGem(boosted.snapshot.groups.find(g => g.id === 'sniper'), 20, 6), 26)
  assert.equal(effectiveLevelForSkillGem(boosted.snapshot.groups.find(g => g.id === 'sniper'), 20, 25), 45)

  const overCapOverrides = {
    ...boostedOverrides,
    gem_level_bonus: 25,
  }
  const overCap = compareMinionOptions(b, r, { overrides: overCapOverrides })
  assert.equal(overCap.rows.length, 0, 'Owned gems exceeding Lv 40 with bonus are excluded with diagnostics rather than silently clamped to Lv 40')
  assert.ok(overCap.snapshot.groups.find(g => g.id === 'sniper').missing.includes('supported effective level 1–40'))

  // enemy_life disables top-M shortcut and still matches brute-force oracle identically:
  const lifeOverrides = {
    spirit: 120,
    free_warriors_from_sceptre: 0,
    bones_of_ullr_efficiency_percent: 0,
    skill_gems_by_level: { 1: 1, 2: 1, 3: 1 },
    target: { life: 200, freeze_threshold: 500 },
    groups,
  }
  const expectedLife = bruteForceSkillGemOracle(b, r, lifeOverrides, activeIds, ['Cold Attunement', 'Meat Shield I', 'Muster'], 'averageDps', false)
  const actualLife = compareMinionOptions(b, r, { overrides: lifeOverrides })
  assert.deepEqual(actualLife.reference, expectedLife.ranked.reference)
  assert.deepEqual(actualLife.rows.map(row => row.candidate.id), expectedLife.ranked.rows.map(row => row.candidate.id))
})

test('per-species Bind Spectre consumption: 2 distinct Spectre species require 2 separate Lv 7+ gems', () => {
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Meat Shield I', 'Muster'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 2
  const b = structuredClone(journal)
  b.reservation.bones_of_ullr_efficiency_percent = 0
  const activeIds = ['frost-wraith', 'lightning-wraith', 'sniper']
  const groups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: activeIds.includes(s.id) }]))

  // Only 1 Lv 7 gem (+ 1 Lv 3 gem): can run Frost Wraith OR Lightning Wraith, NEVER both!
  const oneSpectreGem = compareMinionOptions(b, r, {
    overrides: { spirit: 200, free_warriors_from_sceptre: 0, bones_of_ullr_efficiency_percent: 0, skill_gems_by_level: { 3: 1, 7: 1 }, groups },
  })
  assert.ok(oneSpectreGem.rows.length > 0)
  for (const row of oneSpectreGem.rows) {
    const spectreCount = row.candidate.allocations.filter(a => a.group === 'frost-wraith' || a.group === 'lightning-wraith').length
    assert.ok(spectreCount <= 1, '1 Lv 7 gem allows at most 1 distinct Bind Spectre species')
  }
  const oracleOne = bruteForceSkillGemOracle(b, r, { spirit: 200, free_warriors_from_sceptre: 0, bones_of_ullr_efficiency_percent: 0, skill_gems_by_level: { 3: 1, 7: 1 }, groups }, activeIds, ['Cold Attunement', 'Meat Shield I', 'Muster'])
  assert.deepEqual(oneSpectreGem.rows.map(row => row.candidate.id), oracleOne.ranked.rows.map(row => row.candidate.id))

  // 2 Lv 7 gems: BOTH Frost Wraith AND Lightning Wraith can run together!
  const twoSpectreGems = compareMinionOptions(b, r, {
    overrides: { spirit: 200, free_warriors_from_sceptre: 0, bones_of_ullr_efficiency_percent: 0, skill_gems_by_level: { 7: 2 }, required_groups: ['frost-wraith', 'lightning-wraith'], groups },
  })
  assert.ok(twoSpectreGems.rows.length > 0, '2 Lv 7 gems allow running two distinct Bind Spectre species simultaneously')
  const topDual = twoSpectreGems.rows[0].candidate
  assert.equal(topDual.allocations.find(a => a.group === 'frost-wraith').skillGemLevel, 7)
  assert.equal(topDual.allocations.find(a => a.group === 'lightning-wraith').skillGemLevel, 7)
  const dualUsage = candidateSkillInventoryUsage(twoSpectreGems.snapshot, topDual.allocations)
  assert.equal(dualUsage.totalUsed, 2)
  assert.equal(dualUsage.totalOwned, 2)
})

test('Wolf Pack, Rhoa Companion, Skeletal Warrior, and Infernal Hound do not consume Uncut Skill Gems', () => {
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Meat Shield I', 'Loyalty'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 3
  const b = structuredClone(journal)
  b.reservation.bones_of_ullr_efficiency_percent = 0

  // 0 Uncut Skill Gems owned ({ 1: 0 }), common Gem level 14: Warrior, Hound, Wolf Pack, and Rhoa Companion remain available and consume 0 skill gems!
  const nonUncutOnly = compareMinionOptions(b, r, {
    overrides: {
      spirit: 120,
      effective_level: 14,
      free_warriors_from_sceptre: 2,
      warrior_follows_common_level: true,
      bones_of_ullr_efficiency_percent: 0,
      skill_gems_by_level: { 1: 0 },
      groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: ['warrior', 'hound', 'wolf-pack', 'rhoa-companion', 'sniper'].includes(s.id) }])),
    },
  })
  assert.equal(nonUncutOnly.snapshot.groups.find(g => g.id === 'sniper').eligible, false, 'Sniper is gated when 0 Uncut Skill Gems are owned')
  for (const id of ['warrior', 'hound', 'wolf-pack', 'rhoa-companion']) {
    assert.equal(nonUncutOnly.snapshot.groups.find(g => g.id === id).eligible, true, `${id} remains eligible without Uncut Skill Gems`)
  }
  assert.ok(nonUncutOnly.rows.length > 0, 'Granted and Uncut Spirit Gem minions still rank with 0 Uncut Skill Gems')
  for (const row of nonUncutOnly.rows) {
    assert.ok(row.candidate.allocations.every(a => a.skillGemLevel === undefined), 'Non-Uncut skills never get a skillGemLevel')
    const usage = candidateSkillInventoryUsage(nonUncutOnly.snapshot, row.candidate.allocations)
    assert.equal(usage.totalUsed, 0)
    assert.equal(usage.totalOwned, 0)
  }

  // With 1 Lv 1 Uncut Skill Gem + common level 14: Sniper consumes the Lv 1 gem while Warrior, Hound, and Wolf Pack consume 0!
  const mixed = compareMinionOptions(b, r, {
    overrides: {
      spirit: 160,
      effective_level: 14,
      free_warriors_from_sceptre: 2,
      warrior_follows_common_level: true,
      bones_of_ullr_efficiency_percent: 0,
      skill_gems_by_level: { 1: 1 },
      required_groups: ['sniper', 'warrior', 'hound', 'wolf-pack'],
      groups: Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: ['sniper', 'warrior', 'hound', 'wolf-pack'].includes(s.id) }])),
    },
  })
  assert.ok(mixed.rows.length > 0, '1 Lv 1 Uncut Skill Gem suffices for Sniper + Warrior + Hound + Wolf Pack')
  const topMixed = mixed.rows[0].candidate
  assert.equal(topMixed.allocations.find(a => a.group === 'sniper').skillGemLevel, 1)
  assert.equal(topMixed.allocations.find(a => a.group === 'warrior').skillGemLevel, undefined)
  assert.equal(topMixed.allocations.find(a => a.group === 'hound').skillGemLevel, undefined)
  assert.equal(topMixed.allocations.find(a => a.group === 'wolf-pack').skillGemLevel, undefined)
  assert.equal(topMixed.units.find(u => u.name === 'Wolf Pack').effective_level, 14, 'Wolf Pack keeps common Gem level')
  assert.equal(topMixed.units.find(u => u.name === 'Skeletal Warrior').effective_level, 14, 'Warrior keeps its normal level rule')
  assert.equal(candidateSkillInventoryUsage(mixed.snapshot, topMixed.allocations).totalUsed, 1)
})

test('blank skill_gems_by_level (undefined or {}) produces byte-identical results to today', () => {
  const baseOverrides = {
    spirit: 100,
    effective_level: 7,
    free_warriors_from_sceptre: 2,
    warrior_follows_common_level: true,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['sniper', 'arsonist', 'warrior'].includes(s.id) }])),
  }
  const withoutField = compareMinionOptions(defaultPublicJournal, research, { overrides: baseOverrides })
  const withEmpty = compareMinionOptions(defaultPublicJournal, research, { overrides: { ...baseOverrides, skill_gems_by_level: {} } })
  const stripTiming = result => ({
    reference: result.reference,
    rows: result.rows.map(row => ({
      fitScore: row.fitScore,
      protectionScore: row.protectionScore,
      candidate: row.candidate,
    })),
  })
  assert.equal(JSON.stringify(stripTiming(withEmpty)), JSON.stringify(stripTiming(withoutField)))
  assert.equal(withoutField.snapshot.resources.skillGemsByLevel, null)
  assert.equal(withEmpty.snapshot.resources.skillGemsByLevel, null)
  assert.equal(skillGemBudgetSummary(withoutField.snapshot), null)
  for (const row of withoutField.rows) {
    for (const alloc of row.candidate.allocations) {
      assert.deepEqual(Object.keys(alloc).sort(), ['count', 'group', 'supports'], 'Blank inventory never adds skillGemLevel key')
    }
  }
})

test('impossible skill_gems_by_level constraints return zero armies with explicit structured explanations', () => {
  // 1. Two pinned Uncut Skill Gem skills with only 1 gem owned:
  const tooFewPins = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 200, skill_gems_by_level: { 3: 1 }, required_groups: ['sniper', 'arsonist'] },
  })
  assert.equal(tooFewPins.rows.length, 0)
  assert.ok(tooFewPins.diagnostics.some(d => d.scope === 'pins' && d.code === 'pinned-skill-gems' && /Skeletal Arsonist.*Skeletal Sniper|Skeletal Sniper.*Skeletal Arsonist/.test(d.message)))

  // 2. Two pinned Bind Spectre species with only 1 Lv 7 gem:
  const twoPinnedSpectres = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 200, skill_gems_by_level: { 7: 1 }, required_groups: ['frost-wraith', 'lightning-wraith'] },
  })
  assert.equal(twoPinnedSpectres.rows.length, 0)
  assert.ok(twoPinnedSpectres.diagnostics.some(d => d.scope === 'pins' && d.code === 'pinned-skill-gems'))

  // 3. Pinned skill requires higher level than highest owned gem:
  const levelTooLow = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 200, skill_gems_by_level: { 3: 2 }, required_groups: ['frost-mage'] },
  })
  assert.equal(levelTooLow.rows.length, 0)
  assert.ok(levelTooLow.diagnostics.some(d => d.scope === 'pins' && d.code === 'pinned-unavailable' && /owned skill gem of level 5\+/.test(d.message)))

  // 4. Pinned skills fit gem inventory individually & together, but combined Spirit exceeds budget under owned gem levels:
  // { 1: 1, 3: 1 } without Minion Mastery: Arsonist MUST take Lv 3 (50 Spirit), Sniper MUST take Lv 1 (90 Spirit) => minimum 140 Spirit > 130 Spirit!
  const pinnedSpiritFail = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 130, free_warriors_from_sceptre: 0, bones_of_ullr_efficiency_percent: 0, skill_gems_by_level: { 1: 1, 3: 1 }, required_groups: ['sniper', 'arsonist'], excluded_supports: ['Minion Mastery'] },
  })
  assert.equal(pinnedSpiritFail.rows.length, 0)
  assert.ok(pinnedSpiritFail.diagnostics.some(d => d.scope === 'pins' && d.code === 'pinned-spirit' && /at least 140 Spirit/.test(d.message)))
  // Even WITH Minion Mastery (Sniper Lv 1->2 = 65 Spirit, Arsonist Lv 3->4 = 47 Spirit => 112 Spirit), spirit 90 still fails with exact 112 Spirit diagnostic:
  const pinnedSpiritFailMastery = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 90, free_warriors_from_sceptre: 0, bones_of_ullr_efficiency_percent: 0, skill_gems_by_level: { 1: 1, 3: 1 }, required_groups: ['sniper', 'arsonist'] },
  })
  assert.equal(pinnedSpiritFailMastery.rows.length, 0)
  assert.ok(pinnedSpiritFailMastery.diagnostics.some(d => d.scope === 'pins' && d.code === 'pinned-spirit' && /at least 112 Spirit/.test(d.message)))

  // 5. Zero owned gems with non-Uncut skills disabled:
  const zeroGems = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 100,
      skill_gems_by_level: { 1: 0 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' }])),
    },
  })
  assert.equal(zeroGems.rows.length, 0)
  assert.ok(zeroGems.diagnostics.some(d => d.code === 'insufficient-skill-gems'))

  // None of the diagnostic messages contain semicolons:
  for (const res of [tooFewPins, twoPinnedSpectres, levelTooLow, pinnedSpiritFail, zeroGems]) {
    for (const d of res.diagnostics) assert.doesNotMatch(d.message, /;/)
  }
})

test('Custom Army Sandbox resolves optimal skill gem assignments and explains inventory violations', () => {
  const result = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 120,
      free_warriors_from_sceptre: 0,
      bones_of_ullr_efficiency_percent: 0,
      skill_gems_by_level: { 1: 1, 2: 1, 3: 1 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' || s.id === 'arsonist' }])),
    },
  })
  // Omitted skillGemLevel resolves to Arsonist Lv 3 (50) + Sniper Lv 2 (65) = 115 Spirit:
  const feasible = compareCustomArmy(result, [
    { group: 'arsonist', count: 1, supports: [] },
    { group: 'sniper', count: 1, supports: [] },
  ])
  assert.equal(feasible.status, 'feasible')
  assert.equal(feasible.candidate.allocations.find(a => a.group === 'arsonist').skillGemLevel, 3)
  assert.equal(feasible.candidate.allocations.find(a => a.group === 'sniper').skillGemLevel, 2)
  assert.equal(feasible.candidate.resources.spirit.max, 115)

  // With only 1 Lv 7 gem, trying two Spectre species in sandbox explains the inventory failure:
  const spectreResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 200,
      free_warriors_from_sceptre: 0,
      bones_of_ullr_efficiency_percent: 0,
      skill_gems_by_level: { 7: 1 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'frost-wraith' || s.id === 'lightning-wraith' }])),
    },
  })
  const infeasible = compareCustomArmy(spectreResult, [
    { group: 'frost-wraith', count: 1, supports: [] },
    { group: 'lightning-wraith', count: 1, supports: [] },
  ])
  assert.equal(infeasible.status, 'infeasible')
  assert.ok(infeasible.reasons.includes('Skill gem inventory'))
  assert.ok(infeasible.messages.some(m => /Skill gems exceed owned inventory/.test(m)))
  assert.equal(infeasible.preview, null, 'Skill gem inventory failure hides unranked preview instead of fabricating gem levels')

  // Infeasible Spirit budget preview uses minimum-Spirit real 1-to-1 gem assignment, never contradicting its own reason:
  // Sniper (Lv 2=65, Lv 3=50) + Arsonist (Lv 3=50, Lv 2 unavailable) with { 2: 1, 3: 1 } costs 115 Spirit;
  // at Spirit 105, pricing both at Lv 3 would falsely show 100/105 (5 spare), while real matching shows 115/105 (10 over).
  const tightSpiritResult = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 105,
      free_warriors_from_sceptre: 0,
      bones_of_ullr_efficiency_percent: 0,
      skill_gems_by_level: { 2: 1, 3: 1 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'sniper' || s.id === 'arsonist' }])),
    },
  })
  const overBudget = compareCustomArmy(tightSpiritResult, [
    { group: 'arsonist', count: 1, supports: [] },
    { group: 'sniper', count: 1, supports: [] },
  ])
  assert.equal(overBudget.status, 'infeasible')
  assert.ok(overBudget.reasons.includes('Spirit budget'))
  assert.ok(overBudget.preview, 'Feasible gem matching with over-budget Spirit keeps preview')
  assert.equal(overBudget.preview.spirit.max, 115, 'Preview prices real 1-to-1 assignment (Arsonist Lv3=50 + Sniper Lv2=65 = 115)')
  assert.equal(overBudget.preview.spirit.remaining, -10, 'Preview shows 10 over budget, consistent with Spirit budget failure')
})

test('large skill gem inventory (Lv 1..20 x 5 each) and full default pool with realistic inventory run fast', () => {
  const fullInv = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, 5]))
  const activeGroups = Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ['sniper', 'arsonist', 'frost-mage', 'reaver'].includes(s.id) }]))
  const started = performance.now()
  const withFullInv = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 120, free_warriors_from_sceptre: 0, effective_level: 20, skill_gems_by_level: fullInv, groups: activeGroups },
  })
  const elapsed = performance.now() - started
  assert.ok(elapsed < 5000, `Large inventory search completed quickly (${Math.round(elapsed)} ms)`)
  const plainLv20 = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 120, free_warriors_from_sceptre: 0, effective_level: 20, groups: activeGroups },
  })
  assert.deepEqual(withFullInv.reference, plainLv20.reference)
  assert.deepEqual(withFullInv.rows.map(r => r.candidate.id), plainLv20.rows.map(r => r.candidate.id))

  // Full default pool at Spirit 300 with realistic mixed inventory stays interactive:
  const realisticStarted = performance.now()
  const realistic = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 300, skill_gems_by_level: { 3: 2, 7: 2, 10: 1, 13: 1, 15: 1 } },
  })
  const realisticMs = performance.now() - realisticStarted
  assert.ok(realistic.rows.length > 0)
  assert.ok(realisticMs < 6000, `Full default pool realistic inventory stayed fast (${Math.round(realisticMs)} ms)`)
})

test('share URL skinv encodes, decodes, round-trips cleanly and rejects invalid params', () => {
  const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  const luccaOverrides = { ...publicDefaultInputs, skill_gems_by_level: { 1: 1, 2: 1, 3: 1 } }
  const query = encodeShareUrl({ ...base, overrides: luccaOverrides })
  assert.equal(query, '?v=4&skinv=1x1,2x1,3x1')
  const decoded = decodeShareUrl(query, research)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides, canonicalShareOverrides(luccaOverrides))
  assert.equal(encodeShareUrl(decoded.state), query)

  // Blank/empty omits skinv; zero entries dropped when positive entries exist; all-zero canonicalizes to 1x0:
  assert.equal(encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, skill_gems_by_level: {} } }), '')
  assert.equal(encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, skill_gems_by_level: { 1: 0, 3: 2, 7: 1 } } }), '?v=4&skinv=3x2,7x1')
  const zeroQuery = encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, skill_gems_by_level: { 5: 0 } } })
  assert.equal(zeroQuery, '?v=4&skinv=1x0')
  assert.deepEqual(decodeShareUrl(zeroQuery, research).state.overrides.skill_gems_by_level, { 1: 0 })

  // Invalid skinv values rejected cleanly with plain sentence and zero semicolons:
  for (const bad of [
    '?v=1&skinv=',
    '?v=1&skinv=0x1',
    '?v=1&skinv=21x1',
    '?v=1&skinv=1x-1',
    '?v=1&skinv=1x1.5',
    '?v=1&skinv=1x1,1x2',
    '?v=1&skinv=1:1',
    '?v=1&skinv=6:inf',
    '?v=1&skinv=6xInfinity',
    '?v=1&skinv=6xunlimited',
    '?v=1&skinv=6xINF',
    '?v=1&skinv=6xinf,6x1',
    '?v=1&skinv=abc',
  ]) {
    const res = decodeShareUrl(bad, research)
    assert.equal(res.hasParams, true, bad)
    assert.equal(res.state, undefined, bad)
    assert.equal(typeof res.error, 'string', bad)
    assert.doesNotMatch(res.error, /;/, bad)
  }

  // Unlimited skill_gems_by_level encodes as inf in skinv and round-trips cleanly:
  const mixedOverrides = { ...publicDefaultInputs, skill_gems_by_level: { 6: 'unlimited', 10: 1 } }
  const mixedQuery = encodeShareUrl({ ...base, overrides: mixedOverrides })
  assert.equal(mixedQuery, '?v=4&skinv=6xinf,10x1')
  const decodedMixed = decodeShareUrl(mixedQuery, research)
  assert.equal(decodedMixed.error, undefined)
  assert.deepEqual(decodedMixed.state.overrides, canonicalShareOverrides(mixedOverrides))
  assert.equal(encodeShareUrl(decodedMixed.state), mixedQuery)
  assert.equal(encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, skill_gems_by_level: { 1: 0, 6: 'unlimited', 10: 1 } } }), '?v=4&skinv=6xinf,10x1')
  assert.equal(encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, skill_gems_by_level: { 20: 'unlimited' } } }), '?v=4&skinv=20xinf')
})

test('skill_gems_by_level unlimited per level: normalization, matching, YAML/JSON round-trip, and formatting', () => {
  const mixed = normalizeSkillGemsByLevel({ 6: 'unlimited', 10: 1 })
  assert.equal(mixed.length, 20)
  assert.equal(mixed[5], Infinity)
  assert.equal(mixed[9], 1)
  assert.equal(skillInventoryTotal(mixed), Infinity)
  assert.equal(formatSkillInventory(mixed), 'Lv6 unlimited · Lv10 ×1')
  assert.deepEqual(canonicalSkillGemsByLevel({ 1: 0, 6: 'unlimited', 10: 1 }), { 6: 'unlimited', 10: 1 })

  // Reject invalid unlimited-like strings or non-finite values in overrides.
  for (const bad of [{ 6: 'UNLIMITED' }, { 6: 'inf' }, { 6: Infinity }, { 6: -Infinity }, { 6: 'Unlimited' }]) {
    assert.throws(() => normalizeSkillGemsByLevel(bad), /Skill gems by level/)
  }

  // Exact Hall matching isolates higher finite levels from lower unlimited levels.
  assert.deepEqual(matchSkillInventory([1, 3, 5, 7], mixed), [6, 6, 6, 10])
  assert.equal(matchSkillInventory([7, 7], mixed), null, 'Two Lv7+ skills cannot share a single finite Lv10 gem even with unlimited Lv6')
  assert.deepEqual(matchSkillInventory([1, 3, 5], mixed), [6, 6, 6], 'Unlimited Lv6 covers any number of Lv1-6 skills without touching Lv10')

  // YAML and JSON round-trip cleanly.
  const yamlText = stringifyYaml({ spirit: 200, skill_gems_by_level: { 6: 'unlimited', 10: 1 } })
  const parsedYaml = parseYaml(yamlText)
  assert.deepEqual(normalizeSkillGemsByLevel(parsedYaml.skill_gems_by_level), mixed)
  const parsedJson = JSON.parse(JSON.stringify({ spirit: 200, skill_gems_by_level: { 6: 'unlimited', 10: 1 } }))
  assert.deepEqual(normalizeSkillGemsByLevel(parsedJson.skill_gems_by_level), mixed)

  // Public mutable snapshots accept Infinity and still reject invalid entries.
  const { snapshot, assumptions } = prepareMinionComparison(journal, research, { overrides: { spirit: 160, skill_gems_by_level: { 6: 'unlimited', 10: 1 } } })
  assert.equal(snapshot.resources.skillGemsByLevel[5], Infinity)
  assert.equal(skillGemBudgetSummary(snapshot), 'Skill gems owned: Lv6 unlimited · Lv10 ×1')
  const validEval = evaluateMinionCandidate(snapshot, assumptions, [{ group: 'sniper', count: 1, supports: [], skillGemLevel: 6 }])
  assert.equal(validEval.reasons.length, 0)
  assert.deepEqual(validEval.candidate.assumptions.find(a => a.scope === 'Skill gems by level').value, { 6: 'unlimited', 10: 1 })
  snapshot.resources.skillGemsByLevel = snapshot.resources.skillGemsByLevel.map((v, i) => i === 2 ? -1 : v)
  assert.throws(() => evaluateMinionCandidate(snapshot, assumptions, []), /Skill gems by level/)
})

test('mixed finite + unlimited skill_gems_by_level enforces Bind Spectre Lv7+ isolation, matches Lv20 unconstrained, and matches brute-force oracle', () => {
  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Meat Shield I', 'Muster'].includes(s.name))
  for (const skill of r.planning_catalog.skills) skill.max_count = 2
  const b = structuredClone(journal)
  b.reservation.bones_of_ullr_efficiency_percent = 0

  // 1. { 6: 'unlimited', 10: 1 } with Bind Spectre (Lv7+) & Skeletons:
  // Bind Spectre can NEVER use Lv6 and at most 1 Bind Spectre species can appear (consuming Lv10),
  // while Sniper, Arsonist, and Frost Mage can freely use unlimited Lv6.
  const activeSpectreIds = ['sniper', 'arsonist', 'frost-mage', 'frost-wraith', 'lightning-wraith']
  const spectreGroups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: activeSpectreIds.includes(s.id) }]))
  const mixedOverrides = {
    spirit: 220,
    free_warriors_from_sceptre: 0,
    bones_of_ullr_efficiency_percent: 0,
    skill_gems_by_level: { 6: 'unlimited', 10: 1 },
    support_gems_by_level: { 1: 'unlimited', 3: 1 },
    sceptre_mods: { ally_damage_percent: 30, ally_attack_speed_percent: 10 },
    groups: spectreGroups,
  }
  for (const includeSupportVariants of [false, true]) {
    const actual = compareMinionOptions(b, r, { overrides: mixedOverrides, includeSupportVariants })
    const finiteEquiv = compareMinionOptions(b, r, {
      overrides: { ...mixedOverrides, skill_gems_by_level: { 6: 20, 10: 1 } },
      includeSupportVariants,
    })
    assert.ok(actual.rows.length > 0, `includeSupportVariants=${includeSupportVariants}: mixed unlimited produces lineups`)
    assert.deepEqual(actual.reference, finiteEquiv.reference, `includeSupportVariants=${includeSupportVariants}: unlimited Lv6 matches 20x Lv6 reference`)
    assert.deepEqual(actual.rows.map(row => row.candidate.id), finiteEquiv.rows.map(row => row.candidate.id), `includeSupportVariants=${includeSupportVariants}: unlimited Lv6 matches 20x Lv6 ranked IDs`)
    for (const row of actual.rows) {
      const spectres = row.candidate.allocations.filter(a => a.group === 'frost-wraith' || a.group === 'lightning-wraith')
      assert.ok(spectres.length <= 1, 'At most 1 distinct Bind Spectre species can fit in { 6: unlimited, 10: 1 }')
      for (const s of spectres) assert.equal(s.skillGemLevel, 10, 'Bind Spectre must consume the finite Lv10 gem, never Lv6')
      const usage = candidateSkillInventoryUsage(actual.snapshot, row.candidate.allocations)
      assert.ok(usage)
      assert.equal(usage.totalOwned, Infinity)
      assert.match(formatSkillInventoryUsage(usage), /Lv6 unlimited \(\d+ used\) · Lv10 [01]\/1/)
      assert.doesNotMatch(formatSkillInventoryUsage(usage), /Infinity|;/)
    }
  }

  // Pinning 2 Bind Spectre species under { 6: 'unlimited', 10: 1 } fails cleanly with explicit explanation and no Infinity/semicolons.
  const impossibleDualSpectre = compareMinionOptions(b, r, {
    overrides: { ...mixedOverrides, required_groups: ['frost-wraith', 'lightning-wraith'] },
  })
  assert.equal(impossibleDualSpectre.rows.length, 0)
  const pinDiag = impossibleDualSpectre.diagnostics.find(d => d.code === 'pinned-skill-gems')
  assert.ok(pinDiag, 'Impossible dual-Spectre pin emits pinned-skill-gems diagnostic')
  assert.match(pinDiag.message, /Lv6 unlimited · Lv10 ×1/)
  assert.doesNotMatch(pinDiag.message, /Infinity|;/)

  // 2. Independent brute-force oracle parity for mixed finite + unlimited inventories,
  // including { 6: 'unlimited', 10: 1 }, { 1: 'unlimited', 3: 1 }, support_gems_by_level, sceptre_mods, Muster,
  // custom minion levels, gem_level_bonus clamping, enemy_life, and includeSupportVariants: true/false.
  const oracleCases = [
    {
      label: '{ 6: unlimited, 10: 1 } with Bind Spectre + Skeletons + Muster + support_gems_by_level + sceptre_mods',
      ids: ['sniper', 'arsonist', 'frost-wraith', 'lightning-wraith'],
      overrides: {
        spirit: 180,
        free_warriors_from_sceptre: 0,
        bones_of_ullr_efficiency_percent: 0,
        skill_gems_by_level: { 6: 'unlimited', 10: 1 },
        support_gems_by_level: { 1: 'unlimited', 3: 1 },
        sceptre_mods: { ally_damage_percent: 25, ally_cast_speed_percent: 12 },
      },
    },
    {
      label: '{ 1: unlimited, 3: 1 } with Sniper + Arsonist + Warrior',
      ids: ['warrior', 'sniper', 'arsonist'],
      overrides: {
        spirit: 140,
        free_warriors_from_sceptre: 1,
        bones_of_ullr_efficiency_percent: 0,
        skill_gems_by_level: { 1: 'unlimited', 3: 1 },
      },
    },
    {
      label: '{ 6: unlimited, 10: 1 } with custom Frost Wraith level + gem_level_bonus clamping',
      ids: ['sniper', 'arsonist', 'frost-wraith'],
      overrides: {
        spirit: 170,
        free_warriors_from_sceptre: 0,
        bones_of_ullr_efficiency_percent: 0,
        gem_level_bonus: 12,
        skill_gems_by_level: { 6: 'unlimited', 10: 1 },
        groups: { 'frost-wraith': { summoned: true, effective_level: 14 } },
      },
    },
    {
      label: '{ 1: unlimited, 3: 1 } with enemy_life disabling top-M',
      ids: ['sniper', 'arsonist'],
      overrides: {
        spirit: 120,
        free_warriors_from_sceptre: 0,
        bones_of_ullr_efficiency_percent: 0,
        skill_gems_by_level: { 1: 'unlimited', 3: 1 },
        target: { life: 250, freeze_threshold: 500 },
      },
    },
    {
      label: '{ 3: 2, 12: unlimited } with unlimited level above finite level (top-M Infinity path)',
      ids: ['sniper', 'arsonist', 'frost-wraith'],
      overrides: {
        spirit: 160,
        free_warriors_from_sceptre: 0,
        bones_of_ullr_efficiency_percent: 0,
        skill_gems_by_level: { 3: 2, 12: 'unlimited' },
      },
    },
    {
      label: '{ 4: unlimited, 8: 1, 16: unlimited } with gem_level_bonus 3 and mixed high unlimited',
      ids: ['sniper', 'arsonist', 'frost-wraith'],
      overrides: {
        spirit: 170,
        free_warriors_from_sceptre: 0,
        bones_of_ullr_efficiency_percent: 0,
        gem_level_bonus: 3,
        skill_gems_by_level: { 4: 'unlimited', 8: 1, 16: 'unlimited' },
      },
    },
  ]
  for (const tc of oracleCases) {
    const groups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: tc.ids.includes(s.id), ...(tc.overrides.groups?.[s.id] ?? {}) }]))
    const overrides = { ...tc.overrides, groups }
    for (const includeSupportVariants of [false, true]) {
      const expected = bruteForceSkillGemOracle(b, r, overrides, tc.ids, ['Cold Attunement', 'Meat Shield I', 'Muster'], 'averageDps', includeSupportVariants)
      const actual = compareMinionOptions(b, r, { overrides, includeSupportVariants })
      assert.ok(actual.rows.length > 0, `${tc.label} variants=${includeSupportVariants}: found lineups`)
      assert.deepEqual(actual.reference, expected.ranked.reference, `${tc.label} variants=${includeSupportVariants}: reference matches brute-force oracle`)
      assert.deepEqual(actual.rows.map(row => row.candidate.id), expected.ranked.rows.map(row => row.candidate.id), `${tc.label} variants=${includeSupportVariants}: ranked IDs match brute-force oracle`)
    }
  }

  // 3. { 20: 'unlimited' } parity with unconstrained effective_level: 20 search.
  const lv20Ids = ['sniper', 'arsonist', 'frost-mage', 'frost-wraith']
  const lv20Groups = Object.fromEntries(r.planning_catalog.skills.map(s => [s.id, { summoned: lv20Ids.includes(s.id) }]))
  const withUnlimited20 = compareMinionOptions(b, r, {
    overrides: { spirit: 160, free_warriors_from_sceptre: 0, effective_level: 20, skill_gems_by_level: { 20: 'unlimited' }, groups: lv20Groups },
  })
  const plainLv20 = compareMinionOptions(b, r, {
    overrides: { spirit: 160, free_warriors_from_sceptre: 0, effective_level: 20, groups: lv20Groups },
  })
  assert.deepEqual(withUnlimited20.reference, plainLv20.reference, '{ 20: unlimited } matches unconstrained Lv 20 reference')
  assert.deepEqual(withUnlimited20.rows.map(row => row.candidate.id), plainLv20.rows.map(row => row.candidate.id), '{ 20: unlimited } matches unconstrained Lv 20 ranked lineups')

  // 4. Sandbox compareCustomArmy works cleanly with unlimited skill gems.
  const sandboxOk = compareCustomArmy(withUnlimited20, [{ group: 'sniper', count: 1, supports: [] }, { group: 'arsonist', count: 1, supports: [] }])
  assert.equal(sandboxOk.status, 'feasible')
  const sandboxUsage = candidateSkillInventoryUsage(withUnlimited20.snapshot, sandboxOk.candidate.allocations)
  assert.equal(sandboxUsage.totalUsed, 2)
  assert.equal(sandboxUsage.totalOwned, Infinity)
  assert.equal(formatSkillInventoryUsage(sandboxUsage), 'Lv20 unlimited (2 used)')
})
