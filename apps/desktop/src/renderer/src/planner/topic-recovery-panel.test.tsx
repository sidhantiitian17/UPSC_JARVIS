import { LocaleProvider } from '../i18n/locale-context'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { TopicRecoveryPanel } from './topic-recovery-panel'

vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))
afterEach(() => vi.clearAllMocks())

const source = {
  source_day: '2027-01-02',
  node_id: 'gs.m1',
  title: 'Theme A',
  minutes: 60,
  source_plan_digest: 'a'.repeat(64)
}
const destination_day = '2027-01-07'
const move = {
  source_day: source.source_day,
  node_id: source.node_id,
  source_plan_digest: source.source_plan_digest,
  destination_day
}
const resolved = {
  ...move,
  title: source.title,
  minutes: source.minutes,
  source_snapshot_sha256: 'b'.repeat(64),
  source_focus_seconds: 0,
  source_verified_seconds: 0
}
const batch = {
  id: '1'.repeat(32),
  confirmed_at: '2027-01-05T10:00:00Z',
  moves: [resolved],
  destinations: { [destination_day]: 'd'.repeat(64) }
}
const eligible = {
  today: '2027-01-05',
  revision: '2'.repeat(32),
  roster_available: true,
  sources: [source],
  recoveries: []
}
const body = {
  expected_revision: eligible.revision,
  owner_uncompleted: true,
  moves: [move],
  future: [{ day: destination_day, capacity_minutes: 180, review_reserve_minutes: 15 }],
  exam_day: '2027-01-20',
  revision_buffer_days: 3
}
const preview = {
  today: eligible.today,
  schedule_revision: eligible.revision,
  preview_digest: 'e'.repeat(64),
  ready: true,
  moves: [resolved],
  destinations: [
    {
      day: destination_day,
      capacity_minutes: 180,
      review_reserve_minutes: 15,
      mock_minutes: 60,
      recorded_focus_seconds: 0,
      requested_minutes: 60,
      remaining_minutes: 45,
      shortfall_minutes: 0,
      status: 'ready',
      draft: {
        day: destination_day,
        status: 'ready',
        preview_digest: 'd'.repeat(64),
        study_minutes: 60,
        review_minutes: 15,
        mock_reserved_minutes: 60,
        unallocated_minutes: 45,
        topics: [{ node_id: source.node_id, minutes: 60 }]
      }
    }
  ],
  total_moved_minutes: 60,
  preview_only: true
}

async function fill(submit = true): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Recover whole topic allocations' }))
  const checkbox = await screen.findByRole('checkbox', { name: /Theme A/ })
  await waitFor(() => expect(checkbox).toBeEnabled())
  fireEvent.click(checkbox)
  fireEvent.change(screen.getByLabelText('Destination date for Theme A (2027-01-02)'), {
    target: { value: destination_day }
  })
  fireEvent.change(screen.getByLabelText('Total minutes 2027-01-07'), { target: { value: '180' } })
  fireEvent.change(screen.getByLabelText('Review reserve 2027-01-07'), { target: { value: '15' } })
  fireEvent.change(screen.getByLabelText('Exam date (excluded)'), {
    target: { value: '2027-01-20' }
  })
  fireEvent.change(screen.getByLabelText('Revision buffer days'), { target: { value: '3' } })
  const next = screen.getByRole('button', { name: 'Preview exact recovery' })
  expect(next).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /I attest every selected/ }))
  expect(next).toBeEnabled()
  if (submit) fireEvent.click(next)
}

it('previews exact whole minutes and requires separate explicit confirmation', async () => {
  const calls = vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'GET') return eligible
    if (path.endsWith('/preview')) return preview
    return { revision: '3'.repeat(32), batch, added_dates: [destination_day] }
  })
  const view = render(
    <LocaleProvider locale="en">
      <TopicRecoveryPanel />
    </LocaleProvider>
  )
  expect(calls).not.toHaveBeenCalled()
  await fill()
  const confirm = await screen.findByRole('button', { name: 'Confirm exact recovery' })
  expect(calls).toHaveBeenLastCalledWith('POST', '/planner/topic-recovery/preview', body)
  expect(confirm).toBeDisabled()
  expect(screen.getByText(/Remaining 45 min/)).toBeVisible()
  const count = calls.mock.calls.length
  view.rerender(
    <LocaleProvider locale="hi">
      <TopicRecoveryPanel />
    </LocaleProvider>
  )
  expect(screen.getByRole('button', { name: 'सटीक रिकवरी की पुष्टि करें' })).toBeDisabled()
  expect(screen.getByText(/शेष 45 मिनट/)).toBeInTheDocument()
  expect(
    within(screen.getByRole('region', { name: 'रिकवरी से पहले और बाद में' })).getByText(
      /2027-01-02 · Theme A: 60 मिनट/
    )
  ).toBeVisible()
  expect(calls).toHaveBeenCalledTimes(count)
  view.rerender(
    <LocaleProvider locale="en">
      <TopicRecoveryPanel />
    </LocaleProvider>
  )
  expect(screen.getByRole('button', { name: 'Confirm exact recovery' })).toBeDisabled()

  fireEvent.click(screen.getByRole('checkbox', { name: /I approve these exact/ }))
  fireEvent.click(confirm)
  expect(await screen.findByText(/Recovery confirmed/)).toBeVisible()
  expect(calls).toHaveBeenLastCalledWith('POST', '/planner/topic-recovery/confirm', {
    ...body,
    preview_digest: preview.preview_digest,
    confirmed: true
  })
})

