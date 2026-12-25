import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { CurrentAffairsScreen } from '../screens/current-affairs-screen'

vi.mock('../api/client', async (load) => ({
  ...(await load<typeof import('../api/client')>()),
  api: vi.fn()
}))
afterEach(() => vi.resetAllMocks())

function setup(approved: boolean, blocked = false): void {
  let refreshed = false
  const item = {
    source_id: 'local',
    source_name: 'Local feed',
    published_at: '2026-01-01T00:00:00Z',
    title: 'Offline story',
    url: 'https://example.invalid/local',
    provenance: 'owner_supplied_snapshot'
  }
  vi.mocked(api).mockImplementation(async (_method, path) => {
    if (path === '/current-affairs/sources')
      return {
        live_fetch_enabled: approved,
        live_source_ids: approved ? ['local'] : [],
        sources: [{ id: 'local', name: 'Local feed' }]
      }
    if (path === '/current-affairs/digest')
      return {
        items: refreshed
          ? [
              item,
              {
                ...item,
                title: 'New story',
                url: 'https://example.invalid/live',
                provenance: 'live_feed'
              }
            ]
          : [item]
      }
    if (path === '/current-affairs/refresh') {
      if (blocked) return { kind: 'blocked' }
      refreshed = true
      return { kind: 'refreshed', imported: 1, duplicates: 1 }
    }
    throw new Error(path)
  })
  render(<CurrentAffairsScreen />)
}

it('does not offer live retrieval without approval', async () => {
  setup(false)
  expect(await screen.findByText(/live refresh is off/i)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Refresh feed' })).toBeNull()
})

it.each([true, false])('consumes opt-in once and handles blocked=%s', async (blocked) => {
  const user = userEvent.setup()
  setup(true, blocked)
  const button = await screen.findByRole('button', { name: 'Refresh feed' })
  expect(button).toBeDisabled()
  const consent = screen.getByLabelText(/fetch local feed once/i)
  await user.click(consent)
  expect(api).not.toHaveBeenCalledWith('POST', expect.anything(), expect.anything())
  await user.click(button)
  expect(api).toHaveBeenCalledWith('POST', '/current-affairs/refresh', {
    source_id: 'local',
    opt_in: true
  })
  expect(consent).not.toBeChecked()
  expect(button).toBeDisabled()
  expect(await screen.findByText(blocked ? /refresh blocked/i : 'Live feed')).toBeVisible()
  expect(screen.getByText('Local snapshot')).toBeVisible()
  if (!blocked) expect(screen.getByText(/1 saved, 1 duplicate\./)).toBeVisible()
})
