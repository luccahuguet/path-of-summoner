import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  diffGameDataSnapshots,
  flattenProvenanceLeaves,
  formatDiffReport,
  formatProvenance,
  isProvenanceLeaf,
  main,
  parseArgs,
  validateSnapshotRanges,
} from './diff-game-data.mjs'
import {
  MODELED_ACTIVE_SKILLS,
  MODELED_ACTORS,
  MODELED_MINION_SKILLS,
  MODELED_SUPPORTS,
  provenance,
} from './extract-game-data.mjs'

const webDir = dirname(fileURLToPath(import.meta.url))

function p(value, table, row, column, patch = '1.0.0.1') {
  return provenance(value, patch, table, row, column)
}

function buildValidSnapshot(patch = '1.0.0.1') {
  const active_skills = {}
  MODELED_ACTIVE_SKILLS.forEach((spec, idx) => {
    active_skills[spec.id] = {
      name: spec.name,
      granted_effect_id: spec.grantedEffectId,
      cast_time: p(0, 'GrantedEffects', idx, 'CastTime', patch),
      gem: {
        base_item_id: spec.gemId,
        req_str: p(0, 'SkillGems', idx, 'StrengthRequirementPercent', patch),
        req_dex: p(0, 'SkillGems', idx, 'DexterityRequirementPercent', patch),
        req_int: p(100, 'SkillGems', idx, 'IntelligenceRequirementPercent', patch),
        tier: p(spec.grantedBy ? 0 : 1, 'SkillGems', idx, 'CraftingLevel', patch),
      },
      quality_stats: {
        'active_skill_minion_damage_+%_final': p(1, 'GrantedEffectQualityStats', idx, 'StatsValuesPermille[0]', patch),
      },
      levels: {
        '1': {
          spirit_reservation_flat: p(spec.id === 'bind-spectre' ? 0 : 50, 'GrantedEffectsPerLevel', idx * 20, 'Reservation', patch),
          cooldown: p(0, 'GrantedEffectsPerLevel', idx * 20, 'Cooldown', patch),
          stored_uses: p(1, 'GrantedEffectsPerLevel', idx * 20, 'StoredUses', patch),
        },
      },
      stat_sets: [
        {
          stat_set_id: `${spec.grantedEffectId}_set`,
          constant_stats: {
            minion_damage_modifier: p(-20, 'GrantedEffectStatSets', idx, 'ConstantStatsValues[0]', patch),
          },
          levels: {
            '1': {
              actor_level: p(2, 'GrantedEffectStatSetsPerLevel', idx, 'ActorLevel', patch),
              crit_chance: p(5, 'GrantedEffectStatSetsPerLevel', idx, 'SpellCritChance', patch),
            },
          },
        },
      ],
    }
  })

  const actors = {}
  MODELED_ACTORS.forEach((spec, idx) => {
    actors[spec.id] = {
      name: spec.name,
      kind: spec.kind,
      life: p(1.5, 'MonsterVarieties', idx, 'LifeMultiplier', patch),
      damage: p(2.0, 'MonsterVarieties', idx, 'DamageMultiplier', patch),
      damage_spread: p(0.2, 'MonsterTypes', idx, 'DamageSpread', patch),
      attack_time: p(1.25, 'MonsterVarieties', idx, 'AttackSpeed', patch),
      attack_range: p(14, 'MonsterVarieties', idx, 'MaximumAttackDistance', patch),
      crit_chance: p(5, 'MonsterVarieties', idx, 'AttackCrit', patch),
      ...(spec.id === 'frost-mage'
        ? { energy_shield: p(0.3, 'MonsterTypes', idx, 'EnergyShieldFromLife', patch) }
        : {}),
      ...(spec.kind === 'spectre'
        ? { pob_pre10_spectre_reservation: p(55, 'MonsterVarieties', idx, 'ExperienceMultiplier', patch) }
        : {}),
    }
  })

  const minion_skills = {}
  MODELED_MINION_SKILLS.forEach((spec, idx) => {
    minion_skills[spec.id] = {
      owner: spec.owner,
      granted_effect_id: spec.id,
      cast_time: p(0.8, 'GrantedEffects', 500 + idx, 'CastTime', patch),
      levels: {
        '1': {
          cooldown: p(spec.id === 'MMSVaalGuardGrenade' ? 2 : 0, 'GrantedEffectsPerLevel', 500 + idx, 'Cooldown', patch),
        },
      },
      stat_sets: [
        {
          stat_set_id: `${spec.id}_set`,
          constant_stats: {},
          levels: {
            '1': {
              actor_level: p(1, 'GrantedEffectStatSetsPerLevel', 500 + idx, 'ActorLevel', patch),
              crit_chance: p(7, 'GrantedEffectStatSetsPerLevel', 500 + idx, 'SpellCritChance', patch),
              float_stats: {
                spell_minimum_base_cold_damage: p(1200, 'GrantedEffectStatSetsPerLevel', 500 + idx, 'FloatStatsValues[0]', patch),
              },
            },
          },
        },
      ],
    }
  })

  const supports = {}
  MODELED_SUPPORTS.forEach((spec, idx) => {
    supports[spec.name] = {
      name: spec.name,
      granted_effect_id: spec.grantedEffectId,
      cast_time: p(0, 'GrantedEffects', 900 + idx, 'CastTime', patch),
      gem: {
        base_item_id: spec.gemId,
        req_str: p(0, 'SkillGems', 900 + idx, 'StrengthRequirementPercent', patch),
        req_dex: p(0, 'SkillGems', 900 + idx, 'DexterityRequirementPercent', patch),
        req_int: p(100, 'SkillGems', 900 + idx, 'IntelligenceRequirementPercent', patch),
        tier: p(1, 'SkillGems', 900 + idx, 'CraftingLevel', patch),
      },
      levels: { '1': {} },
      stat_sets: [
        {
          stat_set_id: `${spec.grantedEffectId}_set`,
          constant_stats: {
            support_damage_more_pct: p(spec.name === 'Muster' ? 7 : 25, 'GrantedEffectStatSets', 900 + idx, 'ConstantStatsValues[0]', patch),
          },
          levels: { '1': {} },
        },
      ],
    }
  })

  return {
    schema_version: 1,
    patch,
    sources: {
      poe2_patch: patch,
      schema_commit: '33e4c705913fb983645cacfa7bda4e8a7007eab9',
      schema_sha256: 'd01ae5ec57be65d3358132a2af4d8fb8e2c2ae6cf67e4d6706a7f069aa7533a0',
      schema_drift: false,
      pob2_commit: 'dcfa74d121b8c4763270b2524bf000428176a774',
      extractor_package: 'pathofexile-dat',
      extractor_version: '16.1.1',
    },
    active_skills,
    actors,
    minion_skills,
    supports,
  }
}

