import type { MainExtension } from '../extensions'

/** The window has no title bar of its own; the app draws these three buttons. */
const register: MainExtension = ({ handle }) => {
  handle('press', (window, button) => {
    if (button === 'close') window.close() // asks first while a task runs, like the title bar did
    if (button === 'minimise') window.minimize()
    if (button === 'full-size') {
      if (window.isMaximized()) window.unmaximize()
      else window.maximize()
    }
  })
}

export default register
