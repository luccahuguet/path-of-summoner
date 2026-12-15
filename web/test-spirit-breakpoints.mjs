import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmy } from './src/minion-budget.ts'
import { formatGroupSpiritBadge, formatSpiritBreakpoints, groupSpiritAffordability, nextSpiritBreakpoints, normalizeMinionPlanning, reservationEfficiency } from './src/minion-planning.ts'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { createTestJournal } from './test-fixtures.mjs'

const read = name => { if (name !== 'minions') throw new Error(`Unexpected catalog ${name}`); return loadResolvedMinionCatalog() }
const journal = createTestJournal(), research = read('minions')
const base = { effective_level: 8, spirit: 100, free_warriors_from_sceptre: 2, bones_of_ullr_efficiency_percent: 0 }
// Pinned base costs keep fixtures independent of journal-observed levels.
const pinnedCosts = { sniper: 37, reaver: 37, warrior: 25, 'frost-mage': 49 }
const plan = (overrides = {}) => normalizeMinionPlanning(journal, research, { ...base, ...overrides, groups: { ...Object.fromEntries(Object.entries(pinnedCosts).map(([id, cost]) => [id, { base_spirit: [cost, cost] }])), 'wolf-pack': { summoned: true }, ...overrides.groups } })
const group = (snapshot, id) => snapshot.groups.find(g => g.id === id)
const unitCost = (snapshot, id) => {
  const g = group(snapshot, id)
  const { min, max } = calculateArmy([{ name: g.skill.name, count: 1, base_spirit: g.inputs.baseSpirit.value, role: 'Fixture' }], reservationEfficiency(g.skill, snapshot.resources.reservationModifiers))
  return [min, max]
}

test('affordability uses the exact search unit cost and count bound for every catalog skill', () => {
  for (const overrides of [{}, { bones_of_ullr_efficiency_percent: 22 }, { reservation_efficiency: { passives: [33240] } }, { reservation_efficiency: { passives: [52971, 10315] } }, { bones_of_ullr_efficiency_percent: 25, reservation_efficiency: { passives: [33240, 52971, 10315], custom: [{ id: 'rune', name: 'Rune', percent: 2.5, scope: 'minion' }] } }]) {
    const snapshot = plan(overrides)
    for (const g of snapshot.groups) {
      const a = groupSpiritAffordability(snapshot, g)
      assert.equal(a.efficiency, reservationEfficiency(g.skill, snapshot.resources.reservationModifiers))
      assert.equal(a.freeCount, g.freeCount)
      if (g.inputs.baseSpirit.value === null) { assert.equal(a.maxCost, null); continue }
      assert.deepEqual([a.minCost, a.maxCost], unitCost(snapshot, g.id), `${g.id} ${JSON.stringify(overrides)}`)
      // Same bound minion-search applies with nothing else spent.
      assert.equal(a.maxAffordable, Math.min(g.skill.max_count, a.maxCost === 0 ? g.skill.max_count : g.freeCount + Math.floor(100 / a.maxCost)))
    }
  }
})

