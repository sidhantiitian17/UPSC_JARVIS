import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DailyCoachCard } from './daily-coach-card'
import { COACH_KEY } from './daily-coach'

const metrics = { waiting: false, due: 9, allowance: 3, verified: 12 }

afterEach(() => {
  vi.useRealTimers()
  localStorage.removeItem(COACH_KEY)
})

describe('daily coach', () => {
  it('uses only its supplied dashboard counts, and remembers dismissal and stop after remount', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 26, 9))
    const first = render(<DailyCoachCard metrics={metrics} metricsDay="2026-12-26" />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(localStorage.getItem(COACH_KEY)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Enable daily brief' }))
    expect(screen.getByRole('status')).toHaveTextContent(
      '12 verified minutes today. Review up to 3'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss for today' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    first.unmount()
    const second = render(<DailyCoachCard metrics={metrics} metricsDay="2026-12-26" />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    second.unmount()
    vi.setSystemTime(new Date(2026, 11, 27, 9))
    render(<DailyCoachCard metrics={metrics} metricsDay="2026-12-27" />)
    expect(screen.getByRole('status')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Turn off daily brief' }))
    expect(localStorage.getItem(COACH_KEY)).toBeNull()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('does not invent a brief when the dashboard is unavailable', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 26, 9))
    render(<DailyCoachCard metrics={null} metricsDay={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Enable daily brief' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

it('refuses a prior-day snapshot even when the local clock permits the brief', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 27, 9))
  const view = render(<DailyCoachCard metrics={metrics} metricsDay="2026-12-26" />)
  fireEvent.click(screen.getByRole('button', { name: 'Enable daily brief' }))
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  view.rerender(<DailyCoachCard metrics={{ ...metrics, verified: 0 }} metricsDay="2026-12-27" />)
  expect(screen.getByRole('status')).toHaveTextContent('0 verified minutes')
})
