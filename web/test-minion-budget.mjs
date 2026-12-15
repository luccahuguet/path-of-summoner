import assert from 'node:assert/strict'
import test from 'node:test'
import { armyCode, calculateArmyCapacity, minionActionTiming, minionFiringUptime, normalizeMinionPresence, calculateArmy, calculateArmyDamage, calculateArmyHits, calculateArmyMetrics, campaignTarget, freezeThresholdSummary, calculateFirstFreeze, calculateFreezeControl, scoreArmyMetrics, spectreSpellMultiplier } from './src/minion-budget.ts'

// Independent calculator inputs, separate from the character journal.
const lightning = { name: 'Lightning Wraith', spectre: true, base_spirit: [71, 71], damage_profile: 'lightning_wraith', role: 'Fixture' }
const mage = { name: 'Skeletal Frost Mage', base_spirit: [46, 46], damage_profile: 'mage_boss', role: 'Fixture' }
const warrior = { name: 'Skeletal Warrior', free_count: 2, base_spirit: [23, 23], damage_profile: 'warrior', role: 'Fixture' }
const frost = { name: 'Frost Wraith', spectre: true, base_spirit: [59, 59], damage_profile: 'frost_wraith', role: 'Fixture' }
// Actor-20 (gem 10) pre-1.0 Spectre multiplier round(50.39 / 37.29 × 1.25, 2) = 1.69 becomes the 1.0 estimate 1.25.
const spectre10 = 1.25 / 1.69
const calculatorFixture = {
  damage_assumptions: { spectre_effective_level: 8, warrior_effective_level: 7, arsonist_effective_level: 8, warrior_attack_uptime: .5, lightning_firing_uptime: 1, shock_uptime: .5, pack_targets: 3 },
  support_profiles: {
    mage_boss: ['Cold Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Deep Freeze'],
    mage_current: ['Cold Attunement', 'Multishot II', 'Deep Freeze', 'Rapid Casting I'],
    mage_clear: ['Cold Attunement', 'Multishot II', 'Rapid Casting I', 'Deep Freeze'],
    lightning_wraith: ['Lightning Attunement', 'Controlled Destruction', 'Rapid Casting I', 'Elemental Army'],
    frost_wraith: ['Cold Attunement', 'Controlled Destruction', 'Rapid Casting I', 'Deep Freeze'],
    warrior: ['Meat Shield I', 'Elemental Army', 'Last Gasp', 'Maim'],
    arsonist: ['Fire Attunement', 'Elemental Armament II', 'Multishot II', 'Magnified Area I'],
  },
  armies: [
    { id: 'lightning-carry', units: [{ ...lightning, count: 4 }, { ...mage, count: 2 }, { ...warrior, count: 2 }] },
    { id: 'lightning-balanced', units: [{ ...lightning, count: 2 }, { ...mage, count: 5 }, { ...warrior, count: 2 }] },
    { id: 'frost-mage-only', units: [{ ...mage, count: 7 }, { ...warrior, count: 4 }] },
    { id: 'frost-wraiths', units: [{ ...frost, count: 6 }, { ...warrior, count: 3 }] },
  ],
}

test('pack geometry uses impact radius, preserves boss hits and keeps unknown reach explicit', () => {
  const assumptions = { ...calculatorFixture.damage_assumptions, pack_targets: 5, shock_uptime: 0 }
  const unit = { ...mage, count: 1, effective_level: 10, quality: 0, supports: [] }
  const hits = (change = {}, supports = [], actor = unit) => calculateArmyHits([{ ...actor, supports }], 10, { ...assumptions, ...change }, {})
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`)
  const ideal = calculateArmyMetrics([unit], 10, assumptions, {})
  for (const [formation, radius] of [['compact', 1], ['spread', 3]]) {
    for (const supports of [[], ['Magnified Area I'], ['Multishot II'], ['Multishot II', 'Magnified Area I']]) {
      const rows = hits({ pack_formation: formation }, supports)
      const primary = supports.includes('Multishot II') ? 3 : 1
      const impact = supports.includes('Magnified Area I') ? .9 : .8
      near(rows[0].packTargets, primary)
      near(rows[1].impactRadiusMetres, impact)
      near(rows[1].packTargets, primary + (5 - primary) * Math.min(1, impact ** 2 / radius ** 2))
      assert.ok(rows.every(h => h.packTargets <= 5), 'An enemy receives each component at most once')
      const geometry = calculateArmyMetrics([{ ...unit, supports }], 10, { ...assumptions, pack_formation: formation }, {})
      const original = calculateArmyMetrics([{ ...unit, supports }], 10, assumptions, {})
      assert.equal(geometry.damage.singleTarget, original.damage.singleTarget)
      assert.equal(geometry.freezePressure.singleTarget, original.freezePressure.singleTarget)
      assert.equal(geometry.durability, original.durability)
    }
  }
  const spread = calculateArmyMetrics([unit], 10, { ...assumptions, pack_formation: 'spread' }, {})
  near(spread.damage.multipleMobs, 45 * 1.11 * .8 + 36 * 1.23 * .8 * (1 + 4 * .64 / 9))
  near(spread.freezePressure.multipleMobs, 2 * spread.damage.multipleMobs)
  const control = calculateFreezeControl(spread, { pack_targets: 5, freeze_threshold: 210 })
  near(control.multipleMobs.firstFreeze.seconds, 210 / (2.1 * spread.freezePressure.multipleMobs / 5))
  assert.equal(ideal.damage.singleTarget, spread.damage.singleTarget)
  near(hits({ pack_formation: 'ideal', pack_radius_metres: 2 })[1].packTargets, 1 + 4 * .64 / 4)

  const arsonist = { ...unit, name: 'Arsonist', damage_profile: 'arsonist' }
  near(hits({ pack_formation: 'spread' }, [], arsonist)[0].packTargets, 1 + 4 * 2.56 / 9)
  near(hits({ pack_formation: 'spread' }, ['Magnified Area I'], arsonist)[0].impactRadiusMetres, 1.8)
  assert.deepEqual(hits({ pierce_followthrough: true }, ['Pierce I'], arsonist), hits({}, [], arsonist), 'No undocumented Arsonist direct hit or extra explosion')
  for (const actor of [frost, lightning]) {
    const wraith = { ...actor, count: 1, effective_level: 10, supports: [] }
    assert.equal(hits({ pack_formation: 'compact' }, [], wraith)[0].packTargets, 1)
    assert.deepEqual(hits({ pack_formation: 'compact' }, ['Magnified Area I'], wraith), hits({ pack_formation: 'compact' }, [], wraith), 'Unknown radius grants no invented area benefit')
    assert.equal(hits({ pack_formation: 'spread', unknown_pack_coverage: 'all', pack_targets: 20 }, [], wraith)[0].packTargets, actor === lightning ? 11 : 20)
    assert.equal(hits({ unknown_pack_coverage: 'primary' }, [], wraith)[0].packTargets, 1)
    assert.equal(hits({ pack_formation: 'spread' }, [], wraith)[0].impactRadiusMetres, undefined)
  }
  assert.equal(hits({ pack_formation: 'spread' }, ['Magnified Area I'], { ...lightning, count: 1, impact_radius_units: 100 })[0].packTargets, 1, 'AoE radius cannot establish chain range')
  const encounter = { ...unit, presence: { present: .5, acting: .3 } }
  assert.deepEqual(hits({ pack_formation: 'spread', uptime_basis: 'encounter', ranged_firing_uptime: .15 }, [], encounter), hits({ pack_formation: 'spread', uptime_basis: 'conditional', ranged_firing_uptime: .5 }, [], encounter), 'Coverage adds no second engagement penalty')
})

test('Pierce follow-ups are distinct pack-only hits with the penalty applied before defenses', () => {
  const unit = { ...mage, count: 1, effective_level: 10, quality: 0, supports: ['Pierce I'] }
  const assumptions = { ...calculatorFixture.damage_assumptions, pack_targets: 5, pack_formation: 'spread', pierce_followthrough: true, enemy_cold_resistance: 25 }
  const hits = calculateArmyHits([unit], 10, assumptions, {})
  assert.equal(hits.length, 3)
  const follow = hits[1]
  assert.equal(follow.packOnly, true)
  assert.equal(follow.packTargets, 1)
  assert.deepEqual(follow.nonCritical.raw.cold, [36 * .8, 54 * .8])
  assert.deepEqual(follow.nonCritical.mitigated.cold, [36 * .8 * .75, 54 * .8 * .75])
  const original = calculateArmyMetrics([unit], 10, { ...assumptions, pierce_followthrough: false }, {})
  const actual = calculateArmyMetrics([unit], 10, assumptions, {})
  assert.equal(actual.damage.singleTarget, original.damage.singleTarget)
  assert.equal(actual.freezePressure.singleTarget, original.freezePressure.singleTarget)
  assert.ok(actual.damage.multipleMobs > original.damage.multipleMobs)
  assert.deepEqual(hits[2], calculateArmyHits([unit], 10, { ...assumptions, pierce_followthrough: false }, {})[1], 'Pierce invents no additional explosion')
  for (const targets of [1, 2, 3, 5, 20]) {
    const rows = calculateArmyHits([{ ...unit, supports: ['Pierce', 'Multishot II'] }], 10, { ...assumptions, pack_targets: targets }, {})
    const projectiles = rows.filter(h => h.component !== 'Ice Shard explosion')
    assert.equal(projectiles.reduce((n, h) => n + h.packTargets, 0), Math.min(targets, 6))
    assert.ok(projectiles.every(h => h.packTargets <= 3))
    if (targets === 1) assert.equal(rows.length, 2, 'No follow-up is possible on a lone target')
  }
  for (const change of [{ pack_formation: ['ideal'] }, { pack_formation: 'wide' }, { pack_radius_metres: 0 }, { pack_radius_metres: '2' }, { pack_radius_metres: Infinity }, { unknown_pack_coverage: 'maybe' }, { pierce_followthrough: 1 }]) assert.throws(() => calculateArmyHits([unit], 10, { ...assumptions, ...change }, {}), /pack|Pack|Pierce/)
})

test('three-letter mix codes follow species and counts across reordered lineups and support changes', () => {
  const research = structuredClone(calculatorFixture)
  const carry = research.armies.find(army => army.id === 'lightning-carry')
  const balanced = research.armies.find(army => army.id === 'lightning-balanced')
  assert.equal(armyCode(carry.units), 'ZDC', 'A pinned code prevents accidental identity changes')
  assert.equal(armyCode(balanced.units), 'DBH')
  assert.equal(armyCode([...carry.units].reverse()), 'ZDC')
  assert.equal(armyCode(carry.units.map(unit => ({ ...unit, damage_profile: 'changed', free_count: 0, base_spirit: [999, 999] }))), 'ZDC', 'Supports and reservation do not define the minion mix')
  assert.equal(armyCode([...carry.units, { ...balanced.units[0], count: 0 }]), 'ZDC')
  assert.notEqual(armyCode(carry.units.map((unit, index) => ({ ...unit, count: unit.count + Number(index === 0) }))), 'ZDC', 'Changing counts gives this alternative a different code')
  assert.notEqual(armyCode(carry.units.map((unit, index) => ({ ...unit, name: index === 0 ? 'Different species' : unit.name }))), 'ZDC')
  assert.ok(research.armies.every(army => /^[A-Z]{3}$/.test(armyCode(army.units))))
})

test('damage estimates separate an isolated target from unique hits across a pack', () => {
  const { armies, damage_assumptions, support_profiles } = structuredClone(calculatorFixture)
  const assumptions = { ...damage_assumptions, pack_targets: 3 }
  const frost = calculateArmyDamage(armies.find(army => army.id === 'frost-wraiths').units, 7, assumptions, support_profiles)
  // Pre-1.0 Wraith shares (407.68 / 1182.10 minus 20.475 from three Warriors) scale from the actor-16
  // Spectre multiplier 1.48 to the derived 1.0 estimate 1.25.
  assert.ok(Math.abs(frost.singleTarget - ((407.68 - 20.475) * 1.25 / 1.48 + 20.475)) < 0.1, 'Frost Wraiths fire every 1.5 seconds')
  assert.ok(Math.abs(frost.multipleMobs - ((1182.10 - 20.475) * 1.25 / 1.48 + 20.475)) < 0.1)
  const mage = armies.find(army => army.id === 'frost-mage-only').units.find(unit => unit.damage_profile === 'mage_boss')
  const result = calculateArmyDamage([{ ...mage, count: 1 }], 7, assumptions, support_profiles)
  assert.ok(Math.abs(result.singleTarget - 72.5075) < 1e-8, 'One projectile plus one explosion on the isolated enemy')
  assert.ok(Math.abs(result.multipleMobs - 136.7925) < 1e-8, 'One projectile plus one explosion on each of three nearby enemies')
  assert.ok(Math.abs(result.averageDps - 104.65) < 1e-8, 'Average DPS is the arithmetic mean before display rounding')
  const multishot = calculateArmyDamage([{ ...mage, count: 1, damage_profile: 'mage_current' }], 7, assumptions, support_profiles)
  assert.ok(Math.abs(multishot.singleTarget - 38.92635) < 1e-8, 'Extra projectiles do not automatically shotgun the isolated enemy')
  assert.ok(Math.abs(multishot.multipleMobs - 116.77905) < 1e-8, 'Three projectiles cover the three enemies without repeated explosion credit')
  const warrior = armies[0].units.find(unit => unit.damage_profile === 'warrior')
  const melee = calculateArmyDamage([{ ...warrior, count: 1 }], 7, assumptions, support_profiles)
  assert.equal(melee.singleTarget, melee.multipleMobs, 'Melee damage is distributed, not multiplied by pack size')
  for (const army of armies) {
    const damage = calculateArmyDamage(army.units, 7, assumptions, support_profiles)
    assert.equal(damage.averageDps, (damage.singleTarget + damage.multipleMobs) / 2)
    const one = calculateArmyDamage(army.units, 7, { ...assumptions, pack_targets: 1 }, support_profiles)
    assert.equal(one.singleTarget, one.multipleMobs, `${army.id}: one-mob pack equals single target`)
  }
  for (const pack_targets of [undefined, null, 0, -1, 1.5, NaN, Infinity, '3', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => calculateArmyDamage([mage], 7, { ...assumptions, pack_targets }, support_profiles), /Pack targets/)
  }
})

test('1.0 Bind Spectre spell estimate drops the ally/monster ratio and matches GGG stated reductions', () => {
  // Pinned PoB2 Misc.lua#L10-L11 values (ally, monster) and GGG post 683 L851–L853 (REFERENCES.md, poe2-lln.15).
  assert.equal(spectreSpellMultiplier, 1.25, '1.0.0 SummonSpectrePlayer active_skill_hidden_minion_damage_+%_final = 25 (act_int.lua#L20974) is counted once (same effect as Data.lua SpectreBeastDamageFixup)')
  const assumptions = { spectre_effective_level: 10, warrior_effective_level: 10, arsonist_effective_level: 10, warrior_attack_uptime: .5, shock_uptime: 0, pack_targets: 3 }
  const sample = (profile, level) => {
    const unit = { name: profile, damage_profile: profile, count: 1, effective_level: level, quality: 0, base_spirit: [0, 0], role: 'Source fixture', supports: [] }
    return { metrics: calculateArmyMetrics([unit], NaN, assumptions, {}), hits: calculateArmyHits([unit], NaN, assumptions, {}) }
  }
  // Pre-1.0 boss DPS pinned before poe2-lln.15 (gem 10 from this file, gem 20 from test-minion-levels.mjs).
  const pinned = { 10: { frost_wraith: 53.04346666666667, lightning_wraith: 93.1528 }, 20: { frost_wraith: 211.967, lightning_wraith: 374.975 } }
  for (const [gem, ally, monster, reduction, stated] of [
    [7, 29.16, 26.57, .0876, null],
    [10, 50.39, 37.29, .2604, .25],
    [15, 106.84, 59.94, .4395, null],
    [20, 204.04, 90.02, .5583, .55],
  ]) {
    const pre = Math.round(ally / monster * 1.25 * 100) / 100
    assert.ok(Math.abs(1 - 1.25 / pre - reduction) < 5e-5, `gem ${gem}: ${pre} -> 1.25 is ${reduction * 100}% less`)
    if (stated !== null) assert.ok(Math.abs(reduction - stated) < .015, `gem ${gem} matches GGG's approximately ${stated * 100}% less`)
    for (const profile of ['frost_wraith', 'lightning_wraith']) {
      const { metrics, hits } = sample(profile, gem)
      // No level-dependent ratio remains: every hit endpoint is a rounded base spell endpoint times 1.25.
      for (const hit of hits) for (const value of Object.values(hit.nonCritical.raw).flat()) assert.ok(Number.isInteger(value / 1.25), `${profile} gem ${gem}: ${value}`)
      if (pinned[gem]) {
        const old = pinned[gem][profile]
        assert.ok(Math.abs(metrics.damage.singleTarget - old * 1.25 / pre) < 1e-8, `${profile} gem ${gem}: ${metrics.damage.singleTarget}`)
        assert.ok(Math.abs(1 - metrics.damage.singleTarget / old - reduction) < 5e-5, `${profile} gem ${gem} spell DPS is ${reduction * 100}% lower than pre-1.0`)
      }
    }
  }
})

