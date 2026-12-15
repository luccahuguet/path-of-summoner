import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { calculateArmy } from './src/minion-budget.ts'
import { compareMinionOptions } from './src/minion-comparison.ts'
import {
  defaultPublicJournal,
  formatSpiritBreakpoints,
  isKnownReservationPassive,
  nextSpiritBreakpoints,
  normalizeMinionPlanning,
  reservationEfficiency,
  reservationGroupSummary,
  reservationPassives,
  reservationSummary,
  reservationTreePatch,
} from './src/minion-planning.ts'
import { collectTraceSources, traceLineup, traceSections } from './src/minion-trace.ts'
import { encodeXmlToPobCode, importPobCode } from './src/pob-code.ts'
import { decodeShareUrl, encodeShareUrl, publicDefaultInputs } from './src/share-url.ts'
import { buildSuperCopyMarkdown } from './src/super-copy.ts'

const research = loadResolvedMinionCatalog()
const journal = defaultPublicJournal
const group = (snapshot, id) => snapshot.groups.find(g => g.id === id)
const allSixNewIds = [41753, 2745, 46171, 49107, 54562, 44699]
const allEightIds = [33240, 10315, ...allSixNewIds]

test('reservationPassives exposes all 8 verified 1.0.0 nodes with unique labels, kinds and tag 1.0.0 provenance', () => {
  assert.deepEqual(reservationPassives.map(p => p.node_id), [33240, 10315, 41753, 2745, 46171, 49107, 54562, 44699])
  assert.deepEqual(reservationPassives.filter(p => p.kind === 'notable').map(p => p.node_id), [33240, 10315, 41753, 2745])
  assert.deepEqual(reservationPassives.filter(p => p.kind === 'small').map(p => p.node_id), [46171, 49107, 54562, 44699])
  assert.equal(new Set(reservationPassives.map(p => p.name)).size, 8, 'Every passive preset has a distinct name')
  assert.equal(new Set(reservationPassives.map(p => p.shortLabel)).size, 8, 'Every passive preset has a distinct shortLabel')
  for (const id of [46171, 49107, 54562, 44699]) {
    const preset = reservationPassives.find(p => p.node_id === id)
    assert.ok(preset.name.includes(String(id)), `Small node ${id} distinguishes its node ID in name`)
    assert.ok(preset.shortLabel.includes(String(id)), `Small node ${id} distinguishes its node ID in shortLabel`)
  }
  assert.equal(isKnownReservationPassive(52971), true, 'Retired Soul Meridian remains known for legacy loads')
  assert.equal(isKnownReservationPassive(15373), false, 'Unallocatable AltWitch3 node 15373 stays excluded')

  const snap = normalizeMinionPlanning(journal, research, {
    effective_level: 14,
    bones_of_ullr_efficiency_percent: 0,
    reservation_efficiency: { passives: allEightIds },
  })
  const passiveMods = snap.resources.reservationModifiers.filter(m => m.id.startsWith('passive:'))
  assert.equal(passiveMods.length, 8)
  for (const mod of passiveMods) {
    assert.equal(mod.evidence?.patch, reservationTreePatch)
    assert.equal(mod.evidence?.confidence, 'high')
    assert.equal(mod.evidence?.source, 'https://github.com/grindinggear/poe2-skilltree-export/blob/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json')
    assert.match(mod.evidence?.note ?? '', /tag 1\.0\.0.*73854d1d34/)
    assert.match(mod.evidence?.note ?? '', /Allocation, prerequisites and other node effects are not verified/)
  }
})

