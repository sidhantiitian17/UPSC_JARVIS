import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { PlanCard } from '../planner/plan-card'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { IDLE } from '../timer/timer-machine'
import { EveningPreview } from './evening-preview'

const COMMIT = { committed_today: null, yesterday: null, catch_up_due: false }
const PLAN = {
  preview_date: '2026-12-25',
  preview_digest: 'a'.repeat(64),
  free_minutes: 90,
  planned_minutes: 75,
  blocks: [],
  catch_up: false,
  notes: []
}
const NOTHING = {
  local_date: '2026-12-24',
  tomorrow_date: '2026-12-25',
  today: null,
  tomorrow: null,
  subjects: [{ id: 'gs2.polity', title: 'Polity' }]
}
const SAVED = {
  target_date: '2026-12-25',
  revision: 'a'.repeat(32),
  available_minutes: 90,
  subject_id: 'gs2.polity',
  subject_title: 'Polity'
}
const NEXT = { ...NOTHING, local_date: '2026-12-25', tomorrow_date: '2026-12-26', today: SAVED }
const noop = vi.fn()
const timer: TimerApi = {
  state: IDLE,
  clock: '50:00',
  focusedSeconds: 0,
  minutes: { focus: 50, break: 10 },
  startFocus: noop,
  startBreak: noop,
  pause: noop,
  resume: noop,
  stop: noop
}
type Request = { method: string; path: string; body?: unknown }
type Reply = { status: number; body: unknown }
const ok = (body: unknown): Reply => ({ status: 200, body })
const defaultReply = (req: Request): Reply => {
  if (req.path === '/review/queue') return ok([])
  if (req.path === '/planner/status') return ok(COMMIT)
  if (req.path === '/planner/plan') return ok(PLAN)
  if (req.path === '/planner/commit') return ok({ study_minutes: 60 })
  return { status: 404, body: null }
}
function setup(handle: (req: Request) => Reply | Promise<Reply>): ReturnType<typeof vi.fn> {
  const api = vi.fn(async (req: Request) => handle(req))
  Object.defineProperty(window, 'jarvis', { value: { api }, configurable: true })
  return api
}
const open = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Evening review preview' }))
}
const view = (): React.JSX.Element => (
  <MemoryRouter>
    <TimerContext.Provider value={timer}>
      <EveningPreview onReview={noop} />
    </TimerContext.Provider>
  </MemoryRouter>
)
afterEach(() => Reflect.deleteProperty(window, 'jarvis'))

it('saves only the exact explicit draft, reloads it on reopen, and clears by revision', async () => {
  let saved = false
  const api = setup((req) => {
    if (req.path === '/planner/intention') {
      if (req.method === 'PUT') saved = true
      return ok({ ...NOTHING, tomorrow: saved ? SAVED : null })
    }
    if (req.path === '/planner/intention/clear') {
      saved = false
      return ok(NOTHING)
    }
    return defaultReply(req)
  })
  render(view())
  expect(api).not.toHaveBeenCalled()
  open()
  const minutes = await screen.findByRole('spinbutton', { name: 'Available minutes tomorrow' })
  fireEvent.change(minutes, { target: { value: '90' } })
  fireEvent.change(screen.getByLabelText('First subject tomorrow'), {
    target: { value: 'gs2.polity' }
  })
  expect(api.mock.calls.every(([req]) => req.method === 'GET')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Save tomorrow’s intention' }))
  await screen.findByText(/intention saved for 2026-12-25/i)
  expect(api).toHaveBeenCalledWith({
    method: 'PUT',
    path: '/planner/intention',
    body: {
      target_date: NOTHING.tomorrow_date,
      available_minutes: 90,
      subject_id: 'gs2.polity',
      expected_revision: null
    }
  })
  open()
  open()
  expect(await screen.findByRole('spinbutton', { name: 'Available minutes tomorrow' })).toHaveValue(
    90
  )
  fireEvent.click(screen.getByRole('button', { name: 'Clear saved intention' }))
  await screen.findByText(/saved intention cleared/i)
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/planner/intention/clear',
    body: {
      local_date: NOTHING.local_date,
      target_date: SAVED.target_date,
      expected_revision: SAVED.revision
    }
  })
})

