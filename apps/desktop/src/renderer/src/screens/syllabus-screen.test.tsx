import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { SyllabusScreen } from './syllabus-screen'
import { LocaleProvider } from '../i18n/locale-context'

type N = {
  id: string
  parent_id: string | null
  title: string
  kind: string
  paper: string | null
  reviewed: boolean
  source: string
  children: N[]
}
const n = (
  id: string,
  title: string,
  kind: string,
  children: N[] = [],
  over: Partial<N> = {}
): N => ({
  id,
  parent_id: null,
  title,
  kind,
  paper: null,
  reviewed: false,
  source: 'draft',
  children,
  ...over
})

const TREE: N[] = [
  n('gs2', 'GS Paper II', 'paper', [
    n(
      'gs2.polity',
      'Constitution and Polity',
      'subject',
      [n('gs2.polity.fr', 'Fundamental Rights', 'topic')],
      {
        reviewed: true,
        source: 'owner'
      }
    )
  ])
]

const OWNER: Record<string, { status: number; body: unknown }> = {
  '/syllabus/owner-review': {
    status: 200,
    body: {
      available: true,
      roster_sha256: 'a'.repeat(64),
      total_nodes: 3,
      reviewed_nodes: 1,
      sociology_papers: [],
      lapsed: [],
      damaged: 0
    }
  },
  '/coverage/microthemes': {
    status: 200,
    body: { available: false, roster_sha256: null, nodes: [] }
  },
  '/syllabus/custom-optional': {
    status: 200,
    body: {
      active: null,
      active_damaged: false,
      previous: null,
      can_roll_back: false,
      versions: [],
      damaged: 0
    }
  }
}

function mockApi(res: { status: number; body: unknown }, coverage: object[] = []): void {
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api: vi.fn(async (req: { path: string }) =>
      req.path === '/coverage/nodes'
        ? { status: 200, body: coverage }
        : req.path === '/syllabus/tree'
          ? res
          : (OWNER[req.path] ?? { status: 404, body: null })
    ),
    status: async () => ({ ready: true })
  }
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Syllabus screen', () => {
  it('shows a tree with top levels open and deeper levels collapsed', async () => {
    mockApi({ status: 200, body: TREE })
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    const tree = await screen.findByRole('tree', { name: /syllabus/i })
    expect(within(tree).getByText('GS Paper II')).toBeInTheDocument()
    expect(within(tree).getByText('Constitution and Polity')).toBeInTheDocument()
    expect(within(tree).queryByText('Fundamental Rights')).not.toBeInTheDocument()
  })

  it('expands and collapses a node and exposes aria-expanded', async () => {
    mockApi({ status: 200, body: TREE })
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    const toggle = await screen.findByRole('button', { name: /expand constitution and polity/i })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(screen.getByText('Fundamental Rights')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /collapse constitution and polity/i })
    ).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(screen.getByRole('button', { name: /collapse constitution and polity/i }))
    expect(screen.queryByText('Fundamental Rights')).not.toBeInTheDocument()
  })

  it('labels every node as draft or reviewed using text, not colour alone', async () => {
    mockApi({ status: 200, body: TREE })
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    await screen.findByRole('tree')
    expect(screen.getAllByText('Draft').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Reviewed')).toBeInTheDocument()
  })

  it('shows an empty state with a single primary action when there are no nodes', async () => {
    mockApi({ status: 200, body: [] })
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    expect(await screen.findByTestId('empty-state')).toBeInTheDocument()
    const primary = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('data-variant') === 'primary')
    expect(primary).toHaveLength(1)
  })

  it('shows a friendly error when the sidecar fails', async () => {
    mockApi({ status: 500, body: null })
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load the syllabus/i)
  })

  it('reload calls POST /syllabus/reload and shows validation errors', async () => {
    const api = vi.fn(async (req: { method: string; path: string }) => {
      if (req.path === '/syllabus/tree') return { status: 200, body: TREE }
      if (req.path === '/coverage/nodes') return { status: 200, body: [] }
      if (OWNER[req.path]) return OWNER[req.path]
      return { status: 422, body: { detail: 'a.yaml: invalid ontology (kind)' } }
    })
    ;(window as unknown as { jarvis: unknown }).jarvis = {
      platform: 'test',
      api,
      status: async () => ({ ready: true })
    }
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    await screen.findByRole('tree')
    await userEvent.click(screen.getByRole('button', { name: /reload syllabus files/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'POST',
        path: '/syllabus/reload',
        body: undefined
      })
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid ontology/)
  })

  it('shows verified progress per node: pages always, percent only when the target is known', async () => {
    const cov = (id: string, over: object): object => ({
      id,
      parent_id: null,
      title: id,
      kind: 'subject',
      verified_pages: 0,
      target_pages: null,
      percent: null,
      sessions: 0,
      ...over
    })
    mockApi({ status: 200, body: TREE }, [
      cov('gs2', { verified_pages: 12.5, target_pages: 50, percent: 25, sessions: 3 }),
      cov('gs2.polity', { verified_pages: 4, target_pages: null, percent: null, sessions: 1 })
    ])
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    await screen.findByRole('tree')
    const bar = await screen.findByRole('progressbar', { name: /GS Paper II verified/i })
    expect(bar).toHaveAttribute('aria-valuenow', '25')
    expect(screen.getByText('25% verified')).toBeInTheDocument()
    expect(screen.getByText(/12.5 pages verified/i)).toBeInTheDocument()
    expect(screen.getByText(/4 pages verified/i)).toBeInTheDocument()
    expect(screen.queryAllByRole('progressbar')).toHaveLength(1)
  })
})

