import { describe, it, expect } from 'vitest'
import { parseMainsGs1Review, MAINS_REVIEW_MAX_BYTES } from './mains-gs1-review-metadata'

const h = (n: string): string => n.repeat(64)
const years = [2020, 2021, 2025, 2026]
type FixtureRow = {
  year: number
  question_id: number
  rank: number
  paragraph: string
  [key: string]: unknown
}
type FixtureCommon = { rows: FixtureRow[]; [key: string]: unknown }
type TestTotals = { D: number; T: number; R: number; U: number }
type CountedFixture = FixtureCommon & {
  counts: Record<number, TestTotals>
  total: TestTotals
  additional_low_priority_judgments: number
  distinct_year_question_count: number
}
function fixtureRows(): FixtureRow[] {
  return years.map((year, i) => ({
    year,
    question_id: i + 1,
    rank: 1,
    edition: 'ncert-class06-en-fixture',
    page: 2,
    paragraph: h('a'),
    source_sha256: h(String(i + 1)),
    crop_rgb_sha256: h(String(i + 1)),
    ocr_sha256: h(String(i + 1)),
    slot: h(String(i + 1)),
    index_sha256: h('b'),
    pdf_sha256: h('c'),
    text_sha256: h('d'),
    lexical_priority: 0.2,
    label: ['D', 'T', 'R', 'U'][i],
    reason: 'Invented metadata only',
    review_only: true,
    owner_reviewed: false,
    owner_verified: false,
    importable: false,
    no_join: true
  }))
}
const counts = {
  2020: { D: 1, T: 0, R: 0, U: 0 },
  2021: { D: 0, T: 1, R: 0, U: 0 },
  2025: { D: 0, T: 0, R: 1, U: 0 },
  2026: { D: 0, T: 0, R: 0, U: 1 }
}
const total = { D: 1, T: 1, R: 1, U: 1 }
const common = (): FixtureCommon => ({
  scope: 'Invented English-only metadata scope',
  machine_roster_sha256: h('e'),
  review_only: true,
  owner_reviewed: false,
  owner_verified: false,
  importable: false,
  rows: fixtureRows()
})
const low = (round = 5): FixtureCommon => {
  const prior = [0, 0, 165, 261, 357, 453][round]
  return {
    ...common(),
    schema: `gsi-en-low-priority-high-cue-round${round}-semantic-review-v1`,
    sample_seal_sha256: h('f'),
    previous_receipts_sha256: [h('a')],
    ['prior_' + prior + '_total']: { D: prior, T: 0, R: 0, U: 0 },
    additional_low_priority_judgments: 4,
    low_priority_unjudged_remaining: 100,
    counts,
    total,
    ['combined_' + (prior + 96) + '_total']: { D: prior + 1, T: 1, R: 1, U: 1 },
    duplicate_prior_pair_id_count: 0,
    limits: ['Invented limits']
  }
}
const stratum = (): CountedFixture => ({
  ...common(),
  schema: 'gsi-en-low-priority-stratified-semantic-review-v1',
  sample_seal_sha256: h('f'),
  previous_priority_sha256: h('a'),
  prior_priority_total: { D: 1, T: 0, R: 0, U: 0 },
  additional_low_priority_judgments: 4,
  low_priority_unjudged_remaining: 10,
  counts,
  total,
  duplicate_prior_pair_id_count: 0,
  distinct_year_question_count: 4,
  limits: ['Invented limits']
})
const first = (): FixtureCommon => ({
  ...common(),
  schema: 'gsi-english-ncert-bounded-semantic-sample-v1',
  machine_proposal_count: 10,
  priority_pool: 8,
  independent_judgments: 4,
  labels: { D: 'Partial', T: 'Context', R: 'Reject', U: 'Unresolved' },
  counts,
  total,
  warnings: 'Invented warning'
})
const second = (): FixtureCommon => ({
  ...common(),
  schema: 'gsi-english-ncert-semantic-sample-expansion-v1',
  machine_proposal_count: 20,
  prior_24_receipt_sha256: h('f'),
  remaining_priority_after_expansion: 2,
  low_priority_unjudged: 10,
  additional_counts: counts,
  additional_total: total,
  combined_60_total: { D: 2, T: 2, R: 2, U: 2 },
  overlap: 0,
  rows: fixtureRows().map((x) => ({ ...x, content_priority: [1, 2, 0.5, 0.2] })),
  app_bridge_check: {
    checked_local_heads: ['a'.repeat(40)],
    existing_preview: 'Invented path',
    compatibility: false,
    reason: 'Invented gap',
    future_mains_metadata: 'Invented description'
  },
  limits: 'Invented limits'
})
const third = (): FixtureCommon => ({
  ...common(),
  schema: 'gsi-english-ncert-semantic-expansion-round3-v1',
  machine_proposal_count: 20,
  previous_receipts_sha256: [h('a')],
  prior_60_total: { D: 1, T: 1, R: 1, U: 1 },
  review_priority_pool: 8,
  review_priority_remaining: 0,
  low_priority_unjudged: 12,
  additional_counts: counts,
  additional_total: total,
  combined_117_total: { D: 2, T: 2, R: 2, U: 2 },
  duplicate_prior_identity_count: 0,
  labels: { D: 'Partial', T: 'Context', R: 'Reject', U: 'Unresolved' },
  limits: ['Invented limits']
})

