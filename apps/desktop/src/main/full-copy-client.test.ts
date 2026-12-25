import { expect, it, vi, type Mock } from 'vitest'
import { createFullCopyClient, type FullCopyClient, type FullPreview } from './full-copy-client'
import { createRestoreFlow, restoreConfirmation } from './study-restore'

const PREVIEW: FullPreview = {
  format_version: 2,
  schema_version: 30,
  current_schema_version: 30,
  database_bytes: 1024 ** 2,
  pdfs: 2,
  pdf_bytes: 5 * 1024 ** 2,
  notes: 3,
  note_bytes: 1024,
  lectures: true,
  manifest_sha256: 'a'.repeat(64)
}
type Fetch = (url: string, init: RequestInit) => Promise<Response>
type Reply = [status: number, body: unknown]

function client(...replies: (Reply | Error)[]): { fetchImpl: Mock<Fetch>; api: FullCopyClient } {
  const fetchImpl = vi.fn<Fetch>(async () => {
    const next = replies.shift() ?? new Error('no reply left')
    if (next instanceof Error) throw next
    return new Response(JSON.stringify(next[1]), { status: next[0] })
  })
  const options = {
    baseUrl: 'http://127.0.0.1:8001',
    token: 't',
    backupToken: 'capability',
    fetchImpl: fetchImpl as unknown as typeof fetch
  }
  return { fetchImpl, api: createFullCopyClient(options, async () => undefined) }
}
const running = { state: 'running', done: 5, total: 10, result: null, message: null }

it('polls a long copy, survives a missed poll and reports what was left out', async () => {
  const done = { ...running, state: 'done', result: { pdfs: 1, notes: 2, left_out: 3 } }
  const { api, fetchImpl } = client([200, running], new Error('busy'), [200, running], [200, done])
  expect(await api.create('/x.zip', { pdfs: true, notes: true }, [])).toEqual({
    kind: 'saved',
    pdfs: 1,
    notes: 2,
    left_out: 3
  })
  expect(api.progress()).toBeNull()
  for (const [url, init] of fetchImpl.mock.calls) {
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:8001\/privacy\/backup\/full/)
    expect(init.headers).toMatchObject({ 'X-Jarvis-Backup-Token': 'capability' })
  }
})

it('keeps the reason of a refusal and never claims success', async () => {
  const failed = { ...running, state: 'failed', message: 'Not enough free space.' }
  const { api } = client([200, running], [200, failed])
  expect(await api.restore('/a.zip', '/b.db', PREVIEW)).toBe('error')
  expect(api.message()).toBe('Not enough free space.')
  expect(await client([409, { detail: 'x' }]).api.restore('/a.zip', '/b.db', PREVIEW)).toBe(
    'exists'
  )
  const lost = client([200, running]).api
  expect(await lost.create('/x.zip', { pdfs: true, notes: true }, null)).toEqual({ kind: 'error' })
})

it('refuses a preview with unknown or missing fields', async () => {
  expect(await client([200, PREVIEW]).api.inspect('/a.zip')).toEqual({
    kind: 'full',
    preview: PREVIEW
  })
  for (const bad of [{ ...PREVIEW, extra: 1 }, { ...PREVIEW, pdfs: -1 }, null])
    expect(await client([200, bad]).api.inspect('/a.zip')).toEqual({ kind: 'error' })
  expect(await client([422, {}]).api.inspect('/a.zip')).toEqual({ kind: 'invalid' })
})

// Native open/save dialogs return absolute paths for the current OS.
const ARCHIVE = process.platform === 'win32' ? 'C:\\Private\\a.zip' : '/a.zip'
const OUTPUT = process.platform === 'win32' ? 'C:\\Out\\new.db' : '/out/new.db'
const FILES_DIR = process.platform === 'win32' ? 'C:\\Out\\new-files' : '/out/new-files'

it('names the files folder and sizes before a full restore, then restores that preview', async () => {
  const options = restoreConfirmation(ARCHIVE, OUTPUT, PREVIEW)
  expect(options.detail).toContain('PDFs: 2, 5.0 MB')
  expect(options.detail).toContain(FILES_DIR)
  const restore = vi.fn(async () => 'restored' as const)
  const flow = createRestoreFlow({
    chooseArchive: async () => ARCHIVE,
    inspect: async () => ({ kind: 'full' as const, preview: PREVIEW }),
    chooseOutput: async () => OUTPUT,
    confirm: async () => true,
    restore
  })
  expect(await flow(null)).toEqual({ kind: 'restored', path: OUTPUT })
  expect(restore).toHaveBeenCalledWith(ARCHIVE, OUTPUT, PREVIEW)
})
