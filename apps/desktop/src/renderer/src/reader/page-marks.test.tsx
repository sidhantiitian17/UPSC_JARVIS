import { createHash } from 'node:crypto'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PdfEngine } from './pdf-engine'
import { ReaderView } from './reader-view'
import { LocaleProvider } from '../i18n/locale-context'
import { paragraphNotesChanged } from './use-page-marks'

vi.mock('./pdfjs-engine', () => ({ pdfjsEngine: { open: vi.fn() } }))

const BYTES = Buffer.from('%PDF-fake')
const DOC = {
  id: 7,
  title: 'Polity',
  path: 'p.pdf',
  page_count: 10,
  scanned: false,
  chunks: 20,
  last_page: 4
}
const LINES: Record<number, string[]> = {
  4: ['The river council met.', 'The river council voted'],
  5: ['Another page']
}
const engine: PdfEngine = {
  open: async () => ({
    numPages: 10,
    destroy: vi.fn(),
    getPage: async (n) => ({
      baseWidth: 600,
      render: async (_canvas, text) => {
        text.replaceChildren(
          ...(LINES[n] ?? []).map((line) => {
            const span = document.createElement('span')
            span.textContent = line
            return span
          })
        )
      }
    })
  })
}

type Req = { method: string; path: string; body?: Record<string, unknown> }
let highlights: Record<string, unknown>[]
let notes: Record<string, unknown>[]
let refuse: string | null
let warning: string | null
let pyqs: Record<string, unknown>
let delayedRange: Promise<Record<string, unknown>> | undefined
let user: ReturnType<typeof userEvent.setup>
let api: ReturnType<typeof vi.fn<(req: Req) => Promise<{ status: number; body: unknown }>>>

