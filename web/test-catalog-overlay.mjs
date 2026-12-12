import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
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

test('real data/minions.yml resolves exact Skeletal Sniper values with zero provenance leakage', () => {
  const resolved = loadResolvedMinionCatalog()
  assert.equal(Object.hasOwn(resolved, 'generated_data'), false, 'Resolved catalog must strip generated_data')

  const sniper = resolved.planning_catalog.skills.find(skill => skill.id === 'sniper')
  assert.ok(sniper, 'Expected sniper skill in resolved catalog')
  assert.equal(sniper.min_cut_level, 1)
  assert.deepEqual(
    sniper.reservation.costs,
    [90, 65, 50, 41, 37, 37, 35, 35, 35, 33, 33, 33, 31, 31, 31, 31, 30, 30, 30, 30],
  )
  assert.equal(sniper.delivery.values.base_interval_seconds.value, 1.5)
  assert.equal(sniper.delivery.values.actor_range_units.value, 80)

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

  assert.equal(Object.keys(snapshot.active_skills).length, 12)
  assert.equal(Object.keys(snapshot.actors).length, 18)
  assert.ok(Object.hasOwn(snapshot.actors, 'plague-harvester'))
  assert.ok(Object.hasOwn(snapshot.actors, 'unearthed-runecaster'))
  assert.equal(Object.keys(snapshot.minion_skills).length, 13)
  assert.ok(Object.hasOwn(snapshot.minion_skills, 'MPSMercurialCasterEnrage'))
  assert.equal(Object.keys(snapshot.supports).length, 21)
})
