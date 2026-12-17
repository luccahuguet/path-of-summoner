import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { createDefaultPlanningJournal, defaultGemQuality, defaultPublicJournal, journalDamageAssumptions, normalizeMinionPlanning, validatePlanningCatalog } from './src/minion-planning.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const group = (snapshot, id) => snapshot.groups.find(g => g.id === id)

test('engraving thresholds gate skills independently of combat levels, Spirit and enemy level', () => {
  const thresholds = { sniper: 1, arsonist: 3, 'frost-mage': 5, 'frost-wraith': 7, 'lightning-wraith': 7, 'wolf-pack': 8, reaver: 9, 'storm-mage': 11, brute: 13 }
  const groups = Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { effective_level: 10, summoned: true }]))
  for (let common = 1; common <= 13; common++) {
    const snapshot = normalizeMinionPlanning(journal, research, { effective_level: common, spirit: 500, target: { level: 85 }, groups })
    for (const [id, minimum] of Object.entries(thresholds)) {
      assert.equal(group(snapshot, id).skill.min_cut_level, minimum)
      assert.equal(group(snapshot, id).eligible, common >= minimum, `${id} at engraving level ${common}`)
      assert.equal(snapshot.eligibleGroups.some(g => g.id === id), common >= minimum)
      if (common < minimum) assert.ok(snapshot.diagnostics.some(d => d.scope === id && d.message.includes(`common gem level ${minimum}`)))
    }
    assert.equal(group(snapshot, 'warrior').eligible, true, 'Sceptre grant has no engraving gate')
    assert.equal(group(snapshot, 'warrior').freeCount, 2)
    assert.equal(group(snapshot, 'hound').eligible, true, 'Ascendancy grant has no engraving gate')
  }
  const omitted = normalizeMinionPlanning(journal, research, { groups })
  assert.equal(group(omitted, 'frost-wraith').eligible, true, 'Omitted common engraving level defaults to 7')
  assert.equal(group(omitted, 'reaver').eligible, false, 'Effective level 10 does not unlock Reaver at default engraving level 7')
  const b = structuredClone(journal)
  b.skills.infernal_hound.unlocked = false
  const { hound: _houndGroup, ...nonHoundGroups } = groups
  assert.equal(group(normalizeMinionPlanning(b, research, { effective_level: 10, groups: nonHoundGroups }), 'hound').eligible, false)
  assert.equal(group(normalizeMinionPlanning(b, research, { effective_level: 10, ascendancy: { class: 'infernalist' }, groups: nonHoundGroups }), 'hound').eligible, true)
})

test('Sniper reservation, quality and ordinary-hit support coverage follow the pinned catalog', () => {
  const costs = [90, 65, 50, 41, 37, 37, 35, 35, 35, 33]
  const discounted = [74, 53, 41, 34, 30, 30, 29, 29, 29, 27]
  for (let level = 1; level <= 10; level++) {
    const snapshot = normalizeMinionPlanning(journal, research, { effective_level: level, quality: 20 })
    const sniper = group(snapshot, 'sniper')
    assert.equal(sniper.eligible, true)
    assert.equal(sniper.revivingType, 'sniper')
    assert.equal(sniper.freeCount, 0)
    assert.deepEqual(sniper.inputs.baseSpirit.value, [costs[level - 1], costs[level - 1]])
    assert.equal(Math.round(sniper.inputs.baseSpirit.value[0] / 1.22), discounted[level - 1])
    const zeroQuality = group(normalizeMinionPlanning(journal, research, { effective_level: level, quality: 0 }), 'sniper')
    assert.deepEqual(zeroQuality.inputs.baseSpirit, sniper.inputs.baseSpirit)
  }
  const skill = group(normalizeMinionPlanning(journal, research, { effective_level: 7 }), 'sniper').skill
  assert.deepEqual(skill.quality_coverage, { damage: 'scored', freeze: 'scored', durability: 'none' })
  assert.deepEqual(skill.tags, ['minion', 'persistent', 'undead', 'attack', 'projectile', 'physical'])
  assert.deepEqual(research.planning_catalog.supports.filter(s => s.compatible_groups.includes('sniper')).map(s => s.name).sort(), ['Heft', 'Brutality I', 'Brutality II', 'Cold Attunement', 'Lightning Attunement', 'Fire Attunement', 'Multishot I', 'Multishot II', 'Elemental Armament I', 'Elemental Armament II', 'Elemental Penetration', 'Meat Shield I', 'Meat Shield II', 'Feeding Frenzy I', 'Feeding Frenzy II', 'Deep Freeze', 'Pierce I', 'Pierce II', 'Elemental Army', 'Last Gasp', 'Maim', 'Minion Mastery', 'Muster', 'Rapid Attacks I', 'Rapid Attacks II', 'Corrosion', 'Escalating Poison', 'Deadly Poison I', 'Deadly Poison II', 'Swift Affliction I', 'Swift Affliction II', 'Armour Demolisher I', 'Armour Demolisher II'].sort())
  assert.ok(group(normalizeMinionPlanning(journal, research), 'sniper').missing.includes('effective level'), 'Legacy callers need a shared or explicit combat level')
})

