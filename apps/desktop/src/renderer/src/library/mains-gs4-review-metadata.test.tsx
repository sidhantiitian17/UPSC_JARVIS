import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MainsGs1ReviewPanel as Panel } from './mains-gs1-review-panel'
vi.mock('../gate/gate-host', () => ({
  useGate: () => ({
    annotationsLocked: false,
    privacyPending: false,
    privacyUncertain: false,
    gateRevision: 0,
    privacyRevision: 0
  })
}))
import { parseMainsGs4Review } from './mains-gs4-review-metadata'
const h = (v: number): string => v.toString(16).padStart(64, '0')
type Obj = Record<string, unknown>
function fixture(): Obj {
  const sources = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [2016 + i, h(i + 1)]))
  const roster = [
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
  ]
  const rows = roster.map((scope, i) => {
    const year = Number(scope.slice(0, 4))
    const exact = !['2024-Q2a-EN', '2025-Q1b-EN'].includes(scope)
    const metric = {
      exact,
      char_edits: exact ? 0 : 1,
      char_total: 20,
      word_edits: exact ? 0 : 1,
      word_total: 5
    }
    return {
      scope,
      year,
      source_sha256: sources[year],
      frame_ppm_sha256: h(50 + year),
      frame_rgb_sha256: h(80 + year),
      physical_page: 2,
      crop_rgb_sha256: h(100 + i),
      reference_sha256: h(150 + i),
      raw_sha256: h(200 + i),
      ocr_sha256: h(250 + i),
      complete_eos: true,
      source_hold: false,
      machine_hold: false,
      numeric_sequence_equal: true,
      strict: metric,
      convention: metric
    }
  })
  const flags = {
    review_only: true,
    owner_verified: false,
    owner_reviewed: false,
    importable: false,
    no_join: true
  }
  const summary = { exact: 22, char_edits: 2, char_total: 480, word_edits: 2, word_total: 120 }
  const semantic = rows
    .filter((r) => r.convention.exact)
    .map((r, i) => ({
      ...r,
      rank: 1,
      edition: 'ncert-class06-en-fixture',
      page: 31,
      paragraph: h(300 + i),
      index_sha256: h(400),
      pdf_sha256: h(401),
      text_sha256: h(500 + i),
      lexical_priority: 0.2,
      content_priority: [0, 1, 0.2],
      lexical_support: 'low',
      label: ['D', 'T', 'R', 'U'][i % 4],
      reason: 'Invented note',
      ...flags
    }))
  const queryCount: Record<number, number> = {}
  const semanticCounts = { D: 0, T: 0, R: 0, U: 0 }
  for (const r of semantic) {
    queryCount[r.year] = (queryCount[r.year] ?? 0) + 1
    semanticCounts[r.label as keyof typeof semanticCounts]++
  }
  return {
    schema: 'private-gs4-en24-independent-score-and-candidate-qa-v1',
    scope: 'Invented source audit',
    reference_freeze_doc: 'invented-ref',
    reference_freeze_sha256: h(900),
    source_runner_doc: 'invented-runner',
    source_runner_doc_sha256: h(901),
    raw_owner_drive_id: 'invented-archive',
    raw_archive_sha256: h(902),
    raw_archive_bytes: 1024,
    score: {
      schema: 'private-gs4-en24-independent-score-v1',
      rows,
      scope_count: 24,
      source_holds: 0,
      machine_holds: 0,
      strict: summary,
      convention: summary,
      numeric_sequence_equal: 24,
      binding: {
        frozen_literal_reference_sha256: h(903),
        helper_sha256: h(904),
        language: 'en',
        manifest_sha256: h(905),
        model_receipt_sha256: h(906),
        model_revision: 'a'.repeat(40),
        preflight_sha256: h(907),
        renderer: '24.02.0',
        runner_sha256: h(908),
        source_sha256: sources,
        worker_sha256: h(909)
      },
      archive_sha256: h(902),
      checkpoint_sha256: h(910),
      preflight_sha256: h(907),
      aggregate_sha256: h(911),
      ...flags
    },
    normalization_policy: { strict: 'Invented', convention: 'Invented' },
    nonexact_excluded: rows.filter((r) => !r.convention.exact).map((r) => r.scope),
    tag_aggregate: {
      eligible: 22,
      nonempty: 22,
      proposal_count: 44,
      lexical_counts: { 'review-priority': 0, low: 44 },
      query_counts: queryCount,
      roster_sha256: h(912),
      editions: 1,
      native_paragraphs: 50,
      semantic_sample_rule: 'Invented',
      semantic_counts: semanticCounts,
      semantic_rows: semantic,
      unjudged_pairs: 22
    },
    limitations: 'Invented only',
    ...flags,
    source_only_scorer: 'source-only placeholder',
    source_only_metadata_tag_reproduction: 'source-only placeholder'
  }
}
function tag(x: Obj): Obj {
  return x.tag_aggregate as Obj
}
function rows(x: Obj): Obj[] {
  return tag(x).semantic_rows as Obj[]
}
function score(x: Obj): Obj {
  return x.score as Obj
}
function src(x: Obj): Obj[] {
  return score(x).rows as Obj[]
}
it('keeps source physical page separate from book page and draws only the 22 independently bound rows', () => {
  const got = parseMainsGs4Review(JSON.stringify(fixture()))
  expect(got.rows).toHaveLength(22)
  expect(got.rows[0]).toMatchObject({
    paper: 'GS-IV',
    language: 'en',
    year: 2016,
    printedNumber: 1,
    subpart: 'b',
    sourcePhysicalPage: 2,
    bookPage: 31,
    label: 'D'
  })
  expect(got.rows[0]).not.toHaveProperty('sourceSlotHash')
  expect(got.rows[0]).not.toHaveProperty('reason')
})
it.each([
  'physical_page',
  'source_sha256',
  'frame_rgb_sha256',
  'frame_ppm_sha256',
  'crop_rgb_sha256',
  'raw_sha256',
  'ocr_sha256',
  'reference_sha256',
  'scope',
  'source_hold',
  'complete_eos'
])('rejects contradictory source/candidate %s', (field) => {
  const x = fixture()
  rows(x)[0][field] = field === 'physical_page' ? 31 : 'untrusted'
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
})
it('rejects duplicate semantic identity even with altered rank', () => {
  const x = fixture()
  rows(x)[1] = { ...rows(x)[0], rank: 2 }
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
})
it('rejects a held or excluded source masquerading as eligible', () => {
  const x = fixture()
  rows(x)[0] = { ...rows(x)[0], ...src(x).find((r) => r.scope === '2024-Q2a-EN') }
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
})
it('rejects contradictory aggregate scores, labels, and missing source', () => {
  for (const mutate of [
    (x: Obj) => {
      score(x).scope_count = 25
    },
    (x: Obj) => {
      tag(x).semantic_counts = { D: 22, T: 0, R: 0, U: 0 }
    },
    (x: Obj) => {
      src(x).pop()
    },
    (x: Obj) => {
      x.owner_verified = true
    },
    (x: Obj) => {
      rows(x)[0].question_text = 'Invented forbidden literal'
    }
  ]) {
    const x = fixture()
    mutate(x)
    expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
  }
})
it('rejects pilot schema and duplicate JSON keys', () => {
  const x = fixture()
  x.schema = 'private-gs3-gs4-english-scope-audit-two-gs4-pilot-search-v1'
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
  expect(() =>
    parseMainsGs4Review('{"owner_verified":true,' + JSON.stringify(fixture()).slice(1))
  ).toThrow()
})

