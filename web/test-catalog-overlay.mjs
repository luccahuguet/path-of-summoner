import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { loadResolvedMinionCatalog, resolveMinionCatalogWithMetadata } from './load-catalog.mjs'
import {
  extractMarkdownHeadingSlugs,
  isProvenanceLeaf,
  resolveMinionCatalog,
  slugifyMarkdownHeading,
} from './src/catalog-overlay.ts'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

const leaf = (value, table = 'MonsterVarieties', row = 1, column = 'AttackSpeed') => ({
  value,
  patch: '1.0.0.1',
  table,
  row,
  column,
})

const sampleGenerated = {
  active_skills: {
    sniper: {
      gem: {
        tier: leaf(1, 'SkillGems', 126, 'CraftingLevel'),
      },
      levels: {
        '1': { spirit_reservation_flat: leaf(90, 'GrantedEffectsPerLevel', 1, 'SpiritReservationFlat') },
        '2': { spirit_reservation_flat: leaf(65, 'GrantedEffectsPerLevel', 2, 'SpiritReservationFlat') },
        '3': { spirit_reservation_flat: leaf(50, 'GrantedEffectsPerLevel', 3, 'SpiritReservationFlat') },
      },
      stat_sets: [
        {
          constant_stats: {
            radius: leaf(16, 'GrantedEffectStatSets', 10, 'ConstantStatsValues[0]'),
          },
          levels: {
            '1': { pack_size: leaf(3, 'GrantedEffectStatSetsPerLevel', 1, 'AdditionalStatsValues[0]') },
            '2': { pack_size: leaf(4, 'GrantedEffectStatSetsPerLevel', 2, 'AdditionalStatsValues[0]') },
          },
        },
        {
          constant_stats: {
            radius: leaf(8, 'GrantedEffectStatSets', 11, 'ConstantStatsValues[0]'),
          },
        },
      ],
    },
  },
  actors: {
    sniper: {
      attack_time: leaf(1.5, 'MonsterVarieties', 1871, 'AttackSpeed'),
      attack_range: leaf(80, 'MonsterVarieties', 1871, 'MaximumAttackDistance'),
      bad_nan: leaf(Number.NaN, 'MonsterVarieties', 1871, 'Bad'),
      nested_obj: { a: 1 },
    },
  },
}

const sampleReferences = [
  '# References',
  '',
  '## Muster',
  '',
  '## Content Update 1.0.0 — Modeled support gems audit (checked 2026-12-09)',
  '',
  '```markdown',
  '## Heading Inside Code Fence',
  '```',
  '',
  '### Official 1.0.0 statements',
  '### Official 1.0.0 statements',
  '',
  '## Skeletal Sniper ordinary attacks',
].join('\n')

test('Markdown heading slugifier matches GitHub heading anchor rules and skips fenced blocks', () => {
  assert.equal(slugifyMarkdownHeading('Muster'), 'muster')
  assert.equal(
    slugifyMarkdownHeading('Content Update 1.0.0 — Modeled support gems audit (checked 2026-12-09)'),
    'content-update-100--modeled-support-gems-audit-checked-2026-12-09',
  )
  assert.equal(slugifyMarkdownHeading('Skeletal Sniper ordinary attacks'), 'skeletal-sniper-ordinary-attacks')

  const slugs = extractMarkdownHeadingSlugs(sampleReferences)
  assert.ok(slugs.has('muster'))
  assert.ok(slugs.has('content-update-100--modeled-support-gems-audit-checked-2026-12-09'))
  assert.ok(slugs.has('official-100-statements'))
  assert.ok(slugs.has('official-100-statements-1'))
  assert.ok(!slugs.has('heading-inside-code-fence'))

  const realReferences = readFileSync(join(repoRoot, 'REFERENCES.md'), 'utf8')
  const realSlugs = extractMarkdownHeadingSlugs(realReferences)
  assert.ok(realSlugs.has('muster'))
  assert.ok(realSlugs.has('content-update-100--modeled-support-gems-audit-checked-2026-12-09'))
  assert.ok(realSlugs.has('skeletal-sniper-ordinary-attacks'))
})

