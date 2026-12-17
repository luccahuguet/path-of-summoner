import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareCustomArmy, compareMinionOptions } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal, validatePlanningCatalog } from './src/minion-planning.ts'
import { encodeXmlToPobCode, importPobCode } from './src/pob-code.ts'

const research = loadResolvedMinionCatalog()
const zealot = 'powered-zealot'
const zealousGroup = { summoned: true, base_spirit: [1, 1] }

test('catalog validation rejects invalid Powered Zealot disabled_reason values', () => {
  const catalog = structuredClone(research.planning_catalog)
  const skill = catalog.skills.find(skill => skill.id === zealot)
  for (const reason of [true, 0, '', '   ', 'Hidden; under review']) {
    skill.disabled_reason = reason
    assert.throws(() => validatePlanningCatalog(catalog), /powered-zealot disabled_reason must be a non-empty string without semicolons/)
  }
  skill.disabled_reason = null
  assert.doesNotThrow(() => validatePlanningCatalog(catalog))
})

test('the catalog flag excludes Powered Zealot from planning, rankings and the sandbox even when summoned and pinned', () => {
  const journal = createDefaultPlanningJournal()
  journal.skills.bind_spectre = { unlocked: true, summoned: true, bound_monster: 'Powered Zealot' }
  const overrides = {
    spirit: 120,
    effective_level: 10,
    require_full_supports: false,
    max_support_gems: 0,
    groups: Object.fromEntries(research.planning_catalog.skills.map(skill => [skill.id, { summoned: skill.id === 'warrior' }])),
  }
  for (const options of [overrides, { ...overrides, groups: { ...overrides.groups, [zealot]: zealousGroup }, required_groups: [zealot, 'warrior'] }]) {
    const result = compareMinionOptions(journal, research, { overrides: options })
    assert.ok(result.rows.length > 0)
    assert.ok(!result.snapshot.groups.some(group => group.id === zealot))
    assert.ok(!result.snapshot.eligibleGroups.some(group => group.id === zealot))
    assert.ok(!result.snapshot.resources.requiredGroups.includes(zealot))
    assert.ok(result.rows.every(row => row.candidate.allocations.every(allocation => allocation.group === 'warrior')))
    assert.equal(compareCustomArmy(result, [{ group: zealot, count: 1, supports: [] }]).status, 'empty')
  }
})

test('a PoB2 build containing only Powered Zealot imports with an omission notice', async () => {
  const code = await encodeXmlToPobCode(`<PathOfBuilding2><Skills><Skill enabled="true">
    <Gem nameSpec="Spectre: Powered Zealot" skillId="SummonSpectrePlayer"
      skillMinion="Metadata/Monsters/VaalMonsters/Zealots/VaalZealotSpearLightning"
      level="19" quality="20" count="2" enabled="true"/>
  </Skill></Skills></PathOfBuilding2>`)
  const imported = await importPobCode(code, research, { required_groups: [zealot], groups: { [zealot]: zealousGroup } })
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.minions, [])
  assert.deepEqual(imported.sandboxRows, [])
  assert.equal(imported.overrides.groups?.[zealot], undefined)
  assert.equal(imported.overrides.required_groups, undefined)
  assert.ok(imported.warnings.some(warning => /Powered Zealot was omitted.*hidden in the calculator/.test(warning) && !warning.includes(';')))
})

test('disabled Powered Zealot PoB2 groups and gems are reported as disabled', async () => {
  for (const [groupEnabled, gemEnabled] of [[false, true], [true, false]]) {
    const code = await encodeXmlToPobCode(`<PathOfBuilding2>
      <Build><PlayerStat stat="Spirit" value="120"/></Build>
      <Skills><Skill enabled="${groupEnabled}">
        <Gem nameSpec="Spectre: Powered Zealot" skillId="SummonSpectrePlayer" enabled="${gemEnabled}"/>
      </Skill></Skills>
    </PathOfBuilding2>`)
    const imported = await importPobCode(code, research)
    assert.equal(imported.ok, true)
    assert.deepEqual(imported.sandboxRows, [])
    assert.ok(imported.ignored.some(item => item.startsWith('Disabled skill groups:') && item.includes('Powered Zealot')))
    assert.ok(!imported.warnings.some(warning => warning.includes('Powered Zealot')))
  }
})
