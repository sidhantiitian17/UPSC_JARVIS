import type { LectureApi } from '@jarvis/shared'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<LectureApi> = ({ invoke }) => ({
  copy: (text) => invoke('copy', text) as Promise<void>,
  capture: () => invoke('capture') as Promise<string>,
  lecture: () => invoke('lecture') as ReturnType<LectureApi['lecture']>,
  check: () => invoke('check') as Promise<string>,
  approve: () => invoke('approve') as Promise<string>
})
export default build
