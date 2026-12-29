import type { TelegramApi, TelegramStep } from '@jarvis/shared/src/ipc-ext/telegram'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<TelegramApi> = ({ invoke }) => ({
  start: (phone) => invoke('start', phone) as Promise<TelegramStep>,
  code: (code) => invoke('code', code) as Promise<TelegramStep>,
  password: (password) => invoke('password', password) as Promise<TelegramStep>,
  cancel: () => invoke('cancel') as Promise<TelegramStep>,
  logout: () => invoke('logout') as Promise<{ ended: boolean }>
})
export default build
