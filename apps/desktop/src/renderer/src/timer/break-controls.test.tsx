import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BreakControls } from './break-controls'
import { TimerContext, type TimerApi } from './timer-context'
import { IDLE } from './timer-machine'

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('break controls', () => {
  it('starts a break on request and saves a reminder choice', async () => {
    const api = vi.fn(async (req: { method: string; body?: unknown }) => ({
      status: 200,
      body: req.method === 'PUT' ? req.body : { eye: false, stretch: false, water: false }
    }))
    ;(window as unknown as { jarvis: unknown }).jarvis = { api }
    const timer: TimerApi = {
      state: IDLE,
      clock: '50:00',
      focusedSeconds: 0,
      minutes: { focus: 50, break: 10 },
      startFocus: vi.fn(),
      startBreak: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      stop: vi.fn()
    }
    render(
      <TimerContext.Provider value={timer}>
        <BreakControls />
      </TimerContext.Provider>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Take a 10-minute break' }))
    expect(timer.startBreak).toHaveBeenCalledTimes(1)
    const water = await screen.findByRole('checkbox', { name: 'Water' })
    await userEvent.click(water)
    expect(api).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: 'PUT', body: { eye: false, stretch: false, water: true } })
    )
    expect(water).toBeChecked()
  })
})
