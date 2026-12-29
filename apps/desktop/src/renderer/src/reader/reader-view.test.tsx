import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReaderView } from './reader-view'
import { LocaleProvider } from '../i18n/locale-context'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { IDLE } from '../timer/timer-machine'
import type { PdfEngine } from './pdf-engine'

// Every test supplies a fake engine; keep the unused production PDF worker out of this unit suite.
vi.mock('./pdfjs-engine', () => ({
  pdfjsEngine: {
    open: () => {
      throw new Error('Expected injected test engine')
    }
  }
}))

const DOC = {
  id: 7,
  title: 'Polity',
  path: 'p.pdf',
  page_count: 10,
  scanned: false,
  chunks: 20,
  last_page: 4
}
const PDF_B64 = Buffer.from('%PDF-fake').toString('base64')

function fakeEngine(over: { open?: PdfEngine['open'] } = {}): {
  engine: PdfEngine
  renders: { page: number; scale: number }[]
} {
  const renders: { page: number; scale: number }[] = []
  const engine: PdfEngine = {
    open:
      over.open ??
      (async () => ({
        numPages: 10,
        destroy: vi.fn(),
        getPage: async (n: number) => ({
          baseWidth: 600,
          render: async (_c: HTMLCanvasElement, _t: HTMLElement, scale: number) => {
            renders.push({ page: n, scale })
          }
        })
      }))
  }
  return { engine, renders }
}

function setup(
  doc = DOC,
  fileRes: { status: number; body: unknown } | null = null,
  mods: unknown = null
): {
  api: ReturnType<typeof vi.fn>
} {
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    if (req.path === '/mods') return { status: 200, body: await mods }
    if (req.path === `/library/documents/${doc.id}`) return { status: 200, body: doc }
    if (req.path === `/library/documents/${doc.id}/file`)
      return fileRes ?? { status: 200, body: { contentType: 'application/pdf', base64: PDF_B64 } }
    if (req.path === '/sessions/active') return { status: 200, body: null }
    if (req.path.includes('/chunks')) return { status: 200, body: [] }
    if (req.method === 'PUT' && req.path.endsWith('/position'))
      return { status: 200, body: { ...doc, last_page: (req.body as { page: number }).page } }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return { api }
}

beforeEach(() => {
  vi.useRealTimers()
})
afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

const lastPage = (renders: { page: number }[]): number | undefined => renders.at(-1)?.page

