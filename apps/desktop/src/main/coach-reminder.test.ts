import { describe, expect, it, vi } from 'vitest'
import { createCoachReminder } from './coach-reminder'

function harness(available = true): {
  controller: ReturnType<typeof createCoachReminder>
  createTray: ReturnType<typeof vi.fn>
  destroyTray: ReturnType<typeof vi.fn>
  stopTimer: ReturnType<typeof vi.fn>
  notify: ReturnType<typeof vi.fn>
  at: (iso: string) => void
} {
  let now = new Date('2026-12-24T02:00:00Z') // 07:30 IST
  let tick: (() => void) | undefined
  const destroyTray = vi.fn()
  const createTray = vi.fn(() => destroyTray)
  const stopTimer = vi.fn(() => {
    tick = undefined
  })
  const notify = vi.fn()
  const controller = createCoachReminder({
    available,
    now: () => now,
    createTray,
    notify,
    startTimer: (job) => {
      tick = job
      return stopTimer
    }
  })
  return {
    controller,
    createTray,
    destroyTray,
    notify,
    stopTimer,
    at: (iso: string) => {
      now = new Date(iso)
      tick?.()
    }
  }
}

describe('session-only local coach reminder', () => {
  it('has no tray, notifications or close override by default', () => {
    const h = harness()
    expect(h.controller.status()).toEqual({ available: true, active: false, time: null })
    expect(h.controller.keepRunning()).toBe(false)
    h.at('2026-12-25T02:00:00Z')
    expect(h.notify).not.toHaveBeenCalled()
    expect(h.createTray).not.toHaveBeenCalled()
  })

  it('starts only a valid explicit schedule, delivers once per IST date, stops completely', () => {
    const h = harness()
    expect(h.controller.start('24:00')).toBe(false)
    expect(h.controller.start('7:5')).toBe(false)
    expect(h.createTray).not.toHaveBeenCalled()
    expect(h.controller.start('07:31')).toBe(true)
    expect(h.controller.keepRunning()).toBe(true)
    expect(h.controller.status()).toEqual({ available: true, active: true, time: '07:31' })
    expect(h.controller.start('08:00')).toBe(false)
    h.at('2026-12-24T02:00:59Z')
    expect(h.notify).not.toHaveBeenCalled()
    h.at('2026-12-24T02:01:00Z')
    h.at('2026-12-24T03:00:00Z')
    h.at('2026-12-24T02:00:00Z')
    h.at('2026-12-24T02:02:00Z')
    expect(h.notify).toHaveBeenCalledTimes(1)
    h.at('2026-12-25T03:00:00Z')
    expect(h.notify).toHaveBeenCalledTimes(2)
    h.controller.stop()
    h.controller.stop()
    expect(h.stopTimer).toHaveBeenCalledTimes(1)
    expect(h.destroyTray).toHaveBeenCalledTimes(1)
    expect(h.controller.keepRunning()).toBe(false)
    h.at('2026-12-26T03:00:00Z')
    expect(h.notify).toHaveBeenCalledTimes(2)
  })

  it('does not immediately trigger a missed reminder and does not backfill missed days', () => {
    const h = harness()
    expect(h.controller.start('07:00')).toBe(true)
    h.at('2026-12-24T04:00:00Z')
    expect(h.notify).not.toHaveBeenCalled()
    h.at('2026-12-27T04:00:00Z')
    expect(h.notify).toHaveBeenCalledTimes(1)
  })

  it('fails closed when tray/notification support is missing or tray creation fails', () => {
    const unavailable = harness(false)
    expect(unavailable.controller.start('07:31')).toBe(false)
    expect(unavailable.createTray).not.toHaveBeenCalled()
    expect(unavailable.controller.keepRunning()).toBe(false)
    const broken = harness()
    broken.createTray.mockImplementation(() => {
      throw new Error('native tray unavailable')
    })
    expect(broken.controller.start('07:31')).toBe(false)
    expect(broken.controller.keepRunning()).toBe(false)
    broken.at('2026-12-25T04:00:00Z')
    expect(broken.notify).not.toHaveBeenCalled()
  })
})

it('reopens a minimized window on second launch and creates only if none exists', async () => {
  const { reopenOrCreate, quitOnLastWindow } = await import('./coach-reminder')
  const create = vi.fn()
  const window = { isMinimized: () => true, restore: vi.fn(), show: vi.fn(), focus: vi.fn() }
  reopenOrCreate([window], create)
  expect(create).not.toHaveBeenCalled()
  expect(window.restore).toHaveBeenCalledTimes(1)
  expect(window.show).toHaveBeenCalledTimes(1)
  expect(window.focus).toHaveBeenCalledTimes(1)
  reopenOrCreate([], create)
  expect(create).toHaveBeenCalledTimes(1)
  expect(quitOnLastWindow('win32', false)).toBe(true)
  expect(quitOnLastWindow('win32', true)).toBe(false)
  expect(quitOnLastWindow('linux', false)).toBe(true)
  expect(quitOnLastWindow('darwin', false)).toBe(false)
})

it('does not send twice on the same IST date after manually stopping and restarting', () => {
  const h = harness()
  expect(h.controller.start('07:31')).toBe(true)
  h.at('2026-12-24T02:01:00Z')
  h.controller.stop()
  expect(h.controller.start('07:45')).toBe(true)
  h.at('2026-12-24T02:15:00Z')
  expect(h.notify).toHaveBeenCalledTimes(1)
  h.at('2026-12-25T02:15:00Z')
  expect(h.notify).toHaveBeenCalledTimes(2)
})