test('$ref resolves provenance leaves to plain primitives, strips generated_data, and rejects bad paths', () => {
  const raw = {
    generated_data: 'generated/poe2-1.0.0.1.json',
    skill: {
      min_cut_level: { $ref: 'active_skills.sniper.gem.tier' },
      attack_time: { $ref: 'actors.sniper.attack_time' },
      attack_range: { $ref: 'actors.sniper.attack_range' },
    },
  }
  const before = structuredClone(raw)
  const resolved = resolveMinionCatalog(raw, sampleGenerated, { referencesText: sampleReferences })

  assert.deepEqual(raw, before, 'resolveMinionCatalog must not mutate rawCatalog')
  assert.equal(Object.hasOwn(resolved, 'generated_data'), false)
  assert.deepEqual(resolved, {
    skill: {
      min_cut_level: 1,
      attack_time: 1.5,
      attack_range: 80,
    },
  })

  assert.throws(
    () => resolveMinionCatalog({ x: { $ref: 'actors.sniper.missing_field' } }, sampleGenerated),
    /Missing generated data path/,
  )
  assert.throws(
    () => resolveMinionCatalog({ x: { $ref: 'actors.sniper.toString' } }, sampleGenerated),
    /Missing generated data path/,
  )
  assert.throws(
    () => resolveMinionCatalog({ x: { $ref: 'actors.sniper.bad_nan' } }, sampleGenerated),
    /finite number or primitive/,
  )
  assert.throws(
    () => resolveMinionCatalog({ x: { $ref: 'actors.sniper.nested_obj' } }, sampleGenerated),
    /finite number or primitive/,
  )
  assert.throws(
    () => resolveMinionCatalog({ x: { $ref: 'actors.sniper.attack_time', extra: 1 } }, sampleGenerated),
    /Unexpected key/,
  )
  assert.throws(
    () => resolveMinionCatalog({ x: { $ref: 'actors.sniper.attack_time' } }, null),
    /generated data is missing/,
  )
})

test('$ref_levels resolves ordered level arrays and rejects missing levels or bad patterns', () => {
  const resolved = resolveMinionCatalog(
    {
      costs: {
        $ref_levels: 'active_skills.sniper.levels.*.spirit_reservation_flat',
        levels: [1, 3],
      },
    },
    sampleGenerated,
  )
  assert.deepEqual(resolved, { costs: [90, 65, 50] })

  assert.throws(
    () => resolveMinionCatalog(
      { costs: { $ref_levels: 'active_skills.sniper.levels.*.spirit_reservation_flat', levels: [1, 4] } },
      sampleGenerated,
    ),
    /Missing generated data path/,
  )
  assert.throws(
    () => resolveMinionCatalog(
      { costs: { $ref_levels: 'active_skills.sniper.levels.1.spirit_reservation_flat', levels: [1, 3] } },
      sampleGenerated,
    ),
    /exactly one "\*"/,
  )
  assert.throws(
    () => resolveMinionCatalog(
      { costs: { $ref_levels: 'active_skills.sniper.levels.*.spirit_reservation_flat', levels: [3, 1] } },
      sampleGenerated,
    ),
    /Invalid levels range/,
  )
})

test('$ref and $ref_levels support canonical array index segments and reject invalid array indices', () => {
  const resolved = resolveMinionCatalog(
    {
      radius0: { $ref: 'active_skills.sniper.stat_sets.0.constant_stats.radius' },
      radius1: { $ref: 'active_skills.sniper.stat_sets.1.constant_stats.radius' },
      sizes: {
        $ref_levels: 'active_skills.sniper.stat_sets.0.levels.*.pack_size',
        levels: [1, 2],
      },
    },
    sampleGenerated,
  )
  assert.deepEqual(resolved, { radius0: 16, radius1: 8, sizes: [3, 4] })

  for (const badIndex of ['01', '-1', '2', 'length', 'push', 'toString']) {
    assert.throws(
      () => resolveMinionCatalog({ x: { $ref: `active_skills.sniper.stat_sets.${badIndex}` } }, sampleGenerated),
      /Missing generated data path/,
      `Expected array index ${JSON.stringify(badIndex)} to be rejected`,
    )
  }
})

