// @vitest-environment node
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { createApiProxy } from './api-proxy'
import { isLocalFilePath } from './study-backup'
import {
  createRestoreClient,
  createRestoreFlow,
  isInsideFolder,
  createBackupDialogLock,
  restoreConfirmation,
  RESTORE_OPEN,
  RESTORE_SAVE
} from './study-restore'

const preview = {
  format_version: 1,
  schema_version: 27,
  bytes: 4096,
  sha256: 'a'.repeat(64),
  archive_sha256: 'b'.repeat(64),
  current_schema_version: 27
}
// Native open/save dialogs return absolute paths for the current OS.
const ARCHIVE = process.platform === 'win32' ? 'C:\\Private\\study.zip' : '/private/study.zip'
const OUTPUT = process.platform === 'win32' ? 'C:\\Private\\new study.db' : '/private/new study.db'
const BASE = 'http://127.0.0.1:5555'
const options = { baseUrl: BASE, token: 'ordinary', backupToken: 'native-only' }

type TestDeps = Record<
  'chooseArchive' | 'inspect' | 'chooseOutput' | 'confirm' | 'restore',
  ReturnType<typeof vi.fn>
>

function deps(): TestDeps {
  return {
    chooseArchive: vi.fn().mockResolvedValue(ARCHIVE),
    inspect: vi.fn().mockResolvedValue({ kind: 'preview', preview }),
    chooseOutput: vi.fn().mockResolvedValue(OUTPUT),
    confirm: vi.fn().mockResolvedValue(true),
    restore: vi.fn().mockResolvedValue('restored')
  }
}

describe('native restore flow', () => {
  it('chooses source, inspects, chooses destination, confirms exact metadata and paths before restoring', async () => {
    const d = deps()
    expect(await createRestoreFlow(d)('window')).toEqual({ kind: 'restored', path: OUTPUT })
    expect(d.inspect).toHaveBeenCalledExactlyOnceWith(ARCHIVE)
    expect(d.confirm).toHaveBeenCalledExactlyOnceWith('window', ARCHIVE, OUTPUT, preview)
    expect(d.restore).toHaveBeenCalledExactlyOnceWith(ARCHIVE, OUTPUT, preview)
    expect(
      [d.chooseArchive, d.inspect, d.chooseOutput, d.confirm, d.restore].map(
        (call) => call.mock.invocationCallOrder[0]
      )
    ).toEqual(
      [d.chooseArchive, d.inspect, d.chooseOutput, d.confirm, d.restore]
        .map((call) => call.mock.invocationCallOrder[0])
        .sort((a, b) => a - b)
    )
  })

  it('defaults the final native confirmation to Cancel, distinguishes metadata preview from validation', () => {
    expect(RESTORE_OPEN.filters?.[0].extensions).toEqual(['zip'])
    expect(RESTORE_SAVE.filters?.[0].extensions).toEqual(['db'])
    const confirm = restoreConfirmation(ARCHIVE, OUTPUT, preview)
    expect(confirm.defaultId).toBe(0)
    expect(confirm.cancelId).toBe(0)
    expect(confirm.detail).toContain(ARCHIVE)
    expect(confirm.detail).toContain(OUTPUT)
    expect(confirm.detail).toContain('4096')
    expect(confirm.detail).toContain('not yet validated')
    expect(confirm.detail).toContain('active profile will not change')
  })

  it('cancels at every chooser and confirmation with zero restore calls', async () => {
    for (const key of ['chooseArchive', 'chooseOutput', 'confirm'] as const) {
      const d = deps()
      d[key].mockResolvedValue(key === 'confirm' ? false : null)
      expect(await createRestoreFlow(d)('window')).toEqual({ kind: 'cancelled' })
      expect(d.restore).not.toHaveBeenCalled()
      if (key === 'chooseArchive') expect(d.inspect).not.toHaveBeenCalled()
    }
  })

  it('refuses malformed paths or invalid preview without publication', async () => {
    const d = deps()
    d.chooseArchive.mockResolvedValue(ARCHIVE.replace(/\.zip$/, '.db'))
    expect(await createRestoreFlow(d)('window')).toEqual({ kind: 'invalid' })
    expect(d.inspect).not.toHaveBeenCalled()
    const d2 = deps()
    d2.chooseOutput.mockResolvedValue('//network/unsafe.db')
    expect(await createRestoreFlow(d2)('window')).toEqual({ kind: 'invalid' })
    expect(d2.inspect).toHaveBeenCalledExactlyOnceWith(ARCHIVE)
    expect(d2.chooseOutput).toHaveBeenCalledExactlyOnceWith('window')
    expect(d2.restore).not.toHaveBeenCalled()
    const d3 = deps()
    d3.inspect.mockResolvedValue({ kind: 'invalid' })
    expect(await createRestoreFlow(d3)('window')).toEqual({ kind: 'invalid' })
    expect(d3.inspect).toHaveBeenCalledExactlyOnceWith(ARCHIVE)
    expect(d3.chooseOutput).not.toHaveBeenCalled()
  })

  it('retains lexical Windows local-file rules for the new database extension', () => {
    expect(isLocalFilePath('C:\\Private\\new.DB', '.db', 'win32')).toBe(true)
    expect(isLocalFilePath('/private/new.DB', '.db', 'linux')).toBe(true)
    expect(isLocalFilePath('/private/new.DB', '.db', 'win32')).toBe(false)
    expect(isLocalFilePath('C:\\Private\\new.DB', '.db', 'linux')).toBe(false)
    for (const bad of [
      '\\server\\share\\new.db',
      'C:\\Private\\NUL.db',
      'C:\\Private\\new.db:stream',
      'C:\\Private\\..\\new.db',
      'C:\\Private\\new.zip'
    ])
      expect(isLocalFilePath(bad, '.db', 'win32')).toBe(false)
  })

  it('serializes native backup and restore around modal choices', async () => {
    const serial = createBackupDialogLock()
    let unblock!: (value: { kind: 'cancelled' }) => void
    const waiting = serial(
      () =>
        new Promise((resolve) => {
          unblock = resolve
        })
    )
    const restore = vi.fn(async () => ({ kind: 'restored' as const, path: OUTPUT }))
    expect(await serial(restore)).toEqual({ kind: 'busy' })
    expect(restore).not.toHaveBeenCalled()
    unblock({ kind: 'cancelled' })
    expect(await waiting).toEqual({ kind: 'cancelled' })
    expect(await serial(restore)).toEqual({ kind: 'restored', path: OUTPUT })
  })
})

