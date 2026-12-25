import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GateProvider, useGate } from './gate/gate-host'
import { LibraryScreen } from './screens/library-screen'
import { TodayScreen } from './screens/today-screen'

const DOC = {
  id: 7,
  title: 'Study handbook',
  path: 'study.pdf',
  page_count: 16,
  scanned: false,
  chunks: 18,
  last_page: 4
}
const EARLIER = { ...DOC, id: 8, title: 'Earlier source book', path: 'earlier.pdf' }
const SESSION = { id: 3, document_id: DOC.id, document_title: DOC.title, status: 'gate' }
const GATE = {
  session_id: SESSION.id,
  questions: [
    {
      id: 1,
      stem: 'What was in the section?',
      options: ['A', 'B', 'C', 'D'],
      style: 'recall',
      source: 'offline',
      interleaved: false,
      chunk_id: 1,
      page: 12,
      ordinal: 0
    }
  ],
  answered_question_ids: [],
  discarded: 0,
  fallback_used: true,
  short_range: true
}
const RESULT = {
  session_id: SESSION.id,
  total: 1,
  correct: 0,
  retention_pct: 0,
  evidence_status: 'source_text_checked',
  source_proof_status: 'content_bound',
  passed: false,
  skipped: false,
  xp: 0,
  pass_mark: 70,
  restudy: [
    {
      chunk_id: 1,
      document_id: DOC.id,
      book: DOC.title,
      page: 12,
      ordinal: 0,
      quote: 'Source excerpt'
    }
  ],
  nodes: []
}

vi.mock('./reader/pdfjs-engine', () => ({
  pdfjsEngine: {
    open: async () => ({
      numPages: DOC.page_count,
      destroy: () => undefined,
      getPage: async () => ({ baseWidth: 600, render: async () => undefined })
    })
  }
}))

type StubResponse = { status: number; body: unknown }

function deferredDashboard(): {
  response: Promise<StubResponse | undefined>
  respond: (result?: StubResponse) => void
} {
  let respond!: (result?: StubResponse) => void
  const response = new Promise<StubResponse | undefined>((resolve) => {
    respond = resolve
  })
  return { response, respond }
}

function setup(
  options: {
    reopenAtStartup?: boolean
    resumeFailsOnce?: boolean
    noPending?: boolean
    restudy?: unknown[]
    sourceAbsent?: boolean
    firstDashboard?: Promise<StubResponse | undefined>
  } = {}
): ReturnType<typeof vi.fn> {
  let awaitingRequests = 0
  let dashboardRequests = 0
  let completed = false
  const api = vi.fn(async (req: { method: string; path: string }) => {
    const ok = (body: unknown): { status: number; body: unknown } => ({ status: 200, body })
    if (req.path === '/mains/attempts/active') return { status: 200, body: null }
    if (req.path === '/current-affairs/digest')
      return { status: 200, body: { day: null, timezone: 'Asia/Kolkata', items: [] } }
    if (req.path === '/dashboard/today') {
      const first = ++dashboardRequests === 1 && (await options.firstDashboard)
      if (first) return first
      return ok({
        next_block: { document_id: 19, title: 'Another book', page: 2 },
        verified_minutes_today: 0,
        verified_minutes_week: 0,
        heatmap: [],
        awaiting_gate_session_id: completed ? null : SESSION.id,
        due_cards: completed && !options.noPending ? 2 : 0,
        review_remaining_today: 40,
        review_eligible_today: completed && !options.noPending ? 2 : 0
      })
    }
    if (req.path === '/sessions/awaiting-gate') {
      awaitingRequests += 1
      if (awaitingRequests === 1) return ok(options.reopenAtStartup ? SESSION : null)
      if (awaitingRequests === 2 && options.resumeFailsOnce)
        return { status: 500, body: { detail: 'Not ready' } }
      if (options.noPending) {
        completed = true
        return ok(null)
      }
      return ok(SESSION)
    }
    if (req.path === '/sessions/3/gate') return ok(GATE)
    if (req.path === '/sessions/3/gate/answer')
      return ok({
        question_id: 1,
        correct: false,
        chosen_index: 0,
        answer_index: 1,
        explanation: '',
        source_quote: 'Source excerpt',
        chunk_id: options.sourceAbsent ? null : 1,
        page: options.sourceAbsent ? null : 12,
        ordinal: options.sourceAbsent ? null : 0
      })
    if (req.path === '/sessions/3/gate/finish') {
      completed = true
      return ok({ ...RESULT, restudy: options.restudy ?? RESULT.restudy })
    }
    if (req.path === '/library/documents') return ok([DOC, EARLIER])
    if (req.path === '/library/documents/7') return ok(DOC)
    if (req.path === '/library/documents/8') return ok(EARLIER)
    if (/^\/library\/documents\/[78]\/file$/.test(req.path)) return ok({ base64: 'JVBERg==' })
    if (req.path === '/sessions/active') return ok(null)
    if (/\/pages\/\d+\/chunks$/.test(req.path)) return ok([])
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return api
}

function LibraryWithRestudyAction(): React.JSX.Element {
  const { requestReader } = useGate()
  return (
    <>
      <button onClick={() => requestReader({ documentId: DOC.id, page: 12 })}>
        Restudy page 12
      </button>
      <LibraryScreen />
    </>
  )
}

function mount(path = '/today'): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <GateProvider>
        <Routes>
          <Route path="/today" element={<TodayScreen />} />
          <Route path="/study" element={<LibraryWithRestudyAction />} />
        </Routes>
      </GateProvider>
    </MemoryRouter>
  )
}

