import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { AntigravityPairCard } from './antigravity-pair-card'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('requires explicit pairing and exposes only temporary configuration until revoked', async () => {
  vi.mocked(api).mockResolvedValueOnce({
    capability: 'fixture-capability',
    server_url: 'http://127.0.0.1:8765/antigravity/mcp',
    expires_in_seconds: 600
  })
  render(<AntigravityPairCard />)
  expect(api).not.toHaveBeenCalled()
  const pair = screen.getByRole('button', { name: 'Create temporary pairing' })
  expect(pair).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(pair)
  const config = await screen.findByLabelText('Temporary MCP configuration')
  expect((config as HTMLTextAreaElement).value).toContain('Bearer fixture-capability')
  fireEvent.click(screen.getByRole('button', { name: 'Revoke pairing' }))
  expect(await screen.findByText('No active pairing')).toBeVisible()
  expect(screen.queryByLabelText('Temporary MCP configuration')).not.toBeInTheDocument()
})
