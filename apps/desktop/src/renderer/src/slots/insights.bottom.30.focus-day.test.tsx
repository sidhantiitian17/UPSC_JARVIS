import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { it, expect, vi } from 'vitest'
import { api } from '../api/client'
import FocusDay from './insights.bottom.30.focus-day'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('shows a day of gaps and clears previously shown results when disabled', async () => {
  const hours = Array.from({ length: 24 }, (_, i) => ({
    study: i === 8 ? 120 : 0,
    neutral: 0,
    distraction: 0
  }))
  vi.mocked(api)
    .mockResolvedValueOnce({ enabled: true, hours })
    .mockResolvedValueOnce({ enabled: false, hours: [] })
  render(<FocusDay />)
  expect(api).not.toHaveBeenCalled()
  const show = screen.getByRole('button', { name: 'Show day' })
  await userEvent.click(show)
  expect(await screen.findByText('23:00')).toBeInTheDocument()
  expect(screen.getAllByText('60m')).toHaveLength(23)
  expect(screen.getByText('58m')).toBeInTheDocument()
  await userEvent.click(show)
  expect(await screen.findByText(/Focus Guard is off/)).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})
