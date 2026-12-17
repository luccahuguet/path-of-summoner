import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  calculateArmy,
  calculateArmyArmourBreak,
  calculateArmyCapacity,
  calculateArmyDamage,
  calculateArmyHits,
  calculateArmyMetrics,
  disciplineExtraShield,
  effectiveGemLevelWithSupports,
  hasMinionMastery,
  ravenousSwarmArmourBreakOnHit,
} from './src/minion-budget.ts'
import {
  createDefaultPlanningJournal,
  nextSpiritBreakpoints,
  normalizeMinionPlanning,
  reservationGroupSummary,
} from './src/minion-planning.ts'
import { createMinionRankingSearch, evaluateMinionCandidate, minimumPinnedSkillSpirit, unitFor } from './src/minion-search.ts'
import { createMusterRankingSearch, evaluateMusterCandidate } from './src/minion-muster.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { estimateAreaPower } from './src/area-power.ts'
import { estimateAreaCadence } from './src/cadence-kill-time.ts'
import { compactTraceLines, collectTraceSources, traceLineup, traceSections } from './src/minion-trace.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'
import { exportLineupToPobCode, importPobCode } from './src/pob-code.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import { decodeShareUrl, encodeShareUrl, supportToken } from './src/share-url.ts'

const research = loadResolvedMinionCatalog()
const journal = createDefaultPlanningJournal()
const generatedPath = fileURLToPath(new URL('../data/generated/poe2-1.0.0.1.json', import.meta.url))
const generatedData = JSON.parse(readFileSync(generatedPath, 'utf8'))
const iconPath = fileURLToPath(new URL('./public/icons/minion-mastery.webp', import.meta.url))
const iconSourcesPath = fileURLToPath(new URL('./public/icons/sources.json', import.meta.url))

const allGroupIds = research.planning_catalog.skills.map(s => s.id)
const onlyGroups = (enabledIds, extra = {}) => Object.fromEntries(
  allGroupIds.map(id => [id, { summoned: enabledIds.includes(id), ...(extra[id] ?? {}) }]),
)

