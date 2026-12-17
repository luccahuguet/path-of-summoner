import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateSync, gzipSync, inflateSync } from 'node:zlib'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareCustomArmy, compareMinionOptions } from './src/minion-comparison.ts'
import { defaultPublicJournal, normalizeMinionPlanning } from './src/minion-planning.ts'
import {
  buildLineupPobXml,
  decodePobCodeToXml,
  encodeXmlToPobCode,
  exportLineupToPobCode,
  importPobCode,
  maxPobCodeChars,
  maxPobXmlBytes,
  parseSimpleXml,
  pobLoyalPackNodeId,
  pobSkillMappings,
  pobSupportMappings,
  pobTargetVersion,
} from './src/pob-code.ts'

const research = loadResolvedMinionCatalog()

function pobEncodeWithNodeZlib(xml, { gzip = false } = {}) {
  const compressed = gzip ? gzipSync(Buffer.from(xml, 'utf8')) : deflateSync(Buffer.from(xml, 'utf8'))
  return compressed.toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
}

function pobDecodeWithNodeZlib(code) {
  const std = code.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const padded = std.length % 4 === 0 ? std : std + '='.repeat(4 - (std.length % 4))
  return inflateSync(Buffer.from(padded, 'base64')).toString('utf8')
}

test('PoB2 mappings cover every modeled skill and support in data/minions.yml', () => {
  const catalogSkillIds = research.planning_catalog.skills.map(s => s.id).sort()
  const mappedSkillIds = pobSkillMappings.map(m => m.groupId).sort()
  assert.deepEqual(mappedSkillIds, catalogSkillIds)

  const catalogSupportNames = research.planning_catalog.supports.map(s => s.name).sort()
  const mappedSupportNames = pobSupportMappings.map(m => m.name).sort()
  assert.deepEqual(mappedSupportNames, catalogSupportNames)
})

