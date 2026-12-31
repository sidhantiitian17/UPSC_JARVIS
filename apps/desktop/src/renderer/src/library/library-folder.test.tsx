import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import { LibraryScreen } from '../screens/library-screen'

const book = (id: number, title: string): Record<string, unknown> => ({
  id,
  title,
  path: `C:\\books\\${title}.pdf`,
  page_count: 120,
  scanned: false,
  chunks: 340,
  last_page: 1
})

let docs: Record<string, unknown>[]
let folder: Record<string, unknown>
let topics: Record<string, unknown>[]
let missing: number[]
let blocked: string | null
let relocate: { status: number; body: unknown }
let revision: string
let api: Mock

beforeEach(() => {
  docs = [book(1, 'Polity')]
  topics = []
  missing = []
  blocked = null
  revision = 'a'.repeat(64)
  relocate = { status: 200, body: { document_id: 1, path: 'D:\\polity.pdf' } }
  folder = {
    folder: 'C:\\books',
    enabled: true,
    state: 'watching',
    current: null,
    waiting: 0,
    limited: false,
    checked_at: null,
    counts: {},
    files: []
  }
  api = vi.fn(async ({ method, path, body }) => {
    const ok = (value: unknown): object => ({ status: 200, body: value })
    if (path === '/library/documents') return ok(docs)
    if (path === '/library/missing-files') return ok(missing)
    if (path === '/library/topics') return ok(topics)
    if (path === '/library/documents/1/topics') {
      topics = topics.map((t) => ({ ...t, state: 'accepted' }))
      return ok(topics)
    }
    if (path === '/library/documents/1/relocate') {
      if (relocate.status === 200) missing = []
      return relocate
    }
    if (path === '/library/documents/1/removal')
      return ok({
        document_id: 1,
        title: 'Polity',
        path: 'C:\\books\\Polity.pdf',
        goes: [{ label: 'Review cards with their history', count: 1200 }],
        stays: ['The PDF file itself.'],
        blocked,
        revision
      })
    if (path === '/library/documents/1' && method === 'DELETE') {
      if (body.revision !== 'b'.repeat(64)) {
        revision = 'b'.repeat(64)
        return { status: 409, body: { detail: 'Read the new list first.' } }
      }
      docs = []
      return ok({ removed: true })
    }
    if (path === '/library/ingest') {
      if (method === 'PUT')
        folder = { ...folder, state: body.enabled ? 'watching' : 'paused', ...body }
      return ok(folder)
    }
    if (path === '/library/ingest/check') return ok(folder)
    if (path === '/library/drive-connect') {
      if (method !== 'POST')
        return ok({
          connected: false,
          folder: null,
          source: 'local_synced_folder',
          google_sign_in: 'not_used',
          scan: null,
          ingest: folder
        })
      folder = { ...folder, folder: body.folder, state: 'watching', enabled: true }
      return ok({
        connected: true,
        folder: body.folder,
        source: 'local_synced_folder',
        google_sign_in: 'not_used',
        scan: {
          pdfs: 5,
          ncert_pdfs: 4,
          other_pdfs: 1,
          limited: false,
          books: [
            {
              ncert_class: 11,
              ncert_code: 'kegy2',
              files: 2,
              chapter_files: ['kegy211.pdf', 'kegy212.pdf']
            },
            { ncert_class: 12, ncert_code: null, files: 1, chapter_files: [] }
          ]
        },
        ingest: folder
      })
    }
    if (path === '/library/recently-removed') return ok([])
    if (path === '/settings') return ok({})
    if (path.startsWith('/library/search'))
      return ok([
        { id: 5, document_id: 1, page: 42, char_start: 0, char_end: 9, text: 'Article 14' }
      ])
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    api,
    pickPdf: async () => 'D:\\polity.pdf',
    pickFolder: async () => 'D:\\new'
  }
})
afterEach(() => {
  vi.useRealTimers()
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

const sent = (method: string, path: string): unknown[] =>
  api.mock.calls.filter(([r]) => r.method === method && r.path === path).map(([r]) => r.body)

it('shows what happened to every file and retries failed ones', async () => {
  folder = {
    ...folder,
    counts: { added: 1, duplicate: 1, failed: 1 },
    files: [
      ['bad.pdf', 'failed', 'This PDF could not be read.'],
      ['Polity.pdf', 'added', ''],
      ['copy.pdf', 'duplicate', 'Same file as “Polity”.']
    ].map(([name, status, message]) => ({
      path: `C:\\books\\${name}`,
      name,
      status,
      message,
      document_id: null,
      updated_at: ''
    }))
  }
  render(<LibraryScreen />)
  const list = await screen.findByLabelText('Files in the library folder', undefined, {
    timeout: 15_000 // the first render of the file is slow on a busy machine
  })
  expect(within(list).getByText('This PDF could not be read.')).toBeInTheDocument()
  expect(screen.getByText('Added: 1 · Already in library: 1 · Failed: 1')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Check now and retry failed' }))
  expect(sent('POST', '/library/ingest/check')).toEqual([{ retry_failed: true }])
})

it('refreshes the books when the folder brought a new one', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  render(<LibraryScreen />)
  await screen.findByRole('button', { name: 'Pause import' })
  docs = [...docs, book(2, 'Geography')]
  folder = { ...folder, counts: { added: 1 } }
  await vi.advanceTimersByTimeAsync(4100)
  expect(await screen.findByRole('button', { name: 'Open Geography' })).toBeInTheDocument()
})

it('pauses import and lets the owner choose a folder', async () => {
  folder = { ...folder, folder: null, state: 'no_folder' }
  render(<LibraryScreen />)
  const choose = await screen.findByRole('button', { name: 'Choose library folder' })
  folder = { ...folder, folder: 'D:\\new' }
  await userEvent.click(choose)
  expect(sent('PUT', '/settings')).toEqual([{ library_path: 'D:\\new' }])
  await userEvent.click(await screen.findByRole('button', { name: 'Pause import' }))
  expect(await screen.findByText(/Automatic import is paused/)).toBeInTheDocument()
})

it('connects a synced Drive folder in one pick and shows detected NCERT books', async () => {
  folder = { ...folder, folder: null, state: 'no_folder' }
  render(<LibraryScreen />)
  expect(await screen.findByText(/Jarvis does not sign in to Google/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Connect Drive folder' }))
  expect(sent('POST', '/library/drive-connect')).toEqual([{ folder: 'D:\\new' }])
  expect(sent('PUT', '/settings')).toEqual([])
  expect(
    await screen.findByText(/5 PDFs found · 4 detected as NCERT · 1 other/)
  ).toBeInTheDocument()
  const books = screen.getByLabelText('Detected NCERT books')
  expect(within(books).getByText(/Class 11/)).toHaveTextContent('kegy2')
  expect(within(books).getByText(/Class 11/)).toHaveTextContent('2 chapter files')
  // The real machine-drafted tag bundle joins by book code.
  await waitFor(() =>
    expect(within(books).getByText(/Class 11/)).toHaveTextContent(
      /\d+ PYQs tagged to this book \(machine draft, not owner-verified\)/
    )
  )
  expect(within(books).getByText(/Class 12/)).toHaveTextContent('no book code')
})

it('opens the page of a search result', async () => {
  render(<LibraryScreen />)
  await userEvent.type(await screen.findByRole('searchbox'), 'article{enter}')
  await userEvent.click(await screen.findByRole('button', { name: 'Open Polity at page 42' }))
  expect(await screen.findByRole('button', { name: /back to library/i })).toBeInTheDocument()
})

it('lists what goes with a book and removes it only after a fresh confirmation', async () => {
  render(<LibraryScreen />)
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Polity' }))
  const panel = screen.getByRole('group', { name: 'Remove Polity' })
  expect(
    await within(panel).findByText(/Review cards with their history: 1,200/)
  ).toBeInTheDocument()
  const go = within(panel).getByRole('button', { name: 'Remove book' })
  expect(go).toBeDisabled()
  await userEvent.click(within(panel).getByRole('checkbox'))
  await userEvent.click(go)
  expect(await within(panel).findByRole('alert')).toHaveTextContent('Read the new list first.')
  await waitFor(() => expect(within(panel).getByRole('checkbox')).not.toBeChecked())
  await userEvent.click(within(panel).getByRole('checkbox'))
  await userEvent.click(within(panel).getByRole('button', { name: 'Remove book' }))
  expect(await screen.findByText(/Removed “Polity”/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Open Polity' })).not.toBeInTheDocument()
})

it('does not offer removal while the book is in use', async () => {
  blocked = 'A study session is running on this book.'
  render(<LibraryScreen />)
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Polity' }))
  expect(await screen.findByText(blocked)).toBeInTheDocument()
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Remove book' })).toBeDisabled()
})

it('finds a moved file, and says when it is another one', async () => {
  missing = [1]
  const good = relocate
  relocate = { status: 409, body: { detail: 'That is a different file.' } }
  render(<LibraryScreen />)
  const find = await screen.findByRole('button', { name: 'Find file for Polity' })
  await userEvent.click(find)
  expect(await screen.findByRole('alert')).toHaveTextContent('That is a different file.')
  relocate = good
  await userEvent.click(find)
  await waitFor(() => expect(find).not.toBeInTheDocument())
})

it('accepts a topic only when the owner says so', async () => {
  topics = [
    { document_id: 1, node_id: 'n0', title: 'Federalism', state: 'suggested', source: 'words' }
  ]
  render(<LibraryScreen />)
  const accept = await screen.findByRole('button', { name: 'Accept topic Federalism' })
  expect(sent('POST', '/library/documents/1/topics')).toEqual([])
  await userEvent.click(accept)
  expect(sent('POST', '/library/documents/1/topics')).toEqual([{ node_id: 'n0', action: 'accept' }])
  expect(await screen.findByRole('button', { name: 'Remove topic Federalism' })).toBeInTheDocument()
})
