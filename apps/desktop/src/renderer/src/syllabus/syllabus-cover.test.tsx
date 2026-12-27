import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { SYLLABUS_COVER_MESSAGES } from '../i18n/screens/syllabus-cover'
import { linesToReview, papersInOrder, type CoverNode } from './cover-model'
import { SyllabusCover } from './syllabus-cover'

const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyPending: false,
  privacyUncertain: false,
  privacyRevision: 0,
  gateRevision: 0
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))

const node = (id: string, title: string, more: Partial<CoverNode> = {}): CoverNode => ({
  id,
  parent_id: null,
  title,
  kind: 'microtheme',
  reviewed: false,
  line: false,
  unit: false,
  status: 'untouched',
  read: 0,
  recalled: 0,
  tried: 0,
  revised: 0,
  units: 1,
  covered: 0,
  started: 0,
  untouched: 1,
  covered_without_pyq: 0,
  pages: 0,
  pyq_tagged: 0,
  own_records: 0,
  ...more
})
const nodes = (): CoverNode[] => [
  node('g', 'GS Paper I', { kind: 'paper', units: 3, covered: 1, started: 1, untouched: 1 }),
  node('g.s', 'Geography', { kind: 'subject', parent_id: 'g', units: 3 }),
  node('g.s.1', 'Physical geography.', {
    kind: 'topic',
    parent_id: 'g.s',
    line: true,
    units: 2,
    covered: 1,
    started: 0,
    untouched: 1,
    own_records: 2
  }),
  node('g.s.1.a', 'Volcanoes', {
    parent_id: 'g.s.1',
    unit: true,
    status: 'covered',
    covered: 1,
    untouched: 0,
    read: 1,
    recalled: 1,
    revised: 1
  }),
  node('g.s.1.b', 'Ocean currents', { parent_id: 'g.s.1', unit: true, pyq_tagged: 3 }),
  node('g.s.2', 'Resources.', {
    kind: 'topic',
    parent_id: 'g.s',
    line: true,
    started: 1,
    untouched: 0
  }),
  node('g.s.2.a', 'Coal', {
    parent_id: 'g.s.2',
    unit: true,
    status: 'started',
    started: 1,
    untouched: 0,
    read: 1
  })
]

let answer: { status: number; body: unknown }
let saved: { status: number; body: unknown }
const api = vi.fn(async (r: { method: string; path: string; body?: unknown }) =>
  r.method === 'POST' ? saved : answer
)
const onReviewed = vi.fn(async () => undefined)
const posts = (): unknown[] =>
  api.mock.calls.filter(([r]) => r.method === 'POST').map(([r]) => r.body)

beforeEach(() => {
  gate.annotationsLocked = false
  answer = { status: 200, body: { available: true, roster_sha256: 'r1', nodes: nodes() } }
  saved = { status: 200, body: { roster_sha256: 'r2' } }
  api.mockClear()
  onReviewed.mockClear()
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
})
const show = (): void => void render(<SyllabusCover revision={0} onReviewed={onReviewed} />)
const openPaper = async (): Promise<void> =>
  void fireEvent.click(await screen.findByRole('button', { name: 'Open GS Paper I' }))

it('says how much is covered, started and untouched, in all and per paper', async () => {
  show()
  expect(
    await screen.findByText('1 covered, 1 started and 1 untouched, of 3 microthemes.')
  ).toBeVisible()
  expect(
    screen.getByRole('img', { name: 'GS Paper I: 1 covered, 1 started, 1 untouched' })
  ).toBeVisible()
})

it('lists the papers as the examination has them', () => {
  const ids = ['essay', 'gs1', 'other', 'pre', 'soc1', 'csat', 'soc2']
  const papers = papersInOrder(ids.map((id) => node(id, id, { kind: 'paper' })))
  expect(papers.map((p) => p.id)).toEqual(['pre', 'csat', 'essay', 'gs1', 'soc1', 'soc2', 'other'])
})

it('opens a paper line by line and shows the four steps of each microtheme', async () => {
  show()
  await openPaper()
  fireEvent.click(screen.getByText('Physical geography.'))
  const done = screen.getByText('Volcanoes').closest('li')!
  expect(within(done).getByText('Read')).toHaveTextContent('Read: done')
  expect(within(done).getByText('No question tagged')).toBeInTheDocument()
  const open = screen.getByText('Ocean currents').closest('li')!
  expect(within(open).getByText('Questions')).toHaveTextContent('Questions: not done')
  expect(within(open).getByText('Draft')).toBeInTheDocument()
  expect(screen.getByText(/2 records are on this heading itself/)).toBeInTheDocument()
})

it('shows only what is untouched when asked', async () => {
  show()
  await openPaper()
  fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'untouched' } })
  expect(screen.getByText('Ocean currents')).toBeInTheDocument()
  expect(screen.queryByText('Volcanoes')).toBeNull()
  expect(screen.queryByText('Resources.')).toBeNull()
})

