import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AppUpdatePanel } from './app-update-panel'

afterEach(() => vi.unstubAllGlobals())

it('checks only on request, reuses manual release links, and never implies automatic install', async () => {
  const check = vi
    .fn()
    .mockResolvedValue({ kind: 'available', version: '1.2.3', publisherTrustConfigured: false })
  const prepare = vi.fn().mockResolvedValue({ kind: 'verified_with_backup', version: '1.2.3' })
  vi.stubGlobal('jarvis', { platform: 'win32', ext: { 'app-update': { check, prepare } } })
  render(<AppUpdatePanel />)
  expect(check).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: /verify local installer/i })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /check for JARVIS update/i }))
  expect(await screen.findByText(/1.2.3 is available/)).toBeInTheDocument()
  expect(check).toHaveBeenCalledWith()
  expect(screen.getByText(/No publisher trust key is configured/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /verify local installer/i }))
  expect(await screen.findByText(/matched GitHub’s SHA-256/)).toBeInTheDocument()
  expect(screen.getByText(/publisher signature separately/)).toBeInTheDocument()
  expect(prepare).toHaveBeenCalledWith()
})

it('does not offer preparation when metadata is unavailable', async () => {
  const check = vi.fn().mockResolvedValue({ kind: 'unavailable' })
  const prepare = vi.fn()
  vi.stubGlobal('jarvis', { platform: 'win32', ext: { 'app-update': { check, prepare } } })
  render(<AppUpdatePanel />)
  fireEvent.click(screen.getByRole('button', { name: /check for JARVIS update/i }))
  expect(await screen.findByText(/No verifiable stable Windows release/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /verify local installer/i })).not.toBeInTheDocument()
  expect(prepare).not.toHaveBeenCalled()
})

it('calls a saved incomplete backup incomplete', async () => {
  const check = vi.fn().mockResolvedValue({ kind: 'available', version: '1.2.3' })
  const prepare = vi.fn().mockResolvedValue({ kind: 'incomplete_backup' })
  vi.stubGlobal('jarvis', { platform: 'win32', ext: { 'app-update': { check, prepare } } })
  render(<AppUpdatePanel />)
  fireEvent.click(screen.getByRole('button', { name: /check for JARVIS update/i }))
  fireEvent.click(await screen.findByRole('button', { name: /verify local installer/i }))
  expect(await screen.findByText(/backup left some files out/)).toBeInTheDocument()
  expect(screen.queryByText(/matched GitHub’s SHA-256/)).not.toBeInTheDocument()
})

it('is absent outside Windows and with an unavailable preload extension', () => {
  vi.stubGlobal('jarvis', { platform: 'linux' })
  const result = render(<AppUpdatePanel />)
  expect(result.container).toBeEmptyDOMElement()
  vi.stubGlobal('jarvis', { platform: 'win32' })
  result.rerender(<AppUpdatePanel />)
  expect(result.container).toBeEmptyDOMElement()
})
