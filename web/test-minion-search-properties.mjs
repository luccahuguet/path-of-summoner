import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmyHits, calculateArmyMetrics, minionFiringUptime } from './src/minion-budget.ts'
import { compareMinionOptions, prepareMinionComparison, rankMinionCandidates } from './src/minion-comparison.ts'
import { evaluateMusterCandidate } from './src/minion-muster.ts'
import { actorsPerCountForSkillGem, baseSpiritForSkillGem, defaultPublicJournal, isUndeadMinion, reservationEfficiency, reservationPassives } from './src/minion-planning.ts'

const research = loadResolvedMinionCatalog()
const allSkills = research.planning_catalog.skills
const allSupports = research.planning_catalog.supports
const passiveIds = reservationPassives.map(p => p.node_id)
const metricsList = ['averageDps', 'singleTarget', 'multipleMobs']
const levelsPool = [1, 5, 7, 8, 9, 11, 13, 16, 20]
const ullrPool = [0, 15, 22]

// Deterministic seeded PRNG (mulberry32). Every failure reports the exact seed for replay.
const BASE_SEED = 0x504f5367
const caseSeed = (suiteOffset, index) => (BASE_SEED + Math.imul(suiteOffset * 1009 + index + 1, 2654435761)) >>> 0
function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const randInt = (rng, min, max) => min + Math.floor(rng() * (max - min + 1))
const pick = (rng, list) => list[Math.floor(rng() * list.length)]
const chance = (rng, probability) => rng() < probability
function sampleWithoutReplacement(rng, list, count) {
  const pool = [...list]
  const chosen = []
  const limit = Math.min(count, pool.length)
  for (let i = 0; i < limit; i++) {
    const idx = Math.floor(rng() * pool.length)
    chosen.push(pool[idx])
    pool.splice(idx, 1)
  }
  return chosen
}

