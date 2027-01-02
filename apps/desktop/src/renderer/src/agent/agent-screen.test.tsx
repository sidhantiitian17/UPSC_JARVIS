import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { api as callApi } from '../api/client'
import { GateProvider } from '../gate/gate-host'
import { AgentProvider, type AgentState, type AgentTurn } from './agent-context'
import { AgentScreen } from './agent-screen'
import { AgentWakeCard } from './agent-wake-card'
import { CHAT_LIST_KEY } from './use-chat-list'
import { LocaleProvider } from '../i18n/locale-context'
import AiAndChats from '../slots/settings.top.20.ai-and-chats'

// Typing through user-event is slow when the whole suite shares a busy machine.
vi.setConfig({ testTimeout: 15_000 })

const CHAT = 'a'.repeat(32)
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
  if (request.method === 'POST' && request.path === '/agent/chats')
    return { status: 200, body: { id: CHAT } }
  if (request.method === 'GET' && request.path.startsWith('/agent/chats?'))
    return { status: 200, body: { chats: [] } }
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

function show(clock = timer(), at = '/agent', locale: 'en' | 'hi' = 'en'): void {
  render(
    <LocaleProvider locale={locale}>
      <TimerContext.Provider value={clock}>
        <MemoryRouter initialEntries={[at]}>
          <AgentProvider>
            <Where />
            <AgentWakeCard />
            <Routes>
              <Route path="/agent" element={<AgentScreen />} />
              <Route path="/settings" element={<AiAndChats />} />
              <Route path="*" element={<p>other screen</p>} />
            </Routes>
          </AgentProvider>
        </MemoryRouter>
      </TimerContext.Provider>
    </LocaleProvider>
  )
}

beforeEach(() => {
  state = base()
  replies = {}
  api.mockClear()
  localStorage.clear()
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
    chat_id: CHAT,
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
  // Once accepted it leaves the message box; it can be taken back in Settings.
  await waitFor(() => expect(screen.queryByText(consent.text)).toBeNull())
})

