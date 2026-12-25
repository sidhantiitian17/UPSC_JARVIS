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

const register: MainExtension = ({ handle, grant }) => {
  let live: { owner: BrowserWindow; turn: Turn; close: () => void } | undefined
  handle('start', (owner, turn) => {
    if (process.env.JARVIS_INTERVIEW_MIC !== '1') return { kind: 'unavailable' }
    const ready = (): boolean =>
      owner.isVisible() && owner.isFocused() && owner.webContents.getURL().endsWith('#/interview')
    if (!valid(turn) || !('consent' in turn) || turn.consent !== true || !ready())
      return { kind: 'denied' }
    live?.close()
    const deadline = performance.now() + 5000
    const revoke = grant(owner, 'microphone', () => performance.now() < deadline && ready())
    const expire = setTimeout(close, 5000)
    function close(): void {
      clearTimeout(expire)
      owner.removeListener('blur', close)
      revoke()
      if (live?.close === close) live = undefined
    }
    owner.once('blur', close)
    live = { owner, turn, close }
    return { kind: 'started' }
  })
  function finish(owner: BrowserWindow, turn: unknown): boolean {
    if (
      !valid(turn) ||
      live?.owner !== owner ||
      live.turn.turnId !== turn.turnId ||
      live.turn.privacyGeneration !== turn.privacyGeneration
    )
      return false
    live.close()
    return true
  }
  handle('cancel', (owner, turn) => {
    finish(owner, turn)
  })
  // Capture stays in the renderer. No approved local transcription engine yet.
  handle('stop', (owner, turn) => ({ kind: finish(owner, turn) ? 'unavailable' : 'stale' }))
}
export default register