test('importPobCode decodes a real-format PoB2 v0.25.0 fixture, treats Count as Full DPS multiplier and reports ignored items', async () => {
  const fixtureXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1" viewMode="SKILLS" level="78" className="Witch" ascendClassName="Infernalist" mainSocketGroup="1" characterLevelAutoMode="true">
		<Spectre id="Metadata/Monsters/Wraith/WraithSpookyColdSpectre"/>
		<Spectre id="Metadata/Monsters/VaalMonsters/LeagueIncursionNew/Thaumaturge/VaalThaumaturgeSpear"/>
		<PlayerStat stat="Spirit" value="285"/>
		<PlayerStat stat="SpiritUnreserved" value="15"/>
		<PlayerStat stat="Life" value="2400"/>
	</Build>
	<Tree activeSpec="1">
		<Spec treeVersion="1_0" classId="0" ascendClassId="1" nodes="33240,10315,52971,${pobLoyalPackNodeId},12345,67890"/>
	</Tree>
	<Items activeItemSet="1">
		<Item id="1">Rattling Sceptre</Item>
		<Item id="2">Bones of Ullr</Item>
	</Items>
	<Skills activeSkillSet="2" defaultGemLevel="normalMaximum" defaultGemQuality="20">
		<SkillSet id="1" title="Old leveling">
			<Skill enabled="true" label="Old Sniper">
				<Gem nameSpec="Skeletal Sniper" skillId="SummonSkeletalSnipersPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalSniper" variantId="SkeletalSniper" level="5" quality="0" enabled="true" count="3"/>
			</Skill>
		</SkillSet>
		<SkillSet id="2" title="Endgame">
			<Skill enabled="true" includeInFullDPS="true" label="Frost Mages" mainActiveSkill="1">
				<Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalFrostMage" variantId="SkeletalFrostMage" level="14" quality="20" enabled="true" count="4"/>
				<Gem nameSpec="Cold Attunement" skillId="SupportAddedColdDamagePlayer" gemId="Metadata/Items/Gems/SupportGemColdInfusion" variantId="AddedColdDamageSupport" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Rapid Casting I" skillId="SupportRapidCastingPlayer" gemId="Metadata/Items/Gems/SupportGemArcaneTempo" variantId="RapidCastingSupport" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Controlled Destruction" skillId="SupportControlledDestructionPlayer" gemId="Metadata/Items/Gems/SupportGemControlledDestruction" variantId="ControlledDestructionSupport" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Muster" skillId="SupportMusterPlayer" gemId="Metadata/Items/Gem/SupportGemMuster" variantId="MusterSupport" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Pinpoint Critical" skillId="SupportPinpointCriticalPlayer" gemId="Metadata/Items/Gems/SupportGemPinpointCritical" variantId="PinpointCriticalSupport" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true" includeInFullDPS="true" label="Frost Wraith" mainActiveSkill="1">
				<Gem nameSpec="Spectre: Frost Wraith" skillId="SummonSpectrePlayer" gemId="Metadata/Items/Gems/SkillGemSummonSpectre" variantId="SummonSpectre" level="14" quality="20" enabled="true" count="2" skillMinion="Metadata/Monsters/Wraith/WraithSpookyColdSpectre"/>
				<Gem nameSpec="Cold Attunement" skillId="SupportAddedColdDamagePlayer" gemId="Metadata/Items/Gems/SupportGemColdInfusion" variantId="AddedColdDamageSupport" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Muster" skillId="SupportMusterPlayer" gemId="Metadata/Items/Gem/SupportGemMuster" variantId="MusterSupport" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true" includeInFullDPS="true" label="Hound" mainActiveSkill="1">
				<Gem nameSpec="Summon Infernal Hound" skillId="SummonInfernalHoundPlayer" gemId="Metadata/Items/Gem/SkillGemAscendancySummonInfernalHound" variantId="AscendancySummonInfernalHound" level="14" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Meat Shield I" skillId="SupportMeatShieldPlayer" gemId="Metadata/Items/Gems/SupportGemMeatShield" variantId="MeatShieldSupport" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Elemental Army" skillId="SupportElementalArmyPlayer" gemId="Metadata/Items/Gems/SupportGemElementalArmy" variantId="ElementalArmySupport" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Muster" skillId="SupportMusterPlayer" gemId="Metadata/Items/Gem/SupportGemMuster" variantId="MusterSupport" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true" includeInFullDPS="true" source="Item:1:Weapon 1" slot="Weapon 1" mainActiveSkill="1">
				<Gem nameSpec="Skeletal Warrior" skillId="SummonSkeletalWarriorsPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalWarriorWeaponSkill" variantId="SkeletalWarrior" level="16" quality="20" enabled="true" count="1"/>
				<Gem nameSpec="Pure Brutality" skillId="SupportPureBrutalityPlayer" gemId="Metadata/Items/Gems/SupportGemBrutalityThree" variantId="BrutalitySupportThree" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Heavy Swing" skillId="SupportMeleePhysicalDamagePlayer" gemId="Metadata/Items/Gems/SupportGemHeavySwing" variantId="MeleePhysicalDamageSupport" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true" label="Unmodeled Spectre">
				<Gem nameSpec="Spectre: Vaal Guard" skillId="SummonSpectrePlayer" gemId="Metadata/Items/Gems/SkillGemSummonSpectre" variantId="SummonSpectre" level="14" quality="0" enabled="true" count="1" skillMinion="Metadata/Monsters/LeagueIncursionNew/Thaumaturge/VaalThaumaturgeSpear"/>
			</Skill>
			<Skill enabled="true" label="Curse">
				<Gem nameSpec="Pain Offering" skillId="PainOfferingPlayer" gemId="Metadata/Items/Gems/SkillGemPainOffering" variantId="PainOffering" level="14" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="false" label="Disabled Arsonist">
				<Gem nameSpec="Skeletal Arsonist" skillId="SummonSkeletalArsonistsPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalArsonist" variantId="SkeletalArsonist" level="14" quality="0" enabled="true" count="2"/>
			</Skill>
			<Skill label="Missing Enabled Attr">
				<Gem nameSpec="Skeletal Brute" skillId="SummonSkeletalBrutesPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalBrute" variantId="SkeletalBrute" level="14" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true" removed="true" label="Removed Reaver">
				<Gem nameSpec="Skeletal Reaver" skillId="SummonSkeletalReaversPlayer" gemId="Metadata/Items/Gems/SkillGemSkeletalReaver" variantId="SkeletalReaver" level="14" quality="0" enabled="true" count="2"/>
			</Skill>
		</SkillSet>
	</Skills>
</PathOfBuilding2>`

  const code = pobEncodeWithNodeZlib(fixtureXml)
  const imported = await importPobCode(code, research)
  assert.equal(imported.ok, true)

  assert.equal(imported.spirit, 285)
  assert.equal(imported.spiritUnreserved, 15)
  assert.equal(imported.commonLevel, 14)
  assert.equal(imported.commonQuality, 20)
  assert.equal(imported.supportSockets, 5)
  assert.equal(imported.loyalPack, true)
  assert.deepEqual(imported.passives.map(p => p.nodeId), [33240, 10315])
  assert.deepEqual(imported.buildMeta, { className: 'Witch', ascendClassName: 'Infernalist', level: 78 })

  // PoB count="1" on item-sourced Skeletal Warrior must NOT overwrite free_warriors_from_sceptre (Rattling default 2).
  assert.equal(imported.overrides.free_warriors_from_sceptre, 2)
  assert.equal(imported.overrides.spirit, 285)
  assert.equal(imported.overrides.effective_level, 14)
  assert.equal(imported.overrides.quality, 20)
  assert.equal(imported.overrides.support_sockets, 5)
  assert.equal(imported.overrides.loyal_pack, true)
  assert.equal(imported.overrides.warrior_follows_common_level, false)
  assert.equal(imported.overrides.warrior_sceptre_level, 16)
  assert.equal(imported.overrides.groups?.warrior?.effective_level, undefined)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, imported.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 16)
  assert.equal(imported.overrides.groups?.hound?.summoned, true)
  assert.equal(imported.overrides.groups?.['frost-wraith']?.summoned, true)
  assert.deepEqual(imported.overrides.reservation_efficiency?.passives, [10315, 33240])
  assert.equal(imported.minions.find(m => m.groupId === 'warrior')?.fromItem, true)

  // Active SkillSet 2 only: Sniper from SkillSet 1, disabled Arsonist, missing-enabled Brute and removed Reaver must be absent.
  assert.deepEqual(imported.sandboxRows.map(r => r.group), ['frost-mage', 'frost-wraith', 'hound', 'warrior'])
  assert.deepEqual(imported.sandboxRows[0], {
    group: 'frost-mage',
    count: 4,
    supports: ['Cold Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Muster'],
  })
  // Muster must be rejected on non-Undead Infernal Hound in 1.0.0.
  assert.deepEqual(imported.sandboxRows[2], {
    group: 'hound',
    count: 1,
    supports: ['Meat Shield I', 'Elemental Army'],
  })
  // Pure Brutality (unmodeled Tier 5) must NOT be coerced to Brutality I/II. With Rattling default (2 free Warriors), sandbox floors to 2.
  assert.deepEqual(imported.sandboxRows[3], {
    group: 'warrior',
    count: 2,
    supports: ['Heavy Swing'],
  })

  // Summary and warnings clearly label PoB Count and item-granted Warrior.
  const summaryText = imported.importedSummary.join('\n')
  assert.match(summaryText, /counts from PoB's Count field, please check/)
  assert.match(summaryText, /from item/)
  const warningsText = imported.warnings.join('\n')
  assert.match(warningsText, /PoB's Count field \(a Full DPS multiplier, default 1\)/)
  assert.match(warningsText, /Skeletal Warrior is item-granted in PoB/)
  assert.match(warningsText, /non-minion skills/)

  // Ignored list explicitly documents every unmodeled / skipped detail.
  const ignoredText = imported.ignored.join('\n')
  assert.match(ignoredText, /The Soul Meridian/)
  assert.match(ignoredText, /2 other allocated nodes/)
  assert.match(ignoredText, /Equipment \(2 items\)/)
  assert.match(ignoredText, /Pinpoint Critical/)
  assert.match(ignoredText, /Pure Brutality/)
  assert.match(ignoredText, /Muster on Infernal Hound/)
  assert.match(ignoredText, /Unmodeled Spectres/)
  assert.match(ignoredText, /Pain Offering/)
  assert.match(ignoredText, /Disabled Arsonist/)
  assert.match(ignoredText, /Missing Enabled Attr/)
  assert.match(ignoredText, /Per-skill gem quality varies/)

  // Imported overrides + sandbox rows evaluate cleanly in the real calculator (restricted to imported groups for fast test runtime).
  const importedGroupIds = new Set(imported.sandboxRows.map(r => r.group))
  const restrictedGroups = Object.fromEntries(research.planning_catalog.skills.map(s => [
    s.id,
    { ...(imported.overrides.groups?.[s.id] ?? {}), summoned: importedGroupIds.has(s.id) },
  ]))
  const comparison = compareMinionOptions(defaultPublicJournal, research, {
    metric: 'averageDps',
    case: 'default',
    overrides: { ...imported.overrides, groups: restrictedGroups, require_full_supports: false },
  })
  const sandbox = compareCustomArmy(comparison, imported.sandboxRows)
  assert.equal(sandbox.status, 'feasible')
})

test('importPobCode merges PoB fields onto current overrides without wiping non-PoB settings', async () => {
  const existingOverrides = {
    spirit: 100,
    effective_level: 7,
    gem_level_bonus: 2,
    bones_of_ullr_efficiency_percent: 25,
    free_warriors_from_sceptre: 3,
    warrior_follows_common_level: true,
    max_support_gems: 10,
    require_full_supports: true,
    required_groups: ['frost-mage'],
    excluded_supports: ['Maim'],
    reservation_efficiency: {
      passives: [10315],
      custom: [{ id: 'custom-1', name: 'Amulet anoint', percent: 8, scope: 'minion' }],
    },
    target: { level: 75, cold_resistance: 40 },
    combat: { shock_uptime: 0.25, pack_targets: 5 },
    groups: {
      warrior: { effective_level: 9 },
      'frost-mage': { base_spirit: [28, 28], presence: { present: 0.9, acting: 0.8 } },
    },
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1">
		<PlayerStat stat="Spirit" value="240"/>
	</Build>
	<Skills activeSkillSet="1">
		<SkillSet id="1">
			<Skill enabled="true">
				<Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" level="14" quality="15" enabled="true" count="1"/>
				<Gem nameSpec="Cold Attunement" skillId="SupportAddedColdDamagePlayer" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Rapid Casting I" skillId="SupportRapidCastingPlayer" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true" source="Item:1:Weapon 1">
				<Gem nameSpec="Skeletal Warrior" skillId="SummonSkeletalWarriorsPlayer" level="14" quality="15" enabled="true" count="1"/>
				<Gem nameSpec="Maim" skillId="SupportMaimPlayer" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
		</SkillSet>
	</Skills>
</PathOfBuilding2>`

  const code = pobEncodeWithNodeZlib(xml)
  const imported = await importPobCode(code, research, existingOverrides)
  assert.equal(imported.ok, true)

  // PoB-sourced fields updated.
  assert.equal(imported.overrides.spirit, 240)
  assert.equal(imported.overrides.effective_level, 14)
  assert.equal(imported.overrides.quality, 15)
  assert.equal(imported.overrides.support_sockets, 2)

  // All non-PoB fields preserved intact!
  assert.equal(imported.overrides.gem_level_bonus, 2)
  assert.equal(imported.overrides.bones_of_ullr_efficiency_percent, 25)
  assert.equal(imported.overrides.free_warriors_from_sceptre, 3)
  assert.equal(imported.overrides.max_support_gems, 10)
  assert.equal(imported.overrides.require_full_supports, true)
  assert.deepEqual(imported.overrides.required_groups, ['frost-mage'])
  assert.deepEqual(imported.overrides.excluded_supports, ['Maim'])
  assert.deepEqual(imported.overrides.reservation_efficiency, {
    passives: [10315],
    custom: [{ id: 'custom-1', name: 'Amulet anoint', percent: 8, scope: 'minion' }],
  })
  assert.deepEqual(imported.overrides.target, { level: 75, cold_resistance: 40 })
  assert.deepEqual(imported.overrides.combat, { shock_uptime: 0.25, pack_targets: 5 })
  assert.deepEqual(imported.overrides.groups?.['frost-mage']?.base_spirit, [28, 28])
  assert.deepEqual(imported.overrides.groups?.['frost-mage']?.presence, { present: 0.9, acting: 0.8 })
  // Per-skill effective levels keep the PoB gem level (14) even with existing +2 bonus (never double-adding bonus).
  assert.equal(imported.overrides.groups?.['frost-mage']?.effective_level, 14)
  assert.equal(imported.overrides.warrior_sceptre_level, 12)
  assert.equal(imported.overrides.groups?.warrior?.effective_level, undefined)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, imported.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 14)
  // Low PoB Warrior level (<= existingBonus) preserves final level without going <= 0 or adding bonus.
  const lowWarriorXml = xml.replace('SummonSkeletalWarriorsPlayer" level="14"', 'SummonSkeletalWarriorsPlayer" level="2"')
  const lowWarriorImported = await importPobCode(pobEncodeWithNodeZlib(lowWarriorXml), research, existingOverrides)
  assert.equal(lowWarriorImported.ok, true)
  assert.equal(lowWarriorImported.overrides.warrior_follows_common_level, false)
  assert.equal(lowWarriorImported.overrides.warrior_sceptre_level, undefined)
  assert.equal(lowWarriorImported.overrides.groups?.warrior?.effective_level, 2)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, lowWarriorImported.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 2)
  // Sandbox Warrior count floors to preserved free_warriors_from_sceptre (3).
  assert.equal(imported.sandboxRows.find(r => r.group === 'warrior')?.count, 3)
  // Warnings mention preserved bonus and excluded support.
  assert.ok(imported.warnings.some(w => w.includes('+2 gem level bonus')))
  assert.ok(imported.warnings.some(w => w.includes('Support pool exclusions (Maim)')))
})

