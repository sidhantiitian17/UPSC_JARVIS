import { LocaleProvider } from '../i18n/locale-context'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { FsrsCalibration } from './fsrs-calibration'

vi.mock('../api/client', () => ({ api: vi.fn() }))
const base = {
  as_of: '2027-01-10T09:00:00+00:00',
  status: 'abstain',
  reason: 'insufficient-distinct',
  total_review_logs: 2,
  objective_receipts: 1,
  unlabelled_review_logs: 1,
  history_scan_complete: true,
  eligible_receipts: 1,
  excluded: {
    invalid_receipt: 0,
    missing_predecessor: 0,
    unmeasured_interval: 0,
    interval_mismatch: 0,
    short_delay: 0,
    invalid_snapshot: 0
  },
  distinct_cards: 1,
  repeat_eligible_receipts: 0,
  earlier: { cards: 0, correct: 0, first_answered_at: null, last_answered_at: null },
  heldout: {
    cards: 1,
    correct: 1,
    first_answered_at: '2026-01-01T00:00:00+00:00',
    last_answered_at: '2026-01-01T00:00:00+00:00'
  },
  metrics: null,
  fsrs_version: '6.3.2',
  default_weights_sha256: 'a'.repeat(64),
  model: 'current-default-curve-on-stored-prior-state'
}
it('explicitly loads local readiness and abstains with denominators, not a zero performance score', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce(base)
  render(<FsrsCalibration />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Check local calibration readiness' }))
  expect(await screen.findByText(/Abstaining from metrics/)).toBeVisible()
  expect(
    screen.getByText(/2 logged reviews · 1 objective receipts · 1 unlabelled reviews/)
  ).toBeVisible()
  expect(
    screen.queryByRole('region', { name: 'Descriptive held-out metrics' })
  ).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledExactlyOnceWith('GET', '/review/calibration')
})
it('only shows descriptive metrics when distinct and chronological support is internally consistent', async () => {
  const ready = {
    ...base,
    status: 'ready-descriptive',
    reason: 'available-descriptive',
    total_review_logs: 200,
    objective_receipts: 100,
    unlabelled_review_logs: 100,
    eligible_receipts: 100,
    distinct_cards: 100,
    earlier: {
      cards: 70,
      correct: 35,
      first_answered_at: '2026-01-01T00:00:00+00:00',
      last_answered_at: '2026-03-10T00:00:00+00:00'
    },
    heldout: {
      cards: 30,
      correct: 15,
      first_answered_at: '2026-03-11T00:00:00+00:00',
      last_answered_at: '2026-04-10T00:00:00+00:00'
    },
    metrics: {
      observed_fraction: 0.5,
      mean_predicted: 0.6,
      brier: 0.2,
      log_loss: 0.7,
      earlier_prevalence: 0.5,
      prevalence_brier: 0.25,
      prevalence_log_loss: 0.6931
    }
  }
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce(ready)
  vi.mocked(api).mockResolvedValueOnce({
    ...ready,
    metrics: { ...ready.metrics, mean_predicted: NaN }
  })
  render(<FsrsCalibration />)
  fireEvent.click(screen.getByRole('button', { name: 'Check local calibration readiness' }))
  expect(await screen.findByRole('region', { name: 'Descriptive held-out metrics' })).toBeVisible()
  expect(screen.getByText(/Held-out objective correctness: 50.0%/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh calibration check' }))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(
    screen.queryByRole('region', { name: 'Descriptive held-out metrics' })
  ).not.toBeInTheDocument()
})

it('keeps abstention and exact cohort observations while changing read-only calibration controls', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce(base)
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <FsrsCalibration />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Check local calibration readiness' }))
  })
  expect(screen.getByText(/Abstaining from metrics/)).toBeVisible()
  rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'FSRS कैलिब्रेशन की तैयारी' })).toBeVisible()
  expect(screen.getByText(/मेट्रिक्स नहीं दिखाए जा रहे/)).toBeVisible()
  expect(
    screen.getByText(/2 दर्ज पुनरावृत्ति · 1 वस्तुनिष्ठ प्रमाण · 1 बिना लेबल की पुनरावृत्ति/)
  ).toBeVisible()
  expect(
    screen.queryByRole('region', { name: 'अलग परीक्षण के वर्णनात्मक मेट्रिक्स' })
  ).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledExactlyOnceWith('GET', '/review/calibration')
  rerender(view('en'))
  expect(screen.getByText(/Abstaining from metrics/)).toBeVisible()
  expect(
    screen.queryByRole('region', { name: 'Descriptive held-out metrics' })
  ).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
})