describe('restore service capability', () => {
  it('sends both fixed local POSTs using the separate capability and binds the exact preview', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(preview)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ restored: true })))
    const client = createRestoreClient({ ...options, fetchImpl })
    expect(await client.inspect(ARCHIVE)).toEqual({ kind: 'preview', preview })
    expect(await client.restore(ARCHIVE, OUTPUT, preview)).toBe('restored')
    expect(
      fetchImpl.mock.calls.map(([url, init]) => [
        url,
        init?.redirect,
        init?.headers,
        JSON.parse(String(init?.body))
      ])
    ).toEqual([
      [
        BASE + '/privacy/backup/inspect',
        'error',
        {
          Authorization: 'Bearer ordinary',
          'Content-Type': 'application/json',
          'X-Jarvis-Backup-Token': 'native-only'
        },
        { archive: ARCHIVE }
      ],
      [
        BASE + '/privacy/backup/restore',
        'error',
        {
          Authorization: 'Bearer ordinary',
          'Content-Type': 'application/json',
          'X-Jarvis-Backup-Token': 'native-only'
        },
        { archive: ARCHIVE, output: OUTPUT, preview }
      ]
    ])
    expect(() =>
      createRestoreClient({ ...options, baseUrl: 'https://external.example', fetchImpl })
    ).toThrow()
    // Renderer normal proxy cannot supply the native capability even when calling these exact paths.
    const proxy = createApiProxy({ baseUrl: BASE, token: options.token, fetchImpl })
    fetchImpl.mockResolvedValue(new Response('{}', { status: 403 }))
    await proxy({
      method: 'POST',
      path: '/privacy/backup/restore',
      body: { archive: ARCHIVE, output: OUTPUT, preview }
    })
    expect(fetchImpl.mock.calls.at(-1)?.[1]?.headers).not.toHaveProperty('X-Jarvis-Backup-Token')
  })

  it('never follows a real redirect from either protected endpoint', async () => {
    let redirectedHits = 0
    const target = createServer((_req, res) => {
      redirectedHits++
      res.end('{}')
    })
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve))
    const trapUrl = `http://127.0.0.1:${(target.address() as AddressInfo).port}/trap`
    const origin = createServer((_req, res) => res.writeHead(307, { Location: trapUrl }).end())
    await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', resolve))
    try {
      const client = createRestoreClient({
        ...options,
        baseUrl: `http://127.0.0.1:${(origin.address() as AddressInfo).port}`,
        fetchImpl: fetch
      })
      expect(await client.inspect(ARCHIVE)).toEqual({ kind: 'error' })
      expect(await client.restore(ARCHIVE, OUTPUT, preview)).toBe('error')
      expect(redirectedHits).toBe(0)
    } finally {
      await Promise.all([
        new Promise<void>((r) => origin.close(() => r())),
        new Promise<void>((r) => target.close(() => r()))
      ])
    }
  })

  it('fails closed on forged metadata, malformed receipt and rejected destination', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...preview, bytes: '4096', archive_sha256: 'abc' }))
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ restored: false })))
      .mockResolvedValueOnce(new Response('{}', { status: 409 }))
      .mockResolvedValueOnce(new Response('{}', { status: 422 }))
    const client = createRestoreClient({ ...options, fetchImpl })
    expect(await client.inspect(ARCHIVE)).toEqual({ kind: 'error' })
    expect(await client.restore(ARCHIVE, OUTPUT, preview)).toBe('error')
    expect(await client.restore(ARCHIVE, OUTPUT, preview)).toBe('exists')
    expect(await client.restore(ARCHIVE, OUTPUT, preview)).toBe('invalid')
  })
})

