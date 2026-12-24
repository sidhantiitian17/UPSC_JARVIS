import { it, expect } from 'vitest'
import { recover, infer, score, sampleSize, matches, sample, keyFor, paperKind } from './lab-model'

it('keeps filters on the same accepted path', () => {
  const paths = [
    ['History', 'Ancient', 'Coins'],
    ['Economy', 'Banking']
  ]
  expect(matches(paths, ['History', 'Banking', ''])).toBe(false)
  expect(matches(paths, ['', 'Ancient', 'Coins'])).toBe(true)
  expect(matches([], ['', '', ''])).toBe(true)
})
it('samples without replacement or mutation', () => {
  const rows = Array.from({ length: 50 }, (_, i) => i)
  expect(new Set(sample(rows)).size).toBe(15)
  expect(sample([1])).toEqual([1])
  expect(rows[0]).toBe(0)
})
it('uses owner-verified keys only', () => {
  const q = { status: 'verified', answer: 'B', answer_source: 'owner-verified' }
  expect(keyFor(q)).toBe('b')
  expect(keyFor({ ...q, status: 'parsed' })).toBe('')
  expect(keyFor({ ...q, answer: null })).toBe('')
  expect(keyFor({ ...q, answer_source: 'official-key' })).toBe('')
  expect(keyFor({ ...q, answer_source: 'none' })).toBe('')
})
it('separates papers', () => {
  expect(paperKind('gs-paper-1')).toBe('GS')
  expect(paperKind('gs-paper-2')).toBe('CSAT')
  expect(paperKind('csat')).toBe('CSAT')
})

it('keeps inferred subjects distinct by paper', () => {
  expect(infer('parliament', 'gs-paper-1')[0]).toBe('Polity')
  expect(infer('passage about parliament', 'csat')[0]).toBe('Comprehension')
  expect(infer('', 'csat')[0]).toBe('Unclassified')
})
it('caps custom mocks and separates skipped and unverified answers', () => {
  expect(sampleSize([1, 2], 100).length).toBe(2)
  expect(
    score({
      title: 'GS',
      at: 1,
      ids: ['1', '2', '3', '4'],
      picks: { '1': 'a', '2': 'b', '3': 'c' },
      keys: { '1': 'a', '2': 'c', '4': 'a' }
    })
  ).toEqual({ correct: 1, graded: 2, skipped: 1, unscored: 1 })
})

it('recovers only a single ordered set of four distinct OCR options', () => {
  const raw = 'Stem\n(a) One\n(b) Two\n(c) Three\n(d) Four'
  expect(recover(raw)?.options.length).toBe(4)
  expect(recover(raw + '\n(a) Extra')).toBe(null)
  expect(recover(raw.replace('Two', 'One'))).toBe(null)
})
