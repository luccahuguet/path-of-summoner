import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  armyHasActiveFrostMage,
  armyIceArmourDamageTakenFactor,
  armyIceArmourMultiplier,
  calculateArmyCapacity,
  calculateArmyCapacityByUnit,
  calculateArmyHits,
  calculateArmyMetrics,
  disciplineExtraShield,
  iceArmourBaseMaxUptime,
  iceArmourCapacityMultiplier,
  iceArmourCooldownSeconds,
  iceArmourDamageTakenFactor,
  iceArmourDurationSeconds,
  iceArmourHitDamageTakenMultiplier,
  scoreArmyMetrics,
  unitEnablesIceArmour,
} from './src/minion-budget.ts'
import {
  attributeMinions,
  attributionLine,
  attributionTags,
  compareCustomArmy,
  compareMinionOptions,
  prepareMinionComparison,
  rankMinionCandidates,
} from './src/minion-comparison.ts'
import { searchMusterMinions } from './src/minion-muster.ts'
import { defaultPublicJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { contributionInputs, evaluateMinionCandidate } from './src/minion-search.ts'
import { compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

const research = loadResolvedMinionCatalog()
const near = (a, b, label, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${label}: ${a} != ${b}`)

test('Ice Armour constants, damage-taken factor, and uptime validation match pinned 1.0.0 minion.lua', () => {
  assert.equal(iceArmourHitDamageTakenMultiplier, 0.6)
  assert.equal(iceArmourDurationSeconds, 4)
  assert.equal(iceArmourCooldownSeconds, 6)
  near(iceArmourBaseMaxUptime, 4 / 6, 'base max recast uptime')

  assert.equal(iceArmourDamageTakenFactor(0), 1)
  near(iceArmourDamageTakenFactor(4 / 6), 1 - 0.4 * (4 / 6), '4/6 damage taken factor')
  near(iceArmourDamageTakenFactor(1), 0.6, '100% damage taken factor')

  assert.equal(iceArmourCapacityMultiplier(0), 1)
  near(iceArmourCapacityMultiplier(4 / 6), 15 / 11, '4/6 durability multiplier')
  near(iceArmourCapacityMultiplier(1), 1 / 0.6, '100% durability multiplier')

  for (const invalid of [-0.01, 1.01, NaN, Infinity, -Infinity]) {
    assert.throws(() => iceArmourDamageTakenFactor(invalid), /Ice Armour uptime must be between 0 and 1/)
    assert.throws(() => calculateArmyHits([], 1, { ...research.damage_assumptions, ice_armour_uptime: invalid }, {}), /Ice Armour uptime must be between 0 and 1/)
    assert.throws(() => normalizeMinionPlanning(defaultPublicJournal, research, { combat: { ice_armour_uptime: invalid } }), /Invalid combat override: ice_armour_uptime/)
  }
})

test('Ice Armour stacks multiplicatively with Meat Shield I and Discipline ES, skips untargetable Ravenous Swarm, and never changes DPS or Freeze', () => {
  const baseAssumptions = { ...research.damage_assumptions, shock_uptime: 0, ice_armour_uptime: 0 }
  const frostMage = {
    name: 'Skeletal Frost Mage',
    count: 1,
    base_spirit: [46, 46],
    role: 'Test',
    damage_profile: 'mage_current',
    effective_level: 7,
    supports: [],
  }
  const warriorMeatShield = {
    name: 'Skeletal Warrior',
    count: 2,
    base_spirit: [35, 35],
    role: 'Test',
    damage_profile: 'warrior',
    effective_level: 7,
    supports: ['Meat Shield I'],
    presence: { present: 0.75, acting: 0.5 },
  }
  const swarm = {
    name: 'Ravenous Swarm',
    count: 1,
    actors_per_count: 3,
    base_spirit: [30, 30],
    role: 'Test',
    damage_profile: 'ravenous_swarm',
    effective_level: 7,
    supports: ['Meat Shield I'],
  }
  const units = [frostMage, warriorMeatShield, swarm]
  const extraShield = disciplineExtraShield(7) // +62 ES

  const offMetrics = calculateArmyMetrics(units, 7, baseAssumptions, {}, extraShield)
  const offByUnit = calculateArmyCapacityByUnit(units, 7, baseAssumptions, {}, extraShield)
  const offCap = calculateArmyCapacity(units, 7, baseAssumptions, {}, extraShield)
  assert.equal(offByUnit[2].raw, 0)
  assert.equal(offByUnit[2].available, 0)

  for (const uptime of [4 / 6, 1]) {
    const onAssumptions = { ...baseAssumptions, ice_armour_uptime: uptime }
    const expectedMult = 1 / (1 - 0.4 * uptime)
    const onMetrics = calculateArmyMetrics(units, 7, onAssumptions, {}, extraShield)
    const onByUnit = calculateArmyCapacityByUnit(units, 7, onAssumptions, {}, extraShield)
    const onCap = calculateArmyCapacity(units, 7, onAssumptions, {}, extraShield)

    // DPS and Freeze are strictly byte-identical.
    assert.deepEqual(onMetrics.damage, offMetrics.damage, `DPS unchanged at uptime ${uptime}`)
    assert.deepEqual(onMetrics.freezePressure, offMetrics.freezePressure, `Freeze unchanged at uptime ${uptime}`)

    // Targetable minions (Frost Mage + Meat Shield Warrior with Discipline ES) scale cleanly by 1 / (1 - 0.4u).
    near(onByUnit[0].raw, offByUnit[0].raw * expectedMult, `Frost Mage raw at ${uptime}`)
    near(onByUnit[0].available, offByUnit[0].available * expectedMult, `Frost Mage available at ${uptime}`)
    near(onByUnit[1].raw, offByUnit[1].raw * expectedMult, `Meat Shield + Discipline Warrior raw at ${uptime}`)
    near(onByUnit[1].available, offByUnit[1].available * expectedMult, `Meat Shield + Discipline Warrior available at ${uptime}`)

    // Untargetable Ravenous Swarm stays strictly 0.
    assert.equal(onByUnit[2].raw, 0, `Ravenous Swarm raw stays 0 at ${uptime}`)
    assert.equal(onByUnit[2].available, 0, `Ravenous Swarm available stays 0 at ${uptime}`)

    // Army totals equal sum of per-unit entries and base * expectedMult.
    near(onCap.raw, offCap.raw * expectedMult, `Army raw capacity at ${uptime}`)
    near(onCap.available, offCap.available * expectedMult, `Army available capacity at ${uptime}`)
    near(onMetrics.durability, offMetrics.durability * expectedMult, `Army durability at ${uptime}`)
  }
})

test('Ice Armour requires at least one active Skeletal Frost Mage (count > 0 and acting > 0)', () => {
  const on = { ...research.damage_assumptions, ice_armour_uptime: 4 / 6 }
  const off = { ...research.damage_assumptions, ice_armour_uptime: 0 }
  const warrior = {
    name: 'Skeletal Warrior',
    count: 2,
    base_spirit: [35, 35],
    role: 'Test',
    damage_profile: 'warrior',
    effective_level: 7,
    supports: [],
  }
  const activeMage = {
    name: 'Skeletal Frost Mage',
    count: 1,
    base_spirit: [46, 46],
    role: 'Test',
    damage_profile: 'mage_current',
    effective_level: 7,
    supports: [],
  }
  const idleMage = { ...activeMage, presence: { present: 1, acting: 0 } }
  const deadMage = { ...activeMage, presence: { present: 0, acting: 0 } }
  const zeroMage = { ...activeMage, count: 0 }

  // All Frost Mage profile aliases qualify when active.
  for (const profile of ['mage_current', 'mage_boss', 'mage_clear']) {
    const m = { ...activeMage, damage_profile: profile }
    assert.equal(armyHasActiveFrostMage([m]), true, `${profile} counts as active Frost Mage`)
    assert.equal(unitEnablesIceArmour(m, on), true, `${profile} enables Ice Armour when uptime > 0`)
    assert.equal(unitEnablesIceArmour(m, off), false, `${profile} does not enable Ice Armour when uptime === 0`)
  }

  // No Frost Mage, idle Frost Mage (acting = 0), dead Frost Mage, or zero-count Frost Mage all yield 1.0x.
  for (const [label, units] of [
    ['Warrior only', [warrior]],
    ['Idle Frost Mage (acting 0) + Warrior', [idleMage, warrior]],
    ['Dead Frost Mage (present 0) + Warrior', [deadMage, warrior]],
    ['Zero-count Frost Mage + Warrior', [zeroMage, warrior]],
  ]) {
    assert.equal(armyHasActiveFrostMage(units), false, `${label}: no active Frost Mage`)
    assert.equal(armyIceArmourDamageTakenFactor(units, on), 1, `${label}: factor is 1`)
    assert.equal(armyIceArmourMultiplier(units, on), 1, `${label}: multiplier is 1`)
    assert.deepEqual(
      calculateArmyCapacity(units, 7, on, {}),
      calculateArmyCapacity(units, 7, off, {}),
      `${label}: zero Ice Armour durability benefit`,
    )
  }

  // Active Frost Mage + Warrior applies Ice Armour army-wide.
  const mixed = [activeMage, warrior]
  assert.equal(armyHasActiveFrostMage(mixed), true)
  near(armyIceArmourMultiplier(mixed, on), 15 / 11, 'active Frost Mage applies 15/11 multiplier')
  const mixedBase = calculateArmyCapacity(mixed, 7, off, {})
  const mixedOn = calculateArmyCapacity(mixed, 7, on, {})
  near(mixedOn.available, mixedBase.available * (15 / 11), 'mixed army gets full army-wide durability boost')

  // contributionInputs zeroes ice_armour_uptime so per-summon cache stays independent of army-wide buffs.
  assert.equal(contributionInputs(activeMage, on)[2].ice_armour_uptime, 0)
})

test('exact search with Ice Armour matches independent brute-force oracle on balanced and defensive objectives and can flip Frost Mage rankings', () => {
  // Compact 3-minion domain (Frost Mage, Lightning Wraith, Warrior) with 2 sockets so brute-force enumeration is fast and 100% exhaustive.
  const allowedIds = new Set(['frost-mage', 'lightning-wraith', 'warrior'])
  const groups = Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: allowedIds.has(s.id) }]))
  const baseOverrides = {
    spirit: 100,
    free_warriors_from_sceptre: 0,
    effective_level: 7,
    support_sockets: 2,
    groups,
    combat: { ice_armour_uptime: 4 / 6 },
  }

  const preparedBase = prepareMinionComparison(defaultPublicJournal, research, {
    metric: 'averageDps',
    objective: 'balanced',
    includeSupportVariants: false,
    overrides: baseOverrides,
  })
  const numericSupports = preparedBase.snapshot.catalog.supports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name)
  let checkedDirectCount = 0

  for (const objective of ['balanced', 'defensive']) {
    for (const includeSupportVariants of [false, true]) {
      const optimized = compareMinionOptions(defaultPublicJournal, research, {
        metric: 'averageDps',
        objective,
        includeSupportVariants,
        overrides: baseOverrides,
      })
      assert.equal(optimized.completion, 'complete')
      assert.ok(optimized.rows.length > 0)

      // Independent exhaustive oracle: stream EVERY feasible candidate without pruning, avoiding a huge in-memory array.
      let oracleCandidates = 0
      const verifyDirect = checkedDirectCount === 0
      const oracle = rankMinionCandidates(
        consume => {
          searchMusterMinions(preparedBase.snapshot, preparedBase.assumptions, c => {
            oracleCandidates++
            if (verifyDirect && oracleCandidates <= 2000) {
              const direct = calculateArmyMetrics(c.units, 1, preparedBase.assumptions, {}, preparedBase.snapshot.resources.extraShield)
              near(c.metrics.durability, direct.durability, `oracle durability parity for ${c.id}`, 1e-11)
              near(c.metrics.damage.averageDps, direct.damage.averageDps, `oracle DPS parity for ${c.id}`, 1e-11)
              near(c.metrics.freezePressure.averageDps, direct.freezePressure.averageDps, `oracle Freeze parity for ${c.id}`, 1e-11)
              checkedDirectCount++
            }
            consume(c)
          }, undefined, numericSupports)
        },
        'averageDps',
        includeSupportVariants,
        preparedBase.assumptions,
        objective,
      )
      assert.ok(oracleCandidates > 0)

      near(optimized.reference.damage, oracle.reference.damage, `${objective}/${includeSupportVariants} ref damage`, 1e-11)
      near(optimized.reference.durability, oracle.reference.durability, `${objective}/${includeSupportVariants} ref durability`, 1e-11)
      near(optimized.reference.freezePressure, oracle.reference.freezePressure, `${objective}/${includeSupportVariants} ref freeze`, 1e-11)
      assert.equal(optimized.rows.length, oracle.rows.length, `${objective}/${includeSupportVariants} row count`)
      for (let i = 0; i < oracle.rows.length; i++) {
        const opt = optimized.rows[i]
        const exp = oracle.rows[i]
        near(opt.fitScore, exp.fitScore, `${objective}/${includeSupportVariants} row #${i + 1} fitScore`, 1e-11)
        near(opt.durabilityScore, exp.durabilityScore, `${objective}/${includeSupportVariants} row #${i + 1} durabilityScore`, 1e-11)
        assert.deepEqual(
          opt.candidate.allocations.map(a => ({ group: a.group, count: a.count })),
          exp.candidate.allocations.map(a => ({ group: a.group, count: a.count })),
          `${objective}/${includeSupportVariants} row #${i + 1} composition matches oracle`,
        )
      }
    }
  }

  // Verify that enabling Ice Armour (4/6) materially raises Frost Mage lineups and can flip a non-Frost-Mage leader on defensive!
  const flipOverrides = (uptime) => ({
    spirit: 95,
    free_warriors_from_sceptre: 0,
    effective_level: 7,
    support_sockets: 2,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'frost-mage' || s.id === 'warrior' }])),
    combat: { ice_armour_uptime: uptime, shock_uptime: 0 },
  })
  const offDef = compareMinionOptions(defaultPublicJournal, research, { metric: 'singleTarget', objective: 'defensive', overrides: flipOverrides(0) })
  const onDef = compareMinionOptions(defaultPublicJournal, research, { metric: 'singleTarget', objective: 'defensive', overrides: flipOverrides(4 / 6) })
  const warriorOnlyOff = offDef.rows.find(r => r.candidate.allocations.every(a => a.group === 'warrior'))
  const warriorOnlyOn = onDef.rows.find(r => r.candidate.allocations.every(a => a.group === 'warrior'))
  const mageMixOff = offDef.rows.find(r => r.candidate.allocations.some(a => a.group === 'frost-mage') && r.candidate.allocations.some(a => a.group === 'warrior'))
  const mageMixOn = onDef.rows.find(r => r.candidate.allocations.some(a => a.group === 'frost-mage') && r.candidate.allocations.some(a => a.group === 'warrior'))
  assert.ok(warriorOnlyOff && warriorOnlyOn && mageMixOff && mageMixOn, 'Both pure Warrior and Frost Mage + Warrior lineups ranked')
  assert.equal(warriorOnlyOn.candidate.metrics.durability, warriorOnlyOff.candidate.metrics.durability, 'Warrior-only lineup gets zero Ice Armour durability')
  const sameSupportsWithIce = calculateArmyMetrics(mageMixOff.candidate.units, 1, onDef.assumptions, {}, onDef.snapshot.resources.extraShield)
  near(sameSupportsWithIce.durability, mageMixOff.candidate.metrics.durability * (15 / 11), 'Fixed Frost Mage + Warrior supports get exact 15/11 Ice Armour durability')
  assert.ok(mageMixOn.candidate.metrics.durability >= sameSupportsWithIce.durability - 1e-9, 'Optimal defensive Frost Mage + Warrior durability is at least the fixed-support Ice Armour boost (and may add Meat Shield I)')
  assert.ok(mageMixOn.durabilityScore > mageMixOff.durabilityScore, 'Ice Armour raises Frost Mage lineup durability score relative to non-Frost-Mage lineups')
  assert.ok(mageMixOn.fitScore - warriorOnlyOn.fitScore > mageMixOff.fitScore - warriorOnlyOff.fitScore, 'Ice Armour widens Frost Mage advantage over non-Frost-Mage lineup on defensive priority')

  // Also verify with Frost Mage acting = 0 that exact search gives zero Ice Armour benefit and matches oracle!
  const idleOverrides = {
    spirit: 95,
    free_warriors_from_sceptre: 0,
    effective_level: 7,
    support_sockets: 2,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, s.id === 'frost-mage' ? { summoned: true, presence: { present: 1, acting: 0 } } : { summoned: s.id === 'warrior' }])),
    combat: { ice_armour_uptime: 4 / 6 },
  }
  const idleOn = compareMinionOptions(defaultPublicJournal, research, { objective: 'defensive', overrides: idleOverrides })
  const idleOff = compareMinionOptions(defaultPublicJournal, research, { objective: 'defensive', overrides: { ...idleOverrides, combat: { ice_armour_uptime: 0 } } })
  assert.deepEqual(
    idleOn.rows.map(r => ({ allocations: r.candidate.allocations, fitScore: r.fitScore, durability: r.candidate.metrics.durability })),
    idleOff.rows.map(r => ({ allocations: r.candidate.allocations, fitScore: r.fitScore, durability: r.candidate.metrics.durability })),
    'Frost Mage with acting=0 gets zero Ice Armour benefit in exact search',
  )
})

