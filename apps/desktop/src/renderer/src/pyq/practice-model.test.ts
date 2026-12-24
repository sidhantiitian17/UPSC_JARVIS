import { it, expect } from 'vitest'
import { matches, sample, keyFor, paperKind } from './practice-model'

it('keeps filters on the same accepted path', () => {
  const paths = [['History', 'Ancient', 'Coins'], ['Economy', 'Banking']]
  expect(matches(paths, ['History', 'Banking', ''])).toBe(false)
  expect(matches(paths, ['', 'Ancient', 'Coins'])).toBe(true)
  expect(matches([], ['', '', ''])).toBe(true)
})
it('samples without replacement or mutation', () => {
  const rows = Array.from({length: 50}, (_, i) => i)
  expect(new Set(sample(rows)).size).toBe(15)
  expect(sample([1])).toEqual([1])
  expect(rows[0]).toBe(0)
})
it('uses verified keys only', () => {
  expect(keyFor({status:'parsed', answer:'a'})).toBe('')
  expect(keyFor({status:'verified', answer:null})).toBe('')
  expect(keyFor({status:'verified', answer:'B'})).toBe('b')
})
it('separates papers', () => {
  expect(paperKind('gs-paper-1')).toBe('GS')
  expect(paperKind('gs-paper-2')).toBe('CSAT')
  expect(paperKind('csat')).toBe('CSAT')
})
