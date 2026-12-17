import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultBudget, publicDefaultInputs, shareVersion, supportToken } from './src/share-url.ts'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { defaultPublicJournal, normalizeMinionPlanning, reservationEfficiency } from './src/minion-planning.ts'

const research = loadResolvedMinionCatalog()
const base = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }
const state = (overrides, extra = {}) => ({ ...base, ...extra, overrides })
const roundTrip = (shared) => {
  const query = encodeShareUrl(shared, research)
  const decoded = decodeShareUrl(query, research)
  assert.equal(decoded.error, undefined, `${query} decodes without error`)
  assert.equal(decoded.hasParams, true)
  assert.deepEqual(decoded.state, { ...shared, overrides: canonicalShareOverrides(shared.overrides) }, `${query} round-trips`)
  assert.equal(encodeShareUrl(decoded.state, research), query, 'Re-encoding a decoded link reproduces the same query')
  return query
}

test('default inputs and view options encode to a clean empty query', () => {
  assert.equal(shareVersion, '4')
  assert.equal(publicDefaultBudget.free_warriors_from_sceptre, 2)
  assert.equal(encodeShareUrl(state(publicDefaultInputs)), '')
  assert.equal(encodeShareUrl(state(publicDefaultInputs), research, { explicitDefault: true }), '?v=4', 'Explicit default share link carries ?v=4 so reopening overrides recipient saved inputs')
  const explicitDefault = decodeShareUrl('?v=4', research)
  assert.equal(explicitDefault.hasParams, true)
  assert.equal(explicitDefault.error, undefined)
  assert.deepEqual(explicitDefault.state.overrides, canonicalShareOverrides(publicDefaultInputs))
  assert.equal(encodeShareUrl(state({ warrior_follows_common_level: true })), '', 'Sparse overrides fall back to the public defaults')
  assert.equal(encodeShareUrl(state({})), '?v=4&wfollow=0', 'An omitted follow setting keeps the calculator meaning of a manual Warrior level')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, quality: 0, support_sockets: 4, require_full_supports: false, combat: { pack_radius_metres: undefined }, target: {}, reservation_efficiency: { passives: [], custom: [] } })), '', 'Neutral and empty values stay out of the URL')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, free_warriors_from_sceptre: 0 })), '?v=4&fw=0', 'Opting out of Rattling Sceptre explicitly encodes fw=0 in v=4')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, groups: { ...publicDefaultInputs.groups, hound: { unlocked: true, summoned: true } } })), '?v=4&on=hound', 'Enabling Infernal Hound explicitly encodes on=hound in v=4')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, ascendancy: { class: 'infernalist' }, groups: { ...publicDefaultInputs.groups, hound: { summoned: true } } })), '?v=4&asc=inf&on=hound', 'Infernalist + Hound encodes cleanly without redundant unlocked flag')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, require_full_supports: true })), '?v=4&full=1', 'Explicit require_full_supports=true encodes as full=1 and round-trips')
  const legacyPartial = decodeShareUrl('?v=1&spirit=250&full=0', research)
  assert.equal(legacyPartial.error, undefined)
  assert.equal(legacyPartial.state.overrides.spirit, 250)
  assert.equal(legacyPartial.state.overrides.free_warriors_from_sceptre, 2, 'Legacy v=1 link without fw keeps fw=2 default')
  assert.equal(legacyPartial.state.overrides.require_full_supports, undefined, 'Legacy full=0 decodes cleanly to neutral partial mode')
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, legacyPartial.state.overrides).resources.requireFullSupports, false)
})