describe('ReaderView', () => {
  it('opens on the last saved page and shows the position', async () => {
    setup()
    const { engine, renders } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    await waitFor(() => expect(lastPage(renders)).toBe(4))
    expect(screen.getByRole('spinbutton', { name: /page number/i })).toHaveValue(4)
    expect(screen.getByText(/of 10/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /polity/i })).toBeInTheDocument()
  })

  it('brings itself into view when a book is opened far down the Study screen', async () => {
    setup()
    const { engine, renders } = fakeEngine()
    const scrolled: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
      return Promise.resolve() // as Chromium does; React must not take it for a cleanup
    } as typeof original
    try {
      const { container, unmount } = render(
        <ReaderView documentId={7} engine={engine} onBack={() => {}} />
      )
      await waitFor(() => expect(lastPage(renders)).toBe(4))
      await userEvent.click(screen.getByRole('button', { name: /next page/i }))
      await waitFor(() => expect(lastPage(renders)).toBe(5))
      expect(scrolled).toEqual([container.querySelector('.reader-screen')])
      unmount()
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it('opens a textless scanned book for reading only', async () => {
    const { api } = setup({ ...DOC, scanned: true, chunks: 0 })
    const { engine, renders } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    await waitFor(() => expect(lastPage(renders)).toBe(4))
    expect(await screen.findByText(/^Reading only\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /set start bookmark/i })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /next page/i }))
    await waitFor(() => expect(lastPage(renders)).toBe(5))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'PUT', path: '/library/documents/7/position' })
      )
    )
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', path: '/sessions' })
    )
  })

  it('offers bookmarks, but no exact-quotation tools, on marked OCR text', async () => {
    const { api } = setup({ ...DOC, scanned: true, chunks: 12 })
    const answer = api.getMockImplementation()!
    api.mockImplementation(async (req) =>
      req.path.endsWith('/pages/4/chunks')
        ? {
            status: 200,
            body: [
              {
                id: 9,
                page: 4,
                ordinal: 0,
                text: 'Machine words',
                char_start: 0,
                char_end: 13,
                text_source: 'ocr',
                confidence: 83.6
              }
            ]
          }
        : answer(req)
    )
    const { engine } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    expect(await screen.findByText('OCR text · confidence 84%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /set start bookmark/i })).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: /annotate|practice recall|ask from|related/i })
    ).toBeNull()
    expect(screen.queryByText(/^Reading only\./)).toBeNull()
  })

  it('goes to next and previous pages and stops at the ends', async () => {
    setup({ ...DOC, last_page: 10 })
    const { engine, renders } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    await waitFor(() => expect(lastPage(renders)).toBe(10))
    expect(screen.getByRole('button', { name: /next page/i })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: /previous page/i }))
    await waitFor(() => expect(lastPage(renders)).toBe(9))
  })

  it('jumps to a typed page and clamps out-of-range input', async () => {
    setup()
    const { engine, renders } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    await waitFor(() => expect(lastPage(renders)).toBe(4))
    const input = screen.getByRole('spinbutton', { name: /page number/i })
    await userEvent.clear(input)
    await userEvent.type(input, '99{enter}')
    await waitFor(() => expect(lastPage(renders)).toBe(10))
  })

  it('supports keyboard navigation', async () => {
    setup()
    const { engine, renders } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    await waitFor(() => expect(lastPage(renders)).toBe(4))
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(lastPage(renders)).toBe(5))
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    await waitFor(() => expect(lastPage(renders)).toBe(3))
  })

  it('zooms in and out within limits', async () => {
    setup()
    const { engine, renders } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    await waitFor(() => expect(renders.length).toBeGreaterThan(0))
    for (let i = 0; i < 20; i++)
      await userEvent.click(screen.getByRole('button', { name: /zoom in/i }))
    await waitFor(() => expect(renders.at(-1)?.scale).toBe(3))
    expect(screen.getByRole('button', { name: /zoom in/i })).toBeDisabled()
    for (let i = 0; i < 30; i++)
      await userEvent.click(screen.getByRole('button', { name: /zoom out/i }))
    await waitFor(() => expect(renders.at(-1)?.scale).toBe(0.5))
  })

  it('saves the reading position after the page changes', async () => {
    const { api } = setup()
    const { engine, renders } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    await waitFor(() => expect(lastPage(renders)).toBe(4))
    await userEvent.click(screen.getByRole('button', { name: /next page/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/library/documents/7/position',
        body: { page: 5 }
      })
    )
  })

  it('shows pages inverted in dark mode and lets the owner turn that off', async () => {
    setup()
    const { engine } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    const stage = await screen.findByTestId('page-stage')
    expect(stage).toHaveAttribute('data-invert', 'true')
    await userEvent.click(screen.getByRole('button', { name: /dark pages/i }))
    expect(stage).toHaveAttribute('data-invert', 'false')
  })

  it('shows a friendly error and a way back when the PDF cannot be opened', async () => {
    setup()
    const onBack = vi.fn()
    const { engine } = fakeEngine({
      open: async () => {
        throw new Error('Invalid PDF structure')
      }
    })
    render(<ReaderView documentId={7} engine={engine} onBack={onBack} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not open/i)
    await userEvent.click(screen.getByRole('button', { name: /back to library/i }))
    expect(onBack).toHaveBeenCalled()
  })

  it('shows the sidecar message when the file has moved', async () => {
    setup(DOC, { status: 410, body: { detail: 'The PDF file has been moved or deleted.' } })
    const { engine } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/moved or deleted/i)
  })

  it('does not offer bookmarks when the local PDF changed since import', async () => {
    setup(DOC, { status: 409, body: { detail: 'Add the new version to the library.' } })
    const { engine } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/add the new version/i)
    expect(screen.queryByRole('complementary', { name: /bookmarks/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /back to library/i })).toBeEnabled()
  })

  it('locks the page area when the focus timer expired during a session, keeping bookmarks usable', async () => {
    setup()
    const { engine } = fakeEngine()
    const expired: TimerApi = {
      state: { status: 'expired', kind: 'focus', totalMs: 3_000_000, focusedMs: 3_000_000 },
      clock: '00:00',
      focusedSeconds: 3000,
      minutes: { focus: 50, break: 10 },
      startFocus: () => {},
      startBreak: () => {},
      pause: () => {},
      resume: () => {},
      stop: () => {}
    }
    render(
      <TimerContext.Provider value={expired}>
        <ReaderView documentId={7} engine={engine} onBack={() => {}} />
      </TimerContext.Provider>
    )
    expect(await screen.findByRole('alertdialog', { name: /time is up/i })).toBeInTheDocument()
    expect(screen.getByText(/highlighted finish card/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /next page/i })).toBeDisabled()
    expect(screen.getByRole('complementary', { name: /bookmarks/i })).toBeInTheDocument()
  })

  it('does not lock when the timer is idle', async () => {
    setup()
    const { engine, renders } = fakeEngine()
    const idle: TimerApi = {
      state: IDLE,
      clock: '50:00',
      focusedSeconds: 0,
      minutes: { focus: 50, break: 10 },
      startFocus: () => {},
      startBreak: () => {},
      pause: () => {},
      resume: () => {},
      stop: () => {}
    }
    render(
      <TimerContext.Provider value={idle}>
        <ReaderView documentId={7} engine={engine} onBack={() => {}} />
      </TimerContext.Provider>
    )
    await waitFor(() => expect(renders.length).toBeGreaterThan(0))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})

