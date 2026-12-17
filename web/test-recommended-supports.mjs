import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer as createViteServer } from 'vite'
import solid from 'vite-plugin-solid'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import {
  DEFAULT_RECOMMENDED_SUPPORTS_PATCH,
  extractRecommendedSupports,
  MODELED_ACTIVE_SKILLS,
  parseArgs,
  RECOMMENDED_SUPPORTS_TABLES,
} from './extract-game-data.mjs'
import {
  buildModeledSupportIndex,
  getRecommendedSupportsForGroup,
  getRecommendedSupportsForSkill,
  normalizeSupportLookupName,
  recommendedSupportsData,
  resolveRecommendedSkillId,
} from './src/recommended-supports.ts'
import { yamlJsonPlugin } from './vite.config.ts'

const research = loadResolvedMinionCatalog()
const rawJsonPath = fileURLToPath(new URL('../data/generated/poe2-1.0.0.2-recommended-supports.json', import.meta.url))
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
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
}

const EXPECTED_RAVENOUS_SWARM_TIERS = {
  '1': ['Corrosion', 'Escalating Poison', 'Armour Demolisher I'],
  '2': ['Deadly Poison I', 'Maim', 'Break Endurance'],
  '3': ['Armour Demolisher II', 'Excision', 'Swift Affliction II'],
  '4': ['Deadly Poison II', 'Rapid Attacks II', 'Culling Strike I'],
  '5': ['Chaos Mastery', 'Culling Strike II', 'Rage III'],
}

const EXPECTED_BIND_SPECTRE_TIERS = {
  '1': ['Last Gasp', 'Elemental Army', 'Meat Shield I'],
  '2': [],
  '3': ['Feeding Frenzy I', 'Muster'],
  '4': ['Crazed Minions', 'Hulking Minions'],
  '5': ['Minion Mastery'],
}

const FORBIDDEN_UNCRAFTABLE_PATTERNS = [
  /^Coming Soon$/i,
  /^Upwelling\b/i,
  /^Overreach$/i,
  /^Armour Break$/i,
  /^Bleed (?:II|III)$/i,
]

test('generated 1.0.0.2 recommended supports covers all 13 modeled active skills cleanly with zero CraftingLevel 0 leaks or static modeled flags', () => {
  const rawText = readFileSync(rawJsonPath, 'utf8')
  const raw = JSON.parse(rawText)

  assert.equal(raw.schema_version, 1)
  assert.equal(raw.patch, '1.0.0.2')
  assert.equal(raw.table, 'SkillGemSupports')
  assert.equal(raw.filter, 'SkillGems.CraftingLevel 1..5')
  assert.ok(!rawText.includes('"modeled"'), 'Generated JSON must never hardcode static modeled booleans')
  assert.equal(DEFAULT_RECOMMENDED_SUPPORTS_PATCH, '1.0.0.2')
  assert.deepEqual(RECOMMENDED_SUPPORTS_TABLES, ['BaseItemTypes', 'SkillGems', 'SkillGemSupports'])
  assert.equal(parseArgs(['--recommended-supports']).recommendedSupports, true)

  const expectedIds = MODELED_ACTIVE_SKILLS.map(skill => skill.id).sort()
  assert.deepEqual(Object.keys(raw.skills).sort(), expectedIds, 'All 13 modeled active skills must be present')

  for (const spec of MODELED_ACTIVE_SKILLS) {
    const entry = raw.skills[spec.id]
    assert.ok(entry, `Missing skill "${spec.id}"`)
    assert.equal(entry.gemId, spec.gemId, `${spec.id} must be keyed strictly by exact BaseItemTypes.Id`)
    assert.equal(entry.name, spec.name)
    assert.ok(Number.isInteger(entry.row) && entry.row >= 0, `${spec.id} must include provenance row index`)

    let count = 0
    const seen = new Set()
    for (const tierKey of ['1', '2', '3', '4', '5']) {
      const list = entry.tiers[tierKey]
      assert.ok(Array.isArray(list), `${spec.id} tier ${tierKey} must be an array`)
      for (const item of list) {
        count++
        assert.equal(item.tier, Number(tierKey), `${spec.id}: item tier must match bucket ${tierKey}`)
        assert.ok(typeof item.name === 'string' && item.name.trim().length > 0)
        assert.ok(typeof item.gemId === 'string' && item.gemId.startsWith('Metadata/Items/'))
        assert.ok(!seen.has(item.gemId), `${spec.id}: duplicate recommended support ${item.gemId}`)
        seen.add(item.gemId)
        for (const pattern of FORBIDDEN_UNCRAFTABLE_PATTERNS) {
          assert.doesNotMatch(item.name, pattern, `${spec.id}: deprecated/uncraftable entry "${item.name}" leaked into Tiers 1-5`)
        }
      }
    }
    assert.ok(count > 0, `${spec.id} must have at least one Tier 1-5 recommended support`)
  }
})