test('common inputs round-trip through short readable parameters', () => {
  const query = roundTrip(state({ ...publicDefaultInputs, spirit: 250, free_warriors_from_sceptre: 0, effective_level: 12, gem_level_bonus: 2, quality: 20, support_sockets: 3, max_support_gems: 9, require_full_supports: true, loyal_pack: true, bones_of_ullr_efficiency_percent: 22, groups: { hound: { unlocked: true, summoned: true }, warrior: { effective_level: 14 } } }, { metric: 'singleTarget', case: 'conservative', includeSupportVariants: true }))
  assert.equal(query, '?v=4&spirit=250&fw=0&lvl=12&bonus=2&qual=20&sock=3&maxsup=9&full=1&loyal=1&ullr=22&on=hound&metric=singleTarget&case=conservative&variants=1')
  for (const sockets of [2, 3, 5]) roundTrip(state({ ...publicDefaultInputs, support_sockets: sockets }))
  assert.equal(roundTrip(state({ ...publicDefaultInputs, warrior_follows_common_level: false, groups: { warrior: { effective_level: 11 } } })), '?v=4&wfollow=0&wlvl=11')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, warrior_follows_common_level: false })), '?v=4&wfollow=0', 'A manual Warrior level equal to the common level is implied')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, warrior_follows_common_level: false, warrior_sceptre_level: 2, gem_level_bonus: 1 })), '?v=4&wfollow=0&wsceptre=2', 'Warrior sceptre level encodes as wfollow=0&wsceptre=N without wlvl')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, warrior_follows_common_level: false, warrior_sceptre_level: 7 })), '?v=4&wfollow=0&wsceptre=7', 'Explicit sceptre level equal to default common level still encodes wsceptre')
  const sceptreDecoded = decodeShareUrl('?v=1&wfollow=0&wsceptre=2&bonus=1', research)
  assert.equal(sceptreDecoded.error, undefined)
  assert.equal(sceptreDecoded.state.overrides.warrior_sceptre_level, 2)
  assert.equal(sceptreDecoded.state.overrides.groups?.warrior?.effective_level, undefined)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, sceptreDecoded.state.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 3, 'wsceptre=2&bonus=1 scores Warriors at Lv 3')
  const legacyWlvlBonus = decodeShareUrl('?v=1&wfollow=0&wlvl=3&bonus=1', research)
  assert.equal(legacyWlvlBonus.error, undefined)
  assert.equal(legacyWlvlBonus.state.overrides.warrior_sceptre_level, undefined)
  assert.equal(legacyWlvlBonus.state.overrides.groups?.warrior?.effective_level, 3)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, legacyWlvlBonus.state.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 3, 'Legacy wfollow=0&wlvl=3&bonus=1 still scores Warriors at Lv 3')
  const legacyWlvlEdge = decodeShareUrl('?v=1&wfollow=0&wlvl=1&bonus=2', research)
  assert.equal(legacyWlvlEdge.error, undefined)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, legacyWlvlEdge.state.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 1, 'Legacy wfollow=0&wlvl=1&bonus=2 still scores Warriors at Lv 1')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 1: 1, 2: 1 } })), '?v=4&supinv=1:1,2:1', 'Support gems by level encodes as supinv and round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 1: 'unlimited', 2: 1 } })), '?v=4&supinv=1:inf,2:1', 'Unlimited support gems by level encodes as inf and round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 2: 'unlimited' } })), '?v=4&supinv=2:inf', 'Single unlimited level round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 1: 'unlimited', 2: 'unlimited', 3: 'unlimited', 4: 'unlimited', 5: 'unlimited' } })), '?v=4&supinv=1:inf,2:inf,3:inf,4:inf,5:inf', 'All-unlimited support gems by level round-trips')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, max_support_gems: 5, support_gems_by_level: { 1: 'unlimited', 2: 0 } })), '?v=4&supinv=1:inf', 'Unlimited inventory replaces max_support_gems and drops zero tiers')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 1: 0 } })), '?v=4&supinv=1:0', 'Explicit zero inventory round-trips')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, max_support_gems: 5, support_gems_by_level: { 1: 1, 2: 1, 3: 0 } })), '?v=4&supinv=1:1,2:1', 'Inventory replaces max_support_gems and drops zero tiers when positive tiers exist')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, support_gems_by_level: {} })), '', 'Empty inventory stays out of the URL')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, skill_gems_by_level: { 1: 1, 2: 1, 3: 1 } })), '?v=4&skinv=1x1,2x1,3x1', 'Skill gems by level encodes as skinv and round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, skill_gems_by_level: { 6: 'unlimited', 10: 1 } })), '?v=4&skinv=6xinf,10x1', 'Unlimited skill gems by level encodes as inf and round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, skill_gems_by_level: { 20: 'unlimited' } })), '?v=4&skinv=20xinf', 'Single unlimited skill level round-trips')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, skill_gems_by_level: { 1: 0, 6: 'unlimited', 10: 1 } })), '?v=4&skinv=6xinf,10x1', 'Unlimited skill inventory drops zero levels')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, skill_gems_by_level: { 1: 0 } })), '?v=4&skinv=1x0', 'Explicit zero skill gem inventory round-trips')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, skill_gems_by_level: { 1: 0, 2: 0 } })), '?v=4&skinv=1x0', 'Multi-level all-zero skill gem inventory canonicalizes to 1x0')
  assert.deepEqual(decodeShareUrl('?v=1&skinv=1x0,2x0', research).state.overrides.skill_gems_by_level, { 1: 0 })
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, skill_gems_by_level: {} })), '', 'Empty skill gem inventory stays out of the URL')
  roundTrip(state(publicDefaultInputs, { metric: 'multipleMobs' }))
  for (const selected of ['reducedUptime', 'rangedDowntime', 'equalUptime']) roundTrip(state(publicDefaultInputs, { case: selected }))
})

test('advanced overrides round-trip losslessly', () => {
  const advanced = {
    ...publicDefaultInputs, effective_level: 13,
    reservation_efficiency: { passives: [10315, 33240], custom: [{ id: 'custom-2', name: 'Jewel: 5% (minions), "rare" & more', percent: -5.25, scope: 'group', group: 'sniper' }, { id: 'custom-1', name: 'Ring', percent: 8, scope: 'undead', node_id: 123 }] },
    target: { level: 70, armour: 1500, cold_resistance: -25.5, fire_resistance: 40, lightning_resistance: 75, freeze_threshold: 9000, life: 250000 },
    combat: { uptime_basis: 'conditional', warrior_attack_uptime: 0.8, ranged_firing_uptime: 0.575, lightning_firing_uptime: 0.575, shock_uptime: 0.25, pack_targets: 7, pack_formation: 'spread', pack_radius_metres: 3.5, unknown_pack_coverage: 'all', pierce_followthrough: true, freeze_window: 4.5 },
    groups: {
      warrior: { effective_level: 13, summoned: false, support_sockets: 2 },
      'frost-mage': { presence: { present: 0.755, acting: 0.305 }, base_spirit: [20, 22] },
      'wolf-pack': { summoned: true }, sniper: { summoned: false, effective_level: 15 },
      'storm-mage': { presence: { present: 0.5, evidence: { source: 'Own log', patch: '1.0.0', confidence: 'low', note: 'Ten boss fights' } } },
    },
  }
  const query = roundTrip(state(advanced))
  assert.match(query, /&passives=10315,33240&on=wolf-pack&off=sniper,warrior&custom=/, 'Passive IDs and pool IDs are sorted and readable')
  assert.match(query, /&target=armour:1500,cold_resistance:-25.5,fire_resistance:40,freeze_threshold:9000,level:70,life:250000,lightning_resistance:75&/)
  assert.match(query, /&combat=freeze_window:4.5,lightning_firing_uptime:0.575,pack_formation:spread,/)
  assert.doesNotMatch(query, /[;()'!*\s]/, 'Unusual modifier names stay escaped in the query')
  const decoded = decodeShareUrl(query, research).state.overrides
  assert.deepEqual(decoded.reservation_efficiency.custom.map(row => row.id), ['custom-2', 'custom-1'], 'Custom rows keep their order')
  assert.equal(decoded.reservation_efficiency.custom[0].name, 'Jewel: 5% (minions), "rare" & more')
  // Legacy fields the search ignores are dropped, and dropping them leaves the query unchanged.
  assert.equal(encodeShareUrl(state({ ...advanced, purchases: {}, groups: { ...advanced.groups, sniper: { ...advanced.groups.sniper, quality: 9, base_level: 3 } } })), query)
  // Support attribute limits round-trip cleanly as attr=str:...,dex:...,int:...
  const withAttrs = roundTrip(state({ ...publicDefaultInputs, attributes: { strength: 10, dexterity: 0, intelligence: 25 } }))
  assert.match(withAttrs, /&attr=str:10,dex:0,int:25(?:&|$)/)
  const strOnly = roundTrip(state({ ...publicDefaultInputs, attributes: { strength: 4 } }))
  assert.match(strOnly, /&attr=str:4(?:&|$)/)
  const both = roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 1: 2, 2: 1 }, attributes: { strength: 5, intelligence: 15 } }))
  assert.match(both, /&supinv=1:2,2:1&attr=str:5,int:15(?:&|$)/)
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, attributes: {} })), '', 'Empty attributes object omits attr')
})

