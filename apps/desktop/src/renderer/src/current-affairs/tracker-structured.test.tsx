import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { TrackerPanel } from './tracker-panel'
import type { components } from '@jarvis/shared'
import type { Structured } from './tracker-structured'
const PATH = '/current-affairs/tracker'
const headline: components['schemas']['CurrentAffairsEntryOut'] = {
  source_id: 'fixture',
  source_name: 'Fixture feed',
  title: 'Synthetic saved headline',
  url: 'https://example.invalid/fixture',
  published_at: '2026-12-24T10:00:00+00:00',
  provenance: 'owner_supplied_snapshot'
}
const entered: Structured = {
  name: 'Synthetic index',
  edition: null,
  year: 2026,
  reporting_body: null,
  rank: 12,
  value: '1.2500',
  units: 'points'
}
const receipt = 'a'.repeat(64)
const quote = 'Synthetic exact source passage.'
const passage = {
  document_id: 2,
  chunk_id: 7,
  page: 3,
  ordinal: 0,
  char_start: 0,
  char_end: quote.length,
  quote,
  book_sha256: 'b'.repeat(64),
  source_digest: 'c'.repeat(64)
}
const saved = {
  ...headline,
  record_id: 'd'.repeat(32),
  revision: 0,
  category: 'index',
  note: 'Private note',
  review_on: null,
  classification: 'owner-labelled',
  due: false,
  structured: entered,
  passage_ref: { target_id: '7', receipt }
}
const link = {
  kind: 'chunk',
  target_id: '7',
  title: 'Fixture PDF',
  page: 3,
  document_id: 2,
  matched_terms: [],
  excerpt: null
}
type Req = { method: string; path: string; body?: unknown }
type Res = { status: number; body: unknown }
function setup(initial: unknown[] = []): Mock<(req: Req) => Promise<Res>> {
  const api = vi.fn<(req: Req) => Promise<Res>>(async (req) => {
    if (req.path === PATH && req.method === 'GET') return { status: 200, body: { items: initial } }
    if (req.path === PATH && req.method === 'PUT') return { status: 200, body: saved }
    if (req.path === '/current-affairs/related')
      return {
        status: 200,
        body: {
          saved: [link],
          suggestions: [{ ...link, target_id: '8', title: 'Unconfirmed suggestion' }]
        }
      }
    if (req.path === `${PATH}/passage/preview`)
      return { status: 200, body: { status: 'verified', passage, receipt } }
    if (req.path === `${PATH}/structured/use`)
      return { status: 200, body: { status: 'verified', passage, receipt, structured: entered } }
    throw Error('unexpected path')
  })
  vi.stubGlobal('jarvis', { api })
  render(<TrackerPanel entries={[headline]} />)
  return api
}
afterEach(() => vi.unstubAllGlobals())
async function chooseIndex(): Promise<void> {
  fireEvent.change(await screen.findByLabelText('Track a saved headline'), {
    target: { value: `${headline.source_id}:${headline.url}` }
  })
  fireEvent.change(screen.getByLabelText('My category'), { target: { value: 'index' } })
  fireEvent.click(
    screen.getByRole('button', { name: 'Add structured revision details (optional)' })
  )
}
it('owner-entered fields remain unknown until entered and exact local passage attaches only on explicit save', async () => {
  const api = setup()
  await chooseIndex()
  expect(screen.getByLabelText('Name (optional)')).toHaveValue('')
  fireEvent.change(screen.getByLabelText('Name (optional)'), { target: { value: entered.name } })
  fireEvent.change(screen.getByLabelText('Year (1800–2100, optional)'), {
    target: { value: '2026' }
  })
  fireEvent.change(screen.getByLabelText('Index rank (optional)'), { target: { value: '12' } })
  fireEvent.change(screen.getByLabelText('Value (decimal, optional)'), {
    target: { value: '1.2500' }
  })
  expect(screen.getByRole('button', { name: 'Save tracker entry' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Value units (optional)'), { target: { value: 'points' } })
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Find saved linked passages' }))
  const selected = await screen.findByLabelText('Linked local passage')
  expect(screen.queryByRole('option', { name: /Unconfirmed suggestion/ })).not.toBeInTheDocument()
  fireEvent.change(selected, { target: { value: '7' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview exact tracker passage' }))
  expect(await screen.findByText(quote)).toBeVisible()
  expect(api.mock.calls.some(([req]) => req.method === 'PUT')).toBe(false)
  fireEvent.click(screen.getByRole('checkbox', { name: /Attach this exact checked passage/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Save tracker entry' }))
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith({
      method: 'PUT',
      path: PATH,
      body: {
        source_id: headline.source_id,
        url: headline.url,
        category: 'index',
        review_on: null,
        note: '',
        record_id: null,
        revision: null,
        confirm: true,
        structured: entered,
        passage_ref: { target_id: '7', receipt }
      }
    })
  )
})
it('category switch cannot silently discard existing rank/details or source; explicit clearing is required', async () => {
  const api = setup([saved])
  fireEvent.click(await screen.findByRole('button', { name: 'Edit tracker' }))
  fireEvent.change(screen.getByLabelText('My category'), { target: { value: 'bill' } })
  expect(screen.getByRole('button', { name: 'Save tracker entry' })).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /Clear structured details explicitly/ }))
  expect(screen.getByRole('button', { name: 'Save tracker entry' })).toBeDisabled()
  fireEvent.click(
    screen.getByRole('checkbox', { name: /Remove the saved passage receipt explicitly/ })
  )
  expect(screen.getByRole('button', { name: 'Save tracker entry' })).toBeEnabled()
  api.mockResolvedValueOnce({
    status: 200,
    body: { ...saved, category: 'bill', structured: null, passage_ref: null, revision: 1 }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save tracker entry' }))
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith({
      method: 'PUT',
      path: PATH,
      body: {
        source_id: headline.source_id,
        url: headline.url,
        category: 'bill',
        review_on: null,
        note: 'Private note',
        record_id: saved.record_id,
        revision: 0,
        confirm: true,
        structured: null,
        passage_ref: null
      }
    })
  )
})
it('saved revision requires owner recheck and stale receipt never displays old or invented quote', async () => {
  const api = setup([saved])
  expect(await screen.findByText('1.2500 points')).toBeVisible()
  const recheck = screen.getByRole('button', { name: 'Recheck saved tracker passage' })
  expect(recheck).toBeDisabled()
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('checkbox', { name: /I want to recheck this saved source/ }))
  fireEvent.click(recheck)
  expect(await screen.findByText(quote)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: `${PATH}/structured/use`,
    body: {
      source_id: headline.source_id,
      url: headline.url,
      record_id: saved.record_id,
      revision: 0,
      receipt,
      confirm: true
    }
  })
  fireEvent.click(screen.getByRole('checkbox', { name: /I want to recheck this saved source/ }))
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  api.mockResolvedValueOnce({
    status: 200,
    body: { status: 'pending', structured: null, passage: null, receipt: null }
  })
  fireEvent.click(recheck)
  expect(await screen.findByText(/No checked passage available/)).toBeVisible()
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  expect(api.mock.calls.some(([req]) => req.method === 'PUT')).toBe(false)
})
it('legacy category-only edit preserves omitted structured fields and stale mutation blocks retry until reload', async () => {
  const api = setup([{ ...saved, structured: undefined, passage_ref: undefined }])
  fireEvent.click(await screen.findByRole('button', { name: 'Edit tracker' }))
  expect(screen.getByText(/No structured details saved/)).toBeVisible()
  api.mockResolvedValueOnce({ status: 409, body: { detail: 'Tracker changed. Reopen it.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save tracker entry' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Tracker changed. Reopen it.')
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: PATH,
    body: {
      source_id: headline.source_id,
      url: headline.url,
      category: 'index',
      review_on: null,
      note: 'Private note',
      record_id: saved.record_id,
      revision: 0,
      confirm: true
    }
  })
  expect(screen.getByRole('button', { name: 'Save tracker entry' })).toBeDisabled()
})
it('treats optional generated response fields as unknown rather than blocking a report edit', async () => {
  setup([
    { ...saved, category: 'report', structured: { name: 'Synthetic report' }, passage_ref: null }
  ])
  expect(await screen.findByText('Synthetic report')).toBeVisible()
  expect(screen.queryByText('undefined')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Edit tracker' }))
  expect(screen.getByLabelText('Name (optional)')).toHaveValue('Synthetic report')
  expect(screen.getByRole('button', { name: 'Save tracker entry' })).toBeEnabled()
})