test('shared gem bonuses change combat levels without engraving unlocks or bypassing coverage', () => {
  const boosted = normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: 2, groups: { warrior: { effective_level: 8 } } })
  assert.equal(group(boosted, 'warrior').inputs.effectiveLevel.value, 8, 'An absolute group level takes precedence')
  for (const g of boosted.groups.filter(g => g.id !== 'warrior')) assert.equal(g.inputs.effectiveLevel.value, 9)
  assert.equal(group(boosted, 'reaver').eligible, false)
  assert.equal(group(boosted, 'frost-wraith').eligible, true)
  const unlocked = normalizeMinionPlanning(journal, research, { effective_level: 9, gem_level_bonus: 1 })
  assert.equal(group(unlocked, 'reaver').eligible, true)
  assert.equal(group(unlocked, 'reaver').inputs.effectiveLevel.value, 10)
  const outside = normalizeMinionPlanning(journal, research, { effective_level: 9, gem_level_bonus: 32 })
  assert.ok(group(outside, 'reaver').missing.includes('supported effective level 1–40'))
  assert.equal(group(outside, 'reaver').eligible, false)
  assert.equal(group(normalizeMinionPlanning(journal, research, { gem_level_bonus: 2 }), 'frost-mage').inputs.effectiveLevel.value, 9)
  for (const value of [-1, .5, null, NaN, Infinity, '2', false, Number.MAX_SAFE_INTEGER]) assert.throws(() => normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: value }))
  assert.throws(() => normalizeMinionPlanning(journal, research, { gem_level_bonus: 2, groups: { warrior: { effective_level: null } } }))
})

test('Warrior follow mode resolves common level plus bonus without changing manual precedence or other settings', () => {
  const overrides = { effective_level: 7, gem_level_bonus: 2, warrior_follows_common_level: true, groups: { warrior: { effective_level: 8, presence: { present: .5 }, base_spirit: [3, 3] } } }
  const before = structuredClone(overrides)
  const snapshot = normalizeMinionPlanning(journal, research, overrides)
  const warrior = group(snapshot, 'warrior')
  assert.equal(warrior.inputs.effectiveLevel.value, 9)
  assert.match(warrior.inputs.effectiveLevel.source, /follows common gem level \+ bonus/)
  assert.equal(warrior.freeCount, 2)
  assert.equal(warrior.inputs.presence.value.present, .5)
  assert.deepEqual(warrior.inputs.baseSpirit.value, [3, 3])
  assert.equal(group(snapshot, 'reaver').eligible, false, 'Following combat level does not unlock skills')
  assert.equal(group(normalizeMinionPlanning(journal, research, { ...overrides, warrior_follows_common_level: false }), 'warrior').inputs.effectiveLevel.value, 8)
  assert.equal(group(normalizeMinionPlanning(journal, research, { warrior_follows_common_level: true, groups: overrides.groups }), 'warrior').inputs.effectiveLevel.value, 7)
  const outside = group(normalizeMinionPlanning(journal, research, { ...overrides, effective_level: 20, gem_level_bonus: 21 }), 'warrior')
  assert.equal(outside.inputs.effectiveLevel.value, 41)
  assert.ok(outside.missing.includes('supported effective level 1–40'))
  for (const value of [null, 0, 1, 'true', {}, []]) assert.throws(() => normalizeMinionPlanning(journal, research, { warrior_follows_common_level: value }), /follow common level/)
  assert.throws(() => normalizeMinionPlanning(journal, research, { ...overrides, groups: { warrior: { effective_level: null } } }), /warrior effective level/)
  assert.deepEqual(overrides, before)
})

