import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WELLBEING_DEFAULT_INTERVAL_MINUTES, type WellbeingSettings } from '@jarvis/shared'
import { WellbeingCard } from './wellbeing-card'

function mockBridge(initial: WellbeingSettings): {
  get: ReturnType<typeof vi.fn>
  save: ReturnType<typeof vi.fn>
} {
  let state: WellbeingSettings = { ...initial }
  const get = vi.fn(async () => ({ ...state }))
  const save = vi.fn(async (next: WellbeingSettings) => {
    state = { ...next }
    return { ...state }
  })
  ;(window as unknown as { jarvis?: unknown }).jarvis = { ext: { wellbeing: { get, save } } }
  return { get, save }
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('WellbeingCard (M12.10)', () => {
  it('loads default off state from main process without localStorage', async () => {
    const bridge = mockBridge({
      enabled: false,
      intervalMinutes: WELLBEING_DEFAULT_INTERVAL_MINUTES
    })
    render(<WellbeingCard />)
    await waitFor(() => expect(bridge.get).toHaveBeenCalledTimes(1))
    const toggle = screen.getByLabelText('Enable wellbeing reminders') as HTMLInputElement
    const interval = screen.getByLabelText('Reminder interval (minutes)') as HTMLInputElement
    expect(toggle.checked).toBe(false)
    expect(Number(interval.value)).toBe(WELLBEING_DEFAULT_INTERVAL_MINUTES)
  })

  it('persists enabled state via main process and keeps it across remount (restart)', async () => {
    const bridge = mockBridge({
      enabled: false,
      intervalMinutes: WELLBEING_DEFAULT_INTERVAL_MINUTES
    })
    const { unmount } = render(<WellbeingCard />)
    await waitFor(() => expect(bridge.get).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByLabelText('Enable wellbeing reminders'))
    fireEvent.change(screen.getByLabelText('Reminder interval (minutes)'), {
      target: { value: '30' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save wellbeing' }))
    expect(await screen.findByText('Saved.')).toBeVisible()
    expect(bridge.save).toHaveBeenCalledWith({ enabled: true, intervalMinutes: 30 })

    unmount()
    render(<WellbeingCard />)
    await waitFor(() => expect(bridge.get).toHaveBeenCalledTimes(2))
    expect((screen.getByLabelText('Enable wellbeing reminders') as HTMLInputElement).checked).toBe(
      true
    )
    expect(
      Number((screen.getByLabelText('Reminder interval (minutes)') as HTMLInputElement).value)
    ).toBe(30)
  })
})
