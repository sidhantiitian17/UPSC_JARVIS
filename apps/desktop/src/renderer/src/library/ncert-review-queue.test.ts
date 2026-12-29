import { describe, expect, it } from 'vitest'
import { parseNcertReviewQueue, REVIEW_PAGE_SIZE } from './ncert-review-queue'

const hash = 'a'.repeat(64)
const compact = {
  external_question_id: 'UPSC-CSE-PRELIMS-2018-GS1-EN-012',
  version_origin: 'synthetic-origin',
  question_text_sha256: hash,
  question_version_id: hash,
  query_sha256: hash,
  paper_sha256: hash,
  question_page: 3,
  pdf_sha256: hash,
  page: 2,
  paragraph_text_sha256: hash
}
const base = { owner_reviewed: false, owner_verified: false, importable: false }
const earlyRow = (payload = compact): Record<string, unknown> => ({
  ...base,
  payload,
  classification: 'uncertain_candidate',
  book_code: 'demo1',
  microtheme_id: null,
  app_local_source_proof_not_run: true,
  reader_preview_requires_local_document_and_question_selection: true,
  prior_exact_pair_diagnostic_label: null
})
const early = (rows = [earlyRow()]): Record<string, unknown> => ({
  ...base,
  review_only: true,
  schema: 'private-reader-compact-2016-19-en-v1',
  app_preview_run: false,
  no_answer_key: true,
  rows
})
const laterPayload = { ...compact, external_question_id: 'UPSC-CSE-PRELIMS-2020-GS1-EN-012' }
const later = (proposal = {}): Record<string, unknown> => ({
  ...base,
  review_only: true,
  schema: 'private-ncert-reader-compatible-review-queue-v1',
  answer_key_used: false,
  auto_tag: false,
  microthemes_unassigned: true,
  abstentions: [],
  queue: [
    {
      ...base,
      external_question_id: laterPayload.external_question_id,
      year: 2020,
      number: 12,
      source_pdf_sha256: hash,
      source_page: 3,
      question_text_sha256: hash,
      query_sha256: hash,
      status: 'review_shortlist',
      proposals: [
        {
          ...base,
          book_code: 'sample2',
          microtheme_id: null,
          review_status: 'manual_review_required',
          independent_sample_status: 'unassessed',
          source_type: 'native_paragraph',
          receipt: laterPayload,
          ranking_features: { local_matched_terms: ['never retain'] },
          ...proposal
        }
      ]
    }
  ]
})
describe('bounded metadata-only NCERT review queue', () => {
  it('projects compact receipts only, discards ranking text, supports both known schemas', () => {
    expect(parseNcertReviewQueue(JSON.stringify(early()))).toEqual([
      { receipt: compact, bookCode: 'demo1', year: 2018, number: 12 }
    ])
    expect(parseNcertReviewQueue(JSON.stringify(later()))).toEqual([
      { receipt: laterPayload, bookCode: 'sample2', year: 2020, number: 12 }
    ])
    expect(REVIEW_PAGE_SIZE).toBeLessThanOrEqual(25)
  })
  it('refuses malformed payloads, unexpected fields and non-review flags', () => {
    for (const x of [
      { ...early(), owner_verified: true },
      early([{ ...earlyRow(), raw_text: 'not metadata' }] as never),
      early([earlyRow({ ...compact, page: true } as never)]),
      early([earlyRow({ ...compact, raw: 'not metadata' } as never)]),
      later({ importable: true }),
      later({ microtheme_id: 'guessed' }),
      later({ receipt: { ...laterPayload, paper_sha256: 'b'.repeat(64) } })
    ]) {
      expect(() => parseNcertReviewQueue(JSON.stringify(x))).toThrow()
    }
  })
  it('never permits explicitly rejected or unresolved entries to be selected', () => {
    expect(
      parseNcertReviewQueue(
        JSON.stringify(
          early([{ ...earlyRow(), prior_exact_pair_diagnostic_label: 'irrelevant' }] as never)
        )
      )
    ).toEqual([])
    expect(() => parseNcertReviewQueue(JSON.stringify(later({ review_status: 'hold' })))).toThrow()
  })
  it('refuses duplicate receipt identities and excessive bytes', () => {
    expect(() => parseNcertReviewQueue(JSON.stringify(early([earlyRow(), earlyRow()])))).toThrow()
    expect(() => parseNcertReviewQueue(' '.repeat(8 * 1024 * 1024 + 1))).toThrow()
  })
})