describe('Mains GS-I metadata only', () => {
  it.each([first, second, third, stratum, () => low(2), () => low(3), () => low(4), () => low(5)])(
    'accepts exact known schema and all labels without trusting claims',
    (make) => {
      const result = parseMainsGs1Review(JSON.stringify(make()))
      expect(result.rows).toHaveLength(4)
      expect(result.counts).toEqual(total)
      expect(result.rows.map((x) => [x.paper, x.language, x.printedNumber, x.label])).toEqual([
        ['GS-I', 'en', 1, 'D'],
        ['GS-I', 'en', 2, 'T'],
        ['GS-I', 'en', 3, 'R'],
        ['GS-I', 'en', 4, 'U']
      ])
      expect(
        result.rows.every(
          (x) => !('reason' in x) && !('question_id' in x) && !('owner_verified' in x)
        )
      ).toBe(true)
    }
  )
  it.each([
    { schema: 'private-gs4-en24-independent-score-and-candidate-qa-v1' },
    { owner_verified: true },
    { owner_reviewed: true },
    { importable: true },
    { review_only: false },
    { extra: 'do something' },
    { machine_roster_sha256: 'bad' },
    { counts: { ...counts, 2020: { D: 5, T: 0, R: 0, U: 0 } } },
    { total: { ...total, D: 9 } },
    { duplicate_prior_pair_id_count: 1 },
    { distinct_year_question_count: 3 }
  ])('rejects unknown or contradictory top-level data %j', (patch) => {
    expect(() => parseMainsGs1Review(JSON.stringify({ ...stratum(), ...patch }))).toThrow()
  })
  it.each([
    { year: 2023 },
    { question_id: 21 },
    { question_id: 0 },
    { rank: 13 },
    { page: 0 },
    { source_sha256: 'not hash' },
    { edition: 'ncert-class06-hi-fixture' },
    { edition: 'ncert-class06-hi-en-fixture' },
    { owner_verified: true },
    { owner_reviewed: true },
    { importable: true },
    { no_join: false },
    { label: 'verified' },
    { reason: 'bad\u0001control' },
    { question_text: 'Invented hidden text' }
  ])('rejects malformed or unsupported row %j', (patch) => {
    const data = stratum()
    data.rows[0] = { ...data.rows[0], ...patch }
    expect(() => parseMainsGs1Review(JSON.stringify(data))).toThrow()
  })
  it('rejects duplicated identities even with another rank, and malformed JSON/duplicate object keys', () => {
    const data = stratum()
    data.rows.push({ ...data.rows[0], rank: 2 })
    data.additional_low_priority_judgments = 5
    data.counts = { ...data.counts, 2020: { D: 2, T: 0, R: 0, U: 0 } }
    data.total = { ...data.total, D: 2 }
    expect(() => parseMainsGs1Review(JSON.stringify(data))).toThrow()
    expect(() =>
      parseMainsGs1Review('{"owner_verified":true,' + JSON.stringify(stratum()).slice(1))
    ).toThrow()
    expect(() => parseMainsGs1Review('{"broken":')).toThrow()
    expect(() => parseMainsGs1Review(' '.repeat(MAINS_REVIEW_MAX_BYTES + 1))).toThrow()
  })
  it('rejects conflicting source identity among rows of same paper and printed question', () => {
    const data = stratum()
    data.rows[1] = { ...data.rows[1], year: 2020, question_id: 1, paragraph: h('f') }
    data.counts = {
      ...data.counts,
      2020: { D: 1, T: 1, R: 0, U: 0 },
      2021: { D: 0, T: 0, R: 0, U: 0 }
    }
    data.distinct_year_question_count = 3
    expect(() => parseMainsGs1Review(JSON.stringify(data))).toThrow()
  })
})

it('rejects oversized row inventory and excessive nesting before projection', () => {
  const data = first()
  data.rows = Array.from({ length: 257 }, () => data.rows[0])
  expect(() => parseMainsGs1Review(JSON.stringify(data))).toThrow()
  expect(() => parseMainsGs1Review('['.repeat(40) + '0' + ']'.repeat(40))).toThrow()
})

function withExtraRow(change: Record<string, unknown>, sameQuestion: boolean): FixtureCommon {
  const x = first()
  x.rows.push({
    ...x.rows[0],
    paragraph: h('f'),
    rank: 2,
    ...(sameQuestion
      ? {}
      : { question_id: 5, slot: h('f'), crop_rgb_sha256: h('e'), ocr_sha256: h('e') }),
    ...change
  })
  x.independent_judgments = 5
  x.counts = { ...counts, 2020: { D: 2, T: 0, R: 0, U: 0 } }
  x.total = { ...total, D: 2 }
  return x
}
it('rejects conflicting original paper SHA within a year', () => {
  expect(() =>
    parseMainsGs1Review(JSON.stringify(withExtraRow({ source_sha256: h('f') }, false)))
  ).toThrow()
})
it('rejects assigning one question/retrieval rank to two different anchors', () => {
  expect(() => parseMainsGs1Review(JSON.stringify(withExtraRow({ rank: 1 }, true)))).toThrow()
})
it('rejects one paragraph identity attached to a different book page', () => {
  expect(() =>
    parseMainsGs1Review(JSON.stringify(withExtraRow({ paragraph: h('a'), page: 3 }, false)))
  ).toThrow()
})
it('allows distinct questions with identical exact book paragraph anchor', () => {
  expect(
    parseMainsGs1Review(JSON.stringify(withExtraRow({ paragraph: h('a'), page: 2 }, false))).rows
  ).toHaveLength(5)
})
