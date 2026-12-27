import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { PyqExplorer } from './pyq-explorer'

vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))

describe('PYQ Explorer', () => {
  it('opens the exact result revision and resets facets on paper switch', async () => {
    const call = vi.mocked(api)
    call.mockReset().mockImplementation(async (_method, path) => {
      const isCsat = new URLSearchParams(path.split('?')[1]).get('paper') === 'csat'
      return isCsat
        ? { items: [], total: 0, years: [], nodes: [] }
        : {
            total: 1,
            items: [
              {
                id: 'q/7',
                revision: 'b'.repeat(64),
                paper: 'gs-paper-1',
                year: 2023,
                number: 7,
                stem: 'Local stem'
              }
            ],
            years: [2023],
            nodes: [{ id: 'topic', title: 'Ecology', kind: 'topic' }]
          }
    })
    render(
      <MemoryRouter>
        <PyqExplorer onBack={vi.fn()} />
      </MemoryRouter>
    )
    const jump = await screen.findByRole('button', { name: '1 matching question' })
    fireEvent.click(jump)
    expect(document.getElementById('pyq-explorer-matches')).toHaveFocus()
    expect(screen.getByRole('link', { name: 'Open 2023 question 7' })).toHaveAttribute(
      'href',
      `/pyq/question/q%2F7?revision=${'b'.repeat(64)}`
    )
    expect(screen.getByText('Local stem')).toBeVisible()
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2023' } })
    fireEvent.change(screen.getByLabelText('Syllabus'), { target: { value: 'topic' } })
    fireEvent.change(screen.getByLabelText('Search stems and options'), {
      target: { value: '100%' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(call).toHaveBeenLastCalledWith(
      'GET',
      '/pyq/explore?paper=gs-paper-1&limit=25&offset=0&q=100%25&year=2023&node=topic'
    )
    fireEvent.change(screen.getByLabelText('Paper'), { target: { value: 'csat' } })
    expect(screen.queryByText('Local stem')).not.toBeInTheDocument()
    expect(await screen.findByText('No imported questions match these filters.')).toBeVisible()
    expect(call).toHaveBeenLastCalledWith(
      'GET',
      '/pyq/explore?paper=csat&limit=25&offset=0&q=100%25'
    )
    expect(screen.queryByRole('option', { name: 'Ecology' })).not.toBeInTheDocument()
  })
  it('ignores a late reply from the previous paper', async () => {
    let finishGs: (value: unknown) => void = () => {}
    const pendingGs = new Promise((resolve) => {
      finishGs = resolve
    })
    vi.mocked(api)
      .mockReset()
      .mockImplementation(async (_method, path) => {
        return path.includes('paper=csat')
          ? { items: [], total: 0, years: [], nodes: [] }
          : pendingGs
      })
    render(
      <MemoryRouter>
        <PyqExplorer onBack={vi.fn()} />
      </MemoryRouter>
    )
    fireEvent.change(screen.getByLabelText('Paper'), { target: { value: 'csat' } })
    expect(await screen.findByText('No imported questions match these filters.')).toBeVisible()
    await act(async () => {
      finishGs({ total: 8, items: [], years: [2023], nodes: [] })
    })
    expect(screen.queryByRole('button', { name: '8 matching questions' })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: '2023' })).not.toBeInTheDocument()
  })

  it('locks scope while starting and ignores a late response after leaving the explorer', async () => {
    let respond: (value: unknown) => void = () => {}
    const startResponse = new Promise((resolve) => {
      respond = resolve
    })
    const call = vi.mocked(api)
    call.mockReset().mockImplementation(async (method, path) => {
      if (method === 'POST') return startResponse
      if (path.includes('mock-preview')) {
        return { eligible: 5, can_start: true, preview_id: 'a'.repeat(64), reason: null }
      }
      return { total: 0, items: [], years: [2024], nodes: [] }
    })
    const onBack = vi.fn()
    const onMockStarted = vi.fn()
    const { unmount } = render(
      <MemoryRouter>
        <PyqExplorer onBack={onBack} onMockStarted={onMockStarted} />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Build a custom mock' }))
    fireEvent.click(screen.getByRole('button', { name: 'Preview eligible questions' }))
    await screen.findByText('5 eligible for a quota of 5.')
    const start = screen.getByRole('button', { name: 'Start timed mock' })
    fireEvent.click(start)
    fireEvent.click(start)
    expect(call.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(1)
    const back = screen.getByRole('button', { name: 'Back to PYQ library' })
    expect(back).toBeDisabled()
    for (const filter of ['Paper', 'Year', 'Syllabus', 'Search stems and options']) {
      expect(screen.getByLabelText(filter)).toBeDisabled()
    }
    fireEvent.click(back)
    expect(onBack).not.toHaveBeenCalled()
    unmount()
    await act(async () => respond({ run_id: 'already-persisted' }))
    expect(onMockStarted).not.toHaveBeenCalled()
  })
})

it('switches EN-HI-EN without refetching exact results, retaining query, facets and revision link', async () => {
  const call = vi.mocked(api)
  const result = {
    total: 1,
    items: [
      {
        id: 'q/7',
        revision: 'b'.repeat(64),
        paper: 'gs-paper-1',
        year: 2023,
        number: 7,
        stem: 'Original question text.'
      }
    ],
    years: [2023],
    nodes: [{ id: 'topic', title: 'Original topic', kind: 'topic' }]
  }
  call.mockReset().mockResolvedValue(result)
  const onBack = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <MemoryRouter>
        <PyqExplorer onBack={onBack} />
      </MemoryRouter>
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await screen.findByText('Original question text.')
  fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2023' } })
  await screen.findByText('Original question text.')
  fireEvent.change(screen.getByLabelText('Syllabus'), { target: { value: 'topic' } })
  await screen.findByText('Original question text.')
  fireEvent.change(screen.getByLabelText('Search stems and options'), { target: { value: '100%' } })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  await screen.findByText('Original question text.')
  const n = call.mock.calls.length
  rerender(view('hi'))
  expect(screen.getByRole('button', { name: '1 मेल खाता प्रश्न' })).toBeVisible()
  expect(screen.getByLabelText('वर्ष')).toHaveValue('2023')
  expect(screen.getByLabelText('सिलेबस')).toHaveValue('topic')
  expect(screen.getByLabelText('प्रश्न और विकल्प खोजें')).toHaveValue('100%')
  expect(screen.getByRole('link', { name: '2023 का प्रश्न 7 खोलें' })).toHaveAttribute(
    'href',
    '/pyq/question/q%2F7?revision=' + 'b'.repeat(64)
  )
  expect(screen.getByText('Original question text.')).toBeVisible()
  expect(call).toHaveBeenCalledTimes(n)
  expect(call).toHaveBeenLastCalledWith(
    'GET',
    '/pyq/explore?paper=gs-paper-1&limit=25&offset=0&q=100%25&year=2023&node=topic'
  )
  rerender(view('en'))
  expect(screen.getByRole('link', { name: 'Open 2023 question 7' })).toBeVisible()
  expect(call).toHaveBeenCalledTimes(n)
})
