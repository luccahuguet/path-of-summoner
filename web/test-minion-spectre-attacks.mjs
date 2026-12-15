import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmy, calculateArmyCapacity, calculateArmyHits, calculateArmyMetrics, minionActionTiming, minionFiringUptime } from './src/minion-budget.ts'
import { compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { evaluateMinionCandidate } from './src/minion-search.ts'
import { defaultPublicJournal, reservationEfficiency } from './src/minion-planning.ts'
import { spectreAttackCoverageWarnings } from './src/minion-delivery.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

// Fixtures come from REFERENCES.md "Content Update 1.0.0 — Most-used Spectres gate (checked 2026-12-11)", pinned PoB 2450f2fc.
// They are written out by hand from Misc.lua monsterDamageTable / monsterAllyDamageTable / monsterAllyLifeTable,
// independently of minion-budget.ts: base = floor(monsterDamage[2L]) x damage, endpoints floored at ±20%,
// then MORE round(ally / monster x 1.25, 2). Actor 14: 26 and 1.37. Actor 20: 37 and 1.69. Actor 40: 90 and 2.83.
const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const assumptions = { ...research.damage_assumptions, shock_uptime: 0, warrior_attack_uptime: 1, ranged_firing_uptime: 1, pack_targets: 1 }
const unit = (profile, level, quality = 0, supports = [], extra = {}) => ({ name: profile, count: 1, effective_level: level, quality, spectre: true, damage_profile: profile, supports, base_spirit: [1, 1], role: 'test', ...extra })
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-8, `${label} ${a} != ${b}`)
const nearRange = (actual, expected, label) => actual.forEach((value, i) => near(value, expected[i], label))
const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))
const common = ['Heft', 'Brutality I', 'Brutality II', 'Cold Attunement', 'Lightning Attunement', 'Fire Attunement', 'Elemental Armament I', 'Elemental Armament II', 'Elemental Penetration', 'Meat Shield I', 'Meat Shield II', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Deep Freeze', 'Elemental Army', 'Last Gasp', 'Maim', 'Minion Mastery', 'Muster', 'Rapid Attacks I', 'Rapid Attacks II', 'Corrosion', 'Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II', 'Armour Demolisher I', 'Armour Demolisher II']
const legal = { 'vaal-guard': [...common, 'Magnified Area I', 'Magnified Area II', 'Multishot I', 'Multishot II'], 'gargantuan-wasp': [...common, 'Heavy Swing', 'Rage I', 'Rage II'] }

test('Vaal Guard Explosive Grenade matches hand-computed pinned fixtures at gem levels 7, 10 and 20', () => {
  // Grenade: base hit x 4.4, then 20% Physical converted to Fire. One grenade per 2s cooldown, 5% crit at double damage.
  for (const [level, base, life] of [[7, [20 * 1.37, 31 * 1.37], 565], [10, [29 * 1.69, 44 * 1.69], 886], [20, [72 * 2.83, 108 * 2.83], 2490]]) {
    for (const quality of [0, 20]) {
      const hits = calculateArmyHits([unit('vaal_guard', level, quality)], NaN, assumptions, {})
      assert.equal(hits.length, 1, 'Explosive Grenade only, no basic attack or Oil Grenade component')
      assert.equal(hits[0].component, 'Explosive Grenade')
      const scale = 4.4 * (1 + quality / 100)
      nearRange(hits[0].nonCritical.raw.physical, base.map(v => v * scale * .8), `physical L${level} q${quality}`)
      nearRange(hits[0].nonCritical.raw.fire, base.map(v => v * scale * .2), `fire L${level} q${quality}`)
      assert.deepEqual([hits[0].nonCritical.raw.cold, hits[0].nonCritical.raw.lightning], [[0, 0], [0, 0]])
      near(hits[0].nonCritical.rate, .95 / 2)
      near(hits[0].critical.rate, .05 / 2)
      near(calculateArmyMetrics([unit('vaal_guard', level, quality)], NaN, assumptions, {}).damage.singleTarget, (base[0] + base[1]) / 2 * scale * 1.05 / 2)
    }
    assert.equal(calculateArmyCapacity([unit('vaal_guard', level)], NaN, assumptions, {}).raw, life, 'Life multiplier 1')
  }
  // Ranged uptime applies, and the shared Spectre effective level is the default level.
  near(minionFiringUptime('vaal_guard', { ...assumptions, ranged_firing_uptime: .5, warrior_attack_uptime: 1 }), .5)
  const shared = calculateArmyHits([unit('vaal_guard', undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {})
  nearRange(shared[0].nonCritical.raw.physical, [29 * 1.69 * 4.4 * .8, 44 * 1.69 * 4.4 * .8], 'shared level')
  assert.equal(calculateArmyCapacity([unit('vaal_guard', undefined), unit('gargantuan_wasp', undefined, 0, [], { name: 'wasp' })], NaN, { ...assumptions, spectre_effective_level: 10 }, {}).raw, 886 + 1772, 'Capacity uses the shared Spectre level')
})

test('Gargantuan Wasp scores its combo attack as one hit per 1.755s from hand-computed pinned fixtures', () => {
  for (const [level, base, life] of [[7, [41 * 1.37, 62 * 1.37], 1130], [10, [59 * 1.69, 88 * 1.69], 1772], [20, [144 * 2.83, 216 * 2.83], 4980]]) {
    const hits = calculateArmyHits([unit('gargantuan_wasp', level, 20)], NaN, assumptions, {})
    assert.equal(hits.length, 1)
    assert.equal(hits[0].component, 'Combo attack as one hit')
    assert.equal(hits[0].packTargets, 1)
    nearRange(hits[0].nonCritical.raw.physical, base.map(v => v * 1.2), `L${level}`)
    near(hits[0].nonCritical.rate, .95 / 1.755)
    assert.equal(calculateArmyCapacity([unit('gargantuan_wasp', level)], NaN, assumptions, {}).raw, life, 'Life multiplier 2')
  }
  // Melee uptime and Heavy Swing reuse the shared melee arithmetic.
  near(minionFiringUptime('gargantuan_wasp', { ...assumptions, warrior_attack_uptime: .5, ranged_firing_uptime: 1 }), .5)
  near(calculateArmyMetrics([unit('gargantuan_wasp', 20, 0, ['Heavy Swing'])], NaN, assumptions, {}).damage.singleTarget, (144 + 216) / 2 * 2.83 * 1.35 * 1.05 * .9 / 1.755)
})

test('Spectre attacks ignore flat added attack Cold, reject disallowed projectile/area supports and accept Muster', () => {
  const cold = { ...assumptions, added_attack_cold: [10, 20] }
  for (const profile of ['vaal_guard', 'gargantuan_wasp']) {
    assert.deepEqual(calculateArmyHits([unit(profile, 20)], NaN, cold, {})[0].nonCritical.raw.cold, [0, 0], `${profile} flat added Cold unscored`)
    // Pierce I stays excluded by model convention on Vaal Guard (bouncing detonated grenade) and illegal on Gargantuan Wasp.
    for (const support of ['Pierce', 'Pierce I']) assert.throws(() => calculateArmyHits([unit(profile, 20, 0, [support])], NaN, assumptions, {}), /Projectile or area support/)
    near(calculateArmyMetrics([unit(profile, 20, 0, ['Muster'], { damage_multiplier: 1.07 })], NaN, assumptions, {}).damage.singleTarget,
      calculateArmyMetrics([unit(profile, 20)], NaN, assumptions, {}).damage.singleTarget * 1.07)
  }
  for (const support of ['Multishot II', 'Magnified Area I']) {
    assert.throws(() => calculateArmyHits([unit('gargantuan_wasp', 20, 0, [support])], NaN, assumptions, {}), /Projectile or area support/)
  }
})

test('Vaal Guard scores Multishot II with cooldown-bound 2 s cadence, x0.75 damage and distinct pack targets only', () => {
  // Cooldown-bound cadence: max(2, 1.5 / 0.8) = 2 s alone, and max(2, 1.5 / (0.8 * 1.15)) = 2 s with Rapid Attacks I.
  for (const supports of [['Multishot II'], ['Multishot II', 'Rapid Attacks I']]) {
    const timing = minionActionTiming('vaal_guard', supports)
    assert.equal(timing.attackTime, 1.5)
    assert.equal(timing.cooldown, 2)
    assert.equal(timing.cadence, 2)
    assert.equal(timing.rate, 0.5, `${supports.join(' + ')} stays cooldown-bound at 2 s`)
  }
  const plainHit = calculateArmyHits([unit('vaal_guard', 20)], NaN, assumptions, {})[0]
  const multiHit = calculateArmyHits([unit('vaal_guard', 20, 0, ['Multishot II'])], NaN, assumptions, {})[0]
  nearRange(multiHit.nonCritical.raw.physical, plainHit.nonCritical.raw.physical.map(v => v * .75), 'Multishot II physical x0.75')
  nearRange(multiHit.nonCritical.raw.fire, plainHit.nonCritical.raw.fire.map(v => v * .75), 'Multishot II fire x0.75')
  near(multiHit.nonCritical.rate, .95 / 2)
  near(multiHit.critical.rate, .05 / 2)
  // Single-target boss DPS drops by x0.75 with 0% speed penalty and no invented single-target grenade overlap.
  const plainBoss = calculateArmyMetrics([unit('vaal_guard', 20)], NaN, assumptions, {})
  const multiBoss = calculateArmyMetrics([unit('vaal_guard', 20, 0, ['Multishot II'])], NaN, assumptions, {})
  const multiRapidBoss = calculateArmyMetrics([unit('vaal_guard', 20, 0, ['Multishot II', 'Rapid Attacks I'])], NaN, assumptions, {})
  near(multiBoss.damage.singleTarget, plainBoss.damage.singleTarget * .75, 'single-target boss DPS x0.75 only')
  assert.deepEqual(multiRapidBoss, multiBoss, 'Rapid Attacks I + Multishot II keeps 0.5 actions/s on Vaal Guard')
  // Distinct pack targets only: primary = min(targets, 3), never repeated hits on one enemy.
  const targetsFor = (supports, extra) => calculateArmyHits([unit('vaal_guard', 20, 0, supports)], NaN, { ...assumptions, ...extra }, {})[0].packTargets
  assert.equal(targetsFor(['Multishot II'], { pack_targets: 1 }), 1, 'Never more than 1 target on a single enemy')
  assert.equal(targetsFor(['Multishot II'], { pack_targets: 1, pack_formation: 'spread' }), 1, 'Spread single target stays 1')
  assert.equal(targetsFor(['Multishot II'], { pack_targets: 2, pack_formation: 'spread' }), 2, 'Primary caps at pack_targets')
  assert.equal(targetsFor(['Multishot II'], { pack_targets: 3, pack_formation: 'spread' }), 3, 'Three grenades cover 3 spread primaries')
  assert.equal(targetsFor(['Multishot II'], { pack_targets: 5, pack_formation: 'ideal' }), 5, 'Ideal coverage stays at distinct targets (net x0.75)')
  assert.equal(targetsFor(['Multishot II'], { pack_targets: 5, pack_formation: 'compact' }), 5, 'Compact 1 m disk caps at distinct targets')
  near(targetsFor(['Multishot II'], { pack_targets: 5, pack_formation: 'spread' }), 3 + 2 * (1.8 / 3) ** 2)
  near(targetsFor(['Multishot II', 'Magnified Area I'], { pack_targets: 5, pack_formation: 'spread' }), 3 + 2 * (2 / 3) ** 2)
  // In spread 3-target packs, 3 * 0.75 = 2.25 > 1 + 2 * 0.36 = 1.72, so Multishot II raises spread pack DPS without overlap.
  const spread3 = { ...assumptions, pack_targets: 3, pack_formation: 'spread' }
  const plainSpread = calculateArmyMetrics([unit('vaal_guard', 20)], NaN, spread3, {})
  const multiSpread = calculateArmyMetrics([unit('vaal_guard', 20, 0, ['Multishot II'])], NaN, spread3, {})
  near(multiSpread.damage.multipleMobs / plainSpread.damage.multipleMobs, (3 * .75) / (1 + 2 * (1.8 / 3) ** 2))
  // Catalog and candidate evaluator accept Multishot II on vaal-guard and still reject it on gargantuan-wasp.
  const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups: onlyGroups(['vaal-guard', 'gargantuan-wasp']) } })
  const accepted = evaluateMinionCandidate(snapshot, a, [{ group: 'vaal-guard', count: 1, supports: ['Multishot II', 'Rapid Attacks I'] }])
  assert.ok(accepted.candidate, accepted.reasons?.join(', '))
  const rejectedWasp = evaluateMinionCandidate(snapshot, a, [{ group: 'gargantuan-wasp', count: 1, supports: ['Multishot II'] }])
  assert.equal(rejectedWasp.candidate, null)
  assert.ok(rejectedWasp.reasons.includes('Incompatible support: gargantuan-wasp'))
})

