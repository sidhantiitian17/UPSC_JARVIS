/** Offline untrusted review metadata. A matching seal is not owner verification. */
import {
  candidateIdentity,
  compactReceipt,
  parseNcertReviewQueue,
  REVIEW_MAX_BYTES,
  type ReviewCandidate
} from './ncert-review-queue'
type Obj = Record<string, unknown>
type Lane = 'machine-whitespace-exact' | 'manual-punctuation-proposal'
type Judgment = 'D' | 'T' | 'R' | 'U'
const bundleSchema = 'private-reader-2025-semantic-review-bundle-v1'
const HASH = /^[a-f0-9]{64}$/
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const selection =
  'one highest lexical score per exact question, global across 44 pinned indexes; tie break paragraph ID; no question excluded after selection'
const scope = {
  'private-gs1-2025-next24-top23-independent-semantic-metadata-v1': {
    size: 23,
    low: 7,
    high: 37,
    minPage: 5,
    maxPage: 17,
    machine: 15,
    manual: 8,
    machineOrigin: 'indicocr-next24-frozen-reference-exact-2025',
    manualOrigin: 'manual-source-punctuation-proposal-2025-next24',
    proofs: [
      ['proof-0-12.json', 12],
      ['proof-12-23.json', 11]
    ],
    held: [17, 21, 22, 23, 24, 28, 32, 35]
  },
  'private-gs1-2025-wave2-top12-independent-semantic-metadata-v1': {
    size: 12,
    low: 38,
    high: 70,
    minPage: 19,
    maxPage: 31,
    machine: 12,
    manual: 0,
    machineOrigin: 'indicocr-wave2-17-frozen-reference-exact-2025',
    manualOrigin: '',
    proofs: [['proof-0-12.json', 12]],
    held: [39, 41, 42, 43, 45, 46, 49, 52, 53, 55, 57, 58, 60, 63, 68, 69]
  },
  'private-gs1-2025-wave3-top9-independent-semantic-metadata-v1': {
    size: 9,
    low: 71,
    high: 100,
    minPage: 33,
    maxPage: 43,
    machine: 9,
    manual: 0,
    machineOrigin: 'indicocr-wave3-15-frozen-reference-exact-2025',
    manualOrigin: '',
    proofs: [['proof-0-9.json', 9]],
    held: [75, 76, 79, 80, 82, 83, 84, 87, 91, 92, 93, 94, 95, 96, 97]
  },
  'private-gs1-2025-wave3-manual6-top6-independent-semantic-metadata-v1': {
    size: 6,
    low: 71,
    high: 100,
    minPage: 33,
    maxPage: 43,
    machine: 0,
    manual: 6,
    machineOrigin: '',
    manualOrigin: 'manual-source-punctuation-proposal-2025-wave3',
    proofs: [['proof-0-6.json', 6]],
    held: [75, 76, 79, 80, 82, 83, 84, 87, 91, 92, 93, 94, 95, 96, 97]
  }
} as const
function bad(): never {
  throw new Error('Invalid private semantic review bundle.')
}
function obj(v: unknown): Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v)) bad()
  return v as Obj
}
function exact(v: Obj, keys: readonly string[]): void {
  if (Object.keys(v).length !== keys.length || Object.keys(v).some((k) => !keys.includes(k))) bad()
}
function hash(v: unknown): v is string {
  return typeof v === 'string' && HASH.test(v)
}
function ident(v: unknown): v is string {
  return typeof v === 'string' && ID.test(v)
}
function bounded(v: unknown, max = 100000): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max
}
function flags(v: Obj): void {
  if (
    v.review_only !== true ||
    v.owner_reviewed !== false ||
    v.owner_verified !== false ||
    v.importable !== false
  )
    bad()
}
function text(v: unknown, max = REVIEW_MAX_BYTES): string {
  if (typeof v !== 'string' || v.length > max) bad()
  return v
}
function arr(v: unknown, n: number): unknown[] {
  if (!Array.isArray(v) || v.length !== n) bad()
  return v
}
async function digest(v: string): Promise<string> {
  const b = new TextEncoder().encode(v)
  return Array.from(
    new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(b).buffer)),
    (n) => n.toString(16).padStart(2, '0')
  ).join('')
}
function fmtFloat(v: unknown): string {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100000 || Object.is(v, -0)) bad()
  if (Number.isInteger(v)) return v.toFixed(1)
  // Source native coordinates are decimal PDF points; refuse unsupported exponents.
  const s = String(v)
  if (!/^\d+\.\d+$/.test(s)) bad()
  return s
}
function rect(v: unknown, w: number, h: number): string {
  const a = arr(v, 4)
  const parts = a.map(fmtFloat)
  const [x, y, r, b] = a as number[]
  if (x >= r || y >= b || r > w || b > h) bad()
  return '[' + parts.join(',') + ']'
}
// Python's source proof canonicalizes sorted anchor keys, with float points
// serialized as decimal including .0. Only this explicit native anchor is supported.
async function anchorHash(a: Obj): Promise<string> {
  exact(a, [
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
    !ident(a.book_id) ||
    !ident(a.filename) ||
    !/^[A-Za-z0-9_-]{1,64}\.pdf$/.test(a.filename) ||
    a.coordinate_system !== 'pymupdf-unrotated-top-left-pt' ||
    a.extraction_algorithm !== 'native-pymupdf-block-v1' ||
    !hash(a.pdf_sha256) ||
    !hash(a.text_sha256) ||
    !bounded(a.page) ||
    a.page < 1 ||
    !bounded(a.block_index) ||
    !bounded(a.paragraph_ordinal) ||
    !bounded(a.split_index) ||
    typeof a.page_width !== 'number' ||
    typeof a.page_height !== 'number' ||
    a.page_width <= 0 ||
    a.page_height <= 0 ||
    !Array.isArray(a.line_bboxes) ||
    !a.line_bboxes.length ||
    a.line_bboxes.length > 1000
  )
    bad()
  const w = a.page_width,
    h = a.page_height
  const canon =
    '{' +
    Object.keys(a)
      .sort()
      .map(
        (k) =>
          JSON.stringify(k) +
          ':' +
          (k === 'bbox'
            ? rect(a[k], w, h)
            : k === 'line_bboxes'
              ? '[' + (a[k] as unknown[]).map((x) => rect(x, w, h)).join(',') + ']'
              : k === 'page_width' || k === 'page_height'
                ? fmtFloat(a[k])
                : JSON.stringify(a[k]))
      )
      .join(',') +
    '}'
  return digest(canon)
}
function emptyCounts(): Record<Judgment, number> {
  return { D: 0, T: 0, R: 0, U: 0 }
}
function checkCounts(actual: unknown, expected: Record<Judgment, number>): void {
  const a = obj(actual)
  exact(a, ['D', 'T', 'R', 'U'])
  for (const k of Object.keys(expected) as Judgment[]) if (a[k] !== expected[k]) bad()
}
function rowFields(): string[] {
  return [
    'answer_claim',
    'book_code',
    'candidate_receipt_sha256',
    'edition',
    'exact_anchor_sha256',
    'external_question_id',
    'importable',
    'index_sha256',
    'judgment',
    'lane',
    'microtheme_id',
    'original_source_page',
    'original_source_pdf_sha256',
    'owner_reviewed',
    'owner_verified',
    'paragraph_id',
    'query_sha256',
    'question',
    'question_source_crop_sha256',
    'question_source_page',
    'question_source_sha256',
    'question_text_sha256',
    'question_version_id',
    'reason_code',
    'review_only',
    'source_anchor_exact',
    'source_metadata_sha256',
    'version_origin',
    'year'
  ]
}
async function readBatch(
  input: unknown,
  seenSchema: Set<string>,
  seenQuestions: Set<string>,
  paperSources: Set<string>
): Promise<ReviewCandidate[]> {
  const batch = obj(input)
  exact(batch, ['review_json', 'sealed_json', 'source_proofs'])
  const reviewText = text(batch.review_json),
    sealedText = text(batch.sealed_json)
  const review = obj(JSON.parse(reviewText))
  const sealed = obj(JSON.parse(sealedText))
  exact(review, [
    'aggregate',
    'answer_key_used',
    'auto_tags',
    'claim_qualification',
    'importable',
    'judgment_policy',
    'owner_reviewed',
    'owner_verified',
    'review_only',
    'rows',
    'schema',
    'sealed_sample_sha256',
    'selection',
    'source_catalog_sha256',
    'source_proof_pins'
  ])
  if (
    typeof review.schema !== 'string' ||
    !Object.hasOwn(scope, review.schema) ||
    seenSchema.has(review.schema)
  )
    bad()
  seenSchema.add(review.schema)
  const s = scope[review.schema as keyof typeof scope]
  if (
    review.owner_reviewed !== 0 ||
    review.owner_verified !== 0 ||
    review.importable !== false ||
    review.review_only !== true ||
    review.answer_key_used !== false ||
    review.auto_tags !== false ||
    review.selection !== selection ||
    !hash(review.source_catalog_sha256) ||
    !hash(review.sealed_sample_sha256) ||
    (await digest(sealedText)) !== review.sealed_sample_sha256
  )
    bad()
  text(review.claim_qualification, 2000)
  text(review.judgment_policy, 2000)
  exact(sealed, [
    'answer_key_used',
    'auto_tag',
    'catalog_sha256',
    'importable',
    'owner_reviewed',
    'owner_verified',
    'question_selection',
    'review_only',
    'rows'
  ])
  flags(sealed)
  if (
    sealed.auto_tag !== false ||
    sealed.answer_key_used !== false ||
    sealed.catalog_sha256 !== review.source_catalog_sha256 ||
    sealed.question_selection !== selection
  )
    bad()
  const rawReview = arr(review.rows, s.size),
    rawSealed = arr(sealed.rows, s.size),
    pins = obj(review.source_proof_pins),
    proofs = obj(batch.source_proofs)
  const names = s.proofs.map((x) => x[0])
  exact(pins, names)
  exact(proofs, names)
  const proofRows: unknown[] = []
  for (const [name, n] of s.proofs) {
    const proofText = text(proofs[name])
    if (!hash(pins[name]) || (await digest(proofText)) !== pins[name]) bad()
    proofRows.push(...arr(JSON.parse(proofText), n))
  }
  const result: ReviewCandidate[] = []
  const totals = emptyCounts(),
    machine = emptyCounts(),
    manual = emptyCounts()
  let machineN = 0,
    manualN = 0
  const localIds = new Set<number>()
  for (let i = 0; i < s.size; i++) {
    const r = obj(rawReview[i]),
      v = obj(rawSealed[i]),
      p = obj(proofRows[i])
    exact(r, rowFields())
    flags(r)
    exact(v, [
      'anchor',
      'book_code',
      'candidate_receipt_sha256',
      'index_sha256',
      'lane',
      'paragraph_id',
      'question',
      'score',
      'source_metadata_sha256'
    ])
    const q = obj(v.question),
      a = obj(v.anchor)
    flags(q)
    const manualExtra = v.lane === 'manual-punctuation-proposal'
    exact(q, [
      'external_question_id',
      'frozen_reference_sha256',
      'importable',
      'language',
      'owner_reviewed',
      'owner_verified',
      'query_sha256',
      'question',
      'question_page',
      'question_text_sha256',
      'question_version_id',
      'review_only',
      'source_crop_sha256',
      'source_pdf_sha256',
      'version_origin',
      'year',
      ...(manualExtra
        ? ['machine_reference_exact', 'manual_proposal_receipt_sha256', 'prior_raw_ocr_sha256']
        : ['qa_receipt_sha256'])
    ])
    exact(p, [
      'candidate_receipt_sha256',
      'lane',
      'paragraph_id',
      'question',
      'question_text_sha256',
      'source_anchor_exact',
      'source_pdf_sha256',
      'source_question_page',
      'source_question_sha256'
    ])
    const n = q.question
    if (
      !bounded(n, 100) ||
      n < s.low ||
      n > s.high ||
      (s.held as readonly number[]).includes(n) ||
      localIds.has(n) ||
      q.language !== 'en' ||
      q.year !== 2025 ||
      !bounded(q.question_page) ||
      q.question_page < s.minPage ||
      q.question_page > s.maxPage ||
      q.question_page % 2 !== 1
    )
      bad()
    localIds.add(n)
    const lane = v.lane
    if (lane !== 'machine-whitespace-exact' && lane !== 'manual-punctuation-proposal') bad()
    if (
      q.version_origin !==
        (lane === 'machine-whitespace-exact' ? s.machineOrigin : s.manualOrigin) ||
      !q.version_origin ||
      (manualExtra &&
        (lane !== 'manual-punctuation-proposal' ||
          q.machine_reference_exact !== false ||
          !hash(q.manual_proposal_receipt_sha256) ||
          !hash(q.prior_raw_ocr_sha256))) ||
      (!manualExtra && !hash(q.qa_receipt_sha256))
    )
      bad()
    if (
      ![
        v.candidate_receipt_sha256,
        v.index_sha256,
        v.paragraph_id,
        v.source_metadata_sha256,
        q.frozen_reference_sha256,
        q.query_sha256,
        q.question_text_sha256,
        q.question_version_id,
        q.source_crop_sha256,
        q.source_pdf_sha256
      ].every(hash) ||
      typeof v.score !== 'number' ||
      !Number.isFinite(v.score) ||
      v.score < 0 ||
      v.score > 100000 ||
      !ident(r.reason_code) ||
      typeof v.book_code !== 'string' ||
      !/^[A-Za-z0-9_-]{1,16}$/.test(v.book_code)
    )
      bad()
    if (
      r.answer_claim !== false ||
      r.microtheme_id !== null ||
      r.source_anchor_exact !== true ||
      p.source_anchor_exact !== true ||
      r.lane !== lane ||
      p.lane !== lane ||
      r.question !== n ||
      p.question !== n ||
      r.year !== 2025 ||
      r.external_question_id !== q.external_question_id ||
      r.version_origin !== q.version_origin ||
      r.query_sha256 !== q.query_sha256 ||
      r.question_version_id !== q.question_version_id ||
      r.question_text_sha256 !== q.question_text_sha256 ||
      p.question_text_sha256 !== q.question_text_sha256 ||
      r.question_source_page !== q.question_page ||
      p.source_question_page !== q.question_page ||
      r.question_source_sha256 !== q.source_pdf_sha256 ||
      p.source_question_sha256 !== q.source_pdf_sha256 ||
      r.question_source_crop_sha256 !== q.source_crop_sha256 ||
      r.source_metadata_sha256 !== v.source_metadata_sha256 ||
      r.candidate_receipt_sha256 !== v.candidate_receipt_sha256 ||
      p.candidate_receipt_sha256 !== v.candidate_receipt_sha256 ||
      r.paragraph_id !== v.paragraph_id ||
      p.paragraph_id !== v.paragraph_id ||
      r.index_sha256 !== v.index_sha256 ||
      r.book_code !== v.book_code ||
      r.edition !== a.book_id ||
      r.original_source_page !== a.page ||
      r.original_source_pdf_sha256 !== a.pdf_sha256 ||
      p.source_pdf_sha256 !== a.pdf_sha256 ||
      !hash(r.exact_anchor_sha256) ||
      (await anchorHash(a)) !== r.exact_anchor_sha256 ||
      typeof a.filename !== 'string' ||
      !a.filename.startsWith(v.book_code)
    )
      bad()
    const receipt = compactReceipt({
      external_question_id: q.external_question_id,
      version_origin: q.version_origin,
      question_text_sha256: q.question_text_sha256,
      question_version_id: q.question_version_id,
      query_sha256: q.query_sha256,
      paper_sha256: q.source_pdf_sha256,
      question_page: q.question_page,
      pdf_sha256: a.pdf_sha256,
      page: a.page,
      paragraph_text_sha256: a.text_sha256
    })
    const identity = candidateIdentity(receipt)
    if (
      identity.year !== 2025 ||
      identity.number !== n ||
      seenQuestions.has(receipt.external_question_id)
    )
      bad()
    seenQuestions.add(receipt.external_question_id)
    paperSources.add(receipt.paper_sha256)
    if (paperSources.size !== 1) bad()
    const judgment = r.judgment
    if (judgment !== 'D' && judgment !== 'T' && judgment !== 'R' && judgment !== 'U') bad()
    totals[judgment]++
    if (lane === 'machine-whitespace-exact') {
      machine[judgment]++
      machineN++
    } else {
      manual[judgment]++
      manualN++
    }
    if (judgment === 'D' || judgment === 'T')
      result.push({
        receipt,
        bookCode: v.book_code,
        year: 2025,
        number: n,
        independentReview: judgment === 'D' ? 'partial-direct' : 'topic-context',
        sourceProof: {
          nativeChapterAnchorReplayed: true,
          questionTextIndexBound: true,
          questionOriginalReplayStatus: 'source-crop-metadata-bound-not-owner-compared',
          localOwnerComparisonRequired: true
        },
        transcriptProvenance: {
          lane: lane as Lane,
          sourceCropSha256: q.source_crop_sha256 as string,
          sourceMetadataSha256: v.source_metadata_sha256 as string,
          frozenReferenceSha256: q.frozen_reference_sha256 as string
        }
      })
  }
  const agg = obj(review.aggregate)
  exact(agg, [
    'distinct_questions',
    'exact_source_anchor_replays',
    'positive_pairs',
    'total',
    ...(s.machine ? ['machine'] : []),
    ...(s.manual ? ['manual'] : [])
  ])
  if (
    machineN !== s.machine ||
    manualN !== s.manual ||
    agg.distinct_questions !== s.size ||
    agg.exact_source_anchor_replays !== s.size ||
    agg.positive_pairs !== result.length
  )
    bad()
  checkCounts(agg.total, totals)
  if (s.machine) checkCounts(agg.machine, machine)
  if (s.manual) checkCounts(agg.manual, manual)
  return result
}
/** Existing sync schemas remain unchanged; only explicit sealed 2025 bundles use WebCrypto. */
export async function parseNcertReviewQueueFile(input: string): Promise<ReviewCandidate[]> {
  if (input.length > REVIEW_MAX_BYTES || new TextEncoder().encode(input).length > REVIEW_MAX_BYTES)
    bad()
  const v = obj(JSON.parse(input))
  if (v.schema !== bundleSchema) return parseNcertReviewQueue(input)
  exact(v, ['schema', 'review_only', 'owner_reviewed', 'owner_verified', 'importable', 'batches'])
  flags(v)
  if (!Array.isArray(v.batches) || !v.batches.length || v.batches.length > 4) bad()
  const result: ReviewCandidate[] = [],
    schemas = new Set<string>(),
    questions = new Set<string>(),
    paperSources = new Set<string>()
  for (const b of v.batches) result.push(...(await readBatch(b, schemas, questions, paperSources)))
  return result
}