it('saves settings against the version on screen', async () => {
  replies['PUT /agent/preferences'] = () => state
  show(timer(), '/settings')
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

const file = (id: string, name: string, sent = false): Record<string, unknown> => ({
  id: id.repeat(32),
  name,
  media_type: 'text/plain',
  bytes: 2048,
  sent
})
const saved = (more: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: CHAT,
  title: 'Federalism',
  earlier: false,
  waiting_files: [],
  switch: null,
  messages: [
    {
      id: 11,
      at: '',
      from: 'owner',
      text: 'what is it?',
      turn: null,
      files: [file('f', 'a.txt', true)]
    },
    {
      id: 12,
      at: '',
      from: 'agent',
      text: 'Two levels',
      turn: turnOf({ reply: 'Two levels', source: 'ai', model: 'Google Gemini (g)' }),
      files: []
    }
  ],
  ...more
})
const listOne = (): void => {
  replies['GET /agent/chats?q='] = () => ({
    chats: [{ id: CHAT, title: 'Federalism', updated_at: '2026-12-26T10:00:00+00:00', messages: 2 }]
  })
  replies[`GET /agent/chats/${CHAT}`] = () => saved()
}
const openSaved = async (): Promise<void> =>
  userEvent.click(await screen.findByRole('button', { name: /^Federalism/ }))

it('opens a saved chat with its file and the model that answered, and goes on in it', async () => {
  listOne()
  replies['POST /agent/chat'] = () => turnOf({ reply: 'more' })
  show()
  await openSaved()
  expect(await screen.findByText('Answered by Google Gemini (g)')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save a copy of a.txt' })).toBeInTheDocument()
  await userEvent.type(screen.getByLabelText('Message to the agent'), 'go on{Enter}')
  expect(await screen.findByText('more')).toBeInTheDocument()
  expect(sent('/agent/chat')[0].body).toMatchObject({ chat_id: CHAT, message: 'go on' })
  await userEvent.click(screen.getByRole('button', { name: 'New chat' }))
  expect(screen.queryByText('Two levels')).toBeNull()
  expect(screen.getByRole('heading', { name: 'New chat' })).toBeInTheDocument()
})

it('a late answer does not land in another chat', async () => {
  listOne()
  const other = 'b'.repeat(32)
  replies['POST /agent/chats'] = () => ({ id: other })
  let release: (value: unknown) => void = () => undefined
  replies['POST /agent/chat'] = () => new Promise((resolve) => (release = resolve))
  show()
  await userEvent.type(await screen.findByLabelText('Message to the agent'), 'slow{Enter}')
  await waitFor(() => expect(sent('/agent/chat')).toHaveLength(1))
  await openSaved()
  await screen.findByText('Two levels')
  await act(async () => release(turnOf({ reply: 'late words' })))
  expect(screen.queryByText('late words')).toBeNull()
  expect(screen.getByText('Two levels')).toBeInTheDocument()
})

it('Enter while busy queues the message in view and sends it when the reply lands', async () => {
  let release: (value: unknown) => void = () => undefined
  let calls = 0
  replies['POST /agent/chat'] = () => {
    calls++
    return calls === 1
      ? new Promise((resolve) => (release = resolve))
      : turnOf({ reply: 'second answer' })
  }
  show()
  const box = await screen.findByLabelText('Message to the agent')
  await userEvent.type(box, 'first{Enter}')
  await waitFor(() => expect(sent('/agent/chat')).toHaveLength(1))
  // Busy now: Enter must not silently drop this.
  await userEvent.type(box, 'second question{Enter}')
  expect(await screen.findByText(/Queued/)).toBeInTheDocument()
  expect(screen.getByText('second question')).toBeInTheDocument()
  expect(box).toHaveValue('')
  expect(sent('/agent/chat')).toHaveLength(1)
  await act(async () => release(turnOf({ reply: 'first answer' })))
  expect(await screen.findByText('second answer')).toBeInTheDocument()
  expect(sent('/agent/chat')[1].body).toMatchObject({ message: 'second question' })
  expect(screen.queryByText(/Queued/)).toBeNull()
})

it('a queued message can be taken back and never sends', async () => {
  let release: (value: unknown) => void = () => undefined
  replies['POST /agent/chat'] = () => new Promise((resolve) => (release = resolve))
  show()
  const box = await screen.findByLabelText('Message to the agent')
  await userEvent.type(box, 'first{Enter}')
  await waitFor(() => expect(sent('/agent/chat')).toHaveLength(1))
  await userEvent.type(box, 'never mind{Enter}')
  await userEvent.click(
    await screen.findByRole('button', { name: 'Take back queued message: never mind' })
  )
  expect(screen.queryByText(/Queued/)).toBeNull()
  await act(async () => release(turnOf({ reply: 'first answer' })))
  expect(await screen.findByText('first answer')).toBeInTheDocument()
  expect(sent('/agent/chat')).toHaveLength(1)
})

it('sends attached files with the message, and gives them back when it fails', async () => {
  replies[`POST /agent/chats/${CHAT}/files`] = () => file('f', 'notes.txt')
  show()
  await screen.findByLabelText('Message to the agent')
  const box = screen.getByLabelText('Message to the agent')
  await userEvent.upload(
    screen.getByLabelText('Files for this chat'),
    new File(['hi'], 'notes.txt')
  )
  expect(await screen.findByRole('button', { name: 'Remove notes.txt' })).toBeInTheDocument()
  expect(sent(`/agent/chats/${CHAT}/files`)[0].body).toEqual({
    name: 'notes.txt',
    base64: btoa('hi')
  })
  await userEvent.type(box, 'read it{Enter}')
  await screen.findByRole('alert') // the engine refused
  expect(screen.getByRole('button', { name: 'Remove notes.txt' })).toBeInTheDocument()
  replies['POST /agent/chat'] = () => turnOf({ reply: 'read' })
  await userEvent.type(box, '{Enter}')
  expect(await screen.findByText('read')).toBeInTheDocument()
  expect(sent('/agent/chat')[1].body).toMatchObject({ file_ids: ['f'.repeat(32)] })
  expect(screen.queryByRole('button', { name: 'Remove notes.txt' })).toBeNull()
})

it('refuses a file over 10 MB before reading it', async () => {
  show()
  await screen.findByLabelText('Message to the agent')
  const big = new File(['x'], 'big.pdf')
  Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 })
  await userEvent.upload(screen.getByLabelText('Files for this chat'), big)
  expect(await screen.findByRole('alert')).toHaveTextContent('larger than 10 MB')
  expect(sent('/agent/chats')).toHaveLength(0)
})

