import { Script } from 'node:vm'
import type { Protocol, WebContents } from 'electron'
import type { ApiRequest, ApiResponse } from '@jarvis/shared'
import runtime from './mod-runtime.js?raw'

/** Mods load from their own scheme so they get their own CSP, an opaque origin and no app files. */
export const MOD_SCHEME = 'jarvis-mod'
export const SAFE_MODE_FLAG = '--jarvis-safe-mode'

type Proxy = (req: ApiRequest) => Promise<ApiResponse>
type Frame = { script: string; style: string }

const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const PATH = /^\/([a-f0-9]{64})\/(frame\.html|mod\.js|mod\.css)$/

/** Must run before the app is ready. No privilege here gives a mod access to fetch or storage. */
export function registerModScheme(protocol: Protocol): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MOD_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } }
  ])
}

/** Default deny. Only this version's own two files load; nothing may open a connection. */
export function modCsp(base: string): string {
  return [
    "default-src 'none'",
    `script-src ${base}/mod.js`,
    `style-src 'unsafe-inline' ${base}/mod.css`,
    'img-src data:',
    'font-src data:',
    'media-src data:',
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "webrtc 'block'",
    'sandbox allow-scripts'
  ].join('; ')
}

const PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Mod</title>' +
  '<link rel="stylesheet" href="mod.css"></head><body>' +
  // crossorigin: an opaque origin would otherwise see every error as a bare "Script error."
  '<script crossorigin src="mod.js"></script></body></html>'

const BASE_CSS = `:root{font:var(--text,14px)/1.5 var(--font,system-ui,sans-serif);color:var(--fg,#e8eaf2);background:var(--surface,#171b2e);color-scheme:var(--scheme,dark)}
*{box-sizing:border-box}
body{margin:0;padding:4px 12px 12px;overflow-wrap:anywhere}
button,input,select,textarea{font:inherit;color:inherit;background:var(--surface-2,#1f2440);border:1px solid var(--line,#444);border-radius:8px;padding:4px 10px}
button{cursor:pointer}
:focus-visible{outline:2px solid var(--accent,#f4a340);outline-offset:1px}
a{color:var(--accent,#f4a340)}
`

/** Compile only, never run: gives the author a message instead of a frame that stays silent. */
export function syntaxError(script: string): string | null {
  try {
    new Script(`(async function (jarvis) {\n${script}\n})`, {
      filename: 'mod.js',
      lineOffset: -1
    })
    return null
  } catch (error) {
    if (!(error instanceof Error)) return 'The script does not compile.'
    const line = /^mod\.js:(\d+)/.exec(error.stack ?? '')?.[1]
    return `${error.name}: ${error.message}${line ? ` (line ${line})` : ''}`
  }
}

export function modScript(script: string): string {
  const failure = syntaxError(script)
  if (failure) return `${runtime}\n__modFailed(${JSON.stringify(failure)})\n`
  const open = '\n;(async function (jarvis) {\n'
  const lines = (runtime + open).split('\n').length - 1
  return (
    runtime.replaceAll('__LINES__', String(lines)) +
    open +
    `${script}\n})(window.jarvis).then(__modLoaded, __modThrew)\n`
  )
}

function reply(status: number, type: string, body: string, csp = "default-src 'none'"): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': `${type}; charset=utf-8`,
      'Content-Security-Policy': csp,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-DNS-Prefetch-Control': 'off',
      'Referrer-Policy': 'no-referrer',
      'Access-Control-Allow-Origin': '*'
    }
  })
}

/** Serves only what the sidecar says is installed, allowed, unchanged and not in safe mode. */
export function createModHandler(getProxy: () => Proxy | null) {
  return async (request: Request): Promise<Response> => {
    const missing = (): Response => reply(404, 'text/plain', 'This mod is not available.')
    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return missing()
    }
    const id = url.hostname
    const match = PATH.exec(url.pathname)
    const proxy = getProxy()
    if (request.method !== 'GET' || url.protocol !== `${MOD_SCHEME}:` || !ID.test(id)) {
      return missing()
    }
    if (!match || url.search || !proxy) return missing()
    const [, digest, file] = match
    try {
      const res = await proxy({
        method: 'GET',
        path: `/mod-packages/${id}/frame?digest=${digest}`
      })
      if (res.status !== 200) return missing()
      const { script, style } = res.body as Frame
      if (file === 'mod.js') return reply(200, 'text/javascript', modScript(script))
      if (file === 'mod.css') return reply(200, 'text/css', BASE_CSS + style)
      return reply(200, 'text/html', PAGE, modCsp(`${MOD_SCHEME}://${id}/${digest}`))
    } catch {
      return missing()
    }
  }
}

/** A frame inside the app may only ever show a mod (or stay blank). */
export function frameNavigationAllowed(url: string): boolean {
  return url.startsWith(`${MOD_SCHEME}://`) || url === 'about:blank' || url === 'about:srcdoc'
}

export function guardModFrames(contents: WebContents): void {
  contents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !frameNavigationAllowed(event.url)) event.preventDefault()
  })
}
