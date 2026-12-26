import { LocaleProvider } from '../i18n/locale-context'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { EveningPreview } from './evening-preview'
import { getReviewQueue, revealReviewPreview } from '../api/client'
import type { ReviewCard } from '../api/client'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { IDLE, start } from '../timer/timer-machine'

vi.mock('../api/client', () => ({ getReviewQueue: vi.fn(), revealReviewPreview: vi.fn() }))
vi.mock('../api/intention', () => ({
  readIntention: async () => ({
    local_date: '2026-11-01',
    tomorrow_date: '2026-11-02',
    today: null,
    tomorrow: null,
    subjects: [{ id: 'polity', title: 'Polity' }]
  })
}))

const card = (i: number): ReviewCard => ({
  card_id: i,
  question_id: i,
  subject: 'Invented',
  due: '2026-11-01T00:00:00+00:00',
  revision: String(i).padStart(64, '0'),
  stem: `Question ${i}`,
  options: [`Choice A ${i}`, `Choice B ${i}`],
  answered_index: null,
  pyq_source: null
})
const hooks = vi.fn()
const timer: TimerApi = {
  state: IDLE,
  clock: '50:00',
  focusedSeconds: 0,
  minutes: { focus: 50, break: 10 },
  startFocus: hooks,
  startBreak: hooks,
  pause: hooks,
  resume: hooks,
  stop: hooks
}
const view = (onReview = hooks, value = timer): React.JSX.Element => (
  <MemoryRouter>
    <TimerContext.Provider value={value}>
      <EveningPreview onReview={onReview} />
    </TimerContext.Provider>
  </MemoryRouter>
)
afterEach(() => {
  vi.clearAllMocks()
  vi.mocked(revealReviewPreview).mockImplementation(async (i) => ({
    answer_index: 1,
    explanation: `Explanation ${i}`,
    source_quote: `Source passage ${i}`
  }))
})
vi.mocked(revealReviewPreview).mockImplementation(async (i) => ({
  answer_index: 1,
  explanation: `Explanation ${i}`,
  source_quote: `Source passage ${i}`
}))

it('opens explicitly, caps the no-credit snapshot at five in existing order, and reveals exact evidence', async () => {
  vi.mocked(getReviewQueue).mockResolvedValue(Array.from({ length: 7 }, (_, i) => card(i + 1)))
  render(view())
  expect(getReviewQueue).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Evening review preview' }))
  expect(await screen.findByText('Question 1')).toBeVisible()
  expect(screen.getByText(/5 of 7 eligible cards/i)).toBeVisible()
  expect(screen.queryByText('Explanation 1')).not.toBeInTheDocument()
  for (let i = 1; i <= 5; i++) {
    expect(screen.getByText(`Question ${i}`)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Reveal recorded answer' }))
    expect(await screen.findByText(`Recorded answer: Choice B ${i}`)).toBeVisible()
    expect(screen.getByText(`Explanation ${i}`)).toBeVisible()
    expect(screen.getByText(`Source passage ${i}`)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: i < 5 ? 'Next card' : 'Finish preview' }))
  }
  expect(screen.getByRole('status')).toHaveTextContent(/preview ended.*no review rating recorded/i)
  expect(screen.queryByText('Question 6')).not.toBeInTheDocument()
  expect(getReviewQueue).toHaveBeenCalledTimes(6)
  expect(revealReviewPreview).toHaveBeenCalledTimes(5)
  expect(hooks).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open normal Review' }))
  expect(hooks).toHaveBeenCalledTimes(1)
})

