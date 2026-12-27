import { LocaleProvider } from '../i18n/locale-context'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { WeeklyBrainReview } from './weekly-brain-review'

type Week = components['schemas']['WeekOut']
type Reply = { status: number; body: unknown }

const plan = (minutes: number): Week['plan'] => ({
  daily_minutes: minutes,
  from_real_speed: minutes === 90,
  digest: String(minutes % 10).repeat(64),
  days: [
    {
      day: '2026-11-26',
      items: [
        {
          kind: 'recall',
          node_id: 't1',
          title: 'Parliament',
          subject_id: 's',
          subject: 'Polity',
          minutes: 20,
          reason: 'R1 recall',
          new: false
        }
      ]
    }
  ]
})
const week: Week = {
  first_date: '2026-11-19',
  last_date: '2026-11-25',
  has_data: true,
  message: null,
  went_well: [{ key: 'verified', text: 'You verified 60 minutes of study on 1 day.' }],
  did_not: [{ key: 'failed', text: '1 recall check did not pass.' }],
  finish: {
    state: 'too_early',
    message: 'A finish date needs 14 days of data.',
    targeted_nodes: 1,
    target_pages: 100,
    remaining_pages: 90,
    data_days: 3,
    study_days: 2,
    pages_per_week: null,
    slow_pages_per_week: null,
    fast_pages_per_week: null,
    earliest: null,
    likely: null,
    latest: null
  },
  topics_due: [
    {
      node_id: 't1',
      title: 'Parliament',
      subject: 'Polity',
      next_recall: 'R1',
      due: '2026-11-24',
      days_overdue: 1
    }
  ],
  plan: plan(90),
  accepted: null
}
const saved: Week['accepted'] = {
  accepted_at: '2026-11-25T03:30:00Z',
  digest: plan(90).digest,
  daily_minutes: 90,
  first_day: '2026-11-26',
  last_day: '2026-12-02',
  days: {}
}

function setup(reply: (method: string, path: string) => Reply): ReturnType<typeof vi.fn> {
  const bridge = vi.fn(async (r: { method: string; path: string }) => reply(r.method, r.path))
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: bridge }
  render(<WeeklyBrainReview />)
  return bridge
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('shows both lists, the due recall and the plan, and no date without enough data', async () => {
  const bridge = setup(() => ({ status: 200, body: week }))
  const well = await screen.findByRole('region', { name: 'What went well' })
  expect(within(well).getByText(/verified 60 minutes/)).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'What did not go well' })).toHaveTextContent(
    '1 recall check did not pass.'
  )
  expect(screen.getByRole('region', { name: 'Topic recalls due' })).toHaveTextContent('1 day late')
  const finish = screen.getByRole('region', { name: 'Finish date' })
  expect(finish).toHaveTextContent('needs 14 days')
  expect(finish).not.toHaveTextContent(/Between|Around|From/)
  expect(bridge).toHaveBeenCalledTimes(1)
})

it('shows the likely range, and an open end when slow weeks had no progress', async () => {
  const ready = {
    ...week.finish,
    state: 'ready' as const,
    pages_per_week: 30,
    slow_pages_per_week: 0,
    fast_pages_per_week: 55,
    earliest: '2027-02-10',
    likely: '2027-05-10',
    latest: null
  }
  setup(() => ({ status: 200, body: { ...week, finish: ready } }))
  const finish = await screen.findByRole('region', { name: 'Finish date' })
  expect(finish).toHaveTextContent(/From .*2027.*no clear end/)
  expect(finish).toHaveTextContent('about 30 verified pages a week')
})

