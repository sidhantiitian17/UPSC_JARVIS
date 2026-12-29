/** Read-only, untrusted Mains GS-I English semantic receipt metadata.
 * No app identity mapping, source comparison, question/paragraph text or writes.
 */
export const MAINS_REVIEW_MAX_BYTES = 512 * 1024
export const MAINS_REVIEW_PAGE_SIZE = 20
const MAX_ROWS = 256
const MAX_NODES = 50_000
const YEARS = [2020, 2021, 2025, 2026] as const
const LABELS = ['D', 'T', 'R', 'U'] as const
const HASH = /^[a-f0-9]{64}$/
const EDITION =
  /^(?:ncert-class(?:0[6-9]|1[0-2])-en-[a-z0-9]{1,16}|ncert-class10-contemporary-india-ii-en-[a-z0-9]{1,16})$/
type Obj = Record<string, unknown>
export type MainsLabel = (typeof LABELS)[number]
export type MainsCounts = Record<MainsLabel, number>
type Year = (typeof YEARS)[number]
export type MainsReviewRow = {
  paper: 'GS-I'
  language: 'en'
  year: Year
  printedNumber: number
  rank: number
  edition: string
  bookPage: number
  paragraphId: string
  label: MainsLabel
  sourceSlotHash: string
  paperSha256: string
  cropRgbSha256: string
  ocrSha256: string
  indexSha256: string
  bookPdfSha256: string
  paragraphTextSha256: string
}
export type MainsReview = {
  schema: string
  rosterSha256: string
  rows: MainsReviewRow[]
  counts: MainsCounts
}
const FLAGS = ['review_only', 'owner_reviewed', 'owner_verified', 'importable']
const BASE = ['schema', 'scope', 'machine_roster_sha256', 'rows', ...FLAGS]
const ROW = [
  'year',
  'question_id',
  'slot',
  'ocr_sha256',
  'source_sha256',
  'crop_rgb_sha256',
  'rank',
  'edition',
  'page',
  'paragraph',
  'index_sha256',
  'pdf_sha256',
  'text_sha256',
  'lexical_priority',
  'label',
  'reason',
  'no_join',
  ...FLAGS
]
const FIRST = 'gsi-english-ncert-bounded-semantic-sample-v1'
const SECOND = 'gsi-english-ncert-semantic-sample-expansion-v1'
const THIRD = 'gsi-english-ncert-semantic-expansion-round3-v1'
const STRATIFIED = 'gsi-en-low-priority-stratified-semantic-review-v1'
const HIGH: Record<string, { prior: string; combined: string }> = {
  'gsi-en-low-priority-high-cue-round2-semantic-review-v1': {
    prior: 'prior_165_total',
    combined: 'combined_261_total'
  },
  'gsi-en-low-priority-high-cue-round3-semantic-review-v1': {
    prior: 'prior_261_total',
    combined: 'combined_357_total'
  },
  'gsi-en-low-priority-high-cue-round4-semantic-review-v1': {
    prior: 'prior_357_total',
    combined: 'combined_453_total'
  },
  'gsi-en-low-priority-high-cue-round5-semantic-review-v1': {
    prior: 'prior_453_total',
    combined: 'combined_549_total'
  }
}
function bad(): never {
  throw new Error('Invalid or unsupported Mains review metadata.')
}
function object(v: unknown): Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v)) bad()
  return v as Obj
}
function exact(v: Obj, keys: string[]): void {
  if (Object.keys(v).length !== keys.length || keys.some((k) => !Object.hasOwn(v, k))) bad()
}
function string(v: unknown, max = 2000): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= max &&
    !Array.from(v).some((c) => {
      const cp = c.codePointAt(0) ?? 0
      return cp < 32 || cp === 127
    })
  )
}
function int(v: unknown, lo = 0, hi = 100000): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi
}
function unit(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
}
function hash(v: unknown): v is string {
  return typeof v === 'string' && HASH.test(v)
}
function hashes(v: unknown): void {
  if (
    !Array.isArray(v) ||
    v.length < 1 ||
    v.length > 16 ||
    !v.every(hash) ||
    new Set(v).size !== v.length
  )
    bad()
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
function note(v: unknown): void {
  if (string(v, 3000)) return
  if (!Array.isArray(v) || !v.length || v.length > 16 || !v.every((x) => string(x, 3000))) bad()
}
function labelDescriptions(v: unknown): void {
  const obj = object(v)
  exact(obj, [...LABELS])
  if (!LABELS.every((k) => string(obj[k], 200))) bad()
}
const zero = (): MainsCounts => ({ D: 0, T: 0, R: 0, U: 0 })
function counts(v: unknown): MainsCounts {
  const obj = object(v)
  exact(obj, [...LABELS])
  if (!LABELS.every((k) => int(obj[k]))) bad()
  return obj as MainsCounts
}
const sum = (v: MainsCounts): number => LABELS.reduce((n, k) => n + v[k], 0)
const same = (a: MainsCounts, b: MainsCounts): boolean => LABELS.every((k) => a[k] === b[k])
function add(a: MainsCounts, b: MainsCounts): MainsCounts {
  return { D: a.D + b.D, T: a.T + b.T, R: a.R + b.R, U: a.U + b.U }
}
function verifyTotal(
  top: Obj,
  countKey: string,
  totalKey: string,
  rows: MainsReviewRow[]
): MainsCounts {
  const got = zero(),
    byYear = Object.fromEntries(YEARS.map((y) => [y, zero()])) as Record<Year, MainsCounts>
  for (const r of rows) {
    got[r.label]++
    byYear[r.year][r.label]++
  }
  const declared = object(top[countKey])
  exact(declared, YEARS.map(String))
  if (
    !YEARS.every((y) => same(byYear[y], counts(declared[String(y)]))) ||
    !same(got, counts(top[totalKey]))
  )
    bad()
  return got
}

/** JSON.parse discards repeated keys. Detect them before projecting metadata.
 * Bounded recursion and token count also refuse pathological nesting.
 */
export function strictJson(text: string): unknown {
  let pos = 0,
    nodes = 0
  const ws = (): void => {
    while (pos < text.length && /[ \n\r\t]/.test(text[pos])) pos++
  }
  function readString(): string {
    if (text[pos] !== '"') bad()
    const start = pos++
    while (pos < text.length) {
      const c = text[pos++]
      if (c === '\\') {
        pos++
        continue
      }
      if (c === '"') return JSON.parse(text.slice(start, pos))
    }
    return bad()
  }
  function walk(depth: number): void {
    if (depth > 24 || ++nodes > MAX_NODES) bad()
    ws()
    const c = text[pos]
    if (c === '{') {
      pos++
      ws()
      const seen = new Set<string>()
      if (text[pos] === '}') {
        pos++
        return
      }
      for (;;) {
        ws()
        const name = readString()
        if (seen.has(name)) bad()
        seen.add(name)
        ws()
        if (text[pos++] !== ':') bad()
        walk(depth + 1)
        ws()
        const sep = text[pos++]
        if (sep === '}') return
        if (sep !== ',') bad()
      }
    }
    if (c === '[') {
      pos++
      ws()
      if (text[pos] === ']') {
        pos++
        return
      }
      for (;;) {
        walk(depth + 1)
        ws()
        const sep = text[pos++]
        if (sep === ']') return
        if (sep !== ',') bad()
      }
    }
    if (c === '"') {
      readString()
      return
    }
    const start = pos
    while (pos < text.length && !/[,}\] \n\r\t]/.test(text[pos])) pos++
    if (start === pos) bad()
  }
  walk(0)
  ws()
  if (pos !== text.length) bad()
  return JSON.parse(text)
}

