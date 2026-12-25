import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { Personal } from './personal'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('requests rules by default and offers rollback', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ active: true })
    .mockResolvedValueOnce({ directive: { by: 'rules', value: 'discuss' } })
    .mockResolvedValueOnce({ active: false })
  render(<Personal />)
  const reset = await screen.findByRole('button', { name: 'Restore defaults' })
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Discuss' } })
  fireEvent.click(screen.getByText('Check decisions'))
  expect(await screen.findByText(/discuss.*rules/)).toBeTruthy()
  expect(api).toHaveBeenCalledWith(
    'POST',
    '/review/decisions',
    expect.objectContaining({ ai: false })
  )
  fireEvent.click(reset)
  expect(await screen.findByText('Fit and apply if better')).toBeTruthy()
})
