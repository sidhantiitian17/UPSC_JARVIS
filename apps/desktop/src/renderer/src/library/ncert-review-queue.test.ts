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

const additionAnchor = {
  bbox: [1, 2, 50, 60],
  block_index: 0,
  book_id: 'ncert-class8-en-demo1',
  coordinate_system: 'pymupdf-unrotated-top-left-pt',
  extraction_algorithm: 'native-pymupdf-block-v1',
  filename: 'demo101.pdf',
  line_bboxes: [[1, 2, 20, 10]],
  page: compact.page,
  page_height: 100,
  page_width: 100,
  paragraph_ordinal: 0,
  pdf_sha256: compact.pdf_sha256,
  split_index: 0,
  text_sha256: compact.paragraph_text_sha256
}
function additionRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...base,
    review_only: true,
    book_code: 'demo1',
    candidate_receipt_sha256: hash,
    chapter_manifest_sha256: hash,
    direct_partial_not_answer_verified: true,
    edition: additionAnchor.book_id,
    exact_anchor: additionAnchor,
    exact_chapter_bytes_and_native_anchor_replay: true,
    index_sha256: hash,
    judgment: 'D',
    judgment_code: 'synthetic_partial',
    microtheme_id: null,
    number: 12,
    paragraph_id: hash,
    positive_topic_only: false,
    priority_features: {
      exact_named_anchor: true,
      local_clause_score: 0.4,
      local_matched_terms: 2,
      local_option_relation: 0,
      local_phrase_coverage: 0.2,
      named_anchor_count: 1,
      paragraph_token_count: 9,
      stem_coverage: 0.3,
      support: 'review-priority'
    },
    query_sha256: compact.query_sha256,
    question_bytes_hash_and_page_verified: true,
    question_exact_text_index_bound: true,
    question_id: compact.external_question_id,
    question_owner_compared: false,
    question_page: compact.question_page,
    question_source_proof: 'original_pdf_bytes_and_page_bounds',
    question_text_sha256: compact.question_text_sha256,
    rank_priority: 0.5,
    receipt: compact,
    source_pdf_sha256: compact.paper_sha256,
    year: 2018,
    ...overrides
  }
}
function additions(
  rows = [additionRow()],
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    ...base,
    review_only: true,
    schema: 'private-reader-positive-manual-review-additions-v1',
    scope: 'new 2016-19 round2 only, not prior consolidated batches',
    answer_key_used: false,
    auto_tag: false,
    count: rows.length,
    direct_partial: rows.filter((r) => r.judgment === 'D').length,
    topic_only: rows.filter((r) => r.judgment === 'T').length,
    question_legacy_receipt_only: rows.filter((r) => !r.question_bytes_hash_and_page_verified)
      .length,
    question_original_pdf_replay: rows.filter((r) => r.question_bytes_hash_and_page_verified)
      .length,
    requires_owner_local_question_compare: true,
    requires_reader_local_preview: true,
    source_review_sha256: hash,
    rows,
    ...overrides
  }
}