describe('linked current affairs navigation', () => {
  it('offers explicit local navigation to the exact node without fetching headlines', async () => {
    mockApi({ status: 200, body: TREE })
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    await userEvent.click(
      await screen.findByRole('button', { name: /expand constitution and polity/i })
    )
    const link = screen.getByRole('link', { name: 'Linked headlines for Fundamental Rights' })
    expect(link).toHaveAttribute('href', '/ca/topic/gs2.polity.fr')
  })
})

describe('syllabus mind map', () => {
  it('follows exact branch edges and closes without losing tree expansion or making writes', async () => {
    mockApi({ status: 200, body: TREE })
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    await user.click(await screen.findByRole('button', { name: 'Expand Constitution and Polity' }))
    await user.click(screen.getByRole('button', { name: 'Mind map for GS Paper II' }))
    const map = screen.getByRole('region', { name: 'Syllabus mind map' })
    expect(within(map).getByRole('heading', { name: 'GS Paper II' })).toHaveFocus()
    expect(
      within(map).queryByRole('button', { name: 'Fundamental Rights' })
    ).not.toBeInTheDocument()
    await user.click(within(map).getByRole('button', { name: 'Constitution and Polity' }))
    expect(within(map).getByRole('heading', { name: 'Constitution and Polity' })).toHaveFocus()
    expect(within(map).getByText('Reviewed')).toBeVisible()
    await user.click(within(map).getByRole('button', { name: 'Fundamental Rights' }))
    expect(within(map).getByText('Draft')).toBeVisible()
    expect(within(map).getByText('No child topics in this branch.')).toBeVisible()
    expect(within(map).queryByRole('progressbar')).not.toBeInTheDocument()
    const breadcrumb = within(map).getByRole('navigation', { name: 'Syllabus branch' })
    await user.click(within(breadcrumb).getByRole('button', { name: 'GS Paper II' }))
    expect(within(map).getByRole('heading', { name: 'GS Paper II' })).toHaveFocus()
    await user.click(within(map).getByRole('button', { name: 'Back to syllabus tree' }))
    expect(screen.getByRole('tree')).toBeVisible()
    expect(screen.getByText('Fundamental Rights')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Mind map for GS Paper II' })).toHaveFocus()
    const calls = vi.mocked(window.jarvis.api).mock.calls.map(([request]) => request)
    expect(calls.every((request) => request.method === 'GET')).toBe(true)
    expect(calls).toHaveLength(5)
  })

  it('does not keep an active map after a successful reload removes that node', async () => {
    let currentTree = TREE
    const api = vi.fn(async (req: { method: string; path: string }) => {
      if (req.path === '/syllabus/tree') return { status: 200, body: currentTree }
      if (req.path === '/coverage/nodes') return { status: 200, body: [] }
      if (OWNER[req.path]) return OWNER[req.path]
      currentTree = [n('gs1', 'GS Paper I', 'paper')]
      return { status: 200, body: { upserted: 1, pruned: 3, kept_linked: 0 } }
    })
    ;(window as unknown as { jarvis: unknown }).jarvis = { api }
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <SyllabusScreen />
      </MemoryRouter>
    )
    await user.click(await screen.findByRole('button', { name: 'Mind map for GS Paper II' }))
    await user.click(screen.getByRole('button', { name: 'Reload syllabus files' }))
    const tree = await screen.findByRole('tree')
    expect(within(tree).getByText('GS Paper I')).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Syllabus' })).toHaveFocus()
    expect(screen.queryByRole('region', { name: 'Syllabus mind map' })).not.toBeInTheDocument()
  })
})

it('loads dedicated checked coverage only when the heatmap opens', async () => {
  const user = userEvent.setup()
  mockApi({ status: 200, body: TREE })
  const call = vi.mocked(window.jarvis.api)
  const original = call.getMockImplementation()!
  call.mockImplementation(async (req) =>
    req.path === '/coverage/heatmap' ? { status: 200, body: [] } : original(req)
  )
  render(
    <MemoryRouter>
      <SyllabusScreen />
    </MemoryRouter>
  )
  await screen.findByText('GS Paper II')
  expect(call.mock.calls.some(([req]) => req.path === '/coverage/heatmap')).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Heatmap' }))
  const heatmapNote = await screen.findByText('Checked coverage is unavailable.')
  // The heatmap opens directly under the header, above the coverage card.
  expect(
    heatmapNote.compareDocumentPosition(screen.getByRole('tree')) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(call.mock.calls.some(([req]) => req.path === '/coverage/heatmap')).toBe(true)
})

it('retains expanded syllabus identity and mind-map focus across locale changes', async () => {
  mockApi({ status: 200, body: TREE })
  const app = (locale: 'en' | 'hi'): React.JSX.Element => (
    <MemoryRouter>
      <LocaleProvider locale={locale}>
        <SyllabusScreen />
      </LocaleProvider>
    </MemoryRouter>
  )
  const view = render(app('en'))
  fireEvent.click(await screen.findByRole('button', { name: 'Expand Constitution and Polity' }))
  expect(screen.getByText('Fundamental Rights')).toBeVisible()
  view.rerender(app('hi'))
  expect(screen.getByRole('button', { name: 'Constitution and Polity समेटें' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Fundamental Rights का माइंड मैप' }))
  expect(screen.getByRole('region', { name: 'पाठ्यक्रम माइंड मैप' })).toHaveTextContent(
    'Fundamental Rights'
  )
  expect(screen.getByRole('heading', { name: 'Fundamental Rights' })).toHaveFocus()
  view.rerender(app('en'))
  expect(screen.getByRole('region', { name: 'Syllabus mind map' })).toHaveTextContent(
    'Fundamental Rights'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Back to syllabus tree' }))
  expect(screen.getByRole('button', { name: 'Collapse Constitution and Polity' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
})
