// @vitest-environment node
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, vi, type Mock } from 'vitest'
import { createApiProxy } from './api-proxy'
import {
  BACKUP_CONFIRM,
  BACKUP_SAVE,
  createBackupFlow,
  createBackupWriter,
  isBackupDestination
} from './study-backup'

const BASE = 'http://127.0.0.1:5555'
const TOKEN = 'session-token'
const BACKUP_TOKEN = 'main-only-capability'
const WIN = 'trusted-native-window'
// Mock a native chooser result on the running OS; the actual guard stays platform-specific.
const DEST =
  process.platform === 'win32' ? 'C:\\Private\\owner choice.zip' : '/private/owner choice.zip'

describe('Native backup flow', () => {
  type Confirm = (window: string) => Promise<boolean>
  type Choose = (window: string) => Promise<string | null>
  type Write = (output: string) => Promise<'saved' | 'exists' | 'error'>
  function deps(): { confirm: Mock<Confirm>; choose: Mock<Choose>; write: Mock<Write> } {
    return {
      confirm: vi.fn<Confirm>().mockResolvedValue(true),
      choose: vi.fn<Choose>().mockResolvedValue(DEST),
      write: vi.fn<Write>().mockResolvedValue('saved')
    }
  }

  it('makes Cancel the native default and the chooser offers only a ZIP filter', () => {
    expect(BACKUP_CONFIRM.defaultId).toBe(0)
    expect(BACKUP_CONFIRM.cancelId).toBe(0)
    expect(BACKUP_CONFIRM.buttons?.[0]).toBe('Cancel')
    expect(BACKUP_CONFIRM.detail).toContain('Sensitive material pasted into study records')
    expect(BACKUP_SAVE.filters).toEqual([{ name: 'Private study ZIP', extensions: ['zip'] }])
  })

  it('opens only native confirmation then native chooser before using the exact selected path', async () => {
    const d = deps()
    const backup = createBackupFlow(d)
    expect(await backup(WIN)).toEqual({ kind: 'saved', path: DEST })
    expect(d.confirm).toHaveBeenCalledWith(WIN)
    expect(d.choose).toHaveBeenCalledWith(WIN)
    expect(d.write).toHaveBeenCalledExactlyOnceWith(DEST)
    expect(d.confirm.mock.invocationCallOrder[0]).toBeLessThan(d.choose.mock.invocationCallOrder[0])
    expect(d.choose.mock.invocationCallOrder[0]).toBeLessThan(d.write.mock.invocationCallOrder[0])
  })

  it('does not choose or write after native confirmation cancellation', async () => {
    const d = deps()
    d.confirm.mockResolvedValue(false)
    expect(await createBackupFlow(d)(WIN)).toEqual({ kind: 'cancelled' })
    expect(d.choose).not.toHaveBeenCalled()
    expect(d.write).not.toHaveBeenCalled()
  })

  it('does not write when native save dialog is cancelled', async () => {
    const d = deps()
    d.choose.mockResolvedValue(null)
    expect(await createBackupFlow(d)(WIN)).toEqual({ kind: 'cancelled' })
    expect(d.write).not.toHaveBeenCalled()
  })

  it('rejects invalid paths/extensions and never substitutes a destination', async () => {
    const d = deps()
    d.choose.mockResolvedValue(DEST.replace(/\.zip$/, '.db'))
    expect(await createBackupFlow(d)(WIN)).toEqual({ kind: 'invalid' })
    expect(d.write).not.toHaveBeenCalled()
  })

  it('serializes simultaneous requests around the native confirmation', async () => {
    const d = deps()
    let respond!: (answer: boolean) => void
    d.confirm.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          respond = resolve
        })
    )
    const backup = createBackupFlow(d)
    const first = backup(WIN)
    expect(await backup(WIN)).toEqual({ kind: 'busy' })
    expect(d.confirm).toHaveBeenCalledTimes(1)
    respond(false)
    expect(await first).toEqual({ kind: 'cancelled' })
    expect(await backup(WIN)).toEqual({ kind: 'saved', path: DEST })
  })

  it('surfaces no-overwrite refusal and recovers after an unknown writer failure', async () => {
    const d = deps()
    d.write.mockResolvedValueOnce('exists').mockRejectedValueOnce(new Error('internal path'))
    const backup = createBackupFlow(d)
    expect(await backup(WIN)).toEqual({ kind: 'exists' })
    expect(await backup(WIN)).toEqual({ kind: 'error' })
    expect(await backup(WIN)).toEqual({ kind: 'saved', path: DEST })
  })

  it('distinguishes supported local ZIP paths from UNC, ADS, relative and extended paths lexically', () => {
    expect(isBackupDestination('/home/owner/private.ZIP', 'linux')).toBe(true)
    expect(isBackupDestination('C:\\Owner\\private.zip', 'win32')).toBe(true)
    expect(isBackupDestination('/home/owner/private.zip', 'win32')).toBe(false)
    expect(isBackupDestination('C:\\Owner\\private.zip', 'linux')).toBe(false)
    for (const path of [
      'relative.zip',
      '//server/share.zip',
      '/owner/not-zip.db',
      '/owner/../x.zip'
    ]) {
      expect(isBackupDestination(path, 'linux')).toBe(false)
    }
    for (const path of [
      'C:relative.zip',
      '\\\\server\\share.zip',
      '\\\\?\\C:\\x.zip',
      'C:\\x.zip:stream.zip'
    ]) {
      expect(isBackupDestination(path, 'win32')).toBe(false)
    }
  })
})

