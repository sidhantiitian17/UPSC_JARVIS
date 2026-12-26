import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StudyJourney } from './study-journey'

const client = vi.hoisted(() => ({
  api: vi.fn(),
  getCoverage: vi.fn(),
  getProgress: vi.fn()
}))
vi.mock('../api/client', () => client)

afterEach(() => vi.resetAllMocks())

it('loads only by choice, distinguishes unknown targets and gates palette and badge', async () => {
  const week = {
    week_start: '2026-12-21',
    quests: [{ key: 'checked_days', done: 3, target: 3 }],
    claimable: true,
    badge_earned: false
  }
  client.api.mockResolvedValueOnce(week).mockResolvedValueOnce({
    ...week,
    claimable: false,
    badge_earned: true
  })
  client.getCoverage.mockResolvedValue([
    { id: 'gs1', kind: 'paper', title: 'GS I', percent: 42, verified_pages: 21 },
    { id: 'essay', kind: 'paper', title: 'Essay', percent: null, verified_pages: 0 },
    { id: 'sub', kind: 'topic', title: 'Not a paper', percent: 0 }
  ])
  client.getProgress.mockResolvedValue({ level: 2 })
  render(<StudyJourney />)
  expect(client.api).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Show my journey' }))
  })
  expect(screen.getByText('42% covered · 58% remaining')).toBeInTheDocument()
  expect(screen.getByText('No target set · 0 checked page units')).toBeInTheDocument()
  expect(screen.queryByText('Not a paper')).not.toBeInTheDocument()
  expect(screen.getByRole('option', { name: 'Jade' })).not.toBeDisabled()
  expect(screen.getByRole('option', { name: 'Sunrise (level 3)' })).toBeDisabled()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Claim Verified Week badge' }))
  })
  expect(screen.getByText('Verified Week badge earned')).toBeInTheDocument()
  expect(client.api).toHaveBeenLastCalledWith('POST', '/gamification/weekly-quests/claim')
})
