import type { WellbeingSettings } from '@jarvis/shared'
import type { WellbeingApi } from '@jarvis/shared/src/ipc-ext/wellbeing'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<WellbeingApi> = ({ invoke }) => ({
  get: () => invoke('get') as Promise<WellbeingSettings>,
  save: (next) => invoke('save', next) as Promise<WellbeingSettings>
})

export default build