test('encoding is deterministic regardless of key or ID order', () => {
  const a = { ...publicDefaultInputs, spirit: 180, target: { level: 60, armour: 10 }, combat: { shock_uptime: 0.5, pack_targets: 3 }, reservation_efficiency: { passives: [10315, 33240] }, groups: { hound: { unlocked: true, summoned: true }, warrior: { effective_level: 7, summoned: false }, 'frost-mage': { presence: { acting: 0.5, present: 0.9 } } } }
  const b = { groups: { 'frost-mage': { presence: { present: 0.9, acting: 0.5 } }, warrior: { summoned: false, effective_level: 7 }, hound: { summoned: true, unlocked: true } }, reservation_efficiency: { passives: [33240, 10315] }, combat: { pack_targets: 3, shock_uptime: 0.5 }, target: { armour: 10, level: 60 }, spirit: 180, gem_level_bonus: 1, bones_of_ullr_efficiency_percent: 0, free_warriors_from_sceptre: 2, warrior_follows_common_level: true, effective_level: 7 }
  assert.equal(encodeShareUrl(state(a)), encodeShareUrl(state(b)))
})

test('links without Summoner of Exile parameters are ignored without an error', () => {
  for (const search of ['', '?', '?utm_source=reddit', '?utm_source=reddit&utm_medium=social', '?fbclid=abc']) assert.deepEqual(decodeShareUrl(search, research), { hasParams: false }, search)
  const tracked = decodeShareUrl('?utm_source=reddit&v=1&spirit=150', research)
  assert.equal(tracked.state.overrides.spirit, 150, 'Unrelated tracking parameters do not block a valid link')
})

test('existing Path of Summoner era share URLs continue decoding and normalizing cleanly', () => {
  const legacyUrl = new URL('https://path-of-summoner.vercel.app/?v=1&spirit=250&fw=0&lvl=12&bonus=2&qual=20&sock=3&maxsup=9&full=1&loyal=1&ullr=22&on=hound&metric=singleTarget&case=conservative&variants=1')
  const decoded = decodeShareUrl(legacyUrl.search, research)
  assert.equal(decoded.error, undefined)
  assert.equal(decoded.hasParams, true)
  assert.equal(decoded.state.overrides.spirit, 250)
  assert.equal(decoded.state.overrides.effective_level, 12)
  assert.equal(decoded.state.overrides.gem_level_bonus, 2)
  assert.equal(decoded.state.overrides.loyal_pack, true)
  assert.equal(decoded.state.metric, 'singleTarget')
  assert.equal(decoded.state.case, 'conservative')
  assert.equal(decoded.state.includeSupportVariants, true)
  const snapshot = normalizeMinionPlanning(defaultPublicJournal, research, decoded.state.overrides)
  assert.equal(snapshot.resources.spirit.value, 250)
})

