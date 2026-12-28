import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { WeakFoundation } from './weak-foundation'
import { LocaleProvider } from '../i18n/locale-context'

type View = components['schemas']['FoundationView']
type Request = { method: string; path: string; body?: unknown }

const gate = vi.hoisted(() => ({ privacyRevision: 0, requestReader: vi.fn() }))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))

const BUSINESS = { id: 'p5.business', title: 'Conduct of business' }
const STRUCTURE = { id: 'p5.structure', title: 'Structure of Parliament' }
const view = (more: Partial<View> = {}): View => ({
  status: 'shaky',
  summary: 'Probably shaky: Structure of Parliament (1 of 5 right).',
  note: null,
  topics: [BUSINESS],
  earlier: [
    {
      ...STRUCTURE,
      verdict: 'shaky',
      right: 1,
      total: 5,
      last_answer: '2026-12-20T10:00:00Z',
      counted_in: null,
      needed_by: BUSINESS,
      why: 'How a bill moves depends on what each House is.',
      state: 'suggested'
    }
  ],
  read_first: [
    {
      topic: STRUCTURE,
      passage: {
        document_id: 7,
        title: 'Polity Reader',
        page: 12,
        paragraph: 2,
        excerpt: 'Parliament has two Houses.',
        text_source: null,
        confidence: null
      }
    }
  ],
  ...more
})

let found: { status: number; body: unknown }
let decided: { status: number; body: unknown }
const api = vi.fn(async (request: Request) => (request.method === 'POST' ? decided : found))

beforeEach(() => {
  found = { status: 200, body: view() }
  decided = { status: 200, body: { links: [], undecided: 0 } }
  gate.privacyRevision = 0
  gate.requestReader.mockClear()
  api.mockClear()
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
})

const open = async (): Promise<void> => {
  fireEvent.click(await screen.findByRole('button', { name: /Probably shaky/ }))
}

it('shows one line that opens to the reason, the counts and the page', async () => {
  render(<WeakFoundation source="pyq" id="PRE 1/2" />)
  const line = await screen.findByRole('button', { name: /Probably shaky: Structure/ })
  expect(api.mock.calls.map(([r]) => r.path)).toEqual(['/foundations/pyq/PRE%201%2F2'])
  expect(line).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText(/How a bill moves/)).toBeNull()
  fireEvent.click(line)
  expect(line).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText(/How a bill moves/)).toBeInTheDocument()
  expect(screen.getByText(/1 of 5 right in the last 90 days/)).toBeInTheDocument()
  expect(screen.getByText(/Suggested link, not confirmed by you/)).toBeInTheDocument()
  expect(screen.getByText('Parliament has two Houses.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Open page 12 of Polity Reader' }))
  expect(gate.requestReader).toHaveBeenCalledWith({ documentId: 7, page: 12 })
})

it.each([
  ['Confirm link', 'confirm'],
  ['Not related', 'reject']
])('%s saves the decision and reads the result again', async (label, decision) => {
  render(<WeakFoundation source="gate" id={3} />)
  await open()
  found = {
    status: 200,
    body: view({ status: 'steady', summary: 'The earlier topics look steady.', earlier: [] })
  }
  fireEvent.click(screen.getByRole('button', { name: `${label}: Structure of Parliament` }))
  expect(await screen.findByRole('button', { name: /look steady/ })).toBeInTheDocument()
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/foundations/links',
    body: { topic: 'p5.business', node: 'p5.structure', decision }
  })
})

