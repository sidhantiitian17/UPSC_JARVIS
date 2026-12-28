import { api } from '../api/client'

export type CheckedPassage = {
  document_id: number
  chunk_id: number
  source_digest: string
  book_sha256: string
  page: number
  ordinal: number
  char_start: number
  char_end: number
  quote: string
  ca_mains_reference?: {
    question_id: number
    revision: number
    review_digest: string
    role: 'static' | 'ca'
  }
  /** Renderer-only Ask handoff; the indexed paragraph above remains the proof identity. */
  ask_reference?: { selected_quote: string | null; privacy_revision: number }
  ncert_receipt_reference?: {
    request: Record<string, unknown>
    selected_quote: string
    privacy_revision: number
    app_question_revision: string
    checked_span?: NcertCheckedSpan | null
  }
  syllabus_reference?: { node_id: string; node_revision: string; mapping_revision: string }
}

/** Multi-chunk spans prove existing members and the actual selected local span,
 * never a synthetic chunk identity. The first member is only a compatibility anchor. */
export type NcertCheckedSpan = {
  document_id: number
  book_sha256: string
  page: number
  char_start: number
  char_end: number
  quote: string
  members: CheckedPassage[]
  span_digest: string
}

const sha = /^[a-f0-9]{64}$/
export function assertNcertSpan(
  span: NcertCheckedSpan,
  anchor: CheckedPassage,
  selectedQuote: string
): void {
  if (
    !span ||
    !sha.test(span.span_digest) ||
    span.document_id !== anchor.document_id ||
    span.book_sha256 !== anchor.book_sha256 ||
    span.page !== anchor.page ||
    !Number.isInteger(span.char_start) ||
    !Number.isInteger(span.char_end) ||
    span.char_start < 0 ||
    span.char_end <= span.char_start ||
    typeof span.quote !== 'string' ||
    span.quote !== selectedQuote ||
    !span.quote.trim() ||
    Array.from(span.quote).length !== span.char_end - span.char_start ||
    span.char_end - span.char_start > 1800 ||
    !Array.isArray(span.members) ||
    span.members.length < 2 ||
    span.members.length > 3
  )
    throw new Error('The exact NCERT span changed.')
  assertSamePassage(anchor, span.members[0])
  const ids = new Set<number>()
  let previous: CheckedPassage | undefined
  let cursor = span.char_start
  const spanChars = Array.from(span.quote)
  for (const m of span.members) {
    if (
      !Number.isInteger(m.chunk_id) ||
      ids.has(m.chunk_id) ||
      !sha.test(m.source_digest) ||
      m.document_id !== span.document_id ||
      m.book_sha256 !== span.book_sha256 ||
      m.page !== span.page ||
      !Number.isInteger(m.ordinal) ||
      !Number.isInteger(m.char_start) ||
      !Number.isInteger(m.char_end) ||
      m.char_start < 0 ||
      m.char_end <= m.char_start ||
      m.char_start >= span.char_end ||
      m.char_end <= span.char_start ||
      typeof m.quote !== 'string' ||
      Array.from(m.quote).length !== m.char_end - m.char_start ||
      (previous && (m.ordinal !== previous.ordinal + 1 || m.char_start < previous.char_end))
    )
      throw new Error('The exact NCERT span changed.')
    const lo = Math.max(m.char_start, span.char_start)
    const hi = Math.min(m.char_end, span.char_end)
    if (
      (lo > cursor &&
        spanChars
          .slice(cursor - span.char_start, lo - span.char_start)
          .join('')
          .trim()) ||
      Array.from(m.quote)
        .slice(lo - m.char_start, hi - m.char_start)
        .join('') !== spanChars.slice(lo - span.char_start, hi - span.char_start).join('')
    )
      throw new Error('The exact NCERT span changed.')
    cursor = hi
    ids.add(m.chunk_id)
    previous = m
  }
  if (
    span.members[0].char_start > span.char_start ||
    span.members[span.members.length - 1].char_end < span.char_end
  )
    throw new Error('The exact NCERT span changed.')
}

