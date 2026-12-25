import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TimerProvider, useTimer } from './timer-context'
import { restoreTimer, saveTimer, TIMER_KEY } from './timer-persist'
import { IDLE, pause, pausesUntil, start, tick } from './timer-machine'

const MIN = 60_000

describe('timer persistence', () => {
  beforeEach(() => localStorage.clear())

  it('restores a running block paused at the last moment the app was alive', () => {
    saveTimer(start('focus', 50 * MIN, 0), 10 * MIN)
    const s = restoreTimer()
    expect(s).toMatchObject({ status: 'paused', remainingMs: 40 * MIN, bankedMs: 10 * MIN })
  })

  it('keeps paused and expired timers, and forgets an idle one', () => {
    const paused = pause(start('break', 10 * MIN, 0), MIN, 'user')
    saveTimer(paused, 2 * MIN)
    expect(restoreTimer()).toEqual(paused)
    const expired = tick(start('focus', MIN, 0), 2 * MIN)
    saveTimer(expired, 2 * MIN)
    expect(restoreTimer()).toEqual(expired)
    saveTimer(IDLE, 3 * MIN)
    expect(localStorage.getItem(TIMER_KEY)).toBeNull()
    expect(restoreTimer()).toEqual(IDLE)
  })

  it('counts the closed time as an idle pause', () => {
    saveTimer(start('focus', 50 * MIN, 0), 10 * MIN)
    expect(pausesUntil(restoreTimer(), 70 * MIN)).toMatchObject({
      userCount: 0,
      idleCount: 1,
      idleMs: 60 * MIN
    })
  })

  it('restores a timer with damaged pause data as not recorded', () => {
    const state = { ...start('focus', 50 * MIN, 0), pauses: { userCount: 'x' } }
    localStorage.setItem(TIMER_KEY, JSON.stringify({ state, savedAt: MIN }))
    const restored = restoreTimer()
    expect(restored.status).toBe('paused')
    expect(pausesUntil(restored, 2 * MIN)).toBeUndefined()
  })

  it.each([
    'not json',
    '{"state":{"status":"running"}}',
    '{"savedAt":1}',
    // negative durations would show a negative clock and negative focused time
    '{"state":{"status":"paused","kind":"focus","totalMs":60000,"remainingMs":-5000,"bankedMs":-9000,"reason":"user"},"savedAt":1000}',
    '{"state":{"status":"expired","kind":"focus","totalMs":60000,"focusedMs":-9000},"savedAt":1000}',
    // a pause reason the machine never writes
    '{"state":{"status":"paused","kind":"focus","totalMs":60000,"remainingMs":5000,"bankedMs":0,"reason":"bogus"},"savedAt":1000}',
    // 1e999 parses to Infinity, which is not a moment the app was alive
    '{"state":{"status":"running","kind":"focus","totalMs":60000,"endsAt":60000,"segmentStart":0,"bankedMs":0},"savedAt":1e999}'
  ])('ignores damaged data %s', (raw) => {
    localStorage.setItem(TIMER_KEY, raw)
    expect(restoreTimer()).toEqual(IDLE)
  })
})

function Probe(): React.JSX.Element {
  const t = useTimer()
  return (
    <div>
      <output aria-label="clock">{t.clock}</output>
      <output aria-label="status">{t.state.status}</output>
      <button onClick={() => t.startFocus()}>start</button>
    </div>
  )
}

describe('a restart', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers({ shouldAdvanceTime: false })
  })
  afterEach(() => vi.useRealTimers())

  it('brings the unfinished block back paused and does not count the closed time', async () => {
    const first = render(
      <TimerProvider>
        <Probe />
      </TimerProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: 'start' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * MIN)
    })
    first.unmount()
    vi.setSystemTime(Date.now() + 60 * MIN)
    render(
      <TimerProvider>
        <Probe />
      </TimerProvider>
    )
    expect(screen.getByLabelText('status')).toHaveTextContent('paused')
    expect(screen.getByLabelText('clock')).toHaveTextContent(/^40:0\d$/)
  })
})
