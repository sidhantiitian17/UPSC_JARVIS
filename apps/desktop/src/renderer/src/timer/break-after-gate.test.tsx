import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { BreakAfterGate } from './break-after-gate'
import { TimerContext, type TimerApi } from './timer-context'
import { IDLE, start, type TimerState } from './timer-machine'

const timer = (state: TimerState): TimerApi => ({
  state,
  clock: '10:00',
  focusedSeconds: 0,
  minutes: { focus: 50, break: 10 },
  startFocus: vi.fn(),
  startBreak: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn()
})
const view = (value: TimerApi, revision: number, restudy = false): React.JSX.Element => (
  <TimerContext.Provider value={value}>
    <BreakAfterGate gateRevision={revision} restudy={restudy} />
  </TimerContext.Provider>
)

describe('the break after a gate', () => {
  it('starts when a gate closes, not on first mount', () => {
    const value = timer(IDLE)
    const ui = render(view(value, 0))
    expect(value.startBreak).not.toHaveBeenCalled()
    ui.rerender(view(value, 1))
    expect(value.startBreak).toHaveBeenCalledTimes(1)
  })

  it('does not interrupt a focus block or a restudy', () => {
    const busy = timer(start('focus', 1000, 0))
    const ui = render(view(busy, 0))
    ui.rerender(view(busy, 1))
    expect(busy.startBreak).not.toHaveBeenCalled()
    const value = timer(IDLE)
    const other = render(view(value, 0))
    other.rerender(view(value, 1, true))
    expect(value.startBreak).not.toHaveBeenCalled()
  })

  it('lets the owner skip a running break', async () => {
    const value = timer(start('break', 600_000, 0))
    render(view(value, 0))
    await userEvent.click(screen.getByRole('button', { name: 'Skip break' }))
    expect(value.stop).toHaveBeenCalledTimes(1)
  })
})
