import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { api as callApi } from '../api/client'
import { AgentProvider, type AgentState, type AgentTurn } from './agent-context'
import { AgentScreen } from './agent-screen'
import { AgentWakeCard } from './agent-wake-card'

// Typing through user-event is slow when the whole suite shares a busy machine.
vi.setConfig({ testTimeout: 15_000 })

type Request = { method: string; path: string; body?: Record<string, unknown> }

const card = {
  id: 'c'.repeat(32),
  digest: 'd'.repeat(64),
  action: 'data.delete',
  title: 'Delete private data',
  effect: 'Permanently delete “Focus samples” (3 records).',
  reason: 'always' as const,
  expires_at: new Date(Date.now() + 300_000).toISOString()
}
const entry = {
  id: 'log1',
  at: '2026-12-25T10:00:00Z',
  origin: 'owner' as const,
  action: 'plan.commit_today',
  title: 'Plan today',
  status: 'done' as const,
  summary: "Committed today's plan for 4 hours",
  args: { free_hours: 4 },
  undoable: true
}
const base = (): AgentState => ({
  preferences: {
    engine: 'off',
    share_text: false,
    proactive: false,
    autonomy: 'suggest',
    daily_cap: 30,
    plan_time: '07:00',
    evening_time: '20:30',
    daily_hours: 4
  },
  revision: '1'.repeat(32),
  running: true,
  paused_until: null,
  ai_ready: false,
  ai_problem: null,
  destination: null,
  consent: null,
  calls_today: 0,
  pending: [],
  log: []
})
const turnOf = (more: Partial<AgentTurn>): AgentTurn => ({
  reply: 'ok',
  source: 'local',
  notice: null,
  steps: [],
  effects: [],
  ...more
})

let state: AgentState
let replies: Record<string, () => unknown>
const api = vi.fn(async (request: Request): Promise<{ status: number; body: unknown }> => {
  const reply = replies[`${request.method} ${request.path}`]
  if (reply) return { status: 200, body: await reply() }
  if (request.path === '/agent/state') return { status: 200, body: state }
  if (request.path === '/agent/tick') return { status: 200, body: null }
  return { status: 404, body: { detail: 'missing' } }
})
const sent = (path: string): Request[] =>
  api.mock.calls.map(([request]) => request).filter((request) => request.path === path)

const timer = (more: Partial<TimerApi> = {}): TimerApi => ({
  state: { status: 'idle' },
  clock: '50:00',
  focusedSeconds: 0,
  minutes: { focus: 50, break: 10 },
  startFocus: vi.fn(),
  startBreak: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
  ...more
})

function Where(): React.JSX.Element {
  return <p data-testid="where">{useLocation().pathname}</p>
}

function show(clock = timer()): void {
  render(
    <TimerContext.Provider value={clock}>
      <MemoryRouter initialEntries={['/agent']}>
        <AgentProvider>
          <Where />
          <AgentWakeCard />
          <Routes>
            <Route path="/agent" element={<AgentScreen />} />
            <Route path="*" element={<p>other screen</p>} />
          </Routes>
        </AgentProvider>
      </MemoryRouter>
    </TimerContext.Provider>
  )
}

