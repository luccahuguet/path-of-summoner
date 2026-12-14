import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmy, calculateArmyHits, calculateArmyMetrics } from './src/minion-budget.ts'
import { prepareMinionComparison } from './src/minion-comparison.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`)

test('levels 11, 13, 16 and 20 match independent pinned attack, spell, reservation and pool fixtures', () => {
  // Misc.lua actors 22/26/32/40, exported spell interpolation and native actor modifiers.
  // Quality/supports/mitigation are absent. Attacks default to [0, 0] added Cold.
  const fixtures = [
    [11, 'sniper', 47.25, 47.25, 0, 553, 33],
    [11, 'warrior', 21.2625, 21.2625, 0, 886, 22],
    [11, 'mage_boss', 87.504, 170.16, 175.008, 533, 43],
    [11, 'frost_wraith', 61.92803333333333, 185.7841, 61.92803333333333, 1258, 59],
    [11, 'lightning_wraith', 109.41673333333334, 328.2502, 0, 1611, 71],
    [11, 'arsonist', 42.525, 127.575, 0, 553, 42],
    [11, 'reaver', 16.762048192771086, 16.762048192771086, 0, 704, 33],
    [11, 'hound', 51.1, 51.1, 0, 886, 0],
    [13, 'sniper', 64.05, 64.05, 0, 699, 31],
    [13, 'warrior', 29.1375, 29.1375, 0, 1119, 21],
    [13, 'mage_boss', 116.376, 226.584, 232.752, 674, 41],
    [13, 'frost_wraith', 83.8773, 251.6319, 83.8773, 1590, 59],
    [13, 'lightning_wraith', 148.4318, 445.2954, 0, 2035, 71],
    [13, 'arsonist', 58.275, 174.825, 0, 699, 40],
    [13, 'reaver', 22.7710843373494, 22.7710843373494, 0, 890, 31],
    [13, 'hound', 70, 70, 0, 1119, 0],
    [16, 'sniper', 98, 98, 0, 953, 31],
    [16, 'warrior', 44.625, 44.625, 0, 1525, 21],
    [16, 'mage_boss', 172.2, 334.56, 344.4, 919, 41],
    [16, 'frost_wraith', 127.6938, 383.0814, 127.6938, 2167, 59],
    [16, 'lightning_wraith', 225.7164, 677.1492, 0, 2774, 71],
    [16, 'arsonist', 89.25, 267.75, 0, 953, 40],
    [16, 'reaver', 35.10542168674699, 35.10542168674699, 0, 1213, 31],
    [16, 'hound', 106.4, 106.4, 0, 1525, 0],
    [20, 'sniper', 163.8, 163.8, 0, 1369, 30],
    [20, 'warrior', 74.55, 74.55, 0, 2191, 20],
    [20, 'mage_boss', 277.884, 540.612, 555.768, 1319, 39],
    [20, 'frost_wraith', 211.967, 635.901, 211.967, 3112, 59],
    [20, 'lightning_wraith', 374.975, 1124.925, 0, 3984, 71],
    [20, 'arsonist', 149.1, 447.3, 0, 1369, 39],
    [20, 'reaver', 58.82530120481928, 58.82530120481928, 0, 1743, 30],
    [20, 'hound', 178.15, 178.15, 0, 2191, 0],
  ]
  // Wraith fixtures are pinned pre-1.0 values. round(allyDamage / monsterDamage × 1.25, 2) at actors 22/26/32/40
  // becomes the derived 1.0 Spectre spell multiplier 1.25 (REFERENCES.md, poe2-lln.15).
  const preSpectre = { 11: 1.79, 13: 2.01, 16: 2.34, 20: 2.83 }
  for (const [level, profile, preBoss, prePack, preCold, pool, cost] of fixtures) {
    const spectre = profile.endsWith('_wraith') ? 1.25 / preSpectre[level] : 1
    const [boss, pack, cold] = [preBoss, prePack, preCold].map(value => value * spectre)
    const { snapshot, assumptions } = prepareMinionComparison(journal, research, { overrides: { effective_level: level, quality: 0, combat: { shock_uptime: 0 }, target: { level: 85, armour: 0, cold_resistance: 0, fire_resistance: 0, lightning_resistance: 0 } } })
    const group = snapshot.groups.find(g => g.skill.profiles.includes(profile))
    assert.equal(group.eligible, true, `${profile} level ${level}`)
    assert.deepEqual(group.inputs.baseSpirit.value, [cost, cost])
    const unit = { name: group.skill.name, damage_profile: profile, count: 1, effective_level: level, quality: 0, supports: [], base_spirit: group.inputs.baseSpirit.value }
    const expected = calculateArmyMetrics([unit], NaN, assumptions, {})
    near(expected.damage.singleTarget, boss)
    near(expected.damage.multipleMobs, pack)
    near(expected.freezePressure.singleTarget, cold)
    assert.equal(expected.durability, pool)
    assert.equal(calculateArmy([unit], 22).max, profile === 'hound' ? 0 : Math.round(cost / 1.22))
    for (const alias of group.skill.profiles) assert.deepEqual(calculateArmyMetrics([{ ...unit, damage_profile: alias }], NaN, assumptions, {}), expected)
    assert.throws(() => calculateArmyMetrics([{ ...unit, effective_level: 41 }], NaN, assumptions, {}), /levels 1–40/)
  }
  const assumptions = { ...research.damage_assumptions, shock_uptime: 0 }
  const mage = level => calculateArmyHits([{ name: 'Frost Mage', damage_profile: 'mage_boss', count: 1, effective_level: level, quality: 0, supports: [] }], NaN, assumptions, {}).map(h => h.nonCritical.raw.cold)
  assert.deepEqual(mage(11), [[42, 62], [34, 50]])
  assert.deepEqual(mage(20), [[132, 198], [107, 160]])
})

