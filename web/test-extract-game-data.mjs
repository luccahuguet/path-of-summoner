import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  assertCacheDirOutsideRepo,
  assertInstalledExtractorMatchesLock,
  assertSafeCacheSegment,
  assertSafePatchVersion,
  buildDatHeaders,
  compareWithPob,
  DEFAULT_LOCK_PATH,
  DOCUMENTED_POB_DELTAS,
  findPoe2TableSchema,
  formatVerificationReport,
  INSTALLED_EXTRACTOR_VERSION,
  loadSchema,
  main,
  MODELED_ACTIVE_SKILLS,
  MODELED_ACTORS,
  MODELED_MINION_SKILLS,
  MODELED_SUPPORTS,
  parseArgs,
  parsePobActorBlock,
  parsePobGemByGrantedEffect,
  parsePobSkillBlock,
  provenance,
  readLockfile,
  REQUIRED_TABLES,
  resolveCdnUrl,
  resolveSafeCachePath,
  stableStringify,
  validateLockfile,
} from './extract-game-data.mjs'

const webDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(webDir, '..')

test('data/upstream.lock.json is valid and aligned with pinned repo versions', () => {
  const lock = readLockfile(DEFAULT_LOCK_PATH)
  assert.deepEqual(validateLockfile(lock), [])
  assert.equal(lock.schema_version, 1)
  assert.match(lock.poe2_patch, /^1\.0\.0\.\d+$/)
  assert.equal(lock.dat_schema.repo, 'poe-tool-dev/dat-schema')
  assert.equal(lock.dat_schema.commit, '33e4c705913fb983645cacfa7bda4e8a7007eab9')
  assert.equal(lock.pob2.repo, 'PathOfBuildingCommunity/PathOfBuilding-PoE2')
  assert.equal(lock.pob2.commit, 'dcfa74d121b8c4763270b2524bf000428176a774')
  assert.equal(lock.skilltree.repo, 'grindinggear/poe2-skilltree-export')
  assert.equal(lock.skilltree.commit, '73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18')

  const pkg = JSON.parse(readFileSync(join(webDir, 'package.json'), 'utf8'))
  assert.ok(pkg.devDependencies?.['pathofexile-dat'], 'pathofexile-dat must be a devDependency')
  assert.equal(pkg.dependencies?.['pathofexile-dat'], undefined, 'pathofexile-dat must not be a runtime dependency')
  assert.equal(pkg.scripts?.['extract-data'], 'node extract-game-data.mjs')
  assert.equal(lock.extractor.package, 'pathofexile-dat')

  const budgetTs = readFileSync(join(webDir, 'src', 'minion-budget.ts'), 'utf8')
  assert.ok(budgetTs.includes(lock.pob2.commit), 'upstream.lock.json PoB2 commit must match minion-budget.ts')

  assert.equal(MODELED_ACTIVE_SKILLS.length, 12)
  assert.equal(MODELED_ACTORS.length, 19)
  assert.equal(MODELED_MINION_SKILLS.length, 14)
  assert.equal(MODELED_SUPPORTS.length, 21)
  assert.ok(REQUIRED_TABLES.includes('GrantedEffects'))
  assert.ok(REQUIRED_TABLES.includes('MonsterVarieties'))
})

test('validateLockfile rejects malformed lockfile entries', () => {
  const valid = readLockfile(DEFAULT_LOCK_PATH)
  const broken = structuredClone(valid)
  broken.poe2_patch = '../1.0.0.1'
  broken.dat_schema.commit = 'not-a-sha'
  broken.dat_schema.schema_sha256 = 'short'
  broken.pob2.commit = 'DCFA74D1'
  broken.skilltree.license = ''
  const errors = validateLockfile(broken)
  assert.ok(errors.some(e => e.includes('poe2_patch')))
  assert.ok(errors.some(e => e.includes('dat_schema.commit')))
  assert.ok(errors.some(e => e.includes('dat_schema.schema_sha256')))
  assert.ok(errors.some(e => e.includes('pob2.commit')))
  assert.ok(errors.some(e => e.includes('skilltree.license')))
})

