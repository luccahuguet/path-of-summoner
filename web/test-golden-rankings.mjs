// Reviewed golden ranking snapshot guard for pos-rqoc automated game-data updates.
// Pins the exact top-3 lineups (army composition, support loadouts, Fit score to 4 decimals,
// Spirit spent, Boss DPS, Pack DPS, Boss/Pack first-Freeze seconds, and Durability) across
// 4 representative setups against the live calculator engine on Content Update 1.0.0 data.
// Any future game-data refresh that shifts rankings or balance numbers will surface here
// immediately so the diff can be reviewed before updating this baseline.

import assert from 'node:assert/strict'
import test from 'node:test'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'

const research = loadResolvedMinionCatalog()

function round4(value) {
  return value == null ? null : Math.round(value * 10000) / 10000
}

function summarizeTop3(result) {
  assert.equal(result.completion, 'complete', 'Golden ranking search must finish exhaustively')
  assert.ok(result.rows.length >= 3, `Expected at least 3 ranked lineups, got ${result.rows.length}`)
  return result.rows.slice(0, 3).map(row => ({
    allocations: row.candidate.allocations.map(a => ({
      group: a.group,
      count: a.count,
      supports: [...a.supports],
    })),
    fitScore: round4(row.fitScore),
    spiritSpent: row.candidate.resources.spirit.max,
    bossDps: round4(row.candidate.metrics.damage.singleTarget),
    packDps: round4(row.candidate.metrics.damage.multipleMobs),
    bossFirstFreezeSeconds: round4(row.firstFreeze?.seconds ?? null),
    packFirstFreezeSeconds: round4(row.freezeControl.multipleMobs.firstFreeze?.seconds ?? null),
    durability: round4(row.candidate.metrics.durability),
  }))
}

