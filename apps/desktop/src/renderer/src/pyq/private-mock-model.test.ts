import { expect, it } from 'vitest'
import { parsePrivateMock, practiceScore, toCents } from './private-mock-model'

const item = {
  question: 'Which shape has three straight sides?',
  options: ['Circle', 'Square', 'Triangle', 'Hexagon'],
  answerIndex: 2
}
it('requires distinct questions, four distinct choices and explicit integer keys', () => {
  expect(parsePrivateMock(JSON.stringify([item]))).toEqual([item])
  for (const set of [
    [item, item],
    [{ ...item, answerIndex: '2' }],
    [{ ...item, options: ['A', 'a', 'B', 'C'] }],
    [{ ...item, answerIndex: 4 }],
    []
  ]) {
    expect(() => parsePrivateMock(JSON.stringify(set))).toThrow()
  }
})
it('preserves exact decimals and distinguishes correct, wrong and skipped', () => {
  expect(toCents('2.01')).toBe(201)
  expect(toCents('2e0')).toBeNull()
  expect(toCents('0.667')).toBeNull()
  expect(practiceScore([item, item, item], [2, 0, null], 200, 67)).toEqual({
    correct: 1,
    wrong: 1,
    skipped: 1,
    points: 133
  })
})