test('higher engraving uses real requirement bands or holds the last inferred default monotonically', () => {
  assert.deepEqual(research.planning_catalog.skill_requirements.character_levels, [0, 3, 6, 10, 14, 18, 22, 26, 31, 36, 41, 46, 52, 58, 64, 66, 72, 78, 84, 90])
  assert.deepEqual(research.planning_catalog.skill_requirements.intelligence, [0, 9, 14, 21, 28, 35, 41, 48, 57, 65, 74, 82, 92, 103, 113, 116, 126, 137, 147, 157])
  for (const [gem, level] of [[11, 43], [13, 55], [15, 65], [16, 69], [18, 81], [19, 81], [20, 81]]) {
    const options = { overrides: { effective_level: gem } }
    const result = prepareMinionComparison(journal, research, options)
    assert.equal(result.target.level, level)
    assert.equal(result.snapshot.diagnostics.some(d => d.code === 'assumed-enemy-level'), gem >= 19)
    assert.equal(result.target.levelSource, gem >= 19 ? 'inferred default' : 'inferred from common gem level')
    if (gem >= 19) {
      assert.equal(result.assumptions.enemy_armour, 5081)
      assert.equal(result.assumptions.freeze_threshold, 1351620)
      assert.equal(result.snapshot.assumptionEvidence.enemy_level.source, 'Inferred default target assumption')
    }
    const supplied = prepareMinionComparison(journal, research, { overrides: { ...options.overrides, target: { level: 85 } } })
    assert.equal(supplied.target.level, 85)
    assert.equal(supplied.target.levelSource, 'supplied')
    assert.equal(supplied.assumptions.enemy_armour, 6355)
    assert.equal(supplied.assumptions.freeze_threshold, 1630860)
    assert.equal(supplied.snapshot.diagnostics.some(d => d.code === 'assumed-enemy-level'), false)
  }
  assert.throws(() => prepareMinionComparison(journal, research, { overrides: { effective_level: 21 } }), /must be 1 to 20/)
  const boosted21 = prepareMinionComparison(journal, research, { overrides: { effective_level: 20, gem_level_bonus: 1 } })
  assert.equal(boosted21.target.level, 81)
  assert.equal(boosted21.target.levelSource, 'inferred default')
  assert.equal(boosted21.snapshot.groups.find(g => g.id === 'sniper').inputs.effectiveLevel.value, 21)
  const boosted = prepareMinionComparison(journal, research, { overrides: { effective_level: 7, gem_level_bonus: 13 } })
  assert.equal(boosted.target.level, 24)
  assert.ok(boosted.snapshot.groups.every(g => g.inputs.effectiveLevel.value === 20))
  assert.equal(boosted.snapshot.groups.find(g => g.id === 'reaver').eligible, false)
  for (const gem of [19, 20]) for (const armour of [undefined, 0, 500]) for (const freeze_threshold of [undefined, 900]) {
    const { snapshot, assumptions } = prepareMinionComparison(journal, research, { overrides: { effective_level: gem, target: { armour, freeze_threshold } } })
    assert.equal(assumptions.enemy_armour, armour ?? 5081)
    assert.equal(assumptions.freeze_threshold, freeze_threshold ?? 1351620)
    const warning = snapshot.diagnostics.find(d => d.code === 'assumed-enemy-level').message
    assert.match(warning, /inferred default enemy level 81/)
    assert.doesNotMatch(warning, /unknown|unmitigated|zero credit|;/)
  }
  const supplied = prepareMinionComparison(journal, research, { overrides: { effective_level: 20 }, damageOverrides: { enemy_level: 38 } })
  assert.equal(supplied.target.level, 38)
  assert.equal(supplied.target.levelSource, 'supplied')
  assert.equal(supplied.assumptions.freeze_threshold, 12558)
})