test('Ravenous Swarm Tier 1-5 recommendations match verified 1.0.0 poe2db 15-for-15 list and Bind Spectre matches its 8-entry list', () => {
  const swarm = recommendedSupportsData.skills['ravenous-swarm']
  assert.ok(swarm, 'ravenous-swarm must exist in recommended supports dataset')
  assert.equal(swarm.gemId, 'Metadata/Items/Gem/SkillGemRavenousSwarm')
  for (const [tier, expectedNames] of Object.entries(EXPECTED_RAVENOUS_SWARM_TIERS)) {
    const actualNames = (swarm.tiers[tier] ?? []).map(item => item.name)
    assert.deepEqual(actualNames, expectedNames, `Ravenous Swarm Tier ${tier} must match verified 1.0.0 list`)
  }
  const totalSwarm = Object.values(swarm.tiers).reduce((sum, list) => sum + list.length, 0)
  assert.equal(totalSwarm, 15, 'Ravenous Swarm must have exactly 15 Tier 1-5 recommendations')

  const spectre = recommendedSupportsData.skills['bind-spectre']
  assert.ok(spectre, 'bind-spectre must exist in recommended supports dataset')
  assert.equal(spectre.gemId, 'Metadata/Items/Gems/SkillGemSummonSpectre')
  for (const [tier, expectedNames] of Object.entries(EXPECTED_BIND_SPECTRE_TIERS)) {
    const actualNames = (spectre.tiers[tier] ?? []).map(item => item.name)
    assert.deepEqual(actualNames, expectedNames, `Bind Spectre Tier ${tier} must match verified list`)
  }
})

test('extractRecommendedSupports matches strictly by BaseItemTypes.Id and filters strictly to CraftingLevel 1..5', async () => {
  // Build minimal synthetic .datc64 buffers for BaseItemTypes, SkillGems, and SkillGemSupports.
  const writeUtf16 = str => Buffer.from(`${str}\0\0`, 'utf16le')
  const buildDat = (rows, writeRow) => {
    const dataSection = [Buffer.alloc(8, 0xbb)]
    let dataOffset = 8
    const allocString = str => {
      const off = dataOffset
      const buf = writeUtf16(str)
      dataSection.push(buf)
      dataOffset += buf.length
      return BigInt(off)
    }
    const allocKeyArray = indices => {
      const off = dataOffset
      const buf = Buffer.alloc(indices.length * 16)
      for (let i = 0; i < indices.length; i++) {
        buf.writeBigInt64LE(BigInt(indices[i]), i * 16)
        buf.writeBigInt64LE(0n, i * 16 + 8)
      }
      dataSection.push(buf)
      dataOffset += buf.length
      return { count: BigInt(indices.length), offset: BigInt(off) }
    }
    const rowBuffers = rows.map(row => writeRow(row, { allocString, allocKeyArray }))
    const header = Buffer.alloc(4)
    header.writeUInt32LE(rows.length, 0)
    return new Uint8Array(Buffer.concat([header, ...rowBuffers, ...dataSection]))
  }

  // Include a colliding legacy SkillGemSkeletalWarrior row before the real weapon skill, plus CraftingLevel 0 supports.
  const bitRows = [
    { id: 'Metadata/Items/Gems/SkillGemSkeletalWarrior', name: 'Skeletal Warrior' }, // legacy colliding display name
    ...MODELED_ACTIVE_SKILLS.map(s => ({ id: s.gemId, name: s.name })),
    { id: 'Metadata/Items/Gems/SupportGemComingSoon', name: 'Coming Soon' },
    { id: 'Metadata/Items/Gems/SupportGemUpwelling', name: 'Upwelling I' },
    { id: 'Metadata/Items/Gems/SupportGemCorrosion', name: 'Corrosion' },
    { id: 'Metadata/Items/Gems/SupportGemRageThree', name: 'Rage III' },
  ]
  const bitById = new Map(bitRows.map((row, idx) => [row.id, idx]))

  const sgRows = [
    { bitIdx: bitById.get('Metadata/Items/Gems/SkillGemSkeletalWarrior'), craftingLevel: 1 }, // row 0 (legacy)
    ...MODELED_ACTIVE_SKILLS.map(s => ({ bitIdx: bitById.get(s.gemId), craftingLevel: 1 })), // rows 1..13
    { bitIdx: bitById.get('Metadata/Items/Gems/SupportGemComingSoon'), craftingLevel: 0 }, // row 14 (excluded!)
    { bitIdx: bitById.get('Metadata/Items/Gems/SupportGemUpwelling'), craftingLevel: 0 }, // row 15 (excluded!)
    { bitIdx: bitById.get('Metadata/Items/Gems/SupportGemCorrosion'), craftingLevel: 1 }, // row 16 (Tier 1)
    { bitIdx: bitById.get('Metadata/Items/Gems/SupportGemRageThree'), craftingLevel: 5 }, // row 17 (Tier 5)
  ]
  const sgsRows = [
    { sgIdx: 0, supports: [14, 15] }, // legacy Skeletal Warrior row should NEVER be selected
    ...MODELED_ACTIVE_SKILLS.map((_, i) => ({ sgIdx: i + 1, supports: [14, 16, 15, 17, 16] })), // includes dup + CraftingLevel 0
  ]

  const bitDat = buildDat(bitRows, (row, { allocString }) => {
    const buf = Buffer.alloc(16)
    buf.writeBigUInt64LE(allocString(row.id), 0)
    buf.writeBigUInt64LE(allocString(row.name), 8)
    return buf
  })
  const sgDat = buildDat(sgRows, (row) => {
    const buf = Buffer.alloc(20)
    buf.writeBigInt64LE(BigInt(row.bitIdx), 0)
    buf.writeBigInt64LE(0n, 8)
    buf.writeInt32LE(row.craftingLevel, 16)
    return buf
  })
  const sgsDat = buildDat(sgsRows, (row, { allocKeyArray }) => {
    const buf = Buffer.alloc(32)
    buf.writeBigInt64LE(BigInt(row.sgIdx), 0)
    buf.writeBigInt64LE(0n, 8)
    const arr = allocKeyArray(row.supports)
    buf.writeBigUInt64LE(arr.count, 16)
    buf.writeBigUInt64LE(arr.offset, 24)
    return buf
  })

  const schema = {
    version: 7,
    tables: [
      {
        name: 'BaseItemTypes',
        validFor: 2,
        columns: [
          { name: 'Id', type: 'string', array: false, interval: false },
          { name: 'Name', type: 'string', array: false, interval: false },
        ],
      },
      {
        name: 'SkillGems',
        validFor: 2,
        columns: [
          { name: 'BaseItemType', type: 'foreignrow', array: false, interval: false },
          { name: 'CraftingLevel', type: 'i32', array: false, interval: false },
        ],
      },
      {
        name: 'SkillGemSupports',
        validFor: 2,
        columns: [
          { name: 'SkillGem', type: 'foreignrow', array: false, interval: false },
          { name: 'Supports', type: 'foreignrow', array: true, interval: false },
        ],
      },
    ],
  }
  const files = new Map([
    ['Data/Balance/BaseItemTypes.datc64', bitDat],
    ['Data/Balance/SkillGems.datc64', sgDat],
    ['Data/Balance/SkillGemSupports.datc64', sgsDat],
  ])
  const loader = { tryGetFileContents: async path => files.get(path) ?? null }
  const extracted = await extractRecommendedSupports({ patch: '1.0.0.2', loader, schema })

  assert.equal(extracted.skills.warrior.gemId, 'Metadata/Items/Gems/SkillGemSkeletalWarriorWeaponSkill')
  assert.deepEqual(
    extracted.skills.warrior.tiers['1'].map(x => x.name),
    ['Corrosion'],
    'Must deduplicate Corrosion and exclude CraftingLevel 0 Coming Soon / Upwelling I',
  )
  assert.deepEqual(extracted.skills.warrior.tiers['5'].map(x => x.name), ['Rage III'])
  assert.deepEqual(extracted.skills.warrior.tiers['2'], [])

  // Duplicate BaseItemTypes.Id rows in SkillGems must throw instead of silently overwriting.
  const dupSgDat = buildDat([...sgRows, { bitIdx: bitById.get('Metadata/Items/Gems/SkillGemSkeletalWarriorWeaponSkill'), craftingLevel: 1 }], (row) => {
    const buf = Buffer.alloc(20)
    buf.writeBigInt64LE(BigInt(row.bitIdx), 0)
    buf.writeBigInt64LE(0n, 8)
    buf.writeInt32LE(row.craftingLevel, 16)
    return buf
  })
  const dupLoader = {
    tryGetFileContents: async path => (path === 'Data/Balance/SkillGems.datc64' ? dupSgDat : files.get(path) ?? null),
  }
  await assert.rejects(
    () => extractRecommendedSupports({ patch: '1.0.0.2', loader: dupLoader, schema }),
    /Duplicate SkillGems row for BaseItemTypes\.Id "Metadata\/Items\/Gems\/SkillGemSkeletalWarriorWeaponSkill"/,
  )
})

