import { it, expect } from 'vitest'
import {
  recover,
  infer,
  score,
  sampleSize,
  matches,
  sample,
  keyFor,
  paperKind,
  mockResult,
  cleanPaperText
} from './lab-model'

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

it('marks a full mock with negative marking and the CSAT qualifying line', () => {
  const ids = Array.from({ length: 100 }, (_, i) => `gs25-${i + 1}`)
  const keys = Object.fromEntries(ids.map((id) => [id, 'a' as const]))
  const attempt = {
    title: 'UPSC 2025 GS I',
    at: 1,
    ids,
    picks: { 'gs25-1': 'a' as const, 'gs25-2': 'b' as const },
    keys,
    mock: { paper: 'gs' as const, penalty: 1 / 3, seconds: 60 }
  }
  expect(mockResult(attempt)).toEqual({
    correct: 1,
    wrong: 1,
    blank: 98,
    seconds: 60,
    marks: 1.33,
    max: 200,
    qualifying: null
  })
  const csat = { ...attempt, mock: { paper: 'csat' as const, penalty: 0, seconds: 60 } }
  expect(mockResult({ ...csat, ids: ids.slice(0, 80) })).toMatchObject({
    marks: 2.5,
    max: 200,
    qualifying: 66
  })
  expect(mockResult({ ...attempt, keys: {} })).toMatchObject({ marks: null, max: null })
  expect(mockResult({ ...attempt, mock: undefined })).toBeNull()
})

it('prints imported OCR text as readable paper text without inventing wording', () => {
  const stem =
    'Which of the following statements is/are\ncorrect?\n1. <A Bill pending in the Lok Sabha\nlapses on its prorogation.\n2. A Bill pending in the Rajya Sabha shall\nnot lapse.'
  expect(cleanPaperText(stem)).toBe(
    'Which of the following statements is/are correct?\n1. A Bill pending in the Lok Sabha lapses on its prorogation.\n2. A Bill pending in the Rajya Sabha shall not lapse.'
  )
  expect(cleanPaperText('The term ‘Intended Nationally Deter-\nmined Contributions’ is seen')).toBe(
    'The term ‘Intended Nationally Determined Contributions’ is seen'
  )
  expect(cleanPaperText('Both 1 and 2 .')).toBe('Both 1 and 2.')
  expect(cleanPaperText('capital contributed by the member . countries in the establishment')).toBe(
    'capital contributed by the member countries in the establishment'
  )
  // Paragraph breaks and real punctuation survive.
  expect(cleanPaperText('First para.\n\nSecond para, e.g. this one.')).toBe(
    'First para.\n\nSecond para, e.g. this one.'
  )
})
