import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { BackwardPlanner } from './backward-planner'
import { LocaleProvider } from '../i18n/locale-context'
import { localStudyDay } from '../today/daily-coach'

const path = '/planner/long-range'
const roster = {
  ontology_generation: 'a'.repeat(64),
  roster_sha256: 'b'.repeat(64),
  nodes: [
    {
      node_id: 'gs1.fixture',
      title: 'Fixture microtheme',
      path: [
        { node_id: 'gs1', title: 'Paper', kind: 'paper' },
        { node_id: 'gs1.fixture', title: 'Fixture microtheme', kind: 'microtheme' }
      ],
      lineage_sha256: 'c'.repeat(64)
    }
  ]
}
const today = localStudyDay(new Date())
const next = (day: string, count: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10)
const exam = next(today, 2)
const request = {
  start_day: today,
  deadline_day: exam,
  expected_generation: roster.ontology_generation,
  targets: [{ node_id: 'gs1.fixture', remaining_minutes: 120, lineage_sha256: 'c'.repeat(64) }],
  weekday_capacity: [60, null, null, null, null, null, null],
  day_overrides: [
    { day: today, capacity_minutes: 60 },
    { day: next(today, 1), capacity_minutes: null }
  ],
  revision_buffer_days: 0,
  review_reserve_minutes: 0
}
const day = {
  day: today,
  capacity_minutes: 60,
  mock_booked_minutes: 0,
  existing_commitment_minutes: 0,
  recorded_focus_seconds: 0,
  review_reserve_minutes: 0,
  mock_reserved_minutes: 0,
  commitment_reserved_minutes: 0,
  elapsed_reserved_minutes: 0,
  review_reserved_minutes: 0,
  revision_reserved_minutes: 0,
  study_available_minutes: 60,
  allocated_minutes: 60,
  unallocated_minutes: 0,
  overbooked_minutes: 0,
  status: 'ready',
  allocations: [{ node_id: 'gs1.fixture', minutes: 60 }]
}
const unknown = {
  ...day,
  day: next(today, 1),
  capacity_minutes: null,
  mock_reserved_minutes: null,
  commitment_reserved_minutes: null,
  elapsed_reserved_minutes: null,
  review_reserved_minutes: null,
  revision_reserved_minutes: null,
  study_available_minutes: null,
  allocated_minutes: 0,
  unallocated_minutes: null,
  overbooked_minutes: null,
  status: 'unknown',
  allocations: []
}
const plan = {
  today,
  ontology_generation: roster.ontology_generation,
  roster_sha256: roster.roster_sha256,
  start_day: today,
  deadline_day: exam,
  days: [day, unknown],
  targets: [
    {
      node_id: 'gs1.fixture',
      title: 'Fixture microtheme',
      requested_minutes: 120,
      allocated_minutes: 60,
      shortfall_minutes: 60
    }
  ],
  total_requested_minutes: 120,
  total_allocated_minutes: 60,
  total_shortfall_minutes: 60,
  unknown_days: 1,
  preview_digest: 'd'.repeat(64),
  preview_only: true,
  notes: ['Owner workload only.']
}
const range = {
  as_of: today,
  ontology_generation: roster.ontology_generation,
  roster_sha256: roster.roster_sha256,
  requested_minutes: 120,
  deadline_day: exam,
  conservative_capacity_percent: 60,
  higher: {
    status: 'unknown',
    known_available_minutes: 60,
    known_shortfall_minutes: 60,
    unknown_learning_days: 1,
    overbooked_learning_days: 0,
    completion_day: null
  },
  conservative: {
    status: 'unknown',
    known_available_minutes: 36,
    known_shortfall_minutes: 84,
    unknown_learning_days: 1,
    overbooked_learning_days: 0,
    completion_day: null
  },
  conditional_range: null,
  observation: {
    start_day: next(today, -14),
    end_day: next(today, -1),
    known_days: 14,
    unknown_days: 0,
    zero_days: 14,
    nonzero_days: 0,
    recorded_verified_seconds: 0,
    recorded_average_seconds: null
  },
  preview_only: true
}
type FixtureApi = (input: { method: string; path: string; body?: unknown }) => Promise<{
  status: number
  body: typeof roster | typeof plan | typeof range
}>

