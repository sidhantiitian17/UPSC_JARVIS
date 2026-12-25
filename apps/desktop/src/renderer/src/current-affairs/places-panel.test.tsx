import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { PlacesPanel } from './places-panel'

vi.mock('../api/client', () => ({ api: vi.fn() }))
afterEach(() => vi.resetAllMocks())

const source = {
  source_id: 'pib-press-releases',
  source_name: 'PIB',
  title: 'Fictional district report',
  published_at: '2026-12-23T18:00:00+00:00',
  url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=9990001',
  provenance: 'owner_supplied_snapshot' as const
}

it('adds only a confirmed owner pin bound to a dated source, then explicitly removes it', async () => {
  const user = userEvent.setup()
  const item = {
    ...source,
    id: 'a'.repeat(32),
    name: 'Owner point',
    latitude: 12.5,
    longitude: -179,
    classification: 'owner-entered',
    source_current: true
  }
  let items: unknown[] = []
  vi.mocked(api).mockImplementation(async (method) => {
    if (method === 'GET') return { items } as never
    if (method === 'POST') {
      items = [item]
      return item as never
    }
    if (method === 'DELETE') {
      items = []
      return null as never
    }
    throw new Error('unexpected API')
  })
  render(<PlacesPanel entries={[source]} />)
  expect(api).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Open places in news' }))
  const headline = await screen.findByLabelText('Saved headline')
  await user.selectOptions(
    headline,
    screen.getByRole('option', { name: /Fictional district report/ })
  )
  await user.type(screen.getByLabelText('Place name'), 'Owner point')
  await user.type(screen.getByLabelText(/^Latitude/), '12.5')
  await user.type(screen.getByLabelText(/^Longitude/), '-179')
  const add = screen.getByRole('button', { name: 'Save owner pin' })
  expect(add).toBeDisabled()
  await user.click(screen.getByRole('checkbox'))
  await user.click(add)
  expect(api).toHaveBeenCalledWith('POST', '/current-affairs/places', {
    source_id: source.source_id,
    title: source.title,
    url: source.url,
    published_at: source.published_at,
    name: 'Owner point',
    latitude: 12.5,
    longitude: -179,
    confirm: true
  })
  expect(await screen.findByText('Owner point', { exact: true })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Fictional district report/ })).toHaveAttribute(
    'href',
    source.url
  )
  await user.click(screen.getByRole('button', { name: 'Remove Owner point' }))
  expect(vi.mocked(api).mock.calls.some(([method]) => method === 'DELETE')).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Cancel removal' }))
  expect(screen.getByText('Owner point', { exact: true })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Remove Owner point' }))
  await user.click(screen.getByRole('button', { name: 'Confirm remove pin' }))
  await waitFor(() =>
    expect(screen.queryByText('Owner point', { exact: true })).not.toBeInTheDocument()
  )
})

it('shows stale source as stale without a live link or inferred location accuracy', async () => {
  vi.mocked(api).mockResolvedValue({
    items: [
      {
        ...source,
        id: 'a'.repeat(32),
        name: 'Old entry',
        latitude: 0,
        longitude: 0,
        source_current: false,
        classification: 'owner-entered'
      }
    ]
  } as never)
  render(<PlacesPanel entries={[]} />)
  await userEvent.click(screen.getByRole('button', { name: 'Open places in news' }))
  expect(await screen.findByText(/saved source changed or missing/i)).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Fictional district report/ })).not.toBeInTheDocument()
  expect(screen.getByText(/not verified/i)).toBeInTheDocument()
})

it('projects saved coordinates on versioned local outlines and never clamps overseas pins', async () => {
  vi.mocked(api).mockResolvedValue({
    items: [
      { ...source, id: '1', name: 'Delhi', latitude: 28, longitude: 77 },
      { ...source, id: '2', name: 'Elsewhere', latitude: 0, longitude: 0 }
    ]
  } as never)
  render(<PlacesPanel entries={[]} />)
  await userEvent.click(screen.getByRole('button', { name: 'Open places in news' }))
  await screen.findByRole('heading', { name: 'Delhi' })
  const map = screen.getByRole('img', { name: /india/i })
  expect(map.querySelectorAll('path')).toHaveLength(36)
  expect(map.querySelectorAll('circle')).toHaveLength(1)
  expect(map.querySelector('circle')).toHaveAttribute('cx', '110')
  expect(map.querySelector('circle')).toHaveAttribute('cy', '110')
  expect(screen.getByText(/DataMeet.*b3fbbde.*CC BY 4.0/)).toBeInTheDocument()
  expect(screen.getByText(/outside map/i)).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
})
