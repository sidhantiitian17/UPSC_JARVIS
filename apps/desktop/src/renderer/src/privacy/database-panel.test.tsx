import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { StudyProfileApi, StudyProfileStatus } from '@jarvis/shared/src/ipc-ext/study-profile'
import { afterEach, beforeEach, expect, it, vi, type Mocked } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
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

it('keeps restore separate from switching database across locale changes', async () => {
  restore.mockClear().mockResolvedValueOnce({ kind: 'restored', path: '/fake/नया.db' })
  api.useRestored.mockResolvedValueOnce({ kind: 'cancelled' })
  const show = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <RestorePanel />
    </LocaleProvider>
  )
  const view = render(show('en'))
  view.rerender(show('hi'))
  expect(screen.getByRole('heading', { name: 'निजी अध्ययन बैकअप वापस लाएँ' })).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'यह डेटाबेस इस्तेमाल करें और फिर शुरू करें' })
  ).toBeNull()
  expect(restore).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'नए डेटाबेस में वापस लाएँ' }))
  expect(await screen.findByText('नया डेटाबेस वापस आ गया')).toBeInTheDocument()
  expect(screen.getByText('/fake/नया.db')).toBeInTheDocument()
  view.rerender(show('en'))
  expect(screen.getByText('Your active profile remains unchanged.')).toBeInTheDocument()
  expect(restore).toHaveBeenCalledExactlyOnceWith()
  expect(api.useRestored).not.toHaveBeenCalled()
  view.rerender(show('hi'))
  await userEvent.click(
    screen.getByRole('button', { name: 'यह डेटाबेस इस्तेमाल करें और फिर शुरू करें' })
  )
  expect(api.useRestored).toHaveBeenCalledExactlyOnceWith('last')
  expect(
    await screen.findByText('डेटाबेस नहीं बदला। वही डेटाबेस इस्तेमाल में है।')
  ).toBeInTheDocument()
  view.rerender(show('en'))
  expect(screen.getByText('Not switched. The same database stays in use.')).toBeInTheDocument()
  expect(api.useRestored).toHaveBeenCalledExactlyOnceWith('last')
})

it('preserves full-copy preview and exact selected content through locale changes', async () => {
  api.exportFull.mockResolvedValue({
    kind: 'saved',
    path: '/fake/full.zip',
    pdfs: 0,
    notes: 7,
    left_out: 1
  })
  const show = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <FullCopyPanel />
    </LocaleProvider>
  )
  const view = render(show('en'))
  view.rerender(show('hi'))
  expect(
    screen.getByRole('heading', { name: 'PDFs और vault notes सहित पूरी कॉपी' })
  ).toBeInTheDocument()
  expect(api.plan).not.toHaveBeenCalled()
  expect(api.exportFull).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'पहले आकार देखें' }))
  expect(await screen.findByText('कुल अधिकतम 12.0 MB')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('checkbox', { name: /PDFs: 4/ }))
  view.rerender(show('en'))
  expect(screen.getByText('Up to 2.0 MB in total')).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: /PDFs: 4/ })).not.toBeChecked()
  expect(api.plan).toHaveBeenCalledExactlyOnceWith()
  expect(api.exportFull).not.toHaveBeenCalled()
  view.rerender(show('hi'))
  await userEvent.click(screen.getByRole('button', { name: 'पूरी कॉपी सहेजें' }))
  expect(api.exportFull).toHaveBeenCalledExactlyOnceWith({ pdfs: false, notes: true })
  expect(await screen.findByText('पूरी कॉपी सहेजी गई')).toBeInTheDocument()
  expect(screen.getByText('/fake/full.zip')).toBeInTheDocument()
  view.rerender(show('en'))
  expect(screen.getByText(/0 PDFs and 7 notes copied; 1 left out/)).toBeInTheDocument()
  expect(api.exportFull).toHaveBeenCalledExactlyOnceWith({ pdfs: false, notes: true })
})

it('changes database panel locale without choosing files, status refetch or switching databases', async () => {
  api.use.mockResolvedValueOnce({ kind: 'cancelled' })
  api.useRestored.mockResolvedValueOnce({ kind: 'invalid', message: 'Raw refusal detail.' })
  const show = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <DatabasePanel />
    </LocaleProvider>
  )
  const view = render(show('en'))
  expect(await screen.findByText('Original database (used before)')).toBeInTheDocument()
  expect(api.status).toHaveBeenCalledExactlyOnceWith()
  view.rerender(show('hi'))
  expect(
    screen.getByRole('heading', { name: 'इस्तेमाल हो रहा अध्ययन डेटाबेस' })
  ).toBeInTheDocument()
  const rows = within(screen.getByRole('list', { name: 'अध्ययन डेटाबेस' })).getAllByRole('listitem')
  expect(rows[0]).toHaveTextContent('मूल डेटाबेस (पहले इस्तेमाल हुआ)')
  expect(rows[1]).toHaveTextContent('वापस लाया डेटाबेस (इस्तेमाल में)')
  expect(rows[0]).toHaveTextContent('/app/jarvis.db')
  expect(rows[1]).toHaveTextContent('/app/profiles/p-1/jarvis.db')
  expect(within(rows[1]).queryByRole('button')).toBeNull()
  expect(api.status).toHaveBeenCalledExactlyOnceWith()
  expect(api.use).not.toHaveBeenCalled()
  expect(api.useRestored).not.toHaveBeenCalled()
  await userEvent.click(within(rows[0]).getByRole('button'))
  expect(api.use).toHaveBeenCalledExactlyOnceWith('original')
  expect(
    await screen.findByText('डेटाबेस नहीं बदला। वही डेटाबेस इस्तेमाल में है।')
  ).toBeInTheDocument()
  view.rerender(show('en'))
  expect(screen.getByText('Not switched. The same database stays in use.')).toBeInTheDocument()
  expect(api.use).toHaveBeenCalledTimes(1)
  expect(api.useRestored).not.toHaveBeenCalled()
  view.rerender(show('hi'))
  await userEvent.click(screen.getByRole('button', { name: 'वापस लाया डेटाबेस चुनें' }))
  expect(api.useRestored).toHaveBeenCalledExactlyOnceWith('choose')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'डेटाबेस नहीं बदला। Raw refusal detail.'
  )
  expect(api.status).toHaveBeenCalledExactlyOnceWith()
})
