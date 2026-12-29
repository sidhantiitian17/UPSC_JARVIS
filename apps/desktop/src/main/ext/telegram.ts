import { randomBytes } from 'crypto'
import { app, safeStorage } from 'electron'
import type { ApiResponse } from '@jarvis/shared'
import type { TelegramStep } from '@jarvis/shared/src/ipc-ext/telegram'
import type { MainExtension } from '../extensions'
import { createSecretStore } from '../secret-store'

/** Sent to the sidecar with the other secrets at every start (`pushSecretsToSidecar`). */
const SESSION = 'telegram_session'

const secrets = (): ReturnType<typeof createSecretStore> =>
  createSecretStore({ dir: app.getPath('userData'), safeStorage })

function problem(res: ApiResponse): TelegramStep {
  const detail = (res.body as { detail?: unknown } | null)?.detail
  return {
    ok: false,
    message: typeof detail === 'string' ? detail : 'Check what you typed and try again.'
  }
}

const start: MainExtension = ({ handle, api }) => {
  // Proves to the sidecar that the session goes to the process that started this sign-in.
  let ticket: string | null = null

  const post = (path: string, body?: unknown): Promise<ApiResponse> =>
    api({ method: 'POST', path: `/telegram${path}`, body })

  /** Encrypts the new session. A sign-in that cannot be kept safely is undone. */
  async function keep(): Promise<TelegramStep> {
    try {
      const res = await post('/login/session', { ticket })
      const session = (res.body as { session?: unknown } | null)?.session
      if (res.status !== 200 || typeof session !== 'string') throw new Error('no session')
      secrets().set(SESSION, session)
      return { ok: true }
    } catch {
      await post('/logout').catch(() => null)
      return {
        ok: false,
        message:
          'This computer could not encrypt the sign-in, so Jarvis signed out again. Nothing was saved.'
      }
    } finally {
      ticket = null
    }
  }

  async function step(path: string, body: unknown): Promise<TelegramStep> {
    const res = await post(path, body)
    if (res.status !== 200) return problem(res)
    const signedIn = (res.body as { account?: unknown } | null)?.account === 'signed_in'
    return signedIn ? keep() : { ok: true }
  }

  handle('start', (_, phone) => {
    ticket = randomBytes(32).toString('base64url')
    return step('/login/start', { phone, ticket })
  })
  handle('code', (_, code) => step('/login/code', { code }))
  handle('password', (_, password) => step('/login/password', { password }))
  handle('cancel', async () => {
    ticket = null
    const res = await post('/login/cancel')
    return res.status === 200 ? { ok: true } : problem(res)
  })
  handle('logout', async () => {
    // First from this PC, so that it is gone even if the rest fails.
    secrets().delete(SESSION)
    const res = await post('/logout')
    return {
      ended:
        res.status === 200 &&
        (res.body as { ended_at_telegram?: unknown } | null)?.ended_at_telegram === true
    }
  })
}
export default start
