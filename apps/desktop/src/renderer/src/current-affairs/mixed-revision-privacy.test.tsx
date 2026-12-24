import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MixedRevisionPanel } from './mixed-revision-panel'

const privacy = vi.hoisted(() => ({
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false,
  requestReader: vi.fn()
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => privacy }))
const props = {
  day: '2027-01-01',
  headlines: [
    { source_id: 'test', url: 'https://example.invalid/a' },
    { source_id: 'test', url: 'https://example.invalid/b' }
  ]
}
const prompt = {
  status: 'ready',
  requested: 10,
  count: 1,
  selected_headlines: 2,
  distinct_passages: 1,
  receipt: 'a'.repeat(64),
  questions: [{ stem: 'Local question', options: ['One', 'Two', 'Three', 'Four'] }]
}
const result = {
  status: 'checked',
  items: [
    {
      answer: 'One',
      correct: true,
      excerpt: 'PRIVATE EXCERPT',
      document_id: 5,
      document_title: 'Private book',
      document_sha256: 'b'.repeat(64),
      page: 2,
      char_start: 1,
      char_end: 15,
      chunk_id: 4
    }
  ]
}
afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
  privacy.privacyRevision = 0
  privacy.privacyPending = false
  privacy.privacyUncertain = false
  privacy.requestReader.mockClear()
})
it('privacy-intent epoch hides in-flight and visible excerpts and invalidates previous reader actions', async () => {
  let complete!: (value: object) => void
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: prompt })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    .mockResolvedValueOnce({ status: 200, body: prompt })
    .mockResolvedValueOnce({ status: 200, body: result })
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const { rerender } = render(<MixedRevisionPanel {...props} />)
  fireEvent.click(
    screen.getByRole('button', { name: 'Build mixed quiz from selected local links' })
  )
  fireEvent.click(await screen.findByRole('radio', { name: 'One' }))
  fireEvent.click(screen.getByRole('button', { name: 'Check all mixed source answers' }))
  privacy.privacyPending = true
  rerender(<MixedRevisionPanel {...props} />)
  expect(
    screen.getByRole('button', { name: 'Build mixed quiz from selected local links' })
  ).toBeDisabled()
  await act(async () => complete({ status: 200, body: result }))
  expect(screen.queryByText('PRIVATE EXCERPT')).not.toBeInTheDocument()
  privacy.privacyPending = false
  privacy.privacyRevision = 1
  rerender(<MixedRevisionPanel {...props} />)
  expect(
    screen.queryByRole('button', { name: 'Check all mixed source answers' })
  ).not.toBeInTheDocument()
  fireEvent.click(
    screen.getByRole('button', { name: 'Build mixed quiz from selected local links' })
  )
  fireEvent.click(await screen.findByRole('radio', { name: 'One' }))
  fireEvent.click(screen.getByRole('button', { name: 'Check all mixed source answers' }))
  expect(await screen.findByText('PRIVATE EXCERPT')).toBeInTheDocument()
  const old = screen.getByRole('button', { name: 'Open ordinary mixed source page 2' })
  privacy.privacyUncertain = true
  rerender(<MixedRevisionPanel {...props} />)
  expect(screen.queryByText('PRIVATE EXCERPT')).not.toBeInTheDocument()
  fireEvent.click(old)
  expect(privacy.requestReader).not.toHaveBeenCalled()
  expect(
    screen.getByRole('button', { name: 'Build mixed quiz from selected local links' })
  ).toBeDisabled()
})
