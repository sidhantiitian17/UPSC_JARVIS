import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BookmarkPanel } from './bookmark-panel'
import { LocaleProvider } from '../i18n/locale-context'

const CHUNKS = [
  {
    id: 11,
    page: 5,
    ordinal: 0,
    text: 'First paragraph about federalism.',
    char_start: 0,
    char_end: 30
  },
  {
    id: 12,
    page: 5,
    ordinal: 1,
    text: 'Second paragraph about Article 3.',
    char_start: 31,
    char_end: 60
  }
]
const point = (chunk_id: number, page: number, ordinal: number): object => ({
  chunk_id,
  page,
  ordinal
})
const session = (over: object = {}): object => ({
  id: 3,
  document_id: 7,
  document_title: 'Polity',
  status: 'running',
  started_at: '2026-11-01T10:00:00Z',
  ended_at: null,
  focused_seconds: 0,
  start: point(11, 5, 0),
  end: null,
  tags: [],
  needs_tagging: false,
  source_budget: [],
  ...over
})
const TREE = [
  {
    id: 'gs3',
    parent_id: null,
    title: 'GS Paper III',
    kind: 'paper',
    paper: 'GS3',
    reviewed: false,
    source: 'draft',
    children: [
      {
        id: 'gs3.economy',
        parent_id: 'gs3',
        title: 'Indian Economy',
        kind: 'subject',
        paper: 'GS3',
        reviewed: false,
        source: 'draft',
        children: []
      }
    ]
  }
]

type Res = { status: number; body: unknown }
function setup(
  routes: Record<string, Res | ((body: unknown) => Res | Promise<Res>)>
): ReturnType<typeof vi.fn> {
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }): Promise<Res> => {
    const r = routes[`${req.method} ${req.path}`]
    if (!r) return { status: 404, body: null }
    return typeof r === 'function' ? r(req.body) : r
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return api
}
const chunksRoute = { 'GET /library/documents/7/pages/5/chunks': { status: 200, body: CHUNKS } }

const PAGE_SIX_TEXT = 'Only available on source page six.'
const PAGE_SIX = {
  status: 200,
  body: [{ ...CHUNKS[0], id: 21, page: 6, text: PAGE_SIX_TEXT }]
}