test('schema lookup filters strictly by PoE2 validFor & 2 and computes exact dat headers', () => {
  const fakeSchema = {
    version: 7,
    tables: [
      {
        name: 'MonsterVarieties',
        validFor: 1, // PoE1-only entry listed first must be skipped
        columns: [{ name: 'Id', type: 'string', array: false, interval: false }],
      },
      {
        name: 'MonsterVarieties',
        validFor: 2, // PoE2 entry
        columns: [
          { name: 'Id', type: 'string', array: false, interval: false },
          { name: 'MonsterType', type: 'foreignrow', array: false, interval: false },
          { name: 'LifeMultiplier', type: 'i32', array: false, interval: false },
          { name: 'AttackCrit', type: 'f32', array: false, interval: false },
          { name: 'NotSpectre', type: 'bool', array: false, interval: false },
          { name: 'Tags', type: 'foreignrow', array: true, interval: false },
        ],
      },
      {
        name: 'SharedTable',
        validFor: 3, // PoE1 + PoE2 bitmask
        columns: [{ name: 'Value', type: 'i32', array: false, interval: true }],
      },
    ],
  }

  const poe2Mv = findPoe2TableSchema(fakeSchema, 'MonsterVarieties')
  assert.equal(poe2Mv.validFor, 2)
  assert.equal(findPoe2TableSchema(fakeSchema, 'SharedTable').validFor, 3)
  assert.throws(() => findPoe2TableSchema(fakeSchema, 'MissingTable'), /PoE2 \(validFor & 2\) schema not found/)

  const fieldSize = { BOOL: 1, STRING: 8, KEY: 8, KEY_FOREIGN: 16, ARRAY: 16 }
  // 8 (string) + 16 (foreignrow) + 4 (i32) + 4 (f32) + 1 (bool) + 16 (array) = 49 bytes
  const headers = buildDatHeaders(fakeSchema, 'MonsterVarieties', { fieldSize, rowLength: 49 })
  assert.deepEqual(
    headers.map(h => [h.name, h.offset]),
    [
      ['Id', 0],
      ['MonsterType', 8],
      ['LifeMultiplier', 24],
      ['AttackCrit', 28],
      ['NotSpectre', 32],
      ['Tags', 33],
    ],
  )

  const intervalHeaders = buildDatHeaders(fakeSchema, 'SharedTable', { fieldSize, rowLength: 8 })
  assert.equal(intervalHeaders[0].offset, 0)
  assert.equal(intervalHeaders[0].type.interval, true)

  assert.throws(
    () => buildDatHeaders(fakeSchema, 'MonsterVarieties', { fieldSize, rowLength: 50 }),
    /Schema row length mismatch/,
  )
})

test('provenance helper enforces finite numbers and non-negative integer rows', () => {
  const cell = provenance(90, '1.0.0.1', 'GrantedEffectsPerLevel', 1234, 'Reservation')
  assert.deepEqual(cell, {
    value: 90,
    patch: '1.0.0.1',
    table: 'GrantedEffectsPerLevel',
    row: 1234,
    column: 'Reservation',
  })
  assert.throws(() => provenance(Number.NaN, '1.0.0.1', 'Stats', 0, 'Id'), /finite number/)
  assert.throws(() => provenance(Number.POSITIVE_INFINITY, '1.0.0.1', 'Stats', 0, 'Id'), /finite number/)
  assert.throws(() => provenance('90', '1.0.0.1', 'Stats', 0, 'Id'), /finite number/)
  assert.throws(() => provenance(90, '1.0.0.1', 'Stats', -1, 'Id'), /non-negative integer/)
  assert.throws(() => provenance(90, '1.0.0.1', 'Stats', 1.5, 'Id'), /non-negative integer/)
})

