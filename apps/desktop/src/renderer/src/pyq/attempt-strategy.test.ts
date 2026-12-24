import { describe, expect, it } from 'vitest'
import { compareExpected, compareScenario } from './attempt-strategy'

const a = { correct: '60', wrong: '20', skipped: '20' }
const b = { correct: '63', wrong: '27', skipped: '10' }

describe('explicit hypothetical score comparison', () => {
  it('uses exact thirds, total 100 and an exact difference', () => {
    expect(compareScenario('2', '2/3', a, b)).toEqual({
      total: 100,
      aPoints: '320/3',
      bPoints: '108',
      difference: '4/3',
      aAttempted: 80,
      bAttempted: 90
    })
  })
  it('handles exact decimals, negative totals, ties, and all skips', () => {
    expect(
      compareScenario(
        '1.25',
        '0.5',
        { correct: '0', wrong: '4', skipped: '0' },
        { correct: '0', wrong: '0', skipped: '4' }
      ).difference
    ).toBe('2')
    expect(compareScenario('2/3', '0', a, a).difference).toBe('0')
    expect(
      compareScenario(
        '0.125',
        '0',
        { correct: '1', wrong: '0', skipped: '0' },
        { correct: '0', wrong: '0', skipped: '1' }
      ).aPoints
    ).toBe('1/8')
  })
  it.each(['', '-1', '1e3', '1/0', 'Infinity', '1001', '1.0001'])(
    'refuses invalid reward %s',
    (value) => {
      expect(() => compareScenario(value, '2/3', a, b)).toThrow()
    }
  )
  it('refuses zero reward, invalid count, unequal total, and empty test', () => {
    expect(() => compareScenario('0', '0', a, b)).toThrow()
    expect(() => compareScenario('2', '-1', a, b)).toThrow()
    expect(() => compareScenario('2', '0', { ...a, correct: '4.5' }, b)).toThrow()
    expect(() => compareScenario('2', '0', { ...a, skipped: '10' }, b)).toThrow(/same total/i)
    expect(() =>
      compareScenario(
        '2',
        '0',
        { correct: '0', wrong: '0', skipped: '0' },
        { correct: '0', wrong: '0', skipped: '0' }
      )
    ).toThrow()
  })
})

it('checks exact comparison independently across 500 hypothetical papers', () => {
  function cross(value: string): [bigint, bigint] {
    const [n, d = '1'] = value.split('/')
    return [BigInt(n), BigInt(d)]
  }
  for (let i = 0; i < 500; i++) {
    const left = {
      correct: String(i % 61),
      wrong: String(i % 31),
      skipped: String(100 - (i % 61) - (i % 31))
    }
    const right = {
      correct: String(i % 43),
      wrong: String(i % 57),
      skipped: String(100 - (i % 43) - (i % 57))
    }
    const result = compareScenario('1.25', '2/3', left, right)
    // Common denominator 12 -- independent oracle, not reduction from implementation.
    const work = ({ correct, wrong }: typeof left): bigint =>
      15n * BigInt(correct) - 8n * BigInt(wrong)
    const [an, ad] = cross(result.aPoints)
    const [bn, bd] = cross(result.bPoints)
    const [dn, dd] = cross(result.difference)
    expect(an * 12n).toBe(work(left) * ad)
    expect(bn * 12n).toBe(work(right) * bd)
    expect(dn * 12n).toBe((work(right) - work(left)) * dd)
  }
})

it('accepts exact bounds and refuses overflow-like inputs', () => {
  const all = { correct: '1000', wrong: '0', skipped: '0' }
  const wrong = { correct: '0', wrong: '1000', skipped: '0' }
  expect(compareScenario('1000', '1000', all, wrong).difference).toBe('-2000000')
  expect(() => compareScenario('1', '1/0', all, wrong)).toThrow()
  expect(() => compareScenario('1', '0', { ...all, skipped: '1' }, wrong)).toThrow()
  expect(() => compareScenario('1', '0', { ...all, correct: '99999999999999' }, wrong)).toThrow()
  expect(() => compareScenario('1', '0', { ...all, wrong: '-1' }, wrong)).toThrow()
})

describe('expected value with explicit accuracy assumptions', () => {
  const a = { attempted: '80', accuracy: '75' }
  const b = { attempted: '90', accuracy: '73.333' }
  it('computes exact expected points and difference from an explicitly shared paper count', () => {
    expect(compareExpected('2', '2/3', '100', a, b)).toEqual({
      total: 100,
      aPoints: '320/3',
      bPoints: '144999/1250',
      difference: '34997/3750',
      aAttempted: 80,
      bAttempted: 90
    })
  })
  it('handles zero accuracy, full accuracy, no attempts, and zero deduction', () => {
    expect(
      compareExpected(
        '2',
        '2/3',
        '100',
        { attempted: '100', accuracy: '0' },
        { attempted: '100', accuracy: '100' }
      ).difference
    ).toBe('800/3')
    expect(
      compareExpected(
        '1.25',
        '0',
        '100',
        { attempted: '0', accuracy: '100' },
        { attempted: '1', accuracy: '12.5' }
      ).difference
    ).toBe('5/32')
  })
  it.each(['', '-1', '100.001', '1/2', '1e2', 'Infinity', '42.1234'])(
    'refuses invalid accuracy %s',
    (accuracy) => {
      expect(() => compareExpected('2', '2/3', '100', { ...a, accuracy }, b)).toThrow(
        /accuracy assumption/i
      )
    }
  )
  it('refuses attempted beyond total and invalid shared count or marking', () => {
    expect(() => compareExpected('2', '2/3', '79', a, b)).toThrow(/total/i)
    expect(() => compareExpected('2', '2/3', '0', a, b)).toThrow()
    expect(() => compareExpected('2', '2/3', '', a, b)).toThrow()
    expect(() => compareExpected('2', '2/3', '1001', a, b)).toThrow()
    expect(() => compareExpected('2', '2/3', '100', { ...a, attempted: '1.5' }, b)).toThrow()
    expect(() => compareExpected('2', '1/0', '100', a, b)).toThrow()
  })
})

it('cross-checks expected-value exact fractions against 500 independent fixed-denominator cases', () => {
  function cross(value: string): [bigint, bigint] {
    const [n, d = '1'] = value.split('/')
    return [BigInt(n), BigInt(d)]
  }
  for (let i = 0; i < 500; i++) {
    const aAttempts = i % 101
    const bAttempts = (i * 17) % 101
    const aBasis = (i * 19) % 1001
    const bBasis = (i * 37) % 1001
    const percentString = (basis: number): string => `${Math.floor(basis / 10)}.${basis % 10}`
    const output = compareExpected(
      '1.25',
      '2/3',
      '100',
      { attempted: String(aAttempts), accuracy: percentString(aBasis) },
      { attempted: String(bAttempts), accuracy: percentString(bBasis) }
    )
    // Exact p = basis/1000. Common denominator is 12000.
    const work = (attempts: number, basis: number): bigint =>
      BigInt(attempts) * (15n * BigInt(basis) - 8n * BigInt(1000 - basis))
    const [an, ad] = cross(output.aPoints)
    const [bn, bd] = cross(output.bPoints)
    const [dn, dd] = cross(output.difference)
    expect(an * 12000n).toBe(work(aAttempts, aBasis) * ad)
    expect(bn * 12000n).toBe(work(bAttempts, bBasis) * bd)
    expect(dn * 12000n).toBe((work(bAttempts, bBasis) - work(aAttempts, aBasis)) * dd)
  }
})
