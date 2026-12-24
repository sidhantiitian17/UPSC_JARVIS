import { dialog, type OpenDialogOptions } from 'electron'
import type { MainExtension } from '../extensions'

/** Picks a file only. The sidecar checks that it is Tesseract before it is kept. */
const start: MainExtension = ({ handle }) => {
  let open = false
  handle('pick', async (window) => {
    if (open || !window.isVisible() || !window.isFocused()) return null
    open = true
    try {
      const options: OpenDialogOptions = {
        title: 'Pick the Tesseract program',
        properties: ['openFile'],
        filters:
          process.platform === 'win32' ? [{ name: 'Tesseract program', extensions: ['exe'] }] : []
      }
      const picked = await dialog.showOpenDialog(window, options)
      return picked.canceled ? null : (picked.filePaths[0] ?? null)
    } finally {
      open = false
    }
  })
}
export default start