test('cache path and patch version guards reject traversal and unsafe characters', () => {
  assert.equal(assertSafePatchVersion('1.0.0.1'), '1.0.0.1')
  assert.equal(assertSafePatchVersion('0.5.5.10'), '0.5.5.10')
  for (const badPatch of ['', '../1.0.0.1', '1.0', '1.0.0.1/extra', '1.0.0.1;rm', 'latest']) {
    assert.throws(() => assertSafePatchVersion(badPatch), /Invalid PoE2 patch version/)
  }

  const root = join(tmpdir(), 'pos-safe-cache-test')
  const ok = resolveSafeCachePath(root, 'bundles', '1.0.0.1', '_.index.bin')
  assert.ok(ok.startsWith(resolve(root)))

  for (const bad of ['', '..', '.', '../escape', 'a/../b', '/etc/passwd', 'a\\b', 'a\0b', 'a//b']) {
    assert.throws(() => assertSafeCacheSegment(bad), /Refusing unsafe/)
    assert.throws(() => resolveSafeCachePath(root, bad), /Refusing unsafe/)
  }

  // Cache directories inside the repository must be refused
  assert.throws(() => assertCacheDirOutsideRepo(repoRoot), /inside repository root/)
  assert.throws(() => assertCacheDirOutsideRepo(join(repoRoot, 'data', 'cache')), /inside repository root/)
  assert.throws(() => resolveSafeCachePath(join(repoRoot, 'web', '.cache'), 'bundles'), /inside repository root/)

  // CDN URL uses lockfile base URL and installed extractor matches lockfile
  assert.equal(
    resolveCdnUrl('1.0.0.1', '_.index.bin', 'https://patch-poe2.poecdn.com'),
    'https://patch-poe2.poecdn.com/1.0.0.1/Bundles2/_.index.bin',
  )
  const lock = readLockfile(DEFAULT_LOCK_PATH)
  assert.doesNotThrow(() => assertInstalledExtractorMatchesLock(lock, INSTALLED_EXTRACTOR_VERSION))
  assert.throws(() => assertInstalledExtractorMatchesLock(lock, '0.0.0'), /does not match lockfile/)
})

test('stableStringify produces byte-identical deterministic JSON regardless of key insertion order', () => {
  const a = {
    z: 1,
    nested: { b: provenance(2.4, '1.0.0.1', 'MonsterVarieties', 10, 'DamageMultiplier'), a: [3, { y: true, x: false }] },
  }
  const b = {
    nested: { a: [3, { x: false, y: true }], b: { column: 'DamageMultiplier', row: 10, table: 'MonsterVarieties', patch: '1.0.0.1', value: 2.4 } },
    z: 1,
  }
  const jsonA = stableStringify(a)
  const jsonB = stableStringify(b)
  assert.equal(jsonA, jsonB)
  assert.ok(jsonA.endsWith('\n'))
  assert.deepEqual(JSON.parse(jsonA), a)
})

