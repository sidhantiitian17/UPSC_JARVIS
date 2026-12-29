import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TodayScreen } from './today-screen'
import { LocaleProvider } from '../i18n/locale-context'

const heat = (last = 0): object[] =>
  Array.from({ length: 84 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 7, i + 1)).toISOString().slice(0, 10),
    minutes: i === 83 ? last : 0
  }))
const dash = (
  over: {
    due_cards?: number
    review_remaining_today?: number
    review_eligible_today?: number
    [key: string]: unknown
  } = {}
): object => ({
  verified_minutes_today: 0,
  verified_minutes_week: 0,
  heatmap: heat(),
  next_block: null,
  awaiting_gate_session_id: null,
  due_cards: 0,
  review_remaining_today: 40,
  review_eligible_today: Math.min(over.due_cards ?? 0, over.review_remaining_today ?? 40),
  ...over
})

let progress: object | null = null
let guard: object | null = null
function setup(
  d: object,
  queue: object[] = [],
  prog: object | null = null,
  g: object | null = null,
  mods: unknown = null
): ReturnType<typeof vi.fn> {
  progress = prog
  guard = g
  const api = vi.fn(async (req: { path: string }) => {
    if (req.path === '/mains/attempts/active') return { status: 200, body: null }
    if (req.path === '/current-affairs/digest')
      return { status: 200, body: { day: null, timezone: 'Asia/Kolkata', items: [] } }
    if (req.path === '/mods') return { status: 200, body: mods }
    if (req.path === '/dashboard/today') return { status: 200, body: d }
    if (req.path === '/review/queue') return { status: 200, body: queue }
    if (req.path.endsWith('/answer'))
      return {
        status: 200,
        body: {
          chosen_index: 0,
          answer_receipt: 'a'.repeat(64),
          correct: true,
          answer_index: 0,
          explanation: '',
          source_quote: 'q'
        }
      }
    if (req.path === '/gamification/progress')
      return progress ? { status: 200, body: progress } : { status: 404, body: null }
    if (
      req.path === '/guard/status' ||
      req.path === '/guard/bad-day' ||
      req.path === '/guard/rest-day/ack'
    )
      return guard ? { status: 200, body: guard } : { status: 404, body: null }
    if (req.path.endsWith('/rate'))
      return { status: 200, body: { card_id: 1, due: 'x', interval_days: 1 } }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return api
}
const prog = (over: object = {}): object => ({
  xp_total: 250,
  level: 2,
  xp_into_level: 150,
  xp_to_next_level: 50,
  streak: 5,
  best_streak: 9,
  freezes: 1,
  at_risk: false,
  today_minutes: 40,
  today_goal: 60,
  daily_goal_minutes: 60,
  bad_day_goal_minutes: 20,
  comeback: { active: false, lost_streak: 0, days_done: 0, days_needed: 3 },
  events: [],
  ...over
})
const guardOf = (over: object = {}): object => ({
  sleep: { enabled: true, start: '23:30', end: '05:30', active: false, minutes_until_end: null },
  burnout: { focused_hours_today: 2, warning: false, heavy_stretch: false },
  bad_day: {
    today_active: false,
    note: 'Bad-day mode keeps your streak safe with a smaller goal.'
  },
  rest_day: {
    suggested: false,
    reason: null,
    suggested_for: null,
    acknowledged: false,
    today_is_rest_day: false,
    note: 'A rest day tomorrow can help you come back fresh. Rest is part of the plan.'
  },
  messages: [],
  ...over
})
const renderToday = (): void => {
  render(
    <MemoryRouter>
      <TodayScreen />
    </MemoryRouter>
  )
}
const primaries = (): HTMLElement[] =>
  screen.getAllByRole('button').filter((b) => b.getAttribute('data-variant') === 'primary')

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Today screen', () => {
  it('with nothing to do it has an empty state and one primary action to start studying', async () => {
    setup(dash())
    renderToday()
    expect(await screen.findByTestId('empty-state')).toBeInTheDocument()
    expect(primaries()).toHaveLength(1)
    expect(primaries()[0]).toHaveTextContent(/start studying/i)
  })

  it('shows verified retained minutes for today and this week, labelled honestly', async () => {
    setup(dash({ verified_minutes_today: 50, verified_minutes_week: 180 }))
    renderToday()
    expect(await screen.findByText(/50 min verified today/i)).toBeInTheDocument()
    expect(screen.getByText(/180 min verified this week/i)).toBeInTheDocument()
    expect(screen.getByText(/passed the recall gate/i)).toBeInTheDocument()
  })

  it('renders a 12-week heatmap whose cells carry numbers, not only colour', async () => {
    setup(dash({ heatmap: heat(45) }))
    renderToday()
    const grid = await screen.findByRole('img', { name: /last 12 weeks/i })
    expect(grid.querySelectorAll('[data-cell]')).toHaveLength(84)
    expect(grid.querySelector('[data-cell][title*="45 min"]')).not.toBeNull()
  })

  it('shows due cards and makes Start review the single primary action', async () => {
    setup(
      dash({
        due_cards: 12,
        review_remaining_today: 30,
        next_block: { document_id: 7, title: 'Polity', page: 12 }
      })
    )
    renderToday()
    expect(await screen.findByText(/12 cards due/i)).toBeInTheDocument()
    expect(screen.getByText(/30 distinct-card slots left today/i)).toBeInTheDocument()
    expect(primaries()).toHaveLength(1)
    expect(primaries()[0]).toHaveTextContent(/start review/i)
    expect(screen.getByRole('button', { name: /continue reading/i })).toBeInTheDocument()
  })

  it('offers Start review for eligible relearning even after distinct-card slots are exhausted', async () => {
    setup(dash({ due_cards: 2, review_remaining_today: 0, review_eligible_today: 1 }))
    renderToday()
    expect(await screen.findByRole('button', { name: 'Start review' })).toBeVisible()
    expect(screen.getByText(/1 eligible now.*0 distinct-card slots left today/i)).toBeVisible()
    expect(primaries()).toHaveLength(1)
    expect(primaries()[0]).toHaveTextContent('Start review')
  })

  it('offers Continue reading as the primary action when nothing is due', async () => {
    setup(dash({ next_block: { document_id: 7, title: 'Polity', page: 12 } }))
    renderToday()
    expect(await screen.findByText(/polity, page 12/i)).toBeInTheDocument()
    expect(primaries()).toHaveLength(1)
    expect(primaries()[0]).toHaveTextContent(/continue reading/i)
  })

  it('puts a waiting recall gate first', async () => {
    setup(dash({ awaiting_gate_session_id: 4, due_cards: 3, review_remaining_today: 40 }))
    renderToday()
    expect(await screen.findByText(/recall gate is waiting/i)).toBeInTheDocument()
    expect(primaries()).toHaveLength(1)
    expect(primaries()[0]).toHaveTextContent(/finish recall gate/i)
  })

  it('opens the review session and comes back', async () => {
    setup(dash({ due_cards: 1 }), [
      {
        card_id: 1,
        revision: '1'.repeat(64),
        question_id: 1,
        subject: 's',
        due: 'x',
        stem: 'Due card?',
        options: ['a', 'b', 'c', 'd'],
        answered_index: null
      }
    ])
    renderToday()
    await userEvent.click(await screen.findByRole('button', { name: /start review/i }))
    expect(await screen.findByText('Due card?')).toBeInTheDocument()
    await userEvent.keyboard('1')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('3')
    await userEvent.click(await screen.findByRole('button', { name: /done/i }))
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/today/i)
    )
  })

  it('identifies retained historical XP without calling the old minutes verified', async () => {
    setup(dash({ verified_minutes_today: 40 }), [], prog({ legacy_xp_total: 39 }))
    renderToday()
    expect(await screen.findByText(/includes 39 recorded historical xp/i)).toBeInTheDocument()
    expect(screen.getByText('250 XP')).toBeInTheDocument()
  })

  it('reports Focus debits separately from the retained historical award', async () => {
    setup(dash(), [], prog({ legacy_xp_total: 39, xp_spent: 5, xp_total: 34 }))
    renderToday()
    expect(await screen.findByText('34 XP')).toBeInTheDocument()
    expect(screen.getByText(/5 XP used for Focus overrides/)).toBeInTheDocument()
    expect(
      screen.getByText(/before Focus overrides: 39 recorded historical XP/i)
    ).toBeInTheDocument()
  })

  it('shows level, XP towards the next level, streak and freezes, with honest wording', async () => {
    setup(dash({ verified_minutes_today: 40 }), [], prog())
    renderToday()
    expect(await screen.findByText(/level 2/i)).toBeInTheDocument()
    expect(screen.getByText(/250 xp/i)).toBeInTheDocument()
    const bar = screen.getByRole('progressbar', { name: /xp to level 3/i })
    expect(bar).toHaveAttribute('aria-valuenow', '75')
    expect(screen.getByText(/5-day streak/i)).toBeInTheDocument()
    expect(screen.getByText(/1 streak freeze/i)).toBeInTheDocument()
    expect(screen.getByText(/40 of 60 min today/i)).toBeInTheDocument()
    expect(screen.getByText(/new xp comes from scored source-text recall/i)).toBeInTheDocument()
  })

  it('is supportive, never shaming, when the streak is at risk or paused', async () => {
    setup(dash(), [], prog({ at_risk: true, today_minutes: 10 }))
    renderToday()
    expect(await screen.findByText(/50 more min keeps your streak going/i)).toBeInTheDocument()
    expect(document.body.textContent?.toLowerCase()).not.toMatch(/lost|fail|lazy|shame|behind/)
  })

  it('shows an open comeback quest', async () => {
    setup(
      dash(),
      [],
      prog({ streak: 2, comeback: { active: true, lost_streak: 8, days_done: 2, days_needed: 3 } })
    )
    renderToday()
    expect(await screen.findByText(/comeback quest: 2 of 3 goal days/i)).toBeInTheDocument()
  })

  it('keeps one primary action even with the progress card', async () => {
    setup(dash({ due_cards: 3, review_remaining_today: 40 }), [], prog())
    renderToday()
    await screen.findByText(/level 2/i)
    expect(primaries()).toHaveLength(1)
  })

  it('shows supportive guard messages when it is late or the day was very long', async () => {
    setup(
      dash(),
      [],
      prog(),
      guardOf({
        messages: ['It is late. Sleep is when memory sticks.', 'You have studied a very long day.']
      })
    )
    renderToday()
    expect(await screen.findByText(/sleep is when memory sticks/i)).toBeInTheDocument()
    expect(screen.getByText(/very long day/i)).toBeInTheDocument()
  })

  it('turns bad-day mode on', async () => {
    const api = setup(dash(), [], prog(), guardOf())
    renderToday()
    await userEvent.click(await screen.findByRole('button', { name: /having a rough day/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/guard/bad-day',
      body: { active: true }
    })
  })

  it('shows bad-day mode as active and lets the owner switch it off', async () => {
    const api = setup(
      dash(),
      [],
      prog(),
      guardOf({ bad_day: { today_active: true, note: 'Bad-day mode keeps your streak safe.' } })
    )
    renderToday()
    expect(await screen.findByText(/bad-day mode is on for today/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /back to the normal goal/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/guard/bad-day',
      body: { active: false }
    })
  })

  it('shows a rest-day suggestion and acknowledges it', async () => {
    const api = setup(
      dash(),
      [],
      prog(),
      guardOf({
        rest_day: {
          suggested: true,
          reason: 'heavy_stretch',
          suggested_for: '2026-11-06',
          acknowledged: false,
          today_is_rest_day: false,
          note: 'Several long days in a row. A rest day tomorrow can help you come back fresh.'
        }
      })
    )
    renderToday()
    expect(await screen.findByText(/come back fresh/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /plan a rest day/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/guard/rest-day/ack',
      body: undefined
    })
  })

  it('surfaces a rest-day acknowledgement failure instead of staying silent', async () => {
    const api = setup(
      dash(),
      [],
      prog(),
      guardOf({
        rest_day: {
          suggested: true,
          reason: 'heavy_stretch',
          suggested_for: '2026-11-06',
          acknowledged: false,
          today_is_rest_day: false,
          note: 'Several long days in a row. A rest day tomorrow can help you come back fresh.'
        }
      })
    )
    const original = api.getMockImplementation()
    api.mockImplementation(async (req: { path: string }) =>
      req.path === '/guard/rest-day/ack' ? { status: 500, body: null } : original?.(req)
    )
    renderToday()
    await userEvent.click(await screen.findByRole('button', { name: /plan a rest day/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/rest day.*not saved|not saved/i)
    // The suggestion is still there to retry.
    expect(screen.getByRole('button', { name: /plan a rest day/i })).toBeVisible()
  })

  it('never makes guard buttons primary', async () => {
    setup(dash(), [], prog(), guardOf())
    renderToday()
    await screen.findByRole('button', { name: /having a rough day/i })
    expect(primaries()).toHaveLength(1)
  })
})

it('fetches a fresh dashboard at midnight without remounting or reusing yesterday’s brief', async () => {
  const day1 = new Date(2026, 11, 26, 23, 59, 45)
  vi.useFakeTimers()
  vi.setSystemTime(day1)
  localStorage.setItem('jarvis.local-daily-coach.v1', '{"time":"00:00","dismissedDay":null}')
  const api = setup(
    dash({ verified_minutes_today: 12, heatmap: [{ date: '2026-12-26', minutes: 12 }] })
  )
  try {
    await act(async () => {
      renderToday()
    })
    expect(
      screen.getByText(
        '12 verified minutes today. Choose the next study block in your plan and finish it with recall.'
      )
    ).toBeInTheDocument()

    let resolveToday: (value: { status: number; body: object }) => void = () => undefined
    const previous = api.getMockImplementation()!
    api.mockImplementation((req: { path: string }) => {
      return req.path === '/dashboard/today'
        ? new Promise((resolve) => {
            resolveToday = resolve
          })
        : previous(req)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    expect(screen.queryByText(/12 verified minutes today\. Choose/)).not.toBeInTheDocument()
    expect(screen.getByText('Loading study dashboard…')).toBeInTheDocument()

    await act(async () => {
      resolveToday({ status: 200, body: dash({ heatmap: [{ date: '2026-12-27', minutes: 0 }] }) })
    })
    expect(screen.getByText(/0 verified minutes today\. Choose/)).toBeInTheDocument()
  } finally {
    localStorage.removeItem('jarvis.local-daily-coach.v1')
    vi.useRealTimers()
  }
})

it.each(['plan-first', 'review-first'] as const)(
  'applies %s ordering without weakening mandatory gate and review CTA',
  async (today_priority) => {
    setup(dash({ due_cards: 2, awaiting_gate_session_id: 7 }), [], prog(), guardOf(), {
      profile: {
        today_priority,
        reader_default_zoom: 'fit',
        reader_density: 'comfortable',
        theme: null
      },
      revision: 'a',
      can_undo: false,
      pending: null
    })
    renderToday()
    const gate = await screen.findByRole('button', { name: 'Finish recall gate' })
    const plan = screen.getByRole('heading', { name: 'Plan my day' })
    const review = screen.getByRole('heading', { name: 'Review' })
    await waitFor(() => {
      const preferred = today_priority === 'plan-first' ? plan : review
      const progress = screen.getByRole('heading', { name: 'Level 2' })
      expect(
        gate.compareDocumentPosition(preferred) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(
        preferred.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })
    expect(gate).toHaveAttribute('data-variant', 'primary')
    expect(screen.getByRole('button', { name: 'Start review' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Make plan' })).toBeVisible()
  }
)

it('refreshes approved card priority without remounting or losing the owner plan draft', async () => {
  const response: {
    profile: {
      today_priority: string
      reader_default_zoom: string
      reader_density: string
      theme: null
    }
  } = {
    profile: {
      today_priority: 'balanced',
      reader_default_zoom: 'fit',
      reader_density: 'comfortable',
      theme: null
    }
  }
  setup(dash({ due_cards: 2 }), [], prog(), null, response)
  renderToday()
  const freeHours = await screen.findByRole('spinbutton', { name: 'Free hours' })
  await userEvent.clear(freeHours)
  await userEvent.type(freeHours, '6')
  response.profile.today_priority = 'plan-first'
  act(() => window.dispatchEvent(new Event('jarvis:mods-changed')))
  await waitFor(() =>
    expect(
      screen
        .getByRole('heading', { name: 'Plan my day' })
        .compareDocumentPosition(screen.getByRole('heading', { name: 'Level 2' })) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  )
  expect(screen.getByRole('spinbutton', { name: 'Free hours' })).toBe(freeHours)
  expect(freeHours).toHaveValue(6)
  expect(screen.getByRole('button', { name: 'Start review' })).toHaveAttribute(
    'data-variant',
    'primary'
  )
})

it('switches Today chrome in place without changing the next source or warm-up', async () => {
  const title = 'Original मूल PDF'
  const api = setup(
    dash({ next_block: { title, document_id: 7, page: 2 }, verified_minutes_today: 15 }),
    [],
    prog(),
    guardOf()
  )
  const app = (locale: 'en' | 'hi'): React.JSX.Element => (
    <MemoryRouter>
      <LocaleProvider locale={locale}>
        <TodayScreen />
      </LocaleProvider>
    </MemoryRouter>
  )
  const view = render(app('en'))
  await screen.findByText('15 min verified today')
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Start 2-minute warm-up' }))
  })
  expect(screen.getByRole('timer', { name: 'Warm-up time remaining' })).toBeVisible()
  const before = api.mock.calls.length
  view.rerender(app('hi'))
  expect(screen.getByText('आज 15 मिनट सत्यापित')).toBeVisible()
  expect(screen.getByText(/Original मूल PDF/)).toBeVisible()
  expect(screen.getByRole('timer', { name: 'वार्म-अप का शेष समय' })).toBeVisible()
  expect(screen.getByRole('heading', { name: 'स्तर 2' })).toBeVisible()
  view.rerender(app('en'))
  expect(screen.getByRole('timer', { name: 'Warm-up time remaining' })).toBeVisible()
  expect(screen.getByText('15 min verified today')).toBeVisible()
  expect(api.mock.calls).toHaveLength(before)
})

it('starts with the next step and the plan, and keeps the rest below them', async () => {
  setup(dash({ due_cards: 2 }), [], prog())
  renderToday()
  const review = await screen.findByRole('heading', { name: 'Review' })
  const first = document.querySelector('.today-first')!
  for (const name of ['Review', 'Plan my day', 'Verified retained minutes', 'Level 2'])
    expect(first).toContainElement(await screen.findByRole('heading', { name }))
  const desk = screen.getByRole('heading', { name: 'Your study desk' })
  expect(first).not.toContainElement(desk)
  expect(review.compareDocumentPosition(desk) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})