// Independent brute-force oracle using evaluateMusterCandidate + rankMinionCandidates with zero search pruning.
function bruteForceRank(overrides, { metric = 'averageDps', objective = 'balanced', includeSupportVariants = false, allowedSupports } = {}) {
  const prep = prepareMinionComparison(journal, research, { metric, objective, includeSupportVariants, overrides })
  const { snapshot, assumptions } = prep
  const activeGroups = snapshot.groups.filter(g => g.eligible && g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true))
  const fullSets = snapshot.resources.requireFullSupports
  const pool = (allowedSupports ?? snapshot.catalog.supports
    .filter(s => (fullSets || Object.values(s.coverage).includes('scored')) && !snapshot.resources.excludedSupports.includes(s.name))
    .map(s => s.name))
  const supportByName = new Map(snapshot.catalog.supports.map(s => [s.name, s]))

  // Generate all legal support subsets for each group (ignoring Spirit — checked at army level).
  const supportSubsetsFor = g => {
    const sockets = g.inputs.supportSockets.value
    const legal = pool.map(n => supportByName.get(n)).filter(s => s && s.compatible_groups.includes(g.id))
    const sets = []
    const visit = (idx, chosen, families, exclusions) => {
      if (!fullSets || chosen.length === sockets) sets.push([...chosen].sort())
      if (chosen.length === sockets) return
      for (let i = idx; i < legal.length; i++) {
        const s = legal[i]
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
  }

  const perGroupSubsets = activeGroups.map(supportSubsetsFor)
  const spirit = snapshot.resources.spirit.value
  const skillInventory = snapshot.resources.skillGemsByLevel
  const allCandidates = []

  const enumerate = (gIdx, chosen) => {
    if (gIdx === activeGroups.length) {
      if (!chosen.length) return
      const res = evaluateMusterCandidate(snapshot, assumptions, chosen, objective)
      if (res.candidate) allCandidates.push(res.candidate)
      return
    }
    const g = activeGroups[gIdx]
    // Option 0: omit group
    enumerate(gIdx + 1, chosen)
    // Option 1..max: include group with every legal support subset (and explicit owned skillGemLevel when skillInventory is active)
    const minC = Math.max(1, g.freeCount)
    const gemLevels = skillInventory !== null && g.usesSkillGem && !g.hasCustomEffectiveLevel
      ? Array.from({ length: 20 }, (_, i) => i + 1).filter(lv => skillInventory[lv - 1] > 0 && lv >= g.skill.min_cut_level && lv + snapshot.resources.gemLevelBonus <= 40)
      : [undefined]
    for (const skillGemLevel of gemLevels) {
      const gemField = skillGemLevel === undefined ? {} : { skillGemLevel }
      const minBase = unitFor(g, { group: g.id, count: 1, supports: ['Minion Mastery'], ...gemField }, {}, snapshot.resources.gemLevelBonus).base_spirit
      const rawBase = unitFor(g, { group: g.id, count: 1, supports: [], ...gemField }, {}, snapshot.resources.gemLevelBonus).base_spirit
      const lowestSpirit = Math.min(minBase[1], rawBase[1])
      const maxC = Math.min(g.skill.max_count, lowestSpirit === 0 ? g.skill.max_count : g.freeCount + Math.floor(spirit / lowestSpirit))
      for (let count = minC; count <= maxC; count++) {
        for (const supports of perGroupSubsets[gIdx]) {
          chosen.push({ group: g.id, count, supports, ...gemField })
          enumerate(gIdx + 1, chosen)
          chosen.pop()
        }
      }
    }
  }
  enumerate(0, [])

  const ranked = rankMinionCandidates(consume => {
    for (const c of allCandidates) consume(c)
  }, metric, includeSupportVariants, assumptions, objective)
  return { ranked, allCandidates }
}

test('Minion Mastery extraction, catalog overlay, icon provenance, and PoB2 / GGG .build export round-trip without level double-counting', async () => {
  const raw = generatedData.supports['Minion Mastery']
  assert.ok(raw, 'poe2-1.0.0.1.json contains Minion Mastery')
  assert.equal(raw.granted_effect_id, 'SupportMinionMasteryPlayer')
  assert.equal(raw.gem.base_item_id, 'Metadata/Items/Gems/SupportGemMinionMastery')
  assert.equal(raw.gem.tier.value, 5)
  assert.equal(raw.gem.req_int.value, 100)
  assert.equal(raw.gem.roman_tier.value, 0)
  assert.equal(raw.levels['1'].cost_multiplier, undefined)
  assert.equal(raw.levels['1'].reservation, undefined)
  assert.equal(raw.levels['1'].reservation_multiplier, undefined)
  assert.equal(raw.stat_sets[0].constant_stats['supported_minion_skill_gem_level_+'].value, 1)

  const cat = research.planning_catalog.supports.find(s => s.name === 'Minion Mastery')
  assert.ok(cat, 'planning_catalog contains Minion Mastery')
  assert.equal(cat.tier, 5)
  assert.equal(cat.attribute, 'intelligence')
  assert.equal(cat.attribute_cost, 5)
  assert.equal(cat.family, 'Mastery')
  assert.deepEqual(cat.requires, ['Minion'])
  assert.deepEqual(cat.excludes, ['SingleLevelSkill'])
  assert.deepEqual(cat.coverage, { damage: 'scored', freeze: 'scored', durability: 'scored' })
  assert.equal(cat.compatible_groups.length, 21, 'Minion Mastery is compatible with all 21 modeled groups')
  assert.deepEqual([...cat.compatible_groups].sort(), [...allGroupIds].sort())
  assert.equal(research.model_assumptions.minion_mastery_support.value.supported_minion_skill_gem_level_plus, 1)
  assert.equal(research.model_assumptions.minion_mastery_support.value.max_modeled_effective_level, 40)

  assert.ok(existsSync(iconPath), 'minion-mastery.webp icon exists')
  const iconSources = JSON.parse(readFileSync(iconSourcesPath, 'utf8'))
  assert.ok(iconSources.icons['Minion Mastery'], 'sources.json includes Minion Mastery icon entry')

  // PoB2 export & import round-trip: must pass base level (20), NOT 21, alongside Minion Mastery
  const snap = normalizeMinionPlanning(journal, research, { spirit: 120, effective_level: 20, free_warriors_from_sceptre: 0 })
  const pobCode = await exportLineupToPobCode({
    allocations: [
      { group: 'frost-mage', count: 2, level: 20, supports: ['Minion Mastery', 'Controlled Destruction'] },
    ],
    snapshot: snap,
    commonLevel: 20,
    quality: 0,
  })
  const imported = await importPobCode(pobCode, research)
  assert.equal(imported.ok, true, `PoB2 round-trip import succeeded: ${imported.ok ? '' : imported.error}`)
  assert.equal(imported.sandboxRows.length, 1)
  assert.equal(imported.sandboxRows[0].group, 'frost-mage')
  assert.ok(imported.sandboxRows[0].supports.includes('Minion Mastery'), 'PoB2 round-trip preserves Minion Mastery')
  assert.equal(imported.overrides.effective_level, 20, 'PoB2 round-trip preserves base level 20 without double-counting +1')

  // GGG .build export: preserves base gem level 20 alongside Minion Mastery gem ID
  const ggg = exportGggBuild(
    {
      allocations: [{ group: 'frost-mage', count: 2, level: 20, supports: ['Minion Mastery', 'Controlled Destruction'] }],
      spiritUsed: { min: 76, max: 76 },
    },
    { snapshot: snap, rank: 1, commonLevel: 20 },
  )
  const frostSkill = ggg.build.skills.find(s => s.id === 'Metadata/Items/Gems/SkillGemSkeletalFrostMage')
  assert.ok(frostSkill, 'GGG .build contains Frost Mage skill')
  assert.ok(
    frostSkill.support_skills.includes('Metadata/Items/Gems/SupportGemMinionMastery'),
    'GGG .build exports SupportGemMinionMastery',
  )
  assert.match(frostSkill.additional_text ?? '', /Gem level 20/i, 'GGG .build keeps base level 20 without double-counting +1')
})

test('Minion Mastery +1 combat level scaling matches L+1 across damage, spells, Life, pack counts, Armour Break, Cleric, Spirit breakpoints, custom base_spirit, Lv 40 cap, min_cut_level, and Discipline', () => {
  assert.equal(hasMinionMastery(['Minion Mastery']), true)
  assert.equal(hasMinionMastery([]), false)
  assert.equal(effectiveGemLevelWithSupports(15, ['Minion Mastery']), 16)
  assert.equal(effectiveGemLevelWithSupports(39, ['Minion Mastery']), 40)
  assert.equal(effectiveGemLevelWithSupports(40, ['Minion Mastery']), 40)

  const baseAssumptions = {
    ...research.damage_assumptions,
    enemy_level: 60,
    enemy_armour: 500,
    enemy_cold_resistance: 30,
    enemy_fire_resistance: 30,
    enemy_lightning_resistance: 30,
    enemy_chaos_resistance: 0,
  }

  // 1. Direct calculator parity: Lv 15 + Minion Mastery === Lv 16 + [] across attack, spell, Spectre, and Cleric profiles
  const testCases = [
    { name: 'Skeletal Frost Mage', damage_profile: 'mage_current', base_spirit: [42, 42] },
    { name: 'Skeletal Sniper', damage_profile: 'sniper', base_spirit: [32, 32] },
    { name: 'Skeletal Warrior', damage_profile: 'warrior', base_spirit: [21, 21] },
    { name: 'Skeletal Reaver', damage_profile: 'reaver', base_spirit: [32, 32] },
    { name: 'Skeletal Brute', damage_profile: 'brute', base_spirit: [54, 54] },
    { name: 'Skeletal Arsonist', damage_profile: 'arsonist', base_spirit: [41, 41] },
    { name: 'Skeletal Storm Mage', damage_profile: 'storm_mage', base_spirit: [41, 41] },
    { name: 'Skeletal Cleric', damage_profile: 'cleric', base_spirit: [21, 21] },
    { name: 'Infernal Hound', damage_profile: 'hound', base_spirit: [0, 0] },
    { name: 'Rhoa Companion', damage_profile: 'rhoa_companion', base_spirit: [100, 100] },
    { name: 'Frost Wraith', damage_profile: 'frost_wraith', base_spirit: [59, 59], spectre: true },
    { name: 'Vaal Guard', damage_profile: 'vaal_guard', base_spirit: [32, 32], spectre: true },
  ]
  for (const tc of testCases) {
    const withMastery = { ...tc, count: 1, effective_level: 15, supports: ['Minion Mastery'], role: 'Test' }
    const nextLevel = { ...tc, count: 1, effective_level: 16, supports: [], role: 'Test' }
    assert.deepEqual(
      calculateArmyDamage([withMastery], 1, baseAssumptions, {}),
      calculateArmyDamage([nextLevel], 1, baseAssumptions, {}),
      `${tc.name}: Lv 15 + Minion Mastery damage === Lv 16`,
    )
    assert.deepEqual(
      calculateArmyCapacity([withMastery], 1, baseAssumptions, {}, 62),
      calculateArmyCapacity([nextLevel], 1, baseAssumptions, {}, 62),
      `${tc.name}: Lv 15 + Minion Mastery capacity === Lv 16`,
    )
    assert.deepEqual(
      calculateArmyMetrics([withMastery], 1, baseAssumptions, {}, 62),
      calculateArmyMetrics([nextLevel], 1, baseAssumptions, {}, 62),
      `${tc.name}: Lv 15 + Minion Mastery metrics === Lv 16`,
    )
  }

  // 2. Duplicate Minion Mastery throws cleanly
  assert.throws(
    () => calculateArmyHits([{ name: 'Skeletal Sniper', count: 1, base_spirit: [32, 32], damage_profile: 'sniper', effective_level: 15, supports: ['Minion Mastery', 'Minion Mastery'], role: 'Dup' }], 1, baseAssumptions, {}),
    /Duplicate Minion Mastery/,
  )

  // 3. Ravenous Swarm Swarm-count breakpoints (8->9, 16->17, 24->25, 32->33) + Armour Break scaling
  for (const [baseLv, expectedBaseSwarms, expectedMasterySwarms] of [[8, 3, 4], [16, 4, 5], [24, 5, 6], [32, 6, 7]]) {
    const snap = normalizeMinionPlanning(journal, research, {
      spirit: 100,
      effective_level: Math.min(20, baseLv),
      gem_level_bonus: Math.max(0, baseLv - 20),
      groups: onlyGroups(['ravenous-swarm']),
    })
    const swarmGroup = snap.groups.find(g => g.id === 'ravenous-swarm')
    const baseUnit = unitFor(swarmGroup, { group: 'ravenous-swarm', count: 1, supports: [] }, {}, snap.resources.gemLevelBonus)
    const masteryUnit = unitFor(swarmGroup, { group: 'ravenous-swarm', count: 1, supports: ['Minion Mastery'] }, {}, snap.resources.gemLevelBonus)
    assert.equal(baseUnit.actors_per_count, expectedBaseSwarms, `Ravenous Swarm Lv ${baseLv} has ${expectedBaseSwarms} swarms`)
    assert.equal(masteryUnit.actors_per_count, expectedMasterySwarms, `Ravenous Swarm Lv ${baseLv} + Minion Mastery crosses to ${expectedMasterySwarms} swarms`)
    const abBase = calculateArmyArmourBreak([baseUnit], 1, baseAssumptions, {})
    const abMastery = calculateArmyArmourBreak([masteryUnit], 1, baseAssumptions, {})
    const expectedRatio = (expectedMasterySwarms * ravenousSwarmArmourBreakOnHit[baseLv]) / (expectedBaseSwarms * ravenousSwarmArmourBreakOnHit[baseLv - 1])
    assert.ok(Math.abs(abMastery.armourBreakPerSecond / abBase.armourBreakPerSecond - expectedRatio) < 1e-9, `Ravenous Swarm Lv ${baseLv} -> ${baseLv + 1} Armour Break scales by both swarm count and per-hit table`)
  }

  // 4. Wolf Pack wolf-count breakpoints (6->7, 12->13, 18->19, 24->25, 30->31, 36->37)
  for (const [baseLv, expectedBaseWolves, expectedMasteryWolves] of [[6, 3, 4], [12, 4, 5], [18, 5, 6], [24, 6, 7], [30, 7, 8], [36, 8, 9]]) {
    const snap = normalizeMinionPlanning(journal, research, {
      spirit: 100,
      effective_level: 14,
      groups: onlyGroups(['wolf-pack'], { 'wolf-pack': { effective_level: baseLv } }),
    })
    const wolfGroup = snap.groups.find(g => g.id === 'wolf-pack')
    const baseUnit = unitFor(wolfGroup, { group: 'wolf-pack', count: 1, supports: [] })
    const masteryUnit = unitFor(wolfGroup, { group: 'wolf-pack', count: 1, supports: ['Minion Mastery'] })
    assert.equal(baseUnit.actors_per_count, expectedBaseWolves, `Wolf Pack Lv ${baseLv} has ${expectedBaseWolves} wolves`)
    assert.equal(masteryUnit.actors_per_count, expectedMasteryWolves, `Wolf Pack Lv ${baseLv} + Minion Mastery has ${expectedMasteryWolves} wolves`)
  }

  // 5. Skeletal Cleric Life + Spirit breakpoints (20->21: 20->19, 25->26: 19->18)
  for (const [baseLv, baseCost, masteryCost] of [[20, 20, 19], [25, 19, 18]]) {
    const snap = normalizeMinionPlanning(journal, research, {
      spirit: 100,
      effective_level: 20,
      gem_level_bonus: baseLv - 20,
      groups: onlyGroups(['cleric']),
    })
    const cleric = snap.groups.find(g => g.id === 'cleric')
    const uBase = unitFor(cleric, { group: 'cleric', count: 1, supports: [] }, {}, snap.resources.gemLevelBonus)
    const uMastery = unitFor(cleric, { group: 'cleric', count: 1, supports: ['Minion Mastery'] }, {}, snap.resources.gemLevelBonus)
    assert.equal(uBase.base_spirit[1], baseCost, `Cleric Lv ${baseLv} base Spirit ${baseCost}`)
    assert.equal(uMastery.base_spirit[1], masteryCost, `Cleric Lv ${baseLv} + Minion Mastery Spirit ${masteryCost}`)
    assert.ok(
      calculateArmyCapacity([uMastery], 1, baseAssumptions, {}).available > calculateArmyCapacity([uBase], 1, baseAssumptions, {}).available,
      `Cleric Lv ${baseLv} + Minion Mastery increases Life pool`,
    )
    assert.equal(calculateArmyHits([uMastery], 1, baseAssumptions, {}).length, 0, 'Cleric still has 0 modeled hits')
  }

  // 6. Custom base_spirit override is strictly preserved even at Spirit-breakpoint level (Lv 20 Frost Mage)
  const customSpiritSnap = normalizeMinionPlanning(journal, research, {
    spirit: 100,
    effective_level: 20,
    free_warriors_from_sceptre: 0,
    groups: onlyGroups(['frost-mage'], { 'frost-mage': { base_spirit: [50, 50] } }),
  })
  const frostCustom = customSpiritSnap.groups.find(g => g.id === 'frost-mage')
  const frostCustomMastery = unitFor(frostCustom, { group: 'frost-mage', count: 1, supports: ['Minion Mastery'] })
  assert.deepEqual(frostCustomMastery.base_spirit, [50, 50], 'Custom base_spirit override is preserved with Minion Mastery')
  assert.ok(
    reservationGroupSummary(customSpiritSnap, frostCustom, undefined, ['Minion Mastery']).includes('50 Spirit'),
    'reservationGroupSummary preserves custom base_spirit with Minion Mastery',
  )

  // 7. Lv 40 ceiling: no throw, zero extra damage/Life/Spirit/pack size
  const lv40Snap = normalizeMinionPlanning(journal, research, {
    spirit: 100,
    effective_level: 20,
    gem_level_bonus: 20,
    free_warriors_from_sceptre: 0,
    groups: onlyGroups(['frost-mage', 'ravenous-swarm']),
  })
  const frost40 = lv40Snap.groups.find(g => g.id === 'frost-mage')
  const f40Base = unitFor(frost40, { group: 'frost-mage', count: 1, supports: [] }, {}, 20)
  const f40Mastery = unitFor(frost40, { group: 'frost-mage', count: 1, supports: ['Minion Mastery'] }, {}, 20)
  assert.deepEqual(f40Mastery.base_spirit, f40Base.base_spirit, 'Lv 40 Frost Mage Spirit unchanged by Minion Mastery')
  assert.deepEqual(
    calculateArmyMetrics([f40Mastery], 1, baseAssumptions, {}),
    calculateArmyMetrics([f40Base], 1, baseAssumptions, {}),
    'Lv 40 Frost Mage metrics strictly unchanged by Minion Mastery',
  )
  // Area Power & Cadence parity at Lv 15 + Minion Mastery === Lv 16
  const snap15 = normalizeMinionPlanning(journal, research, { spirit: 100, effective_level: 15, free_warriors_from_sceptre: 0, groups: onlyGroups(['frost-mage']) })
  const snap16 = normalizeMinionPlanning(journal, research, { spirit: 100, effective_level: 16, free_warriors_from_sceptre: 0, groups: onlyGroups(['frost-mage']) })
  const u15m = unitFor(snap15.groups.find(g => g.id === 'frost-mage'), { group: 'frost-mage', count: 2, supports: ['Minion Mastery'] })
  const u16 = unitFor(snap16.groups.find(g => g.id === 'frost-mage'), { group: 'frost-mage', count: 2, supports: [] })
  assert.deepEqual(
    estimateAreaPower({ units: [u15m], assumptions: baseAssumptions, extraShield: 0, baseLevel: 60 }),
    estimateAreaPower({ units: [u16], assumptions: baseAssumptions, extraShield: 0, baseLevel: 60 }),
    'estimateAreaPower matches Lv 16 exactly for Lv 15 + Minion Mastery',
  )
  assert.deepEqual(
    estimateAreaCadence({ units: [u15m], assumptions: baseAssumptions, extraShield: 0 }, 60),
    estimateAreaCadence({ units: [u16], assumptions: baseAssumptions, extraShield: 0 }, 60),
    'estimateAreaCadence matches Lv 16 exactly for Lv 15 + Minion Mastery',
  )

  // 8. Never unlocks min_cut_level (common effective_level 8 keeps Reaver locked)
  const snapLv8 = normalizeMinionPlanning(journal, research, { spirit: 100, effective_level: 8, free_warriors_from_sceptre: 0 })
  assert.equal(snapLv8.groups.find(g => g.id === 'reaver').eligible, false, 'Minion Mastery never unlocks Reaver (min_cut_level 9) at Gem level 8')

  // 9. Never scales Stoic Sceptre Discipline ES
  const snapDisc = normalizeMinionPlanning(journal, research, {
    spirit: 100,
    effective_level: 15,
    free_warriors_from_sceptre: 0,
    discipline_level: 7,
    groups: onlyGroups(['warrior']),
  })
  assert.equal(snapDisc.resources.extraShield, disciplineExtraShield(7))
  const wDisc = unitFor(snapDisc.groups.find(g => g.id === 'warrior'), { group: 'warrior', count: 1, supports: ['Minion Mastery'] })
  const wDiscBase16 = unitFor(
    normalizeMinionPlanning(journal, research, { spirit: 100, effective_level: 16, free_warriors_from_sceptre: 0, discipline_level: 7, groups: onlyGroups(['warrior']) }).groups.find(g => g.id === 'warrior'),
    { group: 'warrior', count: 1, supports: [] },
  )
  const capMastery = calculateArmyCapacity([wDisc], 1, baseAssumptions, {}, snapDisc.resources.extraShield)
  const capLv16 = calculateArmyCapacity([wDiscBase16], 1, baseAssumptions, {}, disciplineExtraShield(7))
  const capDiscLv8 = calculateArmyCapacity([wDiscBase16], 1, baseAssumptions, {}, disciplineExtraShield(8))
  assert.deepEqual(capMastery, capLv16, 'Discipline stays at Lv 7 ES (+62) with Minion Mastery')
  assert.ok(capMastery.available < capDiscLv8.available, 'Discipline does NOT gain +1 to Lv 8 (+74) from Minion Mastery')
})

test('Exact search matches brute-force oracle 100% across Spirit breakpoints, extra minions, Muster tight budgets, variants, full supports, Tier 5 gating, Int limits, Ravenous Swarm breakpoints, and Lv 40 cap', () => {
  const smallSupportPool = ['Controlled Destruction', 'Elemental Penetration', 'Feeding Frenzy II', 'Meat Shield I', 'Muster', 'Minion Mastery', 'Rapid Casting II', 'Brutality II', 'Rage I', 'Armour Demolisher II']
  const excludeExcept = keep => research.planning_catalog.supports.map(s => s.name).filter(n => !keep.includes(n))

  const assertOracleParity = (label, overrides, options = {}) => {
    const actual = compareMinionOptions(journal, research, { ...options, overrides })
    const { ranked } = bruteForceRank(overrides, options)
    assert.equal(actual.rows.length, ranked.rows.length, `${label}: ranked row count matches oracle (${actual.rows.length} vs ${ranked.rows.length})`)
    for (let i = 0; i < ranked.rows.length; i++) {
      assert.equal(actual.rows[i].candidate.id, ranked.rows[i].candidate.id, `${label}: rank #${i + 1} candidate ID matches oracle`)
      assert.ok(Math.abs(actual.rows[i].fitScore - ranked.rows[i].fitScore) < 1e-9, `${label}: rank #${i + 1} fitScore matches oracle`)
      assert.deepEqual(actual.rows[i].candidate.resources.spirit, ranked.rows[i].candidate.resources.spirit, `${label}: rank #${i + 1} exact Spirit matches oracle`)
    }
    return actual
  }

  // Case A: Tight single-minion Spirit breakpoint (Frost Mage Lv 20: 39 base -> 38 with Minion Mastery at spirit = 38)
  const tightSingle = assertOracleParity('Tight single Frost Mage Lv 20 at 38 Spirit', {
    spirit: 38,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    support_sockets: 2,
    groups: onlyGroups(['frost-mage']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Elemental Penetration', 'Minion Mastery', 'Meat Shield I']),
  })
  assert.ok(tightSingle.rows.length > 0, 'Frost Mage Lv 20 fits in 38 Spirit via Minion Mastery')
  assert.equal(tightSingle.rows[0].candidate.resources.spirit.max, 38)
  assert.ok(tightSingle.rows[0].candidate.allocations[0].supports.includes('Minion Mastery'))

  // Case B: Multi-minion extra-copy Spirit breakpoint (2 Frost Mages at 76 Spirit: 2×38 = 76 vs 1×39)
  const extraCopy = assertOracleParity('2 Frost Mages Lv 20 fit in 76 Spirit via Minion Mastery', {
    spirit: 76,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    support_sockets: 2,
    groups: onlyGroups(['frost-mage']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Elemental Penetration', 'Minion Mastery', 'Feeding Frenzy II']),
  })
  assert.equal(extraCopy.rows[0].candidate.allocations[0].count, 2, '2 Frost Mages win at 76 Spirit using Minion Mastery')
  assert.equal(extraCopy.rows[0].candidate.resources.spirit.max, 76)
  assert.ok(extraCopy.rows[0].candidate.allocations[0].supports.includes('Minion Mastery'))

  // Case C: Tight 2-type Muster breakpoint (Frost Mage Lv 20 39->38 + Warrior Lv 20 20->19 = 57 Spirit)
  const musterTight = assertOracleParity('Frost Mage + Warrior Lv 20 Muster at 57 Spirit', {
    spirit: 57,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    warrior_follows_common_level: true,
    support_sockets: 2,
    required_groups: ['frost-mage', 'warrior'],
    groups: onlyGroups(['frost-mage', 'warrior']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Muster', 'Minion Mastery', 'Rage I']),
  })
  assert.ok(musterTight.rows.length > 0, 'Pinned Frost Mage + Warrior Lv 20 fit in 57 Spirit via Minion Mastery on both')
  assert.equal(musterTight.rows[0].candidate.resources.spirit.max, 57)
  assert.ok(musterTight.rows[0].candidate.allocations.every(a => a.supports.includes('Minion Mastery')))
  assert.ok(!musterTight.diagnostics.some(d => d.code === 'pinned-spirit'), 'No false pinned-spirit diagnostic when Minion Mastery makes pins fit')

  // Case D: Mixed varying-cost multi-group budget (shared mode, variant mode, AND require_full_supports: true)
  const mixedOverrides = {
    spirit: 76,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    warrior_follows_common_level: true,
    support_sockets: 2,
    groups: onlyGroups(['frost-mage', 'warrior', 'cleric']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Muster', 'Minion Mastery', 'Meat Shield I', 'Rage I']),
  }
  assertOracleParity('Mixed 3-group varying-cost shared mode', mixedOverrides, { includeSupportVariants: false })
  assertOracleParity('Mixed 3-group varying-cost variant mode', mixedOverrides, { includeSupportVariants: true })
  assertOracleParity('Mixed 3-group varying-cost full supports', { ...mixedOverrides, require_full_supports: true }, { includeSupportVariants: false })

  // Case E: Non-breakpoint level (Lv 15) + Ravenous Swarm breakpoint (Lv 8 -> 9: 3 -> 4 Swarms)
  assertOracleParity('Non-breakpoint Lv 15 multi-group', {
    spirit: 90,
    free_warriors_from_sceptre: 0,
    effective_level: 15,
    warrior_follows_common_level: true,
    support_sockets: 2,
    groups: onlyGroups(['frost-mage', 'warrior']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Elemental Penetration', 'Minion Mastery', 'Muster', 'Rage I']),
  })
  const swarmBp = assertOracleParity('Ravenous Swarm Lv 8 -> 9 breakpoint', {
    spirit: 70,
    free_warriors_from_sceptre: 0,
    effective_level: 8,
    warrior_follows_common_level: true,
    support_sockets: 2,
    groups: onlyGroups(['ravenous-swarm', 'warrior']),
    excluded_supports: excludeExcept(['Minion Mastery', 'Brutality II', 'Rage I', 'Armour Demolisher II']),
  })
  const swarmTop = swarmBp.rows[0].candidate.allocations.find(a => a.group === 'ravenous-swarm')
  if (swarmTop?.supports.includes('Minion Mastery')) {
    const swarmUnit = swarmBp.rows[0].candidate.units.find(u => u.damage_profile === 'ravenous_swarm')
    assert.equal(swarmUnit.actors_per_count, 4, 'Ravenous Swarm Lv 8 with Minion Mastery runs 4 Swarms')
  }

  // Case F: Tier 5 gating (support_gems_by_level) & +5 Int attribute cap
  const tier4Only = assertOracleParity('support_gems_by_level Lv 4 gates out Tier 5 Minion Mastery', {
    spirit: 76,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    support_sockets: 2,
    support_gems_by_level: { 4: 4 },
    groups: onlyGroups(['frost-mage']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Elemental Penetration', 'Minion Mastery']),
  })
  assert.equal(tier4Only.rows[0].candidate.allocations[0].count, 1, 'Without Lv 5 gem, only 1 Frost Mage fits in 76 Spirit')
  assert.ok(!tier4Only.rows[0].candidate.allocations[0].supports.includes('Minion Mastery'))

  const oneTier5 = assertOracleParity('support_gems_by_level {4:3, 5:1} caps Minion Mastery to 1 copy across 2 groups', {
    spirit: 58,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    warrior_follows_common_level: true,
    support_sockets: 2,
    support_gems_by_level: { 4: 3, 5: 1 },
    groups: onlyGroups(['frost-mage', 'warrior']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Minion Mastery', 'Muster', 'Rage I']),
  })
  assert.ok(oneTier5.rows.length > 0)
  for (const row of oneTier5.rows) {
    const masteryCount = row.candidate.allocations.filter(a => a.supports.includes('Minion Mastery')).length
    assert.ok(masteryCount <= 1, 'At most 1 group uses Tier 5 Minion Mastery when only 1 Lv 5 gem is owned')
  }

  assertOracleParity('attributes Int: 5 limits Int supports including Minion Mastery', {
    spirit: 76,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    support_sockets: 2,
    attributes: { intelligence: 5 },
    groups: onlyGroups(['frost-mage']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Elemental Penetration', 'Minion Mastery']),
  })

  // Case G: Lv 40 ceiling — partial-mode tie-break drops dead Minion Mastery (0 bonus)
  const lv40Result = assertOracleParity('Lv 40 ceiling drops dead Minion Mastery in partial mode', {
    spirit: 80,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    gem_level_bonus: 20,
    support_sockets: 2,
    groups: onlyGroups(['frost-mage']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Minion Mastery']),
  })
  assert.deepEqual(
    lv40Result.rows[0].candidate.allocations[0].supports,
    ['Controlled Destruction'],
    'Dead Minion Mastery at Lv 40 is dropped in favor of fewer supports',
  )

  // Case H: skill_gems_by_level interaction with Spirit-breakpoint Minion Mastery
  const skillInvOverrides = {
    spirit: 68,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    skill_gems_by_level: { 19: 1, 20: 1 },
    support_sockets: 2,
    groups: onlyGroups(['frost-mage', 'sniper']),
    excluded_supports: excludeExcept(['Controlled Destruction', 'Minion Mastery', 'Brutality II']),
  }
  const skillInvRes = compareMinionOptions(journal, research, { overrides: skillInvOverrides })
  // Frost Mage Lv 20 (39 -> 38 with Minion Mastery) + Sniper Lv 19 (30) = 68 Spirit fits!
  const dualRow = skillInvRes.rows.find(r => r.candidate.allocations.length === 2)
  assert.ok(dualRow, 'skill_gems_by_level finds Frost Mage Lv 20 (+Minion Mastery: 38) + Sniper Lv 19 (30) = 68 Spirit')
  assert.equal(dualRow.candidate.resources.spirit.max, 68)
  const fmDual = dualRow.candidate.allocations.find(a => a.group === 'frost-mage')
  assert.equal(fmDual.skillGemLevel, 20)
  assert.ok(fmDual.supports.includes('Minion Mastery'))
})

test('Trace, Super copy, Sandbox compareCustomArmy, nextSpiritBreakpoints, and share URL handle Minion Mastery cleanly', () => {
  const overrides = {
    spirit: 76,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    support_sockets: 2,
    groups: onlyGroups(['frost-mage']),
    excluded_supports: research.planning_catalog.supports.map(s => s.name).filter(n => !['Controlled Destruction', 'Minion Mastery'].includes(n)),
  }
  const comp = compareMinionOptions(journal, research, { overrides })
  const top = comp.rows[0].candidate
  assert.equal(top.allocations[0].count, 2)
  assert.ok(top.allocations[0].supports.includes('Minion Mastery'))

  // Trace & sources
  const trace = traceLineup(comp, top)
  const sections = traceSections(comp, top, trace)
  const sources = collectTraceSources(sections)
  assert.ok(sources.some(s => s.source.title.includes('Minion Mastery')), 'Trace sources include Minion Mastery')
  const unitSection = sections[0].sections[0]
  assert.ok(unitSection.lines.some(l => l.label === 'Gem level' && l.value.includes('21') && l.value.includes('+ 1 from Minion Mastery')), 'Unit trace shows effective level 21 (+1 from Minion Mastery)')
  assert.ok(unitSection.sections[0].lines[0].label.includes('gem level 21') && unitSection.sections[0].lines[0].label.includes('Minion Mastery'), 'Hit trace shows Base hit at gem level 21 with Minion Mastery')
  const durabilitySection = sections.find(s => s.title === 'Durability')
  assert.ok(durabilitySection.lines[0].value.includes('gem level 21') && durabilitySection.lines[0].value.includes('Minion Mastery'), 'Durability trace shows Ally Life at gem level 21 with Minion Mastery')

  const compact = compactTraceLines(comp, top, 1, '2FM', trace)
  assert.ok(compact.some(line => line.includes('21 (base 20 + 1 Minion Mastery)')), 'compactTraceLines annotates Minion Mastery')

  // Super copy
  const md = buildSuperCopyMarkdown({ result: comp, rowIndex: 0 })
  assert.ok(md.includes('21 (base 20 + 1 from Minion Mastery)'), 'Super copy shows effective level 21 (+1 from Minion Mastery)')
  assert.ok(md.includes('Minion Mastery (+1 to Level of Supported Minion Skills)'), 'Super copy cites Minion Mastery source')

  // Breakpoints & Sandbox
  const bp = nextSpiritBreakpoints(comp.snapshot, top.allocations, top.resources.spirit.remaining)
  assert.equal(bp.additions[0].maxCost, 38, 'nextSpiritBreakpoints uses lowered 38 Spirit cost with Minion Mastery')
  assert.equal(bp.additions[0].extraSpiritNeeded, 38)

  const custom = compareCustomArmy(comp, [{ group: 'frost-mage', count: 2, supports: ['Controlled Destruction', 'Minion Mastery'] }])
  assert.equal(custom.status, 'feasible')
  assert.equal(custom.matchedRank, 1)
  assert.equal(custom.candidate.resources.spirit.max, 76)
  assert.equal(custom.breakpoints.additions[0].maxCost, 38)

  // Lv 40 trace annotation
  const lv40Overrides = { spirit: 80, free_warriors_from_sceptre: 0, effective_level: 20, gem_level_bonus: 20, support_sockets: 2, groups: onlyGroups(['frost-mage']) }
  const lv40Comp = compareMinionOptions(journal, research, { overrides: lv40Overrides })
  const lv40Eval = evaluateMinionCandidate(lv40Comp.snapshot, lv40Comp.assumptions, [{ group: 'frost-mage', count: 1, supports: ['Minion Mastery'] }])
  assert.ok(lv40Eval.candidate)
  const lv40Sections = traceSections(lv40Comp, lv40Eval.candidate)
  assert.ok(lv40Sections[0].sections[0].lines.some(l => l.label === 'Gem level' && l.value.includes('capped at Lv 40')), 'Lv 40 trace explicitly notes capped at Lv 40')

  // Share URL nosup=minion-mastery round-trip
  assert.equal(supportToken('Minion Mastery'), 'minion-mastery')
  const url = encodeShareUrl({
    overrides: { excluded_supports: ['Minion Mastery'] },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  }, research)
  assert.ok(url.includes('nosup=minion-mastery'), `Share URL encodes nosup=minion-mastery: ${url}`)
  const decoded = decodeShareUrl(url, research)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides.excluded_supports, ['Minion Mastery'])
})

test('Codex r1 edge cases: Lv 40 owned-gem tie-break, replay cache key on custom base_spirit, excluded Mastery extreme efficiency, shared Tier-5 pinned Spirit, and GGG .build pack counts', () => {
  // 1. Owned-gem pruning at Lv 40: Lv 19 + 20 (+ Mastery -> 40) ties Lv 20 + 20 (+ Mastery -> 40) and wins candidate.id tie-break
  //    in both grouped and support-variant modes, matching explicit-gem exhaustive brute-force oracle.
  const allSupports = research.planning_catalog.supports.map(s => s.name)
  const lv40TieOverrides = {
    spirit: 35,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    gem_level_bonus: 20,
    skill_gems_by_level: { 19: 1, 20: 1 },
    support_sockets: 2,
    require_full_supports: true,
    excluded_supports: allSupports.filter(n => n !== 'Minion Mastery' && n !== 'Rapid Casting II'),
    groups: onlyGroups(['frost-mage']),
  }
  for (const includeSupportVariants of [false, true]) {
    const actual = compareMinionOptions(journal, research, { includeSupportVariants, overrides: lv40TieOverrides })
    const oracle = bruteForceRank(lv40TieOverrides, { includeSupportVariants, allowedSupports: ['Minion Mastery', 'Rapid Casting II'] })
    assert.deepEqual(
      actual.rows.map(r => r.candidate.id),
      oracle.ranked.rows.map(r => r.candidate.id),
      `Lv 40 owned-gem tie-break matches explicit-gem oracle (includeSupportVariants=${includeSupportVariants})`,
    )
    assert.equal(actual.rows[0].candidate.allocations[0].skillGemLevel, 19, 'Lv 19 wins candidate.id tie-break ahead of Lv 20')
    if (includeSupportVariants) {
      assert.deepEqual(actual.rows.map(r => r.candidate.allocations[0].skillGemLevel), [19, 20], 'Variant mode preserves both Lv 19 and Lv 20')
    }
  }

  // 2. Prepared-loadout cache key must distinguish explicit base_spirit override matching the default base cost on replay.
  const replayPrep = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 38,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      support_sockets: 2,
      groups: onlyGroups(['frost-mage']),
    },
  })
  const replaySearch = createMinionRankingSearch(replayPrep.snapshot, replayPrep.assumptions, 'averageDps', true, false)
  const firstCandidates = []
  replaySearch({}, c => firstCandidates.push(c))
  assert.ok(firstCandidates.some(c => c.allocations[0]?.supports.includes('Minion Mastery')), 'First run at 38 Spirit emits Mastery candidate (39 -> 38)')

  const frostGroup = replayPrep.snapshot.groups.find(g => g.id === 'frost-mage')
  frostGroup.hasCustomBaseSpirit = true
  frostGroup.inputs.baseSpirit = { ...frostGroup.inputs.baseSpirit, value: [39, 39], source: 'override' }
  const secondCandidates = []
  replaySearch({}, c => secondCandidates.push(c))
  const secondNonEmpty = secondCandidates.filter(c => c.allocations.some(a => a.count > 0))
  assert.equal(secondNonEmpty.length, 0, 'Replay after setting explicit base_spirit [39, 39] must NOT reuse cached 38-Spirit Mastery loadout')

  // 3. Excluded Minion Mastery must not price Mastery or abort search when Mastery cost would round to 0 under extreme efficiency.
  const extremeEffResult = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 10,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      support_sockets: 2,
      excluded_supports: ['Minion Mastery'],
      reservation_efficiency: { custom: [{ id: 'extreme-test', name: 'Extreme test', scope: 'group', group: 'frost-mage', percent: 7600 }] },
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.ok(extremeEffResult.rows.length > 0, 'Search with excluded Minion Mastery succeeds at 7600% efficiency (39 -> 1 Spirit)')
  assert.equal(extremeEffResult.rows[0].candidate.allocations[0].supports.includes('Minion Mastery'), false)

  // 3b. max_support_gems: 0 (without excluding Mastery) must also skip pricing Mastery in regular search and Muster preflight.
  const zeroCapResult = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 10,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      support_sockets: 2,
      max_support_gems: 0,
      reservation_efficiency: { custom: [{ id: 'extreme-test-cap0', name: 'Extreme test cap 0', scope: 'group', group: 'frost-mage', percent: 7600 }] },
      groups: onlyGroups(['frost-mage']),
    },
  })
  assert.equal(zeroCapResult.rows.length, 10, 'max_support_gems: 0 returns 10 rows at 7600% efficiency without pricing Mastery')

  // 3c. Pass 1 with owned Lv 20 gem and both sockets occupied by fixedSupports must not price Mastery in baseMonotonic/prepareLoadouts.
  const fixedSocketsPrep = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 10,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      skill_gems_by_level: { 20: 1 },
      support_sockets: 2,
      reservation_efficiency: { custom: [{ id: 'extreme-test-fixed', name: 'Extreme test fixed', scope: 'group', group: 'frost-mage', percent: 7600 }] },
      groups: onlyGroups(['frost-mage']),
    },
  })
  const fixedSearch = createMinionRankingSearch(fixedSocketsPrep.snapshot, fixedSocketsPrep.assumptions, 'averageDps', true, false)
  const fixedFound = []
  fixedSearch(
    { fixedSupports: { 'frost-mage': ['Controlled Destruction', 'Rapid Casting II'] } },
    c => { if (c.allocations.some(a => a.count > 0)) fixedFound.push(c) },
    undefined,
    undefined,
    'averageDps',
  )
  assert.ok(fixedFound.length > 0, 'Pass 1 with occupied fixedSockets completes without pricing Mastery')

  // 3d. Fixed Controlled Destruction + 5 Int limit (open socket but 0 Int left for Mastery) at 7600% efficiency must not crash prepareLoadouts or baseMonotonic.
  const fixedIntPrep = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 10,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      skill_gems_by_level: { 20: 1 },
      support_sockets: 2,
      attributes: { intelligence: 5 },
      reservation_efficiency: { custom: [{ id: 'extreme-test-int5', name: 'Extreme test int5', scope: 'group', group: 'frost-mage', percent: 7600 }] },
      groups: onlyGroups(['frost-mage']),
    },
  })
  const fixedIntSearch = createMinionRankingSearch(fixedIntPrep.snapshot, fixedIntPrep.assumptions, 'averageDps', true, false)
  const fixedIntFound = []
  fixedIntSearch(
    { fixedSupports: { 'frost-mage': ['Controlled Destruction'] } },
    c => { if (c.allocations.some(a => a.count > 0)) fixedIntFound.push(c) },
    undefined,
    undefined,
    'averageDps',
  )
  assert.ok(fixedIntFound.length > 0, 'Fixed Controlled Destruction + 5 Int limit succeeds at 7600% efficiency without pricing Mastery')

  // 3e. Fixed Minion Mastery with max_support_gems: 0 must NOT bypass the zero-gem cap or price Mastery.
  const fixedMasteryZeroPrep = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 10,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      support_sockets: 2,
      max_support_gems: 0,
      reservation_efficiency: { custom: [{ id: 'extreme-test-fm0', name: 'Extreme test fm0', scope: 'group', group: 'frost-mage', percent: 7600 }] },
      groups: onlyGroups(['frost-mage']),
    },
  })
  const fixedMasteryZeroSearch = createMinionRankingSearch(fixedMasteryZeroPrep.snapshot, fixedMasteryZeroPrep.assumptions, 'averageDps', true, false)
  const fixedMasteryZeroFound = []
  fixedMasteryZeroSearch(
    { fixedSupports: { 'frost-mage': ['Minion Mastery'] } },
    c => { if (c.allocations.some(a => a.count > 0)) fixedMasteryZeroFound.push(c) },
  )
  assert.equal(fixedMasteryZeroFound.length, 0, 'Fixed Minion Mastery under max_support_gems: 0 yields 0 candidates without throwing')

  // 3f. Muster preflight with one Tier 5 gem total (support_gems_by_level: { 5: 1 }) cannot supply both Muster + Mastery (or a 2-socket full set) at 7600% efficiency.
  const musterTier5Prep = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 30,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      support_sockets: 2,
      support_gems_by_level: { 5: 1 },
      reservation_efficiency: { custom: [{ id: 'extreme-test-muster-t5', name: 'Extreme test muster t5', scope: 'group', group: 'frost-mage', percent: 7600 }] },
      groups: onlyGroups(['frost-mage', 'warrior']),
    },
  })
  const illegalMusterMastery = evaluateMusterCandidate(
    musterTier5Prep.snapshot,
    musterTier5Prep.assumptions,
    [{ group: 'frost-mage', count: 1, supports: ['Muster', 'Minion Mastery'] }],
  )
  assert.equal(illegalMusterMastery.candidate, null)
  assert.ok(illegalMusterMastery.reasons.includes('Support gem inventory'), 'Illegal Muster + Mastery pair rejects for Support gem inventory without throwing Unrepresentable reservation cost')

  const fullSocketsTier5Result = compareMinionOptions(journal, research, {
    overrides: {
      spirit: 30,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      support_sockets: 2,
      require_full_supports: true,
      support_gems_by_level: { 5: 1 },
      reservation_efficiency: { custom: [{ id: 'extreme-test-full-t5', name: 'Extreme test full t5', scope: 'group', group: 'frost-mage', percent: 7600 }] },
      groups: onlyGroups(['frost-mage', 'warrior']),
    },
  })
  assert.equal(fullSocketsTier5Result.rows.length, 0, 'Impossible 2-socket full set with single Tier 5 gem completes cleanly without pricing Mastery')

  // 3g. Fixed Mastery with 2 required sockets, 1 owned Tier 5 gem, and 7600% efficiency must not throw in baseValid or empty-loadout diagnostics.
  const fixedFullTier5Search = createMinionRankingSearch(musterTier5Prep.snapshot, musterTier5Prep.assumptions, 'averageDps', true, true)
  const fixedFullFound = []
  fixedFullTier5Search(
    { fixedSupports: { 'frost-mage': ['Minion Mastery'] } },
    c => { if (c.allocations.some(a => a.count > 0)) fixedFullFound.push(c) },
  )
  assert.equal(fixedFullFound.length, 0, 'Fixed Mastery under 2-socket full-set floor with 1 Tier 5 gem emits 0 candidates without throwing')

  // 3h. Inactive supports on Warrior + active Frost Mage with Mastery at 7600% efficiency must reject cleanly without pricing Mastery.
  const inactiveSupportEval = evaluateMinionCandidate(
    musterTier5Prep.snapshot,
    musterTier5Prep.assumptions,
    [
      { group: 'warrior', count: 0, supports: ['Meat Shield I'] },
      { group: 'frost-mage', count: 1, supports: ['Minion Mastery'] },
    ],
  )
  assert.equal(inactiveSupportEval.candidate, null)
  assert.ok(inactiveSupportEval.reasons.includes('Inactive supports: warrior'), 'Inactive supports skips Mastery pricing and reports Inactive supports')

  // 3i. createMusterRankingSearch with explicit fullSupportSets=true on a partial-mode snapshot (require_full_supports=false) honors the full-set floor.
  const explicitFullMusterSearch = createMusterRankingSearch(musterTier5Prep.snapshot, musterTier5Prep.assumptions, undefined, 'averageDps', true, true)
  const explicitFullMusterFound = []
  explicitFullMusterSearch(c => { if (c.allocations.some(a => a.count > 0)) explicitFullMusterFound.push(c) })
  assert.equal(explicitFullMusterFound.length, 0, 'createMusterRankingSearch with explicit fullSupportSets=true on partial snapshot completes without throwing')

  // 3j. Batch scenario isolation: Int-constrained fixed-support scenario first must NOT poison baseMonotonic/maxSimultaneousUncut for later Mastery scenario.
  const batchPrep = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 77,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      skill_gems_by_level: { 19: 1, 20: 1 },
      support_sockets: 2,
      attributes: { intelligence: 5 },
      groups: onlyGroups(['frost-mage', 'storm-mage']),
    },
  })
  const soloSearch = createMinionRankingSearch(batchPrep.snapshot, batchPrep.assumptions, 'averageDps', true, false)
  const soloTwoGroup = []
  soloSearch({}, c => { if (c.allocations.length === 2) soloTwoGroup.push(c.id) }, undefined, undefined, 'averageDps')
  assert.ok(soloTwoGroup.length > 0, 'Mastery-enabled scenario alone finds legal 2-group 77-Spirit candidates (39 + 38)')

  const batchedSearch = createMinionRankingSearch(batchPrep.snapshot, batchPrep.assumptions, 'averageDps', true, false)
  const batchTwoGroup = []
  batchedSearch.batch([
    [{ fixedSupports: { 'frost-mage': ['Controlled Destruction'], 'storm-mage': ['Controlled Destruction'] } }, () => {}, undefined, undefined, 'averageDps'],
    [{}, c => { if (c.allocations.length === 2) batchTwoGroup.push(c.id) }, undefined, undefined, 'averageDps'],
  ])
  assert.deepEqual(batchTwoGroup, soloTwoGroup, 'Batch scenario after Mastery-blocked scenario preserves all 2-group candidates')

  // 3k. Pass 2 batch isolation across different scoreReference zero/positive flags (same support policy).
  const zeroRefPrep = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 40,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      skill_gems_by_level: { 19: 1, 20: 1 },
      support_sockets: 2,
      excluded_supports: allSupports.filter(n => n !== 'Rapid Casting II'),
      groups: onlyGroups(['frost-mage']),
    },
  })
  const zeroRefSolo = createMinionRankingSearch(zeroRefPrep.snapshot, zeroRefPrep.assumptions, 'averageDps', true, false)
  const soloZeroLevels = new Set()
  zeroRefSolo({}, c => { if (c.allocations.length) soloZeroLevels.add(c.allocations[0].skillGemLevel) }, undefined, () => true, undefined, { damage: 0, durability: 0, freezePressure: 0 })
  assert.deepEqual([...soloZeroLevels].sort((a, b) => a - b), [19, 20], 'Zero-reference Pass 2 alone emits both Lv 19 and Lv 20')

  const zeroRefBatched = createMinionRankingSearch(zeroRefPrep.snapshot, zeroRefPrep.assumptions, 'averageDps', true, false)
  const batchedZeroLevels = new Set()
  zeroRefBatched.batch([
    [{}, () => {}, undefined, () => true, undefined, { damage: 1000, durability: 1000, freezePressure: 1000 }],
    [{}, c => { if (c.allocations.length) batchedZeroLevels.add(c.allocations[0].skillGemLevel) }, undefined, () => true, undefined, { damage: 0, durability: 0, freezePressure: 0 }],
  ])
  assert.deepEqual([...batchedZeroLevels].sort((a, b) => a - b), [19, 20], 'Zero-reference Pass 2 after positive-reference Pass 2 keeps both Lv 19 and Lv 20')

  // 3l. Duplicate skill group fails before Mastery pricing at 7600% efficiency.
  const dupEval = evaluateMinionCandidate(
    musterTier5Prep.snapshot,
    musterTier5Prep.assumptions,
    [
      { group: 'frost-mage', count: 1, supports: [] },
      { group: 'frost-mage', count: 1, supports: ['Minion Mastery'] },
    ],
  )
  assert.equal(dupEval.candidate, null)
  assert.ok(dupEval.reasons.includes('Duplicate skill group'), 'Duplicate skill group reports cleanly without pricing Mastery')

  // 3m. Bounded Muster diagnostic forwards explicit fullSupportSets=true (3 sockets, 2 Tier 5 gems, 7600% efficiency).
  const musterDiagPrep = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 30,
      free_warriors_from_sceptre: 0,
      effective_level: 20,
      support_sockets: 3,
      support_gems_by_level: { 5: 2 },
      reservation_efficiency: { custom: [{ id: 'extreme-test-muster-diag', name: 'Extreme test muster diag', scope: 'group', group: 'frost-mage', percent: 7600 }] },
      groups: onlyGroups(['frost-mage']),
    },
  })
  const boundedMusterSearch = createMusterRankingSearch(musterDiagPrep.snapshot, musterDiagPrep.assumptions, undefined, 'averageDps', true, true)
  const boundedDiagRes = boundedMusterSearch.batch(() => {}, undefined, () => true, undefined, { damage: 1000, durability: 1000, freezePressure: 1000 })
  assert.equal(boundedDiagRes.completion, 'complete', 'Bounded Muster contexts diagnostic honors explicit fullSupportSets without throwing')

  // 4. minimumPinnedSkillSpirit must track shared Tier-5 / Mastery copy budget across skill_gems_by_level pinned assignments.
  const pinnedOverrides = {
    spirit: 114,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    gem_level_bonus: 1,
    skill_gems_by_level: { 19: 2, 20: 1 },
    support_gems_by_level: { 5: 1 },
    support_sockets: 2,
    required_groups: ['arsonist', 'frost-mage', 'storm-mage'],
    groups: onlyGroups(['arsonist', 'frost-mage', 'storm-mage']),
  }
  const pinnedPrep = prepareMinionComparison(journal, research, { overrides: pinnedOverrides })
  const minPinned = minimumPinnedSkillSpirit(pinnedPrep.snapshot, ['arsonist', 'frost-mage', 'storm-mage'])
  assert.equal(minPinned, 115, 'One Tier-5 support can only lower one of the two Lv 19 (eff 20) gems: 39 + 38 + 38 = 115 Spirit')
  const pinnedComp = compareMinionOptions(journal, research, { overrides: pinnedOverrides })
  assert.equal(pinnedComp.rows.length, 0)
  const pinnedDiag = pinnedComp.diagnostics.find(d => d.code === 'required-group-spirit' || d.message.includes('115'))
  assert.ok(pinnedDiag && pinnedDiag.message.includes('115') && pinnedDiag.message.includes('114'), `114 Spirit gives exact pinned-Spirit explanation: ${JSON.stringify(pinnedComp.diagnostics)}`)

  // 5. GGG .build export reflects Mastery-boosted pack actor counts while preserving pre-Mastery Gem level.
  const wolfSnap = normalizeMinionPlanning(journal, research, {
    spirit: 100,
    effective_level: 12,
    groups: { 'wolf-pack': { summoned: true } },
  })
  const wolfBuild = exportGggBuild(
    { allocations: [{ group: 'wolf-pack', count: 1, supports: ['Minion Mastery'], level: 12 }] },
    { snapshot: wolfSnap },
  )
  assert.ok(wolfBuild.build.description.includes('5 wolves'), `Lv 12 Wolf Pack + Mastery exports 5 wolves: ${wolfBuild.build.description}`)
  assert.ok(wolfBuild.build.skills[0].additional_text.includes('5 wolves'), `Skill additional_text exports 5 wolves: ${wolfBuild.build.skills[0].additional_text}`)
  assert.ok(wolfBuild.build.skills[0].additional_text.includes('Gem level 12'), 'Skill keeps pre-Mastery Gem level 12')

  const swarmSnap = normalizeMinionPlanning(journal, research, {
    spirit: 100,
    effective_level: 8,
    groups: { 'ravenous-swarm': { summoned: true } },
  })
  const swarmBuild = exportGggBuild(
    { allocations: [{ group: 'ravenous-swarm', count: 1, supports: ['Minion Mastery'], level: 8 }] },
    { snapshot: swarmSnap },
  )
  assert.ok(swarmBuild.build.description.includes('4 swarms'), `Lv 8 Ravenous Swarm + Mastery exports 4 swarms: ${swarmBuild.build.description}`)
  assert.ok(swarmBuild.build.skills[0].additional_text.includes('4 swarms'), `Skill additional_text exports 4 swarms: ${swarmBuild.build.skills[0].additional_text}`)
  assert.ok(swarmBuild.build.skills[0].additional_text.includes('Gem level 8'), 'Skill keeps pre-Mastery Gem level 8')
})