test('PoB2 Lua parsers follow duplicate-key overwrite semantics and compareWithPob checks symmetrically', () => {
  // Mirrors real PoB2 Gems.lua where duplicate outer keys overwrite earlier entries (Lua semantics)
  const sampleGemsLua = `return {
\t["Metadata/Items/Gems/SkillGemSkeletalSniper"] = {
\t\tname = "Skeletal Sniper",
\t\tgameId = "Metadata/Items/Gems/SkillGemSkeletalWarrior",
\t\tgrantedEffectId = "SummonSkeletalSnipersPlayer",
\t\treqStr = 0,
\t\treqDex = 0,
\t\treqInt = 100,
\t\tTier = 0,
\t},
\t["Metadata/Items/Gems/SkillGemSkeletalSniper"] = {
\t\tname = "Skeletal Sniper",
\t\tgameId = "Metadata/Items/Gems/SkillGemSkeletalSniper",
\t\tgrantedEffectId = "SummonSkeletalSnipersPlayer",
\t\treqStr = 0,
\t\treqDex = 0,
\t\treqInt = 100,
\t\tTier = 1,
\t},
\t["Metadata/Items/Gems/SkillGemMusterSupport"] = {
\t\tname = "Muster",
\t\tgameId = "Metadata/Items/Gem/SupportGemMuster",
\t\tgrantedEffectId = "SupportMusterPlayer",
\t\treqStr = 0,
\t\treqDex = 0,
\t\treqInt = 100,
\t\tTier = 3,
\t},
}`

  const sampleSkillLua = `
skills["SummonSkeletalSnipersPlayer"] = {
\tname = "Skeletal Sniper Minion",
\tcastTime = 0,
\tqualityStats = {
\t\t{ "active_skill_minion_damage_+%_final", 1, {  } },
\t},
\tlevels = {
\t\t[1] = { levelRequirement = 0, spiritReservationFlat = 90, },
\t\t[2] = { levelRequirement = 3, spiritReservationFlat = 65, },
\t},
\tstatSets = {
\t\t[1] = {
\t\t\tincrementalEffectiveness = 0.092720001935959,
\t\t\tconstantStats = {
\t\t\t\t{ "active_skill_minion_damage_+%_final", 0 },
\t\t\t},
\t\t\tlevels = {
\t\t\t\t[1] = { actorLevel = 1, },
\t\t\t},
\t\t},
\t},
}
skills["SupportMusterPlayer"] = {
\tname = "Muster",
\tsupport = true,
\tlevels = {
\t\t[1] = { levelRequirement = 0, },
\t},
\tstatSets = {
\t\t[1] = {
\t\t\tconstantStats = {
\t\t\t\t{ "support_undead_minion_damage_+%_final_per_different_persistent_undead_minion", 7 },
\t\t\t},
\t\t\tlevels = {
\t\t\t\t[1] = { actorLevel = 1, },
\t\t\t},
\t\t},
\t},
}`

  const sampleActorLua = `
minions["Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving"] = {
\tname = "Vaal Guard",
\tlife = 1,
\tdamage = 1,
\tdamageSpread = 0.2,
\tattackTime = 1.5,
\tattackRange = 10,
\tcritChance = 5,
\tspectreReservation = 50,
}`

  const sniperGem = parsePobGemByGrantedEffect(
    sampleGemsLua,
    'SummonSkeletalSnipersPlayer',
    'Metadata/Items/Gems/SkillGemSkeletalSniper',
  )
  assert.equal(sniperGem?.gameId, 'Metadata/Items/Gems/SkillGemSkeletalSniper')
  assert.equal(sniperGem?.Tier, 1)

  const pobRef = {
    commit: 'dcfa74d121b8c4763270b2524bf000428176a774',
    gems: {
      SummonSkeletalSnipersPlayer: sniperGem,
      SupportMusterPlayer: parsePobGemByGrantedEffect(
        sampleGemsLua,
        'SupportMusterPlayer',
        'Metadata/Items/Gem/SupportGemMuster',
      ),
    },
    skills: {
      SummonSkeletalSnipersPlayer: parsePobSkillBlock(sampleSkillLua, 'SummonSkeletalSnipersPlayer'),
      SupportMusterPlayer: parsePobSkillBlock(sampleSkillLua, 'SupportMusterPlayer'),
    },
    actors: {
      'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving': parsePobActorBlock(
        sampleActorLua,
        'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
      ),
    },
  }

  const p = (v, t, r, c) => provenance(v, '1.0.0.1', t, r, c)
  const extracted = {
    active_skills: {
      sniper: {
        granted_effect_id: 'SummonSkeletalSnipersPlayer',
        cast_time: p(0, 'GrantedEffects', 1, 'CastTime'),
        gem: {
          base_item_id: 'Metadata/Items/Gems/SkillGemSkeletalSniper',
          req_str: p(0, 'SkillGems', 126, 'StrengthRequirementPercent'),
          req_dex: p(0, 'SkillGems', 126, 'DexterityRequirementPercent'),
          req_int: p(100, 'SkillGems', 126, 'IntelligenceRequirementPercent'),
          tier: p(1, 'SkillGems', 126, 'CraftingLevel'),
        },
        quality_stats: {
          'active_skill_minion_damage_+%_final': p(1, 'GrantedEffectQualityStats', 5, 'StatsValuesPermille[0]'),
        },
        levels: {
          '1': { spirit_reservation_flat: p(90, 'GrantedEffectsPerLevel', 10, 'Reservation') },
          '2': { spirit_reservation_flat: p(65, 'GrantedEffectsPerLevel', 11, 'Reservation') },
        },
        stat_sets: [
          {
            incremental_effectiveness: p(Math.fround(0.09272), 'GrantedEffectStatSets', 2, 'IncrementalEffectiveness'),
            constant_stats: { 'active_skill_minion_damage_+%_final': p(0, 'GrantedEffectStatSets', 2, 'ConstantStatsValues[0]') },
            levels: { '1': {} },
          },
        ],
      },
    },
    actors: {
      'vaal-guard': {
        pob_key: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
        life: p(1, 'MonsterVarieties', 50, 'LifeMultiplier'),
        damage: p(1, 'MonsterVarieties', 50, 'DamageMultiplier'),
        damage_spread: p(0.2, 'MonsterTypes', 12, 'DamageSpread'),
        attack_time: p(1.5, 'MonsterVarieties', 50, 'AttackSpeed'),
        attack_range: p(10, 'MonsterVarieties', 50, 'MaximumAttackDistance'),
        crit_chance: p(5, 'MonsterVarieties', 50, 'AttackCrit'),
        pob_pre10_spectre_reservation: p(50, 'MonsterVarieties', 50, 'ExperienceMultiplier'),
      },
    },
    minion_skills: {},
    supports: {
      Muster: {
        granted_effect_id: 'SupportMusterPlayer',
        cast_time: p(0, 'GrantedEffects', 200, 'CastTime'),
        gem: {
          base_item_id: 'Metadata/Items/Gem/SupportGemMuster',
          req_str: p(0, 'SkillGems', 300, 'StrengthRequirementPercent'),
          req_dex: p(0, 'SkillGems', 300, 'DexterityRequirementPercent'),
          req_int: p(100, 'SkillGems', 300, 'IntelligenceRequirementPercent'),
          tier: p(3, 'SkillGems', 300, 'CraftingLevel'),
        },
        levels: { '1': {} },
        stat_sets: [
          {
            constant_stats: {
              'support_undead_minion_damage_+%_final_per_different_persistent_undead_minion': p(7, 'GrantedEffectStatSets', 400, 'ConstantStatsValues[0]'),
            },
            levels: { '1': {} },
          },
        ],
      },
    },
  }

  assert.equal(DOCUMENTED_POB_DELTAS.length, 1)
  assert.equal(DOCUMENTED_POB_DELTAS[0].id, 'pob2-combo-temp-additional-stat-sets')
  assert.equal(
    DOCUMENTED_POB_DELTAS[0].match({
      category: 'minion_skills',
      entity: 'MeleeAtAnimationSpeedComboTEMP',
      field: 'stat_sets.length',
      extractedValue: 6,
      pobValue: 1,
    }),
    true,
  )
  assert.equal(
    DOCUMENTED_POB_DELTAS[0].match({
      category: 'minion_skills',
      entity: 'MeleeAtAnimationSpeedComboTEMP',
      field: 'stat_sets.length',
      extractedValue: 5,
      pobValue: 1,
    }),
    false,
  )
  const ok = compareWithPob(extracted, pobRef)
  assert.equal(ok.mismatches.length, 0)
  assert.equal(ok.documentedDeltas.length, 0)
  assert.equal(ok.exactMatches, ok.totalChecks)

  const report = formatVerificationReport(ok, { patch: '1.0.0.1', pobCommit: pobRef.commit })
  assert.ok(report.includes('Unexplained mismatch : 0'))

  // Introducing an unexpected numeric delta must fail cleanly
  const mutated = structuredClone(extracted)
  mutated.supports.Muster.stat_sets[0].constant_stats['support_undead_minion_damage_+%_final_per_different_persistent_undead_minion'].value = 8
  const bad = compareWithPob(mutated, pobRef)
  assert.equal(bad.mismatches.length, 1)
  assert.equal(bad.mismatches[0].entity, 'Muster')
  assert.equal(bad.mismatches[0].extractedValue, 8)
  assert.equal(bad.mismatches[0].pobValue, 7)

  // Symmetric checks: missing PoB gem, missing extracted constant stat, or omitted level must fail
  const missingGemRef = structuredClone(pobRef)
  delete missingGemRef.gems.SupportMusterPlayer
  assert.ok(compareWithPob(extracted, missingGemRef).mismatches.some(m => m.field === 'gem' && m.entity === 'Muster'))

  const droppedStat = structuredClone(extracted)
  delete droppedStat.supports.Muster.stat_sets[0].constant_stats['support_undead_minion_damage_+%_final_per_different_persistent_undead_minion']
  assert.ok(compareWithPob(droppedStat, pobRef).mismatches.some(m => m.reason.includes('Missing in extracted')))

  const droppedLevel = structuredClone(extracted)
  delete droppedLevel.active_skills.sniper.levels['1'].spirit_reservation_flat
  assert.ok(compareWithPob(droppedLevel, pobRef).mismatches.some(m => m.field === 'levels.1.spirit_reservation_flat'))
})

