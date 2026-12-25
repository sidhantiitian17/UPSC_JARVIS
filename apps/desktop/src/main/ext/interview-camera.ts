import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import type { MainExtension } from '../extensions'

function ready(owner: BrowserWindow): boolean {
  return (
    owner.isVisible() && owner.isFocused() && owner.webContents.getURL().endsWith('#/interview')
  )
}

async function model(dir: string, name: string, digest: string): Promise<Uint8Array> {
  const bytes = await readFile(join(dir, name + '.task'))
  if (createHash('sha256').update(bytes).digest('hex') !== digest)
    throw new Error('Unexpected vision model')
  return new Uint8Array(bytes)
}

const register: MainExtension = ({ handle, grant }) => {
  let live: { owner: BrowserWindow; id: string; close: () => void } | undefined
  handle('models', async (owner) => {
    const dir = process.env.JARVIS_VISION_DIR
    if (!dir || !ready(owner)) return null
    try {
      const face = await model(
        dir,
        'face_landmarker',
        '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'
      )
      const pose = await model(
        dir,
        'pose_landmarker_lite',
        '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a'
      )
      return { face, pose }
    } catch {
      return null
    }
  })
  handle('start', (owner, id, consent) => {
    if (
      !process.env.JARVIS_VISION_DIR ||
      consent !== true ||
      typeof id !== 'string' ||
      !id ||
      !ready(owner)
    )
      return false
    live?.close()
    const deadline = performance.now() + 5000
    const revoke = grant(owner, 'camera', () => performance.now() < deadline && ready(owner))
    const timer = setTimeout(close, 5000)
    function close(): void {
      clearTimeout(timer)
      revoke()
      owner.removeListener('blur', close)
      if (live?.close === close) live = undefined
    }
    owner.once('blur', close)
    live = { owner, id, close }
    return true
  })
  handle('cancel', (owner, id) => {
    if (live?.owner === owner && live.id === id) live.close()
  })
}
export default register
