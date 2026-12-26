import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type PracticeSources } from '../api/client'
import { PracticeSourcePanel } from './practice-source-panel'
import { LocaleProvider } from '../i18n/locale-context'

const mock = vi.hoisted(() => ({ find: vi.fn(), openPage: vi.fn() }))
vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  findPracticeSources: mock.find
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => ({ requestReader: mock.openPage }) }))

const response: PracticeSources = {
  attempt_id: 'receipt-1',
  question_id: 'question-1',
  saved: [],
  suggestions: [
    {
      chunk_id: 1,
      document_id: 2,
      title: 'Synthetic source',
      page: 3,
      text: 'Synthetic reading candidate.',
      char_start: 0,
      char_end: 28,
      matched_terms: ['synthetic'],
      coverage: 0.5,
      book_sha256: 'a'.repeat(64)
    }
  ]
}

async function read(): Promise<void> {
  render(<PracticeSourcePanel attemptId="receipt-1" questionId="question-1" />)
  expect(mock.find).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: /find local reading candidates/i }))
  expect(await screen.findByText('Synthetic reading candidate.')).toBeInTheDocument()
}

describe('receipt-bound reader handoff', () => {
  beforeEach(() => vi.resetAllMocks())
  it('rechecks same receipt and exact source before opening the reader', async () => {
    mock.find.mockResolvedValue(response)
    await read()
    await userEvent.click(screen.getByRole('button', { name: /recheck and open page 3/i }))
    expect(mock.find.mock.calls).toEqual([['receipt-1'], ['receipt-1']])
    expect(mock.openPage).toHaveBeenCalledWith({ documentId: 2, page: 3 })
  })
  it('does not navigate if the owner leaves during a pending recheck', async () => {
    let resolveRecheck!: (value: PracticeSources) => void
    mock.find.mockResolvedValueOnce(response).mockImplementationOnce(
      () =>
        new Promise<PracticeSources>((resolve) => {
          resolveRecheck = resolve
        })
    )
    const mounted = render(<PracticeSourcePanel attemptId="receipt-1" questionId="question-1" />)
    await userEvent.click(screen.getByRole('button', { name: /find local reading candidates/i }))
    await userEvent.click(await screen.findByRole('button', { name: /recheck and open page 3/i }))
    mounted.unmount()
    await act(async () => resolveRecheck(response))
    expect(mock.openPage).not.toHaveBeenCalled()
  })

  it.each([
    { ...response, attempt_id: 'other' },
    { ...response, question_id: 'other' },
    { ...response, suggestions: [] },
    { ...response, suggestions: [{ ...response.suggestions[0], book_sha256: 'b'.repeat(64) }] }
  ])('refuses a different receipt or candidate at open time', async (second) => {
    mock.find.mockResolvedValueOnce(response).mockResolvedValueOnce(second)
    await read()
    await userEvent.click(screen.getByRole('button', { name: /recheck and open page 3/i }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(mock.openPage).not.toHaveBeenCalled()
    expect(screen.queryByText('Synthetic reading candidate.')).not.toBeInTheDocument()
  })
})

it('switches receipt-bound candidate and refusal EN-HI-EN while preserving original source bytes and recheck', async () => {
  mock.find
    .mockReset()
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce({ ...response, suggestions: [] })
  mock.openPage.mockReset()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PracticeSourcePanel attemptId="receipt-1" questionId="question-1" />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await userEvent.click(screen.getByRole('button', { name: 'Find local reading candidates' }))
  expect(await screen.findByText('Synthetic reading candidate.')).toBeVisible()
  rerender(view('hi'))
  expect(screen.getByText('Synthetic reading candidate.')).toBeVisible()
  expect(mock.find).toHaveBeenCalledTimes(1)
  await userEvent.click(screen.getByRole('button', { name: 'फिर जाँचें और पृष्ठ 3 खोलें' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('चुना गया स्रोत बदल गया है।')
  expect(mock.find.mock.calls).toEqual([['receipt-1'], ['receipt-1']])
  expect(mock.openPage).not.toHaveBeenCalled()
  rerender(view('en'))
  expect(screen.getByRole('alert')).toHaveTextContent('The selected source candidate changed.')
})