test('level 10 matches pinned actor-20 damage, Freeze and minion Life values', () => {
  // Independently calculated from pinned Misc.lua and minion/spectre skill data; no supports or quality.
  const fixtures = [
    ['mage_boss', 75.384, 146.232, 150.768, 469],
    ['frost_wraith', 53.04346666666667 * spectre10, 159.1304 * spectre10, 53.04346666666667 * spectre10, 1107],
    ['lightning_wraith', 93.1528 * spectre10, 279.4584 * spectre10, 0, 1417],
    ['warrior', 18.1125, 18.1125, 0, 779],
    ['arsonist', 36.225, 108.675, 0, 487],
  ]
  const assumptions = { spectre_effective_level: 10, warrior_effective_level: 10, arsonist_effective_level: 10, warrior_attack_uptime: .5, shock_uptime: 0, pack_targets: 3 }
  for (const [profile, boss, pack, freeze, pool] of fixtures) {
    const unit = { name: profile, damage_profile: profile, count: 1, base_spirit: [0, 0], role: 'Source fixture', supports: [] }
    const metrics = calculateArmyMetrics([unit], 10, assumptions, {})
    for (const [actual, expected] of [[metrics.damage.singleTarget, boss], [metrics.damage.multipleMobs, pack], [metrics.freezePressure.singleTarget, freeze]]) assert.ok(Math.abs(actual - expected) < 1e-8, `${profile}: ${actual} != ${expected}`)
    assert.equal(metrics.durability, pool, profile)
    assert.throws(() => calculateArmyMetrics([{ ...unit, effective_level: 41 }], 10, assumptions, {}), /effective gem levels/)
  }
})

test('reservation rejects invalid inputs and ignores absent minions', () => {
  const unit = { name: 'Spectre', count: 1, spectre: true, base_spirit: [71, 71] }
  for (const efficiency of [-100, -101, NaN, Infinity, '22', null]) assert.throws(() => calculateArmy([unit], efficiency), /efficiency/)
  for (const count of [-1, 1.5, NaN, Infinity]) assert.throws(() => calculateArmy([{ ...unit, count }], 22), /count/)
  for (const free_count of [-1, 2, 0.5, NaN]) assert.throws(() => calculateArmy([{ ...unit, free_count }], 22), /count/)
  for (const base_spirit of [[-1, 71], [72, 71], [NaN, 71], [71], [71, Infinity], ['71', 71], [, 71]]) {
    assert.throws(() => calculateArmy([{ ...unit, base_spirit }], 22), /reservation/)
  }
  const empty = calculateArmy([{ ...unit, count: 0 }], 22)
  assert.deepEqual([empty.count, empty.min, empty.max], [0, 0, 0])
})