function serve(doc = DOC): void {
  const base = '/reader-marks/documents/7'
  const ok = (body: unknown): { status: number; body: unknown } => ({ status: 200, body })
  api = vi.fn(async ({ method, path, body }: Req) => {
    if (path === '/library/documents/7') return ok(doc)
    if (path === '/library/documents/7/file')
      return ok({ contentType: 'application/pdf', base64: BYTES.toString('base64') })
    if (path === '/library/documents/7/position') return ok(doc)
    if (path === '/sessions/active') return ok(null)
    if (path.includes('/chunks')) return ok([])
    if (path.startsWith(`${base}/pages/`))
      return ok({
        highlights: path.startsWith(`${base}/pages/4?`) ? highlights : [],
        paragraph_notes: path.startsWith(`${base}/pages/4?`) ? notes : [],
        hidden_notes: 0
      })
    if (path === `${base}/strip`)
      return ok({
        page_count: 10,
        pages: [
          { page: 4, seconds: 700, marks: 1 },
          { page: 6, seconds: 20, marks: 0 }
        ]
      })
    if (path.startsWith(`${base}/pyqs`)) return ok(delayedRange ? await delayedRange : pyqs)
    if (path === `${base}/vault`) return ok({ path: null, warning })
    if (path.startsWith(`${base}/highlights`)) {
      if (refuse) return { status: 409, body: { detail: refuse } }
      const id = path.split('/')[5]
      if (method === 'POST') highlights = [{ id: 'a', version: 1, page: 4, ...body }]
      if (method === 'PUT')
        highlights = highlights.map((h) => (h.id === id ? { ...h, ...body, version: 2 } : h))
      if (method === 'DELETE') highlights = highlights.filter((h) => h.id !== id)
      return ok({ deleted: true, highlight: highlights[0], vault_warning: warning })
    }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { platform: 'test', api }
}

const calls = (method: string, part: string): Req[] =>
  api.mock.calls.map(([req]) => req).filter((r) => r.method === method && r.path.includes(part))

beforeEach(() => {
  // Real user events without artificial per-keystroke timer scheduling. Each case owns its input state.
  user = userEvent.setup({ delay: null })
  highlights = []
  notes = []
  refuse = null
  warning = null
  delayedRange = undefined
  pyqs = {
    status: 'not-enough-data',
    questions: 0,
    topics: [],
    unverified_mappings: 0,
    ambiguous_mappings: 0,
    truncated: false,
    start_page: 4,
    end_page: 10
  }
  Range.prototype.getClientRects = function (this: Range) {
    return [new DOMRect(this.startOffset, 20, 40, 12)] as unknown as DOMRectList
  }
})
afterEach(() => {
  document.getSelection()?.removeAllRanges()
  delete (window as unknown as { jarvis?: unknown }).jarvis
  delete (Range.prototype as Partial<Range>).getClientRects
})

async function open(doc = DOC): Promise<void> {
  serve(doc)
  render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
  await screen.findByRole('group', { name: 'Page strip' })
}

/** Selects from the given line of the page, as a drag with the mouse does. */
async function selectText(line: number, start: number, end: number): Promise<void> {
  const node = screen.getByTestId('page-stage').querySelectorAll('.textLayer span')[
    line
  ].firstChild!
  const range = document.createRange()
  range.setStart(node, start)
  range.setEnd(node, end)
  // The selection is real; flush the application's 150ms debounce instead of racing a wall-clock timer.
  vi.useFakeTimers()
  try {
    await act(async () => {
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      await vi.advanceTimersByTimeAsync(150)
    })
  } finally {
    vi.useRealTimers()
  }
}

describe('marks in the reader', () => {
  it('highlights the selected occurrence with a note and draws it', async () => {
    await open()
    await waitFor(() => expect(calls('GET', '/pages/4?')).toHaveLength(1))
    await selectText(1, 4, 17)
    await user.type(await screen.findByLabelText('Note (optional)'), 'Ask why')
    await user.click(screen.getByRole('button', { name: 'Highlight' }))
    const drawn = await screen.findByTestId('highlight-rect')
    expect(drawn).toHaveStyle({ left: '4px', width: '40px' })
    expect(calls('POST', '/highlights')[0].body).toEqual({
      book_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      page: 4,
      quote: 'river council',
      occurrence: 1,
      note: 'Ask why'
    })
    expect(screen.queryByRole('button', { name: 'Highlight' })).toBeNull()
    expect(screen.getByText('Ask why')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /next page/i }))
    await waitFor(() => expect(screen.queryByTestId('highlight-rect')).toBeNull())
  })

  it('keeps the selection and the note when the highlight is refused', async () => {
    await open()
    await waitFor(() => expect(calls('GET', '/pages/4?')).toHaveLength(1))
    refuse = 'These words were not found in the text of this PDF page.'
    await selectText(0, 4, 9)
    await user.type(await screen.findByLabelText('Note (optional)'), 'Mine')
    await user.click(screen.getByRole('button', { name: 'Highlight' }))
    expect(await screen.findByText(refuse)).toBeInTheDocument()
    expect(screen.getByLabelText('Note (optional)')).toHaveValue('Mine')
  })

  it('edits a note, deletes only after a second press and shows a vault warning', async () => {
    highlights = [{ id: 'a', version: 1, page: 4, quote: 'met', occurrence: 0, note: '' }]
    warning = 'Your vault note was not updated.'
    await open()
    await user.click(await screen.findByRole('button', { name: 'Edit note: met' }))
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'New')
    await user.click(screen.getByRole('button', { name: 'Save note' }))
    await screen.findByRole('button', { name: 'Edit note: met' })
    expect(screen.getByText('New')).toBeInTheDocument()
    expect(screen.getByText(warning)).toBeInTheDocument()
    expect(calls('PUT', '/highlights/a')[0].body).toEqual({ version: 1, note: 'New' })
    await user.click(screen.getByRole('button', { name: 'Delete highlight: met' }))
    expect(calls('DELETE', '/highlights')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: /delete this highlight/i }))
    await waitFor(() => expect(screen.queryByTestId('highlight-rect')).toBeNull())
    expect(calls('DELETE', '/highlights/a')[0].body).toEqual({ version: 2 })
  })

  it('shows paragraph notes and follows their changes into the vault', async () => {
    notes = [
      { id: 'n', chunk_id: 3, ordinal: 0, quote: 'The river\ncouncil met.', note: 'Older note' }
    ]
    await open()
    expect(await screen.findAllByTestId('paragraph-note-rect')).toHaveLength(1)
    expect(screen.getByText('Older note')).toBeInTheDocument()
    notes = []
    act(() => paragraphNotesChanged(7))
    await waitFor(() => expect(screen.queryByText('Older note')).toBeNull())
    expect(calls('POST', '/vault')).toHaveLength(1)
  })

  it('offers no highlights on a scanned book', async () => {
    await open({ ...DOC, scanned: true })
    await screen.findByText('Scanned page OCR and transcript')
    expect(screen.queryByRole('region', { name: 'Highlights' })).toBeNull()
    expect(calls('GET', '/reader-marks/documents/7/pages')).toHaveLength(0)
  })
})

