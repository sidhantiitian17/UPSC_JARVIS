import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import OfflineSearchSettings from './settings.bottom.85.offline-search'
import { LocaleProvider } from '../i18n/locale-context'

const api = vi.fn(async () => ({
  status: 200,
  body: {
    revision: 'a'.repeat(64),
    model_fingerprint: null,
    total_chunks: 6,
    processed_chunks: 0,
    vector_chunks: 0,
    ready: false,
    has_cache: false,
    over_budget: false,
    computed_this_batch: 0
  }
}))
afterEach(() => {
  vi.unstubAllGlobals()
  api.mockClear()
})
it('does not request or activate a model until explicit read-only local status check', async () => {
  vi.stubGlobal('jarvis', { api })
  render(<OfflineSearchSettings />)
  expect(screen.getByText(/E5-small.*recommended optional/)).toBeInTheDocument()
  expect(screen.getByText(/MiniLM.*optional alternative/)).toBeInTheDocument()
  expect(api).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Check local search status' }))
  expect(
    await screen.findByText('No usable local model detected. Keyword search remains available.')
  ).toBeInTheDocument()
  expect(api.mock.calls).toEqual([[{ method: 'GET', path: '/ask/related-index', body: undefined }]])
})
it('switches guidance language without requesting models', () => {
  vi.stubGlobal('jarvis', { api })
  const view = render(
    <LocaleProvider locale="hi">
      <OfflineSearchSettings />
    </LocaleProvider>
  )
  expect(screen.getByText(/E5-small.*वैकल्पिक/)).toBeInTheDocument()
  view.rerender(
    <LocaleProvider locale="en">
      <OfflineSearchSettings />
    </LocaleProvider>
  )
  expect(screen.getByText(/E5-small.*recommended optional/)).toBeInTheDocument()
  expect(api).not.toHaveBeenCalled()
})
