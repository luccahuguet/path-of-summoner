import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  actorLevel,
  allyDamage,
  allyLife,
  calculateArmyArmourBreak,
  calculateArmyHits,
  calculateArmyMetrics,
  maxEffectiveGemLevel,
  ravenousSwarmArmourBreakOnHit,
  spectreAttackHit,
  spectreSpellMultiplier,
} from './src/minion-budget.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { evaluateMinionCandidate, minimumPinnedSkillSpirit, minimumSpiritSkillAssignment } from './src/minion-search.ts'
import {
  baseSpiritForSkillAtLevel,
  baseSpiritForSkillGem,
  defaultPublicJournal,
  effectiveLevelForSkillGem,
  normalizeMinionPlanning,
} from './src/minion-planning.ts'
import { traceLineup } from './src/minion-trace.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { exportLineupToPobCode, importPobCode } from './src/pob-code.ts'
import { exportGggBuild } from './src/ggg-build.ts'

const research = loadResolvedMinionCatalog()
const extracted = JSON.parse(readFileSync(fileURLToPath(new URL('../data/generated/poe2-1.0.0.1.json', import.meta.url)), 'utf8'))
const journal = defaultPublicJournal
const cliPath = fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url))

const onlyGroups = (enabledIds, extra = {}) => Object.fromEntries(
  research.planning_catalog.skills.map(s => [
    s.id,
    { summoned: enabledIds.includes(s.id), ...(extra[s.id] ?? {}) },
  ]),
)

test('allyDamage and allyLife cover exact 1.0.0.1 actor levels 1..80 and actorLevel covers 1..40', () => {
  assert.equal(maxEffectiveGemLevel, 40)
  assert.equal(allyDamage.length, 81)
  assert.equal(allyLife.length, 81)
  assert.equal(allyDamage[0], 0)
  assert.equal(allyLife[0], 0)

  // Key pinned 1.0.0.1 DefaultMonsterStats / PoB2 dcfa74d1 Misc.lua checkpoints:
  assert.equal(allyDamage[1], 3.11)
  assert.equal(allyLife[1], 51)
  assert.equal(allyDamage[40], 204.04)
  assert.equal(allyLife[40], 2490)
  assert.equal(allyDamage[52], 411.01)
  assert.equal(allyLife[52], 3995)
  assert.equal(allyDamage[60], 636.37)
  assert.equal(allyLife[60], 5308)
  assert.equal(allyDamage[80], 1776.43)
  assert.equal(allyLife[80], 10084)

  for (let actor = 2; actor <= 80; actor++) {
    assert.ok(allyDamage[actor] > allyDamage[actor - 1], `allyDamage strictly increases at actor ${actor}`)
    assert.ok(allyLife[actor] > allyLife[actor - 1], `allyLife strictly increases at actor ${actor}`)
  }

  for (let gem = 1; gem <= 40; gem++) {
    assert.equal(actorLevel(gem), gem * 2)
  }
  for (const invalid of [0, -1, 1.5, 41, NaN, Infinity]) {
    assert.throws(() => actorLevel(invalid), /effective gem levels 1–40/)
  }
})

test('pinned 1.0.0.1 Spirit reservations for Lv 21..40 match extracted data across all 13 active skills', () => {
  const expectedHighSpirit = {
    'frost-mage': [38, 38, 38, 38, 38, 37, 37, 37, 37, 37, 36, 36, 36, 36, 36, 35, 35, 35, 35, 35],
    'storm-mage': [38, 38, 38, 38, 38, 37, 37, 37, 37, 37, 36, 36, 36, 36, 36, 35, 35, 35, 35, 35],
    arsonist: [38, 38, 38, 38, 38, 37, 37, 37, 37, 37, 36, 36, 36, 36, 36, 35, 35, 35, 35, 35],
    sniper: [29, 29, 29, 29, 29, 28, 28, 28, 28, 28, 27, 27, 27, 27, 27, 26, 26, 26, 26, 26],
    reaver: [29, 29, 29, 29, 29, 28, 28, 28, 28, 28, 27, 27, 27, 27, 27, 26, 26, 26, 26, 26],
    warrior: [19, 19, 19, 19, 19, 18, 18, 18, 18, 18, 17, 17, 17, 17, 17, 16, 16, 16, 16, 16],
    cleric: [19, 19, 19, 19, 19, 18, 18, 18, 18, 18, 17, 17, 17, 17, 17, 16, 16, 16, 16, 16],
    brute: [46, 46, 46, 46, 46, 45, 45, 45, 45, 45, 44, 44, 44, 44, 44, 43, 43, 43, 43, 43],
    hound: Array(20).fill(0),
    'wolf-pack': Array(20).fill(60),
    'rhoa-companion': Array(20).fill(100),
    'ravenous-swarm': Array(20).fill(30),
    'bind-spectre': Array(20).fill(50),
  }

  for (const [id, expected21to40] of Object.entries(expectedHighSpirit)) {
    const extSkill = extracted.active_skills[id]
    assert.ok(extSkill, `Extracted active skill ${id} exists`)
    assert.equal(Object.keys(extSkill.levels).length, 40, `${id} has 40 levels in extracted JSON`)
    for (let lv = 21; lv <= 40; lv++) {
      const actual = extSkill.levels[String(lv)].spirit_reservation_flat?.value ?? 0
      assert.equal(actual, expected21to40[lv - 21], `${id} Lv ${lv} extracted Spirit`)
    }
    if (id !== 'bind-spectre') {
      const catalogSkill = research.planning_catalog.skills.find(s => s.id === id)
      assert.ok(catalogSkill, `Catalog skill ${id} exists`)
      assert.deepEqual(catalogSkill.model_levels, [1, 40], `${id} model_levels is [1, 40]`)
      for (let lv = 21; lv <= 40; lv++) {
        assert.deepEqual(
          baseSpiritForSkillAtLevel(catalogSkill, lv),
          [expected21to40[lv - 21], expected21to40[lv - 21]],
          `Catalog ${id} Lv ${lv} baseSpiritForSkillAtLevel`,
        )
      }
    }
  }
})

