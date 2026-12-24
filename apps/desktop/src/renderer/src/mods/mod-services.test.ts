import { afterEach, expect, it, vi } from 'vitest'
import { getPlannerStatus, getToday } from '../api/client'
import { IDLE, start } from '../timer/timer-machine'
import { modPlan, modTheme, modTimer, modToday } from './mod-services'

vi.mock('../api/client', () => ({
  getToday: vi.fn(),
  getPlannerStatus: vi.fn(),
  getProgress: vi.fn()
}))
afterEach(() => vi.resetAllMocks())

it('copies only the documented fields, so new API fields never reach a mod', async () => {
  vi.mocked(getToday).mockResolvedValue({
    verified_minutes_today: 40,
    verified_minutes_week: 90,
    due_cards: 3,
    next_block: { document_id: 77, page: 5, title: 'Polity' },
    secret_new_field: 'x'
  } as never)
  expect(await modToday()).toEqual({
    verifiedMinutesToday: 40,
    verifiedMinutesWeek: 90,
    dueCards: 3,
    nextReading: { title: 'Polity', page: 5 }
  })
  vi.mocked(getPlannerStatus).mockResolvedValue({
    catch_up_due: false,
    committed_today: null,
    yesterday: null
  })
  expect(await modPlan()).toEqual({ today: null, yesterday: null })
})

it('describes the timer without its internals', () => {
  expect(modTimer(IDLE, 0)).toEqual({ status: 'idle', kind: null, remainingSeconds: 0 })
  expect(modTimer(start('focus', 60_000, 0), 15_000)).toEqual({
    status: 'running',
    kind: 'focus',
    remainingSeconds: 45
  })
})

it('sends theme values only', () => {
  document.documentElement.style.setProperty('--app-bg', '#101010')
  document.documentElement.dataset.appTextScale = '150'
  try {
    expect(modTheme()).toMatchObject({ bg: '#101010', text: '21px', scheme: 'dark' })
  } finally {
    document.documentElement.removeAttribute('style')
    delete document.documentElement.dataset.appTextScale
  }
})