const GOLDEN_SCENARIOS = [
  {
    name: 'Public default Level 7 campaign setup (Spirit 100, Balanced)',
    options: {
      objective: 'balanced',
    },
    expectedTop3: [
      {
        allocations: [
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Brutality II', 'Heavy Swing', 'Heft', 'Rage I'],
          },
        ],
        fitScore: 68.4567,
        spiritSpent: 94,
        bossDps: 103.1281,
        packDps: 262.8877,
        bossFirstFreezeSeconds: null,
        packFirstFreezeSeconds: null,
        durability: 1401,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 2,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting II'],
          },
        ],
        fitScore: 66.6712,
        spiritSpent: 92,
        bossDps: 113.3387,
        packDps: 213.8245,
        bossFirstFreezeSeconds: 9.9701,
        packFirstFreezeSeconds: 2.6424,
        durability: 598,
      },
      {
        allocations: [
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting II'],
          },
        ],
        fitScore: 54.6185,
        spiritSpent: 71,
        bossDps: 74.9749,
        packDps: 224.9247,
        bossFirstFreezeSeconds: null,
        packFirstFreezeSeconds: null,
        durability: 904,
      },
    ],
  },
  {
    name: 'Mid-campaign Level 10 setup (Spirit 180, Balanced)',
    options: {
      objective: 'balanced',
      overrides: {
        effective_level: 10,
        spirit: 180,
      },
    },
    expectedTop3: [
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 2,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Brutality II', 'Heavy Swing', 'Muster', 'Rage I'],
          },
        ],
        fitScore: 72.5891,
        spiritSpent: 179,
        bossDps: 389.9134,
        packDps: 835.3964,
        bossFirstFreezeSeconds: 12.6986,
        packFirstFreezeSeconds: 3.3614,
        durability: 3134,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 4,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting II'],
          },
        ],
        fitScore: 67.1658,
        spiritSpent: 172,
        bossDps: 378.5746,
        packDps: 715.0853,
        bossFirstFreezeSeconds: 7.898,
        packFirstFreezeSeconds: 2.0907,
        durability: 1876,
      },
      {
        allocations: [
          {
            group: 'arsonist',
            count: 1,
            supports: ['Elemental Armament II', 'Fire Attunement', 'Muster', 'Rapid Attacks II'],
          },
          {
            group: 'frost-mage',
            count: 3,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting II'],
          },
        ],
        fitScore: 64.8104,
        spiritSpent: 171,
        bossDps: 347.6187,
        packDps: 706.7385,
        bossFirstFreezeSeconds: 9.8841,
        packFirstFreezeSeconds: 2.6164,
        durability: 1894,
      },
    ],
  },
  {
    name: 'Endgame Level 20 setup with opt-in Spectres enabled (Spirit 300, Balanced)',
    options: {
      objective: 'balanced',
      overrides: {
        effective_level: 20,
        spirit: 300,
        groups: {
          'vaal-guard': { summoned: true },
          'gargantuan-wasp': { summoned: true },
          'plague-harvester': { summoned: true },
          'powered-zealot': { summoned: true },
        },
      },
    },
    expectedTop3: [
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 1,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'vaal-guard',
            count: 4,
            supports: ['Brutality II', 'Fire Attunement', 'Heft', 'Muster'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Cold Attunement', 'Meat Shield II', 'Muster', 'Rage I'],
          },
        ],
        fitScore: 65.5158,
        spiritSpent: 298,
        bossDps: 4763.9307,
        packDps: 13713.1255,
        bossFirstFreezeSeconds: 690.4131,
        packFirstFreezeSeconds: 183.5497,
        durability: 16249.6667,
      },
      {
        allocations: [
          {
            group: 'cleric',
            count: 1,
            supports: ['Elemental Army', 'Last Gasp', 'Meat Shield II'],
          },
          {
            group: 'frost-mage',
            count: 1,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'vaal-guard',
            count: 4,
            supports: ['Brutality II', 'Fire Attunement', 'Heft', 'Muster'],
          },
        ],
        fitScore: 64.7553,
        spiritSpent: 298,
        bossDps: 4728.2908,
        packDps: 13677.4856,
        bossFirstFreezeSeconds: 701.19,
        packFirstFreezeSeconds: 185.0621,
        durability: 14796.3333,
      },
      {
        allocations: [
          {
            group: 'arsonist',
            count: 1,
            supports: ['Elemental Armament II', 'Fire Attunement', 'Muster', 'Rapid Attacks II'],
          },
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'vaal-guard',
            count: 4,
            supports: ['Brutality II', 'Fire Attunement', 'Heft', 'Muster'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Cold Attunement', 'Meat Shield II', 'Muster', 'Rage I'],
          },
        ],
        fitScore: 64.1951,
        spiritSpent: 298,
        bossDps: 4533.2781,
        packDps: 13528.5546,
        bossFirstFreezeSeconds: 44921.3046,
        packFirstFreezeSeconds: 22460.6523,
        durability: 16299.6667,
      },
    ],
  },
  {
    name: 'Attribute-limited Level 10 setup (Spirit 180, Support gems by level + Str/Dex/Int limits)',
    options: {
      objective: 'balanced',
      overrides: {
        effective_level: 10,
        spirit: 180,
        support_gems_by_level: { 1: 4, 2: 3, 3: 2 },
        attributes: { strength: 10, dexterity: 10, intelligence: 20 },
      },
    },
    expectedTop3: [
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 4,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
        ],
        fitScore: 73.6123,
        spiritSpent: 172,
        bossDps: 362.8006,
        packDps: 685.2901,
        bossFirstFreezeSeconds: 8.2414,
        packFirstFreezeSeconds: 2.1816,
        durability: 1876,
      },
      {
        allocations: [
          {
            group: 'arsonist',
            count: 1,
            supports: ['Elemental Armament II', 'Fire Attunement', 'Maim', 'Rapid Attacks I'],
          },
          {
            group: 'frost-mage',
            count: 3,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
        ],
        fitScore: 69.3461,
        spiritSpent: 171,
        bossDps: 327.7886,
        packDps: 661.2531,
        bossFirstFreezeSeconds: 10.3139,
        packFirstFreezeSeconds: 2.7301,
        durability: 1894,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 3,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'warrior',
            count: 2,
            supports: ['Brutality II', 'Lightning Attunement', 'Rage I', 'Rapid Attacks I'],
          },
        ],
        fitScore: 68.3502,
        spiritSpent: 173,
        bossDps: 338.9658,
        packDps: 596.656,
        bossFirstFreezeSeconds: 10.3139,
        packFirstFreezeSeconds: 2.7301,
        durability: 2965,
      },
    ],
  },
]

for (const scenario of GOLDEN_SCENARIOS) {
  test(`golden ranking guard: ${scenario.name}`, () => {
    const result = compareMinionOptions(createDefaultPlanningJournal(), research, scenario.options)
    assert.deepEqual(summarizeTop3(result), scenario.expectedTop3)
  })
}