test('Warrior sceptre level adds + Minion skill levels while preserving legacy final Warrior overrides', () => {
  const withBonus1 = normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: 1, warrior_follows_common_level: false, warrior_sceptre_level: 2 })
  const w1 = group(withBonus1, 'warrior')
  assert.equal(w1.inputs.effectiveLevel.value, 3, 'Sceptre level 2 + 1 bonus scores Skeletal Warriors at Lv 3')
  assert.equal(w1.inputs.effectiveLevel.source, 'planning override: sceptre Warrior level 2 + 1 bonus')
  assert.equal(w1.eligible, true)

  const withBonus2 = normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: 2, warrior_follows_common_level: false, warrior_sceptre_level: 2 })
  const w2 = group(withBonus2, 'warrior')
  assert.equal(w2.inputs.effectiveLevel.value, 4, 'Raising + Minion skill levels to +2 updates Warrior to Lv 4')
  assert.equal(w2.inputs.effectiveLevel.source, 'planning override: sceptre Warrior level 2 + 2 bonus')

  const noBonus = normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: 0, warrior_follows_common_level: false, warrior_sceptre_level: 2 })
  const w0 = group(noBonus, 'warrior')
  assert.equal(w0.inputs.effectiveLevel.value, 2)
  assert.equal(w0.inputs.effectiveLevel.source, 'planning override: sceptre Warrior level 2')

  // Follow mode overrides warrior_sceptre_level.
  const following = normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: 2, warrior_follows_common_level: true, warrior_sceptre_level: 2 })
  assert.equal(group(following, 'warrior').inputs.effectiveLevel.value, 9)
  assert.match(group(following, 'warrior').inputs.effectiveLevel.source, /follows common gem level \+ bonus/)

  // When both warrior_sceptre_level and legacy groups.warrior.effective_level are supplied with follow off, warrior_sceptre_level takes precedence.
  const dual = normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: 1, warrior_follows_common_level: false, warrior_sceptre_level: 2, groups: { warrior: { effective_level: 9 } } })
  assert.equal(group(dual, 'warrior').inputs.effectiveLevel.value, 3)
  assert.equal(group(dual, 'warrior').inputs.effectiveLevel.source, 'planning override: sceptre Warrior level 2 + 1 bonus')
  assert.throws(() => normalizeMinionPlanning(journal, research, { warrior_follows_common_level: false, warrior_sceptre_level: 2, groups: { warrior: { effective_level: null } } }), /warrior effective level/)

  // Legacy files without warrior_sceptre_level treat groups.warrior.effective_level as FINAL (never add gem_level_bonus).
  const legacy3 = normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: 1, warrior_follows_common_level: false, groups: { warrior: { effective_level: 3 } } })
  assert.equal(group(legacy3, 'warrior').inputs.effectiveLevel.value, 3, 'Legacy final Warrior Lv 3 with +1 bonus stays Lv 3')
  const legacyEdge = normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: 2, warrior_follows_common_level: false, groups: { warrior: { effective_level: 1 } } })
  assert.equal(group(legacyEdge, 'warrior').inputs.effectiveLevel.value, 1, 'Legacy final Warrior Lv 1 with +2 bonus stays Lv 1')

  // Sceptre + bonus up to 40 is supported; above 40 retains unsupported-level diagnostic.
  const boosted26 = group(normalizeMinionPlanning(journal, research, { effective_level: 20, gem_level_bonus: 6, warrior_follows_common_level: false, warrior_sceptre_level: 20 }), 'warrior')
  assert.equal(boosted26.inputs.effectiveLevel.value, 26)
  assert.equal(boosted26.eligible, true)
  const above40 = group(normalizeMinionPlanning(journal, research, { effective_level: 7, gem_level_bonus: 21, warrior_follows_common_level: false, warrior_sceptre_level: 20 }), 'warrior')
  assert.equal(above40.inputs.effectiveLevel.value, 41)
  assert.ok(above40.missing.includes('supported effective level 1–40'))

  for (const value of [0, -1, 1.5, 21, null, NaN, Infinity, '2', false]) {
    assert.throws(() => normalizeMinionPlanning(journal, research, { warrior_sceptre_level: value }), /Invalid Warrior sceptre level/)
  }
  assert.throws(() => normalizeMinionPlanning(journal, research, { warrior_sceptre_level: 20, gem_level_bonus: Number.MAX_SAFE_INTEGER }), /Invalid Warrior sceptre combat level/)
})

