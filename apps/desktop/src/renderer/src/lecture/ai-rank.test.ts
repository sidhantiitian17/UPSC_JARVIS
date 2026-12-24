import { describe, expect, it } from 'vitest'
import { promptFor, parseOrdering } from './ai-rank'
const records = [
  {
    record: { id: 'abcdefghijk', title: 'First', topic: 'history' },
    reasons: ['Current study topic']
  },
  { record: { id: 'ABCDEFGHIJK', title: 'Second', topic: 'economy' }, reasons: ['Due revision'] }
]
describe('bounded lecture AI sorting', () => {
  it('previews only a bounded no-URL candidate list and accepts the exact aliases only', () => {
    const payload = promptFor(records)
    expect(payload.prompt.length).toBeLessThanOrEqual(500)
    expect(payload.prompt).toContain('First')
    expect(payload.prompt).not.toContain('abcdefghijk')
    expect(parseOrdering('["L2","L1"]', payload.ids)).toEqual(['ABCDEFGHIJK', 'abcdefghijk'])
    for (const invalid of [
      '["L1","L1"]',
      '["L1","L3"]',
      '["L1"]',
      '{}',
      'https://youtube.com/watch?v=ABCDEFGHIJK',
      '[]'
    ])
      expect(parseOrdering(invalid, payload.ids)).toBeNull()
  })
  it('excludes oversized candidates, respects maximum prompt length and does not send ids', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      record: { id: `ID${i}`, title: 'x'.repeat(180), topic: 'y'.repeat(200) },
      reasons: ['long reason']
    }))
    const payload = promptFor(many)
    expect(payload.prompt.length).toBeLessThanOrEqual(500)
    expect(payload.ids.length).toBeLessThan(many.length)
    expect(payload.prompt).not.toContain('ID0')
  })
})
