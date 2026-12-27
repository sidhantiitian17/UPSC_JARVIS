import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { CsatPanel } from './csat-panel'
import {
  answerCsat,
  getCsatHistory,
  getCurrentCsat,
  startCsat,
  type CsatSession
} from '../api/client'

vi.mock('../api/client', () => ({
  ApiError: Error,
  answerCsat: vi.fn(),
  getCsatHistory: vi.fn(),
  getCsatReceipt: vi.fn(),
  getCurrentCsat: vi.fn(),
  startCsat: vi.fn()
}))
const session: CsatSession = {
  session_id: 'synthetic-csat',
  topic: 'percentages',
  size: 5,
  seconds_until_expiry: 2700,
  items: [
    {
      position: 1,
      topic: 'percentages',
      prompt: 'Original exercise',
      options: ['A', 'B', 'C', 'D'],
      answered: false
    }
  ]
}
const emptyHistory = {
  entries: [],
  by_topic: [],
  note: 'Local session practice history only — kept in memory until the app restarts, and never official UPSC marks.'
}
afterEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function setup(): Promise<void> {
  vi.mocked(getCsatHistory).mockResolvedValue(emptyHistory)
  vi.mocked(getCurrentCsat).mockResolvedValue(null)
  vi.mocked(startCsat).mockResolvedValue(session)
  await act(async () => {
    render(<CsatPanel onBack={() => undefined} />)
  })
}

it('starts a whole-set timer only on an explicit timed start and rejects a late answer before the next tick', async () => {
  vi.useFakeTimers()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
  await setup()
  expect(screen.queryByRole('timer')).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Practice time limit'), { target: { value: '60' } })
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: 'Start CSAT practice' }))
  )
  expect(screen.getByRole('timer')).toHaveTextContent('5:00')
  fireEvent.click(screen.getByRole('radio', { name: 'B' }))
  clock.mockReturnValue(301000)
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check my answer' })))
  expect(answerCsat).not.toHaveBeenCalled()
  expect(screen.getByText(/time is up/i)).toBeVisible()
  expect(screen.getByRole('radio', { name: 'B' })).toBeDisabled()
})

it('updates after a delayed tick and discards the timer on returning to setup', async () => {
  vi.useFakeTimers()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100)
  await setup()
  fireEvent.change(screen.getByLabelText('Practice time limit'), { target: { value: '90' } })
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: 'Start CSAT practice' }))
  )
  clock.mockReturnValue(450100)
  act(() => vi.advanceTimersByTime(250))
  expect(screen.getByText(/time is up/i)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Back to CSAT setup' }))
  expect(screen.queryByRole('timer')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Practice time limit')).toHaveValue('0')
  expect(screen.getByLabelText('Practice time limit')).toBeEnabled()
  expect(vi.getTimerCount()).toBe(0)
})

it('requires a clear untimed continuation when reopening an existing receipt-bound set', async () => {
  vi.mocked(getCsatHistory).mockResolvedValue(emptyHistory)
  vi.mocked(getCurrentCsat).mockResolvedValue(session)
  await act(async () => {
    render(<CsatPanel onBack={() => undefined} />)
  })
  expect(screen.queryByText('Original exercise')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Continue untimed' }))
  expect(screen.getByText('Original exercise')).toBeVisible()
})

it('exposes reasoning/DI topics and displays local session practice history', async () => {
  vi.mocked(getCurrentCsat).mockResolvedValue(null)
  vi.mocked(getCsatHistory).mockResolvedValue({
    entries: [
      {
        session_id: 'hist-1',
        topic: 'syllogisms',
        size: 5,
        answered: 5,
        correct: 4,
        incorrect: 1,
        accuracy_pct: 80,
        completed: true
      }
    ],
    by_topic: [{ topic: 'syllogisms', sets: 1, answered: 5, correct: 4, accuracy_pct: 80 }],
    note: emptyHistory.note
  })
  await act(async () => {
    render(<CsatPanel onBack={() => undefined} />)
  })
  const select = screen.getByLabelText('Practice topic')
  expect(within(select).getByRole('option', { name: /syllogisms/i })).toBeInTheDocument()
  expect(within(select).getByRole('option', { name: /number series/i })).toBeInTheDocument()
  expect(within(select).getByRole('option', { name: /data interpretation/i })).toBeInTheDocument()
  const hist = screen.getByRole('region', { name: 'Session practice history' })
  expect(within(hist).getByText(/4\/5 correct/i)).toBeInTheDocument()
  // 80% appears twice inside the history card: the entry row and the
  // by-topic summary line, so scope each assertion to its own element.
  expect(within(hist).getByText(/4\/5 correct.*80%/i)).toBeInTheDocument()
  expect(within(hist).getByText(/by topic:.*80%/i)).toBeInTheDocument()
  expect(within(hist).getAllByText(/80%/i)).toHaveLength(2)
})

it('localizes a timed CSAT set in place while retaining the raw choice and timer', async () => {
  vi.useFakeTimers()
  vi.spyOn(performance, 'now').mockReturnValue(1000)
  vi.mocked(getCsatHistory).mockResolvedValue(emptyHistory)
  vi.mocked(getCurrentCsat).mockResolvedValue(null)
  vi.mocked(startCsat).mockResolvedValue(session)
  vi.mocked(answerCsat).mockResolvedValue({
    session_id: session.session_id,
    position: 1,
    choice: 'b',
    correct_choice: 'b',
    outcome: 'correct',
    worked_steps: ['Unchanged synthetic working.']
  })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <CsatPanel onBack={() => undefined} />
    </LocaleProvider>
  )
  const rendered = render(view('en'))
  await act(async () => undefined)
  fireEvent.change(screen.getByLabelText('Practice time limit'), { target: { value: '60' } })
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: 'Start CSAT practice' }))
  )
  fireEvent.click(screen.getByRole('radio', { name: 'B' }))
  rendered.rerender(view('hi'))
  expect(screen.getByRole('radio', { name: 'B' })).toBeChecked()
  expect(screen.getByText('Original exercise')).toBeVisible()
  expect(screen.getByRole('timer', { name: 'शेष अभ्यास समय' })).toHaveTextContent('5:00')
  expect(startCsat).toHaveBeenCalledTimes(1)
  expect(getCurrentCsat).toHaveBeenCalledTimes(1)
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'मेरा उत्तर जाँचें' })))
  expect(answerCsat).toHaveBeenCalledExactlyOnceWith(session.session_id, 1, 'b')
  expect(screen.getByText('Unchanged synthetic working.')).toBeVisible()
  expect(screen.getByText(/आपका दर्ज विकल्प: B/)).toBeVisible()
  rendered.rerender(view('en'))
  expect(screen.getByText(/Your recorded choice: B/)).toBeVisible()
})
