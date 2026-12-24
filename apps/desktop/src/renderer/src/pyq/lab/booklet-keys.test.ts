import { expect, it } from 'vitest'
import manifest from '../booklet-manifest.json'
import { bookletKeys, officialPicks } from './booklet-keys'
import { solutions } from './solutions'

it('scores only the two official 2025 Series A sheets', () => {
  expect(Object.keys(bookletKeys)).toEqual(['gs25', 'cs25'])
  expect(Object.keys(officialPicks('gs25'))).toHaveLength(100)
  expect(Object.keys(officialPicks('cs25'))).toHaveLength(80)
  for (const id of ['gs24', 'cs24', 'gs26', 'cs26', 'PDF', 'gs25-B', 'PRE-2025-GS1-001'])
    expect(officialPicks(id)).toEqual({})
  for (const key of Object.values(bookletKeys)) {
    expect(key?.url).toMatch(/^https:\/\/www\.upsc\.gov\.in\/uploads\//)
    expect(key?.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(key?.letters).toMatch(/^[ABCD]+$/)
  }
})

// Spot values read from the official page, independent of the stored string.
it('keeps the item order of the official page', () => {
  const gs = officialPicks('gs25')
  expect([1, 15, 16, 45, 60, 76, 90, 91, 100].map((n) => gs[`gs25-${n}`]).join('')).toBe(
    'bbcbbbadb'
  )
  const cs = officialPicks('cs25')
  expect([1, 20, 21, 40, 41, 60, 61, 80].map((n) => cs[`cs25-${n}`]).join('')).toBe('ccabbcac')
})

it('binds bilingual working to a real item of a listed booklet', () => {
  const books = new Set(manifest.map((entry) => entry.id))
  expect(Object.keys(solutions)).toHaveLength(39)
  for (const [id, [en, hi]] of Object.entries(solutions)) {
    const [book, number] = id.split('-')
    expect(books.has(book)).toBe(true)
    expect(Number(number)).toBeGreaterThan(0)
    expect(Number(number)).toBeLessThanOrEqual(book.startsWith('gs') ? 100 : 80)
    expect(en.length > 60 && /[अ-ह]/.test(hi)).toBe(true)
  }
})
