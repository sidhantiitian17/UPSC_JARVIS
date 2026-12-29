import { describe, expect, it } from 'vitest'
import { duration, pauseSummary } from './quality-text'

describe('quality text', () => {
  it('never shows a negative or non-finite duration', () => {
    expect(duration(-30)).toBe('0 s')
    expect(duration(Number.NaN)).toBe('0 s')
    expect(duration(Number.POSITIVE_INFINITY)).toBe('0 s')
    expect(duration(90)).toBe('2 min')
  })

  it('does not hide recorded pause time behind a zero count', () => {
    expect(
      pauseSummary({ user_count: 0, user_seconds: 90, idle_count: 0, idle_seconds: 0 })
    ).toContain('2 min')
    expect(pauseSummary({ user_count: 0, user_seconds: 0, idle_count: 0, idle_seconds: 0 })).toBe(
      'No pauses'
    )
  })
})
