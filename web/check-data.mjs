import assert from 'node:assert/strict'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { defaultPublicJournal, formatSpectreBindLocation, normalizeMinionPlanning } from './src/minion-planning.ts'

const minions = loadResolvedMinionCatalog()
normalizeMinionPlanning(defaultPublicJournal, minions)
assert.deepEqual(minions.model_assumptions.added_attack_cold?.value, [0, 0], 'Default added_attack_cold must be neutral [0, 0]')
assert.equal(minions.model_assumptions.added_attack_cold?.source, 'data/minions.yml', 'Default added_attack_cold source must stay in the public catalog')
assert.ok(typeof minions.score_note === 'string' && minions.score_note.trim(), 'Missing score criteria')
assert.ok(typeof minions.coverage_note === 'string' && minions.coverage_note.trim(), 'Missing coverage criteria')
assert.ok(typeof minions.conservative_scenario?.note === 'string' && minions.conservative_scenario.note.trim(), 'Missing conservative scenario')
assert.ok(typeof minions.reduced_uptime_scenario?.note === 'string' && minions.reduced_uptime_scenario.note.trim(), 'Missing reduced-uptime scenario')
for (const key of ['ranged_downtime_scenario', 'equal_uptime_scenario']) assert.ok(typeof minions[key]?.note === 'string' && minions[key].note.trim(), `Missing ${key}`)
for (const key of Object.keys(minions.damage_assumptions)) assert.ok(minions.assumption_evidence[key], `Missing evidence for ${key}`)
for (const key of ['freeze_formula', 'first_freeze_model', 'first_freeze_timeliness', 'fit_weights', 'attack_and_pool_model', 'hit_coverage', 'added_attack_cold', 'support_sockets']) assert.ok(minions.model_assumptions[key] && Object.hasOwn(minions.model_assumptions[key], 'value'), `Missing model assumption: ${key}`)
const tippedSkillIds = []
for (const skill of minions.planning_catalog.skills) {
  if (skill.species !== null) {
    assert.notEqual(skill.bind_location, undefined, `Skill ${skill.id} must declare bind_location (null if unknown)`)
    assert.ok(!formatSpectreBindLocation(skill.bind_location)?.includes(';'), `Skill ${skill.id} bind_location must not contain semicolons`)
  }
  if (skill.context_tip === undefined) continue
  assert.ok(typeof skill.context_tip === 'string' && skill.context_tip.trim().length > 0, `Skill ${skill.id} context_tip must be a non-empty string`)
  assert.ok(!skill.context_tip.includes(';'), `Skill ${skill.id} context_tip must not contain semicolons`)
  tippedSkillIds.push(skill.id)
}
assert.ok(tippedSkillIds.includes('frost-mage'), 'Expected frost-mage context_tip')
assert.ok(tippedSkillIds.includes('ravenous-swarm'), 'Expected ravenous-swarm context_tip')
assert.ok(tippedSkillIds.length < minions.planning_catalog.skills.length, 'context_tip should stay selective rather than annotating every minion')
