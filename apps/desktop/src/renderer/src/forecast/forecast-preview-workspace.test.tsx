import { render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { ForecastPreviewWorkspace } from './forecast-preview-workspace'
import type { ForecastPreview } from './preview-types'

vi.mock('../api/client', () => ({ api: vi.fn() }))

const empty: ForecastPreview = {
  scope: { id: 'prelims:gs1' },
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