test('loadSchema validates SHA-256 against lockfile and uses local disk cache without real network', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'pos-schema-test-'))
  try {
    const body = JSON.stringify({ version: 7, tables: [] })
    const sha = createHash('sha256').update(body).digest('hex')
    const lock = {
      dat_schema: {
        commit: '33e4c705913fb983645cacfa7bda4e8a7007eab9',
        schema_url: 'https://example.invalid/schema.min.json',
        schema_sha256: sha,
      },
    }

    let fetchCount = 0
    const mockFetch = async () => {
      fetchCount++
      return { ok: true, status: 200, async arrayBuffer() { return Buffer.from(body) } }
    }

    const first = await loadSchema(lock, { cacheDir: tempDir, fetchImpl: mockFetch })
    assert.equal(first.fromCache, false)
    assert.equal(first.sha256, sha)
    assert.equal(fetchCount, 1)

    // Second load must hit disk cache with zero fetch calls
    const second = await loadSchema(lock, {
      cacheDir: tempDir,
      fetchImpl: async () => { throw new Error('Should not hit network on cache hit') },
    })
    assert.equal(second.fromCache, true)
    assert.equal(second.sha256, sha)

    // Drifted schema must fail unless --allow-schema-drift is enabled
    const badLock = {
      dat_schema: {
        commit: '33e4c705913fb983645cacfa7bda4e8a7007eab9',
        schema_url: 'https://example.invalid/schema.min.json',
        schema_sha256: '0'.repeat(64),
      },
    }
    await assert.rejects(
      () => loadSchema(badLock, { cacheDir: tempDir, fetchImpl: mockFetch }),
      /SHA-256 mismatch/,
    )
    const drifted = await loadSchema(badLock, { cacheDir: tempDir, allowSchemaDrift: true, fetchImpl: mockFetch })
    assert.equal(drifted.sha256, sha)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})

