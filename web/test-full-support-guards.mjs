import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyMetrics } from './src/minion-budget.ts'
import {
  compareCustomArmy,
  compareMinionOptions,
  prepareMinionComparison,
  rankMinionCandidates,
} from './src/minion-comparison.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal, isUndeadMinion } from './src/minion-planning.ts'
import { createMinionRankingSearch, evaluateMinionCandidate } from './src/minion-search.ts'

const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const allSkills = research.planning_catalog.skills
const allSupportNames = research.planning_catalog.supports.map(s => s.name)
const guardedSupports = new Set(['Corrosion', 'Armour Demolisher I', 'Armour Demolisher II'])

const onlyGroups = ids => Object.fromEntries(allSkills.map(s => [s.id, { summoned: ids.includes(s.id) }]))
const keepSupports = keep => allSupportNames.filter(name => !keep.includes(name))
const near = (a, b, label = '', eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${label}: ${a} != ${b}`)

function assertNoDeadBreakSupports(result, label) {
  const groupById = new Map(result.snapshot.groups.map(g => [g.id, g]))
  for (let i = 0; i < result.rows.length; i++) {
    for (const a of result.rows[i].candidate.allocations) {
      const g = groupById.get(a.group)
      const hasPoison = Boolean(g.skill.poison?.chance)
      const hasNativeBreak = g.skill.profiles.includes('ravenous_swarm')
      if (a.supports.includes('Corrosion')) {
        assert.equal(hasPoison, true, `${label} row[${i}] ${a.group} illegally socketed Corrosion: [${a.supports.join(', ')}]`)
      }
      for (const demolisher of ['Armour Demolisher I', 'Armour Demolisher II']) {
        if (a.supports.includes(demolisher)) {
          assert.equal(
            hasNativeBreak || (hasPoison && a.supports.includes('Corrosion')),
            true,
            `${label} row[${i}] ${a.group} illegally socketed ${demolisher}: [${a.supports.join(', ')}]`,
          )
        }
      }
    }
  }
}

test('audit reproducers: require_full_supports never sockets Corrosion or Armour Demolisher I/II on non-Poison / non-breaking minions', () => {
  // Confirm both Armour Demolisher I and Armour Demolisher II plus Corrosion exist in the full catalog.
  for (const name of guardedSupports) {
    assert.ok(allSupportNames.includes(name), `Catalog includes ${name}`)
  }

  // Reproducer 1: 5-socket Frost Mage / Lightning Wraith Pure DPS full-support search.
  const repro1 = compareMinionOptions(journal, research, {
    objective: 'dps',
    overrides: {
      spirit: 180,
      effective_level: 10,
      support_sockets: 5,
      require_full_supports: true,
    },
  })
  assert.equal(repro1.completion, 'complete')
  assert.ok(repro1.rows.length > 0, 'Reproducer 1 produces ranked full-support lineups')
  assertNoDeadBreakSupports(repro1, 'repro1 (5-socket dps)')

  // Explicitly test Frost Mage and Lightning Wraith 5-socket support variants under Pure DPS.
  for (const id of ['frost-mage', 'lightning-wraith']) {
    const solo = compareMinionOptions(journal, research, {
      objective: 'dps',
      includeSupportVariants: true,
      overrides: {
        spirit: 180,
        effective_level: 10,
        support_sockets: 5,
        require_full_supports: true,
        groups: onlyGroups([id]),
      },
    })
    assert.equal(solo.completion, 'complete')
    assert.ok(solo.rows.length > 0, `${id} 5-socket variants non-empty`)
    assertNoDeadBreakSupports(solo, `repro1 ${id} 5-socket variants`)
  }

  // Reproducer 2: intelligence: 5 full-support search (full pool + Frost Mage solo).
  const repro2 = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 180,
      effective_level: 10,
      attributes: { intelligence: 5 },
      require_full_supports: true,
    },
  })
  assert.equal(repro2.completion, 'complete')
  assert.ok(repro2.rows.length > 0, 'Reproducer 2 produces ranked lineups')
  assertNoDeadBreakSupports(repro2, 'repro2 (int=5 full pool)')

  const repro2Frost = compareMinionOptions(journal, research, {
    includeSupportVariants: true,
    overrides: {
      spirit: 180,
      effective_level: 10,
      attributes: { intelligence: 5 },
      require_full_supports: true,
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.equal(repro2Frost.completion, 'complete')
  assert.ok(repro2Frost.rows.length > 0, 'Reproducer 2 Frost Mage solo produces ranked lineups')
  assertNoDeadBreakSupports(repro2Frost, 'repro2 (int=5 frost-mage solo)')

  // Reproducer 3: strength: 0 full-support search (full pool + Warrior solo).
  const repro3 = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 180,
      effective_level: 10,
      attributes: { strength: 0 },
      require_full_supports: true,
    },
  })
  assert.equal(repro3.completion, 'complete')
  assert.ok(repro3.rows.length > 0, 'Reproducer 3 produces ranked lineups')
  assertNoDeadBreakSupports(repro3, 'repro3 (str=0 full pool)')

  const repro3Warrior = compareMinionOptions(journal, research, {
    includeSupportVariants: true,
    overrides: {
      spirit: 180,
      effective_level: 10,
      attributes: { strength: 0 },
      require_full_supports: true,
      groups: onlyGroups(['warrior']),
    },
  })
  assert.equal(repro3Warrior.completion, 'complete')
  assert.ok(repro3Warrior.rows.length > 0, 'Reproducer 3 Warrior solo produces ranked lineups')
  assertNoDeadBreakSupports(repro3Warrior, 'repro3 (str=0 warrior solo)')
})

test('positive cases: Ravenous Swarm, Poison-only skills, and explicit fixedSupports stay legal in require_full_supports mode', () => {
  // 1. Ravenous Swarm legally sockets Corrosion, Armour Demolisher I, and Armour Demolisher II in full mode (derived and manual).
  const swarmDerived = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'singleTarget',
    includeSupportVariants: true,
    overrides: {
      spirit: 120,
      effective_level: 15,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      require_full_supports: true,
      required_groups: ['ravenous-swarm'],
      combat: { shock_uptime: 0 },
      excluded_supports: keepSupports(['Corrosion', 'Armour Demolisher I', 'Armour Demolisher II', 'Brutality I']),
      groups: onlyGroups(['ravenous-swarm', 'sniper']),
    },
  })
  assert.equal(swarmDerived.completion, 'complete')
  assert.ok(swarmDerived.rows.length > 0)
  assertNoDeadBreakSupports(swarmDerived, 'Ravenous Swarm full-mode derived')
  const swarmDerivedSupports = new Set(
    swarmDerived.rows.flatMap(r => r.candidate.allocations.filter(a => a.group === 'ravenous-swarm').flatMap(a => a.supports)),
  )
  assert.ok(swarmDerivedSupports.has('Armour Demolisher II'), 'Ravenous Swarm legally sockets Armour Demolisher II in full mode')
  assert.ok(swarmDerivedSupports.has('Corrosion'), 'Ravenous Swarm legally sockets Corrosion in full mode')

  // With Lv 1-only uncut support inventory and 3 sockets, Ravenous Swarm legally sockets Armour Demolisher I, Brutality I, and Corrosion together.
  const swarmLv1 = compareMinionOptions(journal, research, {
    objective: 'dps',
    metric: 'singleTarget',
    overrides: {
      spirit: 120,
      effective_level: 15,
      free_warriors_from_sceptre: 0,
      support_sockets: 3,
      require_full_supports: true,
      support_gems_by_level: { 1: 'unlimited' },
      required_groups: ['ravenous-swarm'],
      combat: { shock_uptime: 0 },
      excluded_supports: keepSupports(['Corrosion', 'Armour Demolisher I', 'Armour Demolisher II', 'Brutality I']),
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  const topSwarmLv1 = swarmLv1.rows[0].candidate.allocations.find(a => a.group === 'ravenous-swarm')
  assert.deepEqual(topSwarmLv1.supports, ['Armour Demolisher I', 'Brutality I', 'Corrosion'])

  // Even in manual steady-state Armour Break mode, Ravenous Swarm still legally sockets Corrosion and Armour Demolisher I/II in full mode.
  const swarmManual = compareMinionOptions(journal, research, {
    includeSupportVariants: true,
    overrides: {
      spirit: 60,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      require_full_supports: true,
      combat: { shock_uptime: 0, armour_break_uptime: 1 },
      excluded_supports: keepSupports(['Corrosion', 'Armour Demolisher I', 'Armour Demolisher II']),
      groups: onlyGroups(['ravenous-swarm']),
    },
  })
  const manualSets = swarmManual.rows.map(r => r.candidate.allocations[0].supports.join('+')).sort()
  assert.deepEqual(manualSets, ['Armour Demolisher I+Corrosion', 'Armour Demolisher II+Corrosion'])

  // 2. Hypothetical Poison-only skill (no native Armour Break): Corrosion is legal, and Armour Demolisher I/II require Corrosion.
  const poisonResearch = structuredClone(research)
  const sniperSkill = poisonResearch.planning_catalog.skills.find(s => s.id === 'sniper')
  const swarmPoison = poisonResearch.planning_catalog.skills.find(s => s.id === 'ravenous-swarm').poison
  sniperSkill.poison = { ...swarmPoison }
  const poisonWithCorr = compareMinionOptions(journal, poisonResearch, {
    includeSupportVariants: true,
    overrides: {
      spirit: 60,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      require_full_supports: true,
      excluded_supports: keepSupports(['Corrosion', 'Armour Demolisher I', 'Armour Demolisher II', 'Heft']),
      groups: onlyGroups(['sniper']),
    },
  })
  const poisonSets = poisonWithCorr.rows.map(r => r.candidate.allocations[0].supports.join('+')).sort()
  assert.deepEqual(
    poisonSets,
    ['Armour Demolisher I+Corrosion', 'Armour Demolisher II+Corrosion', 'Corrosion+Heft'],
    'Poison-only skill allows Armour Demolisher I/II only when paired with Corrosion (never Armour Demolisher + Heft)',
  )

  // If Corrosion is excluded on that Poison-only skill, Armour Demolisher I/II cannot fill a 2-socket set with Heft alone.
  const poisonNoCorr = compareMinionOptions(journal, poisonResearch, {
    overrides: {
      spirit: 60,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      require_full_supports: true,
      excluded_supports: keepSupports(['Armour Demolisher I', 'Armour Demolisher II', 'Heft']),
      groups: onlyGroups(['sniper']),
    },
  })
  assert.equal(poisonNoCorr.rows.length, 0, 'Poison-only skill without Corrosion cannot socket Armour Demolisher I/II')

  // 3. Explicit policy.fixedSupports requiring Corrosion or Armour Demolisher I/II on a non-Poison group stays honored.
  const { snapshot, assumptions } = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 60,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 2,
      require_full_supports: true,
      groups: onlyGroups(['warrior']),
    },
  })
  const regularSearch = createMinionRankingSearch(snapshot, assumptions, undefined, false, true)
  const fixedCorr = []
  regularSearch(
    { allowedGroups: ['warrior'], fixedSupports: { warrior: ['Corrosion'] }, allowedSupports: ['Corrosion', 'Armour Demolisher I', 'Armour Demolisher II', 'Brutality I'] },
    c => { if (c.allocations.length) fixedCorr.push(c) },
  )
  assert.ok(fixedCorr.some(c => c.allocations[0].supports.join('+') === 'Brutality I+Corrosion'), 'fixedSupports Corrosion stays honored')
  assert.ok(fixedCorr.every(c => !c.allocations[0].supports.includes('Armour Demolisher I') && !c.allocations[0].supports.includes('Armour Demolisher II')), 'fixedSupports Corrosion on non-Poison Warrior does not unlock Armour Demolisher I or II')

  const fixedDemoI = []
  regularSearch(
    { allowedGroups: ['warrior'], fixedSupports: { warrior: ['Armour Demolisher I'] }, allowedSupports: ['Armour Demolisher I', 'Brutality I'] },
    c => { if (c.allocations.length) fixedDemoI.push(c) },
  )
  assert.ok(fixedDemoI.some(c => c.allocations[0].supports.join('+') === 'Armour Demolisher I+Brutality I'), 'fixedSupports Armour Demolisher I stays honored')

  const fixedDemo = []
  regularSearch(
    { allowedGroups: ['warrior'], fixedSupports: { warrior: ['Armour Demolisher II'] }, allowedSupports: ['Armour Demolisher II', 'Brutality I'] },
    c => { if (c.allocations.length) fixedDemo.push(c) },
  )
  assert.ok(fixedDemo.some(c => c.allocations[0].supports.join('+') === 'Armour Demolisher II+Brutality I'), 'fixedSupports Armour Demolisher II stays honored')
})

test('evaluateMinionCandidate, evaluateMusterCandidate, and compareCustomArmy Sandbox stay permissive for manual Corrosion / Armour Demolisher I & II', () => {
  for (const requireFull of [false, true]) {
    const cmp = compareMinionOptions(journal, research, {
      overrides: {
        spirit: 180,
        effective_level: 10,
        free_warriors_from_sceptre: 0,
        require_full_supports: requireFull,
        groups: onlyGroups(['frost-mage', 'warrior']),
      },
    })
    const allocations = [
      { group: 'frost-mage', count: 1, supports: ['Armour Demolisher I', 'Cold Attunement', 'Corrosion', 'Rapid Casting I'] },
      { group: 'warrior', count: 1, supports: ['Armour Demolisher II', 'Brutality I', 'Corrosion', 'Rage I'] },
    ]

    const reg = evaluateMinionCandidate(cmp.snapshot, cmp.assumptions, allocations)
    assert.ok(reg.candidate !== null, `evaluateMinionCandidate accepts manual Corrosion/Demolisher (full=${requireFull})`)
    assert.deepEqual(reg.reasons, [])

    const muster = evaluateMusterCandidate(cmp.snapshot, cmp.assumptions, allocations)
    assert.ok(muster.candidate !== null, `evaluateMusterCandidate accepts manual Corrosion/Demolisher (full=${requireFull})`)
    assert.deepEqual(muster.reasons, [])

    const sandbox = compareCustomArmy(cmp, allocations)
    assert.equal(sandbox.status, 'feasible', `compareCustomArmy accepts manual Corrosion/Demolisher (full=${requireFull}): ${sandbox.messages.join(' · ')}`)
    assert.equal(sandbox.armourBreak.active, false, 'Non-Poison / non-breaking manual loadout breaks 0 Armour')
  }
})

test('infeasible full-socket setups after guarding dead Corrosion / Armour Demolisher I & II emit clear explainNoLineups diagnostics with zero semicolons', () => {
  // Case A: Frost Mage with 0 Str and 0 Int only has 3 legal Dex families (Lightning Attunement, Multishot, Pierce);
  // guarding Corrosion makes 4-socket full mode infeasible with a clear full-supports-pool diagnostic.
  const frostZeroStrInt = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 120,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 4,
      require_full_supports: true,
      attributes: { strength: 0, intelligence: 0 },
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.equal(frostZeroStrInt.completion, 'complete')
  assert.equal(frostZeroStrInt.rows.length, 0)
  assert.ok(frostZeroStrInt.diagnostics.some(d => d.scope === 'frost-mage' && d.code === 'no-full-support-set'))
  const poolDiagA = frostZeroStrInt.diagnostics.find(d => d.scope === 'supports' && d.code === 'full-supports-pool')
  assert.ok(poolDiagA, 'Emits full-supports-pool diagnostic for Frost Mage 0 Str / 0 Int')
  assert.match(poolDiagA.message, /Full support sets need 4 compatible supports per minion/)
  assert.match(poolDiagA.message, /Str 0 · Int 0/)
  for (const d of frostZeroStrInt.diagnostics) {
    assert.equal(d.message.includes(';'), false, `Diagnostic contains no semicolon: ${d.message}`)
  }

  // Case B: Pinned Lightning Wraith with 5 sockets and 5 Str / 5 Int alongside feasible Warrior.
  const pinnedWraith = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 180,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 5,
      require_full_supports: true,
      required_groups: ['lightning-wraith'],
      attributes: { strength: 5, intelligence: 5 },
      groups: onlyGroups(['lightning-wraith', 'warrior']),
    },
  })
  assert.equal(pinnedWraith.completion, 'complete')
  assert.equal(pinnedWraith.rows.length, 0)
  const poolDiagB = pinnedWraith.diagnostics.find(d => d.scope === 'supports' && d.code === 'full-supports-pool')
  assert.ok(poolDiagB, 'Emits full-supports-pool diagnostic naming pinned Lightning Wraith')
  assert.match(poolDiagB.message, /Full support sets need 5 compatible supports for Lightning Wraith/)
  assert.match(poolDiagB.message, /Str 5 · Int 5/)
  for (const d of pinnedWraith.diagnostics) {
    assert.equal(d.message.includes(';'), false, `Diagnostic contains no semicolon: ${d.message}`)
  }

  // Case C: Frost Mage with support pool containing 3 legal supports + 3 dead Armour Break / Poison supports.
  const deadFillerPool = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 120,
      effective_level: 10,
      free_warriors_from_sceptre: 0,
      support_sockets: 4,
      require_full_supports: true,
      excluded_supports: keepSupports(['Cold Attunement', 'Controlled Destruction', 'Rapid Casting I', 'Corrosion', 'Armour Demolisher I', 'Armour Demolisher II']),
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.equal(deadFillerPool.completion, 'complete')
  assert.equal(deadFillerPool.rows.length, 0)
  const poolDiagC = deadFillerPool.diagnostics.find(d => d.scope === 'supports' && d.code === 'full-supports-pool')
  assert.ok(poolDiagC, 'Emits full-supports-pool diagnostic when only dead Corrosion/Demolisher fillers remain')
  assert.match(poolDiagC.message, /Full support sets need 4 compatible supports per minion/)
  for (const d of deadFillerPool.diagnostics) {
    assert.equal(d.message.includes(';'), false, `Diagnostic contains no semicolon: ${d.message}`)
  }
})

test('exhaustive brute-force oracle parity for require_full_supports: true with Corrosion, Armour Demolisher I/II, Deep Freeze, attributes, and inventories', () => {
  const r = structuredClone(research)
  const poolNames = [
    'Armour Demolisher I',
    'Armour Demolisher II',
    'Brutality I',
    'Cold Attunement',
    'Corrosion',
    'Deep Freeze',
    'Elemental Army',
    'Last Gasp',
    'Muster',
  ]
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => poolNames.includes(s.name))
  const activeIds = ['ravenous-swarm', 'frost-mage', 'warrior']
  for (const s of r.planning_catalog.skills) {
    s.max_count = s.id === 'warrior' ? 2 : 1
  }

  const buildFullSubsets = (group, snapshot, assumptions) => {
    const sockets = group.inputs.supportSockets.value
    const hasNativeBreak = group.skill.profiles.includes('ravenous_swarm')
    const hasPoison = Boolean(group.skill.poison?.chance)
    const pool = snapshot.catalog.supports
      .filter(s =>
        s.compatible_groups.includes(group.id)
        && (s.name !== 'Muster' || isUndeadMinion(group.skill))
        && (s.name !== 'Corrosion' || hasPoison)
        && (s.name !== 'Armour Demolisher I' && s.name !== 'Armour Demolisher II' || hasNativeBreak || hasPoison),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
    const sets = []
    const walk = (idx, chosen, families, exclusions) => {
      if (chosen.length === sockets) {
        if ((chosen.includes('Armour Demolisher I') || chosen.includes('Armour Demolisher II')) && !hasNativeBreak && !(hasPoison && chosen.includes('Corrosion'))) return
        if (chosen.includes('Deep Freeze')) {
          const probe = {
            name: group.skill.name,
            count: 1,
            free_count: 0,
            ...(group.actorsPerCount !== null && (group.skill.pack || group.actorsPerCount > 1) ? { actors_per_count: group.actorsPerCount } : {}),
            base_spirit: [...group.inputs.baseSpirit.value],
            role: 'oracle probe',
            spectre: group.species !== null,
            damage_profile: group.skill.profiles[0],
            effective_level: group.inputs.effectiveLevel.value,
            quality: group.inputs.quality.value ?? 0,
            supports: chosen,
            damage_multiplier: 1,
            presence: { ...group.inputs.presence.value },
            impact_radius_units: group.skill.delivery.values.impact_radius_units.value,
          }
          if (calculateArmyMetrics([probe], 1, { ...assumptions, shock_uptime: 0 }, {}, 0).freezePressure.singleTarget <= 0) return
        }
        sets.push([...chosen])
        return
      }
      if (chosen.length + (pool.length - idx) < sockets) return
      for (let i = idx; i < pool.length; i++) {
        const s = pool[i]
        if (families.has(s.family)) continue
        if (s.model_exclusion_group !== null && exclusions.has(s.model_exclusion_group)) continue
        families.add(s.family)
        if (s.model_exclusion_group !== null) exclusions.add(s.model_exclusion_group)
        chosen.push(s.name)
        walk(i + 1, chosen, families, exclusions)
        chosen.pop()
        families.delete(s.family)
        if (s.model_exclusion_group !== null) exclusions.delete(s.model_exclusion_group)
      }
    }
    walk(0, [], new Set(), new Set())
    return sets
  }

  const cases = [
    {
      label: 'derived 15s balanced',
      options: {
        objective: 'balanced',
        includeSupportVariants: false,
        overrides: {
          spirit: 80,
          effective_level: 10,
          bones_of_ullr_efficiency_percent: 0,
          free_warriors_from_sceptre: 0,
          support_sockets: 3,
          require_full_supports: true,
          target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
          combat: { shock_uptime: 0 },
          groups: onlyGroups(activeIds),
        },
      },
    },
    {
      label: 'derived 15s dps variants',
      options: {
        objective: 'dps',
        includeSupportVariants: true,
        overrides: {
          spirit: 80,
          effective_level: 10,
          bones_of_ullr_efficiency_percent: 0,
          free_warriors_from_sceptre: 0,
          support_sockets: 3,
          require_full_supports: true,
          target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
          combat: { shock_uptime: 0 },
          groups: onlyGroups(activeIds),
        },
      },
    },
    {
      label: 'manual 100% dps (Armour Demolisher I vs II lexicographic tie on Ravenous Swarm)',
      options: {
        objective: 'dps',
        includeSupportVariants: false,
        overrides: {
          spirit: 80,
          effective_level: 10,
          bones_of_ullr_efficiency_percent: 0,
          free_warriors_from_sceptre: 0,
          support_sockets: 3,
          require_full_supports: true,
          target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
          combat: { shock_uptime: 0, armour_break_uptime: 1 },
          groups: onlyGroups(activeIds),
        },
      },
    },
    {
      label: 'derived 15s with int=5 and tier inventory {1:3, 3:2}',
      options: {
        objective: 'balanced',
        includeSupportVariants: false,
        overrides: {
          spirit: 80,
          effective_level: 10,
          bones_of_ullr_efficiency_percent: 0,
          free_warriors_from_sceptre: 0,
          support_sockets: 2,
          require_full_supports: true,
          attributes: { intelligence: 5 },
          support_gems_by_level: { 1: 3, 3: 2 },
          target: { armour: 600, cold_resistance: 30, fire_resistance: 30, lightning_resistance: 30 },
          combat: { shock_uptime: 0 },
          groups: onlyGroups(activeIds),
        },
      },
    },
  ]

  for (const { label, options } of cases) {
    const { snapshot, assumptions, metric, objective, includeSupportVariants } = prepareMinionComparison(journal, r, options)
    const groups = activeIds.map(id => snapshot.groups.find(g => g.id === id))
    const setsByGroup = new Map(groups.map(g => [g.id, buildFullSubsets(g, snapshot, assumptions)]))
    const expected = []
    for (let rs = 0; rs <= 1; rs++) for (let fm = 0; fm <= 1; fm++) for (let w = 0; w <= 2; w++) {
      if (rs * 30 + fm * 43 + w * 22 > 80) continue
      const picked = [['frost-mage', fm], ['ravenous-swarm', rs], ['warrior', w]].filter(([, c]) => c > 0)
      if (!picked.length) continue
      const visit = (idx, allocs) => {
        if (idx === picked.length) {
          const ev = evaluateMusterCandidate(snapshot, assumptions, allocs, objective)
          if (ev.candidate) expected.push(ev.candidate)
          return
        }
        const [group, count] = picked[idx]
        for (const supports of setsByGroup.get(group)) visit(idx + 1, [...allocs, { group, count, supports }])
      }
      visit(0, [])
    }
    assert.ok(expected.length > 0, `Oracle non-empty for ${label}`)

    const oracle = rankMinionCandidates(consume => expected.forEach(consume), metric, includeSupportVariants, assumptions, objective)
    const actual = compareMinionOptions(journal, r, options)
    assert.equal(actual.completion, 'complete', label)
    assertNoDeadBreakSupports(actual, label)
    near(actual.reference.damage, oracle.reference.damage, `${label} ref.damage`)
    near(actual.reference.durability, oracle.reference.durability, `${label} ref.durability`)
    near(actual.reference.freezePressure, oracle.reference.freezePressure, `${label} ref.freezePressure`)
    assert.deepEqual(
      actual.rows.map(row => row.candidate.id),
      oracle.rows.map(row => row.candidate.id),
      `${label} exact top-10 ID parity`,
    )
    actual.rows.forEach((row, idx) => {
      near(row.fitScore, oracle.rows[idx].fitScore, `${label} row[${idx}] fitScore`)
      near(row.protectionScore, oracle.rows[idx].protectionScore, `${label} row[${idx}] protectionScore`)
    })

    // Also verify createMusterRankingSearch directly matches oracle identically.
    const factory = createMusterRankingSearch(snapshot, assumptions, undefined, metric, !includeSupportVariants, true, includeSupportVariants ? 10 : undefined, objective).batch
    const direct = rankMinionCandidates(
      (consume, canImprove, reference) => factory(consume, undefined, canImprove, reference ? undefined : metric, reference),
      metric,
      includeSupportVariants,
      assumptions,
      objective,
    )
    assert.deepEqual(direct.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id), `${label} factory ID parity`)
  }
})
