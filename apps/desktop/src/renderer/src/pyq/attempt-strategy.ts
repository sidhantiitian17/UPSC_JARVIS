/** Pure arithmetic: user-supplied hypothetical counts and reward/deduction. */
export type Scenario = { correct: string; wrong: string; skipped: string }
export type StrategyResult = {
  total: number
  aPoints: string
  bPoints: string
  difference: string
  aAttempted: number
  bAttempted: number
}
type Rational = { numerator: bigint; denominator: bigint }

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a
  while (b !== 0n) [a, b] = [b, a % b]
  return a
}

function reduce(numerator: bigint, denominator: bigint): Rational {
  const divisor = gcd(numerator, denominator)
  return { numerator: numerator / divisor, denominator: denominator / divisor }
}

function parsePoints(value: string, label: string, allowZero: boolean): Rational {
  const raw = value.trim()
  let numerator: bigint
  let denominator: bigint
  const fraction = /^(\d{1,4})\/(\d{1,4})$/.exec(raw)
  const decimal = /^(\d{1,4})(?:\.(\d{1,3}))?$/.exec(raw)
  if (fraction) {
    numerator = BigInt(fraction[1])
    denominator = BigInt(fraction[2])
  } else if (decimal) {
    const places = decimal[2] ?? ''
    denominator = 10n ** BigInt(places.length)
    numerator = BigInt(decimal[1]) * denominator + BigInt(places || '0')
  } else {
    throw new Error(`${label} must be a nonnegative decimal (up to 3 places) or fraction.`)
  }
  if (denominator === 0n || (!allowZero && numerator === 0n) || numerator > 1000n * denominator) {
    throw new Error(
      `${label} must be ${allowZero ? 'from 0' : 'greater than 0'} to 1000, with a nonzero denominator.`
    )
  }
  return reduce(numerator, denominator)
}

function parseCount(value: string, label: string): number {
  if (!/^\d{1,4}$/.test(value.trim()) || Number(value) > 1000) {
    throw new Error(`${label} must be a whole number from 0 to 1000.`)
  }
  return Number(value)
}

function counts(
  scenario: Scenario,
  label: string
): { correct: number; wrong: number; skipped: number; total: number } {
  const correct = parseCount(scenario.correct, `${label} correct`)
  const wrong = parseCount(scenario.wrong, `${label} wrong`)
  const skipped = parseCount(scenario.skipped, `${label} skipped`)
  const total = correct + wrong + skipped
  if (total < 1 || total > 1000) throw new Error(`${label} total must be from 1 to 1000.`)
  return { correct, wrong, skipped, total }
}

function subtract(a: Rational, b: Rational): Rational {
  return reduce(
    a.numerator * b.denominator - b.numerator * a.denominator,
    a.denominator * b.denominator
  )
}

function format(value: Rational): string {
  return value.denominator === 1n
    ? String(value.numerator)
    : `${value.numerator}/${value.denominator}`
}

export function compareScenario(
  reward: string,
  deduction: string,
  a: Scenario,
  b: Scenario
): StrategyResult {
  const positive = parsePoints(reward, 'Correct points', false)
  const negative = parsePoints(deduction, 'Wrong deduction', true)
  const left = counts(a, 'Scenario A')
  const right = counts(b, 'Scenario B')
  if (left.total !== right.total)
    throw new Error('Both scenarios must have the same total questions.')
  const score = (scenario: typeof left): Rational =>
    subtract(
      {
        numerator: BigInt(scenario.correct) * positive.numerator,
        denominator: positive.denominator
      },
      { numerator: BigInt(scenario.wrong) * negative.numerator, denominator: negative.denominator }
    )
  const aPoints = score(left)
  const bPoints = score(right)
  return {
    total: left.total,
    aPoints: format(aPoints),
    bPoints: format(bPoints),
    difference: format(subtract(bPoints, aPoints)),
    aAttempted: left.correct + left.wrong,
    bAttempted: right.correct + right.wrong
  }
}

export type ExpectedScenario = { attempted: string; accuracy: string }

function expectedInput(
  scenario: ExpectedScenario,
  total: number,
  label: string
): {
  attempted: number
  probability: Rational
} {
  const attempted = parseCount(scenario.attempted, `${label} attempted`)
  if (attempted > total) throw new Error(`${label} attempted cannot exceed the paper total.`)
  if (!/^\d{1,3}(?:\.\d{1,3})?$/.test(scenario.accuracy.trim())) {
    throw new Error(
      `${label} accuracy assumption must be a percentage from 0 to 100, up to three decimal places.`
    )
  }
  const percent = parsePoints(scenario.accuracy, `${label} accuracy assumption`, true)
  if (percent.numerator > 100n * percent.denominator) {
    throw new Error(`${label} accuracy assumption must be from 0 to 100 percent.`)
  }
  return { attempted, probability: reduce(percent.numerator, percent.denominator * 100n) }
}

export function compareExpected(
  reward: string,
  deduction: string,
  paperTotal: string,
  a: ExpectedScenario,
  b: ExpectedScenario
): StrategyResult {
  const positive = parsePoints(reward, 'Correct points', false)
  const negative = parsePoints(deduction, 'Wrong deduction', true)
  const total = parseCount(paperTotal, 'Paper total')
  if (total === 0) throw new Error('Paper total must be from 1 to 1000.')
  const left = expectedInput(a, total, 'Scenario A')
  const right = expectedInput(b, total, 'Scenario B')
  const score = ({ attempted, probability }: typeof left): Rational =>
    subtract(
      {
        numerator: BigInt(attempted) * probability.numerator * positive.numerator,
        denominator: probability.denominator * positive.denominator
      },
      {
        numerator:
          BigInt(attempted) *
          (probability.denominator - probability.numerator) *
          negative.numerator,
        denominator: probability.denominator * negative.denominator
      }
    )
  const aPoints = score(left)
  const bPoints = score(right)
  return {
    total,
    aPoints: format(aPoints),
    bPoints: format(bPoints),
    difference: format(subtract(bPoints, aPoints)),
    aAttempted: left.attempted,
    bAttempted: right.attempted
  }
}
