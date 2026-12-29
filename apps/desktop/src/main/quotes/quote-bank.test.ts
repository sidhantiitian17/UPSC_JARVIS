// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  canShowQuotePopup,
  createQuoteBank,
  validateQuoteDraft,
  type QuoteDraft,
  type QuoteEntry
} from '@jarvis/shared'

const SAMPLE_DRAFT: QuoteDraft = {
  id: 'const-preamble-1',
  text: 'Justice, social, economic and political',
  author: 'Constituent Assembly of India',
  sourceTitle: 'Constitution of India (Preamble)',
  citation: 'Preamble, adopted 26 November 1949',
  publicDomainBasis: 'Government/constitutional text in the public domain',
  sourceExcerpt:
    'We, the People of India, having solemnly resolved to secure to all its citizens: ' +
    'Justice, social, economic and political; Liberty of thought, expression, belief, faith and worship.',
  mainsUseHint: 'GS-II Polity & Governance introductions on welfare state and constitutional morality.'
}

describe('quote bank and popups (M12.7, M12.9)', () => {
  it('starts empty so no unverified quotes can appear in popups', () => {
    const bank = createQuoteBank()
    expect(bank.list()).toEqual([])
    expect(bank.eligibleForPopup()).toEqual([])
    expect(bank.nextPopup()).toBeNull()
  })

  it('rejects missing citations, missing public-domain basis, and paraphrased quotes', () => {
    expect(validateQuoteDraft({ ...SAMPLE_DRAFT, citation: '   ' })).toEqual({
      ok: false,
      reason: 'missing_field'
    })
    expect(validateQuoteDraft({ ...SAMPLE_DRAFT, publicDomainBasis: '' })).toEqual({
      ok: false,
      reason: 'missing_field'
    })
    expect(
      validateQuoteDraft({
        ...SAMPLE_DRAFT,
        text: 'Social, economic, and political justice'
      })
    ).toEqual({
      ok: false,
      reason: 'not_exact_match'
    })
  })

  it('forces newly added quotes to start unverified and hides them from popups', () => {
    const bank = createQuoteBank()
    const added = bank.add({ ...SAMPLE_DRAFT, ownerVerified: true } as QuoteDraft)
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(added.entry.ownerVerified).toBe(false)
    expect(bank.eligibleForPopup()).toEqual([])
    expect(bank.nextPopup()).toBeNull()
  })

  it('shows popups only after explicit owner verification and hides after revocation', () => {
    const bank = createQuoteBank()
    expect(bank.add(SAMPLE_DRAFT).ok).toBe(true)
    expect(bank.verify(SAMPLE_DRAFT.id, true)).toBe(true)
    expect(bank.eligibleForPopup()).toHaveLength(1)
    expect(bank.nextPopup(0)?.citation).toBe(SAMPLE_DRAFT.citation)

    expect(bank.verify(SAMPLE_DRAFT.id, false)).toBe(true)
    expect(bank.eligibleForPopup()).toEqual([])
    expect(bank.nextPopup()).toBeNull()
  })

  it('blocks tampered entries even if ownerVerified is true', () => {
    const tampered: QuoteEntry = {
      ...SAMPLE_DRAFT,
      text: 'Altered wording not in excerpt',
      ownerVerified: true
    }
    expect(canShowQuotePopup(tampered)).toBe(false)
    const bank = createQuoteBank([tampered])
    expect(bank.list()).toEqual([])
  })
})
