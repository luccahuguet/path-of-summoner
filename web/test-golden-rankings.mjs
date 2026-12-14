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
            group: 'frost-mage',
            count: 2,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Feeding Frenzy II', 'Rapid Casting II'],
          },
        ],
        fitScore: 70.1056,
        spiritSpent: 92,
        bossDps: 142.9974,
        packDps: 269.7786,
        bossFirstFreezeSeconds: 7.9022,
        packFirstFreezeSeconds: 2.0943,
        durability: 460,
      },
      {
        allocations: [
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Feeding Frenzy II', 'Lightning Attunement', 'Rapid Casting II'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Brutality II', 'Feeding Frenzy II', 'Heavy Swing', 'Rage I'],
          },
        ],
        fitScore: 66.5052,
        spiritSpent: 94,
        bossDps: 121.4094,
        packDps: 310.5984,
        bossFirstFreezeSeconds: null,
        packFirstFreezeSeconds: null,
        durability: 1077.6923,
      },
      {
        allocations: [
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Feeding Frenzy II', 'Lightning Attunement', 'Rapid Casting II'],
          },
        ],
        fitScore: 56.749,
        spiritSpent: 71,
        bossDps: 94.5945,
        packDps: 283.7835,
        bossFirstFreezeSeconds: null,
        packFirstFreezeSeconds: null,
        durability: 695.3846,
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
            supports: ['Cold Attunement', 'Feeding Frenzy II', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Feeding Frenzy II', 'Lightning Attunement', 'Muster'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Brutality II', 'Feeding Frenzy II', 'Heavy Swing', 'Rage I'],
          },
        ],
        fitScore: 73.8046,
        spiritSpent: 179,
        bossDps: 459.0177,
        packDps: 992.0637,
        bossFirstFreezeSeconds: 10.5114,
        packFirstFreezeSeconds: 2.7094,
        durability: 2410.7692,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 4,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Feeding Frenzy II', 'Rapid Casting II'],
          },
        ],
        fitScore: 69.8335,
        spiritSpent: 172,
        bossDps: 477.6408,
        packDps: 902.2104,
        bossFirstFreezeSeconds: 6.2599,
        packFirstFreezeSeconds: 1.657,
        durability: 1443.0769,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 2,
            supports: ['Cold Attunement', 'Feeding Frenzy II', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Feeding Frenzy II', 'Lightning Attunement', 'Rapid Casting II'],
          },
        ],
        fitScore: 66.354,
        spiritSpent: 157,
        bossDps: 399.7535,
        packDps: 915.1378,
        bossFirstFreezeSeconds: 11.1568,
        packFirstFreezeSeconds: 2.8757,
        durability: 1811.5385,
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
            supports: ['Cold Attunement', 'Feeding Frenzy II', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Feeding Frenzy II', 'Lightning Attunement', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'vaal-guard',
            count: 4,
            supports: ['Brutality II', 'Feeding Frenzy II', 'Heft', 'Muster'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Cold Attunement', 'Meat Shield II', 'Muster', 'Rage I'],
          },
        ],
        fitScore: 64.4938,
        spiritSpent: 298,
        bossDps: 6149.0402,
        packDps: 17790.9799,
        bossFirstFreezeSeconds: 572.8517,
        packFirstFreezeSeconds: 148.146,
        durability: 13342.4359,
      },
      {
        allocations: [
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Controlled Destruction', 'Feeding Frenzy II', 'Lightning Attunement', 'Rapid Casting II'],
          },
          {
            group: 'vaal-guard',
            count: 5,
            supports: ['Brutality II', 'Feeding Frenzy II', 'Heft', 'Muster'],
          },
        ],
        fitScore: 63.7988,
        spiritSpent: 289,
        bossDps: 6016.0684,
        packDps: 18048.2053,
        bossFirstFreezeSeconds: null,
        packFirstFreezeSeconds: null,
        durability: 10591.5385,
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
            supports: ['Cold Attunement', 'Feeding Frenzy II', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Feeding Frenzy II', 'Lightning Attunement', 'Muster', 'Rapid Casting II'],
          },
          {
            group: 'vaal-guard',
            count: 4,
            supports: ['Brutality II', 'Feeding Frenzy II', 'Heft', 'Muster'],
          },
        ],
        fitScore: 63.7856,
        spiritSpent: 298,
        bossDps: 6113.4003,
        packDps: 17755.34,
        bossFirstFreezeSeconds: 580.2512,
        packFirstFreezeSeconds: 149.1296,
        durability: 11889.1026,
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
            supports: ['Cold Attunement', 'Controlled Destruction', 'Feeding Frenzy I', 'Rapid Casting I'],
          },
        ],
        fitScore: 73.0103,
        spiritSpent: 172,
        bossDps: 440.7858,
        packDps: 832.5954,
        bossFirstFreezeSeconds: 6.7833,
        packFirstFreezeSeconds: 1.7956,
        durability: 1563.3333,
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
            supports: ['Cold Attunement', 'Feeding Frenzy I', 'Muster', 'Rapid Casting I'],
          },
        ],
        fitScore: 67.0526,
        spiritSpent: 171,
        bossDps: 375.1392,
        packDps: 767.8724,
        bossFirstFreezeSeconds: 8.8658,
        packFirstFreezeSeconds: 2.2852,
        durability: 1659.5,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 3,
            supports: ['Cold Attunement', 'Feeding Frenzy I', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'warrior',
            count: 2,
            supports: ['Brutality II', 'Lightning Attunement', 'Rage I', 'Rapid Attacks I'],
          },
        ],
        fitScore: 66.5978,
        spiritSpent: 173,
        bossDps: 386.3164,
        packDps: 703.2753,
        bossFirstFreezeSeconds: 8.8658,
        packFirstFreezeSeconds: 2.2852,
        durability: 2730.5,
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