describe('explicit additive positive review schema', () => {
  it('maps D and T, preserves proof/status and projects neither raw ranking data nor imported tags', () => {
    const topicReceipt = { ...compact, external_question_id: 'UPSC-CSE-PRELIMS-2016-GS1-EN-013' }
    const result = parseNcertReviewQueue(
      JSON.stringify(
        additions([
          additionRow(),
          additionRow({
            judgment: 'T',
            direct_partial_not_answer_verified: false,
            positive_topic_only: true,
            receipt: topicReceipt,
            year: 2016,
            number: 13,
            question_id: topicReceipt.external_question_id,
            question_bytes_hash_and_page_verified: false,
            question_source_proof: 'legacy_source_index_and_receipt_only_original_pdf_absent'
          })
        ])
      )
    )
    expect(result).toEqual([
      {
        receipt: compact,
        bookCode: 'demo1',
        year: 2018,
        number: 12,
        independentReview: 'partial-direct',
        sourceProof: {
          nativeChapterAnchorReplayed: true,
          questionTextIndexBound: true,
          questionOriginalReplayStatus: 'original-paper-bound-not-owner-compared',
          localOwnerComparisonRequired: true
        }
      },
      {
        receipt: topicReceipt,
        bookCode: 'demo1',
        year: 2016,
        number: 13,
        independentReview: 'topic-context',
        sourceProof: {
          nativeChapterAnchorReplayed: true,
          questionTextIndexBound: true,
          questionOriginalReplayStatus: 'legacy-source-receipt-only',
          localOwnerComparisonRequired: true
        }
      }
    ])
    expect(JSON.stringify(result)).not.toContain('rank_priority')
    expect(JSON.stringify(result)).not.toContain('priority_features')
  })
  it('rejects duplicate identities, mismatched source/anchor/flags, unsupported labels and schema widening', () => {
    const badRows = [
      { review_only: false },
      { owner_verified: true },
      { question_owner_compared: true },
      { microtheme_id: 'guessed' },
      { question_id: 'UPSC-CSE-PRELIMS-2018-GS1-EN-013' },
      { number: 13 },
      { question_page: 4 },
      { source_pdf_sha256: 'b'.repeat(64) },
      { query_sha256: 'b'.repeat(64) },
      { question_text_sha256: 'b'.repeat(64) },
      { exact_anchor: { ...additionAnchor, page: 9 } },
      { exact_anchor: { ...additionAnchor, text_sha256: 'b'.repeat(64) } },
      { exact_anchor: { ...additionAnchor, pdf_sha256: 'b'.repeat(64) } },
      { exact_anchor: { ...additionAnchor, bbox: [-1, 2, 50, 60] } },
      { exact_chapter_bytes_and_native_anchor_replay: false },
      { question_exact_text_index_bound: false },
      { question_bytes_hash_and_page_verified: false },
      { question_source_proof: 'legacy_source_index_and_receipt_only_original_pdf_absent' },
      { judgment: 'R' },
      { positive_topic_only: true },
      { direct_partial_not_answer_verified: false },
      { priority_features: { local_matched_terms: ['raw text'] } },
      { unexpected_raw_text: 'not allowed' },
      { candidate_receipt_sha256: 'not-a-hash' },
      { edition: 'wrong' }
    ]
    for (const row of badRows)
      expect(() => parseNcertReviewQueue(JSON.stringify(additions([additionRow(row)])))).toThrow()
    for (const top of [
      { count: 2 },
      { direct_partial: 0 },
      { topic_only: 1 },
      { question_legacy_receipt_only: 1 },
      { requires_owner_local_question_compare: false },
      { requires_reader_local_preview: false },
      { auto_tag: true },
      { answer_key_used: true },
      { source_review_sha256: 'wrong' }
    ])
      expect(() => parseNcertReviewQueue(JSON.stringify(additions([additionRow()], top)))).toThrow()
    expect(() =>
      parseNcertReviewQueue(JSON.stringify(additions([additionRow(), additionRow()])))
    ).toThrow()
    expect(() =>
      parseNcertReviewQueue(
        JSON.stringify(
          additions([additionRow()], {
            schema: 'private-reader-positive-manual-review-additions-v2'
          })
        )
      )
    ).toThrow()
  })
})

it('admits explicit later addition scopes only with the exact newer metadata shape and replay flag', () => {
  const laterRow = (year: number): Record<string, unknown> => {
    const receipt = { ...compact, external_question_id: `UPSC-CSE-PRELIMS-${year}-GS1-EN-012` }
    const row = additionRow({
      year,
      receipt,
      question_id: receipt.external_question_id,
      rank_priority: 1.06
    })
    const priorityFeatures = row.priority_features
    delete row.chapter_manifest_sha256
    delete row.question_source_proof
    delete row.priority_features
    return {
      ...row,
      ranking_features: { ...(priorityFeatures as object), local_clause_score: 1.2 }
    }
  }
  const round2 = 'new 2022,2023,2024,2026 round2 only; no 2025 or prior consolidated'
  const round3 = 'distinct six-year round3 only, excluding 2025 and all prior samples'
  const row = laterRow(2026)
  const accepted = parseNcertReviewQueue(JSON.stringify(additions([row], { scope: round2 })))
  expect(accepted[0].sourceProof?.questionOriginalReplayStatus).toBe(
    'original-paper-replay-flag-only-not-owner-compared'
  )
  expect(accepted[0].year).toBe(2026)
  expect(
    parseNcertReviewQueue(JSON.stringify(additions([laterRow(2020)], { scope: round3 }))).map(
      (r) => r.year
    )
  ).toEqual([2020])
  for (const [invalid, scope] of [
    [laterRow(2020), round2],
    [laterRow(2025), round3],
    [laterRow(2016), round3],
    [{ ...row, question_bytes_hash_and_page_verified: false }, round2],
    [{ ...row, question_source_proof: 'original_pdf_bytes_and_page_bounds' }, round2],
    [
      { ...row, ranking_features: { ...(row.ranking_features as object), raw_text: 'bad' } },
      round2
    ],
    [row, 'unknown future batch'],
    [row, 'new 2016-19 round2 only, not prior consolidated batches']
  ] as const) {
    expect(() => parseNcertReviewQueue(JSON.stringify(additions([invalid], { scope })))).toThrow()
  }
})

