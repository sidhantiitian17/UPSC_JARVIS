import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { ThreePassPanel } from './three-pass-panel'
import type { ThreePassPlan } from '../api/client'

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  enroll: vi.fn(),
  sources: vi.fn(),
  confirmSource: vi.fn(),
  analysis: vi.fn(),
  open: vi.fn(),
  reset: vi.fn()
}))
vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  getThreePass: mock.get,
  enrollThreePass: mock.enroll,
  findPracticeSources: mock.sources,
  confirmThreePassSource: mock.confirmSource,
  confirmThreePassAnalysis: mock.analysis,
  openThreePass: mock.open,
  resetThreePass: mock.reset
}))

const baseline: ThreePassPlan = {
  plan_id: 'plan',
  question_id: 'question',
  version: 1,
  stage: 'baseline',
  baseline_attempt_id: 'baseline',
  second_attempt_id: null,
  third_attempt_id: null,
  source_chunk_id: null,
  second_not_before: null,
  third_not_before: null,
  analysis_note: null
}
const candidate = {
  chunk_id: 3,
  document_id: 4,
  book_sha256: 'a'.repeat(64),
  page: 1,
  char_start: 0,
  char_end: 18,
  title: 'Synthetic book',
  text: 'Synthetic passage.',
  matched_terms: ['synthetic'],
  coverage: 0.5
}
const ready = {
  ...baseline,
  stage: 'source_confirmed' as const,
  version: 2,
  source_chunk_id: 3,
  second_not_before: '2027-01-01T00:00:00Z'
}

describe('explicit three-pass owner actions', () => {
  beforeEach(() => vi.resetAllMocks())
  it('enrolls the baseline and confirms exact source only after owner selection and delay', async () => {
    mock.get.mockResolvedValueOnce(null)
    mock.enroll.mockResolvedValue(baseline)
    mock.sources.mockResolvedValue({
      attempt_id: 'baseline',
      question_id: 'question',
      saved: [],
      suggestions: [candidate]
    })
    mock.confirmSource.mockResolvedValue(ready)
    render(<ThreePassPanel questionId="question" baselineId="baseline" onBack={() => undefined} />)
    const enroll = await screen.findByRole('button', { name: /enroll this receipt/i })
    expect(mock.enroll).not.toHaveBeenCalled()
    await userEvent.click(enroll)
    expect(mock.enroll).toHaveBeenCalledWith('baseline')
    const lookup = await screen.findByRole('button', { name: /find source candidates/i })
    expect(mock.sources).not.toHaveBeenCalled()
    await userEvent.click(lookup)
    await userEvent.click(await screen.findByRole('radio', { name: /synthetic book/i }))
    const confirm = screen.getByRole('button', { name: /confirm source and delay/i })
    expect(confirm).toBeDisabled()
    await userEvent.selectOptions(screen.getByLabelText(/pass 2 delay/i), '24')
    await userEvent.click(screen.getByRole('checkbox', { name: /I reviewed this candidate/i }))
    await userEvent.click(confirm)
    expect(mock.confirmSource).toHaveBeenCalledWith('plan', {
      version: 1,
      confirmed: true,
      chunk_id: 3,
      book_sha256: 'a'.repeat(64),
      page: 1,
      char_start: 0,
      char_end: 18,
      quote: 'Synthetic passage.',
      delay_hours: 24
    })
    expect(await screen.findByRole('button', { name: /open pass 2/i })).toBeInTheDocument()
    expect(mock.open).not.toHaveBeenCalled()
  })
  it('requires a separate owner analysis confirmation and explicitly opens the assigned third attempt', async () => {
    const second = {
      ...baseline,
      stage: 'second_complete' as const,
      version: 3,
      second_attempt_id: 'second'
    }
    const scheduled = {
      ...second,
      stage: 'trap_confirmed' as const,
      version: 4,
      third_not_before: '2027-01-01T00:00:00Z'
    }
    mock.get.mockResolvedValue(second)
    mock.analysis.mockResolvedValue(scheduled)
    mock.open.mockResolvedValue({
      plan: { ...scheduled, stage: 'third_open', version: 5, third_attempt_id: 'third' },
      attempt: {
        attempt_id: 'third',
        question_id: 'question',
        year: 2027,
        number: 1,
        paper: 'gs-paper-1',
        page: 1,
        stem: 'Fictional assigned prompt.',
        options: ['A', 'B', 'C', 'D'],
        started_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 120000).toISOString()
      }
    })
    render(<ThreePassPanel questionId="question" onBack={() => undefined} />)
    const confirm = await screen.findByRole('button', { name: /confirm analysis and delay/i })
    expect(confirm).toBeDisabled()
    await userEvent.type(
      screen.getByLabelText(/private owner analysis/i),
      'Read the wording carefully.'
    )
    await userEvent.selectOptions(screen.getByLabelText(/pass 3 delay/i), '0')
    expect(confirm).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: /confirm my own analysis/i }))
    await userEvent.click(confirm)
    expect(mock.analysis).toHaveBeenCalledWith('plan', {
      version: 3,
      confirmed: true,
      second_attempt_id: 'second',
      note: 'Read the wording carefully.',
      delay_hours: 0
    })
    expect(mock.open).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByRole('button', { name: /open pass 3/i }))
    expect(mock.open).toHaveBeenCalledWith('plan', 4, 3, false)
    expect(await screen.findByText('Fictional assigned prompt.')).toBeInTheDocument()
    expect(screen.queryByText(/owner-confirmed answer: [A-D]/i)).not.toBeInTheDocument()
  })

  it('requires an explicit reset and does not implicitly open a stale plan', async () => {
    mock.get.mockResolvedValue({ ...baseline, stage: 'invalidated' })
    mock.reset.mockResolvedValue({ reset: true })
    render(<ThreePassPanel questionId="question" onBack={() => undefined} />)
    expect(await screen.findByText(/question revision changed/i)).toBeInTheDocument()
    expect(mock.open).not.toHaveBeenCalled()
    const reset = screen.getByRole('button', { name: /reset progression/i })
    expect(reset).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: /reset this plan/i }))
    await userEvent.click(reset)
    expect(mock.reset).toHaveBeenCalledWith('plan', 1)
  })
})

