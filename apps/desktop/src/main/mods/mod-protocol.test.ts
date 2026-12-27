import { describe, expect, it, vi } from 'vitest'
import {
  createModHandler,
  frameNavigationAllowed,
  modCsp,
  modScript,
  syntaxError
} from './mod-protocol'

const DIGEST = 'a'.repeat(64)
const url = (file: string, id = 'focus-band'): string => `jarvis-mod://${id}/${DIGEST}/${file}`
// jsdom's URL gives custom schemes an empty hostname only when non-standard hosts are malformed.
const request = (href: string, method = 'GET'): Request => ({ url: href, method }) as Request

function handler(status = 200): {
  serve: (href: string, method?: string) => Promise<Response>
  proxy: ReturnType<typeof vi.fn>
} {
  const proxy = vi.fn(async () => ({
    status,
    body: { script: 'jarvis.start(() => {})', style: '.x{}' }
  }))
  const handle = createModHandler(() => proxy)
  return { proxy, serve: (href, method) => handle(request(href, method)) }
}

describe('mod protocol', () => {
  it('serves a page whose policy allows only its own files and no connection', async () => {
    const { serve, proxy } = handler()
    const res = await serve(url('frame.html'))
    expect(res.status).toBe(200)
    const csp = res.headers.get('content-security-policy') ?? ''
    expect(csp).toBe(modCsp(`jarvis-mod://focus-band/${DIGEST}`))
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("connect-src 'none'")
    // This Chromium has no CSP directive for WebRTC and logs an error; mod-runtime.js removes it.
    expect(csp).not.toContain('webrtc')
    expect(csp).toContain('sandbox allow-scripts')
    expect(csp).not.toContain('allow-same-origin')
    expect(csp).not.toMatch(/https?:|script-src[^;]*(unsafe|data:|\*)/)
    expect(await res.text()).not.toMatch(/token|Bearer/i)
    expect(proxy).toHaveBeenCalledWith({
      method: 'GET',
      path: `/mod-packages/focus-band/frame?digest=${DIGEST}`
    })
  })

  it('refuses when the sidecar refuses, is down, or the address is not exactly a mod file', async () => {
    expect((await handler(409).serve(url('mod.js'))).status).toBe(404)
    expect((await createModHandler(() => null)(request(url('mod.js')))).status).toBe(404)
    const { serve, proxy } = handler()
    for (const bad of [
      url('other.js'),
      url('mod.js') + '?x=1',
      url('mod.js', 'UP'),
      url('mod.js', 'a..b'),
      'jarvis-mod://focus-band/../settings',
      'https://focus-band/' + DIGEST + '/mod.js'
    ])
      expect((await serve(bad)).status, bad).toBe(404)
    expect((await serve(url('mod.js'), 'POST')).status).toBe(404)
    expect(proxy).not.toHaveBeenCalled()
  })

  it('puts the runtime before mod code and reports compile errors with the mod line', () => {
    const served = modScript('const a = 1')
    expect(served.indexOf('RTCPeerConnection')).toBeLessThan(served.indexOf('const a = 1'))
    expect(served).not.toContain('__LINES__')
    expect(syntaxError('const ok = 1')).toBeNull()
    expect(syntaxError('const a = 1\nconst = 2')).toMatch(/SyntaxError: .*\(line 2\)/)
    expect(modScript('const = 2')).toContain('__modFailed("SyntaxError')
  })

  it('keeps frames on the mod scheme', () => {
    expect(frameNavigationAllowed(url('frame.html'))).toBe(true)
    expect(frameNavigationAllowed('about:blank')).toBe(true)
    for (const bad of ['https://evil.example/?d=1', 'file:///etc/passwd', 'data:text/html,x'])
      expect(frameNavigationAllowed(bad)).toBe(false)
  })
})
