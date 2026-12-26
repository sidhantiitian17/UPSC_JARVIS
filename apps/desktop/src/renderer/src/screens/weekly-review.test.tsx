import { LocaleProvider } from '../i18n/locale-context'
import { WeeklyRevision } from '../insights/weekly-revision'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../routes'
import { ConsolidationPractice } from '../insights/consolidation-practice'
import { TimerProvider, useTimer } from '../timer/timer-context'

type Res = { status: number; body: unknown }
const WEEK = {
  as_of: '2026-11-07T10:00:00+00:00',
  logged_updates: 4,
  distinct_cards: 2,
  non_again_ratings: 2,
  again_or_lapse: 2,
  days: Array.from({ length: 7 }, (_, index) => ({
    date: `2026-11-0${index + 1}`,
    logged_updates: index === 0 || index === 6 ? 2 : 0,
    non_again_ratings: index === 0 ? 2 : 0,
    again_or_lapse: index === 6 ? 2 : 0
  })),
  queue: {
    due_now: 3,
    overdue: 1,
    remaining_today: 2,
    by_source: [
      { source: 'generated', due: 0 },
      { source: 'fallback', due: 0 },
      { source: 'pyq', due: 3 }
    ]
  }
}
const EMPTY = {
  ...WEEK,
  logged_updates: 0,
  distinct_cards: 0,
  non_again_ratings: 0,
  again_or_lapse: 0,
  days: WEEK.days.map((day) => ({
    ...day,
    logged_updates: 0,
    non_again_ratings: 0,
    again_or_lapse: 0
  })),
  queue: { ...WEEK.queue, due_now: 0, overdue: 0, by_source: [] }
}
function setup(reply: () => Res, cards?: () => object[]): ReturnType<typeof vi.fn> {
  const api = vi.fn(async ({ path }: { path: string }) => {
    if (path === '/insights/week') return new Promise(() => undefined)
    if (path === '/review/weekly') return reply()
    if (path === '/review/queue') return { status: 200, body: cards?.() ?? [] }
    if (path.includes('/preview?revision=')) {
      const n = Number(path.split('/')[3])
      return {
        status: 200,
        body: {
          answer_index: 1,
          explanation: `Recorded explanation ${n}`,
          source_quote: `Recorded source ${n}`
        }
      }
    }
    if (path === '/dashboard/today') {
      return {
        status: 200,
        body: {
          verified_minutes_today: 0,
          verified_minutes_week: 0,
          next_block: null,
          awaiting_gate_session_id: 8,
          due_cards: 3,
          review_remaining_today: 2,
          review_eligible_today: 2,
          heatmap: []
        }
      }
    }
    if (path === '/mains/attempts/active') return { status: 200, body: null }
    if (path === '/current-affairs/digest') return { status: 200, body: { items: [] } }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  render(
    <MemoryRouter initialEntries={['/insights']}>
      <AppRoutes />
    </MemoryRouter>
  )
  return api
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Weekly revision ledger route', () => {
  it('separates retained scheduling history, ambiguous Again/lapse, and eligible due workload', async () => {
    const api = setup(() => ({ status: 200, body: WEEK }))
    const ledger = await screen.findByRole('region', { name: /weekly revision ledger/i })
    expect(
      await within(ledger).findByText(/4 recorded updates across 2 distinct cards/i)
    ).toBeInTheDocument()
    expect(within(ledger).getByText(/not a measure of mastery/i)).toBeInTheDocument()
    const table = within(ledger).getByRole('table', { name: /daily scheduling updates/i })
    expect(within(table).getAllByRole('row')).toHaveLength(8)
    expect(within(table).getByRole('columnheader', { name: /again or lapse/i })).toBeInTheDocument()
    expect(within(ledger).getByText(/3 cards due now/i)).toBeInTheDocument()
    expect(within(ledger).getByText(/1 overdue from earlier local dates/i)).toBeInTheDocument()
    expect(within(ledger).getByText(/pyq practice: 3/i)).toBeInTheDocument()
    expect(
      within(ledger).getByText(/2 remaining today under your review limit/i)
    ).toBeInTheDocument()
    await userEvent.click(within(ledger).getByRole('button', { name: /open today to review/i }))
    expect(await screen.findByRole('button', { name: /finish recall gate/i })).toHaveAttribute(
      'data-variant',
      'primary'
    )
    expect(api.mock.calls.filter(([req]) => req.path === '/review/queue')).toHaveLength(0)
  })

  it('labels empty retained history and no due cards without inventing completion', async () => {
    setup(() => ({ status: 200, body: EMPTY }))
    const ledger = await screen.findByRole('region', { name: /weekly revision ledger/i })
    expect(await within(ledger).findByText(/no recorded scheduling updates/i)).toBeInTheDocument()
    expect(within(ledger).getByText(/no review cards due right now/i)).toBeInTheDocument()
    expect(within(ledger).queryByText(/completed reviews/i)).not.toBeInTheDocument()
  })

  it('can retry only the ledger when unavailable and preserves the exhausted allowance', async () => {
    let calls = 0
    setup(() =>
      ++calls === 1
        ? { status: 500, body: null }
        : {
            status: 200,
            body: { ...WEEK, queue: { ...WEEK.queue, remaining_today: 0 } }
          }
    )
    const ledger = await screen.findByRole('region', { name: /weekly revision ledger/i })
    expect(await within(ledger).findByRole('alert')).toHaveTextContent(
      /could not load revision ledger/i
    )
    expect(within(ledger).queryByText(/no recorded scheduling updates/i)).not.toBeInTheDocument()
    await userEvent.click(within(ledger).getByRole('button', { name: /retry revision ledger/i }))
    expect(
      await within(ledger).findByText(/review allowance is exhausted today/i)
    ).toBeInTheDocument()
    expect(within(ledger).getByText(/3 cards due now/i)).toBeInTheDocument()
  })
})

const practiceCard = (n: number): object => ({
  card_id: n,
  question_id: n + 100,
  subject: n % 2 === 1 ? 'Polity' : 'Economy',
  due: '2026-11-07',
  revision: `rev-${n}`,
  stem: `Recorded question ${n}?`,
  options: [`Option A${n}`, `Option B${n}`],
  answered_index: null,
  pyq_source: null
})

describe('Weekly consolidation in Insights', () => {
  it('checks a short practice set with exact evidence and no scheduling or credit writes', async () => {
    const cards = [practiceCard(1), practiceCard(2)]
    const api = setup(
      () => ({ status: 200, body: WEEK }),
      () => cards
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Start consolidation practice' }))
    const practice = screen.getByRole('region', { name: 'Weekly consolidation' })
    expect(await within(practice).findByText('2 of 30 practice cards available.')).toBeVisible()
    expect(within(practice).getByText('Recorded question 1?')).toBeVisible()
    expect(within(practice).queryByText('Recorded explanation 1')).not.toBeInTheDocument()
    await user.click(within(practice).getByRole('radio', { name: 'Option B1' }))
    expect(within(practice).queryByText('Recorded explanation 1')).not.toBeInTheDocument()
    await user.click(within(practice).getByRole('button', { name: 'Check practice answer' }))
    expect(await within(practice).findByText('Recorded explanation 1')).toBeVisible()
    expect(within(practice).getByText('Recorded source 1')).toBeVisible()
    expect(within(practice).getByText('Correct. Recorded answer: Option B1')).toHaveFocus()
    await user.click(within(practice).getByRole('button', { name: 'Next practice card' }))
    await user.click(within(practice).getByRole('radio', { name: 'Option A2' }))
    await user.click(within(practice).getByRole('button', { name: 'Check practice answer' }))
    expect(await within(practice).findByText('Incorrect. Recorded answer: Option B2')).toBeVisible()
    await user.click(within(practice).getByRole('button', { name: 'Finish practice' }))
    expect(within(practice).getByText('1 of 2 correct in this practice set.')).toHaveFocus()
    expect(within(practice).getByText(/no scheduling ratings, study credit or xp/i)).toBeVisible()
    const requests = api.mock.calls.map(([req]) => req)
    expect(requests.filter((req) => req.path === '/review/queue')).toHaveLength(3)
    expect(requests.filter((req) => req.path.includes('/preview?revision='))).toHaveLength(2)
    expect(requests.every((req) => req.method === 'GET')).toBe(true)
  })

  it('does not reveal stale evidence after the content-bound revision changes', async () => {
    const card = practiceCard(1)
    let read = 0
    setup(
      () => ({ status: 200, body: WEEK }),
      () => (++read === 1 ? [card] : [{ ...card, revision: 'changed-evidence' }])
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Start consolidation practice' }))
    const practice = screen.getByRole('region', { name: 'Weekly consolidation' })
    await user.click(await within(practice).findByRole('radio', { name: 'Option B1' }))
    await user.click(within(practice).getByRole('button', { name: 'Check practice answer' }))
    expect(await within(practice).findByRole('alert')).toHaveTextContent(
      /changed or is no longer eligible/i
    )
    expect(within(practice).queryByText('Recorded explanation 1')).not.toBeInTheDocument()
    expect(within(practice).queryByText(/correct in this practice set/i)).not.toBeInTheDocument()
  })

  it('caps the unique eligible set and does not fill an empty queue', async () => {
    const user = userEvent.setup()
    const cards = Array.from({ length: 34 }, (_, n) => practiceCard(n + 1))
    let queue = [cards[0], ...cards]
    setup(
      () => ({ status: 200, body: WEEK }),
      () => queue
    )
    await user.click(await screen.findByRole('button', { name: 'Start consolidation practice' }))
    const practice = screen.getByRole('region', { name: 'Weekly consolidation' })
    expect(await within(practice).findByText('30 of 30 practice cards available.')).toBeVisible()
    expect(within(practice).queryByText('Recorded question 1?')).not.toBeInTheDocument()
    expect(within(practice).getByText('Recorded question 2?')).toBeVisible()
    await user.click(within(practice).getByRole('button', { name: 'Close consolidation practice' }))
    queue = []
    await user.click(within(practice).getByRole('button', { name: 'Start consolidation practice' }))
    expect(await within(practice).findByText('0 of 30 practice cards available.')).toBeVisible()
    expect(within(practice).queryByRole('radio')).not.toBeInTheDocument()
  })
})

function FocusControls(): React.JSX.Element {
  const timer = useTimer()
  return (
    <>
      <button onClick={() => timer.startFocus()}>Start focus fixture</button>
      <button onClick={timer.stop}>Stop focus fixture</button>
    </>
  )
}

it('invalidates an in-flight practice check when a focus block begins', async () => {
  const user = userEvent.setup()
  let resolveCheck: (result: Res) => void = () => undefined
  const hold = new Promise<Res>((resolve) => {
    resolveCheck = resolve
  })
  let queries = 0
  const cards = [practiceCard(1)]
  const api = vi.fn(async ({ path }: { path: string }) => {
    if (path === '/review/queue') return ++queries === 2 ? hold : { status: 200, body: cards }
    if (path === '/settings') return { status: 200, body: { focus_minutes: 50, break_minutes: 10 } }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  render(
    <MemoryRouter>
      <TimerProvider>
        <FocusControls />
        <ConsolidationPractice />
      </TimerProvider>
    </MemoryRouter>
  )
  await user.click(screen.getByRole('button', { name: 'Start consolidation practice' }))
  await user.click(await screen.findByRole('radio', { name: 'Option B1' }))
  await user.click(screen.getByRole('button', { name: 'Check practice answer' }))
  expect(queries).toBe(2)
  await user.click(screen.getByRole('button', { name: 'Start focus fixture' }))
  const practice = screen.getByRole('region', { name: 'Weekly consolidation' })
  expect(within(practice).getByText(/available when your timer/i)).toBeVisible()
  await act(async () => resolveCheck({ status: 200, body: cards }))
  expect(screen.queryByText('Recorded explanation 1')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Stop focus fixture' }))
  await user.click(
    within(screen.getByRole('region', { name: 'Weekly consolidation' })).getByRole('button', {
      name: 'Start consolidation practice'
    })
  )
  expect(await screen.findByRole('radio', { name: 'Option B1' })).not.toBeChecked()
  expect(screen.queryByText('Recorded explanation 1')).not.toBeInTheDocument()
})

it('keeps due and history counts unchanged across language switches, refreshing only on explicit press', async () => {
  const api = vi.fn(async ({ path }: { path: string }) =>
    path === '/review/weekly' ? { status: 200, body: WEEK } : { status: 404, body: null }
  )
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <MemoryRouter>
      <LocaleProvider locale={locale}>
        <WeeklyRevision />
      </LocaleProvider>
    </MemoryRouter>
  )
  const { rerender } = render(view('en'))
  await screen.findByText(/4 recorded updates across 2 distinct cards/)
  rerender(view('hi'))
  const ledger = screen.getByRole('region', { name: 'साप्ताहिक पुनरावृत्ति बही' })
  expect(within(ledger).getByText('अभी 3 कार्ड देय')).toBeVisible()
  expect(within(ledger).getByText('2 अलग कार्डों में 4 दर्ज अपडेट')).toBeVisible()
  expect(api.mock.calls.filter(([req]) => req.path === '/review/weekly')).toHaveLength(1)
  rerender(view('en'))
  expect(screen.getByText(/4 recorded updates across 2 distinct cards/)).toBeVisible()
  rerender(view('hi'))
  await userEvent.click(within(ledger).getByRole('button', { name: 'बही रीफ़्रेश करें' }))
  expect(api.mock.calls.filter(([req]) => req.path === '/review/weekly')).toHaveLength(2)
})