it('switches EN-HI-EN with chosen source, exact quote and delay intact and confirmation still required', async () => {
  vi.resetAllMocks()
  mock.get.mockResolvedValue(baseline)
  mock.sources.mockResolvedValue({
    attempt_id: 'baseline',
    question_id: 'question',
    saved: [],
    suggestions: [candidate]
  })
  mock.confirmSource.mockResolvedValue(ready)
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <ThreePassPanel questionId="question" onBack={vi.fn()} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await userEvent.click(await screen.findByRole('button', { name: 'Find source candidates' }))
  await userEvent.click(await screen.findByRole('radio', { name: /Synthetic book/ }))
  await userEvent.selectOptions(screen.getByLabelText('Pass 2 delay'), '24')
  rerender(view('hi'))
  expect(screen.getByRole('radio', { name: /Synthetic book/ })).toBeChecked()
  expect(screen.getByText(candidate.text)).toBeVisible()
  expect(screen.getByLabelText('चरण 2 की देरी')).toHaveValue('24')
  const confirm = screen.getByRole('button', { name: 'स्रोत और देरी की पुष्टि करें' })
  expect(confirm).toBeDisabled()
  expect(mock.get).toHaveBeenCalledTimes(1)
  expect(mock.sources).toHaveBeenCalledTimes(1)
  await userEvent.click(
    screen.getByRole('checkbox', {
      name: 'मैंने यह सुझाव देखा है और इसकी प्रासंगिकता की पुष्टि करता हूँ।'
    })
  )
  await userEvent.click(confirm)
  expect(mock.confirmSource).toHaveBeenCalledWith('plan', {
    version: 1,
    confirmed: true,
    chunk_id: 3,
    book_sha256: candidate.book_sha256,
    quote: candidate.text,
    page: 1,
    char_start: 0,
    char_end: 18,
    delay_hours: 24
  })
  expect(mock.open).not.toHaveBeenCalled()
  expect(await screen.findByRole('button', { name: 'चरण 2 खोलें' })).toBeVisible()
  rerender(view('en'))
  expect(screen.getByRole('button', { name: 'Open pass 2' })).toBeVisible()
})