test('Vaal Guard grenade area covers the pack through its sourced 1.8 m radius', () => {
  const targets = formation => calculateArmyHits([unit('vaal_guard', 20)], NaN, { ...assumptions, pack_targets: 5, ...formation }, {})[0].packTargets
  assert.equal(targets({}), 5, 'Ideal coverage')
  assert.equal(targets({ pack_formation: 'compact' }), 5, '1.8 m radius covers a 1 m disk')
  near(targets({ pack_formation: 'spread' }), 1 + 4 * (1.8 / 3) ** 2)
  // Magnified Area I: floor(18 x floor(100 x sqrt(1.35)) / 100) / 10 = 2.0 m.
  near(calculateArmyHits([unit('vaal_guard', 20, 0, ['Magnified Area I'])], NaN, { ...assumptions, pack_targets: 5, pack_formation: 'spread' }, {})[0].packTargets, 1 + 4 * (2 / 3) ** 2)
})

test('Catalog entries are opt-in Bind Spectre species with sourced Spirit, Undead scope and their legal supports', () => {
  for (const [id, spirit, expectedSource] of [['vaal-guard', 32, 'ghazzy_10_spectres'], ['gargantuan-wasp', 84, 'spectres']]) {
    const skill = research.planning_catalog.skills.find(s => s.id === id)
    assert.equal(skill.gem, 'Bind Spectre')
    assert.equal(skill.reviving_type, 'spectre', 'Every Spectre species shares one Undead reviving type')
    assert.equal(skill.default_included, false)
    assert.equal(skill.min_cut_level, 7)
    assert.ok(skill.tags.includes('undead'))
    assert.deepEqual(
      { scope: skill.reservation.scope, levels: skill.reservation.levels, costs: skill.reservation.costs, constant: skill.reservation.constant, source: skill.reservation.source },
      { scope: 'undead', levels: [1, 40], costs: null, constant: [spirit, spirit], source: expectedSource },
    )
    assert.ok(skill.reservation.evidence, `${id} carries explicit reservation provenance`)
    assert.deepEqual(research.planning_catalog.supports.filter(s => s.compatible_groups.includes(id)).map(s => s.name).sort(), [...legal[id]].sort())
    assert.ok(spectreAttackCoverageWarnings[id].includes('Muster credit assumes the Bind Spectre Undead skill type'))
    assert.ok(!spectreAttackCoverageWarnings[id].includes(';'))
    // Bones of Ullr applies to Undead skills, and the base Spirit override replaces the catalog cost.
    const { snapshot } = prepareMinionComparison(journal, research, { overrides: { effective_level: 10, spirit: 200, bones_of_ullr_efficiency_percent: 25, groups: { [id]: { summoned: true } } } })
    const group = snapshot.groups.find(g => g.id === id)
    assert.equal(group.eligible, true)
    assert.equal(group.inputs.summoned.value, true)
    assert.deepEqual(group.inputs.baseSpirit.value, [spirit, spirit])
    assert.equal(reservationEfficiency(group.skill, snapshot.resources.reservationModifiers), 25)
    const custom = prepareMinionComparison(journal, research, { overrides: { effective_level: 10, spirit: 200, groups: { [id]: { summoned: true, base_spirit: [33, 33] } } } })
    assert.deepEqual(custom.snapshot.groups.find(g => g.id === id).inputs.baseSpirit.value, [33, 33])
    assert.equal(calculateArmy([{ name: id, count: 2, base_spirit: [33, 33], role: 'test' }], 0).max, 66)
    // Unavailable below Bind Spectre's engraving level 7. Off by default.
    assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 6, groups: { [id]: { summoned: true } } } }).snapshot.groups.find(g => g.id === id).eligible, false)
    assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 20 } }).snapshot.groups.find(g => g.id === id).inputs.summoned.value, false)
  }
})

