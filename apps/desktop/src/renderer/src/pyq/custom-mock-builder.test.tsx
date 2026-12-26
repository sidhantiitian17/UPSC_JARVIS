import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { CustomMockBuilder } from './custom-mock-builder'

vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))

describe('Custom mock builder', () => {
  it('requires a fresh successful preview and explicitly starts only its exact filtered quota', async () => {
    const call = vi.mocked(api)
    const digest = 'a'.repeat(64)
    call.mockReset().mockImplementation(async (method, path) => {
      if (method === 'POST') return { run_id: 'local' }
      const csat = path.includes('paper=csat')
      return {
        eligible: csat ? 0 : 7,
        can_start: !csat,
        preview_id: digest,
        reason: csat ? 'CSAT not eligible' : null
      }
    })
    const onStarted = vi.fn()
    const { rerender } = render(
      <CustomMockBuilder paper="gs-paper-1" year="2024" node="climate" onStarted={onStarted} />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Build a custom mock' }))
    const start = screen.getByRole('button', { name: 'Start timed mock' })
    expect(start).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Preview eligible questions' }))
    expect(await screen.findByText('7 eligible for a quota of 5.')).toBeVisible()
    expect(call).toHaveBeenLastCalledWith(
      'GET',
      '/pyq/explore/mock-preview?paper=gs-paper-1&size=5&rubric=negative_third&year=2024&node=climate'
    )
    expect(onStarted).not.toHaveBeenCalled()
    fireEvent.click(start)
    expect(call).toHaveBeenLastCalledWith('POST', '/pyq/explore/mocks', {
      paper: 'gs-paper-1',
      year: 2024,
      node: 'climate',
      size: 5,
      rubric: 'negative_third',
      preview_id: digest
    })
    rerender(<CustomMockBuilder paper="csat" year="" node="" onStarted={onStarted} />)
    expect(start).toBeDisabled()
    await screen.findByRole('button', { name: 'Hide custom mock builder' })
    // Wait for the previous start to settle before asking for another preview.
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole('button', { name: 'Preview eligible questions' }))
    expect(await screen.findByText('0 eligible for a quota of 5. CSAT not eligible')).toBeVisible()
    expect(start).toBeDisabled()
  })
})

it('preserves exact preview quota and explicit start EN-HI-EN, with no extra request', async () => {
  const call = vi.mocked(api)
  const digest = 'b'.repeat(64)
  call
    .mockReset()
    .mockResolvedValueOnce({ eligible: 13, can_start: true, preview_id: digest, reason: null })
    .mockResolvedValueOnce({ run_id: 'local' })
  const onStarted = vi.fn()
  const onStartPending = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <CustomMockBuilder
        paper="gs-paper-1"
        year="2024"
        node="fixture-topic"
        onStarted={onStarted}
        onStartPending={onStartPending}
      />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.click(screen.getByRole('button', { name: 'Build a custom mock' }))
  fireEvent.change(screen.getByLabelText('Question quota'), { target: { value: '10' } })
  fireEvent.change(screen.getByLabelText('Practice rubric'), { target: { value: 'no_penalty' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview eligible questions' }))
  expect(await screen.findByText('13 eligible for a quota of 10.')).toBeVisible()
  rerender(view('hi'))
  expect(screen.getByText('10 प्रश्नों के कोटे के लिए 13 योग्य हैं।')).toBeVisible()
  expect(screen.getByLabelText('प्रश्नों का कोटा')).toHaveValue('10')
  expect(call).toHaveBeenCalledTimes(1)
  expect(onStarted).not.toHaveBeenCalled()
  rerender(view('en'))
  expect(screen.getByRole('button', { name: 'Start timed mock' })).toBeEnabled()
  rerender(view('hi'))
  fireEvent.click(screen.getByRole('button', { name: 'समयबद्ध मॉक शुरू करें' }))
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce())
  expect(call).toHaveBeenLastCalledWith('POST', '/pyq/explore/mocks', {
    paper: 'gs-paper-1',
    year: 2024,
    node: 'fixture-topic',
    size: 10,
    rubric: 'no_penalty',
    preview_id: digest
  })
  expect(onStartPending.mock.calls).toEqual([[true], [false]])
})