describe('page strip', () => {
  it('shades pages by time, marks highlights and opens a page', async () => {
    await open()
    const row = screen.getByRole('group', { name: 'Page strip' })
    const cell = await within(row).findByRole('button', { name: 'Go to 4, 12 min, 1 marked' })
    expect(cell).toHaveAttribute('data-heat', '4')
    expect(cell).toHaveAttribute('aria-current', 'page')
    const other = within(row).getByRole('button', { name: 'Go to 6, 20 s' })
    expect(other).toHaveAttribute('data-heat', '1')
    expect(screen.getByText(/Time in this book: 12 min on 2 pages/)).toBeInTheDocument()
    cell.focus()
    await user.keyboard('{ArrowRight}{ArrowRight}{Enter}')
    expect(screen.getByRole('spinbutton', { name: /page number/i })).toHaveValue(6)
  })
})

describe('PYQs of a range', () => {
  it('says not enough data, then names topics for another range', async () => {
    await open()
    expect(calls('POST', '/pyqs')).toHaveLength(0)
    await user.click(await screen.findByRole('button', { name: 'Check linked PYQs' }))
    expect(await screen.findByText(/^Not enough data/)).toBeInTheDocument()
    expect(calls('POST', '/pyqs')[0].body).toMatchObject({
      start_page: 4,
      end_page: 10,
      confirmed: true,
      book_sha256: createHash('sha256').update(BYTES).digest('hex')
    })
    pyqs = {
      ...pyqs,
      status: 'linked',
      questions: 3,
      unverified_mappings: 1,
      topics: [
        { node_id: 'a', title: 'Polity', questions: 3 },
        { node_id: 'b', title: 'Governance', questions: 1 }
      ]
    }
    const last = screen.getByRole('spinbutton', { name: 'Last page of the range' })
    await user.clear(last)
    expect(screen.getByText('Choose a page from 4 to 10.')).toBeInTheDocument()
    await user.type(last, '6')
    expect(screen.queryByText(/^Not enough data/)).not.toBeInTheDocument()
    expect(calls('POST', '/pyqs')).toHaveLength(1)
    pyqs.end_page = 6
    await user.click(screen.getByRole('button', { name: 'Check linked PYQs' }))
    expect(
      await screen.findByText(/3 PYQs link here: Polity \(3\), Governance \(1\)\. 1 mapping/)
    ).toBeInTheDocument()
    expect(calls('POST', '/pyqs').at(-1)!.body).toMatchObject({ start_page: 4, end_page: 6 })
  })

  it('discards an old lookup even when the range is changed back', async () => {
    await open()
    let finish!: (value: Record<string, unknown>) => void
    delayedRange = new Promise((resolve) => {
      finish = resolve
    })
    await user.click(await screen.findByRole('button', { name: 'Check linked PYQs' }))
    expect(screen.getByText('Checking linked PYQs…')).toBeInTheDocument()
    const last = screen.getByRole('spinbutton', { name: 'Last page of the range' })
    await user.clear(last)
    await user.type(last, '10')
    await act(async () => finish(pyqs))
    expect(screen.queryByText(/^Not enough data/)).not.toBeInTheDocument()
    expect(calls('POST', '/pyqs')).toHaveLength(1)
  })
})

function readerIn(locale: 'en' | 'hi'): React.JSX.Element {
  return (
    <LocaleProvider locale={locale}>
      <ReaderView documentId={7} engine={engine} onBack={() => {}} />
    </LocaleProvider>
  )
}

