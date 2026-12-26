import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ReviewSession } from './review-session'
import { LocaleProvider } from '../i18n/locale-context'

const card = (id: number, stem: string): object => ({
  card_id: id,
  question_id: id + 100,
  subject: 'gs2.polity',
  due: '2026-11-01T00:00:00Z',
  revision: String(id).repeat(64),
  stem,
  options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
  answered_index: null
})

const RECEIPT = 'a'.repeat(64)
type Res = { status: number; body: unknown }
function answer(req: { body?: unknown }, stem = 'First?'): Res {
  const choice = (req.body as { chosen_index: number }).chosen_index
  return {
    status: 200,
    body: {
      chosen_index: choice,
      answer_receipt: RECEIPT,
      correct: choice === 1,
      answer_index: 1,
      explanation: `Because ${stem}`,
      source_quote: `Quote for ${stem}`
    }
  }
}
function setup(queue: object[] | Res): ReturnType<typeof vi.fn> {
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }): Promise<Res> => {
    if (req.path === '/review/queue' || req.path === '/review/shutdown')
      return Array.isArray(queue) ? { status: 200, body: queue } : queue
    if (req.path.endsWith('/answer')) {
      const id = Number(req.path.split('/')[3])
      const item = Array.isArray(queue)
        ? queue.find((item) => (item as { card_id: number }).card_id === id)
        : undefined
      return answer(req, (item as { stem: string } | undefined)?.stem)
    }
    if (req.path.endsWith('/rate'))
      return { status: 200, body: { card_id: 1, due: '2026-11-05T00:00:00Z', interval_days: 3.2 } }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return api
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('ReviewSession', () => {
  it('shows the first due card with progress', async () => {
    setup([card(1, 'First?'), card(2, 'Second?')])
    render(<ReviewSession onClose={() => {}} />)
    expect(await screen.findByText('First?')).toBeInTheDocument()
    expect(screen.getByText(/card 1 of 2/i)).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(4)
  })

  it('choosing an option reveals the answer, explanation and source, then rating moves on', async () => {
    const api = setup([card(1, 'First?'), card(2, 'Second?')])
    render(<ReviewSession onClose={() => {}} />)
    await screen.findByText('First?')
    await userEvent.keyboard('3')
    const verdict = await screen.findByTestId('verdict')
    expect(verdict).toHaveTextContent(/incorrect/i)
    expect(verdict).toHaveTextContent(/beta/i)
    expect(screen.getByText(/because first\?/i)).toBeInTheDocument()
    expect(screen.getByText(/quote for first\?/i)).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/review/cards/1/answer',
      body: { chosen_index: 2, revision: '1'.repeat(64) }
    })
    const before = api.mock.calls.filter(([req]) => req.path.endsWith('/rate')).length
    await userEvent.keyboard('4') // objectively wrong cannot select Easy
    expect(api.mock.calls.filter(([req]) => req.path.endsWith('/rate'))).toHaveLength(before)
    await userEvent.keyboard('1') // rate: Again
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'POST',
        path: '/review/cards/1/rate',
        body: { rating: 1, revision: '1'.repeat(64), answer_receipt: RECEIPT }
      })
    )
    expect(await screen.findByText('Second?')).toBeInTheDocument()
    expect(screen.getByText(/card 2 of 2/i)).toBeInTheDocument()
  })

  it('opens the exact original PYQ revision only after answer reveal, without rating the card', async () => {
    const revision = 'a'.repeat(64)
    const api = setup([
      {
        ...card(1, 'Synthetic review?'),
        pyq_source: {
          question_id: 'PRE-2024-GS1-700',
          revision,
          year: 2024,
          number: 4,
          page: 3,
          paper: 'gs-paper-1',
          source_url: 'https://www.upsc.gov.in/synthetic-paper.pdf',
          source_sha256: 'b'.repeat(64)
        }
      }
    ])
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<ReviewSession onClose={() => {}} />} />
          <Route path="/pyq/question/:questionId" element={<p>Original PYQ destination</p>} />
        </Routes>
      </MemoryRouter>
    )
    await screen.findByText('Synthetic review?')
    expect(screen.queryByRole('link', { name: /open original PYQ/i })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /beta/i }))
    const link = await screen.findByRole('link', { name: /open original PYQ/i })
    expect(link).toHaveAttribute('href', `/pyq/question/PRE-2024-GS1-700?revision=${revision}`)
    expect(screen.getByText(/recorded paper.*2024.*page 3/i)).toBeInTheDocument()
    await userEvent.click(link)
    expect(await screen.findByText('Original PYQ destination')).toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringContaining('/rate') })
    )
  })

  it('offers Again, Hard, Good and Easy buttons after the reveal', async () => {
    const api = setup([card(1, 'First?')])
    render(<ReviewSession onClose={() => {}} />)
    await userEvent.click(await screen.findByRole('radio', { name: /beta/i }))
    for (const name of ['Again', 'Hard', 'Good', 'Easy']) {
      expect(
        await screen.findByRole('button', { name: new RegExp(`^${name}`, 'i') })
      ).toBeInTheDocument()
    }
    await userEvent.click(screen.getByRole('button', { name: /^good/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'POST',
        path: '/review/cards/1/rate',
        body: { rating: 3, revision: '1'.repeat(64), answer_receipt: RECEIPT }
      })
    )
  })

  it('permits one rating while the receipt is pending and ignores held keys', async () => {
    const api = setup([card(1, 'First?'), card(2, 'Second?')])
    let resolve!: (res: Res) => void
    api.mockImplementation(async (req) => {
      if (req.path === '/review/queue' || req.path === '/review/shutdown')
        return { status: 200, body: [card(1, 'First?'), card(2, 'Second?')] }
      if (req.path.endsWith('/answer')) return answer(req)
      return new Promise<Res>((done) => {
        resolve = done
      })
    })
    render(<ReviewSession onClose={() => {}} />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Beta' }))
    const good = await screen.findByRole('button', { name: /^Good/i })
    await act(async () => {
      fireEvent.click(good)
      fireEvent.click(good)
      fireEvent.keyDown(window, { key: '4', repeat: true })
    })
    expect(api.mock.calls.filter(([req]) => req.path.endsWith('/rate'))).toHaveLength(1)
    expect(good).toBeDisabled()
    await act(async () =>
      resolve({ status: 200, body: { card_id: 1, due: 'x', interval_days: 1 } })
    )
    expect(await screen.findByText('Second?')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: '4', repeat: true })
    expect(screen.queryByTestId('verdict')).not.toBeInTheDocument()
  })

  it('permits retry of a lost rating response, then requires a fresh queue on conflict', async () => {
    const api = setup([card(1, 'First?')])
    let loads = 0
    let calls = 0
    api.mockImplementation(async (req) => {
      if (req.path === '/review/queue' || req.path === '/review/shutdown') {
        loads++
        return { status: 200, body: loads === 1 ? [card(1, 'First?')] : [] }
      }
      if (req.path.endsWith('/answer')) return answer(req)
      calls++
      return calls === 1
        ? { status: 503, body: null }
        : { status: 409, body: { detail: 'This card has already been rated.' } }
    })
    render(<ReviewSession onClose={() => {}} />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Beta' }))
    await userEvent.click(await screen.findByRole('button', { name: /^Good/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/try again/i)
    await userEvent.click(await screen.findByRole('button', { name: /^Good/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/already been rated/i)
    await userEvent.click(screen.getByRole('button', { name: 'Reload review queue' }))
    expect(await screen.findByText(/nothing is due/i)).toBeInTheDocument()
    expect(
      api.mock.calls.filter(([req]) => req.path.endsWith('/rate')).map(([req]) => req.body)
    ).toEqual([
      { rating: 3, revision: '1'.repeat(64), answer_receipt: RECEIPT },
      { rating: 3, revision: '1'.repeat(64), answer_receipt: RECEIPT }
    ])
  })

  it('resumes an existing answer with its bound receipt, without silently selecting a replacement', async () => {
    const api = setup([{ ...card(1, 'First?'), answered_index: 1 }])
    render(<ReviewSession onClose={() => {}} />)
    const resume = await screen.findByRole('button', { name: 'Resume recorded answer' })
    expect(screen.getByRole('radio', { name: 'Alpha' })).toBeDisabled()
    await userEvent.click(resume)
    await screen.findByTestId('verdict')
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/review/cards/1/answer',
      body: { chosen_index: 1, revision: '1'.repeat(64), resume: true }
    })
    await userEvent.click(screen.getByRole('button', { name: /^Good/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/review/cards/1/rate',
      body: { rating: 3, revision: '1'.repeat(64), answer_receipt: RECEIPT }
    })
  })

  it('never offers a rating for an answer acknowledgment missing the bound token', async () => {
    const api = setup([card(1, 'First?')])
    api.mockImplementation(async (req) => {
      if (req.path === '/review/queue' || req.path === '/review/shutdown')
        return { status: 200, body: [card(1, 'First?')] }
      if (req.path.endsWith('/answer')) {
        const reply = answer(req)
        return { ...reply, body: { ...(reply.body as object), answer_receipt: undefined } }
      }
      return { status: 404, body: null }
    })
    render(<ReviewSession onClose={() => {}} />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Beta' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm the answer/i)
    expect(screen.queryByRole('button', { name: /^Good/i })).not.toBeInTheDocument()
    expect(api.mock.calls.filter(([req]) => req.path.endsWith('/rate'))).toHaveLength(0)
  })

  it('finishes with a summary and a close button', async () => {
    const onClose = vi.fn()
    setup([card(1, 'Only?')])
    render(<ReviewSession onClose={onClose} />)
    await screen.findByText('Only?')
    await userEvent.keyboard('2')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('3')
    expect(await screen.findByText(/1 card reviewed/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /done/i }))
    expect(onClose).toHaveBeenCalled()
  })

  it('says so when nothing is due', async () => {
    setup([])
    render(<ReviewSession onClose={() => {}} />)
    expect(await screen.findByText(/nothing is due/i)).toBeInTheDocument()
  })

  it('shows a friendly error when the queue cannot load', async () => {
    setup({ status: 500, body: null })
    render(<ReviewSession onClose={() => {}} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i)
  })
})

it('ignores background, modified, repeat, composing and editable-control keys before rating', async () => {
  const api = setup([card(1, 'First?')])
  render(
    <>
      <button>Unrelated control</button>
      <ReviewSession onClose={() => {}} />
    </>
  )
  await screen.findByText('First?')
  const review = screen.getByRole('region', { name: 'Review' })
  const outside = screen.getByRole('button', { name: 'Unrelated control' })
  outside.focus()
  await userEvent.keyboard('2')
  expect(screen.queryByTestId('verdict')).not.toBeInTheDocument()
  review.focus()
  for (const flags of [
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
    { repeat: true },
    { isComposing: true }
  ]) {
    fireEvent.keyDown(review, { key: '2', ...flags })
  }
  expect(screen.queryByTestId('verdict')).not.toBeInTheDocument()
  await userEvent.keyboard('2')
  await screen.findByTestId('verdict')
  outside.focus()
  await userEvent.keyboard('1')
  review.focus()
  for (const flags of [
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
    { repeat: true },
    { isComposing: true }
  ]) {
    fireEvent.keyDown(review, { key: '1', ...flags })
  }
  for (const tag of ['textarea', 'select', 'div']) {
    const editable = document.createElement(tag)
    if (tag === 'div') editable.setAttribute('contenteditable', 'true')
    review.appendChild(editable)
    editable.focus()
    fireEvent.keyDown(editable, { key: '1' })
    editable.remove()
  }
  expect(api.mock.calls.filter(([req]) => req.path.endsWith('/rate'))).toHaveLength(0)
  review.focus()
  await userEvent.keyboard('1')
  await waitFor(() =>
    expect(api.mock.calls.filter(([req]) => req.path.endsWith('/rate'))).toHaveLength(1)
  )
})

it('refuses even an explicitly dispatched Review shortcut while its ancestor is inert', async () => {
  const api = setup([card(1, 'First?')])
  const { rerender } = render(
    <div inert={false}>
      <ReviewSession onClose={() => {}} />
    </div>
  )
  await screen.findByText('First?')
  const review = screen.getByRole('region', { name: 'Review' })
  await userEvent.keyboard('2')
  await screen.findByTestId('verdict')
  rerender(
    <div inert>
      <ReviewSession onClose={() => {}} />
    </div>
  )
  fireEvent.keyDown(review, { key: '1' })
  expect(api.mock.calls.filter(([req]) => req.path.endsWith('/rate'))).toHaveLength(0)
})

it('Hindi review controls preserve the original question, quote and exact rating receipt', async () => {
  const api = setup([card(1, 'Original question text?')])
  render(
    <LocaleProvider locale="hi">
      <ReviewSession onClose={() => {}} />
    </LocaleProvider>
  )
  expect(await screen.findByText('Original question text?')).toBeVisible()
  expect(screen.getByRole('heading', { name: 'पुनरावृत्ति' })).toHaveAttribute('lang', 'hi')
  await userEvent.click(screen.getByRole('radio', { name: 'Beta' }))
  expect(await screen.findByText(/Quote for Original question text\?/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: /अच्छा/ }))
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/review/cards/1/rate',
      body: { rating: 3, revision: '1'.repeat(64), answer_receipt: RECEIPT }
    })
  )
  expect(await screen.findByRole('button', { name: 'पूरा हुआ' })).toBeVisible()
})