test('isProvenanceLeaf validates exact 5-key provenance leaf shape', () => {
  assert.equal(isProvenanceLeaf(p(90, 'GrantedEffectsPerLevel', 12, 'Reservation')), true)
  assert.equal(isProvenanceLeaf({ value: Number.NaN, patch: '1.0.0.1', table: 'T', row: 0, column: 'C' }), true)
  assert.equal(isProvenanceLeaf({ value: 90, patch: '1.0.0.1', table: 'T', row: 0 }), false)
  assert.equal(isProvenanceLeaf({ value: 90, patch: '1.0.0.1', table: 'T', row: 0, column: 'C', extra: 1 }), false)
  assert.equal(isProvenanceLeaf({ value: 90, patch: '', table: 'T', row: 0, column: 'C' }), false)
  assert.equal(isProvenanceLeaf(null), false)
  assert.equal(isProvenanceLeaf([]), false)
  assert.equal(isProvenanceLeaf(42), false)
})

test('flattenProvenanceLeaves walks all 4 categories in deterministic sorted order', () => {
  const snap = buildValidSnapshot()
  const leaves = flattenProvenanceLeaves(snap)
  assert.ok(leaves.size > 200)

  const keys = [...leaves.keys()]
  const sorted = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  assert.deepEqual(keys, sorted)

  assert.equal(leaves.get('active_skills.sniper.levels.1.spirit_reservation_flat')?.value, 50)
  assert.equal(leaves.get('actors.brute.damage')?.value, 2.0)
  assert.equal(leaves.get('minion_skills.MMSVaalGuardGrenade.levels.1.cooldown')?.value, 2)
  assert.equal(leaves.get('supports.Muster.stat_sets[0].constant_stats.support_damage_more_pct')?.value, 7)
  assert.equal(formatProvenance(leaves.get('actors.brute.damage')), 'MonsterVarieties[6].DamageMultiplier')
})