it('allows separate chapter PDFs within one stable edition index', () => {
  const x = fixture()
  rows(x)[1].pdf_sha256 = h(919)
  expect(parseMainsGs4Review(JSON.stringify(x)).rows).toHaveLength(22)
})
it('rejects a reused paragraph identity with a conflicting PDF or book page', () => {
  const x = fixture()
  rows(x)[1].paragraph = rows(x)[0].paragraph
  rows(x)[1].text_sha256 = rows(x)[0].text_sha256
  rows(x)[1].page = 32
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
})
it('uses the same local review slot without app mapping, keeping both pages and subpart explicit', async () => {
  render(<Panel />)
  const file = new File([JSON.stringify(fixture())], 'invented.json', { type: 'application/json' })
  await userEvent.upload(screen.getByLabelText('Choose private Mains review JSON'), file)
  expect(await screen.findByText('GS-IV 2016 Q1b')).toBeVisible()
  expect(screen.getAllByText(/source physical page 2/i).length).toBeGreaterThan(0)
  expect(screen.getAllByText(/book page 31/i).length).toBeGreaterThan(0)
  expect(screen.getByText(/2 excluded source scopes/i)).toBeVisible()
})

it('rejects a coherent source plus candidate page outside the exact page 2 scope', () => {
  const x = fixture()
  const source = src(x)[0]
  const candidate = rows(x)[0]
  source.physical_page = 3
  candidate.physical_page = 3
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
})
it('rejects a coherent source and candidate substitution with unrelated Q20c', () => {
  const x = fixture()
  src(x)[0].scope = '2016-Q20c-EN'
  rows(x)[0].scope = '2016-Q20c-EN'
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
})
it('rejects coherently swapping a known excluded scope with an eligible one', () => {
  const x = fixture()
  const a = src(x).find((r) => r.scope === '2025-Q1a-EN')!,
    b = src(x).find((r) => r.scope === '2025-Q1b-EN')!
  a.scope = '2025-Q1b-EN'
  b.scope = '2025-Q1a-EN'
  rows(x).find((r) => r.scope === '2025-Q1a-EN')!.scope = '2025-Q1b-EN'
  x.nonexact_excluded = ['2024-Q2a-EN', '2025-Q1a-EN']
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
})
it('rejects non-string lexical support even if coercion would produce an allowed label', () => {
  const x = fixture()
  rows(x)[0].lexical_support = ['low']
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
})
it('rejects ranks and sampled support exceeding declared totals', () => {
  const x = fixture()
  for (const row of rows(x)) row.rank = 12
  expect(() => parseMainsGs4Review(JSON.stringify(x))).toThrow()
  const y = fixture()
  rows(y)[0].lexical_support = 'review-priority'
  expect(() => parseMainsGs4Review(JSON.stringify(y))).toThrow()
})