it('marks exactly the listed items of one line, then opens the next line', async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: 'Quick review: 2 lines left' }))
  const items = screen.getByRole('list', { name: 'Items this marks' })
  expect(
    within(items)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
  ).toEqual(['GS Paper I', 'Geography', 'Physical geography.', 'Volcanoes', 'Ocean currents'])
  expect(posts()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Looks right, next (5)' }))
  await screen.findByRole('button', { name: 'Looks right, next (2)' })
  fireEvent.click(screen.getByRole('button', { name: 'Looks right, next (2)' }))
  expect(await screen.findByText('Nothing is left to review here.')).toBeVisible()
  expect(posts()).toEqual([
    {
      node_ids: ['g', 'g.s', 'g.s.1', 'g.s.1.a', 'g.s.1.b'],
      reviewed: true,
      expected_roster_sha256: 'r1'
    },
    { node_ids: ['g.s.2', 'g.s.2.a'], reviewed: true, expected_roster_sha256: 'r2' }
  ])
  fireEvent.click(screen.getByRole('button', { name: 'Back to coverage' }))
  await waitFor(() => expect(onReviewed).toHaveBeenCalledOnce())
})

it('skips a line without marking it, and says so when saving fails', async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: /Quick review/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
  expect(posts()).toEqual([])
  expect(screen.getByRole('list', { name: 'Items this marks' })).toHaveTextContent('Coal')
  saved = { status: 409, body: { detail: 'The syllabus changed since you opened this.' } }
  fireEvent.click(screen.getByRole('button', { name: /Looks right/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('The syllabus changed')
  expect(screen.getByRole('list', { name: 'Items this marks' })).toHaveTextContent('Coal')
})

it('leaves out reviewed items and finished lines', () => {
  const some = nodes().map((n) =>
    n.id.startsWith('g.s.1') || n.id === 'g' ? { ...n, reviewed: true } : n
  )
  const left = linesToReview(some)
  expect(left.map((l) => [l.line.id, l.items.map((i) => i.node.id)])).toEqual([
    ['g.s.1', ['g.s']],
    ['g.s.2', ['g.s', 'g.s.2', 'g.s.2.a']]
  ])
})

it('shows nothing during a recall check, and plain words when coverage is missing', async () => {
  gate.annotationsLocked = true
  const { container, unmount } = render(<SyllabusCover revision={0} onReviewed={onReviewed} />)
  expect(container).toBeEmptyDOMElement()
  expect(api).not.toHaveBeenCalled()
  unmount()
  gate.annotationsLocked = false
  answer = { status: 200, body: { available: false, roster_sha256: null, nodes: [] } }
  show()
  expect(await screen.findByText(/Coverage cannot be shown right now/)).toBeVisible()
})

it('keeps every authored Hindi key and interpolation variable in parity', () => {
  const { en, hi } = SYLLABUS_COVER_MESSAGES
  expect(Object.keys(hi).sort()).toEqual(Object.keys(en).sort())
  const placeholders = (value: string): string[] =>
    Array.from(value.matchAll(/\{([\w]+)\}/g), (match) => match[1]).sort()
  for (const key of Object.keys(en) as (keyof typeof en)[]) {
    expect(placeholders(hi[key])).toEqual(placeholders(en[key]))
    expect(hi[key]).toMatch(/[\u0900-\u097f]/u)
    expect(hi[key]).not.toBe(en[key])
  }
})

it('switches review labels EN-HI-EN without changing raw syllabus text, selections or requests', async () => {
  const ui = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <SyllabusCover revision={0} onReviewed={onReviewed} />
    </LocaleProvider>
  )
  const view = render(ui('en'))
  fireEvent.click(await screen.findByRole('button', { name: 'Quick review: 2 lines left' }))
  const before = api.mock.calls.length
  const expected = ['GS Paper I', 'Geography', 'Physical geography.', 'Volcanoes', 'Ocean currents']
  view.rerender(ui('hi'))
  expect(screen.getByRole('heading', { name: 'माइक्रोथीम की त्वरित समीक्षा' })).toBeVisible()
  const ids = within(screen.getByRole('list', { name: 'जिन बिंदुओं को यह समीक्षा चिह्नित करेगी' }))
    .getAllByRole('listitem')
    .map((li) => li.textContent)
  expect(ids).toEqual(expected)
  expect(api.mock.calls).toHaveLength(before)
  expect(posts()).toEqual([])
  view.rerender(ui('en'))
  expect(screen.getByRole('list', { name: 'Items this marks' })).toHaveTextContent(
    'Physical geography.'
  )
  expect(api.mock.calls).toHaveLength(before)
  fireEvent.click(screen.getByRole('button', { name: 'Looks right, next (5)' }))
  await screen.findByRole('button', { name: 'Looks right, next (2)' })
  expect(posts()).toEqual([
    {
      node_ids: ['g', 'g.s', 'g.s.1', 'g.s.1.a', 'g.s.1.b'],
      reviewed: true,
      expected_roster_sha256: 'r1'
    }
  ])
})