test('CLI parseArgs and main handle --help and invalid flags without network', async () => {
  const parsed = parseArgs(['--patch', '1.0.0.1', '--verify-pob', '--out=/tmp/out.json'])
  assert.equal(parsed.patch, '1.0.0.1')
  assert.equal(parsed.verifyPob, true)
  assert.equal(parsed.out, resolve('/tmp/out.json'))
  assert.throws(() => parseArgs(['--unknown-flag']), /Unknown option/)
  assert.throws(() => parseArgs(['--patch', '../bad']), /Invalid PoE2 patch version/)
  assert.throws(() => parseArgs(['--cache-dir', join(repoRoot, 'data')]), /inside repository root/)
  assert.throws(() => parseArgs(['--pob-cache-dir', repoRoot]), /inside repository root/)

  let out = ''
  let err = ''
  const helpCode = await main(['--help'], {
    stdout: { write: s => { out += s } },
    stderr: { write: s => { err += s } },
  })
  assert.equal(helpCode, 0)
  assert.ok(out.includes('extract-game-data.mjs'))
  assert.equal(err, '')

  let badErr = ''
  const badCode = await main(['--bogus'], {
    stdout: { write: () => {} },
    stderr: { write: s => { badErr += s } },
  })
  assert.equal(badCode, 2)
  assert.ok(badErr.includes('Unknown option'))
})
