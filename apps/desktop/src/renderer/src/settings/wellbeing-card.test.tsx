import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { WELLBEING_DEFAULT_INTERVAL_MINUTES } from '@jarvis/shared'
import { WELLBEING_STORAGE_KEY, WellbeingCard } from './wellbeing-card'

describe('WellbeingCard (M12.10)', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('defaults off with the default 45 minute interval', () => {
    render(<WellbeingCard />)
    const toggle = screen.getByLabelText('Enable wellbeing reminders') as HTMLInputElement
    const interval = screen.getByLabelText('Reminder interval (minutes)') as HTMLInputElement
    expect(toggle.checked).toBe(false)
    expect(Number(interval.value)).toBe(WELLBEING_DEFAULT_INTERVAL_MINUTES)
  })

  it('persists enabled state and clamped interval on save', () => {
    render(<WellbeingCard />)
    fireEvent.click(screen.getByLabelText('Enable wellbeing reminders'))
    fireEvent.change(screen.getByLabelText('Reminder interval (minutes)'), {
      target: { value: '30' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save wellbeing' }))
    expect(screen.getByText('Saved.')).toBeVisible()
    expect(JSON.parse(window.localStorage.getItem(WELLBEING_STORAGE_KEY) ?? '{}')).toEqual({
      enabled: true,
      intervalMinutes: 30
    })
  })
})