test('Reaver and Hound match pinned ordinary attacks, native Life and 1.0.0 non-Companion rules', () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`)
  const assumptions = { ...calculatorFixture.damage_assumptions, frost_mage_quality: 20, warrior_attack_uptime: 0.5, shock_uptime: 0 }
  const unit = (profile, level, supports = [], quality = 0) => ({ name: profile, count: 1, base_spirit: [0, 0], role: 'Independent native fixture', damage_profile: profile, effective_level: level, quality, supports })
  // Actor 20: floor(50.39) damage and 886 Life. Floored 30% spread gives
  // Reaver 16–29 and Hound 43–81 Physical; default added attack Cold is [0, 0].
  for (const [profile, level, dps, freeze, life] of [
    ['reaver', 1, 0.9487951807228916, 0, 58],
    ['hound', 1, 3.15, 0, 73],
    ['reaver', 10, 14.231927710843374, 0, 620],
    ['hound', 10, 43.4, 0, 779],
  ]) {
    const metrics = calculateArmyMetrics([unit(profile, level)], NaN, assumptions, {})
    near(metrics.damage.singleTarget, dps)
    near(metrics.damage.multipleMobs, dps, 'Melee does not get pack overlap')
    near(metrics.freezePressure.averageDps, freeze)
    assert.equal(metrics.durability, life)
  }
  const hound = supports => calculateArmyMetrics([unit('hound', 10, supports, 20)], NaN, assumptions, {})
  const ordinary = hound([])
  assert.equal(ordinary.durability, 935, 'Quality grants 20% more Life; final Life rounds')
  near(ordinary.damage.averageDps, 43.4, 'Quality does not add ordinary hit damage')
  const shielded = hound(['Meat Shield I'])
  near(shielded.durability, 935 / 0.65)
  near(shielded.damage.averageDps, 43.4 * 0.65)
  assert.equal(shielded.freezePressure.averageDps, 0)
  // Loyal Pack (1.0.0 L737): 3 Infernal Hounds total = 3x damage & capacity at 0 Spirit.
  const loyalPack = calculateArmyMetrics([{ ...unit('hound', 10, ['Meat Shield I'], 20), actors_per_count: 3 }], NaN, assumptions, {})
  near(loyalPack.damage.singleTarget, shielded.damage.singleTarget * 3)
  near(loyalPack.damage.multipleMobs, shielded.damage.multipleMobs * 3)
  near(loyalPack.durability, shielded.durability * 3)
  assert.equal(calculateArmy([{ ...unit('hound', 10, [], 20), actors_per_count: 3 }], 0).count, 3)
  assert.equal(calculateArmy([{ ...unit('hound', 10, [], 20), actors_per_count: 3 }], 0).max, 0)
  assert.deepEqual(calculateArmyMetrics([unit('reaver', 10, [], 20)], NaN, assumptions, {}), calculateArmyMetrics([unit('reaver', 10)], NaN, assumptions, {}), 'No-command Reaver quality gets no Rage credit')
  for (const profile of ['reaver', 'hound']) {
    assert.throws(() => calculateArmyMetrics([unit(profile, 41)], 10, assumptions, {}), /levels 1–40/)
    assert.throws(() => calculateArmyMetrics([{ ...unit(profile, 10), effective_level: undefined }], 10, assumptions, {}), /levels 1–40/)
    assert.throws(() => calculateArmyMetrics([unit(profile, 10, ['Multishot II'])], 10, assumptions, {}), /Projectile support/)
    assert.throws(() => calculateArmyMetrics([unit(profile, 10, ['Rapid Casting I'])], 10, assumptions, {}), /Spell support/)
    assert.throws(() => calculateArmyMetrics([unit(profile, 10, ['Loyalty'])], 10, assumptions, {}), /companion/)
    assert.throws(() => calculateArmyCapacity([unit(profile, 10, ['Loyalty'])], 10, assumptions, {}), /companion/)
  }
  for (const profile of ['constructor', 'toString']) assert.throws(() => calculateArmyMetrics([unit(profile, 10)], 10, assumptions, {}), /Missing damage profile/)
})

test('Sniper ordinary bow hits use pinned endpoints, ranged firing and damage quality without command effects', () => {
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0, ranged_firing_uptime: 1 }
  const unit = { name: 'Skeletal Sniper', damage_profile: 'sniper', count: 1, supports: [], quality: 0 }
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`)
  // Independent pinned actor-2/14/20 fixtures with default [0, 0] added Cold.
  for (const [level, endpoints, dps, life] of [[1, [3, 5], 2.8, 45], [7, [23, 43], 23.1, 310], [10, [40, 74], 39.9, 487]]) {
    const selected = { ...unit, effective_level: level }
    const hits = calculateArmyHits([selected], NaN, assumptions, {})
    assert.equal(hits.length, 1, 'No Gas Arrow, poison cloud or explosion')
    assert.equal(hits[0].component, 'Automatic attack')
    assert.deepEqual(hits[0].nonCritical.raw.physical, endpoints)
    assert.deepEqual(hits[0].nonCritical.raw.cold, [0, 0])
    assert.deepEqual(hits[0].nonCritical.raw.fire, [0, 0])
    const metrics = calculateArmyMetrics([selected], NaN, assumptions, {})
    near(metrics.damage.singleTarget, dps)
    near(metrics.damage.multipleMobs, dps, 'Ordinary arrows have no area hit')
    assert.equal(metrics.freezePressure.singleTarget, 0)
    assert.equal(metrics.durability, life)
    const quality = calculateArmyMetrics([{ ...selected, quality: 20 }], NaN, assumptions, {})
    near(quality.damage.singleTarget, dps * 1.2)
    assert.equal(quality.freezePressure.singleTarget, 0)
    assert.equal(quality.durability, life)
  }
  const selected = { ...unit, effective_level: 10 }
  near(calculateArmyMetrics([{ ...selected, supports: ['Heft'] }], NaN, assumptions, {}).damage.singleTarget, 47.67)
  near(calculateArmyMetrics([{ ...selected, supports: ['Brutality I'] }], NaN, assumptions, {}).damage.singleTarget, 49.875)
  near(calculateArmyMetrics([selected], NaN, { ...assumptions, ranged_firing_uptime: .25, warrior_attack_uptime: 1 }, {}).damage.singleTarget, 39.9 * .25)
  for (const effective_level of [undefined, 0, 41]) assert.throws(() => calculateArmyMetrics([{ ...selected, effective_level }], 10, assumptions, {}), /effective gem levels/)
  for (const support of ['Heavy Swing', 'Rapid Casting I', 'Controlled Destruction', 'Loyalty']) assert.throws(() => calculateArmyMetrics([{ ...selected, supports: [support] }], NaN, assumptions, {}))
})

test('Sniper Multishot and optional Pierce cover distinct targets with each hit mitigated separately', () => {
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0, pack_targets: 5, enemy_armour: 200, enemy_cold_resistance: 25 }
  const unit = { name: 'Skeletal Sniper', damage_profile: 'sniper', count: 1, effective_level: 10, quality: 20, supports: ['Multishot II', 'Pierce I'] }
  const primary = calculateArmyHits([unit], NaN, assumptions, {})
  assert.equal(primary.length, 1, 'Pierce alignment is opt-in')
  const hits = calculateArmyHits([unit], NaN, { ...assumptions, pierce_followthrough: true }, {})
  assert.deepEqual(hits.map(h => h.packTargets), [3, 2])
  assert.equal(hits[1].packOnly, true)
  assert.deepEqual(hits[0].nonCritical.raw.physical, [40 * .75 * 1.2, 74 * .75 * 1.2])
  assert.ok(Math.abs(hits[0].nonCritical.rate + hits[0].critical.rate - .8 / 1.5) < 1e-12)
  for (const hit of hits) for (const pass of [hit.nonCritical, hit.critical]) {
    const mean = (pass.raw.physical[0] + pass.raw.physical[1]) / 2
    const reduction = 200 / (200 + 10 * mean)
    assert.ok(Math.abs(pass.mitigated.physical[0] - pass.raw.physical[0] * (1 - reduction)) < 1e-12)
    assert.equal(pass.mitigated.cold[1], pass.raw.cold[1] * .75)
  }
  assert.ok(Math.abs(hits[1].nonCritical.raw.physical[1] - hits[0].nonCritical.raw.physical[1] * .8) < 1e-12)
  for (const pack_targets of [1, 2, 3, 4, 20]) {
    const rows = calculateArmyHits([unit], NaN, { ...assumptions, pack_targets, pierce_followthrough: true }, {})
    assert.ok(rows.reduce((sum, hit) => sum + hit.packTargets, 0) <= pack_targets)
    assert.equal(rows[0].packTargets, Math.min(pack_targets, 3))
    const before = calculateArmyDamage([unit], NaN, { ...assumptions, pack_targets }, {})
    const after = calculateArmyDamage([unit], NaN, { ...assumptions, pack_targets, pierce_followthrough: true }, {})
    assert.equal(before.singleTarget, after.singleTarget, 'Extra arrows and follow-ups never shotgun the boss')
  }
})

test('Frost Mage quality scales only Mage damage and Freeze pressure', () => {
  const research = structuredClone(calculatorFixture)
  const assumptions = { ...research.damage_assumptions, frost_mage_quality: 20 }
  const templates = research.armies.flatMap(army => army.units)
  templates.push({ name: 'Skeletal Arsonist', count: 1, base_spirit: [44, 44], damage_profile: 'arsonist', role: 'Automatic fire bombs' })
  for (const profile of Object.keys(research.support_profiles)) {
    const unit = { ...templates.find(unit => unit.damage_profile === (profile.startsWith('mage_') ? 'mage_boss' : profile)), count: 1, free_count: 0, damage_profile: profile }
    const zero = calculateArmyMetrics([unit], 7, { ...assumptions, frost_mage_quality: 0 }, research.support_profiles)
    const quality = calculateArmyMetrics([unit], 7, assumptions, research.support_profiles)
    const multiplier = profile.startsWith('mage_') ? 1.2 : 1
    for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) assert.ok(Math.abs(quality.damage[metric] - zero.damage[metric] * multiplier) < 1e-8, `${profile}/${metric}: quality affects only Mages`)
    assert.ok(Math.abs(quality.freezePressure.averageDps - zero.freezePressure.averageDps * multiplier) < 1e-8)
    assert.equal(quality.durability, zero.durability, 'Quality grants no minion Life or Energy Shield')
  }
  const mage = templates.find(unit => unit.damage_profile === 'mage_boss')
  const zeroDamage = calculateArmyDamage([mage], 7, research.damage_assumptions, research.support_profiles)
  assert.deepEqual(calculateArmyDamage([mage], 7, { ...assumptions, frost_mage_quality: null }, research.support_profiles), zeroDamage, 'Unknown quality adds no invented bonus')
  for (const frost_mage_quality of [-1, NaN, Infinity, '20', false]) assert.throws(() => calculateArmyDamage([mage], 7, { ...assumptions, frost_mage_quality }, research.support_profiles), /Frost Mage quality/)
})

test('Bind Spectre quality improves only bound minions, including cold buildup, without changing reservation or durability', () => {
  const research = structuredClone(calculatorFixture)
  const templates = research.armies.flatMap(army => army.units)
  const assumptions = { ...research.damage_assumptions, frost_mage_quality: 20, bind_spectre_quality: 10 }
  for (const profile of ['lightning_wraith', 'frost_wraith', 'mage_boss', 'warrior']) {
    const unit = { ...templates.find(unit => unit.damage_profile === profile), count: 1, free_count: 0 }
    const zero = calculateArmyMetrics([unit], 7, { ...assumptions, bind_spectre_quality: 0 }, research.support_profiles)
    const quality = calculateArmyMetrics([unit], 7, assumptions, research.support_profiles)
    const multiplier = unit.spectre ? 1.1 : 1
    for (const metric of ['singleTarget', 'multipleMobs', 'averageDps']) assert.ok(Math.abs(quality.damage[metric] - zero.damage[metric] * multiplier) < 1e-8, `${profile}/${metric}: only bound minions gain damage`)
    assert.ok(Math.abs(quality.freezePressure.averageDps - zero.freezePressure.averageDps * multiplier) < 1e-8)
    assert.equal(quality.durability, zero.durability)
  }
  const army = research.armies.find(army => army.id === 'lightning-balanced')
  const budget = calculateArmy(army.units, 22)
  const zero = calculateArmyDamage(army.units, 7, { ...assumptions, bind_spectre_quality: 0 }, research.support_profiles)
  const spectres = calculateArmyDamage(army.units.filter(unit => unit.spectre), 7, { ...assumptions, bind_spectre_quality: 0 }, research.support_profiles)
  const quality = calculateArmyDamage(army.units, 7, assumptions, research.support_profiles)
  assert.ok(Math.abs(quality.averageDps - zero.averageDps - spectres.averageDps * 0.1) < 1e-8, 'Mixed army gains only the extra Spectre damage')
  assert.deepEqual(calculateArmy(army.units, 22), budget, 'Quality leaves minion counts and Spirit inputs unchanged')
  assert.deepEqual(calculateArmyDamage(army.units, 7, { ...assumptions, bind_spectre_quality: null }, research.support_profiles), zero)
  for (const bind_spectre_quality of [-1, NaN, Infinity, '10', false]) assert.throws(() => calculateArmyDamage(army.units, 7, { ...assumptions, bind_spectre_quality }, research.support_profiles), /Bind Spectre quality/)
})

