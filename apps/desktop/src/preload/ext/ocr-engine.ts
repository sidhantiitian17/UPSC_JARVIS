import type { OcrEngineApi } from '@jarvis/shared/src/ipc-ext/ocr-engine'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<OcrEngineApi> = ({ invoke }) => ({
  pick: () => invoke('pick') as Promise<string | null>
})
export default build
