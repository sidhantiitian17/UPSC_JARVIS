import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StudyBrief } from './study-brief'
import { LocaleProvider } from '../i18n/locale-context'
import type { components } from '@jarvis/shared'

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

type Brief = components['schemas']['StudyBriefOut']
type Entry = components['schemas']['BriefEntry']
type Microtheme = components['schemas']['BriefMicrotheme']
// Explicitly model only the legacy transport omission this fixture tests. New
// server responses use the same generated fields plus required edition status.
type LegacyTag = Omit<Microtheme, 'edition'> & Partial<Pick<Microtheme, 'edition'>>
type LegacyEntry = Omit<Entry, 'microthemes'> & { microthemes: LegacyTag[] }
type LegacyBrief = Omit<Brief, 'groups'> & {
  groups: (Omit<Brief['groups'][number], 'items'> & { items: LegacyEntry[] })[]
}

const row: LegacyEntry = {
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

function fixture(page: number): LegacyBrief {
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
              edition_verified: false,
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
              edition_verified: false,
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

it('renders multi-link status separately and never treats partial confirmation as full coverage', async () => {
  const result = fixture(1)
  result.groups[0].classification = 'multiple'
  result.groups[0].node_id = null
  result.groups[0].title = 'Multiple stored owner-linked microthemes'
  result.page_counts.single = 0
  result.page_counts.multiple = 1
  result.groups[0].items[0] = {
    ...row,
    classification: 'multiple',
    reviewed_microtheme_links: 2,
    edition_status: 'partial_reconfirmation',
    microthemes: [
      {
        ...row.microthemes[0],
        edition: {
          status: 'owner_reconfirmed_current_loaded_edition',
          edition_verified: true,
          reason: 'confirmed',
          approval_revision: 'a'.repeat(64),
          confirmed_at: '2026-12-24T12:00:00+00:00'
        }
      },
      {
        node_id: 'b',
        title: 'Another stored theme',
        edition: {
          status: 'pending_reconfirmation',
          edition_verified: false,
          reason: 'approval_missing_or_stale',
          approval_revision: null,
          confirmed_at: null
        }
      }
    ]
  }
  const api = vi.fn(async () => ({ status: 200, body: result }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<StudyBrief />)
  fireEvent.change(screen.getByLabelText('Brief publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Load study brief' }))
  expect(
    await screen.findByText(/Owner reconfirmed the current loaded local edition/)
  ).toBeVisible()
  expect(screen.getByText(/Pending edition reconfirmation/)).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Preview current edition for Reviewed theme' })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Preview current edition for Another stored theme' })
  ).toBeVisible()
  expect(screen.getByText(/0 current ontology editions verified/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
})

it('retains selected source, date, counts, blocked metadata and local-link choice across EN–HI–EN', async () => {
  const api = vi.fn(async () => ({ status: 200, body: fixture(1) }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const changed = vi.fn()
  const brief = <StudyBrief revision={0} onLinksChanged={changed} />
  const { rerender } = render(<LocaleProvider locale="en">{brief}</LocaleProvider>)
  fireEvent.change(screen.getByLabelText('Brief publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Load study brief' }))
  expect(await screen.findByRole('link', { name: row.title })).toBeVisible()
  rerender(<LocaleProvider locale="hi">{brief}</LocaleProvider>)
  expect(screen.getByRole('region', { name: 'दैनिक सूक्ष्म-विषय अध्ययन संक्षेप' })).toBeVisible()
  expect(screen.getByLabelText('संक्षेप की प्रकाशन तारीख (IST)')).toHaveValue('2027-01-01')
  expect(screen.getByText('2027-01-01 के 3 सहेजे गए सुर्खी रिकॉर्ड · पृष्ठ 1')).toBeVisible()
  expect(screen.getByText(/0 वर्तमान ऑण्टोलॉजी संस्करण सत्यापित/)).toBeVisible()
  expect(screen.getByRole('link', { name: row.title })).toHaveAttribute('href', row.url)
  expect(
    screen.queryByRole('link', { name: 'Stored metadata needs review' })
  ).not.toBeInTheDocument()
  expect(screen.getByText(/सहेजा गया स्रोत मेटाडेटा/)).toBeVisible()
  fireEvent.click(
    screen.getByRole('button', { name: 'Saved fixture headline के स्थानीय लिंक की समीक्षा करें' })
  )
  expect(screen.getByText('Local links for fixture https://example.invalid/a')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  rerender(<LocaleProvider locale="en">{brief}</LocaleProvider>)
  expect(screen.getByRole('region', { name: 'Selected headline study links' })).toBeVisible()
  expect(screen.getByText('Local links for fixture https://example.invalid/a')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Fixture confirmed link edit' }))
  expect(changed).toHaveBeenCalledOnce()
})