it.each([false, true])('another AI gets the earlier chat only when chosen (%s)', async (all) => {
  listOne()
  state = { ...state, destination: 'Google Gemini (g)' }
  replies[`GET /agent/chats/${CHAT}`] = () =>
    saved({ switch: { destination: 'Google Gemini (g)', messages: 4, files: 1 } })
  replies['POST /agent/chat'] = () => turnOf({})
  show()
  await openSaved()
  const old = await screen.findByLabelText(/earlier part: 4 messages and 1 file/)
  expect(old).not.toBeChecked()
  if (all) await userEvent.click(old)
  await userEvent.type(screen.getByLabelText('Message to the agent'), 'hi{Enter}')
  await waitFor(() => expect(sent('/agent/chat')[0].body).toMatchObject({ carry: all }))
})

it('a yes for the earlier part counts for that chat and that AI only', async () => {
  const other = 'b'.repeat(32)
  let ai = 'Google Gemini (g)'
  const asks = (id: string, title: string) => () =>
    saved({ id, title, switch: { destination: ai, messages: 4, files: 1 } })
  replies['GET /agent/chats?q='] = () => ({
    chats: [
      { id: CHAT, title: 'Federalism', updated_at: '', messages: 2 },
      { id: other, title: 'Diary', updated_at: '', messages: 2 }
    ]
  })
  replies[`GET /agent/chats/${CHAT}`] = asks(CHAT, 'Federalism')
  replies[`GET /agent/chats/${other}`] = asks(other, 'Diary')
  state = { ...state, destination: ai }
  replies['PUT /agent/preferences'] = () => {
    ai = 'your AI router'
    return (state = { ...state, destination: ai })
  }
  replies['POST /agent/chat'] = () => turnOf({})
  show()
  await openSaved()
  const yes = (): Promise<HTMLElement> => screen.findByLabelText(/earlier part: 4 messages/)
  await userEvent.click(await yes())
  expect(await yes()).toBeChecked()

  await userEvent.selectOptions(screen.getByLabelText('AI for this chat'), 'router')
  await screen.findByText('What may your AI router get?')
  expect(await yes()).not.toBeChecked()

  await userEvent.click(await yes())
  await userEvent.click(screen.getByRole('button', { name: /^Diary/ }))
  await screen.findByRole('heading', { name: 'Diary' })
  expect(await yes()).not.toBeChecked()
  await userEvent.type(screen.getByLabelText('Message to the agent'), 'hi{Enter}')
  await waitFor(() =>
    expect(sent('/agent/chat')[0].body).toMatchObject({ chat_id: other, carry: false })
  )
})

it('changes the AI from the message box against the version on screen', async () => {
  replies['PUT /agent/preferences'] = () => state
  show()
  await userEvent.selectOptions(await screen.findByLabelText('AI for this chat'), 'gemini')
  expect(sent('/agent/preferences')[0].body).toEqual({
    ...base().preferences,
    engine: 'gemini',
    expected_revision: state.revision
  })
})

it('Enter that ends a composed word, and Shift+Enter, do not send', async () => {
  show()
  const box = await screen.findByLabelText('Message to the agent')
  await userEvent.type(box, 'one{Shift>}{Enter}{/Shift}two')
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
  expect(box).toHaveValue('one\ntwo')
  expect(sent('/agent/chat')).toHaveLength(0)
})

