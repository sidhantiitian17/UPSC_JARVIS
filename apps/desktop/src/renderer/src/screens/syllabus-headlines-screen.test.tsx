import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { SyllabusHeadlinesScreen } from './syllabus-headlines-screen'

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

it('opens exact local node, reloads, and labels saved metadata as unverified', async () => {
  const api = vi.fn(async ({ path }: { path: string }) => ({
    status: 200,
    body: {
      node_id: 'exact',
      node_title: 'Fixture topic',
      page: path.includes('page=2') ? 2 : 1,
      limit: 50,
      total: 51,
      has_more: !path.includes('page=2'),
      items: [
        {
          source_id: 'synthetic',
          source_name: 'Fixture source',
          title: path.includes('page=2') ? 'Next fixture' : 'First fixture',
          published_at: '2026-12-31T18:30:00+00:00',
          url: 'https://example.invalid/article',
          provenance: 'owner_supplied_snapshot'
        }
      ]
    }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(
    <MemoryRouter>
      <SyllabusHeadlinesScreen nodeId="exact" />
    </MemoryRouter>
  )
  expect(await screen.findByText('Fixture topic')).toBeInTheDocument()
  expect(screen.getByText(/51 saved linked headlines/)).toBeInTheDocument()
  expect(screen.getByText(/unverified local snapshot/i)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'First fixture' })).toHaveAttribute(
    'href',
    'https://example.invalid/article'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
  expect(await screen.findByText('Next fixture')).toBeInTheDocument()
  expect(screen.queryByText('First fixture')).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({ path: '/current-affairs/syllabus-headlines?node_id=exact&page=2' })
  )
})