function delayedResponse(): { response: Promise<Res>; respond: (res: Res) => void } {
  let respond!: (res: Res) => void
  const response = new Promise<Res>((resolve) => {
    respond = resolve
  })
  return { response, respond }
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('BookmarkPanel', () => {
  it('lists the chunks of the current page and sets a start bookmark', async () => {
    const api = setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: null },
      'POST /sessions': { status: 200, body: session() }
    })
    render(<BookmarkPanel documentId={7} page={5} />)
    expect(await screen.findByText(/second paragraph about article 3/i)).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: /set start bookmark at paragraph 2/i })
    )
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'POST',
        path: '/sessions',
        body: { document_id: 7, start_chunk_id: 12 }
      })
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      /reading since page 5, paragraph 1/i
    )
  })

  it('disables previous page targets until the newly visible page finishes loading', async () => {
    const pending = delayedResponse()
    const api = setup({
      ...chunksRoute,
      'GET /library/documents/7/pages/6/chunks': () => pending.response,
      'GET /sessions/active': { status: 200, body: null },
      'POST /sessions': { status: 200, body: session({ start: point(21, 6, 0) }) }
    })
    const { rerender } = render(<BookmarkPanel documentId={7} page={5} />)
    await screen.findByText(/second paragraph about article 3/i)
    rerender(<BookmarkPanel documentId={7} page={6} />)
    expect(screen.getByRole('heading', { name: /page 6 paragraphs/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /set start bookmark/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/second paragraph about article 3/i)).not.toBeInTheDocument()
    expect(screen.getByText(/loading paragraphs for page 6/i)).toBeInTheDocument()

    await act(async () => pending.respond(PAGE_SIX))
    expect(screen.getByText(PAGE_SIX_TEXT)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /set start bookmark/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/sessions',
      body: { document_id: 7, start_chunk_id: 21 }
    })
  })

  it('retries an unavailable current page and rejects a mismatched page response', async () => {
    let loads = 0
    const api = setup({
      ...chunksRoute,
      'GET /library/documents/7/pages/6/chunks': () => {
        loads += 1
        if (loads === 1) return { status: 500, body: null }
        return loads === 2 ? { status: 200, body: CHUNKS } : PAGE_SIX
      },
      'GET /sessions/active': { status: 200, body: session() },
      'POST /sessions/3/end': {
        status: 200,
        body: session({ status: 'gate', end: point(21, 6, 0) })
      }
    })
    const { rerender } = render(<BookmarkPanel documentId={7} page={5} />)
    await screen.findByRole('button', { name: /set end bookmark at paragraph 2/i })
    rerender(<BookmarkPanel documentId={7} page={6} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load paragraphs/i)
    expect(screen.queryByRole('button', { name: /set end bookmark/i })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /retry paragraphs/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/different page/i)
    expect(screen.queryByRole('button', { name: /set end bookmark/i })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /retry paragraphs/i }))
    await userEvent.click(await screen.findByRole('button', { name: /set end bookmark/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/sessions/3/end',
      body: { end_chunk_id: 21 }
    })
  })

  it('starts only one bookmark write and re-enables actions after the first failure', async () => {
    const pending = delayedResponse()
    let posts = 0
    const api = setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: null },
      'POST /sessions': () => {
        posts += 1
        return posts === 1 ? pending.response : { status: 200, body: session() }
      }
    })
    render(<BookmarkPanel documentId={7} page={5} />)
    const first = await screen.findByRole('button', { name: /set start bookmark at paragraph 1/i })
    const second = screen.getByRole('button', { name: /set start bookmark at paragraph 2/i })
    act(() => {
      fireEvent.click(first)
      fireEvent.click(second)
    })
    expect(api.mock.calls.filter(([req]) => req.method === 'POST')).toHaveLength(1)
    expect(second).toBeDisabled()

    await act(async () => pending.respond({ status: 409, body: { detail: 'Try again.' } }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/try again/i)
    expect(second).toBeEnabled()
    await userEvent.click(second)
    expect(api.mock.calls.filter(([req]) => req.method === 'POST')).toHaveLength(2)
    expect(api).toHaveBeenLastCalledWith({
      method: 'POST',
      path: '/sessions',
      body: { document_id: 7, start_chunk_id: 12 }
    })
  })

  it('offers end bookmarks while a session of this document is running, and not earlier than the start', async () => {
    setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: session({ start: point(12, 5, 1) }) }
    })
    render(<BookmarkPanel documentId={7} page={5} />)
    await screen.findByRole('status')
    expect(screen.getByRole('button', { name: /set end bookmark at paragraph 1/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /set end bookmark at paragraph 2/i })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /set start bookmark/i })).not.toBeInTheDocument()
  })

  it('ends the session and shows tags, the gate hint and a reading-history advisory', async () => {
    const done = session({
      status: 'gate',
      end: point(12, 5, 1),
      tags: [{ id: 'gs2.polity', title: 'Constitution and Polity' }],
      source_budget: [{ node_id: 'gs2.polity', title: 'Constitution and Polity', sources: 4 }]
    })
    const api = setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: session() },
      'POST /sessions/3/end': { status: 200, body: done }
    })
    render(<BookmarkPanel documentId={7} page={5} />)
    await userEvent.click(
      await screen.findByRole('button', { name: /set end bookmark at paragraph 2/i })
    )
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/sessions/3/end',
      body: { end_chunk_id: 12 }
    })
    const result = await screen.findByRole('region', { name: /session saved/i })
    expect(within(result).getByText('Constitution and Polity')).toBeInTheDocument()
    expect(within(result).getByText(/4 sources/i)).toBeInTheDocument()
    expect(within(result).getByText(/recall gate/i)).toBeInTheDocument()
  })

  it('localizes the actual end bookmark and reading-history receipt without extra calls', async () => {
    const onEnded = vi.fn()
    const done = session({
      status: 'gate',
      end: point(12, 5, 1),
      tags: [{ id: 'gs2.polity', title: 'Constitution and Polity' }],
      source_budget: [{ node_id: 'gs2.polity', title: 'Constitution and Polity', sources: 4 }]
    })
    const api = setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: session() },
      'POST /sessions/3/end': { status: 200, body: done }
    })
    const view = (locale: 'en' | 'hi'): React.JSX.Element => (
      <LocaleProvider locale={locale}>
        <BookmarkPanel documentId={7} page={5} onEnded={onEnded} />
      </LocaleProvider>
    )
    const { rerender } = render(view('en'))
    await screen.findByRole('button', { name: 'Set end bookmark at paragraph 2' })
    const beforeSwitch = api.mock.calls.length
    rerender(view('hi'))
    expect(screen.getByRole('complementary', { name: 'बुकमार्क' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'पृष्ठ 5 के अनुच्छेद' })).toBeVisible()
    expect(screen.getByText(CHUNKS[1].text)).toBeVisible()
    expect(api).toHaveBeenCalledTimes(beforeSwitch)
    fireEvent.click(screen.getByRole('button', { name: 'अनुच्छेद 2 पर अंत बुकमार्क लगाएँ' }))
    const receipt = await screen.findByRole('region', { name: 'सत्र सहेजा गया' })
    expect(within(receipt).getByText(/पठन इतिहास:.*Constitution and Polity.*4 स्रोत/)).toBeVisible()
    expect(within(receipt).getByText('Constitution and Polity')).toBeVisible()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/sessions/3/end',
      body: { end_chunk_id: 12 }
    })
    expect(onEnded).toHaveBeenCalledTimes(1)
    expect(onEnded).toHaveBeenCalledWith(done)
    rerender(view('en'))
    expect(screen.getByRole('region', { name: 'Session saved' })).toHaveTextContent(
      /Reading history:.*Constitution and Polity.*4 sources/
    )
    // Ending the session mounts the existing late-night notice, which checks the local guard.
    // Neither locale change may repeat that lookup or add an extra session write.
    expect(
      api.mock.calls.slice(beforeSwitch).map(([request]) => [request.method, request.path])
    ).toEqual([
      ['POST', '/sessions/3/end'],
      ['GET', '/guard/status']
    ])
  })

  it('lets the owner tag manually when automatic tagging found nothing', async () => {
    const untagged = session({ status: 'gate', end: point(12, 5, 1), needs_tagging: true })
    const tagged = session({
      status: 'gate',
      end: point(12, 5, 1),
      tags: [{ id: 'gs3.economy', title: 'Indian Economy' }]
    })
    const api = setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: session() },
      'POST /sessions/3/end': { status: 200, body: untagged },
      'GET /syllabus/tree': { status: 200, body: TREE },
      'PUT /sessions/3/tags': { status: 200, body: tagged }
    })
    render(<BookmarkPanel documentId={7} page={5} />)
    await userEvent.click(
      await screen.findByRole('button', { name: /set end bookmark at paragraph 2/i })
    )
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /syllabus node/i }),
      'gs3.economy'
    )
    await userEvent.click(screen.getByRole('button', { name: /save tag/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/sessions/3/tags',
      body: { node_ids: ['gs3.economy'] }
    })
    expect(await screen.findByText('Indian Economy')).toBeInTheDocument()
  })

  it('cancels a running session', async () => {
    const api = setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: session() },
      'POST /sessions/3/cancel': { status: 200, body: session({ status: 'skipped' }) }
    })
    render(<BookmarkPanel documentId={7} page={5} />)
    await userEvent.click(await screen.findByRole('button', { name: /cancel session/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/sessions/3/cancel',
      body: undefined
    })
    expect(
      await screen.findByRole('button', { name: /set start bookmark at paragraph 1/i })
    ).toBeInTheDocument()
  })

  it('shows the server message when a bookmark is refused', async () => {
    setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: null },
      'POST /sessions': {
        status: 409,
        body: { detail: { message: 'A study session is already running.', session_id: 9 } }
      }
    })
    render(<BookmarkPanel documentId={7} page={5} />)
    await userEvent.click(
      await screen.findByRole('button', { name: /set start bookmark at paragraph 1/i })
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/already running/i)
  })

  it('explains when a page has no readable text', async () => {
    setup({
      'GET /library/documents/7/pages/5/chunks': { status: 200, body: [] },
      'GET /sessions/active': { status: 200, body: null }
    })
    render(<BookmarkPanel documentId={7} page={5} />)
    expect(await screen.findByText(/no readable text on this page/i)).toBeInTheDocument()
  })

  it('offers the last readable page as the end when time is up on a page without text', async () => {
    const onEnded = vi.fn()
    const api = setup({
      'GET /library/documents/7/pages/7/chunks': { status: 200, body: [] },
      'GET /library/documents/7/pages/6/chunks': PAGE_SIX,
      'GET /sessions/active': { status: 200, body: session() },
      'POST /sessions/3/end': {
        status: 200,
        body: session({ status: 'ended', end: point(21, 6, 0), focused_seconds: 3000 })
      }
    })
    render(<BookmarkPanel documentId={7} page={7} timeUp focusedSeconds={3000} onEnded={onEnded} />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Set end bookmark at paragraph 1 of page 6' })
    )
    await waitFor(() => expect(onEnded).toHaveBeenCalled())
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/sessions/3/end',
        body: { end_chunk_id: 21, focused_seconds: 3000 }
      })
    )
  })

  it('guides expiry to one click: end at the last eligible paragraph and open the recall gate', async () => {
    const onEnded = vi.fn()
    const api = setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: session() },
      'POST /sessions/3/end': {
        status: 200,
        body: session({ status: 'gate', end: point(12, 5, 1), focused_seconds: 3000 })
      }
    })
    render(<BookmarkPanel documentId={7} page={5} timeUp focusedSeconds={3000} onEnded={onEnded} />)
    const guided = await screen.findByRole('button', {
      name: 'End at page 5, paragraph 2 and open recall gate'
    })
    // Manual choice is retained, and nothing ends silently before the click.
    expect(screen.getByRole('button', { name: /set end bookmark at paragraph 1/i })).toBeEnabled()
    expect(api.mock.calls.some(([req]) => req.path === '/sessions/3/end')).toBe(false)
    expect(onEnded).not.toHaveBeenCalled()
    await userEvent.click(guided)
    await waitFor(() => expect(onEnded).toHaveBeenCalled())
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/sessions/3/end',
        body: { end_chunk_id: 12, focused_seconds: 3000 }
      })
    )
  })

  it('guides expiry on a textless page to the last readable page in one click', async () => {
    const onEnded = vi.fn()
    const api = setup({
      'GET /library/documents/7/pages/7/chunks': { status: 200, body: [] },
      'GET /library/documents/7/pages/6/chunks': PAGE_SIX,
      'GET /sessions/active': { status: 200, body: session() },
      'POST /sessions/3/end': {
        status: 200,
        body: session({ status: 'gate', end: point(21, 6, 0), focused_seconds: 3000 })
      }
    })
    render(<BookmarkPanel documentId={7} page={7} timeUp focusedSeconds={3000} onEnded={onEnded} />)
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'End at page 6, paragraph 1 and open recall gate'
      })
    )
    await waitFor(() => expect(onEnded).toHaveBeenCalled())
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/sessions/3/end',
        body: { end_chunk_id: 21, focused_seconds: 3000 }
      })
    )
  })

  it('shows no guided expiry card before time is up', async () => {
    setup({ ...chunksRoute, 'GET /sessions/active': { status: 200, body: session() } })
    render(<BookmarkPanel documentId={7} page={5} />)
    await screen.findByRole('button', { name: /set end bookmark at paragraph 2/i })
    expect(screen.queryByRole('button', { name: /open recall gate/i })).not.toBeInTheDocument()
  })

  it('tells the reader when a session starts, ends (with focused seconds) and is cancelled', async () => {
    const onStarted = vi.fn()
    const onEnded = vi.fn()
    const onCancelled = vi.fn()
    const api = setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: null },
      'POST /sessions': { status: 200, body: session() },
      'POST /sessions/3/end': {
        status: 200,
        body: session({ status: 'gate', end: point(12, 5, 1) })
      }
    })
    render(
      <BookmarkPanel
        documentId={7}
        page={5}
        focusedSeconds={1500}
        onStarted={onStarted}
        onEnded={onEnded}
        onCancelled={onCancelled}
      />
    )
    await userEvent.click(
      await screen.findByRole('button', { name: /set start bookmark at paragraph 1/i })
    )
    await waitFor(() => expect(onStarted).toHaveBeenCalled())
    await userEvent.click(
      await screen.findByRole('button', { name: /set end bookmark at paragraph 2/i })
    )
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/sessions/3/end',
      body: { end_chunk_id: 12, focused_seconds: 1500 }
    })
    await waitFor(() => expect(onEnded).toHaveBeenCalled())
    expect(onCancelled).not.toHaveBeenCalled()
  })

  it('reports an already running session so the reader can lock when its timer expires', async () => {
    const onActive = vi.fn()
    setup({ ...chunksRoute, 'GET /sessions/active': { status: 200, body: session() } })
    render(<BookmarkPanel documentId={7} page={5} onActive={onActive} />)
    await waitFor(() => expect(onActive).toHaveBeenCalledWith(true))
  })

  it('tells the pet when a session starts', async () => {
    setup({
      ...chunksRoute,
      'GET /sessions/active': { status: 200, body: null },
      'POST /sessions': { status: 200, body: session() }
    })
    const pet = vi.fn(async () => true)
    ;(window as unknown as { jarvis: { pet: unknown } }).jarvis.pet = { event: pet }
    render(<BookmarkPanel documentId={7} page={5} />)
    await userEvent.click(
      await screen.findByRole('button', { name: /set start bookmark at paragraph 1/i })
    )
    await waitFor(() => expect(pet).toHaveBeenCalledWith('session_start', undefined))
  })
})