test('exportLineupToPobCode produces valid zlib PoB2 XML and round-trips every modeled skill and support', async () => {
  const enabledFixture = structuredClone(research)
  delete enabledFixture.planning_catalog.skills.find(skill => skill.id === 'powered-zealot').disabled_reason
  delete enabledFixture.planning_catalog.skills.find(skill => skill.id === 'forgotten-stag').disabled_reason
  const batches = [
    {
      spirit: 310,
      commonLevel: 14,
      quality: 18,
      allocations: [
        { group: 'frost-mage', count: 3, level: 14, quality: 18, supports: ['Cold Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Pierce I'] },
        { group: 'storm-mage', count: 1, level: 14, quality: 18, supports: ['Lightning Attunement', 'Elemental Army', 'Last Gasp', 'Muster'] },
        { group: 'frost-wraith', count: 1, level: 14, quality: 18, supports: ['Deep Freeze', 'Magnified Area I', 'Meat Shield I', 'Muster'] },
        { group: 'lightning-wraith', count: 1, level: 14, quality: 18, supports: ['Lightning Attunement', 'Rapid Casting I', 'Controlled Destruction', 'Muster'] },
        { group: 'hound', count: 1, level: 14, quality: 18, supports: ['Heavy Swing', 'Heft', 'Brutality I', 'Maim'] },
      ],
    },
    {
      spirit: 420,
      commonLevel: 16,
      quality: 20,
      allocations: [
        { group: 'sniper', count: 2, level: 16, quality: 20, supports: ['Multishot II', 'Elemental Armament II', 'Fire Attunement', 'Muster'] },
        { group: 'warrior', count: 2, level: 18, quality: 20, supports: ['Heavy Swing', 'Heft', 'Brutality I', 'Rage I'] },
        { group: 'arsonist', count: 1, level: 16, quality: 20, supports: ['Multishot I', 'Fire Attunement', 'Magnified Area I', 'Muster'] },
        { group: 'reaver', count: 1, level: 16, quality: 20, supports: ['Heavy Swing', 'Heft', 'Brutality I', 'Rapid Attacks I'] },
        { group: 'brute', count: 1, level: 16, quality: 20, supports: ['Heavy Swing', 'Heft', 'Brutality I', 'Muster'] },
        { group: 'cleric', count: 1, level: 16, quality: 20, supports: ['Meat Shield I', 'Elemental Army', 'Last Gasp', 'Rapid Casting I'] },
      ],
    },
    {
      spirit: 360,
      commonLevel: 14,
      quality: 10,
      allocations: [
        { group: 'vaal-guard', count: 1, level: 14, quality: 10, supports: ['Fire Attunement', 'Elemental Armament I', 'Magnified Area II', 'Feeding Frenzy I'] },
        { group: 'gargantuan-wasp', count: 1, level: 14, quality: 10, supports: ['Heavy Swing', 'Heft', 'Brutality II', 'Feeding Frenzy II'] },
        { group: 'plague-harvester', count: 1, level: 14, quality: 10, supports: ['Heavy Swing', 'Heft', 'Armour Demolisher II', 'Muster'] },
        { group: 'powered-zealot', count: 1, level: 14, quality: 10, supports: ['Lightning Attunement', 'Rapid Casting II', 'Controlled Destruction', 'Elemental Penetration'] },
        { group: 'unearthed-runecaster', count: 1, level: 14, quality: 10, supports: ['Cold Attunement', 'Rapid Casting I', 'Multishot II', 'Pierce II'] },
        { group: 'faridun-impaler', count: 1, level: 14, quality: 10, supports: ['Heavy Swing', 'Rage II', 'Rapid Attacks II', 'Muster'] },
        { group: 'forgotten-stag', count: 1, level: 14, quality: 10, supports: ['Heavy Swing', 'Rage II', 'Rapid Attacks II', 'Muster'] },
        { group: 'wolf-pack', count: 1, level: 14, quality: 10, supports: ['Heavy Swing', 'Heft', 'Loyalty', 'Meat Shield II'] },
        { group: 'rhoa-companion', count: 1, level: 14, quality: 10, supports: ['Heavy Swing', 'Heft', 'Loyalty', 'Minion Mastery'] },
        { group: 'ravenous-swarm', count: 1, level: 14, quality: 10, supports: ['Heavy Swing', 'Corrosion', 'Armour Demolisher I', 'Rage I'] },
      ],
    },
    {
      spirit: 260,
      commonLevel: 14,
      quality: 10,
      allocations: [
        { group: 'ravenous-swarm', count: 1, level: 14, quality: 10, supports: ['Escalating Poison', 'Deadly Poison I', 'Swift Affliction I', 'Corrosion'] },
        { group: 'sniper', count: 1, level: 14, quality: 10, supports: ['Deadly Poison II', 'Swift Affliction II', 'Brutality I', 'Muster'] },
      ],
    },
  ]

  const coveredSkills = new Set()
  const coveredSupports = new Set()

  for (const batch of batches) {
    const code = await exportLineupToPobCode({ ...batch, label: 'Test lineup & check <1>' })
    assert.ok(!/[+/]/.test(code), 'exported code must use base64url alphabet (- and _)')

    // Verify independent decompression with Node zlib (RFC 1950 header, as PoB2 Inflate requires).
    const xml = pobDecodeWithNodeZlib(code)
    assert.ok(xml.includes('<PathOfBuilding2>'))
    assert.ok(xml.includes(`targetVersion="${pobTargetVersion}"`))
    assert.ok(!xml.includes('className='), 'Build element should omit unused className')
    assert.ok(!xml.includes('ascendClassName='), 'Build element should omit unused ascendClassName')
    assert.ok(xml.includes('<Skills activeSkillSet="1" defaultGemLevel="normalMaximum"'))
    assert.ok(xml.includes('Test lineup &amp; check &lt;1&gt;'))

    // Verify round-trip back through browser-compatible decode + import.
    assert.equal(await decodePobCodeToXml(code), xml)
    const reimported = await importPobCode(code, enabledFixture)
    assert.equal(reimported.ok, true)
    assert.equal(reimported.spirit, batch.spirit)
    assert.equal(reimported.commonLevel, batch.commonLevel)
    assert.equal(reimported.commonQuality, batch.quality)
    assert.equal(reimported.supportSockets, 4)

    for (const expected of batch.allocations) {
      coveredSkills.add(expected.group)
      for (const s of expected.supports) coveredSupports.add(s)
      const actual = reimported.sandboxRows.find(r => r.group === expected.group)
      assert.ok(actual, `Expected ${expected.group} after round-trip`)
      assert.equal(actual.count, expected.count)
      assert.deepEqual(actual.supports, expected.supports)
    }

    const parsed = parseSimpleXml(xml)
    const buildEl = parsed.children.find(c => c.tag === 'Build')
    const spectreIds = buildEl.children.filter(c => c.tag === 'Spectre').map(c => c.attrs.id)
    const expectedSpectres = batch.allocations
      .map(a => pobSkillMappings.find(m => m.groupId === a.group)?.skillMinion)
      .filter(Boolean)
    assert.deepEqual(spectreIds, expectedSpectres)
  }

  assert.equal(coveredSkills.size, pobSkillMappings.length)
  assert.equal(coveredSupports.size, pobSupportMappings.length)
})