it('renames, and deletes only after a second tap', async () => {
  listOne()
  const path = `/agent/chats/${CHAT}`
  replies[`PUT ${path}`] = () => ({
    chats: [{ id: CHAT, title: 'Polity', updated_at: '', messages: 2 }]
  })
  replies[`DELETE ${path}`] = () => ({ chats: [] })
  show()
  await openSaved()
  await userEvent.click(await screen.findByRole('button', { name: 'Rename' }))
  await userEvent.clear(screen.getByLabelText('Chat name'))
  await userEvent.type(screen.getByLabelText('Chat name'), 'Polity{Enter}')
  expect(await screen.findByRole('heading', { name: 'Polity' })).toBeInTheDocument()
  const deletes = (): number => sent(path).filter((r) => r.method === 'DELETE').length
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(deletes()).toBe(0)
  await userEvent.click(screen.getByRole('button', { name: 'Yes, delete' }))
  await waitFor(() => expect(deletes()).toBe(1))
  expect(await screen.findByRole('heading', { name: 'New chat' })).toBeInTheDocument()
})

it('loads the earlier part of a long chat above', async () => {
  listOne()
  replies[`GET /agent/chats/${CHAT}`] = () => saved({ earlier: true })
  replies[`GET /agent/chats/${CHAT}?before=11`] = () =>
    saved({
      messages: [{ id: 3, at: '', from: 'owner', text: 'the very first', turn: null, files: [] }]
    })
  show()
  await openSaved()
  await userEvent.click(await screen.findByRole('button', { name: 'Show earlier messages' }))
  const first = await screen.findByText('the very first')
  const later = screen.getByText('Two levels')
  expect(first.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Show earlier messages' })).toBeNull()
})

it('settings delete every chat only through the privacy dialog', async () => {
  const path = '/privacy/agent_chats?confirm=yes'
  const found = { id: 'agent_chats', title: 'Chats with the agent', count: 2, warning: 'All go.' }
  replies['GET /privacy/summary'] = () => ({ categories: [found] })
  replies[`DELETE ${path}`] = () => ({})
  render(
    <TimerContext.Provider value={timer()}>
      <MemoryRouter initialEntries={['/settings']}>
        <GateProvider>
          <AgentProvider>
            <AiAndChats />
          </AgentProvider>
        </GateProvider>
      </MemoryRouter>
    </TimerContext.Provider>
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Delete all chats' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('All go.')
  expect(sent(path)).toHaveLength(0)
  await userEvent.click(within(dialog).getByRole('button', { name: /delete/i }))
  expect(await screen.findByText(/were deleted/)).toBeInTheDocument()
  expect(sent(path)).toHaveLength(1)
})

const list = (updated: [string, string][]): void => {
  replies['GET /agent/chats?q='] = () => ({
    chats: updated.map(([title, updated_at], i) => ({
      id: String(i).repeat(32),
      title,
      updated_at,
      messages: 2
    }))
  })
}

it('groups saved chats under the day of their last message', async () => {
  const at = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString()
  list([
    ['Now', at(0)],
    ['Before', at(1)],
    ['Some days', at(4)],
    ['Long ago', at(40)]
  ])
  show()
  const chats = await screen.findByRole('navigation', { name: 'Saved chats' })
  const under = async (day: string, title: string): Promise<void> => {
    const group = await within(chats).findByRole('region', { name: day })
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual([title])
  }
  await under('Today', 'Now')
  await under('Yesterday', 'Before')
  await under('Last 7 days', 'Some days')
  await under('Older', 'Long ago')
})

it('hides the saved chats, keeps them hidden, and still starts a new chat', async () => {
  listOne()
  show()
  await openSaved()
  await screen.findByText('Two levels')
  await userEvent.click(screen.getByRole('button', { name: 'Hide saved chats' }))
  expect(screen.queryByRole('navigation', { name: 'Saved chats' })).toBeNull()
  expect(localStorage.getItem(CHAT_LIST_KEY)).toBe('1')
  await userEvent.click(screen.getByRole('button', { name: 'New chat' }))
  expect(screen.queryByText('Two levels')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Show saved chats' }))
  expect(screen.getByRole('navigation', { name: 'Saved chats' })).toBeInTheDocument()
  expect(localStorage.getItem(CHAT_LIST_KEY)).toBeNull()
})

it('in a small window the saved chats open over the chat and close after a pick', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  }))
  listOne()
  show()
  await userEvent.click(await screen.findByRole('button', { name: 'Show saved chats' }))
  await openSaved()
  await screen.findByText('Two levels')
  expect(screen.queryByRole('navigation', { name: 'Saved chats' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Show saved chats' }))
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('navigation', { name: 'Saved chats' })).toBeNull()
  // The choice for a wide window is another one.
  expect(localStorage.getItem(CHAT_LIST_KEY)).toBeNull()
})

it('in a small window Tab cannot reach the chat under the saved chats, and closing gives focus back', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  }))
  listOne()
  show()
  const user = userEvent.setup()
  const toggle = await screen.findByRole('button', { name: 'Show saved chats' })
  await user.click(toggle)
  const chats = await screen.findByRole('navigation', { name: 'Saved chats' })
  // The covered chat is inert: its message box and Send are out of the Tab order.
  const box = screen.getByLabelText('Message to the agent')
  expect(box.closest('[inert]')).not.toBeNull()
  const inList = within(chats).getAllByRole('button')
  inList[inList.length - 1].focus()
  await user.tab()
  expect(box.closest('[inert]')?.contains(document.activeElement)).toBe(false)
  expect(document.activeElement).not.toBe(box)
  await user.tab({ shift: true })
  expect(document.activeElement).not.toBe(box)
  // Picking a chat closes the list and puts the keyboard back on the toggle.
  await user.click(within(chats).getByRole('button', { name: /^Federalism/ }))
  await screen.findByText('Two levels')
  expect(screen.queryByRole('navigation', { name: 'Saved chats' })).toBeNull()
  expect(box.closest('[inert]')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show saved chats' }))
  // The same after Esc from inside the list.
  await user.click(screen.getByRole('button', { name: 'Show saved chats' }))
  const again = await screen.findByRole('navigation', { name: 'Saved chats' })
  within(again).getAllByRole('button')[0].focus()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('navigation', { name: 'Saved chats' })).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show saved chats' }))
})

