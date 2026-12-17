import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { extractActorRecord, MODELED_ACTORS, stableStringify } from './extract-game-data.mjs'
import { renderWikiSite } from './generate-wiki.mjs'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { extractMarkdownHeadingSlugs } from './src/catalog-overlay.ts'
import {
  calculateArmy,
  calculateArmyArmourBreak,
  calculateArmyCapacity,
  calculateArmyHits,
  calculateArmyMetrics,
  hasNativeLightningHit,
  minionActionTiming,
  minionFiringUptime,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { spectreAttackCoverageWarnings, spectreCoverageWarnings } from './src/minion-delivery.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal, formatGroupSpiritBadge, normalizeMinionPlanning, reservationEfficiency } from './src/minion-planning.ts'
import { evaluateMinionCandidate } from './src/minion-search.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { decodePobCodeToXml, encodeXmlToPobCode, exportLineupToPobCode, importPobCode, pobSkillMappings } from './src/pob-code.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'

// Fixtures from REFERENCES.md "Forgotten Stag Spectre (pos-5s5p.7.1, checked 2026-12-16)": 2026-12-14 direct 1.0.0.1
// CDN gate read, 2026-12-16 1.0.0.4 CDN cross-check and pinned PoB2 1.0.0 dcfa74d1 parity.
// Metadata/Monsters/FallenGods/FallenStag (MonsterVarieties row 1701, MonsterType FallenStag row 1029):
// bindable (NotSpectre=false), life=2.25, damage=2.25, damageSpread=0.2, attackTime=1.5, attackRange=17, critChance=5,
// ExperienceMultiplier=225 (pre-1.0 formula 91), baseDamageIgnoresAttackSpeed=true, armour=0.6, energyShield=0,
// GAFallenStagTentacles (100% Corrupted Blood). PoB2 registers only DruidicFallenStag (row 2229 in 1.0.0.1) with identical
// combat stats and Poison tentacles. The committed snapshot record is reconstructed/appended from these dated reads to
// extract-game-data.mjs's exact actor schema because the 1.0.0.1 CDN had rotated to 1.0.0.4.
// Basic Attack (MeleeAtAnimationSpeed) only is scored. Corrupted Blood, GAFallenStagTentacles (1.00x AoE + Corrupted Blood),
// GAFallenGodStagChargeImpact (0.80x AoE), TCFallenStag (0.33x) and AI skill rotation remain explicitly unscored.
const publicResearch = loadResolvedMinionCatalog()
const research = structuredClone(publicResearch)
delete research.planning_catalog.skills.find(skill => skill.id === 'forgotten-stag').disabled_reason
const journal = defaultPublicJournal
const assumptions = {
  ...research.damage_assumptions,
  shock_uptime: 0,
  warrior_attack_uptime: 1,
  ranged_firing_uptime: 1,
  pack_targets: 3,
}
const unit = (level, quality = 0, supports = [], extra = {}) => ({
  name: 'Forgotten Stag',
  count: 1,
  effective_level: level,
  quality,
  spectre: true,
  damage_profile: 'forgotten_stag',
  supports,
  base_spirit: [65, 65],
  role: 'test',
  ...extra,
})
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-8, `${label}: ${a} != ${b}`)
const nearRange = (actual, expected, label) => actual.forEach((value, i) => near(value, expected[i], `${label}[${i}]`))
const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))

const expectedLegalSupports = [
  'Heavy Swing',
  'Heft',
  'Brutality I',
  'Brutality II',
  'Cold Attunement',
  'Lightning Attunement',
  'Fire Attunement',
  'Elemental Armament I',
  'Elemental Armament II',
  'Elemental Penetration',
  'Meat Shield I',
  'Meat Shield II',
  'Feeding Frenzy I',
  'Feeding Frenzy II',
  'Deep Freeze',
  'Elemental Army',
  'Last Gasp',
  'Maim',
  'Minion Mastery',
  'Muster',
  'Rage I',
  'Rage II',
  'Rapid Attacks I',
  'Rapid Attacks II',
  'Corrosion',
  'Escalating Poison',
  'Deadly Poison I',
  'Deadly Poison II',
  'Swift Affliction I',
  'Swift Affliction II',
  'Armour Demolisher I',
  'Armour Demolisher II',
]

