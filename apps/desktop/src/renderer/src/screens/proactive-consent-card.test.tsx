import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ProactiveConsentCard } from './proactive-consent-card'

it('does not contact provider and requires explicit recurring consent per choice', async () => {
  const view = {
    provider: 'antigravity',
    enabled: false,
    revision: null,
    worker_connected: false,
    max_requests_per_day: 1,
    max_output_chars: 1200
  }
  const api = vi.fn(async ({ method, body }) => ({
    status: 200,
    body:
      method === 'GET'
        ? view
        : { ...view, provider: body.provider, enabled: body.enabled, revision: 'new' }
  }))
  vi.stubGlobal('jarvis', { api })
  try {
    render(<ProactiveConsentCard />)
    expect(api).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open coaching settings' }))
    })
    const save = screen.getByRole('button', { name: 'Save recurring consent' })
    expect(save).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox'))
    expect(save).toBeEnabled()
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'freellmapi' } })
    expect(save).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox'))
    await act(async () => {
      fireEvent.click(save)
    })
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/study-agent/proactive/consent',
      body: { provider: 'freellmapi', expected_revision: null, enabled: true, confirmed: true }
    })
    expect(screen.getByRole('status')).toHaveTextContent('worker: not connected')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Disable recurring coaching' }))
    })
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/study-agent/proactive/consent',
      body: { provider: 'freellmapi', expected_revision: 'new', enabled: false, confirmed: true }
    })
    expect(api).toHaveBeenCalledTimes(3)
  } finally {
    vi.unstubAllGlobals()
  }
})
