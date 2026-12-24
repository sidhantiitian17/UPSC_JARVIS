import { it, expect } from 'vitest'
import { bookletKeys, officialPicks } from './booklet-keys'
import { solutions } from './solutions'

it('restricts scoring to directly sourced Series A booklet sheets', () => {
  expect(Object.keys(officialPicks('gs25')).length).toBe(100)
  expect(Object.keys(officialPicks('cs25')).length).toBe(80)
  for (const id of ['gs24','cs24','gs26','cs26','PDF','gs25-B','PRE-2025-GS1-001']) {
    expect(Object.keys(officialPicks(id)).length).toBe(0)
  }
  expect(bookletKeys.gs24?.letters.split('X').length).toBe(4)
  for (const [book, key] of Object.entries(bookletKeys)) {
    expect(key?.letters.length).toBe(book.startsWith('gs') ? 100 : 80)
    expect(key?.series).toBe('A')
    expect(key?.sha256.length).toBe(64)
  }
})

it('pairs explanations with bilingual content and valid item numbers', () => {
  for (const [id, [en, hi]] of Object.entries(solutions)) {
    const [book, number] = id.split('-')
    expect(!!bookletKeys[book]?.letters[Number(number) - 1]).toBe(true)
    expect(en.length > 60 && /[अ-ह]/.test(hi)).toBe(true)
  }
})
