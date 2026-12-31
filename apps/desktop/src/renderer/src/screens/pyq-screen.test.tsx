import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { GateProvider, useGate } from '../gate/gate-host'
import { LocaleProvider } from '../i18n/locale-context'
import { PyqScreen } from './pyq-screen'

const paper = (over: object = {}): object => ({
  phase: 'prelims',
  year: 2023,
  paper: 'gs-paper-1',
  total: 100,
  parsed: 94,
  failed: 6,
  reviewed: 0,
  verified: 0,
  ...over
})
const q = (over: object = {}): object => ({
  id: 'PRE-2023-GS1-001',
  phase: 'prelims',
  year: 2023,
  paper: 'gs-paper-1',
  number: 1,
  page: 3,
  marks: null,
  negative_marks: null,
  stem: 'Consider the following trees',
  options: ['Only one', 'Only two', 'All three', 'None'],
  raw_text: null,
  answer: null,
  answer_source: 'none',
  suggested_answer: null,
  status: 'parsed',
  source_url: 'https://www.upsc.gov.in/x.pdf',
  source_sha256: 'a'.repeat(64),
  tags: [],
  ...over
})

const source = {
  chunk_id: 48,
  document_id: 7,
  title: 'Coast field notes',
  page: 2,
  char_start: 100,
  char_end: 163,
  text: 'Mangrove forests prevent coastal erosion by reducing wave energy.',
  matched_terms: ['mangrove', 'forests', 'erosion'],
  coverage: 0.6
}

function ReaderTarget(): React.JSX.Element {
  const { readerRequest } = useGate()
  return (
    <p>
      Opened document {readerRequest?.documentId}, page {readerRequest?.page}
    </p>
  )
}

