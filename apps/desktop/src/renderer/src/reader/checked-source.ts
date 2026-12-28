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
  }
  syllabus_reference?: { node_id: string; node_revision: string; mapping_revision: string }
}

export async function recheckPassage(expected: CheckedPassage): Promise<CheckedPassage> {
  const ncert = expected.ncert_receipt_reference
  if (ncert) {
    const result = await api<{
      classification: string
      passage: CheckedPassage
      selected_quote: string
      app_question_revision: string
    }>('POST', '/ncert-tags/receipt-preview', ncert.request)
    if (
      result.classification !== 'uncertain_candidate' ||
      result.selected_quote !== ncert.selected_quote ||
      result.app_question_revision !== ncert.app_question_revision
    ) {
      throw new Error('The private receipt or local question changed.')
    }
    assertSamePassage(expected, result.passage)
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
