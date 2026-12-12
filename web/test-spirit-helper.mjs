import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateSpiritTotal } from './src/spirit-helper.ts'

test('calculateSpiritTotal defaults omitted slots to 0', () => {
  assert.deepEqual(calculateSpiritTotal(), {
    campaign: 0,
    sceptre: 0,
    amulet: 0,
    bodyArmour: 0,
    helmet: 0,
    beidatsWill: 0,
    other: 0,
    total: 0,
  })
})

test('calculateSpiritTotal sums all flat Spirit slots including Sceptre without artificial slot maxima', () => {
  const result = calculateSpiritTotal({
    campaign: 100,
    sceptre: 145,
    amulet: 55,
    bodyArmour: 70,
    helmet: 60,
    other: 42,
  })
  assert.equal(result.sceptre, 145)
  assert.equal(result.beidatsWill, 0)
  assert.equal(result.total, 472)

  const highValues = calculateSpiritTotal({
    campaign: 500,
    sceptre: 900,
    amulet: 200,
    bodyArmour: 200,
    helmet: 200,
    beidatsWillMaxLife: 10000,
    other: 500,
  })
  assert.equal(highValues.sceptre, 900)
  assert.equal(highValues.beidatsWill, 400)
  assert.equal(highValues.total, 2900)
})

test("calculateSpiritTotal computes Beidat's Will as floor(maxLife / 25)", () => {
  const cases = [
    [0, 0],
    [1, 0],
    [24, 0],
    [25, 1],
    [49, 1],
    [50, 2],
    [818, 32],
    [1000, 40],
    [2524, 100],
    [2525, 101],
  ]
  for (const [maxLife, expected] of cases) {
    const result = calculateSpiritTotal({ beidatsWillMaxLife: maxLife })
    assert.equal(result.beidatsWill, expected, `maxLife ${maxLife} should grant ${expected} Spirit`)
    assert.equal(result.total, expected)
  }
})

test("calculateSpiritTotal combines flat Sceptre Spirit, Beidat's Will, and other flat slots", () => {
  const result = calculateSpiritTotal({
    campaign: 100,
    sceptre: 145,
    amulet: 48,
    bodyArmour: 42,
    helmet: 60,
    beidatsWillMaxLife: 818,
    other: 15,
  })
  assert.deepEqual(result, {
    campaign: 100,
    sceptre: 145,
    amulet: 48,
    bodyArmour: 42,
    helmet: 60,
    beidatsWill: 32,
    other: 15,
    total: 442,
  })
})

test('calculateSpiritTotal keeps backward compatibility for legacy sceptreBase/sceptreIncreasedPercent when flat sceptre is omitted', () => {
  assert.equal(calculateSpiritTotal({ sceptreBase: 100, sceptreIncreasedPercent: 0 }).sceptre, 100)
  assert.equal(calculateSpiritTotal({ sceptreBase: 100, sceptreIncreasedPercent: 15 }).sceptre, 115)
  assert.equal(calculateSpiritTotal({ sceptreBase: 115, sceptreIncreasedPercent: 35 }).sceptre, 155)
  assert.equal(calculateSpiritTotal({ sceptreBase: 250, sceptreIncreasedPercent: 29.2 }).sceptre, 323)
  assert.equal(calculateSpiritTotal({ sceptreBase: 0, sceptreIncreasedPercent: 80 }).sceptre, 0)
  // Flat sceptre takes precedence when both new and legacy keys appear together.
  const combined = calculateSpiritTotal({
    campaign: 100,
    sceptre: 180,
    sceptreBase: 100,
    sceptreIncreasedPercent: 15,
    amulet: 40,
  })
  assert.equal(combined.sceptre, 180)
  assert.equal(combined.total, 320)
})

test('calculateSpiritTotal rejects negative, fractional integer, NaN, and non-finite values', () => {
  for (const field of ['campaign', 'sceptre', 'sceptreBase', 'amulet', 'bodyArmour', 'helmet', 'beidatsWillMaxLife', 'other']) {
    for (const bad of [-1, 1.5, NaN, Infinity, -Infinity]) {
      assert.throws(() => calculateSpiritTotal({ [field]: bad }), /must be a whole number 0 or greater/)
    }
  }
  for (const bad of [-0.1, -10, NaN, Infinity, -Infinity]) {
    assert.throws(() => calculateSpiritTotal({ sceptreIncreasedPercent: bad }), /must be a number 0 or greater/)
  }
})
