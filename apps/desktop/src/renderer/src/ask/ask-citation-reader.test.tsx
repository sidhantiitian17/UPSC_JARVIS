import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { GateProvider, useGate } from '../gate/gate-host'
import { LibraryScreen } from '../screens/library-screen'
import { AskPanel } from './ask-panel'

const { pageText, openPdf } = vi.hoisted(() => ({
  pageText: { second: '' },
  openPdf: vi.fn(async () => ({
    numPages: 3,
    destroy: () => undefined,
    getPage: async (page: number) => ({
      baseWidth: 600,
      render: async (_canvas: HTMLCanvasElement, layer: HTMLElement) => {
        layer.textContent = page === 2 ? pageText.second : 'Other page text.'
      }
    })
  }))
}))
vi.mock('../reader/pdfjs-engine', () => ({ pdfjsEngine: { open: openPdf } }))

const cue = 'The Speaker certifies'
const passage = `Context. ${cue} a money bill. Other context.`
const citation = {
  document_id: 7,
  chunk_id: 12,
  source_digest: 'a'.repeat(64),
  book_sha256: '0'.repeat(64),
  page: 2,
  ordinal: 0,
  char_start: 0,
  char_end: passage.length,
  quote: passage
}
const doc = {
  id: 7,
  title: 'Offline polity fixture',
  page_count: 3,
  last_page: 3,
  scanned: false
}

function Study(): React.JSX.Element {
  const { requestPrivacyDelete } = useGate()
  return (
    <>
      <button
        onClick={() =>
          requestPrivacyDelete({
            id: 'ask_history',
            title: 'Ask your books history',
            count: 1,
            warning: 'Remove saved local history.',
            onConfirm: async () => true
          })
        }
      >
        Clear Ask history
      </button>
      <LibraryScreen />
    </>
  )
}

function setup(
  text: string,
  options: { recheckFails?: boolean; differentBytes?: boolean } = {}
): { api: ReturnType<typeof vi.fn>; layout: string[] } {
  pageText.second = text
  openPdf.mockClear()
  const layout: string[] = []
  vi.stubGlobal('crypto', {
    subtle: {
      digest: vi.fn(async () => new Uint8Array(32).fill(options.differentBytes ? 1 : 0).buffer)
    }
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(10, 20, 300, 400)
  )
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value: function (this: Range) {
      layout.push(this.toString())
      return [new DOMRect(20, 40, this.toString() === cue ? 70 : 170, 10)]
    }
  })
  const api = vi.fn(async ({ path }: { path: string }) => {
    const ok = (body: unknown): { status: number; body: unknown } => ({ status: 200, body })
    if (path === '/sessions/awaiting-gate' || path === '/sessions/active') return ok(null)
    if (path === '/ask/chats') return ok({ chats: [] })
    if (path === '/ask')
      return ok({
        id: 1,
        chat_id: 'a'.repeat(32),
        question: 'Money bills?',
        status: 'answered',
        sentences: [{ text: 'The Speaker certifies it.', source: 'S1', quote: cue }],
        passages: [
          {
            id: 'S1',
            document_id: doc.id,
            title: doc.title,
            page: 2,
            paragraph: 1,
            text: passage,
            citation
          }
        ],
        related: [],
        dropped: 0,
        gone: 0
      })
    if (path === '/library/documents') return ok([doc])
    if (path === '/library/documents/7') return ok(doc)
    if (path === '/library/documents/7/file') return ok({ base64: 'JVBERg==' })
    if (path === '/library/compare/recheck')
      return options.recheckFails
        ? { status: 409, body: { detail: 'The selected indexed source changed.' } }
        : ok(citation)
    return { status: 404, body: null }
  })
  Object.defineProperty(window, 'jarvis', {
    configurable: true,
    value: { api, status: async () => ({ ready: true }) }
  })
  render(
    <MemoryRouter initialEntries={['/ask-test']}>
      <GateProvider>
        <Routes>
          <Route path="/ask-test" element={<AskPanel />} />
          <Route path="/study" element={<Study />} />
        </Routes>
      </GateProvider>
    </MemoryRouter>
  )
  return { api, layout }
}

afterEach(() => {
  cleanup()
  delete (window as unknown as { jarvis?: unknown }).jarvis
  delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function openAnswerCitation(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup({ delay: null })
  await user.type(await screen.findByRole('textbox', { name: 'Your question' }), 'Money bills?')
  await user.click(screen.getByRole('button', { name: 'Ask' }))
  await user.click(
    await screen.findByRole('button', { name: 'Open Offline polity fixture, page 2, paragraph 1' })
  )
  return user
}

it('opens the actual reader at the verified Ask page and paints only the selected quote', async () => {
  const { api, layout } = setup(passage)
  const user = await openAnswerCitation()
  expect(await screen.findByRole('spinbutton', { name: 'Page number' })).toHaveValue(2)
  expect(await screen.findByText('Unique on-page text-layer match.')).toBeInTheDocument()
  expect(screen.getAllByTestId('citation-highlight-rect')).toHaveLength(1)
  expect(screen.getByTestId('citation-highlight-rect')).toHaveStyle({ width: '70px' })
  expect(layout).toEqual([passage, cue])
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      path: '/library/compare/recheck',
      body: { document_id: 7, chunk_id: 12, source_digest: citation.source_digest }
    })
  )
  expect(screen.queryByRole('article', { name: 'Money bills?' })).toBeNull()

  await user.click(screen.getByRole('button', { name: 'Clear Ask history' }))
  const dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }))
  expect(screen.queryByRole('region', { name: 'Verified selected source' })).toBeNull()
  expect(screen.queryByTestId('citation-highlight-rect')).toBeNull()
})

it.each([cue, `${passage} Same words elsewhere: ${cue}.`])(
  'opens verified page but does not paint a missing or repeated citation on %s',
  async (text) => {
    const { layout } = setup(text)
    await openAnswerCitation()
    expect(await screen.findByRole('spinbutton', { name: 'Page number' })).toHaveValue(2)
    expect(await screen.findByText(/exact line could not be located/i)).toBeInTheDocument()
    expect(screen.queryByTestId('citation-highlight-rect')).toBeNull()
    expect(layout).toEqual([])
  }
)

it.each([
  [{ recheckFails: true }, /indexed source changed/i],
  [{ differentBytes: true }, /edition differs/i]
] as const)('refuses a changed citation or loaded edition (%j)', async (options, refusal) => {
  setup(passage, options)
  await openAnswerCitation()
  expect(await screen.findByRole('alert')).toHaveTextContent(refusal)
  expect(openPdf).not.toHaveBeenCalled()
  expect(screen.queryByTestId('citation-highlight-rect')).toBeNull()
  expect(screen.queryByRole('region', { name: 'Verified selected source' })).toBeNull()
})