test('diffGameDataSnapshots classifies added, removed, changed, unchanged, and sources across all categories', () => {
  const fromSnap = buildValidSnapshot('1.0.0.1')
  const toSnap = buildValidSnapshot('1.0.1.0')

  // Row shifts without value changes must still classify as unchanged
  toSnap.actors.sniper.life.row = 999
  const identical = diffGameDataSnapshots(fromSnap, toSnap)
  assert.equal(identical.counts.added, 0)
  assert.equal(identical.counts.removed, 0)
  assert.equal(identical.counts.changed, 0)
  assert.equal(identical.counts.unchanged, identical.counts.totalFrom)
  assert.equal(identical.unchanged, identical.counts.unchanged)
  assert.deepEqual(identical.sources.changes, [{ field: 'poe2_patch', from: '1.0.0.1', to: '1.0.1.0' }])

  // Introduce changes, additions, and removals across all 4 categories
  // 1. active_skills: negative delta + added leaf
  toSnap.active_skills.sniper.levels['1'].spirit_reservation_flat.value = 45
  toSnap.active_skills.sniper.levels['2'] = {
    spirit_reservation_flat: p(40, 'GrantedEffectsPerLevel', 99, 'Reservation', '1.0.1.0'),
  }
  // 2. actors: positive float delta (tests clean delta rounding: 2.0 -> 2.4 = +0.4) + removed leaf
  toSnap.actors.brute.damage.value = 2.4
  toSnap.actors.brute.damage.row = 77
  delete toSnap.actors['frost-mage'].energy_shield
  // 3. minion_skills: changed cast_time
  toSnap.minion_skills.FrostBoltSkeletonMageMinion.cast_time.value = 0.75
  // 4. supports: changed constant_stats + added quality_stats + removed leaf
  toSnap.supports.Muster.stat_sets[0].constant_stats.support_damage_more_pct.value = 8
  toSnap.supports.Muster.quality_stats = {
    support_muster_extra: p(0.5, 'GrantedEffectQualityStats', 12, 'StatsValuesPermille[0]', '1.0.1.0'),
  }
  delete toSnap.supports['Heavy Swing'].cast_time

  const diff = diffGameDataSnapshots(fromSnap, toSnap)
  assert.equal(diff.fromPatch, '1.0.0.1')
  assert.equal(diff.toPatch, '1.0.1.0')
  assert.equal(diff.counts.added, 2)
  assert.equal(diff.counts.removed, 2)
  assert.equal(diff.counts.changed, 4)
  assert.equal(diff.byCategory.active_skills.changed, 1)
  assert.equal(diff.byCategory.active_skills.added, 1)
  assert.equal(diff.byCategory.actors.changed, 1)
  assert.equal(diff.byCategory.actors.removed, 1)
  assert.equal(diff.byCategory.minion_skills.changed, 1)
  assert.equal(diff.byCategory.supports.changed, 1)
  assert.equal(diff.byCategory.supports.added, 1)
  assert.equal(diff.byCategory.supports.removed, 1)

  const bruteChange = diff.changed.find(item => item.path === 'actors.brute.damage')
  assert.ok(bruteChange)
  assert.equal(bruteChange.fromValue, 2)
  assert.equal(bruteChange.toValue, 2.4)
  assert.equal(bruteChange.delta, 0.4)
  assert.equal(bruteChange.fromProvenance.row, 6)
  assert.equal(bruteChange.toProvenance.row, 77)
  assert.equal(bruteChange.toProvenance.column, 'DamageMultiplier')

  const sniperChange = diff.changed.find(item => item.path === 'active_skills.sniper.levels.1.spirit_reservation_flat')
  assert.ok(sniperChange)
  assert.equal(sniperChange.delta, -5)
})

