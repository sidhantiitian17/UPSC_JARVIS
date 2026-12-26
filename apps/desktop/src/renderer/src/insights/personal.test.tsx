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

it('explains why AI decisions are off and uses local rules for every result', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ active: false })
    .mockResolvedValueOnce({
      syllabus_node: { by: 'rules', value: 'unsure' },
      grounded: { by: 'rules', value: 'literal match' },
      directive: { by: 'rules', value: 'discuss' },
      trap_flag: { by: 'rules', value: 'always' },
      upsc_relevance: { by: 'rules', value: '0' }
    })
  render(<Personal />)
  expect(screen.getByText(/AI decisions are off.*independently reviewed/i)).toBeTruthy()
  expect(screen.queryByRole('checkbox', { name: /allow AI/i })).toBeNull()
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Discuss taxes' } })
  fireEvent.click(screen.getByRole('button', { name: 'Check decisions' }))
  expect(await screen.findByText('upsc relevance: 0 · rules')).toBeTruthy()
  expect(screen.getAllByRole('listitem')).toHaveLength(5)
  expect(api).toHaveBeenLastCalledWith('POST', '/review/decisions', {
    prompt: 'Discuss taxes',
    topic: '',
    quote: '',
    answer: '',
    ai: false
  })
})