it('only copies next-day hours after matching the current saved revision and requires a fresh plan', async () => {
  const api = setup((req) => (req.path === '/planner/intention' ? ok(NEXT) : defaultReply(req)))
  render(<PlanCard />)
  const use = await screen.findByRole('button', { name: 'Use saved availability' })
  fireEvent.click(use)
  const hours = screen.getByRole('spinbutton', { name: 'Free hours' })
  await waitFor(() => expect(hours).toHaveValue(1.5))
  expect(api.mock.calls.every(([req]) => req.method === 'GET')).toBe(true)
  expect(screen.queryByRole('button', { name: 'Commit to this plan' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Make plan' }))
  const commit = await screen.findByRole('button', { name: 'Commit to this plan' })
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/planner/plan',
    body: { free_hours: 1.5 }
  })
  fireEvent.click(commit)
  await screen.findByText(/plan committed/i)
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/planner/commit',
    body: { free_hours: 1.5, preview_date: PLAN.preview_date, preview_digest: PLAN.preview_digest }
  })
})

it('does not copy an expired intention after a live date rollover', async () => {
  let requests = 0
  setup((req) => {
    if (req.path === '/planner/intention') {
      return ok(
        ++requests === 1
          ? NEXT
          : {
              ...NEXT,
              local_date: '2026-12-26',
              tomorrow_date: '2026-12-27',
              today: null
            }
      )
    }
    return defaultReply(req)
  })
  render(<PlanCard />)
  fireEvent.click(await screen.findByRole('button', { name: 'Use saved availability' }))
  expect(await screen.findByRole('status')).toHaveTextContent(/intention changed or expired/i)
  expect(screen.getByRole('spinbutton', { name: 'Free hours' })).toHaveValue(4)
})

it('keeps a fresh manual edit during a pending availability recheck', async () => {
  let requests = 0
  let resolve: (reply: Reply) => void = () => undefined
  const api = setup((req) => {
    if (req.path !== '/planner/intention') return defaultReply(req)
    if (++requests === 1) return ok(NEXT)
    return new Promise((done) => {
      resolve = done
    })
  })
  render(<PlanCard />)
  fireEvent.click(await screen.findByRole('button', { name: 'Use saved availability' }))
  const hours = screen.getByRole('spinbutton', { name: 'Free hours' })
  fireEvent.change(hours, { target: { value: '3' } })
  resolve(ok(NEXT))
  expect(await screen.findByRole('status')).toHaveTextContent(/your edit was kept/i)
  expect(hours).toHaveValue(3)
  expect(api.mock.calls.every(([req]) => req.method === 'GET')).toBe(true)
})

it('does not retry a conflicting save without an explicit new read', async () => {
  let count = 0
  const api = setup((req) => {
    if (req.path !== '/planner/intention') return defaultReply(req)
    if (req.method === 'PUT') return { status: 409, body: { detail: 'changed' } }
    return ok(++count === 1 ? NOTHING : NEXT)
  })
  render(view())
  open()
  fireEvent.change(await screen.findByLabelText('Available minutes tomorrow'), {
    target: { value: '90' }
  })
  fireEvent.change(screen.getByLabelText('First subject tomorrow'), {
    target: { value: 'gs2.polity' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save tomorrow’s intention' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/changed.*reload/i)
  expect(
    screen.queryByRole('button', { name: 'Save tomorrow’s intention' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Reload intention' }))
  expect(await screen.findByText('For 2026-12-26')).toBeVisible()
  expect(screen.getByLabelText('Available minutes tomorrow')).toHaveValue(null)
  expect(api.mock.calls.filter(([req]) => req.method === 'PUT')).toHaveLength(1)
})