test('1.0.0 Infernal Hound non-Companion status and opt-in Loyal Pack validation', () => {
  const base = normalizeMinionPlanning(journal, research, { effective_level: 10, groups: { hound: { summoned: true } } })
  const hound = group(base, 'hound')
  assert.equal(hound.skill.tags.includes('companion'), false, '1.0.0 L736 removes Companion tag from Infernal Hound')
  assert.deepEqual(research.planning_catalog.supports.find(s => s.name === 'Loyalty').compatible_groups, ['wolf-pack', 'rhoa-companion'])
  assert.equal(base.resources.loyalPack, false)
  assert.equal(hound.actorsPerCount, 1)
  assert.deepEqual(hound.inputs.baseSpirit.value, [0, 0])
  const pack = normalizeMinionPlanning(journal, research, { effective_level: 10, loyal_pack: true, groups: { hound: { summoned: true } } })
  assert.equal(pack.resources.loyalPack, true)
  assert.equal(group(pack, 'hound').actorsPerCount, 3, 'Loyal Pack grants 2 additional Infernal Hounds (3 total)')
  assert.equal(group(pack, 'hound').skill.max_count, 1)
  assert.deepEqual(group(pack, 'hound').inputs.baseSpirit.value, [0, 0])
  for (const value of [null, 0, 1, 'true', {}, []]) {
    assert.throws(() => normalizeMinionPlanning(journal, research, { loyal_pack: value }), /Loyal Pack must be a boolean/)
  }
})

test('planning uses Spirit and modeled inputs without personal inventory or a historical baseline', () => {
  const b = structuredClone(journal), before = structuredClone({ b, research })
  const expected = normalizeMinionPlanning(b, research, { effective_level: 10 })
  assert.equal(expected.resources.spirit.value, 342)
  assert.equal(expected.resources.reservationModifiers[0].percent, 22)
  assert.ok(expected.groups.every(g => g.inputs.supportSockets.value === 4))
  assert.equal(group(expected, 'frost-mage').inputs.baseSpirit.value[0], 43)
  assert.equal(group(expected, 'warrior').inputs.baseSpirit.value[0], 22)
  assert.equal(group(expected, 'arsonist').inputs.baseSpirit.value[0], 42)
  assert.equal(group(expected, 'warrior').freeCount, 2)
  assert.equal(group(expected, 'hound').eligible, true, 'Model inputs are complete; search still needs explicit Hound presence')
  assert.equal(group(expected, 'reaver').eligible, true)
  assert.deepEqual(group(expected, 'reaver').inputs.baseSpirit.value, [33, 33])
  assert.equal('inventory' in expected, false)
  assert.deepEqual({ b, research }, before)
  b.skills.uncut_skill_gems = b.skills.uncut_support_gems = []
  b.skills.bind_spectre.available_gems = 0
  b.current_minions.warrior_supports = ['Unmodeled historical support']
  b.current_minions.skeletal_frost_mages.supports = []
  b.selected_minion_setup = { army_id: 'does-not-exist', full_supports_assumed: false }
  assert.deepEqual(normalizeMinionPlanning(b, research, { effective_level: 10 }), expected)
})

test('common levels, per-group exceptions and printed Warrior grants keep four slots and sourced costs', () => {
  const b = structuredClone(journal)
  b.equipment.sceptre.granted_skill = 'Level 18 Skeletal Warrior Minion'
  const snapshot = normalizeMinionPlanning(b, research, { effective_level: 10, groups: { 'frost-mage': { effective_level: 9 } } })
  assert.equal(group(snapshot, 'frost-mage').inputs.effectiveLevel.value, 9)
  assert.equal(group(snapshot, 'warrior').inputs.effectiveLevel.value, 10)
  assert.equal(group(snapshot, 'warrior').eligible, true)
  assert.equal(group(snapshot, 'warrior').freeCount, 2)
  b.equipment.sceptre.granted_skill = 'Level 10 Discipline'
  assert.equal(group(normalizeMinionPlanning(b, research, { effective_level: 10 }), 'warrior').freeCount, 0)
  assert.ok(group(normalizeMinionPlanning(b, research, { effective_level: 20, gem_level_bonus: 21 }), 'warrior').missing.includes('supported effective level 1–40'))
  assert.throws(() => normalizeMinionPlanning(b, research, { effective_level: 21 }), /Invalid assumed shared effective level/)
  assert.ok(snapshot.groups.every(g => g.inputs.supportSockets.value === 4))
})