it('keeps a real selected occurrence and owner note across language switches', async () => {
  serve()
  const view = render(readerIn('en'))
  await screen.findByRole('group', { name: 'Page strip' })
  await waitFor(() => expect(calls('GET', '/pages/4?')).toHaveLength(1))
  await selectText(1, 4, 17)
  await user.type(await screen.findByLabelText('Note (optional)'), 'मेरी note')
  const beforeSwitch = api.mock.calls.length
  view.rerender(readerIn('hi'))
  expect(screen.getByRole('region', { name: 'हाइलाइट' })).toBeVisible()
  expect(screen.getByLabelText('नोट (वैकल्पिक)')).toHaveValue('मेरी note')
  expect(screen.getByText('“river council”')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(beforeSwitch)
  await user.click(screen.getByRole('button', { name: 'हाइलाइट करें' }))
  expect(await screen.findByTestId('highlight-rect')).toHaveStyle({ left: '4px', width: '40px' })
  expect(calls('POST', '/highlights')).toHaveLength(1)
  expect(calls('POST', '/highlights')[0].body).toEqual({
    book_sha256: createHash('sha256').update(BYTES).digest('hex'),
    page: 4,
    quote: 'river council',
    occurrence: 1,
    note: 'मेरी note'
  })
  await waitFor(() => expect(calls('GET', '/pages/4?')).toHaveLength(2))
  const savedCalls = api.mock.calls.length
  view.rerender(readerIn('en'))
  expect(screen.getByRole('region', { name: 'Highlights' })).toHaveTextContent('मेरी note')
  expect(api).toHaveBeenCalledTimes(savedCalls)
})

it('localizes an in-flight range and its checked result without checking again', async () => {
  serve()
  const view = render(readerIn('en'))
  await screen.findByRole('group', { name: 'Page strip' })
  await waitFor(() => expect(calls('GET', '/pages/4?')).toHaveLength(1))
  let finish!: (value: Record<string, unknown>) => void
  delayedRange = new Promise((resolve) => {
    finish = resolve
  })
  const last = screen.getByRole('spinbutton', { name: 'Last page of the range' })
  await user.clear(last)
  await user.type(last, '6')
  await user.click(screen.getByRole('button', { name: 'Check linked PYQs' }))
  expect(screen.getByText('Checking linked PYQs…')).toBeVisible()
  const beforeSwitch = api.mock.calls.length
  view.rerender(readerIn('hi'))
  expect(screen.getByRole('region', { name: 'इस पृष्ठ-सीमा के PYQ' })).toBeVisible()
  expect(screen.getByRole('spinbutton', { name: 'सीमा का आखिरी पृष्ठ' })).toHaveValue(6)
  expect(screen.getByText('जुड़े PYQ जाँच रहे हैं…')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(beforeSwitch)
  await act(async () =>
    finish({
      ...pyqs,
      end_page: 6,
      status: 'linked',
      questions: 3,
      topics: [{ title: 'Indian Polity', questions: 3 }],
      unverified_mappings: 2,
      ambiguous_mappings: 1,
      truncated: true
    })
  )
  expect(screen.getByText(/कम से कम 3.*Indian Polity \(3\).*2.*1/)).toBeVisible()
  view.rerender(readerIn('en'))
  expect(
    screen.getByText(/At least 3 PYQs link here: Indian Polity \(3\)\. 2 mapping/)
  ).toBeVisible()
  expect(calls('POST', '/pyqs')).toHaveLength(1)
  expect(calls('POST', '/pyqs')[0].body).toEqual({
    start_page: 4,
    end_page: 6,
    confirmed: true,
    book_sha256: createHash('sha256').update(BYTES).digest('hex')
  })
  expect(api).toHaveBeenCalledTimes(beforeSwitch)
})

it('retains and relocalizes a refused malformed range without another request', async () => {
  serve()
  pyqs = { ...pyqs, status: 'linked', questions: 2, topics: null }
  const view = render(readerIn('en'))
  await screen.findByRole('group', { name: 'Page strip' })
  await waitFor(() => expect(calls('GET', '/pages/4?')).toHaveLength(1))
  await user.click(screen.getByRole('button', { name: 'Check linked PYQs' }))
  expect(await screen.findByText(/Linked PYQs could not be checked/)).toBeVisible()
  const beforeSwitch = api.mock.calls.length
  view.rerender(readerIn('hi'))
  expect(screen.getByText(/जुड़े PYQ की जाँच नहीं हुई/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(beforeSwitch)
  view.rerender(readerIn('en'))
  expect(screen.getByText(/Linked PYQs could not be checked/)).toBeVisible()
  expect(calls('POST', '/pyqs')).toHaveLength(1)
  expect(api).toHaveBeenCalledTimes(beforeSwitch)
})