const v7Schemas = [
  ['private-english-2017-19-priority-round5-dec29-positive-review-additions-v1', 2018, true],
  ['private-english-2020-24-26-priority-round6-dec29-positive-review-additions-v1', 2020, false],
  ['private-english-2017-19-priority-round6-dec29-positive-review-additions-v1', 2017, true],
  ['private-english-2022-24-26-priority-round7-dec29-positive-review-additions-v1', 2022, false],
  ['private-gs1-en-2017-19-round3-positive-only-review-manual-additions-v1', 2018, true],
  ['private-gs1-en-2020-24-26-round4-positive-only-review-manual-additions-v1', 2024, false],
  ['private-english-2017-19-priority-round4-dec29-positive-review-additions-v1', 2019, true],
  ['private-english-2020-24-26-priority-round5-dec29-positive-review-additions-v1', 2026, false]
] as const
function v7Row(year: number, early: boolean): Record<string, unknown> {
  const receipt = { ...compact, external_question_id: `UPSC-CSE-PRELIMS-${year}-GS1-EN-012` }
  const row = additionRow({ year, question_id: receipt.external_question_id, receipt })
  delete row.question_source_proof
  if (!early) {
    delete row.chapter_manifest_sha256
    delete row.priority_features
  }
  return row
}
function v7File(schema: string, rows: Record<string, unknown>[]): Record<string, unknown> {
  return {
    ...base,
    schema,
    answer_key_used: false,
    auto_tag: false,
    count: rows.length,
    review_only: true,
    source_review_sha256: hash,
    rows
  }
}
describe('explicit V7 positive metadata variants', () => {
  it.each(v7Schemas)(
    'accepts %s with conservative claimed source status',
    (schema, year, early) => {
      const row = v7Row(year, early)
      const result = parseNcertReviewQueue(JSON.stringify(v7File(schema, [row])))
      expect(result).toEqual([
        {
          receipt: row.receipt,
          bookCode: 'demo1',
          year,
          number: 12,
          independentReview: 'partial-direct',
          sourceProof: {
            nativeChapterAnchorReplayed: true,
            questionTextIndexBound: true,
            questionOriginalReplayStatus: 'original-paper-replay-flag-only-not-owner-compared',
            localOwnerComparisonRequired: true
          }
        }
      ])
      expect(
        parseNcertReviewQueue(
          JSON.stringify(
            v7File(schema, [
              {
                ...row,
                judgment: 'T',
                direct_partial_not_answer_verified: false,
                positive_topic_only: true
              }
            ])
          )
        )[0].independentReview
      ).toBe('topic-context')
    }
  )
  it.each(v7Schemas)(
    'fails closed %s on tamper, held, scope, and owner elevation',
    (schema, year, early) => {
      const row = v7Row(year, early)
      for (const override of [
        { owner_verified: true },
        { owner_reviewed: true },
        { importable: true },
        { question_owner_compared: true },
        { microtheme_id: 'unverified' },
        { judgment: 'R' },
        { judgment: 'U' },
        { direct_partial_not_answer_verified: false },
        { exact_chapter_bytes_and_native_anchor_replay: false },
        { question_exact_text_index_bound: false },
        { question_bytes_hash_and_page_verified: false },
        { source_pdf_sha256: 'b'.repeat(64) },
        { question_page: 4 },
        { question_text_sha256: 'b'.repeat(64) },
        { query_sha256: 'b'.repeat(64) },
        { exact_anchor: { ...additionAnchor, page: 9 } },
        { paragraph_id: 'invalid' },
        { candidate_receipt_sha256: 'invalid' },
        { raw_text: 'unsafe' },
        { ...v7Row(2025, early) },
        { ...v7Row(2016, early) }
      ]) {
        expect(() =>
          parseNcertReviewQueue(JSON.stringify(v7File(schema, [{ ...row, ...override }])))
        ).toThrow()
      }
      for (const override of [
        { count: 2 },
        { owner_verified: true },
        { answer_key_used: true },
        { auto_tag: true },
        { source_review_sha256: 'bad' },
        { schema: 'unknown' },
        { unexpected: true }
      ])
        expect(() =>
          parseNcertReviewQueue(JSON.stringify({ ...v7File(schema, [row]), ...override }))
        ).toThrow()
      expect(() => parseNcertReviewQueue(JSON.stringify(v7File(schema, [row, row])))).toThrow()
      expect(() =>
        parseNcertReviewQueue(JSON.stringify(v7File(schema, [v7Row(year, !early)])))
      ).toThrow()
    }
  )
})

it('V9 late scope rejects 2020/21 even when other metadata is internally consistent', () => {
  const schema = 'private-english-2022-24-26-priority-round7-dec29-positive-review-additions-v1'
  for (const year of [2020, 2021])
    expect(() =>
      parseNcertReviewQueue(JSON.stringify(v7File(schema, [v7Row(year, false)])))
    ).toThrow()
})