it('explicitly names the v21 to v27 sequential upgrade and binds authorization to only that preview', async () => {
  const previous = { ...preview, schema_version: 21 }
  const confirm = restoreConfirmation(ARCHIVE, OUTPUT, previous)
  expect(confirm.message).toContain('schema 21')
  expect(confirm.message).toContain('schema 27')
  expect(confirm.detail).toContain(
    'objective answer evidence, generation exposure and cycle binding start empty'
  )
  expect(confirm.defaultId).toBe(0)
  expect(confirm.buttons).toEqual(['Cancel', 'Restore and upgrade new database'])
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ restored: true })))
  const client = createRestoreClient({ ...options, fetchImpl })
  expect(await client.restore(ARCHIVE, OUTPUT, previous)).toBe('restored')
  expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
    archive: ARCHIVE,
    output: OUTPUT,
    preview: previous,
    approve_upgrade: true
  })
})

it('explicitly authorizes only the v22 to v27 upgrade and preserves evidence wording', async () => {
  const previous = { ...preview, schema_version: 22 }
  const confirm = restoreConfirmation(ARCHIVE, OUTPUT, previous)
  expect(confirm.message).toContain('schema 22')
  expect(confirm.message).toContain('schema 27')
  expect(confirm.detail).toContain(
    'Existing objective answer evidence and generation exposure are preserved'
  )
  expect(confirm.detail).toContain('cycle bindings start empty')
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ restored: true })))
  const client = createRestoreClient({ ...options, fetchImpl })
  expect(await client.restore(ARCHIVE, OUTPUT, previous)).toBe('restored')
  expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
    archive: ARCHIVE,
    output: OUTPUT,
    preview: previous,
    approve_upgrade: true
  })
})

it('explicitly authorizes v23 to v27 with no inferred current edition approval', async () => {
  const previous = { ...preview, schema_version: 23 }
  const confirm = restoreConfirmation(ARCHIVE, OUTPUT, previous)
  expect(confirm.message).toContain('schema 23')
  expect(confirm.message).toContain('schema 27')
  expect(confirm.detail).toContain('cycle bindings are preserved')
  expect(confirm.detail).toContain('active ontology authority start empty')
  expect(confirm.defaultId).toBe(0)
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ restored: true })))
  const client = createRestoreClient({ ...options, fetchImpl })
  expect(await client.restore(ARCHIVE, OUTPUT, previous)).toBe('restored')
  expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
    archive: ARCHIVE,
    output: OUTPUT,
    preview: previous,
    approve_upgrade: true
  })
})

it('explicitly authorizes v24 to v27 and discloses that no live paper timer resumes', async () => {
  const previous = { ...preview, schema_version: 24 }
  const confirm = restoreConfirmation(ARCHIVE, OUTPUT, previous)
  expect(confirm.message).toContain('schema 24')
  expect(confirm.message).toContain('schema 27')
  expect(confirm.detail).toContain('Historical current-affairs edition receipts are preserved')
  expect(confirm.detail).toContain(
    'New private Mains value notes and full-paper artifacts start empty'
  )
  expect(confirm.detail).toContain('live timing is never restored')
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ restored: true })))
  const client = createRestoreClient({ ...options, fetchImpl })
  expect(await client.restore(ARCHIVE, OUTPUT, previous)).toBe('restored')
  expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
    archive: ARCHIVE,
    output: OUTPUT,
    preview: previous,
    approve_upgrade: true
  })
})