test('malformed, truncated, out-of-range and unknown-version links fail with a plain notice', () => {
  const invalid = [
    '?spirit=150', '?v=5&spirit=150', '?v=abc', '?v=1&v=1', '?v=2&v=2', '?v=4&v=4', '?v=4&stage=invalid',
    '?v=1&spirit=', '?v=1&spirit=abc', '?v=1&spirit=-5', '?v=1&spirit=1.5', '?v=1&spirit=Infinity', '?v=1&spirit=1e400', '?v=1&spirit=99999999999999999999', '?v=1&spirit=0x10', '?v=1&spirit=150&spirit=200',
    '?v=1&lvl=0', '?v=1&sock=1', '?v=1&sock=6', '?v=1&fw=999', '?v=1&ullr=-1', '?v=1&ullr=-0', '?v=1&ullr=25.5', '?v=1&ullr=NaN', '?v=1&full=2', '?v=1&loyal=yes', '?v=1&variants=true',
    '?v=1&supinv=', '?v=1&supinv=0:1', '?v=1&supinv=6:1', '?v=1&supinv=1:-1', '?v=1&supinv=1:1.5', '?v=1&supinv=1:bad', '?v=1&supinv=1:Infinity', '?v=1&supinv=1:unlimited', '?v=1&supinv=1:INF', '?v=1&supinv=1:1,1:2', '?v=1&supinv=1:inf,1:2', '?v=1&maxsup=2&supinv=1:1', '?v=1&maxsup=2&supinv=1:inf',
    '?v=1&skinv=', '?v=1&skinv=0x1', '?v=1&skinv=21x1', '?v=1&skinv=1x-1', '?v=1&skinv=1x1.5', '?v=1&skinv=1x1,1x2', '?v=1&skinv=1:1', '?v=1&skinv=6:inf', '?v=1&skinv=6xInfinity', '?v=1&skinv=6xunlimited', '?v=1&skinv=6xINF', '?v=1&skinv=6xinf,6x1', '?v=1&skinv=x3', '?v=1&skinv=1x',
    '?v=1&attr=', '?v=1&attr=foo:5', '?v=1&attr=str:-1', '?v=1&attr=str:1.5', '?v=1&attr=str:5,str:10', '?v=1&attr=str:',
    '?v=1&wlvl=9', '?v=1&wfollow=0&wlvl=0',
    '?v=1&wsceptre=2', '?v=1&wfollow=1&wsceptre=2', '?v=1&wfollow=0&wsceptre=0', '?v=1&wfollow=0&wsceptre=-1', '?v=1&wfollow=0&wsceptre=1.5', '?v=1&wfollow=0&wsceptre=2&wlvl=3',
    '?v=1&metric=maxDps', '?v=1&case=nightmare', '?v=1&case=toString', '?v=1&case=constructor',
    '?v=1&passives=1', '?v=1&passives=33240,33240', '?v=1&passives=52971,52971', '?v=1&passives=33240,',
    '?v=1&on=ghost', '?v=1&on=hound&off=hound', '?v=1&off=,',
    '?v=1&nosup=', '?v=1&nosup=all,maim', '?v=1&nosup=maim,all', '?v=1&nosup=all,all', '?v=1&nosup=all,', '?v=1&nosup=ALL', '?v=1&nosup=unknown-gem',
    '?v=1&target=level:90', '?v=1&target=level', '?v=1&target=speed:3', '?v=1&target=level:70,level:71', '?v=1&target=armour:abc', '?v=1&target=constructor:1',
    '?v=1&combat=pack_formation:diamond', '?v=1&combat=shock_uptime:2', '?v=1&combat=pierce_followthrough:yes', '?v=1&combat=pack_targets:0', '?v=1&combat=constructor:1',
    '?v=1&groups={"ghost":{}}', '?v=1&groups={"sniper":{"summoned":true}}', '?v=1&groups={"warrior":{"effective_level":3}}', '?v=1&groups=[1]', '?v=1&groups={"sniper":', '?v=1&groups={"sniper":{"support_sockets":7}}', '?v=1&groups={"__proto__":{}}', '?v=1&groups={"constructor":{}}',
    '?v=1&groups={"sniper":{"presence":{"present":0.5,"acting":0.9}}}', '?v=1&groups={"sniper":{"presence":{"x;y":1}}}',
    '?v=1&custom={"id":"a"}', '?v=1&custom=[]', '?v=1&custom=[{"id":"a","name":"A","percent":"5","scope":"minion"}]', '?v=1&custom=[{"id":"a","name":"A","percent":5,"scope":"everything"}]', '?v=1&custom=[{"id":"a;b","name":"A","percent":5,"scope":"minion","extra;field":1}]', '?v=1&custom=[{"id":"a","name":"A","percent":5,"scope":"minion","constructor":1}]',
  ]
  for (const search of invalid) {
    const result = decodeShareUrl(search, research)
    assert.equal(result.hasParams, true, search)
    assert.equal(result.state, undefined, `${search} has no state`)
    assert.equal(typeof result.error, 'string', `${search} explains the failure`)
    assert.match(result.error, /^[A-Z].*\.$/, `${search} gives a sentence: ${result.error}`)
    assert.doesNotMatch(result.error, /;/, `${search} notice has no semicolons`)
  }
  assert.equal(decodeShareUrl('?v=5', research).error, 'Shared link version is not supported.')
  assert.equal(decodeShareUrl('?spirit=150', research).error, 'Shared link is missing its version.')
  assert.equal(decodeShareUrl('?v=1&ullr=25.5', research).error, 'Bones of Ullr efficiency must be a whole number.')
  const negZero = decodeShareUrl('?v=1&target=armour:-0', research)
  assert.equal(negZero.error, undefined)
  assert.ok(Object.is(negZero.state.overrides.target.armour, 0), '-0 target armour normalizes to +0')
})

test('legacy share links with retired The Soul Meridian (52971) load cleanly with 0% minion efficiency and a notice', () => {
  for (const [search, expectedPassives, expectedEfficiency] of [
    ['?v=1&passives=52971', [52971], 0],
    ['?v=1&spirit=200&passives=33240,52971', [33240, 52971], 12],
  ]) {
    const decoded = decodeShareUrl(search, research)
    assert.equal(decoded.error, undefined, `${search} loads without error`)
    assert.equal(decoded.hasParams, true)
    assert.deepEqual(decoded.state.overrides.reservation_efficiency?.passives, expectedPassives)
    const snapshot = normalizeMinionPlanning(defaultPublicJournal, research, decoded.state.overrides)
    const warrior = snapshot.groups.find(g => g.id === 'warrior')
    const wolf = snapshot.groups.find(g => g.id === 'wolf-pack')
    assert.equal(reservationEfficiency(warrior.skill, snapshot.resources.reservationModifiers), expectedEfficiency)
    assert.equal(reservationEfficiency(wolf.skill, snapshot.resources.reservationModifiers), expectedEfficiency)
    assert.ok(snapshot.diagnostics.some(d => d.code === 'retired-reservation-passive' && /The Soul Meridian.*52971.*0%/.test(d.message)))
  }
})