describe('Main-only backup writer', () => {
  it('sends the capability only to the fixed loopback endpoint and returns no raw body', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ saved: true }), { status: 200 })
    )
    const write = createBackupWriter({
      baseUrl: BASE,
      token: TOKEN,
      backupToken: BACKUP_TOKEN,
      fetchImpl
    })
    expect(await write(DEST)).toBe('saved')
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(String(url)).toBe(`${BASE}/privacy/backup`)
    expect(init.redirect).toBe('error')
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${TOKEN}`)
    expect(new Headers(init.headers).get('X-Jarvis-Backup-Token')).toBe(BACKUP_TOKEN)
    expect(JSON.parse(init.body)).toEqual({ output: DEST })
    expect(
      await createBackupWriter({
        baseUrl: BASE,
        token: TOKEN,
        backupToken: BACKUP_TOKEN,
        fetchImpl: vi.fn(async () => new Response('invalid receipt', { status: 200 }))
      })(DEST)
    ).toBe('error')
  })

  it('does not permit external endpoints and reports conflict without claiming a save', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 409 }))
    expect(() =>
      createBackupWriter({
        baseUrl: 'https://example.invalid',
        token: TOKEN,
        backupToken: BACKUP_TOKEN,
        fetchImpl
      })
    ).toThrow()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(
      await createBackupWriter({
        baseUrl: BASE,
        token: TOKEN,
        backupToken: BACKUP_TOKEN,
        fetchImpl
      })(DEST)
    ).toBe('exists')
  })

  it('generic renderer paths and query variants never gain the additional capability', async () => {
    const fetchImpl = vi.fn(async (_url, init) => {
      expect(new Headers(init?.headers).has('X-Jarvis-Backup-Token')).toBe(false)
      return new Response(null, { status: 403 })
    }) as unknown as typeof fetch
    const generic = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl })
    for (const path of [
      '/privacy/backup',
      '/privacy/%62ackup',
      '/privacy/backup?approved=yes',
      '/privacy/backup/'
    ]) {
      const request = {
        method: 'POST' as const,
        path,
        body: { output: DEST, capability: BACKUP_TOKEN },
        headers: { 'X-Jarvis-Backup-Token': BACKUP_TOKEN }
      }
      expect((await generic(request)).status).toBe(403)
    }
  })

  it('does not follow a server redirect even to another loopback listener', async () => {
    let redirected = 0
    const other = createServer((_req, res) => {
      redirected += 1
      res.end('unexpected request')
    })
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve))
    const target = `http://127.0.0.1:${(other.address() as AddressInfo).port}/trap`
    const first = createServer((_req, res) => {
      res.writeHead(307, { Location: target })
      res.end()
    })
    await new Promise<void>((resolve) => first.listen(0, '127.0.0.1', resolve))
    try {
      const write = createBackupWriter({
        baseUrl: `http://127.0.0.1:${(first.address() as AddressInfo).port}`,
        token: TOKEN,
        backupToken: BACKUP_TOKEN,
        fetchImpl: fetch
      })
      expect(await write(DEST)).toBe('error')
      expect(redirected).toBe(0)
    } finally {
      first.close()
      other.close()
    }
  })
})

it.each(['COM¹', 'LPT²', 'NUL ', 'CONOUT$', 'CONIN$'])('refuses Windows device %s', (name) => {
  expect(isBackupDestination(`C:/Private/${name}.zip`, 'win32')).toBe(false)
})
