import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StudyBrief } from './study-brief'

vi.mock('./study-links', () => ({
  StudyLinks: ({
    sourceId,
    url,
    onLinksChanged
  }: {
    sourceId: string
    url: string
    onLinksChanged?: () => void
  }) => (
    <div>
      <p>
        Local links for {sourceId} {url}
      </p>
      <button type="button" onClick={onLinksChanged}>
        Fixture confirmed link edit
      </button>
    </div>
  )
}))

const row = {
  entry_id: 'a',
  source_id: 'fixture',
  source_name: 'Fixture source',
  title: 'Saved fixture headline',
  url: 'https://example.invalid/a',
  published_at: '2026-12-31T18:30:00+00:00',
  provenance: 'owner_supplied_snapshot',
  classification: 'single',
  edition_verified: false,
  edition_status: 'pending_reconfirmation',
  microthemes: [{ node_id: 'a', title: 'Reviewed theme' }],
  reviewed_microtheme_links: 1,
  other_node_links: 0,
  indexed_links: 1,
  unresolved_links: 2
}

function fixture(page: number): Record<string, unknown> {
  return {
    day: '2027-01-01',
    timezone: 'Asia/Kolkata',
    page,
    limit: 2,
    total: 3,
    has_more: page === 1,
    edition_verified_count: 0,
    page_counts:
      page === 1
        ? { single: 1, multiple: 0, pending: 0, blocked: 1 }
        : { single: 0, multiple: 0, pending: 1, blocked: 0 },
    groups:
      page === 1
        ? [
            {
              classification: 'single',
              node_id: 'a',
              title: 'Stored owner link: Reviewed theme',
              edition_verified: false,
              items: [row]
            },
            {
              classification: 'blocked',
              node_id: null,
              title: 'Blocked source metadata',
              items: [
                {
                  ...row,
                  entry_id: 'b',
                  title: 'Stored metadata needs review',
                  classification: 'blocked',
                  edition_status: 'blocked_source',
                  url: 'javascript:alert(1)',
                  published_at: null,
                  microthemes: []
                }
              ]
            }
          ]
        : [
            {
              classification: 'pending',
              node_id: null,
              title: 'Needs review of stored microtheme links',
              items: [
                {
                  ...row,
                  entry_id: 'c',
                  title: 'Pending headline',
                  url: 'https://example.invalid/c',
                  classification: 'pending',
                  edition_status: 'no_stored_microtheme',
                  microthemes: [],
                  reviewed_microtheme_links: 0
                }
              ]
            }
          ]
  }
}

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

it('groups one saved record once, blocks unsafe source, selects only chosen local links, and invalidates after confirmed updates', async () => {
  const api = vi.fn(async ({ path }: { path: string }) => ({
    status: 200,
    body: fixture(path.endsWith('page=2') ? 2 : 1)
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const changed = vi.fn()
  const { rerender } = render(<StudyBrief revision={0} onLinksChanged={changed} />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Brief publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Load study brief' }))
  expect(await screen.findByRole('link', { name: row.title })).toBeVisible()
  expect(screen.getByText('3 saved headline records for 2027-01-01 · Page 1')).toBeVisible()
  expect(screen.getByText(/1 indexed links · 2 unresolved/)).toBeVisible()
  expect(screen.getByText(/0 current ontology editions verified/)).toBeVisible()
  expect(
    screen.getByText(/Owner-linked stored ID; current ontology edition not reverified/)
  ).toBeVisible()
  expect(
    screen.queryByRole('link', { name: 'Stored metadata needs review' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /Review local links for Stored metadata/ })
  ).not.toBeInTheDocument()
  expect(screen.queryByText(/Local links for fixture/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: `Review local links for ${row.title}` }))
  expect(screen.getByText('Local links for fixture https://example.invalid/a')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Next brief page' }))
  expect(await screen.findByRole('link', { name: 'Pending headline' })).toBeVisible()
  expect(screen.getByText(/No bounded reviewed stored microtheme group/)).toBeVisible()
  expect(screen.queryByRole('link', { name: row.title })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Review local links for Pending headline' }))
  fireEvent.click(screen.getByRole('button', { name: 'Fixture confirmed link edit' }))
  expect(changed).toHaveBeenCalledOnce()
  rerender(<StudyBrief revision={1} onLinksChanged={changed} />)
  expect(screen.queryByRole('link', { name: 'Pending headline' })).not.toBeInTheDocument()
  expect(screen.getByText(/Saved links or imports changed/)).toBeVisible()
  expect(api.mock.calls.map(([req]) => req.path)).toEqual([
    '/current-affairs/study-brief?day=2027-01-01&page=1',
    '/current-affairs/study-brief?day=2027-01-01&page=2'
  ])
})

it('discards a stale publication date response and cannot present its groups under the new date', async () => {
  let finish!: (value: object) => void
  const api = vi.fn(
    () =>
      new Promise<object>((resolve) => {
        finish = resolve
      })
  )
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<StudyBrief />)
  fireEvent.change(screen.getByLabelText('Brief publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Load study brief' }))
  fireEvent.change(screen.getByLabelText('Brief publication date (IST)'), {
    target: { value: '2027-01-02' }
  })
  await act(async () => finish({ status: 200, body: fixture(1) }))
  expect(screen.queryByRole('link', { name: row.title })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Load study brief' })).toBeEnabled()
})