it('accepts exactly the plan on screen, then lets the owner remove it', async () => {
  let accepted: Week['accepted'] = null
  const bridge = setup((method) => {
    if (method === 'POST') accepted = saved
    if (method === 'DELETE') accepted = null
    return { status: method === 'DELETE' ? 204 : 200, body: { ...week, accepted } }
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Accept this plan' }))
  expect(bridge).toHaveBeenCalledWith({
    method: 'POST',
    path: '/insights/week/plan',
    body: { daily_minutes: 90, digest: week.plan.digest }
  })
  expect(await screen.findByText(/Plan accepted for/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Accept this plan' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Remove accepted plan' }))
  expect(await screen.findByRole('button', { name: 'Accept this plan' })).toBeEnabled()
})

it('cannot accept other minutes before that plan is shown', async () => {
  const bridge = setup((_, path) => ({
    status: 200,
    body: path.includes('=120') ? { ...week, plan: plan(120) } : week
  }))
  const input = await screen.findByRole('spinbutton', { name: /minutes a day/ })
  await userEvent.clear(input)
  await userEvent.type(input, '20')
  expect(screen.getByRole('button', { name: 'Update plan' })).toBeDisabled()
  await userEvent.clear(input)
  await userEvent.type(input, '120')
  expect(screen.getByRole('button', { name: 'Accept this plan' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Update plan' }))
  expect(bridge).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: '/insights/week?daily_minutes=120' })
  )
  expect(await screen.findByRole('button', { name: 'Accept this plan' })).toBeEnabled()
})

it('shows the new plan when the records changed meanwhile', async () => {
  setup((method) => (method === 'POST' ? { status: 409, body: null } : { status: 200, body: week }))
  await userEvent.click(await screen.findByRole('button', { name: 'Accept this plan' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/records changed/)
  expect(screen.getByRole('button', { name: 'Accept this plan' })).toBeEnabled()
})

it('keeps the facts beside AI wording and says why there is none', async () => {
  let reply: components['schemas']['WeekWording'] = {
    lines: [{ key: 'verified', text: 'A solid 60 minutes on 1 day.', fact: 'x' }],
    dropped: 1,
    notice: null,
    model: 'm'
  }
  setup((method) => ({ status: 200, body: method === 'POST' ? reply : week }))
  const ask = await screen.findByRole('button', { name: 'Reword with AI' })
  await userEvent.click(ask)
  expect(await screen.findByText('A solid 60 minutes on 1 day.')).toBeInTheDocument()
  expect(screen.getByText(/verified 60 minutes/)).toBeInTheDocument()
  reply = { lines: [], dropped: 0, notice: 'Study AI is off.', model: null }
  await userEvent.click(ask)
  expect(await screen.findByText('Study AI is off.')).toBeInTheDocument()
})

it('offers another try when the review cannot load', async () => {
  let ok = false
  setup(() => (ok ? { status: 200, body: week } : { status: 500, body: null }))
  const again = await screen.findByRole('button', { name: 'Try again' })
  ok = true
  await userEvent.click(again)
  expect(await screen.findByRole('region', { name: 'What went well' })).toBeInTheDocument()
})

it('keeps the actual plan digest, raw facts and selected minutes when changing locale, accepting only explicitly', async () => {
  let accepted: Week['accepted'] = null
  const bridge = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    if (req.method === 'POST' && req.path === '/insights/week/plan') accepted = saved
    return { status: 200, body: { ...week, accepted } }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: bridge }
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <WeeklyBrainReview />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await screen.findByRole('button', { name: 'Accept this plan' })
  rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'क्या अच्छा रहा' })).toHaveTextContent(
    'You verified 60 minutes of study on 1 day.'
  )
  expect(screen.getByRole('spinbutton', { name: 'प्रतिदिन अध्ययन मिनट' })).toHaveValue(90)
  expect(screen.getByText('Polity, Parliament')).toBeVisible()
  expect(bridge).toHaveBeenCalledTimes(1)
  rerender(view('en'))
  expect(screen.getByRole('button', { name: 'Accept this plan' })).toBeEnabled()
  rerender(view('hi'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'यह योजना स्वीकारें' }))
  })
  expect(bridge).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/insights/week/plan',
    body: { daily_minutes: 90, digest: week.plan.digest }
  })
  expect(screen.getByText(/योजना स्वीकार हुई/)).toBeVisible()
  rerender(view('en'))
  expect(screen.getByText(/Plan accepted for/)).toBeVisible()
  expect(bridge.mock.calls.filter(([req]) => req.path === '/insights/week/wording')).toHaveLength(0)
})
