import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import {
  BillObservationForm,
  BillObservationSummary,
  type BillObservation
} from './bill-observation'

vi.mock('../api/client', () => ({ api: vi.fn() }))
const gate = vi.hoisted(() => ({
  privacyPending: false,
  privacyUncertain: false,
  privacyRevision: 0
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
afterEach(() => {
  vi.clearAllMocks()
  gate.privacyPending = false
  gate.privacyUncertain = false
  gate.privacyRevision = 0
})
const entry = {
  source_id: 'pib',
  url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=9990001',
  title: 'Fictional report'
}
const bill: BillObservation = {
  name: 'Test Bill',
  house: 'lok-sabha',
  year: 2026,
  stage: 'introduced',
  checked_on: '2026-12-20'
}
const previous = {
  ...entry,
  category: 'bill',
  record_id: 'a'.repeat(32),
  revision: 0,
  note: '',
  review_on: null,
  bill,
  bill_source_current: true
}
const revision = 'b'.repeat(32)
const snapshot = { revision, items: [] }
it('requires a separate owner attestation and sends the exact snapshot-bound fields', async () => {
  const changed = vi.fn()
  const calls = vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'GET') return snapshot
    if (path.endsWith('/bill')) return { revision: 'c'.repeat(32), item: previous }
    throw Error('unexpected')
  })
  render(<BillObservationForm entry={entry} disabled={false} onChanged={changed} />)
  expect(calls).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Review Bill / Act observation' }))
  const approval = await screen.findByRole('checkbox', { name: /I confirm these owner-reported/ })
  await waitFor(() => expect(approval).toBeEnabled())
  fireEvent.change(screen.getByLabelText('Bill / Act name'), { target: { value: bill.name } })
  fireEvent.change(screen.getByLabelText('Reported house'), { target: { value: bill.house } })
  fireEvent.change(screen.getByLabelText('Reported year'), { target: { value: String(bill.year) } })
  fireEvent.change(screen.getByLabelText('Reported stage'), { target: { value: bill.stage } })
  fireEvent.change(screen.getByLabelText('Owner checked date (IST)'), {
    target: { value: bill.checked_on }
  })
  const save = screen.getByRole('button', { name: 'Save owner Bill observation' })
  expect(save).toBeDisabled()
  fireEvent.click(approval)
  fireEvent.click(save)
  await waitFor(() => expect(changed).toHaveBeenCalledOnce())
  expect(calls).toHaveBeenLastCalledWith('PUT', '/current-affairs/tracker/bill', {
    source_id: entry.source_id,
    url: entry.url,
    category: 'bill',
    bill,
    note: '',
    review_on: null,
    record_id: null,
    revision: null,
    expected_tracker_revision: revision,
    confirm: true
  })
})
it('labels changed headline and unknown legal stage without synthesizing status', () => {
  render(
    <BillObservationSummary
      item={{ ...previous, bill: { ...bill, stage: null }, bill_source_current: false }}
    />
  )
  expect(screen.getByText('Owner-reported observation, not current legal status')).toBeVisible()
  expect(screen.getByText('Unknown')).toBeVisible()
  expect(screen.getByText(/Saved headline changed/)).toBeVisible()
  expect(api).not.toHaveBeenCalled()
})

it('immediately hides prior and late Bill quotes on privacy change and requires fresh recheck', async () => {
  const quote = 'Synthetic private exact passage.'
  const receipt = 'a'.repeat(64)
  const result = {
    status: 'verified',
    bill,
    receipt,
    passage: {
      document_id: 2,
      chunk_id: 7,
      page: 1,
      ordinal: 0,
      char_start: 0,
      char_end: quote.length,
      quote,
      book_sha256: 'b'.repeat(64),
      source_digest: 'c'.repeat(64)
    }
  }
  const item = { ...previous, passage_ref: { target_id: '7', receipt } }
  let resolveLate: (value: typeof result) => void = () => undefined
  const late = new Promise<typeof result>((resolve) => {
    resolveLate = resolve
  })
  const calls = vi
    .mocked(api)
    .mockResolvedValueOnce(result)
    .mockImplementationOnce(async () => late)
  const { rerender } = render(<BillObservationSummary item={item} />)
  const start = (): void => {
    fireEvent.click(screen.getByRole('checkbox', { name: /Recheck this saved local source/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Recheck Bill passage' }))
  }
  start()
  expect(await screen.findByText(quote)).toBeVisible()
  gate.privacyPending = true
  rerender(<BillObservationSummary item={item} />)
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  gate.privacyPending = false
  gate.privacyUncertain = true
  rerender(<BillObservationSummary item={item} />)
  expect(screen.queryByRole('button', { name: 'Recheck Bill passage' })).not.toBeInTheDocument()
  gate.privacyUncertain = false
  gate.privacyRevision++
  rerender(<BillObservationSummary item={item} />)
  expect(screen.getByRole('button', { name: 'Recheck Bill passage' })).toBeDisabled()
  start()
  gate.privacyPending = true
  rerender(<BillObservationSummary item={item} />)
  await act(async () => {
    resolveLate(result)
    await late
  })
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  gate.privacyPending = false
  gate.privacyRevision++
  rerender(<BillObservationSummary item={item} />)
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Recheck Bill passage' })).toBeDisabled()
  expect(calls).toHaveBeenCalledTimes(2)
})
