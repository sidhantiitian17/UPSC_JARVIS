import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LibraryScreen } from '../../screens/library-screen'
import { TimerContext, type TimerApi } from '../../timer/timer-context'

const PAGES: Record<number, Record<number, string[]>> = {
  1: { 4: ['A money bill starts in the lower house.', 'The Speaker certifies it.'], 9: ['Rivers'] },
  2: { 6: ['Money bill again'], 20: ['Money bill in a table'], 30: ['Courts'] }
}
const paint = vi.fn()

// Each fake PDF says in its bytes which book it is.
vi.mock('../pdfjs-engine', () => ({
  pdfjsEngine: {
    open: async (bytes: Uint8Array) => ({
      numPages: 40,
      destroy: vi.fn(),
      getPage: async (n: number) => ({
        baseWidth: 600,
        render: async (_canvas: unknown, text: HTMLElement) => {
          const book = Number(new TextDecoder().decode(bytes))
          paint(book, n)
          text.replaceChildren(
            ...(PAGES[book]?.[n] ?? []).map((line) => {
              const span = document.createElement('span')
              span.textContent = line
              return span
            })
          )
        }
      })
    })
  }
}))

const doc = (
  id: number,
  title: string,
  last_page: number,
  chunks = 9
): Record<string, unknown> => ({
  id,
  title,
  path: `${id}.pdf`,
  page_count: 40,
  scanned: false,
  chunks,
  last_page
})
const DOCS = [
  doc(1, 'Polity One', 4),
  doc(2, 'Polity Two', 30),
  doc(3, 'Atlas', 2),
  doc(4, 'Scan', 1, 0)
]
const place = (page: number, words: string): Record<string, unknown> => ({
  page,
  words,
  paragraph: words
})
const shelf = (...ids: number[]): Record<string, unknown> => ({
  id: 5,
  name: 'Polity',
  books: ids.map((id) => ({
    document_id: id,
    title: DOCS[id - 1].title,
    has_text: DOCS[id - 1].chunks !== 0
  }))
})

type Req = { method: string; path: string; body?: Record<string, unknown> }
let shelves: Record<string, unknown>[]
let lines: Record<string, unknown>[]
let answer: Record<string, unknown>
let hint: string | null
let unsure: boolean
let user: ReturnType<typeof userEvent.setup>
let api: ReturnType<typeof vi.fn<(req: Req) => Promise<{ status: number; body: unknown }>>>
const calls = (part: string): Req[] =>
  api.mock.calls.map(([req]) => req).filter((r) => r.path.startsWith(part))