it('does not persist PDF position changes from outside, modified, editable or inert keyboard events', async () => {
  const { api } = setup()
  const { engine, renders } = fakeEngine()
  const layout = (inert = false): React.JSX.Element => (
    <>
      <button>Other navigation</button>
      <div inert={inert}>
        <ReaderView documentId={7} engine={engine} onBack={() => {}} />
      </div>
    </>
  )
  const { rerender } = render(layout())
  await waitFor(() => expect(lastPage(renders)).toBe(4))
  screen.getByRole('button', { name: 'Other navigation' }).focus()
  await userEvent.keyboard('{ArrowRight}')
  await new Promise((resolve) => setTimeout(resolve, 350))
  expect(api.mock.calls.filter(([req]) => req.path.endsWith('/position'))).toHaveLength(0)
  expect(lastPage(renders)).toBe(4)
  const viewer = screen.getByRole('region', { name: 'PDF page viewer' })
  viewer.focus()
  for (const flags of [
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
    { repeat: true },
    { isComposing: true }
  ]) {
    fireEvent.keyDown(viewer, { key: 'ArrowRight', ...flags })
  }
  for (const tag of ['textarea', 'select', 'div']) {
    const editable = document.createElement(tag)
    if (tag === 'div') editable.setAttribute('contenteditable', 'true')
    viewer.appendChild(editable)
    editable.focus()
    fireEvent.keyDown(editable, { key: 'PageDown' })
    editable.remove()
  }
  rerender(layout(true))
  fireEvent.keyDown(viewer, { key: 'ArrowRight' })
  await new Promise((resolve) => setTimeout(resolve, 350))
  expect(lastPage(renders)).toBe(4)
  expect(api.mock.calls.filter(([req]) => req.path.endsWith('/position'))).toHaveLength(0)
  rerender(layout())
  viewer.focus()
  await userEvent.keyboard('{ArrowRight}')
  await waitFor(() => expect(lastPage(renders)).toBe(5))
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/library/documents/7/position',
      body: { page: 5 }
    })
  )
})

it('keeps native page scrolling until the PDF viewport reaches its edge', async () => {
  setup()
  const { engine, renders } = fakeEngine()
  render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
  await waitFor(() => expect(lastPage(renders)).toBe(4))
  const viewer = screen.getByRole('region', { name: 'PDF page viewer' })
  viewer.focus()
  Object.defineProperties(viewer, {
    scrollHeight: { value: 800, configurable: true },
    clientHeight: { value: 300, configurable: true }
  })
  expect(fireEvent.keyDown(viewer, { key: 'PageDown' })).toBe(true)
  expect(lastPage(renders)).toBe(4)
  viewer.scrollTop = 500
  expect(fireEvent.keyDown(viewer, { key: 'PageDown' })).toBe(false)
  await waitFor(() => expect(lastPage(renders)).toBe(5))
})