test('validateSnapshotRanges passes on a valid snapshot and catches every mislabeled-column hazard', () => {
  const base = buildValidSnapshot()
  const okResult = validateSnapshotRanges(base)
  assert.equal(okResult.ok, true, `Unexpected range errors: ${okResult.errors.join('; ')}`)
  assert.deepEqual(okResult.errors, [])

  assert.equal(validateSnapshotRanges(null).ok, false)

  const hazards = [
    ['NaN value', s => { s.actors.sniper.life.value = Number.NaN }, /finite number/],
    ['Infinity value', s => { s.actors.sniper.damage.value = Number.POSITIVE_INFINITY }, /finite number/],
    ['null value', s => { s.actors.sniper.damage.value = null }, /finite number/],
    ['negative row', s => { s.actors.sniper.life.row = -1 }, /non-negative integer/],
    ['float row', s => { s.actors.sniper.life.row = 1.5 }, /non-negative integer/],
    ['negative Spirit', s => { s.active_skills.sniper.levels['1'].spirit_reservation_flat.value = -5 }, /spirit_reservation_flat.*\[0, 500\]/],
    ['excessive Spirit', s => { s.active_skills.sniper.levels['1'].spirit_reservation_flat.value = 501 }, /spirit_reservation_flat.*\[0, 500\]/],
    ['zero Spectre reservation', s => { s.actors['vaal-guard'].pob_pre10_spectre_reservation.value = 0 }, /pob_pre10_spectre_reservation.*\[1, 500\]/],
    ['negative cast_time', s => { s.active_skills.sniper.cast_time.value = -0.5 }, /cast_time.*\[0, 30\]/],
    ['huge cast_time', s => { s.minion_skills.ArcSkeletonMageMinion.cast_time.value = 45 }, /cast_time.*\[0, 30\]/],
    ['zero attack_time', s => { s.actors.sniper.attack_time.value = 0 }, /attack_time.*\(0, 30\]/],
    ['huge attack_time', s => { s.actors.sniper.attack_time.value = 1250 }, /attack_time.*\(0, 30\]/],
    ['zero attack_range', s => { s.actors.sniper.attack_range.value = 0 }, /attack_range.*\(0, 300\]/],
    ['huge attack_range', s => { s.actors.sniper.attack_range.value = 500 }, /attack_range.*\(0, 300\]/],
    ['crit_chance > 100 on actor', s => { s.actors.sniper.crit_chance.value = 150 }, /crit_chance.*\[0, 100\]/],
    ['crit_chance < 0 on skill', s => { s.minion_skills.ArcSkeletonMageMinion.stat_sets[0].levels['1'].crit_chance.value = -1 }, /crit_chance.*\[0, 100\]/],
    ['negative life', s => { s.actors.warrior.life.value = -1 }, /life.*\(0, 100\]/],
    ['zero life', s => { s.actors.warrior.life.value = 0 }, /life.*\(0, 100\]/],
    ['life > 100', s => { s.actors.warrior.life.value = 101 }, /life.*\(0, 100\]/],
    ['zero damage', s => { s.actors.warrior.damage.value = 0 }, /damage.*\(0, 100\]/],
    ['damage_spread > 1', s => { s.actors.warrior.damage_spread.value = 1.2 }, /damage_spread.*\[0, 1\]/],
    ['negative damage_spread', s => { s.actors.warrior.damage_spread.value = -0.1 }, /damage_spread.*\[0, 1\]/],
    ['energy_shield > 10', s => { s.actors['frost-mage'].energy_shield.value = 12 }, /energy_shield.*\[0, 10\]/],
    ['tier > 20', s => { s.supports.Muster.gem.tier.value = 25 }, /tier.*\[0, 20\]/],
    ['req_str > 100', s => { s.supports.Muster.gem.req_str.value = 120 }, /req_str.*\[0, 100\]/],
    ['req_dex < 0', s => { s.supports.Muster.gem.req_dex.value = -5 }, /req_dex.*\[0, 100\]/],
    ['req_int > 100', s => { s.active_skills.sniper.gem.req_int.value = 150 }, /req_int.*\[0, 100\]/],
    ['cooldown > 300', s => { s.minion_skills.MMSVaalGuardGrenade.levels['1'].cooldown.value = 2000 }, /cooldown.*\[0, 300\]/],
    ['stored_uses < 1', s => { s.active_skills.sniper.levels['1'].stored_uses.value = 0 }, /stored_uses.*\[1, 20\]/],
    ['stored_uses > 20', s => { s.active_skills.sniper.levels['1'].stored_uses.value = 25 }, /stored_uses.*\[1, 20\]/],
    ['missing modeled active skill', s => { delete s.active_skills.sniper }, /Missing required modeled entity active_skills\.sniper/],
    ['missing modeled actor', s => { delete s.actors['plague-harvester'] }, /Missing required modeled entity actors\.plague-harvester/],
    ['missing modeled minion skill', s => { delete s.minion_skills.VaalZealotLightningSpark }, /Missing required modeled entity minion_skills\.VaalZealotLightningSpark/],
    ['missing modeled support', s => { delete s.supports.Muster }, /Missing required modeled entity supports\.Muster/],
    ['missing category', s => { delete s.supports }, /Missing required category "supports"/],
  ]

  for (const [label, mutate, pattern] of hazards) {
    const mutated = structuredClone(base)
    mutate(mutated)
    const res = validateSnapshotRanges(mutated)
    assert.equal(res.ok, false, `Expected hazard "${label}" to fail validateSnapshotRanges`)
    assert.ok(
      res.errors.some(err => pattern.test(err)),
      `Hazard "${label}" errors did not match ${pattern}: ${res.errors.join(' | ')}`,
    )
  }
})