test('capacity rejects unknown profiles, including inherited object property names', () => {
  for (const profile of ['unknown', 'constructor', '__proto__', 'toString']) {
    assert.throws(() => calculateArmyCapacity([{ ...mage, count: 1, effective_level: 11, supports: [], damage_profile: profile }], 11, calculatorFixture.damage_assumptions, {}), /Missing durability profile/)
  }
})

test('defensive potential uses native pools, supported Cold, and native Freeze buildup bonuses', () => {
  const { armies, damage_assumptions, support_profiles } = structuredClone(calculatorFixture)
  const unit = profile => ({ ...armies.flatMap(army => army.units).find(unit => unit.damage_profile === profile), count: 1 })
  const sample = units => calculateArmyMetrics(units, 7, damage_assumptions, support_profiles)
  const lightning = sample([unit('lightning_wraith')])
  assert.equal(lightning.durability, 1064, 'Actor 16: floor(665 × 1.6); native ES splits this pool rather than adding another 35%')
  assert.equal(lightning.freezePressure.averageDps, 0)
  const warrior = sample([unit('warrior')])
  assert.equal(warrior.durability, 497 / 0.65, 'Actor 14: floor(565 × 0.88), divided by Meat Shield damage taken')
  assert.equal(warrior.freezePressure.averageDps, 0, 'Warriors have no phantom Freeze buildup without Cold supports or explicit added_attack_cold')
  const withAddedCold = calculateArmyMetrics([unit('warrior')], 7, { ...damage_assumptions, added_attack_cold: [1, 4] }, support_profiles)
  assert.ok(Math.abs(withAddedCold.freezePressure.averageDps - 0.853125) < 1e-8, 'Explicit added_attack_cold contributes at the assumed melee uptime')
  const withoutShield = { ...support_profiles, warrior: support_profiles.warrior.filter(name => name !== 'Meat Shield I') }
  assert.equal(calculateArmyMetrics([unit('warrior')], 7, damage_assumptions, withoutShield).durability, 497)
  const mage = sample([unit('mage_boss')])
  assert.equal(mage.durability, 299, 'Actor 14: floor(565 × 0.53)')
  assert.equal(mage.freezePressure.averageDps, 2 * mage.damage.averageDps, 'Ice Shard has 100% more Freeze buildup on both damage components, without doubling damage')
  const frost = sample([unit('frost_wraith')])
  assert.equal(frost.durability, 831, 'Actor 16: floor(665 × 1.25)')
  assert.equal(frost.freezePressure.averageDps, frost.damage.averageDps, 'Frost Wraith basic explosion has no native extra Freeze buildup')
  const mixed = sample([unit('mage_boss'), unit('lightning_wraith')])
  assert.ok(Math.abs(mixed.freezePressure.averageDps - mage.freezePressure.averageDps * 1.1) < 1e-8, 'Shock amplifies existing Cold buildup; pure Lightning still has none')
  const zeroFiring = calculateArmyMetrics([unit('mage_boss'), unit('lightning_wraith')], 7, { ...damage_assumptions, lightning_firing_uptime: 0 }, support_profiles)
  assert.deepEqual(zeroFiring.damage, mage.damage, 'A Wraith that never fires cannot supply Shock')
  assert.deepEqual(zeroFiring.freezePressure, mage.freezePressure)
  const offElement = { ...support_profiles, mage_boss: support_profiles.mage_boss.map(name => name === 'Cold Attunement' ? 'Lightning Attunement' : name) }
  const converted = calculateArmyMetrics([unit('mage_boss')], 7, damage_assumptions, offElement)
  assert.ok(Math.abs(converted.freezePressure.averageDps - mage.freezePressure.averageDps * 0.4) < 1e-8, 'Opposite Attunement halves native Cold and adds a different element; only the remaining Cold earns control credit')
  for (const metric of ['singleTarget', 'multipleMobs']) {
    assert.ok(mage.freezePressure[metric] > frost.freezePressure[metric], 'Mage native Freeze bonus matters for boss and pack damage')
  }
})

test('explicit support profiles drive hit DPS, including the fourth slot and utility-only gems', () => {
  const { armies, damage_assumptions, support_profiles } = structuredClone(calculatorFixture)
  const mage = { ...armies.find(army => army.id === 'frost-mage-only').units[0], count: 1 }
  const original = calculateArmyDamage([mage], 7, damage_assumptions, support_profiles)
  const fourthSlot = { ...support_profiles, mage_boss: [...support_profiles.mage_boss.slice(0, 3), 'Meat Shield I'] }
  const shielded = calculateArmyDamage([mage], 7, damage_assumptions, fourthSlot)
  assert.ok(Math.abs(shielded.singleTarget - original.singleTarget * 0.65) < 1e-8, 'Changing the fourth support changes the estimate')
  assert.ok(Math.abs(shielded.multipleMobs - original.multipleMobs * 0.65) < 1e-8)
  const utilitySwap = { ...support_profiles, mage_boss: [...support_profiles.mage_boss.slice(0, 3), 'Elemental Army'] }
  assert.deepEqual(calculateArmyDamage([mage], 7, damage_assumptions, utilitySwap), original, 'Utility supports do not invent hit DPS')
  const reversed = { ...support_profiles, mage_boss: [...support_profiles.mage_boss].reverse() }
  assert.deepEqual(calculateArmyDamage([mage], 7, damage_assumptions, reversed), original, 'Priority order does not change gem mechanics')
  const noControlled = { ...support_profiles, mage_boss: support_profiles.mage_boss.map(name => name === 'Controlled Destruction' ? 'Elemental Army' : name) }
  assert.ok(Math.abs(calculateArmyDamage([mage], 7, damage_assumptions, noControlled).singleTarget - 64.87725) < 1e-8, 'Removing Controlled Destruction restores the projectile and explosion crit multipliers')
  const warrior = { ...armies[0].units.find(unit => unit.damage_profile === 'warrior'), count: 1 }
  assert.ok(Math.abs(calculateArmyDamage([warrior], 7, damage_assumptions, support_profiles).singleTarget - 6.825) < 1e-8, 'Warrior output includes Meat Shield and melee uptime')
  const arsonist = { name: 'Skeletal Arsonist', count: 1, base_spirit: [44, 44], damage_profile: 'arsonist', role: 'Automatic fire bombs' }
  assert.ok(Math.abs(calculateArmyDamage([arsonist], 7, damage_assumptions, support_profiles).singleTarget - 22.491) < 1e-8, 'Arsonists include conversion, Attunement, elemental-only amplification, and Multishot penalties')
  assert.throws(() => calculateArmyDamage([mage], 7, damage_assumptions, { ...support_profiles, mage_boss: ['Unmodeled support'] }), /Unsupported gem/)
  const lightning = { ...armies[0].units.find(unit => unit.damage_profile === 'lightning_wraith'), count: 1 }
  const twoSlots = { ...support_profiles, lightning_wraith: support_profiles.lightning_wraith.slice(0, 2) }
  const rapidAlternative = { ...support_profiles, lightning_wraith: ['Lightning Attunement', 'Rapid Casting I'] }
  assert.ok(calculateArmyDamage([lightning], 7, damage_assumptions, twoSlots).singleTarget > calculateArmyDamage([lightning], 7, damage_assumptions, rapidAlternative).singleTarget, 'Two-socket Wraith priority includes Controlled Destruction, whose net gain exceeds Rapid Casting at native crit chance')
})


test('the shared scorer preserves full precision and zero-reference behavior', () => {
  const metrics = { damage: { singleTarget: 50, multipleMobs: 100, averageDps: 75 }, freezePressure: { singleTarget: 40, multipleMobs: 80, averageDps: 60 }, durability: 25 }
  const reference = { damage: 100, freezePressure: 80, durability: 100 }
  const scores = scoreArmyMetrics(metrics, reference, 'averageDps', { freeze_threshold: 262.5, freeze_window: 5, pack_targets: 2 })
  for (const [field, expected] of Object.entries({ dpsScore: 75, durabilityScore: 25, controlScore: 75, protectionScore: 50, safetyScore: 175 / 3, fitScore: 65 })) assert.ok(Math.abs(scores[field] - expected) < 1e-12)
  assert.ok(Math.abs(scores.fitScore - (0.4 * scores.dpsScore + 0.6 * scores.safetyScore)) < 1e-12)
  const fractional = scoreArmyMetrics({ ...metrics, damage: { ...metrics.damage, averageDps: 75.125 }, durability: 25.125 }, reference, 'averageDps', { freeze_threshold: 262.5, freeze_window: 5, pack_targets: 2 })
  assert.equal(fractional.dpsScore, 75.125)
  assert.equal(fractional.durabilityScore, 25.125)
  assert.ok(Math.abs(fractional.protectionScore - 50.0625) < 1e-12)
  assert.equal(fractional.fitScore, 65.1)
  assert.equal(scoreArmyMetrics(metrics, { damage: 0, freezePressure: 0, durability: 0 }, 'singleTarget').fitScore, 0)
  assert.equal(scoreArmyMetrics(metrics, { damage: 1, freezePressure: 1, durability: 1 }, 'multipleMobs', { freeze_threshold: 1 }).fitScore, 100)
})

