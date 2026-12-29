import type {
  TelegramNudgeStatusDto,
  TelegramNudgesApi
} from '@jarvis/shared/src/ipc-ext/telegram-nudges'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<TelegramNudgesApi> = ({ invoke }) => ({
  status: () => invoke('status') as Promise<TelegramNudgeStatusDto>,
  save: (next) => invoke('save', next) as Promise<TelegramNudgeStatusDto>,
  setToken: (token) => invoke('set-token', token) as Promise<TelegramNudgeStatusDto>,
  clearToken: () => invoke('clear-token') as Promise<TelegramNudgeStatusDto>
})

export default build
