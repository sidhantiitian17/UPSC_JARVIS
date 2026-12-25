import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import type { BrowserWindow } from 'electron'
import type { InterviewMicApi } from '@jarvis/shared'
import type { MainExtension } from '../extensions'

type Turn = Parameters<InterviewMicApi['stop']>[0]
function valid(value: unknown): value is Turn {
  const turn = value as Turn
  return (
    typeof turn?.turnId === 'string' &&
    /^[a-zA-Z0-9:_-]{1,128}$/.test(turn.turnId) &&
    Number.isSafeInteger(turn.privacyGeneration) &&
    turn.privacyGeneration >= 0
  )
}

function ready(owner: BrowserWindow): boolean {
  return (
    owner.isVisible() && owner.isFocused() && owner.webContents.getURL().endsWith('#/interview')
  )
}

const register: MainExtension = ({ handle, grant }) => {
  let busy = false
  let live:
    | {
        owner: BrowserWindow
        turn: Turn
        release: () => void
        abort: AbortController
        close: () => void
      }
    | undefined
  handle('start', (owner, turn) => {
    if (process.env.JARVIS_INTERVIEW_MIC !== '1') return { kind: 'unavailable' }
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
    live = { owner, turn, close, release, abort }
    return { kind: 'started' }
  })
  function match(owner: BrowserWindow, turn: unknown): typeof live {
    if (
      valid(turn) &&
      live?.owner === owner &&
      live.turn.turnId === turn.turnId &&
      live.turn.privacyGeneration === turn.privacyGeneration
    )
      return live
    return undefined
  }
  handle('cancel', (owner, turn) => match(owner, turn)?.close())
  handle('stop', (owner, turn, pcm) => {
    const capture = match(owner, turn)
    if (!capture) return { kind: 'stale' }
    capture.release()
    const python = process.env.JARVIS_INTERVIEW_PYTHON
    if (
      busy ||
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
        ['-I', '-m', 'jarvis.interview.speech'],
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
            if (!error) return resolve({ ...JSON.parse(stdout), kind: 'transcribed' })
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
export default register