test('boss and pack Freeze use their own Poise thresholds, falling back to the shared threshold', () => {
  // Pinned PoB: Unique bosses get Poise MORE 500 (×6) and ordinary enemies none (REFERENCES.md, Freeze).
  const target = campaignTarget(80)
  assert.equal(target.freeze_threshold, 213635 * 6)
  assert.equal(target.pack_freeze_threshold, 213635)
  // Same per-target buildup on boss and pack: 2.1 × 21 / 210 = 21% per second against the boss.
  const metrics = { damage: { singleTarget: 100, multipleMobs: 300, averageDps: 200 }, freezePressure: { singleTarget: 20, multipleMobs: 60, averageDps: 40 }, durability: 1 }
  const shared = calculateFreezeControl(metrics, { freeze_threshold: 210, freeze_window: 5, pack_targets: 3 })
  assert.equal(shared.singleTarget.firstFreeze.seconds, 5)
  assert.equal(shared.multipleMobs.firstFreeze.seconds, 5, 'Without a pack threshold the pack shares the boss threshold')
  const split = calculateFreezeControl(metrics, { freeze_threshold: 210, pack_freeze_threshold: 35, freeze_window: 5, pack_targets: 3 })
  assert.equal(split.singleTarget.firstFreeze.seconds, 5, 'The boss keeps its own threshold')
  assert.ok(Math.abs(split.multipleMobs.firstFreeze.seconds - 5 / 6) < 1e-12, 'A six times lower pack threshold freezes six times sooner')
  assert.deepEqual([split.singleTarget.score, split.multipleMobs.score, split.averageDps], [0, 100, 50])
  assert.equal(calculateFreezeControl(metrics, { pack_freeze_threshold: 35, pack_targets: 3 }).singleTarget.firstFreeze, null, 'A pack threshold never invents a boss threshold')
  for (const value of [0, -1, NaN, Infinity, null, '5']) {
    assert.throws(() => calculateFreezeControl(metrics, { freeze_threshold: 210, pack_freeze_threshold: value }), /Pack Freeze threshold must be positive/)
  }
  assert.equal(freezeThresholdSummary({ freeze_threshold: 1281810, pack_freeze_threshold: 213635 }), 'Boss Freeze threshold 1281810 · pack 213635 (Normal monsters, Magic ×1.26 and Rare ×2.25 Poise unmodeled)')
  assert.equal(freezeThresholdSummary({ freeze_threshold: 2093.5 }), 'Freeze threshold 2093.5 for boss and pack')
  assert.equal(freezeThresholdSummary({}), 'Freeze threshold unknown for boss and pack')
})

test('absolute first-Freeze credit saturates, expires, respects lifetime and averages per-target pack control', () => {
  // Explicit assumed fixture: threshold 210, 5 s window, three homogeneous targets.
  // At 2.1 buildup scale, pressure 40 freezes in 2.5 s; pack pressure 60 / 3 in 5 s.
  const metrics = { damage: { singleTarget: 200, multipleMobs: 300, averageDps: 250 }, freezePressure: { singleTarget: 40, multipleMobs: 60, averageDps: 50 }, durability: 100 }
  const calibration = { freeze_threshold: 210, freeze_window: 5, pack_targets: 3 }
  const before = structuredClone({ metrics, calibration })
  const control = calculateFreezeControl(metrics, calibration)
  assert.equal(control.singleTarget.firstFreeze.seconds, 2.5)
  assert.equal(control.multipleMobs.firstFreeze.seconds, 5)
  assert.deepEqual([control.singleTarget.score, control.multipleMobs.score, control.averageDps], [100, 0, 50])
  assert.equal(control.singleTarget.killSeconds, null, 'Unknown Life is not a zero-life target')
  const score = input => scoreArmyMetrics(metrics, { damage: 250, durability: 100, freezePressure: 1e9 }, 'averageDps', input).controlScore
  assert.equal(score(calibration), 50, 'No feasible-domain Freeze denominator can cancel calibration')
  assert.equal(score({ ...calibration, freeze_threshold: 420 }), 0)
  assert.equal(score({ ...calibration, freeze_threshold: 105 }), 100)
  assert.equal(score({ ...calibration, freeze_window: 10 }), 100)
  const known = calculateFreezeControl(metrics, { ...calibration, enemy_life: 600 })
  assert.equal(known.singleTarget.window, 3)
  assert.ok(Math.abs(known.singleTarget.score - 100 / 3) < 1e-12)
  assert.equal(known.multipleMobs.window, 5)
  assert.equal(calculateFreezeControl(metrics, { ...calibration, enemy_life: 500 }).singleTarget.score, 0, 'Freeze at death earns no credit')
  const fast = { ...metrics, damage: { singleTarget: 500, multipleMobs: 1500, averageDps: 1000 } }
  assert.equal(calculateFreezeControl(fast, { ...calibration, enemy_life: 600 }).singleTarget.score, 0)
  assert.equal(calculateFreezeControl(metrics, { ...calibration, enemy_life: Number.MIN_VALUE, freeze_threshold: Number.MIN_VALUE }).averageDps, 0, 'Underflowed lifetime cannot produce NaN control')
  assert.equal(calculateFreezeControl(metrics, { pack_targets: 3 }).averageDps, 0, 'Unknown threshold gives no invented control')
  assert.equal(calculateFreezeControl({ ...metrics, freezePressure: { singleTarget: 0, multipleMobs: 0, averageDps: 0 } }, calibration).averageDps, 0)
  const partial = calculateFreezeControl({ ...metrics, freezePressure: { singleTarget: 25, multipleMobs: 75, averageDps: 50 } }, calibration)
  assert.ok(Math.abs(partial.averageDps - 40) < 1e-12, 'A 4-second first Freeze earns 40, including per-target pack projection')
  for (const field of ['freeze_window', 'enemy_life', 'freeze_threshold']) for (const value of [0, -1, NaN, Infinity, null, '5']) {
    assert.throws(() => calculateFreezeControl(metrics, { ...calibration, [field]: value }), /must be positive/)
    assert.throws(() => calculateArmyMetrics([], 1, { ...calculatorFixture.damage_assumptions, [field]: value }, {}), /must be positive/)
  }
  for (const pack_targets of [null, 0, -1, .5, NaN, Infinity, '3', Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => calculateFreezeControl(metrics, { ...calibration, pack_targets }), /Pack targets/)
  assert.deepEqual({ metrics, calibration }, before)
})


test('uptime and target resistance scale typed DPS and Freeze pressure without inventing survival', () => {
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0 }
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8)
  for (const profile of ['mage_current', 'frost_wraith', 'lightning_wraith', 'arsonist', 'warrior', 'reaver', 'hound']) {
    const unit = { name: profile, damage_profile: profile, effective_level: 10, quality: 0, count: 1, base_spirit: [0, 0], role: 'Independent uptime fixture', supports: [] }
    const nominal = calculateArmyMetrics([unit], 10, assumptions, {})
    const changed = calculateArmyMetrics([unit], 10, { ...assumptions, ranged_firing_uptime: .75, lightning_firing_uptime: .25, warrior_attack_uptime: .75 }, {})
    const multiplier = profile === 'lightning_wraith' ? .25 : ['warrior', 'reaver', 'hound'].includes(profile) ? 1.5 : .75
    near(changed.damage.singleTarget, nominal.damage.singleTarget * multiplier)
    near(changed.freezePressure.singleTarget, nominal.freezePressure.singleTarget * multiplier)
    assert.equal(changed.durability, nominal.durability)
    const resisted = calculateArmyMetrics([unit], 10, { ...assumptions, enemy_cold_resistance: 50 }, {})
    near(resisted.freezePressure.singleTarget, nominal.freezePressure.singleTarget / 2)
    const rawCold = nominal.freezePressure.singleTarget / (profile.startsWith('mage_') ? 2 : 1)
    near(resisted.damage.singleTarget, nominal.damage.singleTarget - rawCold / 2)
    const immune = calculateArmyMetrics([unit], 10, { ...assumptions, enemy_cold_resistance: 100 }, {})
    assert.equal(immune.freezePressure.averageDps, 0)
  }
  for (const field of ['ranged_firing_uptime', 'lightning_firing_uptime']) for (const value of [-1, 1.01, NaN, null, '0.5']) assert.throws(() => calculateArmyMetrics([], 1, { ...assumptions, [field]: value }, {}), /Uptime/)
  for (const value of [-101, 101, null, NaN, '0']) assert.throws(() => calculateArmyMetrics([], 1, { ...assumptions, enemy_cold_resistance: value }, {}), /Cold resistance/)
  for (const value of [0, -1, NaN, Infinity, null, '100']) assert.throws(() => calculateArmyMetrics([], 1, { ...assumptions, freeze_threshold: value }, {}), /Freeze threshold/)
})

test('first-Freeze projection follows pinned 2.1 scale and represents no buildup without Infinity', () => {
  assert.deepEqual(calculateFirstFreeze(100, 210), { buildupPerSecond: 100, seconds: 1 })
  assert.deepEqual(calculateFirstFreeze(100, 420), { buildupPerSecond: 50, seconds: 2 })
  assert.deepEqual(calculateFirstFreeze(50, 210), { buildupPerSecond: 50, seconds: 2 })
  assert.deepEqual(calculateFirstFreeze(0, 210), { buildupPerSecond: 0, seconds: null })
  for (const inputs of [[-1, 210], [NaN, 210], [100, 0], [100, Infinity]]) assert.throws(() => calculateFirstFreeze(...inputs), /calibration/)
})

test('finite extreme Freeze calibration avoids intermediate overflow and false early credit', () => {
  for (const value of [Number.MAX_VALUE, Number.MIN_VALUE]) {
    assert.deepEqual(calculateFirstFreeze(value, value), { buildupPerSecond: 210, seconds: 1 / 2.1 })
  }
  const fast = calculateFirstFreeze(Number.MAX_VALUE, 1)
  assert.equal(fast.buildupPerSecond, Infinity)
  assert.ok(fast.seconds > 0 && Math.abs(fast.seconds - (1 / Number.MAX_VALUE) / 2.1) <= Number.MIN_VALUE, 'An overflowing rate still has a representable nonzero Freeze time')
  const faster = calculateFirstFreeze(Number.MAX_VALUE, .1)
  assert.equal(faster.buildupPerSecond, Infinity)
  assert.ok(faster.seconds > 0 && Math.abs(faster.seconds / fast.seconds - .1) < 1e-12, 'An overflowing pressure/threshold ratio preserves relative Freeze time')
  const slow = calculateFirstFreeze(3e-309, 1).seconds
  assert.ok(Number.isFinite(slow) && Math.abs(slow / (1 / (2.1 * 3e-309)) - 1) < 1e-14)
  const metrics = { damage: { singleTarget: 1, multipleMobs: 1 }, freezePressure: { singleTarget: Number.MAX_VALUE, multipleMobs: Number.MAX_VALUE } }
  assert.equal(calculateFreezeControl(metrics, { freeze_threshold: Number.MAX_VALUE, freeze_window: .1 }).averageDps, 0, 'Freeze after the window earns no credit even with large finite inputs')
  assert.equal(calculateFreezeControl(metrics, { freeze_threshold: .1, freeze_window: Number.MIN_VALUE }).averageDps, 0, 'Ratio overflow cannot invent a Freeze before a positive window ends')
})