test('all 21 modeled minion and Spectre profiles scale monotonically across Lv 21–40 with independent Lv 26 & Lv 40 formula checks', () => {
  const assumptions = {
    ...research.damage_assumptions,
    shock_uptime: 0,
    warrior_attack_uptime: 0.5,
    ranged_firing_uptime: 1,
    lightning_firing_uptime: 1,
    enemy_armour: 0,
    enemy_cold_resistance: 0,
    enemy_fire_resistance: 0,
    enemy_lightning_resistance: 0,
    enemy_chaos_resistance: 0,
  }

  for (const skill of research.planning_catalog.skills) {
    assert.deepEqual(skill.model_levels, [1, 40], `${skill.id} has model_levels [1, 40]`)
    const profile = skill.profiles[0]
    let prevDamage = -1
    let prevDurability = -1
    for (const lv of [20, 21, 26, 30, 40]) {
      const unit = {
        name: skill.name,
        damage_profile: profile,
        count: 1,
        effective_level: lv,
        quality: 0,
        supports: [],
        base_spirit: baseSpiritForSkillAtLevel(skill, lv),
        spectre: skill.species !== null,
        actors_per_count: skill.pack ? skill.pack.sizes[lv - 1] : 1,
        ...(skill.poison ? { poison: { chance: skill.poison.chance } } : {}),
      }
      const metrics = calculateArmyMetrics([unit], NaN, assumptions, {})
      assert.ok(Number.isFinite(metrics.damage.singleTarget), `${skill.id} Lv ${lv} singleTarget finite`)
      assert.ok(Number.isFinite(metrics.damage.multipleMobs), `${skill.id} Lv ${lv} multipleMobs finite`)
      assert.ok(Number.isFinite(metrics.durability), `${skill.id} Lv ${lv} durability finite`)
      if (skill.id === 'cleric') {
        assert.equal(metrics.damage.singleTarget, 0)
      } else {
        assert.ok(metrics.damage.singleTarget > prevDamage, `${skill.id} Lv ${lv} damage strictly increases`)
      }
      if (skill.id === 'ravenous-swarm') {
        assert.equal(metrics.durability, 0)
      } else {
        assert.ok(metrics.durability > prevDurability, `${skill.id} Lv ${lv} durability strictly increases`)
      }
      prevDamage = metrics.damage.singleTarget
      prevDurability = metrics.durability
    }
  }

  // Exact PoB2 formula checks at effective Lv 26 (actor L52) and Lv 40 (actor L80):
  // Frost Mage Lv 26 (actor 52): spellHit(52, 1.05, 0.25, 0.0345) & (52, 0.85, 0.25, 0.0345)
  const expectedSpell = (actor, base, inc, growth, min = 0.8, max = 1.2) => {
    const eff = 3.885209 * base * (1 + inc * (actor - 1)) * (1 + growth) ** (actor - 1)
    return [Math.round(eff * min), Math.round(eff * max)]
  }
  const fmHits26 = calculateArmyHits(
    [{ name: 'Skeletal Frost Mage', damage_profile: 'mage_current', count: 1, effective_level: 26, quality: 0, supports: [], base_spirit: [37, 37] }],
    NaN,
    assumptions,
    {},
  )
  assert.deepEqual(fmHits26[0].nonCritical.raw.cold, expectedSpell(52, 1.05, 0.25, 0.0345))
  assert.deepEqual(fmHits26[1].nonCritical.raw.cold, expectedSpell(52, 0.85, 0.25, 0.0345))
  assert.equal(
    calculateArmyMetrics([{ name: 'Skeletal Frost Mage', damage_profile: 'mage_current', count: 1, effective_level: 26, quality: 0, supports: [], base_spirit: [37, 37] }], NaN, assumptions, {}).durability,
    Math.floor(allyLife[52] * 0.53),
  )

  // Vaal Guard Lv 40 (actor 80): independent pinned 1.0.0.1 formula check
  // monsterDamage[80] = 333.78, allyDamage[80] = 1776.43 -> ratio = round(1776.43 / 333.78 * 1.25, 2) = 6.65
  // base endpoints = [floor(floor(333.78) * 0.8) * 6.65, floor(floor(333.78) * 1.2) * 6.65] = [1768.9, 2653.35]
  const vgHits40 = calculateArmyHits(
    [{ name: 'Vaal Guard', damage_profile: 'vaal_guard', count: 1, effective_level: 40, quality: 0, supports: [], base_spirit: [50, 50], spectre: true }],
    NaN,
    assumptions,
    {},
  )
  const expectedVg = [1768.9 * 4.4, 2653.35 * 4.4]
  assert.ok(Math.abs(vgHits40[0].nonCritical.raw.physical[0] - expectedVg[0] * 0.8) < 1e-9)
  assert.ok(Math.abs(vgHits40[0].nonCritical.raw.physical[1] - expectedVg[1] * 0.8) < 1e-9)
  assert.ok(Math.abs(vgHits40[0].nonCritical.raw.fire[0] - expectedVg[0] * 0.2) < 1e-9)
  assert.ok(Math.abs(vgHits40[0].nonCritical.raw.fire[1] - expectedVg[1] * 0.2) < 1e-9)
  assert.equal(
    calculateArmyMetrics([{ name: 'Vaal Guard', damage_profile: 'vaal_guard', count: 1, effective_level: 40, quality: 0, supports: [], base_spirit: [50, 50], spectre: true }], NaN, assumptions, {}).durability,
    10084,
  )

  // Frost Wraith Lv 40 (actor 80): spellHit(80, 2.8, 0.1, 0.0175) * 1.25
  const fwHits40 = calculateArmyHits(
    [{ name: 'Frost Wraith', damage_profile: 'frost_wraith', count: 1, effective_level: 40, quality: 0, supports: [], base_spirit: [59, 59], spectre: true }],
    NaN,
    assumptions,
    {},
  )
  assert.deepEqual(fwHits40[0].nonCritical.raw.cold, expectedSpell(80, 2.8, 0.1, 0.0175).map(v => v * 1.25))
  assert.equal(
    calculateArmyMetrics([{ name: 'Frost Wraith', damage_profile: 'frost_wraith', count: 1, effective_level: 40, quality: 0, supports: [], base_spirit: [59, 59], spectre: true }], NaN, assumptions, {}).durability,
    Math.floor(10084 * 1.0) + Math.floor(10084 * 0.25),
  )
})

