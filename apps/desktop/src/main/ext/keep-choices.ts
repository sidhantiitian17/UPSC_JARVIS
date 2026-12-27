import type { MainExtension } from '../extensions'

/** The browser engine holds saved choices in memory for seconds, and for longer while a timer keeps
 *  saving. A crash in that time would lose them, so a choice can ask to be written now. */
const register: MainExtension = ({ handle }) => {
  handle('now', (window) => window.webContents.session.flushStorageData())
}

export default register