it('reports fewer, empty, and errors, retries explicitly and discards tomorrow intention on close', async () => {
  vi.mocked(getReviewQueue)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([card(1)])
  render(view())
  const open = (): void => {
    fireEvent.click(screen.getByRole('button', { name: 'Evening review preview' }))
  }
  open()
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i)
  fireEvent.click(screen.getByRole('button', { name: 'Retry queue' }))
  expect(await screen.findByText(/no eligible cards/i)).toBeVisible()
  fireEvent.change(await screen.findByLabelText('Available minutes tomorrow'), {
    target: { value: '180' }
  })
  fireEvent.change(screen.getByLabelText('First subject tomorrow'), { target: { value: 'polity' } })
  open()
  open()
  expect(await screen.findByText(/1 of 1 eligible cards/i)).toBeVisible()
  expect(await screen.findByLabelText('Available minutes tomorrow')).toHaveValue(null)
  expect(screen.getByLabelText('First subject tomorrow')).toHaveValue('')
  expect(hooks).not.toHaveBeenCalled()
})

it('discards a pending snapshot and intention when the actual timer becomes active', async () => {
  let resolve: (cards: ReviewCard[]) => void = () => undefined
  vi.mocked(getReviewQueue).mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r
      })
  )
  const { rerender } = render(view())
  fireEvent.click(screen.getByRole('button', { name: 'Evening review preview' }))
  fireEvent.change(await screen.findByLabelText('First subject tomorrow'), {
    target: { value: 'polity' }
  })
  rerender(view(hooks, { ...timer, state: start('focus', 3_000_000, Date.now()) }))
  await act(async () => resolve([card(1)]))
  expect(screen.queryByRole('region', { name: 'Evening review preview' })).not.toBeInTheDocument()
  rerender(view())
  expect(screen.queryByLabelText('First subject tomorrow')).not.toBeInTheDocument()
})

