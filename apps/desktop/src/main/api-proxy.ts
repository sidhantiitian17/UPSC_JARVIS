import type { ApiRequest, ApiResponse } from '@jarvis/shared'
import { SidecarIdentityError, sidecarOrigin } from './sidecar'

const METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE'])
// Absolute path only: no scheme/host, no '//', no '#', no spaces or backslashes.
const SAFE_PATH = /^\/(?!\/)[A-Za-z0-9\-._~/%=&:,+]*$/
// encodeURIComponent and URLSearchParams leave some of !'()* and '.' unencoded in search words.
// They are harmless after the '?', where the URL parser never resolves dot segments.
const SAFE_QUERY = /^[A-Za-z0-9\-._~/%?=&:,+!'()*]*$/

// These answers may hold the owner's Telegram session, so only the main process asks for them
// (ext/telegram.ts). Secret writes are main-only too: the page sets secrets through the
// secrets:set IPC, which stores them encrypted (safeStorage) before forwarding, so a direct
// page call here would bypass that store and could overwrite or delete a key in the sidecar.
const MAIN_ONLY = /^\/(telegram\/(login|logout)|secrets)(\/|$)/

type Options = {
  baseUrl: string
  token: string
  fetchImpl: typeof fetch
  /** Never pass a request of the page to such a proxy. */
  mainProcess?: boolean
  /** false once the child is known to have exited; then nothing is sent at all */
  isAlive?: () => boolean
}

/** The path as the sidecar will match it: dot segments resolved and every %-escape decoded. */
function resolvedPath(path: string): string {
  let seen = path
  for (;;) {
    let next: string
    try {
      next = decodeURIComponent(new URL(`http://sidecar${seen}`).pathname)
    } catch {
      break // a lone % that was itself escaped
    }
    next = next.replace(/\/{2,}/g, '/')
    if (next === seen) break
    seen = next
  }
  return seen.toLowerCase()
}

function safeTarget(target: string): boolean {
  const mark = target.indexOf('?')
  const path = mark === -1 ? target : target.slice(0, mark)
  const query = mark === -1 ? '' : target.slice(mark + 1)
  return SAFE_PATH.test(path) && !path.includes('..') && SAFE_QUERY.test(query)
}

function validate(req: ApiRequest): void {
  const ok =
    METHODS.has(req.method) &&
    typeof req.path === 'string' &&
    req.path.length <= 2048 &&
    safeTarget(req.path)
  if (!ok) throw new Error('invalid api request')
}

/** Forwards renderer requests to the sidecar. The bearer token is added here and never returned. */
export function createApiProxy({
  baseUrl,
  token,
  fetchImpl,
  mainProcess = false,
  isAlive
}: Options) {
  // Exact loopback origin only, checked before any request can be made.
  const origin = sidecarOrigin(baseUrl).origin
  return async (req: ApiRequest): Promise<ApiResponse> => {
    validate(req)
    if (!mainProcess && MAIN_ONLY.test(resolvedPath(req.path.split('?')[0])))
      throw new Error('only the main process may call this')
    if (isAlive && !isAlive())
      throw new SidecarIdentityError('the local engine has exited; nothing was sent')
    let res: Response
    try {
      res = await fetchImpl(`${origin}${req.path}`, {
        method: req.method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        // A redirect would carry the token and body to another program; refuse it.
        redirect: 'error',
        body: req.body === undefined ? undefined : JSON.stringify(req.body)
      })
    } catch (error) {
      if (error instanceof SidecarIdentityError) throw error
      throw new Error('sidecar unreachable', { cause: error })
    }
    if (res.redirected || (res.status >= 300 && res.status < 400))
      throw new SidecarIdentityError('the sidecar tried to redirect a request; refused')
    if ((res.headers.get('content-type') ?? '').startsWith('application/pdf')) {
      const buf = Buffer.from(await res.arrayBuffer())
      return {
        status: res.status,
        body: { contentType: 'application/pdf', base64: buf.toString('base64') }
      }
    }
    const text = await res.text()
    let body: unknown = text === '' ? null : text
    try {
      if (text !== '') body = JSON.parse(text)
    } catch {
      /* keep plain text */
    }
    return { status: res.status, body }
  }
}
