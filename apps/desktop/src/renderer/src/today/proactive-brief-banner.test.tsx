import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { DATA_CHANGED } from '../api/client'
import { COACH_KEY, COACH_CHANGE } from './daily-coach'
import { BRIEF_RECEIPT } from './proactive-brief'
import { ProactiveBriefBanner } from './proactive-brief-banner'

const payload = {
  status: 200,
  body: {
    local_date: '2026-12-26',
    facts: {
      ended_sessions: 4,
      source_checked_gate_passes: 2,
      review_ratings: 8,
      scored_pyq_attempts: 3,
      mains_submissions: 1,
      plan_committed: true
    }
  }
}
const show = (): ReturnType<typeof render> =>
  render(
    <MemoryRouter>
      <ProactiveBriefBanner />
    </MemoryRouter>
  )
const configure = (): void =>
  localStorage.setItem(COACH_KEY, '{"time":"08:00","dismissedDay":null}')
const clock = (): void => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 26, 9))
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.removeItem(COACH_KEY)
  localStorage.removeItem(BRIEF_RECEIPT)
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('delivers only once, even on a later visit to another shell', async () => {
  clock()
  const api = vi.fn(async () => payload)
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  await act(async () => {
    show()
  })
  expect(api).not.toHaveBeenCalled()
  configure()
  await act(async () => {
    window.dispatchEvent(new Event(COACH_CHANGE))
  })
  expect(screen.getByRole('status')).toHaveTextContent('4 ended study sessions')
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss daily briefing' }))
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(localStorage.getItem(BRIEF_RECEIPT)).toBe('2026-12-26')
  await act(async () => {
    vi.advanceTimersByTime(60_000)
  })
  expect(api).toHaveBeenCalledTimes(1)
  await act(async () => {
    show()
  })
  expect(api).toHaveBeenCalledTimes(1)
})

it('discards in-flight snapshot when the owner turns daily briefing off', async () => {
  clock()
  configure()
  let resolve: (p: typeof payload) => void = () => undefined
  const api = vi.fn(
    () =>
      new Promise<typeof payload>((r) => {
        resolve = r
      })
  )
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  await act(async () => {
    show()
  })
  localStorage.removeItem(COACH_KEY)
  await act(async () => {
    window.dispatchEvent(new Event(COACH_CHANGE))
    resolve(payload)
  })
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(localStorage.getItem(BRIEF_RECEIPT)).toBeNull()
})

it('does not consume a visible but unfocused day and delivers on focus', async () => {
  clock()
  configure()
  vi.mocked(document.hasFocus).mockReturnValue(false)
  const api = vi.fn(async () => payload)
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  await act(async () => {
    show()
  })
  expect(api).not.toHaveBeenCalled()
  expect(localStorage.getItem(BRIEF_RECEIPT)).toBeNull()
  vi.mocked(document.hasFocus).mockReturnValue(true)
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  expect(api).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('status')).toHaveTextContent('4 ended study sessions')
})

it('does not consume the receipt if focus is lost while a read is pending', async () => {
  clock()
  configure()
  let resolve: (p: typeof payload) => void = () => undefined
  const api = vi.fn(
    () =>
      new Promise<typeof payload>((r) => {
        resolve = r
      })
  )
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  await act(async () => {
    show()
  })
  vi.mocked(document.hasFocus).mockReturnValue(false)
  await act(async () => {
    window.dispatchEvent(new Event('blur'))
    resolve(payload)
  })
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(localStorage.getItem(BRIEF_RECEIPT)).toBeNull()
})

it('follows a plan made while the briefing is on screen', async () => {
  clock()
  configure()
  let planned = false
  const api = vi.fn(async () => ({
    ...payload,
    body: { ...payload.body, facts: { ...payload.body.facts, plan_committed: planned } }
  }))
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  await act(async () => {
    show()
  })
  expect(screen.getByRole('status')).toHaveTextContent('Choose a plan')
  planned = true
  await act(async () => {
    window.dispatchEvent(new Event(DATA_CHANGED))
  })
  expect(screen.getByRole('status')).toHaveTextContent('Plan committed.')
})
