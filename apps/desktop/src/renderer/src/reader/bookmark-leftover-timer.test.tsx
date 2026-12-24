import { act, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { start } from '../timer/timer-machine'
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
