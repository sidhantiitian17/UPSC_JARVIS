import { join } from 'path'
import { app, dialog } from 'electron'
import type { AddedPictures } from '@jarvis/shared/src/ipc-ext/look'
import type { MainExtension } from '../extensions'
import { addLookPictures, readLookPictures } from '../look-pictures'

const register: MainExtension = ({ handle }) => {
  const folder = (): string => join(app.getPath('userData'), 'look')
  // A package built with the owner's pictures staged carries them in resources/look; absent in dev.
  const bundled = (): string | undefined =>
    app.isPackaged ? join(process.resourcesPath, 'look') : undefined
  let open = false
  handle('pictures', () => readLookPictures(folder(), bundled()))
  handle('add', async (window): Promise<AddedPictures | null> => {
    if (open || !window.isVisible() || !window.isFocused()) return null
    open = true
    try {
      const picked = await dialog.showOpenDialog(window, {
        title: 'Pick the logo and the photos',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Pictures', extensions: ['svg', 'png', 'jpg', 'jpeg', 'webp'] }]
      })
      if (picked.canceled) return null
      const unused = addLookPictures(folder(), picked.filePaths)
      return { pictures: readLookPictures(folder(), bundled()), unused }
    } finally {
      open = false
    }
  })
}

export default register
