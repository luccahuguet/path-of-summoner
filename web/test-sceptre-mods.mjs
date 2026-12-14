import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  calculateArmyCapacity,
  calculateArmyHits,
  calculateArmyMetrics,
  formatSceptreMods,
  formatSceptreModsBadge,
  minionActionTiming,
  summarizeArmyHits,
  summarizePoison,
  validateSceptreMods,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { canonicalSceptreMods, defaultPublicJournal, normalizeMinionPlanning, normalizeSceptreMods } from './src/minion-planning.ts'
import { contributionInputs, evaluateMinionCandidate, searchRegularMinions } from './src/minion-search.ts'
import { compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

const research = loadResolvedMinionCatalog()
const near = (actual, expected, message, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${message}: expected ${expected}, got ${actual}`)

test('validateSceptreMods and normalizeSceptreMods canonicalize zeros, omit empty, and reject invalid inputs', () => {
  assert.equal(validateSceptreMods(undefined), undefined)
  assert.equal(validateSceptreMods({}), undefined)
  assert.equal(validateSceptreMods({
    ally_damage_percent: 0,
    ally_attack_speed_percent: -0,
    ally_cast_speed_percent: 0,
    minion_life_percent: 0,
    ally_added_attack_physical: [0, 0],
    ally_added_attack_fire: [0, 0],
    ally_added_attack_cold: [0, 0],
    ally_added_attack_lightning: [0, 0],
  }), undefined)
  assert.equal(normalizeSceptreMods({ ally_damage_percent: 0 }), null)
  assert.equal(canonicalSceptreMods({ ally_added_attack_cold: [0, 0] }), undefined)

  const normalized = normalizeSceptreMods({
    ally_added_attack_lightning: [1, 5],
    minion_life_percent: 24,
    ally_attack_speed_percent: 7,
    ally_damage_percent: 0,
  })
  assert.deepEqual(Object.keys(normalized), ['ally_attack_speed_percent', 'minion_life_percent', 'ally_added_attack_lightning'])
  assert.deepEqual(normalized, {
    ally_attack_speed_percent: 7,
    minion_life_percent: 24,
    ally_added_attack_lightning: [1, 5],
  })
  assert.equal(formatSceptreMods(normalized), '+7% ally Attack Speed · +24% minion max Life · +1–5 Attack Lightning')
  assert.equal(formatSceptreModsBadge(normalized), '+7% AS · +24% Life · +1–5 Ltng')

  // Reject out-of-range, negative, non-finite, unknown fields, and inverted min > max ranges.
  for (const bad of [
    null,
    [],
    'dmg',
    { unknown_field: 5 },
    { ally_damage_percent: -1 },
    { ally_damage_percent: 1001 },
    { ally_damage_percent: NaN },
    { ally_attack_speed_percent: -0.1 },
    { ally_attack_speed_percent: 501 },
    { ally_cast_speed_percent: 501 },
    { minion_life_percent: -5 },
    { minion_life_percent: 1001 },
    { ally_added_attack_physical: [5, 2] },
    { ally_added_attack_fire: [-1, 4] },
    { ally_added_attack_cold: [1] },
    { ally_added_attack_lightning: [1, Infinity] },
  ]) {
    assert.throws(() => validateSceptreMods(bad), `Expected rejection for ${JSON.stringify(bad)}`)
  }
})

test('default empty or all-zero sceptre_mods keep rankings, metrics, and candidate IDs 100% byte-identical', () => {
  const base = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { spirit: 100, free_warriors_from_sceptre: 2, effective_level: 7 },
  })
  const zeroMods = compareMinionOptions(defaultPublicJournal, research, {
    overrides: {
      spirit: 100,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      sceptre_mods: {
        ally_damage_percent: 0,
        ally_attack_speed_percent: 0,
        ally_cast_speed_percent: 0,
        minion_life_percent: 0,
        ally_added_attack_physical: [0, 0],
        ally_added_attack_fire: [0, 0],
        ally_added_attack_cold: [0, 0],
        ally_added_attack_lightning: [0, 0],
      },
    },
  })
  assert.equal(zeroMods.snapshot.resources.sceptreMods, null)
  assert.equal(Object.hasOwn(zeroMods.assumptions, 'sceptre_mods'), false)
  assert.deepEqual(zeroMods.reference, base.reference)
  assert.deepEqual(
    zeroMods.rows.map(r => ({ id: r.candidate.id, fit: r.fitScore, metrics: r.candidate.metrics })),
    base.rows.map(r => ({ id: r.candidate.id, fit: r.fitScore, metrics: r.candidate.metrics })),
  )
})

test('ally_attack_speed_percent and ally_cast_speed_percent stack additively with Rapid Attacks I / Rapid Casting I, multiplicatively with MORE speed, and stay cooldown-bound on Vaal Guard', () => {
  // Zero ally speed matches prior 1.15 exact timing.
  const baseWarrior = minionActionTiming('warrior', ['Rapid Attacks I'])
  assert.equal(baseWarrior.rate, 1.15)
  assert.deepEqual(baseWarrior.speedFactors, [{ label: 'Rapid Attacks I', value: 1.15 }])

  // Lucca's +7% ally attack speed stacks additively with Rapid Attacks I (+15% -> +22%, x1.22).
  const luccaMods = { ally_attack_speed_percent: 7, minion_life_percent: 24 }
  const warriorLuccaNoRapid = minionActionTiming('warrior', [], luccaMods)
  const warriorLuccaRapid = minionActionTiming('warrior', ['Rapid Attacks I'], luccaMods)
  near(warriorLuccaNoRapid.rate, 1.07, 'Warrior with +7% ally attack speed')
  near(warriorLuccaRapid.rate, 1.22, 'Warrior with +7% ally AS + Rapid Attacks I (+15%) -> +22% additive')
  near(warriorLuccaRapid.rate / warriorLuccaNoRapid.rate, 1.22 / 1.07, 'Marginal Rapid Attacks I gain drops to 1.22 / 1.07')

  // Multiplicative with Heavy Swing (x0.9) and Multishot II (x0.8).
  const warriorHeavy = minionActionTiming('warrior', ['Rapid Attacks I', 'Heavy Swing'], luccaMods)
  near(warriorHeavy.rate, 1.22 * 0.9, 'Additive INC stacks multiplicatively with Heavy Swing x0.9')
  const sniperMulti = minionActionTiming('sniper', ['Rapid Attacks I', 'Multishot II'], luccaMods)
  near(sniperMulti.rate, (1.22 * 0.8) / 1.5, 'Additive INC stacks multiplicatively with Multishot II x0.8 on Sniper')

  // Spell minions ignore ally_attack_speed_percent completely.
  const mageWithAS = minionActionTiming('mage_current', ['Rapid Casting I'], luccaMods)
  near(mageWithAS.rate, 1.15 / 1.25, 'Frost Mage ignores ally Attack Speed')
  assert.equal(mageWithAS.increasedSpeed, undefined)

  // ally_cast_speed_percent speeds Spell minions additively with Rapid Casting I and leaves Attack minions untouched.
  const castMods = { ally_cast_speed_percent: 12 }
  const mageCS = minionActionTiming('mage_current', [], castMods)
  const mageCSRapid = minionActionTiming('mage_current', ['Rapid Casting I'], castMods)
  const mageCSMulti = minionActionTiming('mage_current', ['Rapid Casting I', 'Multishot II'], castMods)
  near(mageCS.rate, 1.12 / 1.25, 'Frost Mage +12% Cast Speed')
  near(mageCSRapid.rate, 1.27 / 1.25, 'Frost Mage +12% Cast Speed + Rapid Casting I (+15%) -> +27% additive')
  near(mageCSMulti.rate, (1.27 * 0.8) / 1.25, 'Frost Mage additive Cast Speed × Multishot II x0.8')
  const warriorWithCS = minionActionTiming('warrior', ['Rapid Attacks I'], castMods)
  near(warriorWithCS.rate, 1.15, 'Warrior ignores ally Cast Speed')

  // Vaal Guard Explosive Grenade (1.5 s attack time, 2 s cooldown) stays cooldown-bound at 0.5 actions/s.
  const vgAS = minionActionTiming('vaal_guard', [], { ally_attack_speed_percent: 16 })
  const vgASRapid = minionActionTiming('vaal_guard', ['Rapid Attacks I'], { ally_attack_speed_percent: 16 })
  const vgASMulti = minionActionTiming('vaal_guard', ['Multishot II'], { ally_attack_speed_percent: 16 })
  assert.equal(vgAS.cadence, 2)
  assert.equal(vgAS.rate, 0.5)
  assert.equal(vgASRapid.cadence, 2)
  assert.equal(vgASRapid.rate, 0.5)
  assert.equal(vgASMulti.cadence, 2)
  assert.equal(vgASMulti.rate, 0.5)
})

test('Lucca exact sceptre (+7% AS, +24% minion Life) scales targetable Life only, leaves Discipline ES and Ravenous Swarm unscaled, and can shift Attack vs Spell rankings', () => {
  const assumptions = research.damage_assumptions
  const luccaAssumptions = { ...assumptions, sceptre_mods: { ally_attack_speed_percent: 7, minion_life_percent: 24 } }

  // Sniper Life scales by +24%, while Discipline +41 ES stays unscaled.
  const sniper = { name: 'Skeletal Sniper', count: 1, base_spirit: [41, 41], role: 'Test', damage_profile: 'sniper', effective_level: 7, supports: [] }
  const sniperBase = calculateArmyCapacity([sniper], 1, assumptions, {}, 0)
  const sniperLucca = calculateArmyCapacity([sniper], 1, luccaAssumptions, {}, 0)
  assert.equal(sniperLucca.raw, Math.round(sniperBase.raw * 1.24))
  const sniperLuccaDisc = calculateArmyCapacity([sniper], 1, luccaAssumptions, {}, 41)
  assert.equal(sniperLuccaDisc.raw - sniperLucca.raw, 41, 'Discipline flat Total ES is NOT scaled by minion_life_percent')

  // Storm Mage (native 85% Life / 15% ES + quality ES from final Life): +24% Life scales the 85% Life portion (single rounding matching PoB CalcPerform.lua) and quality ES, NOT native 15% ES.
  const storm = { name: 'Skeletal Storm Mage', count: 1, base_spirit: [41, 41], role: 'Test', damage_profile: 'storm_mage', effective_level: 11, quality: 20, supports: [] }
  const stormBasePool = Math.floor(1007 * 0.53) // actor 22 -> allyLife[22] = 1007 -> basePool = 533
  const expectedScaledLife = Math.round(stormBasePool * 0.85 * 1.24)
  const expectedNativeEs = Math.round(stormBasePool * 0.15)
  const expectedQualityEs = Math.round(expectedScaledLife * 20 / 100)
  const stormCap = calculateArmyCapacity([storm], 1, luccaAssumptions, {}, 0)
  assert.equal(stormCap.raw, expectedScaledLife + expectedNativeEs + expectedQualityEs, 'Storm Mage scales 85% Life and quality ES from final Life while leaving 15% native ES unscaled')

  // Cleric native 85% Life scales (single rounding), 15% ES stays unscaled.
  const cleric = { name: 'Skeletal Cleric', count: 1, base_spirit: [28, 28], role: 'Test', damage_profile: 'cleric', effective_level: 13, quality: 20, supports: [] }
  const clericBasePool = Math.floor(1272 * 0.53) // actor 26 -> allyLife[26] = 1272
  const clericCap = calculateArmyCapacity([cleric], 1, luccaAssumptions, {}, 0)
  assert.equal(clericCap.raw, Math.round(clericBasePool * 0.85 * 1.24) + Math.round(clericBasePool * 0.15))

  // Untargetable Ravenous Swarm stays at 0 capacity even with +24% minion Life and Discipline ES.
  const swarm = { name: 'Ravenous Swarm', count: 1, actors_per_count: 3, base_spirit: [30, 30], role: 'Test', damage_profile: 'ravenous_swarm', effective_level: 7, supports: [] }
  const swarmCap = calculateArmyCapacity([swarm], 1, luccaAssumptions, {}, 62)
  assert.equal(swarmCap.raw, 0)
  assert.equal(swarmCap.available, 0)

  // Prove ranking order can genuinely shift between an Attack minion (Sniper) and a Spell minion (Frost Mage) under Pure DPS.
  const twoGroupOverrides = {
    spirit: 50,
    free_warriors_from_sceptre: 0,
    effective_level: 7,
    support_sockets: 2,
    groups: Object.fromEntries(research.planning_catalog.skills.map(s => [
      s.id,
      { summoned: s.id === 'sniper' || s.id === 'frost-mage' },
    ])),
  }
  const baseSingle = compareMinionOptions(defaultPublicJournal, research, { metric: 'singleTarget', objective: 'dps', overrides: twoGroupOverrides })
  const boostedAttackSingle = compareMinionOptions(defaultPublicJournal, research, {
    metric: 'singleTarget',
    objective: 'dps',
    overrides: {
      ...twoGroupOverrides,
      sceptre_mods: { ally_attack_speed_percent: 16, ally_added_attack_physical: [10, 18] },
    },
  })
  assert.equal(baseSingle.rows[0].candidate.allocations[0].group, 'frost-mage', 'Without sceptre attack mods, Frost Mage leads single-target Boss DPS at 50 Spirit Lv 7')
  assert.equal(boostedAttackSingle.rows[0].candidate.allocations[0].group, 'sniper', 'With sceptre Attack Speed + added Attack Physical, Skeletal Sniper overtakes Frost Mage for #1')
})

test('ally_added_attack_{physical,fire,cold,lightning} enters before Arsonist 70% and Vaal Guard 20% conversion, interacts with supports/Freeze/Poison, and leaves Spell minions untouched', () => {
  const baseAssumptions = { ...research.damage_assumptions, enemy_armour: 0, enemy_cold_resistance: 0, enemy_fire_resistance: 0, enemy_lightning_resistance: 0, enemy_chaos_resistance: 0, shock_uptime: 0 }
  const addedMods = {
    ally_added_attack_physical: [10, 20],
    ally_added_attack_fire: [5, 15],
    ally_added_attack_cold: [4, 8],
    ally_added_attack_lightning: [2, 6],
  }
  const withAdded = { ...baseAssumptions, sceptre_mods: addedMods }

  // 1. Arsonist (70% Phys -> Fire conversion): added Physical [10, 20] splits into [3, 6] Phys + [7, 14] Fire before adding [5, 15] Fire.
  const arsonist = { name: 'Skeletal Arsonist', count: 1, base_spirit: [41, 41], role: 'Test', damage_profile: 'arsonist', effective_level: 7, supports: [] }
  const [arsBase] = calculateArmyHits([arsonist], 1, baseAssumptions, {})
  const [arsAdded] = calculateArmyHits([arsonist], 1, withAdded, {})
  near(arsAdded.nonCritical.raw.physical[0] - arsBase.nonCritical.raw.physical[0], 3, 'Arsonist keeps 30% of added Physical min')
  near(arsAdded.nonCritical.raw.physical[1] - arsBase.nonCritical.raw.physical[1], 6, 'Arsonist keeps 30% of added Physical max')
  near(arsAdded.nonCritical.raw.fire[0] - arsBase.nonCritical.raw.fire[0], 7 + 5, 'Arsonist converts 70% of added Physical to Fire + added Fire min')
  near(arsAdded.nonCritical.raw.fire[1] - arsBase.nonCritical.raw.fire[1], 14 + 15, 'Arsonist converts 70% of added Physical to Fire + added Fire max')
  assert.deepEqual(arsAdded.nonCritical.raw.cold, [4, 8])
  assert.deepEqual(arsAdded.nonCritical.raw.lightning, [2, 6])

  // 2. Vaal Guard (1.0 Spectre estimate: Explosive Grenade baseMultiplier 4.4 and 20% Phys -> Fire conversion at ×1 without pre-1.0 Spectre fixup ratio).
  const vg = { name: 'Vaal Guard', count: 1, spectre: true, base_spirit: [50, 50], role: 'Test', damage_profile: 'vaal_guard', effective_level: 7, supports: [] }
  const [vgBase] = calculateArmyHits([vg], 1, baseAssumptions, {})
  const [vgAdded] = calculateArmyHits([vg], 1, withAdded, {})
  near(vgAdded.nonCritical.raw.physical[0] - vgBase.nonCritical.raw.physical[0], 10 * 4.4 * 0.8, 'Vaal Guard 80% remaining of 4.4x added Phys min')
  near(vgAdded.nonCritical.raw.physical[1] - vgBase.nonCritical.raw.physical[1], 20 * 4.4 * 0.8, 'Vaal Guard 80% remaining of 4.4x added Phys max')
  near(vgAdded.nonCritical.raw.fire[0] - vgBase.nonCritical.raw.fire[0], 10 * 4.4 * 0.2 + 5 * 4.4, 'Vaal Guard 20% converted Phys + added Fire × 4.4 min')
  near(vgAdded.nonCritical.raw.fire[1] - vgBase.nonCritical.raw.fire[1], 20 * 4.4 * 0.2 + 15 * 4.4, 'Vaal Guard 20% converted Phys + added Fire × 4.4 max')
  near(vgAdded.nonCritical.raw.cold[0], 4 * 4.4, 'Vaal Guard added Cold × 4.4 min')
  near(vgAdded.nonCritical.raw.lightning[1], 6 * 4.4, 'Vaal Guard added Lightning × 4.4 max')

  // 3. Melee Attack Spectre (1.0 Spectre estimate: Faridun Impaler receives flat added Attack damage at ×1 baseMultiplier without Spectre fixup).
  const impaler = { name: 'Faridun Impaler', count: 1, spectre: true, base_spirit: [67, 67], role: 'Test', damage_profile: 'faridun_impaler', effective_level: 7, supports: [] }
  const [impBase] = calculateArmyHits([impaler], 1, baseAssumptions, {})
  const [impAdded] = calculateArmyHits([impaler], 1, withAdded, {})
  near(impAdded.nonCritical.raw.physical[0] - impBase.nonCritical.raw.physical[0], 10, 'Faridun Impaler added Phys min')
  near(impAdded.nonCritical.raw.fire[1], 15, 'Faridun Impaler added Fire max')

  // Independent hand-computed single-target DPS check for Skeletal Sniper Lv 7 (actor 14: allyDamage 29.16 -> floor(29.16)*1.15 = 33.35 -> ±30% spread [floor(23.345)=23, floor(43.355)=43])
  // with +50% increased Damage, +10% Attack Speed, +[10, 20] added Attack Phys, Rapid Attacks I (+15% additive AS), zero enemy armour/resists, 100% firing uptime.
  const handSniper = { name: 'Skeletal Sniper', count: 1, base_spirit: [41, 41], role: 'Test', damage_profile: 'sniper', effective_level: 7, supports: ['Rapid Attacks I'] }
  const handAssumptions = {
    ...baseAssumptions,
    ranged_uptime: 1,
    sceptre_mods: { ally_damage_percent: 50, ally_attack_speed_percent: 10, ally_added_attack_physical: [10, 20] },
  }
  const handMetrics = calculateArmyMetrics([handSniper], 1, handAssumptions, {})
  // Base [23, 43] + [10, 20] = [33, 63] -> mean 48 -> ×1.5 increased Damage = 72 -> crit (5% × 2.0 + 95% × 1 = 1.05) -> 75.6 avg hit.
  // Speed: 1.5 s base / (1 + (15 + 10)/100) = 1.5 / 1.25 = 1.2 s -> 75.6 / 1.2 = 63.0 DPS.
  near(handMetrics.damage.singleTarget, (48 * 1.5 * 1.05) / (1.5 / 1.25), 'Independent hand-computed Sniper DPS with sceptre Damage, additive Attack Speed, and added Physical')

  // 4. Legacy added_attack_cold sums cleanly with sceptre ally_added_attack_cold on player Attack minions.
  const warrior = { name: 'Skeletal Warrior', count: 1, base_spirit: [28, 28], role: 'Test', damage_profile: 'warrior', effective_level: 7, supports: [] }
  const [wColdSum] = calculateArmyHits([warrior], 1, { ...withAdded, added_attack_cold: [1, 3] }, {})
  assert.deepEqual(wColdSum.nonCritical.raw.cold, [5, 11], 'Sceptre added Attack Cold sums cleanly with legacy added_attack_cold')

  // 5. Cold Freeze buildup gains from added Attack Cold, and Elemental Armament II / Brutality I scale added Attack damage.
  const wMetricsBase = calculateArmyMetrics([warrior], 1, baseAssumptions, {})
  const wMetricsCold = calculateArmyMetrics([warrior], 1, { ...baseAssumptions, sceptre_mods: { ally_added_attack_cold: [6, 10] } }, {})
  assert.equal(wMetricsBase.freezePressure.singleTarget, 0)
  assert.ok(wMetricsCold.freezePressure.singleTarget > 0, 'Added Attack Cold creates Freeze buildup on Attack minions')

  const warriorEle = { ...warrior, supports: ['Elemental Armament II'] }
  const [wEle] = calculateArmyHits([warriorEle], 1, { ...baseAssumptions, sceptre_mods: { ally_added_attack_fire: [10, 20] } }, {})
  assert.deepEqual(wEle.nonCritical.raw.fire, [12.5, 25], 'Elemental Armament II multiplies sceptre added Attack Fire by 1.25')

  const warriorBrut = { ...warrior, supports: ['Brutality I'] }
  const [wBrut] = calculateArmyHits([warriorBrut], 1, { ...baseAssumptions, sceptre_mods: { ally_added_attack_fire: [10, 20] } }, {})
  assert.deepEqual(wBrut.nonCritical.raw.fire, [5, 10], 'Brutality I halves sceptre added Attack Fire (1.0.0 50% less Elemental)')

  // 6. Ravenous Swarm Poison scales from added Attack Physical (pre-mitigation Physical + Chaos hit).
  const swarm = { name: 'Ravenous Swarm', count: 1, actors_per_count: 3, base_spirit: [30, 30], role: 'Test', damage_profile: 'ravenous_swarm', effective_level: 7, supports: [], poison: { chance: 1 } }
  const swarmBaseHits = calculateArmyHits([swarm], 1, baseAssumptions, {})
  const swarmPhysHits = calculateArmyHits([swarm], 1, { ...baseAssumptions, sceptre_mods: { ally_added_attack_physical: [10, 20] } }, {})
  const swarmFireHits = calculateArmyHits([swarm], 1, { ...baseAssumptions, sceptre_mods: { ally_added_attack_fire: [10, 20] } }, {})
  const poisonBase = summarizePoison(swarmBaseHits)
  const poisonPhys = summarizePoison(swarmPhysHits)
  const poisonFire = summarizePoison(swarmFireHits)
  assert.ok(poisonPhys.singleTarget.damage > poisonBase.singleTarget.damage, 'Added Attack Physical increases Ravenous Swarm Poison DPS')
  near(poisonFire.singleTarget.damage, poisonBase.singleTarget.damage, 'Added Attack Fire does not increase Physical+Chaos Poison DPS')

  // 7. Spell minions receive ZERO added Attack damage.
  const spellUnits = [
    { name: 'Skeletal Frost Mage', count: 1, base_spirit: [41, 41], role: 'Test', damage_profile: 'mage_current', effective_level: 7, supports: [] },
    { name: 'Skeletal Storm Mage', count: 1, base_spirit: [41, 41], role: 'Test', damage_profile: 'storm_mage', effective_level: 11, supports: [] },
    { name: 'Frost Wraith', count: 1, spectre: true, base_spirit: [59, 59], role: 'Test', damage_profile: 'frost_wraith', effective_level: 7, supports: [] },
    { name: 'Lightning Wraith', count: 1, spectre: true, base_spirit: [71, 71], role: 'Test', damage_profile: 'lightning_wraith', effective_level: 7, supports: [] },
    { name: 'Powered Zealot', count: 1, spectre: true, base_spirit: [55, 55], role: 'Test', damage_profile: 'powered_zealot', effective_level: 7, supports: [] },
    { name: 'Unearthed Runecaster', count: 1, spectre: true, base_spirit: [60, 60], role: 'Test', damage_profile: 'unearthed_runecaster', effective_level: 7, supports: [] },
  ]
  for (const unit of spellUnits) {
    const mBase = calculateArmyMetrics([unit], 7, baseAssumptions, {})
    const mAdded = calculateArmyMetrics([unit], 7, withAdded, {})
    assert.deepEqual(mAdded, mBase, `${unit.name} spell profile receives 0 added Attack damage`)
  }
})

test('ally_damage_percent scales all hits, Poison, and Cold Freeze buildup cleanly (and never double-dips Poison)', () => {
  const baseAssumptions = { ...research.damage_assumptions, enemy_armour: 0, enemy_cold_resistance: 0, enemy_chaos_resistance: 0, shock_uptime: 0 }
  const boosted = { ...baseAssumptions, sceptre_mods: { ally_damage_percent: 50 } }

  // Frost Mage: +50% increased Damage -> exact ×1.5 direct DPS and ×1.5 Cold Freeze pressure.
  const mage = { name: 'Skeletal Frost Mage', count: 1, base_spirit: [41, 41], role: 'Test', damage_profile: 'mage_current', effective_level: 7, supports: [] }
  const mBase = calculateArmyMetrics([mage], 7, baseAssumptions, {})
  const mBoost = calculateArmyMetrics([mage], 7, boosted, {})
  near(mBoost.damage.singleTarget, mBase.damage.singleTarget * 1.5, 'Frost Mage boss DPS ×1.5')
  near(mBoost.damage.multipleMobs, mBase.damage.multipleMobs * 1.5, 'Frost Mage pack DPS ×1.5')
  near(mBoost.freezePressure.singleTarget, mBase.freezePressure.singleTarget * 1.5, 'Frost Mage Freeze pressure ×1.5')

  // Ravenous Swarm: +50% increased Damage -> exact ×1.5 direct Physical DPS and ×1.5 Poison DPS (no double-dipping!).
  const swarm = { name: 'Ravenous Swarm', count: 1, actors_per_count: 3, base_spirit: [30, 30], role: 'Test', damage_profile: 'ravenous_swarm', effective_level: 7, supports: [], poison: { chance: 1 } }
  const sBaseHits = calculateArmyHits([swarm], 7, baseAssumptions, {})
  const sBoostHits = calculateArmyHits([swarm], 7, boosted, {})
  near(summarizeArmyHits(sBoostHits).singleTarget, summarizeArmyHits(sBaseHits).singleTarget * 1.5, 'Ravenous Swarm total DPS ×1.5')
  near(summarizePoison(sBoostHits).singleTarget.damage, summarizePoison(sBaseHits).singleTarget.damage * 1.5, 'Ravenous Swarm Poison scales ×1.5 once (no double-dipping)')
})

test('exact search matches brute-force oracle, fixed evaluation, custom army, calculation trace, and provenance with sceptre_mods active', () => {
  const restrictedGroups = Object.fromEntries(research.planning_catalog.skills.map(skill => [
    skill.id,
    { summoned: skill.id === 'sniper' || skill.id === 'frost-mage' || skill.id === 'arsonist' },
  ]))
  const sceptreMods = {
    ally_damage_percent: 45,
    ally_attack_speed_percent: 7,
    ally_cast_speed_percent: 10,
    minion_life_percent: 24,
    ally_added_attack_physical: [2, 4],
    ally_added_attack_cold: [1, 3],
  }
  const overrides = {
    spirit: 95,
    free_warriors_from_sceptre: 0,
    effective_level: 7,
    support_sockets: 2,
    excluded_supports: ['Muster'],
    sceptre_mods: sceptreMods,
    groups: restrictedGroups,
  }

  const ranked = compareMinionOptions(defaultPublicJournal, research, { overrides })
  assert.ok(ranked.rows.length > 0)
  assert.deepEqual(ranked.snapshot.resources.sceptreMods, sceptreMods)
  assert.deepEqual(ranked.assumptions.sceptre_mods, sceptreMods)

  // Brute-force exhaustive regular search matches exact reference maxima over the active scored support pool.
  const scoredSupports = research.planning_catalog.supports
    .filter(s => s.name !== 'Muster' && Object.values(s.coverage).includes('scored'))
    .map(s => s.name)
  let maxDamage = 0
  let maxDurability = 0
  let maxFreeze = 0
  searchRegularMinions(ranked.snapshot, ranked.assumptions, { allowedSupports: scoredSupports }, c => {
    if (c.metrics.damage.averageDps > maxDamage) maxDamage = c.metrics.damage.averageDps
    if (c.metrics.durability > maxDurability) maxDurability = c.metrics.durability
    if (c.metrics.freezePressure.averageDps > maxFreeze) maxFreeze = c.metrics.freezePressure.averageDps
  })
  near(maxDamage, ranked.reference.damage, 'Brute-force oracle matches exact search DPS reference', 1e-6)
  near(maxDurability, ranked.reference.durability, 'Brute-force oracle matches exact search Durability reference', 1e-6)
  near(maxFreeze, ranked.reference.freezePressure, 'Brute-force oracle matches exact search Freeze reference', 1e-6)

  // Every ranked row matches fixed evaluation, direct calculateArmyMetrics, provenance, and candidate ID isolation.
  const withoutMods = prepareMinionComparison(defaultPublicJournal, research, {
    overrides: { ...overrides, sceptre_mods: undefined },
  })
  for (const row of ranked.rows) {
    const evalWith = evaluateMinionCandidate(ranked.snapshot, ranked.assumptions, row.candidate.allocations)
    const evalWithout = evaluateMinionCandidate(withoutMods.snapshot, withoutMods.assumptions, row.candidate.allocations)
    assert.ok(evalWith.candidate && evalWithout.candidate)
    near(evalWith.candidate.metrics.damage.averageDps, row.candidate.metrics.damage.averageDps, 'Fixed eval matches ranked DPS')
    near(evalWith.candidate.metrics.durability, row.candidate.metrics.durability, 'Fixed eval matches ranked Durability')
    assert.notEqual(row.candidate.id, evalWithout.candidate.id, 'Candidate ID differs when sceptre_mods are active')
    const smAssumption = row.candidate.assumptions.find(a => a.scope === 'sceptre_mods')
    assert.ok(smAssumption, 'Candidate provenance records sceptre_mods')
    assert.match(smAssumption.source, /dcfa74d121b8c4763270b2524bf000428176a774\/src\/Data\/ModItem\.lua$/)
    assert.equal(smAssumption.confidence, 'high')
  }

  // Custom army comparison matches exact ranked top lineup (0 deltas).
  const top = ranked.rows[0]
  const custom = compareCustomArmy(ranked, top.candidate.allocations)
  assert.equal(custom.status, 'feasible')
  assert.equal(custom.vsTop.averageDpsDelta, 0)
  assert.equal(custom.vsTop.capacityDelta, 0)

  // Calculation trace shows additive speed bucket, added Attack damage, increased Damage, and minion max Life with ModItem.lua provenance and zero semicolons.
  const sniperRapid = compareCustomArmy(ranked, [{ group: 'sniper', count: 2, supports: ['Rapid Attacks I'] }])
  assert.equal(sniperRapid.status, 'feasible')
  const trace = traceLineup(ranked, sniperRapid.candidate)
  near(trace.metrics.damage.averageDps, sniperRapid.candidate.metrics.damage.averageDps, 'Trace DPS matches candidate')
  near(trace.metrics.durability, sniperRapid.candidate.metrics.durability, 'Trace Durability matches candidate')
  const sections = traceSections(ranked, sniperRapid.candidate, trace)
  const serialized = JSON.stringify(sections)
  assert.ok(!serialized.includes(';'), 'Calculation trace with sceptre_mods contains no semicolons')
  const attackLines = sections[0].sections[0].sections[0].lines
  const addedLine = attackLines.find(l => l.label === 'Sceptre added Attack damage')
  const dmgLine = attackLines.find(l => l.label === 'Sceptre increased Damage')
  const speedLine = attackLines.find(l => l.label.includes('Increased Attack Speed (Rapid Attacks I + sceptre)'))
  assert.ok(addedLine, 'Trace includes Sceptre added Attack damage line')
  assert.match(addedLine.sources[0].source, /ModItem\.lua#L577-L612$/)
  assert.ok(dmgLine && dmgLine.value === '×1.45', 'Trace includes Sceptre increased Damage factor')
  assert.match(dmgLine.sources[0].source, /ModItem\.lua#L629-L636$/)
  assert.ok(speedLine, 'Trace includes combined additive Rapid Attacks I + sceptre speed line')
  assert.match(speedLine.value, /15% Rapid Attacks I \+ 7% sceptre = \+22% increased Attack Speed/)
  assert.match(speedLine.sources[1].source, /ModItem\.lua#L1049-L1052$/)

  const durabilitySection = sections.find(s => s.title === 'Durability')
  assert.ok(durabilitySection.lines.some(l => l.value.includes('+24% increased max Life (sceptre)')))
  assert.ok(durabilitySection.lines.some(l => l.sources?.some(s => /ModItem\.lua#L1496-L1501$/.test(s.source))))

  const compact = compactTraceLines(ranked, sniperRapid.candidate, 1, 'SMOD', trace)
  assert.ok(compact.some(l => l.includes('Sceptre ally mods: +45% ally Damage · +7% ally Attack Speed · +10% ally Cast Speed · +24% minion max Life · +2–4 Attack Physical · +1–3 Attack Cold')))

  // contributionInputs cache key changes when sceptre_mods changes.
  const keyWith = JSON.stringify(contributionInputs(top.candidate.units[0], ranked.assumptions, 0))
  const keyWithout = JSON.stringify(contributionInputs(top.candidate.units[0], withoutMods.assumptions, 0))
  assert.notEqual(keyWith, keyWithout)
})

test('share URL encodes and decodes smods parameter cleanly, omits defaults, and rejects malformed values', () => {
  // Default / all-zero sceptre_mods omits smods and keeps empty query.
  const emptyQuery = encodeShareUrl({
    overrides: { ...publicDefaultInputs, sceptre_mods: { ally_damage_percent: 0, ally_added_attack_physical: [0, 0] } },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(emptyQuery, '')

  // Full 8-field smods round-trip.
  const fullMods = {
    ally_damage_percent: 45,
    ally_attack_speed_percent: 7,
    ally_cast_speed_percent: 10,
    minion_life_percent: 24,
    ally_added_attack_physical: [2, 4],
    ally_added_attack_fire: [3, 6],
    ally_added_attack_cold: [1, 3],
    ally_added_attack_lightning: [1, 5],
  }
  const encoded = encodeShareUrl({
    overrides: { ...publicDefaultInputs, sceptre_mods: fullMods },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(encoded, '?v=1&smods=dmg:45,as:7,cs:10,life:24,phys:2-4,fire:3-6,cold:1-3,ltng:1-5')
  const decoded = decodeShareUrl(encoded, research, defaultPublicJournal)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides.sceptre_mods, fullMods)
  assert.equal(encodeShareUrl(decoded.state), encoded)

  // Lucca's sceptre round-trip.
  const luccaQuery = encodeShareUrl({
    overrides: { ...publicDefaultInputs, sceptre_mods: { ally_attack_speed_percent: 7, minion_life_percent: 24 } },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.equal(luccaQuery, '?v=1&smods=as:7,life:24')
  const decodedLucca = decodeShareUrl(luccaQuery, research, defaultPublicJournal)
  assert.equal(decodedLucca.error, undefined)
  assert.deepEqual(decodedLucca.state.overrides.sceptre_mods, { ally_attack_speed_percent: 7, minion_life_percent: 24 })

  // Small decimal values encode without scientific notation and round-trip cleanly.
  const tinyQuery = encodeShareUrl({
    overrides: { ...publicDefaultInputs, sceptre_mods: { ally_damage_percent: 0.0000001, ally_added_attack_physical: [0.0000001, 0.5] } },
    metric: 'averageDps',
    objective: 'balanced',
    case: 'default',
    includeSupportVariants: false,
  })
  assert.ok(!/[eE]/.test(tinyQuery), `Share link omits scientific notation: ${tinyQuery}`)
  const decodedTiny = decodeShareUrl(tinyQuery, research, defaultPublicJournal)
  assert.equal(decodedTiny.error, undefined)
  assert.deepEqual(decodedTiny.state.overrides.sceptre_mods, { ally_damage_percent: 0.0000001, ally_added_attack_physical: [0.0000001, 0.5] })

  // Malformed smods rejected strictly with zero semicolons.
  for (const bad of [
    '?v=1&smods=',
    '?v=1&smods=unknown:5',
    '?v=1&smods=as:-5',
    '?v=1&smods=as:501',
    '?v=1&smods=cs:501',
    '?v=1&smods=dmg:1001',
    '?v=1&smods=life:1001',
    '?v=1&smods=phys:0-10001',
    '?v=1&smods=as:7,as:8',
    '?v=1&smods=as:7&smods=life:24',
    '?v=1&smods=phys:5-2',
    '?v=1&smods=phys:5',
    '?v=1&smods=phys:1-2-3',
    '?v=1&smods=phys:-1-5',
    '?v=1&smods=fire:abc-4',
    '?v=1&smods=dmg:1e2',
  ]) {
    const res = decodeShareUrl(bad, research, defaultPublicJournal)
    assert.ok(res.error, `Expected error for ${bad}`)
    assert.equal(res.state, undefined)
    assert.ok(!res.error.includes(';'), `Error for ${bad} contains no semicolons`)
  }

  // Attack Spectre added-damage trace uses low-medium Assumption provenance (never promoted to high Imported),
  // and explicit all-zero damageOverrides.sceptre_mods disables planning-file sceptre mods.
  const spectreComp = compareMinionOptions(defaultPublicJournal, research, {
    metric: 'singleTarget',
    overrides: {
      ...publicDefaultInputs,
      spirit: 60,
      free_warriors_from_sceptre: 0,
      effective_level: 7,
      sceptre_mods: { ally_added_attack_physical: [5, 10] },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: s.id === 'vaal-guard' }])),
    },
  })
  const vgTrace = traceLineup(spectreComp, spectreComp.rows[0].candidate)
  const vgSections = traceSections(spectreComp, spectreComp.rows[0].candidate, vgTrace)
  const vgHitLines = vgSections[0].sections[0].sections[0].lines
  const vgAddedLine = vgHitLines.find(line => line.label === 'Sceptre added Attack damage')
  assert.ok(vgAddedLine, 'Vaal Guard trace includes Sceptre added Attack damage line')
  assert.equal(vgAddedLine.sources[0].kind, 'Assumption', 'Attack Spectre added damage uses Assumption provenance')
  assert.equal(vgAddedLine.sources[0].confidence, 'low-medium', 'Attack Spectre added damage uses low-medium confidence')
  assert.match(vgAddedLine.value, /1\.0 Spectre estimate without Spectre fixup/)

  assert.throws(() => validateSceptreMods({ ally_added_attack_physical: [0, 10001] }), /0 to 10000/)
  const clearedByDamageOverride = compareMinionOptions(defaultPublicJournal, research, {
    overrides: { ...publicDefaultInputs, sceptre_mods: { ally_damage_percent: 50 } },
    damageOverrides: { sceptre_mods: { ally_damage_percent: 0 } },
  })
  const baselineComp = compareMinionOptions(defaultPublicJournal, research, { overrides: publicDefaultInputs })
  assert.equal(clearedByDamageOverride.assumptions.sceptre_mods, undefined, 'Explicit all-zero damageOverrides.sceptre_mods clears planning sceptre mods')
  assert.equal(clearedByDamageOverride.rows[0].candidate.metrics.damage.averageDps, baselineComp.rows[0].candidate.metrics.damage.averageDps)
})

test('CLI minion-estimates.mjs reports Sceptre ally mods and updated action timing when active', () => {
  const dir = mkdtempSync(join(tmpdir(), 'poe2-smods-cli-'))
  try {
    const planPath = join(dir, 'lucca-sceptre.json')
    writeFileSync(planPath, JSON.stringify({
      spirit: 80,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      support_sockets: 2,
      sceptre_mods: { ally_attack_speed_percent: 7, minion_life_percent: 24 },
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [
        s.id,
        { summoned: s.id === 'warrior' || s.id === 'sniper' },
      ])),
    }))
    const output = execFileSync(process.execPath, [fileURLToPath(new URL('./minion-estimates.mjs', import.meta.url)), '--planning', planPath], { encoding: 'utf8' })
    assert.match(output, /Sceptre ally mods: \+7% ally Attack Speed · \+24% minion max Life/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
