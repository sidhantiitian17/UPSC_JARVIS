import { app } from 'electron'
import type { MainExtension } from '../extensions'
import { createOpenPetsTransport } from '../pet/openpets-transport'
import { createWellbeingService } from '../pet/wellbeing-service'
import { createWellbeingStore } from '../pet/wellbeing-store'

const register: MainExtension = ({ handle }) => {
  const store = createWellbeingStore(app.getPath('userData'))
  const service = createWellbeingService({
    transport: createOpenPetsTransport(),
    initial: store.load()
  })

  // Start immediately only if the persisted setting is enabled (default is strictly off).
  service.start()
  app.once('before-quit', () => {
    service.stop()
  })

  handle('get', () => service.getSettings())
  handle('save', (_window, next) => {
    const clean = store.save(next)
    const updated = service.updateSettings(clean)
    if (updated.enabled) service.start()
    else service.stop()
    return updated
  })
}

export default register
