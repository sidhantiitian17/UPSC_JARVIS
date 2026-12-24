import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, Link } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StartRitual } from './start-ritual'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { IDLE, start } from '../timer/timer-machine'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function desk(): void {
  render(
    <MemoryRouter initialEntries={['/today']}>
      <Routes>
        <Route
          path="/today"
          element={
            <>
              <StartRitual />
              <Link to="/other">Other page</Link>
            </>
          }
        />
        <Route path="/study" element={<h1>Study workspace</h1>} />
        <Route path="/other" element={<Link to="/today">Back to Today</Link>} />
      </Routes>
    </MemoryRouter>
  )
}

it('starts only by choice, finishes without navigating, and requires explicit Study action', () => {
  desk()
  expect(screen.queryByRole('timer')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Start 2-minute warm-up' }))
  expect(screen.getByRole('timer')).toHaveTextContent('02:00')
  act(() => {
    vi.advanceTimersByTime(119_000)
  })
  expect(screen.getByRole('timer')).toHaveTextContent('00:01')
  act(() => {
    vi.advanceTimersByTime(1_000)
  })
  expect(screen.getByRole('status')).toHaveTextContent(/not counted as study/i)
  expect(screen.queryByRole('heading', { name: 'Study workspace' })).not.toBeInTheDocument()
  expect(vi.getTimerCount()).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: 'Open Study' }))
  expect(screen.getByRole('heading', { name: 'Study workspace' })).toBeVisible()
})

it('cancels and unmounts the only countdown; returning does not resume', () => {
  desk()
  fireEvent.click(screen.getByRole('button', { name: 'Start 2-minute warm-up' }))
  expect(vi.getTimerCount()).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Cancel warm-up' }))
  expect(screen.queryByRole('timer')).not.toBeInTheDocument()
  expect(vi.getTimerCount()).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: 'Start 2-minute warm-up' }))
  fireEvent.click(screen.getByRole('link', { name: 'Other page' }))
  expect(vi.getTimerCount()).toBe(0)
  fireEvent.click(screen.getByRole('link', { name: 'Back to Today' }))
  expect(screen.queryByRole('timer')).not.toBeInTheDocument()
})

it('removes a running warm-up when a real timer starts; no timer or study action is invoked', () => {
  const action = vi.fn()
  const timer: TimerApi = {
    state: IDLE,
    clock: '50:00',
    focusedSeconds: 0,
    minutes: { focus: 50, break: 10 },
    startFocus: action,
    startBreak: action,
    pause: action,
    resume: action,
    stop: action
  }
  const view = (value: TimerApi): React.JSX.Element => (
    <MemoryRouter>
      <TimerContext.Provider value={value}>
        <StartRitual />
      </TimerContext.Provider>
    </MemoryRouter>
  )
  const { rerender } = render(view(timer))
  fireEvent.click(screen.getByRole('button', { name: 'Start 2-minute warm-up' }))
  expect(vi.getTimerCount()).toBe(1)
  rerender(view({ ...timer, state: start('focus', 3_000_000, Date.now()) }))
  expect(screen.queryByRole('region', { name: 'Two-minute start ritual' })).not.toBeInTheDocument()
  expect(vi.getTimerCount()).toBe(0)
  rerender(view(timer))
  expect(screen.queryByRole('timer')).not.toBeInTheDocument()
  expect(action).not.toHaveBeenCalled()
})