test('dynamic per-minion modeled classification checks compatible_groups and Muster Undead legality and Spectres inherit Bind Spectre', () => {
  const catalog = research.planning_catalog
  const index = buildModeledSupportIndex(catalog.supports)
  assert.equal(normalizeSupportLookupName('  Rapid  Attacks II '), 'rapid attacks ii')
  assert.equal(index.get('corrosion')?.name, 'Corrosion')

  // Ravenous Swarm against current catalog: 9 modeled, 0 not-scored-for-minion, 6 unmodeled.
  const swarm = getRecommendedSupportsForGroup('ravenous-swarm', catalog)
  assert.ok(swarm)
  assert.equal(swarm.isInheritedBindSpectre, false)
  assert.equal(swarm.heading, 'In-game recommended supports')
  assert.equal(swarm.totalCount, 15)
  assert.equal(swarm.modeledCount, 9)
  assert.equal(swarm.notScoredForMinionCount, 0)
  assert.equal(swarm.unmodeledCount, 6)
  const swarmStatuses = Object.fromEntries(
    swarm.tiers.flatMap(t => t.entries.map(e => [e.name, e.status])),
  )
  for (const modeledName of [
    'Corrosion', 'Escalating Poison', 'Armour Demolisher I',
    'Deadly Poison I', 'Maim', 'Armour Demolisher II',
    'Swift Affliction II', 'Deadly Poison II', 'Rapid Attacks II',
  ]) {
    assert.equal(swarmStatuses[modeledName], 'modeled', `${modeledName} must classify as Modeled`)
  }
  for (const unmodeledName of ['Break Endurance', 'Excision', 'Culling Strike I', 'Chaos Mastery', 'Culling Strike II', 'Rage III']) {
    assert.equal(swarmStatuses[unmodeledName], 'not-modeled', `${unmodeledName} must classify as Not modeled`)
  }

  // Per-minion compatibility: Skeletal Brute recommends Tier 3 Magnified Area II, which is in catalog globally
  // but excluded from Brute's basic-attack compatible_groups, so it must be marked not-scored-for-minion (not modeled).
  const brute = getRecommendedSupportsForGroup('brute', catalog)
  assert.ok(brute)
  assert.equal(brute.totalCount, 15)
  assert.equal(brute.modeledCount, 5, 'Brute must count 5 modeled supports (excluding Magnified Area II)')
  assert.equal(brute.notScoredForMinionCount, 1)
  assert.equal(brute.unmodeledCount, 9)
  const bruteMagArea = brute.tiers.flatMap(t => t.entries).find(e => e.name === 'Magnified Area II')
  assert.ok(bruteMagArea, 'Brute must include Tier 3 Magnified Area II')
  assert.equal(bruteMagArea.tier, 3)
  assert.equal(bruteMagArea.modeled, false, 'Magnified Area II must NOT be marked modeled on Brute')
  assert.equal(bruteMagArea.catalogModeled, true, 'Magnified Area II is present in global catalog')
  assert.equal(bruteMagArea.status, 'not-scored-for-minion')
  assert.equal(bruteMagArea.canonicalName, 'Magnified Area II')

  // Muster Undead legality: a synthetic non-Undead skill whose recommendation list includes Muster must NOT mark it modeled,
  // even if compatible_groups includes that skill ID.
  const syntheticDataset = {
    patch: '1.0.0.2',
    skills: {
      'synthetic-beast': {
        name: 'Synthetic Beast',
        tiers: { '3': [{ name: 'Muster', tier: 3 }, { name: 'Heavy Swing', tier: 4 }] },
      },
    },
  }
  const syntheticSupports = [
    { name: 'Muster', compatible_groups: ['synthetic-beast'] },
    { name: 'Heavy Swing', compatible_groups: ['synthetic-beast'] },
  ]
  const nonUndeadBeast = getRecommendedSupportsForSkill(
    { id: 'synthetic-beast', species: null, tags: ['minion', 'beast'] },
    syntheticSupports,
    syntheticDataset,
  )
  assert.equal(nonUndeadBeast?.modeledCount, 1)
  assert.equal(nonUndeadBeast?.notScoredForMinionCount, 1)
  const nonUndeadMuster = nonUndeadBeast?.tiers[0].entries.find(e => e.name === 'Muster')
  assert.equal(nonUndeadMuster?.modeled, false, 'Non-Undead skill must NOT mark Muster as modeled')
  assert.equal(nonUndeadMuster?.catalogModeled, true)
  assert.equal(nonUndeadMuster?.status, 'not-scored-for-minion')

  const undeadBeast = getRecommendedSupportsForSkill(
    { id: 'synthetic-beast', species: null, tags: ['minion', 'undead'] },
    syntheticSupports,
    syntheticDataset,
  )
  assert.equal(undeadBeast?.modeledCount, 2, 'Undead skill with compatible_groups marks Muster as modeled')
  assert.equal(undeadBeast?.tiers[0].entries.find(e => e.name === 'Muster')?.status, 'modeled')

  // Dynamic test: adding future supports or aliases updates classification immediately with zero JSON changes.
  const futureSwarm = getRecommendedSupportsForSkill(
    { id: 'ravenous-swarm', species: null, tags: ['minion', 'beast'] },
    [...catalog.supports, { name: 'Rage III', compatible_groups: ['ravenous-swarm'] }, { name: 'Chaos Mastery', aliases: ['ChaosMastery'], compatible_groups: ['ravenous-swarm'] }],
  )
  assert.equal(futureSwarm?.modeledCount, 11, 'Adding Rage III and Chaos Mastery dynamically raises modeledCount to 11')
  assert.equal(futureSwarm?.unmodeledCount, 4)

  const minimalSwarm = getRecommendedSupportsForSkill(
    { id: 'ravenous-swarm', species: null, tags: ['minion', 'beast'] },
    [{ name: 'Corrosion', compatible_groups: ['ravenous-swarm'] }],
  )
  assert.equal(minimalSwarm?.modeledCount, 1, 'Removing supports from catalog dynamically drops modeledCount to 1')

  // Synthetic bind-spectre lookup resolves cleanly against Spectre species compatibility.
  const directBindSpectre = getRecommendedSupportsForGroup('bind-spectre', catalog)
  assert.ok(directBindSpectre)
  assert.equal(directBindSpectre.skillId, 'bind-spectre')
  assert.equal(directBindSpectre.modeledCount, 6)
  assert.equal(directBindSpectre.notScoredForMinionCount, 0)
  assert.equal(directBindSpectre.unmodeledCount, 2)

  // Every modeled Spectre species resolves to Bind Spectre cleanly with explicit Bind Spectre heading.
  const spectreSkills = catalog.skills.filter(s => s.species !== null)
  assert.equal(spectreSkills.length, 9, 'Expected all 9 modeled Spectre species')
  for (const skill of spectreSkills) {
    assert.equal(resolveRecommendedSkillId(skill), 'bind-spectre')
    const resolved = getRecommendedSupportsForSkill(skill, catalog.supports)
    assert.ok(resolved, `Missing Bind Spectre recs for ${skill.id}`)
    assert.equal(resolved.skillId, 'bind-spectre')
    assert.equal(resolved.isInheritedBindSpectre, true)
    assert.equal(resolved.heading, 'Bind Spectre in-game recommended supports')
    assert.equal(resolved.totalCount, 8)
    assert.equal(resolved.modeledCount, 6)
    assert.equal(resolved.notScoredForMinionCount, 0)
    assert.equal(resolved.unmodeledCount, 2)
  }

  // All 21 catalog skills resolve to a valid recommendation list.
  for (const skill of catalog.skills) {
    const resolved = getRecommendedSupportsForSkill(skill, catalog.supports)
    assert.ok(resolved && resolved.totalCount > 0, `Catalog skill ${skill.id} must resolve recommended supports`)
  }
})

