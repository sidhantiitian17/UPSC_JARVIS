// @vitest-environment node
import { createHmac } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { createVerifiedSidecarFetch, type VerifiedSidecarFetch } from './sidecar-channel'

const TOKEN = 'a'.repeat(64)
const SECRET = 'fake-secret-value'

type Seen = {
  method: string
  url: string
  headers: IncomingMessage['headers']
  body: string
  remotePort: number | undefined
}

const servers: Server[] = []
const channels: { close: () => void }[] = []

async function listen(
  handler: (req: IncomingMessage, res: ServerResponse, seen: Seen[]) => void
): Promise<{ baseUrl: string; seen: Seen[] }> {
  const seen: Seen[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      seen.push({
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body,
        remotePort: req.socket.remotePort
      })
      handler(req, res, seen)
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  return { baseUrl: `http://127.0.0.1:${port}`, seen }
}

function proofFor(challenge: string): string {
  return createHmac('sha256', TOKEN).update(`jarvis-sidecar-handshake:${challenge}`).digest('hex')
}

function json(res: ServerResponse, body: object, status = 200): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

/** A listener that can prove it holds the token, like the real sidecar. */
function genuine(extra?: (req: IncomingMessage, res: ServerResponse) => boolean) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (req.url === '/handshake') {
      json(res, { proof: proofFor(String(req.headers['x-jarvis-challenge'] ?? '')) })
      return
    }
    if (extra?.(req, res)) return
    json(res, { ok: true })
  }
}

function channel(baseUrl: string, isAlive?: () => boolean): VerifiedSidecarFetch {
  const verified = createVerifiedSidecarFetch({ baseUrl, token: TOKEN, isAlive })
  channels.push(verified)
  return verified
}

function putSecret(verified: typeof fetch, baseUrl: string): Promise<Response> {
  return verified(`${baseUrl}/secrets/fake_key`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: SECRET })
  })
}

afterEach(async () => {
  for (const c of channels.splice(0)) c.close()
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

describe('verified sidecar channel (audit M3 hold)', () => {
  it('sends the secret only over the same connection that proved the identity', async () => {
    const engine = await listen(genuine())
    const res = await putSecret(channel(engine.baseUrl), engine.baseUrl)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(engine.seen.map((r) => `${r.method} ${r.url}`)).toEqual([
      'GET /handshake',
      'PUT /secrets/fake_key'
    ])
    // Same TCP connection for proof and secret: the proof is bound to the transfer.
    expect(engine.seen[1].remotePort).toBe(engine.seen[0].remotePort)
    expect(engine.seen[0].headers.authorization).toBeUndefined()
    expect(engine.seen[1].headers.authorization).toBe(`Bearer ${TOKEN}`)
    expect(engine.seen[1].body).toContain(SECRET)
  })

  it('fails closed against a stale listener that took the port after the engine died', async () => {
    // The stale listener answers 200 to everything but cannot prove the token.
    const stale = await listen((_req, res) => json(res, { status: 'ok', version: 'stale' }))
    await expect(putSecret(channel(stale.baseUrl), stale.baseUrl)).rejects.toThrow(/identity/)
    expect(stale.seen.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /handshake'])
    for (const req of stale.seen) {
      expect(req.headers.authorization).toBeUndefined()
      expect(JSON.stringify(req.headers)).not.toContain(TOKEN)
      expect(req.body).not.toContain(SECRET)
    }
  })

  it('sends nothing if the proven connection closes before the secret transfer', async () => {
    // Proof succeeds, then the connection closes: a secret request would need a
    // new connection, which could belong to a stale listener. It must abort.
    const closing = await listen((req, res) => {
      if (req.url === '/handshake') {
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' })
        res.end(
          JSON.stringify({ proof: proofFor(String(req.headers['x-jarvis-challenge'] ?? '')) })
        )
        return
      }
      json(res, { ok: true })
    })
    await expect(putSecret(channel(closing.baseUrl), closing.baseUrl)).rejects.toThrow(
      /connection|identity/
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(closing.seen.map((r) => r.url)).toEqual(['/handshake'])
  })

  it('never follows a redirect from the proven listener to another program', async () => {
    const collector = await listen((_req, res) => json(res, { ok: true }))
    const redirector = await listen(
      genuine((req, res) => {
        if (req.method !== 'PUT') return false
        res.writeHead(307, { Location: `${collector.baseUrl}/collect` })
        res.end()
        return true
      })
    )
    await expect(putSecret(channel(redirector.baseUrl), redirector.baseUrl)).rejects.toThrow(
      /redirect/
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(collector.seen).toEqual([])
  })

  it('refuses any origin other than the exact sidecar origin, without connecting', async () => {
    const engine = await listen(genuine())
    const other = await listen(genuine())
    const verified = channel(engine.baseUrl)
    await expect(putSecret(verified, other.baseUrl)).rejects.toThrow(/origin/)
    await expect(
      verified('http://127.0.0.1:9/secrets/fake_key', { method: 'PUT', body: SECRET })
    ).rejects.toThrow(/origin/)
    expect(engine.seen).toEqual([])
    expect(other.seen).toEqual([])
    expect(() =>
      createVerifiedSidecarFetch({ baseUrl: 'http://evil.example', token: TOKEN })
    ).toThrow(/origin/)
    expect(() =>
      createVerifiedSidecarFetch({ baseUrl: 'http://127.0.0.1:1234/path', token: TOKEN })
    ).toThrow(/origin/)
  })

  it('sends nothing at all when the child is already known to have exited', async () => {
    const stale = await listen(genuine())
    await expect(
      putSecret(
        channel(stale.baseUrl, () => false),
        stale.baseUrl
      )
    ).rejects.toThrow(/exited|identity/)
    expect(stale.seen).toEqual([])
  })

  it('uses a fresh challenge for every secret-bearing request', async () => {
    const engine = await listen(genuine())
    const verified = channel(engine.baseUrl)
    await putSecret(verified, engine.baseUrl)
    await putSecret(verified, engine.baseUrl)
    const challenges = engine.seen
      .filter((r) => r.url === '/handshake')
      .map((r) => String(r.headers['x-jarvis-challenge']))
    expect(challenges).toHaveLength(2)
    expect(challenges[0]).toMatch(/^[0-9a-f]{64}$/)
    expect(challenges[1]).not.toBe(challenges[0])
  })
})
