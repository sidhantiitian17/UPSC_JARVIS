import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { StudyProfileApi, StudyProfileStatus } from '@jarvis/shared/src/ipc-ext/study-profile'
import { afterEach, beforeEach, expect, it, vi, type Mocked } from 'vitest'
import { DatabasePanel } from './database-panel'
import { FullCopyPanel } from './full-copy-panel'
import { RestorePanel } from './restore-panel'

const at = '2026-12-25T04:00:00.000Z'
const STATUS: StudyProfileStatus = {
  databases: [
    {
      id: 'original',
      path: '/app/jarvis.db',
      bytes: 2048,
      changedAt: at,
      inUse: false,
      previous: true
    },
    {
      id: 'p-1',
      path: '/app/profiles/p-1/jarvis.db',
      bytes: 4096,
      changedAt: at,
      inUse: true,
      previous: false
    }
  ],
  restored: null,
  notice: null,
  job: null,
  message: null
}
const PLAN = {
  database_bytes: 1024 ** 2,
  pdfs: 4,
  pdf_bytes: 10 * 1024 ** 2,
  missing_pdfs: 2,
  vault_found: true,
  notes: 7,
  note_bytes: 1024 ** 2,
  skipped_notes: 1,
  lectures: 3
}
let api: Mocked<StudyProfileApi>
const restore = vi.fn()

beforeEach(() => {
  api = {
    status: vi.fn(async () => STATUS),
    plan: vi.fn(async () => PLAN),
    exportFull: vi.fn(),
    useRestored: vi.fn(),
    use: vi.fn()
  }
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    ext: { 'study-profile': api },
    restoreStudyBackup: restore
  }
})
afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('shows which database is in use and switches back by its listed id', async () => {
  api.use.mockResolvedValueOnce({ kind: 'cancelled' }).mockResolvedValueOnce({ kind: 'restarting' })
  render(<DatabasePanel />)
  const rows = within(await screen.findByRole('list', { name: 'Study databases' })).getAllByRole(
    'listitem'
  )
  expect(rows[0]).toHaveTextContent('Original database (used before)')
  expect(rows[1]).toHaveTextContent('Restored database (in use)')
  expect(within(rows[1]).queryByRole('button')).toBeNull()
  const back = within(rows[0]).getByRole('button')
  expect(back).toHaveTextContent('Switch back')
  await userEvent.click(back)
  expect(await screen.findByText(/same database stays in use/i)).toBeInTheDocument()
  await userEvent.click(back)
  expect(api.use).toHaveBeenLastCalledWith('original')
  expect(await screen.findByText(/restarting/i)).toBeInTheDocument()
})

it('says when the last switch did not start', async () => {
  api.status.mockResolvedValue({ ...STATUS, notice: 'failed' })
  render(<DatabasePanel />)
  expect(await screen.findByRole('alert')).toHaveTextContent(/did not start.*Nothing was removed/)
})

it('shows why a chosen file was refused', async () => {
  api.useRestored.mockResolvedValue({ kind: 'invalid', message: 'The study snapshot is damaged.' })
  render(<DatabasePanel />)
  await userEvent.click(screen.getByRole('button', { name: 'Choose a restored database' }))
  expect(api.useRestored).toHaveBeenCalledExactlyOnceWith('choose')
  expect(await screen.findByRole('alert')).toHaveTextContent('The study snapshot is damaged.')
})

it('offers a restored database for use only after the restore succeeded', async () => {
  restore
    .mockResolvedValueOnce({ kind: 'error' })
    .mockResolvedValueOnce({ kind: 'restored', path: '/x/new.db' })
  api.status.mockResolvedValue({ ...STATUS, message: 'Not enough free space.' })
  api.useRestored.mockResolvedValue({ kind: 'restarting' })
  render(<RestorePanel />)
  const action = screen.getByRole('button', { name: 'Restore to a new database' })
  await userEvent.click(action)
  expect(await screen.findByRole('alert')).toHaveTextContent('Not enough free space.')
  expect(screen.queryByRole('button', { name: /use this database/i })).toBeNull()
  await userEvent.click(action)
  await userEvent.click(
    await screen.findByRole('button', { name: 'Use this database and restart' })
  )
  expect(api.useRestored).toHaveBeenCalledExactlyOnceWith('last')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('shows sizes first, then copies only what is ticked and says what was left out', async () => {
  api.exportFull.mockResolvedValue({
    kind: 'saved',
    path: '/x/full.zip',
    pdfs: 0,
    notes: 7,
    left_out: 1
  })
  render(<FullCopyPanel />)
  expect(screen.queryByRole('button', { name: 'Save full copy' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Show the size first' }))
  expect(await screen.findByText('Up to 12.0 MB in total')).toBeInTheDocument()
  expect(screen.getByText(/2 library PDFs are not at their saved place/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('checkbox', { name: /PDFs: 4/ }))
  expect(screen.getByText('Up to 2.0 MB in total')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Save full copy' }))
  expect(api.exportFull).toHaveBeenCalledExactlyOnceWith({ pdfs: false, notes: true })
  expect(await screen.findByText(/0 PDFs and 7 notes copied; 1 left out/)).toBeInTheDocument()
})
