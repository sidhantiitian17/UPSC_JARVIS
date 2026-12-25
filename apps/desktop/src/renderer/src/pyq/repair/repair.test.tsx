import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnswerKeyPanel } from './answer-key-panel'
import { RepairPanel } from './repair-panel'

vi.mock('../booklet-viewer', () => ({
  default: ({ initialPage }: { initialPage: number }) => <p>Booklet at page {initialPage}</p>
}))

type Request = { method: string; path: string; body?: Record<string, unknown> }
function serve(answer: (r: Request) => unknown): Request[] {
  const calls: Request[] = []
  const handler = async (r: Request): Promise<object> => {
    calls.push(r)
    const found = answer(r)
    return found instanceof Error
      ? { status: 409, body: { detail: found.message } }
      : { status: 200, body: found }
  }
  Object.assign(window, { jarvis: { api: vi.fn(handler) } })
  return calls
}
afterEach(() => vi.restoreAllMocks())

const question = (number: number): object => ({
  id: `Q-${number}`,
  phase: 'prelims',
  year: 2025,
  paper: 'csat',
  number,
  page: 7,
  stem: '',
  options: [],
  raw_text: `${number}. raw words`,
  review_flags: [],
  status: 'failed'
})
const counts = { compare: 0, failed: 2, minor: 0 }

describe('Repair queue', () => {
  it('shows the raw text beside the booklet page, saves only after the comparison, then moves on', async () => {
    const user = userEvent.setup()
    const calls = serve(({ method, path }) => {
      if (path.endsWith('/file')) return { base64: btoa('%PDF-') }
      if (method === 'PUT') return question(1)
      if (path.includes('after=Q-1')) return { counts, question: question(2), booklet: 'cs25' }
      if (path.includes('kind=failed')) return { counts, question: question(1), booklet: 'cs25' }
      return { counts, question: null, booklet: null }
    })
    render(<RepairPanel onBack={() => undefined} />)
    expect(await screen.findByText('Nothing to repair here.')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Text not read (2)' }))
    expect(await screen.findByText('1. raw words')).toBeVisible()
    expect(screen.getByRole('checkbox')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Open saved booklet' }))
    expect(await screen.findByText('Booklet at page 7')).toBeVisible()

    const save = screen.getByRole('button', { name: 'Save and next' })
    await user.type(screen.getByLabelText('Question text'), 'Which metal ?')
    for (const letter of 'abcd')
      await user.type(screen.getByLabelText(`Option ${letter}`), `one ${letter}`)
    expect(save).toBeDisabled()
    await user.click(screen.getByRole('checkbox'))
    await user.click(save)
    expect(await screen.findByText('2. raw words')).toBeVisible()
    expect(screen.getByLabelText('Question text')).toHaveValue('')
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      stem: 'Which metal ?',
      options: ['one a', 'one b', 'one c', 'one d'],
      compared: true
    })
  })

  it('still lets the owner save a question that has no pinned booklet', async () => {
    const user = userEvent.setup()
    serve(() => ({ counts, question: question(1), booklet: null }))
    render(<RepairPanel onBack={() => undefined} />)
    expect(await screen.findByText(/no pinned booklet/)).toBeVisible()
    await user.click(screen.getByRole('checkbox'))
    expect(screen.getByRole('checkbox')).toBeChecked()
  })
})

const preview = {
  token: 'f'.repeat(64),
  year: 2025,
  paper: 'gs-paper-1',
  series: 'A',
  url: 'https://www.upsc.gov.in/key.pdf',
  sha256: 'a'.repeat(64),
  booklet_url: 'https://www.upsc.gov.in/booklet.pdf',
  matched: 1,
  already: 0,
  dropped: [9],
  skipped: [{ number: 2, reason: 'text not readable yet' }],
  samples: [
    { number: 1, page: 3, stem: 'Which metal ?', options: ['w', 'x', 'y', 'z'], answer: 'b' }
  ]
}

describe('Official answer key', () => {
  it('previews first and stores only after both confirmations', async () => {
    const user = userEvent.setup()
    const calls = serve(({ path }) =>
      path.endsWith('/preview') ? preview : path.endsWith('/apply') ? { changed: 1 } : []
    )
    render(<AnswerKeyPanel onBack={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Preview key' }))
    expect(await screen.findByText('1 skipped, text not readable yet: 2')).toBeVisible()
    expect(screen.getByText('Q1, booklet page 3: answer b')).toBeVisible()
    const store = screen.getByRole('button', { name: 'Store 1 answers' })
    const [series, order] = screen.getAllByRole('checkbox')
    await user.click(series)
    expect(store).toBeDisabled()
    await user.click(order)
    await user.click(store)
    expect(await screen.findByText(/^1 answers stored/)).toBeVisible()
    expect(calls.find((c) => c.path.endsWith('/apply'))?.body).toEqual({
      year: 2025,
      paper: 'gs-paper-1',
      series: 'A',
      token: preview.token,
      series_ok: true,
      order_ok: true
    })
  })

  it('shows why a stale preview was refused', async () => {
    const user = userEvent.setup()
    serve(({ path }) =>
      path.endsWith('/preview')
        ? preview
        : path.endsWith('/apply')
          ? new Error('Preview it again.')
          : []
    )
    render(<AnswerKeyPanel onBack={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Preview key' }))
    for (const box of await screen.findAllByRole('checkbox')) await user.click(box)
    await user.click(screen.getByRole('button', { name: 'Store 1 answers' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Preview it again.'))
  })
})
