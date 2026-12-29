import { createHash, webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseNcertReviewQueueFile } from './ncert-semantic-review-bundle'

const hash = 'a'.repeat(64)
const h = (s: string): string => createHash('sha256').update(s).digest('hex')
const flags = { review_only: true, owner_reviewed: false, owner_verified: false, importable: false }
const qs = [71, 72, 74, 78, 88, 100]
const schema = 'private-gs1-2025-wave3-manual6-top6-independent-semantic-metadata-v1'
const selection =
  'one highest lexical score per exact question, global across 44 pinned indexes; tie break paragraph ID; no question excluded after selection'
function fixture(): Record<string, unknown> {
  const anchor = {
    bbox: [1.25, 2.25, 50.25, 60.25],
    block_index: 1,
    book_id: 'ncert-class8-en-demo1',
    coordinate_system: 'pymupdf-unrotated-top-left-pt',
    extraction_algorithm: 'native-pymupdf-block-v1',
    filename: 'demo101.pdf',
    line_bboxes: [[1.25, 2.25, 20.25, 10.25]],
    page: 2,
    page_height: 100.25,
    page_width: 100.25,
    paragraph_ordinal: 1,
    pdf_sha256: 'b'.repeat(64),
    split_index: 1,
    text_sha256: 'c'.repeat(64)
  }
  const anchorSha = h(JSON.stringify(anchor)) // deliberately inserted alphabetically
  const sealRows = qs.map((question, i) => ({
    lane: 'manual-punctuation-proposal',
    book_code: 'demo1',
    anchor,
    candidate_receipt_sha256: h(`candidate${i}`),
    index_sha256: hash,
    paragraph_id: h(`paragraph${i}`),
    score: 9.5,
    source_metadata_sha256: hash,
    question: {
      ...flags,
      language: 'en',
      year: 2025,
      question,
      external_question_id: `UPSC-CSE-PRELIMS-2025-GS1-EN-${String(question).padStart(3, '0')}`,
      frozen_reference_sha256: hash,
      query_sha256: hash,
      question_page: question < 77 ? 33 : question === 78 ? 35 : question === 88 ? 39 : 43,
      question_text_sha256: h(`question${i}`),
      question_version_id: h(`version${i}`),
      source_crop_sha256: hash,
      source_pdf_sha256: hash,
      version_origin: 'manual-source-punctuation-proposal-2025-wave3',
      machine_reference_exact: false,
      manual_proposal_receipt_sha256: hash,
      prior_raw_ocr_sha256: hash
    }
  }))
  const sealed = JSON.stringify({
    ...flags,
    auto_tag: false,
    answer_key_used: false,
    catalog_sha256: hash,
    question_selection: selection,
    rows: sealRows
  })
  const rows = sealRows.map((r, i) => ({
    ...flags,
    answer_claim: false,
    book_code: r.book_code,
    candidate_receipt_sha256: r.candidate_receipt_sha256,
    edition: r.anchor.book_id,
    exact_anchor_sha256: anchorSha,
    external_question_id: r.question.external_question_id,
    index_sha256: r.index_sha256,
    judgment: i < 2 ? 'D' : 'R',
    lane: r.lane,
    microtheme_id: null,
    original_source_page: r.anchor.page,
    original_source_pdf_sha256: r.anchor.pdf_sha256,
    paragraph_id: r.paragraph_id,
    query_sha256: r.question.query_sha256,
    question: r.question.question,
    question_source_crop_sha256: r.question.source_crop_sha256,
    question_source_page: r.question.question_page,
    question_source_sha256: r.question.source_pdf_sha256,
    question_text_sha256: r.question.question_text_sha256,
    question_version_id: r.question.question_version_id,
    reason_code: 'synthetic_reason',
    source_anchor_exact: true,
    source_metadata_sha256: r.source_metadata_sha256,
    version_origin: r.question.version_origin,
    year: 2025
  }))
  const proof = JSON.stringify(
    sealRows.map((r) => ({
      candidate_receipt_sha256: r.candidate_receipt_sha256,
      lane: r.lane,
      paragraph_id: r.paragraph_id,
      question: r.question.question,
      question_text_sha256: r.question.question_text_sha256,
      source_anchor_exact: true,
      source_pdf_sha256: r.anchor.pdf_sha256,
      source_question_page: r.question.question_page,
      source_question_sha256: r.question.source_pdf_sha256
    }))
  )
  const counts = { D: 2, R: 4, T: 0, U: 0 }
  const review = JSON.stringify({
    ...flags,
    owner_reviewed: 0,
    owner_verified: 0,
    answer_key_used: false,
    auto_tags: false,
    schema,
    claim_qualification: 'synthetic review only',
    judgment_policy: 'synthetic policy',
    selection,
    source_catalog_sha256: hash,
    sealed_sample_sha256: h(sealed),
    source_proof_pins: { 'proof-0-6.json': h(proof) },
    aggregate: {
      distinct_questions: 6,
      exact_source_anchor_replays: 6,
      manual: counts,
      positive_pairs: 2,
      total: counts
    },
    rows
  })
  return {
    schema: 'private-reader-2025-semantic-review-bundle-v1',
    ...flags,
    batches: [
      { review_json: review, sealed_json: sealed, source_proofs: { 'proof-0-6.json': proof } }
    ]
  }
}
function mutateReview(
  bundle: Record<string, unknown>,
  fn: (r: Record<string, unknown>) => void
): string {
  const b = (bundle.batches as Array<Record<string, unknown>>)[0]
  const r = JSON.parse(b.review_json as string) as Record<string, unknown>
  fn(r)
  b.review_json = JSON.stringify(r)
  return JSON.stringify(bundle)
}
describe('sealed private 2025 semantic metadata bundle', () => {
  beforeEach(() => vi.stubGlobal('crypto', webcrypto))
  afterEach(() => vi.unstubAllGlobals())
  it('accepts only D/T rows with compact source receipt and separate manual provenance', async () => {
    const rows = await parseNcertReviewQueueFile(JSON.stringify(fixture()))
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.number)).toEqual([71, 72])
    expect(rows[0].independentReview).toBe('partial-direct')
    expect(rows[0].receipt.paper_sha256).toBe(hash)
    expect(rows[0].receipt.pdf_sha256).toBe('b'.repeat(64))
    expect(rows[0].receipt.paragraph_text_sha256).toBe('c'.repeat(64))
    expect(rows[0].receipt.question_page).toBe(33)
    expect(rows[0].transcriptProvenance?.lane).toBe('manual-punctuation-proposal')
    expect(rows[0].sourceProof?.questionOriginalReplayStatus).toBe(
      'source-crop-metadata-bound-not-owner-compared'
    )
    expect(JSON.stringify(rows)).not.toContain('score')
  })
  it('rejects a tampered source pin, authority, mismatched hash and duplicate batch', async () => {
    for (const modify of [
      (r: Record<string, unknown>) => {
        r.sealed_sample_sha256 = 'd'.repeat(64)
      },
      (r: Record<string, unknown>) => {
        r.owner_verified = 1
      },
      (r: Record<string, unknown>) => {
        ;(r.rows as Array<Record<string, unknown>>)[0].original_source_page = 99
      },
      (r: Record<string, unknown>) => {
        ;(r.rows as Array<Record<string, unknown>>)[0].exact_anchor_sha256 = 'd'.repeat(64)
      },
      (r: Record<string, unknown>) => {
        ;(r.rows as Array<Record<string, unknown>>)[0].lane = 'machine-whitespace-exact'
      }
    ])
      await expect(parseNcertReviewQueueFile(mutateReview(fixture(), modify))).rejects.toThrow()
    const b = fixture()
    const batches = b.batches as unknown[]
    batches.push(batches[0])
    await expect(parseNcertReviewQueueFile(JSON.stringify(b))).rejects.toThrow()
  })
})