const near = (actual, expected, label, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${label}: ${actual} != ${expected} (diff ${Math.abs(actual - expected)})`)

function assertMetricsNear(actual, expected, label, eps = 1e-9) {
  for (const bucket of ['damage', 'freezePressure']) {
    for (const metric of metricsList) {
      near(actual[bucket][metric], expected[bucket][metric], `${label} ${bucket}.${metric}`, eps)
    }
  }
  near(actual.durability, expected.durability, `${label} durability`, eps)
}

function independentReservationEfficiency(skill, modifiers) {
  let total = 0
  for (const mod of modifiers) {
    const applies =
      mod.scope === 'minion' ? skill.tags.includes('minion')
        : mod.scope === 'undead' ? skill.reservation.scope === 'undead'
          : mod.scope === 'companion' ? skill.tags.includes('companion')
            : mod.scope === 'group' && mod.group === skill.id
    if (applies) total += mod.percent
  }
  return total
}

function assertRowInvariants(row, context, label) {
  const { snapshot, assumptions } = context
  const { candidate } = row
  const groupById = new Map(snapshot.groups.map(g => [g.id, g]))
  const supportByName = new Map(snapshot.catalog.supports.map(s => [s.name, s]))
  const spirit = snapshot.resources.spirit.value
  const requireFull = snapshot.resources.requireFullSupports
  const maxSupportGems = snapshot.resources.maxSupportGems

  // Replay consistency via evaluateMusterCandidate.
  const replayed = evaluateMusterCandidate(snapshot, assumptions, candidate.allocations)
  assert.ok(replayed.candidate !== null, `${label}: replay rejected (${replayed.reasons.join(', ')})`)
  assert.deepEqual(replayed.reasons, [], `${label}: replay reasons`)
  assertMetricsNear(candidate.metrics, replayed.candidate.metrics, `${label} replay`)
  assert.deepEqual(candidate.resources.spirit, replayed.candidate.resources.spirit, `${label}: replay spirit`)
  assert.deepEqual(candidate.scenario, replayed.candidate.scenario, `${label}: replay scenario`)

  // 1. Spirit budget and independent per-group discounted cost calculation.
  let expectedMinSpirit = 0
  let expectedMaxSpirit = 0
  let companionCount = 0
  let totalSupports = 0
  const seenGroups = new Set()

  for (let i = 0; i < candidate.allocations.length; i++) {
    const alloc = candidate.allocations[i]
    const group = groupById.get(alloc.group)
    assert.ok(group, `${label}: unknown group ${alloc.group}`)
    assert.ok(!seenGroups.has(alloc.group), `${label}: duplicate group ${alloc.group}`)
    seenGroups.add(alloc.group)
    assert.equal(group.eligible, true, `${label}: ineligible group ${alloc.group}`)
    assert.ok(alloc.count >= Math.max(1, group.freeCount) && alloc.count <= group.skill.max_count, `${label}: count bounds for ${alloc.group} (${alloc.count})`)

    const eff = independentReservationEfficiency(group.skill, snapshot.resources.reservationModifiers)
    assert.equal(eff, reservationEfficiency(group.skill, snapshot.resources.reservationModifiers), `${label}: reservation efficiency mismatch for ${alloc.group}`)
    const paid = Math.max(0, alloc.count - group.freeCount)
    const baseSpirit = baseSpiritForSkillGem(group, alloc.skillGemLevel, snapshot.resources.gemLevelBonus, alloc.supports)
    expectedMinSpirit += paid * Math.round(baseSpirit[0] / (1 + eff / 100))
    expectedMaxSpirit += paid * Math.round(baseSpirit[1] / (1 + eff / 100))

    if (group.skill.tags.includes('companion')) companionCount += alloc.count

    // 4. Support socket, uniqueness, compatibility, family, exclusion, and budget limits.
    const sockets = group.inputs.supportSockets.value
    if (requireFull) assert.equal(alloc.supports.length, sockets, `${label}: full support count for ${alloc.group}`)
    else assert.ok(alloc.supports.length <= sockets, `${label}: support socket overflow for ${alloc.group}`)
    assert.equal(new Set(alloc.supports).size, alloc.supports.length, `${label}: duplicate support on ${alloc.group}`)

    const families = new Set()
    const exclusions = new Set()
    let attunements = 0
    for (const supportName of alloc.supports) {
      const support = supportByName.get(supportName)
      assert.ok(support, `${label}: unknown support ${supportName} on ${alloc.group}`)
      assert.ok(support.compatible_groups.includes(alloc.group), `${label}: incompatible support ${supportName} on ${alloc.group}`)
      assert.ok(!families.has(support.family), `${label}: duplicate support family ${support.family} on ${alloc.group}`)
      families.add(support.family)
      if (support.model_exclusion_group !== null) {
        assert.ok(!exclusions.has(support.model_exclusion_group), `${label}: duplicate exclusion group ${support.model_exclusion_group} on ${alloc.group}`)
        exclusions.add(support.model_exclusion_group)
      }
      if (supportName.endsWith('Attunement')) attunements++
      // 3. Muster Undead-only rule (per-support check).
      if (supportName === 'Muster') {
        assert.equal(isUndeadMinion(group.skill), true, `${label}: non-Undead group ${alloc.group} socketed Muster`)
      }
      // 3b. Corrosion, poison-scaling supports, and Armour Demolisher I/II legality guards in both partial and full modes.
      if (
        supportName === 'Corrosion'
        || supportName === 'Escalating Poison'
        || supportName === 'Deadly Poison I'
        || supportName === 'Deadly Poison II'
        || supportName === 'Swift Affliction I'
        || supportName === 'Swift Affliction II'
      ) {
        assert.equal(Boolean(group.skill.poison?.chance), true, `${label}: non-Poison group ${alloc.group} socketed ${supportName}`)
      }
      if (supportName === 'Armour Demolisher I' || supportName === 'Armour Demolisher II') {
        const canBreak = group.skill.profiles.includes('ravenous_swarm') || (Boolean(group.skill.poison?.chance) && alloc.supports.includes('Corrosion'))
        assert.equal(canBreak, true, `${label}: non-breaking group ${alloc.group} socketed ${supportName}`)
      }
    }
    assert.ok(attunements <= 1, `${label}: multiple Attunements on ${alloc.group}`)
    totalSupports += alloc.supports.length

    // 5. Zero-output Cleric.
    if (alloc.group === 'cleric') {
      const clericUnit = candidate.units[i]
      assert.equal(clericUnit.damage_profile, 'cleric', `${label}: cleric unit alignment`)
      assert.deepEqual(calculateArmyHits([clericUnit], 1, assumptions, {}), [], `${label}: cleric must produce zero hit components`)
      const clericMetrics = calculateArmyMetrics([clericUnit], 1, assumptions, {})
      assert.deepEqual(clericMetrics.damage, { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, `${label}: cleric must deal zero damage`)
      assert.deepEqual(clericMetrics.freezePressure, { singleTarget: 0, multipleMobs: 0, averageDps: 0 }, `${label}: cleric must deal zero freeze`)
      assert.ok(!row.hitComponents.some(h => h.unit === 'Skeletal Cleric'), `${label}: hitComponents must not contain Skeletal Cleric`)
    }

    // Loyal Pack grants 3 Infernal Hounds sharing one 0-Spirit allocation.
    if (alloc.group === 'hound' && snapshot.resources.loyalPack) {
      assert.equal(candidate.units[i].actors_per_count, 3, `${label}: Loyal Pack must set 3 Hound actors`)
    }
    if (alloc.group === 'wolf-pack') {
      assert.equal(candidate.units[i].actors_per_count, actorsPerCountForSkillGem(group, alloc.skillGemLevel, snapshot.resources.gemLevelBonus, snapshot.resources.loyalPack, alloc.supports), `${label}: Wolf Pack actors_per_count`)
    }
  }

  assert.equal(candidate.resources.spirit.min, expectedMinSpirit, `${label}: min spirit spend`)
  assert.equal(candidate.resources.spirit.max, expectedMaxSpirit, `${label}: max spirit spend`)
  assert.ok(candidate.resources.spirit.max <= spirit, `${label}: spirit exceeds budget (${candidate.resources.spirit.max} > ${spirit})`)
  assert.equal(candidate.resources.spirit.remaining, spirit - candidate.resources.spirit.max, `${label}: spirit remaining`)
  assert.ok(candidate.resources.spirit.remaining >= 0, `${label}: negative remaining spirit`)

  // 2. Companion limit.
  assert.ok(companionCount <= 1, `${label}: companion count ${companionCount} exceeds 1`)

  // 3. Muster Undead-only rule (scenario-level check).
  const expectedUndeadTypes = [...new Set(
    candidate.allocations
      .map(a => groupById.get(a.group))
      .filter(g => isUndeadMinion(g.skill))
      .map(g => g.revivingType)
  )].sort()
  const expectedMusterGroups = candidate.allocations
    .filter(a => a.supports.includes('Muster'))
    .map(a => a.group)
    .sort()
  assert.deepEqual(candidate.scenario.revivingTypes, expectedUndeadTypes, `${label}: Muster revivingTypes must equal configured Undead types`)
  assert.deepEqual(candidate.scenario.supportedGroups, expectedMusterGroups, `${label}: Muster supportedGroups`)
  const expectedMultiplier = expectedMusterGroups.length > 0 ? 1 + 0.07 * expectedUndeadTypes.length : 1
  near(candidate.scenario.multiplier, expectedMultiplier, `${label}: Muster multiplier`)

  // 4 (continued). Global support gem budget.
  if (maxSupportGems !== null) {
    assert.ok(totalSupports <= maxSupportGems, `${label}: total supports ${totalSupports} exceeds cap ${maxSupportGems}`)
  }
}

function buildGroupSupportSubsets(group, catalogSupports, requireFull, maxSupportGems, assumptions) {
  const sockets = group.inputs.supportSockets.value
  const numericNames = new Set(catalogSupports.filter(s => Object.values(s.coverage).includes('scored')).map(s => s.name))
  const enemyArmour = assumptions.enemy_armour ?? 0
  const manualUptime = assumptions.armour_break_uptime
  const derivedMode = manualUptime === undefined
  const groupHasNativeBreak = group.skill.profiles.includes('ravenous_swarm')
  const groupHasPoison = Boolean(group.skill.poison?.chance)
  const firingUptime = minionFiringUptime(group.skill.profiles[0], assumptions, group.inputs.presence.value)
  const chaosNotImmune = (assumptions.enemy_chaos_resistance ?? 0) < 100
  const groupCanUseCorrosion = requireFull
    ? groupHasPoison
    : enemyArmour > 0 && firingUptime > 0 && groupHasPoison && chaosNotImmune
      && (derivedMode || manualUptime > 0 && !groupHasNativeBreak)
  const groupCanUseDemolisher = requireFull
    ? groupHasNativeBreak || groupHasPoison
    : enemyArmour > 0 && firingUptime > 0 && derivedMode && (groupHasNativeBreak || groupHasPoison && chaosNotImmune)
  const pool = catalogSupports
    .filter(s =>
      (requireFull || numericNames.has(s.name))
      && s.compatible_groups.includes(group.id)
      && (s.name !== 'Muster' || isUndeadMinion(group.skill))
      && (s.name !== 'Corrosion' || groupCanUseCorrosion)
      && (
        (
          s.name !== 'Escalating Poison'
          && s.name !== 'Deadly Poison I'
          && s.name !== 'Deadly Poison II'
          && s.name !== 'Swift Affliction I'
          && s.name !== 'Swift Affliction II'
        ) || groupHasPoison
      )
      && (s.name !== 'Armour Demolisher I' && s.name !== 'Armour Demolisher II' || groupCanUseDemolisher),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  const valid = []
  const maxLen = maxSupportGems === null ? sockets : Math.min(sockets, maxSupportGems)

  const visit = (index, chosen, families, exclusions) => {
    if (requireFull && chosen.length + (pool.length - index) < sockets) return
    if (!requireFull || chosen.length === sockets) {
      let ok = (!chosen.includes('Armour Demolisher I') && !chosen.includes('Armour Demolisher II')) || groupHasNativeBreak || (groupHasPoison && chosen.includes('Corrosion'))
      if (ok && requireFull && chosen.includes('Deep Freeze')) {
        const probeUnit = {
          name: group.skill.name,
          count: 1,
          free_count: 0,
          ...(group.actorsPerCount !== null && (group.skill.pack || group.actorsPerCount > 1) ? { actors_per_count: group.actorsPerCount } : {}),
          base_spirit: [...group.inputs.baseSpirit.value],
          role: 'Deep Freeze probe',
          spectre: group.species !== null,
          damage_profile: group.skill.profiles[0],
          effective_level: group.inputs.effectiveLevel.value,
          quality: group.inputs.quality.value ?? 0,
          supports: chosen,
          damage_multiplier: 1,
          presence: { ...group.inputs.presence.value },
          impact_radius_units: group.skill.delivery.values.impact_radius_units.value,
        }
        ok = calculateArmyMetrics([probeUnit], 1, { ...assumptions, shock_uptime: 0 }, {}, 0).freezePressure.singleTarget > 0
      }
      if (ok) valid.push([...chosen])
    }
    if (chosen.length >= maxLen) return
    for (let i = index; i < pool.length; i++) {
      const s = pool[i]
      if (families.has(s.family)) continue
      if (s.model_exclusion_group !== null && exclusions.has(s.model_exclusion_group)) continue
      families.add(s.family)
      if (s.model_exclusion_group !== null) exclusions.add(s.model_exclusion_group)
      chosen.push(s.name)
      visit(i + 1, chosen, families, exclusions)
      chosen.pop()
      families.delete(s.family)
      if (s.model_exclusion_group !== null) exclusions.delete(s.model_exclusion_group)
    }
  }
  visit(0, [], new Set(), new Set())
  return valid
}

function exhaustiveEnumerate(snapshot, assumptions) {
  const spirit = snapshot.resources.spirit.value
  const requireFull = snapshot.resources.requireFullSupports
  const maxSupportGems = snapshot.resources.maxSupportGems
  const activeGroups = snapshot.groups
    .filter(g => g.eligible && g.inputs.summoned.value !== false && (g.skill.grant !== 'ascendancy' || g.inputs.summoned.value === true))
    .sort((a, b) => a.id.localeCompare(b.id))

  const perGroup = activeGroups.map(g => {
    const eff = independentReservationEfficiency(g.skill, snapshot.resources.reservationModifiers)
    const supportSets = buildGroupSupportSubsets(g, snapshot.catalog.supports, requireFull, maxSupportGems, assumptions)
    const costForSupports = supports => {
      const base = baseSpiritForSkillGem(g, undefined, snapshot.resources.gemLevelBonus, supports)
      return Math.round(base[1] / (1 + eff / 100))
    }
    return {
      group: g,
      costForSupports,
      minUnitCost: supportSets.length ? Math.min(...supportSets.map(costForSupports)) : Math.round(g.inputs.baseSpirit.value[1] / (1 + eff / 100)),
      isCompanion: g.skill.tags.includes('companion'),
      minCount: Math.max(1, g.freeCount),
      maxCount: g.skill.max_count,
      supportSets,
    }
  })

  const candidates = []
  const visit = (index, rows, spentSpirit, usedSupports, usedCompanions) => {
    if (index === perGroup.length) {
      const evaluated = evaluateMusterCandidate(snapshot, assumptions, rows)
      if (evaluated.candidate) candidates.push(evaluated.candidate)
      return
    }
    const { group, costForSupports, minUnitCost, isCompanion, minCount, maxCount, supportSets } = perGroup[index]
    // Omit this group unless partial-support mode without Target Life forces active free sceptre Warriors (pos-p4iu).
    if (!(!requireFull && assumptions.enemy_life === undefined && group.id === 'warrior' && group.grantAvailable && group.freeCount > 0 && group.freeCount <= group.skill.max_count)) {
      visit(index + 1, rows, spentSpirit, usedSupports, usedCompanions)
    }

    if (!supportSets.length) return
    for (let count = minCount; count <= maxCount; count++) {
      const nextCompanions = usedCompanions + (isCompanion ? count : 0)
      if (nextCompanions > 1) break
      const paid = Math.max(0, count - group.freeCount)
      if (spentSpirit + paid * minUnitCost > spirit) break
      for (const supports of supportSets) {
        const nextSpirit = spentSpirit + paid * costForSupports(supports)
        if (nextSpirit > spirit) continue
        const nextSupports = usedSupports + supports.length
        if (maxSupportGems !== null && nextSupports > maxSupportGems) continue
        rows.push({ group: group.id, count, supports })
        visit(index + 1, rows, nextSpirit, nextSupports, nextCompanions)
        rows.pop()
      }
    }
  }

  visit(0, [], 0, 0, 0)
  return candidates
}

function generateSmallCase(index) {
  const seed = caseSeed(1, index)
  const rng = mulberry32(seed)

  // Sample 2–3 skills, with a few seeded nudges so edge combinations (dead Undead Muster,
  // free Warriors, Hound+Loyal Pack, Wolf Pack+Loyalty, Cleric, shared-type Spectres) all occur.
  const skillCount = index % 2 === 0 ? 2 : 3
  const forcedSkills = []
  if (index === 0) forcedSkills.push('warrior', 'frost-mage')
  else if (index === 1) forcedSkills.push('cleric', 'reaver', 'warrior')
  else if (index === 2) forcedSkills.push('hound', 'wolf-pack', 'frost-mage')
  else if (index === 3) forcedSkills.push('frost-wraith', 'lightning-wraith')
  else if (index === 4) forcedSkills.push('warrior', 'brute')

  const chosenSkills = [...forcedSkills]
  const remainingSkills = allSkills.map(s => s.id).filter(id => !chosenSkills.includes(id))
  chosenSkills.push(...sampleWithoutReplacement(rng, remainingSkills, Math.max(0, skillCount - chosenSkills.length)))

  const subResearch = structuredClone(research)
  const maxCountCap = skillCount === 2 ? randInt(rng, 2, 3) : 2
  for (const skill of subResearch.planning_catalog.skills) {
    skill.max_count = Math.min(skill.max_count, maxCountCap)
  }

  // Pick 3–4 compatible supports (favoring Muster + Meat Shield + diverse damage/utility gems).
  const compatibleSupports = allSupports.filter(s => s.compatible_groups.some(g => chosenSkills.includes(g)))
  const supportTarget = skillCount === 2 ? 4 : randInt(rng, 3, 4)
  const chosenSupportNames = []
  if (chance(rng, 0.78) && compatibleSupports.some(s => s.name === 'Muster')) chosenSupportNames.push('Muster')
  if (chosenSkills.includes('wolf-pack') && chance(rng, 0.7)) chosenSupportNames.push('Loyalty')
  if (chance(rng, 0.65) && compatibleSupports.some(s => s.name === 'Meat Shield I')) chosenSupportNames.push('Meat Shield I')
  const remainingSupports = compatibleSupports.map(s => s.name).filter(name => !chosenSupportNames.includes(name))
  chosenSupportNames.push(...sampleWithoutReplacement(rng, remainingSupports, Math.max(0, supportTarget - chosenSupportNames.length)))
  subResearch.planning_catalog.supports = subResearch.planning_catalog.supports.filter(s => chosenSupportNames.includes(s.name))

  const effective_level = index === 1 || chosenSkills.includes('cleric') && chance(rng, 0.7)
    ? pick(rng, [13, 16, 20])
    : index === 2
      ? pick(rng, [8, 11, 13, 16])
      : pick(rng, levelsPool)
  const maxBonus = Math.min(3, 20 - effective_level)
  const gem_level_bonus = randInt(rng, 0, maxBonus)
  const quality = pick(rng, [0, 5, 10, 15, 20])
  const spirit = index === 0 ? 0 : chance(rng, 0.08) ? 0 : randInt(rng, 25, 140)
  const require_full_supports = index % 3 === 0 ? true : chance(rng, 0.45)
  const includeSupportVariants = index % 4 === 1 ? true : chance(rng, 0.35)
  const metric = metricsList[index % 3]
  const support_sockets = require_full_supports ? pick(rng, [2, 2, 3, 4]) : randInt(rng, 2, 5)
  const max_support_gems = chance(rng, 0.4) ? randInt(rng, 0, 6) : undefined
  const bones_of_ullr_efficiency_percent = pick(rng, ullrPool)
  const chosenPassives = passiveIds.filter(() => chance(rng, 0.4))

  const groups = Object.fromEntries(allSkills.map(s => [s.id, { ...(s.id === 'hound' && chosenSkills.includes('hound') ? { unlocked: true } : {}), summoned: chosenSkills.includes(s.id) }]))

  // Occasional per-group support_sockets override (2–5).
  if (chance(rng, 0.35)) {
    const targetGroup = pick(rng, chosenSkills)
    groups[targetGroup].support_sockets = require_full_supports ? pick(rng, [2, 3, 4]) : randInt(rng, 2, 5)
  }

  // Occasional dead or partial presence on an Undead minion (tests configured Muster credit while dead).
  const undeadChosen = chosenSkills.filter(id => isUndeadMinion(allSkills.find(s => s.id === id)))
  let deadUndeadPresence = false
  if (undeadChosen.length > 0 && (index === 1 || chance(rng, 0.3))) {
    const targetUndead = pick(rng, undeadChosen)
    const dead = index === 1 || chance(rng, 0.5)
    groups[targetUndead].presence = dead ? { present: 0, acting: 0 } : { present: 0.5, acting: 0.5 }
    deadUndeadPresence = dead
  }

  const overrides = {
    spirit,
    effective_level,
    gem_level_bonus,
    quality,
    support_sockets,
    require_full_supports,
    bones_of_ullr_efficiency_percent,
    groups,
    ...(chosenPassives.length ? { reservation_efficiency: { passives: chosenPassives } } : {}),
    ...(max_support_gems !== undefined ? { max_support_gems } : {}),
    ...(chosenSkills.includes('warrior') ? { free_warriors_from_sceptre: randInt(rng, 0, Math.min(2, maxCountCap)) } : {}),
    ...(chosenSkills.includes('hound') ? { loyal_pack: index === 2 ? true : chance(rng, 0.5) } : {}),
  }

  return { seed, subResearch, metric, includeSupportVariants, overrides, chosenSkills, chosenSupportNames, deadUndeadPresence }
}

function generateMediumCase(index) {
  const seed = caseSeed(2, index)
  const rng = mulberry32(seed)

  const skillCount = randInt(rng, 4, 6)
  const forced = []
  if (index % 5 === 0) forced.push('hound', 'wolf-pack')
  if (index % 5 === 1) forced.push('cleric', 'frost-wraith', 'lightning-wraith')
  if (index % 5 === 2) forced.push('warrior', 'frost-mage', 'storm-mage')
  const chosenSkills = [...forced]
  const remaining = allSkills.map(s => s.id).filter(id => !chosenSkills.includes(id))
  chosenSkills.push(...sampleWithoutReplacement(rng, remaining, Math.max(0, skillCount - chosenSkills.length)))

  const effective_level = pick(rng, [7, 8, 9, 11, 13, 16, 20])
  const gem_level_bonus = randInt(rng, 0, Math.min(3, 20 - effective_level))
  const quality = pick(rng, [0, 10, 20])
  // Scale Spirit range slightly with pool size to keep full-catalog 19-support fuzzing snappy.
  const spirit = skillCount <= 4 ? randInt(rng, 50, 240) : randInt(rng, 50, 180)
  const require_full_supports = chance(rng, 0.5)
  const includeSupportVariants = chance(rng, 0.25)
  const metric = metricsList[index % 3]
  const support_sockets = randInt(rng, 2, 5)
  const max_support_gems = chance(rng, 0.35) ? randInt(rng, 2, 10) : undefined
  const bones_of_ullr_efficiency_percent = pick(rng, ullrPool)
  const chosenPassives = passiveIds.filter(() => chance(rng, 0.45))

  const groups = Object.fromEntries(allSkills.map(s => [s.id, { ...(s.id === 'hound' && chosenSkills.includes('hound') ? { unlocked: true } : {}), summoned: chosenSkills.includes(s.id) }]))
  if (chance(rng, 0.3)) {
    const targetGroup = pick(rng, chosenSkills)
    groups[targetGroup].support_sockets = randInt(rng, 2, 5)
  }
  const undeadChosen = chosenSkills.filter(id => isUndeadMinion(allSkills.find(s => s.id === id)))
  if (undeadChosen.length > 0 && chance(rng, 0.25)) {
    const targetUndead = pick(rng, undeadChosen)
    groups[targetUndead].presence = chance(rng, 0.5) ? { present: 0, acting: 0 } : { present: 0.5, acting: 0.5 }
  }

  const overrides = {
    spirit,
    effective_level,
    gem_level_bonus,
    quality,
    support_sockets,
    require_full_supports,
    bones_of_ullr_efficiency_percent,
    groups,
    ...(chosenPassives.length ? { reservation_efficiency: { passives: chosenPassives } } : {}),
    ...(max_support_gems !== undefined ? { max_support_gems } : {}),
    ...(chosenSkills.includes('warrior') ? { free_warriors_from_sceptre: randInt(rng, 0, 2) } : {}),
    ...(chosenSkills.includes('hound') ? { loyal_pack: chance(rng, 0.5) } : {}),
  }

  return { seed, metric, includeSupportVariants, overrides, chosenSkills }
}

test('randomized small instances match independent exhaustive enumeration and all core invariants', () => {
  const SMALL_CASES = 36
  const coverage = {
    zeroSpirit: 0,
    musterActive: 0,
    deadUndeadMusterCredit: 0,
    freeWarriors: 0,
    loyalPackHound: 0,
    wolfPack: 0,
    clericAllocated: 0,
    supportCap: 0,
    perGroupSockets: 0,
    passives: 0,
    ullr: 0,
    fullSupportsTrue: 0,
    fullSupportsFalse: 0,
    variantsTrue: 0,
    variantsFalse: 0,
    metrics: new Set(),
  }

  for (let i = 0; i < SMALL_CASES; i++) {
    const c = generateSmallCase(i)
    const label = `small[${i}] seed=0x${c.seed.toString(16)} skills=[${c.chosenSkills.join(',')}] supports=[${c.chosenSupportNames.join(',')}] spirit=${c.overrides.spirit} lvl=${c.overrides.effective_level}+${c.overrides.gem_level_bonus} full=${c.overrides.require_full_supports} variants=${c.includeSupportVariants} metric=${c.metric}`
    const options = { metric: c.metric, includeSupportVariants: c.includeSupportVariants, overrides: c.overrides }

    const beforeResearch = structuredClone(c.subResearch)
    const prepared = prepareMinionComparison(defaultPublicJournal, c.subResearch, options)
    const exhaustive = exhaustiveEnumerate(prepared.snapshot, prepared.assumptions)
    const expected = rankMinionCandidates(consume => exhaustive.forEach(consume), c.metric, c.includeSupportVariants, prepared.assumptions)
    const result = compareMinionOptions(defaultPublicJournal, c.subResearch, options)

    assert.deepEqual(c.subResearch, beforeResearch, `${label}: compareMinionOptions must not mutate research`)
    assert.equal(result.completion, 'complete', `${label}: completion`)
    assert.equal(result.rows.length, expected.rows.length, `${label}: row count mismatch (${result.rows.length} vs ${expected.rows.length}, exhaustive=${exhaustive.length})`)
    near(result.reference.damage, expected.reference.damage, `${label} ref.damage`)
    near(result.reference.durability, expected.reference.durability, `${label} ref.durability`)
    near(result.reference.freezePressure, expected.reference.freezePressure, `${label} ref.freezePressure`)

    for (let r = 0; r < result.rows.length; r++) {
      const actualRow = result.rows[r]
      const expectedRow = expected.rows[r]
      const rowLabel = `${label} row[${r}]`
      assertMetricsNear(actualRow.candidate.metrics, expectedRow.candidate.metrics, rowLabel)
      near(actualRow.fitScore, expectedRow.fitScore, `${rowLabel} fitScore`)
      near(actualRow.protectionScore, expectedRow.protectionScore, `${rowLabel} protectionScore`)
      if (c.overrides.require_full_supports) {
        assert.equal(actualRow.candidate.id, expectedRow.candidate.id, `${rowLabel} full-mode canonical candidate id`)
      }
      assertRowInvariants(actualRow, result, rowLabel)

      // Track coverage across returned rows.
      if (actualRow.candidate.scenario.supportedGroups.length > 0) {
        coverage.musterActive++
        if (c.deadUndeadPresence && actualRow.candidate.allocations.some(a => {
          const g = result.snapshot.groups.find(group => group.id === a.group)
          return isUndeadMinion(g.skill) && g.inputs.presence.value.present === 0
        })) coverage.deadUndeadMusterCredit++
      }
      if (actualRow.candidate.allocations.some(a => a.group === 'cleric')) coverage.clericAllocated++
      if (actualRow.candidate.allocations.some(a => a.group === 'wolf-pack')) coverage.wolfPack++
      if (c.overrides.loyal_pack && actualRow.candidate.allocations.some(a => a.group === 'hound')) coverage.loyalPackHound++
    }

    if (c.overrides.spirit === 0) coverage.zeroSpirit++
    if ((c.overrides.free_warriors_from_sceptre ?? 0) > 0) coverage.freeWarriors++
    if (c.overrides.max_support_gems !== undefined) coverage.supportCap++
    if (Object.values(c.overrides.groups).some(g => g.support_sockets !== undefined)) coverage.perGroupSockets++
    if ((c.overrides.reservation_efficiency?.passives?.length ?? 0) > 0) coverage.passives++
    if (c.overrides.bones_of_ullr_efficiency_percent > 0) coverage.ullr++
    if (c.overrides.require_full_supports) coverage.fullSupportsTrue++
    else coverage.fullSupportsFalse++
    if (c.includeSupportVariants) coverage.variantsTrue++
    else coverage.variantsFalse++
    coverage.metrics.add(c.metric)
  }

  // Verify the deterministic sweep actually exercised every major feature axis.
  assert.ok(coverage.zeroSpirit > 0, 'sweep must include zero-spirit cases')
  assert.ok(coverage.musterActive > 0, 'sweep must include active Muster rows')
  assert.ok(coverage.deadUndeadMusterCredit > 0, 'sweep must include dead Undead Muster credit rows')
  assert.ok(coverage.freeWarriors > 0, 'sweep must include free Warriors from sceptre')
  assert.ok(coverage.loyalPackHound > 0, 'sweep must include Loyal Pack Infernal Hound rows')
  assert.ok(coverage.wolfPack > 0, 'sweep must include Wolf Pack rows')
  assert.ok(coverage.clericAllocated > 0, 'sweep must include allocated Cleric rows')
  assert.ok(coverage.supportCap > 0, 'sweep must include max_support_gems caps')
  assert.ok(coverage.perGroupSockets > 0, 'sweep must include per-group support_sockets overrides')
  assert.ok(coverage.passives > 0, 'sweep must include reservation passives')
  assert.ok(coverage.ullr > 0, 'sweep must include Bones of Ullr efficiency')
  assert.ok(coverage.fullSupportsTrue > 0 && coverage.fullSupportsFalse > 0, 'sweep must cover both full and partial support modes')
  assert.ok(coverage.variantsTrue > 0 && coverage.variantsFalse > 0, 'sweep must cover both support-variant modes')
  assert.equal(coverage.metrics.size, 3, 'sweep must cover all three ranking metrics')
})

test('randomized medium-budget full-catalog fuzzing satisfies invariants, monotonicity, and determinism', () => {
  const MEDIUM_CASES = 28
  const researchBefore = structuredClone(research)

  for (let i = 0; i < MEDIUM_CASES; i++) {
    const c = generateMediumCase(i)
    const label = `medium[${i}] seed=0x${c.seed.toString(16)} skills=[${c.chosenSkills.join(',')}] spirit=${c.overrides.spirit} lvl=${c.overrides.effective_level}+${c.overrides.gem_level_bonus} full=${c.overrides.require_full_supports} variants=${c.includeSupportVariants} metric=${c.metric}`
    const options = { metric: c.metric, includeSupportVariants: c.includeSupportVariants, overrides: c.overrides }

    const result = compareMinionOptions(defaultPublicJournal, research, options)
    assert.equal(result.completion, 'complete', `${label}: completion`)
    assert.ok(result.rows.length > 0 && result.rows.length <= 10, `${label}: row count ${result.rows.length}`)

    for (let r = 0; r < result.rows.length; r++) {
      const row = result.rows[r]
      assertRowInvariants(row, result, `${label} row[${r}]`)
      if (r > 0) {
        const prev = result.rows[r - 1]
        assert.ok(row.fitScore <= prev.fitScore + 1e-12, `${label}: non-monotonic fitScore at row[${r}] (${row.fitScore} > ${prev.fitScore})`)
      }
    }

    // Deterministic repeatability on a representative 10-case slice across all metrics and modes.
    if (i % 3 === 0) {
      const repeat = compareMinionOptions(defaultPublicJournal, research, options)
      assert.deepEqual(repeat.rows.map(row => row.candidate.id), result.rows.map(row => row.candidate.id), `${label}: deterministic row IDs`)
      assert.deepEqual(repeat.rows.map(row => row.fitScore), result.rows.map(row => row.fitScore), `${label}: deterministic fitScores`)
      assert.deepEqual(repeat.reference, result.reference, `${label}: deterministic reference`)
    }
  }

  assert.deepEqual(research, researchBefore, 'full-catalog fuzzing must not mutate research')
})