test('effective_level 20 + gem_level_bonus 6 reaches Lv 26 without clamp while engraving 1 + bonus 12 stays locked for Cleric', () => {
  const endgame = prepareMinionComparison(journal, research, {
    overrides: {
      spirit: 300,
      free_warriors_from_sceptre: 2,
      effective_level: 20,
      gem_level_bonus: 6,
      warrior_follows_common_level: true,
    },
  })
  const frostMage = endgame.snapshot.groups.find(g => g.id === 'frost-mage')
  const warrior = endgame.snapshot.groups.find(g => g.id === 'warrior')
  const sniper = endgame.snapshot.groups.find(g => g.id === 'sniper')
  const brute = endgame.snapshot.groups.find(g => g.id === 'brute')
  assert.equal(frostMage.eligible, true)
  assert.equal(frostMage.inputs.effectiveLevel.value, 26)
  assert.deepEqual(frostMage.inputs.baseSpirit.value, [37, 37], 'Frost Mage drops to 37 Spirit at Lv 26')
  assert.equal(warrior.inputs.effectiveLevel.value, 26)
  assert.deepEqual(warrior.inputs.baseSpirit.value, [18, 18], 'Warrior drops to 18 Spirit at Lv 26')
  assert.deepEqual(sniper.inputs.baseSpirit.value, [28, 28], 'Sniper drops to 28 Spirit at Lv 26')
  assert.deepEqual(brute.inputs.baseSpirit.value, [45, 45], 'Brute drops to 45 Spirit at Lv 26')

  // Inferred target enemy level remains held at inferred default L81 (pos-2ijh) based on engraving Lv 20.
  assert.equal(endgame.target.level, 81)
  assert.equal(endgame.target.levelSource, 'inferred default')

  // Verify Lv 26 actually out-damages and out-lives Lv 20 (NOT silently clamped to 20!).
  const lv20Unit = { name: 'Skeletal Frost Mage', damage_profile: 'mage_current', count: 1, effective_level: 20, quality: 0, supports: [], base_spirit: [39, 39] }
  const lv26Unit = { name: 'Skeletal Frost Mage', damage_profile: 'mage_current', count: 1, effective_level: 26, quality: 0, supports: [], base_spirit: [37, 37] }
  const m20 = calculateArmyMetrics([lv20Unit], NaN, endgame.assumptions, {})
  const m26 = calculateArmyMetrics([lv26Unit], NaN, endgame.assumptions, {})
  assert.ok(m26.damage.averageDps > m20.damage.averageDps * 1.8, 'Lv 26 Frost Mage deals substantially more DPS than Lv 20')
  assert.equal(m26.durability, Math.floor(allyLife[52] * 0.53))
  assert.ok(m26.durability > m20.durability)

  // Engraving Lv 1 + bonus 12 = effective Lv 13 STILL must NOT unlock min_cut_level 13 Cleric or Lv 5 Frost Mage!
  const lowEngraving = normalizeMinionPlanning(journal, research, {
    spirit: 200,
    effective_level: 1,
    gem_level_bonus: 12,
  })
  const cleric = lowEngraving.groups.find(g => g.id === 'cleric')
  const lockedMage = lowEngraving.groups.find(g => g.id === 'frost-mage')
  const unlockedSniper = lowEngraving.groups.find(g => g.id === 'sniper')
  assert.equal(cleric.eligible, false, 'Engraving 1 + bonus 12 must not unlock min_cut_level 13 Cleric')
  assert.ok(cleric.missing.some(m => m.includes('common gem level 13')))
  assert.equal(lockedMage.eligible, false, 'Engraving 1 + bonus 12 must not unlock min_cut_level 5 Frost Mage')
  assert.equal(unlockedSniper.eligible, true, 'Min-cut-level 1 Sniper is unlocked and scales to effective Lv 13')
  assert.equal(unlockedSniper.inputs.effectiveLevel.value, 13)
})