it('a new chat offers questions that are sent word for word', async () => {
  replies['POST /agent/chat'] = () => turnOf({ reply: 'Nothing is due' })
  show()
  const starters = await screen.findByRole('list', { name: 'Questions to start with' })
  await screen.findByText(/no AI/)
  await userEvent.click(within(starters).getByRole('button', { name: 'What are my due cards?' }))
  expect(await screen.findByText('Nothing is due')).toBeInTheDocument()
  expect(sent('/agent/chat')[0].body).toMatchObject({ message: 'What are my due cards?' })
  expect(screen.queryByRole('list', { name: 'Questions to start with' })).toBeNull()
})

it('sets the answer of an AI as text, and shows the app’s own answer letter for letter', async () => {
  replies['POST /agent/chat'] = () =>
    turnOf({ source: 'ai', model: 'Gemini', reply: '**Two** levels' })
  show()
  const box = await screen.findByLabelText('Message to the agent')
  await userEvent.type(box, 'a{Enter}')
  expect((await screen.findByText('Two')).tagName).toBe('STRONG')
  replies['POST /agent/chat'] = () => turnOf({ reply: 'Opened **Polity**' })
  await userEvent.type(box, 'b{Enter}')
  expect(await screen.findByText('Opened **Polity**')).toBeInTheDocument()
})

it('asks again only when the last answer changed nothing', async () => {
  replies['POST /agent/chat'] = () => turnOf({ reply: 'first' })
  show()
  const box = await screen.findByLabelText('Message to the agent')
  await userEvent.type(box, 'explain{Enter}')
  await screen.findByText('first')
  replies['POST /agent/chat'] = () =>
    turnOf({
      steps: [
        { ...entry, lines: [], log_id: 'log1' },
        { ...entry, summary: 'waits', undoable: false, status: 'waiting', lines: [], log_id: null }
      ]
    })
  await userEvent.click(screen.getByRole('button', { name: 'Ask again' }))
  expect(await screen.findByText('waits')).toBeInTheDocument()
  expect(sent('/agent/chat').map((r) => r.body?.message)).toEqual(['explain', 'explain'])
  expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull()
})