it('cannot confirm a colliding destination and can explicitly withdraw an existing future recovery', async () => {
  const calls = vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'GET') return { ...eligible, recoveries: [{ batch, can_withdraw: true }] }
    if (path.endsWith('/preview'))
      return {
        ...preview,
        ready: false,
        destinations: [{ ...preview.destinations[0], status: 'collision', draft: null }]
      }
    return { revision: '3'.repeat(32), removed_dates: [destination_day] }
  })
  render(<TopicRecoveryPanel />)
  await fill()
  expect(await screen.findByText('Recovery blocked')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Confirm exact recovery' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Withdraw recovery' }))
  expect(calls).toHaveBeenLastCalledWith('POST', '/planner/topic-recovery/preview', body)
  fireEvent.click(screen.getByRole('button', { name: 'Confirm whole withdrawal' }))
  expect(await screen.findByText(/Recovery withdrawn/)).toBeVisible()
  expect(calls).toHaveBeenLastCalledWith('POST', '/planner/topic-recovery/withdraw', {
    batch_id: batch.id,
    expected_revision: eligible.revision,
    confirmed: true
  })
})

it.each(['unavailable', 'malformed'] as const)(
  'requires a fresh GET after a %s refresh, leaving old selections inert',
  async (failure) => {
    let reads = 0
    const calls = vi.mocked(api).mockImplementation(async (method) => {
      if (method !== 'GET') throw Error('unexpected write or preview')
      reads++
      if (reads === 2) {
        if (failure === 'unavailable') throw Error('unavailable')
        return { ...eligible, revision: 'not-a-revision' }
      }
      return { ...eligible, recoveries: [{ batch, can_withdraw: true }] }
    })
    render(<TopicRecoveryPanel />)
    await fill(false)
    expect(screen.getByRole('button', { name: 'Preview exact recovery' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh recovery sources' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/refresh before retrying/i)
    expect(screen.getByRole('checkbox', { name: /Theme A/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Preview exact recovery' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Withdraw recovery' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: /I attest every selected/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh recovery sources' }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Theme A/ })).toBeEnabled())
    expect(screen.getByRole('checkbox', { name: /Theme A/ })).not.toBeChecked()
    expect(screen.queryByRole('button', { name: 'Preview exact recovery' })).not.toBeInTheDocument()
    expect(calls.mock.calls.every(([method]) => method === 'GET')).toBe(true)
  }
)

it('enforces exact next-seven-days and exam-buffer edges before sending preview', async () => {
  vi.mocked(api).mockResolvedValue(eligible)
  render(<TopicRecoveryPanel />)
  await fill(false)
  const destination = screen.getByLabelText('Destination date for Theme A (2027-01-02)')
  const exam = screen.getByLabelText('Exam date (excluded)')
  const buffer = screen.getByLabelText('Revision buffer days')
  const attest = screen.getByRole('checkbox', { name: /I attest every selected/ })
  const next = screen.getByRole('button', { name: 'Preview exact recovery' })
  const set = (field: HTMLElement, value: string): void => {
    fireEvent.change(field, { target: { value } })
  }
  set(buffer, '0')
  set(exam, '2027-01-13')
  set(destination, '2027-01-12')
  fireEvent.click(attest)
  expect(next).toBeEnabled() // exactly seven days, one day before exam
  expect(destination).toHaveAttribute('min', '2027-01-06')
  expect(destination).toHaveAttribute('max', '2027-01-12')
  set(destination, '2027-01-13')
  fireEvent.click(attest)
  expect(next).toBeDisabled() // eight days or exam day
  set(destination, '2027-01-12')
  set(exam, '2027-01-15')
  set(buffer, '3')
  fireEvent.click(attest)
  expect(next).toBeDisabled() // first revision buffer day excluded
  set(exam, '2027-01-16')
  fireEvent.click(attest)
  expect(next).toBeEnabled() // exactly one day before the buffer
  set(exam, '2027-01-05')
  fireEvent.click(attest)
  expect(next).toBeDisabled()
  expect(vi.mocked(api).mock.calls.every(([method]) => method === 'GET')).toBe(true)
})