test('override accepts valid scalar and array overrides with REFERENCES.md anchors and rejects stale or undocumented overrides', () => {
  const scalarResolved = resolveMinionCatalog(
    {
      range: {
        $ref: 'actors.sniper.attack_range',
        override: {
          value: 75,
          reason: 'Verified live patch override for sniper range',
          references: 'REFERENCES.md#skeletal-sniper-ordinary-attacks',
        },
      },
      tier: {
        $ref: 'active_skills.sniper.gem.tier',
        override: {
          value: 2,
          reason: 'Short anchor syntax also supported',
          references: '#muster',
        },
      },
    },
    sampleGenerated,
    { referencesText: sampleReferences },
  )
  assert.deepEqual(scalarResolved, { range: 75, tier: 2 })

  const arrayResolved = resolveMinionCatalog(
    {
      costs: {
        $ref_levels: 'active_skills.sniper.levels.*.spirit_reservation_flat',
        levels: [1, 3],
        override: {
          value: [85, 65, 50],
          reason: 'Hotfix level 1 reservation cost',
          references: 'REFERENCES.md#content-update-100--modeled-support-gems-audit-checked-2026-12-09',
        },
      },
    },
    sampleGenerated,
    { referencesText: sampleReferences },
  )
  assert.deepEqual(arrayResolved, { costs: [85, 65, 50] })

  // Stale scalar override must throw
  assert.throws(
    () => resolveMinionCatalog(
      {
        range: {
          $ref: 'actors.sniper.attack_range',
          override: {
            value: 80,
            reason: 'Matches generated value so this override is stale',
            references: 'REFERENCES.md#skeletal-sniper-ordinary-attacks',
          },
        },
      },
      sampleGenerated,
      { referencesText: sampleReferences },
    ),
    /Stale override/,
  )

  // Stale array override must throw
  assert.throws(
    () => resolveMinionCatalog(
      {
        costs: {
          $ref_levels: 'active_skills.sniper.levels.*.spirit_reservation_flat',
          levels: [1, 3],
          override: {
            value: [90, 65, 50],
            reason: 'Matches generated array so this override is stale',
            references: 'REFERENCES.md#skeletal-sniper-ordinary-attacks',
          },
        },
      },
      sampleGenerated,
      { referencesText: sampleReferences },
    ),
    /Stale override/,
  )

  // Missing or blank reason must throw
  assert.throws(
    () => resolveMinionCatalog(
      {
        range: {
          $ref: 'actors.sniper.attack_range',
          override: {
            value: 75,
            reason: '   ',
            references: 'REFERENCES.md#skeletal-sniper-ordinary-attacks',
          },
        },
      },
      sampleGenerated,
      { referencesText: sampleReferences },
    ),
    /non-empty reason/,
  )

  // Missing REFERENCES.md anchor must throw
  assert.throws(
    () => resolveMinionCatalog(
      {
        range: {
          $ref: 'actors.sniper.attack_range',
          override: {
            value: 75,
            reason: 'Points to nonexistent anchor',
            references: 'REFERENCES.md#does-not-exist',
          },
        },
      },
      sampleGenerated,
      { referencesText: sampleReferences },
    ),
    /missing REFERENCES\.md anchor "#does-not-exist"/,
  )

  // Invalid anchor format must throw
  assert.throws(
    () => resolveMinionCatalog(
      {
        range: {
          $ref: 'actors.sniper.attack_range',
          override: {
            value: 75,
            reason: 'Missing hash anchor',
            references: 'REFERENCES.md',
          },
        },
      },
      sampleGenerated,
      { referencesText: sampleReferences },
    ),
    /invalid references anchor/,
  )

  // Broken $ref still throws even when override is present
  assert.throws(
    () => resolveMinionCatalog(
      {
        range: {
          $ref: 'actors.sniper.nonexistent',
          override: {
            value: 75,
            reason: 'Cannot mask broken $ref',
            references: 'REFERENCES.md#skeletal-sniper-ordinary-attacks',
          },
        },
      },
      sampleGenerated,
      { referencesText: sampleReferences },
    ),
    /Missing generated data path/,
  )
})

