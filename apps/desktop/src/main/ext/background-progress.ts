import { app, dialog } from 'electron'
import type { MainExtension } from '../extensions'
import { createProgressHistoryStore } from '../progress-history-store'

const register: MainExtension = ({ handle }) => {
  const store = createProgressHistoryStore(app.getPath('userData'))
  const watched = new WeakSet<object>()

  handle('load-history', () => store.load())

  handle('save-duration', (_window, kind, durationMs) => {
    if (typeof kind !== 'string' || typeof durationMs !== 'number') return store.load()
    return store.record(kind, durationMs)
  })

  // Attach one native confirmation dialog per window for beforeunload while tasks are active.
  handle('watch-close', (window) => {
    const contents = window.webContents
    if (!contents || watched.has(contents)) return
    watched.add(contents)
    contents.on('will-prevent-unload', (event) => {
      const choice = dialog.showMessageBoxSync(window, {
        type: 'warning',
        buttons: ['Keep open', 'Close anyway'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: 'Task still running',
        message: 'A background task is still running. Keep the app open until it finishes.'
      })
      if (choice === 1) {
        event.preventDefault()
      }
    })
  })
}

export default register