it('keeps the result and says why a decision was refused', async () => {
  render(<WeakFoundation source="pyq" id="a" />)
  await open()
  decided = { status: 409, body: { detail: 'This would close a loop.' } }
  fireEvent.click(screen.getByRole('button', { name: /^Confirm link/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('close a loop')
  expect(screen.getByRole('button', { name: /^Confirm link/ })).toBeEnabled()
})

it('says when the wider topic was counted, when nothing was, and when no book covers it', async () => {
  const [first] = view().earlier!
  found.body = view({
    earlier: [
      { ...first!, counted_in: { id: 'p5', title: 'Parliament' }, state: 'confirmed' },
      {
        ...first!,
        id: 'x',
        title: 'Preamble',
        verdict: 'untested',
        right: 0,
        total: 0,
        last_answer: null,
        why: null,
        state: 'own'
      }
    ],
    read_first: [{ topic: STRUCTURE, passage: null }]
  })
  render(<WeakFoundation source="pyq" id="a" />)
  await open()
  expect(screen.getByText(/counted over the wider topic “Parliament”/)).toBeInTheDocument()
  expect(screen.getByText(/You confirmed this link/)).toBeInTheDocument()
  expect(screen.getByText(/You added this link/)).toBeInTheDocument()
  expect(screen.getByText(/No answers in the last 90 days/)).toBeInTheDocument()
  expect(
    screen.getByText(/No matching passage was found in your books for “Structure of Parliament”/)
  ).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Not related/ })).toBeNull()
})

it('in a review it warns before leaving, and in a check the screen decides how to open', async () => {
  const openPage = vi.fn()
  const { unmount } = render(<WeakFoundation source="review" id={5} />)
  await open()
  expect(screen.getByText(/leaves this review/)).toBeInTheDocument()
  unmount()
  render(<WeakFoundation source="gate" id={3} onOpenPage={openPage} />)
  await open()
  expect(screen.queryByText(/leaves this review/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^Open page 12/ }))
  expect(openPage).toHaveBeenCalledWith({ documentId: 7, page: 12 })
  expect(gate.requestReader).not.toHaveBeenCalled()
})

it('says that a question has no topic and what to do', async () => {
  found.body = view({
    status: 'no_topic',
    summary: 'This question has no topic yet.',
    note: 'Open the question in PYQ Lab.',
    earlier: [],
    read_first: []
  })
  render(<WeakFoundation source="pyq" id="a" />)
  expect(
    await screen.findByText(/This question has no topic yet. Open the question/)
  ).toBeInTheDocument()
  expect(screen.queryByRole('button')).toBeNull()
})

it.each([
  [500, null],
  [200, null]
])('leaves a short note when it cannot load (%s)', async (status, body) => {
  found = { status, body }
  render(<WeakFoundation source="review" id={1} />)
  expect(await screen.findByText('Could not check the earlier topics.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('shows nothing when the service says there is no wrong answer to explain', async () => {
  found = { status: 409, body: { detail: 'There is no wrong answer saved for this card.' } }
  const { container } = render(<WeakFoundation source="review" id={1} />)
  await waitFor(() => expect(container).toBeEmptyDOMElement())
})

it('reads again after a privacy deletion', async () => {
  const shown = render(<WeakFoundation source="pyq" id="a" />)
  await open()
  gate.privacyRevision = 1
  shown.rerender(<WeakFoundation source="pyq" id="a" />)
  expect(screen.queryByText('Parliament has two Houses.')).toBeNull()
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2))
})

it('changes only Foundation interface copy in EN–HI–EN, preserving the result and source', async () => {
  const page = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <WeakFoundation source="pyq" id="a" />
    </LocaleProvider>
  )
  const mounted = render(page('en'))
  await open()
  expect(screen.getByText('Parliament has two Houses.')).toBeVisible()
  const requests = api.mock.calls.length
  mounted.rerender(page('hi'))
  expect(
    screen.getByRole('button', { name: /शायद कमज़ोर: Structure of Parliament/ })
  ).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('Parliament has two Houses.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Polity Reader का पेज 12 खोलें' })).toBeVisible()
  expect(api).toHaveBeenCalledTimes(requests)
  mounted.rerender(page('en'))
  expect(screen.getByRole('button', { name: 'Open page 12 of Polity Reader' })).toBeVisible()
  expect(api).toHaveBeenCalledTimes(requests)
})
