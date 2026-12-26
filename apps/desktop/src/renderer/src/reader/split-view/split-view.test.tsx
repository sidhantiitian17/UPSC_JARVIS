import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../../i18n/locale-context'
import { digestLoadedEdition } from '../checked-source'
import type { PdfEngine } from '../pdf-engine'
import { SplitView, type SplitPane } from './split-view'

const mock = vi.hoisted(() => ({
  locked: false,
  rects: vi.fn<(text: HTMLElement, stage: HTMLElement, quote: string) => unknown>(() => null)
}))
vi.mock('../pdfjs-engine', () => ({ pdfjsEngine: {} }))
vi.mock('../citation-highlight', () => ({ measuredCitationRects: mock.rects }))
vi.mock('../../gate/gate-host', () => ({
  useGate: () => ({ annotationsLocked: mock.locked })
}))

afterEach(() => {
  mock.locked = false
  mock.rects.mockReset().mockReturnValue(null)
  vi.unstubAllGlobals()
})

const BYTES = new Uint8Array([37, 80, 68, 70])

function engine(): { engine: PdfEngine; pages: number[]; destroyed: () => number } {
  const pages: number[] = []
  let destroyed = 0
  return {
    pages,
    destroyed: () => destroyed,
    engine: {
      open: async () => ({
        numPages: 5,
        destroy: () => void destroyed++,
        getPage: async (n) => {
          pages.push(n)
          return {
            baseWidth: 600,
            render: async (_canvas, textLayer) => {
              textLayer.textContent = `page ${n} text`
            }
          }
        }
      })
    }
  }
}

async function panes(digest?: string): Promise<SplitPane[]> {
  const book_sha256 = digest ?? (await digestLoadedEdition(BYTES))
  return [
    { key: 1, document_id: 1, page: 2, title: 'Book One', quote: 'Union list', book_sha256 },
    { key: 2, document_id: 2, page: 4, title: 'Book Two', quote: 'State list', book_sha256 }
  ]
}

function stubFiles(): ReturnType<typeof vi.fn> {
  const api = vi.fn(async () => ({
    status: 200,
    body: { contentType: 'application/pdf', base64: btoa(String.fromCharCode(...BYTES)) }
  }))
  vi.stubGlobal('jarvis', { api })
  return api
}

it('shows each mapped page side by side with the linked question and the saved paragraph', async () => {
  const api = stubFiles()
  const fake = engine()
  const onClose = vi.fn()
  const { unmount } = render(
    <SplitView
      panes={await panes()}
      engine={fake.engine}
      question={{ year: 2023, stem: 'Which list is it?', tags: ['Federalism'] }}
      onClose={onClose}
    />
  )
  expect(screen.getByText('Which list is it?')).toBeInTheDocument()
  expect(screen.getByText('PYQ 2023 · Federalism')).toBeInTheDocument()
  const one = screen.getByRole('region', { name: 'Book One, page 2' })
  const two = screen.getByRole('region', { name: 'Book Two, page 4' })
  expect(await within(one).findByText(/could not be located exactly/i)).toBeInTheDocument()
  expect(within(one).getByText('Union list')).toBeInTheDocument()
  expect(screen.queryByTestId('split-highlight-rect')).not.toBeInTheDocument()
  expect(await within(two).findByText('page 4 text')).toBeInTheDocument()
  expect(fake.pages.sort()).toEqual([2, 4])
  expect(api).toHaveBeenCalledWith({
    method: 'GET',
    path: '/library/documents/1/file',
    body: undefined
  })
  await userEvent.click(screen.getByRole('button', { name: 'Close side-by-side view' }))
  expect(onClose).toHaveBeenCalled()
  unmount()
  expect(fake.destroyed()).toBe(2)
})

it('highlights only the entire uniquely located passage and scrolls that pane', async () => {
  stubFiles()
  const long = `${'canal water '.repeat(30)}end`
  mock.rects.mockImplementation((_text, _stage, quote) =>
    quote === long ? null : [{ left: 1, top: 900, width: 50, height: 10 }]
  )
  const [one, two] = await panes()
  render(
    <SplitView panes={[{ ...one, quote: long }, two]} engine={engine().engine} onClose={vi.fn()} />
  )
  await waitFor(() => {
    expect(screen.getAllByTestId('split-highlight-rect')).toHaveLength(1)
    expect(mock.rects.mock.calls.map((call) => call[2]).sort()).toEqual([long, two.quote].sort())
    const pages = screen.getAllByTestId('split-page')
    expect(pages.map((page) => page.scrollTop)).toEqual([0, 852])
  })
})

it('refuses a file that differs from the compared edition', async () => {
  stubFiles()
  const fake = engine()
  render(<SplitView panes={await panes('0'.repeat(64))} engine={fake.engine} onClose={vi.fn()} />)
  // The two panes hash and refuse their files independently.
  await waitFor(() =>
    expect(screen.getAllByText(/differs from the compared edition/i)).toHaveLength(2)
  )
  expect(fake.pages).toEqual([])
  expect(screen.queryByText('Union list')).not.toBeInTheDocument()
})

it('hides the pages while a recall gate or privacy lock is open', async () => {
  const api = stubFiles()
  mock.locked = true
  render(<SplitView panes={await panes()} engine={engine().engine} onClose={vi.fn()} />)
  expect(screen.getByText(/pages are hidden/i)).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Book One, page 2' })).not.toBeInTheDocument()
  expect(api).not.toHaveBeenCalled()
})

it('refuses duplicate document locators before opening any file', async () => {
  const api = stubFiles()
  const [one, two] = await panes()
  render(
    <SplitView
      panes={[one, { ...two, document_id: one.document_id }]}
      engine={engine().engine}
      onClose={vi.fn()}
    />
  )
  expect(screen.getByRole('alert')).toHaveTextContent(/distinct books/i)
  expect(api).not.toHaveBeenCalled()
})

it('switches loaded comparison panes to Hindi and back without opening files again', async () => {
  const api = stubFiles()
  const fake = engine()
  const source = await panes()
  const onClose = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <SplitView
        panes={source}
        engine={fake.engine}
        question={{ year: 2023, stem: 'Which list is it?', tags: ['Federalism'] }}
        onClose={onClose}
      />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await screen.findByText('State list')
  rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'साथ-साथ पृष्ठ' })).toBeInTheDocument()
  expect(
    within(screen.getByRole('region', { name: 'Book One, पृष्ठ 2' })).getByText('Union list')
  ).toBeInTheDocument()
  expect(screen.getByText('Which list is it?')).toBeInTheDocument()
  expect(screen.getByText('PYQ 2023 · Federalism')).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(2)
  rerender(view('en'))
  expect(screen.getByRole('button', { name: 'Close side-by-side view' })).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(2)
})
