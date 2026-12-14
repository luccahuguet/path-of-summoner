import assert from 'node:assert/strict'
import test from 'node:test'
import { comparisonCacheKey, defaultComparisonCacheSize, LruCache, stabilityCacheKey } from './src/comparison-cache.ts'

test('comparisonCacheKey normalizes defaults, undefined fields, nested key order, and input object identity', () => {
  const journalA = { character: { spirit: 100 } }
  const journalB = { character: { spirit: 100 } }
  const researchA = { id: 'a' }
  const researchB = { id: 'b' }

  const keyA = comparisonCacheKey(
    {
      metric: 'averageDps',
      case: 'default',
      includeSupportVariants: false,
      overrides: { spirit: 120, effective_level: 10, groups: { warrior: { effective_level: 10 }, hound: { summoned: true } } },
    },
    journalA,
    researchA,
  )
  const keyEquivalent = comparisonCacheKey(
    {
      overrides: { effective_level: 10, quality: undefined, groups: { hound: { summoned: true, base_spirit: undefined }, warrior: { effective_level: 10 } }, spirit: 120 },
      damageOverrides: { shock_uptime: undefined },
    },
    journalA,
    researchA,
  )
  assert.equal(keyA, keyEquivalent)

  assert.notEqual(
    comparisonCacheKey({ metric: 'singleTarget', overrides: { spirit: 120 } }, journalA, researchA),
    comparisonCacheKey({ metric: 'multipleMobs', overrides: { spirit: 120 } }, journalA, researchA),
  )
  assert.notEqual(
    comparisonCacheKey({ case: 'default', overrides: { spirit: 120 } }, journalA, researchA),
    comparisonCacheKey({ case: 'reducedUptime', overrides: { spirit: 120 } }, journalA, researchA),
  )
  assert.notEqual(
    comparisonCacheKey({ includeSupportVariants: false, overrides: { spirit: 120 } }, journalA, researchA),
    comparisonCacheKey({ includeSupportVariants: true, overrides: { spirit: 120 } }, journalA, researchA),
  )
  assert.equal(
    stabilityCacheKey({ includeSupportVariants: false, overrides: { spirit: 120 } }, journalA, researchA),
    stabilityCacheKey({ includeSupportVariants: true, overrides: { spirit: 120 } }, journalA, researchA),
    'stabilityCacheKey is independent of includeSupportVariants',
  )
  assert.notEqual(
    comparisonCacheKey({ damageOverrides: { shock_uptime: 0.25 } }, journalA, researchA),
    comparisonCacheKey({ damageOverrides: { shock_uptime: 0.5 } }, journalA, researchA),
  )
  assert.notEqual(
    comparisonCacheKey({ overrides: { spirit: 120 } }, journalA, researchA),
    comparisonCacheKey({ overrides: { spirit: 120 } }, journalB, researchA),
  )
  assert.notEqual(
    comparisonCacheKey({ overrides: { spirit: 120 } }, journalA, researchA),
    comparisonCacheKey({ overrides: { spirit: 120 } }, journalA, researchB),
  )
})

test('LruCache enforces bounded capacity, refreshes recency on get/set, and evicts least-recently-used entries', () => {
  assert.equal(defaultComparisonCacheSize, 16)
  assert.throws(() => new LruCache(0), RangeError)
  assert.throws(() => new LruCache(-1), RangeError)
  assert.throws(() => new LruCache(1.5), RangeError)

  const cache = new LruCache(3)
  cache.set('a', 1)
  cache.set('b', 2)
  cache.set('c', 3)
  assert.equal(cache.size, 3)

  // Reading 'a' makes 'b' the least-recently-used key.
  assert.equal(cache.get('a'), 1)
  cache.set('d', 4)
  assert.equal(cache.size, 3)
  assert.equal(cache.has('b'), false)
  assert.equal(cache.get('b'), undefined)
  assert.equal(cache.get('a'), 1)
  assert.equal(cache.get('c'), 3)
  assert.equal(cache.get('d'), 4)

  // Updating an existing key refreshes its recency without growing size.
  cache.set('a', 10)
  cache.set('e', 5)
  assert.equal(cache.size, 3)
  assert.equal(cache.has('c'), false)
  assert.equal(cache.get('a'), 10)
  assert.equal(cache.get('d'), 4)
  assert.equal(cache.get('e'), 5)

  cache.clear()
  assert.equal(cache.size, 0)
  assert.equal(cache.get('a'), undefined)

  // Default 16-entry bound evicts the 1st entry on the 17th unique key unless refreshed.
  const session = new LruCache()
  for (let i = 0; i < 16; i++) session.set(`k${i}`, i)
  assert.equal(session.get('k0'), 0)
  session.set('k16', 16)
  assert.equal(session.size, 16)
  assert.equal(session.has('k0'), true)
  assert.equal(session.has('k1'), false)
  assert.equal(session.get('k16'), 16)
})
