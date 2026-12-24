import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BreakReminders, PREFS_CHANGED } from './break-reminders'
import { LateNightNotice } from './late-night-notice'
import { TimerContext, type TimerApi } from './timer-context'
import { start } from './timer-machine'

const running = (focusedSeconds: number): TimerApi => ({
  state: start('focus', 3_000_000, 0),
  clock: '50:00',
  focusedSeconds,
  minutes: { focus: 50, break: 10 },
  startFocus: vi.fn(),
  startBreak: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn()
})

function bridge(prefs: object, sleepActive = false): { event: ReturnType<typeof vi.fn> } {
  const event = vi.fn(async () => undefined)
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    pet: { event },
    api: vi.fn(async (req: { path: string }) =>
      req.path === '/guard/breaks'
        ? { status: 200, body: prefs }
        : {
            status: 200,
            body: { sleep: { active: sleepActive }, messages: ['It is late. Sleep is good.'] }
          }
    )
  }
  return { event }
}
afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

const view = (value: TimerApi, gateOpen = false): React.JSX.Element => (
  <TimerContext.Provider value={value}>
    <BreakReminders gateOpen={gateOpen} />
  </TimerContext.Provider>
)

describe('optional reminders', () => {
  it('shows an eye reminder after 20 focused minutes and tells the pet once', async () => {
    const { event } = bridge({ eye: true, stretch: false, water: false })
    const ui = render(view(running(0)))
    ui.rerender(view(running(20 * 60)))
    expect(await screen.findByRole('status')).toHaveTextContent(/20 feet/i)
    ui.rerender(view(running(20 * 60 + 5)))
    expect(event).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss reminder' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('joins reminders due together and picks up a choice changed mid-block', async () => {
    bridge({ eye: false, stretch: false, water: false })
    const ui = render(view(running(0)))
    await act(async () => undefined)
    const { event } = bridge({ eye: true, stretch: false, water: true })
    await act(async () => {
      window.dispatchEvent(new Event(PREFS_CHANGED))
    })
    ui.rerender(view(running(60 * 60)))
    expect(await screen.findByRole('status')).toHaveTextContent(/20 feet.*water/i)
    expect(event).toHaveBeenCalledTimes(1)
  })

  it('stays quiet when off and during a gate', async () => {
    const { event } = bridge({ eye: false, stretch: false, water: false })
    const ui = render(view(running(60 * 60)))
    await act(async () => undefined)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    bridge({ eye: true, stretch: true, water: true })
    ui.unmount()
    render(view(running(60 * 60), true))
    await act(async () => undefined)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(event).not.toHaveBeenCalled()
  })
})

describe('late-night notice', () => {
  it('shows only inside the sleep window', async () => {
    bridge({}, true)
    const ui = render(<LateNightNotice />)
    expect(await screen.findByText(/it is late/i)).toBeInTheDocument()
    ui.unmount()
    bridge({}, false)
    render(<LateNightNotice />)
    await act(async () => undefined)
    expect(screen.queryByText(/it is late/i)).not.toBeInTheDocument()
  })
})
