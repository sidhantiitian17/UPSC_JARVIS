import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import FullFsrs from './insights.bottom.85.full-fsrs'
type Request = { method: string; path: string; body?: Record<string, unknown> }
const receipt = 'a'.repeat(64)
const draft = {
  active: false,
  reason: 'Synthetic candidate',
  receipt,
  parameters: Array(21).fill(0.5),
  train_cards: 700,
  heldout_cards: 300
}
const api = vi.fn(async (r: Request) => ({
  status: 200,
  body:
    r.method === 'GET'
      ? { active: false, reason: 'Default' }
      : r.body?.action === 'preview'
        ? draft
        : r.body?.action === 'apply'
          ? { ...draft, active: true, receipt: null }
          : { active: false, reason: 'Restored' }
}))
afterEach(() => {
  vi.unstubAllGlobals()
  api.mockClear()
})
it('previews before applying, sends exact receipt then explicit rollback', async () => {
  vi.stubGlobal('jarvis', { api })
  render(<FullFsrs />)
  await screen.findByText('Default')
  expect(api.mock.calls.filter(([r]) => r.method === 'POST')).toHaveLength(0)
  expect(screen.queryByRole('button', { name: 'Confirm and apply to future reviews' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Preview full fit' }))
  await userEvent.click(
    await screen.findByRole('button', { name: 'Confirm and apply to future reviews' })
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Restore previous schedule' }))
  await waitFor(() => expect(screen.getByText('Restored')).toBeInTheDocument())
  expect(api.mock.calls.filter(([r]) => r.method === 'POST').map(([r]) => r.body)).toEqual([
    { action: 'preview' },
    { action: 'apply', receipt },
    { action: 'rollback' }
  ])
})