test('Physical supports use endpoint math, separate melee speed, and apply 1.0.0 Brutality I extra Physical with 50% less Elemental', () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`)
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0 }
  const sample = (profile, supports, level = 10) => calculateArmyMetrics([{ name: profile, count: 1, base_spirit: [0, 0], damage_profile: profile, effective_level: level, quality: 0, supports }], NaN, assumptions, {})
  // Independent pinned actor-20 endpoints, before support modifiers and crit.
  for (const [profile, min, max, attackTime] of [['warrior', 24, 45, 1], ['reaver', 16, 29, .83], ['hound', 43, 81, .75]]) {
    const physical = (min + max) / 2, heft = (min + max * 1.3) / 2
    const rate = 1.05 / attackTime * .5
    const ordinary = sample(profile, [])
    near(sample(profile, ['Heft']).damage.averageDps, heft * rate)
    assert.deepEqual(sample(profile, ['Heft']).freezePressure, ordinary.freezePressure)
    near(sample(profile, ['Heavy Swing']).damage.averageDps, physical * 1.35 * rate * .9)
    assert.equal(sample(profile, ['Heavy Swing']).freezePressure.averageDps, 0)
    for (const attunement of ['Cold Attunement', 'Fire Attunement', 'Lightning Attunement']) {
      const brutal = sample(profile, ['Brutality I', attunement, 'Heft', 'Heavy Swing'])
      // Gain 25% of pre-support hit as extra Physical (before Heft/Heavy Swing) + Attunement 25% halved by Brutality I.
      near(brutal.damage.averageDps, (heft * 1.25 * 1.35 + physical * .25 * .5) * rate * .9)
      near(brutal.freezePressure.averageDps, attunement === 'Cold Attunement' ? physical * .25 * .5 * rate * .9 : 0)
      assert.equal(brutal.durability, ordinary.durability)
    }
  }
  // At level 1 Reaver has floored 1–2 Physical: Heft gives 1.8, rather than a blanket 15% average bonus.
  near(sample('reaver', ['Heft'], 1).damage.averageDps, 1.8 * 1.05 / .83 * .5)

  // Arsonist converts 70% of 24–45 into Fire before type modifiers:
  // remaining Physical is 7.2–13.5, Fire is 16.8–31.5, raw total is 24–45 (mean 34.5).
  const arsonist = sample('arsonist', ['Heft', 'Cold Attunement', 'Elemental Armament II'])
  near(arsonist.damage.singleTarget, (12.375 + (8.625 + 12.075) * 1.25) * 1.05)
  near(arsonist.freezePressure.singleTarget, 8.625 * 1.25 * 1.05)
  // Brutality I adds 25% of total (6–11.25) to Physical -> [13.2, 24.75], then Heft scales max by 1.3 -> [13.2, 32.175] (mean 22.6875).
  for (const [attunement, cold, fire, lightning] of [
    ['Cold Attunement', 34.5 * .25 * .5 * 1.25, 24.15 * .5 * .5 * 1.25, 0],
    ['Fire Attunement', 0, (24.15 + 34.5 * .25) * .5 * 1.25, 0],
    ['Lightning Attunement', 0, 24.15 * .5 * .5 * 1.25, 34.5 * .25 * .5 * 1.25],
  ]) {
    const brutal = sample('arsonist', ['Brutality I', 'Heft', attunement, 'Elemental Armament II'])
    near(brutal.damage.singleTarget, (22.6875 + cold + fire + lightning) * 1.05)
    near(brutal.damage.multipleMobs, brutal.damage.singleTarget * 3)
    near(brutal.freezePressure.singleTarget, cold * 1.05)
  }
  for (const profile of ['mage_boss', 'frost_wraith', 'lightning_wraith']) {
    const base = sample(profile, [])
    assert.deepEqual(sample(profile, ['Heft']), base, 'Heft legally links to pure elemental hits without improving them')
    // Pure elemental spell with Brutality I alone: +25% extra Physical and 50% less Elemental (0.75x total unmitigated), Cold Freeze halved.
    const brutalOnly = sample(profile, ['Brutality I'])
    near(brutalOnly.damage.singleTarget, base.damage.singleTarget * .75)
    near(brutalOnly.freezePressure.singleTarget, base.freezePressure.singleTarget * .5)
    // With Brutality I + Cold Attunement: Cold spells gain +25% Physical + 0.5 * 1.25 Cold = 0.875x total; Lightning gains +25% Physical + 0.5 * (0.25 Cold + 0.5 Lightning) = 0.625x total.
    const brutal = sample(profile, ['Brutality I', 'Cold Attunement'])
    const expectedScale = profile === 'lightning_wraith' ? .625 : .875
    near(brutal.damage.singleTarget, base.damage.singleTarget * expectedScale)
    if (profile === 'lightning_wraith') near(brutal.freezePressure.singleTarget, base.damage.singleTarget * .125)
    else near(brutal.freezePressure.singleTarget, base.freezePressure.singleTarget * .625)
    assert.equal(brutal.durability, base.durability)
  }
  for (const profile of ['arsonist', 'mage_boss', 'frost_wraith', 'lightning_wraith']) assert.throws(() => sample(profile, ['Heavy Swing']), /melee attack/)
})

test('Controlled Destruction grants 30% more Spell Hit Damage and disables crits in 1.0.0', () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`)
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0 }
  const unit = (profile, supports) => ({ name: profile, count: 1, base_spirit: [0, 0], damage_profile: profile, effective_level: 10, quality: 0, supports })
  for (const [profile, baseHitMean, rate] of [
    ['frost_wraith', 53.04346666666667 * spectre10 / (1.07 / 1.5), 1 / 1.5],
    ['lightning_wraith', 93.1528 * spectre10 / (1.06 / 1.5), 1 / 1.5],
  ]) {
    const hits = calculateArmyHits([unit(profile, ['Controlled Destruction'])], NaN, assumptions, {})
    assert.equal(hits[0].critical.rate, 0, 'Controlled Destruction sets crit chance to 0%')
    near(hits[0].nonCritical.rate, rate)
    const metrics = calculateArmyMetrics([unit(profile, ['Controlled Destruction'])], NaN, assumptions, {})
    near(metrics.damage.singleTarget, baseHitMean * 1.3 * rate)
  }
  // Frost Mage has two spell components (11% and 23% base crit): both lose crit and gain exact 1.3x hit damage.
  const mageHits = calculateArmyHits([unit('mage_boss', ['Controlled Destruction'])], NaN, assumptions, {})
  assert.ok(mageHits.every(h => h.critical.rate === 0))
  near(calculateArmyMetrics([unit('mage_boss', ['Controlled Destruction'])], NaN, assumptions, {}).damage.singleTarget, (45 + 36) * 1.3 * .8)
  near(calculateArmyMetrics([unit('mage_boss', ['Controlled Destruction'])], NaN, assumptions, {}).freezePressure.singleTarget, (45 + 36) * 1.3 * .8 * 2)
})