test('species use independent levels and a shared type; quality defaults to 0 for every minion', () => {
  assert.equal(defaultGemQuality, 0)
  const original = normalizeMinionPlanning(journal, research)
  const frost = group(original, 'frost-wraith'), lightning = group(original, 'lightning-wraith')
  assert.equal(frost.revivingType, lightning.revivingType)
  assert.notEqual(frost.id, lightning.id)
  assert.ok(original.groups.every(g => g.inputs.quality.value === 0 && g.inputs.quality.kind === 'assumed'))
  const changed = normalizeMinionPlanning(journal, research, { quality: 20, groups: { hound: { summoned: true }, 'frost-wraith': { effective_level: 9, quality: 15 } } })
  assert.equal(group(changed, 'frost-wraith').inputs.effectiveLevel.value, 9)
  assert.equal(group(changed, 'frost-wraith').inputs.quality.value, 20)
  assert.ok(changed.groups.every(g => g.inputs.quality.value === 20), 'Legacy group quality cannot override common quality')
  assert.ok(normalizeMinionPlanning(journal, research, { quality: 0, groups: { 'frost-wraith': { quality: 15 } } }).groups.every(g => g.inputs.quality.value === 0), 'Legacy group quality cannot override explicit zero quality')
  assert.equal(group(changed, 'hound').inputs.summoned.value, true)
  assert.equal(group(changed, 'hound').eligible, false, 'Presence cannot fill missing level')
  assert.equal(group(original, 'hound').inputs.summoned.value, journal.skills.infernal_hound.summoned ?? null)
})

test('Reaver and Hound need supplied model inputs; Hound unlock and presence remain separate', () => {
  const original = normalizeMinionPlanning(journal, research)
  assert.ok(group(original, 'reaver').missing.includes('effective level'))
  assert.equal(group(original, 'hound').inputs.quality.value, 0)
  const overrides = { effective_level: 10, groups: { hound: { summoned: true } } }
  const complete = normalizeMinionPlanning(journal, research, overrides)
  assert.equal(group(complete, 'hound').eligible, true)
  assert.equal(group(complete, 'hound').inputs.quality.kind, 'assumed')
  assert.deepEqual(group(complete, 'hound').inputs.baseSpirit.value, [0, 0])
  assert.equal(group(complete, 'hound').skill.max_count, 1)
  assert.equal(group(complete, 'reaver').inputs.quality.kind, 'assumed')
  const b = structuredClone(journal)
  b.skills.infernal_hound.unlocked = false
  assert.ok(group(normalizeMinionPlanning(b, research, { effective_level: 10 }), 'hound').missing.includes('ascendancy grant'))
  assert.ok(group(normalizeMinionPlanning(b, research, overrides), 'hound').missing.includes('ascendancy grant'), 'summoned: true alone does not bypass a journal with unlocked: false')
  assert.equal(group(normalizeMinionPlanning(b, research, overrides), 'hound').eligible, false)
  assert.equal(group(normalizeMinionPlanning(b, research, { effective_level: 10, groups: { hound: { unlocked: true, summoned: true } } }), 'hound').eligible, true, 'Explicit hound unlocked: true grants Infernal Hound')
  assert.equal(group(normalizeMinionPlanning(b, research, { effective_level: 10, groups: { hound: { unlocked: true, summoned: false } } }), 'hound').eligible, true, 'Explicit unlocked: true keeps availability separate from summoned: false')
  assert.equal(group(normalizeMinionPlanning(b, research, { effective_level: 10, ascendancy: { class: 'infernalist' }, groups: { hound: { summoned: true } } }), 'hound').eligible, true, 'Infernalist ascendancy grants Infernal Hound')
  assert.throws(() => normalizeMinionPlanning(b, research, { effective_level: 10, groups: { hound: { unlocked: 'yes' } } }), /Invalid hound unlocked override/)
  assert.deepEqual(group(normalizeMinionPlanning(journal, research, { ...overrides, effective_level: 20, gem_level_bonus: 21 }), 'hound').missing, ['supported effective level 1–40'])
})

