import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { defaultRankingObjective, minionFiringUptime, scoreArmyMetrics } from './src/minion-budget.ts'
import { compareMinionOptions, prepareMinionComparison, rankedRowLimit, rankMinionCandidates } from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { createDefaultPlanningJournal, isUndeadMinion } from './src/minion-planning.ts'
import { compareCodeUnits, totalSupportGems } from './src/minion-search.ts'

const research = loadResolvedMinionCatalog()
const journal = createDefaultPlanningJournal()

const near = (actual, expected, label, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${label}: ${actual} != ${expected} (diff ${Math.abs(actual - expected)})`)

const onlyGroups = (catalog, ids) =>
  Object.fromEntries(catalog.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))

function independentRank(candidates, metric, includeSupportVariants, assumptions, objective = defaultRankingObjective) {
  const nonempty = candidates.filter(c => c.allocations.some(a => a.count > 0))
  const reference = { damage: 0, durability: 0, freezePressure: 0 }
  for (const c of nonempty) {
    reference.damage = Math.max(reference.damage, c.metrics.damage[metric])
    reference.durability = Math.max(reference.durability, c.metrics.durability)
    reference.freezePressure = Math.max(reference.freezePressure, c.metrics.freezePressure[metric])
  }
  const compositionKey = allocations => JSON.stringify(allocations.map(a => [a.group, a.count]).sort())
  const scored = nonempty.map(candidate => ({
    candidate,
    ...scoreArmyMetrics(candidate.metrics, reference, metric, assumptions, objective),
  }))
  scored.sort((a, b) =>
    b.fitScore - a.fitScore
    || b.protectionScore - a.protectionScore
    || totalSupportGems(a.candidate) - totalSupportGems(b.candidate)
    || compareCodeUnits(a.candidate.id, b.candidate.id)
    || compareCodeUnits(a.candidate.scenario.id, b.candidate.scenario.id),
  )
  const seen = new Set()
  const rows = []
  for (const row of scored) {
    const key = includeSupportVariants ? row.candidate.id : compositionKey(row.candidate.allocations)
    if (seen.has(key)) continue
    seen.add(key)
    rows.push(row)
    if (rows.length === rankedRowLimit) break
  }
  return { rows, reference }
}

function exhaustiveCandidates(snapshot, assumptions, allowedSupports, objective = defaultRankingObjective) {
  const full = snapshot.resources.requireFullSupports
  const spirit = snapshot.resources.spirit.value
  const skillInv = snapshot.resources.skillGemsByLevel
  const activeGroups = snapshot.groups
    .filter(g => g.eligible && g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true))
    .sort((a, b) => a.id.localeCompare(b.id))
  const allowedSet = allowedSupports ? new Set(allowedSupports) : null
  const groupSupports = activeGroups.map(g => {
    const sockets = g.inputs.supportSockets.value
    const enemyArmour = assumptions.enemy_armour ?? 0
    const manualUptime = assumptions.armour_break_uptime
    const derivedMode = manualUptime === undefined
    const groupHasNativeBreak = g.skill.profiles.includes('ravenous_swarm')
    const groupHasPoison = Boolean(g.skill.poison)
    const firingUptime = minionFiringUptime(g.skill.profiles[0], assumptions, g.inputs.presence.value)
    const chaosNotImmune = (assumptions.enemy_chaos_resistance ?? 0) < 100
    const groupCanUseCorrosion = enemyArmour > 0 && firingUptime > 0 && groupHasPoison && chaosNotImmune
      && (derivedMode || manualUptime > 0 && !groupHasNativeBreak)
    const groupCanUseDemolisher = enemyArmour > 0 && firingUptime > 0 && derivedMode && (groupHasNativeBreak || groupHasPoison && chaosNotImmune)
    const pool = snapshot.catalog.supports
      .filter(s =>
        (allowedSet === null || allowedSet.has(s.name))
        && s.compatible_groups.includes(g.id)
        && (s.name !== 'Muster' || isUndeadMinion(g.skill))
        && (full || (s.name !== 'Corrosion' || groupCanUseCorrosion) && (s.name !== 'Armour Demolisher I' || groupCanUseDemolisher)),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
    const sets = []
    const visit = (idx, chosen, families, exclusions) => {
      if (full && chosen.length + (pool.length - idx) < sockets) return
      if (!full || chosen.length === sockets) {
        if (full || !chosen.includes('Armour Demolisher I') || groupHasNativeBreak || chosen.includes('Corrosion')) {
          sets.push([...chosen])
        }
      }
      if (chosen.length === sockets) return
      for (let i = idx; i < pool.length; i++) {
        const s = pool[i]
        if (families.has(s.family)) continue
        if (s.model_exclusion_group !== null && exclusions.has(s.model_exclusion_group)) continue
        families.add(s.family)
        if (s.model_exclusion_group !== null) exclusions.add(s.model_exclusion_group)
        chosen.push(s.name)
        visit(i + 1, chosen, families, exclusions)
        chosen.pop()
        families.delete(s.family)
        if (s.model_exclusion_group !== null) exclusions.delete(s.model_exclusion_group)
      }
    }
    visit(0, [], new Set(), new Set())
    return sets
  })

  const groupLevels = activeGroups.map(g => {
    if (skillInv === null || !g.usesSkillGem || g.hasCustomEffectiveLevel) return [undefined]
    const levels = []
    for (let lv = g.skill.min_cut_level; lv <= 20; lv++) if (skillInv[lv - 1] > 0) levels.push(lv)
    return levels
  })

  const candidates = []
  const rows = []
  const visit = idx => {
    if (idx === activeGroups.length) {
      if (!rows.length) return
      const evaluated = evaluateMusterCandidate(snapshot, assumptions, rows, objective)
      if (evaluated.candidate) {
        const { id, allocations, metrics, scenario } = evaluated.candidate
        candidates.push({ id, allocations, metrics, scenario })
      }
      return
    }
    const g = activeGroups[idx]
    visit(idx + 1)
    const minCount = Math.max(1, g.freeCount)
    for (const skillGemLevel of groupLevels[idx]) {
      for (let count = minCount; count <= g.skill.max_count; count++) {
        if (spirit === 0 && count > g.freeCount) break
        for (const supports of groupSupports[idx]) {
          rows.push(skillGemLevel === undefined
            ? { group: g.id, count, supports }
            : { group: g.id, count, supports, skillGemLevel })
          visit(idx + 1)
          rows.pop()
        }
      }
    }
  }
  visit(0)
  return candidates
}

function assertExactOracleMatch(subResearch, overrides, { metrics = ['averageDps'], objective = defaultRankingObjective, label }) {
  for (const metric of metrics) {
    for (const includeSupportVariants of [false, true]) {
      const prepared = prepareMinionComparison(journal, subResearch, { metric, objective, includeSupportVariants, overrides })
      const { snapshot, assumptions } = prepared
      const full = snapshot.resources.requireFullSupports
      const numericSupports = snapshot.catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
      const allowedSupports = full ? undefined : numericSupports

      const exhaustive = exhaustiveCandidates(snapshot, assumptions, allowedSupports, objective)
      const expected = independentRank(exhaustive, metric, includeSupportVariants, assumptions, objective)

      const search = createMusterRankingSearch(
        snapshot,
        assumptions,
        allowedSupports,
        metric,
        !includeSupportVariants,
        full,
        includeSupportVariants ? rankedRowLimit : undefined,
        objective,
      ).batch
      const actual = rankMinionCandidates(
        (consume, canImprove, reference) => search(consume, undefined, canImprove, reference ? undefined : metric, reference),
        metric,
        includeSupportVariants,
        assumptions,
        objective,
      )

      const tag = `${label} metric=${metric} variants=${includeSupportVariants}`
      near(actual.reference.damage, expected.reference.damage, `${tag} ref.damage`)
      near(actual.reference.durability, expected.reference.durability, `${tag} ref.durability`)
      near(actual.reference.freezePressure, expected.reference.freezePressure, `${tag} ref.freezePressure`)
      assert.equal(actual.rows.length, expected.rows.length, `${tag} row count`)
      assert.deepEqual(
        actual.rows.map(r => r.candidate.id),
        expected.rows.map(r => r.candidate.id),
        `${tag} exact ranked candidate IDs`,
      )
      assert.deepEqual(
        actual.rows.map(r => totalSupportGems(r.candidate)),
        expected.rows.map(r => totalSupportGems(r.candidate)),
        `${tag} totalSupportGems`,
      )
      assert.deepEqual(
        actual.rows.map(r => r.candidate.scenario.id),
        expected.rows.map(r => r.candidate.scenario.id),
        `${tag} canonical scenario origin`,
      )
    }
  }
}

test('audit reproducer 1: 5-socket pure-elemental casters drop dead Heft and fill slot 5 with utility', () => {
  // Exclude Feeding Frenzy I/II, Elemental Penetration and Minion Mastery so 5-socket pure-elemental casters have 4 scored supports and must drop dead Heft for slot 5 utility.
  const excluded_supports = ['Elemental Penetration', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Minion Mastery']
  const frost = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 180,
      effective_level: 10,
      support_sockets: 5,
      excluded_supports,
      groups: onlyGroups(research, ['frost-mage']),
    },
  })
  const top = frost.rows[0]
  assert.equal(top.candidate.allocations.length, 1)
  const fm = top.candidate.allocations[0]
  assert.equal(fm.group, 'frost-mage')
  assert.ok(!fm.supports.includes('Heft'), 'Zero-delta Heft must be dropped on 5-socket Frost Mage')
  assert.deepEqual(fm.supports, ['Cold Attunement', 'Controlled Destruction', 'Deep Freeze', 'Muster', 'Rapid Casting II'])
  near(top.fitScore, 82, 'Frost Mage 5-socket Fit score preserved')
  near(top.candidate.metrics.damage.averageDps, 546.82992, 'Frost Mage 5-socket Avg DPS preserved', 1e-4)
  assert.deepEqual(top.utilitySupports.map(u => u.name), ['Deep Freeze'])

  const enabledFixture = structuredClone(research)
  delete enabledFixture.planning_catalog.skills.find(skill => skill.id === 'powered-zealot').disabled_reason
  for (const id of ['storm-mage', 'frost-wraith', 'lightning-wraith', 'powered-zealot']) {
    const res = compareMinionOptions(journal, enabledFixture, {
      overrides: {
        spirit: 180,
        effective_level: id === 'storm-mage' ? 11 : 10,
        support_sockets: 5,
        excluded_supports,
        groups: onlyGroups(research, [id]),
      },
    })
    assert.ok(res.rows.length > 0, `${id}: expected feasible lineup`)
    const alloc = res.rows[0].candidate.allocations[0]
    assert.ok(!alloc.supports.includes('Heft'), `${id}: zero-delta Heft must not steal socket 5`)
    assert.ok(res.rows[0].utilitySupports.length >= 1, `${id}: freed socket 5 must receive utility`)
  }
})

test('audit reproducer 2: 4-socket Skeletal Cleric drops dead supports, keeps Meat Shield II, and fills utility', () => {
  const res = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 300,
      effective_level: 20,
      required_groups: ['cleric'],
    },
  })
  assert.ok(res.rows.length > 0)
  const top = res.rows[0]
  const cleric = top.candidate.allocations.find(a => a.group === 'cleric')
  assert.ok(cleric, 'Pinned Cleric must appear in top lineup')
  for (const dead of ['Feeding Frenzy I', 'Feeding Frenzy II', 'Magnified Area I', 'Magnified Area II', 'Muster', 'Rapid Casting I', 'Rapid Casting II']) {
    assert.ok(!cleric.supports.includes(dead), `Cleric must drop zero-delta ${dead}`)
  }
  assert.deepEqual(cleric.supports, ['Elemental Army', 'Last Gasp', 'Meat Shield II', 'Minion Mastery'])
  near(top.fitScore, 64.0025, 'Pinned Cleric Fit score preserved', 1e-4)
  assert.deepEqual(
    top.utilitySupports.filter(u => u.group === 'cleric').map(u => u.name),
    ['Elemental Army', 'Last Gasp'],
  )
})

test('audit reproducer 3: Lv1-only Skeletal Arsonist drops zero-delta Magnified Area I and Pierce I', () => {
  const res = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 180,
      effective_level: 10,
      support_gems_by_level: { 1: 'unlimited' },
      required_groups: ['arsonist'],
    },
  })
  assert.ok(res.rows.length > 0)
  const arsonist = res.rows[0].candidate.allocations.find(a => a.group === 'arsonist')
  assert.ok(arsonist, 'Pinned Arsonist must appear in top lineup')
  assert.ok(!arsonist.supports.includes('Magnified Area I'), 'Arsonist must drop zero-delta Magnified Area I in ideal formation')
  assert.ok(!arsonist.supports.includes('Pierce I'), 'Arsonist must drop permanently zero-delta Pierce I')
  assert.deepEqual(arsonist.supports, ['Elemental Armament I', 'Elemental Army', 'Fire Attunement', 'Rapid Attacks I'])
})

test('audit reproducer 4: Lv1-only Vaal Guard drops zero-delta Rapid Attacks I (2 s cooldown)', () => {
  const res = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 180,
      effective_level: 10,
      support_gems_by_level: { 1: 'unlimited' },
      groups: onlyGroups(research, ['vaal-guard']),
    },
  })
  assert.ok(res.rows.length > 0)
  const vg = res.rows[0].candidate.allocations[0]
  assert.equal(vg.group, 'vaal-guard')
  assert.ok(!vg.supports.includes('Rapid Attacks I'), 'Vaal Guard must drop zero-delta Rapid Attacks I under 2 s cooldown')
  assert.deepEqual(vg.supports, ['Brutality I', 'Elemental Armament I', 'Elemental Army', 'Fire Attunement'])
})

test('rankMinionCandidates enforces unified tie-break (fit desc, protection desc, totalSupportGems asc, id asc)', () => {
  const mk = (id, allocations, damage = 100, durability = 100, freezePressure = 0, origin = 'regular') => ({
    id,
    allocations,
    metrics: {
      damage: { singleTarget: damage, multipleMobs: damage, averageDps: damage },
      durability,
      freezePressure: { singleTarget: freezePressure, multipleMobs: freezePressure, averageDps: freezePressure },
    },
    scenario: { id: origin },
  })
  const candidates = [
    mk('a-two-supports', [{ group: 'frost-mage', count: 1, supports: ['Cold Attunement', 'Heft'] }]),
    mk('z-one-support', [{ group: 'frost-mage', count: 1, supports: ['Cold Attunement'] }]),
    mk('m-zero-supports', [{ group: 'frost-mage', count: 1, supports: [] }]),
    mk('b-one-support-inactive-noise', [
      { group: 'frost-mage', count: 1, supports: ['Cold Attunement'] },
      { group: 'cleric', count: 0, supports: ['Muster', 'Rapid Casting I'] },
    ]),
  ]
  const forward = rankMinionCandidates(consume => candidates.forEach(consume), 'averageDps', true)
  const reversed = rankMinionCandidates(consume => [...candidates].reverse().forEach(consume), 'averageDps', true)
  assert.deepEqual(
    forward.rows.map(r => r.candidate.id),
    ['m-zero-supports', 'b-one-support-inactive-noise', 'z-one-support', 'a-two-supports'],
    'Fewer active support gems win exact score ties before lexicographic candidate ID',
  )
  assert.deepEqual(reversed.rows.map(r => r.candidate.id), forward.rows.map(r => r.candidate.id))
})

test('exhaustive brute-force oracle matches pruned search on exact ties with zero-delta supports (both variant modes)', () => {
  // Case A: 2-group partial mode with abundant zero-delta ties (Frost Mage + Cleric).
  {
    const sub = structuredClone(research)
    for (const skill of sub.planning_catalog.skills) skill.max_count = 2
    sub.planning_catalog.supports = sub.planning_catalog.supports.filter(s =>
      ['Heft', 'Magnified Area I', 'Meat Shield I', 'Muster', 'Rapid Casting I', 'Cold Attunement'].includes(s.name),
    )
    assertExactOracleMatch(sub, {
      spirit: 120,
      effective_level: 13,
      support_sockets: 3,
      groups: onlyGroups(sub, ['frost-mage', 'cleric']),
    }, { metrics: ['averageDps', 'singleTarget', 'multipleMobs'], label: 'multi-group-zero-delta' })
  }

  // Case B: skill_gems_by_level with zero-delta supports (auto-level + custom-level).
  {
    const sub = structuredClone(research)
    for (const skill of sub.planning_catalog.skills) skill.max_count = 2
    sub.planning_catalog.supports = sub.planning_catalog.supports.filter(s =>
      ['Heft', 'Pierce I', 'Cold Attunement', 'Fire Attunement', 'Muster'].includes(s.name),
    )
    assertExactOracleMatch(sub, {
      spirit: 100,
      effective_level: 10,
      support_sockets: 3,
      skill_gems_by_level: { 7: 1, 10: 1 },
      groups: onlyGroups(sub, ['frost-mage', 'arsonist']),
    }, { metrics: ['averageDps', 'singleTarget'], label: 'skill-gems-by-level' })
  }

  // Case C: support_gems_by_level + attribute limits with mixed tiers and zero-delta supports.
  {
    const sub = structuredClone(research)
    for (const skill of sub.planning_catalog.skills) skill.max_count = 2
    sub.planning_catalog.supports = sub.planning_catalog.supports.filter(s =>
      ['Pierce I', 'Magnified Area I', 'Cold Attunement', 'Elemental Armament II', 'Muster', 'Heft'].includes(s.name),
    )
    assertExactOracleMatch(sub, {
      spirit: 100,
      effective_level: 10,
      support_sockets: 3,
      support_gems_by_level: { 1: 3, 2: 1, 3: 1 },
      attributes: { strength: 10, dexterity: 10, intelligence: 15 },
      groups: onlyGroups(sub, ['frost-mage', 'arsonist']),
    }, { metrics: ['averageDps', 'multipleMobs'], label: 'support-gems-and-attrs' })
  }

  // Case D: require_full_supports: true with mixed per-group socket counts and exact score ties across compositions.
  {
    const sub = structuredClone(research)
    for (const skill of sub.planning_catalog.skills) skill.max_count = 2
    sub.planning_catalog.supports = sub.planning_catalog.supports.filter(s =>
      ['Heft', 'Meat Shield I', 'Muster', 'Rapid Casting I', 'Elemental Army', 'Last Gasp'].includes(s.name),
    )
    const groups = onlyGroups(sub, ['frost-mage', 'cleric'])
    groups['frost-mage'].support_sockets = 3
    groups.cleric.support_sockets = 2
    assertExactOracleMatch(sub, {
      spirit: 120,
      effective_level: 13,
      require_full_supports: true,
      groups,
    }, { metrics: ['averageDps', 'singleTarget'], label: 'require-full-supports' })
  }

  // Case E: Armour Break derived mode with zero-delta supports (Ravenous Swarm + Warrior + Frost Mage).
  {
    const sub = structuredClone(research)
    for (const skill of sub.planning_catalog.skills) skill.max_count = 1
    sub.planning_catalog.supports = sub.planning_catalog.supports.filter(s =>
      ['Corrosion', 'Armour Demolisher I', 'Heft', 'Brutality I', 'Muster'].includes(s.name),
    )
    assertExactOracleMatch(sub, {
      spirit: 100,
      effective_level: 10,
      support_sockets: 2,
      target: { armour: 1500 },
      groups: onlyGroups(sub, ['ravenous-swarm', 'warrior', 'frost-mage']),
    }, { metrics: ['averageDps', 'singleTarget'], label: 'armour-break-derived' })
  }

  // Case F: max_support_gems finite cap with zero-delta supports.
  {
    const sub = structuredClone(research)
    for (const skill of sub.planning_catalog.skills) skill.max_count = 2
    sub.planning_catalog.supports = sub.planning_catalog.supports.filter(s =>
      ['Heft', 'Pierce I', 'Cold Attunement', 'Fire Attunement', 'Muster'].includes(s.name),
    )
    assertExactOracleMatch(sub, {
      spirit: 100,
      effective_level: 10,
      support_sockets: 3,
      max_support_gems: 3,
      groups: onlyGroups(sub, ['frost-mage', 'arsonist']),
    }, { metrics: ['averageDps'], label: 'max-support-gems-cap' })
  }

  // Case G: 2-group zero-uptime Cartesian equivalence classes (>10 equal-score variants of mixed lengths 0..3).
  {
    const sub = structuredClone(research)
    for (const skill of sub.planning_catalog.skills) skill.max_count = 1
    sub.planning_catalog.supports = sub.planning_catalog.supports.filter(s =>
      ['Heft', 'Magnified Area I', 'Cold Attunement', 'Rapid Casting I', 'Muster'].includes(s.name),
    )
    assertExactOracleMatch(sub, {
      spirit: 120,
      effective_level: 13,
      support_sockets: 3,
      combat: { ranged_firing_uptime: 0 },
      groups: onlyGroups(sub, ['frost-mage', 'cleric']),
    }, { metrics: ['averageDps'], label: 'cartesian-mixed-length-variants' })
  }

  // Case H: require_full_supports cross-composition tie under Pure DPS with zero firing uptime.
  {
    const sub = structuredClone(research)
    for (const skill of sub.planning_catalog.skills) skill.max_count = 1
    sub.planning_catalog.supports = sub.planning_catalog.supports.filter(s =>
      ['Heft', 'Magnified Area I', 'Elemental Army', 'Last Gasp'].includes(s.name),
    )
    const groups = onlyGroups(sub, ['frost-mage', 'cleric'])
    groups['frost-mage'].support_sockets = 3
    groups.cleric.support_sockets = 2
    assertExactOracleMatch(sub, {
      spirit: 120,
      effective_level: 13,
      require_full_supports: true,
      combat: { ranged_firing_uptime: 0 },
      groups,
    }, { metrics: ['averageDps'], objective: 'dps', label: 'require-full-cross-composition-tie' })
  }
})
