import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { AgentProvider, useAgent, type AgentState } from './agent-context'
import { AgentSettings } from './agent-settings'
import { AgentWakeCard } from './agent-wake-card'

// WU-P01-820 to 822: suggestions that arrive, wait for nothing, and stay within the owner's limits.
vi.setConfig({ testTimeout: 15_000 })

type Request = { method: string; path: string; body?: Record<string, unknown> }

const base = (): AgentState => ({
  preferences: {
    engine: 'off',
    share_text: false,
    proactive: true,
    autonomy: 'suggest',
    daily_cap: 30,
    plan_time: '07:00',
    evening_time: '20:30',
    daily_hours: 4,
    daily_wakes: 3,
    language: 'hinglish'
  },
  revision: '1'.repeat(32),
  running: true,
  paused_until: null,
  ai_ready: false,
  ai_problem: null,
  destination: null,
  consent: null,
  calls_today: 0,
  silenced: [],
  pending: [],
  log: [],
  own_plans: []
})
const wake = {
  reason: 'plan',
  text: 'Aaj ka plan abhi nahi bana.',
  why: 'Aaj ka plan khaali hai.',
  close: 'Abhi nahi',
  ai_text: null,
  tip: false,
  suggestions: [{ action: 'app.navigate', args: { screen: 'today' }, label: 'Khud banana hai' }],
  steps: []
}

let state: AgentState
let replies: Record<string, () => unknown>
const api = vi.fn(async (request: Request): Promise<{ status: number; body: unknown }> => {
  const reply = replies[`${request.method} ${request.path}`]
  if (reply) return { status: 200, body: await reply() }
  if (request.path === '/agent/state') return { status: 200, body: state }
  if (request.path.startsWith('/agent/wake?')) return { status: 200, body: { open: true } }
  return { status: 200, body: null }
})
const sent = (path: string): Request[] =>
  api.mock.calls.map(([request]) => request).filter((request) => request.path === path)

const timer = (clock: TimerApi['state']): TimerApi => ({
  state: clock,
  clock: '00:00',
  focusedSeconds: 0,
  minutes: { focus: 50, break: 10 },
  startFocus: vi.fn(),
  startBreak: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn()
})

function Settings(): React.JSX.Element | null {
  const agent = useAgent()
  return agent.state && <AgentSettings state={agent.state} />
}
function Ask(): React.JSX.Element {
  const { send } = useAgent()
  return <button onClick={() => void send('hello')}>Ask</button>
}

function show(clock: TimerApi['state'] = { status: 'idle' }): void {
  render(
    <TimerContext.Provider value={timer(clock)}>
      <MemoryRouter initialEntries={['/today']}>
        <AgentProvider>
          <Ask />
          <AgentWakeCard />
          <Settings />
        </AgentProvider>
      </MemoryRouter>
    </TimerContext.Provider>
  )
}