function assertSameNcertSpan(expected: NcertCheckedSpan, current: NcertCheckedSpan): void {
  const fields = [
    'document_id',
    'book_sha256',
    'page',
    'char_start',
    'char_end',
    'quote',
    'span_digest'
  ] as const
  if (
    fields.some((field) => current[field] !== expected[field]) ||
    expected.members.length !== current.members.length
  )
    throw new Error('The exact NCERT span changed.')
  try {
    expected.members.forEach((member, index) => assertSamePassage(member, current.members[index]))
  } catch {
    throw new Error('The exact NCERT span changed.')
  }
}

export async function recheckPassage(expected: CheckedPassage): Promise<CheckedPassage> {
  const ncert = expected.ncert_receipt_reference
  if (ncert) {
    const result = await api<{
      classification: string
      passage: CheckedPassage
      selected_quote: string
      app_question_revision: string
      checked_span?: NcertCheckedSpan | null
    }>('POST', '/ncert-tags/receipt-preview', ncert.request)
    if (
      result.classification !== 'uncertain_candidate' ||
      result.selected_quote !== ncert.selected_quote ||
      result.app_question_revision !== ncert.app_question_revision
    ) {
      throw new Error('The private receipt or local question changed.')
    }
    assertSamePassage(expected, result.passage)
    const before = ncert.checked_span
    const current = result.checked_span
    if (before || current) {
      if (!before || !current) throw new Error('The exact NCERT span changed.')
      assertNcertSpan(before, expected, ncert.selected_quote)
      assertNcertSpan(current, result.passage, result.selected_quote)
      assertSameNcertSpan(before, current)
    }
  }
  const ca = expected.ca_mains_reference
  if (ca) {
    const current = await api<{
      status: string
      question_id: number
      revision: number
      review_digest: string | null
      static_source: CheckedPassage | null
      ca_source: CheckedPassage | null
    }>('POST', '/current-affairs/mains-prompt/' + ca.question_id + '/sources', {
      revision: ca.revision
    })
    const passage = ca.role === 'static' ? current.static_source : current.ca_source
    if (
      current.status !== 'verified' ||
      current.question_id !== ca.question_id ||
      current.revision !== ca.revision ||
      current.review_digest !== ca.review_digest ||
      !passage
    )
      throw new Error('The saved CA practice sources changed; review them again.')
    assertSamePassage(expected, passage)
  }
  const source = expected.syllabus_reference
  if (source) {
    const mapping = await api<{
      status: string
      mapping_revision: string | null
      source: (CheckedPassage & { node_revision: string }) | null
    }>('GET', '/syllabus/source-reference/' + encodeURIComponent(source.node_id))
    if (
      mapping.status !== 'owner-mapped' ||
      mapping.mapping_revision !== source.mapping_revision ||
      mapping.source?.node_revision !== source.node_revision
    ) {
      throw new Error('The syllabus mapping changed; review it again.')
    }
    assertSamePassage(expected, mapping.source)
  }
  const current = await api<CheckedPassage>('POST', '/library/compare/recheck', {
    document_id: expected.document_id,
    chunk_id: expected.chunk_id,
    source_digest: expected.source_digest
  })
  assertSamePassage(expected, current)
  return current
}

function assertSamePassage(expected: CheckedPassage, current: CheckedPassage): void {
  const fields: (keyof CheckedPassage)[] = [
    'document_id',
    'chunk_id',
    'source_digest',
    'book_sha256',
    'page',
    'ordinal',
    'char_start',
    'char_end',
    'quote'
  ]
  if (fields.some((field) => current[field] !== expected[field])) {
    throw new Error('The selected passage changed.')
  }
}

export async function digestLoadedEdition(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function verifyLoadedEdition(
  bytes: Uint8Array,
  expected: CheckedPassage
): Promise<void> {
  if ((await digestLoadedEdition(bytes)) !== expected.book_sha256)
    throw new Error('The loaded PDF edition differs from the selected passage.')
}
