import type { LectureApi } from '@jarvis/shared'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<LectureApi> = ({ invoke }) => ({
  lecture: () => invoke('lecture') as ReturnType<LectureApi['lecture']>,
  check: () => invoke('check') as Promise<string>
})
export default build
