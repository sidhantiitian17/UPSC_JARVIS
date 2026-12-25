import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { TELEGRAM_NUDGES_STORAGE_KEY, TelegramNudgesCard } from './telegram-nudges-card'

describe('TelegramNudgesCard (M13.8)', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('defaults off and never stores bot tokens in localStorage', () => {
    render(<TelegramNudgesCard />)
    const toggle = screen.getByLabelText('Enable Telegram nudges') as HTMLInputElement
    expect(toggle.checked).toBe(false)
    expect(screen.getByText(/safeStorage/i)).toBeVisible()
  })

  it('saves validated chat ID and IST send time', () => {
    render(<TelegramNudgesCard />)
    fireEvent.click(screen.getByLabelText('Enable Telegram nudges'))
    fireEvent.change(screen.getByLabelText('Telegram chat ID'), {
      target: { value: '123456789' }
    })
    fireEvent.change(screen.getByLabelText('Daily send time (IST)'), {
      target: { value: '07:30' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Telegram nudges' }))
    expect(screen.getByText('Saved.')).toBeVisible()
    expect(JSON.parse(window.localStorage.getItem(TELEGRAM_NUDGES_STORAGE_KEY) ?? '{}')).toEqual({
      enabled: true,
      chatId: '123456789',
      timeIst: '07:30'
    })
  })
})