it('explicitly upgrades v25 while preserving historical GS artifacts and starting non-GS empty', async () => {
  const previous = { ...preview, schema_version: 25 }
  const confirm = restoreConfirmation(ARCHIVE, OUTPUT, previous)
  expect(confirm.message).toContain('schema 25')
  expect(confirm.message).toContain('schema 27')
  expect(confirm.detail).toContain(
    'Historical value notes and GS full-paper artifacts are preserved'
  )
  expect(confirm.detail).toContain('New non-GS timed paper artifacts start empty')
  expect(confirm.detail).not.toContain(
    'New private Mains value notes and full-paper artifacts start empty'
  )
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ restored: true })))
  const client = createRestoreClient({ ...options, fetchImpl })
  expect(await client.restore(ARCHIVE, OUTPUT, previous)).toBe('restored')
  expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
    archive: ARCHIVE,
    output: OUTPUT,
    preview: previous,
    approve_upgrade: true
  })
})

it('explicitly authorizes only the v26 to v27 upgrade with an empty new lab history', async () => {
  const previous = { ...preview, schema_version: 26 }
  const confirm = restoreConfirmation(ARCHIVE, OUTPUT, previous)
  expect(confirm.message).toContain('Restore schema 26')
  expect(confirm.message).toContain('to schema 27')
  expect(confirm.detail).toContain('Only an exact schema 26 backup is accepted')
  expect(confirm.detail).toContain('New PYQ practice lab history starts empty')
  expect(confirm.detail).not.toContain('New non-GS timed paper artifacts start empty')
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ restored: true })))
  const client = createRestoreClient({ ...options, fetchImpl })
  expect(await client.restore(ARCHIVE, OUTPUT, previous)).toBe('restored')
  expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
    archive: ARCHIVE,
    output: OUTPUT,
    preview: previous,
    approve_upgrade: true
  })
})

it('names a later current schema for any older backup', () => {
  const older = { ...preview, schema_version: 28, current_schema_version: 31 }
  const confirm = restoreConfirmation(ARCHIVE, OUTPUT, older)
  expect(confirm.message).toContain('Restore schema 28')
  expect(confirm.message).toContain('to schema 31')
  expect(confirm.detail).toContain('Only an exact schema 28 backup is accepted')
  expect(confirm.detail).toContain('features added after this backup was made start empty')
  expect(confirm.detail).not.toContain('practice lab history')
  expect(restoreConfirmation(ARCHIVE, OUTPUT, preview).buttons).toEqual([
    'Cancel',
    'Restore new database'
  ])
})

it('refuses inspection metadata without the current schema', async () => {
  const incomplete = { ...preview, current_schema_version: undefined }
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify(incomplete)))
  const client = createRestoreClient({ ...options, fetchImpl })
  expect(await client.inspect(ARCHIVE)).toEqual({ kind: 'error' })
})

it('rejects a newer schema before asking for a destination', async () => {
  const d = deps()
  d.inspect.mockResolvedValue({ kind: 'preview', preview: { ...preview, schema_version: 28 } })
  expect(await createRestoreFlow(d)('window')).toEqual({ kind: 'invalid' })
  expect(d.chooseOutput).not.toHaveBeenCalled()
})

it('treats a child named ..foo as inside the app folder and refuses it before confirmation', async () => {
  const sep = process.platform === 'win32' ? '\\' : '/'
  const root =
    process.platform === 'win32' ? ['C:', 'Users', 'a', 'jarvis'].join(sep) : '/home/a/jarvis'
  expect(isInsideFolder(root, root)).toBe(true)
  expect(isInsideFolder(root, [root, 'restored.db'].join(sep))).toBe(true)
  expect(isInsideFolder(root, [root, 'profiles', 'p-1', 'jarvis.db'].join(sep))).toBe(true)
  expect(isInsideFolder(root, [root, '..foo', 'restored.db'].join(sep))).toBe(true)
  expect(isInsideFolder(root, [root, '..hidden.db'].join(sep))).toBe(true)
  expect(isInsideFolder(root, [root + '2', 'restored.db'].join(sep))).toBe(false)
  const d = deps()
  expect(
    await createRestoreFlow({ ...d, validateOutput: () => false })('window')
  ).toEqual({ kind: 'invalid' })
  expect(d.confirm).not.toHaveBeenCalled()
  expect(d.restore).not.toHaveBeenCalled()
})
