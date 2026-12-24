import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { OptionalStatus } from '../api/syllabus-owner'
import { OptionalVersions } from './optional-versions'

const ROSTER = 'a'.repeat(64)
const V = 'c'.repeat(64)
const status = (over: Partial<OptionalStatus> = {}): OptionalStatus => ({
  active: null,
  active_damaged: false,
  previous: null,
  can_roll_back: false,
  damaged: 0,
  versions: [
    {
      overlay_digest: V,
      saved_at: '2026-12-24T00:00:00+00:00',
      titles: ['History I', 'History II'],
      node_count: 6,
      active: false
    }
  ],
  ...over
})
type Req = { method: string; path: string; body?: unknown }

function setup(value: OptionalStatus): { writes: Req[]; onSwitched: ReturnType<typeof vi.fn> } {
  const writes: Req[] = []
  vi.stubGlobal('jarvis', {
    api: vi.fn(async (req: Req) => {
      if (req.method === 'GET') return { status: 200, body: { roster_sha256: ROSTER } }
      writes.push(req)
      return { status: 200, body: value }
    })
  })
  const onSwitched = vi.fn(async () => undefined)
  render(<OptionalVersions status={value} onStatus={vi.fn()} onSwitched={onSwitched} />)
  return { writes, onSwitched }
}
afterEach(() => vi.unstubAllGlobals())

it('uses a saved version only after a confirmation that says what it affects', async () => {
  const { writes, onSwitched } = setup(status())
  await userEvent.click(screen.getByRole('button', { name: 'Use this version' }))
  expect(screen.getByText(/ask to be confirmed again/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
  expect(writes).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  expect(writes).toEqual([
    {
      method: 'PUT',
      path: '/syllabus/custom-optional/active',
      body: { overlay_digest: V, expected_roster_sha256: ROSTER }
    }
  ])
  expect(onSwitched).toHaveBeenCalledOnce()
})

it('goes back to the earlier state and reports a damaged version', async () => {
  const { writes } = setup(status({ active: V, active_damaged: true, can_roll_back: true }))
  expect(screen.getByText(/could not be read, so it is not active/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Go back to the earlier state' }))
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  expect(writes[0]).toEqual({
    method: 'POST',
    path: '/syllabus/custom-optional/rollback',
    body: { expected_active: V, expected_roster_sha256: ROSTER }
  })
})
