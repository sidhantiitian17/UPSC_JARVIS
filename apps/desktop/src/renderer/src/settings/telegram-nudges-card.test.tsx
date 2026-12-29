import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  TelegramNudgeSaveIn,
  TelegramNudgeStatusDto
} from '@jarvis/shared/src/ipc-ext/telegram-nudges'
import { TelegramNudgesCard } from './telegram-nudges-card'

function mockBridge(): {
  status: ReturnType<typeof vi.fn>
  save: ReturnType<typeof vi.fn>
  setToken: ReturnType<typeof vi.fn>
  clearToken: ReturnType<typeof vi.fn>
} {
  let state: TelegramNudgeStatusDto = {
    enabled: false,
    chatId: null,
    timeIst: '08:00',
    hasToken: false
  }
  const status = vi.fn(async () => ({ ...state }))
  const save = vi.fn(async (next: TelegramNudgeSaveIn) => {
    state = { ...state, ...next }
    return { ...state }
  })
  const setToken = vi.fn(async () => {
    state = { ...state, hasToken: true }
    return { ...state }
  })
  const clearToken = vi.fn(async () => {
    state = { ...state, hasToken: false }
    return { ...state }
  })
  ;(window as unknown as { jarvis?: unknown }).jarvis = {
    ext: { 'telegram-nudges': { status, save, setToken, clearToken } }
  }
  return { status, save, setToken, clearToken }
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('TelegramNudgesCard (M13.8)', () => {
  it('defaults off and stores bot token exclusively via main-process safeStorage IPC', async () => {
    const bridge = mockBridge()
    render(<TelegramNudgesCard />)
    await waitFor(() => expect(bridge.status).toHaveBeenCalledTimes(1))
    expect((screen.getByLabelText('Enable Telegram nudges') as HTMLInputElement).checked).toBe(
      false
    )
    fireEvent.change(screen.getByLabelText(/Bot token/i), {
      target: { value: '123456:FAKE-TOKEN' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }))
    await waitFor(() => expect(bridge.setToken).toHaveBeenCalledWith('123456:FAKE-TOKEN'))
    expect(await screen.findByText(/stored in safeStorage/i)).toBeVisible()
    expect(window.localStorage.length).toBe(0)
  })

  it('persists chat ID, IST time, and enabled flag across remount (restart)', async () => {
    const bridge = mockBridge()
    const { unmount } = render(<TelegramNudgesCard />)
    await waitFor(() => expect(bridge.status).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByLabelText('Enable Telegram nudges'))
    fireEvent.change(screen.getByLabelText('Telegram chat ID'), {
      target: { value: '123456789' }
    })
    fireEvent.change(screen.getByLabelText('Daily send time (IST)'), {
      target: { value: '07:30' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Telegram nudges' }))
    expect(await screen.findByText('Saved.')).toBeVisible()
    expect(bridge.save).toHaveBeenCalledWith({
      enabled: true,
      chatId: '123456789',
      timeIst: '07:30'
    })

    unmount()
    render(<TelegramNudgesCard />)
    await waitFor(() => expect(bridge.status).toHaveBeenCalledTimes(2))
    expect((screen.getByLabelText('Enable Telegram nudges') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Telegram chat ID') as HTMLInputElement).value).toBe('123456789')
    expect((screen.getByLabelText('Daily send time (IST)') as HTMLInputElement).value).toBe('07:30')
  })
})
