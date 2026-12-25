import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ApiRequest } from '@jarvis/shared'
import start from './telegram'

const os = vi.hoisted(() => ({ dir: '', available: true }))
vi.mock('electron', () => ({
  app: { getPath: () => os.dir },
  safeStorage: {
    isEncryptionAvailable: () => os.available,
    encryptString: (s: string) => Buffer.from([...s].reverse().join('')),
    decryptString: (b: Buffer) => [...b.toString()].reverse().join('')
  }
}))

const SESSION = '1' + 'Ses'.repeat(110)
let ticket: unknown
let calls: string[]
let account: string
let run: (verb: string, arg?: string) => Promise<unknown>

beforeEach(() => {
  os.dir = mkdtempSync(join(tmpdir(), 'jarvis-tg-'))
  os.available = true
  calls = []
  account = 'signed_in'
  const verbs: Record<string, (window: BrowserWindow, ...args: unknown[]) => unknown> = {}
  const api = async ({ path, body }: ApiRequest): Promise<{ status: number; body: unknown }> => {
    calls.push(path)
    if (path === '/telegram/login/start') {
      ticket = (body as { ticket: string }).ticket
      return { status: 200, body: { account: 'code_sent' } }
    }
    if (path === '/telegram/login/session')
      return (body as { ticket: string }).ticket === ticket
        ? { status: 200, body: { session: SESSION } }
        : { status: 404, body: {} }
    if (path === '/telegram/login/code' && (body as { code: string }).code === '000')
      return { status: 422, body: { detail: 'That code is not right.' } }
    if (path === '/telegram/logout') return { status: 200, body: { ended_at_telegram: true } }
    return { status: 200, body: { account } }
  }
  start({
    handle: (verb, handler) => (verbs[verb] = handler),
    api
  } as unknown as Parameters<typeof start>[0])
  run = async (verb, arg) => verbs[verb]({} as BrowserWindow, arg)
})
afterEach(() => rmSync(os.dir, { recursive: true }))
const file = (): string => readFileSync(join(os.dir, 'secrets.json'), 'utf-8')

it('encrypts the session and never returns it to the page', async () => {
  const replies = [await run('start', '+919876501234'), await run('code', '12345')]
  expect(replies).toEqual([{ ok: true }, { ok: true }])
  expect(JSON.stringify(replies)).not.toContain('Ses')
  expect(JSON.parse(file()).items.telegram_session).toBeTruthy()
  expect(file()).not.toContain(SESSION)
  expect(await run('logout')).toEqual({ ended: true })
  expect(JSON.parse(file()).items).toEqual({})
})

it('waits for the two-step password before asking for the session', async () => {
  await run('start', '+919876501234')
  account = 'password_needed'
  expect(await run('code', '12345')).toEqual({ ok: true })
  expect(calls).not.toContain('/telegram/login/session')
  account = 'signed_in'
  expect(await run('password', 'words')).toEqual({ ok: true })
  expect(calls).toContain('/telegram/login/session')
})

it('undoes a sign-in that cannot be encrypted', async () => {
  os.available = false
  await run('start', '+919876501234')
  expect(await run('code', '12345')).toMatchObject({ ok: false })
  expect(calls.at(-1)).toBe('/telegram/logout')
})

it('passes on the plain reason of a refused step', async () => {
  await run('start', '+919876501234')
  expect(await run('code', '000')).toEqual({ ok: false, message: 'That code is not right.' })
})