test('all 6 new 1.0.0 reservation passives apply exact scoped efficiency and stacking across Undead, Companions and Ravenous Swarm', () => {
  const checkedGroups = ['warrior', 'frost-mage', 'frost-wraith', 'wolf-pack', 'rhoa-companion', 'ravenous-swarm', 'hound']
  const cases = [
    // Individual new nodes
    [[41753], [5, 5, 5, 5, 5, 5, 5], 'Evocational Practitioner (+5% minion) applies to Undead, Companions and Ravenous Swarm'],
    [[2745], [5, 5, 5, 5, 5, 5, 5], 'The Noble Wolf (+5% minion) applies to Undead, Companions and Ravenous Swarm'],
    [[46171], [2, 2, 2, 2, 2, 2, 2], 'Small node 46171 (+2% minion) applies to Undead, Companions and Ravenous Swarm'],
    [[49107], [2, 2, 2, 2, 2, 2, 2], 'Small node 49107 (+2% minion) applies to Undead, Companions and Ravenous Swarm'],
    [[54562], [2, 2, 2, 2, 2, 2, 2], 'Small node 54562 (+2% minion) applies to Undead, Companions and Ravenous Swarm'],
    [[44699], [0, 0, 0, 8, 8, 0, 0], 'Companion Reservation 44699 (+8% companion) applies ONLY to Companions'],
    // Stacked combinations
    [[41753, 2745, 46171, 49107, 54562], [16, 16, 16, 16, 16, 16, 16], 'All 5 general Spirit nodes stack to +16%'],
    [[33240, 41753, 2745, 46171, 49107, 54562], [28, 28, 28, 28, 28, 28, 28], 'Lord of Horrors (+12%) + 5 general nodes (+16%) = +28%'],
    [[10315, 44699], [0, 0, 0, 33, 33, 0, 0], 'Easy Going (+25%) + Companion Reservation (+8%) = +33% Companions only'],
    [allEightIds, [28, 28, 28, 61, 61, 28, 28], 'All 8 presets = +28% general minion / +61% Companion'],
  ]

  for (const [passives, expected, label] of cases) {
    const snap = normalizeMinionPlanning(journal, research, {
      effective_level: 14,
      bones_of_ullr_efficiency_percent: 0,
      reservation_efficiency: { passives },
      groups: {
        'wolf-pack': { summoned: true },
        'rhoa-companion': { summoned: true },
        'ravenous-swarm': { summoned: true },
        hound: { summoned: true },
      },
    })
    assert.deepEqual(
      checkedGroups.map(id => reservationEfficiency(group(snap, id).skill, snap.resources.reservationModifiers)),
      expected,
      label,
    )
  }

  // Exact Spirit cost rounding checks with stacked presets + Bones of Ullr 25%:
  const stacked = normalizeMinionPlanning(journal, research, {
    effective_level: 14,
    bones_of_ullr_efficiency_percent: 25,
    reservation_efficiency: { passives: allEightIds },
    groups: {
      'wolf-pack': { summoned: true },
      'rhoa-companion': { summoned: true },
      'ravenous-swarm': { summoned: true },
    },
  })
  // Undead gets 25% (Ullr) + 28% (Lord + 5 general) = 53%.
  assert.equal(reservationEfficiency(group(stacked, 'warrior').skill, stacked.resources.reservationModifiers), 53)
  assert.equal(reservationEfficiency(group(stacked, 'frost-wraith').skill, stacked.resources.reservationModifiers), 53)
  // Companions get 28% + 33% = 61% (no Ullr): Wolf Pack round(60 / 1.61) = 37, Rhoa round(100 / 1.61) = 62.
  assert.equal(reservationEfficiency(group(stacked, 'wolf-pack').skill, stacked.resources.reservationModifiers), 61)
  assert.equal(calculateArmy([{ name: 'Wolf Pack', count: 1, base_spirit: [60, 60], role: 'Test' }], 61).max, 37)
  assert.equal(calculateArmy([{ name: 'Rhoa Companion', count: 1, base_spirit: [100, 100], role: 'Test' }], 61).max, 62)
  // Ravenous Swarm gets 28% (no Ullr, no Companion): round(30 / 1.28) = 23.
  assert.equal(reservationEfficiency(group(stacked, 'ravenous-swarm').skill, stacked.resources.reservationModifiers), 28)
  assert.equal(calculateArmy([{ name: 'Ravenous Swarm', count: 1, base_spirit: [30, 30], role: 'Test' }], 28).max, 23)
  // Easy Going + Companion Reservation (+33%): Wolf Pack round(60 / 1.33) = 45, Rhoa round(100 / 1.33) = 75.
  assert.equal(calculateArmy([{ name: 'Wolf Pack', count: 1, base_spirit: [60, 60], role: 'Test' }], 33).max, 45)
  assert.equal(calculateArmy([{ name: 'Rhoa Companion', count: 1, base_spirit: [100, 100], role: 'Test' }], 33).max, 75)
})

