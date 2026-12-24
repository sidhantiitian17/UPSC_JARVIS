import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import type { NodeCoverage, SyllabusNode } from '../api/client'
import { heatStatus } from './heat-status'
import { SyllabusHeatmap } from './syllabus-heatmap'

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