test('importPobCode handles gzip, whitespace, unpadded base64url, level capping, attunement limits and out-of-range entities', async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1">
		<PlayerStat stat="Spirit" value="140"/>
	</Build>
	<Skills activeSkillSet="1">
		<SkillSet id="1">
			<Skill enabled="true" label="Bad entity &#99999999; &#x110000; ok &#65;">
				<Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" level="41" quality="23" enabled="true" count="2"/>
				<Gem nameSpec="Cold Attunement" skillId="SupportAddedColdDamagePlayer" level="1" quality="0" enabled="true" count="1"/>
				<Gem nameSpec="Fire Attunement" skillId="SupportAddedFireDamagePlayer" level="1" quality="0" enabled="true" count="1"/>
			</Skill>
			<Skill enabled="true">
				<Gem nameSpec="Skeletal Warrior" skillId="SummonSkeletalWarriorsPlayer" level="12" quality="23" enabled="true" count="1"/>
			</Skill>
		</SkillSet>
	</Skills>
</PathOfBuilding2>`

  const gzipCode = pobEncodeWithNodeZlib(xml, { gzip: true }).replace(/=+$/, '')
  const multilineCode = `${gzipCode.slice(0, 40)}\n  ${gzipCode.slice(40)}  `
  const imported = await importPobCode(multilineCode, research)
  assert.equal(imported.ok, true)
  assert.equal(imported.commonLevel, 20)
  assert.equal(imported.overrides.effective_level, 20)
  assert.equal(imported.overrides.groups?.['frost-mage']?.effective_level, 40)
  assert.equal(imported.commonQuality, 23)
  // Default free_warriors_from_sceptre (2) is never overwritten by PoB count="1".
  assert.equal(imported.overrides.free_warriors_from_sceptre, 2)
  assert.equal(imported.overrides.warrior_sceptre_level, 12)
  assert.equal(imported.overrides.groups?.warrior?.effective_level, undefined)
  assert.equal(normalizeMinionPlanning(defaultPublicJournal, research, imported.overrides).groups.find(g => g.id === 'warrior').inputs.effectiveLevel.value, 12)
  assert.equal(imported.sandboxRows.find(r => r.group === 'warrior')?.count, 2)
  assert.deepEqual(imported.sandboxRows.find(r => r.group === 'frost-mage')?.supports, ['Cold Attunement'])
  assert.ok(imported.ignored.some(line => line.includes('level 41 was capped to 40')))
  assert.ok(imported.ignored.some(line => line.includes('one Attunement per skill')))
})

test('importPobCode rejects oversized codes, decompression bombs and pathological malformed XML quickly', async () => {
  // 1. Oversized base64 code (> maxPobCodeChars)
  const t0 = performance.now()
  const hugeCode = 'A'.repeat(maxPobCodeChars + 100)
  const hugeResult = await importPobCode(hugeCode, research)
  assert.equal(hugeResult.ok, false)
  assert.match(hugeResult.error, /too large/i)
  assert.ok(performance.now() - t0 < 500, 'Oversized base64 rejection must be fast')

  // 2. Decompression bomb (3 MB of zeros compresses to ~3 KB of base64, exceeds maxPobXmlBytes = 2 MB)
  const t1 = performance.now()
  const bombBytes = deflateSync(Buffer.alloc(maxPobXmlBytes + 500_000, 0x20))
  const bombCode = bombBytes.toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
  assert.ok(bombCode.length < 20_000, 'Bomb payload should be tiny before decompression')
  const bombResult = await importPobCode(bombCode, research)
  assert.equal(bombResult.ok, false)
  assert.match(bombResult.error, /safety limit/i)
  assert.ok(performance.now() - t1 < 1000, 'Decompression bomb must abort quickly')

  // 3. Pathological cubic-backtracking tag (<a + 200k spaces, no closing >)
  const t2 = performance.now()
  const spacesCode = pobEncodeWithNodeZlib(`<PathOfBuilding2><a${' '.repeat(200_000)}`)
  const spacesResult = await importPobCode(spacesCode, research)
  assert.equal(spacesResult.ok, false)
  assert.ok(performance.now() - t2 < 500, 'Unterminated whitespace tag must scan linearly')

  // 4. Pathological unterminated comments, PIs, and DOCTYPEs
  for (const payload of [
    '<!--'.repeat(100_000),
    '<?'.repeat(100_000),
    '<!DOCTYPE '.repeat(50_000),
    '<PathOfBuilding2><Build a="unterminated'.padEnd(200_000, 'x'),
  ]) {
    const start = performance.now()
    const badCode = pobEncodeWithNodeZlib(payload)
    const res = await importPobCode(badCode, research)
    assert.equal(res.ok, false)
    assert.ok(performance.now() - start < 500, `Pathological payload must finish linearly: ${payload.slice(0, 16)}`)
  }
})

test('importPobCode truncates oversized report lists and attacker-controlled labels', async () => {
  const longName = 'X'.repeat(500)
  const fakeSkills = Array.from({ length: 40 }, (_, i) =>
    `<Skill enabled="true"><Gem nameSpec="Skill_${i}_${longName}" skillId="FakeSkill${i}" level="10" quality="0" enabled="true" count="1"/></Skill>`,
  ).join('\n')
  const xml = `<PathOfBuilding2><Build targetVersion="0_1"><PlayerStat stat="Spirit" value="100"/></Build><Skills activeSkillSet="1"><SkillSet id="1">${fakeSkills}</SkillSet></Skills></PathOfBuilding2>`
  const imported = await importPobCode(pobEncodeWithNodeZlib(xml), research)
  assert.equal(imported.ok, true)
  const skillNotice = imported.ignored.find(line => line.startsWith('Non-modeled active skills'))
  assert.ok(skillNotice)
  assert.match(skillNotice, /and 30 more/)
  assert.ok(skillNotice.length < 1_200, 'Ignored notice should truncate long names and lists')
})

test('importPobCode rejects invalid, PoE1, URL and empty inputs with clear errors', async () => {
  const empty = await importPobCode('   ', research)
  assert.equal(empty.ok, false)
  assert.match(empty.error, /Paste a Path of Building PoE2 code/)

  const link = await importPobCode('https://pobb.in/abc123XYZ', research)
  assert.equal(link.ok, false)
  assert.match(link.error, /pobb\.in/)
  assert.match(link.error, /→/)

  const badChars = await importPobCode('not valid base64 !!!', research)
  assert.equal(badChars.ok, false)

  const poe1Code = await encodeXmlToPobCode('<PathOfBuilding><Build targetVersion="3_0"/></PathOfBuilding>')
  const poe1 = await importPobCode(poe1Code, research)
  assert.equal(poe1.ok, false)
  assert.match(poe1.error, /Path of Exile 1/)

  const emptyPob2Code = await encodeXmlToPobCode('<PathOfBuilding2><Build targetVersion="0_1"/></PathOfBuilding2>')
  const emptyPob2 = await importPobCode(emptyPob2Code, research)
  assert.equal(emptyPob2.ok, false)
  assert.match(emptyPob2.error, /no Spirit stat, modeled minion skills/)

  // Verify buildLineupPobXml handles empty lineup gracefully.
  const emptyXml = buildLineupPobXml({ allocations: [], spirit: 100 })
  assert.ok(emptyXml.includes('<PathOfBuilding2>'))
  assert.ok(emptyXml.includes('stat="Spirit" value="100"'))
})

test('importPobCode combines duplicate minion groups, skips count=0 gems and reads legacy direct <Skill> children', async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1">
		<PlayerStat stat="Spirit" value="180"/>
	</Build>
	<Skills defaultGemLevel="normalMaximum" defaultGemQuality="15">
		<Skill active="true">
			<Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" level="10" quality="15" enabled="true" count="2"/>
			<Gem nameSpec="Cold Attunement" skillId="SupportAddedColdDamagePlayer" level="1" quality="0" enabled="true" count="1"/>
		</Skill>
		<Skill enabled="true">
			<Gem nameSpec="Skeletal Frost Mage" skillId="SummonSkeletalFrostMagesPlayer" level="12" quality="20" enabled="true" count="1"/>
			<Gem nameSpec="Rapid Casting I" skillId="SupportRapidCastingPlayer" level="1" quality="0" enabled="true" count="1"/>
		</Skill>
		<Skill enabled="true">
			<Gem nameSpec="Skeletal Sniper" skillId="SummonSkeletalSnipersPlayer" level="10" quality="0" enabled="true" count="0"/>
		</Skill>
	</Skills>
</PathOfBuilding2>`

  const code = pobEncodeWithNodeZlib(xml)
  const imported = await importPobCode(code, research)
  assert.equal(imported.ok, true)
  assert.equal(imported.spirit, 180)
  assert.deepEqual(imported.sandboxRows, [
    { group: 'frost-mage', count: 3, supports: ['Cold Attunement', 'Rapid Casting I'] },
  ])
  assert.equal(imported.commonLevel, 12)
  assert.equal(imported.commonQuality, 20)
  assert.ok(imported.warnings.some(w => w.includes('Combined multiple Skeletal Frost Mage')))
  assert.ok(imported.ignored.some(i => i.includes('Skeletal Sniper (Count 0)')))
})

