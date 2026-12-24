/** Fictional premises only; the view has no solution fields. */
type Fact = { name: string; tokens: number; status: 'open' | 'closed' }
type Verdict = { truth: boolean; evidence: readonly string[] }
type View = {
  premises: readonly string[]
  statements: readonly string[]
  choices: readonly number[]
}
type Receipt = {
  chosenCount: number
  correctCount: number
  verdicts: readonly Verdict[]
}
export type StatementRound = { view: View; check: (count: number) => Receipt }

const NAMES = ['Alder', 'Birch', 'Cedar', 'Dune', 'Elm', 'Fern', 'Grove', 'Hazel', 'Iris']

/** Seeded local generator, not a cryptographic or official item randomization scheme. */
function generator(seed: number): (limit: number) => number {
  let state = (seed ^ 0x9e3779b9) >>> 0
  return (limit) => {
    state = (state + 0x6d2b79f5) >>> 0
    let result = Math.imul(state ^ (state >>> 15), state | 1)
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61)
    return ((result ^ (result >>> 14)) >>> 0) % limit
  }
}

function premise(fact: Fact): string {
  return `Station ${fact.name} holds ${fact.tokens} sample tokens and is ${fact.status}.`
}

export function makeStatementRound(seed: number): StatementRound {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Round seed must be a nonnegative 32-bit integer.')
  }
  const next = generator(seed)
  const names = [...NAMES]
  const facts: Fact[] = []
  for (let i = 0; i < 3; i++) {
    facts.push({
      name: names.splice(next(names.length), 1)[0],
      tokens: 1 + next(30),
      status: next(2) === 0 ? 'open' : 'closed'
    })
  }
  const [a, b, c] = facts
  const exact = next(2) === 0 ? a.tokens : a.tokens + 1
  const more = next(2) === 0
  const status = next(2) === 0 ? 'open' : 'closed'
  const threshold = next(2) === 0 ? c.tokens : c.tokens + 1
  const statements = [
    {
      text: `Station ${a.name} holds exactly ${exact} sample tokens.`,
      truth: exact === a.tokens,
      evidence: [premise(a)]
    },
    {
      text: `Station ${a.name} holds ${more ? 'more' : 'fewer'} sample tokens than Station ${b.name}.`,
      truth: more ? a.tokens > b.tokens : a.tokens < b.tokens,
      evidence: [premise(a), premise(b)]
    },
    {
      text: `Station ${c.name} is ${status} and holds at least ${threshold} sample tokens.`,
      truth: c.status === status && c.tokens >= threshold,
      evidence: [premise(c)]
    }
  ]
  // Shuffle displayed claims, so claim position does not imply its kind.
  for (let i = statements.length - 1; i > 0; i--) {
    const j = next(i + 1)
    ;[statements[i], statements[j]] = [statements[j], statements[i]]
  }
  const verdicts = Object.freeze(
    statements.map(({ truth, evidence }) =>
      Object.freeze({ truth, evidence: Object.freeze(evidence) })
    )
  )
  const view = Object.freeze({
    premises: Object.freeze(facts.map(premise)),
    statements: Object.freeze(statements.map((s) => s.text)),
    choices: Object.freeze([0, 1, 2, 3])
  })
  let receipt: Receipt | null = null
  return {
    view,
    check(count: number): Receipt {
      if (!view.choices.includes(count)) throw new Error('Choose a listed count (0 to 3).')
      receipt ??= Object.freeze({
        chosenCount: count,
        correctCount: verdicts.filter((v) => v.truth).length,
        verdicts
      })
      return receipt
    }
  }
}