test('RecommendedSupportsTooltip UI behavior: hidden at rest, opens on hover/focus/click, closes on Escape/toggle, clamps across 4 viewports', async t => {
  const rendererDir = mkdtempSync(join(tmpdir(), 'poe2-rec-ui-'))
  const rendererPath = join(rendererDir, 'renderer.mjs')
  writeFileSync(rendererPath, `
    import { createRenderer } from ${JSON.stringify(fileURLToPath(new URL('./node_modules/solid-js/universal/dist/universal.js', import.meta.url)))};
    export const nodes = [];
    function detach(parent, node) { parent.children.splice(parent.children.indexOf(node), 1); node.parent = undefined }
    export const { render, createElement, createTextNode, insertNode, setProp, insert, spread, mergeProps, effect, memo, createComponent, use } = createRenderer({
      createElement: type => { const node = { type, children: [], props: {} }; nodes.push(node); return node },
      createTextNode: text => ({ text }), isTextNode: node => 'text' in node, replaceText: (node, text) => node.text = text,
      insertNode(parent, node, anchor) { if (node === anchor) return; if (node.parent) detach(node.parent, node); parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, node); node.parent = parent },
      removeNode: detach, setProperty: (node, name, value) => node.props[name] = value,
      getParentNode: node => node.parent, getFirstChild: node => node.children[0], getNextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1]
    });
  `)
  const alias = [
    { find: /^solid-js$/, replacement: fileURLToPath(new URL('./node_modules/solid-js/dist/solid.js', import.meta.url)) },
    { find: /^solid-js\/store$/, replacement: fileURLToPath(new URL('./node_modules/solid-js/store/dist/store.js', import.meta.url)) },
  ]
  const vite = await createViteServer({
    root: fileURLToPath(new URL('.', import.meta.url)),
    configFile: false,
    plugins: [solid({ solid: { generate: 'universal', moduleName: rendererPath } }), yamlJsonPlugin()],
    resolve: { alias },
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    logLevel: 'silent',
  })
  t.after(async () => {
    await vite.close()
    rmSync(rendererDir, { recursive: true, force: true })
  })

  const target = await vite.ssrLoadModule(rendererPath)
  const mod = await vite.ssrLoadModule('/src/RecommendedSupportsTooltip.tsx')
  const { default: RecommendedSupportsTooltip, computePopoverPosition, resetActiveRecommendedTooltip } = mod

  // Positioning clamp unit checks across all 4 required viewports.
  for (const vp of [{ width: 390, height: 844 }, { width: 1279, height: 800 }, { width: 1280, height: 900 }, { width: 1607, height: 900 }]) {
    const rightEdge = computePopoverPosition(
      { top: vp.height - 50, bottom: vp.height - 6, left: vp.width - 100, right: vp.width - 8 },
      { width: 352, height: 320 },
      vp,
    )
    assert.ok(rightEdge.left >= 8, `${vp.width}px: left clamped >= 8`)
    assert.ok(rightEdge.left + Math.min(352, vp.width - 16) <= vp.width - 8, `${vp.width}px: right edge clamped inside viewport`)
    assert.ok(rightEdge.top >= 8, `${vp.width}px: top clamped >= 8`)
    assert.ok(rightEdge.top + Math.min(320, rightEdge.maxHeight) <= vp.height - 8, `${vp.width}px: bottom clamped inside viewport`)
  }

  const textOf = node => node?.text ?? (node?.children ?? []).map(textOf).join('')
  const swarmData = getRecommendedSupportsForGroup('ravenous-swarm', research.planning_catalog)
  const spectreData = getRecommendedSupportsForGroup('vaal-guard', research.planning_catalog)
  const bruteData = getRecommendedSupportsForGroup('brute', research.planning_catalog)
  resetActiveRecommendedTooltip()

  const root = target.createElement('root')
  const dispose = target.render(() => [
    RecommendedSupportsTooltip({
      id: 'ravenous-swarm',
      minionName: 'Ravenous Swarm',
      data: swarmData,
      pickedSupports: ['Corrosion', 'Rapid Attacks II'],
      variant: 'lineup',
    }),
    RecommendedSupportsTooltip({
      id: 'vaal-guard',
      minionName: 'Vaal Guard',
      data: spectreData,
      variant: 'pool',
    }),
    RecommendedSupportsTooltip({
      id: 'brute',
      minionName: 'Skeletal Brute',
      data: bruteData,
      variant: 'pool',
    }),
  ], root)
  t.after(() => {
    dispose()
    resetActiveRecommendedTooltip()
  })

  const activeNodes = () => target.nodes.filter(n => { let cur = n; while (cur.parent) cur = cur.parent; return cur === root })
  const findPopover = groupId => activeNodes().find(n => n.props?.['data-rec-supports-popover'] === groupId)
  const findWrap = groupId => activeNodes().find(n => n.props?.['data-rec-supports-group'] === groupId)
  const findTrigger = name => activeNodes().find(n => n.type === 'button' && n.props?.name === name)

  // Hidden at rest.
  assert.equal(findPopover('ravenous-swarm'), undefined, 'Ravenous Swarm popover must be hidden at rest')
  assert.equal(findPopover('vaal-guard'), undefined, 'Vaal Guard popover must be hidden at rest')
  assert.equal(findPopover('brute'), undefined, 'Brute popover must be hidden at rest')

  // WCAG 2.5.3 label-in-name: accessible name starts with visible "In-game recs".
  const swarmTrigger = findTrigger('lineup-ravenous-swarm-recommended-supports')
  const spectreTrigger = findTrigger('vaal-guard-recommended-supports')
  const bruteTrigger = findTrigger('brute-recommended-supports')
  assert.ok(swarmTrigger, 'Lineup trigger must exist')
  assert.match(swarmTrigger.props['aria-label'], /^In-game recs — recommended supports for Ravenous Swarm \(9 of 15 modeled\)$/)
  assert.match(spectreTrigger.props['aria-label'], /^In-game recs — Bind Spectre recommended supports for Vaal Guard \(6 of 8 modeled\)$/)
  assert.match(bruteTrigger.props['aria-label'], /^In-game recs — recommended supports for Skeletal Brute \(5 of 15 modeled\)$/)
  assert.equal(swarmTrigger.props['aria-expanded'], false)
  swarmTrigger.props.onClick({ stopPropagation() {} })
  const openSwarm = findPopover('ravenous-swarm')
  assert.ok(openSwarm, 'Click opens Ravenous Swarm popover')
  assert.equal(swarmTrigger.props['aria-expanded'], true)
  const swarmText = textOf(openSwarm)
  assert.match(swarmText, /In-game recommended supports/)
  assert.match(swarmText, /9 of 15 modeled/)
  assert.match(swarmText, /Tier 1.*Corrosion.*Picked.*Modeled/s)
  assert.match(swarmText, /Break Endurance.*Not modeled/s)
  assert.match(swarmText, /Tier 5.*Rage III.*Not modeled/s)

  // Focusout to null while pinned must NOT close (allows scrolling/clicking inside popover).
  findWrap('ravenous-swarm').props.onFocusOut({ relatedTarget: null })
  assert.ok(findPopover('ravenous-swarm'), 'Pinned popover stays open on blur to non-focusable content')

  // Escape closes the popover.
  swarmTrigger.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  assert.equal(findPopover('ravenous-swarm'), undefined, 'Escape closes popover')

  // Focus opens Vaal Guard tooltip and displays Bind Spectre heading.
  findWrap('vaal-guard').props.onFocusIn()
  const openSpectre = findPopover('vaal-guard')
  assert.ok(openSpectre, 'Keyboard focus opens Vaal Guard popover')
  const spectreText = textOf(openSpectre)
  assert.match(spectreText, /Bind Spectre in-game recommended supports/)
  assert.match(spectreText, /6 of 8 modeled/)
  assert.match(spectreText, /Hulking Minions.*Not modeled/s)

  // Brute tooltip renders Magnified Area II with "Not scored here" badge and 5 of 15 modeled.
  bruteTrigger.props.onClick({ stopPropagation() {} })
  const openBrute = findPopover('brute')
  assert.ok(openBrute, 'Click opens Brute popover')
  const bruteText = textOf(openBrute)
  assert.match(bruteText, /5 of 15 modeled/)
  assert.match(bruteText, /Magnified Area II.*Not scored here/s)

  // Hovering Ravenous Swarm switches active tooltip cleanly and closes Brute.
  findWrap('ravenous-swarm').props.onMouseEnter()
  assert.ok(findPopover('ravenous-swarm'), 'Hover opens Ravenous Swarm popover')
  assert.equal(findPopover('brute'), undefined, 'Only one recommended supports tooltip stays open at a time')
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
  ws.addEventListener('message', event => {
    const message = JSON.parse(String(event.data))
    const entry = message.id && pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    if (message.error) entry.reject(new Error(`CDP ${message.error.message}`))
    else entry.resolve(message.result)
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
    await send('Page.enable', {}, sessionId)
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, sessionId)
    await send('Page.navigate', { url }, sessionId)
    await until(sessionId, `document.readyState === 'complete' && Boolean(document.querySelector('#minion-planning'))`, `page load at ${width}px`)
    return { sessionId, close: () => send('Target.disposeBrowserContext', { browserContextId }).catch(() => {}) }
  }
  const close = async () => {
    try { ws.close() } catch {}
    browser.kill()
    await exited
  }
  return { send, evaluate, until, openPage, close }
}

test('real Chrome 4-viewport verification (390, 1279, 1280, 1607 px): hidden at rest, hover/focus/click open, Escape/outside/scroll close, 0 overflow, 0 clipping', { timeout: 120000 }, async t => {
  if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-rec-chrome-'))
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
  const url = `${server.origin}/?v=1&spirit=180&lvl=13&on=ravenous-swarm,vaal-guard`
  const settledExpr = `document.querySelector('.search-progress-heading strong')?.textContent === 'Search complete' && document.querySelectorAll('#generated-minion-options .army-card').length >= 1`

  for (const viewport of viewports) {
    const page = await cdp.openPage(url, viewport)
    try {
      await cdp.until(page.sessionId, settledExpr, `search settled at ${viewport.width}px`)
      const report = await cdp.evaluate(page.sessionId, `(async () => {
        const waitFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const measurePopover = (selector) => {
          const el = document.querySelector(selector)
          if (!el) return null
          const r = el.getBoundingClientRect()
          const vw = document.documentElement.clientWidth
          const vh = window.innerHeight
          return {
            visible: Boolean(el.checkVisibility()),
            heading: el.querySelector('.rec-supports-heading')?.textContent?.trim() ?? '',
            summary: el.querySelector('[data-rec-supports-summary]')?.textContent?.trim() ?? '',
            tiers: [...el.querySelectorAll('[data-rec-tier]')].map(t => Number(t.getAttribute('data-rec-tier'))),
            items: [...el.querySelectorAll('[data-rec-support]')].map(item => ({
              name: item.getAttribute('data-rec-support'),
              status: item.getAttribute('data-rec-status'),
              picked: item.getAttribute('data-rec-picked') === 'true',
            })),
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
            clippedX: r.left < 0 || r.right > vw + 0.5,
            clippedY: r.top < 0 || r.bottom > vh + 0.5,
            popoverOverflowX: el.scrollWidth - el.clientWidth,
            pageOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        }

        // 1. At rest: zero popovers rendered, zero horizontal overflow.
        const atRestPopovers = document.querySelectorAll('[data-rec-supports-popover]').length
        const atRestOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth

        // Ensure Step 2 & Minion pool are open.
        const step2 = document.querySelector('[data-step="step2"]')
        if (step2) step2.open = true
        const pool = document.querySelector('.minion-pool')
        if (pool) pool.open = true
        await waitFrame()

        // 2. Click/tap Ravenous Swarm trigger in Minion pool.
        const swarmBtn = document.querySelector('button[name="ravenous-swarm-recommended-supports"]')
        swarmBtn.scrollIntoView({ block: 'center' })
        await waitFrame()
        swarmBtn.click()
        await waitFrame()
        const swarmOpen = measurePopover('[data-rec-supports-popover="ravenous-swarm"]')

        // Press Escape to close.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await waitFrame()
        const afterEscapeCount = document.querySelectorAll('[data-rec-supports-popover]').length

        // 3. Keyboard focus Vaal Guard trigger in Minion pool (Bind Spectre inheritance).
        const spectreBtn = document.querySelector('button[name="vaal-guard-recommended-supports"]')
        spectreBtn.scrollIntoView({ block: 'center' })
        await waitFrame()
        spectreBtn.focus()
        await waitFrame()
        const spectreOpen = measurePopover('[data-rec-supports-popover="vaal-guard"]')

        // Outside pointerdown closes popover.
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        await waitFrame()
        const afterOutsideCount = document.querySelectorAll('[data-rec-supports-popover]').length

        // 3b. Click Skeletal Brute trigger (unlocked at lvl=13) to verify "Not scored here" badge for Magnified Area II + scroll-out close.
        const bruteBtn = document.querySelector('button[name="brute-recommended-supports"]')
        bruteBtn.scrollIntoView({ block: 'center' })
        await waitFrame()
        bruteBtn.click()
        await waitFrame()
        const bruteOpen = measurePopover('[data-rec-supports-popover="brute"]')
        // Scroll completely away from the Brute trigger so it leaves the viewport; pinned popover must close.
        window.scrollTo(0, document.documentElement.scrollHeight)
        await waitFrame()
        const afterScrollOutCount = document.querySelectorAll('[data-rec-supports-popover]').length

        // 4. Open card #1 and click the first minion's lineup In-game recs button.
        const card1Details = document.querySelector('#generated-minion-options .army-card > details')
        if (card1Details) card1Details.open = true
        await waitFrame()
        const lineupBtn = document.querySelector('#generated-minion-options .army-card .generated-lineup .rec-supports-trigger')
        lineupBtn.scrollIntoView({ block: 'center' })
        await waitFrame()
        lineupBtn.click()
        await waitFrame()
        const lineupOpen = measurePopover('#generated-minion-options .army-card .generated-lineup [data-rec-supports-popover]')

        // Close button inside popover dismisses cleanly.
        document.querySelector('#generated-minion-options .army-card .generated-lineup .rec-supports-close')?.click()
        await waitFrame()
        const afterCloseBtnCount = document.querySelectorAll('[data-rec-supports-popover]').length

        return {
          atRestPopovers,
          atRestOverflow,
          swarmOpen,
          afterEscapeCount,
          spectreOpen,
          afterOutsideCount,
          bruteOpen,
          afterScrollOutCount,
          lineupOpen,
          afterCloseBtnCount,
        }
      })()`)

      assert.equal(report.atRestPopovers, 0, `${viewport.width}px: zero popovers at rest`)
      assert.equal(report.atRestOverflow, 0, `${viewport.width}px: zero page horizontal overflow at rest`)

      assert.ok(report.swarmOpen?.visible, `${viewport.width}px: Ravenous Swarm tooltip opens visibly`)
      assert.equal(report.swarmOpen.heading, 'In-game recommended supports')
      assert.equal(report.swarmOpen.summary, '9 of 15 modeled')
      assert.deepEqual(report.swarmOpen.tiers, [1, 2, 3, 4, 5])
      assert.equal(report.swarmOpen.items.length, 15)
      assert.equal(report.swarmOpen.clippedX, false, `${viewport.width}px: Ravenous Swarm tooltip must not clip horizontally`)
      assert.equal(report.swarmOpen.clippedY, false, `${viewport.width}px: Ravenous Swarm tooltip must not clip vertically`)
      assert.equal(report.swarmOpen.popoverOverflowX, 0, `${viewport.width}px: Ravenous Swarm tooltip must have 0 internal horizontal overflow`)
      assert.equal(report.swarmOpen.pageOverflowX, 0, `${viewport.width}px: page must have 0 horizontal overflow while tooltip is open`)
      assert.equal(report.afterEscapeCount, 0, `${viewport.width}px: Escape closes tooltip`)

      assert.ok(report.spectreOpen?.visible, `${viewport.width}px: Vaal Guard tooltip opens on focus`)
      assert.equal(report.spectreOpen.heading, 'Bind Spectre in-game recommended supports')
      assert.equal(report.spectreOpen.summary, '6 of 8 modeled')
      assert.equal(report.spectreOpen.items.length, 8)
      assert.equal(report.spectreOpen.clippedX, false, `${viewport.width}px: Vaal Guard tooltip must not clip horizontally`)
      assert.equal(report.spectreOpen.clippedY, false, `${viewport.width}px: Vaal Guard tooltip must not clip vertically`)
      assert.equal(report.spectreOpen.pageOverflowX, 0, `${viewport.width}px: page must have 0 horizontal overflow with Spectre tooltip open`)
      assert.equal(report.afterOutsideCount, 0, `${viewport.width}px: outside click closes tooltip`)

      assert.ok(report.bruteOpen?.visible, `${viewport.width}px: Brute tooltip opens visibly`)
      assert.equal(report.bruteOpen.summary, '5 of 15 modeled')
      const bruteMag = report.bruteOpen.items.find(item => item.name === 'Magnified Area II')
      assert.equal(bruteMag?.status, 'not-scored-for-minion', `${viewport.width}px: Brute Magnified Area II renders as not-scored-for-minion`)
      assert.equal(report.bruteOpen.clippedX, false, `${viewport.width}px: Brute tooltip must not clip horizontally`)
      assert.equal(report.bruteOpen.clippedY, false, `${viewport.width}px: Brute tooltip must not clip vertically`)
      assert.equal(report.bruteOpen.popoverOverflowX, 0, `${viewport.width}px: Brute tooltip must have 0 internal horizontal overflow`)
      assert.equal(report.bruteOpen.pageOverflowX, 0, `${viewport.width}px: page must have 0 horizontal overflow with Brute tooltip open`)
      assert.equal(report.afterScrollOutCount, 0, `${viewport.width}px: scrolling trigger out of viewport closes pinned popover`)

      assert.ok(report.lineupOpen?.visible, `${viewport.width}px: expanded lineup tooltip opens visibly`)
      assert.equal(report.lineupOpen.clippedX, false, `${viewport.width}px: lineup tooltip must not clip horizontally`)
      assert.equal(report.lineupOpen.clippedY, false, `${viewport.width}px: lineup tooltip must not clip vertically`)
      assert.equal(report.lineupOpen.popoverOverflowX, 0, `${viewport.width}px: lineup tooltip must have 0 internal horizontal overflow`)
      assert.equal(report.lineupOpen.pageOverflowX, 0, `${viewport.width}px: page must have 0 horizontal overflow with lineup tooltip open`)
      assert.equal(report.afterCloseBtnCount, 0, `${viewport.width}px: close button dismisses tooltip`)

      // On desktop viewports, verify genuine mouse hover opens the tooltip and moving away closes it.
      if (!viewport.mobile) {
        const hoverTarget = await cdp.evaluate(page.sessionId, `(() => {
          const btn = document.querySelector('button[name="ravenous-swarm-recommended-supports"]')
          btn.scrollIntoView({ block: 'center' })
          const r = btn.getBoundingClientRect()
          return { x: Math.round((r.left + r.right) / 2), y: Math.round((r.top + r.bottom) / 2) }
        })()`)
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverTarget.x, y: hoverTarget.y }, page.sessionId)
        await cdp.until(page.sessionId, `Boolean(document.querySelector('[data-rec-supports-popover="ravenous-swarm"]'))`, `hover open at ${viewport.width}px`, 5000)
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 }, page.sessionId)
        await cdp.until(page.sessionId, `document.querySelectorAll('[data-rec-supports-popover]').length === 0`, `hover close at ${viewport.width}px`, 5000)
      }
    } finally {
      await page.close()
    }
  }
})