test('support exclusions encode compactly as nosup=all when every catalog support is excluded and keep full-list compatibility', () => {
  const allSupports = research.planning_catalog.supports.map(s => s.name).sort()
  assert.equal(allSupports.length, 42)
  const allExcludedState = state({ ...publicDefaultInputs, excluded_supports: allSupports })
  const compactQuery = roundTrip(allExcludedState)
  assert.equal(compactQuery, '?v=4&nosup=all', 'Excluding every modeled support encodes as compact nosup=all')

  const decodedCompact = decodeShareUrl('?v=4&nosup=all', research)
  assert.equal(decodedCompact.error, undefined)
  assert.deepEqual(decodedCompact.state.overrides.excluded_supports, allSupports)

  // Legacy v=1 full token comma list still decodes cleanly (preserving old fw=2 and Hound unlock) and compacts on re-encode.
  const legacyFullList = `?v=1&nosup=${allSupports.map(supportToken).sort().join(',')}`
  const decodedLegacy = decodeShareUrl(legacyFullList, research)
  assert.equal(decodedLegacy.error, undefined)
  assert.deepEqual(decodedLegacy.state.overrides.excluded_supports, allSupports)
  assert.equal(decodedLegacy.state.overrides.free_warriors_from_sceptre, 2)
  assert.equal(decodedLegacy.state.overrides.groups?.hound?.unlocked, true)
  const reencodedLegacy = encodeShareUrl(decodedLegacy.state, research)
  assert.match(reencodedLegacy, /^\?v=4&spirit=100&bonus=0&nosup=all&groups=/)
  assert.deepEqual(decodeShareUrl(reencodedLegacy, research).state, decodedLegacy.state)

  // 40 excluded / 2 allowed setup round-trips losslessly.
  const allowedTwo = ['Cold Attunement', 'Rapid Casting I']
  const excluded40 = allSupports.filter(name => !allowedTwo.includes(name))
  const twoAllowedQuery = roundTrip(state({ ...publicDefaultInputs, excluded_supports: excluded40 }))
  assert.ok(!twoAllowedQuery.includes('nosup=all'), 'Partial exclusion uses explicit support tokens')
  const twoAllowedTokens = new URLSearchParams(twoAllowedQuery).get('nosup').split(',')
  assert.equal(twoAllowedTokens.length, 40)
  assert.ok(!twoAllowedTokens.includes('cold-attunement') && !twoAllowedTokens.includes('rapid-casting-i'))
  const decodedTwoAllowed = decodeShareUrl(twoAllowedQuery, research)
  assert.deepEqual(decodedTwoAllowed.state.overrides.excluded_supports, excluded40)

  // Combining all with individual tokens fails with a clear error.
  assert.equal(decodeShareUrl('?v=1&nosup=all,maim', research).error, 'Excluded supports cannot combine all with individual supports.')
  assert.equal(decodeShareUrl('?v=1&nosup=maim,all', research).error, 'Excluded supports cannot combine all with individual supports.')
})

test('share URL rejects conflicting unique item slot combinations at decode time', () => {
  for (const [search, expected] of [
    ['?v=1&uniq=chober-chaber,trenchtimbre', 'Only 1 Weapon unique can be equipped at once (Chober Chaber, Trenchtimbre).'],
    ['?v=1&uniq=chober-chaber,carrion-call', 'Chober Chaber is two-handed and cannot be equipped with Carrion Call.'],
    ['?v=1&uniq=enfolding-dawn,pariahs-embrace', "Only 1 Body Armour unique can be equipped at once (Enfolding Dawn, Pariah's Embrace)."],
    ['?v=1&uniq=trenchtimbre,guiding-palm-fire,carrion-call', 'At most two hand-slot uniques can be equipped together (Trenchtimbre, Guiding Palm (Fire), Carrion Call).'],
  ]) {
    const decoded = decodeShareUrl(search, research)
    assert.equal(decoded.hasParams, true)
    assert.equal(decoded.state, undefined)
    assert.equal(decoded.error, expected)
  }
})

