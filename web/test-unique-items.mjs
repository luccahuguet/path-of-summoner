import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { comparisonCacheKey } from './src/comparison-cache.ts'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'
import {
  canonicalUniqueIds,
  clearUniquesFromOverrides,
  findUniqueSceptreConflict,
  findUniqueSlotConflicts,
  formatUniqueItemsBadge,
  formatUniqueItemsSummary,
  formatUniqueSceptreOverlapWarning,
  formatUniqueSceptreSwitchNotice,
  getUniqueItem,
  isUniqueItemId,
  normalizeUniqueIds,
  resolveUniqueSelection,
  toggleUniqueInOverrides,
  uniqueItemIds,
  uniqueItems,
  uniqueItemsByUiGroup,
  uniqueMidpoint,
  uniqueSlotGroupOrder,
  validateUniqueIds,
} from './src/unique-items.ts'

const research = loadResolvedMinionCatalog()
const journal = createDefaultPlanningJournal()
const distDir = fileURLToPath(new URL('./dist/', import.meta.url))
const chrome = [process.env.CHROME_BIN, 'google-chrome', 'chromium', 'chromium-browser']
  .filter(Boolean)
  .find(command => spawnSync(command, ['--version']).status === 0)
const contentTypes = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
}

test('all 21 Class A unique items have verified IDs, conservative midpoints, valid source URLs, and zero semicolons', () => {
  assert.equal(uniqueItems.length, 21)
  assert.equal(uniqueItemIds.length, 21)
  assert.equal(new Set(uniqueItems.map(u => u.id)).size, 21)
  assert.equal(uniqueItemsByUiGroup.length, uniqueSlotGroupOrder.length)
  assert.equal(uniqueItemsByUiGroup.reduce((sum, g) => sum + g.items.length, 0), 21)

  assert.equal(uniqueMidpoint(1, 2), 1)
  assert.equal(uniqueMidpoint(2, 3), 2)
  assert.equal(uniqueMidpoint(10, 15), 12)
  assert.equal(uniqueMidpoint(40, 45), 42)
  assert.equal(uniqueMidpoint(30, 35), 32)
  assert.equal(uniqueMidpoint(15, 23), 19)
  assert.equal(uniqueMidpoint(28, 35), 31)
  assert.equal(uniqueMidpoint(56, 70), 63)

  const expectedEffects = {
    'enfolding-dawn': { spirit: 100 },
    'bones-of-ullr': { bones_of_ullr_efficiency_percent: 25 },
    'soul-mantle': { spirit: 75 },
    'pariahs-embrace': { spirit: 50 },
    'silks-of-veneration': { spirit: 40 },
    'gloamgown': { spirit: 35 },
    'waveshaper': { spirit: 30 },
    'chober-chaber': { spirit: 50, gem_level_bonus: 2 },
    'trenchtimbre': { gem_level_bonus: 1 },
    'bonemeld': { gem_level_bonus: 1 },
    'carrion-call': { ally_damage_percent: 25, minion_life_percent: 25 },
    'leer-cast': { ally_damage_percent: 50 },
    'heartbound-loop': { minion_life_percent: 12 },
    'siegebreaker': { minion_life_percent: 25 },
    'beacon-of-azis': { spirit: 42 },
    'ligurium-talisman': { spirit: 32 },
    'ventors-gamble': { spirit: 10 },
    'prism-guardian': { spirit: 50 },
    'guiding-palm-fire': { ally_added_attack_fire: [19, 31] },
    'guiding-palm-cold': { ally_added_attack_cold: [19, 31] },
    'guiding-palm-lightning': { ally_added_attack_lightning: [1, 63] },
  }

  for (const item of uniqueItems) {
    assert.equal(isUniqueItemId(item.id), true)
    assert.equal(getUniqueItem(item.id), item)
    assert.deepEqual(item.effects, expectedEffects[item.id], `${item.id} midpoint effects`)
    assert.match(item.sourceUrl, /^https:\/\//, `${item.id} must carry a direct HTTPS source URL`)
    assert.equal(item.patch, '1.0.0')
    assert.equal(item.confidence, 'high')
    for (const text of [item.name, item.baseType, item.rolledRangeText, item.midpointSummary, item.unscoredNote ?? '', item.sourceLabel]) {
      assert.ok(!text.includes(';'), `${item.id} copy must not contain semicolons: ${text}`)
    }
  }

  assert.equal(isUniqueItemId('vis-mortis'), false, 'Class B Vis Mortis must not be in the Class A picker')
  assert.equal(isUniqueItemId('kaoms-heart'), false, 'Class C Kaom\'s Heart must not be in the Class A picker')
  assert.equal(isUniqueItemId('alphas-howl'), false, 'Class B Alpha\'s Howl must not be in the Class A picker')

  // Sceptre-replacing uniques explicitly warn users to subtract replaced sceptre Spirit and rare sceptre ally mods
  for (const id of ['chober-chaber', 'guiding-palm-fire', 'guiding-palm-cold', 'guiding-palm-lightning']) {
    const note = getUniqueItem(id).unscoredNote
    assert.match(note, /Total Spirit/, `${id} unscoredNote must mention Total Spirit`)
    assert.match(note, /Sceptre ally mods/, `${id} unscoredNote must mention Sceptre ally mods`)
    assert.match(note, /subtract/i, `${id} unscoredNote must remind to subtract replaced sceptre Spirit`)
  }
})

test('midpoint deltas apply, replace, remove, clamp safely, and preserve manual edits without double-counting', () => {
  const start = { ...publicDefaultInputs, spirit: 100, gem_level_bonus: 0 }

  // Enfolding Dawn (+100 Spirit): 100 -> 200
  const withDawn = toggleUniqueInOverrides(start, 'enfolding-dawn', true)
  assert.equal(withDawn.overrides.spirit, 200)
  assert.deepEqual(withDawn.overrides.uniques, ['enfolding-dawn'])

  // Swap Enfolding Dawn -> Pariah's Embrace (+50 Spirit): 200 -> 150
  const withPariah = toggleUniqueInOverrides(withDawn.overrides, 'pariahs-embrace', true)
  assert.equal(withPariah.overrides.spirit, 150)
  assert.deepEqual(withPariah.overrides.uniques, ['pariahs-embrace'])
  assert.deepEqual(withPariah.removed.map(u => u.id), ['enfolding-dawn'])

  // Manual edit (+30 campaign Spirit -> 180), then remove Pariah's Embrace (-50 -> 130)
  const manualEdited = { ...withPariah.overrides, spirit: 180 }
  const afterRemove = toggleUniqueInOverrides(manualEdited, 'pariahs-embrace', false)
  assert.equal(afterRemove.overrides.spirit, 130)
  assert.equal(afterRemove.overrides.uniques, undefined)

  // Clamping: lowering Spirit manually to 20 then removing Enfolding Dawn (-100) clamps to 0 (never negative or NaN)
  const clamped = toggleUniqueInOverrides({ ...withDawn.overrides, spirit: 20 }, 'enfolding-dawn', false)
  assert.equal(clamped.overrides.spirit, 0)
  assert.equal(Number.isNaN(clamped.overrides.spirit), false)

  // Bones of Ullr (25% Undead efficiency)
  const withUllr = toggleUniqueInOverrides(start, 'bones-of-ullr', true)
  assert.equal(withUllr.overrides.bones_of_ullr_efficiency_percent, 25)
  assert.deepEqual(withUllr.overrides.uniques, ['bones-of-ullr'])

  // Carrion Call (+25% Damage, +25% Minion Life) + Leer Cast (+50% Damage) stack additively -> 75% Dmg, 25% Life
  const withCarrion = toggleUniqueInOverrides(start, 'carrion-call', true)
  assert.deepEqual(withCarrion.overrides.sceptre_mods, { ally_damage_percent: 25, minion_life_percent: 25 })
  const withCarrionAndLeer = toggleUniqueInOverrides(withCarrion.overrides, 'leer-cast', true)
  assert.deepEqual(withCarrionAndLeer.overrides.sceptre_mods, { ally_damage_percent: 75, minion_life_percent: 25 })

  // Removing Carrion Call leaves Leer Cast's 50% Damage cleanly
  const onlyLeer = toggleUniqueInOverrides(withCarrionAndLeer.overrides, 'carrion-call', false)
  assert.deepEqual(onlyLeer.overrides.sceptre_mods, { ally_damage_percent: 50 })

  // Trenchtimbre (+1 Minion level) + Bonemeld (+1 Minion level) -> +2 Minion levels
  const withTrench = toggleUniqueInOverrides(start, 'trenchtimbre', true)
  assert.equal(withTrench.overrides.gem_level_bonus, 1)
  const withTrenchAndBonemeld = toggleUniqueInOverrides(withTrench.overrides, 'bonemeld', true)
  assert.equal(withTrenchAndBonemeld.overrides.gem_level_bonus, 2)

  // Guiding Palm Fire -> Cold -> Lightning replace cleanly and switch Rattling Sceptre to Other (0 free Warriors)
  const withFire = toggleUniqueInOverrides({ ...start, free_warriors_from_sceptre: 2 }, 'guiding-palm-fire', true)
  assert.equal(withFire.switchedSceptreToOther, true)
  assert.equal(withFire.overrides.free_warriors_from_sceptre, 0)
  assert.deepEqual(withFire.overrides.sceptre_mods, { ally_added_attack_fire: [19, 31] })

  const withCold = toggleUniqueInOverrides(withFire.overrides, 'guiding-palm-cold', true)
  assert.deepEqual(withCold.overrides.sceptre_mods, { ally_added_attack_cold: [19, 31] })
  assert.deepEqual(withCold.overrides.uniques, ['guiding-palm-cold'])

  const withLightning = toggleUniqueInOverrides(withCold.overrides, 'guiding-palm-lightning', true)
  assert.deepEqual(withLightning.overrides.sceptre_mods, { ally_added_attack_lightning: [1, 63] })
  assert.deepEqual(withLightning.overrides.uniques, ['guiding-palm-lightning'])

  // Unequipping Guiding Palm Lightning removes sceptre_mods completely
  const clearedPalm = toggleUniqueInOverrides(withLightning.overrides, 'guiding-palm-lightning', false)
  assert.equal(clearedPalm.overrides.sceptre_mods, undefined)

  // Added range clamping when user manually reduced range below unique midpoint
  const rangeClamped = toggleUniqueInOverrides(
    { ...withFire.overrides, sceptre_mods: { ally_added_attack_fire: [25, 25] } },
    'guiding-palm-fire',
    false,
  )
  assert.equal(rangeClamped.overrides.sceptre_mods, undefined, 'Clamped [6, 0] normalizes min<=max to [0, 0] and deletes cleanly')

  // Clear removes all uniques and subtracts all midpoints cleanly
  const multi = toggleUniqueInOverrides(withDawn.overrides, 'bones-of-ullr', true).overrides
  const clearedAll = clearUniquesFromOverrides(multi)
  assert.equal(clearedAll.overrides.spirit, 100)
  assert.equal(clearedAll.overrides.bones_of_ullr_efficiency_percent, 0)
  assert.equal(clearedAll.overrides.uniques, undefined)

  // Decimal precision preserved on ally/minion mod fields (12.5% + 25% = 37.5%, never silently rounded)
  const withDecimalStart = {
    ...start,
    sceptre_mods: {
      ally_damage_percent: 12.5,
      minion_life_percent: 12.1,
      ally_added_attack_fire: [1.5, 4.5],
    },
  }
  const withDecimalCarrion = toggleUniqueInOverrides(withDecimalStart, 'carrion-call', true)
  assert.equal(withDecimalCarrion.overrides.sceptre_mods.ally_damage_percent, 37.5)
  assert.equal(withDecimalCarrion.overrides.sceptre_mods.minion_life_percent, 37.1)
  const afterDecimalCarrionRemoved = toggleUniqueInOverrides(withDecimalCarrion.overrides, 'carrion-call', false)
  assert.equal(afterDecimalCarrionRemoved.overrides.sceptre_mods.ally_damage_percent, 12.5)
  assert.equal(afterDecimalCarrionRemoved.overrides.sceptre_mods.minion_life_percent, 12.1)

  const withDecimalPalm = toggleUniqueInOverrides(withDecimalStart, 'guiding-palm-fire', true)
  assert.deepEqual(withDecimalPalm.overrides.sceptre_mods.ally_added_attack_fire, [20.5, 35.5])
  const afterDecimalPalmRemoved = toggleUniqueInOverrides(withDecimalPalm.overrides, 'guiding-palm-fire', false)
  assert.deepEqual(afterDecimalPalmRemoved.overrides.sceptre_mods.ally_added_attack_fire, [1.5, 4.5])
})

test('slot exclusivity: 2 rings coexist, Chober Chaber clears weapon/sceptre/offhand and switches Stoic/Rattling to Other', () => {
  // Two distinct rings coexist
  const withVentors = toggleUniqueInOverrides({ ...publicDefaultInputs, spirit: 100 }, 'ventors-gamble', true)
  assert.equal(withVentors.overrides.spirit, 110)
  const withTwoRings = toggleUniqueInOverrides(withVentors.overrides, 'heartbound-loop', true)
  assert.deepEqual(withTwoRings.overrides.uniques, ['heartbound-loop', 'ventors-gamble'])
  assert.equal(withTwoRings.overrides.spirit, 110)
  assert.deepEqual(withTwoRings.overrides.sceptre_mods, { minion_life_percent: 12 })

  // 1H weapon + off-hand unique pair fills both hands and switches Rattling/Stoic sceptre to Other (preventing 3 hand items)
  // Case 1: Rattling Sceptre + Trenchtimbre (OK) -> + Prism Guardian (both hands full -> Other)
  const rattlingBase = { ...publicDefaultInputs, spirit: 100, gem_level_bonus: 0, free_warriors_from_sceptre: 2 }
  const rattlingWithTrench = toggleUniqueInOverrides(rattlingBase, 'trenchtimbre', true)
  assert.equal(rattlingWithTrench.switchedSceptreToOther, false)
  assert.equal(rattlingWithTrench.sceptreConflict, undefined)
  assert.equal(rattlingWithTrench.overrides.free_warriors_from_sceptre, 2)

  const rattlingWithTrenchAndPrism = toggleUniqueInOverrides(rattlingWithTrench.overrides, 'prism-guardian', true)
  assert.deepEqual(rattlingWithTrenchAndPrism.overrides.uniques, ['prism-guardian', 'trenchtimbre'])
  assert.equal(rattlingWithTrenchAndPrism.overrides.spirit, 150)
  assert.equal(rattlingWithTrenchAndPrism.overrides.gem_level_bonus, 1)
  assert.equal(rattlingWithTrenchAndPrism.overrides.free_warriors_from_sceptre, 0)
  assert.equal(rattlingWithTrenchAndPrism.switchedSceptreToOther, true)
  assert.equal(rattlingWithTrenchAndPrism.sceptreConflict?.kind, 'hands-full')
  const handsFullNotice = formatUniqueSceptreSwitchNotice(rattlingWithTrenchAndPrism.sceptreConflict)
  assert.match(handsFullNotice, /Trenchtimbre and Prism Guardian fill both hands/)
  assert.match(handsFullNotice, /Subtract any replaced sceptre's Spirit from Total Spirit/)
  assert.match(handsFullNotice, /Sceptre ally mods/)
  assert.doesNotMatch(handsFullNotice, /;/)
  const handsFullOverlap = formatUniqueSceptreOverlapWarning(rattlingWithTrenchAndPrism.sceptreConflict)
  assert.match(handsFullOverlap, /Trenchtimbre and Prism Guardian fill both hands, so a Rattling or Stoic sceptre cannot be worn/)
  assert.doesNotMatch(handsFullOverlap, /;/)

  // Case 2: Rattling Sceptre + Carrion Call (OK) -> + Trenchtimbre (reverse order, both hands full -> Other)
  const rattlingWithCarrion = toggleUniqueInOverrides(rattlingBase, 'carrion-call', true)
  assert.equal(rattlingWithCarrion.switchedSceptreToOther, false)
  assert.equal(rattlingWithCarrion.overrides.free_warriors_from_sceptre, 2)
  const rattlingWithCarrionAndTrench = toggleUniqueInOverrides(rattlingWithCarrion.overrides, 'trenchtimbre', true)
  assert.equal(rattlingWithCarrionAndTrench.switchedSceptreToOther, true)
  assert.equal(rattlingWithCarrionAndTrench.overrides.free_warriors_from_sceptre, 0)
  assert.equal(rattlingWithCarrionAndTrench.sceptreConflict?.kind, 'hands-full')

  // Case 3: Stoic Sceptre (Discipline Lv 7) + Trenchtimbre -> + Carrion Call switches Stoic Discipline off cleanly
  const stoicBase = { ...publicDefaultInputs, spirit: 100, gem_level_bonus: 0, free_warriors_from_sceptre: 0, discipline_level: 7 }
  const stoicWithTrench = toggleUniqueInOverrides(stoicBase, 'trenchtimbre', true)
  assert.equal(stoicWithTrench.switchedSceptreToOther, false)
  assert.equal(stoicWithTrench.overrides.discipline_level, 7)

  const stoicWithTrenchAndCarrion = toggleUniqueInOverrides(stoicWithTrench.overrides, 'carrion-call', true)
  assert.deepEqual(stoicWithTrenchAndCarrion.overrides.uniques, ['carrion-call', 'trenchtimbre'])
  assert.equal(stoicWithTrenchAndCarrion.overrides.gem_level_bonus, 1)
  assert.equal(stoicWithTrenchAndCarrion.overrides.free_warriors_from_sceptre, 0)
  assert.equal(stoicWithTrenchAndCarrion.overrides.discipline_level, undefined)
  assert.equal(stoicWithTrenchAndCarrion.switchedSceptreToOther, true)
  assert.equal(stoicWithTrenchAndCarrion.sceptreConflict?.kind, 'hands-full')

  // Case 4: Stoic Sceptre (Discipline Lv 7) + Prism Guardian -> + Trenchtimbre switches Stoic Discipline off cleanly
  const stoicWithPrism = toggleUniqueInOverrides(stoicBase, 'prism-guardian', true)
  assert.equal(stoicWithPrism.switchedSceptreToOther, false)
  assert.equal(stoicWithPrism.overrides.discipline_level, 7)
  const stoicWithPrismAndTrench = toggleUniqueInOverrides(stoicWithPrism.overrides, 'trenchtimbre', true)
  assert.equal(stoicWithPrismAndTrench.switchedSceptreToOther, true)
  assert.equal(stoicWithPrismAndTrench.overrides.discipline_level, undefined)

  // Chober Chaber (2H) clears Trenchtimbre + Carrion Call cleanly, and clears active Stoic Discipline when equipped directly
  const withChoberFromPair = toggleUniqueInOverrides(stoicWithTrenchAndCarrion.overrides, 'chober-chaber', true)
  assert.deepEqual(withChoberFromPair.overrides.uniques, ['chober-chaber'])
  assert.deepEqual(withChoberFromPair.removed.map(u => u.id), ['carrion-call', 'trenchtimbre'])
  assert.equal(withChoberFromPair.overrides.spirit, 150)
  assert.equal(withChoberFromPair.overrides.gem_level_bonus, 2)
  assert.equal(withChoberFromPair.overrides.sceptre_mods, undefined)
  assert.equal(withChoberFromPair.overrides.free_warriors_from_sceptre, 0)
  assert.equal(withChoberFromPair.overrides.discipline_level, undefined)

  const withChoberFromStoic = toggleUniqueInOverrides(stoicWithTrench.overrides, 'chober-chaber', true)
  assert.equal(withChoberFromStoic.switchedSceptreToOther, true)
  assert.equal(withChoberFromStoic.overrides.discipline_level, undefined)
  assert.equal(withChoberFromStoic.sceptreConflict?.kind, 'two-handed')
  const choberNotice = formatUniqueSceptreSwitchNotice(withChoberFromStoic.sceptreConflict)
  assert.match(choberNotice, /Chober Chaber is two-handed/)
  assert.match(choberNotice, /Subtract any replaced sceptre's Spirit from Total Spirit/)
  assert.match(choberNotice, /Sceptre ally mods/)
  assert.doesNotMatch(choberNotice, /;/)

  const palmConflict = findUniqueSceptreConflict(['guiding-palm-fire'])
  assert.equal(palmConflict?.kind, 'shrine-sceptre')
  const palmNotice = formatUniqueSceptreSwitchNotice(palmConflict)
  assert.match(palmNotice, /Guiding Palm \(Fire\) is a Shrine Sceptre/)
  assert.match(palmNotice, /Subtract any replaced sceptre's Spirit from Total Spirit/)
  assert.match(palmNotice, /Sceptre ally mods/)
  assert.doesNotMatch(palmNotice, /;/)

  // Equipping Prism Guardian (offhand) clears two-handed Chober Chaber cleanly
  const withPrism = toggleUniqueInOverrides(withChoberFromPair.overrides, 'prism-guardian', true)
  assert.deepEqual(withPrism.overrides.uniques, ['prism-guardian'])
  assert.equal(withPrism.overrides.spirit, 150) // 150 - 50 + 50
  assert.equal(withPrism.overrides.gem_level_bonus, 0) // 2 - 2

  // 2-hand limit: Trenchtimbre + Guiding Palm Fire + Carrion Call drops the conflicting 3rd hand item
  const twoHands = resolveUniqueSelection(['trenchtimbre', 'guiding-palm-fire'], 'carrion-call', true)
  assert.deepEqual(twoHands.nextIds, ['carrion-call', 'trenchtimbre'])
  assert.deepEqual(twoHands.removed.map(u => u.id), ['guiding-palm-fire'])

  // Validation rejects invalid IDs, duplicates, same-slot conflicts, 2H conflicts, and 3-hand combinations
  assert.equal(validateUniqueIds(undefined), undefined)
  assert.equal(validateUniqueIds([]), undefined)
  assert.deepEqual(validateUniqueIds(['enfolding-dawn', 'bones-of-ullr']), ['bones-of-ullr', 'enfolding-dawn'])
  assert.deepEqual(normalizeUniqueIds([]), [])
  assert.equal(canonicalUniqueIds([]), undefined)
  assert.throws(() => validateUniqueIds(['fake-unique']), /Unknown unique item/)
  assert.throws(() => validateUniqueIds(['enfolding-dawn', 'enfolding-dawn']), /Duplicate unique item/)
  assert.throws(() => validateUniqueIds(['enfolding-dawn', 'pariahs-embrace']), /Only 1 Body Armour unique/)
  assert.throws(() => validateUniqueIds(['chober-chaber', 'carrion-call']), /two-handed/)
  assert.throws(() => validateUniqueIds(['chober-chaber', 'guiding-palm-fire']), /two-handed/)
  assert.throws(() => validateUniqueIds(['trenchtimbre', 'guiding-palm-fire', 'carrion-call']), /At most two hand-slot uniques/)
  assert.equal(findUniqueSlotConflicts(['heartbound-loop', 'ventors-gamble']).length, 0)
  assert.equal(formatUniqueItemsBadge(['enfolding-dawn', 'bones-of-ullr']), 'Enfolding Dawn · Bones of Ullr')
  assert.equal(formatUniqueItemsBadge(['enfolding-dawn', 'bones-of-ullr', 'leer-cast']), 'Enfolding Dawn · Bones of Ullr (+1 more)')
  assert.match(formatUniqueItemsSummary(['enfolding-dawn', 'bones-of-ullr']), /Enfolding Dawn \(\+100 Spirit\) · Bones of Ullr \(25% Undead reservation efficiency\)/)
})

test('ZERO double-counting: PlanningOverrides.uniques never alters calculateArmy or search rankings beyond the editable inputs', () => {
  const withoutUniques = compareMinionOptions(journal, research, {
    objective: 'balanced',
    overrides: {
      ...publicDefaultInputs,
      spirit: 200,
      bones_of_ullr_efficiency_percent: 25,
      gem_level_bonus: 1,
      sceptre_mods: { ally_damage_percent: 25, minion_life_percent: 25 },
    },
  })
  const withUniques = compareMinionOptions(journal, research, {
    objective: 'balanced',
    overrides: {
      ...publicDefaultInputs,
      spirit: 200,
      bones_of_ullr_efficiency_percent: 25,
      gem_level_bonus: 1,
      sceptre_mods: { ally_damage_percent: 25, minion_life_percent: 25 },
      uniques: ['enfolding-dawn', 'bones-of-ullr', 'bonemeld', 'carrion-call'],
    },
  })

  assert.equal(withUniques.rows.length, withoutUniques.rows.length)
  assert.deepEqual(
    withUniques.rows.slice(0, 5).map(r => ({
      allocations: r.candidate.allocations,
      fitScore: r.fitScore,
      spirit: r.candidate.resources.spirit,
      damage: r.candidate.metrics.damage,
      durability: r.candidate.metrics.durability,
    })),
    withoutUniques.rows.slice(0, 5).map(r => ({
      allocations: r.candidate.allocations,
      fitScore: r.fitScore,
      spirit: r.candidate.resources.spirit,
      damage: r.candidate.metrics.damage,
      durability: r.candidate.metrics.durability,
    })),
    'Equipped unique provenance IDs must never double-count stats in rankings or Spirit math',
  )
  assert.deepEqual(withUniques.snapshot.resources.uniques, ['bonemeld', 'bones-of-ullr', 'carrion-call', 'enfolding-dawn'])
  assert.deepEqual(withoutUniques.snapshot.resources.uniques, [])

  // Comparison cache key canonicalizes unique order and omits empty array
  assert.equal(
    comparisonCacheKey({ overrides: { ...publicDefaultInputs, uniques: ['enfolding-dawn', 'bones-of-ullr'] } }, journal, research),
    comparisonCacheKey({ overrides: { ...publicDefaultInputs, uniques: ['bones-of-ullr', 'enfolding-dawn'] } }, journal, research),
  )
  assert.equal(
    comparisonCacheKey({ overrides: { ...publicDefaultInputs, uniques: [] } }, journal, research),
    comparisonCacheKey({ overrides: { ...publicDefaultInputs } }, journal, research),
  )
})

test('share URL (uniq=...), Super copy provenance/sources, and default share URL byte-identity', () => {
  const baseState = { metric: 'averageDps', objective: 'balanced', case: 'default', includeSupportVariants: false }

  // Default share URL remains 100% byte-identical (empty string)
  assert.equal(encodeShareUrl({ ...baseState, overrides: publicDefaultInputs }, research), '')
  assert.equal(encodeShareUrl({ ...baseState, overrides: { ...publicDefaultInputs, uniques: [] } }, research), '')

  // Round-trip sorted uniq param alongside filled inputs
  const equippedOverrides = {
    ...publicDefaultInputs,
    spirit: 200,
    bones_of_ullr_efficiency_percent: 25,
    uniques: ['enfolding-dawn', 'bones-of-ullr'],
  }
  const query = encodeShareUrl({ ...baseState, overrides: equippedOverrides }, research)
  assert.equal(query, '?v=4&spirit=200&uniq=bones-of-ullr,enfolding-dawn&ullr=25')

  const decoded = decodeShareUrl(query, research)
  assert.equal(decoded.error, undefined)
  assert.equal(decoded.hasParams, true)
  assert.deepEqual(decoded.state.overrides.uniques, ['bones-of-ullr', 'enfolding-dawn'])
  assert.equal(decoded.state.overrides.spirit, 200)
  assert.equal(decoded.state.overrides.bones_of_ullr_efficiency_percent, 25)
  assert.equal(encodeShareUrl(decoded.state, research), query)

  // Invalid/unknown/conflicting uniq values fail at decode time with specific plain sentences and zero semicolons
  for (const [bad, pattern] of [
    ['?v=1&uniq=', /empty or repeated/],
    ['?v=1&uniq=unknown-unique', /unknown unique/],
    ['?v=1&uniq=enfolding-dawn,enfolding-dawn', /empty or repeated/],
    ['?v=1&uniq=enfolding-dawn,pariahs-embrace', /Only 1 Body Armour unique/],
    ['?v=1&uniq=chober-chaber,trenchtimbre', /Only 1 Weapon unique can be equipped at once \(Chober Chaber, Trenchtimbre\)/],
    ['?v=1&uniq=chober-chaber,carrion-call', /Chober Chaber is two-handed and cannot be equipped with Carrion Call/],
    ['?v=1&uniq=trenchtimbre,guiding-palm-fire,carrion-call', /At most two hand-slot uniques/],
  ]) {
    const res = decodeShareUrl(bad, research)
    assert.equal(res.hasParams, true, bad)
    assert.equal(res.state, undefined, `${bad} must not produce state`)
    assert.match(res.error, /^[A-Z].*\.$/, `${bad} error sentence: ${res.error}`)
    assert.match(res.error, pattern, `${bad} expected specific conflict message, got: ${res.error}`)
    assert.doesNotMatch(res.error, /;/, `${bad} error must have no semicolons`)
  }

  // Super copy includes unique names, rolled midpoints, source links, and unscored caveats
  const resultWithUniques = compareMinionOptions(journal, research, {
    objective: 'balanced',
    overrides: equippedOverrides,
  })
  const md = buildSuperCopyMarkdown({
    result: resultWithUniques,
    rowIndex: 0,
    shareUrl: `https://example.invalid/${query}`,
  })
  assert.match(md, /\*\*Unique items \(preset provenance\)\*\*: Bones of Ullr \(25% Undead reservation efficiency\) · Enfolding Dawn \(\+100 Spirit\)/)
  assert.match(md, /never double-counted/)
  assert.match(md, /Unique item: Enfolding Dawn \(Pilgrim Vestments\)/)
  assert.match(md, /Unique item: Bones of Ullr \(Lattice Sandals\)/)
  assert.match(md, /src\/Data\/Uniques\/body\.lua/)
  assert.match(md, /src\/Data\/Uniques\/boots\.lua/)
  assert.match(md, /Unscored unique item effects: Enfolding Dawn: No inherent bonus from Intelligence stays unmodeled\./)

  // Super copy without uniques omits unique lines cleanly
  const defaultResult = compareMinionOptions(journal, research, { objective: 'balanced', overrides: publicDefaultInputs })
  const defaultMd = buildSuperCopyMarkdown({ result: defaultResult, rowIndex: 0 })
  assert.doesNotMatch(defaultMd, /Unique items \(preset provenance\)/)
  assert.doesNotMatch(defaultMd, /Unscored unique item effects/)

  // Normalization rejects invalid uniques cleanly
  assert.throws(() => normalizeMinionPlanning(journal, research, { uniques: ['not-a-unique'] }), /Unknown unique item/)
  assert.throws(() => normalizeMinionPlanning(journal, research, { uniques: ['enfolding-dawn', 'soul-mantle'] }), /Only 1 Body Armour unique/)

  // Exported JSON/YAML planning files with uniques round-trip through CLI minion-estimates.mjs cleanly
  const dir = mkdtempSync(join(tmpdir(), 'pos-uniques-cli-'))
  try {
    const jsonPath = join(dir, 'planning.json')
    writeFileSync(jsonPath, JSON.stringify(equippedOverrides, null, 2))
    const cliOut = execFileSync(process.execPath, ['minion-estimates.mjs', '--planning', jsonPath], {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
    })
    assert.match(cliOut, /Unique items \(preset provenance\): Bones of Ullr \(25% Undead reservation efficiency\) · Enfolding Dawn \(\+100 Spirit\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function serveDist() {
  assert.ok(existsSync(join(distDir, 'index.html')), `${join(distDir, 'index.html')} is missing. Run npm run build first.`)
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
    const filePath = join(distDir, normalize(relativePath))
    if (!filePath.startsWith(distDir) || !existsSync(filePath)) {
      response.statusCode = 404
      response.end('Not found')
      return
    }
    response.setHeader('Content-Type', contentTypes[extname(filePath)] ?? 'application/octet-stream')
    response.end(readFileSync(filePath))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return { origin: `http://127.0.0.1:${port}`, close: () => new Promise(resolve => server.close(resolve)) }
}

async function startCdp(directory) {
  const browser = spawn(
    chrome,
    ['--headless', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  const exited = new Promise(resolve => browser.once('exit', resolve).once('error', resolve))
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = ''
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for Chrome DevTools:\n${stderr}`)), 15000)
    browser.stderr.on('data', chunk => {
      stderr += chunk
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/)
      if (match) {
        clearTimeout(timer)
        browser.stderr.resume()
        resolve(match[1])
      }
    })
    browser.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`Chrome exited before DevTools opened (${code})`))
    })
  })
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  let nextId = 1
  const pending = new Map()
  const listeners = new Map()
  ws.addEventListener('message', event => {
    const message = JSON.parse(String(event.data))
    if (message.id && pending.has(message.id)) {
      const entry = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) entry.reject(new Error(`CDP ${message.error.message}`))
      else entry.resolve(message.result)
      return
    }
    if (message.method && message.sessionId && listeners.has(message.sessionId)) {
      listeners.get(message.sessionId)(message)
    }
  })
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }))
  })
  const evaluate = async (sessionId, expression) => {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text)
    return response.result?.value
  }
  const until = async (sessionId, expression, label, timeoutMs = 30000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await evaluate(sessionId, expression)) return
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error(`Timed out waiting for ${label}`)
  }
  const openPage = async (url, { width, height, mobile }) => {
    const { browserContextId } = await send('Target.createBrowserContext')
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const errors = []
    listeners.set(sessionId, message => {
      if (message.method === 'Runtime.exceptionThrown') {
        errors.push(`exception: ${message.params?.exceptionDetails?.exception?.description ?? message.params?.exceptionDetails?.text}`)
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
        errors.push(`console.error: ${(message.params.args ?? []).map(a => a.value ?? a.description).join(' ')}`)
      }
    })
    await send('Page.enable', {}, sessionId)
    await send('Runtime.enable', {}, sessionId)
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, sessionId)
    await send('Page.navigate', { url }, sessionId)
    await until(sessionId, `document.readyState === 'complete' && Boolean(document.querySelector('#minion-planning'))`, `page load at ${width}px`)
    return {
      sessionId,
      errors,
      reload: async (nextUrl) => {
        await send('Page.navigate', { url: nextUrl }, sessionId)
        await until(sessionId, `document.readyState === 'complete' && Boolean(document.querySelector('#minion-planning'))`, `reload at ${width}px`)
      },
      close: () => {
        listeners.delete(sessionId)
        return send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
      },
    }
  }
  const close = async () => {
    try { ws.close() } catch {}
    browser.kill()
    await exited
  }
  return { send, evaluate, until, openPage, close }
}

test('real Chrome 4-viewport verification (390, 1279, 1280, 1607 px): drawer UX, Enfolding Dawn + Bones of Ullr, share URL, Chober Chaber sceptre switch, Save/Restore, Reset, 0 overflow, 0 console errors', { timeout: 120000 }, async t => {
  if (!chrome) {
    t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check')
    return
  }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-uniques-chrome-'))
  const server = await serveDist()
  const cdp = await startCdp(directory)
  t.after(async () => {
    await cdp.close()
    await server.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const viewports = [
    { width: 390, height: 844, mobile: true },
    { width: 1279, height: 800, mobile: false },
    { width: 1280, height: 900, mobile: false },
    { width: 1607, height: 900, mobile: false },
  ]
  const settledExpr = `document.querySelector('.search-progress-heading strong')?.textContent === 'Search complete' && document.querySelectorAll('#generated-minion-options .army-card').length >= 1`

  for (const viewport of viewports) {
    const page = await cdp.openPage(`${server.origin}/`, viewport)
    try {
      await cdp.until(page.sessionId, settledExpr, `initial search settled at ${viewport.width}px`)

      const initial = await cdp.evaluate(page.sessionId, `(() => {
        const drawer = document.querySelector('.unique-items-drawer')
        return {
          exists: Boolean(drawer),
          initiallyClosed: Boolean(drawer && !drawer.open),
          summaryText: drawer?.querySelector(':scope > summary')?.innerText?.trim() ?? '',
          pageOverflowAtRest: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          defaultSearch: location.search,
        }
      })()`)
      assert.equal(initial.exists, true, `${viewport.width}px: unique items drawer exists`)
      assert.equal(initial.initiallyClosed, true, `${viewport.width}px: unique items drawer is closed by default`)
      assert.equal(initial.summaryText, 'Unique items (optional)')
      assert.equal(initial.pageOverflowAtRest, 0, `${viewport.width}px: 0 horizontal overflow at rest`)
      assert.equal(initial.defaultSearch, '', `${viewport.width}px: default URL has no query params`)

      // Open drawer, check all 21 entries + 8 slot groups + source link click does NOT toggle checkbox + 0 overflow
      const openCheck = await cdp.evaluate(page.sessionId, `(async () => {
        const waitFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const drawer = document.querySelector('.unique-items-drawer')
        drawer.querySelector(':scope > summary').click()
        await waitFrame()
        const dawnCheck = document.querySelector('input[name="unique-item-enfolding-dawn"]')
        const dawnSourceLink = document.querySelector('[data-unique-id="enfolding-dawn"] a.unique-item-source')
        let linkPrevented = false
        const handler = e => { linkPrevented = true; e.preventDefault() }
        dawnSourceLink.addEventListener('click', handler, { once: true })
        dawnSourceLink.click()
        await waitFrame()
        return {
          isOpen: drawer.open,
          slotGroupCount: drawer.querySelectorAll('[data-unique-slot-group]').length,
          uniqueRowCount: drawer.querySelectorAll('[data-unique-id]').length,
          uniqueHint: drawer.querySelector('.unique-items-hint')?.innerText?.trim() ?? '',
          linkInsideLabel: Boolean(dawnSourceLink.closest('label')),
          linkTarget: dawnSourceLink.getAttribute('target'),
          linkRel: dawnSourceLink.getAttribute('rel'),
          linkPrevented,
          dawnCheckedAfterLinkClick: dawnCheck.checked,
          drawerOverflow: drawer.scrollWidth - drawer.clientWidth,
          pageOverflowOpen: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })()`)
      assert.equal(openCheck.isOpen, true)
      assert.equal(openCheck.slotGroupCount, 8, `${viewport.width}px: 8 gear slot groups`)
      assert.equal(openCheck.uniqueRowCount, 21, `${viewport.width}px: 21 Class A unique items`)
      assert.match(openCheck.uniqueHint, /Spirit helper/, `${viewport.width}px: Spirit helper double-count hint visible`)
      assert.match(openCheck.uniqueHint, /Stage presets include Spirit and \+ Minion skill levels from rare gear/)
      assert.match(openCheck.uniqueHint, /unique Body Armour, Amulet, or Helmet replaces a rare, subtract any Spirit or minion level roll/)
      assert.doesNotMatch(openCheck.uniqueHint, /;/, `${viewport.width}px: Spirit helper hint has zero semicolons`)
      assert.equal(openCheck.linkInsideLabel, false, `${viewport.width}px: source link is not nested inside checkbox label`)
      assert.equal(openCheck.linkTarget, '_blank')
      assert.equal(openCheck.linkRel, 'noopener noreferrer')
      assert.equal(openCheck.linkPrevented, true)
      assert.equal(openCheck.dawnCheckedAfterLinkClick, false, `${viewport.width}px: clicking source link must NOT toggle unique checkbox`)
      assert.equal(openCheck.drawerOverflow, 0, `${viewport.width}px: 0 horizontal overflow inside open unique items drawer`)
      assert.equal(openCheck.pageOverflowOpen, 0, `${viewport.width}px: 0 page horizontal overflow with unique items drawer open`)

      // Select Enfolding Dawn and Bones of Ullr
      await cdp.evaluate(page.sessionId, `(() => {
        document.querySelector('input[name="unique-item-enfolding-dawn"]').click()
        document.querySelector('input[name="unique-item-bones-of-ullr"]').click()
      })()`)

      // Wait for auto-compare to update the share URL with uniq=bones-of-ullr,enfolding-dawn
      await cdp.until(
        page.sessionId,
        `location.search.includes('uniq=bones-of-ullr,enfolding-dawn') && ${settledExpr}`,
        `Enfolding Dawn + Bones of Ullr applied at ${viewport.width}px`,
      )

      const afterPick = await cdp.evaluate(page.sessionId, `(() => {
        const form = document.querySelector('#minion-planning')
        const drawer = document.querySelector('.unique-items-drawer')
        return {
          spirit: form.elements.namedItem('spirit').value,
          ullr: form.elements.namedItem('bones-of-ullr-efficiency').value,
          summaryText: drawer.querySelector(':scope > summary').innerText.trim(),
          clearButtonVisible: Boolean(drawer.querySelector('button[name="clear-unique-items"]')),
          search: location.search,
          pageOverflowAfterPick: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })()`)
      assert.equal(afterPick.spirit, '320', `${viewport.width}px: Enfolding Dawn fills Spirit 220 -> 320`)
      assert.equal(afterPick.ullr, '25', `${viewport.width}px: Bones of Ullr fills Undead efficiency 0 -> 25`)
      assert.equal(afterPick.summaryText, 'Unique items (optional) · Bones of Ullr · Enfolding Dawn')
      assert.equal(afterPick.clearButtonVisible, true)
      assert.match(afterPick.search, /spirit=320/)
      assert.match(afterPick.search, /uniq=bones-of-ullr,enfolding-dawn/)
      assert.match(afterPick.search, /ullr=25/)
      assert.equal(afterPick.pageOverflowAfterPick, 0, `${viewport.width}px: 0 overflow after picking uniques`)

      // On 1280px desktop, also verify slot swap, Chober Chaber sceptre switch, localStorage Save/Restore, and Reset!
      if (viewport.width === 1280) {
        await cdp.evaluate(page.sessionId, `(() => {
          document.querySelector('input[name="sceptre-type"][value="rattling"]').click()
          document.querySelector('input[name="unique-item-pariahs-embrace"]').click()
          document.querySelector('input[name="unique-item-chober-chaber"]').click()
        })()`)
        await cdp.until(
          page.sessionId,
          `location.search.includes('uniq=bones-of-ullr,chober-chaber,pariahs-embrace') && ${settledExpr}`,
          'Pariah\'s Embrace swap + Chober Chaber sceptre switch',
        )
        const afterSwap = await cdp.evaluate(page.sessionId, `(() => {
          const form = document.querySelector('#minion-planning')
          return {
            spirit: form.elements.namedItem('spirit').value,
            bonus: form.elements.namedItem('gem-level-bonus').value,
            sceptreOtherChecked: document.querySelector('input[name="sceptre-type"][value="other"]').checked,
            dawnChecked: document.querySelector('input[name="unique-item-enfolding-dawn"]').checked,
            pariahChecked: document.querySelector('input[name="unique-item-pariahs-embrace"]').checked,
            choberChecked: document.querySelector('input[name="unique-item-chober-chaber"]').checked,
            noticeText: document.querySelector('.unique-sceptre-notice')?.innerText?.trim() ?? '',
            search: location.search,
          }
        })()`)
        assert.equal(afterSwap.spirit, '320', 'Spirit: 320 - 100 (Enfolding Dawn) + 50 (Pariah) + 50 (Chober) = 320')
        assert.equal(afterSwap.bonus, '3', 'Chober Chaber adds +2 to the starting +1 Minion skill levels')
        assert.equal(afterSwap.sceptreOtherChecked, true, 'Chober Chaber switches Rattling Sceptre to Other / no sceptre')
        assert.equal(afterSwap.dawnChecked, false)
        assert.equal(afterSwap.pariahChecked, true)
        assert.equal(afterSwap.choberChecked, true)
        assert.match(afterSwap.noticeText, /Switched Your sceptre to Other \/ no sceptre because Chober Chaber is two-handed/)
        assert.match(afterSwap.noticeText, /Subtract any replaced sceptre's Spirit from Total Spirit/)
        assert.match(afterSwap.noticeText, /Sceptre ally mods/)
        assert.match(afterSwap.search, /fw=0/)
        assert.match(afterSwap.search, /bonus=3/)

        // Save inputs -> reload clean root URL -> verify localStorage restored uniques & inputs without double-counting
        await cdp.evaluate(page.sessionId, `(() => {
          document.querySelector('button[name="save-inputs"]').click()
        })()`)
        await cdp.until(
          page.sessionId,
          `Boolean(localStorage.getItem('path-of-summoner:inputs:v1'))`,
          'saved inputs stored in localStorage',
        )
        const storedRaw = await cdp.evaluate(page.sessionId, `localStorage.getItem('path-of-summoner:inputs:v1')`)
        const storedParsed = JSON.parse(storedRaw)
        assert.deepEqual(storedParsed.uniques, ['bones-of-ullr', 'chober-chaber', 'pariahs-embrace'])
        assert.equal(storedParsed.spirit, 320)
        assert.equal(storedParsed.gem_level_bonus, 3)

        await page.reload(`${server.origin}/`)
        await cdp.until(page.sessionId, settledExpr, 'restored localStorage search settled')
        const restored = await cdp.evaluate(page.sessionId, `(() => {
          const form = document.querySelector('#minion-planning')
          return {
            spirit: form.elements.namedItem('spirit').value,
            ullr: form.elements.namedItem('bones-of-ullr-efficiency').value,
            bonus: form.elements.namedItem('gem-level-bonus').value,
            summaryText: document.querySelector('.unique-items-drawer > summary').innerText.trim(),
            choberChecked: document.querySelector('input[name="unique-item-chober-chaber"]').checked,
          }
        })()`)
        assert.equal(restored.spirit, '320', 'Reloaded Spirit stays 320 without double-counting')
        assert.equal(restored.ullr, '25')
        assert.equal(restored.bonus, '3')
        assert.equal(restored.choberChecked, true)
        assert.match(restored.summaryText, /Bones of Ullr · Chober Chaber \(\+1 more\)/)

        // Reset clears uniques and restores defaults
        await cdp.evaluate(page.sessionId, `(() => {
          document.querySelector('button.setup-sidebar-reset').click()
        })()`)
        await cdp.until(
          page.sessionId,
          `location.search === '' && document.querySelector('#minion-planning').elements.namedItem('spirit').value === '220' && ${settledExpr}`,
          'Reset restores default state and clean URL',
        )
        const afterReset = await cdp.evaluate(page.sessionId, `(() => ({
          summaryText: document.querySelector('.unique-items-drawer > summary').innerText.trim(),
          choberChecked: document.querySelector('input[name="unique-item-chober-chaber"]').checked,
          otherChecked: document.querySelector('input[name="sceptre-type"][value="other"]').checked,
          rattlingChecked: document.querySelector('input[name="sceptre-type"][value="rattling"]').checked,
          stored: localStorage.getItem('path-of-summoner:inputs:v1'),
        }))()`)
        assert.equal(afterReset.summaryText, 'Unique items (optional)')
        assert.equal(afterReset.choberChecked, false)
        assert.equal(afterReset.otherChecked, false)
        assert.equal(afterReset.rattlingChecked, true)
        assert.equal(afterReset.stored, null)

        // 1H weapon + off-hand unique pair with Rattling Sceptre (Trenchtimbre + Prism Guardian) prevents 3 hand items
        const handsFullRattling = await cdp.evaluate(page.sessionId, `(async () => {
          const waitFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          document.querySelector('input[name="sceptre-type"][value="rattling"]').click()
          await waitFrame()
          const drawer = document.querySelector('.unique-items-drawer')
          if (!drawer.open) drawer.querySelector(':scope > summary').click()
          await waitFrame()
          document.querySelector('input[name="unique-item-trenchtimbre"]').click()
          await waitFrame()
          const rattlingAfterTrench = document.querySelector('input[name="sceptre-type"][value="rattling"]').checked
          document.querySelector('input[name="unique-item-prism-guardian"]').click()
          await waitFrame()
          const otherAfterPair = document.querySelector('input[name="sceptre-type"][value="other"]').checked
          const noticeAfterPair = document.querySelector('.unique-sceptre-notice')?.innerText?.trim() ?? ''
          // Manually switching back to Rattling Sceptre while holding both hands shows the 3-hand overlap warning
          document.querySelector('input[name="sceptre-type"][value="rattling"]').click()
          await waitFrame()
          const overlapWarning = document.querySelector('.unique-sceptre-warning')?.innerText?.trim() ?? ''
          return { rattlingAfterTrench, otherAfterPair, noticeAfterPair, overlapWarning }
        })()`)
        assert.equal(handsFullRattling.rattlingAfterTrench, true, '1H Trenchtimbre alone keeps Rattling Sceptre active')
        assert.equal(handsFullRattling.otherAfterPair, true, 'Trenchtimbre + Prism Guardian switches Rattling Sceptre to Other')
        assert.match(handsFullRattling.noticeAfterPair, /Trenchtimbre and Prism Guardian fill both hands/)
        assert.match(handsFullRattling.noticeAfterPair, /Subtract any replaced sceptre's Spirit from Total Spirit/)
        assert.match(handsFullRattling.noticeAfterPair, /Sceptre ally mods/)
        assert.match(handsFullRattling.overlapWarning, /Trenchtimbre and Prism Guardian fill both hands, so a Rattling or Stoic sceptre cannot be worn/)

        // Stoic Sceptre (with Discipline enabled) + Trenchtimbre + Carrion Call switches Stoic Discipline off cleanly
        const handsFullStoic = await cdp.evaluate(page.sessionId, `(async () => {
          const waitFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          document.querySelector('button[name="clear-unique-items"]').click()
          await waitFrame()
          document.querySelector('input[name="sceptre-type"][value="stoic"]').click()
          await waitFrame()
          document.querySelector('input[name="discipline-aura"]').click()
          await waitFrame()
          document.querySelector('input[name="unique-item-trenchtimbre"]').click()
          await waitFrame()
          const stoicAfterTrench = document.querySelector('input[name="sceptre-type"][value="stoic"]').checked
          const discAfterTrench = document.querySelector('input[name="discipline-aura"]')?.checked ?? false
          document.querySelector('input[name="unique-item-carrion-call"]').click()
          await waitFrame()
          const otherAfterPair = document.querySelector('input[name="sceptre-type"][value="other"]').checked
          const noticeAfterPair = document.querySelector('.unique-sceptre-notice')?.innerText?.trim() ?? ''
          document.querySelector('input[name="sceptre-type"][value="stoic"]').click()
          await waitFrame()
          const overlapWarning = document.querySelector('.unique-sceptre-warning')?.innerText?.trim() ?? ''
          return { stoicAfterTrench, discAfterTrench, otherAfterPair, noticeAfterPair, overlapWarning }
        })()`)
        assert.equal(handsFullStoic.stoicAfterTrench, true, '1H Trenchtimbre alone keeps Stoic Sceptre active')
        assert.equal(handsFullStoic.discAfterTrench, true, '1H Trenchtimbre alone keeps Stoic Discipline enabled')
        assert.equal(handsFullStoic.otherAfterPair, true, 'Trenchtimbre + Carrion Call switches Stoic Sceptre to Other')
        assert.match(handsFullStoic.noticeAfterPair, /Trenchtimbre and Carrion Call fill both hands/)
        assert.match(handsFullStoic.noticeAfterPair, /Subtract any replaced sceptre's Spirit from Total Spirit/)
        assert.match(handsFullStoic.noticeAfterPair, /Sceptre ally mods/)
        assert.match(handsFullStoic.overlapWarning, /Trenchtimbre and Carrion Call fill both hands, so a Rattling or Stoic sceptre cannot be worn/)
      }

      assert.deepEqual(page.errors, [], `${viewport.width}px: zero console or page errors`)
    } finally {
      await page.close()
    }
  }
})