test('Muster supports both new Spectres and counts all Spectre species as one Undead type, while other supports stay illegal', () => {
  const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups: onlyGroups(['vaal-guard', 'gargantuan-wasp', 'frost-wraith', 'warrior']) } })
  const mixed = evaluateMusterCandidate(snapshot, a, [
    { group: 'vaal-guard', count: 1, supports: ['Muster', 'Heft'] },
    { group: 'gargantuan-wasp', count: 1, supports: ['Muster', 'Heavy Swing'] },
    { group: 'frost-wraith', count: 1, supports: ['Muster', 'Meat Shield I'] },
  ])
  assert.ok(mixed.candidate, mixed.reasons?.join(', '))
  assert.deepEqual(mixed.candidate.revivingTypes, ['spectre'])
  for (const [id, support] of [['vaal-guard', 'Heavy Swing'], ['vaal-guard', 'Rapid Casting I'], ['vaal-guard', 'Pierce I'], ['gargantuan-wasp', 'Magnified Area I'], ['gargantuan-wasp', 'Loyalty'], ['gargantuan-wasp', 'Controlled Destruction']]) {
    const rejected = evaluateMinionCandidate(snapshot, a, [{ group: id, count: 1, supports: [support] }])
    assert.equal(rejected.candidate, null, `${support} on ${id}`)
    assert.ok(rejected.reasons.includes(`Incompatible support: ${id}`), `${support}: ${rejected.reasons}`)
  }
})