it('reveals bound PYQ provenance only on request and never invents a missing answer', async () => {
  vi.mocked(getReviewQueue).mockResolvedValue([
    {
      ...card(1),

      pyq_source: {
        question_id: 'synthetic/q1',
        revision: 'rev 1',
        year: 2026,
        paper: 'Invented Paper',
        number: 12,
        page: 7,
        source_url: 'https://example.invalid/file.pdf',
        source_sha256: 'a'.repeat(64)
      }
    }
  ])
  vi.mocked(revealReviewPreview).mockResolvedValueOnce({
    answer_index: 99,
    explanation: '',
    source_quote: ''
  })
  render(view())
  fireEvent.click(screen.getByRole('button', { name: 'Evening review preview' }))
  await screen.findByText('Question 1')
  expect(screen.queryByRole('link', { name: 'Open original PYQ' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Reveal recorded answer' }))
  expect(await screen.findByText('Recorded answer unavailable.')).toBeVisible()
  expect(screen.getByText(/Recorded paper: 2026 Invented Paper, question 12, page 7/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'Open original PYQ' })).toHaveAttribute(
    'href',
    '/pyq/question/synthetic%2Fq1?revision=rev%201'
  )
})

it.each([
  ['missing eligibility', []],
  ['changed revision', [{ ...card(1), revision: 'f'.repeat(64) }]],
  ['changed answer identity', [{ ...card(1), revision: 'a'.repeat(64) }]],
  ['changed source evidence', [{ ...card(1), revision: 'b'.repeat(64) }]],
  ['changed prompt', [{ ...card(1), stem: 'Changed question' }]]
])('refuses a reveal with %s, without displaying stale answer evidence', async (_, changed) => {
  vi.mocked(getReviewQueue)
    .mockResolvedValueOnce([card(1)])
    .mockResolvedValueOnce(changed)
  render(view())
  fireEvent.click(screen.getByRole('button', { name: 'Evening review preview' }))
  await screen.findByText('Question 1')
  fireEvent.click(screen.getByRole('button', { name: 'Reveal recorded answer' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/changed|no longer eligible/i)
  expect(screen.queryByText('Recorded answer: Choice B 1')).not.toBeInTheDocument()
  expect(screen.queryByText('Source passage 1')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Retry queue' })).toBeVisible()
  expect(getReviewQueue).toHaveBeenCalledTimes(2)
})

it('allows one pending reveal and ignores its reply after close/reopen', async () => {
  let resolve: (cards: ReviewCard[]) => void = () => undefined
  vi.mocked(getReviewQueue)
    .mockResolvedValueOnce([card(1)])
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r
        })
    )
    .mockResolvedValueOnce([card(2)])
  render(view())
  const open = (): void => {
    fireEvent.click(screen.getByRole('button', { name: 'Evening review preview' }))
  }
  open()
  await screen.findByText('Question 1')
  const reveal = screen.getByRole('button', { name: 'Reveal recorded answer' })
  fireEvent.click(reveal)
  fireEvent.click(reveal)
  expect(reveal).toBeDisabled()
  expect(getReviewQueue).toHaveBeenCalledTimes(2)
  open()
  open()
  await screen.findByText('Question 2')
  await act(async () => resolve([card(1)]))
  expect(screen.queryByText('Recorded answer: Choice B 1')).not.toBeInTheDocument()
  expect(screen.queryByText('Question 1')).not.toBeInTheDocument()
})

it('does not reveal an answer when revalidation fails to load', async () => {
  vi.mocked(getReviewQueue)
    .mockResolvedValueOnce([card(1)])
    .mockRejectedValueOnce(new Error('offline'))
  render(view())
  fireEvent.click(screen.getByRole('button', { name: 'Evening review preview' }))
  await screen.findByText('Question 1')
  fireEvent.click(screen.getByRole('button', { name: 'Reveal recorded answer' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not recheck/i)
  expect(screen.queryByText('Recorded answer: Choice B 1')).not.toBeInTheDocument()
})

it('refuses changed bound PYQ source revision even while the card revision is unchanged', async () => {
  const source = {
    question_id: 'invented',
    revision: 'a',
    year: 2026,
    paper: 'Synthetic',
    number: 1,
    page: 1,
    source_url: 'https://example.invalid/source.pdf',
    source_sha256: 'a'.repeat(64)
  }
  const old = { ...card(1), pyq_source: source }
  vi.mocked(getReviewQueue)
    .mockResolvedValueOnce([old])
    .mockResolvedValueOnce([{ ...old, pyq_source: { ...source, revision: 'b' } }])
  render(view())
  fireEvent.click(screen.getByRole('button', { name: 'Evening review preview' }))
  await screen.findByText('Question 1')
  fireEvent.click(screen.getByRole('button', { name: 'Reveal recorded answer' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/changed/i)
  expect(screen.queryByRole('link', { name: 'Open original PYQ' })).not.toBeInTheDocument()
})

it('uses exact Hindi evening controls after locale approval and preserves the English action on return', async () => {
  vi.mocked(getReviewQueue).mockResolvedValue([card(1)])
  const onReview = vi.fn()
  const localized = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>{view(onReview)}</LocaleProvider>
  )
  const { rerender } = render(localized('en'))
  expect(screen.getByRole('button', { name: 'Evening review preview', exact: true })).toBeVisible()
  rerender(localized('hi'))
  const region = screen.getByRole('region', { name: 'शाम का दोहराव पूर्वावलोकन', exact: true })
  const toggle = within(region).getByRole('button', {
    name: 'शाम का दोहराव पूर्वावलोकन',
    exact: true
  })
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(await within(region).findByText('Question 1', { exact: true })).toBeVisible()
  expect(
    screen.queryByRole('region', { name: 'Evening review preview', exact: true })
  ).not.toBeInTheDocument()
  expect(
    within(region).queryByRole('button', { name: 'Open normal Review', exact: true })
  ).not.toBeInTheDocument()
  fireEvent.click(within(region).getByRole('button', { name: 'सामान्य दोहराव खोलें', exact: true }))
  expect(onReview).toHaveBeenCalledOnce()
  rerender(localized('en'))
  expect(screen.getByRole('button', { name: 'Open normal Review', exact: true })).toBeVisible()
  expect(getReviewQueue).toHaveBeenCalledOnce()
})