test('v=1 share links decode with 100% backward compatibility and v=2 links use neutral defaults', () => {
  // ?v=1&spirit=200 omitted fw and on=hound -> decodes to fw=2 AND legacy public Hound availability (unlocked, unchecked).
  const v1Spirit = decodeShareUrl('?v=1&spirit=200', research)
  assert.equal(v1Spirit.error, undefined)
  assert.equal(v1Spirit.state.overrides.spirit, 200)
  assert.equal(v1Spirit.state.overrides.free_warriors_from_sceptre, 2)
  assert.equal(v1Spirit.state.overrides.groups?.hound?.unlocked, true)
  assert.equal(v1Spirit.state.overrides.groups?.hound?.summoned, undefined)
  const v1SpiritSnap = normalizeMinionPlanning(defaultPublicJournal, research, v1Spirit.state.overrides)
  assert.equal(v1SpiritSnap.groups.find(g => g.id === 'hound').eligible, true, 'v=1 omitted Hound stays available (unlocked)')
  assert.equal(v1SpiritSnap.groups.find(g => g.id === 'hound').inputs.summoned.value, false, 'v=1 omitted Hound stays unchecked')
  assert.deepEqual(decodeShareUrl(encodeShareUrl(v1Spirit.state, research), research).state, v1Spirit.state)

  // ?v=1&spirit=150&fw=0 explicitly opted out of Rattling Sceptre while preserving legacy Hound availability.
  const v1NoFw = decodeShareUrl('?v=1&spirit=150&fw=0', research)
  assert.equal(v1NoFw.error, undefined)
  assert.equal(v1NoFw.state.overrides.spirit, 150)
  assert.equal(v1NoFw.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(v1NoFw.state.overrides.groups?.hound?.unlocked, true)
  assert.deepEqual(decodeShareUrl(encodeShareUrl(v1NoFw.state, research), research).state, v1NoFw.state)

  // ?v=1&fw=0 preserves fw=0 and legacy Hound availability, re-encoding to a versioned ?v=4 URL (never bare homepage).
  const v1OnlyFw0 = decodeShareUrl('?v=1&fw=0', research)
  assert.equal(v1OnlyFw0.error, undefined)
  assert.equal(v1OnlyFw0.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(v1OnlyFw0.state.overrides.groups?.hound?.unlocked, true)
  const v1OnlyFw0Query = encodeShareUrl(v1OnlyFw0.state, research, { explicitDefault: true })
  assert.ok(v1OnlyFw0Query.startsWith('?v=4'), 'Re-encoded ?v=1&fw=0 carries ?v=4')
  assert.deepEqual(decodeShareUrl(v1OnlyFw0Query, research).state, v1OnlyFw0.state)

  // ?v=1&spirit=120&on=hound decodes with fw=2 AND Infernal Hound unlocked + enabled, re-encoding cleanly to ?v=4&spirit=120&bonus=0&on=hound.
  const v1Hound = decodeShareUrl('?v=1&spirit=120&on=hound', research)
  assert.equal(v1Hound.error, undefined)
  assert.equal(v1Hound.state.overrides.spirit, 120)
  assert.equal(v1Hound.state.overrides.free_warriors_from_sceptre, 2)
  assert.equal(v1Hound.state.overrides.groups?.hound?.unlocked, true)
  assert.equal(v1Hound.state.overrides.groups?.hound?.summoned, true)
  const houndSnap = normalizeMinionPlanning(defaultPublicJournal, research, v1Hound.state.overrides)
  assert.equal(houndSnap.groups.find(g => g.id === 'hound').eligible, true)
  assert.equal(houndSnap.groups.find(g => g.id === 'hound').inputs.summoned.value, true)
  assert.equal(houndSnap.groups.find(g => g.id === 'warrior').freeCount, 2)
  const v1HoundComparison = compareMinionOptions(defaultPublicJournal, research, { overrides: v1Hound.state.overrides })
  assert.ok(v1HoundComparison.rows[0].candidate.allocations.some(a => a.group === 'hound' && a.count === 1), 'Legacy v=1 on=hound includes Infernal Hound in ranked results')
  assert.ok(v1HoundComparison.rows[0].candidate.allocations.some(a => a.group === 'warrior' && a.count >= 2), 'Legacy v=1 on=hound preserves 2 free Warriors in ranked results')
  assert.equal(encodeShareUrl(v1Hound.state, research), '?v=4&spirit=120&bonus=0&on=hound')

  // ?v=1&disc=5 (omitted fw) MUST preserve the v=1 Rattling default (2 free Warriors) AND the sceptre-overlap diagnostic!
  const v1Disc = decodeShareUrl('?v=1&disc=5', research)
  assert.equal(v1Disc.error, undefined)
  assert.equal(v1Disc.state.overrides.free_warriors_from_sceptre, 2)
  assert.equal(v1Disc.state.overrides.discipline_level, 5)
  const v1DiscSnap = normalizeMinionPlanning(defaultPublicJournal, research, v1Disc.state.overrides)
  assert.ok(v1DiscSnap.diagnostics.some(d => d.code === 'sceptre-overlap'), '?v=1&disc=5 preserves the legacy sceptre-overlap diagnostic')

  // Explicit ?v=1&fw=0&disc=5 preserves fw=0 and disc=5 with no overlap.
  const v1Stoic = decodeShareUrl('?v=1&fw=0&disc=5', research)
  assert.equal(v1Stoic.error, undefined)
  assert.equal(v1Stoic.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(v1Stoic.state.overrides.discipline_level, 5)
  const v1StoicSnap = normalizeMinionPlanning(defaultPublicJournal, research, v1Stoic.state.overrides)
  assert.equal(v1StoicSnap.diagnostics.some(d => d.code === 'sceptre-overlap'), false)

  // ?v=1&off=hound, ?v=1&asc=lich, and ?v=1&pin=hound ALL preserve legacy v=1 Hound availability (unlocked, unchecked).
  const v1OffHound = decodeShareUrl('?v=1&off=hound', research)
  assert.equal(v1OffHound.error, undefined)
  assert.equal(v1OffHound.state.overrides.free_warriors_from_sceptre, 2)
  assert.equal(v1OffHound.state.overrides.groups?.hound?.unlocked, true)
  assert.equal(v1OffHound.state.overrides.groups?.hound?.summoned, false)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, v1OffHound.state.overrides).groups.find(g => g.id === 'hound').eligible, true)
  assert.deepEqual(decodeShareUrl(encodeShareUrl(v1OffHound.state, research), research).state, v1OffHound.state)

  const v1Lich = decodeShareUrl('?v=1&asc=lich', research)
  assert.equal(v1Lich.error, undefined)
  assert.equal(v1Lich.state.overrides.groups?.hound?.unlocked, true)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, v1Lich.state.overrides).groups.find(g => g.id === 'hound').eligible, true)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, v1Lich.state.overrides).groups.find(g => g.id === 'hound').inputs.summoned.value, false)

  const v1PinHound = decodeShareUrl('?v=1&pin=hound', research)
  assert.equal(v1PinHound.error, undefined)
  const v1PinSnap = normalizeMinionPlanning(defaultPublicJournal, research, v1PinHound.state.overrides)
  assert.ok(v1PinSnap.diagnostics.some(d => d.code === 'pinned-disabled'), '?v=1&pin=hound reports Hound as not enabled (not unavailable)')
  assert.equal(v1PinSnap.diagnostics.some(d => d.code === 'pinned-unavailable'), false)

  const v2PinHound = decodeShareUrl('?v=2&pin=hound', research)
  assert.equal(v2PinHound.error, undefined)
  const v2PinSnap = normalizeMinionPlanning(defaultPublicJournal, research, v2PinHound.state.overrides)
  assert.ok(v2PinSnap.diagnostics.some(d => d.code === 'pinned-unavailable'), '?v=2&pin=hound reports Hound as unavailable (requires ascendancy grant)')

  // v=2 links (created between pos-bc94 and pos-hyp7.1) preserve fw=0 and keep Hound locked unless on=hound, asc=inf, or explicit groups.hound.unlocked=true.
  const v2Spirit = decodeShareUrl('?v=2&spirit=200', research)
  assert.equal(v2Spirit.error, undefined)
  assert.equal(v2Spirit.state.overrides.spirit, 200)
  assert.equal(v2Spirit.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, v2Spirit.state.overrides).groups.find(g => g.id === 'hound').eligible, false)
  assert.equal(encodeShareUrl(v2Spirit.state, research), '?v=4&spirit=200&fw=0&bonus=0')

  const v2Hound = decodeShareUrl('?v=2&on=hound', research)
  assert.equal(v2Hound.error, undefined)
  assert.equal(v2Hound.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(v2Hound.state.overrides.groups?.hound?.unlocked, true)
  assert.equal(v2Hound.state.overrides.groups?.hound?.summoned, true)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, v2Hound.state.overrides).groups.find(g => g.id === 'hound').eligible, true)
  assert.equal(encodeShareUrl(v2Hound.state, research), '?v=4&spirit=100&fw=0&bonus=0&on=hound')

  // Programmatic encodeShareUrl with non-Infernalist hound.summoned:true and unlocked:undefined must preserve Hound ineligibility across decode.
  const ineligibleSummonedState = state({
    ...publicDefaultInputs,
    groups: { ...publicDefaultInputs.groups, hound: { summoned: true } },
    required_groups: ['hound'],
  })
  const beforeSnap = normalizeMinionPlanning(defaultPublicJournal, research, ineligibleSummonedState.overrides)
  assert.equal(beforeSnap.groups.find(g => g.id === 'hound').eligible, false)
  assert.ok(beforeSnap.diagnostics.some(d => d.code === 'pinned-unavailable'))
  const encodedIneligible = encodeShareUrl(ineligibleSummonedState, research)
  const decodedIneligible = decodeShareUrl(encodedIneligible, research)
  assert.equal(decodedIneligible.error, undefined)
  assert.equal(decodedIneligible.state.overrides.groups?.hound?.unlocked, false)
  const afterSnap = normalizeMinionPlanning(defaultPublicJournal, research, decodedIneligible.state.overrides)
  assert.equal(afterSnap.groups.find(g => g.id === 'hound').eligible, false, 'Round-tripping ineligible hound.summoned:true must not unlock Hound')
  assert.ok(afterSnap.diagnostics.some(d => d.code === 'pinned-unavailable'), 'Round-tripping preserves pinned-unavailable')
  assert.equal(encodeShareUrl(decodedIneligible.state, research), encodedIneligible)

  // Deliberate Hound unlock (unlocked: true) under Infernalist round-trips explicitly through share URLs while normal Infernalist (unlocked: undefined) stays compact.
  const normalInfernalistHound = state({
    ...publicDefaultInputs,
    ascendancy: { class: 'infernalist' },
    groups: { ...publicDefaultInputs.groups, hound: { summoned: true } },
  })
  assert.equal(encodeShareUrl(normalInfernalistHound, research), '?v=4&asc=inf&on=hound')
  const deliberateInfernalistHound = state({
    ...publicDefaultInputs,
    ascendancy: { class: 'infernalist' },
    groups: { ...publicDefaultInputs.groups, hound: { unlocked: true, summoned: true } },
  })
  const encodedDeliberate = encodeShareUrl(deliberateInfernalistHound, research)
  assert.equal(encodedDeliberate, '?v=4&asc=inf&on=hound&groups=%7B%22hound%22:%7B%22unlocked%22:true%7D%7D')
  const decodedDeliberate = decodeShareUrl(encodedDeliberate, research)
  assert.equal(decodedDeliberate.error, undefined)
  assert.equal(decodedDeliberate.state.overrides.groups?.hound?.unlocked, true, 'Deliberate unlocked:true under Infernalist survives encode/decode')
  assert.equal(decodedDeliberate.state.overrides.groups?.hound?.summoned, true)
  const { ascendancy: _clearedAsc, ...withoutInfernalist } = decodedDeliberate.state.overrides
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, withoutInfernalist).groups.find(g => g.id === 'hound').eligible, true, 'Clearing Infernalist keeps deliberate Hound unlock eligible')
})

