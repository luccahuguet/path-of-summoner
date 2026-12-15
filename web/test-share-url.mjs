import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { canonicalShareOverrides, decodeShareUrl, encodeShareUrl, publicDefaultInputs, supportToken } from './src/share-url.ts'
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
  assert.equal(encodeShareUrl(state(publicDefaultInputs)), '')
  assert.equal(encodeShareUrl(state({ warrior_follows_common_level: true })), '', 'Sparse overrides fall back to the public defaults')
  assert.equal(encodeShareUrl(state({})), '?v=1&wfollow=0', 'An omitted follow setting keeps the calculator meaning of a manual Warrior level')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, quality: 0, support_sockets: 4, require_full_supports: false, combat: { pack_radius_metres: undefined }, target: {}, reservation_efficiency: { passives: [], custom: [] } })), '', 'Neutral and empty values stay out of the URL')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, require_full_supports: true })), '?v=1&full=1', 'Explicit require_full_supports=true encodes as full=1 and round-trips')
  const legacyPartial = decodeShareUrl('?v=1&spirit=250&full=0', research)
  assert.equal(legacyPartial.error, undefined)
  assert.equal(legacyPartial.state.overrides.spirit, 250)
  assert.equal(legacyPartial.state.overrides.require_full_supports, undefined, 'Legacy full=0 decodes cleanly to neutral partial mode')
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, legacyPartial.state.overrides).resources.requireFullSupports, false)
})

test('common inputs round-trip through short readable parameters', () => {
  const query = roundTrip(state({ ...publicDefaultInputs, spirit: 250, free_warriors_from_sceptre: 0, effective_level: 12, gem_level_bonus: 2, quality: 20, support_sockets: 3, max_support_gems: 9, require_full_supports: true, loyal_pack: true, bones_of_ullr_efficiency_percent: 22, groups: { hound: { summoned: true }, warrior: { effective_level: 14 } } }, { metric: 'singleTarget', case: 'conservative', includeSupportVariants: true }))
  assert.equal(query, '?v=1&spirit=250&fw=0&lvl=12&bonus=2&qual=20&sock=3&maxsup=9&full=1&loyal=1&ullr=22&on=hound&metric=singleTarget&case=conservative&variants=1')
  for (const sockets of [2, 3, 5]) roundTrip(state({ ...publicDefaultInputs, support_sockets: sockets }))
  assert.equal(roundTrip(state({ ...publicDefaultInputs, warrior_follows_common_level: false, groups: { warrior: { effective_level: 11 } } })), '?v=1&wfollow=0&wlvl=11')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, warrior_follows_common_level: false })), '?v=1&wfollow=0', 'A manual Warrior level equal to the common level is implied')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, warrior_follows_common_level: false, warrior_sceptre_level: 2, gem_level_bonus: 1 })), '?v=1&bonus=1&wfollow=0&wsceptre=2', 'Warrior sceptre level encodes as wfollow=0&wsceptre=N without wlvl')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, warrior_follows_common_level: false, warrior_sceptre_level: 7 })), '?v=1&wfollow=0&wsceptre=7', 'Explicit sceptre level equal to default common level still encodes wsceptre')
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
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 1: 1, 2: 1 } })), '?v=1&supinv=1:1,2:1', 'Support gems by level encodes as supinv and round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 1: 'unlimited', 2: 1 } })), '?v=1&supinv=1:inf,2:1', 'Unlimited support gems by level encodes as inf and round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 2: 'unlimited' } })), '?v=1&supinv=2:inf', 'Single unlimited level round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 1: 'unlimited', 2: 'unlimited', 3: 'unlimited', 4: 'unlimited', 5: 'unlimited' } })), '?v=1&supinv=1:inf,2:inf,3:inf,4:inf,5:inf', 'All-unlimited support gems by level round-trips')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, max_support_gems: 5, support_gems_by_level: { 1: 'unlimited', 2: 0 } })), '?v=1&supinv=1:inf', 'Unlimited inventory replaces max_support_gems and drops zero tiers')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, support_gems_by_level: { 1: 0 } })), '?v=1&supinv=1:0', 'Explicit zero inventory round-trips')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, max_support_gems: 5, support_gems_by_level: { 1: 1, 2: 1, 3: 0 } })), '?v=1&supinv=1:1,2:1', 'Inventory replaces max_support_gems and drops zero tiers when positive tiers exist')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, support_gems_by_level: {} })), '', 'Empty inventory stays out of the URL')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, skill_gems_by_level: { 1: 1, 2: 1, 3: 1 } })), '?v=1&skinv=1x1,2x1,3x1', 'Skill gems by level encodes as skinv and round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, skill_gems_by_level: { 6: 'unlimited', 10: 1 } })), '?v=1&skinv=6xinf,10x1', 'Unlimited skill gems by level encodes as inf and round-trips')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, skill_gems_by_level: { 20: 'unlimited' } })), '?v=1&skinv=20xinf', 'Single unlimited skill level round-trips')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, skill_gems_by_level: { 1: 0, 6: 'unlimited', 10: 1 } })), '?v=1&skinv=6xinf,10x1', 'Unlimited skill inventory drops zero levels')
  assert.equal(roundTrip(state({ ...publicDefaultInputs, skill_gems_by_level: { 1: 0 } })), '?v=1&skinv=1x0', 'Explicit zero skill gem inventory round-trips')
  assert.equal(encodeShareUrl(state({ ...publicDefaultInputs, skill_gems_by_level: { 1: 0, 2: 0 } })), '?v=1&skinv=1x0', 'Multi-level all-zero skill gem inventory canonicalizes to 1x0')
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
  const a = { ...publicDefaultInputs, spirit: 180, target: { level: 60, armour: 10 }, combat: { shock_uptime: 0.5, pack_targets: 3 }, reservation_efficiency: { passives: [10315, 33240] }, groups: { hound: { summoned: true }, warrior: { effective_level: 7, summoned: false }, 'frost-mage': { presence: { acting: 0.5, present: 0.9 } } } }
  const b = { groups: { 'frost-mage': { presence: { present: 0.9, acting: 0.5 } }, warrior: { summoned: false, effective_level: 7 }, hound: { summoned: true } }, reservation_efficiency: { passives: [33240, 10315] }, combat: { pack_targets: 3, shock_uptime: 0.5 }, target: { armour: 10, level: 60 }, spirit: 180, gem_level_bonus: 0, bones_of_ullr_efficiency_percent: 0, free_warriors_from_sceptre: 2, warrior_follows_common_level: true, effective_level: 7 }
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
    '?spirit=150', '?v=2&spirit=150', '?v=abc', '?v=1&v=1',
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
  assert.equal(decodeShareUrl('?v=2', research).error, 'Shared link version is not supported.')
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
  assert.equal(compactQuery, '?v=1&nosup=all', 'Excluding every modeled support encodes as compact nosup=all')

  const decodedCompact = decodeShareUrl('?v=1&nosup=all', research)
  assert.equal(decodedCompact.error, undefined)
  assert.deepEqual(decodedCompact.state.overrides.excluded_supports, allSupports)

  // Legacy full token comma list still decodes cleanly and compacts on re-encode.
  const legacyFullList = `?v=1&nosup=${allSupports.map(supportToken).sort().join(',')}`
  const decodedLegacy = decodeShareUrl(legacyFullList, research)
  assert.equal(decodedLegacy.error, undefined)
  assert.deepEqual(decodedLegacy.state.overrides.excluded_supports, allSupports)
  assert.equal(encodeShareUrl(decodedLegacy.state, research), '?v=1&nosup=all')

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
