import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import type { BrowserWindow } from 'electron'
import type { ExtensionContext } from './extensions'

type Turn = { turnId: string; privacyGeneration: number }
type Failure = { kind: 'denied' | 'unavailable' | 'stale' }
type Options<Result> = {
  /** The only page, as the end of its address, that may record. */
  route: string
  /** Whether a recording may start at all on this computer. */
  enabled: () => boolean
  /** Worker arguments for what the page sent with the sound. Null refuses it. */
  args: (extra: unknown[]) => string[] | null
  /** The worker's JSON as the page may see it. Throws when it is not what was expected. */
  read: (output: unknown) => Result
}

// One recording and one speech program at a time, whichever screen asked for it.
let busy = false
let live:
  | {
      route: string
      owner: BrowserWindow
      turn: Turn
      release: () => void
      abort: AbortController
      close: () => void
    }
  | undefined

function valid(value: unknown): value is Turn {
  const turn = value as Turn
  return (
    typeof turn?.turnId === 'string' &&
    /^[a-zA-Z0-9:_-]{1,128}$/.test(turn.turnId) &&
    Number.isSafeInteger(turn.privacyGeneration) &&
    turn.privacyGeneration >= 0
  )
}

/** One consented recording at a time, written down by the offline worker. Nothing is stored. */
export function registerVoiceCapture<Result>(
  { handle, grant }: Pick<ExtensionContext, 'handle' | 'grant'>,
  { route, enabled, args, read }: Options<Result>
): void {
  const ready = (owner: BrowserWindow): boolean =>
    owner.isVisible() && owner.isFocused() && owner.webContents.getURL().endsWith(route)

  handle('start', (owner, turn): Failure | { kind: 'started' } => {
    if (!enabled()) return { kind: 'unavailable' }
    if (!valid(turn) || !('consent' in turn) || turn.consent !== true || !ready(owner))
      return { kind: 'denied' }
    live?.close()
    const deadline = performance.now() + 5000
    const revoke = grant(owner, 'microphone', () => performance.now() < deadline && ready(owner))
    const permissionExpiry = setTimeout(release, 5000)
    const expire = setTimeout(close, 120000)
    const abort = new AbortController()
    let granted = true
    function release(): void {
      if (!granted) return
      granted = false
      clearTimeout(permissionExpiry)
      revoke()
    }
    function close(): void {
      clearTimeout(expire)
      owner.removeListener('blur', close)
      owner.removeListener('closed', close)
      release()
      abort.abort()
      if (live?.close === close) live = undefined
    }
    owner.once('blur', close)
    owner.once('closed', close)
    live = { route, owner, turn, close, release, abort }
    return { kind: 'started' }
  })
  function match(owner: BrowserWindow, turn: unknown): typeof live {
    if (
      valid(turn) &&
      live?.route === route &&
      live.owner === owner &&
      live.turn.turnId === turn.turnId &&
      live.turn.privacyGeneration === turn.privacyGeneration
    )
      return live
    return undefined
  }
  handle('cancel', (owner, turn) => match(owner, turn)?.close())
  handle('stop', (owner, turn, pcm, ...extra): Failure | Promise<Result | Failure> => {
    const capture = match(owner, turn)
    if (!capture) return { kind: 'stale' }
    capture.release()
    const python = process.env.JARVIS_INTERVIEW_PYTHON
    const mode = args(extra)
    if (
      busy ||
      !mode ||
      !ready(owner) ||
      !python ||
      !isAbsolute(python) ||
      !process.env.JARVIS_INTERVIEW_MODEL ||
      !(pcm instanceof ArrayBuffer) ||
      !pcm.byteLength ||
      pcm.byteLength > 1920000 ||
      pcm.byteLength % 2
    ) {
      capture.close()
      return { kind: 'unavailable' }
    }
    busy = true
    return new Promise((resolve) => {
      const child = execFile(
        python,
        ['-I', '-m', 'jarvis.interview.speech', ...mode],
        {
          env: { ...process.env, HF_HUB_OFFLINE: '1' },
          timeout: 45000,
          maxBuffer: 32768,
          windowsHide: true,
          killSignal: 'SIGKILL'
        },
        (error, stdout) => {
          busy = false
          try {
            if (live !== capture || !ready(owner)) return resolve({ kind: 'stale' })
            if (!error) return resolve(read(JSON.parse(stdout)))
          } catch {
            // Never expose worker diagnostics or partial output.
          } finally {
            capture.close()
          }
          resolve({ kind: 'unavailable' })
        }
      )
      capture.abort.signal.addEventListener(
        'abort',
        () => {
          if (child.exitCode === null) child.kill('SIGKILL')
        },
        { once: true }
      )
      child.stdin?.on('error', () => child.kill('SIGKILL'))
      child.stdin?.end(Buffer.from(pcm))
    })
  })
}