function setup(): Mock<FixtureApi> {
  const api = vi.fn(async (input: { method: string; path: string; body?: unknown }) => ({
    status: 200,
    body: input.method === 'GET' ? roster : plan
  }))
  vi.stubGlobal('jarvis', { api })
  render(<BackwardPlanner />)
  return api
}
afterEach(() => vi.unstubAllGlobals())
async function prepare(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Plan backward from exam date' }))
  await screen.findByText(/1 locally reviewed active microthemes/)
  fireEvent.change(screen.getByLabelText('Exam deadline date (excluded)'), {
    target: { value: exam }
  })
  fireEvent.change(screen.getByLabelText('Monday minutes'), { target: { value: '60' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Paper / Fixture microtheme' }))
  expect(screen.getByRole('button', { name: 'Preview backward study plan' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Remaining minutes for Fixture microtheme'), {
    target: { value: '120' }
  })
  fireEvent.click(screen.getByText('Optional one-day capacity overrides'))
  fireEvent.click(screen.getByRole('button', { name: 'Add capacity override' }))
  fireEvent.change(screen.getByLabelText('Override date 1'), { target: { value: today } })
  fireEvent.change(screen.getByLabelText('Override minutes 1'), { target: { value: '60' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add capacity override' }))
  fireEvent.change(screen.getByLabelText('Override date 2'), { target: { value: next(today, 1) } })
}
it('requires owner-selected workload and exact capacity; weekly preview is read-only and distinguishes unknown capacity', async () => {
  const api = setup()
  expect(api).not.toHaveBeenCalled()
  await prepare()
  expect(api).toHaveBeenCalledExactlyOnceWith({
    method: 'GET',
    path: `${path}/eligible`,
    body: undefined
  })
  fireEvent.click(screen.getByRole('button', { name: 'Preview backward study plan' }))
  expect(await screen.findByRole('heading', { name: 'Read-only plan preview' })).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({ method: 'POST', path, body: request })
  expect(screen.getByText(/Not enough known study capacity/)).toBeVisible()
  expect(screen.getByText(/60\/120 min allocated/)).toBeVisible()
  expect(screen.getAllByRole('button', { name: /Week of / }).length).toBeLessThanOrEqual(2)
  expect(screen.queryByText(/Capacity Unknown/)).not.toBeInTheDocument()
  const week = screen.getAllByRole('button', { name: /Week of / }).at(-1)
  if (!week) throw Error('missing week')
  fireEvent.click(week)
  expect(screen.getByText(/Capacity Unknown/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /commit|apply|save plan/i })).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(2)
  fireEvent.change(screen.getByLabelText('Monday minutes'), { target: { value: '45' } })
  expect(screen.queryByRole('heading', { name: 'Read-only plan preview' })).not.toBeInTheDocument()
})
it('stale ontology rejection invalidates owner selection and never retries automatically', async () => {
  const api = setup()
  await prepare()
  api.mockResolvedValueOnce({ status: 409, body: { detail: 'stale' } } as never)
  fireEvent.click(screen.getByRole('button', { name: 'Preview backward study plan' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/ontology changed or is unavailable/)
  expect(
    screen.queryByLabelText('Remaining minutes for Fixture microtheme')
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Preview backward study plan' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(2)
})
it('refuses a malformed capacity receipt instead of showing false feasibility', async () => {
  const api = setup()
  await prepare()
  api.mockResolvedValueOnce({ status: 200, body: { ...plan, total_shortfall_minutes: 0 } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview backward study plan' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not verify this preview/)
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Preview backward study plan' })).toBeEnabled()
  )
  expect(screen.queryByRole('heading', { name: 'Read-only plan preview' })).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(2)
})

it('compares selected workload scenarios explicitly and abstains on missing capacity or sparse history', async () => {
  const api = setup()
  await prepare()
  fireEvent.click(screen.getByText('Compare conditional completion capacity'))
  api.mockResolvedValueOnce({ status: 200, body: range })
  fireEvent.click(screen.getByRole('button', { name: 'Compare capacity scenarios' }))
  expect(await screen.findByRole('heading', { name: 'Conditional completion range' })).toBeVisible()
  expect(screen.getByText(/No conditional date range/)).toBeVisible()
  expect(screen.getByText(/No descriptive daily average/)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/planner/completion-range',
    body: {
      plan: request,
      conservative_capacity_percent: 60,
      history_days: 14
    }
  })
  expect(api).toHaveBeenCalledTimes(2)
  fireEvent.change(screen.getByLabelText('Reduced capacity (% of entered)'), {
    target: { value: '50' }
  })
  expect(
    screen.queryByRole('heading', { name: 'Conditional completion range' })
  ).not.toBeInTheDocument()
})

const savedPlan = {
  state: 'current',
  plan: {
    revision: 'e'.repeat(32),
    saved_at: `${today}T00:00:00Z`,
    request,
    targets: plan.targets,
    days: {},
    total_requested_minutes: 120,
    total_allocated_minutes: 60,
    total_shortfall_minutes: 60
  },
  today: [
    {
      node_id: 'gs1.fixture',
      title: 'Fixture microtheme',
      subject_id: null,
      subject: null,
      minutes: 60
    }
  ]
}
const none = { state: 'none', plan: null, today: [] }
function serve(replies: Record<string, unknown>): Mock {
  const api = vi.fn(async (input: { method: string; path: string }) => {
    const body = replies[`${input.method} ${input.path}`]
    return body === undefined ? { status: 404, body: null } : { status: 200, body }
  })
  vi.stubGlobal('jarvis', { api })
  render(<BackwardPlanner />)
  return api
}
const base = { [`GET ${path}/eligible`]: roster, [`POST ${path}`]: plan }

it('saves exactly the previewed plan and can remove it again', async () => {
  const api = serve({
    ...base,
    'GET /planner/backward-plan': none,
    'POST /planner/backward-plan/save': savedPlan,
    'POST /planner/backward-plan/withdraw': none
  })
  await prepare()
  fireEvent.click(screen.getByRole('button', { name: 'Preview backward study plan' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Save this exam plan' }))
  expect(await screen.findByText(/Exam plan saved/)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/planner/backward-plan/save',
    body: {
      request,
      preview_digest: plan.preview_digest,
      expected_revision: null,
      confirmed: true
    }
  })
  expect(screen.getByText(/Today: Fixture microtheme \(60 min\)/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Remove my exam plan' }))
  expect(await screen.findByText(/Exam plan removed/)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/planner/backward-plan/withdraw',
    body: { expected_revision: savedPlan.plan.revision, confirmed: true }
  })
})

it('asks before replacing a saved plan and names its revision', async () => {
  const api = serve({
    ...base,
    'GET /planner/backward-plan': savedPlan,
    'POST /planner/backward-plan/save': savedPlan
  })
  await prepare()
  fireEvent.click(screen.getByRole('button', { name: 'Preview backward study plan' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Save this exam plan' }))
  const replace = await screen.findByRole('button', { name: 'Replace saved plan' })
  expect(api.mock.calls.some(([r]) => r.path.endsWith('/save'))).toBe(false)
  fireEvent.click(replace)
  await screen.findByText(/Exam plan saved/)
  expect(api.mock.calls.at(-1)?.[0]).toMatchObject({
    body: { expected_revision: savedPlan.plan.revision }
  })
})

it('loads the saved plan back into the form for revision', async () => {
  serve({ ...base, 'GET /planner/backward-plan': savedPlan })
  fireEvent.click(screen.getByRole('button', { name: 'Plan backward from exam date' }))
  await screen.findByText(/1 locally reviewed active microthemes/)
  fireEvent.click(screen.getByRole('button', { name: 'Open my exam plan' }))
  expect(await screen.findByLabelText('Remaining minutes for Fixture microtheme')).toHaveValue(120)
  expect(screen.getByLabelText('Exam deadline date (excluded)')).toHaveValue(exam)
  expect(screen.getByLabelText('Monday minutes')).toHaveValue(60)
  expect(screen.getByRole('button', { name: 'Preview backward study plan' })).toBeEnabled()
})

it('fills blank minutes from measured speed and says when evidence is thin', async () => {
  const items = [
    { node_id: 'gs1.fixture', target_pages: 40, remaining_pages: 30, minutes: 90 as number | null }
  ]
  const estimates = { minutes_per_page: null as number | null, sessions: 1, pages: 4, items }
  serve({ ...base, 'GET /planner/backward-plan/estimates': estimates })
  await prepare()
  const field = screen.getByLabelText('Remaining minutes for Fixture microtheme')
  fireEvent.change(field, { target: { value: '' } })
  const ask = screen.getByRole('button', { name: 'Suggest minutes from my reading speed' })
  fireEvent.click(ask)
  expect(await screen.findByText(/Not enough reading evidence yet: 1/)).toBeVisible()
  expect(field).toHaveValue(null)
  estimates.minutes_per_page = 3
  fireEvent.click(ask)
  await waitFor(() => expect(field).toHaveValue(90))
  expect(screen.getByText(/1 of 1 topics filled at your measured 3 min per page/)).toBeVisible()
})

it('keeps the exact preview across English → Hindi → English; only the owner confirms save and withdrawal', async () => {
  const replies: Record<string, unknown> = {
    ...base,
    'GET /planner/backward-plan': savedPlan,
    'POST /planner/backward-plan/save': savedPlan,
    'POST /planner/backward-plan/withdraw': none
  }
  const api = vi.fn(async (input: { method: string; path: string }) => ({
    status: 200,
    body: replies[input.method + ' ' + input.path]
  }))
  vi.stubGlobal('jarvis', { api })
  const draw = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BackwardPlanner />
    </LocaleProvider>
  )
  const view = render(draw('en'))
  await prepare()
  expect(api).toHaveBeenCalledTimes(1)
  view.rerender(draw('hi'))
  expect(screen.getByLabelText('परीक्षा की अंतिम तिथि (शामिल नहीं)')).toHaveValue(exam)
  expect(screen.getByLabelText('Fixture microtheme के लिए शेष मिनट')).toHaveValue(120)
  expect(screen.getByLabelText('ओवरराइड मिनट 2')).toHaveValue(null)
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'पीछे से अध्ययन योजना का पूर्वावलोकन' }))
  expect(await screen.findByRole('heading', { name: 'केवल-पठन योजना पूर्वावलोकन' })).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({ method: 'POST', path, body: request })
  expect(screen.getByText('Owner workload only.')).toBeVisible()
  const week = screen.getAllByRole('button', { name: /सप्ताह / }).at(-1)
  if (!week) throw Error('missing week')
  fireEvent.click(week)
  expect(screen.getByText(/क्षमता अज्ञात/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
  view.rerender(draw('en'))
  expect(screen.getByRole('heading', { name: 'Read-only plan preview' })).toBeVisible()
  expect(screen.getByText(/Capacity Unknown/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Save this exam plan' }))
  await screen.findByRole('button', { name: 'Replace saved plan' })
  expect(api.mock.calls.some(([r]) => r.path.endsWith('/save'))).toBe(false)
  view.rerender(draw('hi'))
  expect(screen.getByRole('button', { name: 'सहेजी गई योजना बदलें' })).toBeEnabled()
  expect(api).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByRole('button', { name: 'सहेजी गई योजना बदलें' }))
  expect(
    await screen.findByText(
      'परीक्षा योजना सहेज दी गई। आपकी दैनिक योजना अब उसी दिन के विषयों से शुरू होती है।'
    )
  ).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/planner/backward-plan/save',
    body: {
      request,
      preview_digest: plan.preview_digest,
      expected_revision: savedPlan.plan.revision,
      confirmed: true
    }
  })
  view.rerender(draw('en'))
  expect(screen.getByText(/Exam plan saved/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(4)
  fireEvent.click(screen.getByRole('button', { name: 'Remove my exam plan' }))
  expect(await screen.findByText(/Exam plan removed/)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/planner/backward-plan/withdraw',
    body: { expected_revision: savedPlan.plan.revision, confirmed: true }
  })
})

it('keeps sparse-capacity scenario abstention and error receipts localized without retries', async () => {
  const api = vi.fn(async (input: { method: string; path: string }) => ({
    status: 200,
    body: input.method === 'GET' ? roster : range
  }))
  vi.stubGlobal('jarvis', { api })
  const draw = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BackwardPlanner />
    </LocaleProvider>
  )
  const view = render(draw('en'))
  await prepare()
  fireEvent.click(screen.getByText('Compare conditional completion capacity'))
  fireEvent.click(screen.getByRole('button', { name: 'Compare capacity scenarios' }))
  expect(await screen.findByRole('heading', { name: 'Conditional completion range' })).toBeVisible()
  view.rerender(draw('hi'))
  expect(screen.getByRole('heading', { name: 'सशर्त पूर्णता अवधि' })).toBeVisible()
  expect(screen.getByText(/सशर्त तिथि अवधि नहीं/)).toBeVisible()
  expect(screen.getByText(/वर्णनात्मक दैनिक औसत नहीं/)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/planner/completion-range',
    body: { plan: request, conservative_capacity_percent: 60, history_days: 14 }
  })
  expect(api).toHaveBeenCalledTimes(2)
  api.mockResolvedValueOnce({
    status: 409,
    body: { detail: 'sensitive error body not displayed' }
  } as never)
  fireEvent.click(screen.getByRole('button', { name: 'पीछे से अध्ययन योजना का पूर्वावलोकन' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/सक्रिय स्थानीय विषय-संरचना बदल गई/)
  expect(screen.queryByText(/sensitive error body/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'पीछे से अध्ययन योजना का पूर्वावलोकन' })).toBeDisabled()
  view.rerender(draw('en'))
  expect(screen.getByRole('alert')).toHaveTextContent(/ontology changed or is unavailable/)
  expect(api).toHaveBeenCalledTimes(3)
})
