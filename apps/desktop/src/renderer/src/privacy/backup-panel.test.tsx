import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PrivacyPanel } from './privacy-panel'

type Result = { kind: string; path?: string }

function setup(exportStudyBackup: () => Promise<Result>): void {
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api: vi.fn(async () => ({
      status: 200,
      body: {
        categories: [],
        notes: [],
        locations: { data_dir: '/private', library_path: null, vault_path: null }
      }
    })),
    exportStudyBackup
  }
  render(<PrivacyPanel />)
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Privacy desktop backup', () => {
  it('explains the private local archive and invokes the zero-argument native workflow', async () => {
    const run = vi.fn(async () => ({ kind: 'saved', path: '/private/my backup.zip' }))
    setup(run)
    expect(screen.getByText(/unencrypted zip/i)).toBeInTheDocument()
    expect(screen.getByText(/answers and excerpts/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /export private study backup/i }))
    expect(run).toHaveBeenCalledExactlyOnceWith()
    expect(await screen.findByText(/backup saved/i)).toBeInTheDocument()
    expect(screen.getByText('/private/my backup.zip')).toBeInTheDocument()
  })

  it('reports cancellation, conflict and unknown outcome without fake success', async () => {
    const run = vi
      .fn<() => Promise<Result>>()
      .mockResolvedValueOnce({ kind: 'cancelled' })
      .mockResolvedValueOnce({ kind: 'exists' })
      .mockRejectedValueOnce(new Error('private internal path'))
    setup(run)
    const action = screen.getByRole('button', { name: /export private study backup/i })
    await userEvent.click(action)
    expect(await screen.findByText(/backup cancelled/i)).toBeInTheDocument()
    await userEvent.click(action)
    expect(await screen.findByRole('alert')).toHaveTextContent(/choose a new zip filename/i)
    await userEvent.click(action)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm the backup/i)
    expect(screen.queryByText(/backup saved/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/private internal path/i)).not.toBeInTheDocument()
  })

  it('keeps the export button disabled while the native choice or backup is pending', async () => {
    let respond!: (answer: Result) => void
    const run = vi.fn(
      () =>
        new Promise<Result>((resolve) => {
          respond = resolve
        })
    )
    setup(run)
    const action = screen.getByRole('button', { name: /export private study backup/i })
    act(() => {
      fireEvent.click(action)
      fireEvent.click(action)
    })
    expect(run).toHaveBeenCalledTimes(1)
    expect(action).toBeDisabled()
    await act(async () => respond({ kind: 'cancelled' }))
    expect(action).toBeEnabled()
  })
})