test('affordability badges cover paid, free, zero-cost, Companion, range and unknown cases', () => {
  const snapshot = plan()
  // Wolf Pack 60 and Rhoa 100 are constant catalog costs.
  assert.deepEqual(groupSpiritAffordability(snapshot, group(snapshot, 'sniper')), { minCost: 37, maxCost: 37, freeCount: 0, maxAffordable: 2, efficiency: 0 })
  assert.equal(formatGroupSpiritBadge(snapshot, group(snapshot, 'sniper')), '37 Spirit · max 2')
  assert.equal(formatGroupSpiritBadge(snapshot, group(snapshot, 'warrior')), '2 free + 25 Spirit · max 6')
  assert.equal(formatGroupSpiritBadge(snapshot, group(snapshot, 'frost-mage')), '49 Spirit · max 2')
  assert.deepEqual(groupSpiritAffordability(snapshot, group(snapshot, 'hound')), { minCost: 0, maxCost: 0, freeCount: 0, maxAffordable: 1, efficiency: 0 })
  assert.equal(formatGroupSpiritBadge(snapshot, group(snapshot, 'hound')), '0 Spirit')
  assert.equal(formatGroupSpiritBadge(snapshot, group(snapshot, 'wolf-pack')), '60 Spirit · max 1', 'Companions cap at one')
  assert.equal(formatGroupSpiritBadge(snapshot, group(snapshot, 'rhoa-companion')), '100 Spirit · max 1')
  const poor = plan({ spirit: 59 })
  assert.equal(formatGroupSpiritBadge(poor, group(poor, 'wolf-pack')), '60 Spirit · max 0')
  assert.equal(formatGroupSpiritBadge(poor, group(poor, 'warrior')), '2 free + 25 Spirit · max 4')
  const broke = plan({ spirit: 0 })
  assert.equal(formatGroupSpiritBadge(broke, group(broke, 'warrior')), '2 free + 25 Spirit · max 2', 'Free Warriors stay affordable at zero Spirit')
  const ranged = plan({ groups: { sniper: { base_spirit: [35, 39] } } })
  assert.deepEqual(groupSpiritAffordability(ranged, group(ranged, 'sniper')), { minCost: 35, maxCost: 39, freeCount: 0, maxAffordable: 2, efficiency: 0 })
  assert.equal(formatGroupSpiritBadge(ranged, group(ranged, 'sniper')), '35–39 Spirit · max 2', 'Range bounds the count by its maximum')
  const unknownSpirit = normalizeMinionPlanning({ ...journal, character: { ...journal.character, spirit: null } }, research, { ...base, spirit: undefined, groups: { warrior: { base_spirit: [25, 25] } } })
  assert.equal(unknownSpirit.resources.spirit.value, null)
  assert.equal(groupSpiritAffordability(unknownSpirit, group(unknownSpirit, 'sniper')).maxAffordable, null)
  assert.equal(formatGroupSpiritBadge(unknownSpirit, group(unknownSpirit, 'warrior')), '2 free + 25 Spirit')
  assert.equal(formatGroupSpiritBadge(unknownSpirit, group(unknownSpirit, 'hound')), '0 Spirit')
  const unknownCost = structuredClone(snapshot)
  group(unknownCost, 'sniper').inputs.baseSpirit.value = null
  assert.deepEqual(groupSpiritAffordability(unknownCost, group(unknownCost, 'sniper')), { minCost: null, maxCost: null, freeCount: 0, maxAffordable: null, efficiency: 0 })
  assert.equal(formatGroupSpiritBadge(unknownCost, group(unknownCost, 'sniper')), null)
})

test('scoped reservation efficiency matches calculateArmy rounding per paid allocation', () => {
  const ullr = plan({ bones_of_ullr_efficiency_percent: 22 })
  // round(25 / 1.22) = 20, round(49 / 1.22) = 40. Ullr never touches the non-undead Wolf Pack.
  assert.equal(formatGroupSpiritBadge(ullr, group(ullr, 'warrior')), '2 free + 20 Spirit · max 7')
  assert.equal(formatGroupSpiritBadge(ullr, group(ullr, 'frost-mage')), '40 Spirit · max 2')
  assert.equal(formatGroupSpiritBadge(ullr, group(ullr, 'wolf-pack')), '60 Spirit · max 1')
  const lord = plan({ reservation_efficiency: { passives: [33240] } })
  assert.equal(groupSpiritAffordability(lord, group(lord, 'wolf-pack')).maxCost, 54, 'round(60 / 1.12)')
  assert.equal(groupSpiritAffordability(lord, group(lord, 'sniper')).maxCost, 33, 'round(37 / 1.12)')
  const meridian = plan({ reservation_efficiency: { passives: [52971] } })
  assert.equal(groupSpiritAffordability(meridian, group(meridian, 'frost-mage')).maxCost, 49, 'Soul Meridian gives minions 0% in 1.0.0')
  assert.equal(groupSpiritAffordability(meridian, group(meridian, 'wolf-pack')).maxCost, 60, 'Soul Meridian gives Companions 0% in 1.0.0')
  const easy = plan({ reservation_efficiency: { passives: [10315] } })
  assert.equal(groupSpiritAffordability(easy, group(easy, 'wolf-pack')).maxCost, 48, 'Easy Going scopes to Companions')
  assert.equal(groupSpiritAffordability(easy, group(easy, 'rhoa-companion')).maxCost, 80)
  assert.equal(groupSpiritAffordability(easy, group(easy, 'sniper')).maxCost, 37)
})

