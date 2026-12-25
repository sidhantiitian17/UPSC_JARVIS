import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { pause, start } from '../timer/timer-machine'
import { BookmarkPanel } from './bookmark-panel'

const timer = (kind: 'focus' | 'break'): TimerApi => ({
  state: start(kind, 60_000, 0),
  clock: '01:00',
  focusedSeconds: 0,
  minutes: { focus: 50, break: 10 },
  startFocus: vi.fn(),
  startBreak: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn()
})
const { getActiveSession } = vi.hoisted(() => ({ getActiveSession: vi.fn() }))
vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  getActiveSession
}))
afterEach(() => getActiveSession.mockReset())

it.each([
  ['focus', null, 1],
  ['break', null, 0],
  ['focus', { id: 3, document_id: 99, document_title: 'Other book', tags: [] }, 0]
] as const)('%s timer with session %o stops %i time(s)', async (kind, session, stops) => {
  getActiveSession.mockResolvedValue(session)
  const value = timer(kind)
  render(
    <TimerContext.Provider value={value}>
      <BookmarkPanel documentId={7} page={1} focusedSeconds={0} />
    </TimerContext.Provider>
  )
  await act(async () => undefined)
  expect(value.stop).toHaveBeenCalledTimes(stops)
})

it('sends the pauses of the focus block, an open one included, with the end bookmark', async () => {
  const point = { chunk_id: 11, page: 5, ordinal: 0 }
  const open = {
    id: 3,
    document_id: 7,
    document_title: 'Polity',
    status: 'running',
    start: point,
    end: null,
    tags: [],
    source_budget: []
  }
  getActiveSession.mockResolvedValue(open)
  const quality = {
    status: 'scored',
    score: 85,
    elapsed_seconds: 1000,
    focused_seconds: 900,
    pauses: { user_count: 1, user_seconds: 30, idle_count: 0, idle_seconds: 0 },
    pause_points: 5,
    untimed_seconds: 70,
    formula: '100 × focused time'
  }
  const api = vi.fn(async ({ path }: { path: string; body?: unknown }) => {
    if (path.endsWith('/chunks'))
      return { status: 200, body: [{ id: 11, page: 5, ordinal: 0, text: 'Text' }] }
    if (path === '/sessions/3/end')
      return {
        status: 200,
        body: { ...open, status: 'gate', end: point, focused_seconds: 900, quality }
      }
    return { status: 404, body: null }
  })
  vi.stubGlobal('jarvis', { api })
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now) // a slow render must not lengthen the pause
  const state = pause(start('focus', 3_000_000, now - 60_000), now - 30_000, 'user')
  render(
    <TimerContext.Provider value={{ ...timer('focus'), state }}>
      <BookmarkPanel documentId={7} page={5} focusedSeconds={900} />
    </TimerContext.Provider>
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Set end bookmark at paragraph 1' }))
  expect(await screen.findByText(/Session quality: 85\/100/)).toBeInTheDocument()
  expect(screen.getByText(/1 pause \(30 s\), 5 points off\. 1 min without/)).toBeInTheDocument()
  const sent = api.mock.calls.find(([req]) => req.path === '/sessions/3/end')?.[0].body
  expect(sent).toEqual({
    end_chunk_id: 11,
    focused_seconds: 900,
    pauses: { user_count: 1, user_seconds: 30, idle_count: 0, idle_seconds: 0 }
  })
  clock.mockRestore()
  vi.unstubAllGlobals()
})
