import { describe, expect, it } from 'vitest'
import { classifyWindow, type FocusAppRule } from './focus'

describe('classifyWindow self-window detection', () => {
  it('still ignores the JARVIS app window itself', () => {
    expect(classifyWindow({ app: 'UPSC JARVIS', title: 'Today' })).toBeNull()
    expect(classifyWindow({ app: 'electron', title: 'UPSC JARVIS' })).toBeNull()
  })

  it('classifies a browser page that merely mentions Jarvis in its title', () => {
    expect(classifyWindow({ app: 'Google Chrome', title: 'Jarvis AI assistant - YouTube' })).toBe(
      'distraction'
    )
    expect(classifyWindow({ app: 'Google Chrome', title: 'JARVIS app review - Instagram' })).toBe(
      'distraction'
    )
    expect(
      classifyWindow({ app: 'Firefox', title: 'Jarvis and UPSC preparation - Wikipedia' })
    ).toBe('study')
  })
})

describe('classifyWindow custom rules from stored settings', () => {
  it('ignores malformed rules instead of throwing or leaking a bogus category', () => {
    const malformed = [
      null,
      { app: 123, category: 'study' },
      { app: 'Steam', category: 'bogus' },
      { category: 'study' }
    ] as unknown as FocusAppRule[]
    expect(classifyWindow({ app: 'Steam' }, malformed)).toBe('distraction')
    expect(
      classifyWindow({ app: 'Steam' }, [...malformed, { app: 'Steam', category: 'neutral' }])
    ).toBe('neutral')
  })
})
