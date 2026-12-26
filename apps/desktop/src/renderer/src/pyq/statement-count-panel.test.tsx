import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  getStatementRound,
  checkStatementRound,
  type StatementRound,
  type StatementReceipt
} from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { StatementCountPanel } from './statement-count-panel'

const gate = vi.hoisted(() => ({
  privacyPending: false,
  privacyUncertain: false,
  privacyRevision: 0,
  annotationsLocked: false,
  gateRevision: 0
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
vi.mock('../api/client', () => ({
  getStatementRound: vi.fn(),
  checkStatementRound: vi.fn(),
  ApiError: class extends Error {}
}))

const lines = [
  'Fictional archive has 17 units.',
  'Fictional archive uses blue panels.',
  'Fictional archive stores paper notes.'
]
const round: StatementRound = {
  available: true,
  reason: null,
  label: 'Source matching only; not official.',
  pyq: { question_id: 'fiction', year: 2024, number: 901, page: 1, stem: 'Fictional archive' },
  statements: [lines[0].replace('17', '20'), lines[1], lines[2]],
  choices: [0, 1, 2, 3],
  fingerprint: 'a'.repeat(64),
  variant: 0
}
const receipt: StatementReceipt = {
  outcome: 'correct',
  chosen_count: 2,
  correct_count: 2,
  label: round.label,
  verdicts: round.statements.map((statement, i) => ({
    statement,
    truth: i !== 0,
    mark: null,
    mark_correct: null,
    source: {
      title: 'Original fixture',
      page: 1,
      chunk_id: 1,
      book_sha256: 'b'.repeat(64),
      line: lines[i]
    }
  }))
}
function pending<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const back = vi.fn()
beforeEach(() => {
  Object.assign(gate, {
    privacyPending: false,
    privacyUncertain: false,
    privacyRevision: 0,
    annotationsLocked: false,
    gateRevision: 0
  })
  vi.clearAllMocks()
  vi.mocked(getStatementRound).mockResolvedValue(round)
  vi.mocked(checkStatementRound).mockResolvedValue(receipt)
})
async function submit(): Promise<void> {
  await screen.findByRole('list', { name: 'Statements' })
  fireEvent.click(screen.getByRole('radio', { name: /^2$/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Check count' }))
}
it('labels exact matches and altered wording, never factual truth, and verifies fresh identity before revealing', async () => {
  render(<StatementCountPanel onBack={back} />)
  expect(await screen.findAllByRole('radio', { name: 'Matches source' })).toHaveLength(3)
  // This radio label occurs three times; use group-scoped query.
  expect(screen.queryByRole('radio', { name: /^True$/ })).toBeNull()
  expect(screen.getByText('How many statements match the source verbatim?')).toBeVisible()
  await submit()
  const verdicts = await screen.findByRole('list', { name: 'Statement verdicts' })
  expect(within(verdicts).getByText('Altered from source')).toBeVisible()
  expect(within(verdicts).getAllByText('Matches source').length).toBe(2)
  expect(screen.getByText(/Match count: 2/)).toBeVisible()
  expect(getStatementRound).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('radio', { name: '2' })).toBeDisabled()
})
it('never restores a pending receipt after privacy change or source replacement', async () => {
  const late = pending<StatementReceipt>()
  vi.mocked(checkStatementRound).mockReturnValueOnce(late.promise)
  const view = render(<StatementCountPanel onBack={back} />)
  await submit()
  gate.privacyPending = true
  view.rerender(<StatementCountPanel onBack={back} />)
  await act(async () => late.resolve(receipt))
  expect(screen.queryByText(/Original fixture/)).toBeNull()
  expect(screen.queryByRole('list', { name: 'Statement verdicts' })).toBeNull()
  gate.privacyPending = false
  gate.privacyRevision = 1
  view.rerender(<StatementCountPanel onBack={back} />)
  vi.mocked(getStatementRound).mockResolvedValueOnce({ ...round, fingerprint: 'c'.repeat(64) })
  await submit()
  expect(await screen.findByRole('alert')).toHaveTextContent(/changed/i)
  expect(screen.queryByRole('list', { name: 'Statement verdicts' })).toBeNull()
})
it('shows honest no-eligible state and never submits, with refresh available', async () => {
  vi.mocked(getStatementRound).mockResolvedValueOnce({
    ...round,
    available: false,
    reason: 'No current matching line.',
    pyq: null,
    fingerprint: null,
    statements: []
  })
  render(<StatementCountPanel onBack={back} />)
  expect(await screen.findByText('No current matching line.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Check count' })).toBeNull()
  expect(checkStatementRound).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh round' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Check count' })).toBeDisabled())
})

it('drops a pending reveal when its selected round is refreshed or unmounted', async () => {
  const late = pending<StatementReceipt>()
  vi.mocked(checkStatementRound).mockReturnValueOnce(late.promise)
  const view = render(<StatementCountPanel onBack={back} />)
  await submit()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh round' }))
  await screen.findByRole('list', { name: 'Statements' })
  await act(async () => late.resolve(receipt))
  expect(screen.queryByRole('list', { name: 'Statement verdicts' })).toBeNull()
  const afterClose = pending<StatementReceipt>()
  vi.mocked(checkStatementRound).mockReturnValueOnce(afterClose.promise)
  await submit()
  const count = vi.mocked(getStatementRound).mock.calls.length
  view.unmount()
  await act(async () => afterClose.resolve(receipt))
  expect(vi.mocked(getStatementRound).mock.calls.length).toBe(count)
})

it('localizes a statement round in place without changing its selected count or exact source', async () => {
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <StatementCountPanel onBack={back} />
    </LocaleProvider>
  )
  const rendered = render(view('en'))
  await screen.findByRole('list', { name: 'Statements' })
  fireEvent.click(screen.getByRole('radio', { name: /^2$/ }))
  rendered.rerender(view('hi'))
  expect(screen.getByRole('radio', { name: '2' })).toBeChecked()
  expect(screen.getByText(round.statements[0])).toBeVisible()
  expect(getStatementRound).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'गिनती जाँचें' }))
  expect(await screen.findByRole('list', { name: 'कथनों की जाँच' })).toBeVisible()
  expect(checkStatementRound).toHaveBeenCalledExactlyOnceWith({
    pyq_id: 'fiction',
    fingerprint: round.fingerprint,
    chosen_count: 2,
    marks: [null, null, null],
    variant: 0
  })
  expect(screen.getByText(/Fictional archive has 17 units\./)).toBeVisible()
  rendered.rerender(view('en'))
  expect(screen.getByRole('list', { name: 'Statement verdicts' })).toBeVisible()
  expect(getStatementRound).toHaveBeenCalledTimes(2)
})
