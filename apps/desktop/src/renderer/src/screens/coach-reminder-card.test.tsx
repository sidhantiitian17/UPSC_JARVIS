import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { CoachReminderCard } from './coach-reminder-card'

afterEach(() => vi.unstubAllGlobals())

it('opens off and requires an owner click and native acknowledgment for start and stop', async () => {
  let active = false
  const status = vi.fn(async () => ({ available: true, active, time: active ? '19:00' : null }))
  const start = vi.fn(async () => {
    active = true
    return true
  })
  const stop = vi.fn(async () => {
    active = false
  })
  vi.stubGlobal('jarvis', { coachReminder: { status, start, stop } })
  render(<CoachReminderCard />)
  const button = await screen.findByRole('button', { name: 'Start local reminder' })
  expect(start).not.toHaveBeenCalled()
  await userEvent.click(button)
  expect(await screen.findByText('Active · 19:00 IST')).toBeInTheDocument()
  expect(start).toHaveBeenCalledExactlyOnceWith('19:00')
  await userEvent.click(screen.getByRole('button', { name: 'Stop local reminder' }))
  await waitFor(() => expect(stop).toHaveBeenCalledTimes(1))
  expect(await screen.findByText('Off')).toBeInTheDocument()
})

it('does not offer background startup when native support is unavailable', async () => {
  const start = vi.fn()
  vi.stubGlobal('jarvis', {
    coachReminder: {
      status: async () => ({ available: false, active: false, time: null }),
      start,
      stop: vi.fn()
    }
  })
  render(<CoachReminderCard />)
  expect(await screen.findByText('Unavailable on this desktop')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Start local reminder' })).not.toBeInTheDocument()
  expect(start).not.toHaveBeenCalled()
})

it('offers separate packaged login consent and disables it on stop', async () => {
  let active = false
  const status = vi.fn(async () => ({
    available: true,
    active,
    time: active ? '19:00' : null,
    login: {
      supported: true,
      enabled: active,
      savedTime: active ? '19:00' : null,
      cleanupNeeded: false
    }
  }))
  const start = vi.fn(async () => {
    active = true
    return true
  })
  const stop = vi.fn(async () => {
    active = false
  })
  vi.stubGlobal('jarvis', { coachReminder: { status, start, stop } })
  render(<CoachReminderCard />)
  const enable = await screen.findByRole('button', {
    name: 'Start reminder and enable Windows startup'
  })
  expect(start).not.toHaveBeenCalled()
  await userEvent.click(enable)
  expect(await screen.findByText('Windows startup enabled · 19:00 IST')).toBeInTheDocument()
  expect(start).toHaveBeenCalledExactlyOnceWith('19:00', true)
  await userEvent.click(screen.getByRole('button', { name: 'Stop reminder and disable startup' }))
  expect(await screen.findByText('Off')).toBeInTheDocument()
  expect(stop).toHaveBeenCalledExactlyOnceWith()
})