test('quality defaults are planning assumptions; unknown Spirit stays distinct from zero', () => {
  const b = structuredClone(journal)
  b.character.spirit = null
  b.current_minions.skeletal_frost_mages.quality = null
  const missing = normalizeMinionPlanning(b, research)
  assert.equal(missing.resources.spirit.value, null)
  assert.equal(group(missing, 'frost-mage').inputs.quality.value, 0)
  assert.equal(group(missing, 'frost-mage').inputs.quality.kind, 'assumed')
  assert.equal(b.current_minions.skeletal_frost_mages.quality, null, 'Planning quality does not invent an observation')
  const complete = normalizeMinionPlanning(b, research, { spirit: 0, quality: 0 })
  assert.equal(complete.resources.spirit.value, 0)
  assert.equal(group(complete, 'frost-mage').eligible, true)
  const legacy = { purchases: { Muster: 2 }, groups: { 'frost-mage': { base_level: 9 } } }
  assert.deepEqual(normalizeMinionPlanning(journal, research, legacy), normalizeMinionPlanning(journal, research))
  const emptyAttrs = normalizeMinionPlanning(journal, research, { attributes: {} })
  assert.deepEqual(emptyAttrs, normalizeMinionPlanning(journal, research))
  const withAttrs = normalizeMinionPlanning(journal, research, { attributes: { strength: 5, intelligence: 15 } })
  assert.deepEqual(withAttrs.resources.attributeLimits, [5, null, 15])
  assert.equal(journalDamageAssumptions(b, research.damage_assumptions).frost_mage_quality, 0)
})

test('catalog and active planning inputs reject malformed identities, costs, coverage and controls', () => {
  for (const value of [-1, 0.1, 25.5, null, NaN, Infinity, -Infinity, '22', false]) assert.throws(() => normalizeMinionPlanning(journal, research, { bones_of_ullr_efficiency_percent: value }), /Bones of Ullr efficiency must be a nonnegative whole number/)
  const badJournal = structuredClone(journal)
  badJournal.reservation.bones_of_ullr_efficiency_percent = 25.5
  assert.throws(() => normalizeMinionPlanning(badJournal, research), /Invalid observed Ullr efficiency/)
  for (const change of [
    c => c.version = 2,
    c => c.source.commit = 'a'.repeat(40),
    c => c.skills.push(c.skills[0]),
    c => c.skills[0].reservation.costs = [-1],
    c => delete c.skills[0].reservation.costs[0],
    c => c.skills[0].coverage.damage = 'invented',
    c => c.supports[0].compatible_groups = ['missing'],
    c => c.supports[0].aliases = [c.supports[1].name],
    c => c.supports[0].tier = 6,
  ]) {
    const catalog = structuredClone(research.planning_catalog); change(catalog)
    assert.throws(() => validatePlanningCatalog(catalog))
  }
  for (const overrides of [null, [], { spirit: -1 }, { spirit: NaN }, { support_sockets: 1 }, { support_sockets: 6 }, { support_sockets: 2.5 }, { support_sockets: NaN }, { effective_level: 0 }, { effective_level: null }, { quality: -1 }, { quality: null }, { quality: NaN }, { quality: 1.5 }, { groups: null }, { groups: { missing: {} } }, { groups: { hound: { summoned: 'yes' } } }, { groups: { warrior: { base_spirit: [25, 23] } } }, { groups: { 'frost-mage': { quality: -1 } } }, { socket_count: 4 }, { groups: { warrior: { support_sockets: 1 } } }, { groups: { warrior: { support_sockets: 6 } } }, { groups: { warrior: { required_supports: ['Maim'] } } }]) assert.throws(() => normalizeMinionPlanning(journal, research, overrides))
})

test('Physical supports retain pinned tiers, families and compatibility without inventory gates', () => {
  const catalog = research.planning_catalog
  validatePlanningCatalog(catalog)
  for (const [name, tier, family, compatible] of [
    ['Heavy Swing', 4, 'HeavySwing', ['warrior', 'reaver', 'brute', 'hound', 'wolf-pack', 'rhoa-companion', 'ravenous-swarm', 'gargantuan-wasp', 'plague-harvester', 'faridun-impaler', 'forgotten-stag']],
    // Skeletal Cleric has no Damage/Attack skill type, so neither support is legal there.
    ['Heft', 5, 'Heft', catalog.skills.map(s => s.id).filter(id => id !== 'cleric')],
    ['Brutality I', 1, 'Brutality', catalog.skills.map(s => s.id).filter(id => id !== 'cleric')],
  ]) {
    const support = catalog.supports.find(s => s.name === name)
    assert.equal(support.tier, tier)
    assert.equal(support.family, family)
    assert.deepEqual([...support.compatible_groups].sort(), [...compatible].sort())
    assert.equal(support.source, 'sup_str')
  }
})


