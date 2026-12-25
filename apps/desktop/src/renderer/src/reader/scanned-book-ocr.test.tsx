import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { ScannedBookOcr } from './scanned-book-ocr'

const BOOK = { id: 5, title: 'Old Polity' }
const base = {
  document_id: 5,
  status: 'none',
  languages: null,
  page_count: 4,
  pages_done: 0,
  pages_failed: 0,
  confidence: null,
  message: null
}
const found = {
  available: true,
  path: 'C:\\T\\tesseract.exe',
  version: '5.4.0',
  languages: ['eng', 'hin'],
  source: 'standard'
}
const missing = { available: false, path: null, version: null, languages: [], source: null }

function setup(
  state: object,
  engine: object = found,
  badPages: object[] = []
): {
  posted: unknown[]
  now: { state: object; refuse?: string }
  onChanged: ReturnType<typeof vi.fn>
  pick: ReturnType<typeof vi.fn>
} {
  const now: { state: object; refuse?: string } = { state: { ...base, ...state } }
  const posted: unknown[] = []
  const pick = vi.fn(async () => 'D:\\Tools\\tesseract.exe')
  vi.stubGlobal('jarvis', {
    ext: { 'ocr-engine': { pick } },
    api: vi.fn(async ({ method, path, body }) => {
      if (path === '/library/ocr/engine') {
        if (method === 'GET') return { status: 200, body: engine }
        posted.push(body)
        return { status: 200, body: { ...found, source: 'owner' } }
      }
      if (typeof path === 'string' && path.startsWith('/library/documents/5/ocr/bad-pages')) {
        const offset = Number(new URLSearchParams(path.split('?')[1]).get('offset') ?? 0)
        const limit = Number(new URLSearchParams(path.split('?')[1]).get('limit') ?? 50)
        return {
          status: 200,
          body: {
            document_id: 5,
            total: badPages.length,
            offset,
            limit,
            threshold: 60,
            pages: badPages.slice(offset, offset + limit)
          }
        }
      }
      if (path !== '/library/documents/5/ocr') return { status: 404, body: null }
      if (method === 'POST') {
        posted.push(body)
        if (now.refuse) return { status: 409, body: { detail: now.refuse } }
        const status = { start: 'running', resume: 'running', pause: 'paused', cancel: 'none' }[
          body.action as 'start'
        ]
        now.state = { ...now.state, status }
      }
      return { status: 200, body: now.state }
    })
  })
  const onChanged = vi.fn()
  render(<ScannedBookOcr document={BOOK} onChanged={onChanged} />)
  return { posted, now, onChanged, pick }
}
const click = async (name: RegExp | string): Promise<void> =>
  userEvent.click(await screen.findByRole('button', { name }))

afterEach(() => vi.unstubAllGlobals())

it('starts only after the owner chose a language, then shows progress to the end', async () => {
  const { posted, now, onChanged } = setup({})
  await click('Make searchable: Old Polity')
  expect(await screen.findByText(/Tesseract 5.4.0 found/)).toBeInTheDocument()
  expect(posted).toEqual([])
  await userEvent.selectOptions(screen.getByLabelText('Language of the book'), 'eng+hin')
  await click('Start reading pages')
  expect(posted).toEqual([{ action: 'start', confirmed: true, languages: 'eng+hin' }])
  expect(await screen.findByRole('progressbar')).toHaveAttribute('max', '4')
  now.state = { ...now.state, status: 'done', pages_done: 3, pages_failed: 1, confidence: 88.4 }
  expect(
    await screen.findByText(
      /Searchable: 3 of 4 pages · 1 could not be read · average confidence 88%/,
      undefined,
      { timeout: 5000 }
    )
  ).toBeInTheDocument()
  expect(screen.getByText(/machine reading/)).toBeInTheDocument()
  expect(onChanged).toHaveBeenCalledTimes(1)
  await click('Retry failed pages')
  expect(posted.at(-1)).toEqual({ action: 'resume', confirmed: true })
})

it('offers only languages whose data is installed', async () => {
  setup({}, { ...found, languages: ['eng'] })
  await click(/Make searchable/)
  await screen.findByLabelText('Language of the book')
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['English'])
})

it('lets the owner pick Tesseract when it is not found', async () => {
  const { posted, pick } = setup({}, missing)
  await click(/Make searchable/)
  expect(await screen.findByText(/was not found on this computer/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Start reading pages' })).toBeNull()
  await click(/Pick the Tesseract program/)
  expect(pick).toHaveBeenCalled()
  expect(await screen.findByRole('button', { name: 'Start reading pages' })).toBeEnabled()
  expect(posted).toEqual([{ path: 'D:\\Tools\\tesseract.exe', confirmed: true }])
})

it('pauses, says why a book stopped, and resumes', async () => {
  const { posted, onChanged } = setup({ status: 'running', pages_done: 2 })
  await click('Pause reading')
  expect(await screen.findByText(/Paused: 2 of 4 pages/)).toBeInTheDocument()
  expect(onChanged).toHaveBeenCalled()
  await click('Resume reading')
  await waitFor(() => expect(posted.at(-1)).toEqual({ action: 'resume', confirmed: true }))
})

it('removes the text only after confirming, and shows a refusal', async () => {
  const { posted, now } = setup({ status: 'paused', message: 'The PDF was moved.' })
  expect(await screen.findByText('The PDF was moved.')).toBeInTheDocument()
  await click(/Cancel reading/)
  await click('Keep it')
  expect(posted).toEqual([])
  now.refuse = 'A study session already uses this book.'
  await click(/Cancel reading/)
  await click('Remove OCR text')
  expect(await screen.findByRole('alert')).toHaveTextContent('already uses this book')
  now.refuse = undefined
  await click('Remove OCR text')
  expect(await screen.findByRole('button', { name: /Make searchable/ })).toBeInTheDocument()
})

it('lists failed and low-confidence pages to check, paged', async () => {
  const bad = Array.from({ length: 25 }, (_, i) => ({
    page: i + 2,
    reason: i === 0 ? 'failed' : 'low_confidence',
    confidence: i === 0 ? null : 40 + i
  }))
  setup({ status: 'done', pages_done: 24, pages_failed: 1, confidence: 70 }, found, bad)
  expect(await screen.findByText(/Pages to check \(25\)/)).toBeInTheDocument()
  expect(screen.getByText(/Page 2 — could not be read/)).toBeInTheDocument()
  expect(screen.getByText(/Page 3 — low confidence 41%/)).toBeInTheDocument()
  expect(screen.queryByText(/Page 26/)).toBeNull()
  await click(/Show more pages to check \(5 more\)/)
  expect(await screen.findByText(/Page 26 — low confidence 64%/)).toBeInTheDocument()
})