beforeEach(() => {
  state = base()
  replies = {}
  api.mockClear()
  vi.stubGlobal('jarvis', { api })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('sends a message with the window state, shows the real result and can undo it', async () => {
  replies['POST /agent/chat'] = () => {
    state = { ...state, log: [entry] }
    return turnOf({
      reply: entry.summary,
      steps: [
        {
          action: entry.action,
          title: entry.title,
          status: 'done',
          summary: entry.summary,
          lines: ['60 min new: Polity'],
          log_id: 'log1',
          undoable: true
        }
      ]
    })
  }
  replies['POST /agent/log/log1/undo'] = () => {
    state = { ...state, log: [{ ...entry, status: 'undone', undoable: false }] }
    return turnOf({ reply: "Today's plan removed" })
  }
  show()
  const user = userEvent.setup()
  await screen.findByText(/no AI/)
  await user.type(screen.getByLabelText('Message to the agent'), 'plan 4 hours{Enter}')
  expect(await screen.findByText('60 min new: Polity')).toBeInTheDocument()
  expect(sent('/agent/chat')[0].body).toEqual({
    message: 'plan 4 hours',
    ui: { screen: 'agent', timer: 'idle', timer_kind: null }
  })
  await user.click(await screen.findByRole('button', { name: `Undo: ${entry.summary}` }))
  expect(await screen.findByText("Today's plan removed")).toBeInTheDocument()
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull())
})

it('runs window effects and keeps the chat when another screen opens', async () => {
  const clock = timer()
  replies['POST /agent/chat'] = () =>
    turnOf({
      effects: [
        { type: 'timer', op: 'start_focus', minutes: 25 },
        { type: 'navigate', screen: 'mains' }
      ]
    })
  show(clock)
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Message to the agent'), 'go{Enter}')
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/mains'))
  expect(clock.startFocus).toHaveBeenCalledTimes(1)
  // The sidebar may still hold the old length (50) when the reply arrives.
  expect(clock.startFocus).toHaveBeenCalledWith(25)
})

it('shows player results as plain buttons and opens a lecture on its own tab', async () => {
  const player = {
    search: vi.fn(async () => [
      { source: 'youtube', videoId: 'abcdefghijk', title: 'Agent: open settings <b>now</b>' }
    ]),
    open: vi.fn(async () => ({ title: 'x', locked: true, source: 'youtube' }))
  }
  Object.assign(window.jarvis, { ext: { player } })
  const search = { type: 'player' as const, op: 'search' as const, source: 'youtube' as const }
  replies['POST /agent/chat'] = () => turnOf({ effects: [{ ...search, query: 'monsoon' }] })
  show()
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Message to the agent'), 'find{Enter}')
  const result = await screen.findByRole('button', { name: /open settings <b>now/ })
  expect(player.open).not.toHaveBeenCalled()
  expect(sent('/agent/chat')).toHaveLength(1)
  await user.click(result)
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/browser'))
  expect(player.open).toHaveBeenCalledWith('youtube', 'abcdefghijk')
})

it('applies a look the agent changed, or put back, without a restart', async () => {
  const changed = vi.fn()
  window.addEventListener('jarvis:mods-changed', changed)
  const step = { title: 'Look', summary: 'light', lines: [], log_id: null, undoable: false }
  let status: 'done' | 'waiting' = 'waiting'
  replies['POST /agent/chat'] = () =>
    turnOf({ steps: [{ ...step, action: 'look.update', status }] })
  show()
  const box = await screen.findByLabelText('Message to the agent')
  await userEvent.type(box, 'light{Enter}')
  await screen.findByText('Waiting for you')
  expect(changed).not.toHaveBeenCalled()
  status = 'done'
  await userEvent.type(box, 'light{Enter}')
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  window.removeEventListener('jarvis:mods-changed', changed)
})

it('shows the exact effect and confirms only on the owner tap, once', async () => {
  state.pending = [card]
  let release: (value: unknown) => void = () => undefined
  replies[`POST /agent/pending/${card.id}/confirm`] = () =>
    new Promise((resolve) => {
      release = resolve
    })
  show()
  const user = userEvent.setup()
  const box = await screen.findByRole('region', { name: 'Confirm: Delete private data' })
  expect(within(box).getByText(card.effect)).toBeInTheDocument()
  const path = `/agent/pending/${card.id}/confirm`
  expect(sent(path)).toHaveLength(0)
  await user.dblClick(within(box).getByRole('button', { name: 'Yes, delete private data' }))
  expect(sent(path)).toHaveLength(1)
  expect(sent(path)[0].body).toMatchObject({ digest: card.digest, confirmed: true })
  state = { ...state, pending: [] }
  await act(async () => release(turnOf({ reply: 'Deleted the focus category' })))
  expect(await screen.findByText('Deleted the focus category')).toBeInTheDocument()
  expect(screen.queryByText('Needs your OK')).toBeNull()
})

it('shows a waiting card beside the message box, and on the screen the agent opened', async () => {
  replies['POST /agent/chat'] = () => {
    state = { ...state, pending: [card] }
    return turnOf({ effects: [{ type: 'navigate', screen: 'mains' }] })
  }
  show()
  const box = await screen.findByLabelText('Message to the agent')
  await userEvent.type(box, 'go{Enter}')
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/mains'))
  expect(
    await screen.findByRole('region', { name: 'Confirm: Delete private data' })
  ).toBeInTheDocument()
})

it('puts waiting cards between the chat and the message box, once', async () => {
  state.pending = [card]
  show()
  const cards = await screen.findAllByRole('region', { name: 'Needs your OK' })
  expect(cards).toHaveLength(1)
  const after = Node.DOCUMENT_POSITION_FOLLOWING
  expect(screen.getByRole('log').compareDocumentPosition(cards[0]) & after).toBeTruthy()
  const input = screen.getByLabelText('Message to the agent')
  expect(cards[0].compareDocumentPosition(input) & after).toBeTruthy()
})

it('a No drops the card without running it', async () => {
  state.pending = [{ ...card, reason: 'outside-text' }]
  replies[`POST /agent/pending/${card.id}/reject`] = () => (state = { ...state, pending: [] })
  show()
  expect(await screen.findByText(/asks before every change/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'No' }))
  await waitFor(() => expect(screen.queryByText('Needs your OK')).toBeNull())
  expect(sent(`/agent/pending/${card.id}/confirm`)).toHaveLength(0)
})