function consistent(map: Map<string, string>, key: string, value: string): void {
  if (map.has(key) && map.get(key) !== value) bad()
  map.set(key, value)
}

export function parseMainsGs1Review(text: string): MainsReview {
  if (
    text.length > MAINS_REVIEW_MAX_BYTES ||
    new TextEncoder().encode(text).length > MAINS_REVIEW_MAX_BYTES
  )
    bad()
  const top = object(strictJson(text))
  flags(top)
  if (
    !string(top.scope, 3000) ||
    !hash(top.machine_roster_sha256) ||
    typeof top.schema !== 'string'
  )
    bad()
  const schema = top.schema
  let countKey = 'counts',
    totalKey = 'total'
  // Only these exact historic receipt shapes. Never infer family from free text.
  if (schema === FIRST) {
    exact(top, [
      ...BASE,
      'machine_proposal_count',
      'priority_pool',
      'independent_judgments',
      'labels',
      'counts',
      'total',
      'warnings'
    ])
    if (
      !int(top.machine_proposal_count, 1) ||
      !int(top.priority_pool, 1, top.machine_proposal_count) ||
      !int(top.independent_judgments, 1, top.priority_pool)
    )
      bad()
    labelDescriptions(top.labels)
    note(top.warnings)
  } else if (schema === SECOND) {
    exact(top, [
      ...BASE,
      'machine_proposal_count',
      'prior_24_receipt_sha256',
      'remaining_priority_after_expansion',
      'low_priority_unjudged',
      'additional_counts',
      'additional_total',
      'combined_60_total',
      'overlap',
      'app_bridge_check',
      'limits'
    ])
    if (
      !int(top.machine_proposal_count, 1) ||
      !hash(top.prior_24_receipt_sha256) ||
      !int(top.remaining_priority_after_expansion) ||
      !int(top.low_priority_unjudged) ||
      top.overlap !== 0
    )
      bad()
    const b = object(top.app_bridge_check)
    exact(b, [
      'checked_local_heads',
      'existing_preview',
      'compatibility',
      'reason',
      'future_mains_metadata'
    ])
    if (
      b.compatibility !== false ||
      !Array.isArray(b.checked_local_heads) ||
      !b.checked_local_heads.length ||
      b.checked_local_heads.length > 8 ||
      !b.checked_local_heads.every((x) => typeof x === 'string' && /^[a-f0-9]{40}$/.test(x)) ||
      !['existing_preview', 'reason', 'future_mains_metadata'].every((k) => string(b[k], 3000))
    )
      bad()
    countKey = 'additional_counts'
    totalKey = 'additional_total'
    note(top.limits)
  } else if (schema === THIRD) {
    exact(top, [
      ...BASE,
      'machine_proposal_count',
      'previous_receipts_sha256',
      'prior_60_total',
      'review_priority_pool',
      'review_priority_remaining',
      'low_priority_unjudged',
      'additional_counts',
      'additional_total',
      'combined_117_total',
      'duplicate_prior_identity_count',
      'labels',
      'limits'
    ])
    if (
      !int(top.machine_proposal_count, 1) ||
      !int(top.review_priority_pool, 1, top.machine_proposal_count) ||
      !int(top.review_priority_remaining) ||
      !int(top.low_priority_unjudged) ||
      top.duplicate_prior_identity_count !== 0
    )
      bad()
    hashes(top.previous_receipts_sha256)
    labelDescriptions(top.labels)
    note(top.limits)
    countKey = 'additional_counts'
    totalKey = 'additional_total'
  } else if (schema === STRATIFIED) {
    exact(top, [
      ...BASE,
      'sample_seal_sha256',
      'previous_priority_sha256',
      'prior_priority_total',
      'additional_low_priority_judgments',
      'low_priority_unjudged_remaining',
      'counts',
      'total',
      'duplicate_prior_pair_id_count',
      'distinct_year_question_count',
      'limits'
    ])
    if (
      !hash(top.sample_seal_sha256) ||
      !hash(top.previous_priority_sha256) ||
      !int(top.additional_low_priority_judgments, 1, MAX_ROWS) ||
      !int(top.low_priority_unjudged_remaining) ||
      top.duplicate_prior_pair_id_count !== 0 ||
      !int(top.distinct_year_question_count, 1, MAX_ROWS)
    )
      bad()
    counts(top.prior_priority_total)
    note(top.limits)
  } else if (Object.hasOwn(HIGH, schema)) {
    const { prior, combined } = HIGH[schema]
    exact(top, [
      ...BASE,
      'sample_seal_sha256',
      'previous_receipts_sha256',
      prior,
      'additional_low_priority_judgments',
      'low_priority_unjudged_remaining',
      'counts',
      'total',
      combined,
      'duplicate_prior_pair_id_count',
      'limits'
    ])
    if (
      !hash(top.sample_seal_sha256) ||
      !int(top.additional_low_priority_judgments, 1, MAX_ROWS) ||
      !int(top.low_priority_unjudged_remaining) ||
      top.duplicate_prior_pair_id_count !== 0
    )
      bad()
    hashes(top.previous_receipts_sha256)
    counts(top[prior])
    counts(top[combined])
    note(top.limits)
  } else bad()
  if (!Array.isArray(top.rows) || !top.rows.length || top.rows.length > MAX_ROWS) bad()
  const rows: MainsReviewRow[] = [],
    seen = new Set<string>(),
    question = new Map<string, string>(),
    slots = new Map<string, string>(),
    editions = new Map<string, string>(),
    anchors = new Map<string, string>(),
    paperYears = new Map<string, string>(),
    ranks = new Map<string, string>(),
    paragraphIds = new Map<string, string>()
  for (const value of top.rows) {
    const r = object(value)
    exact(r, schema === SECOND ? [...ROW, 'content_priority'] : ROW)
    flags(r)
    if (
      r.no_join !== true ||
      !int(r.year) ||
      !YEARS.includes(r.year as Year) ||
      !int(r.question_id, 1, 20) ||
      !int(r.rank, 1, 12) ||
      !int(r.page, 1, 100000) ||
      !string(r.edition, 100) ||
      !EDITION.test(r.edition) ||
      !hash(r.slot) ||
      !hash(r.source_sha256) ||
      !hash(r.crop_rgb_sha256) ||
      !hash(r.ocr_sha256) ||
      !hash(r.paragraph) ||
      !hash(r.index_sha256) ||
      !hash(r.pdf_sha256) ||
      !hash(r.text_sha256) ||
      !unit(r.lexical_priority) ||
      !LABELS.includes(r.label as MainsLabel) ||
      !string(r.reason, 500)
    )
      bad()
    if (schema === SECOND) {
      const p = r.content_priority
      if (
        !Array.isArray(p) ||
        p.length !== 4 ||
        !int(p[0], 0, 1000) ||
        !int(p[1], 0, 1000) ||
        !unit(p[2]) ||
        !unit(p[3])
      )
        bad()
    }
    const qid = [r.year, r.question_id].join(':')
    const aid = [r.edition, r.page, r.paragraph].join(':')
    const pair = [qid, aid].join(':')
    if (seen.has(pair)) bad()
    seen.add(pair)
    consistent(paperYears, String(r.year), r.source_sha256)
    consistent(ranks, [qid, r.rank].join(':'), aid)
    consistent(
      paragraphIds,
      r.paragraph,
      [r.edition, r.pdf_sha256, r.page, r.text_sha256].join(':')
    )
    consistent(question, qid, [r.slot, r.source_sha256, r.crop_rgb_sha256, r.ocr_sha256].join(':'))
    consistent(slots, r.slot, qid)
    consistent(editions, r.edition, r.index_sha256)
    consistent(anchors, aid, [r.pdf_sha256, r.text_sha256].join(':'))
    rows.push({
      paper: 'GS-I',
      language: 'en',
      year: r.year as Year,
      printedNumber: r.question_id,
      rank: r.rank,
      edition: r.edition,
      bookPage: r.page,
      paragraphId: r.paragraph,
      label: r.label as MainsLabel,
      sourceSlotHash: r.slot,
      paperSha256: r.source_sha256,
      cropRgbSha256: r.crop_rgb_sha256,
      ocrSha256: r.ocr_sha256,
      indexSha256: r.index_sha256,
      bookPdfSha256: r.pdf_sha256,
      paragraphTextSha256: r.text_sha256
    })
  }
  const actual = verifyTotal(top, countKey, totalKey, rows)
  if (schema === FIRST && top.independent_judgments !== rows.length) bad()
  if (schema === SECOND) {
    const combined = counts(top.combined_60_total)
    if (
      LABELS.some((l) => combined[l] < actual[l]) ||
      sum(combined) +
        (top.remaining_priority_after_expansion as number) +
        (top.low_priority_unjudged as number) !==
        top.machine_proposal_count
    )
      bad()
  }
  if (schema === THIRD) {
    const combined = counts(top.combined_117_total)
    if (
      !same(combined, add(counts(top.prior_60_total), actual)) ||
      sum(combined) + (top.review_priority_remaining as number) !== top.review_priority_pool ||
      (top.review_priority_pool as number) + (top.low_priority_unjudged as number) !==
        top.machine_proposal_count
    )
      bad()
  }
  if (
    schema === STRATIFIED &&
    (top.additional_low_priority_judgments !== rows.length ||
      top.distinct_year_question_count !== question.size)
  )
    bad()
  if (Object.hasOwn(HIGH, schema)) {
    const { prior, combined } = HIGH[schema]
    if (
      top.additional_low_priority_judgments !== rows.length ||
      !same(counts(top[combined]), add(counts(top[prior]), actual))
    )
      bad()
  }
  return { schema, rosterSha256: top.machine_roster_sha256, rows, counts: actual }
}