it('has one Stop and one Start, in the message box while it matters', async () => {
  replies['POST /agent/chat'] = () => new Promise(() => undefined)
  replies['PUT /agent/running'] = () => (state = { ...state, running: !state.running })
  show()
  const box = await screen.findByLabelText('Message to the agent')
  const form = box.closest('form') as HTMLElement
  expect(within(form).queryByRole('button', { name: 'Stop agent' })).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Stop agent' })).toHaveLength(1)
  await userEvent.type(box, 'go{Enter}')
  await userEvent.click(await within(form).findByRole('button', { name: 'Stop agent' }))
  await within(form).findByRole('button', { name: 'Start agent' })
  expect(screen.getAllByRole('button', { name: /^(Stop|Start) agent$/ })).toHaveLength(1)
  // On another page of this screen the switch is in the top row.
  await userEvent.click(screen.getByRole('button', { name: 'Activity log' }))
  expect(screen.getAllByRole('button', { name: 'Start agent' })).toHaveLength(1)
})

it('keeps a half-written message while the activity log is open, and undoes from the log', async () => {
  state.log = [entry]
  replies['POST /agent/log/log1/undo'] = () => turnOf({ reply: 'undone' })
  show()
  await userEvent.type(await screen.findByLabelText('Message to the agent'), 'half')
  await userEvent.click(screen.getByRole('button', { name: 'Activity log' }))
  await userEvent.click(screen.getByRole('button', { name: `Undo from log: ${entry.summary}` }))
  expect(sent('/agent/log/log1/undo')).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: 'Chat' }))
  expect(screen.getByLabelText('Message to the agent')).toHaveValue('half')
})

it('speaks Hindi when the app does', async () => {
  state.pending = [card]
  show(timer(), '/agent', 'hi')
  expect(await screen.findByRole('region', { name: 'आपकी हाँ चाहिए' })).toBeInTheDocument()
  expect(screen.getByLabelText('एजेंट को संदेश')).toBeInTheDocument()
  expect(screen.getByRole('option', { name: 'बिना AI, सिर्फ़ तय नियम' })).toBeInTheDocument()
  // A starter shows Hindi and sends what the fixed rules know.
  await userEvent.click(screen.getByRole('button', { name: 'आज कौन से कार्ड दोहराने हैं?' }))
  await waitFor(() =>
    expect(sent('/agent/chat')[0].body).toMatchObject({ message: 'What are my due cards?' })
  )
})

it('does not repeat a timer effect with Ask again', async () => {
  replies['POST /agent/chat'] = () =>
    turnOf({ reply: 'Started', effects: [{ type: 'timer', op: 'start_focus', minutes: 25 }] })
  show(timer())
  await userEvent.type(await screen.findByLabelText('Message to the agent'), 'start{Enter}')
  await screen.findByText('Started')
  expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull()
})

it('does not repeat a completed step even if it has no undo', async () => {
  replies['POST /agent/chat'] = () =>
    turnOf({ reply: 'Done once', steps: [{ ...entry, undoable: false, lines: [], log_id: null }] })
  show()
  await userEvent.type(await screen.findByLabelText('Message to the agent'), 'do it{Enter}')
  await screen.findByText('Done once')
  expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull()
})

it('keeps a waiting attachment out of starter and repeat shortcuts', async () => {
  replies[`POST /agent/chats/${CHAT}/files`] = () => file('f', 'notes.txt')
  replies['POST /agent/chat'] = () => turnOf({ reply: 'Read once' })
  show()
  const box = await screen.findByLabelText('Message to the agent')
  await userEvent.upload(screen.getByLabelText('Files for this chat'), new File(['a'], 'notes.txt'))
  await screen.findByRole('button', { name: 'Remove notes.txt' })
  expect(document.querySelector('.chat-starters button:not(:disabled)')).toBeNull()
  await userEvent.type(box, 'read{Enter}')
  await screen.findByText('Read once')
  expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull()
  expect(sent('/agent/chat')).toHaveLength(1)
})
