import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LiveInterviewPanel } from './live-panel'

const gate = vi.hoisted(() => ({
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false
}))
vi.mock('../../gate/gate-host', () => ({ useGate: () => gate }))
const sound = vi.hoisted(() => ({
  mic: { stop: vi.fn() },
  player: { play: vi.fn(), drop: vi.fn(), close: vi.fn() },
  openMic: vi.fn()
}))
vi.mock('./sound', () => ({ openMic: sound.openMic, createPlayer: () => sound.player }))

const ID = 'a'.repeat(32)
const settings = {
  model: 'gemini-live-1',
  voice: 'Kore',
  language: 'follow',
  pause_ms: 1500,
  minutes: 20
}
const ready = {
  notice: ['Your voice goes to Google.', 'People may listen to it.'],
  destination: 'generativelanguage.googleapis.com',
  consent: true,
  key_set: true,
  blocked: null,
  settings,
  profile_lines: ['Kabaddi umpire'],
  unsaved: null
}
const turns = [{ question: 'Why the civil services?', answer: 'I saw the colector work.' }]

type Reply = { status: number; body: unknown }
let status: Record<string, unknown>
let news: { events: unknown[]; phase: string; ended: string | null; seconds_left: number }[]
let calls: { method: string; path: string; body?: unknown }[]
let answers: unknown[]
let away: () => void
const allowMic = vi.fn()
const release = vi.fn()

function answer(method: string, path: string): Reply {
  const ok = (body: unknown, code = 200): Reply => ({ status: code, body })
  if (path === '/interview/live') return ok(status)
  if (path === '/interview/live/settings') return ok({ ...status, consent: true, blocked: null })
  if (path === '/interview/live/start') return ok({ id: ID }, 201)
  if (path.includes('/events')) return ok(news.shift() ?? null)
  if (path.endsWith('/stop')) return ok({ id: ID, ended: 'stopped', turns })
  if (path.endsWith('/transcript')) return ok({ id: ID, ended: 'silence', turns })
  if (path.endsWith('/save')) return ok({ answer_ids: [4, 5] }, 201)
  if (path.startsWith('/interview/answers/')) return ok(answers.shift() ?? null)

  if (method === 'DELETE') return ok(null, 204)
  return ok(null, 204)
}

