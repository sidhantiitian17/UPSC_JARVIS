import { dialog, type BrowserWindow } from 'electron'
import type { MainExtension } from '../extensions'
import {
  createPhoneExportFlow,
  PHONE_PACK_CONFIRM,
  PHONE_PACK_SAVE,
  writeNewRevisionFile
} from '../phone-revision-export'

const start: MainExtension = ({ handle, api }) => {
  const save = createPhoneExportFlow<BrowserWindow>({
    extension: '.apkg',
    confirm: async (window) =>
      (await dialog.showMessageBox(window, PHONE_PACK_CONFIRM)).response === 1 &&
      !window.isDestroyed(),
    choose: async (window) => {
      const result = await dialog.showSaveDialog(window, PHONE_PACK_SAVE)
      return result.canceled || window.isDestroyed() ? null : (result.filePath ?? null)
    },
    materialize: (body) => api({ method: 'POST', path: '/review/phone-pack/materialize', body }),
    write: writeNewRevisionFile
  })
  // The path comes from the owner's own dialog, never from the page.
  handle('save', (window, request) =>
    window.isFocused() && window.isVisible() ? save(window, request) : { kind: 'unavailable' }
  )
}
export default start