test('next Spirit breakpoints rank expandable paid groups and skip capped or free ones', () => {
  const snapshot = plan()
  const army = [{ group: 'warrior', count: 3 }, { group: 'frost-mage', count: 1 }, { group: 'hound', count: 1 }, { group: 'wolf-pack', count: 1 }, { group: 'sniper', count: 0 }]
  const spent = 25 + 49 + 60
  const breakpoints = nextSpiritBreakpoints(snapshot, army, 12)
  assert.deepEqual(breakpoints.additions, [
    { group: 'warrior', name: 'Skeletal Warrior', minCost: 25, maxCost: 25, extraSpiritNeeded: 13 },
    { group: 'frost-mage', name: 'Skeletal Frost Mage', minCost: 49, maxCost: 49, extraSpiritNeeded: 37 },
  ], 'Hound costs nothing, Wolf Pack is at its one-Companion cap and inactive groups stay out')
  assert.ok(spent > 100, 'Fixture spare is an input, not recomputed')
  for (const spare of [0, 25, 48, 49, 200]) {
    const additions = nextSpiritBreakpoints(snapshot, army, spare).additions
    for (const a of additions) assert.equal(a.extraSpiritNeeded, Math.max(0, a.maxCost - spare))
    assert.deepEqual(additions.map(a => a.extraSpiritNeeded), [...additions.map(a => a.extraSpiritNeeded)].sort((x, y) => x - y))
  }
  assert.equal(formatSpiritBreakpoints(breakpoints).additions, 'Next Spirit breakpoints: 12 spare · +13 Spirit adds 1 Skeletal Warrior · +37 Spirit adds 1 Skeletal Frost Mage')
  assert.equal(formatSpiritBreakpoints(nextSpiritBreakpoints(snapshot, army, 30)).additions, 'Next Spirit breakpoints: 30 spare · 1 more Skeletal Warrior fits now · +19 Spirit adds 1 Skeletal Frost Mage')
  const ties = nextSpiritBreakpoints(snapshot, [{ group: 'sniper', count: 1 }, { group: 'reaver', count: 1 }], 0).additions
  assert.deepEqual(ties.map(a => a.name), [...ties.map(a => a.name)].sort((x, y) => x.localeCompare(y)), 'Equal needs sort by name')
  const capped = structuredClone(snapshot)
  group(capped, 'warrior').skill.max_count = 3
  assert.deepEqual(nextSpiritBreakpoints(capped, army, 12).additions.map(a => a.group), ['frost-mage'], 'Groups at max_count are skipped')
  const rhoa = nextSpiritBreakpoints(snapshot, [{ group: 'rhoa-companion', count: 1 }], 500)
  assert.deepEqual(rhoa.additions, [])
  const ranged = plan({ groups: { sniper: { base_spirit: [35, 39] } } })
  assert.deepEqual(nextSpiritBreakpoints(ranged, [{ group: 'sniper', count: 1 }], 36).additions, [{ group: 'sniper', name: 'Skeletal Sniper', minCost: 35, maxCost: 39, extraSpiritNeeded: 3 }], 'Range uses the conservative maximum')
  assert.deepEqual(formatSpiritBreakpoints(nextSpiritBreakpoints(snapshot, [{ group: 'hound', count: 1 }], 100)), { additions: null, passives: null }, 'Nothing to report for a free-only lineup')
})