it('opens only an explicitly selected preview and sends one confirmed local question', async () => {
  const route = '/library/documents/7/chunks/12/qa'
  const digest = 'a'.repeat(64)
  const preview = {
    document_id: 7,
    chunk_id: 12,
    page: 5,
    ordinal: 1,
    passage: CHUNKS[1].text,
    selection_digest: digest,
    setup_revision: 'r1',
    available: true,
    model: 'fixture-model',
    endpoint: 'http://127.0.0.1:11434/v1'
  }
  const api = setup({
    ...chunksRoute,
    'GET /sessions/active': { status: 200, body: null },
    [`GET ${route}`]: { status: 200, body: preview },
    [`POST ${route}`]: {
      status: 200,
      body: {
        selection_digest: digest,
        setup_revision: 'r1',
        status: 'excerpt',
        answer: 'Article 3',
        citation: CHUNKS[1].text
      }
    }
  })
  const user = userEvent.setup()
  render(<BookmarkPanel documentId={7} page={5} />)
  await screen.findByText(CHUNKS[1].text)
  expect(api.mock.calls.some(([req]) => req.path === route)).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Ask from paragraph 2' }))
  const area = await screen.findByLabelText('Question for this paragraph')
  expect(screen.getByText(/fixture-model.*127.0.0.1/i)).toBeInTheDocument()
  expect(api.mock.calls.some(([req]) => req.method === 'POST' && req.path === route)).toBe(false)
  await user.type(area, 'Which article is mentioned?')
  await user.click(screen.getByRole('button', { name: 'Send question and passage locally' }))
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: route,
    body: {
      selection_digest: digest,
      setup_revision: 'r1',
      question: 'Which article is mentioned?',
      allow_local_model: true
    }
  })
  expect(await screen.findByText('Article 3', { exact: true })).toBeInTheDocument()
  expect(screen.getByText(/not a verified answer/i)).toBeInTheDocument()
})