test('skill_gems_by_level Lv 1..20 + gem_level_bonus 6 assigns Lv 20 -> effective Lv 26 and matches brute-force oracle', () => {
  // skill_gems_by_level keys stay strictly 1..20:
  assert.throws(() => normalizeMinionPlanning(journal, research, { skill_gems_by_level: { 21: 1 } }), /Unsupported skill gems by level field: 21/)

  const r = structuredClone(research)
  r.planning_catalog.supports = r.planning_catalog.supports.filter(s => ['Cold Attunement', 'Meat Shield I', 'Muster'].includes(s.name))
  const activeIds = ['sniper', 'frost-mage', 'arsonist']
  const overrides = {
    spirit: 115,
    free_warriors_from_sceptre: 0,
    bones_of_ullr_efficiency_percent: 0,
    support_sockets: 2,
    gem_level_bonus: 6,
    skill_gems_by_level: { 15: 1, 20: 1 },
    groups: onlyGroups(activeIds),
  }

  const prepared = prepareMinionComparison(journal, r, { overrides })
  const fmGroup = prepared.snapshot.groups.find(g => g.id === 'frost-mage')
  assert.equal(effectiveLevelForSkillGem(fmGroup, 20, 6), 26)
  assert.equal(effectiveLevelForSkillGem(fmGroup, 15, 6), 21)
  assert.deepEqual(baseSpiritForSkillGem(fmGroup, 20, 6), [37, 37])
  assert.deepEqual(baseSpiritForSkillGem(fmGroup, 15, 6), [38, 38])

  const actual = compareMinionOptions(journal, r, { overrides })
  assert.ok(actual.rows.length > 0)
  // At 115 Spirit, 3× Lv 26 Frost Mage costs 3 × 37 = 111 Spirit (fits! Whereas at Lv 20, 3 × 39 = 117 Spirit wouldn't fit!)
  const threeMages = actual.rows.find(row => row.candidate.allocations.length === 1 && row.candidate.allocations[0].group === 'frost-mage' && row.candidate.allocations[0].count === 3)
  assert.ok(threeMages, '3× Lv 26 Frost Mage (111 Spirit) fits in 115 Spirit because Spirit dropped from 39 to 37')
  assert.equal(threeMages.candidate.allocations[0].skillGemLevel, 20)
  assert.equal(threeMages.candidate.units[0].effective_level, 26)
  assert.equal(threeMages.candidate.resources.spirit.max, 111)

  // Brute-force exact oracle across all feasible gem assignments (Lv 15 / Lv 20 -> effective Lv 21 / Lv 26):
  const supportSets = [[], ['Cold Attunement'], ['Meat Shield I'], ['Muster'], ['Cold Attunement', 'Meat Shield I'], ['Cold Attunement', 'Muster'], ['Meat Shield I', 'Muster']]
  const oracleCandidates = []
  const gemAssignments = [
    [[15]], [[20]],
    [[15, 20]], [[20, 15]],
  ]
  for (let i = 0; i < activeIds.length; i++) {
    for (const [lvA] of [[15], [20]]) {
      for (let cA = 1; cA <= 5; cA++) {
        for (const supA of supportSets) {
          const ev = evaluateMusterCandidate(prepared.snapshot, prepared.assumptions, [{ group: activeIds[i], count: cA, supports: supA, skillGemLevel: lvA }])
          if (ev.candidate) oracleCandidates.push(ev.candidate)
        }
      }
    }
    for (let j = i + 1; j < activeIds.length; j++) {
      for (const [lvA, lvB] of [[15, 20], [20, 15]]) {
        for (let cA = 1; cA <= 4; cA++) {
          for (let cB = 1; cB <= 4; cB++) {
            for (const supA of supportSets) {
              for (const supB of supportSets) {
                const ev = evaluateMusterCandidate(prepared.snapshot, prepared.assumptions, [
                  { group: activeIds[i], count: cA, supports: supA, skillGemLevel: lvA },
                  { group: activeIds[j], count: cB, supports: supB, skillGemLevel: lvB },
                ])
                if (ev.candidate) oracleCandidates.push(ev.candidate)
              }
            }
          }
        }
      }
    }
  }
  const oracle = rankMinionCandidates(consume => { for (const c of oracleCandidates) consume(c) }, 'averageDps', false, prepared.assumptions)
  assert.deepEqual(actual.reference, oracle.reference, 'Search reference matches brute-force oracle at Lv 21/26')
  assert.deepEqual(actual.rows.map(row => row.candidate.id), oracle.rows.map(row => row.candidate.id), 'Search top-10 IDs match brute-force oracle at Lv 21/26')
})