test('v=1 and v=2 share links ignore stage completely while v=3 validates and rejects invalid or duplicate stage', () => {
  // Unversioned stage params do not activate share-link decoding at all.
  assert.deepEqual(decodeShareUrl('?stage=endgame', research), { hasParams: false })
  assert.deepEqual(decodeShareUrl('?stage=endgame&stage=early-maps', research), { hasParams: false })
  assert.deepEqual(decodeShareUrl('?stage=endgame&utm_source=reddit', research), { hasParams: false })

  // v=2 links ignore bogus, valid, and duplicated stage params completely (preserving pre-v=3 behavior).
  const v2BogusStage = decodeShareUrl('?v=2&spirit=150&stage=bogus', research)
  assert.equal(v2BogusStage.error, undefined)
  assert.equal(v2BogusStage.version, '2')
  assert.equal(v2BogusStage.state.overrides.spirit, 150)
  assert.equal(v2BogusStage.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(v2BogusStage.state.overrides.stage, undefined)

  const v2EndgameStage = decodeShareUrl('?v=2&stage=endgame', research)
  assert.equal(v2EndgameStage.error, undefined)
  assert.equal(v2EndgameStage.version, '2')
  assert.equal(v2EndgameStage.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(v2EndgameStage.state.overrides.stage, undefined)

  const v2DupStage = decodeShareUrl('?v=2&stage=a&stage=b', research)
  assert.equal(v2DupStage.error, undefined)
  assert.equal(v2DupStage.version, '2')
  assert.equal(v2DupStage.state.overrides.free_warriors_from_sceptre, 0)
  assert.equal(v2DupStage.state.overrides.stage, undefined)

  // v=1 links also ignore valid, bogus, and duplicated stage params completely.
  const v1EndgameStage = decodeShareUrl('?v=1&stage=endgame', research)
  assert.equal(v1EndgameStage.error, undefined)
  assert.equal(v1EndgameStage.version, '1')
  assert.equal(v1EndgameStage.state.overrides.free_warriors_from_sceptre, 2)
  assert.equal(v1EndgameStage.state.overrides.stage, undefined)

  const v1DupStage = decodeShareUrl('?v=1&stage=a&stage=b', research)
  assert.equal(v1DupStage.error, undefined)
  assert.equal(v1DupStage.version, '1')
  assert.equal(v1DupStage.state.overrides.free_warriors_from_sceptre, 2)
  assert.equal(v1DupStage.state.overrides.stage, undefined)

  // v=3 links strictly validate stage and reject invalid or duplicate stage params.
  const v3EndgameStage = decodeShareUrl('?v=3&stage=endgame', research)
  assert.equal(v3EndgameStage.error, undefined)
  assert.equal(v3EndgameStage.version, '3')
  assert.equal(v3EndgameStage.state.overrides.stage, 'endgame')

  const v3BogusStage = decodeShareUrl('?v=3&stage=bogus', research)
  assert.equal(v3BogusStage.state, undefined)
  assert.equal(v3BogusStage.error, 'Progression stage is not a known option.')

  const v3DupStage = decodeShareUrl('?v=3&stage=endgame&stage=endgame', research)
  assert.equal(v3DupStage.state, undefined)
  assert.equal(v3DupStage.error, 'The stage setting appears more than once.')
})

test('omitted Spirit and minion levels preserve the original link version defaults', () => {
  for (const [version, freeWarriors, houndUnlocked] of [['1', 2, true], ['2', 0, false], ['3', 2, false]]) {
    const query = `?v=${version}&stage=endgame`
    const decoded = decodeShareUrl(query, research)
    assert.equal(decoded.error, undefined, query)
    const { overrides } = decoded.state
    assert.equal(overrides.spirit, 100, query)
    assert.equal(overrides.gem_level_bonus, 0, query)
    assert.equal(overrides.free_warriors_from_sceptre, freeWarriors, query)
    assert.equal(overrides.groups?.hound?.unlocked === true, houndUnlocked, query)
    assert.equal(overrides.stage, version === '3' ? 'endgame' : undefined, query)
    assert.deepEqual(decodeShareUrl(encodeShareUrl(decoded.state, research), research).state, decoded.state)
  }
})

test('all supported share versions omit the hidden Powered Zealot while preserving other minions', () => {
  for (const version of [1, 2, 3, 4]) {
    for (const fields of [
      { on: 'powered-zealot', pin: 'powered-zealot' },
      { on: 'powered-zealot,frost-wraith', pin: 'powered-zealot,frost-wraith' },
      { off: 'powered-zealot' },
      { groups: JSON.stringify({ 'powered-zealot': { base_spirit: [39, 39] } }) },
      { custom: JSON.stringify([{ id: 'zealot', name: 'Zealot efficiency', percent: 10, scope: 'group', group: 'powered-zealot' }]) },
    ]) {
      const query = new URLSearchParams({ v: String(version), ...fields })
      const decoded = decodeShareUrl(`?${query}`, research)
      assert.equal(decoded.error, undefined, query.toString())
      assert.ok(!JSON.stringify(decoded.state).includes('powered-zealot'))
      assert.equal(decoded.notices?.length, 1)
      assert.match(decoded.notices[0], /^Powered Zealot was omitted from this link/)
      assert.ok(!decoded.notices[0].includes(';'))
      if (fields.pin?.includes('frost-wraith')) {
        assert.deepEqual(decoded.state.overrides.required_groups, ['frost-wraith'])
        assert.equal(decoded.state.overrides.groups['frost-wraith'].summoned, true)
      }
    }
  }
})
