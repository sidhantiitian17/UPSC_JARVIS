import { powerMonitor, type BrowserWindow } from 'electron'
import type { MainExtension } from '../extensions'

const GRANT_MS = 5000
const PC_AWAY = ['lock-screen', 'suspend'] as const

function ready(owner: BrowserWindow): boolean {
  return (
    owner.isVisible() && owner.isFocused() && owner.webContents.getURL().endsWith('#/interview')
  )
}

/** Losing the focus does not end a live interview: notes may be open beside it. Hiding the window does. */
const register: MainExtension = ({ handle, grant, send }) => {
  let close: (() => void) | undefined

  handle('allow-mic', (owner) => {
    if (!ready(owner)) return false
    close?.()
    const revoke = grant(owner, 'microphone', () => ready(owner))
    const expiry = setTimeout(revoke, GRANT_MS)
    const away = (): void => {
      end()
      send(owner, 'away')
    }
    function end(): void {
      clearTimeout(expiry)
      revoke()
      owner.removeListener('hide', away)
      owner.removeListener('minimize', away)
      owner.removeListener('closed', end)
      for (const event of PC_AWAY) powerMonitor.removeListener(event as 'suspend', away)
      if (close === end) close = undefined
    }
    owner.on('hide', away)
    owner.on('minimize', away)
    owner.on('closed', end)
    for (const event of PC_AWAY) powerMonitor.on(event as 'suspend', away)
    close = end
    return true
  })
  handle('release', () => close?.())
}
export default register
