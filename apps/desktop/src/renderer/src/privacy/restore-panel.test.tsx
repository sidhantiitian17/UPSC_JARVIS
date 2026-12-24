import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PrivacyPanel } from './privacy-panel'

type Result = { kind: string; path?: string }
function setup(restoreStudyBackup: () => Promise<Result>): void {
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api: vi.fn(async () => ({
      status: 200,
      body: {
        categories: [],
        notes: [],
        locations: { data_dir: '/fake-profile', library_path: null, vault_path: null }
      }
    })),
    restoreStudyBackup
  }
  render(<PrivacyPanel />)
}
afterEach(() => delete (window as unknown as { jarvis?: unknown }).jarvis)

describe('restore to a separate new database', () => {
  it('uses no renderer path arguments; displays only a confirmed new path and no active profile switch', async () => {
    const restore = vi.fn(async () => ({ kind: 'restored', path: '/private/new.db' }))
    setup(restore)
    const action = screen.getByRole('button', { name: 'Restore to a new database' })
    await userEvent.click(action)
    expect(restore).toHaveBeenCalledExactlyOnceWith()
    expect(await screen.findByText('New database restored')).toBeInTheDocument()
    expect(screen.getByText('/private/new.db')).toBeInTheDocument()
    expect(screen.getByText(/active profile remains unchanged/i)).toBeInTheDocument()
  })

  it('does not invent success when cancelled, invalid, existing or transport failure', async () => {
    const restore = vi
      .fn<() => Promise<Result>>()
      .mockResolvedValueOnce({ kind: 'cancelled' })
      .mockResolvedValueOnce({ kind: 'invalid' })
      .mockResolvedValueOnce({ kind: 'exists' })
      .mockRejectedValueOnce(new Error('private raw path'))
    setup(restore)
    const action = screen.getByRole('button', { name: 'Restore to a new database' })
    await userEvent.click(action)
    expect(await screen.findByText('Restore cancelled.')).toBeInTheDocument()
    await userEvent.click(action)
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid or changed/i)
    await userEvent.click(action)
    expect(await screen.findByRole('alert')).toHaveTextContent(/new database filename/i)
    await userEvent.click(action)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm/i)
    expect(screen.queryByText('New database restored')).not.toBeInTheDocument()
    expect(screen.queryByText('private raw path')).not.toBeInTheDocument()
  })
})