test('Opt-in Vaal Guard and Gargantuan Wasp rank through the shared comparison with only legal supports', () => {
  for (const id of ['vaal-guard', 'gargantuan-wasp']) {
    const result = compareMinionOptions(journal, research, { overrides: { effective_level: 12, spirit: 120, support_sockets: 2, groups: onlyGroups([id]) } })
    assert.ok(result.rows.length, id)
    for (const row of result.rows) for (const allocation of row.candidate.allocations) {
      assert.equal(allocation.group, id)
      assert.ok(allocation.supports.every(name => legal[id].includes(name)), `${id}: ${allocation.supports}`)
    }
    assert.ok(result.rows[0].candidate.metrics.damage.singleTarget > 0)
  }
  assert.throws(() => calculateArmyHits([unit('gargantuan_wasp', 20, 0, ['Magnified Area I'])], NaN, assumptions, {}), /Projectile or area support/)
})

test('Muster gives 1.07 for any mix of Spectre species, alive or dead, never one step per species', () => {
  for (const presence of [{ present: 1, acting: 1 }, { present: 0, acting: 0 }]) {
    const groups = { ...onlyGroups(['vaal-guard', 'gargantuan-wasp', 'frost-wraith']), 'vaal-guard': { summoned: true, presence }, 'gargantuan-wasp': { summoned: true, presence } }
    const { snapshot, assumptions: a } = prepareMinionComparison(journal, research, { overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups } })
    const spectres = [
      { group: 'vaal-guard', count: 1, supports: ['Muster', 'Heft'] },
      { group: 'gargantuan-wasp', count: 1, supports: ['Muster', 'Heavy Swing'] },
      { group: 'frost-wraith', count: 1, supports: ['Muster', 'Meat Shield I'] },
    ]
    const all = evaluateMusterCandidate(snapshot, a, spectres).candidate
    assert.ok(all)
    assert.deepEqual(all.revivingTypes, ['spectre'])
    near(all.scenario.multiplier, 1.07, 'Three Spectre species are one Undead type, not 1.21')
    // Dead configured Spectres keep their type credit for a living Frost Wraith.
    const credit = evaluateMusterCandidate(snapshot, a, [spectres[0], { group: 'frost-wraith', count: 1, supports: ['Muster'] }]).candidate
    assert.ok(credit)
    near(credit.scenario.multiplier, 1.07, `presence ${presence.present}`)
  }
})

