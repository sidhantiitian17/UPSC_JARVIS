import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { TimerChip } from './timer-chip'
import { TimerContext, type TimerApi } from './timer-context'
import { IDLE, start, pause, tick, type TimerState } from './timer-machine'

function api(state: TimerState, clock: string): TimerApi {
  return {
    state,
    clock,
    focusedSeconds: 0,
    minutes: { focus: 180, break: 60 },
    startFocus: vi.fn(),
    startBreak: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn()
  }
}

function mount(value: TimerApi): void {
  render(
    <MemoryRouter initialEntries={['/today']}>
      <TimerContext.Provider value={value}>
        <TimerChip />
        <Routes>
          <Route path="/today" element={<h1>Today</h1>} />
          <Route path="/study" element={<h1>Study</h1>} />
        </Routes>
      </TimerContext.Provider>
    </MemoryRouter>
  )
}

describe('a single width-independent study timer', () => {
  it('renders no timer when idle and never starts anything implicitly', () => {
    const value = api(IDLE, '180:00')
    mount(value)
    expect(screen.queryByRole('timer')).not.toBeInTheDocument()
    expect(value.startFocus).not.toHaveBeenCalled()
    expect(value.startBreak).not.toHaveBeenCalled()
  })

  it('keeps a single visible timer region with exact longest supported remaining clock and Pause control', async () => {
    const value = api(start('focus', 180 * 60_000, 0), '180:00')
    mount(value)
    const region = screen.getByRole('timer', { name: 'Focus timer, time remaining' })
    expect(region).not.toHaveClass('max-[1200px]:hidden')
    expect(screen.getAllByRole('timer')).toHaveLength(1)
    expect(region).toHaveTextContent('180:00')
    expect(within(region).getAllByRole('button')).toHaveLength(1)
    const button = within(region).getByRole('button', { name: 'Pause timer' })
    await userEvent.tab()
    expect(button).toHaveFocus()
    await userEvent.keyboard(' ')
    expect(value.pause).toHaveBeenCalledTimes(1)
    expect(value.resume).not.toHaveBeenCalled()
    expect(value.stop).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
  })

  it.each(['user', 'idle'] as const)(
    'shows truthful %s pause with only explicit Resume',
    async (reason) => {
      const value = api(pause(start('focus', 180 * 60_000, 0), 120_000, reason), '178:00')
      mount(value)
      const name =
        reason === 'idle'
          ? 'Focus timer, time remaining, paused: you were away'
          : 'Focus timer, time remaining, paused'
      const region = screen.getByRole('timer', { name })
      expect(region).toHaveTextContent('178:00')
      expect(region).toHaveTextContent('Paused')
      if (reason === 'idle')
        expect(within(region).getByText('Away', { exact: true })).toBeInTheDocument()
      expect(value.resume).not.toHaveBeenCalled()
      const button = within(region).getByRole('button', { name: 'Resume timer' })
      await userEvent.tab()
      expect(button).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      expect(value.resume).toHaveBeenCalledTimes(1)
      expect(value.pause).not.toHaveBeenCalled()
      expect(value.stop).not.toHaveBeenCalled()
    }
  )

  it('shows Break as a distinct countdown', () => {
    const value = api(start('break', 60 * 60_000, 0), '60:00')
    mount(value)
    expect(screen.getByRole('timer', { name: 'Break timer, time remaining' })).toHaveTextContent(
      '60:00'
    )
    expect(value.startFocus).not.toHaveBeenCalled()
  })

  it('expired focus gives an ordinary Study route link, without starting, ending or changing the session', async () => {
    const value = api(tick(start('focus', 5 * 60_000, 0), 5 * 60_000), '00:00')
    mount(value)
    const region = screen.getByRole('timer', { name: 'Focus timer, time is up' })
    expect(region).toHaveTextContent('Time is up')
    expect(within(region).queryByRole('button')).not.toBeInTheDocument()
    const link = within(region).getByRole('link', { name: 'Open Study after focus timer ends' })
    expect(link).toHaveAttribute('href', '/study')
    await userEvent.click(link)
    expect(screen.getByRole('heading', { name: 'Study' })).toBeInTheDocument()
    for (const action of [
      value.pause,
      value.resume,
      value.stop,
      value.startFocus,
      value.startBreak
    ]) {
      expect(action).not.toHaveBeenCalled()
    }
  })

  it('expired break is not confused with a study session and does not offer an automatic next step', () => {
    const value = api(tick(start('break', 60_000, 0), 60_000), '00:00')
    mount(value)
    const region = screen.getByRole('timer', { name: 'Break timer, break is over' })
    expect(region).toHaveTextContent('Break is over')
    expect(within(region).queryByRole('button')).not.toBeInTheDocument()
    expect(within(region).queryByRole('link')).not.toBeInTheDocument()
    expect(value.startFocus).not.toHaveBeenCalled()
  })
})