test('formatDiffReport renders plain text and Markdown with provenance and range errors', () => {
  const fromSnap = buildValidSnapshot('1.0.0.1')
  const toSnap = buildValidSnapshot('1.0.1.0')
  toSnap.actors.brute.damage.value = 2.4
  toSnap.actors.sniper.attack_time.value = 0
  toSnap.active_skills.sniper.levels['2'] = {
    spirit_reservation_flat: p(40, 'GrantedEffectsPerLevel', 15, 'Reservation', '1.0.1.0'),
  }
  delete toSnap.actors['frost-mage'].energy_shield

  const diff = diffGameDataSnapshots(fromSnap, toSnap)
  const fromRangeCheck = validateSnapshotRanges(fromSnap)
  const toRangeCheck = validateSnapshotRanges(toSnap)

  const text = formatDiffReport(diff, { fromRangeCheck, toRangeCheck, markdown: false })
  assert.ok(text.includes('1.0.0.1 -> 1.0.1.0'))
  assert.ok(text.includes('changed=2, added=1, removed=1'))
  assert.ok(text.includes('from: PASS'))
  assert.ok(text.includes('to: FAIL'))
  assert.ok(text.includes('actors.brute.damage: 2 -> 2.4 (+0.4) [MonsterVarieties[6].DamageMultiplier]'))
  assert.ok(text.includes('+ active_skills.sniper.levels.2.spirit_reservation_flat: 40 [GrantedEffectsPerLevel[15].Reservation]'))
  assert.ok(text.includes('- actors.frost-mage.energy_shield: 0.3 [MonsterTypes[2].EnergyShieldFromLife]'))

  const md = formatDiffReport(diff, { fromRangeCheck, toRangeCheck, markdown: true })
  assert.ok(md.includes('# Derived game-data snapshot diff'))
  assert.ok(md.includes('| `actors.brute.damage` | 2 | 2.4 | +0.4 | `MonsterVarieties[6].DamageMultiplier` |'))
  assert.ok(md.includes('## Added leaves'))
  assert.ok(md.includes('## Removed leaves'))
  assert.ok(md.includes('- **to**: FAIL'))
})

