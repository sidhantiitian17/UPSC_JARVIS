import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { Agent, request as httpRequest, type IncomingHttpHeaders } from 'http'
import type { Socket } from 'net'
import { SidecarIdentityError, sidecarOrigin } from './sidecar'

export type VerifiedSidecarFetch = typeof fetch & { close: () => void }

type Options = {
  baseUrl: string
  token: string
  /** false once the child is known to have exited; then nothing is sent at all */
  isAlive?: () => boolean
}

type RawResponse = {
  status: number
  headers: IncomingHttpHeaders
  body: Buffer
  socket: Socket
}

const HANDSHAKE_TIMEOUT_MS = 5000

/**
 * Connection-bound secret transfer (audit M3 hold).
 *
 * A handshake proof on one connection says nothing about the next connection:
 * the child could die in between and a stale listener could take its port and
 * collect the token and every saved secret. So every request through this
 * channel first proves the listener's identity with a fresh HMAC challenge
 * and then sends the real request on that very same TCP connection. If the
 * proven connection has closed and a new one would be needed, the request is
 * aborted before any header or body is written. Redirects are never followed
 * (plain `http` does not follow them, and a 3xx answer is refused), and only
 * the exact loopback origin the child announced may be addressed.
 *
 * Requests are serialised over one keep-alive connection: this channel is for
 * main-process secret-bearing traffic (secret push, Telegram sign-in, backup
 * tokens), which is low-volume. The renderer proxy keeps using plain fetch.
 */
export function createVerifiedSidecarFetch({
  baseUrl,
  token,
  isAlive
}: Options): VerifiedSidecarFetch {
  const origin = sidecarOrigin(baseUrl)
  const port = Number(origin.port)
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  let tail: Promise<unknown> = Promise.resolve()

  function rawRequest(options: {
    method: string
    path: string
    headers: Record<string, string>
    body?: string | Buffer
    expectSocket?: Socket
    timeoutMs?: number
    signal?: AbortSignal | null
  }): Promise<RawResponse> {
    return new Promise((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new Error('sidecar request aborted'))
        return
      }
      let socket: Socket | undefined
      let settled = false
      const fail = (error: Error): void => {
        if (settled) return
        settled = true
        options.signal?.removeEventListener('abort', onAbort)
        reject(Object.assign(error, { socket }))
      }
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: options.path,
          method: options.method,
          agent,
          headers: options.headers
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            if (settled) return
            settled = true
            options.signal?.removeEventListener('abort', onAbort)
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
              socket: socket as Socket
            })
          })
          res.on('error', fail)
        }
      )
      const onAbort = (): void => {
        req.destroy(new Error('sidecar request aborted'))
      }
      options.signal?.addEventListener('abort', onAbort, { once: true })
      if (options.timeoutMs)
        req.setTimeout(options.timeoutMs, () =>
          req.destroy(new Error('sidecar identity check timed out'))
        )
      req.on('error', fail)
      req.on('socket', (assigned) => {
        socket = assigned
        if (options.expectSocket && assigned !== options.expectSocket) {
          // The proven connection is gone. Writing now would send the token
          // and secret over an unproven connection, possibly to a stale
          // listener that took the port. Abort before anything is written.
          req.destroy(
            new SidecarIdentityError(
              'the sidecar connection changed after its identity proof; nothing was sent'
            )
          )
          return
        }
        req.end(options.body)
      })
    })
  }

  /** Fresh challenge proof; returns the exact connection that proved itself. */
  async function proveIdentity(signal?: AbortSignal | null): Promise<Socket> {
    const challenge = randomBytes(32).toString('hex')
    let res: RawResponse
    try {
      res = await rawRequest({
        method: 'GET',
        path: '/handshake',
        headers: { 'X-Jarvis-Challenge': challenge },
        timeoutMs: HANDSHAKE_TIMEOUT_MS,
        signal
      })
    } catch (error) {
      const socket = (error as { socket?: Socket }).socket
      socket?.destroy()
      throw error
    }
    const expected = createHmac('sha256', token)
      .update(`jarvis-sidecar-handshake:${challenge}`)
      .digest()
    let proof: unknown
    try {
      proof = (JSON.parse(res.body.toString('utf8')) as { proof?: unknown }).proof
    } catch {
      proof = undefined
    }
    const supplied = typeof proof === 'string' ? Buffer.from(proof, 'hex') : Buffer.alloc(0)
    const proven =
      res.status === 200 &&
      supplied.length === expected.length &&
      timingSafeEqual(supplied, expected)
    if (!proven) {
      res.socket.destroy()
      throw new SidecarIdentityError(
        'the local engine could not prove its identity; no secrets were sent'
      )
    }
    return res.socket
  }

  async function verifiedRequest(url: URL, init: RequestInit | undefined): Promise<Response> {
    if (url.origin !== origin.origin)
      throw new SidecarIdentityError('refusing a request outside the exact sidecar origin')
    if (isAlive && !isAlive())
      throw new SidecarIdentityError('the local engine has exited; nothing was sent')
    const signal = init?.signal ?? undefined
    if (signal?.aborted) throw new Error('sidecar request aborted')
    const socket = await proveIdentity(signal)
    if (isAlive && !isAlive()) {
      socket.destroy()
      throw new SidecarIdentityError('the local engine has exited; nothing was sent')
    }
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, name) => {
      headers[name] = value
    })
    let body: string | Buffer | undefined
    if (typeof init?.body === 'string') body = init.body
    else if (init?.body instanceof Uint8Array) body = Buffer.from(init.body)
    else if (init?.body !== undefined && init?.body !== null)
      throw new Error('unsupported sidecar request body')
    let res: RawResponse
    try {
      res = await rawRequest({
        method: init?.method ?? 'GET',
        path: `${url.pathname}${url.search}`,
        headers,
        body,
        expectSocket: socket,
        signal
      })
    } catch (error) {
      if (!(error instanceof SidecarIdentityError)) socket.destroy()
      throw error
    }
    if (res.status >= 300 && res.status < 400) {
      res.socket.destroy()
      throw new SidecarIdentityError('the sidecar tried to redirect a request; refused')
    }
    const responseHeaders = new Headers()
    for (const [name, value] of Object.entries(res.headers)) {
      if (value === undefined) continue
      if (['connection', 'keep-alive', 'transfer-encoding', 'content-length'].includes(name))
        continue
      responseHeaders.set(name, Array.isArray(value) ? value.join(', ') : value)
    }
    const nullBody = res.status === 204 || res.status === 205 || res.status === 304
    return new Response(nullBody || res.body.length === 0 ? null : new Uint8Array(res.body), {
      status: res.status,
      headers: responseHeaders
    })
  }

  const verifiedFetch = ((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    let url: URL
    try {
      url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    } catch {
      return Promise.reject(new SidecarIdentityError('refusing an invalid sidecar request URL'))
    }
    // Serialise: one connection, proof immediately before each request on it.
    const run = tail.then(() => verifiedRequest(url, init))
    tail = run.catch(() => undefined)
    return run
  }) as VerifiedSidecarFetch
  verifiedFetch.close = () => agent.destroy()
  return verifiedFetch
}
