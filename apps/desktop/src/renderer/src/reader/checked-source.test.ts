// @vitest-environment node
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import {
  digestLoadedEdition,
  recheckPassage,
  verifyLoadedEdition,
  type CheckedPassage
} from './checked-source'

vi.mock('../api/client', () => ({ api: vi.fn() }))
import { api } from '../api/client'

it('checks the actual loaded byte buffer before a citation can accompany a PDF', async () => {
  const bytes = new Uint8Array([1, 2, 3])
  const citation: CheckedPassage = {
    document_id: 1,
    chunk_id: 2,
    source_digest: 'a'.repeat(64),
    book_sha256: createHash('sha256').update(bytes).digest('hex'),
    page: 1,
    ordinal: 0,
    char_start: 0,
    char_end: 3,
    quote: 'abc'
  }
  await expect(digestLoadedEdition(bytes)).resolves.toBe(citation.book_sha256)
  await expect(verifyLoadedEdition(bytes, citation)).resolves.toBeUndefined()
  await expect(verifyLoadedEdition(new Uint8Array([1, 2, 4]), citation)).rejects.toThrow(
    /edition differs/
  )
})

it('refuses a changed syllabus mapping or edition after the opening request was captured', async () => {
  const expected: CheckedPassage = {
    document_id: 3,
    chunk_id: 4,
    page: 12,
    ordinal: 1,
    char_start: 5,
    char_end: 8,
    quote: 'abc',
    source_digest: 'a'.repeat(64),
    book_sha256: 'b'.repeat(64),
    syllabus_reference: {
      node_id: 'fixture',
      node_revision: 'c'.repeat(64),
      mapping_revision: 'f'.repeat(64)
    }
  }
  const source = { ...expected, node_revision: expected.syllabus_reference!.node_revision }
  vi.mocked(api).mockResolvedValueOnce({
    status: 'owner-mapped',
    mapping_revision: 'e'.repeat(64),
    source
  })
  await expect(recheckPassage(expected)).rejects.toThrow(/mapping changed/)
  vi.mocked(api)
    .mockResolvedValueOnce({
      status: 'owner-mapped',
      mapping_revision: expected.syllabus_reference!.mapping_revision,
      source
    })
    .mockResolvedValueOnce({ ...expected, book_sha256: 'd'.repeat(64) })
  await expect(recheckPassage(expected)).rejects.toThrow(/passage changed/)
})

it('refuses a stale saved CA association even when the exact local file is still present', async () => {
  const expected: CheckedPassage = {
    document_id: 1,
    chunk_id: 2,
    page: 1,
    ordinal: 0,
    char_start: 0,
    char_end: 3,
    quote: 'abc',
    source_digest: 'a'.repeat(64),
    book_sha256: 'b'.repeat(64),
    ca_mains_reference: { question_id: 3, revision: 0, review_digest: 'c'.repeat(64), role: 'ca' }
  }
  vi.mocked(api).mockResolvedValueOnce({
    question_id: 3,
    revision: 0,
    status: 'pending',
    review_digest: null,
    static_source: null,
    ca_source: null
  })
  await expect(recheckPassage(expected)).rejects.toThrow(/saved CA practice sources changed/)
  vi.mocked(api).mockResolvedValueOnce({
    question_id: 3,
    revision: 0,
    status: 'verified',
    review_digest: 'd'.repeat(64),
    static_source: null,
    ca_source: expected
  })
  await expect(recheckPassage(expected)).rejects.toThrow(/saved CA practice sources changed/)
})

it('re-proves a private NCERT receipt and exact selected subspan before highlighting', async () => {
  const expected: CheckedPassage = {
    document_id: 1,
    chunk_id: 2,
    page: 3,
    ordinal: 0,
    char_start: 0,
    char_end: 21,
    quote: 'invented selected fox',
    source_digest: 'a'.repeat(64),
    book_sha256: 'b'.repeat(64),
    ncert_receipt_reference: {
      request: { document_id: 1, expected_app_revision: 'c'.repeat(64) },
      selected_quote: 'selected fox',
      privacy_revision: 0,
      app_question_revision: 'c'.repeat(64)
    }
  }
  vi.mocked(api).mockResolvedValueOnce({
    classification: 'uncertain_candidate',
    passage: expected,
    selected_quote: 'invented',
    app_question_revision: 'c'.repeat(64)
  })
  await expect(recheckPassage(expected)).rejects.toThrow(/receipt or local question changed/)
  vi.mocked(api).mockResolvedValueOnce({
    classification: 'uncertain_candidate',
    passage: expected,
    selected_quote: 'selected fox',
    app_question_revision: 'd'.repeat(64)
  })
  await expect(recheckPassage(expected)).rejects.toThrow(/receipt or local question changed/)
  vi.mocked(api)
    .mockResolvedValueOnce({
      classification: 'uncertain_candidate',
      passage: expected,
      selected_quote: 'selected fox',
      app_question_revision: 'c'.repeat(64)
    })
    .mockResolvedValueOnce(expected)
  await expect(recheckPassage(expected)).resolves.toEqual(expected)
})

it('refuses a changed member of an NCERT multi-chunk span', async () => {
  const first = {
    document_id: 1,
    chunk_id: 2,
    page: 3,
    ordinal: 0,
    char_start: 0,
    char_end: 12,
    quote: 'invented fox',
    source_digest: 'a'.repeat(64),
    book_sha256: 'b'.repeat(64)
  }
  const second = {
    ...first,
    chunk_id: 3,
    ordinal: 1,
    char_start: 13,
    char_end: 23,
    quote: 'crosses it',
    source_digest: 'd'.repeat(64)
  }
  const span = {
    document_id: 1,
    book_sha256: first.book_sha256,
    page: 3,
    char_start: 9,
    char_end: 20,
    quote: 'fox crosses',
    members: [first, second],
    span_digest: 'e'.repeat(64)
  }
  const citation: CheckedPassage = {
    ...first,
    ncert_receipt_reference: {
      request: { document_id: 1, expected_app_revision: 'c'.repeat(64) },
      selected_quote: span.quote,
      privacy_revision: 0,
      app_question_revision: 'c'.repeat(64),
      checked_span: span
    }
  }
  vi.mocked(api)
    .mockResolvedValueOnce({
      classification: 'uncertain_candidate',
      passage: first,
      selected_quote: span.quote,
      app_question_revision: 'c'.repeat(64),
      checked_span: { ...span, members: [first, { ...second, source_digest: 'f'.repeat(64) }] }
    })
    .mockResolvedValueOnce(first)
  await expect(recheckPassage(citation)).rejects.toThrow(/span changed/)
})