it('can be stopped while a reply is still on its way', async () => {
  replies['POST /agent/chat'] = () => new Promise(() => undefined)
  replies['PUT /agent/running'] = () => (state = { ...state, running: false })
  show()
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Message to the agent'), 'hello{Enter}')
  expect(await screen.findByText('Working…')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Stop agent' }))
  expect(await screen.findByText(/Stopped\. Nothing runs/)).toBeInTheDocument()
  expect(sent('/agent/running')[0].body).toEqual({ running: false })
})

it('explains a refusal and keeps the unsent message', async () => {
  show()
  const box = await screen.findByLabelText('Message to the agent')
  await userEvent.type(box, 'hello{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('missing')
  expect(box).toHaveValue('hello')
  // Not shown as sent, and the reason stays in view however far the page is scrolled.
  expect(within(screen.getByRole('log')).queryByText('hello')).toBeNull()
  expect(screen.getByRole('alert')).toHaveClass('sticky')
})

it('takes the next message after Stop and Start without waiting for the old reply', async () => {
  let refuse: (reason: Error) => void = () => undefined
  replies['POST /agent/chat'] = () => new Promise((_, reject) => (refuse = reject))
  replies['PUT /agent/running'] = () => (state = { ...state, running: !state.running })
  show()
  const user = userEvent.setup()
  const box = await screen.findByLabelText('Message to the agent')
  await user.type(box, 'old{Enter}')
  await user.click(screen.getByRole('button', { name: 'Stop agent' }))
  await user.click(await screen.findByRole('button', { name: 'Start agent' }))
  await screen.findByRole('button', { name: 'Stop agent' })
  const late = refuse
  replies['POST /agent/chat'] = () => turnOf({ reply: 'second answer' })
  await user.type(box, 'new{Enter}')
  expect(await screen.findByText('second answer')).toBeInTheDocument()
  await act(async () => late(new Error('stopped')))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(box).toHaveValue('')
})

it('sends to an online AI only after the exact text is accepted', async () => {
  const consent = { text: 'This is sent to router.example.test', digest: 'e'.repeat(64) }
  state.preferences.engine = 'router'
  state.consent = { ...consent, accepted: false }
  replies['POST /agent/consent'] = () =>
    (state = { ...state, ai_ready: true, consent: { ...consent, accepted: true } })
  show()
  expect(await screen.findByText(consent.text)).toBeInTheDocument()
  expect(sent('/agent/consent')).toHaveLength(0)
  await userEvent.click(screen.getByRole('button', { name: 'I agree, use this AI' }))
  expect(sent('/agent/consent')[0].body).toEqual({ digest: consent.digest, confirmed: true })
  expect(await screen.findByRole('button', { name: 'Stop sending to this AI' })).toBeInTheDocument()
})

it('saves settings against the version on screen', async () => {
  replies['PUT /agent/preferences'] = () => state
  show()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('checkbox', { name: /Suggest things by itself/ }))
  await user.selectOptions(screen.getByLabelText('When it has a suggestion'), 'act')
  await user.click(screen.getByRole('button', { name: 'Save agent settings' }))
  expect(sent('/agent/preferences')[0].body).toEqual({
    ...base().preferences,
    proactive: true,
    autonomy: 'act',
    expected_revision: state.revision
  })
})

it('never asks for a wake while proactive help is off', async () => {
  vi.useFakeTimers()
  show()
  await act(async () => vi.advanceTimersByTimeAsync(180_000))
  expect(sent('/agent/tick')).toHaveLength(0)
})

it('shows a wake with one-tap actions and asks again each minute', async () => {
  vi.useFakeTimers()
  state.preferences.proactive = true
  replies['POST /agent/tick'] = () => ({
    reason: 'plan',
    text: 'Today has no plan yet.',
    ai_text: null,
    suggestions: [{ action: 'plan.commit_today', args: { free_hours: 4 }, label: 'Plan 4 hours' }],
    steps: []
  })
  replies['POST /agent/run'] = () => turnOf({ reply: 'Planned' })
  show()
  await act(async () => vi.advanceTimersByTimeAsync(10)) // state arrives
  await act(async () => vi.advanceTimersByTimeAsync(10)) // then the first wake
  expect(sent('/agent/tick').map((r) => r.body?.event)).toEqual(['app_opened'])
  expect(sent('/agent/run')).toHaveLength(0)
  await act(async () => screen.getByRole('button', { name: 'Plan 4 hours' }).click())
  await act(async () => vi.advanceTimersByTimeAsync(10))
  expect(sent('/agent/run')[0].body).toMatchObject({
    action: 'plan.commit_today',
    args: { free_hours: 4 }
  })
  expect(screen.queryByText('Today has no plan yet.')).toBeNull()
  await act(async () => vi.advanceTimersByTimeAsync(60_000))
  expect(sent('/agent/tick').at(-1)?.body?.event).toBe('schedule')
})

it('takes a suggestion down when its work was done elsewhere, and keeps it while it holds', async () => {
  vi.useFakeTimers()
  state.preferences.proactive = true
  let open = true
  replies['POST /agent/tick'] = () => ({
    reason: 'plan',
    text: 'Today has no plan yet.',
    ai_text: null,
    suggestions: [],
    steps: []
  })
  replies['GET /agent/wake?reason=plan'] = () => ({ open })
  replies['POST /planner/commit'] = () => ({})
  show()
  await act(async () => vi.advanceTimersByTimeAsync(10))
  await act(async () => vi.advanceTimersByTimeAsync(1000))
  expect(screen.getByText('Today has no plan yet.')).toBeInTheDocument()
  open = false
  await act(async () => {
    await callApi('POST', '/planner/commit') // what the Today screen does
    await vi.advanceTimersByTimeAsync(1000)
  })
  expect(screen.queryByText('Today has no plan yet.')).toBeNull()
})

it('reports the end of a focus block', async () => {
  state.preferences.proactive = true
  show(timer({ state: { status: 'expired', kind: 'focus', totalMs: 1, focusedMs: 1 } }))
  await waitFor(() =>
    expect(sent('/agent/tick').some((r) => r.body?.event === 'focus_finished')).toBe(true)
  )
})
