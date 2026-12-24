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
  syllabus_reference?: { node_id: string; node_revision: string; mapping_revision: string }
}

export async function recheckPassage(expected: CheckedPassage): Promise<CheckedPassage> {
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
