import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RecoveryCard } from './recovery-card'

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

it('shows ordinary and bounded optional recovery without any commit action', async () => {
  const ordinary = {
    free_minutes: 60,
    planned_minutes: 50,
    blocks: [{ kind: 'study', subject: 'Polity', minutes: 50 }],
    catch_up: false,
    notes: []
  }
  const api = vi.fn(async () => ({
    status: 200,
    body: {
      yesterday_date: '2027-01-01',
      committed_minutes: 100,
      verified_minutes: 20,
      deficit_minutes: 80,
      allocated_recovery_minutes: 50,
      unallocated_deficit_minutes: 30,
      ordinary,
      recovery: { ...ordinary, blocks: [{ kind: 'recovery', subject: null, minutes: 50 }] }
    }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<RecoveryCard />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Remaining available minutes today'), {
    target: { value: '60' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Preview recovery options' }))
  expect(await screen.findByText(/80 min deficit/)).toBeInTheDocument()
  expect(screen.getByText(/30 min unallocated/)).toBeInTheDocument()
  expect(screen.getByText(/Ordinary plan/)).toBeInTheDocument()
  expect(screen.getByText(/Optional recovery variant/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /commit/i })).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/planner/recovery',
    body: { remaining_minutes: 60 }
  })
})