test('default targets split boss Unique Poise from ordinary pack Poise, and supplied thresholds cover both', () => {
  for (const [options, level] of [[{ overrides: { effective_level: 20 } }, 81], [{ overrides: { effective_level: 20 }, damageOverrides: { enemy_level: 38 } }, 38]]) {
    const { assumptions, snapshot } = prepareMinionComparison(journal, research, options)
    const poise = { 81: 225270, 38: 2093 }[level]
    assert.equal(assumptions.freeze_threshold, poise * 6, 'Boss keeps the Unique ×6 Poise modifier')
    assert.equal(assumptions.pack_freeze_threshold, poise, 'Pack targets are Normal monsters with base Poise')
    assert.match(snapshot.assumptionEvidence.freeze_threshold.note, /Poise × 6 \(Unique modifier\)\. Excludes the Map Boss ×3\.13/)
    assert.match(snapshot.assumptionEvidence.pack_freeze_threshold.note, /Normal monsters.*Magic ×1\.26 and Rare ×2\.25 Poise multipliers are unmodeled/)
  }
  // A supplied threshold declares the encounter target, so the pack default no longer applies.
  for (const overrides of [{ effective_level: 20, target: { freeze_threshold: 900 } }, { effective_level: 20, combat: { freeze_threshold: 900 } }]) {
    const { assumptions, snapshot } = prepareMinionComparison(journal, research, { overrides })
    assert.equal(assumptions.freeze_threshold, 900)
    assert.equal(assumptions.pack_freeze_threshold, undefined)
    assert.equal(snapshot.assumptionEvidence.pack_freeze_threshold, undefined, 'No stale pack-default evidence once a threshold is supplied')
  }
  const viaDamage = prepareMinionComparison(journal, research, { overrides: { effective_level: 20 }, damageOverrides: { freeze_threshold: 900 } })
  assert.equal(viaDamage.assumptions.pack_freeze_threshold, undefined)
  // Legacy Cold-only targets have no level-based Poise, so pack and boss share the declared threshold.
  const legacy = prepareMinionComparison(journal, research, { overrides: { effective_level: 20, combat: { enemy_cold_resistance: 0, freeze_threshold: 300 } } })
  assert.equal(legacy.assumptions.pack_freeze_threshold, undefined)
  assert.equal(legacy.snapshot.assumptionEvidence.pack_freeze_threshold, undefined)
  assert.equal(legacy.assumptions.freeze_threshold, 300)
})