test('Brutality I preserves Lightning Wraiths supplying army Shock in 1.0.0 through explicit or fallback supports', () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`)
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: .5 }
  const mageUnit = { ...mage, count: 1, effective_level: 10, quality: 0, supports: [] }
  const wraith = { ...lightning, count: 1, effective_level: 10, quality: 0 }
  const sample = (units, profiles = {}) => calculateArmyMetrics(units, NaN, assumptions, profiles)
  const ordinary = sample([mageUnit])
  const brutalWraith = sample([mageUnit, { ...wraith, supports: ['Brutality I'] }])
  near(brutalWraith.freezePressure.averageDps, ordinary.freezePressure.averageDps * 1.1)
  const fallback = sample([mageUnit, wraith], { lightning_wraith: ['Brutality I'] })
  near(fallback.freezePressure.averageDps, ordinary.freezePressure.averageDps * 1.1)
  const wraithOnly = sample([{ ...wraith, supports: ['Brutality I'] }])
  const baseWraith = sample([{ ...wraith, supports: [] }])
  near(wraithOnly.damage.singleTarget, baseWraith.damage.singleTarget * .75)
})


test('typed endpoints apply resistance and hit-size armour separately to crit/noncrit before rates and pack totals', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0, enemy_armour: 364, enemy_cold_resistance: 50, enemy_fire_resistance: 20, enemy_lightning_resistance: -25 }
  const unit = (profile, supports = []) => ({ name: profile, count: 1, effective_level: 10, quality: 0, base_spirit: [0, 0], damage_profile: profile, supports })
  const physical = (mean, armour = 364) => mean * (1 - Math.min(.75, armour / (armour + 10 * mean)))
  const pure = calculateArmyMetrics([unit('warrior', ['Brutality I'])], 10, assumptions, {})
  near(pure.damage.singleTarget, (.95 * physical(43.125) + .05 * physical(86.25)) * .5)
  assert.equal(pure.freezePressure.singleTarget, 0)
  const mage = calculateArmyMetrics([unit('mage_boss')], 10, assumptions, {})
  near(mage.damage.singleTarget, 75.384 / 2)
  near(mage.freezePressure.singleTarget, 75.384) // Native 2× Freeze applies once.
  near(calculateArmyMetrics([unit('lightning_wraith')], 10, assumptions, {}).damage.singleTarget, 93.1528 * spectre10 * 1.25)
  const mixed = calculateArmyMetrics([unit('arsonist')], 10, assumptions, {})
  const expected = .95 * (physical(10.35) + 24.15 * .8) + .05 * (physical(20.7) + 48.3 * .8)
  near(mixed.damage.singleTarget, expected)
  near(mixed.damage.multipleMobs, expected * 3)
  assert.equal(mixed.freezePressure.singleTarget, 0)
  const supported = { ...unit('warrior', ['Heft', 'Heavy Swing', 'Muster']), damage_multiplier: 1.14 }
  const hits = calculateArmyHits([supported], 10, assumptions, {})
  const hit = hits[0]
  near(hit.nonCritical.raw.physical[0], 24 * 1.35 * 1.14)
  near(hit.nonCritical.raw.physical[1], 45 * 1.3 * 1.35 * 1.14)
  near(hit.critical.raw.physical[1], 2 * hit.nonCritical.raw.physical[1])
  near(hit.nonCritical.rate, .95 * .5 * .9)
  near(hit.critical.rate, .05 * .5 * .9)
  const mean = (hit.nonCritical.raw.physical[0] + hit.nonCritical.raw.physical[1]) / 2
  near((hit.nonCritical.mitigated.physical[0] + hit.nonCritical.mitigated.physical[1]) / 2, physical(mean))
  near((hit.critical.mitigated.physical[0] + hit.critical.mitigated.physical[1]) / 2, physical(mean * 2))
  const capped = calculateArmyMetrics([unit('warrior', ['Brutality I'])], 10, { ...assumptions, enemy_armour: 1e6 }, {})
  near(capped.damage.singleTarget, 43.125 * 1.05 * .5 * .25)
  const coldImmune = calculateArmyMetrics([unit('mage_boss')], 10, { ...assumptions, enemy_cold_resistance: 100 }, {})
  assert.equal(coldImmune.damage.averageDps, 0)
  assert.equal(coldImmune.freezePressure.averageDps, 0)
  const shocked = calculateArmyHits([unit('arsonist'), unit('lightning_wraith')], 10, { ...assumptions, shock_uptime: .5 }, {})[0]
  near(shocked.nonCritical.raw.fire[0], 16.8)
  near(shocked.nonCritical.mitigated.fire[0], 16.8 * .8 * 1.1)
  assert.deepEqual(campaignTarget(38), { enemy_level: 38, enemy_armour: 364, freeze_threshold: 12558, pack_freeze_threshold: 2093 })
  for (const field of ['enemy_fire_resistance', 'enemy_lightning_resistance', 'enemy_armour', 'enemy_level']) for (const value of [null, NaN, Infinity, '30', -101]) assert.throws(() => calculateArmyMetrics([], 1, { ...assumptions, [field]: value }, {}))
})


test('presence weights capacity, acting weights conditional firing, and selected counts still reserve Spirit', () => {
  const assumptions = { spectre_effective_level: 10, warrior_effective_level: 10, warrior_attack_uptime: .5, ranged_firing_uptime: .8, lightning_firing_uptime: 1, shock_uptime: .5, pack_targets: 3 }
  const unit = { ...mage, count: 3, effective_level: 10, supports: ['Meat Shield I'] }
  const original = calculateArmyMetrics([unit], 10, assumptions, {})
  for (const presence of [{ present: 1, acting: 1 }, { present: .5, acting: .25 }, { present: 1, acting: 0 }, { present: 0, acting: 0 }]) {
    const selected = { ...unit, presence }, metrics = calculateArmyMetrics([selected], 10, assumptions, {})
    // Pinned actor-20 Mage endpoints: (45 × 1.11 + 36 × 1.23) × 0.8 casts/s.
    const boss = (45 * 1.11 + 36 * 1.23) * .8 * .8 * .65 * 3 * presence.acting
    const pack = (45 * 1.11 + 36 * 1.23 * 3) * .8 * .8 * .65 * 3 * presence.acting
    assert.ok(Math.abs(metrics.damage.singleTarget - boss) < 1e-8)
    assert.ok(Math.abs(metrics.damage.multipleMobs - pack) < 1e-8)
    assert.ok(Math.abs(metrics.freezePressure.singleTarget - 2 * boss) < 1e-8)
    assert.deepEqual(calculateArmyCapacity([selected], 10, assumptions, {}), { raw: 469 * 3 / .65, available: 469 * 3 / .65 * presence.present })
    assert.equal(metrics.durability, original.durability * presence.present)
    for (const field of ['count', 'min', 'max']) assert.equal(calculateArmy([selected], 22)[field], calculateArmy([unit], 22)[field])
    assert.equal(armyCode([selected]), armyCode([unit]))
  }
  assert.deepEqual(original, calculateArmyMetrics([{ ...unit, presence: {} }], 10, assumptions, {}))
  const partial = { ...unit, presence: { present: .5, acting: .25 } }
  const aggregate = calculateArmyMetrics([partial], 10, { ...assumptions, uptime_basis: 'encounter', ranged_firing_uptime: .2 }, {})
  assert.deepEqual(aggregate, calculateArmyMetrics([partial], 10, assumptions, {}), 'Aggregate .2 equals .8 conditional × .25 acting; no second availability factor')
  assert.throws(() => calculateArmyMetrics([partial], 10, { ...assumptions, uptime_basis: 'encounter' }, {}), /cannot exceed/)
  assert.deepEqual(normalizeMinionPresence({ present: .4 }), { present: .4, acting: .4 })
  for (const [profile, field] of [['mage_current', 'ranged_firing_uptime'], ['lightning_wraith', 'lightning_firing_uptime']]) {
    assert.equal(minionFiringUptime(profile, { ...assumptions, [field]: undefined }, { present: .4 }), .4)
    for (const value of [null, NaN, Infinity, '0.5', -.1, 1.1]) assert.throws(() => minionFiringUptime(profile, { ...assumptions, [field]: value }), /Uptime/)
  }
  for (const presence of [null, [], { present: null }, { acting: null }, { present: NaN }, { acting: Infinity }, { present: -1 }, { present: 1.01 }, { present: .3, acting: .4 }, { acting: -.1 }, { present: '0.5' }, { alive: .5 }]) {
    assert.throws(() => calculateArmyMetrics([{ ...unit, presence }], 10, assumptions, {}), /presence|fractions/)
    assert.throws(() => calculateArmyCapacity([{ ...unit, presence }], 10, assumptions, {}), /presence|fractions/)
  }
  assert.throws(() => calculateArmyMetrics([], 10, { ...assumptions, uptime_basis: 'measured' }, {}), /basis/)
  const carrier = { ...lightning, count: 1, effective_level: 10, supports: [] }
  const baseline = calculateArmyMetrics([unit], 10, assumptions, {})
  for (const presence of [{ present: 0, acting: 0 }, { present: 1, acting: 0 }]) {
    const unavailable = calculateArmyMetrics([unit, { ...carrier, presence }], 10, assumptions, {})
    assert.deepEqual(unavailable.damage, baseline.damage, 'No automatic Shock from unavailable or idle Lightning')
    assert.equal(unavailable.durability, baseline.durability + 1417 * presence.present)
  }
})

test('attack minions default to zero added Cold damage and validate explicit added_attack_cold ranges', () => {
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0, ranged_firing_uptime: 1, warrior_attack_uptime: 1 }
  for (const profile of ['sniper', 'warrior', 'reaver', 'brute', 'hound', 'wolf_pack', 'arsonist']) {
    const unit = { name: profile, damage_profile: profile, count: 1, effective_level: 10, quality: 0, supports: [], base_spirit: [0, 0], role: 'Attack fixture' }
    const defaultHits = calculateArmyHits([unit], NaN, assumptions, {})
    assert.deepEqual(defaultHits[0].nonCritical.raw.cold, [0, 0], `${profile} defaults to [0, 0] added Cold`)
    const defaultMetrics = calculateArmyMetrics([unit], NaN, assumptions, {})
    assert.equal(defaultMetrics.freezePressure.singleTarget, 0, `${profile} has zero phantom Freeze buildup without Cold supports`)
    assert.equal(defaultMetrics.freezePressure.multipleMobs, 0)
    const explicitHits = calculateArmyHits([unit], NaN, { ...assumptions, added_attack_cold: [1, 4] }, {})
    assert.deepEqual(explicitHits[0].nonCritical.raw.cold, [1, 4], `${profile} applies explicit added_attack_cold`)
    const explicitMetrics = calculateArmyMetrics([unit], NaN, { ...assumptions, added_attack_cold: [1, 4] }, {})
    assert.ok(explicitMetrics.freezePressure.singleTarget > 0, `${profile} builds Freeze when explicit added_attack_cold is supplied`)
    assert.ok(explicitMetrics.damage.singleTarget > defaultMetrics.damage.singleTarget)
  }
  const spellUnit = { name: 'Lightning Wraith', damage_profile: 'lightning_wraith', count: 1, effective_level: 10, quality: 0, supports: [], base_spirit: [71, 71], role: 'Spell fixture' }
  assert.deepEqual(
    calculateArmyMetrics([spellUnit], NaN, { ...assumptions, added_attack_cold: [1, 4] }, {}),
    calculateArmyMetrics([spellUnit], NaN, assumptions, {}),
    'added_attack_cold does not affect spell minions'
  )
  for (const added_attack_cold of [[4, 1], [-1, 2], [NaN, 1], '1-4', [1], null, 2.5, [], [1, 2, 3], [-1, 4], [5, 4], [1, NaN], [1, Infinity], ['1', 4], [, 4]]) {
    assert.throws(() => calculateArmyHits([], 10, { ...assumptions, added_attack_cold }, {}), /Added attack Cold/)
    assert.throws(() => calculateArmyMetrics([], 10, { ...assumptions, added_attack_cold }, {}), /Added attack Cold/)
  }
})

test('Rage I scores ramped Rage by default and 30-Rage steady state when toggled on melee minions, multiplies hit types and Freeze, and rejects non-melee profiles', () => {
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1, enemy_armour: 0, enemy_cold_resistance: 0, rage_mode: 'steady' }
  const rampedAssumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1, enemy_armour: 0, enemy_cold_resistance: 0 }
  const melee = ['warrior', 'reaver', 'brute', 'hound', 'wolf_pack', 'rhoa_companion', 'gargantuan-wasp'.replace('-', '_'), 'plague_harvester']
  for (const profile of melee) {
    const unit = (supports, quality = 0) => ({ name: profile, damage_profile: profile, count: 1, effective_level: 10, quality, supports, base_spirit: [0, 0], role: 'Rage fixture', spectre: ['gargantuan_wasp', 'plague_harvester'].includes(profile) })
    const plain = calculateArmyMetrics([unit([])], NaN, assumptions, {})
    const raged = calculateArmyMetrics([unit(['Rage I'])], NaN, assumptions, {})
    const aliased = calculateArmyMetrics([unit(['Rage'])], NaN, assumptions, {})
    assert.ok(Math.abs(raged.damage.singleTarget - plain.damage.singleTarget * 1.3) < 1e-9, `${profile} gets ×1.30 more Attack Damage at 30-Rage steady state`)
    assert.deepEqual(aliased, raged, `${profile} accepts Rage alias identically to Rage I`)
    assert.equal(raged.durability, plain.durability, 'Rage I does not change durability')
    const ramped = calculateArmyMetrics([unit(['Rage I'])], NaN, rampedAssumptions, {})
    assert.ok(ramped.damage.singleTarget > plain.damage.singleTarget && ramped.damage.singleTarget < raged.damage.singleTarget, `${profile} default ramped Rage sits strictly between 1× and 1.30× over 15 s`)
    const coldOnly = calculateArmyMetrics([unit(['Cold Attunement'])], NaN, assumptions, {})
    const coldRaged = calculateArmyMetrics([unit(['Cold Attunement', 'Rage I'])], NaN, assumptions, {})
    assert.ok(Math.abs(coldRaged.damage.singleTarget - coldOnly.damage.singleTarget * 1.3) < 1e-9, `${profile} multiplies Cold Attunement damage by 1.3`)
    assert.ok(Math.abs(coldRaged.freezePressure.singleTarget - coldOnly.freezePressure.singleTarget * 1.3) < 1e-9, `${profile} multiplies Cold-hit Freeze pressure by 1.3`)
  }
  // Skeletal Reaver intrinsic Rage attack speed and quality Rage effect stay separate and unscored.
  const reaver = (supports, quality = 0) => ({ name: 'Skeletal Reaver', damage_profile: 'reaver', count: 1, effective_level: 10, quality, supports, base_spirit: [33, 33], role: 'Reaver Rage check' })
  assert.deepEqual(calculateArmyMetrics([reaver(['Rage I'], 20)], NaN, assumptions, {}), calculateArmyMetrics([reaver(['Rage I'], 0)], NaN, assumptions, {}), 'Reaver quality stays unscored even with Rage I (steady)')
  assert.deepEqual(calculateArmyMetrics([reaver(['Rage I'], 20)], NaN, rampedAssumptions, {}), calculateArmyMetrics([reaver(['Rage I'], 0)], NaN, rampedAssumptions, {}), 'Reaver quality stays unscored even with Rage I (ramped)')
  // Level-3 Skeletal Warrior: Brutality I + Rage I outdamages Brutality I + Cold Attunement in steady state (including armour).
  const level3Target = { ...calculatorFixture.damage_assumptions, ...campaignTarget(6), shock_uptime: 0, rage_mode: 'steady' }
  const warrior3 = supports => ({ name: 'Skeletal Warrior', damage_profile: 'warrior', count: 2, effective_level: 3, quality: 0, supports, base_spirit: [0, 0], role: 'Level 3 Warrior' })
  const withRage = calculateArmyMetrics([warrior3(['Brutality I', 'Rage I'])], NaN, level3Target, {})
  const withCold = calculateArmyMetrics([warrior3(['Brutality I', 'Cold Attunement'])], NaN, level3Target, {})
  assert.ok(withRage.damage.singleTarget > withCold.damage.singleTarget, 'Steady-state Rage I beats Cold Attunement alongside Brutality I on level-3 Warriors')
  assert.ok(withCold.freezePressure.singleTarget > 0 && withRage.freezePressure.singleTarget === 0)
  // Poison base damage scales with Rage I on melee Poison profiles.
  const wasp = supports => ({ name: 'Gargantuan Wasp', damage_profile: 'gargantuan_wasp', count: 1, effective_level: 10, quality: 0, supports, base_spirit: [84, 84], spectre: true, poison: { chance: 0.4, duration: 4 }, role: 'Poison melee' })
  const waspPlain = calculateArmyMetrics([wasp([])], NaN, { ...assumptions, enemy_chaos_resistance: 0 }, {})
  const waspRaged = calculateArmyMetrics([wasp(['Rage I'])], NaN, { ...assumptions, enemy_chaos_resistance: 0 }, {})
  assert.ok(Math.abs(waspRaged.damage.singleTarget - waspPlain.damage.singleTarget * 1.3) < 1e-9, 'Rage I scales both melee hits and Poison from those hits')
  // Duplicate Rage aliases and non-melee profiles are rejected.
  assert.throws(() => calculateArmyMetrics([warrior3(['Rage', 'Rage I'])], NaN, assumptions, {}), /Duplicate Rage/)
  for (const profile of ['sniper', 'arsonist', 'mage_current', 'storm_mage', 'frost_wraith', 'lightning_wraith', 'vaal_guard', 'powered_zealot', 'unearthed_runecaster', 'cleric']) {
    const unit = { name: profile, damage_profile: profile, count: 1, effective_level: 10, quality: 0, supports: ['Rage I'], base_spirit: [0, 0], role: 'Non-melee' }
    assert.throws(() => calculateArmyMetrics([unit], 10, assumptions, {}), /Rage I requires a melee attack profile/)
    assert.throws(() => calculateArmyMetrics([{ ...unit, supports: ['Rage'] }], 10, assumptions, {}), /Rage I requires a melee attack profile/)
  }
})

test('Rapid Attacks I scales attack speed by 1.15, stacks multiplicatively with MORE speed mods, scales Freeze, respects Vaal Guard cooldown and rejects spell profiles', () => {
  const assumptions = { ...calculatorFixture.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1, ranged_firing_uptime: 1, enemy_armour: 0, enemy_cold_resistance: 0 }
  const scalingProfiles = ['warrior', 'sniper', 'arsonist', 'reaver', 'brute', 'hound', 'wolf_pack', 'rhoa_companion', 'gargantuan_wasp', 'plague_harvester']
  for (const profile of scalingProfiles) {
    const unit = supports => ({ name: profile, damage_profile: profile, count: 1, effective_level: 10, quality: 0, supports, base_spirit: [0, 0], role: 'Rapid Attacks fixture', spectre: ['gargantuan_wasp', 'plague_harvester'].includes(profile) })
    const plain = calculateArmyMetrics([unit([])], NaN, assumptions, {})
    const rapid = calculateArmyMetrics([unit(['Rapid Attacks I'])], NaN, assumptions, {})
    const aliased = calculateArmyMetrics([unit(['Rapid Attacks'])], NaN, assumptions, {})
    assert.ok(Math.abs(rapid.damage.singleTarget - plain.damage.singleTarget * 1.15) < 1e-9, `${profile} gets ×1.15 DPS from Rapid Attacks I`)
    assert.ok(Math.abs(rapid.damage.multipleMobs - plain.damage.multipleMobs * 1.15) < 1e-9, `${profile} gets ×1.15 pack DPS from Rapid Attacks I`)
    assert.deepEqual(aliased, rapid, `${profile} accepts Rapid Attacks alias identically to Rapid Attacks I`)
    assert.equal(rapid.durability, plain.durability, 'Rapid Attacks I does not change durability')
    // Faster Cold-attuned attacks scale Freeze buildup per second by ×1.15.
    const coldOnly = calculateArmyMetrics([unit(['Cold Attunement'])], NaN, assumptions, {})
    const coldRapid = calculateArmyMetrics([unit(['Cold Attunement', 'Rapid Attacks I'])], NaN, assumptions, {})
    assert.ok(Math.abs(coldRapid.freezePressure.singleTarget - coldOnly.freezePressure.singleTarget * 1.15) < 1e-9, `${profile} scales Cold-attuned Freeze pressure by ×1.15`)
  }
  // Added Cold attack damage also scales Freeze buildup per second by ×1.15.
  const addedCold = { ...assumptions, added_attack_cold: [10, 20] }
  const warriorUnit = supports => ({ name: 'Skeletal Warrior', damage_profile: 'warrior', count: 1, effective_level: 10, quality: 0, supports, base_spirit: [0, 0], role: 'Added Cold check' })
  const addedColdPlain = calculateArmyMetrics([warriorUnit([])], NaN, addedCold, {})
  const addedColdRapid = calculateArmyMetrics([warriorUnit(['Rapid Attacks I'])], NaN, addedCold, {})
  assert.ok(addedColdPlain.freezePressure.singleTarget > 0)
  assert.ok(Math.abs(addedColdRapid.freezePressure.singleTarget - addedColdPlain.freezePressure.singleTarget * 1.15) < 1e-9, 'Rapid Attacks I scales added-Cold Freeze pressure by ×1.15')

  // Multiplicative stacking with Heavy Swing (×0.9 MORE) and Multishot II (×0.8 MORE).
  const heavyTiming = minionActionTiming('warrior', ['Heavy Swing', 'Rapid Attacks I'])
  assert.ok(Math.abs(heavyTiming.rate - (1.15 * 0.9) / 1) < 1e-12, 'Heavy Swing + Rapid Attacks I speed factor is 1.15 × 0.9 = 1.035')
  const sniperTiming = minionActionTiming('sniper', ['Multishot II', 'Rapid Attacks I'])
  assert.ok(Math.abs(sniperTiming.rate - (1.15 * 0.8) / 1.5) < 1e-12, 'Multishot II + Rapid Attacks I speed factor is 1.15 × 0.8 = 0.92')
  const heavyOnly = calculateArmyMetrics([warriorUnit(['Heavy Swing'])], NaN, assumptions, {})
  const heavyRapid = calculateArmyMetrics([warriorUnit(['Heavy Swing', 'Rapid Attacks I'])], NaN, assumptions, {})
  assert.ok(Math.abs(heavyRapid.damage.singleTarget - heavyOnly.damage.singleTarget * 1.15) < 1e-9)
  const sniperUnit = supports => ({ name: 'Skeletal Sniper', damage_profile: 'sniper', count: 1, effective_level: 10, quality: 0, supports, base_spirit: [0, 0], role: 'Multishot check' })
  const multiOnly = calculateArmyMetrics([sniperUnit(['Multishot II'])], NaN, assumptions, {})
  const multiRapid = calculateArmyMetrics([sniperUnit(['Multishot II', 'Rapid Attacks I'])], NaN, assumptions, {})
  assert.ok(Math.abs(multiRapid.damage.singleTarget - multiOnly.damage.singleTarget * 1.15) < 1e-9)

  // Vaal Guard Explosive Grenade has 1.5 s castTime and 2 s cooldown -> 0% speed gain from Rapid Attacks I.
  const vgTimingPlain = minionActionTiming('vaal_guard', [])
  const vgTimingRapid = minionActionTiming('vaal_guard', ['Rapid Attacks I'])
  assert.equal(vgTimingPlain.baseInterval, 2)
  assert.equal(vgTimingPlain.rate, 0.5)
  assert.equal(vgTimingRapid.baseInterval, 2)
  assert.equal(vgTimingRapid.attackTime, 1.5)
  assert.equal(vgTimingRapid.cooldown, 2)
  assert.equal(vgTimingRapid.cadence, 2)
  assert.equal(vgTimingRapid.rate, 0.5, 'Vaal Guard stays cooldown-bound at 2 s with Rapid Attacks I')
  const vgUnit = supports => ({ name: 'Vaal Guard', damage_profile: 'vaal_guard', count: 1, effective_level: 10, quality: 0, supports, base_spirit: [50, 50], spectre: true, role: 'Vaal Guard cooldown check' })
  const vgPlain = calculateArmyMetrics([vgUnit([])], NaN, assumptions, {})
  const vgRapid = calculateArmyMetrics([vgUnit(['Rapid Attacks I'])], NaN, assumptions, {})
  assert.deepEqual(vgRapid, vgPlain, 'Rapid Attacks I grants 0% Explosive Grenade DPS or Freeze gain on Vaal Guard')

  // Duplicate Rapid Attacks aliases and spell/non-attack profiles are rejected.
  assert.throws(() => calculateArmyMetrics([warriorUnit(['Rapid Attacks', 'Rapid Attacks I'])], NaN, assumptions, {}), /Duplicate Rapid Attacks/)
  assert.throws(() => minionActionTiming('warrior', ['Rapid Attacks', 'Rapid Attacks I']), /Duplicate Rapid Attacks/)
  for (const profile of ['mage_current', 'storm_mage', 'frost_wraith', 'lightning_wraith', 'powered_zealot', 'unearthed_runecaster']) {
    const unit = { name: profile, damage_profile: profile, count: 1, effective_level: 10, quality: 0, supports: ['Rapid Attacks I'], base_spirit: [0, 0], role: 'Spell profile' }
    assert.throws(() => calculateArmyMetrics([unit], 10, assumptions, {}), /Attack support on a spell profile/)
    assert.throws(() => calculateArmyMetrics([{ ...unit, supports: ['Rapid Attacks'] }], 10, assumptions, {}), /Attack support on a spell profile/)
  }
  assert.throws(() => calculateArmyMetrics([{ name: 'Skeletal Cleric', damage_profile: 'cleric', count: 1, effective_level: 13, quality: 0, supports: ['Rapid Attacks I'], base_spirit: [21, 21], role: 'No-hit profile' }], 13, assumptions, {}), /Support is not legal/)
})
