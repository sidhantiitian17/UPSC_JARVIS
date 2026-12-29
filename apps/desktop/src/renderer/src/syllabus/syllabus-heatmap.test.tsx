import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import type { NodeCoverage, SyllabusNode } from '../api/client'
import { heatStatus } from './heat-status'
import { LocaleProvider } from '../i18n/locale-context'
import { CheckedSyllabusHeatmap, SyllabusHeatmap } from './syllabus-heatmap'

const node = (id: string, title: string, children: SyllabusNode[] = []): SyllabusNode => ({
  id,
  title,
  children,
  parent_id: null,
  kind: 'topic',
  paper: null,
  reviewed: false,
  source: 'draft',
  target_pages: null
})
const cov = (id: string, percent: number | null): [string, NodeCoverage] => [
  id,
  {
    id,
    parent_id: null,
    title: id,
    kind: 'topic',
    verified_pages: 6,
    target_pages: null,
    percent,
    sessions: 1
  }
]

it('uses the documented limits', () => {
  expect([0, 39, 40, 74, 75, 100, null, undefined].map(heatStatus)).toEqual([
    'red',
    'red',
    'amber',
    'amber',
    'green',
    'green',
    'grey',
    'grey'
  ])
})

it('shows every node with a letter, a legend and its details, reachable by keyboard', async () => {
  const user = userEvent.setup()
  render(
    <SyllabusHeatmap
      tree={[node('p', 'Paper', [node('a', 'Alpha', [node('b', 'Beta')]), node('c', 'Gamma')])]}
      coverage={new Map([cov('p', 80), cov('a', 50), cov('b', 10), cov('c', null)])}
    />
  )
  const legend = screen.getByRole('list', { name: 'Heatmap legend' })
  expect(within(legend).getAllByRole('listitem')).toHaveLength(4)
  const cells = within(screen.getByRole('group', { name: 'Paper heatmap' })).getAllByRole('button')
  expect(cells.map((c) => c.textContent)).toEqual(['G', 'A', 'R', '–'])
  expect(cells.map((c) => c.getAttribute('aria-label'))).toEqual([
    'Paper: Green, 80% verified',
    'Alpha: Amber, 50% verified',
    'Beta: Red, 10% verified',
    'Gamma: Grey, no page target'
  ])
  await user.tab()
  expect(cells[0]).toHaveFocus()
  await user.keyboard('{ArrowRight}{ArrowRight}{Enter}')
  expect(screen.getByRole('status')).toHaveTextContent(
    'BetaRed · 6 pages verified · 10% of the target'
  )
  await user.tab()
  expect(document.body).toHaveFocus() // one tab stop for the whole paper
})

const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyPending: false,
  privacyUncertain: false,
  privacyRevision: 0,
  gateRevision: 0
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))

it('ignores a late response from the earlier privacy epoch', async () => {
  type Reply = Awaited<ReturnType<typeof window.jarvis.api>>
  let finish: (response: Reply) => void = () => undefined
  const api = vi
    .fn<typeof window.jarvis.api>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValue({ status: 200, body: [] })
  vi.stubGlobal('jarvis', { api })
  const tree = [node('p', 'p')]
  const view = render(<CheckedSyllabusHeatmap tree={tree} revision={0} />)
  try {
    gate.privacyPending = true
    view.rerender(<CheckedSyllabusHeatmap tree={tree} revision={0} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    gate.privacyPending = false
    gate.privacyRevision += 1
    view.rerender(<CheckedSyllabusHeatmap tree={tree} revision={0} />)
    await screen.findByText('Checked coverage is unavailable.')
    await act(async () => finish({ status: 200, body: [cov('p', 100)[1]] }))
    expect(screen.queryByRole('region', { name: 'Syllabus heatmap' })).not.toBeInTheDocument()
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
    gate.privacyRevision = 0
    gate.privacyPending = false
  }
})

it('localizes verified coverage labels without changing a selected cell or its counts', () => {
  const tree = [node('p', 'Original GS', [node('a', 'मूल Topic')])]
  const coverage = new Map([cov('p', 80), cov('a', 50)])
  const app = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <SyllabusHeatmap tree={tree} coverage={coverage} />
    </LocaleProvider>
  )
  const view = render(app('en'))
  fireEvent.click(screen.getByRole('button', { name: 'मूल Topic: Amber, 50% verified' }))
  expect(screen.getByRole('status')).toHaveTextContent('6 pages verified · 50% of the target')
  view.rerender(app('hi'))
  const cell = screen.getByRole('button', { name: 'मूल Topic: पीला, 50% सत्यापित' })
  expect(cell).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('status')).toHaveTextContent('6 पृष्ठ सत्यापित · लक्ष्य का 50%')
  view.rerender(app('en'))
  expect(screen.getByRole('button', { name: 'मूल Topic: Amber, 50% verified' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
})