test('presence defaults are unmeasured and explicit fractions retain owned evidence through files', () => {
  const original = normalizeMinionPlanning(journal, research)
  assert.ok(original.groups.every(g => g.inputs.presence.kind === 'assumed' && g.inputs.presence.evidence.confidence === 'low'))
  assert.deepEqual(group(original, 'warrior').inputs.presence.value, { present: 1, acting: 1 })
  const evidence = { source: 'User encounter trace', patch: 'fixture patch', confidence: 'medium', note: 'Explicitly assumed test fractions; no measured game claim.' }
  const overrides = { combat: { uptime_basis: 'encounter' }, groups: { warrior: { presence: { present: .75, acting: .5, evidence } }, hound: { presence: { present: 0 } } } }
  const snapshot = normalizeMinionPlanning(journal, research, overrides)
  assert.deepEqual(group(snapshot, 'warrior').inputs.presence.evidence, evidence)
  assert.deepEqual(group(snapshot, 'hound').inputs.presence.value, { present: 0, acting: 0 })
  assert.equal(group(snapshot, 'warrior').freeCount, 2)
  group(snapshot, 'warrior').inputs.presence.evidence.note = 'edited output'
  assert.equal(evidence.note, 'Explicitly assumed test fractions; no measured game claim.')
  for (const presence of [null, [], { present: NaN }, { acting: Infinity }, { present: null }, { acting: null }, { present: .1, acting: .2 }, { evidence: null }, { evidence: { ...evidence, confidence: 'verified' } }, { evidence: { ...evidence, extra: true } }, { alive: .5 }]) assert.throws(() => normalizeMinionPlanning(journal, research, { groups: { warrior: { presence } } }))
  for (const uptime_basis of [null, '', 1, 'measured']) assert.throws(() => normalizeMinionPlanning(journal, research, { combat: { uptime_basis } }), /combat override/)
})

test('defaultPublicJournal provides neutral defaults without personal journal state', () => {
  const fresh = createDefaultPlanningJournal()
  assert.deepEqual(fresh, defaultPublicJournal)
  assert.notEqual(fresh, defaultPublicJournal)
  assert.equal(defaultPublicJournal.character.spirit, 100)
  assert.equal(defaultPublicJournal.reservation.bones_of_ullr_efficiency_percent, 0)
  assert.equal(defaultPublicJournal.equipment.sceptre.granted_skill, 'Level 7 Skeletal Warrior Minion')
  assert.equal(defaultPublicJournal.current_minions.free_warriors_from_sceptre, 0)
  assert.equal(defaultPublicJournal.current_minions.warrior_effective_level, null)
  assert.deepEqual(defaultPublicJournal.current_minions.skeletal_frost_mages, {})
  assert.equal(defaultPublicJournal.skills.bind_spectre.unlocked, true)
  assert.deepEqual(defaultPublicJournal.skills.infernal_hound, { unlocked: false, summoned: false })
  assert.equal(defaultPublicJournal.skills.skeletal_reaver.unlocked, true)
  assert.deepEqual(Object.keys(defaultPublicJournal.character), ['spirit'], 'Default journal carries no character identity')
  assert.doesNotMatch(JSON.stringify(defaultPublicJournal), /build\.yml|progression\.yml|league|ascendancy/i)

  const snapshot = normalizeMinionPlanning(defaultPublicJournal, research, { effective_level: 7 })
  assert.equal(snapshot.resources.spirit.value, 100)
  assert.equal(snapshot.resources.reservationModifiers[0].percent, 0)
  assert.equal(snapshot.resources.freeWarriorsFromSceptre.value, 0)
  assert.equal(snapshot.resources.freeWarriorsFromSceptre.kind, 'observed')
  assert.equal(group(snapshot, 'warrior').eligible, true)
  assert.equal(group(snapshot, 'warrior').freeCount, 0)
  assert.equal(group(snapshot, 'hound').eligible, false)
  assert.ok(group(snapshot, 'hound').missing.includes('ascendancy grant'))
  assert.equal(group(snapshot, 'hound').inputs.summoned.value, false)
  assert.ok(snapshot.groups.every(g => g.inputs.quality.value === 0))
  const withInfernalist = normalizeMinionPlanning(defaultPublicJournal, research, { effective_level: 7, ascendancy: { class: 'infernalist' } })
  assert.equal(group(withInfernalist, 'hound').eligible, true)
  assert.equal(group(withInfernalist, 'hound').inputs.summoned.value, false)
  const withSummonedOnly = normalizeMinionPlanning(defaultPublicJournal, research, { effective_level: 7, groups: { hound: { summoned: true } } })
  assert.equal(group(withSummonedOnly, 'hound').eligible, false, 'summoned: true alone does not unlock Hound without unlocked: true or Infernalist')
  const withHound = normalizeMinionPlanning(defaultPublicJournal, research, { effective_level: 7, groups: { hound: { unlocked: true, summoned: true } } })
  assert.equal(group(withHound, 'hound').eligible, true)
  assert.equal(group(withHound, 'hound').inputs.summoned.value, true)
})