test('compareCustomArmy, attributeMinions, calculation trace, share URL, and CLI all plumb Ice Armour consistently', () => {
  const overrides = {
    spirit: 120,
    free_warriors_from_sceptre: 2,
    effective_level: 7,
    support_sockets: 2,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'frost-mage' || s.id === 'warrior' }])),
    combat: { ice_armour_uptime: 0.667 },
  }
  const comparison = compareMinionOptions(defaultPublicJournal, research, { objective: 'defensive', overrides })
  const top = comparison.rows[0]
  assert.ok(top.candidate.allocations.some(a => a.group === 'frost-mage'), 'Top defensive lineup includes Frost Mage')

  // Attribution tags active Frost Mage with Enables Ice Armour and splits Ice-Armoured capacity additively.
  const breakdowns = attributeMinions(comparison.snapshot, top.candidate, comparison.assumptions, top.hitComponents)
  const mageBreakdown = breakdowns.find(b => b.group === 'frost-mage')
  const warriorBreakdown = breakdowns.find(b => b.group === 'warrior')
  assert.equal(mageBreakdown.enablesIceArmour, true)
  assert.ok(attributionTags(mageBreakdown).includes('Enables Ice Armour'))
  assert.match(attributionLine(top, top.candidate.allocations.findIndex(a => a.group === 'frost-mage'), comparison.metric), /Enables Ice Armour/)
  if (warriorBreakdown) assert.equal(warriorBreakdown.enablesIceArmour, false)
  near(breakdowns.reduce((s, b) => s + b.capacity.available, 0), top.capacity.available, 'attributed capacities sum to army total')

  // compareCustomArmy matches ranked top row identically, and non-Frost-Mage custom army gets 1.0x.
  const customTop = compareCustomArmy(comparison, top.candidate.allocations)
  assert.equal(customTop.status, 'feasible')
  near(customTop.capacity.available, top.capacity.available, 'custom army matches ranked capacity')
  near(customTop.fitScore, top.fitScore, 'custom army matches ranked fitScore')

  const customWarriorOnly = compareCustomArmy(comparison, [{ group: 'warrior', count: 2, supports: [] }])
  assert.equal(customWarriorOnly.status, 'feasible')
  const directWarriorNoIce = calculateArmyCapacity(customWarriorOnly.candidate.units, 1, { ...comparison.assumptions, ice_armour_uptime: 0 }, {})
  assert.equal(customWarriorOnly.capacity.available, directWarriorNoIce.available, 'Warrior-only custom army gets 1.0x durability')

  // Calculation trace shows Ice Armour uptime, active Frost Mage factor, and explicit unscored assumptions.
  const trace = traceLineup(comparison, top.candidate)
  near(trace.iceArmour, iceArmourCapacityMultiplier(0.667), 'trace iceArmour multiplier')
  near(trace.metrics.durability, trace.beforeShock.durability * trace.iceArmour, 'trace durability product')
  const sections = traceSections(comparison, top.candidate, trace)
  const durabilitySection = sections.find(s => s.title === 'Durability')
  assert.ok(durabilitySection)
  const iceLine = durabilitySection.lines.find(l => l.label === 'Ice Armour (opt-in command)')
  const unscoredLine = durabilitySection.lines.find(l => l.label === 'Unscored Ice Armour assumptions')
  assert.ok(iceLine && /40% less Hit damage taken/.test(iceLine.value) && /66\.7% uptime/.test(iceLine.value))
  assert.ok(unscoredLine && /4 m area coverage/.test(unscoredLine.value) && /1 s Frost Mage cast-time/.test(unscoredLine.value) && /retaliation/.test(unscoredLine.value))
  const compact = compactTraceLines(comparison, top.candidate, 1, 'AAA', trace).join('\n')
  assert.match(compact, /Ice Armour ×[\d.]+ \(66\.7% uptime, 40% less Hit damage, Durability only\)/)

  // Trace for Warrior-only lineup under ice_armour_uptime > 0 explains why ×1 applied.
  const warriorTrace = traceLineup(comparison, customWarriorOnly.candidate)
  assert.equal(warriorTrace.iceArmour, 1)
  const warriorDurability = traceSections(comparison, customWarriorOnly.candidate, warriorTrace).find(s => s.title === 'Durability')
  assert.match(warriorDurability.lines.find(l => l.label === 'Ice Armour (opt-in command)').value, /no active Skeletal Frost Mage/)

  // Share URL round-trips combat.ice_armour_uptime cleanly, and omits it when default/unset.
  assert.equal(encodeShareUrl({ overrides: publicDefaultInputs, metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }), '')
  const encoded = encodeShareUrl({
    overrides: { ...publicDefaultInputs, combat: { ice_armour_uptime: 0.667 } },
    metric: 'averageDps',
    objective: 'defensive',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.match(encoded, /combat=ice_armour_uptime:0\.667/)
  const decoded = decodeShareUrl(encoded, research)
  assert.equal(decoded.error, undefined)
  assert.equal(decoded.state.overrides.combat.ice_armour_uptime, 0.667)

  // CLI reports Ice Armour in combat inputs and per-row summary when enabled.
  const dir = mkdtempSync(join(tmpdir(), 'poe2-ice-armour-'))
  try {
    const planningPath = join(dir, 'planning.json')
    writeFileSync(planningPath, JSON.stringify(overrides))
    const cli = fileURLToPath(new URL('minion-estimates.mjs', import.meta.url))
    const output = execFileSync(process.execPath, [cli, '--objective', 'defensive', '--planning', planningPath], { encoding: 'utf8' })
    assert.match(output, /66\.7% opt-in Ice Armour \(Durability only, active Frost Mage required, 4 m area assumed, retaliation and cast time unscored\)/)
    assert.match(output, /#1 Ice Armour \(opt-in command\): ×[\d.]+ Durability \(66\.7% uptime, 40% less Hit damage taken/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
