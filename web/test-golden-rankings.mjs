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
            supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Minion Mastery'],
          },
        ],
        fitScore: 72.7771,
        spiritSpent: 92,
        bossDps: 183.7485,
        packDps: 356.4405,
        bossFirstFreezeSeconds: 6.1497,
        packFirstFreezeSeconds: 1.5851,
        durability: 541.5385,
      },
      {
        allocations: [
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Brutality II', 'Feeding Frenzy II', 'Heavy Swing', 'Minion Mastery'],
          },
        ],
        fitScore: 61.3317,
        spiritSpent: 94,
        bossDps: 137.0354,
        packDps: 362.2604,
        bossFirstFreezeSeconds: null,
        packFirstFreezeSeconds: null,
        durability: 1145.3846,
      },
      {
        allocations: [
          {
            group: 'arsonist',
            count: 1,
            supports: ['Elemental Penetration', 'Feeding Frenzy II', 'Fire Attunement', 'Minion Mastery'],
          },
          {
            group: 'frost-mage',
            count: 1,
            supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Minion Mastery'],
          },
        ],
        fitScore: 56.5551,
        spiritSpent: 90,
        bossDps: 128.8043,
        packDps: 289.0103,
        bossFirstFreezeSeconds: 12.2994,
        packFirstFreezeSeconds: 3.1702,
        durability: 551.5385,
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
            count: 4,
            supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Rapid Casting II'],
          },
        ],
        fitScore: 72.8562,
        spiritSpent: 172,
        bossDps: 610.6104,
        packDps: 1184.4792,
        bossFirstFreezeSeconds: 4.8967,
        packFirstFreezeSeconds: 1.2622,
        durability: 1443.0769,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 2,
            supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Muster'],
          },
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Brutality II', 'Heavy Swing', 'Minion Mastery', 'Muster'],
          },
        ],
        fitScore: 70.9474,
        spiritSpent: 179,
        bossDps: 527.4175,
        packDps: 1159.3818,
        bossFirstFreezeSeconds: 8.8296,
        packFirstFreezeSeconds: 2.2759,
        durability: 2697.5385,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 2,
            supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Rapid Casting II'],
          },
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement'],
          },
        ],
        fitScore: 67.0379,
        spiritSpent: 157,
        bossDps: 492.6888,
        packDps: 1122.0229,
        bossFirstFreezeSeconds: 8.9032,
        packFirstFreezeSeconds: 2.2948,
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
          // pos-h645 hides Powered Zealot from rankings until pos-5s5p.10.
        },
      },
    },
    expectedTop3: [
      {
        allocations: [
          {
            group: 'cleric',
            count: 1,
            supports: ['Elemental Army', 'Last Gasp', 'Meat Shield II', 'Minion Mastery'],
          },
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Elemental Penetration', 'Feeding Frenzy II', 'Minion Mastery', 'Muster'],
          },
          {
            group: 'vaal-guard',
            count: 7,
            supports: ['Brutality II', 'Feeding Frenzy II', 'Heft', 'Muster'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Cold Attunement', 'Meat Shield II', 'Minion Mastery', 'Muster'],
          },
        ],
        fitScore: 66.7587,
        spiritSpent: 300,
        bossDps: 9506.4752,
        packDps: 28457.8785,
        bossFirstFreezeSeconds: 51666.4974,
        packFirstFreezeSeconds: 25833.2487,
        durability: 20874.8718,
      },
      {
        allocations: [
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement', 'Rapid Casting II'],
          },
          {
            group: 'vaal-guard',
            count: 8,
            supports: ['Brutality II', 'Feeding Frenzy II', 'Heft', 'Muster'],
          },
        ],
        fitScore: 65.216,
        spiritSpent: 295,
        bossDps: 9485.81,
        packDps: 28457.43,
        bossFirstFreezeSeconds: null,
        packFirstFreezeSeconds: null,
        durability: 16337.6923,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 1,
            supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy II', 'Minion Mastery'],
          },
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Elemental Penetration', 'Feeding Frenzy II', 'Lightning Attunement', 'Minion Mastery'],
          },
          {
            group: 'vaal-guard',
            count: 7,
            supports: ['Brutality II', 'Feeding Frenzy II', 'Heft', 'Muster'],
          },
        ],
        fitScore: 63.9321,
        spiritSpent: 300,
        bossDps: 9472.2739,
        packDps: 27808.5806,
        bossFirstFreezeSeconds: 558.4373,
        packFirstFreezeSeconds: 143.5917,
        durability: 15615.3846,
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
            supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy I', 'Rapid Casting I'],
          },
        ],
        fitScore: 73.0103,
        spiritSpent: 172,
        bossDps: 563.4954,
        packDps: 1093.0842,
        bossFirstFreezeSeconds: 5.3062,
        packFirstFreezeSeconds: 1.3677,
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
            supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy I', 'Rapid Casting I'],
          },
        ],
        fitScore: 63.6844,
        spiritSpent: 171,
        bossDps: 460.5087,
        packDps: 933.4747,
        bossFirstFreezeSeconds: 7.0749,
        packFirstFreezeSeconds: 1.8236,
        durability: 1659.5,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 3,
            supports: ['Cold Attunement', 'Elemental Penetration', 'Feeding Frenzy I', 'Rapid Casting I'],
          },
          {
            group: 'warrior',
            count: 2,
            supports: ['Brutality II', 'Lightning Attunement', 'Meat Shield II', 'Rapid Attacks I'],
          },
        ],
        fitScore: 63.4551,
        spiritSpent: 173,
        bossDps: 439.1509,
        packDps: 836.3425,
        bossFirstFreezeSeconds: 7.0749,
        packFirstFreezeSeconds: 1.8236,
        durability: 3769.1667,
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