it('reviews a fixed fresh shutdown queue, then offers an explicit intention handoff', async () => {
  const api = setup([card(1, 'Fresh shutdown card?')])
  const handoff = vi.fn()
  render(<ReviewSession shutdown onClose={() => {}} onShutdownDone={handoff} />)
  await screen.findByText('Fresh shutdown card?')
  expect(screen.queryByTestId('verdict')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: 'Beta' }))
  await screen.findByTestId('verdict')
  expect(api.mock.calls.find(([req]) => req.path.endsWith('/answer'))?.[0].body).toMatchObject({
    chosen_index: 1,
    first_response_only: true
  })
  await userEvent.click(screen.getByRole('button', { name: /good/i }))
  const next = await screen.findByRole('button', { name: 'Continue to tomorrow’s intention' })
  expect(handoff).not.toHaveBeenCalled()
  await userEvent.click(next)
  expect(handoff).toHaveBeenCalledOnce()
  expect(api.mock.calls.filter(([req]) => req.method === 'GET')).toHaveLength(1)
  expect(api.mock.calls.find(([req]) => req.path.endsWith('/rate'))?.[0].body).toMatchObject({
    answer_receipt: RECEIPT,
    first_response_only: true
  })
})

it('refuses an invalid shutdown snapshot without silently refilling', async () => {
  const api = setup([card(1, 'duplicate'), card(1, 'duplicate')])
  render(<ReviewSession shutdown onClose={() => {}} />)
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByText('duplicate')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /reload/i })).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
})

it('switches shutdown recall UI without reloading or translating the card', async () => {
  const api = setup([card(1, 'Original source?')])
  const panel = <ReviewSession shutdown onClose={vi.fn()} onShutdownDone={vi.fn()} />
  const view = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  await screen.findByText('Original source?')
  const count = api.mock.calls.length
  view.rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('heading', { name: 'दिन का अंतिम रिकॉल' })).toBeInTheDocument()
  expect(screen.getByRole('radiogroup', { name: 'विकल्प' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Beta' })).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(count)
  view.rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByRole('heading', { name: 'Shutdown recall' })).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(count)
})
