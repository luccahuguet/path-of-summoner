// Reviewed golden ranking snapshot guard for pos-rqoc automated game-data updates.
// Pins the exact top-3 lineups (army composition, support loadouts, Fit score to 4 decimals,
// Spirit spent, Boss DPS, Pack DPS, Boss/Pack first-Freeze seconds, and Durability) across
// 4 representative setups against the live calculator engine on Content Update 1.0.0 data.
// Any future game-data refresh that shifts rankings or balance numbers will surface here
// immediately so the diff can be reviewed before updating this baseline.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { compareMinionOptions } from './src/minion-comparison.ts'
import { createDefaultPlanningJournal } from './src/minion-planning.ts'

const research = parse(readFileSync(new URL('../data/minions.yml', import.meta.url), 'utf8'))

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
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Brutality I', 'Heavy Swing', 'Heft', 'Rage I'],
          },
        ],
        fitScore: 69.1615,
        spiritSpent: 94,
        bossDps: 98.7468,
        packDps: 251.8497,
        bossFirstFreezeSeconds: null,
        packFirstFreezeSeconds: null,
        durability: 1401,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 2,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
        ],
        fitScore: 66.5383,
        spiritSpent: 92,
        bossDps: 108.6162,
        packDps: 204.9152,
        bossFirstFreezeSeconds: 10.4036,
        packFirstFreezeSeconds: 2.7572,
        durability: 598,
      },
      {
        allocations: [
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting I'],
          },
        ],
        fitScore: 55.0969,
        spiritSpent: 71,
        bossDps: 71.8509,
        packDps: 215.5528,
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
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'lightning-wraith',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Brutality I', 'Heavy Swing', 'Muster', 'Rage I'],
          },
        ],
        fitScore: 72.5074,
        spiritSpent: 179,
        bossDps: 373.4184,
        packDps: 800.3397,
        bossFirstFreezeSeconds: 13.2507,
        packFirstFreezeSeconds: 3.5075,
        durability: 3134,
      },
      {
        allocations: [
          {
            group: 'frost-mage',
            count: 4,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
        ],
        fitScore: 67.4895,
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
            supports: ['Elemental Armament II', 'Fire Attunement', 'Muster', 'Rapid Attacks I'],
          },
          {
            group: 'frost-mage',
            count: 3,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
        ],
        fitScore: 64.6811,
        spiritSpent: 171,
        bossDps: 333.1346,
        packDps: 677.2911,
        bossFirstFreezeSeconds: 10.3139,
        packFirstFreezeSeconds: 2.7301,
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
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'vaal-guard',
            count: 4,
            supports: ['Brutality I', 'Fire Attunement', 'Heft', 'Muster'],
          },
          {
            group: 'warrior',
            count: 1,
            supports: ['Cold Attunement', 'Meat Shield I', 'Muster', 'Rage I'],
          },
        ],
        fitScore: 65.9243,
        spiritSpent: 298,
        bossDps: 4585.4405,
        packDps: 13192.317,
        bossFirstFreezeSeconds: 681.8545,
        packFirstFreezeSeconds: 181.4444,
        durability: 15968.7692,
      },
      {
        allocations: [
          {
            group: 'cleric',
            count: 1,
            supports: ['Magnified Area I', 'Meat Shield I', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'frost-mage',
            count: 1,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'vaal-guard',
            count: 4,
            supports: ['Brutality I', 'Fire Attunement', 'Heft', 'Muster'],
          },
        ],
        fitScore: 65.1329,
        spiritSpent: 298,
        bossDps: 4546.5611,
        packDps: 13153.4377,
        bossFirstFreezeSeconds: 693.886,
        packFirstFreezeSeconds: 183.1344,
        durability: 14627.2308,
      },
      {
        allocations: [
          {
            group: 'storm-mage',
            count: 1,
            supports: ['Controlled Destruction', 'Lightning Attunement', 'Muster', 'Rapid Casting I'],
          },
          {
            group: 'vaal-guard',
            count: 5,
            supports: ['Brutality I', 'Fire Attunement', 'Heft', 'Muster'],
          },
        ],
        fitScore: 64.6346,
        spiritSpent: 289,
        bossDps: 4413.155,
        packDps: 13239.4651,
        bossFirstFreezeSeconds: null,
        packFirstFreezeSeconds: null,
        durability: 13769,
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
        fitScore: 73.9134,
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
            supports: ['Elemental Armament II', 'Fire Attunement', 'Pierce I', 'Rapid Attacks I'],
          },
          {
            group: 'frost-mage',
            count: 3,
            supports: ['Cold Attunement', 'Controlled Destruction', 'Muster', 'Rapid Casting I'],
          },
        ],
        fitScore: 69.65,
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
            supports: ['Brutality I', 'Lightning Attunement', 'Rage I', 'Rapid Attacks I'],
          },
        ],
        fitScore: 68.5601,
        spiritSpent: 173,
        bossDps: 336.6437,
        packDps: 594.3339,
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