type Res = { status: number; body: unknown }
function setup(
  opts: {
    papers?: object[]
    questions?: object[]
    verify?: Res
    imported?: object
    resumed?: boolean
    csatExpired?: boolean
    orderingReceipt?: boolean
    readingReceipt?: boolean
    handoffChanged?: boolean
    practiceUnscored?: boolean
    unavailableGate?: boolean
    sectionalAggregateError?: boolean
  } = {}
): ReturnType<typeof vi.fn> {
  let papers = opts.papers ?? []
  let sectionalDone = false
  let sourceSaved = false
  let bouncerSaved = false
  let handoffReads = 0
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }): Promise<Res> => {
    if (req.path === '/sessions/awaiting-gate')
      return { status: opts.unavailableGate ? 503 : 200, body: null }
    if (req.path.endsWith('/three-pass') && req.method === 'GET') return { status: 200, body: null }
    if (req.path === '/csat/sessions/current') return { status: 200, body: null }
    if (req.path === '/csat/sessions') {
      const ordering = (req.body as { topic: string }).topic === 'ordering'
      const reading = (req.body as { topic: string }).topic === 'reading'
      return {
        status: 200,
        body: {
          session_id: 'synthetic-csat',
          topic: reading ? 'reading' : ordering ? 'ordering' : 'percentages',
          size: 5,
          seconds_until_expiry: 2700,
          items: [
            {
              position: 1,
              topic: reading ? 'reading' : ordering ? 'ordering' : 'percentages',
              prompt: reading
                ? 'Only the repaired book may return to the shelf.'
                : ordering
                  ? 'What is Arun’s position?'
                  : 'Synthetic price exercise.',
              options: reading
                ? ['Unrepaired book', 'Repaired book', 'Any book', 'No book']
                : ordering
                  ? ['Position 1', 'Position 2', 'Position 3', 'Position 4']
                  : ['20 INR', '30 INR', '40 INR', '50 INR'],
              answered: false
            }
          ]
        }
      }
    }
    if (req.path === '/csat/sessions/synthetic-csat/answers/1') {
      if (opts.csatExpired) return { status: 404, body: { detail: 'Session expired.' } }
      return {
        status: 200,
        body: {
          session_id: 'synthetic-csat',
          position: 1,
          choice: 'b',
          correct_choice: 'b',
          outcome: 'correct',
          worked_steps: opts.readingReceipt
            ? ['Passage evidence: Only the repaired book may return to the shelf.']
            : opts.orderingReceipt
              ? ['The only order from left to right is Bela → Arun → Chitra → Dev → Farah.']
              : ['Thirty is three tenths of a hundred.', 'Answer: 30 INR.']
        }
      }
    }
    if (req.path === '/pyq/papers') return { status: 200, body: papers }
    if (req.path.includes('review_revision='))
      return { status: 409, body: { detail: 'The original PYQ edition has changed.' } }
    if (req.path === '/pyq/import') {
      papers = [paper()]
      return {
        status: 200,
        body: opts.imported ?? {
          files: 22,
          questions: 1587,
          inserted: 1587,
          updated: 0,
          kept_owner_edits: 0
        }
      }
    }
    if (req.path.startsWith('/pyq/questions?'))
      return {
        status: 200,
        body: opts.questions ?? [
          q(),
          q({
            id: 'PRE-2023-GS1-002',
            number: 2,
            status: 'failed',
            stem: '',
            options: [],
            raw_text: 'raw ocr text'
          })
        ]
      }
    if (req.path === '/syllabus/tree')
      return {
        status: 200,
        body: [
          {
            id: 'gs2',
            parent_id: null,
            title: 'GS Paper II',
            kind: 'paper',
            paper: 'GS2',
            reviewed: false,
            source: 'owner',
            children: [
              {
                id: 'gs2.polity',
                parent_id: 'gs2',
                title: 'Constitution and Polity',
                kind: 'subject',
                paper: 'GS2',
                reviewed: false,
                source: 'owner',
                children: []
              }
            ]
          }
        ]
      }
    if (req.path.endsWith('/drill') || req.path.endsWith('/drill-id/note'))
      return {
        status: 200,
        body: {
          drill_id: 'drill-id',
          stage: req.method === 'PUT' ? 'done' : 'notes',
          stage_until: new Date(Date.now() + 120_000).toISOString(),
          note: req.method === 'PUT' ? (req.body as { note: string }).note : null,
          verdict: { outcome: 'expired', correct_choice: null },
          attempt: { attempt_id: 'fixture-attempt', year: 2023, paper: 'gs-paper-1', number: 1 }
        }
      }
    if (req.path === '/pyq/bouncers/suggestions') return { status: 200, body: [] }
    if (req.path.startsWith('/pyq/statement-trainer?'))
      return {
        status: 200,
        body: {
          available: true,
          reason: null,
          label:
            'Generated practice from your studied book and a verified PYQ — not an official UPSC question and not verified.',
          pyq: {
            question_id: 'PRE-2024-GS1-901',
            year: 2024,
            number: 9,
            page: 3,
            stem: 'Consider monsoon rainfall over India.'
          },
          statements: [
            'The southwest monsoon brings about 78 percent of annual rainfall.',
            'Monsoon rainfall over India is influenced by El Nino.',
            'The retreating monsoon brings rainfall to the Tamil Nadu coast.'
          ],
          choices: [0, 1, 2, 3],
          fingerprint: 'a'.repeat(64),
          variant: Number(new URLSearchParams(req.path.split('?')[1]).get('variant') ?? 0)
        }
      }
    if (req.path === '/pyq/statement-trainer/check') {
      const chosen = (req.body as { chosen_count: number | null }).chosen_count
      const lines = [
        'The southwest monsoon brings about 75 percent of annual rainfall.',
        'Monsoon rainfall over India is influenced by El Nino.',
        'The retreating monsoon brings rainfall to the Tamil Nadu coast.'
      ]
      return {
        status: 200,
        body: {
          outcome: chosen === null ? 'skipped' : chosen === 2 ? 'correct' : 'incorrect',
          chosen_count: chosen,
          correct_count: 2,
          verdicts: lines.map((line, i) => ({
            statement: i === 0 ? line.replace('75', '78') : line,
            truth: i !== 0,
            mark: null,
            mark_correct: null,
            source: {
              title: 'Indian Geography',
              page: 7,
              chunk_id: 1,
              book_sha256: 'b'.repeat(64),
              line
            }
          })),
          label:
            'Generated practice from your studied book and a verified PYQ — not an official UPSC question and not verified.'
        }
      }
    }
    if (req.path === '/pyq/bouncers')
      return {
        status: 200,
        body: bouncerSaved
          ? [
              {
                question_id: 'PRE-2023-GS1-001',
                stem: 'Synthetic Bouncer prompt',
                year: 2023,
                paper: 'gs-paper-1',
                number: 1,
                page: 3,
                current: true
              }
            ]
          : []
      }
    if (req.path.endsWith('/bouncer')) {
      if (req.method === 'PUT') bouncerSaved = true
      if (req.method === 'DELETE') bouncerSaved = false
      return { status: 200, body: { saved: bouncerSaved, current: bouncerSaved } }
    }
    if (req.path.endsWith('/practice'))
      return {
        status: 200,
        body: {
          attempt_id: 'fixture-attempt',
          resumed: opts.resumed ?? false,
          question_id: 'PRE-2023-GS1-001',
          year: 2023,
          paper: 'gs-paper-1',
          number: 1,
          page: 3,
          stem: 'Select one of these synthetic options.',
          options: ['First choice', 'Second choice', 'Third choice', 'Fourth choice'],
          source_url: 'https://www.upsc.gov.in/example.pdf',
          started_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 120_000).toISOString()
        }
      }
    if (req.path === '/pyq/practice/fixture-attempt/sources') {
      handoffReads += 1
      if (opts.handoffChanged && handoffReads > 1)
        return { status: 409, body: { detail: 'This PDF changed since it was added.' } }
      return {
        status: 200,
        body: {
          attempt_id: 'fixture-attempt',
          question_id: 'PRE-2023-GS1-001',
          saved: [],
          suggestions: [
            {
              chunk_id: 123,
              document_id: 456,
              title: 'Synthetic reader',
              page: 2,
              text: 'Synthetic source candidate.',
              char_start: 0,
              char_end: 27,
              matched_terms: ['synthetic'],
              coverage: 1,
              book_sha256: 'f'.repeat(64)
            }
          ]
        }
      }
    }
    if (req.path.startsWith('/pyq/practice/') && req.path.endsWith('/finish'))
      return {
        status: 200,
        body: {
          attempt_id: 'fixture-attempt',
          choice: 'a',
          correct_choice: opts.practiceUnscored ? null : 'b',
          outcome: opts.practiceUnscored ? 'unscored' : 'incorrect',
          elapsed_seconds: 12,
          confidence_pct: (req.body as { confidence_pct?: number }).confidence_pct ?? null
        }
      }
    if (req.path === '/pyq/sectional/aggregate') {
      if (opts.sectionalAggregateError)
        return { status: 500, body: { detail: 'History store unavailable.' } }
      const totals = {
        runs: sectionalDone ? 1 : 0,
        scored_runs: sectionalDone ? 1 : 0,
        invalidated_runs: 0,
        questions: sectionalDone ? 5 : 0,
        attempted: sectionalDone ? 1 : 0,
        correct: sectionalDone ? 1 : 0,
        incorrect: 0,
        skipped: sectionalDone ? 4 : 0,
        accuracy_pct: sectionalDone ? 100 : null,
        total_seconds: sectionalDone ? 150 : 0,
        avg_seconds_per_question: sectionalDone ? 30 : null
      }
      return {
        status: 200,
        body: {
          combined: totals,
          topics: sectionalDone
            ? [{ topic_id: 'gs2.polity', topic_title: 'Constitution and Polity', ...totals }]
            : [],
          history: sectionalDone
            ? [
                {
                  run_id: 'run-1',
                  topic_id: 'gs2.polity',
                  topic_title: 'Constitution and Polity',
                  size: 5,
                  rubric: 'no_penalty',
                  status: 'finished',
                  started_at: '2026-01-01T19:57:30.000Z',
                  finished_at: '2026-01-01T20:00:00.000Z',
                  duration_seconds: 150,
                  seconds_per_question: 30,
                  accuracy_pct: 100,
                  result: {
                    points_thirds: 6,
                    max_points_thirds: 30,
                    correct: 1,
                    incorrect: 0,
                    skipped: 4
                  }
                }
              ]
            : []
        }
      }
    }
    if (req.path === '/pyq/sectional/topics')
      return {
        status: 200,
        body: [{ topic_id: 'gs2.polity', title: 'Constitution and Polity', eligible: 5 }]
      }
    if (req.path === '/pyq/sectional/active' || req.path === '/pyq/sectional/latest')
      return { status: 200, body: null }
    if (req.path === '/pyq/sectional' || req.path === '/pyq/sectional/run-1/finish') {
      const done = req.path.endsWith('/finish')
      if (done) sectionalDone = true
      return {
        status: 200,
        body: {
          run_id: 'run-1',
          topic_id: 'gs2.polity',
          topic_title: 'Constitution and Polity',
          size: 5,
          rubric: 'no_penalty',
          started_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 360_000).toISOString(),
          status: done ? 'finished' : 'active',
          invalidated_items: [],
          items: [
            {
              position: 1,
              question_id: 'fixture-1',
              year: 2024,
              number: 5,
              page: 3,
              stem: 'Synthetic sectional prompt.',
              options: ['One', 'Two', 'Three', 'Four'],
              source_url: 'https://www.upsc.gov.in/example.pdf',
              choice: done ? 'b' : null
            }
          ],
          result: done
            ? {
                points_thirds: 6,
                max_points_thirds: 30,
                correct: 1,
                incorrect: 0,
                skipped: 4,
                answers: [{ position: 1, choice: 'b', correct_choice: 'b', outcome: 'correct' }]
              }
            : null
        }
      }
    }
    if (req.path === '/pyq/sectional/run-1/items/1')
      return {
        status: 200,
        body: { run_id: 'run-1', position: 1, choice: (req.body as { choice: string }).choice }
      }
    if (req.path === '/pyq/practice/insights') {
      const one = {
        completed: 1,
        eligible: 0,
        correct: 0,
        incorrect: 0,
        old_revision: 1,
        unscored: 0,
        expired: 0,
        skipped: 0,
        stale: 0,
        invalid: 0,
        unclassified_incorrect: 0,
        mistakes: { conceptual: 0, revision: 0, silly: 0, over_elimination: 0 },
        accuracy_pct: null,
        median_elapsed_seconds: null
      }
      return {
        status: 200,
        body: {
          overall: {
            ...one,
            completed: 4,
            eligible: 3,
            correct: 1,
            incorrect: 2,
            accuracy_pct: 33,
            median_elapsed_seconds: 40,
            unclassified_incorrect: 1,
            mistakes: { ...one.mistakes, silly: 1 }
          },
          topics: [{ node_id: 'gs3.environment', title: 'Environment', counts: one }],
          calibration: {
            first: {
              eligible: 4,
              with_confidence: 3,
              missing: 1,
              brier: 0.125,
              bins: [{ confidence_pct: 75, attempts: 1, correct: 1, observed_accuracy_pct: 100 }]
            },
            repeats: {
              eligible: 0,
              with_confidence: 0,
              missing: 0,
              brier: null,
              bins: [{ confidence_pct: 75, attempts: 0, correct: 0, observed_accuracy_pct: null }]
            }
          }
        }
      }
    }
    if (req.path === '/pyq/traps/stats')
      return {
        status: 200,
        body: {
          eligible_attempts: 2,
          rows: [
            {
              kind: 'extreme_modifier',
              eligible_attempts: 2,
              correct_attempts: 1,
              distinct_questions: 1,
              accuracy_pct: 50
            },
            {
              kind: 'word_substitution',
              eligible_attempts: 0,
              correct_attempts: 0,
              distinct_questions: 0,
              accuracy_pct: null
            }
          ]
        }
      }
    if (req.path === '/pyq/practice/fixture-attempt/traps')
      return {
        status: 200,
        body: {
          cues: [{ kind: 'extreme_modifier', evidence: [{ location: 'stem', text: 'always' }] }]
        }
      }
    if (req.path.endsWith('/autopsy'))
      return {
        status: 200,
        body: { card_id: 42, mistake_type: 'silly', due: new Date().toISOString() }
      }
    if (req.path.endsWith('/suggest-tags'))
      return {
        status: 200,
        body: [
          {
            node_id: 'gs2.polity',
            title: 'Constitution and Polity',
            status: 'suggested',
            source: 'llm'
          }
        ]
      }
    if (req.method === 'PUT' && req.path.includes('/tags/'))
      return {
        status: 200,
        body: [
          {
            node_id: 'gs2.polity',
            title: 'Constitution and Polity',
            status:
              (req.body as { decision: string }).decision === 'accept' ? 'accepted' : 'rejected',
            source: 'llm'
          }
        ]
      }
    if (req.method === 'POST' && req.path.endsWith('/tags'))
      return {
        status: 200,
        body: [
          {
            node_id: (req.body as { node_id: string }).node_id,
            title: 'Constitution and Polity',
            status: 'accepted',
            source: 'owner'
          }
        ]
      }
    if (/\/sources(?:\/48)?(?:\?.*)?$/.test(req.path)) {
      if (req.method === 'PUT') sourceSaved = true
      if (req.method === 'DELETE') sourceSaved = false
      return {
        status: 200,
        body: { saved: sourceSaved ? [source] : [], suggestions: sourceSaved ? [] : [source] }
      }
    }
    if (req.method === 'PUT')
      return {
        status: 200,
        body: q({ ...(req.body as object), id: req.path.split('/').pop(), status: 'reviewed' })
      }
    if (req.path.endsWith('/verify'))
      return opts.verify ?? { status: 200, body: q({ status: 'verified' }) }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return api
}
const primaries = (): HTMLElement[] =>
  screen.getAllByRole('button').filter((b) => b.getAttribute('data-variant') === 'primary')

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('PYQ screen', () => {
  it('keeps every workspace tool in a labelled group and available to keyboard users', async () => {
    setup({ papers: [paper()] })
    const user = userEvent.setup()
    render(<PyqScreen />)
    const importButton = await screen.findByRole('button', { name: 'Import dataset' })
    const groups = {
      Explore: [
        'Explore past questions',
        'Retrospective candidate themes',
        'Original booklet checker',
        'Repair queue',
        'Official answer key'
      ],
      Practice: [
        'Practice lab & original papers',
        'Private custom mock',
        'Sectional mini-mock',
        'Full Prelims mock',
        'Statement count trainer',
        'CSAT numeracy, reasoning & reading'
      ],
      Analysis: ['Trap Lab', 'Bouncer set', 'Attempt strategy', 'Practice Insights']
    }

    for (const [name, labels] of Object.entries(groups)) {
      const group = screen.getByRole('group', { name })
      const buttons = within(group).getAllByRole('button')
      expect(buttons).toHaveLength(labels.length)
      labels.forEach((label, i) => expect(buttons[i]).toHaveAccessibleName(label))
      expect(group).not.toContainElement(importButton)
    }

    await user.tab()
    expect(importButton).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Explore past questions' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Retrospective candidate themes' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Original booklet checker' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByText('Original booklet edition checker')).toBeVisible()
  })

  it('opens the full mock from Practice and only reads the saved session on entry', async () => {
    const api = setup()
    const fallback = api.getMockImplementation()!
    api.mockImplementation((req) =>
      req.method === 'GET' && req.path === '/pyq/full-exams/current'
        ? Promise.resolve({ status: 200, body: null })
        : fallback(req)
    )
    const user = userEvent.setup()
    render(<PyqScreen />)
    const entry = await screen.findByRole('button', { name: 'Full Prelims mock' })
    await user.click(entry)
    expect(await screen.findByRole('button', { name: 'Check local paper' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Start timed paper' })).toBeDisabled()
    expect(api.mock.calls.filter(([req]) => req.path.startsWith('/pyq/full-exams'))).toEqual([
      [expect.objectContaining({ method: 'GET', path: '/pyq/full-exams/current' })]
    ])
  })

  it('offers timed practice, but no GS-only tools, for a readable CSAT question', async () => {
    setup({ papers: [paper({ paper: 'csat' })], questions: [q({ paper: 'csat' })] })
    const user = userEvent.setup()
    render(<PyqScreen />)
    await user.click(await screen.findByRole('button', { name: 'Review Prelims 2023 csat' }))
    expect(await screen.findByRole('button', { name: 'Practise question 1' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: '9-minute drill question 1' })).toBeNull()
  })

  it('opens the private edition checker without a new API request', async () => {
    const api = setup()
    const user = userEvent.setup()
    render(<PyqScreen />)
    await screen.findByRole('button', { name: 'Original booklet checker' })
    await waitFor(() => expect(api).toHaveBeenCalled())
    const calls = api.mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Original booklet checker' }))
    expect(screen.getByText('Original booklet edition checker')).toBeVisible()
    expect(screen.getByLabelText('Local booklet PDF')).toBeDisabled()
    expect(api.mock.calls.length).toBe(calls)
    await user.click(screen.getByRole('button', { name: 'Back to PYQ Lab' }))
    expect(screen.getByRole('button', { name: 'Original booklet checker' })).toBeVisible()
  })

  it('offers batch tag suggestions beside the paper list without calling on open', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    expect(
      await screen.findByRole('button', { name: 'Suggest tags for untagged questions' })
    ).toBeEnabled()
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ path: '/pyq/suggest-tags' }))
  })

  it('starts with an empty state whose single primary action imports the dataset', async () => {
    const api = setup()
    render(<PyqScreen />)
    expect(await screen.findByTestId('empty-state')).toBeInTheDocument()
    expect(primaries()).toHaveLength(1)
    await userEvent.click(primaries()[0])
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({ method: 'POST', path: '/pyq/import', body: {} })
    )
    expect(await screen.findByText(/imported 1587 questions/i)).toBeInTheDocument()
    expect(await screen.findByText(/prelims 2023/i)).toBeInTheDocument()
  })

  it('answers a timed PYQ without revealing the key first, then explicitly saves a mistake', async () => {
    const api = setup({
      papers: [paper()],
      questions: [q({ status: 'verified', answer: 'b', answer_source: 'owner-verified' })]
    })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /practise question 1/i }))
    expect(await screen.findByText('Select one of these synthetic options.')).toBeInTheDocument()
    expect(screen.getByText(/not an official score/i)).toBeInTheDocument()
    expect(screen.queryByText(/owner-confirmed answer:/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: /^answer$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /show wording cues/i })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /first choice/i }))
    await userEvent.click(screen.getByRole('button', { name: /submit practice answer/i }))
    expect(await screen.findByText(/owner-confirmed answer: b/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /show wording cues/i }))
    expect(await screen.findByText(/question wording: always/i)).toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringContaining('/autopsy') })
    )
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /mistake type/i }), 'silly')
    await userEvent.click(screen.getByRole('button', { name: /add mistake to review/i }))
    expect(await screen.findByText(/added to your review queue/i)).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/pyq/practice/fixture-attempt/autopsy',
      body: { mistake_type: 'silly' }
    })
  })

  it('looks up receipt-bound source candidates only on request and refuses changed edition on opening', async () => {
    const api = setup({ papers: [paper()], questions: [q()], handoffChanged: true })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /practise question 1/i }))
    expect(
      screen.queryByRole('button', { name: /find local reading candidates/i })
    ).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /first choice/i }))
    await userEvent.click(screen.getByRole('button', { name: /submit practice answer/i }))
    const lookup = await screen.findByRole('button', { name: /find local reading candidates/i })
    expect(
      api.mock.calls.some(([req]) => req.path === '/pyq/practice/fixture-attempt/sources')
    ).toBe(false)
    await userEvent.click(lookup)
    expect(await screen.findByText('Synthetic source candidate.')).toBeInTheDocument()
    expect(screen.getByText(/not proof of relevance/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /recheck and open page 2/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/PDF changed/i)
    expect(screen.queryByText('Synthetic source candidate.')).not.toBeInTheDocument()
    expect(
      api.mock.calls
        .filter(([req]) => req.path === '/pyq/practice/fixture-attempt/sources')
        .map(([req]) => req.method)
    ).toEqual(['GET', 'GET'])
    expect(
      api.mock.calls.some(([req]) => req.method === 'PUT' && req.path.includes('/sources'))
    ).toBe(false)
  })

  it('does not offer a receipt-bound source handoff on an unscored practice', async () => {
    const api = setup({ papers: [paper()], questions: [q()], practiceUnscored: true })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /practise question 1/i }))
    await userEvent.click(screen.getByRole('radio', { name: /first choice/i }))
    await userEvent.click(screen.getByRole('button', { name: /submit practice answer/i }))
    expect(await screen.findByText(/saved as unscored/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /find local reading candidates/i })
    ).not.toBeInTheDocument()
    expect(
      api.mock.calls.some(([req]) => req.path === '/pyq/practice/fixture-attempt/sources')
    ).toBe(false)
  })

  it('opens the three-pass plan after a scored result without enrolling automatically', async () => {
    const api = setup({ papers: [paper()], questions: [q()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /practise question 1/i }))
    expect(screen.queryByRole('button', { name: /open three-pass plan/i })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /first choice/i }))
    await userEvent.click(screen.getByRole('button', { name: /submit practice answer/i }))
    await userEvent.click(await screen.findByRole('button', { name: /open three-pass plan/i }))
    expect(await screen.findByRole('button', { name: /enroll this receipt/i })).toBeInTheDocument()
    expect(
      api.mock.calls.filter(([req]) => req.path.includes('three-pass')).map(([req]) => req.method)
    ).toEqual(['GET'])
  })

  it('records an optional explicit probability before revealing the practice answer', async () => {
    const api = setup({ papers: [paper()], questions: [q()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /practise question 1/i }))
    const confidence = await screen.findByRole('combobox', { name: /confidence before reveal/i })
    expect(confidence).toHaveValue('')
    await userEvent.click(screen.getByRole('radio', { name: /first choice/i }))
    await userEvent.selectOptions(confidence, '75')
    await userEvent.click(screen.getByRole('button', { name: /submit practice answer/i }))
    expect(await screen.findByText(/recorded confidence: 75%/i)).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/pyq/practice/fixture-attempt/finish',
      body: { choice: 'a', confidence_pct: 75 }
    })
  })

  it('labels an unfinished attempt as resumed without revealing the key', async () => {
    setup({ papers: [paper()], questions: [q()], resumed: true })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /practise question 1/i }))
    expect(await screen.findByText(/resumed your unfinished attempt/i)).toBeInTheDocument()
    expect(screen.queryByText(/owner-confirmed answer:/i)).not.toBeInTheDocument()
  })

  it('shows local Trap Lab accuracy with visible sample sizes and unavailable rates', async () => {
    setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /^trap lab$/i }))
    expect(await screen.findByText(/not an exam prediction/i)).toBeInTheDocument()
    expect(screen.getByText(/1 of 2 correct/i)).toBeInTheDocument()
    expect(screen.getByText(/1 distinct question/i)).toBeInTheDocument()
    expect(screen.getByText(/no eligible attempts/i)).toBeInTheDocument()
  })

  it('resumes a 9-minute drill in its private notes stage and saves a note', async () => {
    const api = setup({ papers: [paper()], questions: [q()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /9-minute drill question 1/i }))
    expect(await screen.findByText(/notes · up to 2 minutes/i)).toBeInTheDocument()
    await userEvent.type(
      screen.getByRole('textbox', { name: /private drill note/i }),
      'Review evaporation'
    )
    await userEvent.click(screen.getByRole('button', { name: /save note and finish drill/i }))
    expect(await screen.findByText(/saved on this device/i)).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/pyq/drill/drill-id/note',
      body: { note: 'Review evaporation' }
    })
  })

  it('shows distinct practice denominators and filters to a topic with no current score', async () => {
    setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /^practice insights$/i }))
    expect(await screen.findByText(/1 of 3 eligible attempts correct/i)).toBeInTheDocument()
    expect(screen.getByText(/today’s accepted syllabus tags/i)).toBeInTheDocument()
    expect(screen.getByText(/earlier revisions/i)).toBeInTheDocument()
    expect(screen.getByText(/median time/i)).toHaveTextContent('40')
    expect(screen.getByText(/brier score: 0.125/i)).toBeInTheDocument()
    expect(screen.getByText(/3 of 4 with confidence/i)).toBeInTheDocument()
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: /filter by topic/i }),
      'gs3.environment'
    )
    expect(screen.getByText(/no eligible score/i)).toBeInTheDocument()
    expect(screen.queryByText(/1 of 3 eligible attempts correct/i)).not.toBeInTheDocument()
  })

  it('refuses a stale original PYQ link instead of opening a replacement silently', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen originalQuestionId="PRE-2024-GS1-700" originalRevision={'a'.repeat(64)} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/original PYQ edition has changed/i)
    expect(screen.queryByRole('textbox', { name: /question text/i })).not.toBeInTheDocument()
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({
        path: `/pyq/questions/PRE-2024-GS1-700?review_revision=${'a'.repeat(64)}`
      })
    )
  })

  it('starts a local sectional mini-mock, saves one choice without revealing the key and finishes', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /sectional mini-mock/i }))
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /syllabus topic/i }),
      'gs2.polity'
    )
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: /practice marking/i }),
      'no_penalty'
    )
    await userEvent.click(screen.getByRole('button', { name: /start mini-mock/i }))
    expect(await screen.findByText('Synthetic sectional prompt.')).toBeInTheDocument()
    const second = screen.getByRole('radio', { name: /two/i })
    expect(second).not.toBeChecked()
    expect(screen.queryByText(/local practice score:/i)).not.toBeInTheDocument()
    await userEvent.click(second)
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/pyq/sectional/run-1/items/1',
        body: { choice: 'b' }
      })
    )
    expect(screen.queryByText(/local practice score:/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /finish mini-mock/i }))
    expect(await screen.findByText(/local practice score: 2 of 10/i)).toBeInTheDocument()
    expect(screen.getByText(/owner-confirmed choice b: two/i)).toBeInTheDocument()
    expect(await screen.findByText('Sectional history')).toBeInTheDocument()
    expect(screen.getByText(/1 scored mini-mock · 100% accuracy/i)).toBeInTheDocument()
    expect(
      screen.getByText(
        /constitution and polity: 100% accuracy \(1 of 1 attempted\) · 30s per question/i
      )
    ).toBeInTheDocument()
    // 2026-01-01T20:00Z is 2 Jan 2026 in IST, whatever the host locale/timezone.
    expect(screen.getByText(/2 Jan 2026 · constitution and polity/i)).toBeInTheDocument()
  })

  it('shows a sectional history empty state while the panel stays usable', async () => {
    setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /sectional mini-mock/i }))
    expect(await screen.findByText('Sectional history')).toBeInTheDocument()
    expect(screen.getByText(/no finished mini-mocks yet/i)).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: /syllabus topic/i })).toBeInTheDocument()
  })

  it('isolates a sectional history failure from the rest of the panel', async () => {
    setup({ papers: [paper()], sectionalAggregateError: true })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /sectional mini-mock/i }))
    expect(await screen.findByText('Sectional history')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/sectional history is unavailable/i)
    expect(screen.getByRole('combobox', { name: /syllabus topic/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start mini-mock/i })).toBeInTheDocument()
  })

  it('uses the owner-selected Bouncer list without assigning difficulty or exposing a key', async () => {
    const api = setup({ papers: [paper()], questions: [q({ status: 'verified' })] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 1/i }))
    await userEvent.click(await screen.findByRole('button', { name: /save as bouncer/i }))
    expect(await screen.findByText(/saved to your Bouncer set/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /back to questions/i }))
    await userEvent.click(await screen.findByRole('button', { name: /bouncer set/i }))
    expect(await screen.findByText('Synthetic Bouncer prompt')).toBeInTheDocument()
    expect(screen.getByText(/manually selected/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /practise saved bouncer/i }))
    expect(await screen.findByText('Select one of these synthetic options.')).toBeInTheDocument()
    expect(screen.queryByText(/owner-confirmed answer:/i)).not.toBeInTheDocument()
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/pyq/questions/PRE-2023-GS1-001/bouncer/practice'
      })
    )
  })

  it('opens synthetic CSAT without answers and reveals worked steps only after a choice', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /CSAT numeracy/i }))
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /practice topic/i }),
      'percentages'
    )
    await userEvent.selectOptions(screen.getByLabelText('Practice time limit'), '60')
    await userEvent.click(screen.getByRole('button', { name: /start CSAT practice/i }))
    expect(await screen.findByRole('timer', { name: 'Practice time remaining' })).toBeVisible()
    expect(await screen.findByText('Synthetic price exercise.')).toBeInTheDocument()
    expect(screen.queryByText(/answer: 30 INR/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /30 INR/i }))
    expect(screen.queryByText(/answer: 30 INR/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /check my answer/i }))
    expect(await screen.findByText(/answer: 30 INR/i)).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/csat/sessions/synthetic-csat/answers/1',
      body: { choice: 'b' }
    })
  })

  it('clears an expired CSAT prompt and returns to setup without revealing its answer', async () => {
    setup({ papers: [paper()], csatExpired: true })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /CSAT numeracy/i }))
    const topic = await screen.findByRole('combobox', { name: /practice topic/i })
    await userEvent.selectOptions(topic, 'percentages')
    await userEvent.click(screen.getByRole('button', { name: /start CSAT practice/i }))
    await userEvent.click(await screen.findByRole('radio', { name: /30 INR/i }))
    await userEvent.click(screen.getByRole('button', { name: /check my answer/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/no longer available/i)
    expect(screen.getByRole('combobox', { name: /practice topic/i })).toHaveValue('percentages')
    expect(screen.queryByText('Synthetic price exercise.')).not.toBeInTheDocument()
    expect(screen.queryByText(/answer: 30 INR/i)).not.toBeInTheDocument()
  })

  it('offers logical ordering as a separate original CSAT topic and does not show the arrangement before answering', async () => {
    const api = setup({ papers: [paper()], orderingReceipt: true })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /CSAT numeracy/i }))
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /practice topic/i }),
      'ordering'
    )
    await userEvent.click(screen.getByRole('button', { name: /start CSAT practice/i }))
    expect(await screen.findByText('What is Arun’s position?')).toBeInTheDocument()
    expect(screen.queryByText(/the only order/i)).not.toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/csat/sessions',
      body: { topic: 'ordering', size: 5 }
    })
    await userEvent.click(screen.getByRole('radio', { name: /position 2/i }))
    await userEvent.click(screen.getByRole('button', { name: /check my answer/i }))
    expect(await screen.findByText(/the only order from left to right/i)).toBeInTheDocument()
  })

  it('offers separate original reading practice with evidence only after submission', async () => {
    const api = setup({ papers: [paper()], readingReceipt: true })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /CSAT numeracy/i }))
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /practice topic/i }),
      'reading'
    )
    await userEvent.click(screen.getByRole('button', { name: /start CSAT practice/i }))
    expect(
      await screen.findByText('Only the repaired book may return to the shelf.')
    ).toBeInTheDocument()
    expect(screen.queryByText(/Passage evidence:/)).not.toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/csat/sessions',
      body: { topic: 'reading', size: 5 }
    })
    await userEvent.click(screen.getByRole('radio', { name: /^Repaired book$/i }))
    await userEvent.click(screen.getByRole('button', { name: /check my answer/i }))
    expect(await screen.findByText(/Passage evidence:/)).toBeInTheDocument()
  })

  it('compares hypothetical strategies without API writes or stale results', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /attempt strategy/i }))
    expect(screen.getByText(/not a prediction/i)).toBeInTheDocument()
    expect(screen.queryByText(/B minus A:/i)).not.toBeInTheDocument()
    const entries = [
      ['Correct points', '2'],
      ['Wrong deduction', '2/3'],
      ['Scenario A correct', '60'],
      ['Scenario A wrong', '20'],
      ['Scenario A skipped', '20'],
      ['Scenario B correct', '63'],
      ['Scenario B wrong', '27'],
      ['Scenario B skipped', '10']
    ]
    for (const [label, value] of entries) {
      expect(screen.getByLabelText(label)).toHaveValue('')
      await userEvent.type(screen.getByLabelText(label), value)
    }
    await userEvent.click(screen.getByRole('button', { name: /compare scenarios/i }))
    expect(screen.getByText(/B minus A: 4\/3 points/i)).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('Scenario B skipped'))
    expect(screen.queryByText(/B minus A:/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /compare scenarios/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/whole number/i)
    await userEvent.type(screen.getByLabelText('Scenario B skipped'), '10000')
    expect(screen.getByLabelText('Scenario B skipped')).toHaveValue('10000')
    await userEvent.click(screen.getByRole('button', { name: /compare scenarios/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/whole number/i)
    expect(api.mock.calls.every(([req]) => req.method === 'GET')).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: /back to PYQ lab/i }))
    await userEvent.click(await screen.findByRole('button', { name: /attempt strategy/i }))
    expect(screen.getByLabelText('Correct points')).toHaveValue('')
    expect(screen.queryByText(/B minus A:/i)).not.toBeInTheDocument()
  })

  it('computes expected value only from explicit owner accuracy assumptions and clears across modes', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /attempt strategy/i }))
    await userEvent.click(screen.getByRole('radio', { name: /expected value/i }))
    expect(screen.getByText(/not inferred from your history/i)).toBeInTheDocument()
    const entries = [
      ['Correct points', '2'],
      ['Wrong deduction', '2/3'],
      ['Paper total', '100'],
      ['Scenario A attempted', '80'],
      ['Scenario A accuracy assumption (%)', '75'],
      ['Scenario B attempted', '90'],
      ['Scenario B accuracy assumption (%)', '73.333']
    ]
    for (const [label, value] of entries) {
      expect(screen.getByLabelText(label)).toHaveValue('')
      await userEvent.type(screen.getByLabelText(label), value)
    }
    await userEvent.click(screen.getByRole('button', { name: /compare scenarios/i }))
    expect(screen.getByText(/Expected points under your assumptions/i)).toBeInTheDocument()
    expect(screen.getByText(/B minus A: 34997\/3750 points/i)).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('Scenario B accuracy assumption (%)'))
    expect(screen.queryByText(/B minus A:/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /compare scenarios/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/accuracy assumption/i)
    await userEvent.click(screen.getByRole('radio', { name: /explicit counts/i }))
    expect(screen.queryByText(/B minus A:/i)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Scenario A correct')).toHaveValue('')
    expect(api.mock.calls.every(([req]) => req.method === 'GET')).toBe(true)
  })

  it('serves source-bound statements, hides verdicts until submit, and shows exact source lines', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /statement count trainer/i }))
    expect(
      await screen.findByText(/not an official UPSC question and not verified/i)
    ).toBeInTheDocument()
    expect(screen.queryByText(/fictional/i)).not.toBeInTheDocument()
    expect(screen.getByRole('list', { name: /statements/i }).children).toHaveLength(3)
    expect(screen.queryByText(/match count:/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: /statement verdicts/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /check count/i })).toBeDisabled()
    await userEvent.click(screen.getByRole('radio', { name: '2' }))
    await userEvent.click(screen.getByRole('button', { name: /check count/i }))
    expect(await screen.findByText(/match count: 2/i)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: /statement verdicts/i }).children).toHaveLength(3)
    expect(screen.getAllByText(/Indian Geography, page 7/)).toHaveLength(3)
    expect(screen.getByText(/75 percent/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /next statement round/i }))
    expect(await screen.findByRole('button', { name: /skip/i })).toBeInTheDocument()
    expect(api.mock.calls.some(([req]) => req.path === '/pyq/statement-trainer/check')).toBe(true)
  })

  it('lists papers with honest counts', async () => {
    setup({ papers: [paper()] })
    render(<PyqScreen />)
    const row = await screen.findByRole('listitem', { name: /prelims 2023 gs-paper-1/i })
    expect(within(row).getByText(/94 parsed/)).toBeInTheDocument()
    expect(within(row).getByText(/6 failed/)).toBeInTheDocument()
    expect(within(row).getByText(/0 verified/)).toBeInTheDocument()
  })

  it('opens a paper, filters by status and shows each question with a status label', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    expect(await screen.findByText(/Consider the following trees/)).toBeInTheDocument()
    expect(screen.getAllByText('Failed').length).toBeGreaterThan(1) // the badge and the filter option
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /status/i }), 'failed')
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringContaining('status=failed') })
      )
    )
  })

  it('edits a question: text, options and answer, saved through the service', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 1/i }))
    const stem = await screen.findByRole('textbox', { name: /question text/i })
    await userEvent.clear(stem)
    await userEvent.type(stem, 'Fixed text')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /answer/i }), 'b')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/pyq/questions/PRE-2023-GS1-001',
        body: {
          stem: 'Fixed text',
          options: ['Only one', 'Only two', 'All three', 'None'],
          answer: 'b'
        }
      })
    )
  })

  it('says where answers come from and never offers an AI-filled key', async () => {
    setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 1/i }))
    expect(await screen.findByText(/only from the official key or from you/i)).toBeInTheDocument()
    expect(screen.getByText(/source: https:\/\/www.upsc.gov.in\/x.pdf/i)).toBeInTheDocument()
  })

  it('shows the raw text of a failed question next to the editor', async () => {
    setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 2/i }))
    expect(await screen.findByText('raw ocr text')).toBeInTheDocument()
  })

  it('marks a question verified and shows the server reason when it cannot', async () => {
    setup({
      papers: [paper()],
      verify: {
        status: 422,
        body: { detail: 'A verified question needs four options, all filled in.' }
      }
    })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 2/i }))
    await userEvent.click(await screen.findByRole('button', { name: /mark verified/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/needs four options/i)
  })

  it('shows a friendly error when the service is not reachable', async () => {
    ;(window as unknown as { jarvis: unknown }).jarvis = {
      platform: 'test',
      api: vi.fn(async () => ({ status: 500, body: null })),
      status: async () => ({ ready: true })
    }
    render(<PyqScreen />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i)
  })

  it('shows existing tags with their status and who proposed them', async () => {
    setup({
      papers: [paper()],
      questions: [
        q({
          tags: [
            {
              node_id: 'gs2.polity',
              title: 'Constitution and Polity',
              status: 'accepted',
              source: 'owner'
            }
          ]
        })
      ]
    })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 1/i }))
    const list = await screen.findByRole('list', { name: /syllabus tags/i })
    expect(within(list).getByText('Constitution and Polity')).toBeInTheDocument()
    expect(within(list).getByText(/accepted/i)).toBeInTheDocument()
    expect(within(list).getByText(/you added this/i)).toBeInTheDocument()
  })

  it('suggests tags, labelled as suggestions, and the owner accepts or rejects them', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 1/i }))
    await userEvent.click(await screen.findByRole('button', { name: /suggest tags/i }))
    const list = await screen.findByRole('list', { name: /syllabus tags/i })
    expect(within(list).getByText(/suggested by ai/i)).toBeInTheDocument()
    await userEvent.click(
      within(list).getByRole('button', { name: /accept constitution and polity/i })
    )
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/pyq/questions/PRE-2023-GS1-001/tags/gs2.polity',
        body: { decision: 'accept' }
      })
    )
    expect(await within(list).findByText(/^accepted/i)).toBeInTheDocument()
    await userEvent.click(
      within(list).getByRole('button', { name: /reject constitution and polity/i })
    )
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(expect.objectContaining({ body: { decision: 'reject' } }))
    )
  })

  it('lets the owner add a syllabus node by hand', async () => {
    const api = setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 1/i }))
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /add syllabus node/i }),
      'gs2.polity'
    )
    await userEvent.click(screen.getByRole('button', { name: /add tag/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'POST',
        path: '/pyq/questions/PRE-2023-GS1-001/tags',
        body: { node_id: 'gs2.polity' }
      })
    )
  })

  it('cannot suggest tags for a question without text', async () => {
    setup({ papers: [paper()] })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 2/i }))
    expect(await screen.findByRole('button', { name: /suggest tags/i })).toBeDisabled()
  })

  it('finds a source for a verified PYQ, saves it separately and opens its PDF page', async () => {
    const api = setup({ papers: [paper()], questions: [q({ status: 'verified' })] })
    render(
      <MemoryRouter initialEntries={['/pyq']}>
        <GateProvider>
          <Routes>
            <Route path="/pyq" element={<PyqScreen />} />
            <Route path="/study" element={<ReaderTarget />} />
          </Routes>
        </GateProvider>
      </MemoryRouter>
    )
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 1/i }))
    await userEvent.click(await screen.findByRole('button', { name: /find local passages/i }))
    expect(await screen.findByText(source.text)).toBeInTheDocument()
    expect(screen.getByText(/lexical match, not an answer/i)).toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'PUT' }))
    await userEvent.click(screen.getByRole('button', { name: /save passage/i }))
    expect(await screen.findByText(/you saved this passage/i)).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/pyq/questions/PRE-2023-GS1-001/sources/48',
      body: undefined
    })
    await userEvent.click(screen.getByRole('button', { name: /open page 2/i }))
    expect(await screen.findByText('Opened document 7, page 2')).toBeInTheDocument()
  })

  it('does not expose local passage reads when the startup gate lookup fails', async () => {
    const api = setup({
      papers: [paper()],
      questions: [q({ status: 'verified' })],
      unavailableGate: true
    })
    render(
      <MemoryRouter initialEntries={['/pyq']}>
        <GateProvider>
          <PyqScreen />
        </GateProvider>
      </MemoryRouter>
    )
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 1/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'GET',
      path: '/sessions/awaiting-gate',
      body: undefined
    })
    expect(screen.queryByRole('button', { name: /find local passages/i })).not.toBeInTheDocument()
    expect(api.mock.calls.some(([req]) => req.path.includes('/sources'))).toBe(false)
  })

  it('does not carry an old letter into a content edit or a no-op save', async () => {
    const api = setup({
      papers: [paper()],
      questions: [q({ status: 'verified', answer: 'a', answer_source: 'owner-verified' })]
    })
    render(<PyqScreen />)
    await userEvent.click(
      await screen.findByRole('button', { name: /review prelims 2023 gs-paper-1/i })
    )
    await userEvent.click(await screen.findByRole('button', { name: /open question 1/i }))
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
    const questionUrl = '/pyq/questions/PRE-2023-GS1-001'
    let saveRequest = api.mock.calls.find(
      ([req]) => req.method === 'PUT' && req.path === questionUrl
    )?.[0]
    expect(saveRequest?.body).not.toHaveProperty('answer')

    const optionA = screen.getByRole('textbox', { name: /option a/i })
    await userEvent.clear(optionA)
    await userEvent.type(optionA, 'Reordered choice')
    expect(screen.getByRole('combobox', { name: /answer/i })).toHaveValue('')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
    saveRequest = api.mock.calls
      .filter(([req]) => req.method === 'PUT' && req.path === questionUrl)
      .at(-1)?.[0]
    expect(saveRequest?.body).not.toHaveProperty('answer')
  })
})