async function finishOfflineGate(): Promise<void> {
  await screen.findByText(GATE.questions[0].stem)
  expect(screen.getByText(/quiz includes questions built offline/i)).toBeInTheDocument()
  expect(screen.getByText(/without sending study text to online providers/i)).toBeInTheDocument()
  await userEvent.keyboard('1g')
  await screen.findByTestId('verdict')
  await userEvent.keyboard('{Enter}')
  await screen.findByRole('region', { name: /gate result/i })
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Study handoffs', () => {
  it('opens the pending session source for restudy, not the next block book', async () => {
    const dashboard = deferredDashboard()
    setup({ firstDashboard: dashboard.response })
    mount()
    expect(screen.getByText(/loading study dashboard/i)).toBeInTheDocument()
    expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument()
    await act(async () => dashboard.respond())
    expect(
      screen.queryByRole('region', { name: 'Two-minute start ritual' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Evening review preview' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /finish recall gate/i }))
    await finishOfflineGate()
    await userEvent.click(screen.getByRole('button', { name: /review page 12/i }))
    expect(await screen.findByRole('heading', { name: DOC.title })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: /page number/i })).toHaveValue(12)
  })

  it('offers a dashboard retry instead of hiding pending work as an empty day', async () => {
    const dashboard = deferredDashboard()
    const api = setup({ firstDashboard: dashboard.response })
    mount()
    await act(async () => dashboard.respond({ status: 500, body: { detail: 'Not ready' } }))
    expect(screen.getByRole('alert')).toHaveTextContent(/could not load the study dashboard/i)
    expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /retry dashboard/i }))
    expect(await screen.findByRole('button', { name: /finish recall gate/i })).toBeInTheDocument()
    expect(api.mock.calls.filter(([req]) => req.path === '/dashboard/today')).toHaveLength(2)
  })

  it('opens the actual earlier book for a missed interleaved source at the same page', async () => {
    const api = setup({
      reopenAtStartup: true,
      restudy: [
        ...RESULT.restudy,
        { ...RESULT.restudy[0], chunk_id: 2, document_id: EARLIER.id, book: EARLIER.title }
      ]
    })
    mount()
    await finishOfflineGate()
    await userEvent.click(
      screen.getByRole('button', { name: /review page 12 in earlier source book/i })
    )
    expect(await screen.findByRole('heading', { name: EARLIER.title })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: /page number/i })).toHaveValue(12)
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ path: '/library/documents/8/file' }))
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: '/library/documents/7/file' })
    )
  })

  it('does not cite or open an unbound source on legacy gate data', async () => {
    const { document_id: _source, ...unbound } = RESULT.restudy[0]
    expect(_source).toBe(DOC.id)
    const api = setup({ reopenAtStartup: true, restudy: [unbound], sourceAbsent: true })
    mount()
    await screen.findByText(GATE.questions[0].stem)
    await userEvent.keyboard('1g')
    await screen.findByTestId('verdict')
    expect(screen.getByText(/source page unavailable/i)).toBeInTheDocument()
    expect(screen.queryByText('Source excerpt', { exact: false })).not.toBeInTheDocument()
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('region', { name: /gate result/i })
    expect(screen.getByText(/no source pages are available for restudy/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /review page/i })).not.toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: '/library/documents/7/file' })
    )
  })

  it('refreshes the waiting gate and due cards when the result closes on Today', async () => {
    setup({ reopenAtStartup: true })
    mount()
    await finishOfflineGate()
    await userEvent.click(screen.getByRole('button', { name: /^done$/i }))
    expect(await screen.findByText(/2 cards due/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start review/i })).toHaveAttribute(
      'data-variant',
      'primary'
    )
    expect(screen.queryByRole('button', { name: /finish recall gate/i })).not.toBeInTheDocument()
  })

  it('honors a same-book page request only once', async () => {
    setup()
    mount('/study')
    await userEvent.click(await screen.findByRole('button', { name: `Open ${DOC.title}` }))
    await waitFor(() =>
      expect(screen.getByRole('spinbutton', { name: /page number/i })).toHaveValue(4)
    )
    await userEvent.click(screen.getByRole('button', { name: /restudy page 12/i }))
    await waitFor(() =>
      expect(screen.getByRole('spinbutton', { name: /page number/i })).toHaveValue(12)
    )
    await userEvent.click(screen.getByRole('button', { name: /back to library/i }))
    expect(await screen.findByRole('list', { name: /documents/i })).toBeInTheDocument()
  })

  it('lets the learner retry a pending-gate lookup after an error', async () => {
    setup({ resumeFailsOnce: true })
    mount()
    const resume = await screen.findByRole('button', { name: /finish recall gate/i })
    await userEvent.click(resume)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load the pending gate/i)
    expect(screen.queryByRole('dialog', { name: /recall gate/i })).not.toBeInTheDocument()
    await userEvent.click(resume)
    expect(await screen.findByRole('dialog', { name: /recall gate/i })).toBeInTheDocument()
  })

  it('refreshes rather than opening a gate that no longer awaits', async () => {
    const api = setup({ noPending: true })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: /finish recall gate/i }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /finish recall gate/i })).not.toBeInTheDocument()
    )
    expect(screen.queryByRole('dialog', { name: /recall gate/i })).not.toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ path: '/sessions/3/gate' }))
  })
})