it('does not resurrect a source question result or reopen its preview after leaving its page', async () => {
  const route = '/library/documents/7/chunks/12/qa'
  const digest = 'b'.repeat(64)
  const preview = {
    document_id: 7,
    chunk_id: 12,
    page: 5,
    ordinal: 1,
    passage: CHUNKS[1].text,
    selection_digest: digest,
    setup_revision: 'r1',
    available: true,
    model: 'fixture-model',
    endpoint: 'http://127.0.0.1:11434/v1'
  }
  const pending = delayedResponse()
  const api = setup({
    ...chunksRoute,
    'GET /sessions/active': { status: 200, body: null },
    'GET /library/documents/7/pages/6/chunks': PAGE_SIX,
    [`GET ${route}`]: { status: 200, body: preview },
    [`POST ${route}`]: () => pending.response
  })
  const { rerender } = render(<BookmarkPanel documentId={7} page={5} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Ask from paragraph 2' }))
  await userEvent.type(await screen.findByLabelText('Question for this paragraph'), 'When?')
  await userEvent.click(screen.getByRole('button', { name: 'Send question and passage locally' }))
  rerender(<BookmarkPanel documentId={7} page={6} />)
  await screen.findByText(PAGE_SIX_TEXT)
  await act(async () =>
    pending.respond({
      status: 200,
      body: {
        selection_digest: digest,
        setup_revision: 'r1',
        status: 'excerpt',
        answer: 'Article 3',
        citation: CHUNKS[1].text
      }
    })
  )
  rerender(<BookmarkPanel documentId={7} page={5} />)
  await screen.findByRole('button', { name: 'Ask from paragraph 2' })
  expect(screen.queryByLabelText('Question for this paragraph')).not.toBeInTheDocument()
  expect(api.mock.calls.filter(([req]) => req.method === 'GET' && req.path === route)).toHaveLength(
    1
  )
  expect(screen.queryByText('Article 3', { exact: true })).not.toBeInTheDocument()
})

it('makes one explicit local recall preview and reveals the answer only on request', async () => {
  const route = '/library/documents/7/chunks/11/study-cards'
  const api = setup({
    ...chunksRoute,
    'GET /sessions/active': { status: 200, body: null },
    [`GET ${route}`]: {
      status: 200,
      body: {
        document_id: 7,
        chunk_id: 11,
        page: 5,
        ordinal: 0,
        source_digest: 'f'.repeat(64),
        cards: [{ before: 'First paragraph about ', answer: 'federalism', after: '.' }]
      }
    }
  })
  const user = userEvent.setup()
  const view = render(<BookmarkPanel documentId={7} page={5} />)
  await screen.findByText(CHUNKS[0].text)
  expect(api.mock.calls.some(([req]) => req.path === route)).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Practice recall from paragraph 1' }))
  const preview = within(await screen.findByRole('region', { name: 'Passage recall practice' }))
  expect(preview.queryByText('federalism')).not.toBeInTheDocument()
  expect(screen.queryByText(CHUNKS[0].text)).not.toBeInTheDocument()
  await user.click(await preview.findByRole('button', { name: 'Reveal answer' }))
  expect(preview.getByText('federalism')).toBeInTheDocument()
  expect(api.mock.calls.filter(([req]) => req.path === route).map(([req]) => req.method)).toEqual([
    'GET'
  ])
  view.rerender(<BookmarkPanel documentId={7} page={6} />)
  expect(screen.queryByRole('region', { name: 'Passage recall practice' })).not.toBeInTheDocument()
})