test('efficiency check reports exact passive savings and unlocked additions only for unallocated passives', () => {
  const snapshot = plan()
  const army = [{ group: 'warrior', count: 4 }, { group: 'frost-mage', count: 1 }, { group: 'wolf-pack', count: 1 }]
  const spentWith = modifiers => army.reduce((total, a) => {
    const g = group(snapshot, a.group)
    return total + calculateArmy([{ name: g.skill.name, count: a.count, free_count: g.freeCount, base_spirit: g.inputs.baseSpirit.value, role: 'Fixture' }], reservationEfficiency(g.skill, modifiers)).max
  }, 0)
  const now = spentWith(snapshot.resources.reservationModifiers)
  assert.equal(now, 2 * 25 + 49 + 60)
  const passives = nextSpiritBreakpoints(snapshot, army, 5).passives
  // Notables: Lord of Horrors (+12% saves 17, fits Warrior), Easy Going (+25% saves 12), Evocational Practitioner (+5% saves 7), The Noble Wolf (+5% saves 7).
  // Small nodes (+2% saves 2, Companion Reservation +8% saves 4) do not unlock a unit at 5 spare and are suppressed while notables remain unallocated.
  assert.deepEqual(passives, [
    { nodeId: 33240, name: 'Lord of Horrors', percent: 12, spiritSaved: 17, fits: ['Skeletal Warrior'] },
    { nodeId: 10315, name: 'Easy Going', percent: 25, spiritSaved: 12, fits: [] },
    { nodeId: 41753, name: 'Evocational Practitioner', percent: 5, spiritSaved: 7, fits: [] },
    { nodeId: 2745, name: 'The Noble Wolf', percent: 5, spiritSaved: 7, fits: [] },
  ])
  for (const p of passives) {
    const modifiers = [...snapshot.resources.reservationModifiers, { id: `passive:${p.nodeId}`, name: p.name, percent: p.percent, scope: p.nodeId === 10315 || p.nodeId === 44699 ? 'companion' : 'minion', source: 'fixture' }]
    assert.equal(p.spiritSaved, now - spentWith(modifiers), p.name)
  }
  // Easy Going fits a 25-Spirit Warrior at 13 spare + 12 saved = 25, using the unreduced Warrior cost.
  assert.deepEqual(nextSpiritBreakpoints(snapshot, army, 13).passives.find(p => p.nodeId === 10315).fits, ['Skeletal Warrior'])
  assert.deepEqual(nextSpiritBreakpoints(snapshot, army, 12).passives.find(p => p.nodeId === 10315).fits, [], '12 + 12 = 24 is short of 25')
  // A small node surfaces immediately when it unlocks +1 minion, deduplicated once per (scope, percent) bucket.
  const smallUnlocks = nextSpiritBreakpoints(snapshot, army, 21).passives
  assert.deepEqual(smallUnlocks.find(p => p.nodeId === 44699), { nodeId: 44699, name: 'Companion Reservation (44699)', percent: 8, spiritSaved: 4, fits: ['Skeletal Warrior'] })
  assert.equal(smallUnlocks.filter(p => p.percent === 2).length, 0, 'At 21 spare, +2% small nodes save 2 (23 < 25) and stay quiet while notables remain')
  const twoPctUnlocks = nextSpiritBreakpoints(snapshot, army, 23).passives.filter(p => p.percent === 2)
  assert.deepEqual(twoPctUnlocks, [{ nodeId: 46171, name: 'Spirit Reservation Efficiency (46171)', percent: 2, spiritSaved: 2, fits: ['Skeletal Warrior'] }], 'Three identical +2% small nodes deduplicate to one representative when unlocking a unit')
  assert.equal(formatSpiritBreakpoints(nextSpiritBreakpoints(snapshot, army, 5)).passives, 'Efficiency check: Lord of Horrors (+12%) saves 17 Spirit (fits +1 Skeletal Warrior) · Easy Going (+25%) saves 12 Spirit · Evocational Practitioner (+5%) saves 7 Spirit · The Noble Wolf (+5%) saves 7 Spirit')
  const lordOnly = plan({ reservation_efficiency: { passives: [33240] } })
  assert.deepEqual(nextSpiritBreakpoints(lordOnly, army, 3).passives.map(p => p.name), ['Easy Going', 'Evocational Practitioner', 'The Noble Wolf'], 'Allocated Lord of Horrors is filtered out while remaining unallocated notables stay')
  const allNotables = plan({ reservation_efficiency: { passives: [33240, 10315, 41753, 2745] } })
  assert.deepEqual(nextSpiritBreakpoints(allNotables, army, 3).passives.map(p => p.nodeId), [46171, 44699], 'When all notables are allocated, one representative +2% small node and Companion Reservation surface')
  const allAllocated = plan({ reservation_efficiency: { passives: [33240, 10315, 41753, 2745, 46171, 49107, 54562, 44699] } })
  assert.deepEqual(nextSpiritBreakpoints(allAllocated, army, 3).passives, [], 'Allocated passives are never suggested again')
  assert.deepEqual(nextSpiritBreakpoints(snapshot, [{ group: 'warrior', count: 4 }], 3).passives.map(p => p.name), ['Lord of Horrors', 'Evocational Practitioner', 'The Noble Wolf'], 'Companion passives save nothing without a Companion')
  assert.deepEqual(nextSpiritBreakpoints(snapshot, [{ group: 'warrior', count: 2 }, { group: 'hound', count: 1 }], 3).passives, [], 'Free-only lineups save nothing')
})

test('ranked candidates report breakpoints consistent with their own reserved Spirit and without semicolons', () => {
  const overrides = { ...base, spirit: 150, bones_of_ullr_efficiency_percent: 22 }
  const result = compareMinionOptions(journal, research, { overrides, metric: 'averageDps' })
  assert.ok(result.rows.length)
  for (const { candidate } of result.rows) {
    const breakpoints = nextSpiritBreakpoints(result.snapshot, candidate.allocations, candidate.resources.spirit.remaining)
    for (const a of breakpoints.additions) {
      const g = group(result.snapshot, a.group)
      const allocation = candidate.allocations.find(x => x.group === a.group)
      const before = calculateArmy([{ name: g.skill.name, count: allocation.count, free_count: g.freeCount, base_spirit: g.inputs.baseSpirit.value, role: 'Fixture' }], reservationEfficiency(g.skill, result.snapshot.resources.reservationModifiers)).max
      const after = calculateArmy([{ name: g.skill.name, count: allocation.count + 1, free_count: g.freeCount, base_spirit: g.inputs.baseSpirit.value, role: 'Fixture' }], reservationEfficiency(g.skill, result.snapshot.resources.reservationModifiers)).max
      assert.equal(a.extraSpiritNeeded, Math.max(0, after - before - candidate.resources.spirit.remaining))
    }
    const lines = formatSpiritBreakpoints(breakpoints)
    for (const line of [lines.additions, lines.passives]) if (line) assert.doesNotMatch(line, /;/)
  }
})
