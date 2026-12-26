import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { OfflineBanner } from './offline-banner'

const banner = (): React.JSX.Element => (
  <MemoryRouter>
    <OfflineBanner />
  </MemoryRouter>
)

afterEach(() => {
  vi.useRealTimers()
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

type Reply = { status: number; body: unknown }

function bridge(reply: () => Reply): void {
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    api: vi.fn(async ({ path }: { path: string }) =>
      path === '/study-ai' ? reply() : { status: 404, body: null }
    )
  }
}

async function tick(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

it('populates an initially empty live region only while the offline switch is on', async () => {
  let offline = true
  bridge(() => ({ status: 200, body: { offline } }))
  vi.useFakeTimers()
  render(banner())
  const region = screen.getByRole('status')
  expect(region).toHaveTextContent('')

  await tick()
  expect(screen.getByRole('status')).toBe(region)
  expect(region).toHaveTextContent(/offline/i)
  expect(region).toHaveTextContent(/only this computer/i)
  const link = screen.getByRole('link', { name: /open settings/i })
  expect(link.className).toContain('underline')
  expect(link.className).toContain('text-info')
  expect(link.className).not.toContain('text-accent')

  offline = false
  await tick(15_000)
  expect(screen.getByRole('status')).toBe(region)
  expect(region).toHaveTextContent('')
  expect(screen.queryByRole('link', { name: /open settings/i })).not.toBeInTheDocument()
})

it('fails to an unknown state, not online, when the status check does not answer', async () => {
  bridge(() => ({ status: 503, body: { error: 'sidecar-not-ready' } }))
  render(banner())
  expect(screen.getByRole('status')).toHaveTextContent('')
  await act(async () => {})
  expect(screen.getByRole('status')).toHaveTextContent(/status unknown/i)
  expect(screen.getByRole('status')).toHaveTextContent(/could not check/i)
  expect(screen.getByRole('status')).not.toHaveTextContent(/only this computer/i)
})

it('fails to unknown on a thrown or malformed status answer, then recovers', async () => {
  let reply: () => Reply = () => {
    throw new Error('bridge down')
  }
  bridge(() => reply())
  vi.useFakeTimers()
  render(banner())
  await tick()
  expect(screen.getByRole('status')).toHaveTextContent(/status unknown/i)

  reply = () => ({ status: 200, body: { offline: 'yes' } })
  await tick(15_000)
  expect(screen.getByRole('status')).toHaveTextContent(/status unknown/i)

  reply = () => ({ status: 200, body: null })
  await tick(15_000)
  expect(screen.getByRole('status')).toHaveTextContent(/status unknown/i)

  reply = () => ({ status: 200, body: { offline: true } })
  await tick(15_000)
  expect(screen.getByRole('status')).toHaveTextContent(/only this computer/i)

  // A later failure must not make an offline banner vanish as if online.
  reply = () => ({ status: 500, body: null })
  await tick(15_000)
  expect(screen.getByRole('status')).toHaveTextContent(/status unknown/i)

  reply = () => ({ status: 200, body: { offline: false } })
  await tick(15_000)
  expect(screen.getByRole('status')).toHaveTextContent('')
})