test('free_warriors_from_sceptre override is validated, normalized into warrior.freeCount and exposed in resources', () => {
  const rattling = normalizeMinionPlanning(defaultPublicJournal, research, { effective_level: 7, free_warriors_from_sceptre: 2 })
  assert.equal(group(rattling, 'warrior').freeCount, 2)
  assert.equal(rattling.resources.freeWarriorsFromSceptre.value, 2)
  assert.equal(rattling.resources.freeWarriorsFromSceptre.kind, 'assumed')
  assert.equal(group(rattling, 'frost-mage').freeCount, 0)

  const cleared = normalizeMinionPlanning(journal, research, { effective_level: 7, free_warriors_from_sceptre: 0 })
  assert.equal(group(cleared, 'warrior').freeCount, 0)
  assert.equal(cleared.resources.freeWarriorsFromSceptre.value, 0)
  assert.equal(cleared.resources.freeWarriorsFromSceptre.kind, 'assumed')

  const fallback = normalizeMinionPlanning(journal, research, { effective_level: 7 })
  assert.equal(group(fallback, 'warrior').freeCount, 2)
  assert.equal(fallback.resources.freeWarriorsFromSceptre.value, 2)
  assert.equal(fallback.resources.freeWarriorsFromSceptre.kind, 'observed')

  const noGrant = createDefaultPlanningJournal()
  noGrant.equipment.sceptre.granted_skill = 'Level 10 Discipline'
  const withoutGrant = normalizeMinionPlanning(noGrant, research, { effective_level: 7, free_warriors_from_sceptre: 2 })
  assert.equal(group(withoutGrant, 'warrior').grantAvailable, false)
  assert.equal(group(withoutGrant, 'warrior').freeCount, 0)
  assert.equal(withoutGrant.resources.freeWarriorsFromSceptre.value, 2)

  assert.equal(group(normalizeMinionPlanning(defaultPublicJournal, research, { effective_level: 7, free_warriors_from_sceptre: 255 }), 'warrior').freeCount, 255)
  for (const value of [-1, 1.5, null, NaN, Infinity, -Infinity, '2', false, 256, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => normalizeMinionPlanning(defaultPublicJournal, research, { free_warriors_from_sceptre: value }), /free Warriors from sceptre/)
  }
  const overLimitJournal = createDefaultPlanningJournal()
  overLimitJournal.current_minions.free_warriors_from_sceptre = 256
  assert.throws(() => normalizeMinionPlanning(overLimitJournal, research, { effective_level: 7 }), /Invalid free Warrior count/)
})

test('defaultPublicJournal is deeply frozen while createDefaultPlanningJournal returns fresh mutable copies', () => {
  assert.equal(Object.isFrozen(defaultPublicJournal), true)
  assert.equal(Object.isFrozen(defaultPublicJournal.character), true)
  assert.equal(Object.isFrozen(defaultPublicJournal.current_minions), true)
  assert.equal(Object.isFrozen(defaultPublicJournal.equipment.sceptre), true)
  assert.equal(Object.isFrozen(defaultPublicJournal.skills.infernal_hound), true)
  assert.throws(() => { defaultPublicJournal.character.spirit = 500 }, TypeError)
  assert.throws(() => { defaultPublicJournal.current_minions.free_warriors_from_sceptre = 2 }, TypeError)
  assert.throws(() => { defaultPublicJournal.equipment.sceptre.granted_skill = 'Level 10 Discipline' }, TypeError)
  assert.throws(() => { defaultPublicJournal.skills.infernal_hound.summoned = true }, TypeError)

  const copyA = createDefaultPlanningJournal()
  const copyB = createDefaultPlanningJournal()
  copyA.character.spirit = 250
  copyA.current_minions.free_warriors_from_sceptre = 2
  assert.equal(copyB.character.spirit, 100)
  assert.equal(copyB.current_minions.free_warriors_from_sceptre, 0)
  assert.equal(defaultPublicJournal.character.spirit, 100)
})