test('Ravenous Swarm Lv 21..40 Armour Break on hit scales monotonically without throwing', () => {
  assert.equal(ravenousSwarmArmourBreakOnHit.length, 40)
  const swarmLevels = extracted.minion_skills.RavenousSwarmAttack.stat_sets[0].levels
  let prevRate = 0
  for (let lv = 1; lv <= 40; lv++) {
    assert.equal(
      ravenousSwarmArmourBreakOnHit[lv - 1],
      swarmLevels[String(lv)].additional_stats.apply_X_armour_break_on_hit.value,
      `RavenousSwarmAttack Lv ${lv} matches extracted .datc64`,
    )
    if (lv > 1) {
      assert.ok(ravenousSwarmArmourBreakOnHit[lv - 1] >= ravenousSwarmArmourBreakOnHit[lv - 2], `Armour break on hit non-decreasing at Lv ${lv}`)
    }
    const unit = {
      name: 'Ravenous Swarm',
      damage_profile: 'ravenous_swarm',
      count: 1,
      actors_per_count: research.planning_catalog.skills.find(s => s.id === 'ravenous-swarm').pack.sizes[lv - 1],
      effective_level: lv,
      quality: 0,
      supports: [],
      base_spirit: [30, 30],
      poison: { chance: 1 },
    }
    const ab = calculateArmyArmourBreak([unit], NaN, { ...research.damage_assumptions, enemy_armour: 5081, shock_uptime: 0 }, {})
    assert.ok(Number.isFinite(ab.armourBreakPerSecond) && ab.armourBreakPerSecond > 0)
    assert.ok(ab.armourBreakPerSecond >= prevRate, `Armour break/s non-decreasing at Lv ${lv}`)
    prevRate = ab.armourBreakPerSecond
  }
  assert.equal(ravenousSwarmArmourBreakOnHit[20], 135)
  assert.equal(ravenousSwarmArmourBreakOnHit[29], 238)
  assert.equal(ravenousSwarmArmourBreakOnHit[39], 500)
})

