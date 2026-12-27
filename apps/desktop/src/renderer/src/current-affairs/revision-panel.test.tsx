import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { RevisionPanel } from './revision-panel'

const requestReader = vi.hoisted(() => vi.fn())
vi.mock('../gate/gate-host', () => ({ useGate: () => ({ requestReader }) }))
afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
  requestReader.mockClear()
})
it('keeps the same receipt, answer, exact excerpt and source page when switching EN–HI–EN', async () => {
  const ref = { source_id: 'fixture', url: 'https://example.invalid/story' }
  const prompt = {
    status: 'ready',
    receipt: 'test-receipt',
    questions: [{ stem: 'Original cloze', options: ['Original answer', 'Wrong answer'] }]
  }
  const result = {
    status: 'checked',
    items: [
      {
        correct: true,
        answer: 'Original answer',
        excerpt: 'Original exact passage',
        document_id: 7,
        document_title: 'Original source book',
        document_sha256: 'c'.repeat(64),
        page: 3,
        chunk_id: 1,
        char_start: 2,
        char_end: 25
      }
    ]
  }
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: prompt })
    .mockResolvedValueOnce({ status: 200, body: result })
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const panel = <RevisionPanel sourceId={ref.source_id} url={ref.url} />
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Practice from linked passages' }))
  fireEvent.click(await screen.findByRole('radio', { name: 'Original answer' }))
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('heading', { name: 'स्थानीय अंशों की पुनरावृत्ति' })).toBeVisible()
  expect(screen.getByRole('radio', { name: 'Original answer' })).toBeChecked()
  expect(api).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ method: 'POST', path: '/current-affairs/revision', body: ref })
  )
  fireEvent.click(screen.getByRole('button', { name: 'स्रोत के उत्तर जाँचें' }))
  expect(await screen.findByText('Original exact passage')).toBeVisible()
  expect(screen.getByText('स्रोत से मेल खाता है: Original answer')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith(
    expect.objectContaining({
      method: 'POST',
      path: '/current-affairs/revision/check',
      body: { ...ref, receipt: prompt.receipt, choices: [0] }
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'स्रोत का पृष्ठ 3 खोलें' }))
  expect(requestReader).toHaveBeenCalledExactlyOnceWith({ documentId: 7, page: 3 })
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByText('Matches the source: Original answer')).toBeVisible()
  expect(screen.getByText('Original exact passage')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})