beforeEach(() => {
  user = userEvent.setup({ delay: null })
  paint.mockClear()
  shelves = [shelf(1, 2, 3, 4)]
  lines = []
  hint = null
  unsure = false
  answer = { points: [], passages: [], missing: [], notice: null, dropped: 0, model: null }
  const ok = (body: unknown): { status: number; body: unknown } => ({ status: 200, body })
  api = vi.fn(async ({ method, path, body }: Req) => {
    const [, root, second, third] = path.split('/')
    if (path === '/library/documents') return ok(DOCS)
    if (root === 'library' && second === 'documents') {
      const id = Number(third)
      if (path.endsWith('/file'))
        return ok({ contentType: 'application/pdf', base64: btoa(String(id)) })
      if (path.includes('/chunks')) return ok([])
      return ok(DOCS[id - 1])
    }
    if (path === '/sessions/active') return ok(null)
    if (path === '/subject-books') {
      if (method === 'POST') shelves = [shelf(...(body!.document_ids as number[]))]
      return ok(shelves)
    }
    if (path === '/subject-books/places') {
      if (body!.book_id === 3)
        return ok({ document_id: 3, status: 'not_found', places: unsure ? [place(11, 'x')] : [] })
      const places =
        body!.document_id === 1
          ? [place(6, 'Money bill again'), place(20, 'Money bill in')]
          : [place(9, 'Rivers')]
      return ok({ document_id: body!.book_id, status: unsure ? 'guess' : 'found', places })
    }
    if (path === '/subject-books/ask') return ok(answer)
    if (path === '/doubt/hint') return ok({ text: hint })
    if (path === '/subject-books/lines') {
      if (method === 'POST')
        lines = [
          {
            ...body,
            id: `l${lines.length}`,
            version: 1,
            title: 'Polity One',
            done: false,
            created_at: ''
          },
          ...lines
        ]
      return ok(method === 'POST' ? lines[0] : lines)
    }
    if (path.startsWith('/subject-books/lines/')) {
      if (method === 'DELETE') lines = []
      else lines = lines.map((l) => ({ ...l, done: body!.done, version: 2 }))
      return ok(lines)
    }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { platform: 'test', api, pickPdf: vi.fn() }
  Range.prototype.getClientRects = function (this: Range) {
    return [new DOMRect(50, 200, 40, 12)] as unknown as DOMRectList
  }
})
afterEach(() => {
  document.getSelection()?.removeAllRanges()
  delete (window as unknown as { jarvis?: unknown }).jarvis
  delete (Range.prototype as Partial<Range>).getClientRects
})

const openBook = async (title: string): Promise<void> => {
  render(<LibraryScreen />)
  await user.click(await screen.findByRole('button', { name: `Open ${title}` }))
  await screen.findByRole('heading', { name: title, level: 1 })
}
const books = (): HTMLElement =>
  screen.getByRole('group', { name: 'Same topic in the other books' })
const showBooks = async (): Promise<void> => {
  await user.click(await screen.findByRole('button', { name: 'Other books' }))
}
const pageNow = (): string => (screen.getByLabelText('Page number') as HTMLInputElement).value

async function select(text: string): Promise<void> {
  await waitFor(() =>
    expect(screen.getByTestId('page-stage').querySelector('.textLayer')).toHaveTextContent(text)
  )
  const node = Array.from(
    screen.getByTestId('page-stage').querySelectorAll('.textLayer span')
  ).find((s) => s.textContent!.includes(text))!.firstChild!
  const range = document.createRange()
  const at = node.textContent!.indexOf(text)
  range.setStart(node, at)
  range.setEnd(node, at + text.length)
  await act(async () => {
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await screen.findByText(/^Selected:/)
}

describe('other books of the subject', () => {
  it('shows one book, and opens another at the same topic in one click', async () => {
    await openBook('Polity One')
    await showBooks()
    const two = await within(books()).findByRole('button', {
      name: /Polity Two.*p\. 6 · Money bill again/
    })
    expect(within(books()).getByText('This topic was not found here.')).toBeInTheDocument()
    expect(within(books()).getByText(/No text yet/)).toBeInTheDocument()
    await user.click(two)
    await screen.findByRole('heading', { name: 'Polity Two', level: 1 })
    expect(pageNow()).toBe('6')
    expect(screen.queryByRole('heading', { name: 'Polity One' })).toBeNull()
    expect(screen.getAllByTestId('page-stage')).toHaveLength(1)
    expect(calls('/subject-books/ask')).toEqual([])
  })

  it('goes back to the place that was left, or to the new topic after reading on', async () => {
    await openBook('Polity One')
    await waitFor(() => expect(paint).toHaveBeenCalledWith(1, 4))
    const viewer = screen.getByRole('region', { name: 'PDF page viewer' })
    Object.defineProperty(viewer, 'scrollTop', { value: 333, writable: true })
    await showBooks()
    await user.click(await within(books()).findByRole('button', { name: /Polity Two/ }))
    await screen.findByRole('heading', { name: 'Polity Two', level: 1 })
    await showBooks()
    await user.click(
      await within(books()).findByRole('button', { name: /Polity One.*p\. 4 · where you were/ })
    )
    await screen.findByRole('heading', { name: 'Polity One', level: 1 })
    expect(pageNow()).toBe('4')
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'PDF page viewer' }).scrollTop).toBe(333)
    )

    await showBooks()
    await user.click(await within(books()).findByRole('button', { name: /Polity Two/ }))
    await screen.findByRole('heading', { name: 'Polity Two', level: 1 })
    const box = screen.getByLabelText('Page number')
    await user.clear(box)
    await user.type(box, '30{Enter}')
    await showBooks()
    await user.click(
      await within(books()).findByRole('button', { name: /Polity One.*p\. 9 · Rivers/ })
    )
    await screen.findByRole('heading', { name: 'Polity One', level: 1 })
    expect(pageNow()).toBe('9')
  })

  it('offers the next place only when the topic stands in several', async () => {
    await openBook('Polity One')
    expect(screen.queryByRole('button', { name: /^Next place/ })).toBeNull()
    await showBooks()
    await user.click(await within(books()).findByRole('button', { name: /Polity Two/ }))
    await user.click(await screen.findByRole('button', { name: 'Next place (1 of 2)' }))
    expect(pageNow()).toBe('20')
    await user.click(await screen.findByRole('button', { name: 'Next place (2 of 2)' }))
    expect(pageNow()).toBe('6')
  })

  it('leaves a book without the topic closed unless the owner opens it themselves', async () => {
    await openBook('Polity One')
    await showBooks()
    await user.click(await screen.findByRole('button', { name: 'Open Atlas where I left it' }))
    await screen.findByRole('heading', { name: 'Atlas', level: 1 })
    expect(pageNow()).toBe('2')
  })

  it('asks for the books once when the open book has no subject', async () => {
    shelves = []
    await openBook('Polity One')
    await showBooks()
    await user.type(await screen.findByLabelText('Subject'), 'Polity')
    expect(await screen.findByRole('checkbox', { name: 'Polity One' })).toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: 'Polity Two' }))
    await user.click(screen.getByRole('button', { name: 'Save books' }))
    expect(await within(books()).findByRole('button', { name: /Polity Two/ })).toBeInTheDocument()
    expect(calls('/subject-books')).toContainEqual(
      expect.objectContaining({ method: 'POST', body: { name: 'Polity', document_ids: [1, 2] } })
    )
  })

  it('says when a place is unsure, and offers the nearest page of a book without the topic', async () => {
    unsure = true
    await openBook('Polity One')
    await showBooks()
    await within(books()).findByRole('button', {
      name: /Polity Two.*maybe p\. 6 · Money bill again/
    })
    await user.click(
      await within(books()).findByRole('button', { name: 'Open Atlas at the nearest page, 11' })
    )
    await screen.findByRole('heading', { name: 'Atlas', level: 1 })
    expect(pageNow()).toBe('11')
  })

  it('closes the list with Escape and leaves the book as it is', async () => {
    await openBook('Polity One')
    await showBooks()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: 'Same topic in the other books' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Other books' })).toHaveFocus()
  })
})