test('per-skill custom effective levels 25, 30, 40 work across comparison, trace, Super copy, share URL, PoB2, .build, and CLI', async () => {
  const overrides = {
    ...publicDefaultInputs,
    spirit: 180,
    free_warriors_from_sceptre: 2,
    effective_level: 20,
    gem_level_bonus: 6,
    support_sockets: 2,
    warrior_follows_common_level: false,
    warrior_sceptre_level: 20, // 20 + 6 = effective Lv 26
    groups: {
      ...onlyGroups(['warrior', 'frost-mage', 'sniper', 'ravenous-swarm']),
      'frost-mage': { summoned: true, effective_level: 30 },
      sniper: { summoned: true, effective_level: 25 },
      'ravenous-swarm': { summoned: true, effective_level: 40 },
    },
  }

  // 1. Share URL round-trip (including wsceptre 1..20 enforcement and wlvl/groups/bonus up to 40)
  const shareQuery = encodeShareUrl({ overrides, metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }, research)
  assert.match(shareQuery, /lvl=20/)
  assert.match(shareQuery, /bonus=6/)
  assert.match(shareQuery, /wsceptre=20/)
  const decoded = decodeShareUrl(shareQuery, research)
  assert.equal(decoded.error, undefined)
  assert.equal(decoded.state.overrides.warrior_sceptre_level, 20)
  assert.equal(decoded.state.overrides.groups['frost-mage'].effective_level, 30)
  assert.equal(decoded.state.overrides.groups.sniper.effective_level, 25)
  assert.equal(decoded.state.overrides.groups['ravenous-swarm'].effective_level, 40)

  // wsceptre > 20 and common lvl > 20 are rejected, while wlvl up to 40 is accepted
  assert.match(decodeShareUrl('?v=1&lvl=21', research).error ?? '', /Common gem level must be a whole number from 1 to 20/)
  assert.match(decodeShareUrl('?v=1&wfollow=0&wsceptre=21', research).error ?? '', /Warrior sceptre level must be a whole number from 1 to 20/)
  const legacyWlvl30 = decodeShareUrl('?v=1&wfollow=0&wlvl=30', research)
  assert.equal(legacyWlvl30.error, undefined)
  assert.equal(normalizeMinionPlanning(journal, research, legacyWlvl30.state.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 30)

  // 2. Comparison + trace + Super copy
  const compared = compareMinionOptions(journal, research, { overrides })
  assert.ok(compared.rows.length > 0)
  const top = compared.rows[0]
  const trace = traceLineup(compared, top.candidate)
  assert.ok(trace.units.length > 0)
  const md = buildSuperCopyMarkdown({ result: compared, rowIndex: 0 })
  assert.ok(md.includes('Summoner of Exile'))
  assert.ok(md.includes('effective level 30') || md.includes('effective level 26') || md.includes('effective level 25') || md.includes('effective level 40'))
  assert.ok(!md.includes(';'), 'Super copy stays semicolon-free')

  // 3. PoB2 export & import at Lv 30 and Lv 40: common engraving stays <= 20 while imported high skills stay per-skill combat overrides
  const pobCode = await exportLineupToPobCode({
    allocations: [
      { group: 'frost-mage', count: 2, supports: ['Controlled Destruction'], level: 30 },
      { group: 'ravenous-swarm', count: 1, supports: ['Brutality II'], level: 40 },
    ],
    snapshot: compared.snapshot,
    spirit: 180,
    commonLevel: 20,
  })
  for (const base of [undefined, { effective_level: 20, gem_level_bonus: 6 }]) {
    const pobImported = await importPobCode(pobCode, research, base)
    assert.equal(pobImported.ok, true)
    assert.equal(pobImported.overrides.effective_level, 20, 'Common engraving stays capped at 20 on PoB2 import')
    assert.equal(pobImported.minions.find(m => m.groupId === 'frost-mage')?.level, 30)
    assert.equal(pobImported.minions.find(m => m.groupId === 'ravenous-swarm')?.level, 40)
    assert.ok(!pobImported.ignored.some(line => line.includes('was capped')), 'Lv 30 and Lv 40 are not capped on PoB2 import')
    const resolved = prepareMinionComparison(journal, research, { overrides: pobImported.overrides })
    assert.equal(resolved.commonGemLevel, 20)
    assert.equal(resolved.snapshot.groups.find(g => g.id === 'frost-mage').inputs.effectiveLevel.value, 30)
    assert.equal(resolved.snapshot.groups.find(g => g.id === 'ravenous-swarm').inputs.effectiveLevel.value, 40)
    const expectedUnrelatedSniper = 20 + (base?.gem_level_bonus ?? 0)
    assert.equal(resolved.snapshot.groups.find(g => g.id === 'sniper').inputs.effectiveLevel.value, expectedUnrelatedSniper, 'Unrelated auto skill uses capped engraving + existing bonus, never leaked Lv 40/46')
  }

  // Also test single Lv 40 Frost Mage PoB2 round-trip (where raw mostFrequentHighest would be 40)
  const pobCode40 = await exportLineupToPobCode({
    allocations: [{ group: 'frost-mage', count: 2, supports: ['Controlled Destruction'], level: 40 }],
    snapshot: compared.snapshot,
    spirit: 180,
    commonLevel: 20,
  })
  for (const base of [undefined, { effective_level: 20, gem_level_bonus: 6 }]) {
    const imported40 = await importPobCode(pobCode40, research, base)
    assert.equal(imported40.ok, true)
    assert.equal(imported40.overrides.effective_level, 20)
    const resolved40 = prepareMinionComparison(journal, research, { overrides: imported40.overrides })
    assert.equal(resolved40.commonGemLevel, 20)
    assert.equal(resolved40.snapshot.groups.find(g => g.id === 'frost-mage').inputs.effectiveLevel.value, 40)
    assert.equal(resolved40.snapshot.groups.find(g => g.id === 'sniper').inputs.effectiveLevel.value, 20 + (base?.gem_level_bonus ?? 0))
  }

  // Importing a Lv 26 Frost Mage + Lv 40 Swarm onto existing +6 bonus AND an active skill_gems_by_level (including zero-count { 1: 0 })
  // must preserve Frost Mage's explicit Lv 26 override so adding a Lv 10 gem never drops it to Lv 16.
  const pobCode26 = await exportLineupToPobCode({
    allocations: [
      { group: 'frost-mage', count: 1, supports: [], level: 26 },
      { group: 'ravenous-swarm', count: 1, supports: [], level: 40 },
    ],
    snapshot: compared.snapshot,
    spirit: 180,
    commonLevel: 20,
  })
  for (const skill_gems_by_level of [{ 10: 1 }, { 1: 0 }]) {
    const importedWithInv = await importPobCode(pobCode26, research, { effective_level: 20, gem_level_bonus: 6, skill_gems_by_level })
    assert.equal(importedWithInv.ok, true)
    assert.equal(importedWithInv.overrides.groups?.['frost-mage']?.effective_level, 26)
    const resolvedWithInv = prepareMinionComparison(journal, research, { overrides: importedWithInv.overrides })
    assert.equal(resolvedWithInv.commonGemLevel, 20)
    assert.equal(resolvedWithInv.snapshot.groups.find(g => g.id === 'frost-mage').inputs.effectiveLevel.value, 26)
    assert.equal(resolvedWithInv.snapshot.groups.find(g => g.id === 'ravenous-swarm').inputs.effectiveLevel.value, 40)
    const afterAddingGem = prepareMinionComparison(journal, research, {
      overrides: { ...importedWithInv.overrides, skill_gems_by_level: { 10: 1 } },
    })
    assert.equal(afterAddingGem.snapshot.groups.find(g => g.id === 'frost-mage').inputs.effectiveLevel.value, 26)
  }

  // 4. GGG .build export at Lv 30 and Lv 40
  const ggg = exportGggBuild(
    {
      allocations: [
        { group: 'frost-mage', count: 2, supports: ['Controlled Destruction'], level: 30 },
        { group: 'ravenous-swarm', count: 1, supports: ['Brutality II'], level: 40 },
      ],
    },
    { snapshot: compared.snapshot, rank: 1, commonLevel: 20, spiritBudget: 180 },
  )
  assert.ok(ggg.build.skills.some(s => s.additional_text.includes('Gem level 30')))
  assert.ok(ggg.build.skills.some(s => s.additional_text.includes('Gem level 40')))

  // 5. CLI (minion-estimates.mjs) with Lv 20 + 6 bonus and custom Lv 30 / 40
  const dir = mkdtempSync(join(tmpdir(), 'pos-high-lvl-cli-'))
  try {
    const file = join(dir, 'plan.json')
    writeFileSync(file, JSON.stringify({
      spirit: 180,
      free_warriors_from_sceptre: 2,
      effective_level: 20,
      gem_level_bonus: 6,
      support_sockets: 2,
      groups: {
        ...onlyGroups(['warrior', 'frost-mage', 'ravenous-swarm']),
        'frost-mage': { summoned: true, effective_level: 30 },
        'ravenous-swarm': { summoned: true, effective_level: 40 },
      },
    }))
    const cliOut = execFileSync(process.execPath, [cliPath, '--planning', file], { encoding: 'utf8' })
    assert.match(cliOut, /Common engraving level before bonuses: 20\. Shared gem level bonus: \+6\./)
    assert.match(cliOut, /Skeletal Frost Mage: 0% applicable efficiency · 37 Spirit per paid allocation/)
    assert.match(cliOut, /Skeletal Warrior: 0% applicable efficiency · 18 Spirit per paid allocation/)
    assert.match(cliOut, /7 swarms/)
    assert.match(cliOut, /#1 supports:/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('owned skill gems exceeding Lv 40 with bonus are excluded with diagnostics (no silent clamp), while lower owned gems still rank', () => {
  // Pure >40 inventory (Lv 20 + 25 = 45): matches shared-level path by excluding Sniper with a coverage diagnostic.
  const onlyTooHighOverrides = {
    spirit: 100,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    gem_level_bonus: 25,
    skill_gems_by_level: { 20: 1 },
    support_sockets: 2,
    groups: onlyGroups(['sniper']),
  }
  const tooHighSnap = normalizeMinionPlanning(journal, research, onlyTooHighOverrides)
  const sniperTooHigh = tooHighSnap.groups.find(g => g.id === 'sniper')
  assert.equal(sniperTooHigh.eligible, false, 'Lv 20 owned gem + 25 bonus = 45 must not silently clamp to Lv 40')
  assert.ok(sniperTooHigh.missing.includes('supported effective level 1–40'))
  const tooHighCompared = compareMinionOptions(journal, research, { overrides: onlyTooHighOverrides })
  assert.equal(tooHighCompared.rows.length, 0)

  // Mixed inventory ({ 10: 1, 20: 1 } + 25 bonus): Lv 20 gem (45) is excluded with diagnostic, while Lv 10 gem (35) ranks cleanly!
  const mixedOverrides = {
    spirit: 100,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    gem_level_bonus: 25,
    skill_gems_by_level: { 10: 1, 20: 1 },
    support_sockets: 2,
    groups: onlyGroups(['sniper']),
  }
  const mixedSnap = normalizeMinionPlanning(journal, research, mixedOverrides)
  const sniperMixed = mixedSnap.groups.find(g => g.id === 'sniper')
  assert.equal(sniperMixed.eligible, true)
  assert.equal(sniperMixed.inputs.effectiveLevel.value, 35, 'Mixed inventory resolves to highest supported Lv 10 + 25 = 35')
  assert.ok(mixedSnap.diagnostics.some(d => d.scope === 'sniper' && d.code === 'unsupported-skill-gem-level' && d.message.includes('Lv 20')))
  const mixedCompared = compareMinionOptions(journal, research, { overrides: mixedOverrides })
  assert.ok(mixedCompared.rows.length > 0)
  for (const row of mixedCompared.rows) {
    assert.equal(row.candidate.allocations[0].skillGemLevel, 10, 'Ranked lineup assigns the supported Lv 10 gem, never Lv 20')
    assert.equal(row.candidate.units[0].effective_level, 35)
  }
  const rejected = evaluateMinionCandidate(
    mixedSnap,
    mixedCompared.assumptions,
    [{ group: 'sniper', count: 1, supports: [], skillGemLevel: 20 }],
  )
  assert.equal(rejected.candidate, null)
  assert.ok(rejected.reasons.some(r => r.includes('Unsupported effective level: sniper')))

  // Mixed inventory with BOTH a custom Lv 40 Frost Mage (ignores bonus -> can use Lv 20) AND auto Sniper (needs Lv 10 + 25 = 35):
  // evaluator, minimumPinnedSkillSpirit, and minimumSpiritSkillAssignment must match auto Sniper to Lv 10 and custom Frost Mage to Lv 20!
  const customPlusAutoOverrides = {
    spirit: 120,
    free_warriors_from_sceptre: 0,
    effective_level: 20,
    gem_level_bonus: 25,
    skill_gems_by_level: { 10: 1, 20: 1 },
    support_sockets: 2,
    groups: {
      ...onlyGroups(['frost-mage', 'sniper']),
      'frost-mage': { summoned: true, effective_level: 40 },
    },
  }
  const customPlusAutoSnap = normalizeMinionPlanning(journal, research, customPlusAutoOverrides)
  const customPlusAutoPrep = prepareMinionComparison(journal, research, { overrides: customPlusAutoOverrides })
  const evalBoth = evaluateMinionCandidate(customPlusAutoSnap, customPlusAutoPrep.assumptions, [
    { group: 'frost-mage', count: 1, supports: [] },
    { group: 'sniper', count: 1, supports: [] },
  ])
  assert.ok(evalBoth.candidate !== null, 'Custom Lv 40 Frost Mage + auto Sniper fits in {10:1, 20:1} + 25')
  assert.equal(evalBoth.candidate.allocations.find(a => a.group === 'frost-mage').skillGemLevel, 20)
  assert.equal(evalBoth.candidate.allocations.find(a => a.group === 'sniper').skillGemLevel, 10)
  // Frost Mage Lv 40 (35 Spirit, capped at 40) + auto Sniper Lv 35 (27 Spirit base, 26 Spirit with Minion Mastery Lv 36) => min 61 Spirit.
  assert.equal(minimumPinnedSkillSpirit(customPlusAutoSnap, ['frost-mage', 'sniper']), 35 + 26)
  const minAssign = minimumSpiritSkillAssignment(customPlusAutoSnap, [
    { group: 'frost-mage', count: 1, supports: [] },
    { group: 'sniper', count: 1, supports: [] },
  ])
  assert.ok(minAssign !== null)
  assert.equal(minAssign.find(a => a.group === 'frost-mage').skillGemLevel, 20)
  assert.equal(minAssign.find(a => a.group === 'sniper').skillGemLevel, 10)
  assert.equal(
    minimumSpiritSkillAssignment(customPlusAutoSnap, [{ group: 'sniper', count: 1, supports: [], skillGemLevel: 20 }]),
    null,
    'Explicit unsupported Lv 20 gem on auto Sniper must be rejected by minimumSpiritSkillAssignment',
  )
})