test('Rapid Attacks I PoB2 export, alias import, and unmodeled Rapid Attacks II rejection', async () => {
  const code = await exportLineupToPobCode({
    spirit: 100,
    commonLevel: 3,
    quality: 0,
    allocations: [{ group: 'warrior', count: 2, level: 3, quality: 0, supports: ['Brutality I', 'Rapid Attacks I'] }],
  })
  const xml = pobDecodeWithNodeZlib(code)
  assert.ok(xml.includes('nameSpec="Rapid Attacks I"'))
  assert.ok(xml.includes('skillId="SupportRapidAttacksPlayer"'))
  assert.ok(xml.includes('gemId="Metadata/Items/Gems/SupportGemMartialTempo"'))
  assert.ok(xml.includes('variantId="RapidAttacksSupport"'))
  const roundTrip = await importPobCode(code, research)
  assert.equal(roundTrip.ok, true)
  assert.deepEqual(roundTrip.sandboxRows, [{ group: 'warrior', count: 2, supports: ['Brutality I', 'Rapid Attacks I'] }])

  // Alias "Rapid Attacks" without PoB IDs resolves to canonical "Rapid Attacks I", while Rapid Attacks II is ignored.
  const aliasXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1"><PlayerStat stat="Spirit" value="100"/></Build>
	<Skills activeSkillSet="1"><SkillSet id="1">
		<Skill enabled="true">
			<Gem nameSpec="Skeletal Warrior" skillId="SummonSkeletalWarriorsPlayer" level="3" quality="0" enabled="true" count="2"/>
			<Gem nameSpec="Rapid Attacks" level="1" quality="0" enabled="true" count="1"/>
			<Gem nameSpec="Rapid Attacks II" skillId="SupportRapidAttacksPlayerTwo" gemId="Metadata/Items/Gems/SupportGemMartialTempoTwo" variantId="RapidAttacksSupportTwo" level="1" quality="0" enabled="true" count="1"/>
		</Skill>
	</SkillSet></Skills>
</PathOfBuilding2>`
  const imported = await importPobCode(pobEncodeWithNodeZlib(aliasXml), research)
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.sandboxRows, [{ group: 'warrior', count: 2, supports: ['Rapid Attacks I'] }])
  assert.ok(imported.ignored.some(item => item.includes('Rapid Attacks II')))
})

test('PoB2 export uses Summoner of Exile notes while legacy Path of Summoner exports still import cleanly', async () => {
  const exportedXml = buildLineupPobXml({
    spirit: 180,
    commonLevel: 10,
    quality: 10,
    label: 'Rank #1',
    allocations: [{ group: 'frost-mage', count: 2, level: 10, quality: 10, supports: ['Cold Attunement', 'Muster'] }],
  })
  assert.ok(exportedXml.includes('Exported from Summoner of Exile: Rank #1'))
  assert.doesNotMatch(exportedXml, /Path of Summoner/i)

  const unlabeledXml = buildLineupPobXml({
    spirit: 100,
    allocations: [{ group: 'sniper', count: 2, level: 7, quality: 0, supports: [] }],
  })
  assert.ok(unlabeledXml.includes('Exported from Summoner of Exile\n'))

  // Legacy export generated under the previous "Path of Summoner" brand name must still import identically.
  const legacyXml = exportedXml.replace('Exported from Summoner of Exile: Rank #1', 'Exported from Path of Summoner: Rank #1')
  const legacyCode = await encodeXmlToPobCode(legacyXml)
  const imported = await importPobCode(legacyCode, research)
  assert.equal(imported.ok, true)
  assert.equal(imported.spirit, 180)
  assert.equal(imported.commonLevel, 10)
  assert.equal(imported.commonQuality, 10)
  assert.deepEqual(imported.sandboxRows, [
    { group: 'frost-mage', count: 2, supports: ['Cold Attunement', 'Muster'] },
  ])
})

test('Rage II PoB2 export/import round-trip (RageSupportTwo) and unmodeled Rage III rejection', async () => {
  const code = await exportLineupToPobCode({
    spirit: 120,
    commonLevel: 10,
    quality: 0,
    allocations: [{ group: 'warrior', count: 2, level: 10, quality: 0, supports: ['Brutality II', 'Rage II'] }],
  })
  const xml = pobDecodeWithNodeZlib(code)
  assert.ok(xml.includes('nameSpec="Rage II"'))
  assert.ok(xml.includes('skillId="SupportRagePlayerTwo"'))
  assert.ok(xml.includes('gemId="Metadata/Items/Gems/SupportGemRageTwo"'))
  assert.ok(xml.includes('variantId="RageSupportTwo"'))
  const roundTrip = await importPobCode(code, research)
  assert.equal(roundTrip.ok, true)
  assert.deepEqual(roundTrip.sandboxRows, [{ group: 'warrior', count: 2, supports: ['Brutality II', 'Rage II'] }])

  // Unmodeled Rage III must stay ignored and never coerce onto Rage I or Rage II.
  const rageThreeXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1"><PlayerStat stat="Spirit" value="100"/></Build>
	<Skills activeSkillSet="1"><SkillSet id="1">
		<Skill enabled="true">
			<Gem nameSpec="Skeletal Warrior" skillId="SummonSkeletalWarriorsPlayer" level="10" quality="0" enabled="true" count="2"/>
			<Gem nameSpec="Rage II" skillId="SupportRagePlayerTwo" gemId="Metadata/Items/Gems/SupportGemRageTwo" variantId="RageSupportTwo" level="1" quality="0" enabled="true" count="1"/>
			<Gem nameSpec="Rage III" skillId="SupportRagePlayerThree" gemId="Metadata/Items/Gems/SupportGemRageThree" variantId="RageSupportThree" level="1" quality="0" enabled="true" count="1"/>
		</Skill>
	</SkillSet></Skills>
</PathOfBuilding2>`
  const imported = await importPobCode(pobEncodeWithNodeZlib(rageThreeXml), research)
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.sandboxRows, [{ group: 'warrior', count: 2, supports: ['Rage II'] }])
  assert.ok(imported.ignored.some(item => item.includes('Rage III')))
})

