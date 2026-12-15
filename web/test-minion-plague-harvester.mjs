import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  calculateArmy,
  calculateArmyCapacity,
  calculateArmyHits,
  calculateArmyMetrics,
  minionActionTiming,
  minionFiringUptime,
} from './src/minion-budget.ts'
import { compareCustomArmy, compareMinionOptions, prepareMinionComparison } from './src/minion-comparison.ts'
import { spectreAttackCoverageWarnings, spectreCoverageWarnings } from './src/minion-delivery.ts'
import { exportGggBuild } from './src/ggg-build.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { defaultPublicJournal, normalizeMinionPlanning, reservationEfficiency } from './src/minion-planning.ts'
import { evaluateMinionCandidate } from './src/minion-search.ts'
import { collectTraceSources, compactTraceLines, traceLineup, traceSections } from './src/minion-trace.ts'
import { encodeXmlToPobCode, exportLineupToPobCode, importPobCode, pobSkillMappings } from './src/pob-code.ts'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'

// Fixtures from REFERENCES.md "Plague Harvester Spectre (pos-t206.5, checked 2026-12-12)", pinned PoB2 1.0.0 dcfa74d1:
// Metadata/Monsters/PlagueBringer/PlagueBringer (Spectres.lua#L9630-L9668) is stat-for-stat identical to Gargantuan Wasp
// (Metadata/Monsters/PlagueBringer/TwilightOrderPlagueBringer): Beast, life=2, damage=2, damageSpread=0.2, attackTime=1.755,
// attackRange=12, critChance=5, spectreReservation=84 (pre-1.0), MeleeAtAnimationSpeedComboTEMP2 (unexported).
const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const assumptions = {
  ...research.damage_assumptions,
  shock_uptime: 0,
  warrior_attack_uptime: 1,
  ranged_firing_uptime: 1,
  pack_targets: 1,
}
const unit = (profile, level, quality = 0, supports = [], extra = {}) => ({
  name: profile === 'plague_harvester' ? 'Plague Harvester' : 'Gargantuan Wasp',
  count: 1,
  effective_level: level,
  quality,
  spectre: true,
  damage_profile: profile,
  supports,
  base_spirit: [84, 84],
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

test('Plague Harvester matches Gargantuan Wasp across gem levels 7, 10 and 20 for damage, DPS, life, freeze, poison and supports', () => {
  // Actor 14 (L7): monsterDamage 26, fixup 1.37, allyLife 565 -> base [41*1.37, 62*1.37], life 1130
  // Actor 20 (L10): monsterDamage 37, fixup 1.69, allyLife 886 -> base [59*1.69, 88*1.69], life 1772
  // Actor 40 (L20): monsterDamage 90, fixup 2.83, allyLife 2490 -> base [144*2.83, 216*2.83], life 4980
  const fixtures = [
    [7, [41 * 1.37, 62 * 1.37], 1130],
    [10, [59 * 1.69, 88 * 1.69], 1772],
    [20, [144 * 2.83, 216 * 2.83], 4980],
  ]

  for (const [level, base, life] of fixtures) {
    for (const quality of [0, 20]) {
      const harvesterHits = calculateArmyHits([unit('plague_harvester', level, quality)], NaN, assumptions, {})
      const waspHits = calculateArmyHits([unit('gargantuan_wasp', level, quality)], NaN, assumptions, {})
      assert.equal(harvesterHits.length, 1)
      assert.equal(harvesterHits[0].component, 'Combo attack as one hit')
      assert.equal(harvesterHits[0].packTargets, 1)
      nearRange(harvesterHits[0].nonCritical.raw.physical, base.map(v => v * (1 + quality / 100)), `L${level} q${quality}`)
      near(harvesterHits[0].nonCritical.rate, 0.95 / 1.755)
      near(harvesterHits[0].critical.rate, 0.05 / 1.755)
      assert.deepEqual(
        { ...harvesterHits[0], unit: 'same' },
        { ...waspHits[0], unit: 'same' },
        `hits identical to Gargantuan Wasp at L${level} q${quality}`,
      )

      const harvesterMetrics = calculateArmyMetrics([unit('plague_harvester', level, quality)], NaN, assumptions, {})
      const waspMetrics = calculateArmyMetrics([unit('gargantuan_wasp', level, quality)], NaN, assumptions, {})
      assert.deepEqual(harvesterMetrics, waspMetrics, `base metrics identical at L${level} q${quality}`)
    }

    assert.equal(calculateArmyCapacity([unit('plague_harvester', level)], NaN, assumptions, {}).raw, life, `Life multiplier 2 at L${level}`)
    assert.deepEqual(
      calculateArmyCapacity([unit('plague_harvester', level)], NaN, assumptions, {}),
      calculateArmyCapacity([unit('gargantuan_wasp', level)], NaN, assumptions, {}),
      `capacity identical at L${level}`,
    )

    // Parity across Cold Attunement (freeze), Poison, Rapid Attacks I, Heavy Swing, Rage I, Brutality I, and Muster.
    const supportCases = [
      [['Cold Attunement', 'Elemental Armament II'], {}],
      [['Rapid Attacks I'], {}],
      [['Heavy Swing', 'Rage I', 'Rapid Attacks I'], {}],
      [['Brutality I', 'Heft', 'Muster'], { damage_multiplier: 1.14 }],
      [['Brutality I', 'Rapid Attacks I'], { poison: { chance: 0.4, duration: 4 } }],
    ]
    for (const [supports, extra] of supportCases) {
      const h = calculateArmyMetrics([unit('plague_harvester', level, 20, supports, extra)], NaN, assumptions, {})
      const w = calculateArmyMetrics([unit('gargantuan_wasp', level, 20, supports, extra)], NaN, assumptions, {})
      assert.deepEqual(h, w, `L${level} parity for [${supports.join(', ')}]`)
      if (supports.includes('Cold Attunement')) assert.ok(h.freezePressure.singleTarget > 0, `L${level} Cold Attunement produces Freeze pressure`)
      if (extra.poison) assert.ok(h.poison.singleTarget.damage > 0, `L${level} Poison produces Poison damage`)
    }
  }

  // Timing, melee uptime, and shared Spectre effective level fallback.
  assert.deepEqual(minionActionTiming('plague_harvester', ['Rapid Attacks I']), minionActionTiming('gargantuan_wasp', ['Rapid Attacks I']))
  near(minionActionTiming('plague_harvester', ['Rapid Attacks I']).rate, 1.15 / 1.755)
  near(minionFiringUptime('plague_harvester', { ...assumptions, warrior_attack_uptime: 0.5, ranged_firing_uptime: 1 }), 0.5)
  const shared = calculateArmyHits([unit('plague_harvester', undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {})
  nearRange(shared[0].nonCritical.raw.physical, [59 * 1.69, 88 * 1.69], 'shared Spectre level')
  assert.equal(
    calculateArmyCapacity([unit('plague_harvester', undefined)], NaN, { ...assumptions, spectre_effective_level: 10 }, {}).raw,
    1772,
    'Capacity uses shared Spectre level',
  )

  // Ignores flat added attack Cold and rejects disallowed projectile/area/spell/companion supports.
  const cold = { ...assumptions, added_attack_cold: [10, 20] }
  assert.deepEqual(calculateArmyHits([unit('plague_harvester', 20)], NaN, cold, {})[0].nonCritical.raw.cold, [0, 0])
  for (const support of ['Multishot II', 'Pierce', 'Pierce I', 'Magnified Area I']) {
    assert.throws(() => calculateArmyHits([unit('plague_harvester', 20, 0, [support])], NaN, assumptions, {}), /Projectile or area support/)
  }
})

test('Plague Harvester catalog metadata, opt-in behavior, legal supports, custom Spirit and shared Muster type', () => {
  const skill = research.planning_catalog.skills.find(s => s.id === 'plague-harvester')
  assert.ok(skill)
  assert.equal(skill.name, 'Plague Harvester')
  assert.equal(skill.species, 'Plague Harvester')
  assert.equal(skill.reviving_type, 'spectre')
  assert.deepEqual(skill.profiles, ['plague_harvester'])
  assert.equal(skill.default_included, false)
  assert.equal(skill.min_cut_level, 7)
  assert.deepEqual(skill.reservation.constant, [60, 60])
  assert.equal(skill.reservation.source, 'ghazzy_10_spectres')
  assert.equal(skill.delivery.actor, 'Metadata/Monsters/PlagueBringer/PlagueBringer')
  assert.equal(skill.delivery.skill, 'MeleeAtAnimationSpeedComboTEMP2')
  assert.equal(skill.delivery.values.base_interval_seconds.value, 1.755)
  assert.equal(skill.delivery.values.base_interval_seconds.kind, 'assumed')
  assert.equal(skill.delivery.values.base_interval_seconds.source, 'spectres#L9630-L9668')
  assert.equal(skill.delivery.values.actor_range_units.value, 12)

  // Legal supports match gargantuan-wasp identically.
  const harvesterSupports = research.planning_catalog.supports
    .filter(s => s.compatible_groups.includes('plague-harvester'))
    .map(s => s.name)
    .sort()
  const waspSupports = research.planning_catalog.supports
    .filter(s => s.compatible_groups.includes('gargantuan-wasp'))
    .map(s => s.name)
    .sort()
  assert.deepEqual(harvesterSupports, waspSupports)
  assert.deepEqual(harvesterSupports, [...expectedLegalSupports].sort())

  // Opt-in default, unlock level 7, Bones of Ullr Undead scope, and Custom base Spirit override.
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 20 } }).snapshot.groups.find(g => g.id === 'plague-harvester').inputs.summoned.value, false)
  assert.equal(prepareMinionComparison(journal, research, { overrides: { effective_level: 6, groups: { 'plague-harvester': { summoned: true } } } }).snapshot.groups.find(g => g.id === 'plague-harvester').eligible, false)
  const { snapshot } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 7, bones_of_ullr_efficiency_percent: 25, groups: { 'plague-harvester': { summoned: true } } },
  })
  const group = snapshot.groups.find(g => g.id === 'plague-harvester')
  assert.equal(group.eligible, true)
  assert.equal(group.inputs.summoned.value, true)
  assert.deepEqual(group.inputs.baseSpirit.value, [60, 60])
  assert.equal(reservationEfficiency(group.skill, snapshot.resources.reservationModifiers), 25)
  assert.equal(calculateArmy([{ name: 'plague-harvester', count: 1, base_spirit: [60, 60], role: 'test' }], 25).max, 48)

  const customSpirit = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 7, groups: { 'plague-harvester': { summoned: true, base_spirit: [72, 72] } } },
  }).snapshot.groups.find(g => g.id === 'plague-harvester')
  assert.deepEqual(customSpirit.inputs.baseSpirit.value, [72, 72])

  // Excluded supports rejected by candidate evaluator.
  const { snapshot: wideSnap, assumptions: wideAssumptions } = prepareMinionComparison(journal, research, {
    overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups: onlyGroups(['plague-harvester', 'gargantuan-wasp', 'frost-wraith']) },
  })
  for (const illegal of ['Multishot II', 'Pierce I', 'Magnified Area I', 'Rapid Casting I', 'Controlled Destruction', 'Loyalty']) {
    const rejected = evaluateMinionCandidate(wideSnap, wideAssumptions, [{ group: 'plague-harvester', count: 1, supports: [illegal] }])
    assert.equal(rejected.candidate, null, `${illegal} rejected on plague-harvester`)
    assert.ok(rejected.reasons.includes('Incompatible support: plague-harvester'))
  }

  // Shares single spectre Muster reviving type across Spectres (including zero-presence credit).
  for (const presence of [{ present: 1, acting: 1 }, { present: 0, acting: 0 }]) {
    const groups = {
      ...onlyGroups(['plague-harvester', 'gargantuan-wasp', 'frost-wraith']),
      'plague-harvester': { summoned: true, presence },
    }
    const { snapshot: mSnap, assumptions: mAssumptions } = prepareMinionComparison(journal, research, {
      overrides: { effective_level: 20, spirit: 400, support_sockets: 2, groups },
    })
    const mixed = evaluateMusterCandidate(mSnap, mAssumptions, [
      { group: 'plague-harvester', count: 1, supports: ['Muster', 'Heavy Swing'] },
      { group: 'gargantuan-wasp', count: 1, supports: ['Muster', 'Heft'] },
      { group: 'frost-wraith', count: 1, supports: ['Muster', 'Meat Shield I'] },
    ]).candidate
    assert.ok(mixed)
    assert.deepEqual(mixed.revivingTypes, ['spectre'])
    near(mixed.scenario.multiplier, 1.07, `shared spectre Muster type at presence ${presence.present}`)
  }

  // Coverage warnings exist in both maps, carry no semicolons, and explain key assumptions.
  const warning = spectreAttackCoverageWarnings['plague-harvester']
  assert.equal(spectreCoverageWarnings['plague-harvester'], warning)
  assert.ok(warning && !warning.includes(';'))
  assert.match(warning, /1\.755 s/)
  assert.match(warning, /Gargantuan Wasp/)
  assert.match(warning, /Act 2/)
  assert.match(warning, /60/)
  assert.match(warning, /GhazzyTV/)
  assert.match(warning, /melee splash/)
  assert.match(warning, /Muster/)
})