describe('when reading is locked', () => {
  it('shows no other book and no saved line once the focus time is over', async () => {
    lines = [
      {
        id: 'x',
        document_id: 1,
        page: 4,
        quote: 'The Speaker',
        occurrence: 0,
        kind: 'doubt',
        answer: []
      }
    ]
    const timer = {
      state: { status: 'expired', kind: 'focus', totalMs: 1, focusedMs: 1 },
      focusedSeconds: () => 0
    } as unknown as TimerApi
    render(
      <TimerContext.Provider value={timer}>
        <LibraryScreen />
      </TimerContext.Provider>
    )
    await user.click(await screen.findByRole('button', { name: 'Open Polity One' }))
    await screen.findByRole('heading', { name: 'Polity One', level: 1 })
    expect(await screen.findByRole('button', { name: 'Other books' })).toBeDisabled()
    expect(screen.queryByText(/Bookmarks and doubts/)).toBeNull()
    expect(screen.queryByTestId('line-doubt')).toBeNull()
    expect(calls('/subject-books/places')).toEqual([])
  })
})

describe('asking all books', () => {
  it('asks only on request and keeps the answer while a source is opened', async () => {
    answer = {
      ...answer,
      points: [
        {
          text: 'The Speaker decides.',
          document_id: 2,
          title: 'Polity Two',
          page: 20,
          quote: 'Money bill in'
        }
      ],
      missing: ['Atlas']
    }
    await openBook('Polity One')
    await showBooks()
    expect(calls('/subject-books/ask')).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Ask what these books say' }))
    const panel = await screen.findByRole('region', { name: 'What your books say' })
    expect(await within(panel).findByText(/The Speaker decides\./)).toBeInTheDocument()
    expect(within(panel).getByText('Nothing on this topic in: Atlas')).toBeInTheDocument()
    expect(calls('/subject-books/ask')[0].body).toMatchObject({
      document_id: 1,
      page: 4,
      line: '',
      book_ids: [2, 3, 4]
    })
    await user.click(within(panel).getByRole('button', { name: 'Polity Two, p. 20' }))
    await screen.findByRole('heading', { name: 'Polity Two', level: 1 })
    expect(pageNow()).toBe('20')
    expect(screen.getByText(/The Speaker decides\./)).toBeInTheDocument()
    expect(calls('/subject-books/ask')).toHaveLength(1)
  })

  it('shows the places and the reason when AI is off', async () => {
    answer = {
      ...answer,
      notice: 'AI is off.',
      passages: [{ document_id: 2, title: 'Polity Two', page: 6, text: 'Money bill again' }]
    }
    await openBook('Polity One')
    await showBooks()
    await user.click(screen.getByRole('button', { name: 'Ask what these books say' }))
    expect(await screen.findByText('AI is off.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Polity Two, p. 6' }))
    await screen.findByRole('heading', { name: 'Polity Two', level: 1 })
  })
})

