import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { PlanCard } from './plan-card'

const LAST_60 = {
  exam_date: null,
  days_left: null,
  in_last_60: false,
  overridden_today: false,
  active: false
}
const STATUS = {
  committed_today: null,
  yesterday: null,
  catch_up_due: false,
  catch_up: null,
  last_60: LAST_60
}
const block = (kind: string, starts: string, ends: string, extra: object = {}): object => ({
  kind,
  subject_id: null,
  subject: null,
  minutes: 50,
  reason: 'r',
  starts,
  ends,
  node_id: null,
  topic: null,
  ...extra
})
const PLAN = {
  preview_date: '2026-11-05',
  preview_digest: 'a'.repeat(64),
  clock_from: '2026-11-05T09:02:00+00:00',
  free_minutes: 120,
  planned_minutes: 110,
  catch_up: false,
  mode: 'normal',
  notes: [],
  blocks: [
    block('study', '09:05', '09:55', { subject: 'Polity', topic: 'Federalism' }),
    block('break', '09:55', '10:05')
  ]
}
const DUE = {
  missed_day: '2026-11-04',
  status: 'due',
  route: null,
  needed: null,
  done_count: 0,
  started_at: null,
  finished_at: null
}

function serve(replies: Record<string, unknown>): Mock {
  const api = vi.fn(async (req: { method: string; path: string }) => {
    const body = replies[`${req.method} ${req.path}`]
    return body === undefined ? { status: 404, body: null } : { status: 200, body }
  })
  vi.stubGlobal('jarvis', { api })
  return api
}
afterEach(() => vi.unstubAllGlobals())

it('shows clock times and topics, and commits the clock it previewed', async () => {
  const api = serve({
    'GET /planner/status': STATUS,
    'POST /planner/plan': PLAN,
    'POST /planner/commit': { free_minutes: 120, study_minutes: 50, blocks: PLAN.blocks }
  })
  render(<PlanCard />)
  fireEvent.click(await screen.findByRole('button', { name: 'Make plan' }))
  const list = await screen.findByRole('list', { name: "Today's plan" })
  expect(within(list).getByText('09:05 to 09:55')).toBeVisible()
  expect(within(list).getByText(/Federalism/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Commit to this plan' }))
  await screen.findByText(/plan committed/i)
  expect(api.mock.calls.at(-1)?.[0].body).toMatchObject({ clock_from: PLAN.clock_from })
})

it('saves study windows and reports refused ones', async () => {
  const api = serve({
    'GET /planner/status': STATUS,
    'GET /planner/windows': { windows: [] },
    'PUT /planner/windows': {
      windows: [{ weekdays: [1, 2, 3, 4, 5, 6], start: '06:00', end: '08:00' }]
    }
  })
  render(<PlanCard />)
  fireEvent.click(screen.getByRole('button', { name: 'My study hours' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Add study window' }))
  const save = screen.getByRole('button', { name: 'Save study hours' })
  expect(save).toBeDisabled()
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '06:00' } })
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '08:00' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Sun' }))
  fireEvent.click(save)
  expect(await screen.findByText(/Study hours saved/)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: '/planner/windows',
    body: { windows: [{ weekdays: [1, 2, 3, 4, 5, 6], start: '06:00', end: '08:00' }] }
  })
  api.mockResolvedValueOnce({ status: 422, body: {} })
  fireEvent.click(save)
  expect(await screen.findByRole('alert')).toHaveTextContent(/Not saved.*overlap/)
  expect(screen.getByLabelText('From')).toHaveValue('06:00')
})

it('starts the catch-up gate, opens review and records it when the answers are in', async () => {
  const started = { ...DUE, status: 'started', route: 'review', needed: 3 }
  const replies: Record<string, unknown> = {
    'GET /planner/status': { ...STATUS, catch_up_due: true, catch_up: DUE },
    'POST /planner/catch-up/start': started,
    'POST /planner/catch-up/check': { ...started, status: 'done', done_count: 3 }
  }
  const api = serve(replies)
  const onReview = vi.fn()
  const { unmount } = render(<PlanCard onReview={onReview} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Start catch-up gate' }))
  expect(await screen.findByText(/0 of 3 recall cards answered/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Answer recall cards' }))
  expect(onReview).toHaveBeenCalledOnce()
  expect(api.mock.calls.some(([r]) => r.path.endsWith('/check'))).toBe(false)
  unmount()
  replies['GET /planner/status'] = {
    ...STATUS,
    catch_up_due: true,
    catch_up: { ...started, done_count: 3 }
  }
  api.mockImplementation(async (req) => {
    if (req.path === '/planner/catch-up/check')
      replies['GET /planner/status'] = {
        ...STATUS,
        catch_up: { ...started, status: 'done', done_count: 3 }
      }
    return { status: 200, body: replies[`${req.method} ${req.path}`] }
  })
  render(<PlanCard />)
  expect(await screen.findByText(/Catch-up gate done/)).toBeVisible()
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/planner/catch-up/check',
    body: undefined
  })
})

it('says that the last 60 days are revision only and lets the owner override today', async () => {
  const active = { ...LAST_60, days_left: 30, in_last_60: true, active: true }
  const api = serve({
    'GET /planner/status': { ...STATUS, last_60: active },
    'PUT /planner/last-60': { ...active, active: false, overridden_today: true }
  })
  render(<PlanCard />)
  expect(await screen.findByText(/revision and tests only/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Use a normal plan today' }))
  await waitFor(() => expect(screen.getByText(/You chose a normal plan for today/)).toBeVisible())
  const istToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date())
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: '/planner/last-60',
    body: { day: istToday, normal_plan: true }
  })
})

it('names the confirmed topics when the topic calendar is the commitment', async () => {
  serve({
    'GET /planner/status': {
      ...STATUS,
      committed_today: {
        source: 'topic_calendar',
        free_minutes: 60,
        study_minutes: 50,
        blocks: [block('study', '', '', { topic: 'Preamble' })]
      }
    }
  })
  render(<PlanCard />)
  expect(await screen.findByText(/From your topic calendar: Preamble \(50 min\)/)).toBeVisible()
})