test('importPobCode automatically imports all 6 new 1.0.0 reservation passives, excludes them from unmodeled count and still retires 52971', async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build targetVersion="0_1" level="80" className="Witch" ascendClassName="Infernalist">
    <PlayerStat stat="Spirit" value="240"/>
  </Build>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" nodes="${allEightIds.join(',')},52971,12345"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemLevel="normalMaximum" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" includeInFullDPS="true">
        <Gem nameSpec="Wolf Pack" skillId="WolfPackPlayer" gemId="Metadata/Items/Gems/SkillGemWolfPack" variantId="WolfPack" level="14" quality="0" enabled="true" count="1"/>
      </Skill>
      <Skill enabled="true" includeInFullDPS="true">
        <Gem nameSpec="Ravenous Swarm" skillId="RavenousSwarmPlayer" gemId="Metadata/Items/Gem/SkillGemRavenousSwarm" variantId="RavenousSwarm" level="14" quality="0" enabled="true" count="1"/>
      </Skill>
    </SkillSet>
  </Skills>
</PathOfBuilding2>`

  const code = await encodeXmlToPobCode(xml)
  const imported = await importPobCode(code, research)
  assert.equal(imported.ok, true)
  assert.deepEqual(
    imported.overrides.reservation_efficiency?.passives,
    [...allEightIds].sort((a, b) => a - b),
    'All 8 active 1.0.0 passive IDs import into canonical sorted passives without retired 52971',
  )
  assert.deepEqual(imported.passives.map(p => p.nodeId), allEightIds)
  const summaryLine = imported.importedSummary.find(line => line.startsWith('Reservation passives:'))
  assert.ok(summaryLine, 'importedSummary reports imported reservation passives')
  for (const label of [
    'Lord of Horrors',
    'Easy Going',
    'Evocational Practitioner',
    'The Noble Wolf',
    'Spirit Reservation Efficiency (46171)',
    'Spirit Reservation Efficiency (49107)',
    'Spirit Reservation Efficiency (54562)',
    'Companion Reservation (44699)',
  ]) {
    assert.ok(summaryLine.includes(label), `importedSummary includes ${label}`)
  }
  const ignoredText = imported.ignored.join('\n')
  assert.match(ignoredText, /The Soul Meridian \(node 52971\)/, 'Retired Soul Meridian still reports its 0% notice')
  assert.match(ignoredText, /Passive tree: 1 other allocated node is not modeled/, 'Only the single unmodeled dummy node 12345 counts as unmodeled')
})

test('share URL round-trips all 6 new passive IDs cleanly while keeping default URLs byte-identical', () => {
  const defaultUrl = encodeShareUrl({
    overrides: publicDefaultInputs,
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  }, research)
  assert.equal(defaultUrl, '', 'Default state with no passives selected emits an empty query string')

  const unsortedPassives = [54562, 41753, 44699, 2745, 49107, 46171]
  const encoded = encodeShareUrl({
    overrides: {
      ...publicDefaultInputs,
      effective_level: 14,
      spirit: 180,
      reservation_efficiency: { passives: unsortedPassives },
    },
    metric: 'averageDps',
    case: 'default',
    includeSupportVariants: false,
  }, research)
  assert.match(encoded, /passives=2745,41753,44699,46171,49107,54562/, 'Passives serialize in canonical ascending node ID order')
  const decoded = decodeShareUrl(encoded, research)
  assert.equal(decoded.error, undefined)
  assert.deepEqual(decoded.state.overrides.reservation_efficiency?.passives, [2745, 41753, 44699, 46171, 49107, 54562])
  assert.equal(encodeShareUrl(decoded.state, research), encoded, 'Re-encoding produces a byte-identical share URL')

  const unallocatable = decodeShareUrl('?v=1&passives=15373', research)
  assert.equal(unallocatable.error, 'Reservation passives name an unknown passive.')
})

test('calculation trace, Super copy and CLI report all new passive presets with distinct labels and zero semicolons', () => {
  const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))
  const overrides = {
    effective_level: 8,
    spirit: 120,
    free_warriors_from_sceptre: 0,
    bones_of_ullr_efficiency_percent: 0,
    reservation_efficiency: { passives: [41753, 2745, 46171, 49107, 54562, 44699] },
    groups: onlyGroups(['wolf-pack', 'ravenous-swarm']),
  }
  const result = compareMinionOptions(journal, research, { overrides, metric: 'averageDps' })
  assert.ok(result.rows.length > 0)
  // Both Wolf Pack (round(60 / 1.24) = 48) and Ravenous Swarm (round(30 / 1.16) = 26) fit easily in 120 Spirit (total 74).
  const top = result.rows[0].candidate
  assert.equal(top.resources.spirit.max, 74, 'Wolf Pack 48 (+24%) + Ravenous Swarm 26 (+16%) = 74 Spirit')

  const trace = traceLineup(result, top)
  const sections = traceSections(result, top, trace)
  const unitSections = sections[0].sections
  const wolfSection = unitSections.find(s => s.title.includes('Wolf Pack'))
  const swarmSection = unitSections.find(s => s.title.includes('Ravenous Swarm'))
  assert.ok(wolfSection && swarmSection)
  const wolfResLine = wolfSection.lines.find(l => l.label === 'Reservation efficiency')
  const swarmResLine = swarmSection.lines.find(l => l.label === 'Reservation efficiency')
  assert.ok(wolfResLine, 'Wolf Pack trace includes Reservation efficiency line')
  assert.ok(swarmResLine, 'Ravenous Swarm trace includes Reservation efficiency line')
  assert.match(wolfResLine.value, /\+24%/)
  assert.match(wolfResLine.value, /Companion Reservation \(44699\) \(\+8%\)/)
  assert.match(wolfResLine.value, /Spirit Reservation Efficiency \(46171\) \(\+2%\)/)
  assert.match(wolfResLine.value, /Spirit Reservation Efficiency \(49107\) \(\+2%\)/)
  assert.match(wolfResLine.value, /Spirit Reservation Efficiency \(54562\) \(\+2%\)/)
  assert.match(swarmResLine.value, /\+16%/)
  assert.doesNotMatch(swarmResLine.value, /Companion Reservation/, 'Companion Reservation does not appear on non-Companion Ravenous Swarm')
  const traceSources = collectTraceSources(sections)
  assert.ok(traceSources.some(s => s.source.kind === 'Imported' && s.source.title === 'Evocational Practitioner' && s.source.patch === reservationTreePatch && s.source.confidence === 'high'))
  assert.ok(traceSources.some(s => s.source.kind === 'Imported' && s.source.title === 'Companion Reservation (44699)' && s.source.patch === reservationTreePatch))
  assert.ok(!JSON.stringify(sections).includes(';'), 'Trace sections contain no semicolons')

  const superCopy = buildSuperCopyMarkdown({ result, rowIndex: 0, appCommit: 'test-sha' })
  assert.ok(!superCopy.includes(';'), 'Super copy contains no semicolons')
  for (const line of reservationSummary(result.snapshot)) {
    assert.ok(superCopy.includes(line), `Super copy includes reservation summary line: ${line}`)
  }
  assert.ok(superCopy.includes('24% reservation efficiency'), 'Super copy shows Wolf Pack 24% efficiency')
  assert.ok(superCopy.includes('16% reservation efficiency'), 'Super copy shows Ravenous Swarm 16% efficiency')

  // Verify reservationGroupSummary matches exact rounded costs.
  assert.match(reservationGroupSummary(result.snapshot, group(result.snapshot, 'wolf-pack')), /24% applicable efficiency · 48 Spirit/)
  assert.match(reservationGroupSummary(result.snapshot, group(result.snapshot, 'ravenous-swarm')), /16% applicable efficiency · 26 Spirit/)

  // CLI verification using a temporary planning JSON file.
  const dir = mkdtempSync(join(tmpdir(), 'pos-bbjv-cli-'))
  try {
    const planFile = join(dir, 'planning.json')
    writeFileSync(planFile, JSON.stringify(overrides))
    const cliOut = execFileSync(process.execPath, ['minion-estimates.mjs', '--planning', planFile], {
      cwd: new URL('.', import.meta.url),
      encoding: 'utf8',
    })
    assert.match(cliOut, /Evocational Practitioner: 5% reservation efficiency/)
    assert.match(cliOut, /The Noble Wolf: 5% reservation efficiency/)
    assert.match(cliOut, /Spirit Reservation Efficiency \(46171\): 2% reservation efficiency/)
    assert.match(cliOut, /Spirit Reservation Efficiency \(49107\): 2% reservation efficiency/)
    assert.match(cliOut, /Spirit Reservation Efficiency \(54562\): 2% reservation efficiency/)
    assert.match(cliOut, /Companion Reservation \(44699\): 8% reservation efficiency · Companion skills/)
    assert.match(cliOut, /Wolf Pack: 24% applicable efficiency · 48 Spirit/)
    assert.match(cliOut, /Ravenous Swarm: 16% applicable efficiency · 26 Spirit/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('importPobCode ignores 1.0-only reservation node IDs on pre-1.0 (0_5) trees and counts them as unmodeled', async () => {
  const xml05 = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build targetVersion="0_1" level="70" className="Witch" ascendClassName="Infernalist">
    <PlayerStat stat="Spirit" value="180"/>
  </Build>
  <Tree activeSpec="1">
    <Spec treeVersion="0_5" nodes="33240,2745,41753,46171,49107,54562,12345"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemLevel="normalMaximum" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" includeInFullDPS="true">
        <Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalFrostMage" variantId="SkeletalFrostMage" level="10" quality="0" enabled="true" count="2"/>
      </Skill>
    </SkillSet>
  </Skills>
</PathOfBuilding2>`

  const code = await encodeXmlToPobCode(xml05)
  const imported = await importPobCode(code, research)
  assert.equal(imported.ok, true)
  assert.deepEqual(
    imported.overrides.reservation_efficiency?.passives,
    [33240],
    'Pre-1.0 (0_5) tree does not map 2745/41753/46171/49107/54562 to 1.0 reservation passives',
  )
  assert.match(
    imported.ignored.join('\n'),
    /Passive tree: 6 other allocated nodes are not modeled/,
    'All 5 skipped pre-1.0 Crit nodes plus dummy 12345 count toward unmodeled tree nodes',
  )
})

