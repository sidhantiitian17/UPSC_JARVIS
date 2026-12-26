import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import {
  BillObservationForm,
  BillObservationSummary,
  BillSuggestions,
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

it('preserves owner fields, enum values, note and explicit snapshot approval through EN–HI–EN', async () => {
  const note = 'Private raw note; नहीं बदलना'
  const changed = vi.fn()
  const calls = vi.mocked(api).mockImplementation(async (method) => {
    if (method === 'GET') return snapshot
    return { revision: 'c'.repeat(32), item: { ...previous, note } }
  })
  const form = <BillObservationForm entry={entry} disabled={false} onChanged={changed} />
  const { rerender } = render(<LocaleProvider locale="en">{form}</LocaleProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Review Bill / Act observation' }))
  await waitFor(() =>
    expect(screen.getByRole('checkbox', { name: /I confirm these owner-reported/ })).toBeEnabled()
  )
  fireEvent.change(screen.getByLabelText('Bill / Act name'), { target: { value: bill.name } })
  fireEvent.change(screen.getByLabelText('Reported house'), { target: { value: bill.house } })
  fireEvent.change(screen.getByLabelText('Reported year'), { target: { value: String(bill.year) } })
  fireEvent.change(screen.getByLabelText('Reported stage'), { target: { value: bill.stage } })
  fireEvent.change(screen.getByLabelText('Owner checked date (IST)'), {
    target: { value: bill.checked_on }
  })
  fireEvent.change(screen.getByLabelText('Private Bill note'), { target: { value: note } })
  rerender(<LocaleProvider locale="hi">{form}</LocaleProvider>)
  expect(screen.getByLabelText('विधेयक / अधिनियम का नाम')).toHaveValue(bill.name)
  expect(screen.getByLabelText('बताया गया सदन')).toHaveValue(bill.house)
  expect(screen.getByRole('option', { name: 'लोक सभा' })).toBeVisible()
  expect(screen.getByLabelText('बताया गया चरण')).toHaveValue(bill.stage)
  expect(screen.getByRole('option', { name: 'पेश किया गया' })).toBeVisible()
  expect(screen.getByLabelText('निजी विधेयक नोट')).toHaveValue(note)
  expect(calls).toHaveBeenCalledTimes(1)
  const save = screen.getByRole('button', { name: 'मालिक का विधेयक अवलोकन सहेजें' })
  expect(save).toBeDisabled()
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'मैं मालिक द्वारा बताए गए इन विवरणों की पुष्टि करता हूँ, सत्यापित कानूनी स्थिति की नहीं।'
    })
  )
  fireEvent.click(save)
  await waitFor(() => expect(changed).toHaveBeenCalledOnce())
  expect(calls).toHaveBeenLastCalledWith('PUT', '/current-affairs/tracker/bill', {
    source_id: entry.source_id,
    url: entry.url,
    category: 'bill',
    bill,
    note,
    review_on: null,
    record_id: null,
    revision: null,
    expected_tracker_revision: revision,
    confirm: true
  })
  rerender(<LocaleProvider locale="en">{form}</LocaleProvider>)
  expect(screen.getByRole('button', { name: 'Review Bill / Act observation' })).toBeVisible()
  expect(calls).toHaveBeenCalledTimes(2)
})

it('keeps unconfirmed publisher status and row words verbatim with exact notice action across locales', async () => {
  const item = {
    id: 'd'.repeat(64),
    title: 'Synthetic Rivers Bill',
    source_name: 'Fictional publisher',
    url: 'https://example.invalid/rivers',
    row_context: 'Original row: Introduced'
  }
  const notice = {
    id: 'e'.repeat(64),
    title: 'Synthetic Roads Bill',
    source_name: 'Fictional publisher',
    url: 'https://example.invalid/roads',
    previous_status: 'Introduced',
    new_status: 'Passed by Lok Sabha'
  }
  vi.mocked(api)
    .mockResolvedValueOnce({ items: [item], notices: [notice] })
    .mockResolvedValueOnce({ items: [item], notices: [] })
  const onAdded = vi.fn()
  const panel = <BillSuggestions onAdded={onAdded} />
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(
    await screen.findByText(/Row words \(unconfirmed\): Original row: Introduced/)
  ).toBeVisible()
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('region', { name: 'विधेयक सुझाव' })).toBeVisible()
  expect(screen.getByText(/पंक्ति के शब्द \(अपुष्ट\): Original row: Introduced/)).toBeVisible()
  expect(screen.getByText(/Introduced.*Passed by Lok Sabha/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'विधेयक का पृष्ठ खोलें' })).toHaveAttribute(
    'href',
    notice.url
  )
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'स्थिति सूचना हटाएँ: Synthetic Roads Bill' }))
  await waitFor(() => expect(screen.queryByText(/अपुष्ट स्थिति बदलाव:/)).not.toBeInTheDocument())
  expect(api).toHaveBeenLastCalledWith(
    'POST',
    '/current-affairs/tracker/bill/suggestions/' + notice.id,
    { action: 'dismiss-notice', confirm: true }
  )
  expect(onAdded).not.toHaveBeenCalled()
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByText(/Row words \(unconfirmed\): Original row: Introduced/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})

it('localizes only the owner observation labels, never inferring a missing legal status', () => {
  const summary = (
    <BillObservationSummary
      item={{ ...previous, bill: { ...bill, stage: null }, bill_source_current: false }}
    />
  )
  const { rerender } = render(<LocaleProvider locale="en">{summary}</LocaleProvider>)
  expect(screen.getByText('Unknown')).toBeVisible()
  rerender(<LocaleProvider locale="hi">{summary}</LocaleProvider>)
  expect(screen.getByText('अज्ञात')).toBeVisible()
  expect(screen.getByText('Test Bill')).toBeVisible()
  expect(screen.getByText('2026-12-20')).toBeVisible()
  expect(screen.getByText(/सहेजी गई सुर्खी बदल गई है/)).toBeVisible()
  rerender(<LocaleProvider locale="en">{summary}</LocaleProvider>)
  expect(screen.getByText('Unknown')).toBeVisible()
  expect(api).not.toHaveBeenCalled()
})
