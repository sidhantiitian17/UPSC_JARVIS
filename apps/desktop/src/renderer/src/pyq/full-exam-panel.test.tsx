import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { FullExamPanel } from './full-exam-panel'

vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))

const path = '/pyq/full-exams'
const digest = 'a'.repeat(64)
const exam = {
  year: 2025,
  paper: 'gs-paper-1',
  series: 'A',
  question_count: 100,
  duration_seconds: 7200,
  correct_points: '2',
  wrong_deduction: '2/3'
}
const item = {
  position: 1,
  number: 1,
  page: 2,
  question_id: 'one',
  stem: 'Original synthetic question.',
  options: ['First option', 'Second option', 'Third option', 'Fourth option'],
  choice: 'b'
}
const run = {
  run_id: 'local-run',
  spec: exam,
  status: 'active',
  started_at: '2025-01-01T00:00:00Z',
  expires_at: '2099-01-01T00:00:00Z',
  version: 3,
  blocked_reason: null,
  result: null,
  items: [item]
}

beforeEach(() => {
  vi.mocked(api).mockReset()
})

describe('Full Prelims mock', () => {
  it('requires exact availability and shows the sidecar reason instead of silently padding', async () => {
    vi.mocked(api).mockResolvedValueOnce(null).mockResolvedValueOnce({
      can_start: false,
      expected: 100,
      eligible: 0,
      preview_id: digest,
      reason: 'Review every question in the pinned booklet.'
    })
    render(<FullExamPanel onBack={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Check local paper' }))
    expect(await screen.findByText('Review every question in the pinned booklet.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Start timed paper' })).toBeDisabled()
    expect(vi.mocked(api)).toHaveBeenCalledTimes(2)
  })

  it('requires a fresh preview after edits and passes the exact explicit Start settings', async () => {
    const eligible = {
      can_start: true,
      expected: 100,
      eligible: 100,
      preview_id: digest,
      reason: null
    }
    vi.mocked(api)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(eligible)
      .mockResolvedValueOnce(eligible)
      .mockResolvedValueOnce(run)
    render(<FullExamPanel onBack={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Check local paper' }))
    const start = screen.getByRole('button', { name: 'Start timed paper' })
    await waitFor(() => expect(start).toBeEnabled())
    fireEvent.change(screen.getByLabelText('Wrong deduction'), { target: { value: '1/2' } })
    expect(start).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Check local paper' }))
    await waitFor(() => expect(start).toBeEnabled())
    fireEvent.click(start)
    expect(await screen.findByText(item.stem)).toBeVisible()
    expect(vi.mocked(api)).toHaveBeenLastCalledWith(
      'POST',
      path,
      expect.objectContaining({ wrong_deduction: '1/2', preview_id: digest }),
      false
    )
  })

  it('resumes the saved choice and sends versioned edits before explicit finish', async () => {
    const done = {
      ...run,
      status: 'finished',
      items: [],
      result: { correct: 1, incorrect: 0, skipped: 99, points: '2', max_points: '200' }
    }
    vi.mocked(api)
      .mockResolvedValueOnce(run)
      .mockResolvedValueOnce({ run_id: 'local-run', position: 1, version: 4, choice: 'a' })
      .mockResolvedValueOnce(done)
    render(<FullExamPanel onBack={vi.fn()} />)
    expect(await screen.findByRole('button', { name: /Second option/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    fireEvent.click(screen.getByRole('button', { name: /First option/ }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /First option/ })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
    )
    expect(vi.mocked(api)).toHaveBeenLastCalledWith(
      'PUT',
      path + '/local-run/choices/1',
      { choice: 'a', expected_version: 3 },
      false
    )
    fireEvent.click(screen.getByRole('button', { name: 'Finish paper' }))
    expect(vi.mocked(api)).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm finish' }))
    expect(await screen.findByText('2 / 200')).toBeVisible()
  })

  it('locks expired choices and distinguishes strategy evidence from a prediction', async () => {
    const done = { ...run, status: 'timed_out', items: [], result: null }
    vi.mocked(api)
      .mockResolvedValueOnce({ ...run, expires_at: '2025-01-01T02:00:00Z' })
      .mockResolvedValueOnce(done)
      .mockResolvedValueOnce({
        status: 'insufficient_history',
        correct: 4,
        attempted: 6,
        editions: 1
      })
    render(<FullExamPanel onBack={vi.fn()} />)
    expect(await screen.findByRole('button', { name: /First option/ })).toBeDisabled()
    expect(screen.getByText(/Time is up/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Finish paper' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm finish' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Compare attempt counts' }))
    expect(await screen.findByText(/Not enough comparable history/)).toBeVisible()
    expect(screen.queryByText(/expected points/)).toBeNull()
  })
})

it('switches EN-HI-EN through a saved paper without restarting, changing the versioned payload, or auto-finishing', async () => {
  const done = {
    ...run,
    status: 'finished',
    items: [],
    result: { correct: 1, incorrect: 0, skipped: 99, points: '2', max_points: '200' }
  }
  vi.mocked(api)
    .mockReset()
    .mockResolvedValueOnce(run)
    .mockResolvedValueOnce({ run_id: 'local-run', position: 1, version: 4, choice: 'a' })
    .mockResolvedValueOnce(done)
  const onBack = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <FullExamPanel onBack={onBack} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  expect(await screen.findByRole('button', { name: 'B. Second option' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  rerender(view('hi'))
  expect(screen.getByText(item.stem)).toBeVisible()
  expect(screen.getByRole('button', { name: 'B. Second option' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(vi.mocked(api)).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'A. First option' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'A. First option' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  )
  expect(vi.mocked(api)).toHaveBeenLastCalledWith(
    'PUT',
    path + '/local-run/choices/1',
    { choice: 'a', expected_version: 3 },
    false
  )
  fireEvent.click(screen.getByRole('button', { name: 'प्रश्नपत्र पूरा करें' }))
  expect(vi.mocked(api)).toHaveBeenCalledTimes(2)
  rerender(view('en'))
  expect(screen.getByRole('group', { name: 'Confirm paper finish' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Confirm finish' }))
  expect(await screen.findByText('2 / 200')).toBeVisible()
  rerender(view('hi'))
  expect(screen.getByRole('heading', { name: 'अभ्यास स्कोर' })).toBeVisible()
  expect(screen.getByText('2 / 200')).toBeVisible()
  expect(vi.mocked(api)).toHaveBeenCalledTimes(3)
})
