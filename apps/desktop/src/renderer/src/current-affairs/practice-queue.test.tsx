import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PracticeQueue } from './practice-queue'

vi.mock('../gate/gate-host', () => ({ useGate: () => ({ requestReader: vi.fn() }) }))

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

it('loads only on explicit date selection, then opens one existing exercise without auto proof', async () => {
  const api = vi.fn(async () => ({
    status: 200,
    body: {
      day: '2027-01-01',
      page: 1,
      total: 1,
      limit: 50,
      has_more: false,
      items: [
        {
          source_id: 'synthetic',
          source_name: 'Fixture source',
          title: 'Saved test headline',
          url: 'https://example.invalid',
          indexed_links: 1,
          unresolved_links: 2
        }
      ]
    }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<PracticeQueue />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Practice publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Load linked practice' }))
  expect(await screen.findByText('Saved test headline')).toBeInTheDocument()
  expect(screen.getByText(/1 indexed.*2 unresolved/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Choose Saved test headline' }))
  expect(screen.getByRole('button', { name: 'Practice from linked passages' })).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({ path: '/current-affairs/practice-queue?day=2027-01-01&page=1' })
  )
})

it('discards an older date response after the owner changes date', async () => {
  let finish!: (value: object) => void
  const api = vi.fn(
    () =>
      new Promise<object>((resolve) => {
        finish = resolve
      })
  )
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<PracticeQueue />)
  fireEvent.change(screen.getByLabelText('Practice publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Load linked practice' }))
  fireEvent.change(screen.getByLabelText('Practice publication date (IST)'), {
    target: { value: '2027-01-02' }
  })
  await act(async () =>
    finish({ status: 200, body: { day: '2027-01-01', items: [], total: 1, page: 1 } })
  )
  expect(screen.queryByText(/saved headlines with passage links/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Load linked practice' })).toBeEnabled()
})
