import type { PhoneRevisionExportResult } from '@jarvis/shared'
import type { PhonePackApi } from '@jarvis/shared/src/ipc-ext/phone-pack'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<PhonePackApi> = ({ invoke }) => ({
  save: (request) => invoke('save', request) as Promise<PhoneRevisionExportResult>
})
export default build