test('load-catalog rejects unsafe generated_data paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pos-overlay-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dataDir = join(dir, 'data')
  mkdirSync(dataDir, { recursive: true })
  const minionsPath = join(dataDir, 'minions.yml')
  const refsPath = join(dir, 'REFERENCES.md')
  writeFileSync(refsPath, '# References\n')

  for (const badPath of ['../outside.json', '/etc/passwd', 'generated\\win.json', '']) {
    assert.throws(
      () => resolveMinionCatalogWithMetadata({ generated_data: badPath }, { minionsPath, referencesPath: refsPath }),
      /Invalid generated_data relative path/,
    )
  }
})

test('real data/minions.yml resolves all 21 modeled skills and 42 supports cleanly with full overlay coverage and zero leakage', () => {
  const rawYamlText = readFileSync(join(repoRoot, 'data', 'minions.yml'), 'utf8')
  assert.equal(rawYamlText.includes(';'), false, 'Raw data/minions.yml must contain zero semicolons')

  const rawCatalog = parseYaml(rawYamlText)
  const resolved = loadResolvedMinionCatalog()
  assert.equal(JSON.stringify(resolved).includes(';'), false, 'Resolved data/minions.yml must contain zero semicolons')
  assert.equal(Object.hasOwn(resolved, 'generated_data'), false, 'Resolved catalog must strip generated_data')

  const rawSkills = rawCatalog.planning_catalog.skills
  const rawSupports = rawCatalog.planning_catalog.supports
  const resolvedSkills = resolved.planning_catalog.skills
  const resolvedSupports = resolved.planning_catalog.supports
  assert.equal(resolvedSkills.length, 21, 'Expected 21 modeled minion, companion, and Spectre groups')
  assert.equal(resolvedSupports.length, 42, 'Expected 42 modeled support gems')

  const isRefDirective = node => Boolean(node && typeof node === 'object' && !Array.isArray(node) && Object.hasOwn(node, '$ref'))
  const isRefLevelsDirective = node => Boolean(node && typeof node === 'object' && !Array.isArray(node) && Object.hasOwn(node, '$ref_levels'))

  // Every skill group must bind sourced timing/range and reservation/cut-level directives
  for (const rawSkill of rawSkills) {
    assert.ok(isRefDirective(rawSkill.delivery.values.base_interval_seconds.value), `${rawSkill.id}: base_interval_seconds must use $ref`)
    assert.ok(isRefDirective(rawSkill.delivery.values.actor_range_units.value), `${rawSkill.id}: actor_range_units must use $ref`)
    if (rawSkill.id !== 'warrior' && rawSkill.id !== 'hound') {
      assert.ok(isRefDirective(rawSkill.min_cut_level), `${rawSkill.id}: min_cut_level must use $ref`)
    }
    if (rawSkill.reservation.costs !== null) {
      assert.ok(isRefLevelsDirective(rawSkill.reservation.costs), `${rawSkill.id}: reservation.costs must use $ref_levels`)
    } else if (rawSkill.id !== 'hound') {
      assert.ok(Array.isArray(rawSkill.reservation.constant) && rawSkill.reservation.constant.length === 2, `${rawSkill.id}: reservation.constant must be a 2-tuple`)
      assert.ok(isRefDirective(rawSkill.reservation.constant[0]), `${rawSkill.id}: reservation.constant[0] must use $ref`)
      assert.ok(isRefDirective(rawSkill.reservation.constant[1]), `${rawSkill.id}: reservation.constant[1] must use $ref`)
    }
  }
  const rawWolfPack = rawSkills.find(skill => skill.id === 'wolf-pack')
  assert.ok(isRefLevelsDirective(rawWolfPack.pack.sizes), 'wolf-pack pack.sizes must use $ref_levels')
  const rawRavenousSwarm = rawSkills.find(skill => skill.id === 'ravenous-swarm')
  assert.ok(isRefLevelsDirective(rawRavenousSwarm.pack.sizes), 'ravenous-swarm pack.sizes must use $ref_levels')

  // Every support must bind its gem tier via $ref
  for (const rawSupport of rawSupports) {
    assert.ok(isRefDirective(rawSupport.tier), `${rawSupport.name}: tier must use $ref`)
  }

  // Count all $ref and $ref_levels directives to guard against regressions back to hardcoded literals
  let refCount = 0
  let refLevelsCount = 0
  let overrideCount = 0
  const countDirectives = (node) => {
    if (Array.isArray(node)) {
      node.forEach(countDirectives)
      return
    }
    if (!node || typeof node !== 'object') return
    if (Object.hasOwn(node, '$ref')) {
      refCount++
      if (Object.hasOwn(node, 'override')) overrideCount++
      return
    }
    if (Object.hasOwn(node, '$ref_levels')) {
      refLevelsCount++
      if (Object.hasOwn(node, 'override')) overrideCount++
      return
    }
    for (const value of Object.values(node)) countDirectives(value)
  }
  countDirectives(rawCatalog)
  assert.equal(refCount, 176, 'Expected 176 $ref bindings across data/minions.yml')
  assert.equal(refLevelsCount, 11, 'Expected 11 $ref_levels bindings across data/minions.yml')
  assert.equal(overrideCount, 15, 'Expected 9 Bind Spectre min_cut_level overrides + 6 GhazzyTV 1.0 Spectre reservation overrides')

  const skillById = new Map(resolvedSkills.map(skill => [skill.id, skill]))
  const supportByName = new Map(resolvedSupports.map(support => [support.name, support]))

  // Verify exact resolved values across player minions, companions, Spectres, supports, and model assumptions
  const sniper = skillById.get('sniper')
  assert.equal(sniper.min_cut_level, 1)
  assert.deepEqual(
    sniper.reservation.costs,
    [
      90, 65, 50, 41, 37, 37, 35, 35, 35, 33,
      33, 33, 31, 31, 31, 31, 30, 30, 30, 30,
      29, 29, 29, 29, 29, 28, 28, 28, 28, 28,
      27, 27, 27, 27, 27, 26, 26, 26, 26, 26,
    ],
  )
  assert.equal(sniper.delivery.values.base_interval_seconds.value, 1.5)
  assert.equal(sniper.delivery.values.actor_range_units.value, 80)

  const frostMage = skillById.get('frost-mage')
  assert.equal(frostMage.min_cut_level, 5)
  assert.equal(frostMage.delivery.values.base_interval_seconds.value, 1.25)
  assert.equal(frostMage.delivery.values.projectile_lifetime_ms.value, 180)
  assert.equal(frostMage.delivery.values.impact_radius_units.value, 8)

  const arsonist = skillById.get('arsonist')
  assert.equal(arsonist.min_cut_level, 3)
  assert.equal(arsonist.delivery.values.impact_radius_units.value, 16)
  assert.equal(arsonist.delivery.values.detonation_time_ms.value, 2000)

  const wolfPack = skillById.get('wolf-pack')
  assert.equal(wolfPack.min_cut_level, 8)
  assert.deepEqual(wolfPack.reservation.constant, [60, 60])
  assert.deepEqual(wolfPack.pack.sizes, [
    3, 3, 3, 3, 3, 3, 4, 4, 4, 4,
    4, 4, 5, 5, 5, 5, 5, 5, 6, 6,
    6, 6, 6, 6, 7, 7, 7, 7, 7, 7,
    8, 8, 8, 8, 8, 8, 9, 9, 9, 9,
  ])

  const rhoa = skillById.get('rhoa-companion')
  assert.equal(rhoa.min_cut_level, 14)
  assert.deepEqual(rhoa.reservation.constant, [100, 100])
  assert.equal(rhoa.delivery.values.base_interval_seconds.value, 1.23)

  const swarm = skillById.get('ravenous-swarm')
  assert.equal(swarm.min_cut_level, 4)
  assert.deepEqual(swarm.reservation.constant, [30, 30])
  assert.deepEqual(swarm.pack.sizes, [
    3, 3, 3, 3, 3, 3, 3, 3,
    4, 4, 4, 4, 4, 4, 4, 4,
    5, 5, 5, 5, 5, 5, 5, 5,
    6, 6, 6, 6, 6, 6, 6, 6,
    7, 7, 7, 7, 7, 7, 7, 7,
  ])
  assert.equal(swarm.pack.quality_per_actor, null)
  assert.equal(swarm.delivery.values.base_interval_seconds.value, 0.7)
  assert.equal(swarm.delivery.values.actor_range_units.value, 1)

  for (const [id, expectedSpirit] of [
    ['frost-wraith', 59],
    ['lightning-wraith', 71],
    ['vaal-guard', 32],
    ['gargantuan-wasp', 84],
    ['plague-harvester', 60],
    ['powered-zealot', 55],
    ['unearthed-runecaster', 60],
    ['faridun-impaler', 67],
    ['forgotten-stag', 65],
  ]) {
    const spectre = skillById.get(id)
    assert.ok(spectre, `Expected Spectre ${id} in resolved catalog`)
    assert.equal(spectre.min_cut_level, 7, `${id} min_cut_level`)
    assert.deepEqual(spectre.reservation.constant, [expectedSpirit, expectedSpirit], `${id} reservation.constant`)
  }
  assert.equal(skillById.get('vaal-guard').delivery.values.base_interval_seconds.value, 2)
  assert.equal(skillById.get('vaal-guard').delivery.values.impact_radius_units.value, 18)
  assert.equal(skillById.get('vaal-guard').delivery.values.detonation_time_ms.value, 1500)
  assert.equal(skillById.get('powered-zealot').delivery.values.base_interval_seconds.value, 1.2)
  assert.equal(skillById.get('powered-zealot').delivery.values.projectile_lifetime_ms.value, 2000)

  assert.equal(supportByName.get('Heavy Swing').tier, 4)
  assert.equal(supportByName.get('Heft').tier, 5)
  assert.equal(supportByName.get('Muster').tier, 3)
  assert.equal(supportByName.get('Multishot I').tier, 1)
  assert.equal(supportByName.get('Multishot II').tier, 2)
  assert.equal(supportByName.get('Rapid Attacks I').tier, 1)
  assert.equal(supportByName.get('Corrosion').tier, 1)
  assert.equal(supportByName.get('Armour Demolisher I').tier, 1)

  assert.equal(resolved.model_assumptions.magnified_area.value.increased_area_percent, 35)
  assert.equal(resolved.model_assumptions.physical_supports.value.heavy_swing_physical_more_percent, 35)
  assert.equal(resolved.model_assumptions.physical_supports.value.heft_max_physical_more_percent, 30)
  assert.equal(resolved.model_assumptions.physical_supports.value.brutality_gain_extra_physical_percent, 25)
  assert.equal(resolved.model_assumptions.rage_support.value.rage_per_melee_hit, 3)
  assert.equal(resolved.model_assumptions.rapid_attacks_support.value.attack_speed_increased_percent, 15)
  assert.equal(resolved.model_assumptions.rapid_attacks_support.value.vaal_guard_attack_time_seconds, 1.5)
  assert.equal(resolved.model_assumptions.rapid_attacks_support.value.vaal_guard_cooldown_seconds, 2)
  assert.equal(resolved.model_assumptions.armour_break_supports.value.corrosion_poison_break_percent, 30)
  assert.equal(resolved.model_assumptions.armour_break_supports.value.armour_demolisher_i_more_percent, 50)
  assert.deepEqual(resolved.model_assumptions.armour_break_supports.value.ravenous_swarm_armour_break_on_hit, [
    1, 2, 2, 3, 4, 5, 8, 11, 16, 23,
    33, 45, 54, 65, 82, 98, 105, 112, 119, 127,
    135, 144, 154, 164, 174, 185, 197, 210, 223, 238,
    253, 269, 286, 304, 322, 341, 372, 405, 445, 500,
  ])

  // Walk entire resolved catalog to guarantee zero provenance leaves or unresolved directives remain
  const visit = (node, path = '$') => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${path}[${index}]`))
      return
    }
    if (!node || typeof node !== 'object') return
    assert.equal(isProvenanceLeaf(node), false, `Provenance leaf leaked at ${path}`)
    assert.equal(Object.hasOwn(node, '$ref'), false, `Unresolved $ref leaked at ${path}`)
    assert.equal(Object.hasOwn(node, '$ref_levels'), false, `Unresolved $ref_levels leaked at ${path}`)
    for (const [key, value] of Object.entries(node)) visit(value, `${path}.${key}`)
  }
  visit(resolved)
})

test('committed data/generated/poe2-1.0.0.1.json matches data/upstream.lock.json and modeled entity scope', () => {
  const lock = JSON.parse(readFileSync(join(repoRoot, 'data', 'upstream.lock.json'), 'utf8'))
  const snapshot = JSON.parse(readFileSync(join(repoRoot, 'data', 'generated', `poe2-${lock.poe2_patch}.json`), 'utf8'))

  assert.equal(snapshot.schema_version, 1)
  assert.equal(snapshot.patch, lock.poe2_patch)
  assert.equal(snapshot.sources.poe2_patch, lock.poe2_patch)
  assert.equal(snapshot.sources.schema_commit, lock.dat_schema.commit)
  assert.equal(snapshot.sources.schema_sha256, lock.dat_schema.schema_sha256)
  assert.equal(snapshot.sources.schema_drift, false)
  assert.equal(snapshot.sources.pob2_commit, lock.pob2.commit)
  assert.equal(snapshot.sources.extractor_package, lock.extractor.package)
  assert.equal(snapshot.sources.extractor_version, lock.extractor.version)

  assert.equal(Object.keys(snapshot.active_skills).length, 13)
  assert.ok(Object.hasOwn(snapshot.active_skills, 'ravenous-swarm'))
  assert.equal(Object.keys(snapshot.actors).length, 21)
  assert.ok(Object.hasOwn(snapshot.actors, 'ravenous-swarm'))
  assert.ok(Object.hasOwn(snapshot.actors, 'plague-harvester'))
  assert.ok(Object.hasOwn(snapshot.actors, 'unearthed-runecaster'))
  assert.ok(Object.hasOwn(snapshot.actors, 'faridun-impaler'))
  assert.ok(Object.hasOwn(snapshot.actors, 'forgotten-stag'))
  assert.equal(Object.keys(snapshot.minion_skills).length, 15)
  assert.ok(Object.hasOwn(snapshot.minion_skills, 'RavenousSwarmAttack'))
  assert.ok(Object.hasOwn(snapshot.minion_skills, 'MPSMercurialCasterEnrage'))
  assert.ok(Object.hasOwn(snapshot.minion_skills, 'MeleeAtAnimationSpeedComboTEMP'))
  assert.equal(Object.keys(snapshot.supports).length, 42)
  assert.ok(Object.hasOwn(snapshot.supports, 'Escalating Poison'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Deadly Poison I'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Deadly Poison II'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Swift Affliction I'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Swift Affliction II'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Rage II'))
  assert.equal(snapshot.supports['Rage II'].gem.tier.value, 4)
  assert.equal(snapshot.supports['Rage II'].stat_sets[0].constant_stats.gain_x_rage_on_melee_hit.value, 5)
  assert.ok(Object.hasOwn(snapshot.supports, 'Minion Mastery'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Elemental Penetration'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Feeding Frenzy I'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Feeding Frenzy II'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Multishot I'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Brutality II'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Elemental Armament I'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Rapid Casting II'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Rapid Attacks II'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Meat Shield II'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Pierce II'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Magnified Area II'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Corrosion'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Armour Demolisher I'))
  assert.ok(Object.hasOwn(snapshot.supports, 'Armour Demolisher II'))
})

test('context_tip resolves to plain text, validates REFERENCES.md anchors and semicolons, and strips metadata', () => {
  const singleRef = resolveMinionCatalog(
    {
      planning_catalog: {
        skills: [
          {
            id: 'sniper',
            context_tip: {
              text: '  Ranged Physical bow minion with low Spirit cost.  ',
              references: 'REFERENCES.md#skeletal-sniper-ordinary-attacks',
            },
          },
          {
            id: 'arsonist',
          },
        ],
      },
    },
    sampleGenerated,
    { referencesText: sampleReferences },
  )
  assert.equal(singleRef.planning_catalog.skills[0].context_tip, 'Ranged Physical bow minion with low Spirit cost.')
  assert.equal(singleRef.planning_catalog.skills[1].context_tip, undefined)

  const multiRef = resolveMinionCatalog(
    {
      planning_catalog: {
        skills: [
          {
            id: 'sniper',
            context_tip: {
              text: 'Scales cleanly with Muster.',
              references: ['REFERENCES.md#muster', '#skeletal-sniper-ordinary-attacks'],
            },
          },
        ],
      },
    },
    sampleGenerated,
    { referencesText: sampleReferences },
  )
  assert.equal(multiRef.planning_catalog.skills[0].context_tip, 'Scales cleanly with Muster.')

  assert.throws(
    () => resolveMinionCatalog({ skill: { context_tip: 'Raw unsourced tip' } }, sampleGenerated, { referencesText: sampleReferences }),
    /must be an object with text and references/,
  )
  assert.throws(
    () => resolveMinionCatalog({ skill: { context_tip: { text: '   ', references: 'REFERENCES.md#muster' } } }, sampleGenerated, { referencesText: sampleReferences }),
    /requires a non-empty text string/,
  )
  assert.throws(
    () => resolveMinionCatalog({ skill: { context_tip: { text: 'First; second.', references: 'REFERENCES.md#muster' } } }, sampleGenerated, { referencesText: sampleReferences }),
    /must not contain semicolons/,
  )
  assert.throws(
    () => resolveMinionCatalog({ skill: { context_tip: { text: 'Valid text.', references: [] } } }, sampleGenerated, { referencesText: sampleReferences }),
    /requires a non-empty references anchor/,
  )
  assert.throws(
    () => resolveMinionCatalog({ skill: { context_tip: { text: 'Valid text.', references: 'REFERENCES.md#does-not-exist' } } }, sampleGenerated, { referencesText: sampleReferences }),
    /missing REFERENCES\.md anchor "#does-not-exist"/,
  )
  assert.throws(
    () => resolveMinionCatalog({ skill: { context_tip: { text: 'Valid text.', references: 'REFERENCES.md#muster', extra: true } } }, sampleGenerated, { referencesText: sampleReferences }),
    /Unexpected key "extra"/,
  )

  // Real catalog resolves selectively with plain strings and zero leaked references metadata.
  const resolved = loadResolvedMinionCatalog()
  const byId = new Map(resolved.planning_catalog.skills.map(skill => [skill.id, skill]))
  const tipped = resolved.planning_catalog.skills.filter(skill => skill.context_tip !== undefined)
  assert.ok(tipped.length >= 2 && tipped.length < resolved.planning_catalog.skills.length, 'context_tip stays selective in data/minions.yml')
  for (const skill of tipped) {
    assert.equal(typeof skill.context_tip, 'string', `${skill.id} context_tip resolves to a plain string`)
    assert.ok(skill.context_tip.trim().length > 0, `${skill.id} context_tip is non-empty`)
    assert.ok(!skill.context_tip.includes(';'), `${skill.id} context_tip contains zero semicolons`)
    assert.ok(!skill.context_tip.includes('REFERENCES.md'), `${skill.id} context_tip leaks no REFERENCES.md anchor`)
  }
  assert.match(byId.get('frost-mage').context_tip, /Freeze/)
  assert.match(byId.get('ravenous-swarm').context_tip, /1\.0.*40% faster.*Poison.*Armour Break/i)
  assert.equal(byId.get('arsonist').context_tip, undefined, 'Skeletal Arsonist has no redundant context_tip')
  assert.equal(byId.get('brute').context_tip, undefined, 'Skeletal Brute has no redundant context_tip')
})