test('Plague Harvester PoB2 export, GGG .build export, calculation trace and share links', async () => {
  // PoB2 mapping and round-trip preserve Metadata/Monsters/PlagueBringer/PlagueBringer distinctly from Gargantuan Wasp.
  const mapping = pobSkillMappings.find(m => m.groupId === 'plague-harvester')
  assert.deepEqual(mapping, {
    groupId: 'plague-harvester',
    skillId: 'SummonSpectrePlayer',
    gemId: 'Metadata/Items/Gems/SkillGemSummonSpectre',
    variantId: 'SummonSpectre',
    nameSpec: 'Spectre: Plague Harvester',
    skillMinion: 'Metadata/Monsters/PlagueBringer/PlagueBringer',
  })

  const pobCode = await exportLineupToPobCode({
    spirit: 300,
    commonLevel: 14,
    quality: 20,
    allocations: [
      { group: 'plague-harvester', count: 2, level: 14, quality: 20, supports: ['Heavy Swing', 'Rage I', 'Rapid Attacks I', 'Muster'] },
      { group: 'gargantuan-wasp', count: 1, level: 14, quality: 20, supports: ['Heft', 'Brutality I', 'Maim', 'Muster'] },
    ],
  })
  const imported = await importPobCode(pobCode, research)
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.sandboxRows.find(r => r.group === 'plague-harvester'), {
    group: 'plague-harvester',
    count: 2,
    supports: ['Heavy Swing', 'Rage I', 'Rapid Attacks I', 'Muster'],
  })
  assert.deepEqual(imported.sandboxRows.find(r => r.group === 'gargantuan-wasp'), {
    group: 'gargantuan-wasp',
    count: 1,
    supports: ['Heft', 'Brutality I', 'Maim', 'Muster'],
  })

  // Uniquely named nameSpec-only fallback without skillMinion resolves Plague Harvester cleanly.
  const nameOnlyXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build targetVersion="0_1"><PlayerStat stat="Spirit" value="180"/></Build>
  <Skills activeSkillSet="1">
    <Skill enabled="true">
      <Gem nameSpec="Spectre: Plague Harvester" skillId="SummonSpectrePlayer" gemId="Metadata/Items/Gems/SkillGemSummonSpectre" variantId="SummonSpectre" level="12" quality="0" enabled="true" count="1"/>
    </Skill>
  </Skills>
</PathOfBuilding2>`
  const nameOnlyImport = await importPobCode(await encodeXmlToPobCode(nameOnlyXml), research)
  assert.equal(nameOnlyImport.ok, true)
  assert.equal(nameOnlyImport.sandboxRows.find(r => r.group === 'plague-harvester')?.count, 1)

  // GGG .build export writes Bind Spectre gem ID and Plague Harvester species note in additional_text.
  const snapshot = normalizeMinionPlanning(journal, research, {
    spirit: 250,
    effective_level: 14,
    groups: { 'plague-harvester': { summoned: true } },
  })
  const ggg = exportGggBuild(
    {
      allocations: [{ group: 'plague-harvester', count: 2, level: 14, quality: 20, supports: ['Heavy Swing', 'Rapid Attacks I'] }],
      spiritUsed: { min: 168, max: 168, remaining: 82 },
    },
    { snapshot, rank: 1 },
  )
  assert.equal(ggg.build.skills.length, 1)
  assert.equal(ggg.build.skills[0].id, 'Metadata/Items/Gems/SkillGemSummonSpectre')
  assert.equal(ggg.build.skills[0].additional_text, 'Plague Harvester · 2x · Gem level 14 · 20% quality')
  assert.match(ggg.build.description, /Bind Spectre entries note the target species/)
  assert.ok(!ggg.json.includes(';'))

  // Calculation trace matches exact metrics/scores and tags the combo-attack assumption.
  const result = compareMinionOptions(journal, research, {
    overrides: { effective_level: 20, spirit: 220, support_sockets: 2, groups: onlyGroups(['plague-harvester', 'warrior']) },
  })
  const custom = compareCustomArmy(result, [{ group: 'plague-harvester', count: 1, supports: ['Heavy Swing', 'Rapid Attacks I'] }])
  assert.equal(custom.status, 'feasible')
  const trace = traceLineup(result, custom.candidate)
  assert.deepEqual(trace.metrics, custom.candidate.metrics)
  assert.equal(trace.scores.fitScore, custom.fitScore)
  const sections = traceSections(result, custom.candidate, trace)
  assert.ok(!JSON.stringify(sections).includes(';'), 'Trace copy has no semicolons')
  assert.ok(!compactTraceLines(result, custom.candidate, 1, 'PLH').join('\n').includes(';'))
  const harvesterSection = sections[0].sections.find(s => s.title.endsWith('Plague Harvester'))
  assert.ok(harvesterSection)
  const attackSection = harvesterSection.sections.find(s => s.title === 'Combo attack as one hit')
  assert.ok(attackSection)
  const baseLine = attackSection.lines.find(l => l.label.startsWith('Base hit at gem level 20'))
  assert.equal(baseLine.sources[0].kind, 'Assumption')
  assert.equal(baseLine.sources[0].title, '1.0 Spectre combo-attack estimate')
  assert.equal(baseLine.sources[0].confidence, 'low')
  assert.match(baseLine.sources[0].source, /Spectres\.lua#L9630-L9668$/)
  assert.match(baseLine.sources[0].note, /Gargantuan Wasp/)
  assert.match(baseLine.sources[0].note, /1\.755 s/)
  const actionLine = attackSection.lines.find(l => l.label === 'Base action time')
  assert.ok(actionLine.sources.some(s => s.title === '1.0 Spectre combo-attack estimate'))
  const sources = collectTraceSources(sections)
  assert.ok(sources.some(({ source }) => source.title === '1.0 Spectre combo-attack estimate'))

  // Share link round-trip; old links keep plague-harvester off.
  const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
  const old = encodeShareUrl({ ...base, overrides: { ...publicDefaultInputs, effective_level: 20 } })
  assert.ok(!old.includes('plague-harvester'))
  const decodedOld = decodeShareUrl(old, research)
  assert.equal(decodedOld.error, undefined)
  assert.equal(
    prepareMinionComparison(journal, research, { overrides: decodedOld.state.overrides }).snapshot.groups.find(g => g.id === 'plague-harvester').inputs.summoned.value,
    false,
  )
  for (const [groups, pattern] of [
    [{ 'plague-harvester': { summoned: true } }, /on=[^&]*plague-harvester/],
    [{ 'plague-harvester': { summoned: true, base_spirit: [60, 60], effective_level: 18 } }, /groups=/],
  ]) {
    const state = { ...base, overrides: { ...publicDefaultInputs, effective_level: 14, groups: { ...publicDefaultInputs.groups, ...groups } } }
    const query = encodeShareUrl(state)
    assert.match(query, pattern)
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined, query)
    assert.deepEqual(decoded.state, { ...state, overrides: canonicalShareOverrides(state.overrides) })
    assert.equal(encodeShareUrl(decoded.state), query)
  }
})