test('legacy custom reservation rows with newly promoted node_id stay loadable, shareable, and deduplicate once', async () => {
  const legacyCustom = { id: 'legacy-wolf', name: 'The Noble Wolf', percent: 5, scope: 'minion', node_id: 2745 }
  const overridesUnchecked = {
    ...publicDefaultInputs,
    reservation_efficiency: { custom: [legacyCustom] },
  }
  const snapUnchecked = normalizeMinionPlanning(journal, research, overridesUnchecked)
  assert.equal(reservationEfficiency(group(snapUnchecked, 'sniper').skill, snapUnchecked.resources.reservationModifiers), 5)

  const shared = encodeShareUrl({ overrides: overridesUnchecked, metric: 'averageDps', case: 'default', includeSupportVariants: false }, research)
  const decoded = decodeShareUrl(shared, research)
  assert.equal(decoded.error, undefined)
  assert.equal(decoded.state.overrides.reservation_efficiency?.custom?.[0]?.node_id, 2745)

  // When both preset 2745 and legacy custom node_id 2745 are present, it counts ONCE (not +10%) with a diagnostic.
  const snapBoth = normalizeMinionPlanning(journal, research, {
    ...publicDefaultInputs,
    reservation_efficiency: { passives: [2745], custom: [legacyCustom] },
  })
  assert.equal(reservationEfficiency(group(snapBoth, 'sniper').skill, snapBoth.resources.reservationModifiers), 5)
  assert.ok(snapBoth.diagnostics.some(d => d.code === 'deduped-custom-reservation-passive'))

  // PoB2 import succeeds with legacy custom node_id 2745 in baseOverrides for no-tree, empty-tree, and 1_0 trees.
  const baseWithLegacy = { ...publicDefaultInputs, reservation_efficiency: { custom: [legacyCustom] } }
  const noTreeXml = `<?xml version="1.0" encoding="UTF-8"?><PathOfBuilding2><Build targetVersion="0_1" level="70"><PlayerStat stat="Spirit" value="160"/></Build><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" includeInFullDPS="true"><Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" level="10" quality="0" enabled="true" count="2"/></Skill></SkillSet></Skills></PathOfBuilding2>`
  const emptyTreeXml = `<?xml version="1.0" encoding="UTF-8"?><PathOfBuilding2><Build targetVersion="0_1" level="70"><PlayerStat stat="Spirit" value="160"/></Build><Tree activeSpec="1"><Spec treeVersion="1_0" nodes=""/></Tree><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" includeInFullDPS="true"><Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" level="10" quality="0" enabled="true" count="2"/></Skill></SkillSet></Skills></PathOfBuilding2>`
  const tree10Xml = `<?xml version="1.0" encoding="UTF-8"?><PathOfBuilding2><Build targetVersion="0_1" level="70"><PlayerStat stat="Spirit" value="160"/></Build><Tree activeSpec="1"><Spec treeVersion="1_0" nodes="2745"/></Tree><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" includeInFullDPS="true"><Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" level="10" quality="0" enabled="true" count="2"/></Skill></SkillSet></Skills></PathOfBuilding2>`

  for (const xml of [noTreeXml, emptyTreeXml, tree10Xml]) {
    const res = await importPobCode(await encodeXmlToPobCode(xml), research, baseWithLegacy)
    assert.equal(res.ok, true, 'PoB2 import succeeds with legacy custom node_id 2745 in baseOverrides')
    const snap = normalizeMinionPlanning(journal, research, res.overrides)
    assert.equal(reservationEfficiency(group(snap, 'sniper').skill, snap.resources.reservationModifiers), 5, 'Efficiency counts 2745 exactly once')
  }
})

