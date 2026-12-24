import { describe, expect, it } from 'vitest'
import { makeStatementRound } from './statement-count'

describe('original fictional premise-bound statement counter', () => {
  it('independently solves printed statements and evidence for 500 seeds', () => {
    const counts = new Set<number>()
    const unique = new Set<string>()
    for (let seed = 0; seed < 500; seed++) {
      const round = makeStatementRound(seed)
      const { premises, statements, choices } = round.view
      expect(round.view).toEqual(makeStatementRound(seed).view)
      expect(Object.keys(round.view).sort()).toEqual(['choices', 'premises', 'statements'])
      expect(choices).toEqual([0, 1, 2, 3])
      expect(premises.length).toBe(3)
      expect(statements.length).toBe(3)
      const facts = Object.fromEntries(
        premises.map((p) => {
          const m = /^Station (\w+) holds (\d+) sample tokens and is (open|closed)\.$/.exec(p)!
          return [m[1], { n: Number(m[2]), status: m[3], exact: p }]
        })
      )
      expect(Object.keys(facts).length).toBe(3)
      const expected = statements.map((s) => {
        const exact = /^Station (\w+) holds exactly (\d+) sample tokens\.$/.exec(s)
        if (exact)
          return {
            truth: facts[exact[1]].n === Number(exact[2]),
            evidence: [facts[exact[1]].exact]
          }
        const comparative =
          /^Station (\w+) holds (more|fewer) sample tokens than Station (\w+)\.$/.exec(s)
        if (comparative) {
          const left = facts[comparative[1]],
            right = facts[comparative[3]]
          return {
            truth: comparative[2] === 'more' ? left.n > right.n : left.n < right.n,
            evidence: [left.exact, right.exact]
          }
        }
        const conditional =
          /^Station (\w+) is (open|closed) and holds at least (\d+) sample tokens\.$/.exec(s)!
        const picked = facts[conditional[1]]
        return {
          truth: picked.status === conditional[2] && picked.n >= Number(conditional[3]),
          evidence: [picked.exact]
        }
      })
      const correct = expected.filter((x) => x.truth).length
      const receipt = round.check((correct + 1) % 4)
      counts.add(correct)
      unique.add(JSON.stringify(round.view))
      expect(receipt.correctCount).toBe(correct)
      expect(receipt.chosenCount).toBe((correct + 1) % 4)
      expect(receipt.verdicts).toEqual(expected)
      expect(round.check(correct)).toEqual(receipt) // immutable first receipt
    }
    expect(counts).toEqual(new Set([0, 1, 2, 3]))
    expect(unique.size).toBeGreaterThan(490)
  })

  it.each([-1, 4, 0.5, NaN, Infinity])(
    'refuses invalid count %s without recording a choice',
    (invalid) => {
      const round = makeStatementRound(3)
      expect(() => round.check(invalid)).toThrow(/count/i)
      expect(round.check(2).chosenCount).toBe(2)
    }
  )
})