beforeEach(() => {
  state = base()
  replies = { 'POST /agent/tick': () => wake }
  api.mockClear()
  vi.stubGlobal('jarvis', { api })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('tells the engine when the block ended, even while a reply is on its way', async () => {
  vi.useFakeTimers()
  replies['POST /agent/chat'] = () => new Promise(() => undefined)
  replies['POST /agent/tick'] = () => null
  const endedAt = Date.parse('2026-12-26T10:00:00Z')
  show({ status: 'expired', kind: 'focus', totalMs: 1, focusedMs: 1, endedAt })
  await act(async () => vi.advanceTimersByTimeAsync(10))
  await act(async () => screen.getByRole('button', { name: 'Ask' }).click())
  await act(async () => vi.advanceTimersByTimeAsync(10))
  const before = sent('/agent/tick').length
  await act(async () => vi.advanceTimersByTimeAsync(60_000))
  expect(sent('/agent/tick').length).toBeGreaterThan(before)
  expect(sent('/agent/tick').at(-1)?.body?.ui).toMatchObject({
    timer: 'expired',
    timer_ended_at: '2026-12-26T10:00:00.000Z'
  })
})

it('keeps the break on screen when the app opens on a block that has just ended', async () => {
  // Two checks go out together then; the second answer must not push the break away.
  const answers = [
    { ...wake, reason: 'break:1', text: 'Break' },
    { ...wake, text: 'Plan' }
  ]
  replies['POST /agent/tick'] = () => answers.shift() ?? null
  show({ status: 'expired', kind: 'focus', totalMs: 1, focusedMs: 1, endedAt: Date.now() })
  expect(await screen.findByText('Break')).toBeInTheDocument()
  await act(async () => new Promise((done) => setTimeout(done, 50)))
  expect(screen.getByText('Break')).toBeInTheDocument()
  expect(sent('/agent/tick')).toHaveLength(1)
})

it('leaves an unanswered suggestion alone for half an hour', async () => {
  vi.useFakeTimers()
  show()
  await act(async () => vi.advanceTimersByTimeAsync(10))
  await act(async () => vi.advanceTimersByTimeAsync(10))
  expect(sent('/agent/tick')).toHaveLength(1)
  await act(async () => vi.advanceTimersByTimeAsync(29 * 60_000))
  expect(sent('/agent/tick')).toHaveLength(1)
  await act(async () => vi.advanceTimersByTimeAsync(2 * 60_000))
  expect(sent('/agent/tick').length).toBeGreaterThan(1)
})

it('shows the suggestion at once and adds the AI tip when it comes', async () => {
  replies['POST /agent/tick'] = () => ({ ...wake, tip: true })
  let give: (value: unknown) => void = () => undefined
  replies['POST /agent/wake/tip?reason=plan'] = () => new Promise((done) => (give = done))
  show()
  expect(await screen.findByText(wake.text)).toBeInTheDocument()
  expect(screen.getByText(wake.why)).toBeInTheDocument()
  expect(screen.queryByText(/AI tip/)).toBeNull()
  await act(async () => give({ text: 'Ek revision se shuru karein.' }))
  expect(await screen.findByText('AI tip: Ek revision se shuru karein.')).toBeInTheDocument()
})

it('says whether a suggestion was dismissed or used', async () => {
  const user = userEvent.setup()
  replies['POST /agent/run'] = () => ({ reply: 'ok', source: 'local', steps: [], effects: [] })
  replies['POST /agent/wake/answer'] = () => state
  show()
  await user.click(await screen.findByRole('button', { name: 'Abhi nahi' }))
  expect(screen.queryByText(wake.text)).toBeNull()
  await waitFor(() =>
    expect(sent('/agent/wake/answer').at(-1)?.body).toEqual({ reason: 'plan', used: false })
  )
})

it('counts a used suggestion as used', async () => {
  const user = userEvent.setup()
  replies['POST /agent/run'] = () => ({ reply: 'ok', source: 'local', steps: [], effects: [] })
  replies['POST /agent/wake/answer'] = () => state
  show()
  await user.click(await screen.findByRole('button', { name: 'Khud banana hai' }))
  await waitFor(() =>
    expect(sent('/agent/wake/answer').at(-1)?.body).toEqual({ reason: 'plan', used: true })
  )
})

it('swaps in another choice without counting an answer', async () => {
  const user = userEvent.setup()
  replies['POST /agent/tick'] = () => ({ ...wake, reason: 'next:first', other: 'Doosra kaam do' })
  replies['POST /agent/wake/other'] = () => ({ ...wake, reason: 'next:first', text: 'Doosra' })
  show()
  await user.click(await screen.findByRole('button', { name: 'Doosra kaam do' }))
  expect(await screen.findByText('Doosra')).toBeInTheDocument()
  expect(sent('/agent/wake/answer')).toEqual([])
})

it('shows nothing while a focus block runs', async () => {
  show({
    status: 'running',
    kind: 'focus',
    totalMs: 60_000,
    endsAt: Date.now() + 60_000,
    segmentStart: Date.now(),
    bankedMs: 0
  })
  await waitFor(() => expect(sent('/agent/tick').length).toBeGreaterThan(0))
  await act(async () => new Promise((done) => setTimeout(done, 50)))
  expect(screen.queryByText(wake.text)).toBeNull()
})

it('lets the owner change the number and language, and bring a silent kind back', async () => {
  const user = userEvent.setup()
  state.silenced = [{ kind: 'break', until: '2027-01-09T10:00:00Z' }]
  replies['PUT /agent/preferences'] = () => state
  replies['POST /agent/wake/bring-back'] = () => ({ ...state, silenced: [] })
  show()
  const daily = await screen.findByLabelText(/Most suggestions in a day/)
  await user.clear(daily)
  await user.type(daily, '5')
  await user.selectOptions(screen.getByLabelText('Language of its suggestions'), 'en')
  await user.click(screen.getByRole('button', { name: 'Save agent settings' }))
  expect(sent('/agent/preferences')[0].body).toMatchObject({ daily_wakes: 5, language: 'en' })
  const back = { name: 'Bring back: Break after a focus block' }
  await user.click(screen.getByRole('button', back))
  await waitFor(() => expect(screen.queryByRole('button', back)).toBeNull())
  expect(sent('/agent/wake/bring-back')[0].body).toEqual({ kind: 'break' })
})
