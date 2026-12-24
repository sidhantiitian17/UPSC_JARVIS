import { describe, expect, it } from 'vitest'
import { candidate, rank, parseFeed } from './feed'
const a = 'abcdefghijk'
const b = 'ABCDEFGHIJK'
const topics = new Set(['topic', 'other'])

describe('local study lecture feed', () => {
  it('canonicalizes and rejects unsafe or unknown candidates', () => {
    expect(candidate(`https://youtube.com/watch?v=${a}&t=7`, 'Lecture', 'topic', topics)).toEqual({
      id: a,
      title: 'Lecture',
      topic: 'topic'
    })
    for (const url of [
      `http://youtube.com/watch?v=${a}`,
      `https://youtube.com.evil.test/watch?v=${a}`,
      `https://youtube.com@evil.test/watch?v=${a}`,
      `https://youtube.com:444/watch?v=${a}`,
      `https://youtube.com/shorts/${a}`,
      `https://youtube.com/watch?v=${a}&v=${b}`,
      `https://user@youtube.com/watch?v=${a}`,
      'https://youtube.com/watch?v=short'
    ])
      expect(candidate(url, 'Lecture', 'topic', topics)).toBeNull()
    expect(candidate(`https://youtube.com/watch?v=${a}`, 'Lecture', 'unknown', topics)).toBeNull()
  })
  it('sanitizes persisted shape and ranks only saved IDs using available evidence', () => {
    const records = parseFeed(
      JSON.stringify([
        { id: a, title: 'A', topic: 'topic' },
        { id: b, title: 'B', topic: 'other' },
        { id: a, title: 'Duplicate', topic: 'topic' },
        { id: '<script>', title: 'bad', topic: 'topic' }
      ])
    )
    expect(records.map((r) => r.id)).toEqual([a, b])
    expect(
      rank(records, {
        current: 'other',
        due: new Set(['topic']),
        coverage: new Map([['other', 30]])
      }).map((r) => r.record.id)
    ).toEqual([b, a])
    expect(rank(records, { current: '', due: new Set(), coverage: new Map() })[0].reasons).toEqual([
      'Owner-saved lecture'
    ])
    expect(parseFeed('bad')).toEqual([])
  })
})