test('CLI parseArgs, main, and package.json script work cleanly offline with temp files', async () => {
  const pkg = JSON.parse(readFileSync(join(webDir, 'package.json'), 'utf8'))
  assert.equal(pkg.scripts?.['data:diff'], 'node diff-game-data.mjs')

  const parsed = parseArgs(['--from=/tmp/a.json', '--to', '/tmp/b.json', '--markdown', '--no-range-check'])
  assert.equal(parsed.markdown, true)
  assert.equal(parsed.rangeCheck, false)
  assert.throws(() => parseArgs(['--bogus']), /Unknown option/)
  assert.throws(() => parseArgs(['--from', '/tmp/a.json', '--to', '/tmp/b.json', '--json', '--markdown']), /Cannot combine/)

  const capture = async (argv) => {
    let out = ''
    let err = ''
    const code = await main(argv, {
      stdout: { write: s => { out += s } },
      stderr: { write: s => { err += s } },
    })
    return { code, out, err }
  }

  const helpRes = await capture(['--help'])
  assert.equal(helpRes.code, 0)
  assert.ok(helpRes.out.includes('diff-game-data.mjs'))
  assert.equal(helpRes.err, '')

  const missingArgs = await capture(['--from', '/tmp/only-from.json'])
  assert.equal(missingArgs.code, 2)
  assert.ok(missingArgs.err.includes('Both --from'))

  const badFlag = await capture(['--unknown-flag'])
  assert.equal(badFlag.code, 2)
  assert.ok(badFlag.err.includes('Unknown option'))

  const tempDir = mkdtempSync(join(tmpdir(), 'pos-diff-game-data-test-'))
  try {
    const fromSnap = buildValidSnapshot('1.0.0.1')
    const toSnap = buildValidSnapshot('1.0.1.0')
    toSnap.actors.brute.damage.value = 2.4

    const fileA = join(tempDir, 'from.json')
    const fileB = join(tempDir, 'to.json')
    const fileBad = join(tempDir, 'bad.json')
    writeFileSync(fileA, JSON.stringify(fromSnap, null, 2))
    writeFileSync(fileB, JSON.stringify(toSnap, null, 2))

    const badSnap = structuredClone(toSnap)
    badSnap.actors.sniper.attack_time.value = 0
    writeFileSync(fileBad, JSON.stringify(badSnap, null, 2))

    const jsonRes = await capture(['--from', fileA, '--to', fileB, '--json'])
    assert.equal(jsonRes.code, 0, jsonRes.err)
    const jsonPayload = JSON.parse(jsonRes.out)
    assert.equal(jsonPayload.diff.counts.changed, 1)
    assert.equal(jsonPayload.rangeChecks.from.ok, true)
    assert.equal(jsonPayload.rangeChecks.to.ok, true)

    const mdRes = await capture(['--from', fileA, '--to', fileB, '--markdown'])
    assert.equal(mdRes.code, 0, mdRes.err)
    assert.ok(mdRes.out.includes('# Derived game-data snapshot diff'))
    assert.ok(mdRes.out.includes('actors.brute.damage'))

    const rangeFailRes = await capture(['--from', fileA, '--to', fileBad])
    assert.equal(rangeFailRes.code, 1)
    assert.ok(rangeFailRes.out.includes('to: FAIL'))
    assert.ok(rangeFailRes.out.includes('attack_time'))

    const skipRangeRes = await capture(['--from', fileA, '--to', fileBad, '--no-range-check'])
    assert.equal(skipRangeRes.code, 0)

    const warnOnlyRes = await capture(['--from', fileA, '--to', fileBad, '--no-fail-on-range-error'])
    assert.equal(warnOnlyRes.code, 0)
    assert.ok(warnOnlyRes.out.includes('to: FAIL'))

    const missingFileRes = await capture(['--from', join(tempDir, 'missing.json'), '--to', fileB])
    assert.equal(missingFileRes.code, 1)
    assert.ok(missingFileRes.err.includes('Failed to read --from snapshot'))
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})
