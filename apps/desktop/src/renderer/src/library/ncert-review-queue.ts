/** Untrusted offline metadata only. Never import, save, or prove a tag here. */
export const REVIEW_MAX_BYTES = 8 * 1024 * 1024
export const REVIEW_PAGE_SIZE = 20
const MAX_ROWS = 2000
const HASH = /^[a-f0-9]{64}$/
const QUESTION = /^UPSC-CSE-PRELIMS-(20[0-9]{2})-GS1-EN-([0-9]{3})$/
const ORIGIN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const BOOK = /^[a-zA-Z0-9_-]{1,16}$/
// Explicit observed review-only metadata variants; early/later have different source fields.
const V7_SCOPES = new Map<string, { years: number[]; early: boolean }>([
  [
    'private-english-2017-19-priority-round5-dec29-positive-review-additions-v1',
    { years: [2017, 2018, 2019], early: true }
  ],
  [
    'private-english-2020-24-26-priority-round6-dec29-positive-review-additions-v1',
    { years: [2020, 2021, 2022, 2023, 2024, 2026], early: false }
  ],
  [
    'private-english-2017-19-priority-round6-dec29-positive-review-additions-v1',
    { years: [2017, 2018, 2019], early: true }
  ],
  [
    'private-english-2022-24-26-priority-round7-dec29-positive-review-additions-v1',
    { years: [2022, 2023, 2024, 2026], early: false }
  ],
  [
    'private-gs1-en-2017-19-round3-positive-only-review-manual-additions-v1',
    { years: [2017, 2018, 2019], early: true }
  ],
  [
    'private-gs1-en-2020-24-26-round4-positive-only-review-manual-additions-v1',
    { years: [2020, 2021, 2022, 2023, 2024, 2026], early: false }
  ],
  [
    'private-english-2017-19-priority-round4-dec29-positive-review-additions-v1',
    { years: [2017, 2018, 2019], early: true }
  ],
  [
    'private-english-2020-24-26-priority-round5-dec29-positive-review-additions-v1',
    { years: [2020, 2021, 2022, 2023, 2024, 2026], early: false }
  ]
])
const HASHES = [
  'question_text_sha256',
  'question_version_id',
  'query_sha256',
  'paper_sha256',
  'pdf_sha256',
  'paragraph_text_sha256'
] as const
export type CompactReceipt = Record<(typeof HASHES)[number], string> & {
  external_question_id: string
  version_origin: string
  question_page: number
  page: number
}
export type ReviewCandidate = {
  receipt: CompactReceipt
  bookCode: string
  year: number
  number: number
  independentReview?: 'partial-direct' | 'topic-context'
  sourceProof?: {
    nativeChapterAnchorReplayed: true
    questionTextIndexBound: true
    questionOriginalReplayStatus:
      | 'original-paper-bound-not-owner-compared'
      | 'legacy-source-receipt-only'
      | 'original-paper-replay-flag-only-not-owner-compared'
      | 'source-crop-metadata-bound-not-owner-compared'
    localOwnerComparisonRequired: true
  }
  transcriptProvenance?: {
    lane: 'machine-whitespace-exact' | 'manual-punctuation-proposal'
    sourceCropSha256: string
    sourceMetadataSha256: string
    frozenReferenceSha256: string
  }
}
type Obj = Record<string, unknown>
function bad(): never {
  throw new Error('Invalid private review queue.')
}
function object(v: unknown): Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v)) bad()
  return v as Obj
}
function keys(v: Obj, allowed: string[]): void {
  if (Object.keys(v).some((k) => !allowed.includes(k))) bad()
}
function exactKeys(v: Obj, allowed: string[]): void {
  keys(v, allowed)
  if (Object.keys(v).length !== allowed.length) bad()
}
function hash(v: unknown): boolean {
  return typeof v === 'string' && HASH.test(v)
}
function count(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100000
}
function unit(v: unknown): boolean {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
}
function bbox(v: unknown, w: number, h: number): boolean {
  return (
    Array.isArray(v) &&
    v.length === 4 &&
    v.every((x) => typeof x === 'number' && Number.isFinite(x)) &&
    v[0] >= 0 &&
    v[0] < v[2] &&
    v[2] <= w &&
    v[1] >= 0 &&
    v[1] < v[3] &&
    v[3] <= h
  )
}
function flags(v: Obj, top = false): void {
  if (
    v.owner_reviewed !== false ||
    v.owner_verified !== false ||
    v.importable !== false ||
    (top && v.review_only !== true)
  )
    bad()
}
function page(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 100000
}
function list(v: unknown): unknown[] {
  if (!Array.isArray(v) || v.length > MAX_ROWS) bad()
  return v
}
export function compactReceipt(v: unknown): CompactReceipt {
  const x = object(v)
  keys(x, [...HASHES, 'external_question_id', 'version_origin', 'question_page', 'page'])
  if (
    Object.keys(x).length !== 10 ||
    !HASHES.every((k) => typeof x[k] === 'string' && HASH.test(x[k])) ||
    typeof x.external_question_id !== 'string' ||
    !QUESTION.test(x.external_question_id) ||
    typeof x.version_origin !== 'string' ||
    !ORIGIN.test(x.version_origin) ||
    !page(x.page) ||
    !page(x.question_page)
  )
    bad()
  return {
    external_question_id: x.external_question_id,
    version_origin: x.version_origin,
    question_text_sha256: x.question_text_sha256 as string,
    question_version_id: x.question_version_id as string,
    query_sha256: x.query_sha256 as string,
    paper_sha256: x.paper_sha256 as string,
    question_page: x.question_page,
    pdf_sha256: x.pdf_sha256 as string,
    page: x.page,
    paragraph_text_sha256: x.paragraph_text_sha256 as string
  }
}
export function candidateIdentity(receipt: CompactReceipt): { year: number; number: number } {
  const q = QUESTION.exec(receipt.external_question_id)
  if (!q) bad()
  const year = Number(q[1]),
    number = Number(q[2])
  if (year < 2016 || year > 2026 || number < 1 || number > 100) bad()
  return { year, number }
}
export function parseNcertReviewQueue(text: string): ReviewCandidate[] {
  if (text.length > REVIEW_MAX_BYTES || new TextEncoder().encode(text).length > REVIEW_MAX_BYTES)
    bad()
  const value = object(JSON.parse(text))
  const v7 = typeof value.schema === 'string' ? V7_SCOPES.get(value.schema) : undefined
  const result: ReviewCandidate[] = [],
    seen = new Set<string>()
  flags(value, true)
  let total = 0
  function add(
    v: Obj,
    receipt: CompactReceipt,
    bookCode: unknown,
    held: boolean,
    independentReview?: ReviewCandidate['independentReview'],
    sourceProof?: ReviewCandidate['sourceProof']
  ): void {
    flags(v)
    if (typeof bookCode !== 'string' || !BOOK.test(bookCode) || v.microtheme_id !== null) bad()
    const { year, number } = candidateIdentity(receipt)
    const id = [
      receipt.external_question_id,
      receipt.pdf_sha256,
      receipt.page,
      receipt.paragraph_text_sha256
    ].join(':')
    if (seen.has(id) || ++total > MAX_ROWS) bad()
    seen.add(id)
    if (!held)
      result.push({
        receipt,
        bookCode,
        year,
        number,
        ...(independentReview ? { independentReview } : {}),
        ...(sourceProof ? { sourceProof } : {})
      })
  }
  if (value.schema === 'private-reader-compact-2016-19-en-v1') {
    keys(value, [
      'schema',
      'app_preview_run',
      'catalog_sha256',
      'importable',
      'limitations',
      'no_answer_key',
      'owner_reviewed',
      'owner_verified',
      'payload_schema',
      'queue_input_sha256',
      'review_only',
      'rows',
      'source_index_sha256',
      'summary'
    ])
    if (value.app_preview_run !== false || value.no_answer_key !== true) bad()
    for (const row of list(value.rows)) {
      const r = object(row)
      keys(r, [
        'app_local_source_proof_not_run',
        'bbox',
        'book_code',
        'book_index_sha256',
        'chapter_manifest_sha256',
        'classification',
        'importable',
        'microtheme_id',
        'owner_reviewed',
        'owner_verified',
        'paragraph_exact_text_sha256',
        'paragraph_id',
        'paragraph_ordinal',
        'payload',
        'prior_exact_pair_diagnostic_label',
        'reader_preview_requires_local_document_and_question_selection',
        'source_candidate_receipt_sha256'
      ])
      if (
        r.classification !== 'uncertain_candidate' ||
        r.app_local_source_proof_not_run !== true ||
        r.reader_preview_requires_local_document_and_question_selection !== true ||
        ![null, 'direct-evidence', 'topic-only', 'irrelevant', 'unresolved'].includes(
          r.prior_exact_pair_diagnostic_label as never
        )
      )
        bad()
      const receipt = compactReceipt(r.payload)
      const { year, number } = candidateIdentity(receipt)
      if (year > 2019 || (year === 2017 && number <= 5)) bad()
      add(
        r,
        receipt,
        r.book_code,
        r.prior_exact_pair_diagnostic_label === 'irrelevant' ||
          r.prior_exact_pair_diagnostic_label === 'unresolved'
      )
    }
  } else if (value.schema === 'private-ncert-reader-compatible-review-queue-v1') {
    keys(value, [
      'abstentions',
      'all_candidate_occurrences',
      'answer_key_used',
      'auto_tag',
      'candidate_bearing_questions',
      'catalog_sha256',
      'coverage',
      'importable',
      'interpretation',
      'manual_sample_metadata_sha256',
      'microthemes_unassigned',
      'no_native_hit_questions',
      'owner_reviewed',
      'owner_verified',
      'queue',
      'ranker_sha256',
      'reader_backend_blob_sha',
      'reader_receipt_schema',
      'reader_renderer_blob_sha',
      'review_only',
      'review_queue_counts',
      'schema',
      'scope',
      'source_question_index_sha256'
    ])
    if (
      value.answer_key_used !== false ||
      value.auto_tag !== false ||
      value.microthemes_unassigned !== true
    )
      bad()
    list(value.abstentions)
    for (const row of list(value.queue)) {
      const r = object(row)
      flags(r)
      keys(r, [
        'candidate_pool_count',
        'external_question_id',
        'importable',
        'low_support_before_shortlist',
        'number',
        'owner_reviewed',
        'owner_verified',
        'proposals',
        'query_sha256',
        'question_text_sha256',
        'sample_rejects_before_shortlist',
        'source_page',
        'source_pdf_sha256',
        'status',
        'year'
      ])
      const proposals = list(r.proposals)
      if (r.status === 'abstain_no_priority_review_proposal') {
        if (proposals.length) bad()
        continue
      }
      if (r.status !== 'review_shortlist' || !proposals.length) bad()
      for (const proposal of proposals) {
        const pr = object(proposal)
        keys(pr, [
          'book_code',
          'candidate_receipt_sha256',
          'edition',
          'exact_anchor',
          'importable',
          'independent_sample_status',
          'index_sha256',
          'microtheme_id',
          'owner_reviewed',
          'owner_verified',
          'paragraph_id',
          'rank_priority',
          'ranking_features',
          'receipt',
          'review_status',
          'source_type'
        ])
        if (
          pr.review_status !== 'manual_review_required' ||
          pr.source_type !== 'native_paragraph' ||
          !['unassessed', 'topic_only'].includes(pr.independent_sample_status as string)
        )
          bad()
        const receipt = compactReceipt(pr.receipt)
        const { year, number } = candidateIdentity(receipt)
        if (
          year < 2020 ||
          year !== r.year ||
          number !== r.number ||
          receipt.external_question_id !== r.external_question_id ||
          receipt.paper_sha256 !== r.source_pdf_sha256 ||
          receipt.question_page !== r.source_page ||
          receipt.query_sha256 !== r.query_sha256 ||
          receipt.question_text_sha256 !== r.question_text_sha256
        )
          bad()
        add(pr, receipt, pr.book_code, false)
      }
    }
  } else if (
    value.schema === 'private-ncert-positive-manual-review-shortlist-en-2016-21-v1' ||
    value.schema === 'private-ncert-positive-manual-review-shortlist-en-2016-26-v1'
  ) {
    const consolidated =
      value.schema === 'private-ncert-positive-manual-review-shortlist-en-2016-26-v1'
    keys(value, [
      ...(consolidated
        ? [
            'candidate_pairs',
            'catalog_sha256',
            'current_queue_exact_positive_pairs',
            'current_queue_exact_positive_questions',
            'distinct_questions',
            'question_original_receipt_only_count',
            'rebind_unavailable',
            'source_ledger_sha256'
          ]
        : []),
      'answer_key_used',
      'auto_tag',
      'counts',
      'importable',
      'interpretation',
      'owner_reviewed',
      'owner_verified',
      'per_year',
      'question_original_2016_note',
      'question_original_bytes_replayed_count',
      'reader_contract',
      'review_only',
      'review_sources',
      'rows',
      'schema',
      'scope',
      'source_chapter_exact_anchor_replay_count'
    ])
    if (value.answer_key_used !== false || value.auto_tag !== false) bad()
    for (const row of list(value.rows)) {
      const r = object(row)
      flags(r, true)
      keys(r, [
        ...(consolidated ? ['current_queue_pair', 'question_original_replay_status'] : []),
        'auto_tag',
        'book_code',
        'candidate_receipt_sha256',
        'chapter_manifest_sha256',
        'edition',
        'exact_anchor',
        'external_question_id',
        'importable',
        'independent_review_receipt_sha256',
        'index_sha256',
        'judgment_code',
        'local_question_owner_comparison_required',
        'microtheme_id',
        'native_chapter_anchor_replayed',
        'number',
        'owner_reviewed',
        'owner_verified',
        'paragraph_id',
        'question_pdf_local_bytes_replayed',
        'question_text_index_bound',
        'receipt',
        'review_classification',
        'review_only',
        'year'
      ])
      if (
        r.auto_tag !== false ||
        r.native_chapter_anchor_replayed !== true ||
        r.question_text_index_bound !== true ||
        r.local_question_owner_comparison_required !== true ||
        typeof r.question_pdf_local_bytes_replayed !== 'boolean'
      )
        bad()
      const receipt = compactReceipt(r.receipt)
      const { year, number } = candidateIdentity(receipt)
      if (
        (!consolidated && year > 2021) ||
        year !== r.year ||
        number !== r.number ||
        receipt.external_question_id !== r.external_question_id ||
        (year === 2017 && number <= 5)
      )
        bad()
      if (
        consolidated &&
        (typeof r.current_queue_pair !== 'boolean' ||
          r.question_original_replay_status !==
            (r.question_pdf_local_bytes_replayed
              ? 'original_paper_bytes_and_page_bound_not_literal_owner_compared'
              : '2016_source_receipt_only_original_pdf_not_locally_available') ||
          (!r.question_pdf_local_bytes_replayed && year !== 2016))
      )
        bad()
      if (
        r.review_classification !== 'partial_direct_proposition' &&
        r.review_classification !== 'substantive_topic_context'
      )
        bad()
      add(
        r,
        receipt,
        r.book_code,
        false,
        r.review_classification === 'partial_direct_proposition'
          ? 'partial-direct'
          : 'topic-context'
      )
    }
  } else if (value.schema === 'private-reader-positive-manual-review-additions-v1' || v7) {
    exactKeys(value, [
      'schema',
      ...(v7
        ? []
        : [
            'scope',
            'direct_partial',
            'topic_only',
            'question_legacy_receipt_only',
            'question_original_pdf_replay',
            'requires_owner_local_question_compare',
            'requires_reader_local_preview'
          ]),
      'answer_key_used',
      'auto_tag',
      'count',
      'importable',
      'owner_reviewed',
      'owner_verified',
      'review_only',
      'rows',
      'source_review_sha256'
    ])
    // Same schema version has three observed, explicit scope variants. Unknown
    // scope labels fail closed; widening a future batch requires a scoped test.
    const early =
      v7?.early ?? value.scope === 'new 2016-19 round2 only, not prior consolidated batches'
    const years = v7
      ? v7.years
      : early
        ? [2016, 2017, 2018, 2019]
        : value.scope === 'new 2022,2023,2024,2026 round2 only; no 2025 or prior consolidated'
          ? [2022, 2023, 2024, 2026]
          : value.scope === 'distinct six-year round3 only, excluding 2025 and all prior samples'
            ? [2020, 2021, 2022, 2023, 2024, 2026]
            : []
    const rows = list(value.rows)
    if (
      !years.length ||
      value.answer_key_used !== false ||
      value.auto_tag !== false ||
      !hash(value.source_review_sha256) ||
      value.count !== rows.length ||
      (!v7 &&
        (value.requires_owner_local_question_compare !== true ||
          value.requires_reader_local_preview !== true ||
          !count(value.direct_partial) ||
          !count(value.topic_only) ||
          !count(value.question_legacy_receipt_only) ||
          !count(value.question_original_pdf_replay)))
    )
      bad()
    let direct = 0,
      topic = 0,
      legacy = 0,
      original = 0
    for (const row of rows) {
      const r = object(row)
      flags(r, true)
      exactKeys(r, [
        'book_code',
        'candidate_receipt_sha256',
        ...(early
          ? [
              'chapter_manifest_sha256',
              'priority_features',
              ...(v7 ? [] : ['question_source_proof'])
            ]
          : v7
            ? []
            : ['ranking_features']),
        'direct_partial_not_answer_verified',
        'edition',
        'exact_anchor',
        'exact_chapter_bytes_and_native_anchor_replay',
        'importable',
        'index_sha256',
        'judgment',
        'judgment_code',
        'microtheme_id',
        'number',
        'owner_reviewed',
        'owner_verified',
        'paragraph_id',
        'positive_topic_only',
        'query_sha256',
        'question_bytes_hash_and_page_verified',
        'question_exact_text_index_bound',
        'question_id',
        'question_owner_compared',
        'question_page',
        'question_text_sha256',
        'rank_priority',
        'receipt',
        'review_only',
        'source_pdf_sha256',
        'year'
      ])
      const receipt = compactReceipt(r.receipt)
      const { year, number } = candidateIdentity(receipt)
      if (
        !years.includes(year) ||
        (year === 2017 && number <= 5) ||
        year !== r.year ||
        number !== r.number ||
        receipt.external_question_id !== r.question_id ||
        receipt.question_page !== r.question_page ||
        receipt.paper_sha256 !== r.source_pdf_sha256 ||
        receipt.query_sha256 !== r.query_sha256 ||
        receipt.question_text_sha256 !== r.question_text_sha256 ||
        r.exact_chapter_bytes_and_native_anchor_replay !== true ||
        r.question_exact_text_index_bound !== true ||
        r.question_owner_compared !== false ||
        typeof r.question_bytes_hash_and_page_verified !== 'boolean' ||
        typeof r.edition !== 'string' ||
        !ORIGIN.test(r.edition) ||
        typeof r.judgment_code !== 'string' ||
        !ORIGIN.test(r.judgment_code) ||
        ![r.candidate_receipt_sha256, r.index_sha256, r.paragraph_id].every(hash) ||
        (early && !hash(r.chapter_manifest_sha256)) ||
        typeof r.rank_priority !== 'number' ||
        !Number.isFinite(r.rank_priority) ||
        r.rank_priority < 0 ||
        r.rank_priority > (early ? 1 : 2)
      )
        bad()
      const replayed = r.question_bytes_hash_and_page_verified
      if (
        (v7 && !replayed) ||
        (!v7 &&
          early &&
          r.question_source_proof !==
            (replayed
              ? 'original_pdf_bytes_and_page_bounds'
              : 'legacy_source_index_and_receipt_only_original_pdf_absent')) ||
        (!replayed && (!early || year !== 2016))
      )
        bad()
      if (r.judgment !== 'D' && r.judgment !== 'T') bad()
      const isDirect = r.judgment === 'D'
      if (r.direct_partial_not_answer_verified !== isDirect || r.positive_topic_only !== !isDirect)
        bad()
      const anchor = object(r.exact_anchor)
      exactKeys(anchor, [
        'bbox',
        'block_index',
        'book_id',
        'coordinate_system',
        'extraction_algorithm',
        'filename',
        'line_bboxes',
        'page',
        'page_height',
        'page_width',
        'paragraph_ordinal',
        'pdf_sha256',
        'split_index',
        'text_sha256'
      ])
      if (
        anchor.page !== receipt.page ||
        anchor.pdf_sha256 !== receipt.pdf_sha256 ||
        anchor.text_sha256 !== receipt.paragraph_text_sha256 ||
        anchor.book_id !== r.edition ||
        anchor.coordinate_system !== 'pymupdf-unrotated-top-left-pt' ||
        anchor.extraction_algorithm !== 'native-pymupdf-block-v1' ||
        typeof r.book_code !== 'string' ||
        !BOOK.test(r.book_code) ||
        typeof anchor.filename !== 'string' ||
        !/^[A-Za-z0-9_-]{1,64}\.pdf$/.test(anchor.filename) ||
        !anchor.filename.startsWith(r.book_code) ||
        ![anchor.block_index, anchor.paragraph_ordinal, anchor.split_index].every(count) ||
        typeof anchor.page_width !== 'number' ||
        !Number.isFinite(anchor.page_width) ||
        typeof anchor.page_height !== 'number' ||
        !Number.isFinite(anchor.page_height) ||
        anchor.page_width <= 0 ||
        anchor.page_height <= 0 ||
        !bbox(anchor.bbox, anchor.page_width, anchor.page_height) ||
        !Array.isArray(anchor.line_bboxes) ||
        !anchor.line_bboxes.length ||
        anchor.line_bboxes.length > 1000 ||
        !anchor.line_bboxes.every((b) =>
          bbox(b, anchor.page_width as number, anchor.page_height as number)
        )
      )
        bad()
      // Validate the bounded numeric diagnostics but never project any ranking feature,
      // code, filename or source text into the review candidate.
      if (!v7 || early) {
        const features = object(early ? r.priority_features : r.ranking_features)
        exactKeys(features, [
          'exact_named_anchor',
          'local_clause_score',
          'local_matched_terms',
          'local_option_relation',
          'local_phrase_coverage',
          'named_anchor_count',
          'paragraph_token_count',
          'stem_coverage',
          'support'
        ])
        if (
          typeof features.exact_named_anchor !== 'boolean' ||
          ![
            features.local_option_relation,
            features.local_phrase_coverage,
            features.stem_coverage
          ].every(unit) ||
          typeof features.local_clause_score !== 'number' ||
          !Number.isFinite(features.local_clause_score) ||
          features.local_clause_score < 0 ||
          features.local_clause_score > (early ? 1 : 2) ||
          ![
            features.local_matched_terms,
            features.named_anchor_count,
            features.paragraph_token_count
          ].every(count) ||
          (features.support !== 'review-priority' && features.support !== 'low')
        )
          bad()
      }
      if (isDirect) direct++
      else topic++
      if (replayed) original++
      else legacy++
      add(r, receipt, r.book_code, false, isDirect ? 'partial-direct' : 'topic-context', {
        nativeChapterAnchorReplayed: true,
        questionTextIndexBound: true,
        questionOriginalReplayStatus: replayed
          ? early && !v7
            ? 'original-paper-bound-not-owner-compared'
            : 'original-paper-replay-flag-only-not-owner-compared'
          : 'legacy-source-receipt-only',
        localOwnerComparisonRequired: true
      })
    }
    if (
      !v7 &&
      (direct !== value.direct_partial ||
        topic !== value.topic_only ||
        legacy !== value.question_legacy_receipt_only ||
        original !== value.question_original_pdf_replay)
    )
      bad()
  } else bad()
  return result
}
