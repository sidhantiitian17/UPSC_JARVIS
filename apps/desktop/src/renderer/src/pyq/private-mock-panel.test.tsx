import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PrivateMockPanel } from './private-mock-panel'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('requires permission, expires edited previews, and clears private state when closed', () => {
  const fetchCalls = vi.spyOn(globalThis, 'fetch')
  const storageWrites = vi.spyOn(Storage.prototype, 'setItem')
  const view = render(<PrivateMockPanel onBack={() => view.unmount()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Load a format example' }))
  const validate = screen.getByRole('button', { name: 'Validate and preview' })
  expect(validate).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /I wrote these questions/ }))
  fireEvent.click(validate)
  expect(screen.getByText('1 validated question')).toBeInTheDocument()
  const input = screen.getByRole('textbox', { name: /Questions as JSON/ })
  fireEvent.change(input, { target: { value: '[]' } })
  expect(screen.getByRole('button', { name: 'Start practice' })).toBeDisabled()
  fireEvent.click(validate)
  expect(screen.getByRole('alert')).toHaveTextContent('1 to 50')
  fireEvent.click(screen.getByRole('button', { name: 'Close and discard mock' }))
  render(<PrivateMockPanel onBack={vi.fn()} />)
  expect(screen.getByRole('textbox', { name: /Questions as JSON/ })).toHaveValue('')
  expect(screen.getByRole('checkbox', { name: /I wrote these questions/ })).not.toBeChecked()
  expect(fetchCalls).not.toHaveBeenCalled()
  expect(storageWrites).not.toHaveBeenCalled()
})

it('does not reveal the key during practice and ignores a late answer even before a timer tick', () => {
  vi.useFakeTimers()
  const monotonic = vi.spyOn(performance, 'now').mockReturnValue(10)
  render(<PrivateMockPanel onBack={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Load a format example' }))
  fireEvent.click(screen.getByRole('checkbox', { name: /I wrote these questions/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Validate and preview' }))
  fireEvent.change(screen.getByRole('textbox', { name: /Minutes/ }), { target: { value: '1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Start practice' }))
  expect(screen.getByRole('timer')).toHaveTextContent('1:00')
  expect(screen.queryByText(/your answer key/)).not.toBeInTheDocument()
  monotonic.mockReturnValue(60_010)
  fireEvent.click(screen.getByRole('radio', { name: 'C. Triangle' }))
  expect(screen.getByRole('status')).toHaveTextContent(
    '0.00 / 2.00 marks · 0 correct · 0 wrong · 1 skipped'
  )
})
