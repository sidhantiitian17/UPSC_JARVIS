// @vitest-environment node
import { createHmac } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startSidecar, verifySidecarHandshake, type ChildLike, type SidecarDeps } from './sidecar'
import { realSidecarDeps } from './sidecar-runtime'

const TOKEN = 'a'.repeat(64)

type Seen = { url: string; headers: IncomingMessage['headers'] }

const servers: Server[] = []

async function listen(handler: (req: IncomingMessage) => object): Promise<{
  baseUrl: string
  seen: Seen[]
}> {
  const seen: Seen[] = []
  const server = createServer((req, res) => {
    seen.push({ url: req.url ?? '', headers: req.headers })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(handler(req)))
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  return { baseUrl: `http://127.0.0.1:${port}`, seen }
}

function proofFor(token: string, challenge: string): string {
  return createHmac('sha256', token).update(`jarvis-sidecar-handshake:${challenge}`).digest('hex')
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))))
})

describe('sidecar identity check (audit M3)', () => {
  it('rejects an impostor listener and never sends it the token', async () => {
    // An impostor that won a port race answers 200 to everything; the old
    // health check trusted r.ok and handed it the Bearer token.
    const impostor = await listen(() => ({ status: 'ok', version: 'impostor' }))
    expect(await verifySidecarHandshake(impostor.baseUrl, TOKEN)).toBe(false)
    expect(impostor.seen.length).toBeGreaterThan(0)
    for (const req of impostor.seen) {
      expect(req.headers.authorization).toBeUndefined()
      expect(JSON.stringify(req.headers)).not.toContain(TOKEN)
      expect(req.url).not.toContain(TOKEN)
    }
  })

  it('accepts only a listener that proves it holds the token, without sending it', async () => {
    const genuine = await listen((req) => ({
      proof: proofFor(TOKEN, String(req.headers['x-jarvis-challenge'] ?? ''))
    }))
    expect(await verifySidecarHandshake(genuine.baseUrl, TOKEN)).toBe(true)
    for (const req of genuine.seen) {
      expect(req.headers.authorization).toBeUndefined()
      expect(JSON.stringify(req.headers)).not.toContain(TOKEN)
      expect(String(req.headers['x-jarvis-challenge'])).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('rejects a proof made with a different token and a replayed proof', async () => {
    const wrongToken = await listen((req) => ({
      proof: proofFor('b'.repeat(64), String(req.headers['x-jarvis-challenge'] ?? ''))
    }))
    expect(await verifySidecarHandshake(wrongToken.baseUrl, TOKEN)).toBe(false)

    // A proof captured from an earlier challenge must not pass a fresh one.
    const replay = await listen(() => ({ proof: proofFor(TOKEN, 'cd'.repeat(32)) }))
    expect(await verifySidecarHandshake(replay.baseUrl, TOKEN)).toBe(false)
  })
})

describe('startSidecar port announcement (audit M3)', () => {
  const cfg = {
    command: 'uv',
    args: (p: number) => ['run', 'python', '-m', 'jarvis', '--port', String(p)]
  }

  function deps(child: ChildLike): SidecarDeps {
    let t = 0
    return {
      spawn: vi.fn(() => child),
      makeToken: () => TOKEN,
      verifyHandshake: async () => true,
      sleep: async (ms) => {
        t += ms
      },
      now: () => t
    }
  }

  it('rejects when the child exits before announcing its port', async () => {
    let onExit: ((c: number | null) => void) | undefined
    const child: ChildLike & { killed: boolean } = {
      killed: false,
      announcedPort: new Promise(() => undefined),
      kill() {
        this.killed = true
      },
      once(_ev, cb) {
        onExit = cb
      }
    }
    const pending = startSidecar(cfg, {
      ...deps(child),
      sleep: async () => {
        onExit?.(3)
      }
    })
    await expect(pending).rejects.toThrow(/exited with code 3/)
  })

  it('spawns a real child, reads its announced port from stdout and verifies it', async () => {
    const script = [
      "const { createServer } = require('node:http')",
      "const { createHmac } = require('node:crypto')",
      "console.log('startup noise before the announcement')",
      'const server = createServer((req, res) => {',
      "  const challenge = req.headers['x-jarvis-challenge'] || ''",
      "  const proof = createHmac('sha256', process.env.JARVIS_TOKEN)",
      "    .update('jarvis-sidecar-handshake:' + challenge).digest('hex')",
      "  res.writeHead(200, { 'Content-Type': 'application/json' })",
      '  res.end(JSON.stringify({ proof }))',
      '})',
      "server.listen(0, '127.0.0.1', () =>",
      "  console.log('JARVIS_SIDECAR_PORT=' + server.address().port))",
      "console.log('noise after the announcement is drained, not fatal')"
    ].join('\n')
    const running = await startSidecar(
      { command: process.execPath, args: () => ['-e', script], timeoutMs: 10000 },
      realSidecarDeps()
    )
    try {
      expect(running.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
      expect(await verifySidecarHandshake(running.baseUrl, running.token)).toBe(true)
      expect(await verifySidecarHandshake(running.baseUrl, 'b'.repeat(64))).toBe(false)
    } finally {
      running.stop()
    }
  })

  it('rejects an invalid announced port without contacting it', async () => {
    const verifyHandshake = vi.fn(async () => true)
    const child: ChildLike = {
      announcedPort: Promise.resolve(0),
      kill: () => undefined,
      once: () => undefined
    }
    await expect(startSidecar(cfg, { ...deps(child), verifyHandshake })).rejects.toThrow(
      /invalid port/
    )
    expect(verifyHandshake).not.toHaveBeenCalled()
  })
})

describe('handshake redirect and exit gates (audit M3 hold)', () => {
  it('never follows a handshake redirect to another program', async () => {
    const collectorSeen: string[] = []
    const collector = createServer((req, res) => {
      collectorSeen.push(req.url ?? '')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({ proof: proofFor(TOKEN, String(req.headers['x-jarvis-challenge'] ?? '')) })
      )
    })
    servers.push(collector)
    await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve))
    const cAddr = collector.address()
    const cPort = typeof cAddr === 'object' && cAddr ? cAddr.port : 0

    const redirector = createServer((_req, res) => {
      res.writeHead(307, { Location: `http://127.0.0.1:${cPort}/handshake` })
      res.end()
    })
    servers.push(redirector)
    await new Promise<void>((resolve) => redirector.listen(0, '127.0.0.1', resolve))
    const rAddr = redirector.address()
    const rPort = typeof rAddr === 'object' && rAddr ? rAddr.port : 0

    expect(await verifySidecarHandshake(`http://127.0.0.1:${rPort}`, TOKEN)).toBe(false)
    await new Promise((r) => setTimeout(r, 50))
    expect(collectorSeen).toEqual([])
  })

  it('refuses a non-loopback or non-exact origin without connecting', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('{}', { status: 200 })
    ) as unknown as typeof fetch
    for (const baseUrl of [
      'http://evil.example',
      'https://127.0.0.1:5555',
      'http://127.0.0.1:5555/path',
      'http://localhost:5555'
    ]) {
      expect(await verifySidecarHandshake(baseUrl, TOKEN, fetchImpl)).toBe(false)
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects startup when the child exits while its proof is being checked', async () => {
    let onExit: ((c: number | null) => void) | undefined
    const child: ChildLike = {
      announcedPort: Promise.resolve(49152),
      kill: () => undefined,
      once(_ev, cb) {
        onExit = cb
      }
    }
    let t = 0
    const pending = startSidecar(
      { command: 'uv', args: (p) => ['--port', String(p)] },
      {
        spawn: () => child,
        makeToken: () => TOKEN,
        // The listener proved itself, then the child died: a stale listener may
        // now hold the port, so startup must not hand out a ready sidecar.
        verifyHandshake: async () => {
          onExit?.(1)
          return true
        },
        sleep: async (ms) => {
          t += ms
        },
        now: () => t
      }
    )
    await expect(pending).rejects.toThrow(/exited/)
  })

  it('reports exit to every listener and exposes exited()', async () => {
    let onExit: ((c: number | null) => void) | undefined
    const child: ChildLike = {
      announcedPort: Promise.resolve(49152),
      kill: () => undefined,
      once(_ev, cb) {
        onExit = cb
      }
    }
    let t = 0
    const running = await startSidecar(
      { command: 'uv', args: (p) => ['--port', String(p)] },
      {
        spawn: () => child,
        makeToken: () => TOKEN,
        verifyHandshake: async () => true,
        sleep: async (ms) => {
          t += ms
        },
        now: () => t
      }
    )
    expect(running.exited()).toBe(false)
    const codes: (number | null)[] = []
    running.onExit((c) => codes.push(c))
    running.onExit((c) => codes.push(c === null ? null : c + 100))
    onExit?.(7)
    expect(running.exited()).toBe(true)
    expect(codes).toEqual([7, 107])
    // A listener registered after the exit is told immediately.
    const late: (number | null)[] = []
    running.onExit((c) => late.push(c))
    expect(late).toEqual([7])
  })
})