test('nextSpiritBreakpoints keeps passives that unlock the next paid summon even at 0 current savings and omits already-affordable unlocks', () => {
  // Gem level 7, 2 free Warriors (0 paid Spirit spent), 22 spare Spirit, 46171 (+2%) already selected:
  // 3rd Warrior costs round(23 / 1.02) = 23 now, and round(23 / 1.04) = 22 with 49107 (+2%).
  const snap = normalizeMinionPlanning(journal, research, {
    effective_level: 7,
    spirit: 22,
    free_warriors_from_sceptre: 2,
    bones_of_ullr_efficiency_percent: 0,
    reservation_efficiency: { passives: [46171] },
  })
  const bp = nextSpiritBreakpoints(snap, [{ group: 'warrior', count: 2 }], 22)
  const small = bp.passives.find(p => p.nodeId === 49107)
  assert.ok(small, 'Unselected small node 49107 appears because it unlocks a 3rd Warrior from 23 -> 22 Spirit')
  assert.equal(small.spiritSaved, 0)
  assert.deepEqual(small.fits, ['Skeletal Warrior'])
  assert.equal(bp.passives.some(p => p.nodeId === 54562), false, 'Duplicate +2% small node 54562 stays deduplicated')
  const formatted = formatSpiritBreakpoints(bp)
  assert.match(formatted.passives, /Spirit Reservation Efficiency \(49107\) \(\+2%\) lowers next cost \(fits \+1 Skeletal Warrior\)/)

  // If 23 spare Spirit is already enough for a 3rd Warrior now, 49107 must NOT claim to unlock it.
  const alreadyFits = nextSpiritBreakpoints(snap, [{ group: 'warrior', count: 2 }], 23)
  assert.equal(alreadyFits.passives.some(p => p.nodeId === 49107), false, 'Already-affordable Warrior is not reported as a passive unlock')

  // Legacy custom row with node_id 2745 at 0%: selecting The Noble Wolf (2745, +5%) replaces it and unlocks a 3rd Warrior at 21 spare Spirit.
  const snapLegacyZero = normalizeMinionPlanning(journal, research, {
    effective_level: 7,
    spirit: 21,
    free_warriors_from_sceptre: 2,
    bones_of_ullr_efficiency_percent: 0,
    reservation_efficiency: {
      passives: [41753],
      custom: [{ id: 'legacy-zero-wolf', name: 'Old Wolf row', percent: 0, scope: 'minion', node_id: 2745 }],
    },
  })
  const bpLegacy = nextSpiritBreakpoints(snapLegacyZero, [{ group: 'warrior', count: 2 }], 21)
  const wolf = bpLegacy.passives.find(p => p.nodeId === 2745)
  assert.ok(wolf, 'Unselected preset 2745 evaluates replacement of 0% legacy custom row and unlocks 3rd Warrior (22 -> 21 Spirit)')
  assert.deepEqual(wolf.fits, ['Skeletal Warrior'])

  // Hypothetical replacement that would push total efficiency <= -100% is skipped safely without throwing.
  const snapNearFloor = normalizeMinionPlanning(journal, research, {
    effective_level: 7,
    spirit: 300,
    free_warriors_from_sceptre: 0,
    bones_of_ullr_efficiency_percent: 0,
    reservation_efficiency: {
      custom: [
        { id: 'legacy-wolf-20', name: 'Legacy Wolf +20', percent: 20, scope: 'minion', node_id: 2745 },
        { id: 'warrior-penalty', name: 'Warrior penalty', percent: -110, scope: 'group', group: 'warrior' },
      ],
    },
  })
  assert.doesNotThrow(() => nextSpiritBreakpoints(snapNearFloor, [{ group: 'warrior', count: 1 }], 70))

  // Deduplicating small nodes by resulting breakpoint keeps 49107's unlock visible even when 46171 has a legacy +1% row.
  const snapLegacySmall = normalizeMinionPlanning(journal, research, {
    effective_level: 7,
    spirit: 200,
    free_warriors_from_sceptre: 0,
    bones_of_ullr_efficiency_percent: 0,
    reservation_efficiency: {
      custom: [{ id: 'legacy-46171-1', name: 'Legacy 46171 +1', percent: 1, scope: 'minion', node_id: 46171 }],
    },
    groups: { warrior: { base_spirit: [100, 100] } },
  })
  const bpSmallUnlock = nextSpiritBreakpoints(snapLegacySmall, [{ group: 'warrior', count: 1 }], 96)
  const small49107 = bpSmallUnlock.passives.find(p => p.nodeId === 49107)
  assert.ok(small49107, '49107 (+2% stacked -> 103% -> 97 Spirit, saves 2 -> 98 >= 97) unlocks another Warrior and is not hidden by 46171')
  assert.deepEqual(small49107.fits, ['Skeletal Warrior'])
  assert.equal(bpSmallUnlock.passives.some(p => p.nodeId === 54562), false, 'Identical 54562 unlock stays deduplicated with 49107')
})

