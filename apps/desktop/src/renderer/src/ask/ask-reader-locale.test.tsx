import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { BookComparison } from '../reader/book-comparison'
import { PageStrip } from '../reader/page-strip'
import type { PageStripData } from '../reader/use-page-strip'
import { AskPanel } from './ask-panel'

const { requestReader } = vi.hoisted(() => ({ requestReader: vi.fn() }))
vi.mock('../gate/gate-host', () => ({ useGate: () => ({ privacyRevision: 7, requestReader }) }))
vi.mock('../timer/timer-context', () => ({ useTimer: () => ({ state: { status: 'idle' } }) }))
vi.mock('../screens/platform-status', () => ({ ReportWrong: () => null }))
vi.mock('../reader/split-view/split-view', () => ({ SplitView: () => null }))

afterEach(() => {
  requestReader.mockClear()
  vi.unstubAllGlobals()
})

const question = 'What does this describe?'
const quote = 'Exact words from the original book.'
const title = 'Original book title'
const citation = {
  document_id: 1,
  chunk_id: 3,
  source_digest: 'a'.repeat(64),
  book_sha256: 'b'.repeat(64),
  page: 2,
  ordinal: 0,
  char_start: 0,
  char_end: quote.length,
  quote
}

it('localizes Ask chrome in place without changing evidence or asking a second time', async () => {
  const api = vi.fn(async ({ path }: { path: string }) => ({
    status: 200,
    body:
      path === '/ask/chats'
        ? { chats: [{ chat_id: 'fixture', title: question }] }
        : {
            id: 1,
            chat_id: 'fixture',
            question,
            status: 'answered',
            sentences: [{ text: 'An unchanged answer.', source: 'p1', quote }],
            passages: [{ ...citation, id: 'p1', title, paragraph: 1, text: quote, citation }],
            related: [],
            dropped: 2,
            gone: 0
          }
  }))
  vi.stubGlobal('jarvis', { api })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <AskPanel />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  expect(await screen.findByText('Earlier questions (1)')).toBeInTheDocument()
  fireEvent.change(screen.getByRole('textbox', { name: 'Your question' }), {
    target: { value: question }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
  expect(await screen.findByText('Where this comes from')).toBeInTheDocument()
  const before = api.mock.calls.length
  rerender(view('hi'))
  expect(screen.getByRole('heading', { name: 'अपनी किताबों से पूछें' })).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'अगला सवाल पूछें' })).toBeInTheDocument()
  expect(screen.getByRole('article', { name: question })).toBeInTheDocument()
  expect(screen.getByText('An unchanged answer.')).toBeInTheDocument()
  expect(screen.getByText(quote, { selector: 'mark' })).toBeInTheDocument()
  expect(screen.getByText(/2 वाक्य हटा दिए गए/)).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(before)
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/ask',
    body: { question, chat_id: null }
  })
  fireEvent.click(screen.getByRole('button', { name: `${title}, पृष्ठ 2, अनुच्छेद 1 खोलें` }))
  expect(requestReader).toHaveBeenCalledWith({
    documentId: 1,
    page: 2,
    citation: { ...citation, ask_reference: { selected_quote: quote, privacy_revision: 7 } }
  })
  fireEvent.click(screen.getByRole('button', { name: 'अपने उत्तर पर वापस जाएँ' }))
  rerender(view('en'))
  expect(screen.getByRole('heading', { name: 'Ask your books' })).toBeInTheDocument()
  expect(screen.getByText(quote, { selector: 'mark' })).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(before)
})

it('localizes the reading strip and preserves page navigation in either language', () => {
  const onOpen = vi.fn()
  const data = { pages: [{ page: 2, seconds: 70, marks: 1 }] } as PageStripData
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PageStrip data={data} page={1} total={2} disabled={false} onOpen={onOpen} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  expect(screen.getByRole('group', { name: 'Page strip' })).toBeInTheDocument()
  expect(screen.getByText(/Time in this book: 1 min on 1 page/)).toBeInTheDocument()
  rerender(view('hi'))
  expect(screen.getByRole('group', { name: 'पृष्ठ पट्टी' })).toBeInTheDocument()
  expect(screen.getByText(/इस किताब में समय: 1 मिनट, 1 पृष्ठ पर/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '2, 1 मिनट, 1 निशान पर जाएँ' }))
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(2)
  rerender(view('en'))
  expect(screen.getByRole('button', { name: 'Go to 2, 1 min, 1 marked' })).toBeInTheDocument()
})

it('localizes book comparison results in place and rechecks the original evidence before opening', async () => {
  const api = vi.fn(async ({ path }: { path: string }) => ({
    status: 200,
    body: path.endsWith('/recheck')
      ? citation
      : {
          query: 'original question',
          sources: [
            { document_id: 1, title, status: 'candidate', passage: citation },
            { document_id: 2, title: 'Second book', status: 'no-match', passage: null }
          ]
        }
  }))
  vi.stubGlobal('jarvis', { api })
  const onOpen = vi.fn()
  const docs = [
    { id: 1, title },
    { id: 2, title: 'Second book' }
  ]
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BookComparison docs={docs} onOpen={onOpen} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.click(screen.getByRole('checkbox', { name: title }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Second book' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Comparison topic or question' }), {
    target: { value: 'original question' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Compare selected books' }))
  expect(await screen.findByText(quote)).toBeInTheDocument()
  rerender(view('hi'))
  expect(screen.getByRole('textbox', { name: 'तुलना का विषय या सवाल' })).toHaveValue(
    'original question'
  )
  expect(screen.getByRole('checkbox', { name: title })).toBeChecked()
  expect(screen.getByText(quote)).toBeInTheDocument()
  expect(screen.getByText(/इससे यह साबित नहीं होता/)).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'दोबारा जाँचकर पृष्ठ 2 खोलें' }))
  await vi.waitFor(() => expect(onOpen).toHaveBeenCalledExactlyOnceWith(citation))
  rerender(view('en'))
  expect(screen.getByRole('button', { name: 'Recheck and open page 2' })).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(2)
})
