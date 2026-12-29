/** GS-IV EN24 receipt view only. No source text, app identities or actions. */
import {
  MAINS_REVIEW_MAX_BYTES,
  strictJson,
  type MainsCounts,
  type MainsLabel
} from './mains-gs1-review-metadata'
type Obj = Record<string, unknown>
const SCHEMA = 'private-gs4-en24-independent-score-and-candidate-qa-v1'
const HASH = /^[a-f0-9]{64}$/
const EDITION =
  /^(?:ncert-class(?:0[6-9]|1[0-2])-en-[a-z0-9]{1,16}|ncert-class10-contemporary-india-ii-en-[a-z0-9]{1,16})$/
const LABELS = ['D', 'T', 'R', 'U'] as const
const YEARS = Array.from({ length: 11 }, (_, i) => i + 2016)
// One exact EN24 audited scope, not a generic Mains GS-IV family schema.
const EN24_ROSTER = new Set([
  '2016-Q1b-EN',
  '2016-Q2a-EN',
  '2016-Q2b-EN',
  '2017-Q3-EN',
  '2018-Q1a-EN',
  '2018-Q1b-EN',
  '2018-Q2a-EN',
  '2019-Q1a-EN',
  '2019-Q1b-EN',
  '2019-Q2a-EN',
  '2020-Q1a-EN',
  '2020-Q1b-EN',
  '2020-Q2a-EN',
  '2021-Q1a-EN',
  '2021-Q1b-EN',
  '2022-Q1a-EN',
  '2022-Q1b-EN',
  '2023-Q1a-EN',
  '2023-Q1b-EN',
  '2024-Q2a-EN',
  '2025-Q1a-EN',
  '2025-Q1b-EN',
  '2026-Q1b-EN',
  '2026-Q2a-EN'
])
const EN24_NONEXACT = new Set(['2024-Q2a-EN', '2025-Q1b-EN'])
const FLAGS = ['review_only', 'owner_verified', 'owner_reviewed', 'importable', 'no_join']
const DIGESTS = [
  'source_sha256',
  'frame_ppm_sha256',
  'frame_rgb_sha256',
  'crop_rgb_sha256',
  'reference_sha256',
  'raw_sha256',
  'ocr_sha256'
]
const SOURCE = [
  'scope',
  'year',
  ...DIGESTS,
  'physical_page',
  'complete_eos',
  'source_hold',
  'machine_hold',
  'numeric_sequence_equal',
  'strict',
  'convention'
]
const CANDIDATE = [
  'rank',
  'edition',
  'page',
  'paragraph',
  'index_sha256',
  'pdf_sha256',
  'text_sha256',
  'lexical_priority',
  'content_priority',
  'lexical_support',
  'label',
  'reason',
  ...FLAGS
]
type Metrics = {
  exact: boolean
  char_edits: number
  char_total: number
  word_edits: number
  word_total: number
}
type Totals = {
  exact: number
  char_edits: number
  char_total: number
  word_edits: number
  word_total: number
}
export type Gs4ReviewRow = {
  paper: 'GS-IV'
  language: 'en'
  year: number
  printedNumber: number
  subpart: string
  sourcePhysicalPage: number
  rank: number
  edition: string
  bookPage: number
  paragraphId: string
  label: MainsLabel
  paperSha256: string
  cropRgbSha256: string
  ocrSha256: string
  indexSha256: string
  bookPdfSha256: string
  paragraphTextSha256: string
  framePpmSha256: string
  frameRgbSha256: string
  referenceSha256: string
  rawSha256: string
  conventionOnly: boolean
}
export type Gs4Review = {
  schema: string
  rosterSha256: string
  rows: Gs4ReviewRow[]
  counts: MainsCounts
  sourceScopeCount: number
  excludedScopeCount: number
}
function bad(): never {
  throw Error('Invalid or unsupported Mains review metadata.')
}
function obj(v: unknown): Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v)) bad()
  return v as Obj
}
function exact(v: Obj, keys: string[]): void {
  if (Object.keys(v).length !== keys.length || keys.some((k) => !Object.hasOwn(v, k))) bad()
}
function hash(v: unknown): v is string {
  return typeof v === 'string' && HASH.test(v)
}
function int(v: unknown, lo = 0, hi = 100000): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi
}
function unit(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
}
function note(v: unknown, max = 3000, multiline = false): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= max &&
    Array.from(v).every((c) => {
      const n = c.codePointAt(0) ?? 0
      return (n >= 32 && n !== 127) || (multiline && (n === 9 || n === 10 || n === 13))
    })
  )
}
function flags(v: Obj): void {
  if (
    v.review_only !== true ||
    v.owner_verified !== false ||
    v.owner_reviewed !== false ||
    v.importable !== false ||
    v.no_join !== true
  )
    bad()
}
function consistent(m: Map<string, string>, k: string, v: string): void {
  if (m.has(k) && m.get(k) !== v) bad()
  m.set(k, v)
}
function metrics(v: unknown): Metrics {
  const x = obj(v)
  exact(x, ['exact', 'char_edits', 'char_total', 'word_edits', 'word_total'])
  if (
    typeof x.exact !== 'boolean' ||
    !int(x.char_edits) ||
    !int(x.char_total, 1) ||
    !int(x.word_edits) ||
    !int(x.word_total, 1) ||
    x.exact !== (x.char_edits === 0 && x.word_edits === 0)
  )
    bad()
  return x as Metrics
}
function metricEqual(a: Metrics, b: Metrics): boolean {
  return (
    a.exact === b.exact &&
    a.char_edits === b.char_edits &&
    a.char_total === b.char_total &&
    a.word_edits === b.word_edits &&
    a.word_total === b.word_total
  )
}
const zero = (): Totals => ({
  exact: 0,
  char_edits: 0,
  char_total: 0,
  word_edits: 0,
  word_total: 0
})
function add(t: Totals, m: Metrics): void {
  t.exact += Number(m.exact)
  t.char_edits += m.char_edits
  t.char_total += m.char_total
  t.word_edits += m.word_edits
  t.word_total += m.word_total
}
function checkTotals(v: unknown, t: Totals): void {
  const o = obj(v)
  const keys = Object.keys(t) as (keyof Totals)[]
  exact(o, keys)
  if (keys.some((k) => o[k] !== t[k])) bad()
}
function parseScope(x: Obj): { scope: string; year: number; number: number; subpart: string } {
  if (typeof x.scope !== 'string' || !int(x.year, 2016, 2026)) bad()
  const match = /^(20(?:1[6-9]|2[0-6]))-Q([1-9]|1[0-9]|20)([a-c]?)-EN$/.exec(x.scope)
  if (!match || Number(match[1]) !== x.year || !EN24_ROSTER.has(x.scope)) bad()
  return { scope: x.scope, year: x.year, number: Number(match[2]), subpart: match[3] }
}
function checkSource(x: Obj, yearSources: Obj): void {
  const s = parseScope(x)
  if (
    !DIGESTS.every((k) => hash(x[k])) ||
    x.source_sha256 !== yearSources[String(s.year)] ||
    x.physical_page !== 2 ||
    x.complete_eos !== true ||
    x.source_hold !== false ||
    x.machine_hold !== false ||
    x.numeric_sequence_equal !== true
  )
    bad()
  metrics(x.strict)
  metrics(x.convention)
}
export function parseMainsGs4Review(text: string): Gs4Review {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAINS_REVIEW_MAX_BYTES)
    bad()
  const top = obj(strictJson(text))
  exact(top, [
    'schema',
    'scope',
    'reference_freeze_doc',
    'reference_freeze_sha256',
    'source_runner_doc',
    'source_runner_doc_sha256',
    'raw_owner_drive_id',
    'raw_archive_sha256',
    'raw_archive_bytes',
    'score',
    'normalization_policy',
    'nonexact_excluded',
    'tag_aggregate',
    'limitations',
    ...FLAGS,
    'source_only_scorer',
    'source_only_metadata_tag_reproduction'
  ])
  flags(top)
  if (
    top.schema !== SCHEMA ||
    !['scope', 'limitations'].every((k) => note(top[k])) ||
    !['reference_freeze_doc', 'source_runner_doc', 'raw_owner_drive_id'].every((k) =>
      note(top[k], 100)
    ) ||
    !['reference_freeze_sha256', 'source_runner_doc_sha256', 'raw_archive_sha256'].every((k) =>
      hash(top[k])
    ) ||
    !int(top.raw_archive_bytes, 1, 1000000000) ||
    !note(top.source_only_scorer, 20000, true) ||
    !note(top.source_only_metadata_tag_reproduction, 20000, true)
  )
    bad()
  const norm = obj(top.normalization_policy)
  exact(norm, ['strict', 'convention'])
  if (!note(norm.strict) || !note(norm.convention)) bad()
  const score = obj(top.score)
  exact(score, [
    'schema',
    'rows',
    'scope_count',
    'source_holds',
    'machine_holds',
    'strict',
    'convention',
    'numeric_sequence_equal',
    'binding',
    'archive_sha256',
    'checkpoint_sha256',
    'preflight_sha256',
    'aggregate_sha256',
    ...FLAGS
  ])
  flags(score)
  if (
    score.schema !== 'private-gs4-en24-independent-score-v1' ||
    score.scope_count !== 24 ||
    score.source_holds !== 0 ||
    score.machine_holds !== 0 ||
    score.numeric_sequence_equal !== 24 ||
    !Array.isArray(score.rows) ||
    score.rows.length !== 24 ||
    score.archive_sha256 !== top.raw_archive_sha256 ||
    !['archive_sha256', 'checkpoint_sha256', 'preflight_sha256', 'aggregate_sha256'].every((k) =>
      hash(score[k])
    )
  )
    bad()
  const binding = obj(score.binding)
  exact(binding, [
    'frozen_literal_reference_sha256',
    'helper_sha256',
    'language',
    'manifest_sha256',
    'model_receipt_sha256',
    'model_revision',
    'preflight_sha256',
    'renderer',
    'runner_sha256',
    'source_sha256',
    'worker_sha256'
  ])
  if (
    binding.language !== 'en' ||
    binding.renderer !== '24.02.0' ||
    typeof binding.model_revision !== 'string' ||
    !/^[a-f0-9]{40}$/.test(binding.model_revision) ||
    binding.preflight_sha256 !== score.preflight_sha256 ||
    ![
      'frozen_literal_reference_sha256',
      'helper_sha256',
      'manifest_sha256',
      'model_receipt_sha256',
      'preflight_sha256',
      'runner_sha256',
      'worker_sha256'
    ].every((k) => hash(binding[k]))
  )
    bad()
  const sources = obj(binding.source_sha256)
  exact(sources, YEARS.map(String))
  if (!Object.values(sources).every(hash) || new Set(Object.values(sources)).size !== 11) bad()
  const sourceMap = new Map<string, Obj>(),
    frames = new Map<string, string>(),
    crops = new Map<string, string>(),
    strict = zero(),
    convention = zero(),
    exclusions = new Set<string>()
  for (const row of score.rows) {
    const r = obj(row)
    exact(r, SOURCE)
    checkSource(r, sources)
    const { scope, year } = parseScope(r)
    if (sourceMap.has(scope)) bad()
    sourceMap.set(scope, r)
    consistent(
      frames,
      [year, r.physical_page].join(':'),
      [r.frame_ppm_sha256, r.frame_rgb_sha256].join(':')
    )
    consistent(crops, String(r.crop_rgb_sha256), scope)
    const st = metrics(r.strict),
      co = metrics(r.convention)
    add(strict, st)
    add(convention, co)
    if (!co.exact) exclusions.add(scope)
  }
  if (
    sourceMap.size !== EN24_ROSTER.size ||
    !Array.from(EN24_ROSTER).every((scope) => sourceMap.has(scope))
  )
    bad()
  checkTotals(score.strict, strict)
  checkTotals(score.convention, convention)
  if (
    exclusions.size !== EN24_NONEXACT.size ||
    !Array.from(EN24_NONEXACT).every((scope) => exclusions.has(scope)) ||
    !Array.isArray(top.nonexact_excluded) ||
    top.nonexact_excluded.length !== 2 ||
    new Set(top.nonexact_excluded).size !== 2 ||
    !top.nonexact_excluded.every((k) => exclusions.has(k))
  )
    bad()
  const t = obj(top.tag_aggregate)
  exact(t, [
    'eligible',
    'nonempty',
    'proposal_count',
    'lexical_counts',
    'query_counts',
    'roster_sha256',
    'editions',
    'native_paragraphs',
    'semantic_sample_rule',
    'semantic_counts',
    'semantic_rows',
    'unjudged_pairs'
  ])
  if (
    t.eligible !== 22 ||
    t.nonempty !== 22 ||
    !int(t.proposal_count, 22, 264) ||
    !int(t.unjudged_pairs) ||
    t.unjudged_pairs !== t.proposal_count - 22 ||
    !hash(t.roster_sha256) ||
    !int(t.editions, 1, 1000) ||
    !int(t.native_paragraphs, 1, 1000000) ||
    !note(t.semantic_sample_rule) ||
    !Array.isArray(t.semantic_rows) ||
    t.semantic_rows.length !== 22
  )
    bad()
  const lexical = obj(t.lexical_counts)
  exact(lexical, ['review-priority', 'low'])
  if (
    !int(lexical['review-priority']) ||
    !int(lexical.low) ||
    lexical['review-priority'] + lexical.low !== t.proposal_count
  )
    bad()
  const actual: MainsCounts = { D: 0, T: 0, R: 0, U: 0 },
    queries: Record<string, number> = {},
    seen = new Set<string>(),
    editions = new Map<string, string>(),
    paragraphs = new Map<string, string>(),
    rows: Gs4ReviewRow[] = []
  let minimumProposals = 0
  const sampled = { 'review-priority': 0, low: 0 }
  for (const row of t.semantic_rows) {
    const r = obj(row)
    exact(r, [...SOURCE, ...CANDIDATE])
    flags(r)
    checkSource(r, sources)
    const { scope, year, number, subpart } = parseScope(r),
      bound = sourceMap.get(scope)
    if (
      !bound ||
      exclusions.has(scope) ||
      seen.has(scope) ||
      SOURCE.filter((k) => k !== 'strict' && k !== 'convention').some((k) => r[k] !== bound[k]) ||
      !metricEqual(metrics(r.strict), metrics(bound.strict)) ||
      !metricEqual(metrics(r.convention), metrics(bound.convention))
    )
      bad()
    if (
      !int(r.rank, 1, 12) ||
      typeof r.edition !== 'string' ||
      !EDITION.test(r.edition) ||
      !int(r.page, 1, 100000) ||
      !['paragraph', 'index_sha256', 'pdf_sha256', 'text_sha256'].every((k) => hash(r[k])) ||
      !unit(r.lexical_priority) ||
      !Array.isArray(r.content_priority) ||
      r.content_priority.length !== 3 ||
      !int(r.content_priority[0], 0, 1000) ||
      !int(r.content_priority[1], 0, 1000) ||
      !unit(r.content_priority[2]) ||
      (r.lexical_support !== 'low' && r.lexical_support !== 'review-priority') ||
      !LABELS.includes(r.label as MainsLabel) ||
      !note(r.reason, 500)
    )
      bad()
    // Each distinct nonempty query supplies one sample at its declared rank.
    minimumProposals += r.rank
    sampled[r.lexical_support]++
    if (
      minimumProposals > t.proposal_count ||
      sampled.low > lexical.low ||
      sampled['review-priority'] > lexical['review-priority']
    )
      bad()
    seen.add(scope)
    consistent(editions, r.edition, String(r.index_sha256))
    consistent(
      paragraphs,
      String(r.paragraph),
      [r.edition, r.pdf_sha256, r.page, r.text_sha256].join(':')
    )
    const label = r.label as MainsLabel
    actual[label]++
    queries[year] = (queries[year] ?? 0) + 1
    rows.push({
      paper: 'GS-IV',
      language: 'en',
      year,
      printedNumber: number,
      subpart,
      sourcePhysicalPage: r.physical_page as number,
      rank: r.rank,
      edition: r.edition,
      bookPage: r.page,
      paragraphId: String(r.paragraph),
      label,
      paperSha256: String(r.source_sha256),
      cropRgbSha256: String(r.crop_rgb_sha256),
      ocrSha256: String(r.ocr_sha256),
      indexSha256: String(r.index_sha256),
      bookPdfSha256: String(r.pdf_sha256),
      paragraphTextSha256: String(r.text_sha256),
      framePpmSha256: String(r.frame_ppm_sha256),
      frameRgbSha256: String(r.frame_rgb_sha256),
      referenceSha256: String(r.reference_sha256),
      rawSha256: String(r.raw_sha256),
      conventionOnly: !metrics(r.strict).exact
    })
  }
  const declared = obj(t.semantic_counts)
  exact(declared, [...LABELS])
  if (LABELS.some((k) => declared[k] !== actual[k])) bad()
  const qc = obj(t.query_counts)
  exact(qc, Object.keys(queries))
  if (
    Object.keys(queries).some((k) => qc[k] !== queries[k]) ||
    editions.size > (t.editions as number)
  )
    bad()
  return {
    schema: SCHEMA,
    rosterSha256: t.roster_sha256,
    rows,
    counts: actual,
    sourceScopeCount: 24,
    excludedScopeCount: 2
  }
}
