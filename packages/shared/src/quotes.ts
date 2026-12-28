/**
 * Public-domain quote bank and popup gating (M12.7, M12.9).
 *
 * Rules:
 * - Every quote must be an exact verbatim substring of a public-domain `sourceExcerpt`
 *   with non-empty author, source title, citation, and public-domain basis.
 * - Popups may ONLY display entries explicitly verified by the owner (`ownerVerified: true`).
 * - Pure logic; no unverified pre-seeded quotes are shipped.
 */

export type QuoteDraft = {
  id: string
  text: string
  author: string
  sourceTitle: string
  citation: string
  publicDomainBasis: string
  sourceExcerpt: string
  mainsUseHint?: string
}

export type QuoteEntry = QuoteDraft & {
  ownerVerified: boolean
}

export type QuoteValidation =
  | { ok: true }
  | {
      ok: false
      reason:
        | 'missing_field'
        | 'not_exact_match'
    }

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

/** Verifies required citation metadata and exact verbatim match inside the public-domain excerpt. */
export function validateQuoteDraft(entry: QuoteDraft): QuoteValidation {
  if (
    !nonEmpty(entry.id) ||
    !nonEmpty(entry.text) ||
    !nonEmpty(entry.author) ||
    !nonEmpty(entry.sourceTitle) ||
    !nonEmpty(entry.citation) ||
    !nonEmpty(entry.publicDomainBasis) ||
    !nonEmpty(entry.sourceExcerpt)
  ) {
    return { ok: false, reason: 'missing_field' }
  }
  if (!entry.sourceExcerpt.includes(entry.text)) {
    return { ok: false, reason: 'not_exact_match' }
  }
  return { ok: true }
}

/** True only when a quote passes exact public-domain source validation AND owner verification. */
export function canShowQuotePopup(entry: QuoteEntry): boolean {
  return entry.ownerVerified === true && validateQuoteDraft(entry).ok
}

export type QuoteBank = {
  add: (draft: QuoteDraft) => { ok: true; entry: QuoteEntry } | { ok: false; reason: string }
  verify: (id: string, confirmed: boolean) => boolean
  remove: (id: string) => boolean
  list: () => QuoteEntry[]
  eligibleForPopup: () => QuoteEntry[]
  nextPopup: (cursor?: number) => QuoteEntry | null
}

/** In-memory quote bank starting empty; newly added entries always start unverified. */
export function createQuoteBank(seed: QuoteEntry[] = []): QuoteBank {
  const entries = new Map<string, QuoteEntry>()
  for (const item of seed) {
    if (validateQuoteDraft(item).ok) {
      entries.set(item.id, { ...item, ownerVerified: item.ownerVerified === true })
    }
  }

  const eligibleForPopup = (): QuoteEntry[] =>
    Array.from(entries.values())
      .filter(canShowQuotePopup)
      .map((entry) => ({ ...entry }))

  return {
    add(draft) {
      const check = validateQuoteDraft(draft)
      if (!check.ok) return check
      if (entries.has(draft.id)) return { ok: false, reason: 'duplicate_id' }
      // Never trust an incoming ownerVerified flag on add; require explicit verify().
      const entry: QuoteEntry = {
        id: draft.id,
        text: draft.text,
        author: draft.author,
        sourceTitle: draft.sourceTitle,
        citation: draft.citation,
        publicDomainBasis: draft.publicDomainBasis,
        sourceExcerpt: draft.sourceExcerpt,
        ...(draft.mainsUseHint !== undefined ? { mainsUseHint: draft.mainsUseHint } : {}),
        ownerVerified: false
      }
      entries.set(entry.id, entry)
      return { ok: true, entry: { ...entry } }
    },
    verify(id, confirmed) {
      const existing = entries.get(id)
      if (!existing) return false
      if (confirmed && !validateQuoteDraft(existing).ok) return false
      entries.set(id, { ...existing, ownerVerified: confirmed === true })
      return true
    },
    remove(id) {
      return entries.delete(id)
    },
    list: () => Array.from(entries.values()).map((entry) => ({ ...entry })),
    eligibleForPopup,
    nextPopup(cursor = 0) {
      const eligible = eligibleForPopup()
      if (eligible.length === 0) return null
      // A persisted cursor can come back non-finite; fall back to the start
      // instead of indexing with NaN and returning undefined.
      const step = Number.isFinite(cursor) ? Math.trunc(cursor) : 0
      const safeIndex = ((step % eligible.length) + eligible.length) % eligible.length
      return eligible[safeIndex]
    }
  }
}
