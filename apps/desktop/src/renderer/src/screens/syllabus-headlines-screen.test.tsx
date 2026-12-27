import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { SyllabusHeadlinesScreen } from './syllabus-headlines-screen'
import { LocaleProvider } from '../i18n/locale-context'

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

it('switches EN-HI-EN without refetch; preserves exact node, source URL, date and page requests', async () => {
  const api = vi.fn(async ({ path }: { path: string }) => ({
    status: 200,
    body: {
      node_id: 'exact',
      node_title: 'Original topic',
      page: path.includes('page=2') ? 2 : 1,
      total: 51,
      limit: 50,
      has_more: !path.includes('page=2'),
      items: [
        {
          source_id: 'fixture',
          source_name: 'Original source',
          title: path.includes('page=2') ? 'Next headline' : 'Original headline',
          published_at: '2026-12-31T18:30:00+00:00',
          url: 'https://example.invalid/article',
          provenance: 'owner_supplied_snapshot'
        }
      ]
    }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const panel = (
    <MemoryRouter>
      <SyllabusHeadlinesScreen nodeId="exact" />
    </MemoryRouter>
  )
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(await screen.findByRole('heading', { name: 'Original topic' })).toBeVisible()
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('link', { name: 'पाठ्यक्रम पर वापस जाएँ' })).toHaveAttribute(
    'href',
    '/syllabus'
  )
  expect(screen.getByText('51 सहेजी गई लिंक की गई सुर्खियाँ · पृष्ठ 1')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Original headline' })).toHaveAttribute(
    'href',
    'https://example.invalid/article'
  )
  expect(screen.getByText(/Original source/)).toBeVisible()
  expect(screen.getByText('1 Jan 2027')).toHaveAttribute('datetime', '2026-12-31T18:30:00+00:00')
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'अगला पृष्ठ' }))
  expect(await screen.findByRole('link', { name: 'Next headline' })).toBeVisible()
  expect(api).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: '/current-affairs/syllabus-headlines?node_id=exact&page=2' })
  )
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
  expect(screen.getByText('51 saved linked headlines · Page 2')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})