test('PoB2 Infernal Hound import unlocks Hound even when base overrides have Infernalist with groups.hound.unlocked: false', async () => {
  const houndXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1"><PlayerStat stat="Spirit" value="150"/></Build>
	<Skills activeSkillSet="1"><SkillSet id="1">
		<Skill enabled="true">
			<Gem nameSpec="Summon Infernal Hound" skillId="SummonInfernalHoundPlayer" level="10" quality="0" enabled="true" count="1"/>
		</Skill>
	</SkillSet></Skills>
</PathOfBuilding2>`
  const imported = await importPobCode(pobEncodeWithNodeZlib(houndXml), research, {
    ascendancy: { class: 'infernalist' },
    groups: { hound: { unlocked: false } },
  })
  assert.equal(imported.ok, true)
  assert.ok(imported.warnings.some(w => /Kept your current Step 0 ascendancy \(Infernalist\)/.test(w)), 'PoB2 import warns explicitly when preserving an active Step 0 ascendancy')
  assert.ok(imported.warnings.every(w => !w.includes(';')), 'PoB2 import warnings contain zero semicolons')
  assert.equal(imported.overrides.groups?.hound?.unlocked, true, 'PoB2 Hound import preserves deliberate unlocked:true even with Infernalist selected')
  assert.equal(imported.overrides.groups?.hound?.summoned, true)
  const snap = normalizeMinionPlanning(defaultPublicJournal, research, imported.overrides)
  assert.equal(snap.groups.find(g => g.id === 'hound').eligible, true, 'Imported Infernal Hound becomes eligible despite prior unlocked:false under Infernalist')
  assert.equal(snap.groups.find(g => g.id === 'hound').inputs.summoned.value, true)
  const { ascendancy: _clearedAsc, ...withoutInfernalist } = imported.overrides
  const afterClearSnap = normalizeMinionPlanning(defaultPublicJournal, research, withoutInfernalist)
  assert.equal(afterClearSnap.groups.find(g => g.id === 'hound').eligible, true, 'Deliberate Hound unlock from PoB2 import survives clearing Infernalist')
  assert.equal(afterClearSnap.groups.find(g => g.id === 'hound').inputs.summoned.value, true)
})

test('PoB2 import warns explicitly when keeping an existing Step 0 ascendancy such as Lich with active node settings', async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build targetVersion="0_1"><PlayerStat stat="Spirit" value="180"/></Build>
	<Skills activeSkillSet="1"><SkillSet id="1">
		<Skill enabled="true">
			<Gem nameSpec="Skeletal Sniper" skillId="SummonSkeletalSniperPlayer" level="10" quality="0" enabled="true" count="3"/>
		</Skill>
	</SkillSet></Skills>
</PathOfBuilding2>`
  const imported = await importPobCode(pobEncodeWithNodeZlib(xml), research, {
    ascendancy: { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 },
  })
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.overrides.ascendancy, { class: 'lich', necromantic_conduit: true, necromantic_conduit_uptime: 1 })
  assert.ok(imported.warnings.some(w => /Kept your current Step 0 ascendancy \(Lich\) and its node settings\. Check Step 0/.test(w)))
  assert.ok(imported.warnings.every(w => !w.includes(';')))
})
