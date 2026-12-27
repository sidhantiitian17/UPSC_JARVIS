import { describe, expect, it } from 'vitest'
import { createQuoteBank, type QuoteEntry } from './quotes'

const entry = (id: string): QuoteEntry => ({
  id,
  text: 'hello world',
  author: 'A',
  sourceTitle: 'S',
  citation: 'C',
  publicDomainBasis: 'PD',
  sourceExcerpt: 'say hello world now',
  ownerVerified: true
})

describe('quote bank nextPopup cursor', () => {
  it('never returns undefined for a non-finite or negative cursor', () => {
    const bank = createQuoteBank([entry('a'), entry('b')])
    expect(bank.nextPopup(Number.NaN)?.id).toBe('a')
    expect(bank.nextPopup(Number.POSITIVE_INFINITY)?.id).toBe('a')
    expect(bank.nextPopup(Number.NEGATIVE_INFINITY)?.id).toBe('a')
    // A negative cursor wraps backwards through the rotation.
    expect(bank.nextPopup(-1)?.id).toBe('b')
    expect(bank.nextPopup(-2)?.id).toBe('a')
    expect(bank.nextPopup(3)?.id).toBe('b')
  })
})
