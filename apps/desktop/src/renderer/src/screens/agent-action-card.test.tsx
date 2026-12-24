import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentActionCard } from './agent-action-card'

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('reads a pending proposal, shows exact values and never confirms it without an owner click', async () => {
  const nonce = 'a'.repeat(32)
  const digest = 'b'.repeat(64)
  const proposal = {
    nonce,
    digest,
    kind: 'tomorrow-intention',
    action: {
      available_minutes: 90,
      target_date: '2026-12-25',
      subject_id: 'gs2.polity',
      expected_revision: null
    },
    subject_title: 'Constitution and Polity',
    previous: null,
    expires_at: '2026-12-24T12:05:00Z'
  }
  let pending: typeof proposal | null = proposal
  const api = vi.fn(async (request: { method: string; path: string; body?: unknown }) => {
    if (request.path === '/study-agent/actions/pending') return { status: 200, body: pending }
    if (request.path === '/planner/intention')
      return {
        status: 200,
        body: { subjects: [{ id: 'gs2.polity', title: 'Constitution and Polity' }] }
      }
    if (request.path === '/study-agent/actions/confirm') {
      pending = null
      return { status: 200, body: { tomorrow: { available_minutes: 90 } } }
    }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  render(<AgentActionCard />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Refresh pending action' }))
  expect(await screen.findByText(/Constitution and Polity.*90 minutes/i)).toBeInTheDocument()
  expect(api.mock.calls.some(([req]) => req.method === 'POST')).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Confirm this exact intention' }))
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/study-agent/actions/confirm',
      body: { nonce, digest, confirmed: true }
    })
  )
  expect(await screen.findByText(/saved tomorrow's intention/i)).toBeInTheDocument()
})
