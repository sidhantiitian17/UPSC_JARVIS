import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { MultidayRecoveryCard } from './multiday-recovery-card'

vi.mock('../api/client', () => ({ api: vi.fn() }))
afterEach(() => vi.resetAllMocks())

it('uses explicit capacities including unknown and zero, then invalidates the stale preview on edit', async () => {
  const response = {
    today: '2026-12-20',
    sources: [
      {
        day: '2026-12-19',
        commitment_kind: 'generic',
        committed_study_minutes: 80,
        recorded_focus_seconds: 1200,
        verified_receipt_seconds: 0,
        recorded_gap_minutes: 60
      }
    ],
    days: [
      {
        day: '2026-12-21',
        capacity_minutes: 40,
        mock_booked_minutes: 0,
        mock_reserved_minutes: 0,
        existing_commitment_minutes: 0,
        commitment_reserved_minutes: 0,
        recorded_focus_seconds: 0,
        recovery_minutes: 40,
        unallocated_minutes: 0,
        overbooked_minutes: 0,
        status: 'ready'
      }
    ],
    unknown_source_days: 0,
    known_recorded_gap_minutes: 60,
    allocated_recovery_minutes: 40,
    unallocated_recorded_gap_minutes: 20,
    preview_only: true,
    preview_digest: 'a'.repeat(64)
  }
  vi.mocked(api).mockResolvedValue(response as never)
  const user = userEvent.setup()
  render(<MultidayRecoveryCard />)
  expect(api).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Open multi-day recovery' }))
  await user.type(screen.getByLabelText('Capacity minutes 1'), '40')
  await user.type(screen.getByLabelText('Capacity minutes 2'), '0')
  await user.click(screen.getByRole('button', { name: 'Preview multi-day recovery' }))
  await screen.findByText(/40 min optional re-study/)
  const [method, path, body] = vi.mocked(api).mock.calls[0]
  expect(method).toBe('POST')
  expect(path).toBe('/planner/multiday-recovery')
  expect(
    (body as { future_days: { capacity_minutes: number | null }[] }).future_days.map(
      (x) => x.capacity_minutes
    )
  ).toEqual([40, 0, null])
  expect(screen.getByText(/nothing is committed or credited/i)).toBeInTheDocument()
  await user.clear(screen.getByLabelText('Capacity minutes 1'))
  await waitFor(() =>
    expect(screen.queryByText(/40 min optional re-study/)).not.toBeInTheDocument()
  )
  expect(api).toHaveBeenCalledTimes(1)
})
