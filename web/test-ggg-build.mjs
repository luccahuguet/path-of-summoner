import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { exportGggBuild, gggBuildAllowedRootKeys } from './src/ggg-build.ts'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { defaultPublicJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { pobSkillMappings, pobSupportMappings } from './src/pob-code.ts'

const research = loadResolvedMinionCatalog()
const allowedRootKeys = new Set(gggBuildAllowedRootKeys)
const validGemIdPattern = /^Metadata\/Items\/Gems?\/[A-Za-z0-9_/]+$/
const validUncutSkillGemIds = new Set(pobSkillMappings.filter(m => !m.grantedBy).map(m => m.gemId))
const validSupportGemIds = new Set(pobSupportMappings.map(m => m.gemId))

function assertValidGggBuildSchema(exported) {
  const { build, json, filename } = exported
  assert.match(filename, /^[a-z0-9-]+\.build$/)
  assert.ok(json.endsWith('\n'), 'Exported JSON ends with a trailing newline')
  assert.deepEqual(JSON.parse(json), build, 'JSON parses identically to build object')
  assert.ok(!json.includes(';'), 'Exported .build JSON contains zero semicolons')

  // Root keys strictly within GGG Build Planner Version 1 (Experimental) spec, with no version key.
  assert.ok(!('version' in build), 'Root Build object must not include a version key')
  assert.ok(!('passives' in build), 'Unmodeled passives are omitted')
  assert.ok(!('ascendancy' in build), 'Unmodeled ascendancy is omitted')
  assert.ok(!('inventory_slots' in build), 'Unmodeled inventory_slots are omitted')
  for (const key of Object.keys(build)) {
    assert.ok(allowedRootKeys.has(key), `Unexpected root key in .build: ${key}`)
  }

  assert.equal(typeof build.name, 'string')
  assert.ok(build.name.length > 0)
  assert.equal(build.author, 'Summoner of Exile')
  assert.equal(typeof build.description, 'string')
  assert.ok(Array.isArray(build.skills))

  for (const skill of build.skills) {
    assert.equal(typeof skill, 'object')
    assert.match(skill.id, validGemIdPattern)
    assert.ok(validUncutSkillGemIds.has(skill.id), `skills[].id must be a verified Uncut Gem ID: ${skill.id}`)
    assert.ok(!('level_interval' in skill), 'Unmodeled level_interval is omitted')
    if (skill.additional_text !== undefined) {
      assert.equal(typeof skill.additional_text, 'string')
      assert.ok(!skill.additional_text.includes(';'))
    }
    if (skill.support_skills !== undefined) {
      assert.ok(Array.isArray(skill.support_skills))
      for (const supportId of skill.support_skills) {
        assert.equal(typeof supportId, 'string')
        assert.match(supportId, validGemIdPattern)
        assert.ok(validSupportGemIds.has(supportId), `support_skills[] ID must be a verified support gem ID: ${supportId}`)
      }
    }
  }
}

test('exportGggBuild maps all 19 non-granted minion profiles and all 42 supports to verified BaseItemTypes IDs', () => {
  const enabledFixture = structuredClone(research)
  delete enabledFixture.planning_catalog.skills.find(skill => skill.id === 'powered-zealot').disabled_reason
  delete enabledFixture.planning_catalog.skills.find(skill => skill.id === 'forgotten-stag').disabled_reason
  const snapshot = normalizeMinionPlanning(defaultPublicJournal, enabledFixture, {
    spirit: 500,
    effective_level: 14,
    groups: {
      'frost-wraith': { summoned: true },
      'lightning-wraith': { summoned: true },
      'vaal-guard': { summoned: true },
      'gargantuan-wasp': { summoned: true },
      'plague-harvester': { summoned: true },
      'powered-zealot': { summoned: true },
      'unearthed-runecaster': { summoned: true },
      'faridun-impaler': { summoned: true },
      'forgotten-stag': { summoned: true },
      'wolf-pack': { summoned: true },
      'rhoa-companion': { summoned: true },
      'ravenous-swarm': { summoned: true },
    },
  })

  const uncutSkills = research.planning_catalog.skills.filter(skill => skill.grant === null)
  assert.equal(uncutSkills.length, 19, '10 non-Spectre Uncut Gem skills + 9 Bind Spectre species')

  const allSupportNames = research.planning_catalog.supports.map(s => s.name)
  assert.equal(allSupportNames.length, 42)

  // Distribute all 42 supports across the 18 uncut skills so every skill and every support is exercised.
  const allocations = uncutSkills.map((skill, idx) => ({
    group: skill.id,
    count: idx === 0 ? 3 : 1,
    supports: allSupportNames.filter((_, sIdx) => sIdx % uncutSkills.length === idx),
  }))

  const exported = exportGggBuild(
    { allocations, spiritUsed: { min: 420, max: 420, remaining: 80 } },
    {
      snapshot,
      rank: 1,
      commonLevel: 14,
      shareUrl: 'https://pathofsummoner.example/?spirit=500&lvl=14',
    },
  )

  assertValidGggBuildSchema(exported)
  assert.equal(exported.filename, 'summoner-of-exile-rank-1.build')
  assert.match(exported.build.name, /^Summoner of Exile #1 · /)
  assert.deepEqual(exported.omittedGrantedSkills, [])
  assert.equal(exported.build.link, 'https://pathofsummoner.example/?spirit=500&lvl=14')
  assert.equal(exported.build.skills.length, uncutSkills.length)

  const emittedSupportIds = new Set(exported.build.skills.flatMap(s => s.support_skills ?? []))
  assert.equal(emittedSupportIds.size, 42, 'All 42 modeled supports map to distinct BaseItemTypes IDs')
  for (const mapping of pobSupportMappings) {
    assert.ok(emittedSupportIds.has(mapping.gemId), `Expected support ID ${mapping.gemId} (${mapping.name})`)
  }
  assert.match(exported.build.description, /PoE2 1\.0\.0 lineup from Summoner of Exile · Spirit: 420 \/ 500 \(80 spare\)/)
})

test('Bind Spectre allocations emit SkillGemSummonSpectre with species, count and effective level in additional_text', () => {
  const snapshot = normalizeMinionPlanning(defaultPublicJournal, research, {
    spirit: 250,
    effective_level: 10,
    groups: {
      'frost-wraith': { summoned: true },
      'vaal-guard': { summoned: true },
    },
  })

  const exported = exportGggBuild(
    {
      allocations: [
        { group: 'frost-wraith', count: 2, supports: ['Cold Attunement', 'Controlled Destruction'] },
        { group: 'vaal-guard', count: 1, supports: ['Fire Attunement', 'Rapid Attacks I'] },
      ],
    },
    { snapshot, commonLevel: 10 },
  )

  assertValidGggBuildSchema(exported)
  assert.equal(exported.build.skills.length, 2)
  assert.deepEqual(exported.build.skills[0], {
    id: 'Metadata/Items/Gems/SkillGemSummonSpectre',
    additional_text: 'Frost Wraith · 2x · Gem level 10',
    support_skills: [
      'Metadata/Items/Gems/SupportGemColdInfusion',
      'Metadata/Items/Gems/SupportGemControlledDestruction',
    ],
  })
  assert.deepEqual(exported.build.skills[1], {
    id: 'Metadata/Items/Gems/SkillGemSummonSpectre',
    additional_text: 'Vaal Guard · 1x · Gem level 10',
    support_skills: [
      'Metadata/Items/Gems/SupportGemFireInfusion',
      'Metadata/Items/Gems/SupportGemMartialTempo',
    ],
  })
  assert.match(exported.build.description, /Bind Spectre entries note the target species in additional_text/)
})

test('granted skills (warrior and hound) are omitted from skills[], reported in omittedGrantedSkills and documented in description', () => {
  const snapshot = normalizeMinionPlanning(defaultPublicJournal, research, {
    spirit: 120,
    free_warriors_from_sceptre: 2,
    effective_level: 10,
    loyal_pack: true,
    groups: {
      warrior: { summoned: true, effective_level: 12 },
      hound: { summoned: true },
      'frost-mage': { summoned: true },
    },
  })

  const exported = exportGggBuild(
    {
      allocations: [
        { group: 'frost-mage', count: 2, supports: ['Cold Attunement', 'Muster'] },
        { group: 'warrior', count: 2, supports: ['Heavy Swing', 'Brutality I'] },
        { group: 'hound', count: 1, supports: ['Meat Shield I', 'Elemental Army'] },
      ],
      spiritUsed: { min: 86, max: 86, remaining: 34 },
    },
    { snapshot, rank: 2, commonLevel: 10 },
  )

  assertValidGggBuildSchema(exported)
  assert.equal(exported.filename, 'summoner-of-exile-rank-2.build')
  assert.equal(exported.build.skills.length, 1, 'Only Uncut Gem skills appear in skills[]')
  assert.equal(exported.build.skills[0].id, 'Metadata/Items/Gems/SkillGemSkeletalFrostMage')
  assert.deepEqual(exported.omittedGrantedSkills, ['Skeletal Warrior', 'Infernal Hound'])
  assert.match(exported.build.description, /Granted skills omitted from skills\[\]/)
  assert.match(exported.build.description, /Skeletal Warrior \(sceptre-granted\): 2x, Gem level 12, Supports: Heavy Swing, Brutality I/)
  assert.match(exported.build.description, /Infernal Hound \(Ascendancy-granted\): 1x \(3 hounds\), Gem level 10, Supports: Meat Shield I, Elemental Army/)

  // Also works without a snapshot (standalone allocations still omit warrior and hound).
  const withoutSnapshot = exportGggBuild({
    allocations: [
      { group: 'warrior', count: 2, supports: ['Meat Shield I'] },
      { group: 'hound', count: 1, supports: [] },
    ],
  })
  assertValidGggBuildSchema(withoutSnapshot)
  assert.deepEqual(withoutSnapshot.build.skills, [])
  assert.deepEqual(withoutSnapshot.omittedGrantedSkills, ['Skeletal Warrior', 'Infernal Hound'])
  assert.match(withoutSnapshot.build.description, /Skeletal Warrior \(sceptre-granted\): 2x, Gem level 7, Supports: Meat Shield I/)
  assert.match(withoutSnapshot.build.description, /Infernal Hound \(Ascendancy-granted\): 1x, Gem level 7, Supports: none/)
})

test('exportGggBuild sanitizes filenames, rejects invalid share URLs, strips semicolons and handles ranked comparison rows', () => {
  const result = compareMinionOptions(defaultPublicJournal, research, {
    metric: 'averageDps',
    case: 'default',
    overrides: {
      spirit: 100,
      free_warriors_from_sceptre: 2,
      effective_level: 7,
      groups: Object.fromEntries(research.planning_catalog.skills.map(s => [
        s.id,
        { summoned: s.id === 'sniper' || s.id === 'frost-mage' || s.id === 'warrior' },
      ])),
    },
  })
  assert.ok(result.rows.length > 0)
  const top = result.rows[0]
  const exported = exportGggBuild(
    {
      allocations: top.candidate.allocations,
      spiritUsed: top.candidate.resources.spirit,
    },
    {
      snapshot: result.snapshot,
      rank: 1,
      commonLevel: result.commonGemLevel,
      shareUrl: 'javascript:alert(1)',
    },
  )
  assertValidGggBuildSchema(exported)
  assert.equal('link' in exported.build, false, 'Non-http(s) URLs are omitted from Build.link')

  const labeled = exportGggBuild(
    { allocations: [{ group: 'sniper', count: 3, supports: ['Multishot II'] }] },
    { label: 'Boss Setup; Act 3 / Test!', shareUrl: 'https://example.com/a?x=1;y=2' },
  )
  assertValidGggBuildSchema(labeled)
  assert.equal(labeled.filename, 'summoner-of-exile-boss-setup-act-3-test.build')
  assert.equal(labeled.build.name, 'Summoner of Exile · Boss Setup, Act 3 / Test!')
  assert.equal('link' in labeled.build, false, 'URLs containing semicolons are omitted')
  assert.ok(!labeled.build.name.includes(';'))

  const emptyLineup = exportGggBuild({ allocations: [] })
  assertValidGggBuildSchema(emptyLineup)
  assert.equal(emptyLineup.build.name, 'Summoner of Exile lineup')
  assert.equal(emptyLineup.filename, 'summoner-of-exile-lineup.build')
})

test('legacy .build files exported under Path of Summoner remain valid JSON schema and compatible with current gem IDs', () => {
  const legacyBuildJson = JSON.stringify({
    name: 'Path of Summoner #1 · 2x Skeletal Frost Mage + 2x Skeletal Warrior',
    author: 'Path of Summoner',
    link: 'https://path-of-summoner.vercel.app/?v=1&spirit=120',
    description: [
      'PoE2 1.0.0 lineup from Path of Summoner · Spirit: 86 / 120 (34 spare)',
      'Lineup: 2x Skeletal Frost Mage (Lv 10) + 2x Skeletal Warrior (Lv 10)',
      '',
      'Granted skills omitted from skills[] (not Uncut Skill or Spirit Gems):',
      '- Skeletal Warrior (sceptre-granted): 2x, Gem level 10, Supports: Heavy Swing, Brutality I',
      '',
      'Skills and supports only. Passive tree and equipment are not included.',
    ].join('\n'),
    skills: [
      {
        id: 'Metadata/Items/Gems/SkillGemSkeletalFrostMage',
        additional_text: '2x · Gem level 10',
        support_skills: [
          'Metadata/Items/Gems/SupportGemColdInfusion',
          'Metadata/Items/Gem/SupportGemMuster',
        ],
      },
    ],
  }, null, 2)

  const parsed = JSON.parse(legacyBuildJson)
  for (const key of Object.keys(parsed)) {
    assert.ok(allowedRootKeys.has(key), `Legacy root key remains allowed: ${key}`)
  }
  assert.equal(parsed.author, 'Path of Summoner')
  assert.equal(parsed.skills.length, 1)
  assert.ok(validUncutSkillGemIds.has(parsed.skills[0].id), 'Legacy .build skill ID stays valid')
  for (const supportId of parsed.skills[0].support_skills) {
    assert.ok(validSupportGemIds.has(supportId), `Legacy .build support ID stays valid: ${supportId}`)
  }

  // Explicit author override (for example legacy caller passing 'Path of Summoner') still succeeds cleanly.
  const customAuthor = exportGggBuild(
    { allocations: [{ group: 'frost-mage', count: 2, supports: ['Cold Attunement', 'Muster'] }] },
    { author: 'Path of Summoner', shareUrl: 'https://path-of-summoner.vercel.app/?v=1&spirit=120' },
  )
  assert.equal(customAuthor.build.author, 'Path of Summoner')
  assert.equal(customAuthor.build.link, 'https://path-of-summoner.vercel.app/?v=1&spirit=120')
  assert.deepEqual(customAuthor.build.skills[0].id, parsed.skills[0].id)
})

test('exportGggBuild throws loudly on unknown skill, unknown support or invalid count', () => {
  assert.throws(
    () => exportGggBuild({ allocations: [{ group: 'mystery-minion', count: 1, supports: [] }] }),
    /Missing BaseItemTypes gem ID for minion skill: mystery-minion/,
  )
  assert.throws(
    () => exportGggBuild({ allocations: [{ group: 'sniper', count: 2, supports: ['Imaginary Support'] }] }),
    /Missing BaseItemTypes gem ID for modeled support: Imaginary Support/,
  )
  assert.throws(
    () => exportGggBuild({ allocations: [{ group: 'warrior', count: 2, supports: ['Imaginary Support'] }] }),
    /Missing BaseItemTypes gem ID for modeled support: Imaginary Support/,
  )
  assert.throws(
    () => exportGggBuild({ allocations: [{ group: 'sniper', count: -1, supports: [] }] }),
    /Invalid allocation count/,
  )
})
