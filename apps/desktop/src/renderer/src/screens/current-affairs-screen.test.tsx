import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { LocaleProvider } from '../i18n/locale-context'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../routes'

const SOURCE = {
  id: 'pib-press-releases',
  kind: 'feed',
  role: 'news',
  licence_note: 'Read the policy first.',
  live: {
    approved: true,
    enabled: false,
    last_attempt: null as string | null,
    last_success: null as string | null,
    next_check: null,
    error: null,
    new_items: 0,
    skipped: 0
  },
  name: 'Press Information Bureau (PIB)',
  feed_url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1',
  catalogue_url: 'https://www.pib.gov.in/ViewRss.aspx?lang=1&reg=1',
  copyright_url: 'https://www.pib.gov.in/content/3604_2_CopyrightPolicy.aspx?lang=2&reg=6'
}
const ENTRY = {
  source_id: SOURCE.id,
  source_name: SOURCE.name,
  title: 'Fictional environment policy bulletin',
  url: 'https://pib.gov.in/PressReleasePage.aspx?PRID=9990001',
  published_at: '2026-12-31T18:31:00+00:00',
  provenance: 'owner_supplied_snapshot'
}

function setup({
  fail = false,
  hasEntry = false,
  hasPassage = false,
  parentScope = false,
  liveOn = false,
  switchLocale = false
} = {}): ReturnType<typeof vi.fn> {
  let imported = hasEntry
  let fetched = false
  let saved = false
  let tracked: object[] = []
  let reading: {
    id: string
    revision: number
    status: string
    started_ms: number
    deadline_ms: number
    day: null
    reading_day: string
    ended_ms: null
    item_count: number
    reviewed_count: number
    items: object[]
  } | null = null
  const target = {
    kind: 'node',
    target_id: 'synthetic-topic',
    title: 'Environment policy',
    matched_terms: ['environment', 'policy'],
    document_id: null,
    page: null,
    excerpt: null
  }
  const passage = {
    kind: 'chunk',
    target_id: '7',
    title: 'Invented local water model',
    document_id: 3,
    page: 2,
    matched_terms: [],
    excerpt: 'This is a previously linked passage.'
  }
  const api = vi.fn(async ({ path, method }: { path: string; method: string }) => {
    if (path === '/current-affairs/related/verify-passage')
      return {
        status: 200,
        body: {
          status: 'verified',
          passage: {
            chunk_id: 7,
            document_id: 3,
            document_title: 'Invented local water model',
            document_sha256: 'a'.repeat(64),
            page: 2,
            char_start: 0,
            char_end: 22,
            quote: 'Verified exact fixture.',
            truncated: false
          }
        }
      }
    if (path === '/current-affairs/revision' || path === '/current-affairs/revision/repeat')
      return {
        status: 200,
        body: {
          status: 'ready',
          receipt: 'e'.repeat(64),
          pending_reason: null,
          questions: [
            {
              stem: 'Fill in the blank: Fictional station measured _____ units.',
              options: ['12', '23', '34', '45']
            }
          ]
        }
      }
    if (path === '/current-affairs/revision/check')
      return {
        status: 200,
        body: {
          status: 'checked',
          pending_reason: null,
          items: [
            {
              answer: '12',
              correct: true,
              excerpt: 'Fictional station measured 12 units.',
              chunk_id: 7,
              document_id: 3,
              document_title: 'Invented local water model',
              document_sha256: 'a'.repeat(64),
              page: 2,
              char_start: 0,
              char_end: 35
            }
          ]
        }
      }
    if (path === '/current-affairs/tracker' && method === 'GET')
      return { status: 200, body: { items: tracked } }
    if (path === '/current-affairs/tracker' && method === 'PUT') {
      const item = {
        ...ENTRY,
        record_id: 'b'.repeat(32),
        category: 'bill',
        classification: 'owner-labelled',
        note: 'Revisit with my own notes.',
        review_on: null,
        revision: 0,
        due: false
      }
      tracked = [item]
      return { status: 200, body: item }
    }
    if (path === '/current-affairs/reading' && method === 'GET')
      return { status: 200, body: reading }
    if (path === '/current-affairs/reading' && method === 'POST') {
      const now = Date.now()
      reading = {
        id: 'a'.repeat(32),
        revision: 0,
        status: 'active',
        started_ms: now,
        deadline_ms: now + 2_100_000,
        day: null,
        reading_day: '2027-01-01',
        ended_ms: null,
        item_count: 1,
        reviewed_count: 0,
        items: [{ ...ENTRY, reviewed: false, note: '' }]
      }
      return { status: 201, body: reading }
    }
    if (path === '/current-affairs/reading/review' && reading) {
      reading = {
        ...reading,
        revision: 1,
        reviewed_count: 1,
        items: [{ ...ENTRY, reviewed: true, note: 'Compare with my governance notes.' }]
      }
      return { status: 200, body: reading }
    }
    if (path.startsWith('/current-affairs/related')) {
      if (method === 'PUT') saved = true
      if (method === 'DELETE') saved = false
      return {
        status: 200,
        body: {
          provenance: 'owner_supplied_snapshot',
          match_basis: 'headline',
          saved: [
            ...(saved
              ? [
                  {
                    ...target,
                    static_evidence: {
                      verified_pages: 1.6,
                      target_pages: 10,
                      percent: parentScope ? null : 16,
                      verified_sessions: 1,
                      direct_recorded_sessions: 2
                    }
                  }
                ]
              : []),
            ...(hasPassage ? [passage] : [])
          ],
          suggestions: saved ? [] : [target]
        }
      }
    }
    if (path === '/current-affairs/sources') {
      const source = { ...SOURCE, live: { ...SOURCE.live, enabled: liveOn } }
      return { status: 200, body: { sources: [source], live_fetch_enabled: liveOn } }
    }
    if (path === '/current-affairs/fetch') {
      fetched = true
      const at = '2026-12-24T10:00:00Z'
      const live = { ...SOURCE.live, enabled: true, last_attempt: at, last_success: at }
      const source = { ...SOURCE, live: { ...live, new_items: 1 } }
      return { status: 200, body: { sources: [source], live_fetch_enabled: true } }
    }
    if (path.startsWith('/current-affairs/daily')) {
      return {
        status: 200,
        body: {
          day: null,
          timezone: 'Asia/Kolkata',
          minutes: 35,
          headline_count: 0,
          stories: [],
          weak_topics: [],
          unlinked_relevant: 0,
          ai_pending: 0,
          notice: null
        }
      }
    }
    if (path.startsWith('/current-affairs/digest')) {
      return {
        status: 200,
        body: {
          day: null,
          timezone: 'Asia/Kolkata',
          items: fetched
            ? [{ ...ENTRY, provenance: 'publisher_feed', summary: 'Short publisher note.' }]
            : imported
              ? [ENTRY]
              : []
        }
      }
    }
    if (path === `/current-affairs/import/${SOURCE.id}`) {
      if (fail) return { status: 422, body: { detail: 'Snapshot is not valid XML.' } }
      imported = true
      return { status: 200, body: { inserted: 1, duplicates: 0, skipped: 1 } }
    }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  function Host(): React.JSX.Element {
    const [locale, setLocale] = useState<'en' | 'hi'>('en')
    return (
      <LocaleProvider locale={locale}>
        {switchLocale && (
          <button onClick={() => setLocale(locale === 'en' ? 'hi' : 'en')}>Switch locale</button>
        )}
        <MemoryRouter initialEntries={['/ca']}>
          <AppRoutes />
        </MemoryRouter>
      </LocaleProvider>
    )
  }
  render(<Host />)
  return api
}

function snapshot(content: string): File {
  const file = new File([content], 'snapshot.xml', { type: 'application/xml' })
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => new TextEncoder().encode(content).buffer
  })
  return file
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Current Affairs desktop route', () => {
  it('opens the shelf and imports explicit local file bytes through the JSON bridge', async () => {
    const api = setup()
    const user = userEvent.setup()
    expect(await screen.findByRole('heading', { name: 'Current Affairs', level: 1 })).toBeVisible()
    expect(await screen.findByText(/no headlines saved/i)).toBeVisible()
    expect(screen.getByText(/no automatic downloads/i)).toBeVisible()
    expect(screen.getByRole('region', { name: 'Monthly headline review' })).toBeVisible()
    const xml = '<rss version="2.0"><channel /></rss>'
    await user.upload(await screen.findByLabelText('Feed snapshot file'), snapshot(xml))
    await user.click(screen.getByRole('button', { name: 'Import local snapshot' }))
    expect(await screen.findByText(/1 saved, 0 duplicates, 1 skipped/i)).toBeVisible()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: `/current-affairs/import/${SOURCE.id}`,
      body: { xml }
    })
    const sourceLink = await screen.findByRole('link', { name: ENTRY.title })
    expect(sourceLink).toHaveAttribute('href', ENTRY.url)
    expect(sourceLink).toHaveAttribute('target', '_blank')
    expect(sourceLink).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText(/unverified local snapshot/i)).toBeVisible()
  })

  it('shows headlines fetched on request with the publisher summary and their origin', async () => {
    const api = setup({ liveOn: true })
    const user = userEvent.setup()
    expect(await screen.findByText(/checked only when you choose Check now\.$/i)).toBeVisible()
    expect(screen.queryByText(/no automatic downloads/i)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Check now' }))
    expect(await screen.findByRole('link', { name: ENTRY.title })).toBeVisible()
    expect(screen.getByText('Publisher summary: Short publisher note.')).toBeVisible()
    expect(screen.getByText(/fetched from the publisher feed/)).toBeVisible()
    expect(screen.queryByText(/unverified local snapshot/i)).not.toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/current-affairs/fetch',
      body: { opt_in: true }
    })
  })

  it('filters by a date in India without retrieving the publisher page', async () => {
    const api = setup({ hasEntry: true })
    expect(await screen.findByRole('link', { name: ENTRY.title })).toBeVisible()
    fireEvent.change(screen.getByLabelText('Publication date (IST)'), {
      target: { value: '2027-01-01' }
    })
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'GET',
        path: '/current-affairs/digest?day=2027-01-01',
        body: undefined
      })
    )
  })

  it('finds local matches only on request and saves a confirmed syllabus link', async () => {
    const api = setup({ hasEntry: true })
    const owner = userEvent.setup()
    expect(await screen.findByRole('link', { name: ENTRY.title })).toBeVisible()
    expect(api.mock.calls.some(([req]) => req.path.includes('/related'))).toBe(false)
    await owner.click(screen.getByRole('button', { name: 'Find local study links' }))
    expect(await screen.findByText('Matched words: environment, policy')).toBeVisible()
    expect(screen.getByText(/not evidence for the article/i)).toBeVisible()
    expect(api.mock.calls.some(([req]) => req.path === '/current-affairs/related/link')).toBe(false)
    expect(screen.queryByText(/verified-equivalent pages/)).not.toBeInTheDocument()
    await owner.click(screen.getByRole('button', { name: 'Link syllabus topic' }))
    expect(await screen.findByText('Saved by you')).toBeVisible()
    expect(screen.getByText(/1.6 verified-equivalent pages/)).toBeVisible()
    expect(screen.getByText(/2 directly tagged recorded sessions/)).toBeVisible()
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/current-affairs/related/link',
      body: {
        source_id: ENTRY.source_id,
        url: ENTRY.url,
        kind: 'node',
        target_id: 'synthetic-topic',
        confirm: true
      }
    })
    await owner.click(screen.getByRole('button', { name: 'Remove link' }))
    expect(await screen.findByRole('button', { name: 'Link syllabus topic' })).toBeVisible()
  })

  it('starts a local 35-minute window and records only explicit private reviews', async () => {
    const api = setup({ hasEntry: true })
    const owner = userEvent.setup()
    const start = await screen.findByRole('button', { name: 'Start 35-minute reading' })
    await waitFor(() => expect(start).toBeEnabled())
    expect(
      api.mock.calls.some(
        ([req]) => req.method === 'POST' && req.path === '/current-affairs/reading'
      )
    ).toBe(false)
    await owner.click(start)
    expect(await screen.findByRole('timer', { name: 'Reading time remaining' })).toBeVisible()
    expect(screen.getByText('0 of 1 explicitly reviewed')).toBeVisible()
    await owner.click(screen.getByText('Review this item'))
    await owner.click(screen.getByLabelText('Mark reviewed by me'))
    await owner.click(screen.getByLabelText('Private note (optional)'))
    await owner.paste('Compare with my governance notes.')
    await owner.click(screen.getByRole('button', { name: 'Save private review' }))
    expect(await screen.findByText('1 of 1 explicitly reviewed')).toBeVisible()
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/current-affairs/reading/review',
      body: {
        session_id: 'a'.repeat(32),
        revision: 0,
        source_id: ENTRY.source_id,
        url: ENTRY.url,
        reviewed: true,
        note: 'Compare with my governance notes.'
      }
    })
    const reconfirm = screen.getByRole('button', { name: 'Reconfirm reviewed topic links' })
    await waitFor(() => expect(reconfirm).toBeEnabled())
    await owner.click(reconfirm)
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/current-affairs/reading/review',
      body: {
        session_id: 'a'.repeat(32),
        revision: 1,
        source_id: ENTRY.source_id,
        url: ENTRY.url,
        reviewed: true,
        note: 'Compare with my governance notes.',
        reconfirm_edition: true
      }
    })
  })

  it('saves an owner-chosen tracker category with an optional private note only on click', async () => {
    const api = setup({ hasEntry: true })
    const owner = userEvent.setup()
    const select = await screen.findByLabelText('Track a saved headline')
    await waitFor(() =>
      expect(
        screen.getByRole('option', { name: `${ENTRY.title} · ${ENTRY.source_name}` })
      ).toBeInTheDocument()
    )
    await owner.selectOptions(select, `${ENTRY.source_id}:${ENTRY.url}`)
    expect(screen.getByRole('button', { name: 'Save tracker entry' })).toBeDisabled()
    await owner.selectOptions(screen.getByLabelText('My category'), 'bill')
    await owner.click(screen.getByLabelText('Tracker note (optional)'))
    await owner.paste('Revisit with my own notes.')
    expect(
      api.mock.calls.some(
        ([req]) => req.method === 'PUT' && req.path === '/current-affairs/tracker'
      )
    ).toBe(false)
    await owner.click(screen.getByRole('button', { name: 'Save tracker entry' }))
    expect(await screen.findByText(/owner category: bill/i)).toBeVisible()
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/current-affairs/tracker',
      body: {
        source_id: ENTRY.source_id,
        url: ENTRY.url,
        category: 'bill',
        review_on: null,
        note: 'Revisit with my own notes.',
        record_id: null,
        revision: null,
        confirm: true
      }
    })
  })

  it('offers no-credit practice from saved local passages and reveals a quote only after checking', async () => {
    const api = setup({ hasEntry: true, hasPassage: true })
    const owner = userEvent.setup()
    await owner.click(await screen.findByRole('button', { name: 'Find local study links' }))
    expect(api.mock.calls.some(([req]) => req.path.includes('/revision'))).toBe(false)
    await owner.click(await screen.findByRole('button', { name: 'Practice from linked passages' }))
    expect(await screen.findByText(/no study credit/i)).toBeVisible()
    expect(screen.queryByText('Fictional station measured 12 units.')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Repeat this passage practice' })
    ).not.toBeInTheDocument()
    await owner.click(screen.getByRole('radio', { name: '12' }))
    await owner.click(screen.getByRole('button', { name: 'Check source answers' }))
    expect(await screen.findByText('Fictional station measured 12 units.')).toBeVisible()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/current-affairs/revision/check',
      body: { source_id: ENTRY.source_id, url: ENTRY.url, receipt: 'e'.repeat(64), choices: [0] }
    })
    await owner.click(screen.getByRole('button', { name: 'Repeat this passage practice' }))
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/current-affairs/revision/repeat',
      body: { source_id: ENTRY.source_id, url: ENTRY.url, receipt: 'e'.repeat(64) }
    })
    expect(await screen.findByRole('radio', { name: '12' })).not.toBeChecked()
    expect(screen.queryByText('Fictional station measured 12 units.')).not.toBeInTheDocument()
  })

  it('refuses large files before IPC and reports actionable import errors', async () => {
    const api = setup({ fail: true })
    const user = userEvent.setup()
    const input = await screen.findByLabelText('Feed snapshot file')
    await user.upload(input, new File(['x'.repeat(512 * 1024 + 1)], 'large.xml'))
    await user.click(screen.getByRole('button', { name: 'Import local snapshot' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/512 kiB/i)
    expect(api.mock.calls.some(([req]) => req.method === 'POST')).toBe(false)
    await user.upload(input, snapshot('<rss>'))
    await user.click(screen.getByRole('button', { name: 'Import local snapshot' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Snapshot is not valid XML.')
  })
})

it('does not present overlapping scope target allocation as a retention percentage', async () => {
  setup({ hasEntry: true, parentScope: true })
  const owner = userEvent.setup()
  await owner.click(await screen.findByRole('button', { name: 'Find local study links' }))
  await owner.click(screen.getByRole('button', { name: 'Link syllabus topic' }))
  expect(
    await screen.findByText(/percentage omitted for overlapping scope allocation/)
  ).toBeVisible()
  expect(screen.queryByText(/No page target configured/)).not.toBeInTheDocument()
})

it('verifies only the selected saved passage explicitly and labels the exact quote', async () => {
  const api = setup({ hasEntry: true, hasPassage: true })
  const owner = userEvent.setup()
  await owner.click(await screen.findByRole('button', { name: 'Find local study links' }))
  expect(screen.queryByText('This is a previously linked passage.')).not.toBeInTheDocument()
  expect(screen.queryByText('Verified exact fixture.')).not.toBeInTheDocument()
  expect(api.mock.calls.some(([req]) => req.path.includes('/verify-passage'))).toBe(false)
  await owner.click(screen.getByRole('button', { name: 'Verify selected linked passage' }))
  expect(await screen.findByText('Verified exact fixture.')).toBeInTheDocument()
  expect(screen.getByText(/not article or legal facts/i)).toBeVisible()
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/current-affairs/related/verify-passage',
    body: { source_id: ENTRY.source_id, url: ENTRY.url, target_id: '7' }
  })
})

it('switches the current affairs shelf to Hindi and back without changing source data or import authority', async () => {
  const bridge = setup({ hasEntry: true, switchLocale: true })
  expect(await screen.findByRole('heading', { name: 'Current Affairs', level: 1 })).toBeVisible()
  expect(await screen.findByRole('link', { name: ENTRY.title })).toHaveAttribute('href', ENTRY.url)
  const callsBefore = bridge.mock.calls.length
  fireEvent.click(screen.getByRole('button', { name: 'Switch locale' }))
  expect(screen.getByRole('heading', { name: 'समसामयिकी', level: 1 })).toBeVisible()
  expect(screen.getByLabelText('प्रकाशन की तारीख (IST)')).toBeVisible()
  expect(screen.getByLabelText('प्रकाशक')).toHaveValue(SOURCE.id)
  expect(screen.getByRole('option', { name: SOURCE.name })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: ENTRY.title })).toHaveAttribute('href', ENTRY.url)
  expect(bridge.mock.calls.length).toBe(callsBefore)
  const xml = '<rss version="2.0"><channel /></rss>'
  fireEvent.change(screen.getByLabelText('फ़ीड स्नैपशॉट फ़ाइल'), {
    target: { files: [snapshot(xml)] }
  })
  expect(bridge.mock.calls.some(([req]) => req.method === 'POST')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'स्थानीय स्नैपशॉट आयात करें' }))
  expect(await screen.findByText('1 सहेजे गए, 0 डुप्लिकेट, 1 छोड़े गए।')).toBeVisible()
  expect(bridge).toHaveBeenCalledWith({
    method: 'POST',
    path: `/current-affairs/import/${SOURCE.id}`,
    body: { xml }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Switch locale' }))
  expect(screen.getByRole('heading', { name: 'Current Affairs', level: 1 })).toBeVisible()
  expect(screen.getByText('1 saved, 0 duplicates, 1 skipped.')).toBeVisible()
  // The import reloads the shelf, so the link may be away for a moment on a slow machine.
  expect(await screen.findByRole('link', { name: ENTRY.title })).toHaveAttribute('href', ENTRY.url)
})