test('Forgotten Stag actor provenance matches 1.0.0.1 gate read, 1.0.0.4/PoB2 cross-check and honest reconstructed snapshot', () => {
  const snapshot = JSON.parse(readFileSync(new URL('../data/generated/poe2-1.0.0.1.json', import.meta.url), 'utf8'))
  const actor = snapshot.actors['forgotten-stag']
  assert.ok(actor, 'Generated snapshot contains forgotten-stag actor')
  assert.equal(Object.keys(snapshot.actors).length, 21, 'Existing 20 actors plus forgotten-stag')
  assert.equal(actor.name, 'Forgotten Stag')
  assert.equal(actor.game_name, 'Forgotten Stag')
  assert.equal(actor.kind, 'spectre')
  assert.equal(actor.monster_variety_id, 'Metadata/Monsters/FallenGods/FallenStag')
  assert.equal(actor.monster_variety_row, 1701)
  assert.equal(actor.monster_type_id, 'FallenStag')
  assert.equal(actor.monster_type_row, 1029)
  assert.equal(actor.pob_key, 'Metadata/Monsters/LeagueRitual/DryadFaction/DruidicFallenStag')
  assert.equal(actor.pob_file, 'src/Data/Spectres.lua')
  assert.equal(actor.life.value, 2.25)
  assert.equal(actor.damage.value, 2.25)
  assert.equal(actor.damage_spread.value, 0.2)
  assert.equal(actor.attack_time.value, 1.5)
  assert.equal(actor.attack_range.value, 17)
  assert.equal(actor.crit_chance.value, 5)
  assert.equal(actor.experience_multiplier.value, 225)
  assert.equal(actor.pob_pre10_spectre_reservation.value, 91)
  // The extractor only emits nonzero EnergyShieldFromLife. MonsterTypes[1029] exports 0, so ES stays omitted.
  assert.equal(Object.hasOwn(actor, 'energy_shield'), false)
  // Provenance points at the 2026-12-14 1.0.0.1 gate rows (raw armour 0.6 and GAFallenStagTentacles are verified in REFERENCES.md).
  assert.deepEqual({ patch: actor.life.patch, table: actor.life.table, row: actor.life.row, column: actor.life.column }, { patch: '1.0.0.1', table: 'MonsterVarieties', row: 1701, column: 'LifeMultiplier' })
  assert.deepEqual({ patch: actor.damage_spread.patch, table: actor.damage_spread.table, row: actor.damage_spread.row, column: actor.damage_spread.column }, { patch: '1.0.0.1', table: 'MonsterTypes', row: 1029, column: 'DamageSpread' })
  assert.deepEqual({ patch: actor.pob_pre10_spectre_reservation.patch, table: actor.pob_pre10_spectre_reservation.table, row: actor.pob_pre10_spectre_reservation.row, column: actor.pob_pre10_spectre_reservation.column }, { patch: '1.0.0.1', table: 'MonsterVarieties', row: 1701, column: 'ExperienceMultiplier' })

  const references = readFileSync(new URL('../REFERENCES.md', import.meta.url), 'utf8')
  assert.match(references, /Forgotten Stag Spectre \(`pos-5s5p\.7\.1`, checked 2026-12-16\)/)
  assert.match(references, /2026-12-14 direct `1\.0\.0\.1` CDN gate read/)
  assert.match(references, /2026-12-16 `1\.0\.0\.4` CDN cross-check \+ pinned PoB2 `dcfa74d1` parity/)
  assert.match(references, /reconstructed\/appended/)
  assert.match(references, /not a fresh `2026-12-16` `1\.0\.0\.1` CDN extraction/)
  assert.match(references, /armour = 0\.6/)
  assert.match(references, /GAFallenStagTentacles/)
  assert.match(references, /GAFallenGodStagChargeImpact/)
  assert.match(references, /TCFallenStag/)
  assert.match(references, /Build\.lua#L1155-L1161/)
  assert.match(references, /GARitualStagTentacles/)
  assert.match(references, /Poison instead of Act 5 `FallenStag`'s Corrupted Blood/)
  assert.match(references, /Import PoB` accepts both `DruidicFallenStag` and `Metadata\/Monsters\/FallenGods\/FallenStag` as `forgotten-stag`/)

  const docs = readFileSync(new URL('../docs/minion-options.md', import.meta.url), 'utf8')
  assert.match(docs, /`Copy PoB` therefore emits `Metadata\/Monsters\/LeagueRitual\/DryadFaction\/DruidicFallenStag`/)
  assert.match(docs, /`GARitualStagTentacles` whose tentacles use Poison instead of Act 5 `FallenStag`'s Corrupted Blood `GAFallenStagTentacles`/)
  assert.match(docs, /`Import PoB` accepts both `DruidicFallenStag` and `Metadata\/Monsters\/FallenGods\/FallenStag` as `forgotten-stag` with no `Unmodeled Spectres` notice/)
})

test('Forgotten Stag MODELED_ACTORS spec and extractActorRecord reproduce the committed snapshot record exactly', () => {
  const snapshot = JSON.parse(readFileSync(new URL('../data/generated/poe2-1.0.0.1.json', import.meta.url), 'utf8'))
  const spec = MODELED_ACTORS.find(actor => actor.id === 'forgotten-stag')
  assert.deepEqual(spec, {
    id: 'forgotten-stag',
    name: 'Forgotten Stag',
    kind: 'spectre',
    monsterVarietyId: 'Metadata/Monsters/FallenGods/FallenStag',
    pobKey: 'Metadata/Monsters/LeagueRitual/DryadFaction/DruidicFallenStag',
    pobFile: 'src/Data/Spectres.lua',
  })

  const zeroed = length => Array(length).fill(0)
  const mv = {
    cols: {
      Id: Array(1702).fill(''),
      Name: Array(1702).fill(''),
      MonsterType: zeroed(1702),
      LifeMultiplier: zeroed(1702),
      DamageMultiplier: zeroed(1702),
      AttackSpeed: zeroed(1702),
      MaximumAttackDistance: zeroed(1702),
      AttackCrit: zeroed(1702),
      ExperienceMultiplier: zeroed(1702),
    },
  }
  mv.cols.Id[1701] = 'Metadata/Monsters/FallenGods/FallenStag'
  mv.cols.Name[1701] = 'Forgotten Stag'
  mv.cols.MonsterType[1701] = 1029
  mv.cols.LifeMultiplier[1701] = 225
  mv.cols.DamageMultiplier[1701] = 225
  mv.cols.AttackSpeed[1701] = 1500
  mv.cols.MaximumAttackDistance[1701] = 17
  mv.cols.AttackCrit[1701] = 0.05
  mv.cols.ExperienceMultiplier[1701] = 225
  const mt = {
    cols: {
      Id: Array(1030).fill(''),
      EnergyShieldFromLife: zeroed(1030),
      DamageSpread: zeroed(1030),
    },
  }
  mt.cols.Id[1029] = 'FallenStag'
  mt.cols.EnergyShieldFromLife[1029] = 0
  mt.cols.DamageSpread[1029] = 20

  const extracted = extractActorRecord(
    spec,
    { mv, mt, mvById: new Map([[spec.monsterVarietyId, 1701]]) },
    '1.0.0.1',
  )
  assert.deepEqual(extracted, snapshot.actors['forgotten-stag'])
  assert.equal(stableStringify(extracted), stableStringify(snapshot.actors['forgotten-stag']))
})

test('Forgotten Stag hand-computed Basic Attack fixtures across gem levels 7, 10 and 20', () => {
  // Actor 14 (L7): floor(26.57)=26 * 2.25 = 58.5, +-20% floors [46,70], fixup 1.37 -> [63.02,95.9], mean 79.46, DPS 79.46*1.05/1.5 = 55.622, life floor(565*2.25)=1271
  // Actor 20 (L10): floor(37.29)=37 * 2.25 = 83.25, +-20% floors [66,99], fixup 1.69 -> [111.54,167.31], mean 139.425, DPS 139.425*1.05/1.5 = 97.5975, life floor(886*2.25)=1993
  // Actor 40 (L20): floor(90.02)=90 * 2.25 = 202.5, +-20% [162,243], fixup 2.83 -> [458.46,687.69], mean 573.075, DPS 573.075*1.05/1.5 = 401.1525, life floor(2490*2.25)=5602
  const fixtures = [
    [7, [46 * 1.37, 70 * 1.37], 55.622, 1271],
    [10, [66 * 1.69, 99 * 1.69], 97.5975, 1993],
    [20, [162 * 2.83, 243 * 2.83], 401.1525, 5602],
  ]
  assert.equal(hasNativeLightningHit('forgotten_stag'), false)

  for (const [level, base, baseDps, life] of fixtures) {
    for (const quality of [0, 20]) {
      const qScale = 1 + quality / 100
      const hits = calculateArmyHits([unit(level, quality)], NaN, assumptions, {})
      assert.equal(hits.length, 1)
      assert.equal(hits[0].component, 'Basic Attack (Corrupted Blood and skills unscored)')
      assert.equal(hits[0].packTargets, 1)
      nearRange(hits[0].nonCritical.raw.physical, base.map(v => v * qScale), `L${level} q${quality}`)
      assert.deepEqual(hits[0].nonCritical.raw.cold, [0, 0])
      assert.deepEqual(hits[0].nonCritical.raw.fire, [0, 0])
      assert.deepEqual(hits[0].nonCritical.raw.lightning, [0, 0])
      near(hits[0].nonCritical.rate, 0.95 / 1.5, `L${level} nonCrit rate`)
      near(hits[0].critical.rate, 0.05 / 1.5, `L${level} crit rate`)

      const metrics = calculateArmyMetrics([unit(level, quality)], NaN, assumptions, {})
      near(metrics.damage.singleTarget, baseDps * qScale, `L${level} q${quality} singleTarget DPS`)
      near(metrics.damage.averageDps, baseDps * qScale, `L${level} q${quality} average DPS (packTargets=1)`)
      assert.equal(metrics.freezePressure.singleTarget, 0, `L${level} no native Cold Freeze`)
    }

    assert.equal(calculateArmyCapacity([unit(level)], NaN, assumptions, {}).raw, life, `Life multiplier 2.25 at L${level}`)

    // Rapid Attacks II, Rage II steady, Heavy Swing, and Muster interactions.
    const steadyAssumptions = { ...assumptions, rage_mode: 'steady' }
    near(calculateArmyMetrics([unit(level, 0, ['Rapid Attacks II'])], NaN, assumptions, {}).damage.singleTarget, baseDps * 1.2, `L${level} Rapid Attacks II`)
    near(calculateArmyMetrics([unit(level, 0, ['Rage II'])], NaN, steadyAssumptions, {}).damage.singleTarget, baseDps * 1.3, `L${level} Rage II steady`)
    const raged = calculateArmyMetrics([unit(level, 0, ['Rage II'])], NaN, assumptions, {})
    assert.ok(raged.damage.singleTarget > baseDps && raged.damage.singleTarget < baseDps * 1.3, `L${level} Rage II ramped`)
    near(calculateArmyMetrics([unit(level, 0, ['Heavy Swing'])], NaN, assumptions, {}).damage.singleTarget, baseDps * 1.35 * 0.9, `L${level} Heavy Swing`)
    near(calculateArmyMetrics([unit(level, 0, ['Heavy Swing', 'Rage I', 'Rapid Attacks I', 'Muster'], { damage_multiplier: 1.14 })], NaN, steadyAssumptions, {}).damage.singleTarget, baseDps * 1.35 * 0.9 * 1.3 * 1.15 * 1.14, `L${level} combo with Muster`)

    // Cold Attunement + Elemental Armament II creates Freeze pressure; without Cold there is none.
    const cold = calculateArmyMetrics([unit(level, 0, ['Cold Attunement', 'Elemental Armament II'])], NaN, assumptions, {})
    near(cold.freezePressure.singleTarget, baseDps * 0.25 * 1.25, `L${level} Cold Attunement + Elemental Armament II Freeze`)
  }

  // Poison, Corrosion Armour Break and Armour Demolisher interactions on the Physical melee profile.
  const targetArmour = { ...assumptions, enemy_armour: 1000 }
  const poisonUnit = (supports) => unit(20, 0, supports, { poison: { chance: 1, duration: 4 } })
  const plainPoison = calculateArmyMetrics([poisonUnit([])], NaN, targetArmour, {})
  const plainHit = calculateArmyMetrics([unit(20)], NaN, targetArmour, {})
  assert.ok(plainPoison.poison && plainPoison.poison.singleTarget.damage > 0, 'Custom Poison add-on is modeled on the melee hit')
  near(plainPoison.poison.direct.singleTarget, plainHit.damage.singleTarget, 'Poison does not change direct hit size')
  const deadlyPoison = calculateArmyMetrics([poisonUnit(['Deadly Poison I'])], NaN, targetArmour, {})
  assert.ok(deadlyPoison.damage.singleTarget < plainPoison.damage.singleTarget, 'Deadly Poison I trades direct hit damage for Poison magnitude')

  const longHorizon = { ...targetArmour, armour_break_horizon_seconds: 60 }
  const baseBreak = calculateArmyArmourBreak([poisonUnit(['Corrosion'])], NaN, longHorizon, {})
  const baseCorrosion = baseBreak.byUnit[0].corrosionBreakPerSecond
  assert.ok(baseCorrosion > 0, 'Corrosion converts modeled Poison into Armour Break')
  assert.ok(baseBreak.armourBreakPerSecond > 0 && baseBreak.active && baseBreak.uptime > 0, 'Armour Break is active against positive target Armour')
  const demolishedBreak = calculateArmyArmourBreak([poisonUnit(['Corrosion', 'Armour Demolisher II'])], NaN, longHorizon, {})
  near(demolishedBreak.byUnit[0].corrosionBreakPerSecond, baseCorrosion, 'Armour Demolisher keeps Corrosion base rate separate')
  assert.ok(demolishedBreak.armourBreakPerSecond > baseBreak.armourBreakPerSecond, 'Armour Demolisher scales total Armour Break')
  near(demolishedBreak.armourBreakPerSecond / baseBreak.armourBreakPerSecond, 1.7, 'Armour Demolisher II multiplier')

  // Timing, melee uptime, shared Spectre effective level fallback and flat added Cold exclusion.
  near(minionActionTiming('forgotten_stag').rate, 1 / 1.5, 'base attack rate')
  near(minionActionTiming('forgotten_stag', ['Rapid Attacks I']).rate, 1.15 / 1.5, 'Rapid Attacks I rate')
  near(minionFiringUptime('forgotten_stag', { ...assumptions, warrior_attack_uptime: 0.5, ranged_firing_uptime: 1 }), 0.5, 'uses melee uptime')
  near(calculateArmyMetrics([unit(10)], NaN, { ...assumptions, warrior_attack_uptime: 0.5 }, {}).damage.singleTarget, 48.79875, 'L10 50% melee uptime DPS')
  const shared = calculateArmyHits([unit(undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {})
  nearRange(shared[0].nonCritical.raw.physical, [66 * 1.69, 99 * 1.69], 'shared Spectre level')
  assert.equal(calculateArmyCapacity([unit(undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {}).raw, 1993, 'Capacity uses shared Spectre level')
  assert.deepEqual(calculateArmyHits([unit(20)], NaN, { ...assumptions, added_attack_cold: [10, 20] }, {})[0].nonCritical.raw.cold, [0, 0])

  // Disallowed projectile/area/spell/companion supports are rejected by the direct calculator.
  for (const support of ['Multishot I', 'Multishot II', 'Pierce', 'Pierce I', 'Pierce II', 'Magnified Area I', 'Magnified Area II']) {
    assert.throws(() => calculateArmyHits([unit(20, 0, [support])], NaN, assumptions, {}), /Projectile or area support/)
  }
  for (const support of ['Rapid Casting I', 'Rapid Casting II', 'Controlled Destruction']) {
    assert.throws(() => calculateArmyHits([unit(20, 0, [support])], NaN, assumptions, {}), /Spell support on an attack profile/)
  }
  assert.throws(() => calculateArmyHits([unit(20, 0, ['Loyalty'])], NaN, assumptions, {}), /Loyalty requires a companion profile/)
})

test('Forgotten Stag catalog metadata, opt-in behavior, GhazzyTV 65 Spirit default, supports and shared Muster type', () => {
  const skill = research.planning_catalog.skills.find(s => s.id === 'forgotten-stag')
  assert.ok(skill)
  assert.equal(skill.name, 'Forgotten Stag')
  assert.equal(skill.species, 'Forgotten Stag')
  assert.equal(skill.reviving_type, 'spectre')
  assert.deepEqual(skill.profiles, ['forgotten_stag'])
  assert.deepEqual(skill.tags, ['minion', 'persistent', 'undead', 'attack', 'melee', 'physical'])
  assert.equal(skill.default_included, false)
  assert.equal(skill.min_cut_level, 7)
  assert.equal(skill.max_count, 255)
  assert.deepEqual(skill.model_levels, [1, 40])
  assert.deepEqual(skill.reservation.constant, [65, 65])
  assert.equal(skill.reservation.source, 'ghazzy_10_spectres')
  assert.equal(skill.reservation.evidence.source, 'https://youtu.be/_sgbRRJrWIw')
  assert.match(skill.reservation.evidence.patch, /2026-12-13/)
  assert.match(skill.reservation.evidence.note, /GhazzyTV/i)
  assert.match(skill.reservation.evidence.note, /base Spirit or build-reduced Spirit is unknown/i)
  assert.match(skill.reservation.evidence.note, /Forgotten Stag/)
  assert.match(skill.reservation.evidence.note, /65.*91|91.*65/)
  assert.ok(!skill.reservation.evidence.note.includes(';'))
  assert.equal(skill.delivery.actor, 'Metadata/Monsters/FallenGods/FallenStag')
  assert.equal(skill.delivery.skill, 'MeleeAtAnimationSpeed')
  assert.deepEqual(skill.delivery.components, ['Basic Attack (Corrupted Blood and skills unscored)'])
  assert.equal(skill.delivery.values.base_interval_seconds.value, 1.5)
  assert.equal(skill.delivery.values.base_interval_seconds.kind, 'sourced')
  assert.equal(skill.delivery.values.base_interval_seconds.source, 'spectres#L13997-L14035')
  assert.equal(skill.delivery.values.actor_range_units.value, 17)
  assert.equal(skill.context_tip, 'Opt-in melee Physical Spectre with a 65 Spirit 1.0 creator-observation default. Corrupted Blood, tentacles, charge impact and AI rotation are unscored.')
  assert.ok(!skill.context_tip.includes(';'))

  // Raw YAML override is anchored to REFERENCES.md and both constant slots carry the creator observation.
  const rawCatalog = parse(readFileSync(new URL('../data/minions.yml', import.meta.url), 'utf8'))
  const refsText = readFileSync(new URL('../REFERENCES.md', import.meta.url), 'utf8')
  const slugs = extractMarkdownHeadingSlugs(refsText)
  assert.ok(slugs.has('forgotten-stag-spectre-pos-5s5p71-checked-2026-12-16'))
  assert.ok(slugs.has('content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14'))
  const rawSkill = rawCatalog.planning_catalog.skills.find(s => s.id === 'forgotten-stag')
  assert.equal(rawSkill.reservation.constant.length, 2)
  for (const entry of rawSkill.reservation.constant) {
    assert.equal(entry.$ref, 'actors.forgotten-stag.pob_pre10_spectre_reservation')
    assert.equal(entry.override.value, 65)
    assert.equal(entry.override.references, 'REFERENCES.md#content-update-100--bind-spectre-spirit-costs-pos-5s5p6-checked-2026-12-14')
  }

  // Legal supports match Faridun Impaler, Plague Harvester and Gargantuan Wasp identically (32 supports).
  const supportSet = id => research.planning_catalog.supports
    .filter(s => s.compatible_groups.includes(id))
    .map(s => s.name)
    .sort()
  const stagSupports = supportSet('forgotten-stag')
  assert.deepEqual(stagSupports, [...expectedLegalSupports].sort())
  assert.equal(stagSupports.length, 32)
  for (const id of ['faridun-impaler', 'plague-harvester', 'gargantuan-wasp']) assert.deepEqual(stagSupports, supportSet(id))

  // Opt-in default off, unlock level 7, Undead Bones of Ullr scope, efficiency rounding, and Custom base Spirit override.
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 20 } }).snapshot.groups.find(g => g.id === 'forgotten-stag').inputs.summoned.value, false)
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 6, groups: { 'forgotten-stag': { summoned: true } } } }).snapshot.groups.find(g => g.id === 'forgotten-stag').eligible, false)
  const { snapshot } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 7, bones_of_ullr_efficiency_percent: 25, groups: { 'forgotten-stag': { summoned: true } } },
  })
  const group = snapshot.groups.find(g => g.id === 'forgotten-stag')
  assert.equal(group.eligible, true)
  assert.equal(group.inputs.summoned.value, true)
  assert.deepEqual(group.inputs.baseSpirit.value, [65, 65])
  assert.equal(reservationEfficiency(group.skill, snapshot.resources.reservationModifiers), 25)
  assert.equal(calculateArmy([{ name: 'forgotten-stag', count: 1, base_spirit: [65, 65], role: 'test' }], 25).max, 52)
  assert.equal(calculateArmy([{ name: 'forgotten-stag', count: 1, base_spirit: [65, 65], role: 'test' }], 20).max, 54, 'round(65 / 1.20) = 54')
  assert.equal(calculateArmy([{ name: 'forgotten-stag', count: 1, base_spirit: [65, 65], role: 'test' }], 0).max, 65)

  const customSpirit = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 7, groups: { 'forgotten-stag': { summoned: true, base_spirit: [50, 50] } } },
  }).snapshot.groups.find(g => g.id === 'forgotten-stag')
  assert.deepEqual(customSpirit.inputs.baseSpirit.value, [50, 50])
  assert.equal(customSpirit.hasCustomBaseSpirit, true)

  const defaultSnap = normalizeMinionPlanning(journal, research, {
    spirit: 300,
    effective_level: 10,
    groups: { 'forgotten-stag': { summoned: true } },
  })
  const stagDefault = defaultSnap.groups.find(g => g.id === 'forgotten-stag')
  assert.equal(formatGroupSpiritBadge(defaultSnap, stagDefault), '65 Spirit · max 4')
  for (const [base_spirit, badge] of [[undefined, '53 Spirit · max 1'], [[50, 50], '41 Spirit · max 2']]) {
    const snap = normalizeMinionPlanning(journal, research, {
      spirit: 100, effective_level: 7, bones_of_ullr_efficiency_percent: 22,
      groups: { 'forgotten-stag': { summoned: true, base_spirit } },
    })
    assert.equal(formatGroupSpiritBadge(snap, snap.groups.find(g => g.id === 'forgotten-stag')), badge)
  }

  // Excluded supports are rejected by the candidate evaluator across all categories.
  const { snapshot: wideSnap, assumptions: wideAssumptions } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups: onlyGroups(['forgotten-stag', 'faridun-impaler', 'frost-wraith']) },
  })
  for (const illegal of ['Multishot I', 'Multishot II', 'Pierce I', 'Pierce II', 'Magnified Area I', 'Magnified Area II', 'Rapid Casting I', 'Rapid Casting II', 'Controlled Destruction', 'Loyalty']) {
    const rejected = evaluateMinionCandidate(wideSnap, wideAssumptions, [{ group: 'forgotten-stag', count: 1, supports: [illegal] }])
    assert.equal(rejected.candidate, null, `${illegal} rejected on forgotten-stag`)
    assert.ok(rejected.reasons.includes('Incompatible support: forgotten-stag'))
  }

  // Shares single spectre Muster reviving type across Spectres (including zero-presence credit).
  for (const presence of [{ present: 1, acting: 1 }, { present: 0, acting: 0 }]) {
    const groups = {
      ...onlyGroups(['forgotten-stag', 'faridun-impaler', 'frost-wraith']),
      'forgotten-stag': { summoned: true, presence },
    }
    const { snapshot: mSnap, assumptions: mAssumptions } = prepareMinionComparison(journal, research, {
      overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups },
    })
    const mixed = evaluateMusterCandidate(mSnap, mAssumptions, [
      { group: 'forgotten-stag', count: 1, supports: ['Muster', 'Heavy Swing'] },
      { group: 'faridun-impaler', count: 1, supports: ['Muster', 'Heft'] },
      { group: 'frost-wraith', count: 1, supports: ['Muster', 'Meat Shield I'] },
    ]).candidate
    assert.ok(mixed)
    assert.deepEqual(mixed.revivingTypes, ['spectre'])
    near(mixed.scenario.multiplier, 1.07, `shared spectre Muster type at presence ${presence.present}`)
  }

  // Coverage warnings exist in both maps, carry no semicolons, and explain key assumptions.
  const warning = spectreAttackCoverageWarnings['forgotten-stag']
  assert.equal(spectreCoverageWarnings['forgotten-stag'], warning)
  assert.ok(warning && !warning.includes(';'))
  assert.match(warning, /Basic Attack only/)
  assert.match(warning, /1\.5 s/)
  assert.match(warning, /Corrupted Blood/)
  assert.match(warning, /GAFallenStagTentacles/)
  assert.match(warning, /GAFallenGodStagChargeImpact/)
  assert.match(warning, /TCFallenStag/)
  assert.match(warning, /65/)
  assert.match(warning, /GhazzyTV/)
  assert.match(warning, /Muster credit assumes the Bind Spectre Undead skill type/)
})

test('Forgotten Stag opt-in default leaves share URLs and default rankings untouched', () => {
  const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  const old = encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, effective_level: 20 } })
  assert.ok(!old.includes('forgotten-stag'), 'Default share URL omits opt-in forgotten-stag')
  const decodedOld = decodeShareUrl(old, research)
  assert.equal(decodedOld.error, undefined)
  assert.equal(
    prepareMinionComparison(journal, research, { overrides: decodedOld.state.overrides }).snapshot.groups.find(g => g.id === 'forgotten-stag').inputs.summoned.value,
    false,
  )

  const fresh = normalizeMinionPlanning(journal, research, { spirit: 300, effective_level: 20 })
  assert.equal(fresh.groups.find(g => g.id === 'forgotten-stag').inputs.summoned.value, false)
  // Golden scenario 3-style explicit opt-in groups do not accidentally enable forgotten-stag.
  const scenario3 = prepareMinionComparison(journal, research, {
    overrides: {
      effective_level: 20,
      spirit: 300,
      groups: {
        'vaal-guard': { summoned: true },
        'gargantuan-wasp': { summoned: true },
        'plague-harvester': { summoned: true },
        'powered-zealot': { summoned: true },
      },
    },
  })
  assert.equal(scenario3.snapshot.groups.find(g => g.id === 'forgotten-stag').inputs.summoned.value, false)

  const state = { ...base, overrides: { ...publicDefaultInputs, effective_level: 14, groups: { ...publicDefaultInputs.groups, 'forgotten-stag': { summoned: true, base_spirit: [50, 50], effective_level: 18 } } } }
  const query = encodeShareUrl(state)
  assert.match(query, /groups=/)
  const decoded = decodeShareUrl(query, research)
  assert.equal(decoded.error, undefined, query)
  assert.deepEqual(decoded.state, { ...state, overrides: canonicalShareOverrides(state.overrides) })
  assert.deepEqual(decoded.state.overrides.groups['forgotten-stag'].base_spirit, [50, 50])
  assert.equal(encodeShareUrl(decoded.state), query)
})

test('Hidden Spectres stay out of planning, rankings and sandbox even when enabled and pinned', () => {
  const hiddenGroups = ['powered-zealot', 'forgotten-stag']
  const overrides = { spirit: 100, effective_level: 7, support_sockets: 2 }
  const fresh = normalizeMinionPlanning(journal, publicResearch, overrides)
  assert.ok(fresh.groups.every(group => !hiddenGroups.includes(group.id)))

  const result = compareMinionOptions(journal, publicResearch, {
    overrides: { ...overrides, groups: onlyGroups(['warrior', ...hiddenGroups]), required_groups: hiddenGroups },
  })
  assert.ok(result.rows.length > 0)
  assert.deepEqual(result.snapshot.resources.requiredGroups, [])
  assert.ok(result.snapshot.groups.every(group => !hiddenGroups.includes(group.id)))
  assert.ok(result.rows.every(row => row.candidate.allocations.every(allocation => !hiddenGroups.includes(allocation.group))))
  const staleRows = hiddenGroups.map(group => ({ group, count: 1, supports: [] }))
  assert.equal(compareCustomArmy(result, staleRows).status, 'empty')
  const warrior = { group: 'warrior', count: 1, supports: [] }
  assert.deepEqual(compareCustomArmy(result, [warrior, ...staleRows]), compareCustomArmy(result, [warrior]))
})

test('Legacy v4 links omit Forgotten Stag alone or with Powered Zealot and report each omission once', () => {
  for (const ids of [['forgotten-stag'], ['powered-zealot', 'forgotten-stag']]) {
    const decoded = decodeShareUrl(`?v=4&on=${ids.join(',')}&pin=${ids.join(',')}`, publicResearch)
    assert.equal(decoded.error, undefined)
    for (const id of ids) {
      assert.equal(decoded.state.overrides.groups?.[id], undefined)
      assert.ok(!decoded.state.overrides.required_groups?.includes(id))
    }
    const names = ids.length === 1 ? ['Forgotten Stag'] : ['Powered Zealot', 'Forgotten Stag']
    assert.deepEqual(decoded.notices, names.map(name => `${name} was omitted from this link because it is currently hidden in the calculator.`))
  }
})

test('Forgotten Stag PoB2 export, GGG .build export, calculation trace, Super copy and static wiki', async () => {
  const mapping = pobSkillMappings.find(m => m.groupId === 'forgotten-stag')
  assert.deepEqual(mapping, {
    groupId: 'forgotten-stag',
    skillId: 'SummonSpectrePlayer',
    gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre',
    variantId: 'SummonSpectre',
    nameSpec: 'Spectre: Forgotten Stag',
    skillMinion: 'Metadata/Monsters/LeagueRitual/DryadFaction/DruidicFallenStag',
    skillMinionAliases: ['Metadata/Monsters/FallenGods/FallenStag'],
  })

  const pobCode = await exportLineupToPobCode({
    spirit: 300,
    commonLevel: 14,
    quality: 20,
    allocations: [
      { group: 'forgotten-stag', count: 2, level: 14, quality: 20, supports: ['Heavy Swing', 'Rage I', 'Rapid Attacks I', 'Muster'] },
    ],
  })
  // Copy PoB writes the actor ID registered by pinned PoB2 so Path of Building loads Forgotten Stag
  // instead of silently dropping the unregistered Act 5 FallenGods ID.
  const pobXml = await decodePobCodeToXml(pobCode)
  assert.ok(pobXml.includes('<Spectre id="Metadata/Monsters/LeagueRitual/DryadFaction/DruidicFallenStag"/>'))
  assert.match(pobXml, /skillMinion="Metadata\/Monsters\/LeagueRitual\/DryadFaction\/DruidicFallenStag"/)
  assert.ok(!pobXml.includes('Metadata/Monsters/FallenGods/FallenStag'))

  const imported = await importPobCode(pobCode, research)
  assert.equal(imported.ok, true)
  assert.equal(imported.ignored.some(line => line.includes('Unmodeled Spectres')), false)
  assert.deepEqual(imported.sandboxRows.find(r => r.group === 'forgotten-stag'), {
    group: 'forgotten-stag',
    count: 2,
    supports: ['Heavy Swing', 'Rage I', 'Rapid Attacks I', 'Muster'],
  })

  // Import accepts both the upstream PoB2 actor ID and the Act 5 FallenGods ID with zero Unmodeled Spectres notice.
  for (const actorId of [
    'Metadata/Monsters/LeagueRitual/DryadFaction/DruidicFallenStag',
    'Metadata/Monsters/FallenGods/FallenStag',
  ]) {
    const actorXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build targetVersion="0_1">
    <Spectre id="${actorId}"/>
    <PlayerStat stat="Spirit" value="180"/>
  </Build>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" label="Spectre: Forgotten Stag">
        <Gem nameSpec="Spectre: Forgotten Stag" skillId="SummonSpectrePlayer" gemId="Metadata/Items/Gems/SkillGemSummonSpectre" variantId="SummonSpectre" level="12" quality="0" enabled="true" count="1" skillMinion="${actorId}"/>
      </Skill>
    </SkillSet>
  </Skills>
</PathOfBuilding2>`
    const actorCode = await encodeXmlToPobCode(actorXml)
    const actorImport = await importPobCode(actorCode, research)
    assert.equal(actorImport.ok, true, actorId)
    assert.equal(actorImport.commonLevel, 12, actorId)
    assert.equal(actorImport.minions.find(m => m.groupId === 'forgotten-stag')?.level, 12, actorId)
    assert.deepEqual(actorImport.sandboxRows.find(r => r.group === 'forgotten-stag'), {
      group: 'forgotten-stag',
      count: 1,
      supports: [],
    }, actorId)
    assert.equal([...actorImport.ignored, ...actorImport.warnings].some(line => line.includes('Unmodeled Spectres')), false, `${actorId} must not report Unmodeled Spectres`)

    const hiddenImport = await importPobCode(actorCode, publicResearch)
    assert.equal(hiddenImport.ok, true, actorId)
    assert.equal(hiddenImport.overrides.groups?.['forgotten-stag'], undefined)
    assert.deepEqual(hiddenImport.minions, [])
    assert.deepEqual(hiddenImport.sandboxRows, [])
    assert.deepEqual(hiddenImport.warnings.filter(line => line.includes('was omitted')), [
      'Forgotten Stag was omitted from this import because it is currently hidden in the calculator.',
    ])
    assert.doesNotMatch(hiddenImport.warnings.join('\n'), /;/)
    assert.ok(!hiddenImport.ignored.some(line => line.includes('Unmodeled Spectres')))
  }

  // Uniquely named nameSpec-only fallback without skillMinion resolves Forgotten Stag cleanly.
  const nameOnlyXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build targetVersion="0_1"><PlayerStat stat="Spirit" value="180"/></Build>
  <Skills activeSkillSet="1">
    <Skill enabled="true">
      <Gem nameSpec="Spectre: Forgotten Stag" skillId="SummonSpectrePlayer" gemId="Metadata/Items/Gems/SkillGemSummonSpectre" variantId="SummonSpectre" level="12" quality="0" enabled="true" count="1"/>
    </Skill>
  </Skills>
</PathOfBuilding2>`
  const nameOnlyImport = await importPobCode(await encodeXmlToPobCode(nameOnlyXml), research)
  assert.equal(nameOnlyImport.ok, true)
  assert.equal(nameOnlyImport.sandboxRows.find(r => r.group === 'forgotten-stag')?.count, 1)

  // GGG .build export writes Bind Spectre gem ID and Forgotten Stag species note in additional_text.
  const snapshot = normalizeMinionPlanning(journal, research, {
    spirit: 250,
    effective_level: 14,
    groups: { 'forgotten-stag': { summoned: true } },
  })
  const ggg = exportGggBuild(
    {
      allocations: [{ group: 'forgotten-stag', count: 2, level: 14, quality: 20, supports: ['Heavy Swing', 'Rapid Attacks I'] }],
      spiritUsed: { min: 130, max: 130, remaining: 120 },
    },
    { snapshot, rank: 1 },
  )
  assert.equal(ggg.build.skills.length, 1)
  assert.equal(ggg.build.skills[0].id, 'Metadata/Items/Gems/SkillGemSummonSpectre')
  assert.equal(ggg.build.skills[0].additional_text, 'Forgotten Stag · 2x · Gem level 14 · 20% quality')
  assert.match(ggg.build.description, /Bind Spectre entries note the target species/)
  assert.ok(!ggg.json.includes(';'))

  // Calculation trace matches exact metrics/scores and tags the Basic Attack assumption with low confidence.
  const result = compareMinionOptions(journal, research, {
    overrides: { effective_level: 20, spirit: 240, support_sockets: 2, groups: onlyGroups(['forgotten-stag', 'warrior']) },
  })
  const custom = compareCustomArmy(result, [{ group: 'forgotten-stag', count: 1, supports: ['Rapid Attacks I', 'Rage I'] }])
  assert.equal(custom.status, 'feasible')
  const trace = traceLineup(result, custom.candidate)
  assert.deepEqual(trace.metrics, custom.candidate.metrics)
  assert.equal(trace.scores.fitScore, custom.fitScore)
  const sections = traceSections(result, custom.candidate, trace)
  assert.ok(!JSON.stringify(sections).includes(';'), 'Trace copy has no semicolons')
  const compact = compactTraceLines(result, custom.candidate, 1, 'FGS', trace).join('\n')
  assert.match(compact, /Forgotten Stag/)
  assert.ok(!compact.includes(';'))
  const stagSection = sections[0].sections.find(s => s.title.endsWith('Forgotten Stag'))
  assert.ok(stagSection)
  const attackSection = stagSection.sections.find(s => s.title === 'Basic Attack (Corrupted Blood and skills unscored)')
  assert.ok(attackSection)
  const baseLine = attackSection.lines.find(l => l.label.startsWith('Base hit at gem level 20'))
  assert.equal(baseLine.sources[0].kind, 'Assumption')
  assert.equal(baseLine.sources[0].title, '1.0 Spectre basic-attack estimate')
  assert.equal(baseLine.sources[0].confidence, 'low')
  assert.match(baseLine.sources[0].source, /Spectres\.lua#L13997-L14035$/)
  assert.match(baseLine.sources[0].note, /Corrupted Blood/)
  assert.match(baseLine.sources[0].note, /GAFallenStagTentacles/)
  assert.match(baseLine.sources[0].note, /GAFallenGodStagChargeImpact/)
  assert.match(baseLine.sources[0].note, /TCFallenStag/)
  const actionLine = attackSection.lines.find(l => l.label === 'Base action time')
  assert.ok(actionLine.sources.some(s => s.title === '1.0 Spectre basic-attack estimate'))
  const sources = collectTraceSources(sections)
  assert.ok(sources.some(({ source }) => source.title === '1.0 Spectre basic-attack estimate'))

  // Base Spirit trace line and Super copy surface GhazzyTV 2026-12-13 provenance, unscored skills and zero semicolons.
  const spiritLine = stagSection.lines.find(l => l.label === 'Base Spirit')
  assert.equal(spiritLine.value, '65 (GhazzyTV 1.0 creator observation, 2026-12-13 · base vs build-reduced unknown)')
  assert.equal(spiritLine.sources[0].kind, 'Assumption')
  assert.equal(spiritLine.sources[0].source, 'https://youtu.be/_sgbRRJrWIw')
  const md = buildSuperCopyMarkdown({ result, rowIndex: 0, appCommit: 'abc1234' })
  assert.ok(!md.includes(';'), 'Super copy for Forgotten Stag contains zero semicolons')
  assert.ok(md.includes('Base Spirit**: 65 (GhazzyTV 1.0 creator observation, 2026-12-13 · base vs build-reduced unknown)'))
  assert.ok(md.includes('Forgotten Stag base Spirit (GhazzyTV 1.0 creator observation)'))
  const sec5 = md.slice(md.indexOf('## 5. Assumptions, Evidence & Sources'))
  assert.ok(sec5.includes('https://youtu.be/_sgbRRJrWIw'))
  assert.match(sec5, /base Spirit or build-reduced Spirit is unknown/i)
  assert.ok(md.includes(spectreAttackCoverageWarnings['forgotten-stag']))

  // Static wiki page parity and zero semicolons in visible prose/meta.
  const { files, model } = renderWikiSite({ siteUrl: 'https://example.test/' })
  const wikiSkill = model.skills.find(s => s.id === 'forgotten-stag')
  assert.ok(wikiSkill, 'Wiki model includes Forgotten Stag')
  const html = files.get('wiki/minions/forgotten-stag/index.html')
  assert.ok(html, 'Static wiki emits /wiki/minions/forgotten-stag/index.html')
  assert.ok(html.includes('<h1>Forgotten Stag</h1>'))
  assert.ok(html.includes('Hidden in calculator'))
  assert.ok(html.includes('Forgotten Stag is hidden while we model its Corrupted Blood spread. It is temporarily excluded from rankings.'))
  assert.ok(html.includes('data-undead="true"'))
  assert.ok(html.includes('Undead'))
  assert.ok(html.includes('Spectre · 1.0 estimate · 1.0 creator Spirit'))
  assert.ok(html.includes('65 Spirit (flat across Lv 1–40)'))
  assert.ok(html.includes('Gem Lv 7'))
  assert.ok(html.includes('1.5 s base interval'))
  assert.ok(html.includes('Basic Attack (Corrupted Blood and skills unscored)'))
  assert.ok(html.includes(wikiSkill.skill.context_tip))
  assert.ok(html.includes('Inherited from the Bind Spectre skill gem recommendations.'))
  const visible = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replace(/\s+/g, ' ')
  assert.ok(!visible.includes(';'), 'Forgotten Stag wiki visible prose contains zero semicolons')
  for (const [, content] of html.matchAll(/<meta\b[^>]*\bcontent="([^"]*)"[^>]*>/gi)) {
    assert.ok(!content.replaceAll('&amp;', '&').includes(';'), `Forgotten Stag wiki meta content has a semicolon: ${content}`)
  }
})
