import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookTopic } from '../api/library-folder'
import { LocaleProvider } from '../i18n/locale-context'
import { LibraryScreen } from './library-screen'

const gate = vi.hoisted(() => ({
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))

const TOPIC = 'Fundamental Rights मूल पाठ'
const docs = [1, 2, 3, 4].map((id) => ({
  id,
  title: `Book ${id}`,
  path: `/fictional/book${id}.pdf`,
  page_count: 5,
  scanned: false,
  chunks: 16,
  last_page: 1
}))
const topic = (id: number, state: BookTopic['state'] = 'accepted'): BookTopic => ({
  document_id: id,
  node_id: 'gs2.polity.rights',
  title: TOPIC,
  state,
  source: state === 'accepted' ? null : 'words'
})
type Request = { method: string; path: string; body?: { node_id: string; action: string } }
type Response = { status: number; body: unknown }

function setup(initial: BookTopic[]): {
  api: ReturnType<typeof vi.fn>
  setTopics: (next: BookTopic[]) => void
} {
  let topics = initial
  const api = vi.fn(async ({ method, path, body }: Request): Promise<Response> => {
    if (method === 'GET') {
      if (path === '/library/documents') return { status: 200, body: docs }
      if (path === '/library/topics') return { status: 200, body: topics }
      if (path === '/library/missing-files') return { status: 200, body: [] }
    }
    const id = Number(/^\/library\/documents\/(\d+)\/topics$/.exec(path)?.[1])
    if (method === 'POST' && id && body) {
      topics = topics.filter((t) => t.document_id !== id || t.node_id !== body.node_id)
      if (body.action === 'accept') topics.push(topic(id))
      return { status: 200, body: topics.filter((t) => t.document_id === id) }
    }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true }),
    pickPdf: vi.fn(async () => null as string | null),
    pathForFile: vi.fn()
  }
  return { api, setTopics: (next) => (topics = next) }
}

