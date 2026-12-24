import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { AntigravityPairCard } from './antigravity-pair-card'

vi.mock('../api/client', () => ({ api: vi.fn() }))
afterEach(() => vi.resetAllMocks())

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
  const aggregate = screen.getByRole('checkbox', { name: /allow the local MCP client/i })
  const intention = screen.getByRole('checkbox', { name: /also allow tomorrow-intention/i })
  expect(intention).toBeDisabled()
  expect(intention).not.toBeChecked()
  fireEvent.click(aggregate)
  expect(intention).toBeEnabled()
  expect(intention).not.toBeChecked()
  fireEvent.click(pair)
  const config = await screen.findByLabelText('Temporary MCP configuration')
  expect(api).toHaveBeenCalledExactlyOnceWith('POST', '/antigravity/pair', {
    approved: true,
    allow_intention: false,
    allow_mods_proposals: false
  })
  expect((config as HTMLTextAreaElement).value).toContain('Bearer fixture-capability')
  fireEvent.click(screen.getByRole('button', { name: 'Revoke pairing' }))
  expect(await screen.findByText('No active pairing')).toBeVisible()
  expect(screen.queryByLabelText('Temporary MCP configuration')).not.toBeInTheDocument()
})

it('sends intention permission only after a separate explicit opt-in', async () => {
  vi.mocked(api).mockResolvedValueOnce({
    capability: 'fixture-capability',
    server_url: 'http://127.0.0.1:8765/antigravity/mcp',
    expires_in_seconds: 600
  })
  render(<AntigravityPairCard />)
  fireEvent.click(screen.getByRole('checkbox', { name: /allow the local MCP client/i }))
  fireEvent.click(screen.getByRole('checkbox', { name: /also allow tomorrow-intention/i }))
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Create temporary pairing' }))
  expect(await screen.findByLabelText('Temporary MCP configuration')).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith('POST', '/antigravity/pair', {
    approved: true,
    allow_intention: true,
    allow_mods_proposals: false
  })
  expect(screen.getByRole('checkbox', { name: /also allow tomorrow-intention/i })).not.toBeChecked()
})

it('allows agent experience proposals only with separate owner opt-in', async () => {
  vi.mocked(api).mockResolvedValueOnce({
    capability: 'fixture-capability',
    server_url: 'http://127.0.0.1:8765/antigravity/mcp',
    expires_in_seconds: 600
  })
  render(<AntigravityPairCard />)
  const mods = screen.getByRole('checkbox', { name: /also allow experience mod proposals/i })
  expect(mods).toBeDisabled()
  expect(mods).not.toBeChecked()
  fireEvent.click(screen.getByRole('checkbox', { name: /allow the local MCP client/i }))
  expect(mods).not.toBeChecked()
  fireEvent.click(mods)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Create temporary pairing' }))
  await screen.findByLabelText('Temporary MCP configuration')
  expect(api).toHaveBeenCalledExactlyOnceWith('POST', '/antigravity/pair', {
    approved: true,
    allow_intention: false,
    allow_mods_proposals: true
  })
  expect(mods).not.toBeChecked()
})