test('share links round-trip the opt-in Spectres, and links without them leave both off', () => {
  const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  const old = encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, effective_level: 20 } })
  assert.ok(!/vaal-guard|gargantuan-wasp/.test(old))
  const decodedOld = decodeShareUrl(old, research)
  assert.equal(decodedOld.error, undefined, old)
  const oldGroups = prepareMinionComparison(journal, research, { overrides: decodedOld.state.overrides }).snapshot.groups
  for (const id of ['vaal-guard', 'gargantuan-wasp']) assert.equal(oldGroups.find(g => g.id === id).inputs.summoned.value, false, `${id} stays off`)
  for (const [groups, pattern] of [[{ 'vaal-guard': { summoned: true } }, /on=[^&]*vaal-guard/], [{ 'gargantuan-wasp': { summoned: true }, 'vaal-guard': { summoned: true } }, /on=[^&]*gargantuan-wasp/], [{ 'vaal-guard': { summoned: true, base_spirit: [33, 33], effective_level: 18 } }, /groups=/]]) {
    const state = { ...base, overrides: { ...publicDefaultInputs, effective_level: 14, groups: { ...publicDefaultInputs.groups, ...groups } } }
    const query = encodeShareUrl(state)
    assert.match(query, pattern)
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined, query)
    assert.deepEqual(decoded.state, { ...state, overrides: canonicalShareOverrides(state.overrides) })
    assert.equal(encodeShareUrl(decoded.state), query)
  }
})