beforeEach(() => {
  Object.assign(gate, { privacyRevision: 0, privacyPending: false, privacyUncertain: false })
})
afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Library source budget', () => {
  it('warns only after accepting a fourth current edition, without blocking or writing anything else', async () => {
    const { api } = setup([
      topic(1),
      topic(2),
      topic(3),
      topic(4, 'suggested'),
      topic(99), // An absent edition is not a current source.
      { ...topic(4), node_id: 'gs1.history.rights' } // Same title; a different topic.
    ])
    await act(async () => {
      render(<LibraryScreen />)
    })
    const book = screen.getByRole('list', { name: 'Topics of Book 4' })
    const offer = within(book).getByRole('button', { name: `Accept topic ${TOPIC}` })
    expect(offer).toBeEnabled()
    expect(screen.queryByRole('complementary', { name: 'Source budget' })).not.toBeInTheDocument()
    await act(async () => {
      fireEvent.click(offer)
    })
    const warning = screen.getByRole('complementary', { name: 'Source budget' })
    expect(warning).toHaveTextContent(`“${TOPIC}” has 4 accepted sources (suggested limit: 3).`)
    expect(screen.getByRole('button', { name: 'Add PDF' })).toBeEnabled()
    expect(
      api.mock.calls.map(([request]) => request).filter(({ method }) => method !== 'GET')
    ).toEqual([
      {
        method: 'POST',
        path: '/library/documents/4/topics',
        body: { node_id: 'gs2.polity.rights', action: 'accept' }
      }
    ])
    const first = screen.getByRole('list', { name: 'Topics of Book 2' })
    await act(async () => {
      fireEvent.click(within(first).getByRole('button', { name: `Remove topic ${TOPIC}` }))
    })
    expect(screen.queryByRole('complementary', { name: 'Source budget' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Book 2' })).toBeEnabled()
  })

  it('keeps titles verbatim when switching locales and clears invalidated privacy evidence', async () => {
    const { api, setTopics } = setup([topic(1), topic(2), topic(3), topic(4)])
    const page = (locale: 'en' | 'hi'): React.JSX.Element => (
      <LocaleProvider locale={locale}>
        <LibraryScreen />
      </LocaleProvider>
    )
    const view = render(page('en'))
    expect(await screen.findByRole('complementary', { name: 'Source budget' })).toHaveTextContent(
      TOPIC
    )
    // The folder card asks once in an effect that can run just after the banner is on the page.
    await waitFor(() => expect(api.mock.calls.map(([r]) => r.path)).toContain('/library/ingest'))
    const oldCalls = api.mock.calls.length
    view.rerender(page('hi'))
    expect(screen.getByRole('complementary', { name: 'स्रोत बजट' })).toHaveTextContent(
      `“${TOPIC}” के लिए 4 स्रोत स्वीकार किए गए हैं`
    )
    view.rerender(page('en'))
    expect(screen.getByRole('complementary', { name: 'Source budget' })).toBeVisible()
    expect(api.mock.calls).toHaveLength(oldCalls)
    gate.privacyPending = true
    view.rerender(page('en'))
    expect(screen.queryByRole('complementary', { name: 'Source budget' })).not.toBeInTheDocument()
    await act(async () => {
      setTopics([])
      gate.privacyPending = false
      gate.privacyRevision += 1
      view.rerender(page('en'))
    })
    expect(screen.queryByRole('complementary', { name: 'Source budget' })).not.toBeInTheDocument()
    await waitFor(() =>
      expect(api.mock.calls.filter(([r]) => r.path === '/library/topics')).toHaveLength(2)
    )
  })

  it('does not reveal an older topic read after a privacy deletion refresh', async () => {
    const { api, setTopics } = setup([])
    const read = api.getMockImplementation()!
    let deliver: (value: Response) => void = () => undefined
    const stale = new Promise<Response>((resolve) => (deliver = resolve))
    let reads = 0
    api.mockImplementation((request: Request) => {
      if (request.path === '/library/topics' && ++reads === 1) return stale
      return read(request)
    })
    const view = render(<LibraryScreen />)
    await screen.findByRole('list', { name: 'Documents' })
    expect(reads).toBe(1)

    await act(async () => {
      setTopics([])
      gate.privacyRevision += 1
      view.rerender(<LibraryScreen />)
    })
    expect(reads).toBe(2)
    await act(async () => {
      deliver({ status: 200, body: [topic(1), topic(2), topic(3), topic(4)] })
      await stale
    })
    expect(screen.queryByRole('complementary', { name: 'Source budget' })).not.toBeInTheDocument()
    expect(screen.queryByText(TOPIC)).not.toBeInTheDocument()
  })

  it('keeps an accepted source receipt that settles after a library refresh', async () => {
    const { api } = setup([topic(1), topic(2), topic(3), topic(4, 'suggested')])
    const route = api.getMockImplementation()!
    let finish = (): void => undefined
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    api.mockImplementation(async (request: Request) => {
      if (request.method === 'POST') {
        if (request.path === '/library/documents')
          return { status: 200, body: { ...docs[0], duplicate: true } }
        if (request.path === '/library/documents/4/topics') await pending
      }
      return route(request)
    })
    vi.mocked(window.jarvis.pickPdf).mockResolvedValue('/fictional/book1.pdf')
    await act(async () => {
      render(<LibraryScreen />)
    })
    const book = screen.getByRole('list', { name: 'Topics of Book 4' })
    await act(async () => {
      fireEvent.click(within(book).getByRole('button', { name: `Accept topic ${TOPIC}` }))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add PDF' }))
    })
    expect(api.mock.calls.filter(([request]) => request.path === '/library/topics')).toHaveLength(2)
    expect(screen.queryByRole('complementary', { name: 'Source budget' })).not.toBeInTheDocument()
    await act(async () => {
      finish()
      await pending
    })
    expect(screen.getByRole('complementary', { name: 'Source budget' })).toHaveTextContent(
      '4 accepted sources'
    )
  })
})