beforeEach(() => {
  vi.clearAllMocks()
  status = { ...ready }
  news = []
  calls = []
  answers = []
  allowMic.mockResolvedValue(true)
  release.mockResolvedValue(undefined)
  sound.openMic.mockResolvedValue(sound.mic)
  vi.stubGlobal('jarvis', {
    ext: {
      'interview-live': {
        allowMic,
        release,
        onAway: (fn: () => void) => {
          away = fn
          return vi.fn()
        }
      }
    },
    api: vi.fn(async (request: { method: string; path: string; body?: unknown }) => {
      calls.push(request)
      const found = answer(request.method, request.path)
      // Like the real long poll: with nothing new it waits.
      if (request.path.includes('/events') && found.body === null)
        await new Promise(() => undefined)
      return found
    })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = (): ReturnType<typeof render> =>
  render(
    <MemoryRouter>
      <LiveInterviewPanel />
    </MemoryRouter>
  )
const paths = (part: string): string[] =>
  calls.filter((c) => c.path.includes(part)).map((c) => `${c.method} ${c.path}`)
const micButton = (): Promise<HTMLElement> =>
  screen.findByRole('button', { name: 'Start with the microphone' })

it('shows the notice first and starts nothing without consent', async () => {
  status = { ...ready, consent: false, blocked: 'Accept the notice first. Nothing has been sent.' }
  open()
  expect(await screen.findByText('Your voice goes to Google.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Start with the microphone' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'I agree, turn on live interview' }))
  await micButton()
  expect(calls.find((c) => c.path.endsWith('/settings'))?.body).toEqual({ settings, consent: true })
  expect(paths('/start')).toEqual([])
  expect(sound.openMic).not.toHaveBeenCalled()
})

it('names the missing key and links to Settings', async () => {
  status = { ...ready, key_set: false, blocked: 'Save your own Gemini key in Settings first.' }
  open()
  expect(await screen.findByText(/Save your own Gemini key/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', '/settings')
  expect(await micButton()).toBeDisabled()
})

it('opens the microphone before the connection, and no connection when it is refused', async () => {
  sound.openMic.mockRejectedValue(new DOMException('', 'NotAllowedError'))
  open()
  fireEvent.click(await micButton())
  expect(await screen.findByRole('alert')).toHaveTextContent(/microphone/i)
  expect(paths('/start')).toEqual([])
  expect(release).toHaveBeenCalled()
})

it('talks: shows words, plays sound, drops it on an interruption and says when it listens', async () => {
  news = [
    {
      phase: 'asking',
      ended: null,
      seconds_left: 1190,
      events: [
        { seq: 1, kind: 'phase', text: 'asking', audio: '' },
        { seq: 2, kind: 'said', text: 'Why the civil services?', audio: '' },
        { seq: 3, kind: 'audio', text: '', audio: 'AAAA' }
      ]
    },
    {
      phase: 'listening',
      ended: null,
      seconds_left: 1180,
      events: [
        { seq: 4, kind: 'drop', text: '', audio: '' },
        { seq: 5, kind: 'heard', text: 'I saw the collector', audio: '' }
      ]
    }
  ]
  open()
  fireEvent.click(await micButton())
  expect(await screen.findByText('Why the civil services?')).toBeVisible()
  expect(await screen.findByText('I saw the collector')).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent(/listening/i)
  expect(sound.player.play).toHaveBeenCalledWith('AAAA')
  expect(sound.player.drop).toHaveBeenCalled()
  expect(paths('/events').slice(0, 3)).toEqual([
    `GET /interview/live/${ID}/events?after=0`,
    `GET /interview/live/${ID}/events?after=3`,
    `GET /interview/live/${ID}/events?after=5`
  ])
  expect(calls.find((c) => c.path.endsWith('/start'))?.body).toEqual({
    topics: [],
    use_profile: false,
    style: 'board'
  })
})

it('lets the owner correct the words, then saves and scores them', async () => {
  open()
  fireEvent.click(await micButton())
  fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
  const box = await screen.findByLabelText('Your answer 1')
  expect(sound.mic.stop).toHaveBeenCalled()
  expect(sound.player.close).toHaveBeenCalled()
  fireEvent.change(box, { target: { value: 'I saw the collector work.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save and score' }))
  expect(await screen.findByText(/Saved 2 answers/)).toBeVisible()
  expect(calls.find((c) => c.path.endsWith('/save'))?.body).toEqual({
    turns: [{ question: 'Why the civil services?', answer: 'I saw the collector work.' }],
    score: true
  })
})

it('shows each practice score when it arrives', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 })
  const saved = (id: number, state: string, median?: number): unknown => ({
    id,
    question: `Question ${id}?`,
    answer: 'An answer.',
    source: 'spoken',
    state,
    checks: [],
    result:
      median === undefined ? null : { score: null, facts_to_check: [], notes: [`Note ${id}.`] }
  })
  answers = [saved(4, 'running'), saved(5, 'checks'), saved(4, 'done', 60), saved(5, 'done', 40)]
  open()
  fireEvent.click(await micButton())
  fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Save and score' }))
  expect(await screen.findByText('AI is reading it now.')).toBeInTheDocument()
  expect(screen.getByText('Waiting for its turn.')).toBeInTheDocument()
  expect(await screen.findByText('Note 5.', {}, { timeout: 4000 })).toBeInTheDocument()
  expect(screen.queryByText('AI is reading it now.')).toBeNull()
  const asked = paths('/interview/answers/').length
  await act(async () => vi.advanceTimersByTime(9000))
  expect(paths('/interview/answers/').length).toBe(asked)
  vi.useRealTimers()
})

it('says why it ended by itself and still shows the words', async () => {
  news = [{ phase: 'ended', ended: 'silence', seconds_left: 0, events: [] }]
  open()
  fireEvent.click(await micButton())
  expect(await screen.findByText(/no one spoke for a minute/i)).toBeVisible()
  expect(await screen.findByLabelText('Your answer 1')).toBeVisible()
  expect(sound.mic.stop).toHaveBeenCalled()
})

it.each(['away', 'leaving'])('closes the microphone and the connection when %s', async (how) => {
  const view = open()
  fireEvent.click(await micButton())
  await screen.findByRole('button', { name: 'Stop' })
  await waitFor(() => expect(paths('/events').length).toBeGreaterThan(0))
  if (how === 'away') act(() => away())
  else view.unmount()
  await waitFor(() => expect(paths('/stop')).toEqual([`POST /interview/live/${ID}/stop`]))
  expect(sound.mic.stop).toHaveBeenCalled()
  expect(release).toHaveBeenCalled()
})

it('stops at once when the owner leaves while the microphone is still opening', async () => {
  const late = Promise.withResolvers<typeof sound.mic>()
  sound.openMic.mockReturnValue(late.promise)
  const view = open()
  fireEvent.click(await micButton())
  await waitFor(() => expect(sound.openMic).toHaveBeenCalled())
  view.unmount()
  await act(async () => late.resolve(sound.mic))
  expect(sound.mic.stop).toHaveBeenCalled()
  expect(paths('/start')).toEqual([])
})

it('offers the words of an interview that ended without being saved', async () => {
  status = { ...ready, unsaved: ID }
  open()
  fireEvent.click(await screen.findByRole('button', { name: 'Show my last interview' }))
  expect(await screen.findByLabelText('Your answer 1')).toHaveValue('I saw the colector work.')
  fireEvent.click(screen.getByRole('button', { name: 'Delete these words' }))
  await waitFor(() => expect(paths(ID)).toContain(`DELETE /interview/live/${ID}`))
  const start = await micButton()
  await waitFor(() => expect(start).toBeEnabled())
})

it('turning it off withdraws the consent', async () => {
  open()
  fireEvent.click(await screen.findByRole('button', { name: 'Turn off live interview' }))
  await waitFor(() =>
    expect(calls.find((c) => c.path.endsWith('/settings'))?.body).toEqual({
      settings,
      consent: false
    })
  )
})

it('is not there while a privacy delete runs', () => {
  gate.privacyPending = true
  open()
  expect(screen.queryByRole('region')).toBeNull()
  gate.privacyPending = false
})
