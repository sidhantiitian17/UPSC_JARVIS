/** Where the result sits, and that nothing is asked before a wrong answer is shown. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import type { PyqPractice } from '../api/client'
import { GateView } from '../gate/gate-view'
import { LocaleProvider } from '../i18n/locale-context'
import { PracticePanel } from '../pyq/practice-panel'
import { SectionalPanel } from '../pyq/sectional-panel'
import { ReviewSession } from '../review/review-session'

type Request = { method: string; path: string; body?: { chosen_index?: number; choice?: string } }

const VIEW = {
  status: 'untested',
  summary: 'Check this first: Structure of Parliament.',
  note: null,
  topics: [],
  earlier: [],
  read_first: [
    {
      topic: { id: 's', title: 'Structure of Parliament' },
      passage: {
        document_id: 9,
        title: 'Polity Reader',
        page: 4,
        paragraph: 1,
        excerpt: null
      }
    }
  ]
}
const options = ['Alpha', 'Beta', 'Gamma', 'Delta']
let routes: Record<string, (request: Request) => unknown>
const api = vi.fn(async (request: Request) => {
  if (request.path.startsWith('/foundations/')) return { status: 200, body: VIEW }
  const body = routes[request.path]?.(request)
  return body === undefined ? { status: 404, body: null } : { status: 200, body }
})
const asked = (): string[] =>
  api.mock.calls.map(([r]) => r.path).filter((p) => p.startsWith('/foundations/'))

beforeEach(() => {
  routes = {}
  api.mockClear()
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api, platform: 'test' } })
})
const attempt = {
  attempt_id: 'one',
  question_id: 'PRE-1',
  year: 2018,
  paper: 'gs-paper-1',
  number: 31,
  page: 15,
  stem: 'Regarding Money Bill?',
  options,
  source_url: null,
  source_sha256: null,
  started_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 120_000).toISOString(),
  resumed: false
} as unknown as PyqPractice

it.each([
  ['incorrect', ['/foundations/pyq/PRE-1']],
  ['correct', []],
  ['unscored', []]
])('a practised past question that is %s', async (outcome, expected) => {
  routes['/pyq/practice/one/finish'] = () => ({
    attempt_id: 'one',
    choice: 'a',
    correct_choice: outcome === 'unscored' ? null : 'c',
    outcome,
    elapsed_seconds: 3,
    confidence_pct: null
  })
  render(
    <MemoryRouter>
      <PracticePanel attempt={attempt} onBack={() => undefined} />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('radio', { name: /Alpha/ }))
  expect(asked()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Submit practice answer' }))
  await screen.findByText(/local practice answer|Saved as unscored/)
  if (expected.length) await screen.findByRole('button', { name: /Check this first/ })
  expect(asked()).toEqual(expected)
})

it('a mini-mock asks only for its wrong answers', async () => {
  const item = (position: number): object => ({
    position,
    question_id: `q${position}`,
    year: 2020,
    number: position,
    page: 1,
    stem: `Stem ${position}`,
    options,
    source_url: 'x',
    choice: 'a'
  })
  routes['/pyq/sectional/topics'] = () => []
  routes['/pyq/sectional/active'] = () => null
  routes['/pyq/sectional/latest'] = () => ({
    run_id: 'r',
    topic_id: 't',
    topic_title: 'T',
    size: 5,
    rubric: 'no_penalty',
    started_at: new Date().toISOString(),
    expires_at: new Date().toISOString(),
    finished_at: new Date().toISOString(),
    status: 'finished',
    invalidated_items: [],
    items: [item(1), item(2), item(3)],
    result: {
      points_thirds: 6,
      max_points_thirds: 18,
      correct: 1,
      incorrect: 1,
      skipped: 1,
      answers: [
        { position: 1, choice: 'a', correct_choice: 'a', outcome: 'correct' },
        { position: 2, choice: 'a', correct_choice: 'b', outcome: 'incorrect' },
        { position: 3, choice: null, correct_choice: 'b', outcome: 'skipped' }
      ]
    }
  })
  render(
    <MemoryRouter>
      <SectionalPanel onBack={() => undefined} />
    </MemoryRouter>
  )
  await screen.findByRole('button', { name: /Check this first/ })
  expect(asked()).toEqual(['/foundations/pyq/q2'])
})

function gateRoutes(correct: number, more: object = {}): void {
  routes['/sessions/3/gate'] = () => ({
    session_id: 3,
    questions: [{ id: 1, stem: 'First?', options, style: 'recall', interleaved: false }],
    answered_question_ids: [],
    discarded: 0,
    fallback_used: false,
    short_range: false
  })
  routes['/sessions/3/gate/answer'] = () => ({
    question_id: 1,
    correct: correct === 1,
    chosen_index: 0,
    answer_index: correct === 1 ? 0 : 1,
    explanation: '',
    source_quote: ''
  })
  routes['/sessions/3/gate/finish'] = () => ({
    session_id: 3,
    total: 1,
    correct,
    retention_pct: 100 * correct,
    passed: correct === 1,
    skipped: false,
    xp: 0,
    pass_mark: 70,
    evidence_status: 'source_text_checked',
    source_proof_status: 'content_bound',
    restudy: [],
    nodes: [],
    ...more
  })
}
async function runGate(onClose = vi.fn()): Promise<typeof onClose> {
  render(<GateView sessionId={3} documentId={7} onClose={onClose} />)
  fireEvent.click(await screen.findByRole('radio', { name: 'Alpha' }))
  fireEvent.click(screen.getByRole('button', { name: /^Green/ }))
  await screen.findByTestId('verdict')
  expect(asked()).toEqual([]) // the check is not finished yet
  fireEvent.click(screen.getByRole('button', { name: 'See result' }))
  await screen.findByRole('region', { name: 'Gate result' })
  return onClose
}

it('a recall check shows it on the finished result only, and opens the page by closing', async () => {
  gateRoutes(0)
  const onClose = await runGate()
  fireEvent.click(await screen.findByRole('button', { name: /Check this first/ }))
  expect(asked()).toEqual(['/foundations/gate/3'])
  fireEvent.click(screen.getByRole('button', { name: 'Open page 4 of Polity Reader' }))
  expect(onClose).toHaveBeenCalledWith({ openPage: { documentId: 9, page: 4 } })
})

it.each([
  ['all right', 1, {}],
  ['an ungraded older check', 0, { evidence_status: 'practice_legacy' }],
  ['a historical result', 0, { source_proof_status: 'prior_source_check' }]
])('a recall check with %s asks nothing', async (_, correct, more) => {
  gateRoutes(correct, more)
  await runGate()
  expect(asked()).toEqual([])
})

it.each([
  [0, ['/foundations/review/101']],
  [1, []]
])(
  'a review card asks only after a wrong answer is shown (choice %s)',
  async (choice, expected) => {
    routes['/review/queue'] = () => [
      {
        card_id: 1,
        question_id: 101,
        subject: 'x',
        due: 'x',
        revision: '1'.repeat(64),
        stem: 'First?',
        options,
        answered_index: null
      }
    ]
    routes['/review/cards/1/answer'] = (r) => ({
      chosen_index: r.body?.chosen_index,
      answer_receipt: 'a'.repeat(64),
      correct: r.body?.chosen_index === 1,
      answer_index: 1,
      explanation: '',
      source_quote: ''
    })
    render(
      <MemoryRouter>
        <LocaleProvider locale="en">
          <ReviewSession onClose={() => undefined} />
        </LocaleProvider>
      </MemoryRouter>
    )
    await screen.findByText('First?')
    expect(asked()).toEqual([])
    fireEvent.click(screen.getAllByRole('radio')[choice]!)
    await screen.findByTestId('verdict')
    if (expected.length) await screen.findByRole('button', { name: /Check this first/ })
    await waitFor(() => expect(asked()).toEqual(expected))
  }
)
