import { expect, it } from 'vitest'
import { buildHomeStatePack, validHomePassage } from './home-state-pack-model'

it('builds balanced prompts without treating owner claim or local theme as evidence', () => {
  const pack = buildHomeStatePack({
    area: 'Imaginary district',
    theme: 'Water management',
    claim: 'Owner thinks supply varies.'
  })
  expect(pack).not.toBeNull()
  expect(pack?.sourceStatus).toBe('prompt-only')
  expect(pack?.questions).toHaveLength(5)
  expect(pack?.questions.some((q) => q.includes('contrary evidence'))).toBe(true)
  expect(JSON.stringify(pack?.questions)).not.toContain('Owner thinks supply varies.')
})
it('rejects missing, oversized, control-laden or apparent private identifiers', () => {
  for (const area of [
    '',
    'x'.repeat(81),
    'State\u0000',
    'name@example.invalid',
    'https://example.invalid',
    '1234567890'
  ]) {
    expect(buildHomeStatePack({ area, theme: 'Policy', claim: '' })).toBeNull()
  }
  expect(
    buildHomeStatePack({ area: 'बिहार', theme: 'जल प्रबंधन', claim: 'x'.repeat(361) })
  ).toBeNull()
  expect(buildHomeStatePack({ area: 'बिहार', theme: 'जल प्रबंधन', claim: '' })).not.toBeNull()
})
it('accepts only exact source identity and indexed paragraph bounds', () => {
  const chunk = { id: 7, page: 2, ordinal: 0, text: 'अंश', char_start: 1, char_end: 4 }
  const p = {
    document_id: 1,
    chunk_id: 7,
    page: 2,
    ordinal: 0,
    quote: 'अंश',
    char_start: 1,
    char_end: 4,
    source_digest: 'a'.repeat(64),
    book_sha256: 'b'.repeat(64)
  }
  expect(validHomePassage(p, 1, chunk)).toBe(true)
  expect(validHomePassage({ ...p, page: 3 }, 1, chunk)).toBe(false)
  expect(validHomePassage({ ...p, quote: 'अन्' }, 1, chunk)).toBe(false)
  expect(validHomePassage({ ...p, char_end: 50 }, 1, chunk)).toBe(false)
})
