export type TelegramNudgeStatusDto = {
  enabled: boolean
  chatId: string | null
  timeIst: string
  hasToken: boolean
}

export type TelegramNudgeSaveIn = {
  enabled: boolean
  chatId: string | null
  timeIst: string
}

export type TelegramNudgesApi = {
  status: () => Promise<TelegramNudgeStatusDto>
  save: (next: TelegramNudgeSaveIn) => Promise<TelegramNudgeStatusDto>
  setToken: (token: string) => Promise<TelegramNudgeStatusDto>
  clearToken: () => Promise<TelegramNudgeStatusDto>
}

declare module './index' {
  interface IpcExtensions {
    'telegram-nudges': TelegramNudgesApi
  }
}