it('localizes the PYQ workspace and editor in place without changing the original answer data', async () => {
  const api = setup({ papers: [paper()], questions: [q()] })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PyqScreen />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.click(await screen.findByRole('button', { name: 'Review Prelims 2023 gs-paper-1' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Open question 1' }))
  expect(screen.getByRole('textbox', { name: 'Question text' })).toHaveValue(
    'Consider the following trees'
  )
  const before = api.mock.calls.length
  rerender(view('hi'))
  expect(screen.getByRole('textbox', { name: 'प्रश्न का टेक्स्ट' })).toHaveValue(
    'Consider the following trees'
  )
  expect(screen.getByRole('textbox', { name: 'विकल्प a' })).toHaveValue('Only one')
  expect(screen.getByText('स्रोत: https://www.upsc.gov.in/x.pdf')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(before)
  fireEvent.change(screen.getByRole('combobox', { name: 'उत्तर' }), { target: { value: 'b' } })
  fireEvent.click(screen.getByRole('button', { name: 'सहेजें' }))
  expect(await screen.findByText('सहेज दिया।')).toBeVisible()
  expect(api).toHaveBeenCalledWith({
    method: 'PUT',
    path: '/pyq/questions/PRE-2023-GS1-001',
    body: {
      stem: 'Consider the following trees',
      options: ['Only one', 'Only two', 'All three', 'None'],
      answer: 'b'
    }
  })
  rerender(view('en'))
  expect(screen.getByText('Saved.')).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Answer' })).toHaveValue('b')
})

it('opens PYQ Lab question practice directly from the bundled-tags deep link', async () => {
  const api = setup({ papers: [paper()], questions: [q()] })
  const fallback = api.getMockImplementation()!
  api.mockImplementation((req) => {
    if (req.path === '/pyq/lab/journal')
      return Promise.resolve({
        status: 200,
        body: { version: 0, saved: [], answers: {}, notes: {}, history: [], hindi: false }
      })
    if (req.path === '/syllabus/tree') return Promise.resolve({ status: 200, body: [] })
    return fallback(req)
  })
  render(
    <MemoryRouter initialEntries={['/pyq?lab=1']}>
      <Routes>
        <Route path="/pyq" element={<PyqScreen />} />
      </Routes>
    </MemoryRouter>
  )
  expect(await screen.findByRole('heading', { name: 'PYQ practice lab' })).toBeVisible()
  expect(await screen.findByRole('button', { name: /NCERT-tagged only/ })).toBeVisible()
})