describe('one line', () => {
  it('saves a bookmark and a doubt with the note, and shows both beside the line', async () => {
    await openBook('Polity One')
    await select('The Speaker')
    await user.click(screen.getByRole('button', { name: 'Bookmark' }))
    expect(await screen.findByText('Bookmark saved.')).toBeInTheDocument()
    expect(await screen.findByTestId('line-bookmark')).toBeInTheDocument()
    await select('The Speaker')
    await user.type(screen.getByLabelText('Note (optional)'), 'Why the Speaker?')
    await user.click(screen.getByRole('button', { name: 'Doubt' }))
    expect(await screen.findByTestId('line-doubt')).toBeInTheDocument()
    expect(calls('/subject-books/lines').filter((r) => r.method === 'POST')[1].body).toMatchObject({
      document_id: 1,
      page: 4,
      quote: 'The Speaker',
      occurrence: 0,
      kind: 'doubt',
      question: 'Why the Speaker?'
    })
    await user.click(screen.getByText('Bookmarks and doubts in this book (2)'))
    await user.click(screen.getByRole('button', { name: 'Understood' }))
    expect(await screen.findAllByRole('button', { name: 'Still a doubt' })).not.toHaveLength(0)
  })

  it('asks about the line and keeps the answer with the doubt', async () => {
    answer = {
      ...answer,
      points: [
        { text: 'The Speaker decides.', document_id: 1, title: 'Polity One', page: 4, quote: 'x' }
      ]
    }
    await openBook('Polity One')
    await select('The Speaker')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    await user.click(
      await screen.findByRole('button', { name: 'Keep as a doubt with this answer' })
    )
    expect(calls('/subject-books/ask')[0].body).toMatchObject({ line: 'The Speaker', page: 4 })
    await waitFor(() => expect(lines).toHaveLength(1))
    expect(lines[0]).toMatchObject({ kind: 'doubt', page: 4, answer: answer.points })
  })

  it('gives a hint first when a question was written, and the answer on request', async () => {
    hint = 'Kaun decide karta hai, House ya ek vyakti?'
    answer = { ...answer, notice: 'AI is off.' }
    await openBook('Polity One')
    await select('The Speaker')
    await user.type(screen.getByLabelText('Note (optional)'), 'Kaun?')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    expect(await screen.findByText(/^Think first: Kaun decide/)).toBeInTheDocument()
    expect(calls('/doubt/hint')[0].body).toEqual({ question: 'Kaun? The Speaker' })
    expect(calls('/subject-books/ask')).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Show the answer' }))
    expect(await screen.findByText('AI is off.')).toBeInTheDocument()
    expect(screen.queryByText(/^Think first/)).toBeNull()
    expect(calls('/subject-books/ask')[0].body).toMatchObject({ question: 'Kaun?' })
  })

  it('opens a saved line from the library at its page', async () => {
    lines = [
      {
        id: 'x',
        version: 1,
        document_id: 2,
        title: 'Polity Two',
        page: 20,
        quote: 'Money bill in',
        occurrence: 0,
        kind: 'doubt',
        question: 'Which table?',
        answer: [],
        done: false,
        created_at: ''
      }
    ]
    render(<LibraryScreen />)
    expect(await screen.findByText('Open doubts: 1')).toBeInTheDocument()
    await user.click(screen.getByText('Lines to come back to'))
    await user.click(screen.getByRole('button', { name: 'Open line on page 20: Money bill in' }))
    await screen.findByRole('heading', { name: 'Polity Two', level: 1 })
    expect(pageNow()).toBe('20')
  })
})