test('calculation trace lists out-of-scope selected passives once with 0% applied while excluding them from unit efficiency', () => {
  const onlyGroups = ids => Object.fromEntries(research.planning_catalog.skills.map(s => [s.id, { summoned: ids.includes(s.id) }]))
  const overrides = {
    effective_level: 8,
    spirit: 60,
    free_warriors_from_sceptre: 0,
    bones_of_ullr_efficiency_percent: 0,
    reservation_efficiency: { passives: [44699] },
    groups: onlyGroups(['ravenous-swarm']),
  }
  const result = compareMinionOptions(journal, research, { overrides, metric: 'averageDps' })
  const top = result.rows[0].candidate
  const trace = traceLineup(result, top)
  const sections = traceSections(result, top, trace)
  const swarmSection = sections[0].sections.find(s => s.title.includes('Ravenous Swarm'))
  assert.ok(swarmSection)
  assert.equal(swarmSection.lines.find(l => l.label === 'Reservation efficiency'), undefined, 'Swarm unit section has no applicable efficiency')
  const armySection = sections.find(s => s.title === 'Army damage')
  const outOfScopeLine = armySection.lines.find(l => l.label === 'Reservation efficiency (out of scope)')
  assert.ok(outOfScopeLine, 'Army trace lists out-of-scope selected passive once')
  assert.match(outOfScopeLine.value, /Companion Reservation \(44699\) \(\+8%, Companion skills only\) — 0% applied to this lineup/)
  const sources = collectTraceSources(sections)
  assert.ok(sources.some(s => s.source.title === 'Companion Reservation (44699)'))
  assert.ok(!JSON.stringify(sections).includes(';'), 'Out-of-scope trace line has no semicolons')

  // A 0% out-of-scope custom modifier must NOT emit an inactive out-of-scope line in Army damage.
  const zeroResult = compareMinionOptions(journal, research, {
    overrides: {
      ...overrides,
      reservation_efficiency: { custom: [{ id: 'zero-comp', name: 'Zero Companion', percent: 0, scope: 'companion' }] },
    },
    metric: 'averageDps',
  })
  const zeroSections = traceSections(zeroResult, zeroResult.rows[0].candidate, traceLineup(zeroResult, zeroResult.rows[0].candidate))
  assert.equal(
    zeroSections.find(s => s.title === 'Army damage').lines.find(l => l.label === 'Reservation efficiency (out of scope)'),
    undefined,
    'Inactive 0% custom modifiers do not emit an out-of-scope reservation line',
  )
})