it('applies approved default zoom and compact density without losing reader controls', async () => {
  setup(DOC, null, {
    profile: {
      today_priority: 'balanced',
      reader_default_zoom: '125',
      reader_density: 'compact',
      theme: null
    },
    revision: 'a',
    can_undo: false,
    pending: null
  })
  const { engine, renders } = fakeEngine()
  render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
  await waitFor(() => expect(renders.at(-1)?.scale).toBe(1.25))
  expect(
    screen.getByRole('region', { name: 'PDF page viewer' }).closest('section')
  ).toHaveAttribute('data-reader-density', 'compact')
  const viewer = screen.getByRole('region', { name: 'PDF page viewer' })
  expect(viewer.closest('.reader-workspace')).toContainElement(
    screen.getByRole('complementary', { name: 'Bookmarks' })
  )
  expect(viewer.closest('.reader-screen')).toContainElement(
    screen.getByRole('button', { name: 'Fit width' })
  )
  expect(screen.getByRole('button', { name: 'Fit width' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Next page' })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
  await waitFor(() => expect(renders.at(-1)?.scale).toBe(1.5))
  window.dispatchEvent(new Event('jarvis:mods-changed'))
  await waitFor(() => expect(renders.at(-1)?.scale).toBe(1.5))
})

it('does not overwrite a manual zoom while the initial profile is still loading', async () => {
  let resolveProfile: (value: unknown) => void = () => {}
  setup(
    DOC,
    null,
    new Promise((resolve) => {
      resolveProfile = resolve
    })
  )
  const { engine, renders } = fakeEngine()
  render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
  await waitFor(() => expect(renders.at(-1)?.scale).toBe(1))
  await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
  await waitFor(() => expect(renders.at(-1)?.scale).toBe(1.25))
  await act(async () =>
    resolveProfile({
      profile: {
        today_priority: 'balanced',
        reader_default_zoom: '100',
        reader_density: 'compact',
        theme: null
      },
      revision: 'a',
      can_undo: false,
      pending: null
    })
  )
  await waitFor(() =>
    expect(
      screen.getByRole('region', { name: 'PDF page viewer' }).closest('section')
    ).toHaveAttribute('data-reader-density', 'compact')
  )
  expect(renders.at(-1)?.scale).toBe(1.25)
})

it('opens an ordinary reader and bookmarks while edition hashing is still pending', async () => {
  const { api } = setup()
  const original = api.getMockImplementation()!
  api.mockImplementation((req) =>
    req.path.includes('/pages/') && req.path.endsWith('/chunks')
      ? Promise.resolve({
          status: 200,
          body: [
            { id: 1, page: 4, ordinal: 0, text: 'Synthetic paragraph', char_start: 0, char_end: 19 }
          ]
        })
      : original(req)
  )
  let finish!: (value: ArrayBuffer) => void
  vi.stubGlobal('crypto', {
    subtle: {
      digest: vi.fn(
        () =>
          new Promise<ArrayBuffer>((resolve) => {
            finish = resolve
          })
      )
    }
  })
  try {
    const { engine, renders } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    expect(await screen.findByRole('complementary', { name: /bookmarks/i })).toBeInTheDocument()
    expect(await screen.findByText('Synthetic paragraph')).toBeInTheDocument()
    expect(lastPage(renders)).toBe(4)
    expect(
      screen.queryByRole('button', { name: 'Related PYQs from paragraph 1' })
    ).not.toBeInTheDocument()
    finish(new Uint8Array(32).buffer)
    expect(
      await screen.findByRole('button', { name: 'Related PYQs from paragraph 1' })
    ).toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('keeps ordinary bookmark controls available when WebCrypto refuses hashing', async () => {
  const { api } = setup()
  const original = api.getMockImplementation()!
  api.mockImplementation((req) =>
    req.path.includes('/pages/') && req.path.endsWith('/chunks')
      ? Promise.resolve({
          status: 200,
          body: [
            { id: 1, page: 4, ordinal: 0, text: 'Synthetic paragraph', char_start: 0, char_end: 19 }
          ]
        })
      : original(req)
  )
  vi.stubGlobal('crypto', {
    subtle: {
      digest: vi.fn(async () => {
        throw new Error('Hash unavailable')
      })
    }
  })
  try {
    const { engine } = fakeEngine()
    render(<ReaderView documentId={7} engine={engine} onBack={() => {}} />)
    expect(await screen.findByRole('complementary', { name: /bookmarks/i })).toBeInTheDocument()
    expect(await screen.findByText('Synthetic paragraph')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /set start bookmark/i })).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: 'Related PYQs from paragraph 1' })
    ).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('opens a verified cited page, highlights only measured text, and clears on navigation', async () => {
  const { api } = setup()
  const original = api.getMockImplementation()!
  const quote = 'target passage'
  const citation = {
    document_id: 7,
    chunk_id: 3,
    source_digest: 'a'.repeat(64),
    book_sha256: '0'.repeat(64),
    page: 2,
    ordinal: 0,
    char_start: 10,
    char_end: 24,
    quote
  }
  api.mockImplementation((req) =>
    req.path === '/library/compare/recheck'
      ? Promise.resolve({ status: 200, body: citation })
      : original(req)
  )
  vi.stubGlobal('crypto', { subtle: { digest: vi.fn(async () => new Uint8Array(32).buffer) } })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(10, 20, 300, 400)
  )
  const previous = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects')
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    writable: true,
    value: vi.fn(() => [new DOMRect(20, 40, 80, 10)])
  })
  const { engine } = fakeEngine({
    open: async () => ({
      numPages: 10,
      destroy: vi.fn(),
      getPage: async (n) => ({
        baseWidth: 600,
        render: async (_canvas, text) => {
          text.textContent = n === 2 ? 'Before target passage after' : 'Other page text'
        }
      })
    })
  })
  try {
    const timer: TimerApi = {
      state: IDLE,
      clock: '50:00',
      focusedSeconds: 0,
      minutes: { focus: 50, break: 10 },
      startFocus: () => {},
      startBreak: () => {},
      pause: () => {},
      resume: () => {},
      stop: () => {}
    }
    const layout = (state: TimerApi['state'], locale: 'en' | 'hi' = 'en'): React.JSX.Element => (
      <LocaleProvider locale={locale}>
        <TimerContext.Provider value={{ ...timer, state }}>
          <ReaderView
            documentId={7}
            engine={engine}
            onBack={() => {}}
            initialPage={2}
            initialCitation={citation}
          />
        </TimerContext.Provider>
      </LocaleProvider>
    )
    const view = render(layout(IDLE))
    expect(
      await screen.findByRole('region', { name: 'Verified selected source' })
    ).toBeInTheDocument()
    expect(await screen.findByText(/unique on-page text-layer match/i)).toBeInTheDocument()
    expect(screen.getByTestId('citation-highlight-rect')).toHaveStyle({
      left: '10px',
      top: '20px',
      width: '80px',
      height: '10px'
    })
    const beforeLocaleSwitch = api.mock.calls.length
    view.rerender(layout(IDLE, 'hi'))
    expect(screen.getByRole('region', { name: 'सत्यापित चयनित स्रोत' })).toHaveTextContent(quote)
    expect(screen.getByTestId('citation-highlight-rect')).toHaveStyle({ left: '10px' })
    expect(api).toHaveBeenCalledTimes(beforeLocaleSwitch)
    view.rerender(layout(IDLE))
    expect(screen.getByRole('region', { name: 'Verified selected source' })).toHaveTextContent(
      quote
    )
    expect(api).toHaveBeenCalledTimes(beforeLocaleSwitch)
    view.rerender(
      layout({ status: 'expired', kind: 'focus', totalMs: 3_000_000, focusedMs: 3_000_000 })
    )
    expect(screen.queryByTestId('citation-highlight-rect')).not.toBeInTheDocument()
    expect(screen.getByRole('alertdialog', { name: /time is up/i })).toBeInTheDocument()
    view.rerender(layout(IDLE))
    expect(await screen.findByTestId('citation-highlight-rect')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.queryByTestId('citation-highlight-rect')).not.toBeInTheDocument()
  } finally {
    if (previous) Object.defineProperty(Range.prototype, 'getClientRects', previous)
    else delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('ignores a stale cited-page render after navigation and abstains when its text repeats', async () => {
  const { api } = setup()
  const original = api.getMockImplementation()!
  const citation = {
    document_id: 7,
    chunk_id: 3,
    source_digest: 'a'.repeat(64),
    book_sha256: '0'.repeat(64),
    page: 2,
    ordinal: 0,
    char_start: 0,
    char_end: 14,
    quote: 'target passage'
  }
  api.mockImplementation((req) =>
    req.path === '/library/compare/recheck'
      ? Promise.resolve({ status: 200, body: citation })
      : original(req)
  )
  vi.stubGlobal('crypto', { subtle: { digest: vi.fn(async () => new Uint8Array(32).buffer) } })
  let release: (() => void) | undefined
  let first = true
  const { engine } = fakeEngine({
    open: async () => ({
      numPages: 10,
      destroy: vi.fn(),
      getPage: async (n) => ({
        baseWidth: 600,
        render: async (_canvas, text) => {
          if (n === 2 && first) {
            first = false
            await new Promise<void>((resolve) => {
              release = resolve
            })
          }
          text.textContent = n === 2 ? 'target passage and target passage' : 'other page'
        }
      })
    })
  })
  try {
    render(
      <ReaderView
        documentId={7}
        engine={engine}
        onBack={() => {}}
        initialPage={2}
        initialCitation={citation}
      />
    )
    await waitFor(() => expect(release).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(screen.getByText('other page')).toBeInTheDocument())
    await act(async () => release!())
    expect(screen.queryByText('target passage and target passage')).not.toBeInTheDocument()
    expect(screen.queryByTestId('citation-highlight-rect')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(await screen.findByText(/on-page text match unavailable/i)).toBeInTheDocument()
    expect(screen.queryByTestId('citation-highlight-rect')).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('Hindi reader controls preserve loaded title and navigate the same numeric page', async () => {
  setup()
  const { engine, renders } = fakeEngine()
  render(
    <LocaleProvider locale="hi">
      <ReaderView documentId={7} engine={engine} onBack={() => {}} />
    </LocaleProvider>
  )
  await waitFor(() => expect(lastPage(renders)).toBe(4))
  expect(screen.getByRole('heading', { name: 'Polity' })).toBeVisible()
  expect(screen.getByRole('spinbutton', { name: 'पृष्ठ संख्या' })).toHaveValue(4)
  await userEvent.click(screen.getByRole('button', { name: 'अगला पृष्ठ' }))
  await waitFor(() => expect(lastPage(renders)).toBe(5))
  expect(screen.getByRole('spinbutton', { name: 'पृष्ठ संख्या' })).toHaveValue(5)
})

it('measures only the re-proved NCERT subspan, not its containing chunk', async () => {
  const { api } = setup()
  const original = api.getMockImplementation()!
  const revision = 'd'.repeat(64)
  const citation = {
    document_id: 7,
    chunk_id: 3,
    source_digest: 'a'.repeat(64),
    book_sha256: '0'.repeat(64),
    page: 2,
    ordinal: 0,
    char_start: 0,
    char_end: 31,
    quote: 'Before target passage after',
    ncert_receipt_reference: {
      request: { document_id: 7, expected_app_revision: revision },
      selected_quote: 'target passage',
      privacy_revision: 0,
      app_question_revision: revision
    }
  }
  api.mockImplementation((req) => {
    if (req.path === '/ncert-tags/receipt-preview')
      return Promise.resolve({
        status: 200,
        body: {
          classification: 'uncertain_candidate',
          passage: citation,
          selected_quote: 'target passage',
          app_question_revision: revision
        }
      })
    if (req.path === '/library/compare/recheck')
      return Promise.resolve({ status: 200, body: citation })
    return original(req)
  })
  vi.stubGlobal('crypto', { subtle: { digest: vi.fn(async () => new Uint8Array(32).buffer) } })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(10, 20, 300, 400)
  )
  const previous = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects')
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    writable: true,
    value: function (this: Range) {
      return [new DOMRect(20, 40, this.toString() === 'target passage' ? 50 : 130, 10)]
    }
  })
  const { engine } = fakeEngine({
    open: async () => ({
      numPages: 10,
      destroy: vi.fn(),
      getPage: async () => ({
        baseWidth: 600,
        render: async (_canvas, text) => {
          text.textContent = 'Before target passage after'
        }
      })
    })
  })
  try {
    render(
      <ReaderView
        documentId={7}
        engine={engine}
        onBack={() => {}}
        initialPage={2}
        initialCitation={citation}
      />
    )
    expect(await screen.findByText(/Tentative NCERT candidate/)).toBeInTheDocument()
    expect(await screen.findByTestId('citation-highlight-rect')).toHaveStyle({ width: '50px' })
    expect(
      api.mock.calls.filter(([req]) => req.path === '/ncert-tags/receipt-preview')
    ).toHaveLength(2)
  } finally {
    if (previous) Object.defineProperty(Range.prototype, 'getClientRects', previous)
    else delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('opens a re-proved multi-chunk NCERT span but measures only the exact local selected quote', async () => {
  const { api } = setup()
  const original = api.getMockImplementation()!
  const revision = 'd'.repeat(64)
  const first = {
    document_id: 7,
    chunk_id: 3,
    source_digest: 'a'.repeat(64),
    book_sha256: '0'.repeat(64),
    page: 2,
    ordinal: 0,
    char_start: 0,
    char_end: 13,
    quote: 'Before target'
  }
  const second = {
    ...first,
    chunk_id: 4,
    ordinal: 1,
    char_start: 14,
    char_end: 27,
    quote: 'passage after',
    source_digest: 'b'.repeat(64)
  }
  const span = {
    document_id: 7,
    book_sha256: first.book_sha256,
    page: 2,
    char_start: 7,
    char_end: 21,
    quote: 'target passage',
    members: [first, second],
    span_digest: 'e'.repeat(64)
  }
  const citation = {
    ...first,
    ncert_receipt_reference: {
      request: { document_id: 7, expected_app_revision: revision },
      selected_quote: span.quote,
      privacy_revision: 0,
      app_question_revision: revision,
      checked_span: span
    }
  }
  api.mockImplementation((req) => {
    if (req.path === '/ncert-tags/receipt-preview')
      return Promise.resolve({
        status: 200,
        body: {
          classification: 'uncertain_candidate',
          passage: first,
          selected_quote: span.quote,
          app_question_revision: revision,
          checked_span: span
        }
      })
    if (req.path === '/library/compare/recheck')
      return Promise.resolve({ status: 200, body: first })
    return original(req)
  })
  vi.stubGlobal('crypto', { subtle: { digest: vi.fn(async () => new Uint8Array(32).buffer) } })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(10, 20, 300, 400)
  )
  const previous = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects')
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    writable: true,
    value: function (this: Range) {
      return [new DOMRect(20, 40, this.toString() === span.quote ? 50 : 130, 10)]
    }
  })
  const { engine } = fakeEngine({
    open: async () => ({
      numPages: 10,
      destroy: vi.fn(),
      getPage: async () => ({
        baseWidth: 600,
        render: async (_canvas, text) => {
          text.textContent = 'Before target passage after'
        }
      })
    })
  })
  try {
    render(
      <ReaderView
        documentId={7}
        engine={engine}
        onBack={() => {}}
        initialPage={2}
        initialCitation={citation}
      />
    )
    expect(await screen.findByText(/2 checked paragraphs/)).toBeInTheDocument()
    expect(await screen.findByTestId('citation-highlight-rect')).toHaveStyle({ width: '50px' })
    expect(
      api.mock.calls.filter(([req]) => req.path === '/ncert-tags/receipt-preview')
    ).toHaveLength(2)
  } finally {
    if (previous) Object.defineProperty(Range.prototype, 'getClientRects', previous)
    else delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