it('accepts only positive independently reviewed shortlist rows without elevating owner status', () => {
  const row = {
    ...base,
    auto_tag: false,
    review_only: true,
    book_code: 'demo1',
    microtheme_id: null,
    external_question_id: compact.external_question_id,
    year: 2018,
    number: 12,
    local_question_owner_comparison_required: true,
    native_chapter_anchor_replayed: true,
    question_pdf_local_bytes_replayed: false,
    question_text_index_bound: true,
    judgment_code: 'synthetic_partial',
    review_classification: 'partial_direct_proposition',
    receipt: compact
  }
  const shortlist = {
    ...base,
    auto_tag: false,
    review_only: true,
    answer_key_used: false,
    schema: 'private-ncert-positive-manual-review-shortlist-en-2016-21-v1',
    rows: [row]
  }
  expect(parseNcertReviewQueue(JSON.stringify(shortlist))).toEqual([
    {
      receipt: compact,
      bookCode: 'demo1',
      year: 2018,
      number: 12,
      independentReview: 'partial-direct'
    }
  ])
  expect(
    parseNcertReviewQueue(
      JSON.stringify({
        ...shortlist,
        rows: [{ ...row, review_classification: 'substantive_topic_context' }]
      })
    )[0].independentReview
  ).toBe('topic-context')
  for (const bad of [
    { ...row, review_classification: 'irrelevant' },
    { ...row, review_classification: 'unresolved' },
    { ...row, owner_verified: true },
    { ...row, local_question_owner_comparison_required: false },
    { ...row, auto_tag: true },
    { ...row, number: 13 }
  ]) {
    expect(() => parseNcertReviewQueue(JSON.stringify({ ...shortlist, rows: [bad] }))).toThrow()
  }
})

it('accepts the explicit consolidated 2016–26 shortlist but refuses widened legacy and inconsistent source status', () => {
  const receipt = { ...compact, external_question_id: 'UPSC-CSE-PRELIMS-2026-GS1-EN-012' }
  const row = {
    ...base,
    auto_tag: false,
    review_only: true,
    book_code: 'demo1',
    microtheme_id: null,
    external_question_id: receipt.external_question_id,
    year: 2026,
    number: 12,
    local_question_owner_comparison_required: true,
    native_chapter_anchor_replayed: true,
    question_pdf_local_bytes_replayed: true,
    question_text_index_bound: true,
    current_queue_pair: false,
    question_original_replay_status:
      'original_paper_bytes_and_page_bound_not_literal_owner_compared',
    judgment_code: 'synthetic_partial',
    review_classification: 'partial_direct_proposition',
    receipt
  }
  const shortlist = {
    ...base,
    auto_tag: false,
    review_only: true,
    answer_key_used: false,
    schema: 'private-ncert-positive-manual-review-shortlist-en-2016-26-v1',
    candidate_pairs: 1,
    rows: [row]
  }
  expect(parseNcertReviewQueue(JSON.stringify(shortlist))).toEqual([
    { receipt, bookCode: 'demo1', year: 2026, number: 12, independentReview: 'partial-direct' }
  ])
  expect(() =>
    parseNcertReviewQueue(
      JSON.stringify({
        ...shortlist,
        schema: 'private-ncert-positive-manual-review-shortlist-en-2016-21-v1'
      })
    )
  ).toThrow()
  for (const bad of [
    { ...row, question_pdf_local_bytes_replayed: false },
    { ...row, current_queue_pair: 'true' },
    { ...row, question_original_replay_status: 'owner_verified' },
    { ...row, review_classification: 'irrelevant' },
    { ...row, owner_reviewed: true }
  ]) {
    expect(() => parseNcertReviewQueue(JSON.stringify({ ...shortlist, rows: [bad] }))).toThrow()
  }
})
