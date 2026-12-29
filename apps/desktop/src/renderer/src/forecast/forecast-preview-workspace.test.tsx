import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { ForecastPreviewWorkspace } from './forecast-preview-workspace'
import type { ForecastPreview } from './preview-types'

vi.mock('../api/client', () => ({ api: vi.fn() }))
const privacy = vi.hoisted(() => ({
  privacyRevision: 0, privacyPending: false, privacyUncertain: false, annotationsLocked: false
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => privacy }))
beforeEach(() => {
  Object.assign(privacy, {
    privacyRevision: 0, privacyPending: false, privacyUncertain: false, annotationsLocked: false
  })
  vi.mocked(api).mockReset()
})

const empty: ForecastPreview = {
  scope: { id: 'prelims:gs1', selectionRequired: false },
  sourceTrust: 'unavailable',
  targetYear: 2027,
  cutoff: '2026-12-28',
  coverage: [],
  leads: { status: 'abstained', reason: 'sourceGap' },
  backtest: { status: 'abstained', reason: 'notEvaluated' }
}

it('loads via the authenticated bridge, abstains, and hides an old paper on scope change', async () => {
  vi.mocked(api).mockResolvedValue(empty)
  const { rerender } = render(<ForecastPreviewWorkspace scope="prelims:gs1" targetYear={2027} />)
  await screen.findByText('No authenticated historical archive is available. The preview abstains.')
  expect(api).toHaveBeenCalledWith('GET', '/forecast/preview?paper=prelims_gs1&target_year=2027')
  rerender(<ForecastPreviewWorkspace scope="prelims:csat" targetYear={2027} />)
  expect(screen.queryByText('Prelims General Studies I')).toBeNull()
  await waitFor(() => expect(screen.getByText('Forecast preview unavailable.')).toBeVisible())
  expect(api).toHaveBeenCalledWith('GET', '/forecast/preview?paper=prelims_csat&target_year=2027')
})

it('discards the old response and hides its preview while an erase is in progress', async () => {
  let complete!: (value: ForecastPreview) => void
  vi.mocked(api).mockImplementationOnce(() => new Promise((resolve) => { complete = resolve }))
  const { rerender } = render(<ForecastPreviewWorkspace scope="mains:optional1" targetYear={2027} />)
  await waitFor(() => expect(complete).toBeDefined())
  privacy.privacyPending = true
  rerender(<ForecastPreviewWorkspace scope="mains:optional1" targetYear={2027} />)
  expect(screen.getByText('Preview hidden while a privacy change or recall gate is unfinished.')).toBeVisible()
  await act(async () => complete({ ...empty, scope: { id: 'mains:optional1', subject: 'former-private-subject', selectionRequired: false } }))
  expect(screen.queryByText(/former-private-subject/)).toBeNull()
  privacy.privacyPending = false
  privacy.privacyUncertain = true
  privacy.privacyRevision++
  rerender(<ForecastPreviewWorkspace scope="mains:optional1" targetYear={2027} />)
  expect(screen.queryByText('2027 UPSC forecast preview')).toBeNull()
  privacy.privacyUncertain = false
  vi.mocked(api).mockResolvedValueOnce({ ...empty, scope: { id: 'mains:optional1', selectionRequired: true } })
  rerender(<ForecastPreviewWorkspace scope="mains:optional1" targetYear={2027} />)
  await screen.findByText('No authenticated historical archive is available. The preview abstains.')
  expect(screen.queryByText(/former-private-subject/)).toBeNull()
})

it('re-fetches the same scope and year after privacy revision changes', async () => {
  const optional: ForecastPreview = {
    ...empty, scope: { id: 'mains:optional1', subject: 'former-subject', selectionRequired: false }
  }
  vi.mocked(api).mockResolvedValueOnce(optional)
  const { rerender } = render(<ForecastPreviewWorkspace scope="mains:optional1" targetYear={2027} />)
  await screen.findByText(/former-subject/)
  privacy.privacyRevision++
  vi.mocked(api).mockResolvedValueOnce({
    ...empty, scope: { id: 'mains:optional1', selectionRequired: true }
  })
  rerender(<ForecastPreviewWorkspace scope="mains:optional1" targetYear={2027} />)
  expect(screen.queryByText(/former-subject/)).toBeNull()
  await screen.findByText('No authenticated historical archive is available. The preview abstains.')
  expect(api).toHaveBeenCalledTimes(2)
})

it.each(['owner_reviewed_snapshot', 'synthetic_fixture'] as const)(
  'rejects a %s source label from the preview transport',
  async (sourceTrust) => {
    vi.mocked(api).mockResolvedValue({ ...empty, sourceTrust })
    render(<ForecastPreviewWorkspace scope="prelims:gs1" targetYear={2027} />)
    await screen.findByText('Forecast preview unavailable.')
    expect(screen.queryByText('2027 UPSC forecast preview')).toBeNull()
  }
)
