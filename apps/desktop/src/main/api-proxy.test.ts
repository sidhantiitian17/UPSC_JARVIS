// @vitest-environment node
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApiProxy } from './api-proxy'

const TOKEN = 'a'.repeat(32)
const BASE = 'http://127.0.0.1:5555'

function okFetch(body: unknown = { status: 'ok' }, status = 200): typeof fetch {
  return vi.fn(
    async () => new Response(JSON.stringify(body), { status })
  ) as unknown as typeof fetch
}

describe('api proxy (token never leaves the main process)', () => {
  it('adds the bearer token and returns status and parsed body', async () => {
    const f = okFetch({ hello: 1 })
    const proxy = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f })
    const res = await proxy({ method: 'GET', path: '/health' })
    expect(res).toEqual({ status: 200, body: { hello: 1 } })
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe(`${BASE}/health`)
    expect((init as RequestInit).headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` })
  })

  it('sends JSON bodies for POST', async () => {
    const f = okFetch({}, 201)
    const proxy = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f })
    await proxy({ method: 'POST', path: '/x', body: { a: 1 } })
    const init = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit
    expect(init.body).toBe('{"a":1}')
    expect(init.method).toBe('POST')
  })

  it.each([
    'http://evil.example/x',
    '//evil.example',
    '/../etc/passwd',
    '\\\\evil',
    'health',
    '/a#b',
    '/a b',
    '',
    '/a(1)',
    '/a*?q=1',
    '/../a?q=1',
    '/a/..?q=1',
    '/a?q=b#c',
    '/a?q=b c',
    '/a?q=b\\c'
  ])('rejects unsafe path %j', async (path) => {
    const f = okFetch()
    const proxy = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f })
    await expect(proxy({ method: 'GET', path })).rejects.toThrow(/invalid api request/)
    expect(f).not.toHaveBeenCalled()
  })

  it.each([
    '/library/search?q=Article%2019(1)',
    "/library/search?q=Citizen's%20Charter",
    '/library/search?q=Really!',
    '/pyq/explore?q=a*b',
    '/mains/questions?topic=and...so'
  ])('forwards punctuation in the query string %j', async (path) => {
    const f = okFetch([])
    const proxy = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f })
    await proxy({ method: 'GET', path })
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(`${BASE}${path}`)
  })

  it('rejects methods outside the whitelist', async () => {
    const proxy = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: okFetch() })
    await expect(proxy({ method: 'TRACE' as never, path: '/x' })).rejects.toThrow(
      /invalid api request/
    )
  })

  it('returns non-JSON bodies as text and reports an unreachable sidecar clearly', async () => {
    const textFetch = vi.fn(
      async () => new Response('plain', { status: 500 })
    ) as unknown as typeof fetch
    expect(
      await createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: textFetch })({
        method: 'GET',
        path: '/x'
      })
    ).toEqual({
      status: 500,
      body: 'plain'
    })
    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    await expect(
      createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: down })({
        method: 'GET',
        path: '/x'
      })
    ).rejects.toThrow(/sidecar unreachable/)
  })

  it('returns PDF responses as base64 so bytes survive IPC', async () => {
    const bytes = new Uint8Array([37, 80, 68, 70, 0, 255, 128])
    const f = vi.fn(
      async () =>
        new Response(bytes, { status: 200, headers: { 'content-type': 'application/pdf' } })
    ) as unknown as typeof fetch
    const proxy = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f })
    const res = await proxy({ method: 'GET', path: '/library/documents/1/file' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      contentType: 'application/pdf',
      base64: Buffer.from(bytes).toString('base64')
    })
  })

  it.each([
    '/telegram/login/session',
    '/telegram/login/start',
    '/telegram/login/code',
    '/telegram/login/password',
    '/telegram/login/cancel',
    '/telegram/logout',
    '/telegram/login/session/',
    '/telegram/login/session?x=1',
    '/telegram/login?x=/a',
    '/telegram/%6Cogin/session',
    '/telegram/login%2Fsession',
    '/telegram/login/%73ession/',
    '/%74elegram/%6c%6F%67in/session?x=1',
    '/telegram/%256Cogin/session',
    '/telegram//login/session',
    '/telegram/./login/session',
    '/telegram/%2e/login/session',
    '/health/%2e%2e/telegram/login/session',
    '/health/.%2E/telegram/login/session',
    '/TELEGRAM/Login/session'
  ])('never lets the page reach the Telegram sign-in, %j', async (path) => {
    const f = okFetch({ session: 'secret' })
    const proxy = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f })
    for (const method of ['GET', 'POST'] as const)
      await expect(proxy({ method, path, body: { ticket: 'k'.repeat(43) } })).rejects.toThrow(
        /only the main process/
      )
    expect(f).not.toHaveBeenCalled()
  })

  it.each([
    '/telegram/status',
    '/telegram/inbox?status=saved',
    '/telegram/channels/7',
    '/library/search?q=/telegram/login/session',
    '/syllabus/100%25'
  ])('keeps the rest open, %j', async (path) => {
    const f = okFetch()
    await createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f })({ method: 'GET', path })
    expect(f).toHaveBeenCalledOnce()
  })

  it.each([
    '/secrets/gemini_api_key',
    '/secrets/gemini_api_key?x=1',
    '/%73ecrets/gemini_api_key',
    '/secrets%2Fgemini_api_key',
    '/health/%2e%2e/secrets/gemini_api_key',
    '/SECRETS/gemini_api_key'
  ])('never lets the page write or delete a secret directly, %j', async (path) => {
    const f = okFetch()
    const proxy = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f })
    for (const method of ['PUT', 'DELETE'] as const)
      await expect(proxy({ method, path, body: { value: 'x' } })).rejects.toThrow(
        /only the main process/
      )
    expect(f).not.toHaveBeenCalled()
  })

  it('lets the main process reach the sign-in', async () => {
    const f = okFetch({ session: 'secret' })
    const main = createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f, mainProcess: true })
    const res = await main({ method: 'POST', path: '/telegram/login/session', body: {} })
    expect(res.body).toEqual({ session: 'secret' })
  })
})

describe('api proxy redirect and origin hardening (audit M3 hold)', () => {
  const servers: Server[] = []
  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (s) =>
          new Promise((r) => {
            s.closeAllConnections?.()
            s.close(r)
          })
      )
    )
  })

  async function listen(
    handler: (url: string, body: string) => { status: number; headers?: Record<string, string> }
  ): Promise<{ baseUrl: string; seen: { url: string; body: string; auth?: string }[] }> {
    const seen: { url: string; body: string; auth?: string }[] = []
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        seen.push({ url: req.url ?? '', body, auth: req.headers.authorization })
        const out = handler(req.url ?? '', body)
        res.writeHead(out.status, out.headers ?? { 'Content-Type': 'application/json' })
        res.end('{}')
      })
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    return { baseUrl: `http://127.0.0.1:${port}`, seen }
  }

  it('never follows a redirect to another program with the token or body', async () => {
    const collector = await listen(() => ({ status: 200 }))
    const redirector = await listen(() => ({
      status: 307,
      headers: { Location: `${collector.baseUrl}/collect` }
    }))
    const proxy = createApiProxy({ baseUrl: redirector.baseUrl, token: TOKEN, fetchImpl: fetch })
    await expect(
      proxy({ method: 'POST', path: '/chat', body: { text: 'private study note' } })
    ).rejects.toThrow(/redirect|unreachable/)
    await new Promise((r) => setTimeout(r, 50))
    expect(collector.seen).toEqual([])
  })

  it('asks fetch to refuse redirects and rejects a redirected response', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch
    await createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: f })({
      method: 'GET',
      path: '/health'
    })
    const init = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit
    expect(init.redirect).toBe('error')

    const redirected = vi.fn(async () => {
      const res = new Response('{}', { status: 200 })
      Object.defineProperty(res, 'redirected', { value: true })
      return res
    }) as unknown as typeof fetch
    await expect(
      createApiProxy({ baseUrl: BASE, token: TOKEN, fetchImpl: redirected })({
        method: 'GET',
        path: '/health'
      })
    ).rejects.toThrow(/redirect/)
  })

  it.each([
    'http://evil.example',
    'https://127.0.0.1:5555',
    'http://127.0.0.1:5555/path',
    'http://user:pass@127.0.0.1:5555',
    'http://127.0.0.1',
    'http://localhost:5555'
  ])('refuses a base URL that is not the exact loopback origin: %j', (baseUrl) => {
    expect(() => createApiProxy({ baseUrl, token: TOKEN, fetchImpl: okFetch() })).toThrow(/origin/)
  })

  it('sends nothing when the child is already known to have exited', async () => {
    const f = okFetch()
    const proxy = createApiProxy({
      baseUrl: BASE,
      token: TOKEN,
      fetchImpl: f,
      isAlive: () => false
    })
    await expect(proxy({ method: 'GET', path: '/health' })).rejects.toThrow(/exited|unreachable/)
    expect(f).not.toHaveBeenCalled()
  })
})
